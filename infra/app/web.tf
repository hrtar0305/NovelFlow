import {
  to = aws_api_gateway_rest_api.web
  id = "33jdh3age1"
}

import {
  to = aws_api_gateway_resource.proxy
  id = "33jdh3age1/sjeh3x"
}

import {
  to = aws_api_gateway_method.root_get
  id = "33jdh3age1/ti4hnwvwch/GET"
}

import {
  to = aws_api_gateway_method.proxy_any
  id = "33jdh3age1/sjeh3x/ANY"
}

import {
  to = aws_api_gateway_integration.root_get
  id = "33jdh3age1/ti4hnwvwch/GET"
}

import {
  to = aws_api_gateway_integration.proxy_any
  id = "33jdh3age1/sjeh3x/ANY"
}

import {
  to = aws_api_gateway_stage.prod
  id = "33jdh3age1/prod"
}

import {
  to = aws_api_gateway_method_settings.prod_all
  id = "33jdh3age1/prod/*/*"
}

import {
  to = aws_api_gateway_usage_plan.web
  id = "0gtgam"
}

import {
  to = aws_api_gateway_usage_plan.warmer
  id = "1kpnm5"
}

import {
  to = aws_api_gateway_api_key.web
  id = "v9fi49kgbi"
}

import {
  to = aws_api_gateway_api_key.warmer
  id = "earps6xf41"
}

import {
  to = aws_api_gateway_usage_plan_key.web
  id = "0gtgam/v9fi49kgbi"
}

import {
  to = aws_api_gateway_usage_plan_key.warmer
  id = "1kpnm5/earps6xf41"
}

import {
  to = aws_cloudfront_distribution.web
  id = "E1PP4QRS4HH998"
}

import {
  to       = aws_wafv2_web_acl.web
  provider = aws.us_east_1
  id       = "835ae555-a984-456e-a585-816308ffcd20/novelflow-web-plan/CLOUDFRONT"
}

# 2단계: 웹 API Gateway · CloudFront · WAF 를 지금 값 그대로 가져온다(Task 8, 변경 0).
# 이름 변경 · 새 함수 · 새 버킷으로의 전환은 Task 10b. 가져온 뒤에도 import 블록은 남긴다(CI plan 에 가져오기가 보이게).
# 아직 관리하지 않는 것: 옛 함수 np-trend-webapp-api(와 그 API Gateway 호출 권한), 옛 CloudFront Function · OAC,
# GET / 의 메서드 · 통합 응답(AWS_PROXY 라 쓰이지 않음), 옛 배포 273ocx 등 배포 이력.
# 새 함수 · 워머 · Function · OAC · 버킷 정책은 맨 아래(Task 10a) — 만들기만 하고 아직 아무것도 그쪽을 가리키지 않는다.

locals {
  # 옛 API 함수 — Task 10b 에서 새 함수로 바꾼다.
  web_api_invoke_uri = "arn:aws:apigateway:${local.region}:lambda:path/2015-03-31/functions/arn:aws:lambda:${local.region}:${local.acct}:function:np-trend-webapp-api/invocations"

  # AWS 관리형 캐시 · 오리진 요청 정책(모든 계정에서 같은 ID)
  cf_managed_caching_optimized  = "658327ea-f89d-4fab-a63d-7e88639e58f6"
  cf_managed_cors_custom_origin = "59781a5b-3903-41f3-afcb-af62929ccde1"
  cf_origin_s3                  = "np-trend-frontend-assets.s3.ap-northeast-2.amazonaws.com-mf3r4wx8xw4"
  cf_origin_api                 = "33jdh3age1.execute-api.ap-northeast-2.amazonaws.com"
}

# ---------------------------------------------------------------- API Gateway (REST)

resource "aws_api_gateway_rest_api" "web" {
  name = "NP-Trend-Webapp-API-Gateway"

  endpoint_configuration {
    types = ["REGIONAL"]
  }
}

resource "aws_api_gateway_resource" "proxy" {
  rest_api_id = aws_api_gateway_rest_api.web.id
  parent_id   = aws_api_gateway_rest_api.web.root_resource_id
  path_part   = "{proxy+}"
}

resource "aws_api_gateway_method" "root_get" {
  rest_api_id      = aws_api_gateway_rest_api.web.id
  resource_id      = aws_api_gateway_rest_api.web.root_resource_id
  http_method      = "GET"
  authorization    = "NONE"
  api_key_required = true
}

