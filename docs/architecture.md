# Architecture

## Overview

CloseLinkit is a URL shortening service composed of a Go backend, a React frontend and a PostgreSQL database.

The system exposes a REST API and a web client that allows users to create, retrieve and resolve shortened URLs.

---

## Technology Stack

| Component | Technology |
|----------|------------|
| Backend | Go (net/http) |
| Frontend | React + TypeScript + Vite |
| Web Server & Reverse Proxy | Nginx (nginxinc/nginx-unprivileged) |
| Database | PostgreSQL |
| SQL Code Generation | sqlc |
| Migrations Tool | goose (CLI + embedded Go migrator) |
| Security & Auth | Argon2id, JWT (golang-jwt/jwt/v5), Cloudflare Origin TLS |
| Containerization | Docker Compose, Distroless Static (ADR 0011), Nginx Alpine (ADR 0012) |
| Infrastructure as Code | Terraform (`>= 1.6.0`), AWS (`VPC`, `EC2`, `RDS`, `SSM`, `IAM OIDC`) |
| CI/CD | GitHub Actions, AWS OIDC, SSM Run Command |

---

## System Components

### Backend (Go)

Implements the REST API, business logic, security/auth primitives, and communication with the database.

### Frontend (React + Nginx)

Provides the graphical user interface (GUI).
- **Development**: Runs via Vite development server (`Dockerfile.dev`) with Hot Module Replacement (HMR).
- **Production**: Packaged into a multi-stage Docker container (`frontend/Dockerfile`) using `nginxinc/nginx-unprivileged:1.30.5-alpine3.24` (ADR 0012). Nginx terminates TLS on port `8443` (`http2 on;`, TLSv1.2/TLSv1.3) using a Cloudflare Origin Certificate (ADR 0013), serves the compiled SPA assets (with 1-year immutable caching on `/assets/` and exact SPA route matches for `/login` and `/signup`), restores the client IP from `CF-Connecting-IP`, and acts as a reverse proxy forwarding `/api/`, short URLs (`~ "^/[a-zA-Z0-9][a-zA-Z0-9_-]{1,30}[a-zA-Z0-9]$"`, ADR 0015), and documentation (`/docs/`, `/openapi.yaml`) to the backend upstream (`API_UPSTREAM`).

### PostgreSQL

Persists application data.

### Docker Compose

Provides the local development environment by orchestrating the application services.

---

## Backend Layers

### Handler Layer

Receives HTTP requests, validates input, invokes the service layer, and builds HTTP responses.

### Middleware Layer

