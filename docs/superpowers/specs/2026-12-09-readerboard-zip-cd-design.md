# 크롤러 · 공모전 파서 zip 전환과 머지 자동 배포(CD) 설계

2026-12-09 사용자 요청: "CD도 하는 걸로 하자. 어차피 내가 직접 하진 않을거거든." · "docker 굳이 써야하나? … 도커 빼면 크롤러나 공모전 파서도 같이 할 수 있잖아."
Terraform 이전 3단계(12-09 16:05 전환) 직후의 후속 작업이다. 근거 실측은 같은 날 세션에서 했다.

## 목표

1. 모든 Lambda 를 zip 으로 만든다. Docker 이미지 · ECR · `make images` 가 없어지고, 빌드가 `infra/scripts/build.py` 하나가 된다.
2. main 에 머지하면 CI 가 data · app 스택을 apply 하고 프론트를 올린다. 사람이 apply 하지 않는다.

1 이 먼저다. 이미지가 남아 있으면 CD 가 docker 빌드 · ECR 푸시까지 해야 한다.

## 범위 밖

- 2025 공모전 디렉터리(`contests/2025/`)의 Dockerfile — 옛 스택이고 Terraform 이전 Task 18 에서 리소스째 정리한다.
- Terraform 이전 Task 17(문서 전반) · Task 18(옛 리소스 삭제). 이 설계는 배포 절차 부분만 고친다.
- 아키텍처를 arm64 로 바꾸기 — Lambda 계산 요금이 무료 한도(월 400,000 GB-초)의 42% 라 절감이 없다(12-09 비용 점검).

## 1. zip 전환

### 1.1 크롤러 로그인을 requests 로

Playwright 는 로그인과 성인 모드 켜기에만 쓰였다. 12-09 실측(크롤링 계정, 이 PC 에서 2회 로그인)으로 requests 만으로 된다:

- `GET https://novelpia.com/` 의 `form#login_box`(action `/proc/login`, 숨은 필드 `redirectrurl`)에 `email` · `wd` 를 더해 `POST https://novelpia.com/proc/login`
  (헤더 `Referer: https://novelpia.com/` · `Origin: https://novelpia.com`). 응답 200, 쿠키 `ISLOGIN` · `novelpia_login` · `AUTOLOGIN` 이 생긴다.
  `GET /mybook` 의 HTML 에는 로그인 폼이 없다(브라우저에서는 스크립트가 띄운다) — 예전에 requests 로그인이 안 된 이유일 수 있다.
- 성인 모드 판정은 지금과 같다: `GET https://novelpia.com/mybook` 의 `#pc-sidemenu img.switch-adult` 의 `alt` 가 `'성인'` 일 때만 통과.
  `'일반'` 이면 `POST https://novelpia.com/proc/member_adt_mode` (`option=on`, 폼 인코딩) — 응답 본문 `OK` — 뒤 다시 읽어 `'성인'` 이어야 한다.
  그 밖의 값(없음 포함)은 즉시 실패. 사이트 스크립트상 `'login'`(비로그인) · `'auth'`(본인 인증 필요)도 올 수 있고 둘 다 실패다.
  실측: `off` → `'일반'`, `on` → `'성인'` 으로 바뀌었다.
- 커버리지 실측: 같은 시각 상위 500 중 로그인 세션에만 있는 작품 123편(24.6%) — 성인작 비율(DECISIONS 「인증 쿠키 도입 목적」, 26.4%)과 맞는다.
- 로그인 실패를 성공으로 넘기지 않는 규칙(같은 항목)은 그대로다. 로그인 응답의 `alert('…')` 문구는 원인을 알 수 있게 로그에 남긴다(200자, Playwright 판의 경고창 기록과 같은 역할).
- 쿠키를 상세 파서에 넘기는 방식(SSM `/readerboard/daily/auth-cookies` 에 쓰고 버전만 상태 머신으로)은 그대로다. requests 쿠키 항아리를 `_serialize_auth_cookies` 입력 꼴(`name` · `value` · `domain` · `path`)로 바꿔 넘긴다.
- 랭킹은 로그인한 세션이 아니라 **직렬화한 쿠키로 새로 만든 세션**(`_apply_auth_cookies`)으로 받는다 — 지금 Playwright 판과 같다. 그래야 `test_mode` 호출이
  상세 파서 · 공모전 카나리아가 SSM 에서 받을 쿠키 꼴까지 확인한다. 직렬화 결과가 비면 즉시 실패.

