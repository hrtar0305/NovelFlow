# Readerboard 이름 변경(1단계: AWS 밖) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 프로젝트 이름을 NovelFlow 에서 Readerboard 로 바꾼다 — 사이트 헤더 · 파비콘 · 탭 제목 · 하단, 문서, GitHub 저장소, 로컬 폴더.

**Architecture:** 프론트(헤더 마크 · 스타일 · 링크)와 문서만 고친다. AWS 리소스 이름과 Lambda 안의 문구는 2단계(Terraform 이전)로 미룬다.
파비콘은 `src/assets/` 에 두고 `index.html` 에서 참조해 Vite 가 `dist/assets/` 로 내보내게 한다 — 배포 명령(`dist/assets` 동기화)을 바꾸지 않아도 올라간다.

**Tech Stack:** React + TypeScript + Vite, CSS 토큰(`tokens.css`), Playwright(로컬 `venv`)로 헤더 폭 실측.

**Spec:** `docs/superpowers/specs/2026-12-08-readerboard-rename-design.md`

## Global Constraints

- 이름 표기는 `Readerboard`(R 대문자, 한 단어). 설명 문구는 `노벨피아 랭킹`. 탭 제목은 `Readerboard — 노벨피아 랭킹`.
- 새 저장소 주소 `https://github.com/hrtar0305/Readerboard`.
- 색은 토큰으로만(`--np-accent`, `--np-text-heading`, `--np-text-secondary`, `--np-border-strong`). 파비콘만 테마 밖이라 고정값(`#121418` · `#eceef2` · `#ff5c70`).
- AWS 리소스 이름(`np-trend-*` · `NovelFlow*` · `novelflow-*`), `discord_notify.py` · `main.py` 문구, 지난 설계 문서, DECISIONS 옛 항목 본문은 건드리지 않는다.
- DECISIONS 는 append-only — 새 항목은 파일 끝에 붙이고, 옛 항목은 `상태` 줄만 고친다.

## Review Focus

- 360px 폭에서 헤더가 줄바꿈 · 가로 스크롤 없이 들어가야 한다(이름 16px). → Task 1 Step 4 실측.
- 320px 폭에서 가로 스크롤이 생기면 안 된다(마크만 보임). → Task 1 Step 4 실측.
- 라이트 테마에서 마크의 흰 책이 안 보이면 안 된다(`currentColor` = 제목색). → Task 1 Step 5 스크린샷.
- 992~1200px 사이에서 설명이 붙은 브랜드가 검색칸을 밀어내면 안 된다. → Task 1 Step 4 실측(1024px).
- 마크는 장식이라 화면 읽기 프로그램이 읽지 않아야 하고, 링크 이름은 `Readerboard 노벨피아 랭킹`으로 읽혀야 한다. → Task 1 Step 3 (`aria-hidden`).

---

### Task 1: 사이트 리브랜딩(헤더 · 파비콘 · 탭 제목 · 하단 · 링크)

**Files:**
- Create: `webapp/frontend/src/assets/favicon.svg`
- Delete: `webapp/frontend/public/vite.svg`
- Modify: `webapp/frontend/index.html`(`<link rel="icon">`, `<title>`)
- Modify: `webapp/frontend/src/components/Header.tsx`(브랜드 `NavLink` 안)
- Modify: `webapp/frontend/src/styles/layout.css`(`.app-header-brand` 와 두 미디어 쿼리)
- Modify: `webapp/frontend/src/components/layout/AppShell.tsx`(`REPO_URL`, 하단 저작권)
- Modify: `webapp/frontend/src/pages/DataCollectionPage.tsx:205`(이슈 링크)
- Modify: 주석 · 이름만 — `webapp/frontend/src/styles/tokens.css:1`, `webapp/frontend/vite.config.ts:27`(`readerboard-route-preload`), `webapp/frontend/.env.example:2`, `webapp/backend/.env.example:2`

- [ ] **Step 1: 파비콘** — `src/assets/favicon.svg` 는 viewBox `0 0 32 32`, `rx=7` 의 `#121418` 사각형 위에 아래 마크를 `translate(3.4 4.6) scale(1.15)` 로 얹는다(흰 책 `#eceef2`, 가운데 `#ff5c70`).
  `index.html` 의 아이콘을 `/src/assets/favicon.svg` 로, 제목을 `Readerboard — 노벨피아 랭킹` 으로. `public/vite.svg` 삭제(`git grep vite.svg` 로 다른 참조 없음 확인).

