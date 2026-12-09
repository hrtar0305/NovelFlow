#!/usr/bin/env python3
"""2026 공모전 결산(`/contests/2026/recap`)에 쓰는 정적 집계 JSON 을 만든다.

공모전이 끝나 값이 더 바뀌지 않으므로 화면은 API 대신 이 JSON 을 번들에 싣는다(DECISIONS 2026-12-06 「2026 공모전 결산」).
출력에는 **집계만** 들어간다 — 작품 ID · 제목 · 작품별 수상 매핑은 넣지 않는다(수상 ID 는 환경 변수로만 둔다는 규칙).
본선작 50편 점 그림(본선 마감 누적 조회 + 수상 등급)만 작품 단위이고 이름은 없다.

읽기 전용이다. AWS 에서 읽는 것:
  - readerboard-contest-2026 의 소설 행(ID 가 숫자인 행 — STATS# 같은 특수 항목은 거른다)
  - readerboard-episode-history 의 2026 참가작 연재 기록(회차 목록 날짜 → 업로드한 날 · 올라온 회차 수)
수상 · 본선 ID 는 백엔드와 같은 환경 변수(쉼표 구분)에서 읽는다:
  FINALIST_IDS_2026, GRAND_PRIZE_IDS_2026, TOP_EXCELLENCE_AWARD_IDS_2026, WINNER_AWARD_IDS_2026,
  ADULT_AWARD_IDS_2026, SPECIAL_AWARD_IDS_2026

실행(필요: pandas, numpy, boto3 — 리포 venv 에 pandas 가 없으면 `pip install pandas`):
  # 웹 API Lambda 의 환경 변수 값을 그대로 export 한 뒤
  python scripts/build_contest_recap_2026.py --dump-dir /tmp/recap2026 --scan   # 테이블 두 개를 한 번 내려받고 JSON 을 쓴다
  python scripts/build_contest_recap_2026.py --dump-dir /tmp/recap2026          # 받아 둔 것으로 다시 계산
  python scripts/build_contest_recap_2026.py --dump-dir /tmp/recap2026 --dry-run  # 쓰지 않고 표준 출력으로
scan 은 소설 행 약 36만 개를 읽는다(읽기 용량 수천 단위, 비용은 1센트 미만).

통계 방법(화면 각주와 같다):
  - 예선 자격 = 10-29 기록(예선 마감 직후 자정 수집)에 20화 이상. 지표 값도 이 날 기준.
  - '상위 50편 중 본선작' — 같은 값이 여럿이면 순서를 정할 수 없으므로 동점 묶음 안에서 무작위로 고르는 기댓값을 쓴다.
  - '조회 규모를 맞춘 뒤 p' — 본선 여부 ~ log(1 + 예선 조회) + 표준화한 지표 로지스틱 회귀의 지표 계수 p값(Wald).
  - '기대 범위' — 같은 로지스틱 회귀(예선 조회만)로 작품마다 본선 확률을 정하고 5,000번 뽑아 본 95% 범위.
"""
import argparse
import glob
import gzip
import json
import math
import os
import sys
import threading
from pathlib import Path

import numpy as np
import pandas as pd

REGION = 'ap-northeast-2'
FIRST_ID = 455325  # 첫 참가작 번호 — 이보다 작은 번호는 공모전 전 작품
OUT = Path(__file__).resolve().parents[1] / 'webapp/frontend/src/assets/contest2026Recap.json'
AWARD_ENV = {'특별상': 'SPECIAL_AWARD', '성인상': 'ADULT_AWARD', '우수상': 'WINNER_AWARD',
             '최우수상': 'TOP_EXCELLENCE_AWARD', '대상': 'GRAND_PRIZE'}  # 낮은 상 → 높은 상(겹치면 높은 상)
TIER_LEVEL = {'none': 0, '특별상': 1, '성인상': 2, '우수상': 3, '최우수상': 4, '대상': 5}
PRE, SEL, FIN = '2026-10-29', '2026-11-11', '2026-11-26'
SIMS = 5000


