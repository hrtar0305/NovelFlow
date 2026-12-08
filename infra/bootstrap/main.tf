terraform {
  required_version = "1.17.3"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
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

data "aws_caller_identity" "current" {}

locals {
  acct         = data.aws_caller_identity.current.account_id
  state_bucket = "readerboard-tfstate-${local.acct}"
  oidc_host    = "token.actions.githubusercontent.com"
}

# ---------------------------------------------------------------- 상태 버킷

resource "aws_s3_bucket" "state" {
  bucket = local.state_bucket

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    id     = "expire-noncurrent"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }

  depends_on = [aws_s3_bucket_versioning.state]
}

data "aws_iam_policy_document" "state_bucket" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = data.aws_iam_policy_document.state_bucket.json

  depends_on = [aws_s3_bucket_public_access_block.state]
}

# ---------------------------------------------------------------- GitHub OIDC + CI plan 역할

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://${local.oidc_host}"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "ci_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:sub"
      # 이 저장소는 불변 sub 형식이다(소유자 · 저장소 ID 는 공개값). 확인: gh api repos/hrtar0305/Readerboard/actions/oidc/customization/sub
      values = ["repo:hrtar0305@62719570/Readerboard@1010517103:pull_request"]
    }
  }
}

resource "aws_iam_role" "ci_plan" {
  name                 = "readerboard-ci-plan"
  assume_role_policy   = data.aws_iam_policy_document.ci_trust.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "ci_readonly" {
  role       = aws_iam_role.ci_plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

data "aws_iam_policy_document" "ci_inline" {
  statement {
    sid       = "ReadState"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.state.arn}/*"]
  }

  statement {
    sid       = "ListState"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]
  }

  # plan 에 필요한 것(상태 객체, 아래 String 매개변수, readerboard-* Lambda)만 열어 두고
  # 계정 전체의 데이터 읽기를 막는다. ReadOnlyAccess 는 데이터 읽기도 포함한다.
  statement {
    sid           = "DenyS3ObjectReadExceptState"
    effect        = "Deny"
    actions       = ["s3:GetObject*"]
    not_resources = ["${aws_s3_bucket.state.arn}/*"]
  }

  statement {
    sid    = "DenyLambdaReadExceptNew"
    effect = "Deny"
    actions = [
      "lambda:GetFunction",
      "lambda:GetFunctionConfiguration",
      "lambda:ListVersionsByFunction", # 환경 변수를 평문으로 돌려준다
    ]
    not_resources = ["arn:aws:lambda:*:${local.acct}:function:readerboard-*"]
  }

  statement {
    sid     = "DenySsmReadExceptStrings"
    effect  = "Deny"
    actions = ["ssm:GetParameter*"]
    not_resources = [
      "arn:aws:ssm:ap-northeast-2:${local.acct}:parameter/readerboard/alerts/email",
      "arn:aws:ssm:ap-northeast-2:${local.acct}:parameter/readerboard/discord/mention-user-id",
      "arn:aws:ssm:ap-northeast-2:${local.acct}:parameter/readerboard/web/award-ids",
    ]
  }

  statement {
    sid    = "DenyDataReads"
    effect = "Deny"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:BatchGetItem",
      "dynamodb:Query",
      "dynamodb:Scan",
      "dynamodb:GetRecords",
      "dynamodb:GetShardIterator",
      "dynamodb:PartiQLSelect",
      "dynamodb:SearchVectors",
      "dynamodb:ReadDataForReplication",
      "lambda:ListFunctions",       # 환경 변수를 평문으로 돌려준다
      "ecs:DescribeTaskDefinition", # 컨테이너 환경 변수를 평문으로 돌려준다
      "sqs:ReceiveMessage",
      "logs:GetLogEvents",
      "logs:GetLogRecord",
      "logs:StartLiveTail",
      "logs:FilterLogEvents",
      "logs:StartQuery",
      "logs:GetQueryResults",
      "states:GetExecutionHistory",
      "states:DescribeExecution",
      "secretsmanager:GetSecretValue",
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
    ]
    resources = ["*"]
  }

  # Lambda 는 GetFunction 응답의 환경 변수를 호출자 권한으로 복호화한다(kms:ViaService = lambda). 이것까지 막으면
  # 환경 변수가 빈 값 + AccessDenied 로 와서 plan 이 환경 변수가 있는 모든 Lambda 를 늘 '변경'으로 본다(PR #16).
  # 어느 함수를 읽을 수 있는지는 위 DenyLambdaReadExceptNew(readerboard-* 만) · ListFunctions 거부가 정한다.
  statement {
    sid       = "DenyKmsDecryptExceptLambdaEnv"
    effect    = "Deny"
    actions   = ["kms:Decrypt"]
    resources = ["*"]

    condition {
      test     = "StringNotEquals"
      variable = "kms:ViaService"
      values   = ["lambda.ap-northeast-2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "ci_inline" {
  name   = "plan-guard"
  role   = aws_iam_role.ci_plan.id
  policy = data.aws_iam_policy_document.ci_inline.json
}

output "state_bucket" {
  value     = aws_s3_bucket.state.bucket
  sensitive = true
}

output "ci_plan_role_arn" {
  value     = aws_iam_role.ci_plan.arn
  sensitive = true
}
