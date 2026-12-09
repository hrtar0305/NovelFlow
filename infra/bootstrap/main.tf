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
  source_policy_documents = [data.aws_iam_policy_document.deny_data_reads.json]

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
}

# 데이터 읽기 거부 — plan 역할과 배포 역할이 함께 쓴다(배포도 데이터를 읽을 일이 없다).
data "aws_iam_policy_document" "deny_data_reads" {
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

# ---------------------------------------------------------------- main 배포 역할 + 권한 경계 (DECISIONS 2026-12-09 「머지하면 CI 가 배포한다」)

locals {
  boundary_arn = "arn:aws:iam::${local.acct}:policy/readerboard-boundary"
}

# 경계와 배포 역할이 함께 쓰는 거부(IAM · Organizations · 계정 줄은 경계에만 — 배포 역할에 넣으면 아래 IAM 허용까지 막힌다)
data "aws_iam_policy_document" "guard_denies" {
  statement {
    sid     = "DenyOtherProject"
    effect  = "Deny"
    actions = ["*"]
    resources = [
      "arn:aws:lambda:*:${local.acct}:function:kei-health*",
      "arn:aws:dynamodb:*:${local.acct}:table/kei-health*",
      "arn:aws:s3:::kei-health*",
      "arn:aws:iam::${local.acct}:role/kei-health*",
      "arn:aws:logs:*:${local.acct}:log-group:/aws/lambda/kei-health*",
    ]
  }

  statement {
    sid       = "DenyDataDestruction"
    effect    = "Deny"
    actions   = ["dynamodb:DeleteTable", "dynamodb:DeleteBackup", "s3:DeleteBucket"]
    resources = ["*"]
  }

  # 수명 주기 삭제(DeleteBucketLifecycle API)도 권한 이름은 PutLifecycleConfiguration 이다
  statement {
    sid    = "DenyStateBucketSettings"
    effect = "Deny"
    actions = [
      "s3:PutBucketPolicy",
      "s3:DeleteBucketPolicy",
      "s3:PutBucketVersioning",
      "s3:PutLifecycleConfiguration",
      "s3:PutBucketPublicAccessBlock",
    ]
    resources = [aws_s3_bucket.state.arn]
  }

  # 잠금 파일(use_lockfile)을 지우는 s3:DeleteObject 는 남긴다 — 버전 관리라 지워도 이전 버전이 남는다
  statement {
    sid       = "DenyStateHistoryDeletion"
    effect    = "Deny"
    actions   = ["s3:DeleteObjectVersion"]
    resources = ["${aws_s3_bucket.state.arn}/*"]
  }
}

# CI 가 만들고 고치는 readerboard-* 역할의 상한. 인라인 정책에 무엇을 써도 IAM · 다른 프로젝트 · 데이터 삭제에는 닿지 않는다.
data "aws_iam_policy_document" "boundary" {
  source_policy_documents = [data.aws_iam_policy_document.guard_denies.json]

  statement {
    sid       = "AllowAll"
    actions   = ["*"]
    resources = ["*"]
  }

  statement {
    sid       = "DenyIdentityAndAccount"
    effect    = "Deny"
    actions   = ["iam:*", "organizations:*", "account:*"]
    resources = ["*"]
  }
}

resource "aws_iam_policy" "boundary" {
  name   = "readerboard-boundary"
  policy = data.aws_iam_policy_document.boundary.json
}

data "aws_iam_policy_document" "ci_apply_trust" {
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

    # environment production 은 배포 브랜치를 main 하나로 제한한다 — PR 브랜치의 잡은 이 sub 를 받지 못한다
    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:sub"
      values   = ["repo:hrtar0305@62719570/Readerboard@1010517103:environment:production"]
    }
  }
}

