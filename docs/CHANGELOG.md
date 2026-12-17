# Changelog

## v0.4.0
- Added AWS Infrastructure as Code with Terraform (`infra/`, ADR 0013): VPC with public/private subnets, NAT Gateway, tiered Security Groups, AWS RDS PostgreSQL 18, `t3.micro` EC2 instances for API (private subnet) and Web (public subnet + Elastic IP), IAM instance profiles with SSM Session Manager, and SSM Parameter Store secrets.
- Configured Nginx (`frontend/default.conf.template`, `deploy/compose.web.yaml`) for HTTPS/TLS termination on port `8443` (mapped `443:8443`) with HTTP/2 and Cloudflare Origin Certificates, restricting web ingress to Cloudflare IPv4 ranges.
- Added Cloudflare real client IP restoration in Nginx (`set_real_ip_from` + `CF-Connecting-IP` forwarded as `X-Real-IP`) and 1-year immutable caching for `/assets/`.
- Embedded Goose SQL migrations into the Go binary (`server/db/embed.go`, `server/db/migrate.go`) and added the `-migrate` CLI flag (`server/cmd/CloseLinkit/main.go`) so the Distroless API container applies migrations automatically during deployment.

## v0.3.2 (released)
- Updated frontend and Go dependencies, including Node.js `24.18.1-alpine3.24` in frontend Dockerfiles and Go toolchain bumps.

## v0.3.1 (released)
- Production frontend container using unprivileged Nginx (`nginxinc/nginx-unprivileged:1.30.5-alpine3.24`, ADR 0012).
- Dynamic Nginx reverse proxy template routing `/api/`, 7-character short URLs (`~ "^/[a-zA-Z0-9]{7}$"`), and Swagger docs (`/docs/`, `/openapi.yaml`) to `${API_UPSTREAM}`.
- Multi-image GitHub Actions workflow publishing both `closelinkit-api` and `closelinkit-frontend` to GHCR on release tags with path-filtered PR checks.
- Production deployment configurations in `deploy/` for AWS EC2 (Frontend + Backend in same VPC) and AWS RDS PostgreSQL, accompanied by a step-by-step deployment guide (`deploy/README.md`).
- Added `ClientIP` middleware (`server/internal/middleware/clientIP.go`) with `TRUST_PROXY` support and `X-Real-IP` Nginx header forwarding for accurate client IP resolution in rate limiting and request logging.