- [ ] **Step 2: 마크** — `Header.tsx` 의 브랜드 내용을 다음으로(마크는 이 파일 안 인라인 SVG, 따로 컴포넌트를 만들지 않는다):

```tsx
<svg className="app-header-mark" viewBox="0 0 22 20" width="22" height="20" aria-hidden="true" focusable="false">
  <rect x="2.2" y="7" width="4.4" height="11" rx="1" />
  <rect className="app-header-mark-top" x="7.6" y="2" width="4.4" height="16" rx="1" />
  <rect x="15.2" y="8" width="4.4" height="10" rx="1" transform="rotate(-18 15.2 18)" />
</svg>
<span className="app-header-name">Readerboard</span>
<span className="app-header-tagline">노벨피아 랭킹</span>
```

- [ ] **Step 3: 스타일** — `layout.css`:
  - `.app-header-brand` 에 `gap: 8px; white-space: nowrap;`
  - `.app-header-mark { flex: none; fill: currentColor; }`, `.app-header-mark-top { fill: var(--np-accent); }`
  - `.app-header-tagline { margin-left: 4px; padding-left: 10px; border-left: 1px solid var(--np-border-strong); font-size: .8125rem; font-weight: 600; letter-spacing: -.01em; color: var(--np-text-secondary); }`
  - 기존 `@media (max-width: 991.98px)` 에 `.app-header-tagline { display: none; }`
  - 기존 `@media (max-width: 767.98px)` 에 `.app-header-brand { font-size: 1rem; }`
  - 새 `@media (max-width: 359.98px) { .app-header-name { display: none; } }`

- [ ] **Step 4: 폭 실측** — dev 서버(`npm run dev`)에 붙어 Playwright 로 폭 320 · 360 · 1024 · 1200 에서
  `document.documentElement.scrollWidth - innerWidth == 0` 이고, 브랜드 오른쪽과 `.app-header-actions`(1024 · 1200 은 `.app-header-center`) 왼쪽 사이가 8px 이상인지 잰다.
  데이터 요청(xhr · fetch)은 막아 운영 DB · API 를 쓰지 않는다. 기대: 네 폭 모두 overflow 0, 간격 ≥ 8.

- [ ] **Step 5: 하단 · 링크 · 주석** — `REPO_URL = 'https://github.com/hrtar0305/Readerboard'`, 하단 `© 2024–{year} Readerboard`,
  `DataCollectionPage` 이슈 링크 `https://github.com/hrtar0305/Readerboard/issues`, 위 주석 · 이름 네 곳.

- [ ] **Step 6: 검사** — `cd webapp/frontend && npm run build && npm run lint && npm test` 모두 통과.
  `ls dist/assets | grep favicon` 또는 `grep -o 'rel="icon"[^>]*' dist/index.html` 로 파비콘이 `assets/` 또는 data URI 로 나갔는지 확인.
  `scripts/shots.sh` 로 `/novels/rankings` 360 · 768 · 1200 × 라이트 · 다크를 찍어 헤더를 눈으로 본다(데이터 없이 헤더만 봐도 된다).

- [ ] **Step 7: 커밋** — `사이트 이름을 Readerboard 로 바꾼다: 헤더 마크 · 설명, 파비콘, 탭 제목, 하단 · 링크`

### Task 2: 문서와 규칙

**Files:**
- Modify: `README.md:1,12,160`, `LICENSE.md:3`, `docs/ARCHITECTURE.md:3`
- Modify: `CLAUDE.md:120`(이름 규칙)
- Modify: `docs/DECISIONS.md` — 2026-09-28 「일간 랭킹 세부 조정」 항목의 `**상태:** 유효`(1920행 부근) → `**상태:** 유효 — 헤더 이름만 대체됨 (→ 2026-12-08)`; 파일 끝에 새 항목

- [ ] **Step 1: README · LICENSE · ARCHITECTURE** — 프로젝트 이름만 `Readerboard` 로(README 폴더 트리 루트 `Readerboard/` 포함). AWS 리소스 이름은 그대로.

