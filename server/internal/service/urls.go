package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/JorgeLR0610/CloseLinkit/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

type URLRepository interface {
	CreateURL(ctx context.Context, arg repository.CreateURLParams) (repository.CreateURLRow, error)
	GetURL(ctx context.Context, shortCode string) (string, error)
	GetURLStats(ctx context.Context, shortCode string) (repository.GetURLStatsRow, error)
	IncrementClickCount(ctx context.Context, shortCode string) error
	GetURLsByUserID(ctx context.Context, userID pgtype.UUID) ([]repository.GetURLsByUserIDRow, error)
	DeleteExpiredURLs(ctx context.Context) error
	ClaimURLsByShortCodes(ctx context.Context, arg repository.ClaimURLsByShortCodesParams) ([]string, error)
	DeleteURLByShortCode(ctx context.Context, arg repository.DeleteURLByShortCodeParams) (int64, error)
	UpdateURLByShortCode(ctx context.Context, arg repository.UpdateURLByShortCodeParams) (repository.UpdateURLByShortCodeRow, error)
}

type CreatedURL struct {
	ShortCode string
	ExpiresAt *time.Time
}

type UserURL struct {
	OriginalURL string
	ShortCode   string
	CreatedAt   time.Time
	ClickCount  int
}

type ShortCodeGenerator interface {
	GenerateShortCode() (string, error)
}

var ErrInvalidURLScheme = errors.New("invalid URL scheme")
var ErrNoHost = errors.New("invalid host")
var ErrInvalidURL = errors.New("invalid URL")
var ErrNoURLFound = errors.New("short URL not found")
var ErrInvalidUserID = errors.New("invalid user ID")
var ErrUnauthorizedCustomCode = errors.New("authentication is required to use a custom short code")
var ErrInvalidCustomCode = errors.New("custom short code must be 3-32 characters using letters, numbers, hyphens, or underscores, starting and ending with a letter or number")
var ErrReservedShortCode = errors.New("this custom short code is reserved")
var ErrShortCodeAlreadyTaken = errors.New("this custom short code is already in use")

var ErrCouldNotGenerateUniqueShortCode = errors.New("could not generate unique short code")

