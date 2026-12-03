terraform {
  required_version = ">= 1.10.0, < 2.0.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.82.0"
    }
  }

  backend "s3" {
    bucket       = "mesh403-terraform-state-ap-southeast-3"
    key          = "prod/platform/terraform.tfstate"
    region       = "ap-southeast-3"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.aws_region
  default_tags {
    tags = {
      Project     = "mesh403"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

variable "aws_region" {
  type    = string
  default = "ap-southeast-3"
}

variable "environment" {
  type    = string
  default = "prod"
}

resource "aws_kms_key" "ecr" {
  description             = "KMS key for Mesh403 ECR image encryption"
  deletion_window_in_days = 14
  enable_key_rotation     = true
}

resource "aws_ecr_repository" "governance_gateway" {
  name                 = "mesh403/governance-gateway"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = aws_kms_key.ecr.arn
  }
}

resource "aws_ecr_lifecycle_policy" "governance_gateway" {
  repository = aws_ecr_repository.governance_gateway.name
  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Retain last 30 signed production images"
        selection = {
          tagStatus   = "any"
          countType   = "imageCountMoreThan"
          countNumber = 30
        }
        action = {
          type = "expire"
        }
      }
    ]
  })
}

output "ecr_repository_url" {
  value = aws_ecr_repository.governance_gateway.repository_url
}
