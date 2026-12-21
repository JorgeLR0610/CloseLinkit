# Changelog

## v0.5.0 (released)
- Added destination URL editing (`PATCH /api/v1/urls/{shortCode}`) and optional custom short codes (`custom_code` on `POST /api/v1/shorten`, 3–32 chars) for authenticated users, backed by Goose migration `006_expand_short_code_length.sql`, inline UI controls, and updated Nginx routing (ADR 0015).

## v0.4.3 (released)
- Fixed the `deploy` job condition in `.github/workflows/docker-publish.yaml` to explicitly check `!cancelled()`, `needs.api.result == 'success'`, and `needs.frontend.result == 'success'` on `v*.*.*` tag pushes, preventing skipped deployments caused by skipped PR path-filter jobs.

## v0.4.2 (released)
- Implemented automated Continuous Deployment (CD) to AWS via GitHub Actions (`.github/workflows/docker-publish.yaml`, ADR 0014): on `v*.*.*` tag pushes after building and pushing GHCR images, assumes an IAM role via OIDC (`aws-actions/configure-aws-credentials@v6.3.3`), validates strict semver `X.Y.Z`, serializes deployments under `deploy-production`, updates `IMAGE_TAG` sequentially over SSM Run Command on `closelinkit-api` (with `-migrate`) then `closelinkit-web`, and prunes dangling images.
- Added Terraform CD resources (`infra/cd.tf`, `infra/variables.tf`, `infra/outputs.tf`): GitHub Actions OIDC identity provider, `closelinkit-github-deploy-role` restricted to `refs/tags/v*`, scoped `closelinkit-github-deploy-policy`, `github_repository` variable, and `github_deploy_role_arn` output.
- Updated dependencies: Go builder image `golang:1.26.12`, `goose/v3` `v3.30.2`, `golang.org/x/crypto` `v0.61.0`, `golang.org/x/vuln` `v1.11.0`, and frontend packages (`vite` `8.4.2`, `react-router` `8.5.4`, `msw` `3.0.10`, `jsdom` `31.3.0`, `oxlint` `1.97.0`, `oxfmt` `0.82.0`, `@testing-library/user-event` `14.6.15`, `@types/node` `24.19.5`).

## v0.4.1 (released)
- Fixed Nginx TLS listener directive (`frontend/default.conf.template`: `listen 8443 ssl;`) and updated `frontend/Dockerfile` (`EXPOSE 8443`).

## v0.4.0 (released)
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