# ---------- 내려받기(읽기 전용) ----------
def scan_tables(out_dir):
    import boto3
    from boto3.dynamodb.types import TypeDeserializer
    ddb = boto3.client('dynamodb', region_name=REGION)
    des = TypeDeserializer()

    def conv(v):
        if isinstance(v, dict):
            return {k: conv(x) for k, x in v.items()}
        if isinstance(v, (list, set)):
            return [conv(x) for x in v]
        if type(v).__name__ == 'Decimal':
            return int(v) if v == int(v) else float(v)
        return v

    proj = ('ID, #D, AuthorID, AuthorOtherNovels, Badges, DailyRank, #V, ViewDelta, #L, Fav, Alr, Eps, IsAdult, Tags, '
            'FirstEpView, Ep30View, RecentBaseView, TargetLatestEpView')
    names = {'#D': 'Date', '#V': 'View', '#L': 'Like'}

    def scan(table, seg, total, prefix, kw):
        with gzip.open(f'{out_dir}/{prefix}-{seg}.jsonl.gz', 'wt') as f:
            start = None
            while True:
                a = dict(TableName=table, Segment=seg, TotalSegments=total, **kw)
                if start:
                    a['ExclusiveStartKey'] = start
                r = ddb.scan(**a)
                for it in r['Items']:
                    f.write(json.dumps(conv({k: des.deserialize(v) for k, v in it.items()}), ensure_ascii=False) + '\n')
                start = r.get('LastEvaluatedKey')
                if not start:
                    break

    os.makedirs(out_dir, exist_ok=True)
    jobs = [('readerboard-contest-2026', s, 8, 'contest', {'ProjectionExpression': proj, 'ExpressionAttributeNames': names}) for s in range(8)]
    jobs += [('readerboard-episode-history', s, 2, 'eph', {}) for s in range(2)]
    ts = [threading.Thread(target=scan, args=j) for j in jobs]
    for t in ts:
        t.start()
    for t in ts:
        t.join()


def read_jsonl(pattern):
    for path in sorted(glob.glob(pattern)):
        with gzip.open(path, 'rt') as fh:
            for line in fh:
                yield json.loads(line)


# ---------- 작품별 특징 ----------
def labels_from_env():
    ids = lambda name: {x.strip() for x in os.environ.get(name, '').split(',') if x.strip()}
    fin = ids('FINALIST_IDS_2026')
    tier = {}
    for t, env in AWARD_ENV.items():
        for i in ids(f'{env}_IDS_2026'):
            tier[i] = t
    if len(fin) != 50 or len(tier) != 43:
        sys.exit(f'수상 · 본선 환경 변수가 비었거나 다릅니다(본선 {len(fin)}/50, 수상 {len(tier)}/43).')
    return fin, tier


