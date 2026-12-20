# Production Deployment Guide (AWS EC2 + RDS + Cloudflare TLS)

This directory contains the production Docker Compose configurations and environment templates to deploy **CloseLinkit** across isolated AWS infrastructure components:

- **Frontend Instance (EC2, Public Subnet + Elastic IP)**: Serves the React Single-Page Application (SPA) and terminates HTTPS/TLS via an unprivileged Nginx reverse proxy (`compose.web.yaml`, `443:8443`).
- **Backend API Instance (EC2, Private Subnet)**: Runs the compiled Go REST API in a minimal Distroless container (`compose.api.yaml`, `8080:8080`) and applies embedded Goose migrations (`-migrate`).
- **Database (AWS RDS PostgreSQL 18)**: Managed relational database inside private DB subnets.

> [!TIP]
> **Automated Provisioning & CD (Recommended):** The entire AWS topology—VPC, subnets, NAT Gateway, Security Groups, RDS, EC2 instances, SSM Parameter Store secrets, Cloudflare Origin TLS certificates, automatic `-migrate` execution, and GitHub Actions OIDC/SSM deployment role—is codified in [`infra/`](../infra/README.md) with Terraform. Once provisioned, pushing a `v*.*.*` tag automatically builds, publishes, and deploys both services via [`.github/workflows/docker-publish.yaml`](../.github/workflows/docker-publish.yaml) (see [ADR 0014](../docs/ADR/0014-github-actions-cd-oidc-ssm.md)). Use the manual steps below to understand the runtime topology or deploy onto pre-provisioned hosts.

---

## Architecture & Network Topology

```text
       Internet / Client Browser
                   │
                   ▼ (HTTPS:443)
            Cloudflare Edge (Full Strict TLS)
        (Proxied DNS, sets CF-Connecting-IP)
                   │
                   ▼ (HTTPS:443 -> Container:8443)
   ┌────────────────────────────────┐
   │  Frontend EC2 (Public Subnet)  │
   │  ┌──────────────────────────┐  │
   │  │   Nginx Reverse Proxy    │  │
   │  │      (Port 443:8443)     │  │
   │  │  - Cloudflare Origin TLS │  │
   │  │  - React SPA + /assets/  │  │
   │  │  - /api/, /{id}, /docs/  │  │
   │  └─────────────┬────────────┘  │
   └────────────────┼───────────────┘
                    │ Private VPC Subnet (HTTP:8080, X-Real-IP)
                    ▼
   ┌────────────────────────────────┐
   │  Backend EC2 (Private Subnet)  │◄─── Outbound egress via NAT Gateway
   │  ┌──────────────────────────┐  │     (GHCR pulls, dnf updates)
   │  │   Go REST API Container  │  │
   │  │      (Port 8080:8080)    │  │
   │  └─────────────┬────────────┘  │
   └────────────────┼───────────────┘
                    │ Private DB Subnets (Postgres:5432)
                    ▼
   ┌────────────────────────────────┐
   │     AWS RDS (PostgreSQL 18)    │
   └────────────────────────────────┘
```

---

## AWS Security Groups Setup

To enforce least-privilege access, configure three Security Groups within the same VPC (`10.0.0.0/16`):

### 1. Frontend Security Group (`closelinkit-web`)
| Type | Port Range | Source | Purpose |
| :--- | :--- | :--- | :--- |
| Inbound HTTPS | `443` | Cloudflare IPv4 CIDRs | Allow HTTPS traffic **only** from Cloudflare edge servers |
| Outbound | All | `0.0.0.0/0` | Standard egress |

> [!NOTE]
> Port `80` (plain HTTP) and port `22` (SSH) are **not** exposed. Administrative shell access uses **AWS SSM Session Manager** via IAM instance profiles (`AmazonSSMManagedInstanceCore`), and Cloudflare handles HTTP-to-HTTPS redirection at the edge.

### 2. Backend API Security Group (`closelinkit-api`)
| Type | Port Range | Source | Purpose |
| :--- | :--- | :--- | :--- |
| Inbound Custom TCP | `8080` | `closelinkit-web` SG | Allow traffic **only** from the Frontend EC2 instance |
| Outbound | All | `0.0.0.0/0` | GHCR image pulls and OS updates via NAT Gateway |

### 3. Database Security Group (`closelinkit-db`)
| Type | Port Range | Source | Purpose |
| :--- | :--- | :--- | :--- |
| Inbound PostgreSQL | `5432` | `closelinkit-api` SG | Allow database connections **exclusively** from Backend API |

