# Readerboard 2단계: Terraform 으로 인프라를 새 이름으로 옮기기

2026-12-08 · 사용자와 정한 내용을 적은 설계. 1단계(AWS 밖 이름 변경)는 `2026-12-08-readerboard-rename-design.md`, 결정은 DECISIONS 2026-12-08 「프로젝트 이름을 Readerboard 로 바꾼다」.

## 왜

- 프로젝트 이름을 Readerboard 로 바꿨지만 AWS 리소스는 `np-trend*` · `NP-Trend*` · `NpTrend*` · `NovelFlow*` · `novelflow*` 와 접두 없는 이름(`NovelRanks` 등)이 섞여 있다. 공개 리포의 코드 · 문서에 이 이름들이 그대로 보인다(포트폴리오).
- 데일리 파이프라인 · 웹 · 알림은 콘솔과 CLI 로 손으로 만들었고, 2026 공모전만 `contests/2026/deploy.sh`(bash) 로 만든다. 다시 만들 수 있는 정의가 없다.
- 사용자는 장기적으로 인프라를 코드로 정의하는 쪽(1단계 설계의 C)을 골랐고, 도구는 Terraform(채용 공고에 가장 자주 나옴, `plan` 이 이 프로젝트의 '먼저 `--dry-run`' 관행과 맞음).

## 목표

- 이 프로젝트의 AWS 리소스 이름을 **모두 `readerboard` 접두**로 통일한다(아래 「이름 규칙」). 예외는 「Terraform 밖에 두는 것」과 WAF `novelflow-web-plan`(아래 「가져와서 이름만 고친다」)뿐이다.
- 인프라와 Lambda 코드를 리포의 Terraform 코드로 정의한다. 배포는 한 가지 길: 머지 → 사용자가 `terraform apply`.
- PR 마다 CI 가 `terraform plan` 을 돌려 바뀌는 리소스를 PR 댓글로 남긴다(리뷰 봇도 본다).
- 옮기는 김에 바로잡는다: 운영 테이블 전부 PITR · 삭제 방지, Lambda 역할을 구성 요소별 최소 권한으로, 로그 보존 기간 설정, 비밀값을 환경 변수에서 SSM 으로.
- 옛 리소스와 잔재(2025 공모전 파이프라인 · 테스트 리소스 · 옛 ECS · 쓰지 않는 IAM)를 지운다.

## 하지 않을 것

- 개발 · 운영 환경 분리(테스트 리소스는 정리한다, 비용 · 관리 두 배).
- 파이프라인 로직 · 수집 시각 · 화면 변경. 이름과 배포 방식만 바꾼다.
- 사용자 도메인 연결(사용자가 나중에 브랜딩과 함께 한다), 백엔드 Rust 재구현(메모 — 따로 검토).
- 머지하면 자동 배포(C 안). GitHub 에는 쓰기 권한을 주지 않는다.

## 실패로 볼 것 (돌아가도 실패)

- 데일리 21:00 · 공모전 00:00 수집을 하루라도 놓치거나, 옛 · 새 테이블 양쪽에 나뉘어 쓰인 날이 생긴다.
- 비밀값(Discord 웹훅 · Algolia 쓰기 키 · API 키)이나 개인 연락처가 PR 댓글 · CI 로그(공개 리포라 누구나 봄) · 리포에 나온다.
- 데이터 복사가 적재 Lambda 나 Algolia 동기화를 대량으로 깨워 과거 전체를 다시 적재하거나 Algolia 한도를 쓴다.
- 이전 비용이 월 예산($5)을 눈에 띄게 넘긴다.

## 제약

- **하루의 값은 제시간 값**(CLAUDE.md). 전환은 수집이 없는 시간(공모전 마감 01:00 이후 ~ 데일리 21:00 전)에 한다. 데일리는 21:15 KST, 공모전은 D+1 00:30 KST 뒤 재실행을 거절한다.
- 공모전 2026 은 아직 매일 수집 중이다(약 1년, 사람이 끝냄 — 종료일을 스케줄에 걸지 않는다). 옮기는 동안에도 끊기면 안 된다.
- 공개 리포: 계정 ID 를 코드에 박지 않는다(실행 때 `aws_caller_identity`). 개인 이메일도 리포에 두지 않는다.
- 다른 프로젝트 리소스 `kei-health-*` 는 건드리지 않는다.
- 운영 API 사용량(월 1만 건)을 시험에 쓰지 않는다.
- 현재 리소스 목록 · 연결 · 크기는 조사 결과(2026-12-08, 읽기 전용)를 따른다: Lambda 18, DynamoDB 6, S3 7, 상태 머신 4, 스케줄 6, 알람 5, API Gateway 1, CloudFront 1, IAM 역할 9.

## 접근 방법 (사용자와 고른 것)

**배포 흐름** — A 사용자가 로컬 `apply` / **B PR 에서 CI 가 `plan`, 머지 뒤 사용자가 `apply`(선택)** / C 머지하면 자동 `apply`.
B 는 인프라 변경이 PR 에 보이고 GitHub 에 쓰기 권한이 가지 않는다. C 는 GitHub 에 쓰기 권한과 수집 시간대 머지를 막는 장치가 필요해 뺐다.