Provides cross-cutting HTTP request handling:
- **`ClientIP`**: Resolves the client IP once per request and stores it in context (`clientIPKey`). When `TRUST_PROXY=true`, it parses and validates the `X-Real-IP` header forwarded by Nginx (which itself restores the visitor IP from Cloudflare's `CF-Connecting-IP` header when traffic arrives from trusted Cloudflare IPv4 CIDRs); otherwise it falls back to the connection's `RemoteAddr` to prevent IP spoofing.
- **`RequestLogging`**: Structured JSON logging of request status, duration, and client IP via `GetClientIP`.
- **`RateLimiting`**: Token bucket rate limiting partitioned by client IP via `GetClientIP`.
- **`RequireAuth` & `OptionalAuth`**: JWT validation and context injection.
- **`CORSMiddleware`**: Cross-origin policy enforcement.
- **`Recover` & `RequestID`**: Panic safety and end-to-end request tracing UUIDs.

### Service Layer

Implements the application's business logic, user authentication, URL claiming, and coordinates domain operations.

### Security Layer

Provides Argon2id password hashing and constant-time verification against timing attacks, as well as JWT access and refresh token generation and cryptographic validation (`internal/security/`).

### Repository Layer

Provides database access through SQLC-generated queries.

### Database & Migrations (PostgreSQL + Goose)

Persists application data. Schema migrations live in `server/db/migrations/` and are both runnable locally via the Goose CLI (`make migrate-up`) and embedded into the Go binary via `//go:embed migrations/*.sql` (`server/db/embed.go`, `server/db/migrate.go`). Running the API binary with `-migrate` executes `db.MigrateUp` and exits, enabling the Distroless container to migrate private RDS instances from inside the VPC.

---

## Authentication

CloseLinkit uses short-lived JWT access tokens and rotating refresh tokens.
See ADR 0010 for the rationale.

### Flow

```text
Login / Register
  Client ── POST /api/v1/auth/login ──▶ API
  Client ◀── access_token (JSON body) + refresh_token (HttpOnly cookie) ── API

Authenticated request
  Client ── Authorization: Bearer <access_token> ──▶ API

Session restore / token expiry
  Client ── POST /api/v1/auth/refresh (cookie sent automatically) ──▶ API
  Client ◀── new access_token + user + rotated refresh cookie ── API

Logout
  Client ── POST /api/v1/auth/logout ──▶ API (revokes token, clears cookie)
```

### Token storage
- The access token is kept only in memory on the client (never in localStorage).
- The refresh token is an opaque random value; only its SHA-256 hash is stored in
  PostgreSQL. The cookie is HttpOnly, Secure, SameSite, scoped to `Path=/api/v1/auth`.
- Each refresh revokes the used token and issues a new one (rotation).
- Expired refresh tokens are deleted by an hourly background job.

### Route protection
| Route | Middleware | Behavior |
|-------|-----------|----------|
| `POST /api/v1/shorten` | `OptionalAuth` | Anonymous: URL expires in 7 days (random code only). Authenticated: permanent, owned by the user, optional `custom_code` (3–32 chars). |
| `GET /api/v1/urls` | `RequireAuth` | Lists the authenticated user's URLs. |
| `POST /api/v1/urls/claim` | `RequireAuth` | Transfers anonymous URLs to the user. |
| `PATCH /api/v1/urls/{shortCode}` | `RequireAuth` | Updates the destination URL (`original_url`) of a shortened URL owned by the authenticated user. |
| `DELETE /api/v1/urls/{shortCode}` | `RequireAuth` | Deletes a shortened URL owned by the authenticated user. |
| `GET /api/v1/{shortCode}/stats` | `RequireAuth` | Retrieves access counts and statistics for a short code. |

### Claiming anonymous URLs
Guests keep their links in localStorage (`history`). After login, registration, or
session restore, the client sends the short codes to `POST /api/v1/urls/claim`. The
backend assigns ownership only to URLs with no owner and clears their expiration.

---

## Request Flow

```text
                     Browser / Client
                            │
                            ▼ (HTTPS:443)
                     Cloudflare Edge
                 (sets CF-Connecting-IP)
                            │
                            ▼ (HTTPS:443 -> Container:8443)
              Nginx Container (TLS + Reverse Proxy)
              ┌─────────────┴─────────────┐
              │                           │
         [SPA / Assets]          [/api/, /{shortCode}, /docs/]
              │                           │ (HTTP:8080, Private VPC, X-Real-IP)
              ▼                           ▼
      Static Files / HTML          Go Handler Layer
                                          │
                                          ▼
                                    Service Layer
                                          │
                                          ▼
                                   Repository Layer
                                          │
                                          ▼ (PostgreSQL:5432, Private VPC)
                                    AWS RDS / PostgreSQL
```

The response follows the same path in reverse.

---

## Roadmap

### Implemented
- User authentication (JWT + refresh tokens), user accounts, per-user URL listing
- Anonymous URL expiration (7 days) and claiming
- User URL editing (`PATCH /api/v1/urls/{shortCode}`), deletion (`DELETE /api/v1/urls/{shortCode}`), custom short URLs (ADR 0015), and protected analytics (`GET /api/v1/{shortCode}/stats`)
- Hardened Distroless runtime image for API (ADR 0011) with embedded Goose migrations (`-migrate`)
- Unprivileged Nginx runtime image for frontend with TLS termination and reverse proxy (ADR 0012, ADR 0013)

### Planned
- Per-link detailed analytics (click history / referrers)

## Infrastructure

### Implemented
- CI: backend (tests, golangci-lint, govulncheck), frontend (tests, lint, format check),
  secrets scan.
- Minimal static distroless runtime image (`gcr.io/distroless/static-debian13:nonroot`, ADR 0011).
- Unprivileged Nginx runtime image for frontend (`nginxinc/nginx-unprivileged:1.30.5-alpine3.24`, ADR 0012) configured for TLSv1.2/1.3 (`listen 8443 ssl;`, `EXPOSE 8443`, HTTP/2) with Cloudflare Origin Certificate and `/assets/` immutable caching.
- CI/CD via GitHub Actions (`docker-publish.yaml`, ADR 0014):
  - Path-filtered container build checks on pull requests; builds and publishes `closelinkit-api` and `closelinkit-frontend` to GHCR on `v*.*.*` tags.
  - Automated `deploy` job gated on `!cancelled() && needs.api.result == 'success' && needs.frontend.result == 'success'` on `refs/tags/v*` pushes (avoiding skips from PR path-filter jobs), using OIDC (`aws-actions/configure-aws-credentials@v6.3.3` assuming `closelinkit-github-deploy-role`), serialized via `concurrency: deploy-production`, with strict semver validation (`X.Y.Z`).
  - Sequential rollout over AWS SSM Run Command (`AWS-RunShellScript`, polling up to 5 minutes): updates `IMAGE_TAG` and deploys `closelinkit-api` (with `-migrate`) first, then `closelinkit-web`, pruning dangling images on both hosts.
- AWS Infrastructure as Code with Terraform (`infra/`, ADR 0013, ADR 0014):
  - VPC (`10.0.0.0/16`) with public subnet (`web` + NAT Gateway), private API subnet (`api`), and dual-AZ private DB subnets (`db_a`, `db_b`).
  - Frontend EC2 instance (`t3.micro`, public subnet + Elastic IP) running Nginx TLS reverse proxy and React SPA (`deploy/compose.web.yaml`, `443:8443`).
  - Backend API EC2 instance (`t3.micro`, private subnet) running minimal Go Distroless container (`deploy/compose.api.yaml`, `8080:8080`) with automated `-migrate` execution on boot.
  - Managed AWS RDS PostgreSQL 18 (`db.t4g.micro`, encrypted `gp3`) accessible only from the API Security Group.
  - Tiered least-privilege Security Groups (web ingress `443` restricted to Cloudflare IPv4 CIDRs; no SSH port `22`).
  - Secrets stored in AWS SSM Parameter Store (`SecureString`) and administrative access via AWS SSM Session Manager.
  - GitHub OIDC identity provider and scoped IAM deployment role (`infra/cd.tf`) restricted to `refs/tags/v*`, with `ssm:SendCommand` scoped to `AWS-RunShellScript` and the `api`/`web` instance ARNs.

### CD Release Flow

```text
git push origin vX.Y.Z
        │
        ▼
GitHub Actions: api + frontend jobs (build & push to GHCR)
        │
        ▼
GitHub Actions: deploy job (concurrency: deploy-production)
  - OIDC AssumeRoleWithWebIdentity -> closelinkit-github-deploy-role
  - Validate semver X.Y.Z & resolve running instances by tag:Name
        │
        ├──▶ 1. SSM SendCommand -> closelinkit-api (private subnet)
        │       IMAGE_TAG update -> pull -> api -migrate -> up -d -> image prune
        │
        └──▶ 2. SSM SendCommand -> closelinkit-web (public subnet)
                IMAGE_TAG update -> pull -> up -d -> image prune
```

### Planned
- Kubernetes manifests