def build(dump_dir, fin, tier):
    df = pd.DataFrame(r for r in read_jsonl(f'{dump_dir}/contest-*.jsonl.gz') if str(r.get('ID', '')).isdigit())
    df['deleted'] = df.View == -1
    for c in ['View', 'ViewDelta', 'Like', 'Fav', 'Alr', 'Eps', 'DailyRank', 'FirstEpView', 'Ep30View', 'RecentBaseView', 'TargetLatestEpView']:
        df[c] = pd.to_numeric(df[c], errors='coerce')
    for c in ['View', 'Like', 'Fav', 'Alr', 'Eps', 'FirstEpView', 'Ep30View', 'RecentBaseView', 'TargetLatestEpView']:
        df.loc[df[c] < 0, c] = np.nan
    df['early_ret'] = np.where((df.FirstEpView > 0) & df.Ep30View.notna(), df.Ep30View / df.FirstEpView, np.nan)
    df['recent_ret'] = np.where((df.RecentBaseView > 0) & df.TargetLatestEpView.notna(), df.TargetLatestEpView / df.RecentBaseView, np.nan)
    df['plus'] = df.Badges.apply(lambda b: isinstance(b, list) and any(isinstance(x, dict) and 'PLUS' in str(x.get('text', '')) for x in b))

    ids = set(df.ID)
    up = []
    for h in read_jsonl(f'{dump_dir}/eph-*.jsonl.gz'):
        nid = str(h.get('NovelId', ''))
        if not nid.isdigit() or int(nid) < FIRST_ID or nid not in ids:
            continue
        for v in (h.get('Episodes') or {}).values():
            if v and v[0]:
                up.append((nid, v[0]))
    uploads = pd.DataFrame(up, columns=['ID', 'date']).groupby(['ID', 'date']).size().rename('episodes').reset_index()

    real = df[~df.deleted].sort_values('Date')
    last_of = lambda col: real.dropna(subset=[col]).groupby('ID')[col].last()
    nov = pd.DataFrame(index=pd.Index(sorted(ids), name='ID'))
    nov['AuthorID'] = real.groupby('ID').AuthorID.last()
    nov['IsAdult'] = last_of('IsAdult')
    tags = last_of('Tags')
    nov['tags'] = tags.apply(lambda t: list(t) if isinstance(t, list) else [])
    nov['tags'] = nov.tags.apply(lambda t: t if isinstance(t, list) else [])
    nov['n_tags'] = nov.tags.apply(len)
    other = last_of('AuthorOtherNovels')
    nov['author_prior_novels'] = other.apply(lambda l: sum(int(x) < FIRST_ID for x in l) if isinstance(l, list) else np.nan)
    nov['veteran'] = nov.author_prior_novels.gt(0)
    nov['first_date'] = real.groupby('ID').Date.first()
    nov['deleted_now'] = df.sort_values('Date').groupby('ID').deleted.last()
    nov['deleted_date'] = df[df.deleted].groupby('ID').Date.min()
    nov['id_order'] = nov.index.astype(int) - FIRST_ID
    for pref, d in (('pre', PRE), ('sel', SEL), ('fin', FIN)):
        s = df[df.Date == d].set_index('ID')[['View', 'Like', 'Fav', 'Alr', 'Eps', 'early_ret', 'recent_ret', 'plus']]
        nov = nov.join(s.add_prefix(f'{pref}_'))
    w = lambda a, b: df[(df.Date >= a) & (df.Date <= b) & ~df.deleted].groupby('ID')
    nov['W1pre_best_daily'] = w('2026-10-01', PRE).DailyRank.min()
    nov['W3final_view_gain'] = w('2026-11-12', FIN).ViewDelta.sum(min_count=1)
    age = (pd.to_datetime(real.Date) - pd.to_datetime(real.ID.map(nov.first_date))).dt.days
    nov['view_day7'] = real[age == 7].set_index('ID').View
    upw = lambda a, b: uploads[(uploads.date >= a) & (uploads.date <= b)].groupby('ID').date.nunique()
    nov['U1pre_upload_days'] = upw('2026-09-01', PRE)
    nov['U2review_upload_days'] = upw('2026-10-30', SEL)

    def longest_gap(g):
        ds = sorted(pd.to_datetime(g))
        return max([(b - a).days for a, b in zip(ds, ds[1:])], default=np.nan)
    nov['max_upload_gap_until_1126'] = uploads[uploads.date <= FIN].groupby('ID').date.apply(longest_gap)
    nov['finalist'] = nov.index.isin(fin)
    nov['award'] = [tier.get(i, 'none') for i in nov.index]
    nov['award_level'] = nov.award.map(TIER_LEVEL)
    nov['any_award'] = nov.award_level > 0
    nov['eligible'] = nov.pre_Eps.ge(20)
    nov['pre_like_per_view'] = nov.pre_Like / nov.pre_View
    nov['pre_fav_per_view'] = nov.pre_Fav / nov.pre_View
    nov['pre_view_per_ep'] = nov.pre_View / nov.pre_Eps
    return nov.replace([np.inf, -np.inf], np.nan), df, uploads


