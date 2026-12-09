# 크롤러 · 공모전 파서 zip 전환과 머지 자동 배포(CD) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 모든 Lambda 를 zip 으로 만들고(Docker · ECR · `make images` 제거), main 에 머지하면 CI 가 data · app 스택을 apply 하고 프론트를 올리게 한다.

**Architecture:** 크롤러의 Playwright 로그인을 requests 로 바꿔 크롤러 · 공모전 파서를 `build.py` 의 zip 패키지로 옮긴다(A, PR 1개).
bootstrap 에 main 전용 배포 역할 · 권한 경계를 두고(B1, PR 1개), `ci.yml` 의 테스트 뒤에 자격 증명 없는 `build` 잡이 zip · 프론트를 만들고, `deploy` 잡이 수집 시간을 피해 data → app → web 순으로 배포한다(B2, PR 1개).

**Tech Stack:** Python 3.13(Lambda 런타임) · requests · BeautifulSoup · Terraform 1.17.3 · AWS provider 6.75.0 · GitHub Actions(OIDC) · unittest

**Spec:** `docs/superpowers/specs/2026-12-09-readerboard-zip-cd-design.md`

## Global Constraints

- 수집 시간(KST 20:45~21:20 · 23:45~01:00)에는 apply · 함수 교체를 하지 않는다. 데일리 21:00(마감 21:15) · 공모전 00:00(마감 D+1 00:30).
- AWS 쓰기(apply · 호출 · GitHub 설정 변경)는 세션에서 사용자 승인 뒤. 비밀값 · Lambda 환경 변수 · 계정 ID(12자리)를 화면 · 로그 · PR · 리포에 남기지 않는다(마스킹 `<acct>`).
- app 스택 plan/apply 원문은 화면에 내지 않는다 — 요약(`infra/scripts/plan_summary.py`)과 바뀌는 속성 이름만.
- `kei-health-*`(Lambda `kei-health-ingest` · 테이블 `kei-health-samples` · 버킷 `kei-health-raw-<acct>` · 역할 `kei-health-ingest-role`)는 건드리지 않는다.
- 로그인 · 성인 모드는 커버리지 장치다 — `alt == '성인'` 을 확인했을 때만 통과, 그 밖은 즉시 실패(DECISIONS 「인증 쿠키 도입 목적」).
- 쿠키는 SSM `/readerboard/daily/auth-cookies` 에 쓰고 버전만 상태 머신으로 흐른다(그대로).
- zip 에 boto3 를 넣지 않는다(런타임 것). 의존성 판은 `requirements.txt` 고정 판 그대로.
- 리소스 이름 규칙: 새로 만드는 것은 `readerboard-*`. 액션은 커밋 SHA 로 고정 — `terraform.yml` 의 checkout `11d5960a326750d5838078e36cf38b85af677262` · setup-python `a26af69be951a213d495a4c3e4e4022e16d87065` ·
  setup-terraform `b9cd54a3c349d3f38e8881555d616ced269862dd` · configure-aws-credentials `7474bc4690e29a8392af63c5b98e7449536d5c3a`, 그리고 setup-node v4.4.0 `49933ea5288caeca8642d1e84afbd3f7d6820020` ·
  upload-artifact v7.0.2 `cf430e030ddbb5b0abf93d22962f4752f3646cd9` · download-artifact v8.0.2 `9000827ccba6bdab643e8b6fd33ac0654aef8333`(둘 다 2026-10-07 공개). 줄 끝에 `# vX.Y.Z`.
- 배포 자격 증명이 있는 잡에서는 pip · npm 을 돌리지 않는다(스펙 2.1 `build` 잡).
- DECISIONS.md 는 append-only(새 항목 맨 위, 바뀐 항목은 `상태` 만 고침). 커밋 메시지 · PR 은 CLAUDE.md 「Git」 규칙.

## Review Focus

1. 람다 실행 환경(AWS IP)에서 노벨피아가 requests 로그인을 다르게 대할 수 있다 — Task 4 의 get-ranking `test_mode` 호출이 첫 정기 실행 전에 잡는다.
2. Image → Zip 은 함수 교체라 그 사이 호출이 실패한다 — Task 4 apply 시각 확인, Task 8 대기 게이트(`deploy_gate.py`)가 CD 에서 막는다.
3. 연달아 머지할 때 앞 배포가 중간에 취소돼 상태 잠금이 남는다 — Task 8 의 동시성 설정과 Task 9 문서의 잠금 풀기.
4. 공개 Actions 로그로 값이 새는 경로(plan · apply 출력, 오류 본문, 계정 ID, 웹 버킷 이름, 단계 머리의 `env:`) — Task 9 의 첫 배포 로그 검사.
5. OIDC `sub` 형식(불변 sub + `environment:production`)이 틀리면 역할을 못 맡는다 — Task 9 첫 실행에서 자격 증명 단계가 먼저 돌아 아무것도 바꾸기 전에 실패한다.

---

## A. zip 전환 — 브랜치 `feat/zip-lambdas`

### Task 1: 크롤러 로그인 · 성인 모드를 requests 로

