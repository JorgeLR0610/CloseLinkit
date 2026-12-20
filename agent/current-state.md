# Current State

**Version:** v0.5.0 · **Branch:** feat/urls-customization
**Stack:** Go + PostgreSQL (Goose, sqlc) + React/TS/Vite + Nginx + Terraform (AWS) + GitHub Actions CD. See `docs/architecture.md`.

## Done
Auth (register/login/refresh/logout), user URL listing and deletion, anonymous URL expiry
with cleanup jobs, cookie-based refresh, unified `/` view, URL claiming, stats authentication,
minimal Distroless API container (ADR 0011), production frontend container with unprivileged
Nginx TLS reverse proxy (ADR 0012, ADR 0013; `listen 8443 ssl;`, `EXPOSE 8443` fix in `v0.4.1`),
multi-image GHCR publishing workflow, ClientIP middleware with `TRUST_PROXY` and Cloudflare
`CF-Connecting-IP` support, embedded Goose SQL migrations (`-migrate` flag), AWS Terraform IaC
(`infra/`), and automated keyless CD via GitHub Actions OIDC + AWS SSM Run Command (ADR 0014,
with explicit `needs.*.result == 'success'` deploy gating fixed in `v0.4.3`),
destination URL editing (`PATCH /api/v1/urls/{shortCode}`), and optional custom short codes
(`custom_code`, 3–32 chars, migration `006`, ADR 0015).
History: `docs/CHANGELOG.md`. Endpoints: `server/docs/openapi.yaml`.

## Active task
None (documentation aligned with `v0.5.0` on `feat/urls-customization`)

## Next steps
1. Merge `feat/urls-customization`, push, and tag `v0.5.0` (migration 006 runs automatically via CD `api -migrate`).
2. Per-link detailed analytics.
3. Infra: Kubernetes manifests.

## Watch out
- Cleanup goroutines (refresh tokens hourly, expired URLs every 12h) are started in
  `server/cmd/CloseLinkit/main.go`.
- `infra/rds.tf` disables backups and deletion protection for fast `terraform destroy` in test
  environments; harden before storing critical production data.