**이름 통일 범위** — **가 전부 `readerboard-` 로(선택)** / 나 옛 이름이 든 것만 바꾸고 `NovelRanks` · `ContestStats2025` 는 그대로 가져오기.
가는 옮길 테이블이 둘 늘지만 이름 규칙이 하나가 되고 IAM 권한을 `readerboard-*` 로 좁게 줄 수 있다. 옮기는 비용 · 시간은 둘 다 작다.

**Terraform 나누기** — 가 한 덩어리 / **나 수명으로 둘: `data` + `app`(선택)** / 다 구성 요소별 여섯 개.
나는 평소 배포가 테이블 · 버킷을 건드릴 일을 구조로 막으면서 연결은 결정된 이름으로 단순하게 둔다. 다는 여러 곳이 함께 쓰는 연재 기록 테이블 · 원본 버킷 · 알림 Lambda 때문에 연결이 많아진다.
어느 안이든 상태 파일 버킷과 CI 역할은 `bootstrap` 으로 따로 둔다(Terraform 이 자기 상태 버킷을 스스로 만들 수 없다).

**옮기는 방식** — 사실상 하나: 이름을 바꿀 수 없는 리소스는 새 이름으로 옆에 만들고 수집이 없는 시간에 전환, 일주일 지켜본 뒤 옛 것을 지운다.
CloudFront 배포 · API Gateway 는 새로 만들지 않고 지금 것을 가져와 이름만 고친다(새로 만들면 주소 · Free 요금제 · API 키가 바뀐다).

## 범위

### 옮긴다 (새 이름으로 다시 만든다)
데일리 파이프라인 전부, 2026 공모전 파이프라인 전부, 웹 API Lambda · 워머 · 프론트 버킷 · CloudFront Function, 알림(Discord Lambda · SNS · 규칙 · 알람), 사용량 감시, 예산, SSM 매개변수,
테이블 4개(`NovelRanks` · `ContestStats2025` · `NovelFlowContest2026` · `NovelFlowEpisodeHistory`), 버킷 4개(데일리 결과 · 원본 HTML · 2026 공모전 상태 · 프론트), ECR 2개(크롤러 · 2026 파서).

### 가져와서 이름만 고친다 (ID 유지)
- CloudFront 배포 `E1PP4QRS4HH998` — 주소 · Free 요금제 유지. 오리진 · Function · OAC 연결은 새 리소스로 바꾼다. 이름 필드가 없어 설명(comment) · 태그만 readerboard 로 고친다(도메인은 README · 백엔드 CORS 에 쓰인다).
- API Gateway REST `33jdh3age1` · 스테이지 `prod` · 사용량 계획 2개 · API 키 2개 — 이름만 바꾼다(키 값 유지).
- WAF web ACL `novelflow-web-plan` — Free 요금제에 딸려 있다. **이 이름 그대로 가져와 계속 쓴다**(유일한 이름 예외, 2026-12-08 사용자 결정). 바꿔 달려면 Free 요금제를 해지(즉시)했다 다시 가입해야 하는데 재가입이 보장되지 않는다(계정당 Free 3개 · 해지분이 그 수에 드는지 문서에 없음 · "과거 사용량이 자격에 영향"이라는 문장). 설명(description) · 태그만 readerboard 로 고친다. 「먼저 확인할 위험」 1 · 「확인 결과」 1.

### 옮기지 않고 정리한다
- 2025 공모전 파이프라인: Lambda 6개(파서는 이미지도 없어 깨울 수 없음), 상태 머신, 큐 2개, 스케줄(비활성), ECR `np-trend/contest2025`(빈 저장소), SSM `/NP-Trend/Contest2025/*`.
  버킷 `np-trend-contest-2025`(2.5MB, ID 목록)는 새 원본 버킷 `archive/contest-2025/` 로 복사한 뒤 지운다. **테이블 `ContestStats2025` 는 웹이 읽으므로 옮긴다.**
- 테스트 테이블 2개 · 테스트 버킷 2개(코드 참조 없음 — 4단계를 기다리지 않고 1단계에서 목록을 보인 뒤 지운다. 시험은 dry-run 과 리허설로 대신한다), 옛 ECS 클러스터 · 작업 정의 · CFN 스택, 쓰지 않는 IAM 역할 8개 · 연결 없는 정책 6개,
  이미 없는 규칙을 가리키는 큐 정책.
- 옛 로그 그룹(옛 리소스의 무기한 보존 23개 · Lambda 없는 6개)은 **지우지 않고 보존 365일을 건다** — 조사에 쓸 수 있게 두고 기록은 1년 뒤 저절로 사라진다(빈 그룹은 비용 0).