**Files:**
- Modify: `crawler/app.py` (`Config`, `_perform_login` · `_ensure_adult_mode` 교체, `get_ranking_list` 의 Playwright 블록)
- Modify: `crawler/requirements.txt` (`playwright` · `boto3` 삭제 → `requests==2.32.4` · `beautifulsoup4==4.13.4`)
- Modify: `.github/workflows/ci.yml` (crawler 행에 `extra: boto3`)
- Create: `crawler/test_login.py`

**Interfaces:**
- Produces: `_login_session(username: str, password: str, execution_id: str) -> requests.Session` — 로그인 + `_ensure_adult_mode` 까지 끝난 세션.
  `_ensure_adult_mode(session: requests.Session, execution_id: str) -> None`, `_adult_switch_alt(session) -> str | None`,
  `_alert_text(html: str) -> str | None`(첫 `alert('…')` 문구, 200자), `_jar_cookies(session) -> list[dict]`(`name` · `value` · `domain` · `path` — `_serialize_auth_cookies` 입력 꼴).
- `Config` 에 `HOME_URL = "https://novelpia.com/"`, `ADULT_MODE_URL = "https://novelpia.com/proc/member_adt_mode"`, `REQUEST_TIMEOUT = 30`, `Selectors.LOGIN_FORM = "form#login_box"`.
  지우는 것: `BROWSER_ARGS` · `VIEWPORT_SIZE` · `DEFAULT_NAVIGATION_TIMEOUT` · `DEFAULT_ACTION_TIMEOUT` · `Selectors.BANNER_CLOSE_SELECTORS` · `TOGGLE_MENU` · `LOGIN_EMAIL` · `LOGIN_PASSWORD` · `LOGIN_SUBMIT`.
  `BASE_URL`(`/mybook`)은 성인 스위치를 읽는 곳으로 남긴다. `ALERT_MODAL` 은 상세 파서가 쓰므로 남긴다.

- [ ] **Step 1: 실패하는 시험 작성** — `crawler/test_login.py`. 네트워크 없이 가짜 세션(`get(url, **kw)` · `post(url, data=None, headers=None, **kw)` 호출을 기록하고 URL 별로 준비한 응답을 차례로 돌려줌, 응답은 `.text` · `.status_code` · `raise_for_status()`)을 쓴다.
  `app` import 전에 `os.environ.setdefault("SQS_QUEUE_URL", "x")`.

```python
HOME = '<form action="/proc/login" id="login_box" method="post"><input type="hidden" name="redirectrurl" value=""><input type="email" name="email"><input type="password" name="wd"></form>'
def page(alt): return f'<div id="pc-sidemenu"><img class="switch-adult" alt="{alt}"></div>'

def test_login_posts_form_fields(self):        # POST https://novelpia.com/proc/login, data == {"redirectrurl": "", "email": "u", "wd": "p"},
    ...                                        # headers 에 Referer "https://novelpia.com/" · Origin "https://novelpia.com"
def test_login_without_form_raises(self):      # 홈에 form#login_box 없음 → RuntimeError, POST 없음
def test_adult_on_makes_no_toggle(self):       # mybook alt '성인' → member_adt_mode POST 없음
def test_adult_off_is_turned_on(self):         # '일반' → POST data == {"option": "on"} 응답 'OK' → '성인' → 통과
def test_adult_toggle_rejected_raises(self):   # '일반' → 응답 'login' → RuntimeError, 메시지에 'login'
def test_adult_still_off_raises(self):         # '일반' → 'OK' → '일반' → RuntimeError
def test_unknown_switch_raises(self):          # 스위치 없음(alt None) → RuntimeError
def test_alert_text(self):                     # _alert_text("<script>alert('비밀번호가 일치하지 않습니다.');</script>") == '비밀번호가 일치하지 않습니다.'; 경고 없으면 None
def test_jar_cookies_keep_novelpia_only(self): # requests.Session 쿠키(.novelpia.com 의 LOGINKEY, .example.com 의 ad) → _serialize_auth_cookies(_jar_cookies(s)) 이름 == ['LOGINKEY']
def test_cookie_round_trip(self):              # 위 세션 → 새 requests.Session 에 _apply_auth_cookies(new, _serialize_auth_cookies(_jar_cookies(s)), "t")
                                               # → new.cookies.get("LOGINKEY", domain=".novelpia.com") == 원래 값
```

