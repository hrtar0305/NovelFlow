#!/usr/bin/env bash
# 프론트를 새 버킷 readerboard-web-<acct> 에 올리고 CloudFront 캐시를 비운다 — docs/OPERATIONS.md 「프론트」와 같은 순서.
# 사용: make -C infra web (data · app 스택이 init 돼 있어야 한다 — 버킷 · 배포 ID 를 terraform output 으로 읽는다)
#       SKIP_BUILD=1 이면 빌드하지 않고 이미 있는 dist/ 를 올린다(CD 의 deploy 잡 — build 잡이 만든 아티팩트).
# 버킷 이름은 계정 ID 를 담으므로 출력하지 않는다(--only-show-errors).
set -euo pipefail

cd "$(dirname "$0")/.." # infra/
TF=${TF:-terraform}
bucket=$("$TF" -chdir=data output -raw web_bucket)
dist=$("$TF" -chdir=app output -raw web_distribution_id)

cd ../webapp/frontend
if [ -z "${SKIP_BUILD:-}" ]; then
  [ -f .env.production ] && [ -f .env ] || { echo "webapp/frontend/.env.production · .env 가 없습니다 — .env* 가 있는 체크아웃에서 실행하세요" >&2; exit 1; }
  npm run build
fi
[ -f dist/index.html ] || { echo "webapp/frontend/dist/index.html 이 없습니다" >&2; exit 1; }
aws s3 sync dist/assets "s3://$bucket/assets" --delete --only-show-errors \
  --cache-control "public, max-age=31536000, immutable"
aws s3 cp dist/index.html "s3://$bucket/index.html" --only-show-errors \
  --cache-control "no-cache" --content-type text/html
# /index.html 만 비운다 — "/*" 는 같은 배포에 캐시된 /api/* 응답까지 비워 API Gateway 호출(월 한도)을 늘린다.
# 화면 주소는 CloudFront 함수가 캐시 조회 전에 /index.html 로 바꾸고, assets/* 는 내용 해시 이름이다.
aws cloudfront create-invalidation --distribution-id "$dist" --paths "/index.html" \
  --query Invalidation.Id --output text
