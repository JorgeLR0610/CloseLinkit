# Development Decisions

This file contains recent implementation decisions that are important
for continuity but do not necessarily warrant a formal ADR yet.

## Current Decisions

### URL Validation

The backend only accepts `http` and `https` URLs.

Thus, hosts such as:

* loopback addresses
* private IP addresses
* link-local addresses

are rejected.

This behavior is part of the current application behavior and should
not be changed unintentionally.

### Short Code Collision Handling

Short code generation is probabilistic.

The service attempts to insert the generated short code into PostgreSQL
and retries when the database reports the expected unique constraint
violation.

The current maximum retry count is 5.

### Anonymous URL Expiration

Anonymous URLs get `expires_at = now + 7 days` on creation. Authenticated URLs have
`expires_at IS NULL`. `GetURL` filters expired rows, and a cleanup job
(`StartExpiredURLsCleanup`, every 12h) deletes them.

### URL Claiming

`POST /api/v1/urls/claim` runs a single atomic update:
`WHERE short_code = ANY(...) AND user_id IS NULL`, so URLs owned by someone else are
never modified. It sets `user_id` and clears `expires_at`. The client removes the
`history` key from localStorage only after a successful response. Claiming runs on
login, registration auto-login, and session restore.

### Single Route for Guests and Users

`/` shows localStorage links for guests and API links for authenticated users.

### URL Deletion Semantics

`DELETE /api/v1/urls/{shortCode}` performs an atomic delete with `WHERE short_code = $1 AND user_id = $2`.
If 0 rows are affected, the service returns `404 Not Found` rather than `403 Forbidden` to prevent
leaking whether a URL exists under another user's account.

### Timing Attack Mitigation in Login

When an email is not found in the database during login, the service executes a simulated Argon2id
password hash verification with a dummy hash before returning 401. This produces consistent execution
times and prevents email enumeration via timing discrepancies.

### Frontend Production Containerization & Reverse Proxy

The production frontend is packaged into a Docker container (`frontend/Dockerfile`) using unprivileged
Nginx (`nginxinc/nginx-unprivileged:1.30.5-alpine3.24`, ADR 0012). It serves the compiled React SPA assets
and acts as a reverse proxy forwarding `/api/`, 7-character short codes (`~ "^/[a-zA-Z0-9]{7}$"`), and
Swagger documentation (`/docs/`, `/openapi.yaml`) to the Go backend upstream (`API_UPSTREAM`). This allows
same-origin cookie handling without CORS complexity and unifies containerized deployment on EC2.

### AWS Multi-Tier EC2 + RDS + Cloudflare TLS Topology

Production deployment isolates tiers across distinct AWS infrastructure resources provisioned by Terraform (`infra/`, ADR 0013) within a single VPC (`10.0.0.0/16`):
- **Frontend EC2 Instance (`t3.micro`, Public Subnet + Elastic IP)**: Runs `deploy/compose.web.yaml` (unprivileged Nginx + React SPA) mapping port `443:8443` with HTTP/2 and TLSv1.2/TLSv1.3 using a Cloudflare Origin Certificate mounted at `/etc/nginx/certs`. Ingress TCP `443` is restricted to Cloudflare's published IPv4 CIDR ranges (no port `80` or SSH `22`).
- **Backend API EC2 Instance (`t3.micro`, Private Subnet)**: Runs `deploy/compose.api.yaml` (Go Distroless API container) exposing port `8080:8080` with outbound egress via a NAT Gateway. Security Group rules restrict inbound TCP `8080` to the Frontend Security Group (`closelinkit-web`) only.
- **AWS RDS PostgreSQL 18 (`db.t4g.micro`, Private DB Subnets)**: Managed database instance accessible on port `5432` only by the Backend API Security Group (`closelinkit-api`), with backups and deletion protection disabled in `infra/rds.tf` to allow fast `terraform destroy` during testing.
- **Secrets & Shell Access**: Secrets (`db_url`, `jwt_secret`, `origin_cert`, `origin_key`) are stored as `SecureString` parameters in AWS SSM Parameter Store and injected by `user_data` on boot. Both EC2 instances use IAM instance profiles with `AmazonSSMManagedInstanceCore` for shell access via AWS SSM Session Manager without SSH.
- **Inter-service Communication (`API_UPSTREAM`)**: Because both EC2 instances reside within the same VPC, `API_UPSTREAM` specifies the private IP of the API instance and must include `:8080` (e.g., `<api_private_ip>:8080`).
- **Public Short Links (`BASE_URL`) & Cookie Security (`COOKIE_SECURE`)**: `BASE_URL` and `ALLOWED_ORIGINS` point to the public HTTPS origin behind Cloudflare (e.g., `https://closelinkit.example.com`), and `COOKIE_SECURE=true` is enabled for TLS-terminated production traffic.

### Embedded Database Migrations (`-migrate` Flag)

