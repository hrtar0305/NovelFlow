"""제시간 감시 — 데일리 21:10 · 2026 공모전 00:30(KST)에 그 밤 실행이 끝났는지 보고, 끝나지 않았으면 Discord 로 멘션한다
(2026-12-11 사용자 요청).

실패 · 타임아웃은 실패 알림 규칙이 바로 알리지만, 진행 중인데 느린 밤은 끝날 때까지 아무 알림이 없었다(2026-12-11 자정 공모전 70분).
마감은 평소 끝나는 시각(데일리 21:05 · 공모전 00:12 안팎)에 여유를 둔 값이고, 공모전은 늦게 받은 값을 세는 기준(자정 + 30분)과 같다.

  * 끝났으면(성공한 실행이 있으면) 아무것도 보내지 않는다. 중복 실행이라 건너뛴 실행(`DuplicateSkipped`)도 '성공'으로 끝나므로 세지 않는다.
  * 진행 중이면 시작 시각 · 경과 · 지금 단계(공모전은 다시 받기 라운드와 남은 작품 수)를 싣는다.
  * 실패했거나 시작하지 않았으면 그렇다고 알린다(실패 원인은 실패 알림 카드에 있다).
  * 시험 실행(입력에 `dry_run` · `test_mode`)과 마감 한 시간 전보다 먼저 시작한 실행(낮의 수동 실행)은 세지 않는다.

비용: 하루 두 번 Lambda + Step Functions 조회 몇 건(무료).
"""
import json
import os
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
LOOKBACK = timedelta(hours=1)
# 이벤트의 pipeline → (상태 머신 ARN 환경 변수, 카드 이름, 기록 날짜 = 마감일에서 며칠 전)
PIPELINES = {
    'daily': ('DAILY_STATE_MACHINE', '데일리 랭킹', 0),
    'contest-2026': ('CONTEST_2026_STATE_MACHINE', '2026 공모전', 1),   # 00:30 은 방금 끝난 날의 수집
}
ENDED = {'FAILED': '실패', 'TIMED_OUT': '시간 초과', 'ABORTED': '중단'}


def build_notice(pipeline: str, now: datetime, runs: list[dict]) -> dict | None:
    """runs: 마감 한 시간 안에 시작한 운영 실행(최근 것 먼저) — {status, start, skipped, stage, detail}. 끝났으면 None."""
    _, label, days_back = PIPELINES[pipeline]
    running = [r for r in runs if r['status'] == 'RUNNING']
    if not running and any(r['status'] == 'SUCCEEDED' and not r.get('skipped') for r in runs):
        return None
    deadline = f'{now:%H:%M}'
    if running:
        r = running[0]
        mins = int((now - r['start']).total_seconds() // 60)
        level, title = 'warn', f'{deadline} 까지 끝나지 않음 — 아직 진행 중'
        lines = [f"{r['start']:%H:%M} 에 시작해 **{mins}분째** 진행 중입니다.",
                 f"지금 단계: `{r.get('stage') or '알 수 없음'}`" + (f" — {r['detail']}" if r.get('detail') else '')]
        action = '끝나면 결과 알림이 따로 옵니다. 오래 걸리면 노벨피아 응답이 느린지 확인하세요.'
    else:
        ended = [r for r in runs if r['status'] in ENDED]
        level = 'fail'
        if ended:
            r = ended[0]
            title = f"{deadline} 까지 끝나지 않음 — {ENDED[r['status']]}"
            lines = [f"{r['start']:%H:%M} 에 시작한 실행이 {ENDED[r['status']]}로 끝났습니다."]
            action = '실패 알림 카드의 원인을 확인하세요.'
        else:
            title = f'{deadline} 까지 실행이 시작되지 않았습니다'
            lines = ['예약 실행이 시작되지 않았거나, 중복 실행이라 건너뛴 실행만 있습니다.']
            action = '예약(EventBridge Scheduler)과 날짜 잠금(RUN_LOCK)을 확인하세요.'
    return {'level': level, 'pipeline': label, 'date': (now - timedelta(days=days_back)).date().isoformat(),
            'title': title, 'lines': lines, 'action': action}


def _is_test(raw_input: str) -> bool:
    try:
        i = json.loads(raw_input or '{}')
    except ValueError:
        return False
    return isinstance(i, dict) and bool(i.get('dry_run') or i.get('test_mode'))


def _where(sfn, arn: str) -> tuple[str | None, str | None, bool]:
    """(지금 단계, 공모전 다시 받기 상황, 중복 실행이라 건너뜀) — 최근 사건부터 읽는다."""
    events = sfn.get_execution_history(executionArn=arn, reverseOrder=True, maxResults=200)['events']
    entered = [e['stateEnteredEventDetails']['name'] for e in events if 'stateEnteredEventDetails' in e]
    detail = None
    for e in events:
        d = e.get('stateExitedEventDetails')
        if d and d['name'] == 'Reconcile':
            try:
                rec = json.loads(d.get('output') or '{}').get('Rec') or {}
            except ValueError:
                rec = {}
            if rec.get('missing'):
                detail = f"다시 받기 {rec['round']}라운드 · 남은 {rec['missing']:,}편 / {rec['expected']:,}편"
            break
    return (entered[0] if entered else None), detail, entered[:1] == ['DuplicateSkipped']


def runs_since(sfn, arn: str, since: datetime) -> list[dict]:
    out = []
    for x in sfn.list_executions(stateMachineArn=arn, maxResults=20)['executions']:   # 최근 것 먼저
        if x['startDate'] < since:
            break
        if _is_test(sfn.describe_execution(executionArn=x['executionArn']).get('input')):
            continue
        stage, detail, skipped = _where(sfn, x['executionArn']) if x['status'] in ('RUNNING', 'SUCCEEDED') else (None, None, False)
        out.append({'status': x['status'], 'start': x['startDate'].astimezone(KST), 'skipped': skipped, 'stage': stage, 'detail': detail})
    return out


def handler(event, context):
    import boto3
    pipeline = event['pipeline']
    now = datetime.now(KST)
    runs = runs_since(boto3.client('stepfunctions'), os.environ[PIPELINES[pipeline][0]], now - LOOKBACK)
    notice = build_notice(pipeline, now, runs)
    if notice:
        boto3.client('lambda').invoke(FunctionName=os.environ['NOTIFY_FUNCTION'], InvocationType='Event',
                                      Payload=json.dumps({'notice': notice, 'mention': True}).encode())
    return {'pipeline': pipeline, 'runs': [r['status'] for r in runs], 'notified': bool(notice)}
