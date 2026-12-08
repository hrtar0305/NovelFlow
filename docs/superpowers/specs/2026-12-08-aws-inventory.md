# Readerboard AWS 인벤토리 (Terraform 이전용)

- 조사일: 2026-12-08, 리전 ap-northeast-2 (전역: IAM · CloudFront · Budgets, us-east-1: CloudFront용 WAF · Cost Explorer)
- 방법: `aws` CLI 읽기 전용 호출(describe/list/get)만 사용. 생성 · 수정 · 삭제 · 호출 없음.
- 계정 ID는 `<ACCT>`로 가렸습니다(버킷 이름에 들어 있음). 환경 변수 · SecureString · API 키 · 웹훅 · 이메일 값은 싣지 않았습니다.
- 다른 프로젝트(제외 대상, 조사 안 함): `kei-health-ingest`(Lambda), `kei-health-ingest-role`, `kei-health-samples`(DDB), `kei-health-raw-<ACCT>`(S3), `/aws/lambda/kei-health-ingest`, IAM 사용자 `kei-health-operator` · `kei-health-reader`, 정책 `kei-health-boundary` · `kei-health-operator` · `kei-health-operator-guards`, CFN 스택 `kei-health` · `kei-health-access`.

이름 계열 표기: **np** = `np-trend*`, **NP** = `NP-Trend*`, **NpT** = `NpTrend*`, **NF** = `NovelFlow*`, **nf** = `novelflow*`, **기타** = 그 밖.

---

## 1. Lambda (18개, 모두 ap-northeast-2, VPC 없음, Layer 없음, Function URL 없음, Provisioned 없음)

| 이름 | 계열 | 패키지 | 아키 | 메모리 | 타임아웃 | 역할 | 환경 변수 이름 | 예약 동시성 · 기타 | 상태 |
|---|---|---|---|---|---|---|---|---|---|
| np-trend-crawler-get-ranking | np | Image `np-trend/crawler:1.8.0` | x86_64 | 1024 | 300 | NpTrendCrawlerLambdaExecutionRole | SQS_QUEUE_URL | - | Active |
| np-trend-crawler-get-novel-data | np | Image `np-trend/crawler:1.8.0` | x86_64 | 256 | 300 | NpTrendCrawlerLambdaExecutionRole | RAW_HTML_BUCKET, RAW_HTML_PREFIX, SQS_QUEUE_URL | - | Active |
| np-trend-crawler-consolidate-data | np | Zip py3.13 `consolidate_data.handler` | x86_64 | 1769 | 300 | NpTrendCrawlerLambdaExecutionRole | RAW_HTML_BUCKET, RAW_HTML_PREFIX, S3_BUCKET_NAME, SQS_QUEUE_URL | - | Active |
| np-trend-data-ingestion | np | Zip py3.13 `data_ingestion.lambda_handler` | x86_64 | 128 | 30 | NpTrendCrawlerLambdaExecutionRole | DYNAMODB_TABLE_NAME | S3 트리거 | Active |
| np-trend-algolia-updater | np | Zip py3.13 `update_search_index.lambda_handler` | x86_64 | 128 | 30 | NpTrendCrawlerLambdaExecutionRole | ALGOLIA_ADMIN_API_KEY, ALGOLIA_APP_ID, ALGOLIA_INDEX_NAME | DDB Streams ESM | Active |
| np-trend-webapp-api | np | Zip py3.13 `api.main.handler` (설명 web-v2.2.0) | arm64 | 2048 | 30 | NpTrendWebappAPIRole (path /service-role/) | ADULT_AWARD_IDS_2026, FINALIST_IDS_2025/2026, GRAND_PRIZE_IDS_2025/2026, HIDE_ADULT_CONTENT, SPECIAL_AWARD_IDS_2025/2026, TOPTOON_AWARD_IDS_2025, TOP_EXCELLENCE_AWARD_IDS_2025/2026, WINNER_AWARD_IDS_2025/2026 | API GW 권한 | Active |
| np-trend-utils-lambda-warmer | np | Zip py3.13 `lambda_warmer.lambda_handler` | arm64 | 128 | 30 | NpTrendCrawlerLambdaExecutionRole | API_ENDPOINT, API_KEY | - | Active |
| np-trend-contest-get-id-list | np | Zip py3.13 `app.get_id_list_from_s3` | x86_64 | 256 | 30 | NpTrendCrawlerLambdaExecutionRole | S3_BUCKET_NAME, S3_FILE_NAME, SQS_RESULT_QUEUE_URL, SQS_TASK_QUEUE_URL | 2025 종료 | Active |
| np-trend-contest-check-completion | np | Zip py3.13 | x86_64 | 256 | 60 | NpTrendCrawlerLambdaExecutionRole | SQS_RESULT_QUEUE_URL | 2025 종료 | Active |
| np-trend-contest-consolidate-data | np | Zip py3.13 | x86_64 | 256 | 80 | NpTrendCrawlerLambdaExecutionRole | DYNAMODB_TABLE_NAME, SQS_RESULT_QUEUE_URL | 2025 종료 | Active |
| np-trend-contest-detail-parser-2025 | np | Image `np-trend/contest2025:v1.2.0` | x86_64 | 256 | 230 | NpTrendCrawlerLambdaExecutionRole | SQS_RESULT_QUEUE_URL | 예약 동시성 40, SQS ESM(Disabled) | **Inactive (Idle) — ECR 이미지 없음** |
| np-trend-contest-id-collector-2025 | np | Zip py3.13 | x86_64 | 256 | 600 | NpTrendCrawlerLambdaExecutionRole | S3_BUCKET_NAME | 2025 종료 | Active |
| novelflow-contest-2026-id-collector | nf | Zip py3.13 `app.handler` | x86_64 | 256 | 900 | NpTrendCrawlerLambdaExecutionRole | CONTEST_FIRST_ID, CONTEST_YEAR, S3_BUCKET_NAME, START_ID | 비동기 재시도 0 | Active |
| novelflow-contest-2026-fanout | nf | Zip py3.13 `app.get_id_list_from_s3` | x86_64 | 256 | 120 | NpTrendCrawlerLambdaExecutionRole | (없음) | - | Active |
| novelflow-contest-2026-parser-dmap | nf | Image `novelflow/contest-2026:contest2026-v1.12.1` | x86_64 | 512 | 290 | NpTrendCrawlerLambdaExecutionRole | CONTEST_YEAR, RAW_HTML_BUCKET, RAW_HTML_PREFIX | - | Active |
| novelflow-contest-2026-consolidate-dmap | nf | Zip py3.13 `consolidate_contest_data.handler_dmap` | x86_64 | 512 | 600 | NpTrendCrawlerLambdaExecutionRole | DYNAMODB_TABLE_NAME, STATE_BUCKET | - | Active |
| novelflow-discord-notify | nf | Zip py3.13 `discord_notify.handler` | x86_64 | 128 | 10 | novelflow-discord-notify-role | DISCORD_MENTION_USER_ID, DISCORD_WEBHOOK_URL | EventBridge 권한 | Active |
| novelflow-usage-watch | nf | Zip py3.13 `usage_watch.handler` | arm64 | 256 | 60 | novelflow-usage-watch-role | ALGOLIA_APP_ID | - | Active |

