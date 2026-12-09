"""E2E 모양 기록 — 옛 · 새 파이프라인의 결과가 같은 형식인지 본다(Terraform 이전, 계획 Task 4b).

그림자 운영을 하지 않으므로(DECISIONS 2026-12-08) 전환 뒤 새 파이프라인의 결과를 옛 시스템에서 뜬 기준값과 견준다.
라이브 수집 값(조회수 등)은 초 단위로 변해 값은 비교하지 않는다 — **형식**(필드 · 타입 · 개수 · 특수 항목 유무)과
**값이 바뀔 수 없는 것**(고정한 지난 날짜의 웹 API 응답 본문 sha256)만 같아야 한다.

기록 파일에는 값을 넣지 않는다: 필드 경로 · 타입 · 개수 · 있음/없음 · sha256 뿐이고 계정 ID 는 `<acct>` 로 가린다.
AWS 는 읽기만 한다 — S3 목록 · GetObject, DynamoDB Query(날짜 색인) · GetItem · BatchGetItem(전체 Scan 없음),
웹 API Lambda 직접 호출(API Gateway 이벤트 모양, GET 만 — 운영 API 사용량을 쓰지 않는다).

  python scripts/e2e_shape.py snapshot --target old --out docs/superpowers/specs/e2e-baseline/2026-12-08.json
  python scripts/e2e_shape.py snapshot --target new --daily-date 2026-12-20 --out /tmp/new.json   # mixed = 2단계(웹만 새것)
  python scripts/e2e_shape.py compare docs/superpowers/specs/e2e-baseline/2026-12-08.json /tmp/new.json   # 다르면 exit 1

날짜를 주지 않으면 가장 최근에 끝난 날(데일리 `AVAILABLE_DATES` · 공모전 `CONTEST_AVAILABLE_DATES` 의 마지막 날 —
적재가 맨 끝에 날짜를 더하므로 그날 항목 · 통계가 다 쓰인 뒤다). 체크리스트: docs/superpowers/specs/2026-12-08-e2e-checklist.md
"""
import argparse
import base64
import hashlib
import json
import re
import sys
from datetime import date, timedelta
from decimal import Decimal

REGION = 'ap-northeast-2'

# 대상 이름 표 — old = 지금 배포 이름(인벤토리), new = 설계 「이름 규칙」. {acct} 는 실행 때 STS 로 채운다.
TARGETS = {
    'old': {
        'daily_table': 'readerboard-daily-ranks', 'contest_table': 'readerboard-contest-2026', 'history_table': 'readerboard-episode-history',
        'daily_bucket': 'np-trend-data-ranking', 'raw_bucket': 'readerboard-raw-html-{acct}-ap-northeast-2-an',
        'contest_bucket': 'readerboard-contest-2026-{acct}', 'web_api': 'np-trend-webapp-api',
    },
    'new': {
        'daily_table': 'readerboard-daily-ranks', 'contest_table': 'readerboard-contest-2026', 'history_table': 'readerboard-episode-history',
        'daily_bucket': 'readerboard-daily-{acct}', 'raw_bucket': 'readerboard-raw-html-{acct}',
        'contest_bucket': 'readerboard-contest-2026-{acct}', 'web_api': 'readerboard-web-api',
    },
}
# 2단계(웹 전환) 뒤 ~ 파이프라인 전환 전: 테이블 · 버킷은 아직 옛 것이고 웹 API 만 새 함수(옛 테이블을 읽음).
TARGETS['mixed'] = {**TARGETS['old'], 'web_api': TARGETS['new']['web_api']}

# 고정한 지난 날짜 — 이 날짜의 웹 응답은 데이터를 그대로 옮기므로 전환 뒤에도 본문이 같아야 한다.
# 기준값을 뜬 날(2026-12-08)의 일주일 전: 늦은 재계산(`reprocess`)이 닿을 일이 없는 날. 2025 공모전은 2026-10-12 에 수집을 끝냈다.
PAST = {'daily': '2026-12-01', 'contest2026': '2026-12-01', 'contest2025': '2026-10-01'}