- [ ] **Step 2: 실패 확인** — `cd crawler && python -m unittest test_login -v` → `AttributeError`(함수 없음) 또는 playwright import 오류.
- [ ] **Step 3: 구현** — `_login_session`: `requests.Session()` + `User-Agent`(`Config.USER_AGENT`) → `GET HOME_URL` → `LOGIN_FORM` 의 `action` 을 `urljoin(NOVELPIA_BASE_URL, action)`, 숨은 필드 + `email` · `wd` 를 POST(위 두 헤더) →
  응답에 `_alert_text` 가 있으면 WARNING 로그(`dialog_message`) → `_ensure_adult_mode`. `_ensure_adult_mode`: 스펙 1.1 대로(`'성인'` 통과 · `'일반'` 이면 `ADULT_MODE_URL` 에 `option=on` POST,
  본문 `strip() == 'OK'` 아니면 본문 앞 20자를 담아 RuntimeError, 다시 읽어 `'성인'` 아니면 RuntimeError · 그 밖 RuntimeError). 로그 문구는 지금 것(`"Adult mode is already ON."` 등)을 유지.
  `get_ranking_list`: `with sync_playwright()` 블록을 `login_session = _login_session(...)` 로 바꾸고, `auth_cookies = _serialize_auth_cookies(_jar_cookies(login_session))` — 비면 RuntimeError.
  랭킹은 지금처럼 **새** `requests.Session()`(User-Agent) 에 `_apply_auth_cookies(requests_session, auth_cookies, execution_id)` 로 넣은 세션으로 받는다(SSM 으로 넘길 쿠키 꼴을 `test_mode` 가 확인하게). 재시도 루프 · 반환 값은 그대로.
  모듈 docstring · 주석의 Playwright 설명을 고친다. 비밀번호 · 쿠키 값은 로그에 남기지 않는다.
- [ ] **Step 4: 통과 확인** — `cd crawler && python -m unittest discover -p 'test_*.py'` → 전부 OK(기존 시험 포함). `grep -n playwright crawler/*.py crawler/requirements.txt` → 없음.
- [ ] **Step 5: 커밋** — `git add crawler/app.py crawler/requirements.txt crawler/test_login.py .github/workflows/ci.yml` · 메시지 「데일리 로그인 · 성인 모드를 requests 로 한다」(본문: 12-09 실측 — 로그인 쿠키 · 스위치 '성인' · 상위 500 중 로그인 세션에만 123편).

### Task 2: build.py 패키지로 옮기고 이미지 빌드를 지운다

**Files:**
- Modify: `infra/scripts/build.py` (`PACKAGES` 에 2개 추가, `IMAGES` · `image_files` · `image_tag` · `push_image` · `images` 명령 · `require_clean(IMAGES…)` 삭제, `tfvars()` 출력에서 `"images"` 키 삭제, 모듈 docstring)
- Modify: `infra/scripts/test_build.py`, `infra/Makefile` (`images` 타깃 · `.PHONY` · 주석)
- Delete: `crawler/Dockerfile`, `contests/2026/contest_detail_parser/Dockerfile`, `webapp/backend/Dockerfile.arm64`

**Interfaces:**
- Produces: `PACKAGES["crawler"] = Package(_files("crawler/app.py", "crawler/raw_store.py", "crawler/episode_history.py"), req="crawler/requirements.txt", platform=X86)`,
  `PACKAGES["contest-2026-parser"] = Package(_files(<그 폴더의> "parser.py", "app.py", "extract.py", "raw_store.py", "episode_history.py"), req="contests/2026/contest_detail_parser/requirements.txt", platform=X86)`.
  `infra/build/packages.tfvars.json` 은 `{"packages": {...}}` 만.

- [ ] **Step 1: 시험 고치기** — `test_build.py`: `images` 를 보는 단정과 `test_images_skip_when_tag_exists` 를 지우고 추가:

```python
def test_former_images_are_packages(self):
    self.assertEqual(set(build.PACKAGES["crawler"].files), {"app.py", "raw_store.py", "episode_history.py"})
    self.assertEqual(set(build.PACKAGES["contest-2026-parser"].files),
                     {"parser.py", "app.py", "extract.py", "raw_store.py", "episode_history.py"})
    self.assertEqual({build.PACKAGES[k].platform for k in ("crawler", "contest-2026-parser")}, {build.X86})
def test_tfvars_has_no_images(self):   # tfvars(zips=False) 의 키 == {"packages"}
```

- [ ] **Step 2: 실패 확인** — `cd infra/scripts && python -m unittest test_build -v` → 새 시험 2개 FAIL.
- [ ] **Step 3: 구현** — 위 Interfaces 대로. 파서 폴더의 `app.py` 와 크롤러 `app.py` 는 다른 zip 이라 arcname 충돌이 없다.
- [ ] **Step 4: 확인** — `cd infra/scripts && python -m unittest discover -p 'test_*.py'` OK.
  `PATH=<venv>/bin:$PATH python3 infra/scripts/build.py zips --allow-dirty` 뒤 `python3 -c "import zipfile;[print(k, sorted({n.split('/')[0] for n in zipfile.ZipFile(f'infra/build/{k}.zip').namelist()})) for k in ('crawler','contest-2026-parser')]"`
  → 둘 다 `requests` · `bs4` 있고 `boto3` · `botocore` · `playwright` 없음, 파서에 `zstandard`. 각 zip 10MB 미만.
  import 확인(런타임 boto3 대역은 venv 의 boto3): zip 을 임시 폴더에 풀고 `SQS_QUEUE_URL=x PYTHONPATH=<풀린 폴더> <venv>/bin/python -c "import app"`(크롤러) · `... -c "import parser"`(파서, 그 폴더에서) → 오류 없음.