- 임시 저장소는 모두 512MB, X-Ray 꺼짐, DLQ 설정 없음. 태그 `Project=NP-Trend`는 np-trend-* 12개에만 있고 novelflow-* 6개에는 없음.
- **Event source mappings**
  - `np-trend-algolia-updater` ← DynamoDB Streams `NovelRanks` (Enabled, batch 100, window 0, LATEST, 재시도 3, bisect 끔, 실패 시 → SQS `np-trend-data-pipeline-dlq`)
  - `np-trend-contest-detail-parser-2025` ← SQS `np-trend-contest-task-queue-2025` (**Disabled**, batch 80, window 5s)
- **리소스 기반 정책(트리거)**: `np-trend-data-ingestion` ← s3.amazonaws.com(버킷 `np-trend-data-ranking`), `np-trend-webapp-api` ← apigateway(`33jdh3age1/*/*/*`, `33jdh3age1/*/GET/`), `novelflow-discord-notify` ← events(rule `novelflow-pipeline-failure`, `novelflow-alarm-state`). 나머지 15개는 정책 없음(Step Functions · Scheduler가 역할로 호출).
- **비밀값이 평문 환경 변수에 있음**: `DISCORD_WEBHOOK_URL`, `ALGOLIA_ADMIN_API_KEY`, 워머 `API_KEY`. Terraform으로 관리하면 state에 그대로 들어갑니다(아래 「이전 시 주의」).
- 코드 안 기본값으로 박힌 리소스 이름(환경 변수 없이 참조): webapp-api → `NovelRanks`, `ContestStats2025`, `NovelFlowContest2026`, `NovelFlowEpisodeHistory`; crawler(get-novel-data) · 2026 parser → `NovelFlowEpisodeHistory`, `/NP-Trend/*` SSM; consolidate-data · usage-watch → `novelflow-discord-notify`; usage-watch → 사용량 계획 `0gtgam`, 배포 `E1PP4QRS4HH998`, 예산 `NP-Trend-Monthly-Cost`, SSM `/NovelFlow/ALGOLIA_USAGE_API_KEY`.

### 로그 그룹 (프로젝트 25개, 합계 약 577MB)
보존 기간은 `novelflow-discord-notify`(30일)와 ECS containerinsights(1일)만 설정, **나머지 23개는 무기한**.
큰 것: `/aws/lambda/np-trend-contest-detail-parser-2025` 179MB, `/aws/vendedlogs/states/NpTrendCrawlerExpressWorkflow-Logs` 119MB, `/aws/lambda/np-trend-crawler-get-novel-data` 106MB, `/aws/lambda/np-trend-webapp-api` 69MB, `/aws/lambda/np-trend-utils-lambda-warmer` 56MB, `/aws/lambda/np-trend-algolia-updater` 20MB, `/aws/lambda/novelflow-contest-2026-parser-dmap` 18MB.

---

## 2. DynamoDB (6개, 모두 PAY_PER_REQUEST, LSI 없음, TTL 꺼짐, SSE 기본(AWS 소유 키), 복제본 없음)

| 테이블 | 계열 | 키 | GSI | Stream | PITR | 삭제 방지 | 크기 · 항목 수 | 태그 |
|---|---|---|---|---|---|---|---|---|
| NovelRanks | 기타 | ID(S) HASH, Date(S) RANGE | DateRankIndex(Date/Ranking N, ALL, 178MB), AuthorIDIndex(AuthorID/ID, KEYS_ONLY, 11MB) | **켜짐, NEW_AND_OLD_IMAGES** | **꺼짐** | **꺼짐** | 206MB · 315,590 | Project |
| NovelFlowEpisodeHistory | NF | NovelId(S) HASH | - | 꺼짐 | 켜짐 | 켜짐 | 25MB · 8,918 | - |
| NovelFlowContest2026 | NF | ID, Date | DateViewIndex(Date/View N, ALL, 263MB) | 꺼짐 | 켜짐 | 켜짐 | 276MB · 334,321 | - |
| ContestStats2025 | 기타 | ID, Date | DateViewIndex(Date/View N, ALL, 645MB) | 꺼짐 | **꺼짐** | **꺼짐** | 686MB · 1,736,847 | Project |
| ContestStatsTest | 기타 | ID, Date | - | 꺼짐 | 꺼짐 | 꺼짐 | 3MB · 7,260 | - |
| NovelRanksTest | 기타 | ID, Date | - | 꺼짐 | 꺼짐 | 꺼짐 | 1MB · 1,504 | Project |