### Terraform 밖에 두는 것
- **SSM SecureString 의 값**: Terraform 은 이름만 안다. 값은 한 번 쓰는 스크립트로 옮기고 사람이 갱신한다(아래 「비밀값」).
- **사람이 넣는 SSM String**(알림 이메일 · 수상작 ID · Discord 멘션 대상): Terraform 은 읽기만 한다(아래 「비밀값」).
- CloudFront 정액 요금제 구독(Terraform 이 다루지 않는 API), Algolia · Discord(외부), IAM 관리자 사용자 `NP-Trend`(사람 계정 — 끝에 CLI 로 `readerboard-admin` 으로 이름만 바꾼다. 키는 그대로).
- Step Functions 관리형 규칙 `StepFunctionsGetEventsForStepFunctionsExecutionRule`(AWS 가 만들고 관리).

## 이름 규칙

`readerboard-<구성 요소>-<역할>`, 소문자 하이픈. S3 버킷은 전역 고유라 끝에 계정 ID(`aws_caller_identity`, 코드에 박지 않음). SSM 은 `/readerboard/...`. 태그는 provider `default_tags` 로 `Project=Readerboard`, `ManagedBy=terraform`.

| 종류 | 지금 | 새 이름 |
|---|---|---|
| 테이블 | `NovelRanks` | `readerboard-daily-ranks` |
| | `NovelFlowEpisodeHistory` | `readerboard-episode-history` |
| | `NovelFlowContest2026` | `readerboard-contest-2026` |
| | `ContestStats2025` | `readerboard-contest-2025` |
| 버킷 | `np-trend-data-ranking` | `readerboard-daily-<acct>` |
| | `novelflow-raw-html-<acct>-ap-northeast-2-an` | `readerboard-raw-html-<acct>` |
| | `novelflow-contest-2026-<acct>` | `readerboard-contest-2026-<acct>` |
| | `np-trend-frontend-assets` | `readerboard-web-<acct>` |
| | (새) 상태 파일 | `readerboard-tfstate-<acct>` |
| Lambda | `np-trend-crawler-get-ranking` · `-get-novel-data` · `-consolidate-data` | `readerboard-daily-get-ranking` · `-get-novel-data` · `-consolidate` |
| | `np-trend-data-ingestion` · `np-trend-algolia-updater` | `readerboard-daily-ingest` · `readerboard-search-sync` |
| | `np-trend-webapp-api` · `np-trend-utils-lambda-warmer` | `readerboard-web-api` · `readerboard-web-warmer` |
| | `novelflow-contest-2026-id-collector` · `-fanout` · `-parser-dmap` · `-consolidate-dmap` | `readerboard-contest-2026-id-collector` · `-resolve-date` · `-parser` · `-consolidate` |
| | `novelflow-discord-notify` · `novelflow-usage-watch` | `readerboard-notify` · `readerboard-usage-watch` |
| 상태 머신 | `NpTrendCrawlerWorkflow` · `NpTrendCrawlerExpressWorkflow` · `NovelFlowContest2026DMapWorkflow` | `readerboard-daily` · `readerboard-daily-details` · `readerboard-contest-2026` |
| SQS | `np-trend-crawler-queue` · `np-trend-crawler-dlq` · `np-trend-data-pipeline-dlq` | `readerboard-daily-details` · `readerboard-daily-schedule-dlq` · `readerboard-search-sync-dlq` |
| ECR | `np-trend/crawler` · `novelflow/contest-2026` | `readerboard/crawler` · `readerboard/contest-2026-parser` |
| 스케줄 | 기본 그룹의 6개 | 그룹 `readerboard` 에 `daily` · `contest-2026-daily` · `contest-2026-prep`(비활성) · `web-warmer` · `usage-watch` |
| 알림 | SNS `np-trend-crawler-failure-notifications`, 규칙 `novelflow-pipeline-failure` · `novelflow-alarm-state`, 알람 5개 | SNS `readerboard-alerts`, 규칙 `readerboard-pipeline-failure` · `readerboard-alarm-state`, 알람 `readerboard-<대상>-<조건>` |
| 웹 | API `NP-Trend-Webapp-API-Gateway`, 계획 `Webapp-Usage-Plan` · `WarmerOnly`, 키 2개, Function `novelflow-spa-rewrite`, OAC | `readerboard-web-api`, `readerboard-web` · `readerboard-warmer`, 키 같은 이름, `readerboard-spa-rewrite`, OAC `readerboard-web` |
| SSM | `/NP-Trend/NOVELPIA_ID` · `NOVELPIA_PASS` · `AUTH_COOKIES`, `/NovelFlow/ALGOLIA_USAGE_API_KEY` | `/readerboard/novelpia/id` · `/password`, `/readerboard/daily/auth-cookies`, `/readerboard/algolia/usage-key` (+ 새 비밀값, 아래) |
| 기타 | 예산 `NP-Trend-Monthly-Cost` | `readerboard-monthly` |

함수 이름이 하는 일과 다르면 이참에 맞춘다(예: `-fanout` 은 SQS 판 시절 이름이고 지금은 기록 날짜만 정한다 → `-resolve-date`). 핸들러 함수 이름은 그대로 둬도 된다.

## Terraform 구성