---

## Automated Continuous Deployment (GitHub Actions + OIDC + SSM)

After provisioning the infrastructure with Terraform (`infra/cd.tf`), subsequent releases are deployed automatically with zero static AWS keys:

1. Configure two **GitHub Actions repository variables** (*Settings → Secrets and variables → Actions → Variables*):
   - `AWS_DEPLOY_ROLE_ARN` = `terraform output -raw github_deploy_role_arn`
   - `AWS_REGION` = your AWS region (e.g., `us-east-1`)
2. Push a strict semver release tag:
   ```bash
   git tag v0.5.0
   git push origin v0.5.0
   ```
3. The `docker-publish.yaml` workflow:
   - Builds and pushes `closelinkit-api` and `closelinkit-frontend` to GHCR.
   - Runs the `deploy` job only when `!cancelled()` and both `api` and `frontend` succeed, under `concurrency: deploy-production` (`cancel-in-progress: false`).
   - Assumes `closelinkit-github-deploy-role` via GitHub OIDC (restricted to `refs/tags/v*`).
   - Validates `IMAGE_TAG` matches `^[0-9]+\.[0-9]+\.[0-9]+$` and discovers running EC2 instances by `tag:Name`.
   - Executes `AWS-RunShellScript` via **SSM Run Command** sequentially (polling up to 5 minutes):
     1. **`closelinkit-api`**: updates `IMAGE_TAG` in `/opt/closelinkit/.env`, pulls images, runs `docker compose run --rm api -migrate`, runs `docker compose up -d`, and prunes dangling images.
     2. **`closelinkit-web`**: updates `IMAGE_TAG` in `/opt/closelinkit/.env`, pulls images, runs `docker compose up -d`, and prunes dangling images.

---

## Step 1: Deploy Backend API (Private EC2 Instance)

1. Connect to the Backend EC2 instance using **AWS SSM Session Manager** (or your private-network management session):
   ```bash
   aws ssm start-session --target <api-instance-id>
   ```

2. Install Docker and the Docker Compose plugin (if not already provisioned by Terraform `user_data`).

3. Create the deployment directory and copy `deploy/compose.api.yaml` as `compose.yaml`:
   ```bash
   sudo mkdir -p /opt/closelinkit
   cd /opt/closelinkit
   ```

4. Create `.env` based on `.env.api.example` with restrictive permissions (`umask 077`):
   ```env
   IMAGE_TAG=0.5.0

   # Database connection string to AWS RDS
   DB_URL=postgres://<db_user>:<db_password>@<rds_endpoint>:5432/<db_name>?sslmode=require

   # Allowed CORS Origins & Base URL (Your public HTTPS domain behind Cloudflare)
   ALLOWED_ORIGINS=https://<your-domain>
   BASE_URL=https://<your-domain>

   # Authentication Secret (Generate with: openssl rand -base64 32)
   JWT_SECRET=<32-byte-base64-secret>

   # Cookie Secure: true for HTTPS/TLS in production
   COOKIE_SECURE=true

   # Trust proxy headers (X-Real-IP) forwarded by Nginx reverse proxy
   TRUST_PROXY=true
   ```

   > [!IMPORTANT]
   > `BASE_URL` **must** match your public HTTPS origin (e.g., `https://links.example.com`). The backend uses this value to construct short links (`BASE_URL/<shortCode>`).

5. Pull the image, apply embedded Goose migrations (`001` - `005`) using the `-migrate` flag, and start the API container:
   ```bash
   docker compose pull
   docker compose run --rm api -migrate
   docker compose up -d
   ```

   Because Goose migrations are embedded directly in the Go binary (`server/db/embed.go`), no local Go toolchain or public RDS port `5432` access is required.

6. Inspect logs to verify startup:
   ```bash
   docker compose logs -f
   ```
   You should see:
   ```text
   level=INFO msg="server running" port=:8080
   ```

---

## Step 2: Deploy Frontend & Nginx TLS (Public EC2 Instance)

1. Connect to the Frontend EC2 instance via **AWS SSM Session Manager**:
   ```bash
   aws ssm start-session --target <web-instance-id>
   ```

2. Create the deployment and certificate directories:
   ```bash
   sudo mkdir -p /opt/closelinkit/certs
   cd /opt/closelinkit
   ```