# 웹 API 엔드포인트(`webapp/backend/api/main.py` 의 GET 전부, 2025 공모전은 목록 · 태그 · 날짜 · 쇼케이스만).
# (경로 틀, 값이 바뀌지 않는 응답이라 본문 sha256 도 보나). {d}/{c}/{k} = 지난 날짜(데일리 · 2026 · 2025), {d0}/{c0} = 그 6일 전.
# {nid}/{aid} = `/api/ranks/novels/{d}` 응답의 1위(성인작을 뺀 뒤 보이는 작품), {cid} = `/api/contests/2026/{c}` 의 조회수 1위.
# 작품 번호를 코드 · 기록에 박지 않고 지난 날짜 응답에서 고르므로 같은 데이터면 늘 같은 작품이다. 기록의 키는 경로 틀이다.
WEB = [
    ('/', False),
    ('/api/dates', False),
    ('/api/ranks/novels/{d}', True),
    ('/api/ranks/tags/{d}', True),
    ('/api/ranks/tags/{d}/pairs', True),
    ('/api/trends/tags/series/{d0}/{d}', True),
    ('/api/analysis/report/7', False),
    ('/api/novels/{nid}/latest', False),
    ('/api/trends/novels/{nid}/{d0}/{d}', True),
    ('/api/trends/novels/{nid}/available-dates', False),
    ('/api/uploads/{nid}/{d0}/{d}', False),               # 연재 기록은 마지막 확인일(known_until)이 날마다 바뀐다
    ('/api/uploads/{nid}/{d0}/{d}/daily/{d}', False),
    ('/api/authors/{aid}', False),
    ('/api/contests/2026/{c}', True),
    ('/api/contests/2026/available-dates', False),
    ('/api/contests/2026/showcase', False),
    ('/api/contests/2026/ranks/tags/{c}', True),
    ('/api/contests/2026/ranks/daily-tags/{c}', True),
    ('/api/contests/2026/ranks/entry-tags/{c}', True),
    ('/api/contests/2026/novels/{cid}/latest', False),
    ('/api/trends/contests/2026/novels/{cid}/available-dates', False),
    ('/api/trends/contests/2026/novels/{cid}/{c0}/{c}', True),
    ('/api/contests/2025/{k}', True),                     # 2025 는 수집이 끝나 날짜 목록도 바뀌지 않는다
    ('/api/contests/2025/available-dates', True),
    ('/api/contests/2025/showcase', False),               # 표지가 없으면 데일리 최신 행의 표지로 채운다(_apply_daily_thumbnail_fallback_to_contest_item)
    ('/api/contests/2025/ranks/tags/{k}', True),
]

# compare 가 보지 않는 키 — 대상마다 · 날마다 다른 것.
META = {'target', 'resources', 'daily_date', 'contest_date'}

_FIELD = re.compile(r'[A-Za-z_][A-Za-z0-9_]*\Z')


# ---------- 모양 ----------

def _type(v):
    if v is None:
        return 'null'
    if isinstance(v, bool):
        return 'bool'
    if isinstance(v, (int, float, Decimal)):
        return 'number'   # DynamoDB 는 N 하나다 — int/float 를 나누면 정수로 떨어지는 날마다 모양이 흔들린다
    if isinstance(v, str):
        return 'str'
    if isinstance(v, dict):
        return 'dict'
    if isinstance(v, (list, tuple, set, frozenset)):
        return 'list'
    return type(v).__name__


def _walk(v, path, acc):
    acc.setdefault(path, set()).add(_type(v))
    if isinstance(v, dict):
        # 키가 필드 이름 꼴이 아니면(태그 이름 · 날짜 · 작품 · 회차 번호) 지도로 보고 키를 남기지 않는다.
        folded = any(not _FIELD.match(str(k)) for k in v)
        for k, x in v.items():
            _walk(x, f'{path}.{"*" if folded else k}', acc)
    elif isinstance(v, (list, tuple, set, frozenset)):
        for x in v:
            _walk(x, f'{path}[]', acc)