```
infra/
  bootstrap/   상태 버킷(버전 관리 · 암호화 · 공개 차단), GitHub OIDC 공급자, CI plan 역할.
               처음엔 로컬 상태로 만들고 바로 S3 로 옮긴다. 거의 바뀌지 않는다.
  data/        테이블 4 · 버킷 4 · ECR 2. 모든 리소스에 prevent_destroy, 테이블은 PITR · 삭제 방지.
  app/         Lambda · 역할 · 상태 머신 · 큐 · 스케줄 · 규칙 · 알람 · SNS · 예산 · API Gateway · CloudFront · WAF · Function · 로그 그룹.
  modules/     되풀이되는 묶음만(예: Lambda + 역할 + 로그 그룹). 한 번만 쓰는 것은 모듈로 만들지 않는다.
```

- 상태: `readerboard-tfstate-<acct>` 버킷, 스택마다 키 하나(`bootstrap/` · `data/` · `app/`), Terraform 의 S3 기본 잠금(`use_lockfile`, 별도 잠금 테이블 없음).
- `app` 은 `data` 의 리소스를 **이름으로** 찾는다(데이터 소스 — 예: 테이블 스트림 ARN). 원격 상태 읽기는 쓰지 않는다.
- 리전 ap-northeast-2. CloudFront 용 WAF 만 us-east-1 provider 별칭.
- 상태 머신 정의는 리포의 JSON 을 `templatefile` 로 ARN 을 넣어 쓴다(지금 `YOUR_AWS_REGION` 치환 방식 대체).
- `apply` 는 스택별로: 평소엔 `app` 만. `data` 는 테이블 · 버킷을 바꿀 때만.

## 비밀값

- 지금 환경 변수 평문인 `DISCORD_WEBHOOK_URL`(알림) · `ALGOLIA_ADMIN_API_KEY`(검색 동기화) · `API_KEY`(워머)를 SSM SecureString(`/readerboard/discord/webhook-url` · `/readerboard/algolia/admin-key` · `/readerboard/web/warmer-key`)으로 옮기고,
  Lambda 가 실행 때 읽어 프로세스 안에 캐시한다. 환경 변수엔 매개변수 **이름**만 둔다. 그래야 상태 파일 · plan 에 값이 없다.
- SecureString 은 Terraform 이 만들지 않는다(값이 상태에 남고, CI 의 읽기 전용 역할은 복호화 권한이 없어 refresh 가 실패한다). IAM 정책은 정해진 이름으로 가리킨다.
  값 이전은 옛 매개변수 · 환경 변수에서 읽어 새 이름으로 쓰는 일회용 스크립트(값을 출력하지 않음).
- 어쩔 수 없이 상태에 남는 값: API Gateway API 키(가져오면 값이 기록됨), CloudFront 오리진 헤더 `x-api-key`. 상태 버킷은 비공개 · 암호화 · 버전 관리이고 읽을 수 있는 주체는 관리자와 CI plan 역할뿐이다.
- 알림 이메일(SNS 구독 · 예산 구독자)은 리포에 두지 않는다: SSM String `/readerboard/alerts/email` 을 데이터 소스로 읽고 `sensitive` 로 감싸 plan 에 보이지 않게 한다.
- **비밀은 아니지만 커밋하지 않는 설정**(설계 판단): 웹 API 의 수상작 ID 환경 변수 11개(`*_IDS_2025` · `*_IDS_2026` — CLAUDE.md 「award ID 커밋 금지」)와
  알림의 `DISCORD_MENTION_USER_ID` 는 사람이 만드는 SSM String(`/readerboard/web/<변수 이름>` · `/readerboard/discord/mention-user-id`)에 두고,
  Terraform 이 데이터 소스로 읽어 환경 변수를 채운다(이메일과 같은 방식 — CI plan 역할도 String 은 읽을 수 있다). 값을 바꾸려면 SSM 을 고친 뒤 `apply`.
- `HIDE_ADULT_CONTENT` 는 정책이지 비밀이 아니므로 Terraform 코드에 `true` 로 둔다(CLAUDE.md: 운영에서 켜져 있음). 끄고 켜는 것은 PR → `apply`.
- **콘솔에서 Lambda 설정을 직접 바꾸지 않는다** — 다음 `apply` 가 말없이 되돌린다(성인작 제외 장치가 꺼질 수 있다). OPERATIONS 에 적는다.

## Lambda 코드와 이미지

- **zip**: 빌드 스크립트(`infra/scripts/build.sh` 같은 것)가 함수별 zip 을 만든다. 플랫폼 휠이 필요한 곳(consolidate 의 `zstandard` x86_64, 백엔드 arm64)은 지금 OPERATIONS 의 명령을 그대로 옮긴다.
  **소스가 같으면 plan 에 코드 변경이 나오지 않아야 한다**(결정적 빌드 또는 입력 해시 — 방법은 빌더). Terraform 은 만든 zip 과 해시를 쓴다.
- **이미지**(크롤러 · 2026 파서): 태그는 빌드 입력의 해시. `apply` 전 스크립트가 그 태그가 ECR 에 없을 때만 빌드 · 푸시하고(OPERATIONS 의 `--provenance=false` · v2 schema 규칙 유지),
  Terraform 은 그 태그를 쓴다. CI plan 은 태그만 계산하고 푸시하지 않는다. ECR 수명 주기는 지금처럼 최신 하나(롤백은 git 태그에서 다시 빌드).