resource "aws_iam_role" "ci_apply" {
  name                 = "readerboard-ci-apply"
  assume_role_policy   = data.aws_iam_policy_document.ci_apply_trust.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "ci_apply_power" {
  role       = aws_iam_role.ci_apply.name
  policy_arn = "arn:aws:iam::aws:policy/PowerUserAccess"
}

# PowerUserAccess 는 IAM 을 빼므로 두 스택이 쓰는 역할 관리만 readerboard-* 에 연다.
# 거부들은 겹 방어다 — 함수 코드 · 역할 정책을 바꿀 수 있는 이상 다음 예약 실행을 거쳐 데이터를 읽을 수 있고, 다른 계정을 믿는 역할 생성은
# IAM 조건으로 못 막는다. 벽은 main 머지 권한과 자격 증명 없는 build 잡이다(스펙 2.2).
data "aws_iam_policy_document" "ci_apply_inline" {
  source_policy_documents = [
    data.aws_iam_policy_document.guard_denies.json,
    data.aws_iam_policy_document.deny_data_reads.json,
  ]

  statement {
    sid       = "ReadState"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
  }

  statement {
    sid = "ManageReaderboardRoles"
    actions = [
      "iam:GetRole",
      "iam:ListRolePolicies",
      "iam:GetRolePolicy",
      "iam:ListAttachedRolePolicies",
      "iam:ListInstanceProfilesForRole",
      "iam:ListRoleTags",
      "iam:DeleteRole",
      "iam:DeleteRolePolicy",
      "iam:UpdateAssumeRolePolicy",
      "iam:UpdateRole",
      "iam:UpdateRoleDescription",
      "iam:TagRole",
      "iam:UntagRole",
    ]
    resources = ["arn:aws:iam::${local.acct}:role/readerboard-*"]
  }

  # 역할 생성 · 인라인 정책 쓰기는 경계가 달린 역할에만
  statement {
    sid       = "WriteBoundedRoles"
    actions   = ["iam:CreateRole", "iam:PutRolePolicy", "iam:PutRolePermissionsBoundary"]
    resources = ["arn:aws:iam::${local.acct}:role/readerboard-*"]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [local.boundary_arn]
    }
  }

  statement {
    sid       = "PassRolesToPipelineServices"
    actions   = ["iam:PassRole"]
    resources = ["arn:aws:iam::${local.acct}:role/readerboard-*"]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com", "states.amazonaws.com", "scheduler.amazonaws.com"]
    }
  }

  statement {
    sid       = "DenyCiRoles"
    effect    = "Deny"
    actions   = ["iam:*"]
    resources = ["arn:aws:iam::${local.acct}:role/readerboard-ci-*"]
  }

  statement {
    sid    = "DenyBoundaryAndOidcChanges"
    effect = "Deny"
    actions = [
      "iam:DeleteRolePermissionsBoundary",
      "iam:CreatePolicyVersion",
      "iam:DeletePolicy",
      "iam:DeletePolicyVersion",
      "iam:SetDefaultPolicyVersion",
      "iam:CreateOpenIDConnectProvider",
      "iam:DeleteOpenIDConnectProvider",
      "iam:UpdateOpenIDConnectProviderThumbprint",
      "iam:AddClientIDToOpenIDConnectProvider",
      "iam:RemoveClientIDFromOpenIDConnectProvider",
    ]
    resources = ["*"]
  }

  # 만든 역할을 맡거나 함수 · 상태 머신으로 돌려 데이터 읽기 거부를 건너뛰는 길. 배포(Terraform · deploy_web.sh)는 이것들을 부르지 않는다.
  statement {
    sid       = "DenyRunAndAssume"
    effect    = "Deny"
    actions   = ["sts:AssumeRole", "lambda:InvokeFunction", "states:StartExecution", "states:StartSyncExecution"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "ci_apply_inline" {
  name   = "apply-guard"
  role   = aws_iam_role.ci_apply.id
  policy = data.aws_iam_policy_document.ci_apply_inline.json
}

output "state_bucket" {
  value     = aws_s3_bucket.state.bucket
  sensitive = true
}

output "ci_plan_role_arn" {
  value     = aws_iam_role.ci_plan.arn
  sensitive = true
}

output "ci_apply_role_arn" {
  value     = aws_iam_role.ci_apply.arn
  sensitive = true
}
