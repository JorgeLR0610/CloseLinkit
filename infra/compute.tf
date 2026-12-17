data "aws_ami" "al2023" {
  most_recent = true
  owners      = ["amazon"]

  filter {
    name   = "name"
    values = ["al2023-ami-2023.*-x86_64"]
  }

  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

# Secrets in SSM Parameter Store (Standard = $0)
resource "aws_ssm_parameter" "db_url" {
  name  = "/closelinkit/api/db_url"
  type  = "SecureString"
  value = "postgres://${var.db_username}:${var.db_password}@${aws_db_instance.main.address}:${aws_db_instance.main.port}/${var.db_name}?sslmode=require"
}

resource "aws_ssm_parameter" "jwt_secret" {
  name  = "/closelinkit/api/jwt_secret"
  type  = "SecureString"
  value = var.jwt_secret
}

resource "aws_ssm_parameter" "web_origin_cert" {
  name  = "/closelinkit/web/origin_cert"
  type  = "SecureString"
  value = var.cloudflare_origin_cert
}

resource "aws_ssm_parameter" "web_origin_key" {
  name  = "/closelinkit/web/origin_key"
  type  = "SecureString"
  value = var.cloudflare_origin_key
}

# API EC2 (private subnet)
resource "aws_instance" "api" {
  ami                         = data.aws_ami.al2023.id
  instance_type               = "t3.micro"
  subnet_id                   = aws_subnet.api.id
  vpc_security_group_ids      = [aws_security_group.api.id]
  iam_instance_profile        = aws_iam_instance_profile.api.name
  user_data_replace_on_change = true

  depends_on = [
    aws_route.private_nat,
    aws_iam_role_policy.api_ssm_read,
  ]

  user_data = <<EOF
#!/usr/bin/env bash

set -euo pipefail

dnf install -y docker
systemctl enable --now docker
usermod -aG docker ec2-user

mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64 \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

mkdir -p /opt/closelinkit
cat <<'COMPOSE_EOF' > /opt/closelinkit/compose.yaml
${file("${path.module}/../deploy/compose.api.yaml")}
COMPOSE_EOF

DB_URL=$(aws ssm get-parameter --region "${var.aws_region}" --name "${aws_ssm_parameter.db_url.name}" --with-decryption --query 'Parameter.Value' --output text)
JWT_SECRET=$(aws ssm get-parameter --region "${var.aws_region}" --name "${aws_ssm_parameter.jwt_secret.name}" --with-decryption --query 'Parameter.Value' --output text)

umask 077
{
  printf 'IMAGE_TAG=%s\n' "${var.image_tag}"
  printf 'DB_URL=%s\n' "$DB_URL"
  printf 'ALLOWED_ORIGINS=%s\n' "${var.app_origin}"
  printf 'BASE_URL=%s\n' "${var.app_origin}"
  printf 'JWT_SECRET=%s\n' "$JWT_SECRET"
  printf 'COOKIE_SECURE=%s\n' "${var.cookie_secure}"
  printf 'TRUST_PROXY=true\n'
} > /opt/closelinkit/.env

cd /opt/closelinkit
docker compose pull
docker compose run --rm api -migrate
docker compose up -d
EOF

  tags = {
    Name = "closelinkit-api"
  }
}

# Web EC2 (public subnet)
resource "aws_instance" "web" {
  ami                         = data.aws_ami.al2023.id
  instance_type               = "t3.micro"
  subnet_id                   = aws_subnet.public.id
  vpc_security_group_ids      = [aws_security_group.web.id]
  iam_instance_profile        = aws_iam_instance_profile.web.name
  user_data_replace_on_change = true

  depends_on = [
    aws_route.public_internet,
    aws_iam_role_policy.api_ssm_read,
  ]

  user_data = <<EOF
#!/usr/bin/env bash

set -euo pipefail

dnf install -y docker
systemctl enable --now docker
usermod -aG docker ec2-user

mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64 \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

mkdir -p /opt/closelinkit/certs
aws ssm get-parameter --region "${var.aws_region}" --name "${aws_ssm_parameter.web_origin_cert.name}" --with-decryption --query 'Parameter.Value' --output text > /opt/closelinkit/certs/origin.crt
aws ssm get-parameter --region "${var.aws_region}" --name "${aws_ssm_parameter.web_origin_key.name}" --with-decryption --query 'Parameter.Value' --output text > /opt/closelinkit/certs/origin.key
chown -R 101:101 /opt/closelinkit/certs
chmod 644 /opt/closelinkit/certs/origin.crt
chmod 400 /opt/closelinkit/certs/origin.key

mkdir -p /opt/closelinkit
cat <<'COMPOSE_EOF' > /opt/closelinkit/compose.yaml
${file("${path.module}/../deploy/compose.web.yaml")}
COMPOSE_EOF

{
  printf 'IMAGE_TAG=%s\n' "${var.image_tag}"
  printf 'API_UPSTREAM=%s:8080\n' "${aws_instance.api.private_ip}"
} > /opt/closelinkit/.env

cd /opt/closelinkit
docker compose up -d
EOF

  tags = {
    Name = "closelinkit-web"
  }
}

resource "aws_eip" "web" {
  domain   = "vpc"
  instance = aws_instance.web.id

  tags = {
    Name = "closelinkit-web-eip"
  }
}