var customCodeRegex = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{1,30}[a-zA-Z0-9]$`)

var reservedShortCodes = map[string]struct{}{
	"api":        {},
	"docs":       {},
	"login":      {},
	"signup":     {},
	"register":   {},
	"logout":     {},
	"auth":       {},
	"oauth":      {},
	"assets":     {},
	"static":     {},
	"urls":       {},
	"shorten":    {},
	"stats":      {},
	"admin":      {},
	"dashboard":  {},
	"settings":   {},
	"profile":    {},
	"health":     {},
	"healthz":    {},
	"metrics":    {},
	"well-known": {},
}

const uniqueViolation = "23505"

const maxRetries = 5

type URLService struct {
	repo      URLRepository
	generator ShortCodeGenerator
}

func NewURLService(repo URLRepository, generator ShortCodeGenerator) *URLService {
	return &URLService{
		repo:      repo,
		generator: generator,
	}
}

func isValidHost(hostname string) bool {
	if hostname == "localhost" || hostname == "" || !strings.Contains(hostname, ".") || strings.HasSuffix(hostname, ".") {
		return false
	}

	ip := net.ParseIP(hostname)
	if ip == nil {
		return true
	}

	if ip.IsLoopback() {
		return false
	}

	if ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
		return false
	}

	if ip.IsPrivate() {
		return false
	}

	return true
}

func validateOriginalURL(rawURL string) (string, error) {
	parsedURL, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return "", ErrInvalidURL
	}

	if parsedURL.Scheme != "http" && parsedURL.Scheme != "https" {
		return "", ErrInvalidURLScheme
	}

	if !isValidHost(parsedURL.Hostname()) {
		return "", ErrNoHost
	}

	return parsedURL.String(), nil
}

func validateCustomCode(code string) error {
	if !customCodeRegex.MatchString(code) {
		return ErrInvalidCustomCode
	}

	if _, reserved := reservedShortCodes[strings.ToLower(code)]; reserved {
		return ErrReservedShortCode
	}

	return nil
}

func (s *URLService) CreateShortCode(ctx context.Context, originalURL string, customCode string) (CreatedURL, error) {
	trimmedCode := strings.TrimSpace(customCode)
	userID, isAuthenticated := UserIDFromContext(ctx)

	if trimmedCode != "" && !isAuthenticated {
		return CreatedURL{}, ErrUnauthorizedCustomCode
	}

	validURL, err := validateOriginalURL(originalURL)
	if err != nil {
		return CreatedURL{}, err
	}

	var userUUID pgtype.UUID
	var expiresAt pgtype.Timestamptz

	if isAuthenticated {
		userUUID = pgtype.UUID{Bytes: userID, Valid: true}
		expiresAt = pgtype.Timestamptz{Valid: false}
	} else {
		expiresAt = pgtype.Timestamptz{
			Time:  time.Now().Add(7 * 24 * time.Hour),
			Valid: true,
		}
	}

	if trimmedCode != "" {
		if err := validateCustomCode(trimmedCode); err != nil {
			return CreatedURL{}, err
		}

		createdURL, err := s.repo.CreateURL(ctx, repository.CreateURLParams{
			OriginalUrl: validURL,
			ShortCode:   trimmedCode,
			UserID:      userUUID,
			ExpiresAt:   expiresAt,
		})
		if err != nil {
			if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok {
				if pgErr.SQLState() == uniqueViolation && pgErr.ConstraintName == "urls_short_code_unique" {
					return CreatedURL{}, ErrShortCodeAlreadyTaken
				}
			}
			return CreatedURL{}, fmt.Errorf("could not insert URL to database: %w", err)
		}

		var exp *time.Time
		if createdURL.ExpiresAt.Valid {
			exp = &createdURL.ExpiresAt.Time
		}

		return CreatedURL{
			ShortCode: createdURL.ShortCode,
			ExpiresAt: exp,
		}, nil
	}

	// Try to create and store short code, up to the defined number of attempts
	for range maxRetries {
		shortCode, err := s.generator.GenerateShortCode()
		if err != nil {
			return CreatedURL{}, fmt.Errorf("error generating short code: %w", err)
		}

		createdURL, err := s.repo.CreateURL(ctx, repository.CreateURLParams{
			OriginalUrl: validURL,
			ShortCode:   shortCode,
			UserID:      userUUID,
			ExpiresAt:   expiresAt,
		})
		if err != nil {
			if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok {
				if pgErr.SQLState() == uniqueViolation && pgErr.ConstraintName == "urls_short_code_unique" {
					continue
				}
			}
			return CreatedURL{}, fmt.Errorf("could not insert URL to database: %w", err)
		}

		var exp *time.Time
		if createdURL.ExpiresAt.Valid {
			exp = &createdURL.ExpiresAt.Time
		}

		return CreatedURL{
			ShortCode: createdURL.ShortCode,
			ExpiresAt: exp,
		}, nil
	}
	return CreatedURL{}, ErrCouldNotGenerateUniqueShortCode
}

func (s *URLService) ResolveShortCode(ctx context.Context, shortCode string) (string, error) {
	retrievedURL, err := s.repo.GetURL(ctx, shortCode)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrNoURLFound
		}

		return "", fmt.Errorf("error retrieving URL: %w", err)
	}

	if err := s.repo.IncrementClickCount(ctx, shortCode); err != nil {
		return "", fmt.Errorf("error incrementing click count: %w", err)
	}

	return retrievedURL, nil
}

func (s *URLService) GetURLStats(ctx context.Context, shortCode string) (repository.GetURLStatsRow, error) {
	stats, err := s.repo.GetURLStats(ctx, shortCode)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return repository.GetURLStatsRow{}, ErrNoURLFound
		}

		return repository.GetURLStatsRow{}, fmt.Errorf("error retrieving URL: %w", err)
	}

	return stats, nil
}

func (s *URLService) GetURLsByUserID(ctx context.Context, userID uuid.UUID) ([]UserURL, error) {
	rows, err := s.repo.GetURLsByUserID(ctx, pgtype.UUID{Bytes: userID, Valid: true})
	if err != nil {
		return nil, fmt.Errorf("error retrieving URLs for user: %w", err)
	}

	result := make([]UserURL, 0, len(rows))
	for _, row := range rows {
		result = append(result, UserURL{
			OriginalURL: row.OriginalUrl,
			ShortCode:   row.ShortCode,
			CreatedAt:   row.CreatedAt.Time,
			ClickCount:  int(row.ClickCount),
		})
	}

	return result, nil
}

func extractShortCode(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	if strings.Contains(s, "://") {
		u, err := url.Parse(s)
		if err != nil {
			return ""
		}
		s = u.Path // ignore host, query and fragment
	}
	s = strings.Trim(s, "/")
	if i := strings.LastIndex(s, "/"); i >= 0 {
		s = s[i+1:]
	}
	return strings.TrimSpace(s)
}

func (s *URLService) ClaimURLs(ctx context.Context, userID uuid.UUID, shortCodes []string) ([]string, error) {
	if userID == uuid.Nil {
		return nil, ErrInvalidUserID
	}
	if len(shortCodes) == 0 {
		return []string{}, nil
	}

	seen := make(map[string]struct{}, len(shortCodes))
	cleanedCodes := make([]string, 0, len(shortCodes))

	for _, raw := range shortCodes {
		code := extractShortCode(raw)
		if code == "" {
			continue
		}
		if _, exists := seen[code]; !exists {
			seen[code] = struct{}{}
			cleanedCodes = append(cleanedCodes, code)
		}
	}

	if len(cleanedCodes) == 0 {
		return []string{}, nil
	}

	claimed, err := s.repo.ClaimURLsByShortCodes(ctx, repository.ClaimURLsByShortCodesParams{
		UserID:     pgtype.UUID{Bytes: userID, Valid: true},
		ShortCodes: cleanedCodes,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to claim URLs: %w", err)
	}

	if claimed == nil {
		return []string{}, nil
	}

	return claimed, nil
}

func (s *URLService) StartExpiredURLsCleanup(ctx context.Context, interval time.Duration, logger *slog.Logger) {
	if logger == nil {
		logger = slog.Default()
	}
	if interval <= 0 {
		interval = 12 * time.Hour
	}

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	// Initial cleanup
	if err := s.repo.DeleteExpiredURLs(ctx); err != nil && !errors.Is(err, context.Canceled) {
		logger.Error(
			"failed initial cleanup of expired URLs",
			slog.Any("error", err),
		)
	}

	// Following cleanups
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := s.repo.DeleteExpiredURLs(ctx); err != nil && !errors.Is(err, context.Canceled) {
				logger.Error(
					"failed periodic cleanup of expired URLs",
					slog.Any("error", err),
				)
			}
		}
	}
}

func (s *URLService) DeleteURLByShortCode(ctx context.Context, shortCode string, userID uuid.UUID) error {
	if userID == uuid.Nil {
		return ErrInvalidUserID
	}

	rows, err := s.repo.DeleteURLByShortCode(ctx, repository.DeleteURLByShortCodeParams{
		ShortCode: strings.TrimSpace(shortCode),
		UserID:    pgtype.UUID{Bytes: userID, Valid: true},
	})

	if err != nil {
		return fmt.Errorf("could not delete URL: %w", err)
	}

	if rows == 0 {
		return ErrNoURLFound
	}

	return nil
}

func (s *URLService) UpdateURLByShortCode(ctx context.Context, shortCode string, newOriginalURL string, userID uuid.UUID) (UserURL, error) {
	if userID == uuid.Nil {
		return UserURL{}, ErrInvalidUserID
	}

	trimmedCode := strings.TrimSpace(shortCode)
	if trimmedCode == "" {
		return UserURL{}, ErrNoURLFound
	}

	validURL, err := validateOriginalURL(newOriginalURL)
	if err != nil {
		return UserURL{}, err
	}

	row, err := s.repo.UpdateURLByShortCode(ctx, repository.UpdateURLByShortCodeParams{
		OriginalUrl: validURL,
		ShortCode:   trimmedCode,
		UserID:      pgtype.UUID{Bytes: userID, Valid: true},
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return UserURL{}, ErrNoURLFound
		}
		return UserURL{}, fmt.Errorf("could not update URL: %w", err)
	}

	return UserURL{
		OriginalURL: row.OriginalUrl,
		ShortCode:   row.ShortCode,
		CreatedAt:   row.CreatedAt.Time,
		ClickCount:  int(row.ClickCount),
	}, nil
}