- **배포 버전 기록**(설계 판단): Lambda 설명에는 `git describe` 대신 **빌드 입력 해시의 앞부분**을 넣는다 — 태그 뒤 커밋 하나만으로 모든 Lambda 가 plan 에 "변경"으로
  나오면 PR 댓글의 의미가 없어지기 때문이다. 배포 기록은 `apply` 할 때마다 머지 커밋에 거는 태그 하나(`app-vX.Y.Z`, `data` 스택은 `data-vX.Y.Z`)로 남긴다.
  구성 요소별 태그(`crawler-v*` · `contest2026-v*` · `web-v*`)는 이전이 끝나면 더 걸지 않는다(옛 태그는 기록으로 남김).
- **프론트 배포**(설계 판단): 정적 파일은 Terraform 객체로 관리하지 않고, 같은 배포 명령 안의 스크립트 단계(빌드 → `assets` 동기화 → `index.html` no-cache → 무효화)로 둔다.
  프론트 빌드는 지금처럼 로컬 `.env*`(커밋 안 함)를 쓴다. 순서는 지금과 같이 백엔드(`apply`) → 프론트.
- 크롤러 이미지 하나를 Lambda 두 개가 공유하는 문제(한쪽만 바뀌면 다른 쪽이 지워진 이미지를 가리킴)는 Terraform 이 두 함수를 같은 태그로 함께 바꾸므로 사라진다.

## CI (`terraform plan`)

- GitHub OIDC → 역할 `readerboard-ci-plan`. 신뢰 조건은 이 저장소의 `pull_request` 와 `main` 으로 한정(이 저장소는 불변 sub 형식이라 `repo:hrtar0305@62719570/Readerboard@1010517103:pull_request` 처럼 소유자 · 저장소 ID 가 들어간다). 포크 PR 에는 OIDC 토큰이 없으므로 plan 을 건너뛴다.
- 권한: 제어면 읽기(describe/list/get) + 상태 버킷 읽기. **데이터 읽기는 막는다** — S3 객체(상태 버킷 제외) · DynamoDB 항목 · SSM 복호화 · 비밀값.
- PR 댓글에는 **바뀌는 리소스 주소와 동작(생성 · 변경 · 교체 · 삭제) 목록과 개수만** 싣는다. 전체 plan 은 CI 로그에도 출력하지 않는다(공개 리포라 Actions 로그를 누구나 본다).
  교체 · 삭제가 하나라도 있으면 댓글 맨 위에 눈에 띄게 적는다(특히 `data` 스택).
- 기존 CI(테스트)와 같은 워크플로에 job 으로 넣거나 따로 둔다 — 빌더. 리뷰 봇은 CI 통과 뒤 도므로 plan 댓글이 먼저 달린다.

## 코드 변경

- 박혀 있는 리소스 이름을 환경 변수로: 백엔드 테이블 4개(`NovelRanks` · `ContestStats2025` 는 지금 코드에 박혀 있음), 크롤러의 SSM 이름, 알림 함수 이름 기본값,
  사용량 감시의 기본값(사용량 계획 ID · 배포 ID · 예산 이름 · SSM 이름), 2026 파서 · 적재의 테이블 기본값. Terraform 이 환경 변수를 채운다.
- 비밀값을 SSM 에서 읽기: `discord_notify.py` · `update_search_index.py` · `lambda_warmer.py`.
- 알림 Lambda 의 상태 머신 이름 → 표시 이름 표(`NpTrendCrawlerWorkflow` 등)와 알람 이름 표를 새 이름으로. 전환 기간에는 옛 이름도 함께 둔다(옛 파이프라인 실패도 같은 알림으로 와야 한다 — 새 알림 Lambda 를 먼저 띄우고 옛 규칙도 새 Lambda 로 돌린다).
- 문구: Discord 봇 이름 · User-Agent, API 환영 문구 `Welcome to NovelFlow API`.
- `scripts/` 의 기본 리소스 이름(백필 · 재파싱 스크립트)을 새 이름으로.
- 없앨 것: `contests/2026/deploy.sh`, `scripts/setup_episode_history.sh`(Terraform 이 대신함), 2025 공모전 코드는 리포에 남긴다(기록) — 배포 대상에서만 빠진다.
- 문서: OPERATIONS 의 배포 절차를 "머지 → `build` → `apply`" 로 다시 쓰고, ARCHITECTURE · CLAUDE.md(배포 · 리소스 이름 규칙 · 복사본 목록) · README 를 고친다. DECISIONS 에 새 항목.

## 옮기는 순서

각 단계는 PR 하나 이상이고, 머지 → 사용자 `apply`(또는 사용자가 지켜보는 자리에서 승인 뒤 에이전트가 실행) → 확인. 수집 시간대(20:55~21:20, 23:55~01:00 KST)에는 전환하지 않는다.

**0. 기반** — `bootstrap` 스택, CI plan job. 먼저 「먼저 확인할 위험」을 읽기 전용으로 확인한다.