- [ ] **Step 5: 커밋** — 삭제 3개 포함 · 메시지 「크롤러 · 공모전 파서를 zip 패키지로 묶고 이미지 빌드를 지운다」.

### Task 3: Terraform 을 zip 함수로

**Files:**
- Modify: `infra/app/daily.tf` (`module.daily_get_ranking` · `module.daily_get_novel_data`, `local.crawler_env`, `local.crawler_image` · `local.ecr_registry` 삭제)
- Modify: `infra/app/contest2026.tf` (`module.contest_2026_parser`)
- Modify: `infra/app/main.tf` (`variable "images"` 삭제)

**Interfaces:**
- Consumes: Task 2 의 `var.packages["crawler"]` · `var.packages["contest-2026-parser"]`.

- [ ] **Step 0: 대체 경로(스펙 1.1a)** — `module.daily_get_ranking_browser`(운영 중 이미지 digest 고정, 1024MB, 같은 정책 · 환경), `daily_sfn` 정책 자원에 그 ARN,
  `crawler/daily.asl.json` 의 `GetRanking` 재시도 · `Catch` 와 `NotifyBrowserFallback` · `GetRankingWithBrowser`, 템플릿 변수 `get_ranking_browser_function_arn`.
  정의는 `aws stepfunctions validate-state-machine-definition`(가짜 ARN 으로 렌더)로 `OK`.
- [ ] **Step 1: 고치기** — 세 모듈에서 `image_uri` · `image_command` 를 `package = var.packages[...]` · `handler`(`app.get_ranking_list` · `app.parse_novel_details` · `parser.parse_dmap_batch`)로.
  `daily_get_ranking.memory_size = 256`(주석: 1024 는 Chromium 몫, 최대 사용 643MB). `local.crawler_env` 와 파서 `environment` 에 `TZ = "Asia/Seoul"`(주석: Dockerfile 이 두던 값).
- [ ] **Step 2: 확인** — `terraform fmt -check -recursive infra` · `terraform -chdir=infra/app validate` 통과.
  `PATH=<venv>/bin:$PATH bash <scratchpad>/safe_plan.sh app` → **교체 3**(`module.daily_get_ranking.aws_lambda_function.this` · `module.daily_get_novel_data…` · `module.contest_2026_parser…`)
  **+ 생성 5**(`module.daily_get_ranking_browser` — 스펙 1.1a) **+ 변경 8**(`aws_sfn_state_machine.daily` · `.daily_details` · `.contest_2026`, `aws_iam_role_policy.daily_sfn` · `.daily_details_sfn` · `.contest_2026_sfn` · `.daily_scheduler` · `.contest_2026_scheduler` — ARN 이 `(known after apply)`), 그 밖 없음.
  함수 3개의 바뀌는 속성 이름에 `package_type` · `memory_size`(get-ranking) · `environment` 가 있는지 본다. `safe_plan.sh data` → 변경 없음.
- [ ] **Step 3: 커밋** — 메시지 「크롤러 · 공모전 파서 Lambda 를 zip 으로 바꾼다」(본문: 패키지 형식이 바뀌어 함수가 교체된다 — 수집 시간 밖 apply).

### Task 4: 문서 · PR · 배포 · 시험 호출

**Files:**
- Modify: `docs/DECISIONS.md` (새 항목 2개 맨 위, 「인증 쿠키 도입 목적」 `상태` → `일부 대체됨 (→ 2026-12-1x: 로그인 수단은 requests)`)
- Modify: `CLAUDE.md` (리포 구조 `crawler/ … (Docker/Lambda)` → `(Lambda zip)`, `raw_store.py` 줄의 「이미지가 따로 빌드됨」 → 「zip 이 따로 묶임」, 「crawler 이미지는 Lambda 두 개가 공유」 → 「crawler zip 은 …」, `Dockerfile.arm64` 언급 삭제)
- Modify: `docs/OPERATIONS.md` (배포 표의 crawler · 파서 줄, 이미지 빌드 · 푸시 절 → `make -C infra apply STACK=app` 한 줄. 나머지 절은 Terraform 이전 Task 17 몫)

- [ ] **Step 1: DECISIONS** — ① 「데일리 로그인 · 성인 모드를 requests 로 한다」: 결정 · 이유(스펙 1.1 실측, 예전 실패 추정 원인 — `/mybook` 에 폼 없음) · 영향(판정 규칙 불변, 노벨피아가 로그인 방식을 바꾸면 get-ranking 이 즉시 실패해 알림).
  ② 「모든 Lambda 는 zip — Docker 는 쓰지 않는다」: 이유(환경 통제는 런타임 판 + 고정 의존성 판 + 입력 해시 + Terraform 정의로 충분, ECR 월 $0.11~0.21 · 콜드 스타트 · CI 빌드 부담) · 다시 쓸 기준(스펙 1.4).