- 온디맨드 백업 없음. 크기는 DynamoDB가 약 6시간마다 갱신하는 근사치이고 GSI 크기는 별도입니다.
- 운영 데이터가 있는 테이블 중 **NovelRanks와 ContestStats2025는 PITR · 삭제 방지가 모두 꺼져 있습니다.**

---

## 3. S3 (프로젝트 7개, 모두 ap-northeast-2, SSE-S3(AES256), CORS · 로깅 · Intelligent-Tiering 없음)

| 버킷 | 계열 | 버전 관리 | 수명 주기 | 이벤트 알림 | 퍼블릭 차단 | 정책 | 크기 · 객체 수(2026-12-07 지표) |
|---|---|---|---|---|---|---|---|
| novelflow-raw-html-`<ACCT>`-ap-northeast-2-an | nf | Enabled | **없음** | - | 4개 모두 켬 | 없음 | 1.60GB · 13,926 |
| novelflow-contest-2026-`<ACCT>` | nf | Enabled | 이전 버전 30일 뒤 만료(최근 10개 유지), 미완료 멀티파트 7일 | - | 4개 모두 켬 | 없음 | 776MB · 8,602 |
| np-trend-data-ranking | np | Enabled | **없음** | ObjectCreated:* → Lambda `np-trend-data-ingestion` | 4개 모두 켬 | 없음 | 190MB · 4,429 |
| np-trend-data-test | np | Enabled | 없음 | - | 4개 모두 켬 | 없음 | 64MB · 932 |
| novelflow-raw-html-test-`<ACCT>`-ap-northeast-2-an | nf | Enabled | 없음 | - | 4개 모두 켬 | 없음 | 3.6MB · 70 |
| np-trend-contest-2025 | np | Enabled | 없음 | - | 4개 모두 켬 | 없음 | 2.5MB · 102 |
| np-trend-frontend-assets | np | **없음** | 없음 | - | **4개 모두 끔** | CloudFront 서비스 주체 `s3:GetObject`, 조건 SourceArn = 배포 `E1PP4QRS4HH998`(OAC) | 1.5MB · 39 |

- 객체 소유권: frontend-assets만 `BucketOwnerPreferred`, 나머지는 `BucketOwnerEnforced`.
- `np-trend-frontend-assets`에는 정적 웹사이트 호스팅 설정(index/error = index.html)이 남아 있으나 CloudFront는 REST 엔드포인트 + OAC로 읽습니다. 퍼블릭 차단은 꺼져 있지만 정책은 CloudFront만 허용합니다.
- `-ap-northeast-2-an` 접미사 버킷은 계정 · 리전 네임스페이스 형식 이름입니다.
- 크기는 CloudWatch `BucketSizeBytes`(StandardStorage)이며 버전 관리 버킷은 이전 버전을 포함합니다. 수명 주기가 없는 버전 관리 버킷 5개는 이전 버전이 계속 쌓입니다.

---

## 4. SQS (5개, 모두 표준 큐, SSE-SQS, 현재 메시지 0, 지연 0, 롱 폴링 0)

| 큐 | 계열 | 가시성 시간 | 보존 | 최대 크기 | Redrive | 큐 정책 |
|---|---|---|---|---|---|---|
| np-trend-crawler-queue | np | 60s | 4일 | 256KB | **없음** | 계정 root SQS:* |
| np-trend-crawler-dlq | np | 30s | 4일 | 256KB | - | 계정 root + events.amazonaws.com SendMessage(조건: 규칙 `retry-np-trend-crawler-on-failure` — **이 규칙은 이제 없음**) |
| np-trend-data-pipeline-dlq | np | 30s | 4일 | 1MB | - | 계정 root |
| np-trend-contest-task-queue-2025 | np | 240s | 4일 | 1MB | 없음 | 계정 root |
| np-trend-contest-result-queue-2025 | np | 90s | 4일 | 1MB | 없음 | 계정 root |

- 어느 큐에도 RedrivePolicy가 없습니다. 두 DLQ 이름의 큐는 각각 Scheduler 대상 DLQ(`np-trend-crawler-dlq`)와 ESM 실패 목적지(`np-trend-data-pipeline-dlq`)로 쓰입니다.

---

## 5. Step Functions (4개, X-Ray 꺼짐, 모두 역할 `NpTrendCrawlerStepFunctionExecutionRole`)

| 상태 머신 | 계열 | 유형 | 로깅 | 참조 리소스 |
|---|---|---|---|---|
| NpTrendCrawlerWorkflow | NpT | STANDARD | OFF | DDB `NovelRanks`(putItem, RUN_LOCK), Lambda `novelflow-discord-notify`, SQS purge `np-trend-crawler-queue`, Lambda `np-trend-crawler-get-ranking`, 상태 머신 `NpTrendCrawlerExpressWorkflow`(startExecution.sync:2), Lambda `np-trend-crawler-consolidate-data` |
| NpTrendCrawlerExpressWorkflow | NpT | EXPRESS | ALL + 실행 데이터 → `/aws/vendedlogs/states/NpTrendCrawlerExpressWorkflow-Logs` | Inline Map(동시 20) → Lambda `np-trend-crawler-get-novel-data` |
| NovelFlowContest2026DMapWorkflow | NF | STANDARD | OFF | Lambda `novelflow-contest-2026-fanout` · `-id-collector` · `-parser-dmap` · `-consolidate-dmap`, `novelflow-discord-notify`, DDB `NovelFlowContest2026`(putItem), S3 `novelflow-contest-2026-<ACCT>`(putObject · ItemReader), Distributed Map 3개(ParseMap · ReprocessMap · HistoryMap, 자식 EXPRESS, ItemBatcher) |
| NpTrendContestDataPipelineMainWorkflow | NpT | STANDARD | OFF | SQS purge `np-trend-contest-task-queue-2025` · `-result-queue-2025`, Lambda `np-trend-contest-get-id-list` · `-check-completion` · `-consolidate-data` (2025 종료, 스케줄 DISABLED) |