resource "aws_api_gateway_method" "proxy_any" {
  rest_api_id      = aws_api_gateway_rest_api.web.id
  resource_id      = aws_api_gateway_resource.proxy.id
  http_method      = "ANY"
  authorization    = "NONE"
  api_key_required = true

  request_parameters = {
    "method.request.path.proxy" = true
  }
}

resource "aws_api_gateway_integration" "root_get" {
  rest_api_id             = aws_api_gateway_rest_api.web.id
  resource_id             = aws_api_gateway_method.root_get.resource_id
  http_method             = aws_api_gateway_method.root_get.http_method
  type                    = "AWS_PROXY"
  integration_http_method = "POST"
  uri                     = local.web_api_invoke_uri
  content_handling        = "CONVERT_TO_TEXT"
}

resource "aws_api_gateway_integration" "proxy_any" {
  rest_api_id             = aws_api_gateway_rest_api.web.id
  resource_id             = aws_api_gateway_method.proxy_any.resource_id
  http_method             = aws_api_gateway_method.proxy_any.http_method
  type                    = "AWS_PROXY"
  integration_http_method = "POST"
  uri                     = local.web_api_invoke_uri
  content_handling        = "CONVERT_TO_TEXT"

  request_parameters = {
    "integration.request.path.proxy" = "method.request.path.proxy"
  }
}

