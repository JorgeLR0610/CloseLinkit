# CloseLinkit AWS Infrastructure (Terraform)

This directory contains the Terraform Infrastructure as Code (IaC) configuration for deploying **CloseLinkit** on AWS with tiered network isolation, private RDS persistence, SSM secret management, and Cloudflare Origin TLS termination (see [ADR 0013](../docs/ADR/0013-aws-terraform-iac-and-cloudflare-tls.md)).

## Provisioned Architecture

| File | Resources |
| :--- | :--- |
| `providers.tf` | Terraform `>= 1.6.0`, AWS provider `~> 5.0`, default `Project=CloseLinkit` and `ManagedBy=Terraform` tags |
| `network.tf` | VPC (`10.0.0.0/16`), public subnet (`10.0.1.0/24`), private API subnet (`10.0.2.0/24`), dual-AZ private DB subnets (`10.0.3.0/24`, `10.0.4.0/24`), IGW, NAT Gateway + EIP, and tiered Security Groups (`closelinkit-web`, `closelinkit-api`, `closelinkit-db`) |
| `rds.tf` | `aws_db_subnet_group` and PostgreSQL 18 RDS instance (`db.t4g.micro`, 20 GB encrypted `gp3`, non-public) |
| `iam.tf` | EC2 IAM roles and instance profiles (`closelinkit-api-profile`, `closelinkit-web-profile`) with `AmazonSSMManagedInstanceCore` and scoped SSM Parameter Store read permissions |
| `cd.tf` | GitHub Actions OIDC identity provider (`https://token.actions.githubusercontent.com`), `closelinkit-github-deploy-role` restricted to `refs/tags/v*`, and `closelinkit-github-deploy-policy` (`ssm:SendCommand` scoped to `AWS-RunShellScript` and the `api`/`web` instance ARNs) |
| `compute.tf` | SSM `SecureString` parameters (`/closelinkit/api/*`, `/closelinkit/web/*`), Amazon Linux 2023 `t3.micro` EC2 instances for API and Web (`user_data` Docker Compose bootstrap + automatic `api -migrate`), and Web Elastic IP |
| `variables.tf` | Input variable definitions |
| `outputs.tf` | VPC/subnet/SG IDs, `web_public_ip`, `api_private_ip`, instance IDs, `rds_address`, and `github_deploy_role_arn` |

> [!WARNING]
> **Test-oriented RDS configuration (`rds.tf`):** Automated backups are disabled (`backup_retention_period = 0`), `skip_final_snapshot = true`, and `deletion_protection = false` so `terraform destroy` runs cleanly in test environments. Adjust these settings before storing critical production data.

## Prerequisites

- [Terraform](https://developer.hashicorp.com/terraform/install) `>= 1.6.0`
- Configured AWS CLI credentials with permissions to manage VPC, EC2, RDS, IAM, and SSM resources
- A Cloudflare-managed domain with a **Cloudflare Origin Certificate** (PEM certificate and private key) and SSL/TLS mode set to **Full (strict)**

## Variables

Create a `terraform.tfvars` file in `infra/` (gitignored — **never commit secrets**):

```hcl
aws_region             = "us-east-1"
app_origin             = "https://closelinkit.example.com"
cookie_secure          = true
image_tag              = "0.4.2"
db_password            = "<strong-postgres-password>"
jwt_secret             = "<output-of-openssl-rand-base64-32>"
cloudflare_origin_cert = <<-EOT
-----BEGIN CERTIFICATE-----
...
-----END CERTIFICATE-----
EOT
cloudflare_origin_key  = <<-EOT
-----BEGIN PRIVATE KEY-----
...
-----END PRIVATE KEY-----
EOT
```

Optional defaults from `variables.tf`: `vpc_cidr` (`10.0.0.0/16`), `db_name` (`closelinkit`), `db_username` (`closelinkit_admin`), `cookie_secure` (`true`), `image_tag` (`latest`), `github_repository` (`"JorgeLR0610/CloseLinkit"`, case-sensitive `Owner/Repo` for the GitHub OIDC `sub` claim).

## Usage

Run from `infra/`:

```bash
# Initialize providers and lockfile
terraform init

# Preview planned infrastructure changes
terraform plan

# Provision infrastructure and bootstrap EC2 instances
terraform apply
```

After `terraform apply` completes:

1. Point your Cloudflare proxied `A` record (`orange cloud` enabled) to `terraform output -raw web_public_ip`.
2. Configure the following **GitHub Actions repository variables** (*Settings → Secrets and variables → Actions → Variables*) to enable automated CD on `v*.*.*` tag pushes (see [ADR 0014](../docs/ADR/0014-github-actions-cd-oidc-ssm.md)):
   - `AWS_DEPLOY_ROLE_ARN`: output of `terraform output -raw github_deploy_role_arn`
   - `AWS_REGION`: AWS region used for deployment (e.g., `us-east-1`)
3. Connect to either instance at any time via **AWS SSM Session Manager** (no SSH key or port `22` required):
   ```bash
   aws ssm start-session --target "$(terraform output -raw api_instance_id)"
   aws ssm start-session --target "$(terraform output -raw web_instance_id)"
   ```
4. To tear down all provisioned resources:
   ```bash
   terraform destroy
   ```