- `.sync` 통합 때문에 Step Functions가 만든 관리형 규칙 `StepFunctionsGetEventsForStepFunctionsExecutionRule`(ManagedBy states.amazonaws.com)이 있습니다. Terraform 대상에서 제외해야 합니다.
- ReprocessMap은 raw 버킷 `contest/2026/*`를 ListObjectsV2로 읽습니다(역할 인라인 정책 `NovelFlowContest2026RawRead`).

---

## 6. ECR (3개, 모두 MUTABLE, 푸시 시 스캔 끔, 레지스트리 스캔 BASIC)

| 저장소 | 계열 | 수명 주기 | 이미지 | 저장소 정책 |
|---|---|---|---|---|
| np-trend/crawler | np | 태그 없는 이미지 7일 뒤 만료 | 1개(`1.8.0`), 851MB | Lambda 서비스 BatchGetImage 등 |
| novelflow/contest-2026 | nf | 최신 1개만 유지 | 1개(`contest2026-v1.12.1`, `latest`), 209MB | 같음 |
| np-trend/contest2025 | np | 없음 | **0개** | 같음 |

---

## 7. EventBridge Scheduler (그룹 `default`만) · EventBridge 규칙 (버스 `default`만, Connection · API Destination · Pipes 없음)

### Scheduler (모두 타임존 Asia/Seoul, 유연 창 OFF)
| 스케줄 | 계열 | 식 | 상태 | 대상 | 역할 | 입력 키 | 재시도 · DLQ |
|---|---|---|---|---|---|---|---|
| run-np-trend-crawler-daily | np | cron(00 21 * * ? *) | ENABLED | SFN `NpTrendCrawlerWorkflow` | Amazon_EventBridge_Scheduler_SFN_029cc3c691 | scheduled, target_novel_count | 185회/900s, DLQ `np-trend-crawler-dlq` |
| NovelFlowContest2026Daily | NF | cron(0 0 * * ? *) | ENABLED | SFN `NovelFlowContest2026DMapWorkflow` | Amazon_EventBridge_Scheduler_SFN_376ddf2108 | skip_discovery | 185회/1800s |
| NP-Trend-Warmer-Schedule | NP | cron(*/5 * * * ? *) | ENABLED | Lambda `np-trend-utils-lambda-warmer` | Amazon_EventBridge_Scheduler_LAMBDA_6bb16a892c | (없음) | 0회 |
| novelflow-usage-watch | nf | cron(30 9 * * ? *) | ENABLED | Lambda `novelflow-usage-watch` | novelflow-usage-watch-scheduler | {} | 185회 |
| NovelFlowContest2026Prep | NF | cron(30 11,23 * * ? *) | DISABLED | Lambda `novelflow-contest-2026-id-collector` | Amazon_EventBridge_Scheduler_SFN_376ddf2108 | execution_id, mode | 0회 |
| RunContestDataPipelineDaily | 기타 | cron(00 14 * * ? *) | DISABLED | SFN `NpTrendContestDataPipelineMainWorkflow` | Amazon_EventBridge_Scheduler_SFN_376ddf2108 | (없음) | 0회 |

### 규칙
| 규칙 | 계열 | 패턴 | 대상 |
|---|---|---|---|
| novelflow-pipeline-failure | nf | aws.states 실행 상태 FAILED/TIMED_OUT/ABORTED, 상태 머신 `NpTrendCrawlerWorkflow` · `NpTrendContestDataPipelineMainWorkflow` · `NovelFlowContest2026DMapWorkflow` | Lambda `novelflow-discord-notify`(id discord), SNS `np-trend-crawler-failure-notifications`(id email, InputTransformer 경로 cause/error/exec/name/sm/status/time) |
| novelflow-alarm-state | nf | aws.cloudwatch 알람 상태 변경, 알람 5개(아래 전부) | Lambda `novelflow-discord-notify` |
| StepFunctionsGetEventsForStepFunctionsExecutionRule | 기타(관리형) | Step Functions가 관리 | - |

---

## 8. CloudWatch 알람 (5개, us-east-1 없음, 복합 알람 · 대시보드 · 지표 필터 없음) · SNS

| 알람 | 계열 | 지표 | 조건 | 동작 |
|---|---|---|---|---|
| novelflow-daily-no-success-26h | nf | AWS/States ExecutionsSucceeded (NpTrendCrawlerWorkflow) | Sum < 1, 1시간 × 26/26, 누락=breaching | ALARM · OK → SNS np-trend-crawler-failure-notifications |
| novelflow-contest-2026-no-success-26h | nf | AWS/States ExecutionsSucceeded (NovelFlowContest2026DMapWorkflow) | 같음 | ALARM · OK → 같은 SNS |
| novelflow-daily-ingestion-errors | nf | AWS/Lambda Errors (np-trend-data-ingestion) | Sum ≥ 1, 1시간 × 1, 누락=notBreaching | ALARM → 같은 SNS |
| novelflow-contest-2026-collector-errors | nf | AWS/Lambda Errors (novelflow-contest-2026-id-collector) | 같음 | ALARM → 같은 SNS |
| np-trend-crawler-dlq-alarm | np | AWS/SQS ApproximateNumberOfMessagesVisible (np-trend-crawler-dlq) | Sum > 0, 60s × 1 | ALARM → 같은 SNS |

- 알람 5개 모두 규칙 `novelflow-alarm-state`를 거쳐 Discord로도 갑니다.
- SNS 토픽: `np-trend-crawler-failure-notifications`(np) 하나. 구독 1개(프로토콜 email, 확인됨). 토픽 정책: 기본 계정 문장 + events.amazonaws.com Publish(조건 rule `novelflow-pipeline-failure`). us-east-1에는 토픽 없음.