# 배포는 가져오지 않고 새로 둔다: 메서드 · 통합 정의가 바뀌면 새 배포가 먼저 생기고 스테이지가 옮겨 간다.
resource "aws_api_gateway_deployment" "web" {
  rest_api_id = aws_api_gateway_rest_api.web.id

  triggers = {
    redeployment = sha1(jsonencode([
      aws_api_gateway_resource.proxy,
      aws_api_gateway_method.root_get,
      aws_api_gateway_method.proxy_any,
      aws_api_gateway_integration.root_get,
      aws_api_gateway_integration.proxy_any,
    ]))
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_api_gateway_stage" "prod" {
  rest_api_id   = aws_api_gateway_rest_api.web.id
  stage_name    = "prod"
  deployment_id = aws_api_gateway_deployment.web.id
}

# 스테이지 기본 스로틀(burst 20 · rate 10). 사용량 계획의 스로틀과 따로 걸린다.
resource "aws_api_gateway_method_settings" "prod_all" {
  rest_api_id = aws_api_gateway_rest_api.web.id
  stage_name  = aws_api_gateway_stage.prod.stage_name
  method_path = "*/*"

  settings {
    throttling_burst_limit = 20
    throttling_rate_limit  = 10
  }
}

# ---------------------------------------------------------------- 키 · 사용량 계획

# 키 값은 AWS 가 만든 그대로(설정에 두지 않음). CloudFront 오리진 헤더가 web 키 값을 참조한다.
resource "aws_api_gateway_api_key" "web" {
  name = "NP-Trend-Webapp-API-Key"
  # provider 기본값("Managed by Terraform")을 막고 지금처럼 빈 설명으로 둔다.
  description = ""
}

resource "aws_api_gateway_api_key" "warmer" {
  name = "NP-Trend-Warmer-API-Key"
  # provider 기본값("Managed by Terraform")을 막고 지금처럼 빈 설명으로 둔다.
  description = ""
}

resource "aws_api_gateway_usage_plan" "web" {
  name = "Webapp-Usage-Plan"

  api_stages {
    api_id = aws_api_gateway_rest_api.web.id
    stage  = aws_api_gateway_stage.prod.stage_name
  }

  quota_settings {
    limit  = 10000
    period = "MONTH"
  }

  throttle_settings {
    burst_limit = 20
    rate_limit  = 10
  }
}

resource "aws_api_gateway_usage_plan" "warmer" {
  name = "WarmerOnly"

  api_stages {
    api_id = aws_api_gateway_rest_api.web.id
    stage  = aws_api_gateway_stage.prod.stage_name
  }

  quota_settings {
    limit  = 300
    period = "DAY"
  }

  throttle_settings {
    burst_limit = 1
    rate_limit  = 1
  }
}

resource "aws_api_gateway_usage_plan_key" "web" {
  usage_plan_id = aws_api_gateway_usage_plan.web.id
  key_id        = aws_api_gateway_api_key.web.id
  key_type      = "API_KEY"
}

resource "aws_api_gateway_usage_plan_key" "warmer" {
  usage_plan_id = aws_api_gateway_usage_plan.warmer.id
  key_id        = aws_api_gateway_api_key.warmer.id
  key_type      = "API_KEY"
}

# ---------------------------------------------------------------- WAF (us-east-1, CloudFront Free 요금제에 딸림)

# 이름 · 설명 · 규칙은 지금 값 그대로 둔다 — 설명 · 태그는 Task 10b 에서 바꾼다(이름은 끝까지 그대로, Task 4b 결정 1).
resource "aws_wafv2_web_acl" "web" {
  provider = aws.us_east_1

  name  = "novelflow-web-plan"
  scope = "CLOUDFRONT"

  default_action {
    allow {}
  }

  rule {
    name     = "per-ip-rate"
    priority = 0

    action {
      block {}
    }

    statement {
      rate_based_statement {
        aggregate_key_type    = "IP"
        evaluation_window_sec = 300
        limit                 = 1000
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "novelflow-per-ip-rate"
      sampled_requests_enabled   = true
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "novelflow-web-plan"
    sampled_requests_enabled   = true
  }
}

# ---------------------------------------------------------------- CloudFront

resource "aws_cloudfront_distribution" "web" {
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2"
  price_class         = "PriceClass_All"
  default_root_object = "index.html"
  web_acl_id          = aws_wafv2_web_acl.web.arn

  tags = {
    Name = "NP-Trend-Distribution"
  }

  origin {
    origin_id                = local.cf_origin_s3
    domain_name              = "np-trend-frontend-assets.s3.ap-northeast-2.amazonaws.com"
    origin_access_control_id = "E211ZG90E92H0L"
  }

  origin {
    origin_id   = local.cf_origin_api
    domain_name = "${aws_api_gateway_rest_api.web.id}.execute-api.${local.region}.amazonaws.com"
    origin_path = "/${aws_api_gateway_stage.prod.stage_name}"

    custom_header {
      name  = "x-api-key"
      value = aws_api_gateway_api_key.web.value
    }

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id       = local.cf_origin_s3
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = local.cf_managed_caching_optimized

    function_association {
      event_type   = "viewer-request"
      function_arn = "arn:aws:cloudfront::${local.acct}:function/novelflow-spa-rewrite"
    }
  }

  ordered_cache_behavior {
    path_pattern             = "/api/*"
    target_origin_id         = local.cf_origin_api
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = true
    cache_policy_id          = local.cf_managed_caching_optimized
    origin_request_policy_id = local.cf_managed_cors_custom_origin
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# ================================================================ 새 웹 리소스 (Task 10a — 만들기만, 전환은 Task 10b)

# 사람이 넣는 String(JSON 객체 {변수 이름: "id,id,..."}). 키(변수 이름)는 비밀이 아니고 값만 가린다 —
# value 는 통째로 sensitive 라 그대로 풀면 환경 변수 전체(테이블 이름까지)가 plan 에서 가려진다 — 그래서 insecure_value 로 풀고
# 값마다 sensitive() 로 감싼다(notify.tf 의 DISCORD_MENTION_USER_ID 와 같은 효과).
data "aws_ssm_parameter" "award_ids" {
  name = "/readerboard/web/award-ids"
}

locals {
  # 3단계 전환(pipeline_stage = live) 전까지는 옛 테이블을 읽는다.
  web_tables_old = {
    DAILY_TABLE           = "NovelRanks"
    CONTEST_TABLE_2025    = "ContestStats2025"
    CONTEST_TABLE_2026    = "NovelFlowContest2026"
    EPISODE_HISTORY_TABLE = "NovelFlowEpisodeHistory"
  }
  web_tables_new = {
    DAILY_TABLE           = "readerboard-daily-ranks"
    CONTEST_TABLE_2025    = "readerboard-contest-2025"
    CONTEST_TABLE_2026    = "readerboard-contest-2026"
    EPISODE_HISTORY_TABLE = "readerboard-episode-history"
  }
  web_tables = var.pipeline_stage == "live" ? local.web_tables_new : local.web_tables_old

  award_ids = { for k, v in jsondecode(data.aws_ssm_parameter.award_ids.insecure_value) : k => sensitive(v) }

  web_bucket       = "readerboard-web-${local.acct}"
  warmer_key_param = "/readerboard/web/warmer-key"
  ddb_table_arn    = "arn:aws:dynamodb:${local.region}:${local.acct}:table"
}

# ---------------------------------------------------------------- 웹 API Lambda

# 전환 기간에는 옛 · 새 테이블을 모두 읽는다(값을 바꾸는 PR 하나로 테이블만 옮겨 가게). 옛 이름은 4단계에서 뺀다.
data "aws_iam_policy_document" "web_api" {
  statement {
    actions = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:BatchGetItem", "dynamodb:Scan"]
    resources = flatten([
      for t in concat(values(local.web_tables_old), values(local.web_tables_new)) : [
        "${local.ddb_table_arn}/${t}",
        "${local.ddb_table_arn}/${t}/index/*",
      ]
    ])
  }
}

module "web_api" {
  source = "../modules/lambda"

  name               = "readerboard-web-api"
  package            = var.packages["web-api"]
  handler            = "api.main.handler"
  architecture       = "arm64"
  timeout            = 30
  memory_size        = 2048
  policy_json        = data.aws_iam_policy_document.web_api.json
  log_retention_days = 30

  environment = merge(local.web_tables, local.award_ids, {
    # 성인작 제외 장치(CLAUDE.md 「변경 전 반드시 확인」 — 2026-12-06 부터 운영에서 켬)
    HIDE_ADULT_CONTENT = "true"
  })
}

# 이게 없으면 통합을 새 함수로 바꾸는 순간(Task 10b) API 전체가 500 이다.
resource "aws_lambda_permission" "web_api" {
  statement_id  = "apigateway"
  action        = "lambda:InvokeFunction"
  function_name = module.web_api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.web.execution_arn}/*/*"
}

# ---------------------------------------------------------------- 워머

data "aws_iam_policy_document" "web_warmer" {
  statement {
    actions   = ["ssm:GetParameter"]
    resources = ["${local.ssm_arn}${local.warmer_key_param}"]
  }

  statement {
    actions   = ["kms:Decrypt"]
    resources = ["arn:aws:kms:${local.region}:${local.acct}:key/*"]

    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.${local.region}.amazonaws.com"]
    }
  }
}

module "web_warmer" {
  source = "../modules/lambda"

  name               = "readerboard-web-warmer"
  package            = var.packages["web-warmer"]
  handler            = "lambda_warmer.lambda_handler"
  architecture       = "arm64"
  timeout            = 30
  memory_size        = 128
  policy_json        = data.aws_iam_policy_document.web_warmer.json
  log_retention_days = 30

  environment = {
    # 옛 워머와 같은 GET / (스테이지 주소 + /). 키는 WarmerOnly 계획의 워머 키.
    API_ENDPOINT  = "${aws_api_gateway_stage.prod.invoke_url}/"
    API_KEY_PARAM = local.warmer_key_param
  }
}

resource "aws_iam_role" "web_warmer_scheduler" {
  name               = "readerboard-web-warmer-scheduler"
  assume_role_policy = data.aws_iam_policy_document.scheduler_assume.json
}

resource "aws_iam_role_policy" "web_warmer_scheduler" {
  name = "invoke"
  role = aws_iam_role.web_warmer_scheduler.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "lambda:InvokeFunction"
      Resource = module.web_warmer.arn
    }]
  })
}

# DISABLED: 옛 워머(NP-Trend-Warmer-Schedule)와 함께 돌면 WarmerOnly 계획(일 300건)을 둘이 나눠 써 429 가 난다. 켜는 것은 Task 10b.
# 재시도 0 은 옛 스케줄과 같다(놓친 핑은 5분 뒤 다음 핑이 대신한다).
resource "aws_scheduler_schedule" "web_warmer" {
  name                = "web-warmer"
  group_name          = aws_scheduler_schedule_group.readerboard.name
  schedule_expression = "rate(5 minutes)"
  state               = "DISABLED"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = module.web_warmer.arn
    role_arn = aws_iam_role.web_warmer_scheduler.arn
    input    = "{}"

    retry_policy {
      maximum_retry_attempts = 0
    }
  }
}

# ---------------------------------------------------------------- 프론트 (CloudFront Function · OAC · 버킷 정책)

# 코드는 옛 novelflow-spa-rewrite(LIVE)를 그대로 받은 것. 배포에 붙이는 것은 Task 10b.
resource "aws_cloudfront_function" "spa_rewrite" {
  name    = "readerboard-spa-rewrite"
  runtime = "cloudfront-js-2.0"
  comment = "SPA routing: extensionless paths -> /index.html"
  publish = true
  code    = file("${path.module}/spa-rewrite.js")
}

resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "readerboard-web"
  description                       = "Readerboard frontend bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# 버킷(data 스택)은 이름 규칙으로 가리킨다. 지금 배포는 옛 버킷을 옛 OAC 로 읽으므로 이 정책과 무관하다.
data "aws_iam_policy_document" "web_bucket" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["arn:aws:s3:::${local.web_bucket}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.web.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "web" {
  bucket = local.web_bucket
  policy = data.aws_iam_policy_document.web_bucket.json
}

# make web(scripts/deploy_web.sh)이 무효화에 쓴다. 버킷 이름은 data 스택 출력 web_bucket.
output "web_distribution_id" {
  value = aws_cloudfront_distribution.web.id
}