3. Place your **Cloudflare Origin Certificate** and private key in `/opt/closelinkit/certs/` (`origin.crt` and `origin.key`) with ownership matching the unprivileged `nginx` user (`101:101`):
   ```bash
   sudo chown -R 101:101 /opt/closelinkit/certs
   sudo chmod 644 /opt/closelinkit/certs/origin.crt
   sudo chmod 400 /opt/closelinkit/certs/origin.key
   ```

4. Copy `deploy/compose.web.yaml` as `compose.yaml` and create `.env` based on `.env.web.example`:
   ```env
   IMAGE_TAG=0.5.0

   # Backend API target: Private IP of the API EC2 instance WITH port 8080
   API_UPSTREAM=<backend-ec2-private-ip>:8080
   ```

   > [!IMPORTANT]
   > Ensure you append `:8080` to `API_UPSTREAM`. If omitted, Nginx defaults to port `80` and proxy connections will fail.

5. Start the frontend container:
   ```bash
   docker compose up -d
   ```

6. Inspect container logs:
   ```bash
   docker compose logs -f
   ```

7. In Cloudflare DNS/SSL settings:
   - Point your domain `A` record to the Frontend Elastic IP (`web_public_ip`) with **Proxy status: Proxied** (orange cloud).
   - Set SSL/TLS encryption mode to **Full (strict)**.

---

## Step 3: Verification & End-to-End Testing

1. **Frontend UI**: Open `https://<your-domain>` in your browser. The React SPA should load over HTTPS with valid Cloudflare edge TLS.
2. **Shorten a URL**: Submit a URL in the UI. The generated short URL should use `https://<your-domain>/<shortCode>`.
3. **Redirect Resolution**: Visit the generated short URL. Cloudflare passes `CF-Connecting-IP` to Nginx (`8443`), Nginx restores the client IP into `X-Real-IP` and proxies to the Go API (`8080`), which responds with HTTP `302` to the target URL.
4. **Authentication**: Register or log in to an account. Check browser DevTools -> Application -> Cookies to confirm the `HttpOnly`, `Secure` `refresh_token` cookie is set on `/api/v1/auth`.
5. **Interactive Swagger Docs**: Navigate to `https://<your-domain>/docs/` to inspect the Swagger UI and OpenAPI specification loaded via the reverse proxy.

---

## Troubleshooting

- **502 Bad Gateway on `/api/` or short codes:**
  - Verify the Backend API container is running on port `8080` via SSM Session Manager (`docker compose logs`).
  - Confirm `API_UPSTREAM` includes `:8080` (e.g., `10.0.2.x:8080`).
  - Verify `closelinkit-api` Security Group permits inbound TCP `8080` from `closelinkit-web`.
  - From the Frontend EC2 shell, test internal reachability:
    ```bash
    curl -I http://<backend-ec2-private-ip>:8080/docs/
    ```

- **Cloudflare 525 / 526 SSL Handshake Errors:**
  - Ensure `/opt/closelinkit/certs/origin.crt` and `origin.key` match a valid Cloudflare Origin Certificate covering your domain, are readable by UID `101`, and Cloudflare SSL mode is **Full (strict)**.
  - Ensure `closelinkit-web` Security Group permits TCP `443` from Cloudflare IPv4 CIDRs.

- **Authentication / Refresh Token issues (`401` on refresh):**
  - Confirm `COOKIE_SECURE=true` when serving over HTTPS and `ALLOWED_ORIGINS` / `BASE_URL` match `https://<your-domain>` with no trailing slash.

- **Database connection or migration error on API startup:**
  - Verify `closelinkit-db` Security Group allows TCP `5432` from `closelinkit-api`.
  - Ensure `DB_URL` matches the RDS endpoint, credentials, and `?sslmode=require`.
  - Re-run `docker compose run --rm api -migrate` on the API instance to inspect Goose output.

- **GitHub Actions `deploy` job failures:**
  - **OIDC / `AssumeRoleWithWebIdentity` denied:** Confirm `AWS_DEPLOY_ROLE_ARN` and `AWS_REGION` are set in GitHub Actions repository variables, `infra/cd.tf` has been applied, the push is a `refs/tags/v*` tag, and `var.github_repository` matches the exact case-sensitive `Owner/Repo` string.
  - **No running EC2 instance found:** Verify the instances are running and keep `tag:Name` set to `closelinkit-api` and `closelinkit-web`.
  - **SSM command failure or timeout:** Check the `StandardOutputContent`/`StandardErrorContent` printed in the workflow logs, or inspect the host via AWS SSM Session Manager (`docker compose logs` in `/opt/closelinkit`).