### 1.1a 브라우저 로그인 대체 경로(당분간)

2026-12-09 사용자: "request 기반 로그인 실패했을 경우 빠르게 기존 방법으로 재시도 할 수 있게 해두고 당분간은 결과 지켜봐야 할 것 같아. 로그인 안되는 거 고치는 동안 실시간 데이터 다 날아가니까."
되돌리기(revert → apply)는 사람이 21:15 전에 알아채야 하므로, 같은 실행 안에서 자동으로 넘어가게 한다.

- 로그인 · 성인 모드 · 쿠키 왕복의 모든 실패는 `LoginFailed`(`RuntimeError` 하위) 하나로 올린다 — Step Functions 오류 이름이 된다.
  쿠키 왕복 확인: 직렬화한 쿠키를 넣은 새 세션으로 `/mybook` 스위치를 다시 읽어 `'성인'` 이어야 한다(GET 1건). 쿠키가 새 세션에서 안 먹으면 성인작이 조용히 빠지기 때문이다.
- 함수 `readerboard-daily-get-ranking-browser`: **지금 운영 중인 크롤러 이미지(Playwright 판)를 digest 로 고정**해 그대로 둔다. 다시 빌드하지 않는다(ECR 수명 주기는 최신 2개를 남기고, 새로 푸시하지 않으므로 지워지지 않는다).
  메모리 1024MB, 환경 변수 · 권한은 `readerboard-daily-get-ranking` 과 같다. 입력 · 출력 · SSM 쿠키 저장도 같다.
- 상태 머신 `GetRanking`: 재시도 첫 줄에 `LoginFailed` 1회(5초) — 그다음 기존 `States.TaskFailed` 5회. `Catch` `LoginFailed` → `GetRankingWithBrowser`(위 함수, `States.TaskFailed` 2회 재시도)
  → `NotifyBrowserFallback`(알림 · 멘션, 실패해도 진행) → `TestModeDone?`. 대체 경로도 실패하면 지금처럼 병렬 단계의 `Catch` → 자동 재실행 1회.
  로그인 실패가 아닌 오류(랭킹 페이지 구조 변경 · 노벨피아 장애)는 대체 경로로 보내지 않는다 — 브라우저로 로그인해도 같은 받기 코드라 고쳐지지 않고 시간만 쓴다.
- 시험 훅: `test_mode` 와 `fail_login: true` 를 함께 주면 requests 함수가 바로 `LoginFailed` 를 낸다. 실행 하나로 대체 경로 전체(재시도 → 브라우저 → 알림)를 확인한다. 옛 이미지는 이 키를 모르므로 그대로 성공한다.
- 지켜보는 기간: 2주(~2026-12-24). 그동안 대체 경로가 한 번도 안 쓰이면 함수 · 상태 · ECR 저장소 `readerboard/crawler` 를 지우는 PR 을 낸다. 쓰였다면 원인을 고칠 때까지 둔다.

### 1.2 패키지