- [ ] **Step 2: CLAUDE.md 120행** — 규칙을 다음 뜻으로 바꾼다: 프로젝트 이름은 Readerboard(2026-12-08). AWS 리소스 이름은 옛 이름(`np-trend`/`NP-Trend`, `NovelFlow`/`novelflow`)이 섞여 있고
  Terraform 이전에서 바꾸므로 그전에 코드에서 임의로 바꾸지 않는다. 새로 만드는 리소스는 `readerboard` 이름.

- [ ] **Step 3: DECISIONS 새 항목** — 제목 `2026-12-08 — 프로젝트 이름을 Readerboard 로 바꾼다`. 템플릿(결정 · 이유 · 영향 · 상태)에 담을 것:
  이유(면접에서 어색 · 영어 이름 · 소설 정체성 · 노벨피아 집중), 헤더 C 안과 그 근거(09-28 결정 유지), 휴대폰 폭 처리(360px 실측, 320px 마크만),
  파비콘을 `src/assets` 에 둔 이유(배포 명령 그대로), AWS 이름은 2단계 Terraform 으로 미룸.

- [ ] **Step 4: 남은 이름 확인** — `git grep -n -iE 'novel ?flow'` 결과가 AWS 리소스 이름, Lambda 문구, 지난 설계 · 계획 문서, DECISIONS 옛 항목뿐인지 본다.

- [ ] **Step 5: 커밋** — `문서의 프로젝트 이름을 Readerboard 로 바꾸고 결정을 남긴다`

### Task 3: PR · 머지 · 웹 배포

- [ ] **Step 1:** `git push -u origin feat/readerboard-brand` → `gh pr create`(CLAUDE.md 본문 구조) → `~/.orca/bots/relay-review-results wait hrtar0305/NovelFlow#<번호>` 백그라운드.
- [ ] **Step 2:** 봇 세 개의 결과 · CI 통과 · 지적 처리 뒤 `gh pr merge <번호> --merge --delete-branch`, main 에서 `git pull --ff-only`.
- [ ] **Step 3:** 머지 커밋에 `web-v2.3.0` 태그 → push. 배포는 **Task 4(저장소 이름 변경) 뒤에** — 새 화면의 GitHub 링크가 새 저장소 주소라 먼저 올리면 그 사이 404. 프론트만 OPERATIONS 「웹」 절차로(백엔드는 바뀐 것 없음).
- [ ] **Step 4:** 운영 사이트에서 헤더 · 파비콘 · 탭 제목 · 하단 링크를 확인(데이터 요청 차단한 Playwright 캡처, 360 · 1200).

### Task 4: 저장소 이름 변경

- [ ] **Step 1:** `gh repo rename Readerboard -R hrtar0305/NovelFlow --yes` → `git remote set-url origin https://github.com/hrtar0305/Readerboard.git` → `git fetch` 성공.
- [ ] **Step 2:** 옛 주소 `https://github.com/hrtar0305/NovelFlow/pull/12` 가 새 주소로 넘어가는지(`curl -sI` 의 301) 확인.
- [ ] **Step 3:** Orca 리뷰 봇의 저장소 연결 확인 — `orca-cli` 스킬로 등록된 저장소 · 자동화가 저장소 이름에 묶여 있는지 보고, 묶여 있으면 새 이름으로 고친다. 실제 동작은 다음 PR(2단계 첫 PR)에서 본다.

### Task 5: 로컬 폴더 이동(사용자가 세션 밖에서)

- [ ] **Step 1:** 워크트리 정리(`git worktree remove .claude/worktrees/readerboard`) 뒤, 사용자에게 아래 명령을 건넨다:

```bash
mv ~/project/NovelFlow ~/project/Readerboard
mv ~/.claude/projects/-home-paohkin-project-NovelFlow ~/.claude/projects/-home-paohkin-project-Readerboard
cd ~/project/Readerboard && rm -rf venv && python3 -m venv venv && venv/bin/pip install -r <각 폴더 requirements>   # 기존 venv 에 깔린 목록은 옮기기 전에 pip freeze 로 남겨 둔다
```

  그리고 Orca 에서 옛 프로젝트를 지우고 새 경로로 다시 등록. 메모리 폴더 안의 옛 경로 문자열(`MEMORY.md` 등)도 새 경로로 고친다.