# ---------- 통계 ----------
def logit(X, y):
    """로지스틱 회귀 최대우도(뉴턴법). X 에 상수열 포함. → (계수, Wald p값, 적합 확률)"""
    b = np.zeros(X.shape[1])
    for _ in range(100):
        p = 1 / (1 + np.exp(-X @ b))
        step = np.linalg.solve(X.T @ (X * (p * (1 - p))[:, None]), X.T @ (y - p))
        b += step
        if np.abs(step).max() < 1e-12:
            break
    p = 1 / (1 + np.exp(-X @ b))
    se = np.sqrt(np.diag(np.linalg.inv(X.T @ (X * (p * (1 - p))[:, None]))))
    return b, np.array([math.erfc(abs(v) / math.sqrt(2)) for v in b / se]), p


def top50_expected(v, y):
    """값 상위 50편 중 본선작 수. 경계의 동점 묶음은 무작위로 고르는 기댓값."""
    v, y = np.asarray(v, float), np.asarray(y, int)
    order = np.sort(v)[::-1]
    cut = order[49]
    above = v > cut
    tie = v == cut
    room = 50 - above.sum()
    return float(y[above].sum() + room * y[tie].sum() / tie.sum())


def sim_range(rng, p):
    sims = (rng.random((SIMS, len(p))) < p).sum(1)
    lo, hi = np.percentile(sims, [2.5, 97.5])
    return round(float(p.sum()), 1), int(lo), int(hi)


def r(x, nd=4):
    return None if x is None or (isinstance(x, float) and math.isnan(x)) else round(float(x), nd)


METRICS = [  # (열, 이름, 낮을수록 좋은가, 단위)
    ('pre_View', '누적 조회', False, 'int'), ('pre_Like', '추천 수', False, 'int'), ('pre_Fav', '선호 수', False, 'int'),
    ('pre_Alr', '알림 수', False, 'int'), ('pre_Eps', '회차 수', False, 'int'), ('pre_view_per_ep', '회차당 조회', False, 'int'),
    ('pre_like_per_view', '추천/조회', False, 'pct'), ('pre_fav_per_view', '선호/조회', False, 'pct'),
    ('pre_early_ret', '초반 잔류율', False, 'pct'), ('pre_recent_ret', '최신 잔류율', False, 'pct'),
    ('view_day7', '등록 7일째 누적 조회', False, 'int'), ('W1pre_best_daily', '예선 최고 일간 순위', True, 'rank'),
    ('W1_days', '예선 기간 업로드한 날', False, 'day'), ('W2_days', '예선 심사 기간 업로드한 날', False, 'day'),
    ('max_upload_gap_until_1126', '가장 긴 업로드 공백', True, 'day'), ('n_tags', '태그 수', False, 'int'),
    ('author_prior_novels', '작가의 이전 작품 수', False, 'int'), ('id_order', '등록 순서', True, 'order'),
]