| 키 | 파일 | 의존성 | 함수 · 핸들러 |
|---|---|---|---|
| `crawler` | `crawler/app.py` · `raw_store.py` · `episode_history.py` | `crawler/requirements.txt`(requests · beautifulsoup4), x86_64 | `readerboard-daily-get-ranking`(`app.get_ranking_list`) · `readerboard-daily-get-novel-data`(`app.parse_novel_details`) |
| `contest-2026-parser` | `contests/2026/contest_detail_parser/` 의 `parser.py` · `app.py` · `extract.py` · `raw_store.py` · `episode_history.py` | 그 폴더 `requirements.txt`(requests · beautifulsoup4 · zstandard), x86_64 | `readerboard-contest-2026-parser`(`parser.parse_dmap_batch`) |

- boto3 는 zip 에 넣지 않는다(런타임 것을 쓴다). `crawler/requirements.txt` 에서 `boto3` · `playwright` 를 빼고, CI 는 공모전 폴더처럼 `extra: boto3` 로 깐다.
- 환경 변수에 `TZ=Asia/Seoul` 을 둔다 — 두 Dockerfile 이 두던 값이라, 코드가 어딘가 지역 시간에 기대고 있어도 동작이 바뀌지 않는다.
- `readerboard-daily-get-ranking` 메모리 1024 → 256MB. 1024 는 Chromium 몫이었다(최대 사용 643MB).
- 이미 zip 인 `contest-2026-id-collector`(requests · beautifulsoup4, x86_64)가 같은 꼴로 운영 중이다.

### 1.3 전환 방식

- `package_type` 이 Image → Zip 으로 바뀌면 Terraform 은 함수를 **교체**(삭제 후 생성)한다. 그 사이 호출은 실패하므로 수집 시간 밖(20:45~21:20 · 23:45~01:00 KST 밖)에 apply 한다.
  로그 그룹 · IAM 역할은 모듈의 다른 리소스라 그대로다. 함수 ARN 을 참조하는 상태 머신 3개 · 그 실행 역할의 인라인 정책 3개는 plan 에서 ARN 이
  `(known after apply)` 가 되어 **변경**으로 나온다(교체 뒤 ARN 은 같다). 기대 plan 은 app **교체 3 + 생성 5(대체 경로 함수 모듈) + 변경 8**(상태 머신 3 · 그 실행 역할 정책 3 · 상태 머신 ARN 을 참조하는 스케줄러 정책 2 — 갱신에서도 ARN 이 `(known after apply)` 로 잡힘), data 변경 없음.
- apply 직후 부수 효과 없는 시험 호출 3개:
  - get-ranking `{"input": {"test_mode": true, "target_novel_count": 500}}` → `status: TEST_SUCCESS_REQUESTS`, `fetched_count: 500`
    (로그인 · 성인 모드 · 랭킹까지 돌고 쿠키는 저장하지 않는다).
  - get-novel-data `{"novel": {"id": "", "date": "2026-12-10"}}` → `ValueError: Novel ID is missing` (import · 핸들러 확인).
  - parser `{"Items": [], "BatchInput": {"dry_run": true, "raw": false}}` → `{"items": [], "failed": [], "raw_failed": 0}`.
  - 대체 경로: 상태 머신을 `{"test_mode": true, "fail_login": true, "target_novel_count": 500}` 로 한 번 → `TestRunDone` 성공, 이력에 `GetRankingWithBrowser` · `NotifyBrowserFallback` 진입, 알림 1건(시험 표시).
- 시험이 실패하면 PR 을 revert 하고 이미지 설정으로 다시 apply 한다. 이미지는 ECR 에 남아 있으므로 빌드 없이 돌아간다.
  그래서 파서 ECR 저장소 삭제는 zip 으로 7일 돈 뒤 Task 18 과 함께 하고, 크롤러 저장소는 대체 경로를 걷을 때(1.1a) 지운다.
- 지우는 것: `crawler/Dockerfile` · `contests/2026/contest_detail_parser/Dockerfile` · `webapp/backend/Dockerfile.arm64`(build.py 이전의 수동 zip 빌드),
  `build.py` 의 `IMAGES` · `image_tag` · `image_files` · `push_image` · `images` 명령, Makefile `images`, app 스택 `variable "images"` · `local.crawler_image` · `local.ecr_registry`.

