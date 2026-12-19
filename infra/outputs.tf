output "vpc_id" {
  value = aws_vpc.main.id
}

output "subnet_ids" {
  value = {
    public = aws_subnet.public.id
    api    = aws_subnet.api.id
    db_a   = aws_subnet.db_a.id
    db_b   = aws_subnet.db_b.id
  }
}

output "security_group_ids" {
  value = {
    web = aws_security_group.web.id
    api = aws_security_group.api.id
    db  = aws_security_group.db.id
  }
}

output "web_public_ip" {
  value = aws_eip.web.public_ip
}

output "api_private_ip" {
  value = aws_instance.api.private_ip
}

output "api_instance_id" {
  value = aws_instance.api.id
}

output "web_instance_id" {
  value = aws_instance.web.id
}

output "rds_address" {
  value = aws_db_instance.main.address
}

output "github_deploy_role_arn" {
  value = aws_iam_role.github_deploy.arn
}
