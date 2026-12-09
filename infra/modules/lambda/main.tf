terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

locals {
  zip = var.package != null
  # 함수 설명에 배포한 판을 남긴다: zip 은 입력 해시, 이미지는 태그
  # try: 입력이 잘못되면 이 식이 아니라 image_uri 의 validation 오류가 보이게
  version = local.zip ? var.package.hash : try(reverse(split(":", var.image_uri))[0], "")
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${var.name}"
  retention_in_days = var.log_retention_days
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

data "aws_caller_identity" "current" {}

resource "aws_iam_role" "this" {
  name               = var.name
  assume_role_policy = data.aws_iam_policy_document.assume.json
  # bootstrap 의 권한 경계 — CI 배포 역할은 이 경계가 달린 역할에만 정책을 쓸 수 있다(DECISIONS 2026-12-09 「머지하면 CI 가 배포한다」)
  permissions_boundary = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/readerboard-boundary"
}

# 로그 그룹은 Terraform 이 만들므로 CreateLogGroup 은 주지 않는다.
data "aws_iam_policy_document" "logs" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }
}

resource "aws_iam_role_policy" "logs" {
  name   = "logs"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.logs.json
}

resource "aws_iam_role_policy" "this" {
  name   = "function"
  role   = aws_iam_role.this.id
  policy = var.policy_json
}

resource "aws_lambda_function" "this" {
  function_name = var.name
  description   = substr(local.version, 0, 12)
  role          = aws_iam_role.this.arn
  architectures = [var.architecture]
  timeout       = var.timeout
  memory_size   = var.memory_size

  package_type = local.zip ? "Zip" : "Image"
  # 입력 해시(build.py): provider 의 source_code_hash 는 CodeSha256 과 비교하지 않는 합성 인자다.
  filename         = local.zip ? var.package.zip : null
  source_code_hash = local.zip ? var.package.hash : null
  handler          = local.zip ? var.handler : null
  runtime          = local.zip ? var.runtime : null
  image_uri        = var.image_uri

  dynamic "image_config" {
    for_each = local.zip ? [] : [1]
    content {
      command = var.image_command
    }
  }

  # 값 일부가 sensitive 여도 length 는 sensitive 가 아니다(for_each 에 쓸 수 있다).
  dynamic "environment" {
    for_each = length(var.environment) > 0 ? [1] : []
    content {
      variables = var.environment
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.this,
    aws_iam_role_policy.logs,
    aws_iam_role_policy.this,
  ]
}