---

## 9. API Gateway

- REST API `NP-Trend-Webapp-API-Gateway`(NP, id `33jdh3age1`, REGIONAL, API 키 출처 HEADER, 리소스 정책 없음, 기본 execute-api 엔드포인트 켜짐, 2025-09-03 생성)
  - 리소스: `/` GET, `/{proxy+}` ANY — 둘 다 인증 NONE, **API 키 필수**, AWS_PROXY → Lambda `np-trend-webapp-api`
  - 스테이지 `prod`(배포 5회 이력): 캐시 · X-Ray · 액세스 로그 · 상세 지표 꺼짐, 스로틀 */* burst 20 · rate 10, WAF 없음
  - 사용량 계획: `Webapp-Usage-Plan`(기타, id 0gtgam, prod, 20/10, **월 10,000건**) ← 키 `NP-Trend-Webapp-API-Key`; `WarmerOnly`(기타, id 1kpnm5, prod, 1/1, 일 300건) ← 키 `NP-Trend-Warmer-API-Key`
  - 권한 부여자 없음. 계정 수준 CloudWatch 로그 역할 미설정.
- HTTP API(v2) 없음. 사용자 지정 도메인(REST · v2) 없음.

---

## 10. CloudFront

- 배포 `E1PP4QRS4HH998` (`d2ti06wylez2yq.cloudfront.net`, Enabled, Deployed, 마지막 수정 2026-10-18)
  - 별칭 없음, 인증서 CloudFront 기본, PriceClass_All, HTTP/2, IPv6 켬, 기본 루트 index.html, 로깅 꺼짐, 사용자 지정 오류 응답 없음, 주석 없음
  - 오리진 1: S3 `np-trend-frontend-assets` REST 엔드포인트 + OAC `E211ZG90E92H0L`(이름 `oac-np-trend-frontend-assets.s3.ap-northeast-2.amazo-mf3r96usiy6`, 항상 서명)
  - 오리진 2: `33jdh3age1.execute-api.ap-northeast-2.amazonaws.com`, 경로 `/prod`, https-only, **사용자 지정 헤더 `x-api-key`(값은 API 키)**
  - 기본 동작 → S3, redirect-to-https, GET/HEAD, Managed-CachingOptimized, CloudFront Function `novelflow-spa-rewrite`(viewer-request)
  - `/api/*` → API Gateway, 모든 메서드, Managed-CachingOptimized + Managed-CORS-CustomOrigin(쿼리 문자열 전달 none)
  - Web ACL `novelflow-web-plan` 연결
- CloudFront Function: `novelflow-spa-rewrite`(nf, cloudfront-js-2.0, LIVE, "SPA routing: extensionless paths -> /index.html")
- 사용자 지정 캐시 · 오리진 요청 · 응답 헤더 정책 없음, KeyValueStore 없음, Lambda Edge 없음, ACM 인증서(us-east-1 · ap-northeast-2) 없음, Route 53 호스팅 영역 없음.
- 메모리 기록상 이 배포는 **CloudFront 정액 Free 요금제**에 가입돼 있고 Web ACL이 그 요금제에 딸려 있습니다.

---

## 11. WAF

- CLOUDFRONT(us-east-1): `novelflow-web-plan`(nf) — 기본 Allow, 용량 2, 규칙 1개 `per-ip-rate`(RateBased, IP별 300초 1,000건 → Block). OnSourceDDoS ALBLowReputationMode ACTIVE_UNDER_DDOS. 로깅 설정 없음, IP 세트 없음. 연결 배포 `E1PP4QRS4HH998`.
- REGIONAL(ap-northeast-2): 없음.

---

## 12. IAM

### 사용 중인 역할
| 역할 | 계열 | 신뢰 | 관리형 정책 | 인라인 정책 → 권한 요약 |
|---|---|---|---|---|
| NpTrendCrawlerLambdaExecutionRole | NpT | lambda | AWSLambdaBasicExecutionRole, AmazonS3FullAccess, AmazonSQSFullAccess, AmazonDynamoDBFullAccess_v2, AmazonSSMReadOnlyAccess | NovelFlowCrawlerAuthCookies → ssm:PutParameter `/NP-Trend/AUTH_COOKIES`; NovelFlowEpisodeHistoryRW → ddb Get/Put `NovelFlowEpisodeHistory`; NovelFlowNotify → lambda:Invoke `novelflow-discord-notify`; NpTrendContestParameter2025Access → ssm Get/Put `/NP-Trend/Contest2025/{LastCheckedID,RecheckIDs}` |
| NpTrendCrawlerStepFunctionExecutionRole | NpT | states | AWSLambdaRole, AWSStepFunctionsFullAccess, AmazonEventBridgeFullAccess, CloudWatchLogsFullAccess | NovelFlowContest2026DMapS3 → s3 Get/Put/List/멀티파트 `novelflow-contest-2026-<ACCT>`; NovelFlowContest2026RawRead → s3 List(조건) · Get `novelflow-raw-html-…/contest/2026/*`; NovelFlowContest2026RunLock → ddb PutItem `NovelFlowContest2026`; NovelFlowDailyRunLock → ddb PutItem `NovelRanks`; PurgePipelineQueues → sqs:PurgeQueue 큐 3개 |
| NpTrendWebappAPIRole (/service-role/) | NpT | lambda | AWSLambdaBasicExecutionRole, AmazonDynamoDBReadOnlyAccess | NovelFlowEpisodeHistoryRead → ddb GetItem `NovelFlowEpisodeHistory` |
| novelflow-discord-notify-role | nf | lambda | AWSLambdaBasicExecutionRole | - |
| novelflow-usage-watch-role | nf | lambda | AWSLambdaBasicExecutionRole | usage-watch → apigateway GET 사용량 계획 0gtgam, cloudwatch:GetMetricStatistics · freetier:GetFreeTierUsage(*), budgets:ViewBudget `NP-Trend-Monthly-Cost`, ssm:GetParameter `/NovelFlow/ALGOLIA_USAGE_API_KEY`, lambda:Invoke `novelflow-discord-notify` |
| novelflow-usage-watch-scheduler | nf | scheduler | - | invoke → lambda:Invoke `novelflow-usage-watch` |
| Amazon_EventBridge_Scheduler_SFN_029cc3c691 (/service-role/) | 기타 | scheduler | 고객 관리형(자동 생성) | states:StartExecution `NpTrendCrawlerWorkflow`, sqs:SendMessage `np-trend-crawler-dlq` |
| Amazon_EventBridge_Scheduler_SFN_376ddf2108 (/service-role/) | 기타 | scheduler | 고객 관리형 | states:StartExecution `NpTrendContestDataPipelineMainWorkflow` · `NovelFlowContest2026DMapWorkflow`, lambda:Invoke `novelflow-contest-2026-id-collector` |
| Amazon_EventBridge_Scheduler_LAMBDA_6bb16a892c (/service-role/) | 기타 | scheduler | 고객 관리형 | lambda:Invoke `np-trend-utils-lambda-warmer` |

### 쓰이지 않는 역할 · 정책 (이전하지 말고 정리 후보)
- `Amazon_EventBridge_Invoke_ECS_1115174405`(마지막 사용 2025-07-15), `Amazon_EventBridge_Scheduler_ECS_2b41f4ed14`(2025-09-04) — 옛 ECS 크롤러용
- `Amazon_EventBridge_Scheduler_LAMBDA_75b27cdb87`(2025-10-31) — 2025 공모전 id-collector 스케줄용, 해당 스케줄 없음
- `StepFunctions-NpTrendContestDataParserExpressWork-role-{7t1v7jr0e,hj79docok,n5tppzi2m}` — 사용 기록 없음, 존재하지 않는 Lambda(`parse-contest-novel-details-batch`) 참조
- `StepFunctions-NpTrendContestDataPipelineMainWorkf-role-exgs611p9`(2025-10-01) — 상태 머신은 지금 다른 역할 사용, 없는 Lambda `consolidate-contest-data` · 상태 머신 `ContestDataParserExpressWorkflow` 참조
- 연결 없는 고객 관리형 정책 6개: `CloudWatchLogsDeliveryFullAccessPolicy-f9e604dd…`, `XRayAccessPolicy-7998631b…`, `XRayAccessPolicy-2ae4feb1…`, `AWSLambdaBasicExecutionRole-f9aae117…`, `LambdaInvokeScopedAccessPolicy-46243b6d…`, `LambdaInvokeScopedAccessPolicy-85804d81…`
- ECS 작업 정의가 참조하는 `NpTrendCrawlerTaskRole` · `ecsTaskExecutionRole`은 IAM에 없음

### 사용자
- 관리자 사용자 1명(이름 변경 예정)

---

## 13. SSM Parameter Store · Secrets Manager
- `/NP-Trend/AUTH_COOKIES` (SecureString) — 크롤러가 매일 갱신(마지막 2026-12-07)
- `/NP-Trend/NOVELPIA_ID` (SecureString)
- `/NP-Trend/NOVELPIA_PASS` (SecureString)
- `/NP-Trend/Contest2025/LastCheckedID` (String, 2025-10-31 이후 갱신 없음)
- `/NP-Trend/Contest2025/RecheckIDs` (String)
- `/NovelFlow/ALGOLIA_USAGE_API_KEY` (SecureString)
- 모두 Standard tier. us-east-1에는 없음. Secrets Manager 비밀 없음(두 리전). 고객 관리형 KMS 키 없음.

---

## 14. 예산 · 비용 · 기타
- Budget `NP-Trend-Monthly-Cost`(NP): COST, 월 5 USD, 알림 ACTUAL > 80% · 100% · 400%, FORECASTED > 80%(구독자 값 생략)
- Cost Anomaly: 모니터 `Default-Services-Monitor`(서비스 차원), 구독 `Default-Services-Subscription`(DAILY, 영향 ≥ 100 USD 이고 ≥ 40%, EMAIL) — 계정 기본값, 프로젝트 전용 아님
- **옛 ECS 잔재**: 클러스터 `np-trend-cluster`(서비스 · 작업 0, CFN 스택 `Infra-ECS-Cluster-np-trend-cluster-d4113946`이 생성), 작업 정의 `np-trend-crawler-task:2,3,4`(ACTIVE, Fargate 1vCPU/2GB, 이미지 `crawler:latest` — 지금 ECR에 그 태그 없음)
- **Lambda 없는 로그 그룹**: `/aws/lambda/np-trend-crawler-purge-sqs`, `/aws/lambda/np-trend-crawler-save-to-s3`, `/aws/vendedlogs/states/MyStateMachine-Logs`, `/aws/vendedlogs/states/NpTrendContestDataParserExpressWorkflow-Logs`, `/ecs/np-trend-crawler-task`, `/aws/ecs/containerinsights/np-trend-cluster/performance`
- 기본값만 있는 것(무시): Athena `primary`, X-Ray `Default` 그룹, 기본 VPC
- 없음: CloudTrail 추적, Config, GuardDuty, Cognito, Kinesis/Firehose, Glue, RDS, SES, AppSync, Lambda Layer, us-east-1 Lambda, S3 Access Point
- 외부 의존: Algolia(앱 · 색인 — 환경 변수로만 연결), Discord 웹훅

---

## 15. 이름 계열 요약
| 계열 | 리소스 |
|---|---|
| np (`np-trend*`) | Lambda 12개, SQS 5개, S3 4개(data-ranking, data-test, contest-2025, frontend-assets), ECR `np-trend/crawler` · `np-trend/contest2025`, 알람 `np-trend-crawler-dlq-alarm`, SNS 토픽, 스케줄 `run-np-trend-crawler-daily`, ECS 클러스터 · 작업 정의, OAC 이름 |
| NP (`NP-Trend*`) | REST API 이름, API 키 2개, 스케줄 `NP-Trend-Warmer-Schedule`, 예산, SSM `/NP-Trend/*` 5개, IAM 사용자, 태그 값 `Project=NP-Trend` |
| NpT (`NpTrend*`) | 상태 머신 3개, IAM 역할 3개(+ 미사용 `StepFunctions-NpTrend…` 4개) |
| NF (`NovelFlow*`) | 테이블 `NovelFlowContest2026` · `NovelFlowEpisodeHistory`, 상태 머신 `NovelFlowContest2026DMapWorkflow`, 스케줄 `NovelFlowContest2026Daily` · `Prep`, SSM `/NovelFlow/…`, 인라인 정책 이름 다수 |
| nf (`novelflow*`) | Lambda 6개, S3 3개, ECR `novelflow/contest-2026`, 알람 4개, 규칙 2개, 스케줄 `novelflow-usage-watch`, CloudFront Function, Web ACL, IAM 역할 3개 |
| 기타 | 테이블 `NovelRanks` · `NovelRanksTest` · `ContestStats2025` · `ContestStatsTest`, 스케줄 `RunContestDataPipelineDaily`, 사용량 계획 `Webapp-Usage-Plan` · `WarmerOnly`, 자동 생성 `Amazon_EventBridge_*` 역할, CloudFront 배포(이름 없음) |

---

## 16. 의존 관계 지도

```
[Scheduler run-np-trend-crawler-daily 21:00] --(SFN_029cc3c691)--> SFN NpTrendCrawlerWorkflow   (DLQ: SQS np-trend-crawler-dlq)
SFN NpTrendCrawlerWorkflow
  -> DDB NovelRanks (RUN_LOCK putItem)
  -> SQS np-trend-crawler-queue (purge)
  -> Lambda np-trend-crawler-get-ranking --SQS_QUEUE_URL--> SQS np-trend-crawler-queue
  -> SFN NpTrendCrawlerExpressWorkflow (.sync) -> Lambda np-trend-crawler-get-novel-data
        get-novel-data --RAW_HTML_BUCKET--> S3 novelflow-raw-html-<ACCT>-…-an ; --SQS_QUEUE_URL--> np-trend-crawler-queue
                       --(코드 기본값)--> DDB NovelFlowEpisodeHistory ; SSM /NP-Trend/AUTH_COOKIES · NOVELPIA_ID · NOVELPIA_PASS
  -> Lambda np-trend-crawler-consolidate-data --S3_BUCKET_NAME--> S3 np-trend-data-ranking ; --RAW_HTML_BUCKET--> raw-html 버킷 ; --SQS_QUEUE_URL--> crawler-queue ; --(코드)--> Lambda novelflow-discord-notify
  -> Lambda novelflow-discord-notify (중복 실행 · 복구 알림)
S3 np-trend-data-ranking --ObjectCreated--> Lambda np-trend-data-ingestion --DYNAMODB_TABLE_NAME--> DDB NovelRanks
DDB NovelRanks Stream --ESM--> Lambda np-trend-algolia-updater --> Algolia(외부) ; 실패 -> SQS np-trend-data-pipeline-dlq

[Scheduler NovelFlowContest2026Daily 00:00] --(SFN_376ddf2108)--> SFN NovelFlowContest2026DMapWorkflow
  -> Lambda novelflow-contest-2026-fanout / -id-collector (S3_BUCKET_NAME -> S3 novelflow-contest-2026-<ACCT>)
  -> DDB NovelFlowContest2026 (RUN_LOCK)
  -> Distributed Map (ItemReader S3 novelflow-contest-2026-<ACCT>, raw-html contest/2026/*) -> Lambda novelflow-contest-2026-parser-dmap
        parser-dmap --RAW_HTML_BUCKET--> S3 novelflow-raw-html-<ACCT>-…-an ; --(코드)--> DDB NovelFlowEpisodeHistory · NovelFlowContest2026
  -> Lambda novelflow-contest-2026-consolidate-dmap --DYNAMODB_TABLE_NAME--> DDB NovelFlowContest2026 ; --STATE_BUCKET--> S3 novelflow-contest-2026-<ACCT>
  -> Lambda novelflow-discord-notify
[Scheduler NovelFlowContest2026Prep, DISABLED] --(SFN_376ddf2108)--> Lambda novelflow-contest-2026-id-collector

[Scheduler RunContestDataPipelineDaily, DISABLED] --> SFN NpTrendContestDataPipelineMainWorkflow
  -> SQS purge task/result-queue-2025 -> Lambda np-trend-contest-get-id-list (S3 np-trend-contest-2025, 두 큐)
  -> Lambda np-trend-contest-check-completion (result-queue) -> Lambda np-trend-contest-consolidate-data (DDB ContestStats2025, result-queue)
  SQS np-trend-contest-task-queue-2025 --ESM(Disabled)--> Lambda np-trend-contest-detail-parser-2025 (Inactive) --> result-queue
  Lambda np-trend-contest-id-collector-2025 --> S3 np-trend-contest-2025, SSM /NP-Trend/Contest2025/*  (호출하는 스케줄 없음)

웹:
CloudFront E1PP4QRS4HH998 (WAF novelflow-web-plan, CFF novelflow-spa-rewrite)
  default -> S3 np-trend-frontend-assets (OAC E211ZG90E92H0L; 버킷 정책이 배포 ARN을 조건으로 참조)
  /api/*  -> API GW 33jdh3age1 /prod (x-api-key 헤더 = NP-Trend-Webapp-API-Key, 사용량 계획 Webapp-Usage-Plan)
API GW 33jdh3age1 (/, /{proxy+}) -> Lambda np-trend-webapp-api --(코드)--> DDB NovelRanks · ContestStats2025 · NovelFlowContest2026 · NovelFlowEpisodeHistory
[Scheduler NP-Trend-Warmer-Schedule */5] --> Lambda np-trend-utils-lambda-warmer --API_ENDPOINT--> API GW 33jdh3age1 (NP-Trend-Warmer-API-Key, WarmerOnly 계획)

