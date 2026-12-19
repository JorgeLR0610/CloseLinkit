# ADR 0014: Automated CD via GitHub Actions OIDC and AWS SSM Run Command

## Status

Accepted

## Context

With AWS infrastructure codified in Terraform and TLS terminated at the Nginx container (ADR 0013), initial provisioning is automated via EC2 `user_data`. However, subsequent application releases still required manually publishing a Git tag, connecting to both the private API instance and the public Web instance via AWS SSM Session Manager, updating `IMAGE_TAG` in `/opt/closelinkit/.env`, running embedded migrations (`api -migrate`), and pulling/restarting containers.

Because the production topology intentionally omits SSH port `22`, places the API EC2 instance inside a private subnet with no public IP, and avoids the cost/complexity of a load balancer or container orchestrator at this stage, the continuous deployment (CD) mechanism needed to:

1. Authenticate from GitHub Actions to AWS without storing long-lived IAM access keys in repository secrets.
2. Restrict deployment permissions strictly to release tags (`v*.*.*`) and to the two CloseLinkit EC2 instances.
3. Reach the private API instance cleanly without opening inbound ports or exposing a bastion host.
4. Apply embedded database migrations (`-migrate`) before serving updated API or frontend traffic, and prevent overlapping deployments.

Options considered:

* **SSH from GitHub Actions with static IAM/SSH keys:** requires exposing port `22` (or running a bastion/VPN to reach the private API subnet) and managing static credentials in secrets.
* **AWS CodeDeploy / ECS / EKS:** adds agent, deployment-group, or control-plane complexity disproportionate to two single-instance `t3.micro` Compose hosts.
* **GitHub Actions OIDC + AWS SSM Run Command:** uses short-lived federated credentials tied to Git tags and executes shell commands inside both instances over the existing SSM agent channel (no inbound ports required).

## Decision

Implement keyless Continuous Deployment inside `.github/workflows/docker-publish.yaml` backed by Terraform resources in `infra/cd.tf`:

1. **GitHub OIDC Provider & Scoped IAM Role (`infra/cd.tf`)**:
   - Provision `aws_iam_openid_connect_provider.github` for `https://token.actions.githubusercontent.com` with audience `sts.amazonaws.com`.
   - Create `closelinkit-github-deploy-role` trusting `sts:AssumeRoleWithWebIdentity` only when `aud` equals `sts.amazonaws.com` and `sub` matches `repo:${var.github_repository}:ref:refs/tags/v*` (case-sensitive via `var.github_repository`).
   - Attach `closelinkit-github-deploy-policy` granting:
     - `ec2:DescribeInstances` (`*`) to look up running `closelinkit-api` and `closelinkit-web` instances by `tag:Name`.
     - `ssm:SendCommand` scoped strictly to `arn:aws:ssm:${var.aws_region}::document/AWS-RunShellScript`, `aws_instance.api.arn`, and `aws_instance.web.arn`.
     - `ssm:GetCommandInvocation` (`*`) to poll execution status and retrieve command output.
   - Expose `github_deploy_role_arn` as a Terraform output.

2. **Tag-Triggered Sequential Deployment Job (`.github/workflows/docker-publish.yaml`)**:
   - Add a `deploy` job (`Deploy to AWS`) with `needs: [api, frontend]`, gated to `github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')`.
   - Serialize releases with `concurrency: { group: deploy-production, cancel-in-progress: false }`.
   - Request `permissions: { id-token: write }` and assume `vars.AWS_DEPLOY_ROLE_ARN` in `vars.AWS_REGION` using `aws-actions/configure-aws-credentials@v6.3.3` (`role-duration-seconds: 900`).
   - Strip the leading `v` and strictly validate `IMAGE_TAG` against `^[0-9]+\.[0-9]+\.[0-9]+$`.
   - Execute deployment sequentially via `aws ssm send-command` and poll `aws ssm get-command-invocation` (up to 60 attempts every 5 seconds):
     1. **`closelinkit-api`**: update/append `IMAGE_TAG` in `/opt/closelinkit/.env`, run `docker compose pull`, `docker compose run --rm api -migrate`, `docker compose up -d`, and `docker image prune -f`.
     2. **`closelinkit-web`**: update/append `IMAGE_TAG` in `/opt/closelinkit/.env`, run `docker compose pull`, `docker compose up -d`, and `docker image prune -f`.

## Consequences

* **Positive:**
  * **No static AWS credentials:** Short-lived OIDC tokens replace IAM access keys, and branch pushes or pull requests cannot assume the deployment role.
  * **Private-subnet friendly:** SSM Run Command reaches the private API EC2 instance using its existing outbound SSM agent channel—no SSH port `22`, bastion host, or inbound deployment port is needed.
  * **Migration-first ordering:** Updating and migrating the API before restarting the web container ensures schema changes are applied and the new API is ready before the updated frontend is served.
  * **Serialized, auditable releases:** `concurrency.group: deploy-production` prevents concurrent deployments, and SSM records command history, stdout, and stderr for every release.
  * **Disk hygiene:** `docker image prune -f` removes dangling images after each rollout on `t3.micro` root volumes.

* **Negative / Trade-offs:**
  * **Brief restart downtime (no blue/green):** Each host runs a single Compose container, so `docker compose up -d` introduces a short restart window and does not automatically roll back if the new container crashes after starting.
  * **Wildcard resource scope on discovery/polling:** AWS requires `resources = ["*"]` for `ssm:GetCommandInvocation` and untagged `ec2:DescribeInstances`, although `ssm:SendCommand` itself is scoped to the exact two EC2 instance ARNs and `AWS-RunShellScript`.
  * **Repository coupling & manual GitHub variables:** `var.github_repository` is case-sensitive in the OIDC `sub` claim, and `AWS_DEPLOY_ROLE_ARN` and `AWS_REGION` must be configured in GitHub Actions repository variables after `terraform apply`.
  * **Host tag coupling:** Target lookup relies on the `Name` tags `closelinkit-api` and `closelinkit-web` remaining unique among running instances.