def shape_of(*values):
    """값들의 모양 {경로: [타입…]}. 여러 값이면 합집합(항목마다 다른 타입도 모두). 값은 담지 않는다."""
    acc = {}
    for v in values:
        _walk(v, '$', acc)
    return {p: sorted(t) for p, t in sorted(acc.items())}


def _canon(v):
    if isinstance(v, dict):
        return {k: _canon(x) for k, x in v.items()}
    if isinstance(v, list):
        xs = [_canon(x) for x in v]
        # 행(dict) 목록은 순서를 보지 않는다: 같은 조회수 작품의 순서는 색인 내부 순서라 테이블을 새로 가져오면 바뀔 수 있고,
        # 행마다 순위 값이 들어 있다. 값 목록(날짜 배열 · 병렬 배열)은 순서가 뜻이라 그대로 둔다.
        if xs and all(isinstance(x, dict) for x in xs):
            xs.sort(key=lambda x: json.dumps(x, sort_keys=True, ensure_ascii=False))
        return xs
    return v


def body_hash(body):
    return hashlib.sha256(json.dumps(_canon(body), sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


# ---------- 읽기 ----------

def _aws():
    import boto3
    from botocore.config import Config
    class Aws:
        acct = boto3.client('sts').get_caller_identity()['Account']
        s3 = boto3.client('s3', region_name=REGION)
        ddb = boto3.resource('dynamodb', region_name=REGION)
        lam = boto3.client('lambda', region_name=REGION, config=Config(read_timeout=120, retries={'max_attempts': 1}))
    return Aws


def _exists(s3, bucket, prefix):
    return s3.list_objects_v2(Bucket=bucket, Prefix=prefix, MaxKeys=1).get('KeyCount', 0) > 0


def _query_date(table, index, d):
    kw = {'IndexName': index, 'KeyConditionExpression': '#d = :d',
          'ExpressionAttributeNames': {'#d': 'Date'}, 'ExpressionAttributeValues': {':d': d}}
    items = []
    while True:
        r = table.query(**kw)
        items += r.get('Items', [])
        if not r.get('LastEvaluatedKey'):
            return items
        kw['ExclusiveStartKey'] = r['LastEvaluatedKey']


def _get(table, pk, sk):
    return table.get_item(Key={'ID': pk, 'Date': sk}).get('Item')


def _shape_or_none(item):
    return shape_of(item) if item else None


def _history_updated(ddb, name, ids, d):
    """그날 순위 작품(앞 100편)의 연재 기록 중 하나라도 마지막 확인(CheckedAt)이 그날 이후인가. 연재 기록은 날짜 색인이 없어
    작품 번호로 읽는다. '이후'로 보는 것은 다음 실행이 다시 확인해도 참으로 남게(지난 날짜로 다시 떠도 같게) — 새 파이프라인이
    엉뚱한 테이블에 쓰면 거짓이 된다."""
    if not ids:
        return False
    r = ddb.batch_get_item(RequestItems={name: {'Keys': [{'NovelId': i} for i in ids[:100]], 'ProjectionExpression': 'CheckedAt'}})
    return any(str(it.get('CheckedAt') or '')[:10] >= d for it in r.get('Responses', {}).get(name, []))


def _daily(aws, n, d):
    table = aws.ddb.Table(n['daily_table'])
    jsonl = None
    if _exists(aws.s3, n['daily_bucket'], f'{d}.jsonl'):
        lines = [json.loads(x) for x in aws.s3.get_object(Bucket=n['daily_bucket'], Key=f'{d}.jsonl')['Body'].read().decode().splitlines() if x.strip()]
        jsonl = {'lines': len(lines), 'shape': shape_of(*lines)}
    items = _query_date(table, 'DateRankIndex', d)
    avail = _get(table, 'AVAILABLE_DATES', 'ALL_DATES') or {}
    return {
        'jsonl': jsonl,
        'raw_bundle': _exists(aws.s3, n['raw_bucket'], f'raw/{d}.jsonl.zst'),
        'table': {'items': len(items), 'shape': shape_of(*items)},
        'special': {
            'STATS#': _shape_or_none(_get(table, f'STATS#{d}', d)),
            'RSNAP#': _shape_or_none(_get(table, f'RSNAP#{d}', d)),
            'RUN_LOCK#': _shape_or_none(_get(table, f'RUN_LOCK#{d}', 'LOCK')),
            'AVAILABLE_DATES': _shape_or_none(avail),
            'ADULT_BLOCKLIST': _shape_or_none(_get(table, 'ADULT_BLOCKLIST', 'ALL_DATES')),
        },
        'available_dates_has_date': d in (avail.get('dates') or ()),
        'episode_history_updated': _history_updated(aws.ddb, n['history_table'], [str(it['ID']) for it in items], d),
    }


def _contest(aws, n, c):
    table = aws.ddb.Table(n['contest_table'])
    items = _query_date(table, 'DateViewIndex', c)
    avail = _get(table, 'CONTEST_AVAILABLE_DATES', 'METADATA') or {}
    return {
        'table': {'items': len(items), 'shape': shape_of(*items)},
        'special': {
            'DAILY_TAG_STATS#': _shape_or_none(_get(table, f'DAILY_TAG_STATS#{c}', c)),
            'TAG_STATS#': _shape_or_none(_get(table, f'TAG_STATS#{c}', c)),
            'RUN_LOCK#': _shape_or_none(_get(table, f'RUN_LOCK#{c}', 'LOCK')),
            'CONTEST_AVAILABLE_DATES': _shape_or_none(avail),
        },
        'available_dates_has_date': c in (avail.get('dates') or ()),
        'state_runs': _exists(aws.s3, n['contest_bucket'], f'runs/{c}/'),
        'raw': _exists(aws.s3, n['raw_bucket'], f'contest/2026/{c}/'),
    }


def _invoke(lam, fn, path):
    """API Gateway REST 프록시 이벤트(GET)로 직접 부른다 — API Gateway · CloudFront 를 거치지 않아 사용량 계획을 쓰지 않는다."""
    event = {
        'resource': '/{proxy+}', 'path': path, 'httpMethod': 'GET',
        'headers': {'Accept': 'application/json'}, 'multiValueHeaders': {'Accept': ['application/json']},
        'queryStringParameters': None, 'multiValueQueryStringParameters': None,
        'pathParameters': {'proxy': path.lstrip('/')}, 'stageVariables': None,
        'requestContext': {'resourcePath': '/{proxy+}', 'httpMethod': 'GET', 'path': f'/prod{path}', 'stage': 'prod',
                           'identity': {'sourceIp': '127.0.0.1', 'userAgent': 'e2e-shape'}},
        'body': None, 'isBase64Encoded': False,
    }
    r = lam.invoke(FunctionName=fn, Payload=json.dumps(event).encode())
    out = json.loads(r['Payload'].read())
    if r.get('FunctionError'):
        return 'function-error', None
    body = out.get('body') or ''
    if out.get('isBase64Encoded'):
        body = base64.b64decode(body).decode()
    try:
        return out.get('statusCode'), json.loads(body) if body else None
    except ValueError:
        return out.get('statusCode'), body


def _web(lam, fn):
    day = lambda s, n=0: (date.fromisoformat(s) - timedelta(days=n)).isoformat()
    p = {'d': PAST['daily'], 'd0': day(PAST['daily'], 6), 'c': PAST['contest2026'], 'c0': day(PAST['contest2026'], 6), 'k': PAST['contest2025']}
    out = {}
    for tmpl, fixed in WEB:
        try:
            path = tmpl.format(**p)
        except KeyError:   # 고를 작품이 없었다(앞 응답이 404 등)
            out[tmpl] = {'status': 'skipped'}
            continue
        status, body = _invoke(lam, fn, path)
        rec = {'status': status, 'shape': shape_of(body)}
        if fixed and status == 200:
            rec['sha256'] = body_hash(body)
        out[tmpl] = rec
        if status == 200 and isinstance(body, list) and body:
            if tmpl == '/api/ranks/novels/{d}':
                top = min(body, key=lambda x: (x.get('Ranking') or 10 ** 9, str(x.get('ID'))))
                p['nid'] = top.get('ID')
                if top.get('AuthorID'):
                    p['aid'] = top['AuthorID']
            elif tmpl == '/api/contests/2026/{c}':
                p['cid'] = min(body, key=lambda x: (-(x.get('View') or 0), str(x.get('ID')))).get('ID')
    return out


def snapshot(target, daily_date=None, contest_date=None, aws=None):
    aws = aws or _aws()
    n = {k: v.format(acct=aws.acct) for k, v in TARGETS[target].items()}
    d = daily_date or max((_get(aws.ddb.Table(n['daily_table']), 'AVAILABLE_DATES', 'ALL_DATES') or {}).get('dates') or [''])
    c = contest_date or max((_get(aws.ddb.Table(n['contest_table']), 'CONTEST_AVAILABLE_DATES', 'METADATA') or {}).get('dates') or [''])
    if not d or not c:
        raise SystemExit(f"{target}: 날짜 목록 항목(AVAILABLE_DATES · CONTEST_AVAILABLE_DATES)이 비어 있어 날짜를 고를 수 없습니다 — --daily-date · --contest-date 를 주세요.")
    return {
        'target': target,
        'resources': {k: v.replace(aws.acct, '<acct>') for k, v in n.items()},
        'daily_date': d, 'contest_date': c, 'past_dates': PAST,
        'daily': _daily(aws, n, d),
        'contest2026': _contest(aws, n, c),
        'web': _web(aws.lam, n['web_api']),
    }


# ---------- 비교 ----------

def _flat(v, path=()):
    if isinstance(v, dict) and v:
        out = {}
        for k, x in v.items():
            out.update(_flat(x, path + (k,)))
        return out
    return {path: v}


def compare(base, cur):
    """차이 줄 목록(없으면 []). 대상 이름 · 날짜(META)는 보지 않는다. 줄에는 경로 · 타입 · 개수 · 해시만 나온다."""
    a = _flat({k: v for k, v in base.items() if k not in META})
    b = _flat({k: v for k, v in cur.items() if k not in META})
    name = lambda k: ' > '.join(map(str, k))
    return ([f'빠짐: {name(k)}' for k in a if k not in b]
            + [f'새로 생김: {name(k)}' for k in b if k not in a]
            + [f'바뀜: {name(k)}: {a[k]} → {b[k]}' for k in a if k in b and a[k] != b[k]])


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('snapshot')
    s.add_argument('--target', choices=sorted(TARGETS), required=True)
    s.add_argument('--daily-date')
    s.add_argument('--contest-date')
    s.add_argument('--out', required=True)
    c = sub.add_parser('compare')
    c.add_argument('base')
    c.add_argument('current')
    args = ap.parse_args(argv)
    if args.cmd == 'snapshot':
        snap = snapshot(args.target, args.daily_date, args.contest_date)
        with open(args.out, 'w', encoding='utf-8') as f:
            json.dump(snap, f, ensure_ascii=False, indent=1, sort_keys=True)
            f.write('\n')
        bad = [k for k, v in snap['web'].items() if v['status'] != 200]
        print(f"기록: {args.out} (데일리 {snap['daily_date']} · 공모전 {snap['contest_date']} · 웹 {len(snap['web'])}개, 200 아님 {bad or '없음'})")
        return 0
    with open(args.base, encoding='utf-8') as f:
        base = json.load(f)
    with open(args.current, encoding='utf-8') as f:
        cur = json.load(f)
    diffs = compare(base, cur)
    print('\n'.join(diffs) if diffs else '차이 없음')
    return 1 if diffs else 0


if __name__ == '__main__':
    sys.exit(main())
