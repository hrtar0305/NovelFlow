#!/usr/bin/env bash
# 프론트를 새 버킷 readerboard-web-<acct> 에 올리고 CloudFront 캐시를 비운다 — docs/OPERATIONS.md 「프론트」와 같은 순서.
# 사용: make -C infra web (data · app 스택이 init 돼 있어야 한다 — 버킷 · 배포 ID 를 terraform output 으로 읽는다)
# Task 10b 전까지 배포는 아직 옛 버킷(np-trend-frontend-assets)을 읽는다. 그때까지 이 스크립트는 새 버킷을 미리 채울 뿐이다.
# 버킷 이름은 계정 ID 를 담으므로 출력하지 않는다(--only-show-errors).
set -euo pipefail

cd "$(dirname "$0")/.." # infra/
TF=${TF:-terraform}
bucket=$("$TF" -chdir=data output -raw web_bucket)
dist=$("$TF" -chdir=app output -raw web_distribution_id)

cd ../webapp/frontend
[ -f .env.production ] && [ -f .env ] || { echo "webapp/frontend/.env.production · .env 가 없습니다 — .env* 가 있는 체크아웃에서 실행하세요" >&2; exit 1; }
npm run build
aws s3 sync dist/assets "s3://$bucket/assets" --delete --only-show-errors \
  --cache-control "public, max-age=31536000, immutable"
aws s3 cp dist/index.html "s3://$bucket/index.html" --only-show-errors \
  --cache-control "no-cache" --content-type text/html
aws cloudfront create-invalidation --distribution-id "$dist" --paths "/*" \
  --query Invalidation.Id --output text
