# Current State

**Version:** v0.4.0 · **Branch:** infra/implement-iac
**Stack:** Go + PostgreSQL (Goose, sqlc) + React/TS/Vite + Nginx + Terraform (AWS). See `docs/architecture.md`.

## Done
Auth (register/login/refresh/logout), user URL listing and deletion, anonymous URL expiry
with cleanup jobs, cookie-based refresh, unified `/` view, URL claiming, stats authentication,
minimal Distroless API container (ADR 0011), production frontend container with unprivileged
Nginx TLS reverse proxy (ADR 0012, ADR 0013), multi-image GHCR publishing workflow, ClientIP
middleware with `TRUST_PROXY` and Cloudflare `CF-Connecting-IP` support, embedded Goose SQL
migrations (`-migrate` flag), and AWS Terraform IaC (`infra/`).
History: `docs/CHANGELOG.md`. Endpoints: `server/docs/openapi.yaml`.

## Active task
None (documentation aligned with `infra/implement-iac` ahead of `v0.4.0` release)

## Next steps
1. Tag and publish `v0.4.0` release.
2. Edit URLs / per-link analytics and custom aliases (open question in `agent/decisions.md`).
3. Infra: Kubernetes manifests.

## Watch out
- Cleanup goroutines (refresh tokens hourly, expired URLs every 12h) are started in
  `server/cmd/CloseLinkit/main.go`.
- `infra/rds.tf` disables backups and deletion protection for fast `terraform destroy` in test
  environments; harden before storing critical production data.