- [ ] **Step 2: PR** — `git rebase origin/main` → push → `gh pr create`(본문은 CLAUDE.md 구조, 바꾼 것 · 확인한 내용 · 영향: app 교체 3 + 생성 5 + 변경 8 · 수집 시간 밖 apply · ECR 은 7일 뒤 Task 18 과 함께).
  CI · 봇 리뷰 · plan 댓글(`app` 교체 3 + 생성 5 + 변경 8, `data` 변경 없음) 확인 뒤 머지.
- [ ] **Step 3: apply (사용자 승인, 수집 시간 밖)** — `date` 로 KST 확인 → main 에서 `safe_plan.sh app` 이 교체 3 + 생성 5 + 변경 8 그대로인지 → 저장한 plan 으로 apply, 출력은 파일로, `Apply complete|Error` 만 본다.
- [ ] **Step 4: 시험 호출(apply 직후)** — 스펙 1.3 의 세 입력으로 `aws lambda invoke`, 응답에서 아래만 뽑아 본다(로그 꼬리 · 환경 변수는 보지 않는다):
  get-ranking `status == "TEST_SUCCESS_REQUESTS"` · `fetched_count == 500`, get-novel-data `FunctionError` 의 `errorType == "ValueError"`, parser `{"items": [], "failed": [], "raw_failed": 0}`,
  get-ranking-browser 도 get-ranking 과 같은 입력 · 같은 기대값. 이어서 상태 머신 `readerboard-daily` 를 `{"test_mode": true, "fail_login": true, "target_novel_count": 500}` 로 →
  `SUCCEEDED`, 이력에 `NotifyBrowserFallback` · `GetRankingWithBrowser` 진입(`get-execution-history` 의 상태 이름만 본다).
  하나라도 다르면 revert PR → 머지 → 옛 설정으로 apply(이미지는 ECR 에 있음) — 20:45 전에 끝낸다.
- [ ] **Step 5: 첫 정기 실행** — 21:00 데일리 · 00:00 공모전이 성공하는지(상태 머신 실행 상태 · 알림 없음), `scripts/e2e_shape.py snapshot --target new` 를 전날 스냅샷과 `compare`. 원장에 한 줄.

## B1. 배포 역할 · 권한 경계 — 브랜치 `feat/ci-apply-role`

### Task 5: bootstrap 에 권한 경계와 `readerboard-ci-apply`

**Files:**
- Modify: `infra/bootstrap/main.tf`

**Interfaces:**
- Produces: 관리형 정책 `readerboard-boundary`(ARN `arn:aws:iam::<acct>:policy/readerboard-boundary`), 역할 `readerboard-ci-apply`, 출력 `ci_apply_role_arn`(sensitive).

- [ ] **Step 1: 거부 문 공유** — plan 역할 인라인 정책의 거부 문(`DenyS3ObjectReadExceptState` · `DenyLambdaReadExceptNew` · `DenySsmReadExceptStrings` · `DenyDataReads` · `DenyKmsDecryptExceptLambdaEnv`)을
  `data "aws_iam_policy_document" "deny_data_reads"` 로 옮기고 `ci_inline` 은 `source_policy_documents` 로 포함한다(정책 내용 동일 — plan 에서 `aws_iam_role_policy.ci_inline` 이 변경 없음 또는 문 순서만 바뀜).
- [ ] **Step 2: 권한 경계** — `aws_iam_policy.boundary`(`readerboard-boundary`): `Allow *` + 거부 — `iam:*` · `organizations:*` · `account:*`, `kei-health*` ARN(Lambda 함수 · DynamoDB 테이블 · S3 버킷과 객체 · IAM 역할 ·
  로그 그룹 `arn:aws:logs:*:${acct}:log-group:/aws/lambda/kei-health*` 와 그 `:*`)에 대한 `*`, `dynamodb:DeleteTable` · `dynamodb:DeleteBackup` · `s3:DeleteBucket`,
  상태 버킷에 대한 `s3:PutBucketPolicy` · `s3:DeleteBucketPolicy` · `s3:PutBucketVersioning` · `s3:PutLifecycleConfiguration`(수명 주기 삭제도 이 동작) · `s3:PutBucketPublicAccessBlock`, 상태 버킷 객체에 대한 `s3:DeleteObjectVersion`.
  이 거부 묶음(IAM · Organizations · 계정 줄 제외)을 `data "aws_iam_policy_document" "guard_denies"` 로 두고 경계와 Step 3 이 함께 쓴다.
  주석: 이 경계는 CI 가 만들고 고치는 `readerboard-*` 역할의 상한이다 — 인라인 정책에 무엇을 써도 IAM · 다른 프로젝트 · 데이터 삭제에는 닿지 않는다.