**1. 알림 · 감시** — 새 SNS(이메일 구독은 사용자가 메일에서 확인), 새 알림 Lambda, 새 규칙 · 사용량 감시 · 예산. 옛 규칙의 대상도 새 알림 Lambda 로 돌려 알림 입구를 하나로 만든다.
옛 사용량 감시 스케줄은 새 것이 한 번 돈 뒤 끈다.

**2. 웹** — API Gateway · CloudFront · WAF 가져오기(plan 이 "변경 없음"이 될 때까지 맞춘 뒤 이름만 바꾸는 PR). 새 API Lambda(아직 **옛 테이블**을 환경 변수로 읽음), 새 워머, 새 프론트 버킷 · Function · OAC.
API Gateway 연결을 새 Lambda 로, CloudFront 오리진을 새 버킷으로 바꾼다. 역할은 전환 기간 동안 옛 · 새 테이블 모두 읽을 수 있게.

**3. 파이프라인 전환(데일리 + 2026 공모전 + 웹 테이블을 같은 날)** — 연재 기록 테이블과 원본 버킷을 두 파이프라인이 함께 쓰므로 따로 옮기면 한쪽이 옛 곳에 쓰는 날이 생긴다. 그래서 하루에 함께 옮긴다.
데일리 `test_mode` 는 랭킹 목록만 받고 끝나서 상세 받기 · 합치기 · 연재 기록 · 잠금 · purge · S3 알림 → 적재 · 스트림 → 검색 동기화를 새 역할로 한 번도 돌려 보지 못한다.
최소 권한 역할로 새로 쓰는 만큼 그 경로를 실제 쓰기로 먼저 돌려 본다(**리허설**, 설계 판단).

- **미리**: `data` 스택에 버킷 · ECR 을 만들고 이미지 푸시, `app` 스택에 새 파이프라인을 **스케줄 꺼진 채** 만든다. 옛 테이블 4개 온디맨드 백업, PITR 이 꺼진 두 테이블은 PITR 을 켠다(내보내기에 필요).
  `ContestStats2025` 는 쓰기가 없으므로 이때 최종본으로 옮긴다(아래 가져오기 절차 그대로, 웹 환경 변수만 전환일에).
- **리허설(전환 전날, 01:00 이후 ~ 18:00)**:
  1. 나머지 테이블 3개를 S3 로 내보내 **최종 이름으로 가져온다**(리허설용 사본 — 아직 `data` 스택이 관리하지 않는다). S3 가져오기는 쓰기 용량 요금도 스트림 이벤트도 없다. 데일리 사본에 스트림을 켠다.
  2. 옛 버킷을 새 버킷으로 복사(현재 버전만). **데일리 버킷의 S3 알림은 이 복사가 끝난 뒤에 단다** — 먼저 달면 4,429개 파일이 적재 Lambda 를 깨워 과거 전체를 다시 적재한다.
  3. `app` 을 `apply` 해 S3 알림 · 스트림 → 검색 동기화 연결을 만든다. SSM 값 복사(인증 쿠키 포함).
  4. 새 데일리를 `scheduled` 없이 손으로 한 번 끝까지 돌린다(잠금 없음, 사본에 오후 값으로 씀). 새 공모전은 어제 날짜를 `reprocess` 로 실제 쓰기까지 돌린다(원본에서 다시 계산 — 같은 값을 덮어씀, 노벨피아 요청 없음, 마감 없음).
     웹은 아직 옛 테이블을 읽으므로 화면 영향은 없다. Algolia 레코드는 제목 · 작가 이름뿐이라 영향이 없다.
  5. 확인: 각 단계 Lambda 로그 오류 0, 사본에 그날 항목 · 통계 · 연재 기록 갱신, S3 알림 → 적재 · 검색 동기화 호출 성공.
- **전환일(다음 날, 공모전 실행이 끝난 01:00 이후 ~ 데일리 전)**:
  1. 옛 스케줄 두 개를 끈다.
  2. 리허설 사본 테이블 3개를 지우고, 옛 테이블을 **다시 내보내 최종 이름으로 다시 가져온다**(리허설이 쓴 오후 값 · 사본 이후 옛 테이블에 쓰인 전날 21:00 · 오늘 00:00 값을 빠짐없이 맞추는 가장 단순한 길).
     가져온 테이블을 `data` 스택이 import 하고 스트림 · PITR · 삭제 방지를 켠다. `app` 을 다시 `apply` 해 스트림 연결을 새 스트림 ARN 으로.
  3. 버킷 차이만 다시 복사(그 사이 옛 파이프라인이 쓴 공식 파일 — 알림이 그 파일을 한 번 적재해도 같은 값이라 무해).
  4. 새 스케줄 두 개를 켠다. 웹 API 의 테이블 환경 변수를 새 테이블로 바꾼다.
  5. 확인: 테이블 항목 수 옛 = 새, 웹 주요 API 응답이 전환 전과 같음, 그날 21:00 데일리 · 다음 00:00 공모전 첫 실행 성공(사용자와 함께 지켜봄).
