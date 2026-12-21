# ADR 0015: Custom Short Codes and Destination URL Editing

## Status

Accepted

## Context

In [ADR 0005](0005-use-fixed-length-short-codes.md), CloseLinkit defined `urls.short_code` as `VARCHAR(7)` for fixed-length Base62 auto-generated codes, and in [ADR 0012](0012-dockerize-frontend-with-nginx-reverse-proxy.md) Nginx forwarded only 7-character Base62 routes (`^/[a-zA-Z0-9]{7}$`) to the Go API.

As the product matured for authenticated users, two high-value link management capabilities were needed:

1. **Custom short codes (aliases):** Authenticated users want memorable, human-readable links (e.g., `/my-portfolio`, `/release_2026`) while keeping 7-character random Base62 generation as the default for guests and for users who omit a custom alias.
2. **Destination URL editing:** Authenticated users need to update the target URL (`original_url`) of an existing shortened link without breaking already-shared short URLs or resetting analytics (`click_count`, `created_at`).

Supporting variable-length custom codes introduces three constraints that must be addressed coherently across database, API, and reverse proxy layers:

- The database column `urls.short_code` must expand beyond `VARCHAR(7)` via a forward-only Goose migration.
- User-chosen aliases must not collide with SPA routes (`/login`, `/signup`), API/docs prefixes (`/api`, `/docs`, `/assets`), or other users' existing short codes.
- Nginx must proxy custom aliases to the Go backend while still serving the React SPA for `/login` and `/signup` on hard reloads.

## Decision

1. **Schema Expansion (`server/db/migrations/006_expand_short_code_length.sql`)**:
   Expand `urls.short_code` from `VARCHAR(7)` to `VARCHAR(32)`. Auto-generated short codes remain 7 Base62 characters via `ShortCodeGenerator`, which is not reused for custom codes.

2. **Custom Short Codes on `POST /api/v1/shorten`**:
   - Accept an optional `custom_code` field in `CreateURLRequest`.
   - Restrict `custom_code` to authenticated users only; unauthenticated requests providing a non-empty `custom_code` fail with `401 Unauthorized`.
   - Validate format with `^[a-zA-Z0-9][a-zA-Z0-9_-]{1,30}[a-zA-Z0-9]$` (3–32 characters, alphanumeric, hyphens, underscores, starting and ending with an alphanumeric character).
   - Keep `short_code` matching case-sensitive (preserving compatibility with existing Base62 codes), while blocking reserved application/infrastructure keywords (`login`, `signup`, `register`, `logout`, `api`, `docs`, `assets`, `static`, `urls`, `shorten`, `stats`, `auth`, `oauth`, `admin`, `dashboard`, `settings`, `profile`, `health`, `healthz`, `metrics`, `well-known`) **case-insensitively** (`400 Bad Request`).
   - Attempt a single insert without retry; on unique constraint violation (`urls_short_code_unique`), return `409 Conflict`.

3. **Destination URL Editing on `PATCH /api/v1/urls/{shortCode}`**:
   - Require authentication (`RequireAuth`) and add `PATCH` to `Access-Control-Allow-Methods` in `CORSMiddleware`.
   - Allow editing **only** `original_url` (validated with the same scheme and host checks used on creation); `short_code` remains immutable after creation so published links do not break.
   - Execute an atomic `UPDATE urls SET original_url = $1 WHERE short_code = $2 AND user_id = $3 RETURNING original_url, short_code, created_at, click_count`.
   - Return `404 Not Found` (never `403 Forbidden`) when 0 rows match, matching `DELETE` semantics to avoid leaking link ownership.

4. **Nginx Reverse Proxy Precedence (`frontend/default.conf.template`)**:
   - Add exact matches `location = /login` and `location = /signup` serving `/index.html`, taking precedence over regex locations.
   - Broaden the short-code proxy regex from `^/[a-zA-Z0-9]{7}$` to `^/[a-zA-Z0-9][a-zA-Z0-9_-]{1,30}[a-zA-Z0-9]$`.

## Consequences

* **Positive:**
  * **Backward compatible:** Existing 7-character Base62 links, anonymous creation flows, and callers sending only `{"url": "..."}` continue working unchanged.
  * **Stable shared links & preserved analytics:** Editing `original_url` leaves `short_code`, `click_count`, and `created_at` intact.
  * **Safe Nginx routing:** Exact matches guarantee `/login`, `/signup`, `/docs`, and `/openapi.yaml` are never misrouted to the redirect handler, while 3–32 character custom codes resolve transparently.
  * **Zero extra dependencies:** Validation uses standard Go `regexp` and existing frontend utilities (`ipaddr.js`).

* **Negative / Trade-offs:**
  * **Route maintenance coupling:** Any new top-level React SPA route (e.g., `/settings`) must be added to both the reserved short codes list and exact `location = /...` blocks in `frontend/default.conf.template`.
  * **Down-migration truncation risk:** Reverting migration `006` to `VARCHAR(7)` fails if rows with `LENGTH(short_code) > 7` exist in PostgreSQL.
  * **Immutable aliases:** Users who want a different alias must create a new link and delete the old one.