- [ ] **Step 3: 배포 역할** — 신뢰 `aud = sts.amazonaws.com`, `sub = repo:hrtar0305@62719570/Readerboard@1010517103:environment:production`. 관리형 `PowerUserAccess` 부착.
  인라인 `apply-guard`: (허용) `role/readerboard-*` 에 대한 `iam:GetRole` · `ListRolePolicies` · `GetRolePolicy` · `ListAttachedRolePolicies` · `ListInstanceProfilesForRole` · `ListRoleTags` · `DeleteRole` · `DeleteRolePolicy` · `UpdateAssumeRolePolicy` · `UpdateRole` · `TagRole` · `UntagRole`,
  `iam:PassRole` 은 조건 `iam:PassedToService` ∈ `lambda.amazonaws.com` · `states.amazonaws.com` · `scheduler.amazonaws.com` 일 때만,
  같은 자원에 `iam:CreateRole` · `iam:PutRolePolicy` · `iam:PutRolePermissionsBoundary` 는 조건 `iam:PermissionsBoundary = <boundary ARN>` 일 때만. `iam:AttachRolePolicy` 는 주지 않는다(두 스택에 관리형 정책 부착이 없다).
  (거부) `role/readerboard-ci-*` 에 대한 `iam:*`, `iam:DeleteRolePermissionsBoundary`, OIDC 공급자에 대한 `iam:*OpenIDConnectProvider*`, 경계 정책 자체의 `iam:CreatePolicyVersion` · `DeletePolicy` · `SetDefaultPolicyVersion`,
  `sts:AssumeRole` · `lambda:InvokeFunction` · `states:StartExecution` · `states:StartSyncExecution`(자원 `*` — 만든 역할을 맡거나 함수로 돌려 데이터 읽기 거부를 건너뛰는 길),
  `guard_denies`(Step 2 — `iam:*` 거부를 여기 넣으면 위 허용까지 막히므로 경계에만 둔다), `deny_data_reads` 포함.
  주석: 이 거부들은 겹 방어다 — 함수 코드 · 역할 정책을 바꿀 수 있는 이상 다음 예약 실행을 거쳐 읽을 수 있고, 다른 계정을 믿는 역할 생성은 IAM 조건으로 못 막는다. 벽은 main 머지 권한과 `build` 잡 분리(스펙 2.2).
  웹 배포가 쓰는 `s3:PutObject` · `s3:DeleteObject` · `s3:ListBucket` 과 상태 버킷 객체 쓰기(`use_lockfile`)는 막지 않는다.
  배포의 plan 은 `ci-plan`(`-lock=false`)이지만 저장한 plan 으로 apply 하므로 그 사이 상태가 바뀌면 Terraform 이 오래된 plan 으로 보고 거절한다.
- [ ] **Step 4: 확인** — `terraform fmt` · `validate`. `bootstrap` 은 CI plan 대상이 아니므로 로컬 plan(값 없는 요약 — `plan_summary.py bootstrap`)을 PR 본문에 붙인다: 생성 4 안팎(정책 · 역할 · 부착 · 인라인) + `ci_inline` 변경 0~1.
- [ ] **Step 5: 커밋** — 메시지 「main 배포 전용 CI 역할과 권한 경계를 둔다」.

### Task 6: app · data 스택의 역할에 권한 경계

**Files:**
- Modify: `infra/modules/lambda/main.tf` (`aws_iam_role.this` 에 `permissions_boundary`)
- Modify: `infra/app/*.tf` 의 `aws_iam_role` 7개(`readerboard-*-scheduler` 4 · `-sfn` 3)

**Interfaces:**
- Consumes: Task 5 의 경계 이름 `readerboard-boundary`. ARN 은 각 스택에서 `data.aws_caller_identity` 로 `arn:aws:iam::${acct}:policy/readerboard-boundary` 를 만든다(app 은 `local.acct` 가 있음, 모듈은 자체 data 소스).

- [ ] **Step 1: 고치기** — 8곳에 `permissions_boundary` 를 단다. data 스택에는 IAM 역할이 없음을 `grep aws_iam_role infra/data` 로 확인.
- [ ] **Step 2: 확인** — `safe_plan.sh app`(Task 5 apply 뒤) → `aws_iam_role` 변경만(Lambda 모듈 수 + 7, 바뀌는 속성 `permissions_boundary`), 교체 · 삭제 없음.
- [ ] **Step 3: 커밋 · PR · 머지 · apply (사용자 승인)** — PR(B1 = Task 5 · 6) 머지 뒤 **bootstrap 먼저** 로컬 apply → app 로컬 apply.
  GitHub 설정(사용자 승인): environment `production` 생성 · 배포 브랜치 정책 `main` 하나, environment 비밀 `AWS_APPLY_ROLE_ARN`(값은 `terraform output -raw ci_apply_role_arn` 을 화면에 내지 않고 `gh secret set --env production` 으로 파이프).
  저장소 수준(environment 아님 — `build` 잡이 environment 없이 읽음): 변수 `VITE_API_BASE_URL`(`webapp/frontend/.env.production`) · `VITE_ALGOLIA_APP_ID`(`gh variable set`), 비밀 `VITE_ALGOLIA_SEARCH_API_KEY`(`gh secret set`, `webapp/frontend/.env`).
  값은 파일에서 파이프로 넘기고 출력하지 않는다. 확인은 `gh variable list` · `gh secret list` 의 이름만.

## B2. 배포 워크플로 — 브랜치 `feat/cd-deploy`

### Task 7: 수집 시간 대기와 data 교체 · 삭제 차단