Goose SQL migrations (`server/db/migrations/*.sql`) are embedded into the Go binary via `//go:embed` (`server/db/embed.go`, `server/db/migrate.go`). Passing `-migrate` (`docker compose run --rm api -migrate`) executes `db.MigrateUp` with a 2-minute timeout and exits. This allows the Distroless API container inside the private subnet to apply schema migrations automatically during `user_data` bootstrap without installing Go/Goose on the host or exposing RDS port `5432` externally.

### Client IP Resolution and Proxy Trusting (`TRUST_PROXY`)

Client IP extraction spans Cloudflare, Nginx, and Go (`server/internal/middleware/clientIP.go`):
- **Cloudflare -> Nginx**: `frontend/default.conf.template` trusts Cloudflare's IPv4 CIDR ranges (`set_real_ip_from`), extracts the visitor IP from `real_ip_header CF-Connecting-IP;`, and forwards `proxy_set_header X-Real-IP $remote_addr;` to the API upstream.
- **Proxy Trusting Flag**: Controlled via the boolean environment variable `TRUST_PROXY=true|false` (evaluated once in `main.go`).
- **IP Validation & Security**: When `TRUST_PROXY=true`, the `X-Real-IP` header is parsed with `net.ParseIP`. Only valid IP addresses are accepted; malformed headers automatically fall back to the connection's `RemoteAddr`.
- **Untrusted / Development Environments**: When `TRUST_PROXY=false` (default in dev), `X-Real-IP` is ignored, preventing IP spoofing from clients sending arbitrary headers directly to the API.
- **Context Propagation**: Resolved IP is stored in `r.Context()` with `clientIPKey{}`. Consumers (`RateLimiting`, `RequestLogging`) access it via `GetClientIP(r)`, which safely falls back to `RemoteAddr` when the middleware was not invoked (e.g. in isolated unit tests).

### Automated CD via GitHub Actions OIDC + AWS SSM (`infra/cd.tf`, ADR 0014)

Application rollouts after initial Terraform bootstrap are automated in `.github/workflows/docker-publish.yaml` (`deploy` job):
- **Keyless Auth & Tag Gating**: Uses GitHub Actions OIDC (`id-token: write`) to assume `closelinkit-github-deploy-role` with no static IAM keys. The trust policy locks `sub` to `repo:${var.github_repository}:ref:refs/tags/v*` (case-sensitive), preventing branch pushes or PRs from deploying.
- **Transport without SSH**: Reaches both the private API instance and the public Web instance via `ssm:SendCommand` (`AWS-RunShellScript`, scoped to the two exact EC2 instance ARNs), avoiding SSH port `22` or a bastion host. (`ec2:DescribeInstances` and `ssm:GetCommandInvocation` stay `*` as required by AWS.)
- **Serialization & Ordering**: `concurrency: { group: deploy-production, cancel-in-progress: false }` prevents overlapping deployments. The workflow strictly validates `IMAGE_TAG` as `X.Y.Z`, deploys `closelinkit-api` first (updating `.env`, pulling, running `api -migrate`, restarting, pruning dangling images), and then deploys `closelinkit-web`.
- **Configuration Coupling**: Requires GitHub Actions repository variables `AWS_DEPLOY_ROLE_ARN` and `AWS_REGION`, plus unique running EC2 `Name` tags `closelinkit-api` and `closelinkit-web`.

### Custom Short Codes & Destination URL Editing (ADR 0015)

- **Schema & Generator Separation**: Goose migration `006_expand_short_code_length.sql` widens `urls.short_code` from `VARCHAR(7)` to `VARCHAR(32)`. Custom aliases do **not** reuse `ShortCodeGenerator`; the generator continues producing 7-character Base62 codes when `custom_code` is omitted or blank.
- **Custom Code Validation & Access**: Only authenticated users may supply `custom_code` on `POST /api/v1/shorten` (guests receive `401 Unauthorized`). Aliases must match `^[a-zA-Z0-9][a-zA-Z0-9_-]{1,30}[a-zA-Z0-9]$` (3–32 chars, case-sensitive), must not match case-insensitive reserved route words (`login`, `signup`, `api`, `docs`, `assets`, etc. → `400 Bad Request`), and return `409 Conflict` without retrying if already taken.
- **Destination Editing Semantics**: `PATCH /api/v1/urls/{shortCode}` (`RequireAuth`, `PATCH` enabled in `CORSMiddleware`) updates only `original_url` via `WHERE short_code = $2 AND user_id = $3`, keeping `short_code`, `click_count`, and `created_at` intact. Returns `404 Not Found` (not `403`) if 0 rows match, matching `DELETE` anti-enumeration semantics.
- **Nginx Precedence**: `frontend/default.conf.template` defines exact `location = /login` and `location = /signup` blocks ahead of the broadened short-code regex (`^/[a-zA-Z0-9][a-zA-Z0-9_-]{1,30}[a-zA-Z0-9]$`) so SPA reloads never proxy to the Go redirect handler.

## Pending Decisions

* None currently.