### 1.4 Docker 를 다시 쓸 때

DECISIONS 에 남길 기준: Lambda zip 한도(풀어서 250MB, 레이어 포함)를 넘거나 런타임에 없는 시스템 라이브러리 · 바이너리가 필요할 때(브라우저 · ffmpeg · GDAL 등),
같은 산출물을 Lambda 밖(ECS · Batch · 로컬)에서도 돌려야 할 때, 15분을 넘는 작업이라 컨테이너 런타임으로 옮겨야 할 때.

## 2. CD

### 2.1 흐름

main 에 push(머지) → `ci.yml` 의 테스트(frontend · python · copies) 통과 → 같은 실행의 `build` 잡 → `deploy` 잡. 두 잡 모두 `ci.yml` 안에 둔다(재사용 워크플로로 나누면 비밀 전달만 늘어난다).

**`build` 잡 — AWS 자격 증명 없음.** `build.py zips` 와 프론트 `npm ci` · `npm run build` 를 여기서 하고, `infra/build/*.zip` · `webapp/frontend/dist` 를 아티팩트(보관 1일)로 넘긴다.
pip · npm 이 받는 외부 패키지의 설치 · 빌드 스크립트가 배포 자격 증명과 같은 러너에서 돌지 않게 하려는 것이다 — 같은 잡에서 순서만 앞당기면 `$GITHUB_ENV` · `$GITHUB_PATH` 를 고쳐 뒤 단계에 끼어들 수 있다.
`id-token` 권한도 environment 도 없다. 프론트 빌드 값 세 개(아래 2.2)가 모두 비어 있지 않은지 먼저 확인한다.

**`deploy` 잡 — environment `production`.** 아티팩트를 받아 아래 순서로 한다. 이 잡에서 도는 것은 Terraform(잠금 파일로 해시 고정한 프로바이더) · AWS CLI · 표준 라이브러리 스크립트 · `make` 뿐이다.

1. **수집 시간 대기:** 시작 시각이 KST [20:45, 21:20) · [23:45, 01:00) 안이면 그 구간이 끝날 때까지 기다린다(최대 75분).
   데일리 21:00 · 마감 21:15, 공모전 00:00 · 마감 D+1 00:30 에 앞뒤 여유를 둔 값이다. apply 가 몇 분 걸리므로 시작 전 10분을 막는다. 자격 증명은 대기 뒤에 받는다(1시간 만료).
2. **data:** plan → 교체 · 삭제가 하나라도 있으면 apply 하지 않고 실패한다(사람이 확인). 없으면 저장한 plan 으로 apply.
3. **app:** plan(`ci-plan` 이 입력 해시를 다시 계산 — 같은 커밋이라 `build` 잡과 같다) → 저장한 plan 으로 apply. app 의 교체 · 삭제는 막지 않는다(함수 교체 등 평소 배포에 있음 — 중요한 리소스는 `prevent_destroy`).
4. **web:** 받은 `dist` 를 웹 버킷에 올리고 CloudFront 의 `/index.html` 만 무효화한다(`SKIP_BUILD=1 infra/scripts/deploy_web.sh`).
   `/*` 를 무효화하면 같은 배포에 캐시된 `/api/*` 응답까지 비워 API Gateway 호출(월 10,000건 한도)이 머지마다 늘어난다. 화면 주소는 CloudFront 함수가 캐시 조회 전에 `/index.html` 로 바꾸고
   `assets/*` 는 내용 해시 이름이라 `/index.html` 하나로 충분하다. 매번 한다 — 바뀌지 않았으면 해시 이름 파일은 올라가지 않고 `index.html` PUT 1건과 무효화 1건(월 1,000건 무료)뿐이고,
   앞 배포가 web 에서 실패했어도 다음 머지가 바로잡는다.