**Files:**
- Create: `infra/scripts/deploy_gate.py`, `infra/scripts/test_deploy_gate.py`
- Modify: `infra/scripts/plan_summary.py`, `infra/scripts/test_plan_summary.py`

**Interfaces:**
- Produces: `blackout_end(now: datetime) -> datetime | None` — `now`(시간대 있음)를 KST 로 바꿔 [20:45, 21:20) 이면 그날 21:20, [23:45, 24:00) 이면 다음 날 01:00, [00:00, 01:00) 이면 그날 01:00, 그 밖 `None`(반환은 KST).
  `python deploy_gate.py` 는 `blackout_end(now)` 가 있으면 남은 초를 출력하고 그만큼 `time.sleep`, 없으면 바로 끝난다.
  `plan_summary.py <stack> [--fail-on-replace-delete]` — 요약은 그대로 출력하고, 플래그가 있고 교체 · 삭제가 1건 이상이면 종료 코드 3.

- [ ] **Step 1: 실패하는 시험**

```python
KST = timezone(timedelta(hours=9))
def t(h, m, d=10): return datetime(2026, 12, d, h, m, tzinfo=KST)
def test_windows(self):
    self.assertIsNone(blackout_end(t(20, 44)))
    self.assertEqual(blackout_end(t(20, 45)), t(21, 20))
    self.assertIsNone(blackout_end(t(21, 20)))
    self.assertEqual(blackout_end(t(23, 45)), t(1, 0, d=11))
    self.assertEqual(blackout_end(t(0, 59, d=11)), t(1, 0, d=11))
    self.assertIsNone(blackout_end(t(1, 0, d=11)))
def test_utc_input(self):  # 2026-12-10 12:00Z == 21:00 KST
    self.assertEqual(blackout_end(datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)), t(21, 20))
```

  `test_plan_summary.py`: `test_fail_flag_exits_3_on_replace`(교체 1건 plan JSON → `main(["data", "--fail-on-replace-delete"])` 가 3) · `test_fail_flag_zero_without_risky`(변경만 → 0) — `__main__` 블록을 `main(argv) -> int` 로 옮겨 시험한다.
- [ ] **Step 2: 실패 확인** — `cd infra/scripts && python -m unittest test_deploy_gate test_plan_summary -v` → FAIL.
- [ ] **Step 3: 구현** — 표준 라이브러리만.
- [ ] **Step 4: 통과 확인** — `python -m unittest discover -p 'test_*.py'` OK.
- [ ] **Step 5: 커밋** — 「배포 대기 시간대와 data 교체 · 삭제 차단 장치를 둔다」.

### Task 8: `ci.yml` 의 `build` · `deploy` 잡

**Files:**
- Modify: `.github/workflows/ci.yml`, `infra/scripts/deploy_web.sh`

**Interfaces:**
- Consumes: Task 7 의 `deploy_gate.py` · `plan_summary.py --fail-on-replace-delete`, Task 6 의 environment 비밀 · 저장소 변수 · 비밀.

- [ ] **Step 1: `ci.yml` 공통** — 실행 동시성 `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`. 기존 잡의 `actions/checkout@v4` · `setup-node@v4` · `setup-python@v5` 를 Global Constraints 의 SHA 로.
- [ ] **Step 2: 잡 `build`** — `needs: [frontend, python, copies]`, `if: github.event_name == 'push' && github.ref == 'refs/heads/main'`, 권한 `contents: read` 만(`id-token` 없음, environment 없음). 단계:
  checkout → setup-python 3.13 → `python3 infra/scripts/build.py zips` → setup-node 22(npm 캐시) →
  `env:` `VITE_API_BASE_URL: ${{ vars.VITE_API_BASE_URL }}` · `VITE_ALGOLIA_APP_ID: ${{ vars.VITE_ALGOLIA_APP_ID }}` · `VITE_ALGOLIA_SEARCH_API_KEY: ${{ secrets.VITE_ALGOLIA_SEARCH_API_KEY }}` 로
  세 값이 모두 비어 있지 않은지 확인(빈 이름만 출력하고 실패) → `npm ci` · `npm run build`(working-directory `webapp/frontend`, 같은 env) →
  upload-artifact `name: deploy-inputs`, `path:` `infra/build/*.zip` · `webapp/frontend/dist`, `retention-days: 1`, `if-no-files-found: error`.
