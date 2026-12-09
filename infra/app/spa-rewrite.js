// NovelFlow SPA 라우팅(2026-10-18) — 확장자 없는 화면 주소만 index.html 로 바꾼다.
// 예전엔 배포 전체의 오류 응답(403/404 → /index.html 200)으로 했는데, 그러면 WAF 차단(403)과 API 404 까지 200 HTML 이 됐다.
function handler(event) {
  var req = event.request;
  if (req.uri.indexOf('/api/') === 0 || /\.[A-Za-z0-9]+$/.test(req.uri)) return req;
  req.uri = '/index.html';
  return req;
}
