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


