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

# ---------------------------------------------------------------- 파이프라인 버킷 (3단계, Task 12)

# 옛 np-trend-data-ranking · novelflow-raw-html-… · novelflow-contest-2026-… 의 새 짝(인벤토리 §3).
# 셋 다 버전 관리 켬 · 퍼블릭 차단 · SSE-S3 · BucketOwnerEnforced. 수명 주기는 아래(2026-12-09 비용 정리로 세 버킷 모두).
# 이름은 app 스택이 이름 규칙으로 찾는다(data 소스 없음).
locals {
  pipeline_buckets = {
    daily        = "readerboard-daily-${data.aws_caller_identity.current.account_id}"
    raw          = "readerboard-raw-html-${data.aws_caller_identity.current.account_id}"
    contest_2026 = "readerboard-contest-2026-${data.aws_caller_identity.current.account_id}"
  }
}

resource "aws_s3_bucket" "pipeline" {
  for_each = local.pipeline_buckets
  bucket   = each.value

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "pipeline" {
  for_each                = local.pipeline_buckets
  bucket                  = aws_s3_bucket.pipeline[each.key].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "pipeline" {
  for_each = local.pipeline_buckets
  bucket   = aws_s3_bucket.pipeline[each.key].id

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

resource "aws_s3_bucket_ownership_controls" "pipeline" {
  for_each = local.pipeline_buckets
  bucket   = aws_s3_bucket.pipeline[each.key].id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "pipeline" {
  for_each = local.pipeline_buckets
  bucket   = aws_s3_bucket.pipeline[each.key].id

  versioning_configuration {
    status = "Enabled"
  }

  lifecycle {
    prevent_destroy = true
  }
}

# 세 버킷 모두: 이전 버전 30일 뒤 만료(최근 10개 유지), 미완료 멀티파트 7일.
# 2026 버킷: DMap 결과(dmap-results/ · history-results/)는 그 실행의 통합 단계만 읽으므로 30일 뒤 지운다.
#   키가 실행마다 새로워 위 규칙(최근 10개 유지)으로는 이전 버전이 영영 안 지워진다 — 그래서 이전 버전도 1일 뒤 지운다.
#   원본 재계산은 원본 묶음과 runs/ 를 읽고 이 결과는 읽지 않는다.
resource "aws_s3_bucket_lifecycle_configuration" "contest_2026" {
  bucket = aws_s3_bucket.pipeline["contest_2026"].id

  rule {
    id     = "expire-noncurrent"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days           = 30
      newer_noncurrent_versions = 10
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  dynamic "rule" {
    for_each = toset(["dmap-results/", "history-results/"])
    content {
      id     = "expire-${trimsuffix(rule.value, "/")}"
      status = "Enabled"

      filter {
        prefix = rule.value
      }

      expiration {
        days = 30
      }

      noncurrent_version_expiration {
        noncurrent_days = 1
      }
    }
  }

  # 버전 관리가 먼저 켜진 뒤에 수명 주기를 건다.
  depends_on = [aws_s3_bucket_versioning.pipeline]

  lifecycle {
    prevent_destroy = true
  }
}

# 데일리 · 원본 버킷: 2026 버킷과 같은 이전 버전 만료 · 미완료 멀티파트 정리.
# 원본 버킷은 90일 뒤 Glacier Instant Retrieval 로 — 읽는 곳은 원본 재계산 · scripts/ 의 소급뿐이고 밀리초로 그대로 읽힌다.
# 128KB 미만 객체(연재 기록 원본 평균 40KB 등)는 S3 기본값(transition_default_minimum_object_size)으로 옮기지 않는다.
resource "aws_s3_bucket_lifecycle_configuration" "daily_raw" {
  for_each = toset(["daily", "raw"])
  bucket   = aws_s3_bucket.pipeline[each.key].id

  rule {
    id     = "expire-noncurrent"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days           = 30
      newer_noncurrent_versions = 10
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  dynamic "rule" {
    for_each = each.key == "raw" ? ["glacier-ir-after-90d"] : []
    content {
      id     = rule.value
      status = "Enabled"

      filter {}

      transition {
        days          = 90
        storage_class = "GLACIER_IR"
      }
    }
  }

  depends_on = [aws_s3_bucket_versioning.pipeline]

  lifecycle {
    prevent_destroy = true
  }
}

# ---------------------------------------------------------------- ECR (3단계, Task 12)

# 이름은 infra/scripts/build.py 가 푸시하는 readerboard/{key} 와 같아야 한다.
# MUTABLE · 푸시 스캔 끔 · 최신 2개만 유지(롤백은 git 태그에서 다시 빌드. 계획 Task 12 의 선택이며 인벤토리 §6 의 값과는 다름).
locals {
  ecr_repos = toset(["crawler", "contest-2026-parser"])
}

resource "aws_ecr_repository" "pipeline" {
  for_each             = local.ecr_repos
  name                 = "readerboard/${each.key}"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = false
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_ecr_lifecycle_policy" "pipeline" {
  for_each   = local.ecr_repos
  repository = aws_ecr_repository.pipeline[each.key].name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "keep only the newest 2 images (rollback = rebuild from git tag)"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 2
      }
      action = { type = "expire" }
    }]
  })

  lifecycle {
    prevent_destroy = true
  }
}

# 옛 저장소 정책과 같다: 같은 계정 Lambda 가 이미지를 당겨 간다.
resource "aws_ecr_repository_policy" "pipeline" {
  for_each   = local.ecr_repos
  repository = aws_ecr_repository.pipeline[each.key].name

  policy = jsonencode({
    Version = "2008-10-17"
    Statement = [{
      Sid       = "LambdaECRImageRetrievalPolicy"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
      Condition = {
        StringLike = {
          "aws:sourceArn" = "arn:aws:lambda:ap-northeast-2:${data.aws_caller_identity.current.account_id}:function:*"
        }
      }
    }]
  })

  lifecycle {
    prevent_destroy = true
  }
}

# ---------------------------------------------------------------- 테이블 4개 (3단계 전환일, Task 16)

# 전환일에 옛 테이블을 PITR 내보내기 → S3 가져오기(infra/scripts/migrate_tables.py)로 만든 뒤 여기서 가져온다.
# 키 · 색인은 가져온 그대로(옛 테이블과 같음). 옮기는 김에 PITR · 삭제 방지를 켠다(설계 「옮기는 김에 바로잡는다」).
# 이름 → 옛 이름: readerboard-daily-ranks ← NovelRanks, readerboard-episode-history ← NovelFlowEpisodeHistory,
# readerboard-contest-2026 ← NovelFlowContest2026, readerboard-contest-2025 ← ContestStats2025.

import {
  to = aws_dynamodb_table.daily_ranks
  id = "readerboard-daily-ranks"
}

resource "aws_dynamodb_table" "daily_ranks" {
  name                        = "readerboard-daily-ranks"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "ID"
  range_key                   = "Date"
  deletion_protection_enabled = true

  # 검색 동기화(app 스택 readerboard-search-sync)의 입력. 가져오기는 스트림을 못 켜서 이전 스크립트가 켠다.
  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES"

  attribute {
    name = "ID"
    type = "S"
  }
  attribute {
    name = "Date"
    type = "S"
  }
  attribute {
    name = "Ranking"
    type = "N"
  }
  attribute {
    name = "AuthorID"
    type = "S"
  }

  global_secondary_index {
    name            = "DateRankIndex"
    hash_key        = "Date"
    range_key       = "Ranking"
    projection_type = "ALL"
  }
  global_secondary_index {
    name            = "AuthorIDIndex"
    hash_key        = "AuthorID"
    range_key       = "ID"
    projection_type = "KEYS_ONLY"
  }

  point_in_time_recovery {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

import {
  to = aws_dynamodb_table.episode_history
  id = "readerboard-episode-history"
}

resource "aws_dynamodb_table" "episode_history" {
  name                        = "readerboard-episode-history"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "NovelId"
  deletion_protection_enabled = true

  attribute {
    name = "NovelId"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

# 연재 기록 확인 표지(R4, DECISIONS 2026-12-09) — 바뀌지 않은 밤엔 기록 대신 {NovelId, CheckedAt} 만 쓴다. 기록 테이블에 섞지 않는다
# (연재 기록 설계 3.1, report_episode_events.py 가 기록을 스캔해 센다). 새로 만드는 테이블이라 import 가 없다.
resource "aws_dynamodb_table" "episode_checks" {
  name                        = "readerboard-episode-checks"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "NovelId"
  deletion_protection_enabled = true

  attribute {
    name = "NovelId"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

# 2026 · 2025 공모전은 같은 모양(조회수 색인 하나)이다.
locals {
  contest_tables = {
    "2026" = "readerboard-contest-2026"
    "2025" = "readerboard-contest-2025"
  }
}

import {
  for_each = local.contest_tables
  to       = aws_dynamodb_table.contest[each.key]
  id       = each.value
}

resource "aws_dynamodb_table" "contest" {
  for_each = local.contest_tables

  name                        = each.value
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "ID"
  range_key                   = "Date"
  deletion_protection_enabled = true

  attribute {
    name = "ID"
    type = "S"
  }
  attribute {
    name = "Date"
    type = "S"
  }
  attribute {
    name = "View"
    type = "N"
  }

  global_secondary_index {
    name            = "DateViewIndex"
    hash_key        = "Date"
    range_key       = "View"
    projection_type = "ALL"
  }

  # 2025 는 2026-10-12 수집을 끝낸 읽기 전용 테이블이라 PITR 대신 S3 내보내기 한 벌로 지킨다
  # (원본 버킷 archive/contest-2025-export/ — DECISIONS 2026-12-09 「비트래픽 비용」).
  point_in_time_recovery {
    enabled = each.key != "2025"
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

output "pipeline_buckets" {
  value     = local.pipeline_buckets
  sensitive = true
}

output "ecr_repositories" {
  value = [for r in aws_ecr_repository.pipeline : r.name]
}