- **첫 실행이 실패하면**(설계 판단 — 사용자 원칙 "늦더라도 온전한 데이터 우선"): 자동 재실행까지 실패하면 마감(데일리 21:15, 공모전 D+1 00:30) 전에
  **옛 파이프라인을 손으로 돌려 그날을 살린다**(옛 Lambda · 상태 머신 · SSM 은 일주일 동안 그대로 있다). 그날 옛 테이블 · 버킷에 쓰인 것은 원인을 고친 뒤
  그 날짜 항목을 새 테이블에서 지우고 옛 테이블에서 복사해 맞춘다(날짜 하나 단위 복사 스크립트). 하루를 놓치는 것보다 하루 동안 다른 곳에 쓰고 맞추는 쪽을 고른다.
- 되돌리기: 옛 리소스를 지우기 전까지는 옛 스케줄을 켜고 웹 환경 변수를 되돌리면 된다(그 사이 새 테이블에만 쓰인 날은 옛 테이블로 복사).

**4. 일주일 지켜본 뒤 정리** — 옛 리소스 · 「옮기지 않고 정리한다」 목록을 지우는 스크립트를 먼저 dry-run 으로 돌려 목록을 사용자에게 보이고 실행한다. 테이블 · 버킷은 지우기 전 마지막 백업.
옛 SSM · 로그 그룹 · IAM 잔재 · 관리자 사용자 이름 변경까지. 끝나면 `np-trend` · `NovelFlow` · `novelflow` 로 리소스를 찾아 0개임을 확인한다(`kei-health-*` · WAF `novelflow-web-plan` · 보존 365일을 건 옛 로그 그룹 제외).

## 확인 방법

- 가져오는 리소스(CloudFront · API Gateway · WAF): 가져온 직후 plan 이 "변경 없음".
- 단계마다: plan 의 바뀌는 목록이 그 단계의 의도와 같은지(특히 `data` 의 교체 · 삭제 0), 새 리소스로 시험 실행.
- 전환일: 위 7번. 이후 일주일 매일 점검에 새 이름으로 확인.
- 파이썬 테스트 · 프론트 빌드는 지금 CI 그대로. 바뀐 코드(SSM 읽기 · 이름 환경 변수)는 단위 테스트를 더한다.

## 비용

- 테이블 내보내기 · 가져오기 한 번에 약 $0.3(1.2GB) — 리허설과 전환일 두 번이라 약 $0.5, 버킷 복사 요청료 몇 센트, 일주일 동안 데이터 두 벌 보관 몇십 센트.
- 계속 드는 것: PITR 을 새로 켜는 두 테이블분 월 약 $0.2, 상태 버킷 거의 0. 로그 보존 기간을 정해 오히려 줄어든다(아래 「로그 보존」).

## 빌더에게 맡기는 것

모듈의 경계와 변수, IAM 정책 문장(원칙: 구성 요소별 역할, `readerboard-*` 로 좁힘, `*FullAccess` 관리형 정책 쓰지 않음), Terraform · provider 버전 고정,
결정적 zip 을 만드는 방법, 빌드 · 전환 스크립트의 언어, CI job 의 모양, PR 을 어떻게 쪼갤지(단계 안에서). 로그 보존 일수는 빌더에게 맡기지 않고 아래 「로그 보존」으로 정했다.

## 로그 보존 (2026-12-08 사용자 결정)

- 수집 · 적재 · 알림 쪽(데일리 Lambda 3 · 적재 · 검색 동기화 · 2026 공모전 Lambda 4 · 알림 · 사용량 감시)은 **365일**, 웹 API · 워머 · Express 상태 머신 실행 로그는 **30일**.
- 옛 로그 그룹은 4단계에서 지우지 않고 365일 보존을 걸어 기록이 저절로 사라지게 한다.
- 근거는 비용이 아니라 조사에 필요한 기간이다: 지금 25개 · 약 550MB · 저장비 월 약 2센트라 보존 일수로 달라지는 비용이 없다.

## 먼저 확인할 위험 (0단계에서 읽기 전용으로)

1. **CloudFront Free 요금제**: 배포를 Terraform 으로 가져와 오리진 · Function 을 바꿔도 요금제가 유지되는지, 딸린 web ACL 을 새 ACL 로 바꿔 달 수 있는지. 안 되면 ACL 은 옛 이름 그대로 가져온다.
2. **리포의 상태 머신 정의가 배포된 것과 같은지**: `crawler/NovelFlowCrawler*.json` · 2026 정의를 배포본과 비교. 다르면 배포본을 기준으로 리포를 먼저 맞춘다.
3. **S3 가져오기 시간**: `ContestStats2025`(174만 항목)가 전환일 창 안에 끝나는지. 이 테이블은 쓰기가 없으므로 전환일 전에 따로 옮겨도 된다(웹 환경 변수만 그날 바꿈).
4. **API Gateway 가져오기 뒤 이름 변경**이 키 값 · 사용량 계획 연결을 유지하는지.

### 확인 결과 (2026-12-08)

읽기 전용 호출과 AWS 공식 문서로 확인했다. 인벤토리는 [2026-12-08-aws-inventory.md](2026-12-08-aws-inventory.md).