- 동시 실행: 배포는 하나씩, 진행 중인 배포를 취소하지 않는다(`concurrency: deploy-production`, `cancel-in-progress: false`).
  `ci.yml` 의 실행 단위 동시성은 PR 에서만 취소하게 바꾼다 — 지금 설정이면 연달아 머지할 때 앞 실행의 apply 가 중간에 끊긴다.
- 실패하면 잡이 실패하고 GitHub 이 메일을 보낸다. 머지는 에이전트가 하므로, 머지한 세션이 배포 실행을 끝까지 보고(`gh run watch`) 결과를 사용자에게 알린다.
- 로컬 `make apply` 는 비상용이다(CD 가 고장 나 고치는 PR 로도 안 될 때, 사용자 승인 뒤).
- 배포 태그는 없앤다. main 이 곧 배포 상태이고, 롤백은 revert PR 이다. 이미지가 없으니 "태그에서 다시 빌드"할 일도 없다.

### 2.2 권한

bootstrap 스택에 `readerboard-ci-apply` 역할을 둔다.

- 신뢰: GitHub OIDC, `aud = sts.amazonaws.com`, `sub = repo:hrtar0305@62719570/Readerboard@1010517103:environment:production`
  (이 저장소의 불변 sub 형식 — plan 역할과 같은 꼴, 끝만 `environment:production`).
  GitHub environment `production` 은 배포 브랜치를 `main` 하나로 제한한다 — PR 브랜치의 잡은 이 environment 를 쓸 수 없다.
- 허용: `PowerUserAccess`(IAM · Organizations · 계정 관리 밖 전부) + `role/readerboard-*` 에 대한 IAM 역할 · 인라인 정책 관리와 `iam:PassRole`
  (조건 `iam:PassedToService` ∈ `lambda.amazonaws.com` · `states.amazonaws.com` · `scheduler.amazonaws.com` — 두 스택이 역할을 넘기는 곳은 이 셋뿐).
- **권한 경계 `readerboard-boundary`:** 역할을 만들고 고칠 수 있으면 "모든 권한을 가진 역할 + 그 역할로 도는 Lambda" 로 권한이 커질 수 있다.
  그래서 역할 생성 · 인라인 정책 쓰기는 이 경계가 달린 역할에만 허용하고(`iam:PermissionsBoundary` 조건), app 스택의 역할 8개(Lambda 모듈 + 스케줄러 4 · 상태 머신 3)에 경계를 단다.
  경계는 `Allow *` 에서 IAM · Organizations · 계정, `kei-health-*`, 데이터 파괴, 상태 버킷 설정을 뺀 것이다. 인라인 정책에 무엇을 써도 그 밖으로는 못 나간다.
  관리형 정책 부착(`iam:AttachRolePolicy`)은 두 스택이 쓰지 않으므로 주지 않는다.
- 거부(명시):
  - 데이터 파괴: `dynamodb:DeleteTable` · `dynamodb:DeleteBackup` · `s3:DeleteBucket`.
  - bootstrap: `role/readerboard-ci-*` 에 대한 모든 IAM 동작, OIDC 공급자 변경, 상태 버킷의 정책 · 버전 관리 · 수명 주기(삭제 포함 — `PutLifecycleConfiguration` 이 덮음) · 퍼블릭 차단 설정 · 객체 버전 삭제 · 버킷 삭제.
    잠금 파일(`use_lockfile`)을 지우는 `s3:DeleteObject` 는 남긴다.
  - 다른 프로젝트: `kei-health-*` 이름의 Lambda · DynamoDB 테이블 · S3 버킷 · IAM 역할 · 로그 그룹(`/aws/lambda/kei-health*`)에 대한 모든 동작.
  - 실행 · 역할 맡기: `sts:AssumeRole` · `lambda:InvokeFunction` · `states:StartExecution` · `states:StartSyncExecution`. 배포(Terraform · `deploy_web.sh`)는 이것들을 부르지 않는다.
    역할을 만들 수 있는 배포 역할이 "경계 안에서 `Allow *` 인 역할" 을 만들어 스스로 맡거나 함수로 돌려 아래 데이터 읽기 거부를 건너뛰는 길을 막는다.
  - 데이터 읽기: plan 역할의 거부 문(상태 밖 S3 객체 읽기, `readerboard-*` 밖 Lambda 설정 읽기, 지정 String 밖 SSM 읽기, DynamoDB · 로그 · 실행 기록 읽기, Lambda 환경 변수 외 KMS 복호화)을 그대로 둔다.
    배포는 데이터를 읽을 일이 없다.
