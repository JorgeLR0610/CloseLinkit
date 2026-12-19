variable "aws_region" {
  description = "AWS region for deployment"
  type        = string
  default     = "us-east-1"
}

variable "vpc_cidr" {
  description = "CIDR Block for main VPC"
  type        = string
  default     = "10.0.0.0/16"
}

variable "db_name" {
  description = "Initial name of PostgreSQL database"
  type        = string
  default     = "closelinkit"
}

variable "db_username" {
  description = "Admin user of PostgreSQL"
  type        = string
  default     = "closelinkit_admin"
}

variable "db_password" {
  description = "Admin user password of PostgreSQL"
  type        = string
  sensitive   = true
}

variable "app_origin" {
  description = "Public frontend URL (without final slash), e.g.: https://closelinkit.nubiraweather.date"
  type        = string
}

variable "cookie_secure" {
  description = "true when using HTTPS, false in plain HTTP"
  type        = bool
  default     = true
}

variable "jwt_secret" {
  description = "Secret key to sign JWTs (openssl rand -base64 32)"
  type        = string
  sensitive   = true
}

variable "image_tag" {
  description = "Docker images tag in GHCR"
  type        = string
  default     = "latest"
}

variable "cloudflare_origin_cert" {
  description = "Cloudflare Origin Certificate (PEM)"
  type        = string
  sensitive   = true
}

variable "cloudflare_origin_key" {
  description = "Cloudflare Origin Private Key (PEM)"
  type        = string
  sensitive   = true
}

variable "github_repository" {
  description = "GitHub repository in Owner/Repo format (case-sensitive for OIDC)"
  type        = string
  default     = "JorgeLR0610/CloseLinkit"
}