- [ ] **Step 3: 잡 `deploy`** — `needs: build`, 같은 `if`, `environment: production`, `concurrency: {group: deploy-production, cancel-in-progress: false}`, `timeout-minutes: 120`,
  권한 `contents: read` · `id-token: write`. pip · npm 을 부르지 않는다. 단계:
  checkout → setup-python 3.13 · setup-terraform 1.17.3(`terraform_wrapper: false`) → download-artifact `deploy-inputs`(`path: .` — 저장소 기준 경로로 풀린다) →
  `python3 infra/scripts/deploy_gate.py` → configure-aws-credentials(`role-to-assume: ${{ secrets.AWS_APPLY_ROLE_ARN }}`, `aws-region: ap-northeast-2`, `mask-aws-account-id: true`) →
  스택마다(`data` 다음 `app`) 한 단계: `make -C infra init STACK=$s INIT_ARGS="-no-color -input=false" > init.log 2>&1` →
  `make -C infra ci-plan STACK=$s > plan.log 2>&1`(app 은 `hashes` 가 먼저 돌아 같은 입력 해시를 다시 씀) →
  `terraform -chdir=infra/$s show -json tfplan | python3 infra/scripts/plan_summary.py $s` + data 만 `--fail-on-replace-delete`, `| tee -a "$GITHUB_STEP_SUMMARY"` →
  `terraform -chdir=infra/$s apply -no-color -input=false tfplan > apply.log 2>&1`.
  실패하면 해당 로그에서 `grep -E '^(│ )?Error:'` 만 내고, 0건이면 `<스택> <단계> 실패 — Terraform 진단 없음(로컬 make plan 으로 확인)` 한 줄. `set -x` 금지.
  web: `SKIP_BUILD=1 make -C infra web`.
- [ ] **Step 4: `deploy_web.sh`** — `SKIP_BUILD` 가 비어 있으면 지금처럼 `.env*` 검사 + `npm run build`, 있으면 둘 다 건너뛴다. 어느 쪽이든 `dist/index.html` 이 없으면 실패.
  무효화 경로 `"/*"` → `"/index.html"`(주석: `/api/*` 가 같은 배포에 캐시돼 있다 — `/*` 는 그것까지 비운다. 화면 주소는 CloudFront 함수가 `/index.html` 로 바꾸고 `assets/*` 는 해시 이름).
- [ ] **Step 5: 확인** — `actionlint` 가 있으면 돌리고, 없으면 `python -c "import yaml,sys;[yaml.safe_load(open(f)) for f in sys.argv[1:]]" .github/workflows/*.yml`. `bash -n infra/scripts/deploy_web.sh`.
  `grep -nE 'uses: [^ ]+@v[0-9]' .github/workflows/*.yml` → 없음(전부 SHA).
- [ ] **Step 6: 커밋** — 「main 에 머지하면 data · app · 웹을 배포한다」.

### Task 9: 문서와 첫 배포 확인

**Files:**
- Modify: `docs/DECISIONS.md`, `CLAUDE.md`, `docs/OPERATIONS.md`

- [ ] **Step 1: DECISIONS** — 「머지하면 CI 가 배포한다」: 결정(스펙 2) · 이유(사용자가 apply 하지 않는다 — 12-08 이 C 를 뺀 두 이유를 경계 · main 전용 역할과 대기 게이트로 풀었다) · 영향(콘솔 · 로컬 변경은 다음 배포가 되돌림, 수집 시간 머지는 대기, data 교체 · 삭제는 사람, 배포 태그 없음).
  보안의 벽은 main 머지 권한과 `build` 잡 분리이고 배포 역할의 거부 문은 겹 방어라는 것(스펙 2.2), 무효화를 `/index.html` 로 좁힌 이유도 적는다.
  2026-12-08 「인프라를 Terraform 으로 정의한다」 `상태` → `일부 대체됨 (→ 2026-12-1x: 배포 흐름 B → 머지 자동 배포)`.
- [ ] **Step 2: CLAUDE.md** — 「백엔드 main.py 변경 시 Lambda 재배포가 필요합니다(자동 배포 없음)…」 → 머지하면 CD 가 배포. Git 절: 머지 뒤 배포 실행을 `gh run watch` 로 끝까지 보고 알림, 배포 태그 두 문단 삭제(롤백 = revert PR), 수집 시간 머지는 배포가 기다림.
- [ ] **Step 3: OPERATIONS** — 배포 절: 머지 = 배포, 실행 보기, 실패 시(요약 · `^Error:` 줄 → 로컬 `make plan` 으로 원인), 비상 로컬 apply(사용자 승인), 상태 잠금 남았을 때 `terraform force-unlock`(잠금 ID 는 오류 줄에 있음).
- [ ] **Step 4: PR · 머지** — plan 댓글 `data` · `app` 모두 변경 없음이어야 한다. 머지하면 이 머지 커밋으로 첫 배포가 돈다(수집 시간이면 대기).
- [ ] **Step 5: 첫 배포 확인** — `gh run watch` 로 끝까지. 잡 요약에 data · app `변경 없음`, web 단계 성공.
  로그 검사: `gh run view <id> --log | grep -cE '[0-9]{12}|AKIA|ASIA|x-api-key'` → 0(마스킹된 `***` 는 괜찮음, 0 이 아니면 줄 번호만 보고 값은 내지 않는다).
  `VITE_ALGOLIA_SEARCH_API_KEY` 는 `env:` 머리에 `***` 로 찍히는지 `grep -c 'VITE_ALGOLIA_SEARCH_API_KEY: \*\*\*'` ≥ 1.
  웹은 브라우저로 한 번(ego-browser) 열어 데일리 랭킹이 보이는지. 원장에 한 줄.