- **이 거부들은 겹 방어이지 벽이 아니다.** 배포 역할은 함수 코드와 역할 정책을 바꿀 수 있으므로, 그 코드가 다음 예약 실행 때 데이터를 읽어 갈 수 있고,
  다른 계정을 믿는 역할을 만드는 것도 IAM 조건으로 막을 수 없다(신뢰 정책 내용을 보는 조건 키가 없음). 그러나 main 에 머지할 수 있으면 같은 일을 코드로 할 수 있다 — 지금도 main 이 곧 배포다.
  그래서 벽은 ① main 에 머지할 수 있는 사람(사용자 · 에이전트)과 ② 외부 패키지 코드가 자격 증명 옆에서 돌지 않는 것(`build` 잡 분리)이다. DECISIONS 에 이렇게 적는다.
- GitHub 설정: environment `production` 의 비밀 `AWS_APPLY_ROLE_ARN`(계정 ID 를 담음). 프론트 빌드 값은 `build` 잡이 environment 없이 읽도록 저장소 수준에 둔다 —
  변수 `VITE_API_BASE_URL` · `VITE_ALGOLIA_APP_ID`, 비밀 `VITE_ALGOLIA_SEARCH_API_KEY`. 셋 다 번들에 그대로 실리는 공개값(Algolia 는 Search-Only 키)이지만,
  변수는 단계 머리의 `env:` 로 공개 로그에 평문으로 찍히므로 키는 비밀로 둬 로그에서 가린다.

### 2.3 로그

저장소가 공개라 Actions 로그도 공개다.

- `terraform init` · `plan` · `apply` 의 표준 출력 · 오류는 파일로 보내고 찍지 않는다. 모든 terraform 호출에 `-no-color -input=false`(`init` 은 `INIT_ARGS` 로).
  화면에는 `plan_summary.py` 요약(주소 · 동작)과 실패 시 `^Error:` 줄만 낸다 — PR plan 댓글과 같은 규칙. `Error:` 줄이 없으면(Terraform 밖 실패) 어느 단계인지만 적고 원문은 내지 않는다.
  요약은 잡 요약(`$GITHUB_STEP_SUMMARY`)에도 남긴다.
- `configure-aws-credentials` 의 `mask-aws-account-id: true` 로 계정 ID 를 가린다(Makefile 이 상태 버킷 이름을 펼쳐 찍는다).
- 웹 버킷 이름은 `terraform output -raw` 를 변수로 받아 찍지 않는다(`deploy_web.sh` 그대로).

## 3. 문서

- DECISIONS: ① 데일리 로그인을 requests 로(「인증 쿠키 도입 목적」 상태를 `일부 대체됨`) ② 모든 Lambda 는 zip, Docker 를 다시 쓸 기준
  ③ 머지하면 CI 가 배포한다(2026-12-08 Terraform 항목의 「배포는 흐름 B」를 대체).
- CLAUDE.md: Docker · 이미지 언급, 「백엔드 main.py 변경 시 Lambda 재배포가 필요합니다(자동 배포 없음)」, Git 절의 배포 · 태그 규칙.
- OPERATIONS: 배포 절차(머지 = 배포, 배포 실행 보기, 비상 로컬 apply, 상태 잠금 풀기).
