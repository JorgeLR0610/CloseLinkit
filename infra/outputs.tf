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


