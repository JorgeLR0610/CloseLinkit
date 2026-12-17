data "aws_caller_identity" "current" {}

data "aws_iam_policy_document" "ec2_assume_role" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

# Role for EC2 API (SSM + secrets reading) 
resource "aws_iam_role" "api" {
  name               = "closelinkit-api-role"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume_role.json
}

resource "aws_iam_role_policy_attachment" "api_ssm_core" {
  role       = aws_iam_role.api.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

data "aws_iam_policy_document" "api_ssm_read" {
  statement {
    actions   = ["ssm:GetParameter", "ssm:GetParameters"]
    resources = ["arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter/closelinkit/api/*"]
  }
}

resource "aws_iam_role_policy" "api_ssm_read" {
  name   = "closelinkit-api-ssm-read"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api_ssm_read.json
}

resource "aws_iam_instance_profile" "api" {
  name = "closelinkit-api-profile"
  role = aws_iam_role.api.name
}

# Role for EC2 Web (only SSM)
resource "aws_iam_role" "web" {
  name               = "closelinkit-web-role"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume_role.json
}

resource "aws_iam_role_policy_attachment" "web_ssm_core" {
  role       = aws_iam_role.web.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

data "aws_iam_policy_document" "web_ssm_read" {
  statement {
    actions   = ["ssm:GetParameter", "ssm:GetParameters"]
    resources = ["arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter/closelinkit/web/*"]
  }
}

resource "aws_iam_role_policy" "web_ssm_read" {
  name   = "closelinkit-web-ssm-read"
  role   = aws_iam_role.web.id
  policy = data.aws_iam_policy_document.web_ssm_read.json
}

resource "aws_iam_instance_profile" "web" {
  name = "closelinkit-web-profile"
  role = aws_iam_role.web.name
}