1. **WAF: 교체 불가 — `novelflow-web-plan` 을 이름 그대로 가져온다.**
   - 배포 `E1PP4QRS4HH998` 에 붙은 web ACL 은 us-east-1 의 `novelflow-web-plan` 이다(`get-distribution --query` 로 WebACLId · 오리진 도메인만 확인).
   - 문서: "You must have an AWS WAF Web ACL associated with your distribution if you're using a pricing plan. This resource cannot be removed or disassociated from your distribution unless you switch to pay-as-you-go pricing for that distribution."
   - 다른 web ACL 로 바꿔 달 수 있다는 문장은 없다. 그래서 기본값(교체 불가)을 따른다. 또 "Resources that are associated to a distribution that is subscribed to a pricing plan can only be used for that distribution." 라 ACL 은 이 배포 전용이다.
   - 요금제에 딸리지 않은 ACL 은 표준 요금이라 시도하지 않는다. 오리진 · Function 변경이 요금제를 유지하는지에 대한 명시 문장도 없다 — Task 10b 에서 plan 이 "변경 없음"일 때까지 맞춘 뒤 요금제 상태를 `get-distribution` 으로 다시 확인한다.
   - 출처: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html (Unsupported features · Unsupported associations).

2. **상태 머신 정의: 차이 없음.**
   - `NpTrendCrawlerWorkflow` ↔ `crawler/NovelFlowCrawlerWorkflow.json`, `NpTrendCrawlerExpressWorkflow` ↔ `crawler/NovelFlowCrawlerExpressWorkflow.json`, `NovelFlowContest2026DMapWorkflow` ↔ `contests/2026/contest_detail_parser/NovelFlowContest2026DMapWorkflow.json`.
   - 배포본(`describe-state-machine --query definition`)과 리포 JSON 의 자리표시자(`YOUR_AWS_REGION` · `YOUR_AWS_ACCOUNT_ID` · `YOUR_*_LAMBDA_FUNCTION_NAME` 3개)를 실제 값으로 바꾸고 키 정렬 후 `diff` 한 결과 세 쌍 모두 출력 없음.
   - `NpTrendContestDataPipelineMainWorkflow`(2025)는 정리 대상이라 비교하지 않았다. 리포 정의를 먼저 맞추는 PR 은 필요 없다.

3. **S3 가져오기 시간: 문서에 처리 속도가 없다 — 전환일 창 제약 밖으로 둔다.**
   - 문서에 ImportTable 의 처리량 · 소요 시간 수치는 없다. 한도만 있다: "In all other regions, up to 50 concurrent import tasks with a total size of 1TB is supported. Each import job can take up to 50,000 Amazon S3 objects in all regions."(서울은 "all other regions")
   - `ContestStats2025` 686MB · 나머지 3개 합 약 0.5GB 는 서울 한도 1TB 에 한참 못 미친다. 소요 시간은 추정하지 않고 Task 15 「미리」에서 `ContestStats2025` 를 옮기며 `describe-import` 의 StartTime · EndTime 으로 실측한다. 나머지 3개는 리허설 전날 같은 방식으로 실측해 전환일 창에 넣을 수 있는지 판단한다.
   - GSI 가 있는 테이블은 가져오기가 GSI 도 만든다(`TableCreationParameters` 에 GSI 정의 필요).
   - 출처: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/S3DataImport.Validation.html

4. **API Gateway 이름 변경: ID 유지, 키 값 · 사용량 계획 연결에는 영향 없음(문서 기준).**
   - 문서의 패치 표에서 `UpdateRestApi` · `UpdateUsagePlan` · `UpdateApiKey` 모두 `/name` 은 `op:replace` 지원이다. `UpdateRestApi` 예제는 `replace /name` 요청 뒤 응답의 `id` 가 요청한 API 의 ID(`fugvjdxtri`)와 같다.
   - 사용량 계획은 `/apiStages`(API ID:스테이지)로 API 와 이어지고, 이름은 별도 속성이라 이름 변경이 연결을 바꾼다는 문장은 없다. API 키 값은 `UpdateApiKey` 패치 대상에 없다(`/customerId` · `/description` · `/enabled` · `/labels` · `/name` · `/stages`).
   - 한계: "이름 변경이 키 값을 유지한다"를 직접 서술한 문장은 없어 위는 패치 표와 예제에서 읽어낸 것이다. Task 10b 에서 이름 변경 직후 `get-api-keys --include-values` 를 쓰지 않고(값 노출), 키 ID · 사용량 계획 `apiStages` · API ID 가 그대로인지만 확인한다.
   - 출처: https://docs.aws.amazon.com/apigateway/latest/api/patch-operations.html · https://docs.aws.amazon.com/apigateway/latest/api/API_UpdateRestApi.html

**비용 확인용 단가(서울, 2026-11-25 가격 목록)**: DynamoDB 내보내기 $0.1083/GB, 가져오기 $0.16245/GB. 가져오기는 압축 크기가 아니라 압축을 푼 크기 기준이다 — 문서: "Data import pricing is based on the uncompressed file size in S3." 출처: https://aws.amazon.com/dynamodb/pricing/on-demand/ · 단가는 https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonDynamoDB/current/ap-northeast-2/index.json (`APN2-ExportDataSize-Bytes` · `APN2-ImportDataSize-Bytes`).