감시 · 알림:
[Scheduler novelflow-usage-watch 09:30] --> Lambda novelflow-usage-watch --> API GW 사용량 계획 0gtgam, CloudFront 지표(E1PP4QRS4HH998), Budget NP-Trend-Monthly-Cost, SSM /NovelFlow/ALGOLIA_USAGE_API_KEY, Algolia, Lambda novelflow-discord-notify
알람 5개 --> SNS np-trend-crawler-failure-notifications (email)
알람 5개 --(rule novelflow-alarm-state)--> Lambda novelflow-discord-notify --> Discord(외부)
SFN 3개 실패 --(rule novelflow-pipeline-failure)--> Lambda novelflow-discord-notify + SNS np-trend-crawler-failure-notifications
알람 참조: novelflow-daily-no-success-26h -> SFN NpTrendCrawlerWorkflow ; novelflow-contest-2026-no-success-26h -> SFN NovelFlowContest2026DMapWorkflow ;
           novelflow-daily-ingestion-errors -> Lambda np-trend-data-ingestion ; novelflow-contest-2026-collector-errors -> Lambda novelflow-contest-2026-id-collector ;
           np-trend-crawler-dlq-alarm -> SQS np-trend-crawler-dlq
이미지: ECR np-trend/crawler -> Lambda get-ranking · get-novel-data ; ECR novelflow/contest-2026 -> Lambda novelflow-contest-2026-parser-dmap ; ECR np-trend/contest2025(빈 저장소) -> Lambda np-trend-contest-detail-parser-2025
```

---

## 이전 시 주의

### 제자리 이름 변경 가능 여부
| 유형 | 제자리 변경 | 비고 |
|---|---|---|
| Lambda 함수 이름 | 불가 → 새로 만들기 | 상태 없음. 그러나 ESM · S3 알림 · 리소스 정책 · 스케줄 · 상태 머신 정의 · 알람 차원 · 코드 기본값(`novelflow-discord-notify`)이 모두 이름으로 참조. 로그 그룹도 새로 생김 |
| DynamoDB 테이블 | 불가 → 새 테이블 + 데이터 이동 | PITR 복원 · 백업 복원은 새 이름으로 가능(PITR 꺼진 NovelRanks · ContestStats2025는 온디맨드 백업이나 S3 내보내기/가져오기 필요). 복원 시 Stream · PITR · 삭제 방지 · 태그는 다시 켜야 하고 Stream ARN이 바뀌어 ESM도 새로 만들어야 함. 백엔드 코드가 테이블 이름을 박아 두었음 |
| S3 버킷 | 불가 → 새 버킷 + 복사 | 버전 관리 버킷은 일반 sync로 이전 버전이 넘어가지 않음. 알림 · CloudFront OAC 정책 · IAM 정책 리소스 갱신 필요 |
| SQS 큐 | 불가 | 모두 비어 있어 새로 만들기만 하면 됨 |
| Step Functions | 불가 | Standard 실행 이력은 따라오지 않음 |
| ECR 저장소 | 불가 | 새 저장소에 다시 푸시하고 Lambda 이미지 URI 변경 |
| Scheduler 스케줄 · EventBridge 규칙 · CloudWatch 알람 | 불가 | 새로 만들기(상태 없음) |
| SNS 토픽 | 불가 | 새 이메일 구독은 다시 확인 필요 |
| CloudFront Function · WAF Web ACL | 불가 | Web ACL은 정액 요금제에 딸려 있어 Terraform 관리 범위를 따로 확인해야 함 |
| IAM 역할 · 관리형 정책 | 불가 | 새로 만들기 |
| IAM 사용자 | **가능**(`update-user --new-user-name`) | |
| SSM 파라미터 | 불가 | 값 복사 후 새 이름 |
| 예산 | 불가(Terraform에서 이름 변경은 교체) | |
| 로그 그룹 | 불가 | 대부분 무기한 보존이라 정리 기회 |
| API Gateway REST API 이름 · 사용량 계획 이름 · API 키 이름 | **가능**(ID 유지, 키 값 유지) | 스테이지 이름 변경은 재생성 |
| CloudFront 배포 · OAC 이름 | **가능**(배포는 이름 없음, OAC 이름은 수정 가능) | |

### 데이터가 있는 리소스 (대략 크기)
- DynamoDB: ContestStats2025 686MB(1.74M 항목, GSI 645MB 별도), NovelFlowContest2026 276MB(334K, GSI 263MB), NovelRanks 206MB(316K, GSI 189MB), NovelFlowEpisodeHistory 25MB(8.9K), 테스트 테이블 2개 약 4MB — 기본 테이블 합 약 1.2GB
- S3: raw-html 1.60GB, contest-2026 776MB, data-ranking 190MB, data-test 64MB, 나머지 합 약 8MB — 합 약 2.6GB(이전 버전 포함)
- ECR: 이미지 2개 약 1.06GB(git 태그에서 다시 빌드 가능)
- CloudWatch Logs: 약 577MB(대부분 무기한 보존)
- SSM: SecureString 4개(값 수동 이전 필요, 인증 쿠키는 매일 갱신됨)

### Terraform state에 비밀값이 들어가는 곳
- Lambda 환경 변수 `DISCORD_WEBHOOK_URL`, `ALGOLIA_ADMIN_API_KEY`, `API_KEY`(워머)
- CloudFront 오리진 사용자 지정 헤더 `x-api-key`
- API Gateway API 키 리소스(값이 state에 기록)
- SSM SecureString을 리소스로 관리할 경우
