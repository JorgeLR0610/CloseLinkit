resource "aws_db_subnet_group" "main" {
  name       = "closelinkit-db-subnet-group"
  subnet_ids = [aws_subnet.db_a.id, aws_subnet.db_b.id]

  tags = {
    Name = "closelinkit-db-subnet-group"
  }
}

resource "aws_db_instance" "main" {
  identifier = "closelinkit-db"

  engine         = "postgres"
  engine_version = "18"
  instance_class = "db.t4g.micro"

  allocated_storage = 20
  storage_type      = "gp3"
  storage_encrypted = true

  db_name  = var.db_name
  username = var.db_username
  password = var.db_password

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]

  publicly_accessible = false
  multi_az            = false

  # Pensado para entorno de pruebas: permite un `terraform destroy` rápido y limpio
  backup_retention_period = 0
  skip_final_snapshot     = true
  deletion_protection     = false

  tags = {
    Name = "closelinkit-db"
  }
}
