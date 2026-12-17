# ADR 0013: AWS Terraform IaC, Embedded Migrations, and Cloudflare Origin TLS

## Status

Accepted

## Context

Following the containerization of the Go API (ADR 0011) and the React + Nginx frontend (ADR 0012), production deployments required manual provisioning of EC2 instances, security groups, RDS PostgreSQL, and environment files, as well as running Goose migrations directly from an administrator workstation over a public PostgreSQL port (`5432`). Additionally, initial deployments served plain HTTP on port `80` (`80:8080`), requiring `COOKIE_SECURE=false` for the `HttpOnly` refresh token cookie and exposing the origin IP directly to the internet.

To harden the production deployment and make it reproducible:

1. Infrastructure provisioning needed to be codified using Infrastructure as Code (Terraform) with strict network isolation between public edge, application API, and database layers.
2. Database migrations needed to run cleanly from inside the private VPC without opening RDS port `5432` to external workstations or installing Go/Goose on EC2 hosts.
3. End-to-end HTTPS encryption and real client IP preservation were needed without introducing an AWS Application Load Balancer (ALB) or exposing SSH port `22`.

## Decision

1. **AWS Infrastructure as Code (`infra/`)**:
   Provision the production stack using Terraform (`>= 1.6.0`, AWS provider `~> 5.0`) in `infra/` with tiered network isolation inside a `10.0.0.0/16` VPC (`closelinkit-vpc`):
   - **Public subnet (`10.0.1.0/24`)**: hosts the `closelinkit-web` `t3.micro` EC2 instance (with Elastic IP) and a NAT Gateway (`closelinkit-nat-gw`) for private subnet egress.
   - **Private API subnet (`10.0.2.0/24`)**: hosts the `closelinkit-api` `t3.micro` EC2 instance with no public IP, pulling GHCR images and OS packages via the NAT Gateway.
   - **Private DB subnets (`10.0.3.0/24`, `10.0.4.0/24`)**: host an encrypted, non-public **AWS RDS PostgreSQL 18** instance (`db.t4g.micro`).
   - **Tiered Security Groups**: `closelinkit-web` accepts TCP `443` **only** from Cloudflare's official IPv4 CIDR ranges; `closelinkit-api` accepts TCP `8080` **only** from `closelinkit-web`; `closelinkit-db` accepts TCP `5432` **only** from `closelinkit-api`. No SSH port (`22`) is opened on any instance.
   - **IAM & Secrets**: Secrets (`db_url`, `jwt_secret`, `origin_cert`, `origin_key`) are stored as `SecureString` parameters in **AWS SSM Parameter Store** under `/closelinkit/api/*` and `/closelinkit/web/*` with scoped IAM policies. Administrative access uses **AWS SSM Session Manager** (`AmazonSSMManagedInstanceCore`).

2. **Embedded Database Migrations (`-migrate` Flag)**:
   Embed `server/db/migrations/*.sql` into the Go binary via `//go:embed` (`server/db/embed.go`) and expose `db.MigrateUp` (`server/db/migrate.go`). Adding a `-migrate` flag in `server/cmd/CloseLinkit/main.go` lets the Distroless API container apply schema migrations on demand (`docker compose run --rm api -migrate`) inside the private VPC before starting the API service.

3. **TLS Termination with Cloudflare Origin Certificate**:
   Terminate TLS directly on the unprivileged Nginx container using a Cloudflare Origin Certificate mounted read-only at `/etc/nginx/certs` (`origin.crt` / `origin.key`, owned by UID/GID `101`).
   - `frontend/default.conf.template` listens on `8443` with `http2 on;` and `TLSv1.2 TLSv1.3` (`deploy/compose.web.yaml` maps `443:8443`).
   - Nginx trusts Cloudflare's official IPv4 CIDRs via `set_real_ip_from` and reads `real_ip_header CF-Connecting-IP;`, forwarding the true client IP in `X-Real-IP` to the Go API (`TRUST_PROXY=true`).
   - Vite fingerprinted static assets under `/assets/` are served with `expires 1y; Cache-Control "public, immutable"`.

## Consequences

* **Positive:**
  * **Defense in depth:** The API and RDS instances have no public IP addresses; only Cloudflare edge traffic on port `443` can reach the web tier, and SSH port `22` is eliminated in favor of IAM-audited SSM Session Manager.
  * **Self-contained migrations:** The Distroless container can migrate RDS from inside the private subnet without installing Goose on the host or exposing port `5432` externally.
  * **End-to-end HTTPS with `COOKIE_SECURE=true`:** Traffic between clients, Cloudflare, and Nginx is encrypted without the recurring cost of an ALB or ACM/EC2 certificate renewal automation (Cloudflare Origin Certificates support long validity lifetimes when proxied behind Cloudflare).
  * **Accurate client IP attribution:** `CF-Connecting-IP` → Nginx `X-Real-IP` → Go `ClientIP` preserves client IPs for rate limiting and request logs despite proxying through Cloudflare and Nginx.
  * **Reproducible environments:** The entire AWS topology can be provisioned or torn down cleanly with `terraform apply` / `terraform destroy`.

* **Negative / Trade-offs:**
  * **Cloudflare dependency for public traffic:** Restricting `closelinkit-web` ingress to Cloudflare IPv4 CIDRs and using a Cloudflare Origin Certificate requires Cloudflare proxy (orange cloud) in `Full (strict)` mode; direct browser access to the Elastic IP will fail TLS trust and be blocked by the security group.
  * **Test-oriented RDS defaults:** `infra/rds.tf` disables automated backups (`backup_retention_period = 0`), final snapshots (`skip_final_snapshot = true`), and deletion protection (`deletion_protection = false`) to allow fast `terraform destroy`; these must be hardened before storing critical production data.
  * **Cloudflare IP list maintenance:** The Cloudflare IPv4 CIDR lists in `infra/network.tf` and `frontend/default.conf.template` must be kept up to date if Cloudflare updates its published IP ranges.
  * **Breaking container port change on frontend:** `closelinkit-frontend` now listens on `8443` (HTTPS) and requires `/etc/nginx/certs/origin.crt` and `origin.key` at runtime rather than serving plain HTTP on `8080`.
