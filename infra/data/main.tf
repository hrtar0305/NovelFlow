terraform {
  required_version = "1.17.3"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # 버킷 이름은 -backend-config 로 넘긴다 (make init).
  backend "s3" {
    key          = "data/terraform.tfstate"
    region       = "ap-northeast-2"
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = "ap-northeast-2"

  default_tags {
    tags = {
      Project   = "Readerboard"
      ManagedBy = "terraform"
    }
  }
}

# 계정 ID 는 실행 때만 안다 — 코드에 박지 않는다(공개 리포).
data "aws_caller_identity" "current" {}

# ---------------------------------------------------------------- 프론트 버킷 (2단계, Task 10a)

# 옛 np-trend-frontend-assets 처럼 버전 관리는 두지 않는다(빌드 산출물이라 리포 태그에서 다시 만든다).
# CloudFront(OAC)만 읽는다 — 버킷 정책은 배포 ARN 이 필요해 app 스택(web.tf)에 둔다.
resource "aws_s3_bucket" "web" {
  bucket = "readerboard-web-${data.aws_caller_identity.current.account_id}"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "web" {
  bucket                  = aws_s3_bucket.web.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "web" {
  bucket = aws_s3_bucket.web.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
    bucket_key_enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_ownership_controls" "web" {
  bucket = aws_s3_bucket.web.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }

  lifecycle {
    prevent_destroy = true
  }
}

# ---------------------------------------------------------------- 출력 (버킷 이름은 계정 ID 를 담아 가린다)

output "web_bucket" {
  value     = aws_s3_bucket.web.bucket
  sensitive = true
}