def recap(nov, df, uploads):
    n = nov
    e = n[n.eligible].copy()
    e['y'] = e.finalist.astype(int)
    e['lv'] = np.log1p(e.pre_View)
    e['W1_days'] = e.U1pre_upload_days.fillna(0)
    e['W2_days'] = e.U2review_upload_days.fillna(0)
    F = n[n.finalist]
    dates = sorted(df.Date.unique())

    # 예선 조회만으로 본 본선 확률 — 기대 범위의 공통 잣대
    _, _, e['p'] = logit(np.column_stack([np.ones(len(e)), e.lv]), e.y.values)

    out = {'asOf': dates[-1], 'days': len(dates)}
    out['overview'] = {
        'entries': len(n), 'authors': int(n.AuthorID.nunique()), 'eligible': int(len(e)), 'finalists': int(n.finalist.sum()),
        'awarded': int(n.any_award.sum()), 'finalistsAwarded': int((n.finalist & n.any_award).sum()),
        'episodes': int(uploads[(uploads.date >= dates[0]) & (uploads.date <= dates[-1])].episodes.sum()),
        'finViewTotal': int(n.fin_View.sum()), 'finViewFinalistShare': r(F.fin_View.sum() / n.fin_View.sum(), 3),
        'finAlive': int(n.fin_View.notna().sum()),
    }
    alive = df[~df.deleted]
    gain = alive.groupby('Date').ViewDelta.sum()
    new = n.first_date.value_counts()
    out['timeline'] = {'dates': dates, 'viewGain': [int(gain.get(d, 0)) for d in dates], 'newEntries': [int(new.get(d, 0)) for d in dates]}

    rng_w = np.random.default_rng(1)
    fd = pd.to_datetime(n.first_date)
    edges = pd.to_datetime(['2026-09-30', '2026-10-01', '2026-10-07', '2026-10-14', '2026-10-21', '2026-10-31'])
    labels = ['10/01', '10/02–07', '10/08–14', '10/15–21', '10/22–29']
    wk = pd.cut(fd, edges, labels=labels)
    weeks = []
    for lab in labels:
        g = n[wk == lab]
        ge = e[e.index.isin(g.index)]
        exp, lo, hi = sim_range(rng_w, ge.p.values)
        weeks.append({'label': lab, 'entries': len(g), 'eligible': len(ge), 'finalists': int(g.finalist.sum()),
                      'topAwards': int((g.award_level >= 3).sum()), 'expected': exp, 'lo': lo, 'hi': hi})
    out['weeks'] = weeks

    before = uploads[uploads.date < '2026-10-26'].groupby('ID').episodes.sum().reindex(e.index).fillna(0)
    cram = uploads[(uploads.date >= '2026-10-26') & (uploads.date <= PRE)].groupby('ID').episodes.sum().reindex(e.index).fillna(0)
    c = e[(before < 20) & (cram >= 10)]
    exp, lo, hi = sim_range(np.random.default_rng(2), c.p.values)
    out['cram'] = {'n': len(c), 'finalists': int(c.finalist.sum()), 'expected': exp, 'lo': lo, 'hi': hi,
                   'medianView': int(c.pre_View.median()), 'restMedianView': int(e[~e.index.isin(c.index)].pre_View.median())}

    rows = []
    for col, name, low, unit in METRICS:
        s = e.dropna(subset=[col]).copy()
        v = -s[col] if low else s[col]
        s['z'] = (v - v.mean()) / v.std()
        coef, pv = (None, None, None), (None, None, None)
        # 누적 조회는 통제 변수 자체라(lv = log1p(pre_View)) 같은 변수의 선형/로그 모양만 시험하게 된다 — 조회 통제 검정에서 뺀다.
        # 회차당 조회 · 추천/조회 · 선호/조회는 조회로 나눈 값이지만 회차 · 추천 · 선호 정보가 남아 검정한다.
        if col != 'pre_View':
            coef, pv, _ = logit(np.column_stack([np.ones(len(s)), s.lv, s.z]), s.y.values)
        rows.append({'key': col, 'label': name, 'lowerIsBetter': low, 'unit': unit, 'n': len(s), 'nFinalists': int(s.y.sum()),
                     'top50': round(top50_expected(v.values, s.y.values), 1), 'random': round(50 * s.y.sum() / len(s), 1),
                     'finMedian': r(s[s.y == 1][col].median()), 'restMedian': r(s[s.y == 0][col].median()),
                     'controlledCoef': r(coef[2], 2), 'controlledP': r(pv[2], 4)})
    out['metrics'] = rows

    m = e.dropna(subset=['pre_Fav', 'pre_View'])
    out['ratio'] = {'favElasticity': r(np.polyfit(np.log1p(m.pre_View), np.log1p(m.pre_Fav), 1)[0], 2)}
    a = e.dropna(subset=['pre_Alr', 'pre_View'])
    out['ratio']['alrElasticity'] = r(np.polyfit(np.log1p(a.pre_View), np.log1p(a.pre_Alr), 1)[0], 2)
    q = e.dropna(subset=['pre_fav_per_view']).copy()
    q['bin'] = pd.qcut(q.pre_View, 5, labels=False)
    out['ratio']['bins'] = [{'viewMin': int(g.pre_View.min()), 'viewMax': int(g.pre_View.max()), 'n': len(g),
                             'finalists': int(g.finalist.sum()), 'favPerView': r(g.pre_fav_per_view.median()),
                             'likePerView': r(g.pre_like_per_view.median())} for _, g in q.groupby('bin')]

    rng = np.random.default_rng(0)
    tl = e.tags
    counts = pd.Series([t for l in tl for t in l]).value_counts()
    tags = []
    for t, cnt in counts.items():
        if cnt < 30:
            continue
        has = tl.apply(lambda l: t in l)
        sub = e[has]
        exp, lo, hi = sim_range(rng, sub.p.values)
        tags.append({'tag': t, 'entries': int(n.tags.apply(lambda l: t in l).sum()), 'eligible': int(cnt),
                     'finalists': int(sub.y.sum()), 'expected': exp, 'lo': lo, 'hi': hi, 'medianView': int(sub.pre_View.median()),
                     'shareEntries': r(n.tags.apply(lambda l: t in l).mean()), 'shareFinalists': r(F.tags.apply(lambda l: t in l).mean())})
    out['tags'] = sorted(tags, key=lambda x: -x['eligible'])

    rng = np.random.default_rng(0)
    groups = {}
    for key, mask in (('veteran', e.veteran), ('rookie', ~e.veteran), ('adult', e.IsAdult == True), ('nonAdult', e.IsAdult != True)):  # noqa: E712
        s = e[mask]
        exp, lo, hi = sim_range(rng, s.p.values)
        groups[key] = {'eligible': len(s), 'finalists': int(s.y.sum()), 'rate': r(s.y.mean()), 'expected': exp, 'lo': lo, 'hi': hi}
    groups['veteran'].update(shareEntries=r(n.veteran.mean(), 3), shareFinalists=r(F.veteran.mean(), 3),
                             awardRateInFinal=r(F[F.veteran].any_award.mean(), 3), finalistsAwarded=int(F[F.veteran].any_award.sum()))
    groups['rookie'].update(awardRateInFinal=r(F[~F.veteran].any_award.mean(), 3), finalistsAwarded=int(F[~F.veteran].any_award.sum()))
    groups['adult'].update(shareEntries=r(n.IsAdult.eq(True).mean(), 3), adultAwards=int((n.award == '성인상').sum()),
                           adultAwardsFinalists=int(((n.award == '성인상') & n.finalist).sum()))
    out['groups'] = groups

    Fx = F.copy()
    Fx['tier'] = Fx.award.where(Fx.award != 'none', '무수상')
    tiers = []
    for t in ['대상', '최우수상', '우수상', '특별상', '성인상', '무수상']:
        g = Fx[Fx.tier == t]
        tiers.append({'tier': t, 'n': len(g), 'finView': int(g.fin_View.median()), 'finalGain': int(g.W3final_view_gain.median()),
                      'fav': int(g.fin_Fav.median()), 'alr': int(g.fin_Alr.median()), 'recentRet': r(g.fin_recent_ret.median(), 3)})
    out['tiers'] = tiers
    out['strip'] = [{'v': int(v), 'tier': t} for v, t in Fx.sort_values('fin_View', ascending=False)[['fin_View', 'tier']].itertuples(index=False)]

    # 발표 전후: 수상 본선작 · 무수상 본선작 · 발표 직전 일주일 일 조회가 가장 가까운 비본선작(11-11 PLUS, 본선 마감까지 살아 있는 작품)
    pe = e[e.sel_plus.eq(True)]
    pool = pe[~pe.finalist & pe.fin_View.notna()]
    pre = df[df.Date.between('2026-11-05', SEL)].groupby('ID').ViewDelta.mean()
    used, ctrl = set(), []
    for i in pe[pe.finalist].sort_values('sel_View', ascending=False).index:
        cand = pool[~pool.index.isin(used)].index.intersection(pre.index)
        j = (np.log1p(pre[cand]) - np.log1p(pre[i])).abs().idxmin()
        used.add(j)
        ctrl.append(j)
    ev_groups = {'awarded': F[F.any_award].index, 'unawarded': F[~F.any_award].index, 'matched': pd.Index(ctrl)}
    dd = df[df.Date.between('2026-11-01', dates[-1])]
    ev_dates = sorted(dd.Date.unique())
    ev = {'dates': ev_dates, 'baseFrom': '2026-11-05', 'baseTo': SEL}
    for k, ix in ev_groups.items():
        s = dd[dd.ID.isin(ix)].groupby('Date').ViewDelta.median()
        ev[k] = [None if pd.isna(s.get(d)) else int(round(s.get(d))) for d in ev_dates]
        ev[f'n_{k}'] = len(ix)
    ev['matchedDeletedLater'] = int(n.loc[ctrl].deleted_now.sum())

    def mean_in(k, a, b):
        v = [x for d, x in zip(ev_dates, ev[k]) if a <= d <= b and x is not None]
        return sum(v) / len(v)
    # 발표 뒤 첫 주(11-13~19) ÷ 직전 일주일(11-05~11), 수상 발표 뒤(12-03~) ÷ 본선 심사 기간(11-27~12-02) — 그룹마다 일 조회 중앙값의 평균 비
    ev['change'] = {k: {'final': r(mean_in(k, '2026-11-13', '2026-11-19') / mean_in(k, '2026-11-05', SEL), 2),
                        'award': r(mean_in(k, '2026-12-03', dates[-1]) / mean_in(k, '2026-11-27', '2026-12-02'), 2)} for k in ev_groups}
    out['eventStudy'] = ev

    # 마지막 기록에서 값을 못 받는(삭제 · 비공개) 작품을, 처음 못 받은 날로 본선 발표(11-12)부터 7일씩 묶는다
    gone = n[n.deleted_now]
    since = (pd.to_datetime(gone.deleted_date) - pd.Timestamp('2026-11-12')).dt.days
    last = pd.Timestamp(dates[-1])
    weeks_after = []
    for k in range(0, int(since.max()) // 7 + 1):
        a = pd.Timestamp('2026-11-12') + pd.Timedelta(days=7 * k)
        b = min(a + pd.Timedelta(days=6), last)
        weeks_after.append({'from': str(a.date()), 'to': str(b.date()), 'n': int(((since >= 7 * k) & (since < 7 * k + 7)).sum())})
    out['deletions'] = {
        'total': len(gone), 'finalists': int(gone.finalist.sum()), 'beforeAnnounce': int((since < 0).sum()),
        'nonFinalists': int((~n.finalist).sum()), 'weeks': weeks_after,
    }
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--dump-dir', required=True, help='테이블을 내려받아 둘(또는 받아 둔) 폴더')
    ap.add_argument('--scan', action='store_true', help='DynamoDB 에서 새로 내려받는다(읽기 전용)')
    ap.add_argument('--dry-run', action='store_true', help='JSON 을 쓰지 않고 표준 출력으로')
    args = ap.parse_args()
    fin, tier = labels_from_env()
    if args.scan:
        scan_tables(args.dump_dir)
    nov, df, uploads = build(args.dump_dir, fin, tier)
    text = json.dumps(recap(nov, df, uploads), ensure_ascii=False, indent=1) + '\n'
    if args.dry_run:
        print(text)
    else:
        OUT.parent.mkdir(parents=True, exist_ok=True)
        OUT.write_text(text)
        print(f'wrote {OUT} ({len(text.encode()) // 1024} KB)')


if __name__ == '__main__':
    main()
