import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import PageTitle from '../components/ui/PageTitle';
import { formatInt, formatMan, formatRatio, formatDateDot } from '../utils/format';
import R from '../assets/contest2026Recap.json';

/**
 * 2026 공모전 결산(2026-12-06). 결론을 내리지 않고 통계만 보인다 — 판단은 읽는 사람이 한다(사용자 원칙).
 * 넣는 수치는 수상 결과와 함께 움직였거나, 함께 움직이지 않았다고 볼 근거가 있는 것뿐이고, 관계의 세기는 문장이 아니라
 * 같은 잣대의 숫자(상위 50편 중 본선작 · 예선 조회로 기대한 범위 · 조회 규모를 맞춘 뒤 p)로 보인다.
 * 값은 공모전이 끝나 바뀌지 않으므로 API 대신 정적 집계 JSON 이다 — scripts/build_contest_recap_2026.py 가 만든다
 * (작품 ID · 제목 · 작품별 수상 매핑 없음). DECISIONS 2026-12-06 「2026 공모전 결산」.
 */

const O = R.overview;
const pct = (v: number, d = 1) => formatRatio(v, d);
const PHASES = [
  { from: '2026-10-01', to: '2026-10-29', label: '예선' },
  { from: '2026-10-30', to: '2026-11-11', label: '예선 심사' },
  { from: '2026-11-12', to: '2026-11-26', label: '본선' },
  { from: '2026-11-27', to: '2026-12-02', label: '본선 심사', short: '심사' },
  { from: '2026-12-03', to: R.asOf, label: '발표 후', short: '' },
];
const SCHEDULE: [string, string][] = [
  ['10.01', '개막 · 첫날 최대 5화, 이후 하루 최대 2화'],
  ['10.26', '업로드 제한 해제'],
  ['10.29', '예선 마감(20화 이상)'],
  ['10.30', '일반 랭킹 복귀 · PLUS 신청 시작'],
  ['11.12', '본선 50편 발표'],
  ['11.26', '본선 마감(30화 이상)'],
  ['12.03', '수상 43편 발표'],
];
// 조회를 맞춘 검정을 한 지표. 누적 조회는 맞추는 기준(통제 변수) 자체라 검정하지 않는다(controlledP = null).
const TESTED = R.metrics.flatMap(m => (m.controlledP == null || m.controlledCoef == null ? [] : [{ ...m, controlledP: m.controlledP, controlledCoef: m.controlledCoef }]));
// 여러 지표를 함께 시험했으므로 0.05 / 지표 수보다 작아야 여러 번 본 우연으로 보기 어렵다(본페로니)
const P_STRICT = 0.05 / TESTED.length;

/** 장 하나. cap = 큰 숫자가 무엇인지 한 줄, facts = 덧붙는 사실 [숫자, 설명] 한 줄씩. 방법과 단서는 그림 아래 Foot 으로. */
function Chapter({ title, big, unit, cap, facts, children, id }: { title: string; big: ReactNode; unit?: string; cap: ReactNode; facts?: [ReactNode, ReactNode][]; children: ReactNode; id?: string }) {
  return (
    <section className="recap-ch" id={id} aria-labelledby={id ? `${id}-h` : undefined}>
      <div className="recap-ch__head">
        <h2 id={id ? `${id}-h` : undefined}>{title}</h2>
        <p className="recap-big">{big}{unit ? <small>{unit}</small> : null}</p>
        <p className="recap-cap">{cap}</p>
        {facts?.length ? <ul className="recap-facts">{facts.map(([n, t], i) => <li key={i}><b>{n}</b><span>{t}</span></li>)}</ul> : null}
      </div>
      <div className="recap-ch__body">{children}</div>
    </section>
  );
}

const Foot = ({ children }: { children: ReactNode }) => <p className="recap-foot">{children}</p>;

/** 가로 막대 한 줄. value/max 비율로 채우고, base 가 있으면 그 자리에 눈금(무작위 기대 등). */
function Bar({ label, sub, value, max, text, on, base }: { label: ReactNode; sub?: ReactNode; value: number; max: number; text: ReactNode; on?: boolean; base?: number }) {
  return (
    <li className="rc-bar">
      <span className="rc-bar__label">{label}{sub ? <small>{sub}</small> : null}</span>
      <span className="rc-bar__track" aria-hidden="true">
        <span className={`rc-bar__fill${on ? ' is-on' : ''}`} style={{ width: `${Math.max(value / max * 100, value > 0 ? 0.6 : 0)}%` }} />
        {base != null ? <span className="rc-bar__base" style={{ left: `${base / max * 100}%` }} /> : null}
      </span>
      <span className="rc-bar__value">{text}</span>
    </li>
  );
}

/** 기대 범위(막대) 위에 실제 수(점). 숫자는 오른쪽 글자로도 적어 색 · 모양 없이 읽힌다. */
function RangeRow({ label, sub, actual, expected, lo, hi, max }: { label: ReactNode; sub?: ReactNode; actual: number; expected: number; lo: number; hi: number; max: number }) {
  const x = (v: number) => `${Math.min(v / max, 1) * 100}%`;
  const out = actual < lo || actual > hi;
  return (
    <li className="rc-rr">
      <span className="rc-rr__label">{label}{sub ? <small>{sub}</small> : null}</span>
      <span className="rc-rr__track" aria-hidden="true">
        <span className="rc-rr__range" style={{ left: x(lo), width: `calc(${x(hi)} - ${x(lo)})` }} />
        <span className="rc-rr__exp" style={{ left: x(expected) }} />
        <span className={`rc-rr__dot${out ? ' is-out' : ''}`} style={{ left: x(actual) }} />
      </span>
      <span className="rc-rr__nums">
        <b>{formatInt(actual)}</b>
        <span>기대 {expected} · {lo}~{hi}{out ? <em> 범위 밖</em> : null}</span>
      </span>
    </li>
  );
}

function RangeScale({ max, unit = '편' }: { max: number; unit?: string }) {
  return (
    <li className="rc-rr rc-rr--scale" aria-hidden="true">
      <span />
      <span className="rc-rr__scale"><span>0</span><span>{max}{unit}</span></span>
      <span className="rc-rr__legend"><i className="rc-key-dot" />실제 <i className="rc-key-range" />기대 범위</span>
    </li>
  );
}

function Timeline() {
  const t = R.timeline;
  const n = t.dates.length;
  const gMax = Math.max(...t.viewGain);
  const eMax = Math.max(...t.newEntries);
  const at = (iso: string) => t.dates.indexOf(iso);
  const bounds = PHASES.slice(1).map(p => at(p.from));
  return (
    <figure className="rc-tl">
      <p className="rc-tl__h">참가작 전체의 하루 조회 증가량 <span>최고 {formatMan(gMax)}회</span></p>
      <svg className="rc-tl__svg" viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" role="img"
        aria-label={`날짜별 조회 증가량. 가장 많은 날 ${formatInt(gMax)}회`}>
        {t.viewGain.map((v, i) => <rect key={i} className="rc-tl__bar" x={i + 0.12} width={0.76} y={100 - v / gMax * 100} height={v / gMax * 100} />)}
        {bounds.map(i => <line key={i} className="rc-tl__bound" x1={i} x2={i} y1={0} y2={100} vectorEffect="non-scaling-stroke" />)}
      </svg>
      <p className="rc-tl__h">그날 새로 등록된 작품 <span>첫날 {formatInt(t.newEntries[0])}편</span></p>
      <svg className="rc-tl__svg rc-tl__svg--sm" viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" role="img"
        aria-label={`날짜별 신규 등록 작품 수. 첫날 ${formatInt(t.newEntries[0])}편`}>
        {t.newEntries.map((v, i) => <rect key={i} className="rc-tl__bar" x={i + 0.12} width={0.76} y={100 - Math.sqrt(v / eMax) * 100} height={Math.sqrt(v / eMax) * 100} />)}
        {bounds.map(i => <line key={i} className="rc-tl__bound" x1={i} x2={i} y1={0} y2={100} vectorEffect="non-scaling-stroke" />)}
      </svg>
      <div className="rc-tl__phases" aria-hidden="true">
        {PHASES.map(p => {
          const a = at(p.from), b = at(p.to);
          return <span key={p.label} style={{ left: `${a / n * 100}%`, width: `${(b - a + 1) / n * 100}%` }}><i data-short={'short' in p ? p.short : undefined}>{p.label}</i></span>;
        })}
      </div>
      <dl className="rc-sched">
        {SCHEDULE.map(([d, s]) => <div key={d}><dt>{d}</dt><dd>{s}</dd></div>)}
      </dl>
    </figure>
  );
}

const fmtMetric = (v: number | null, unit: string) => {
  if (v == null) return '–';
  if (unit === 'pct') return pct(v);
  if (unit === 'day') return `${formatInt(Math.round(v * 10) / 10)}일`;
  if (unit === 'rank') return `${formatInt(Math.round(v))}위`;
  if (unit === 'order') return `${formatInt(Math.round(v))}번째`;
  return formatInt(Math.round(v * 10) / 10);
};
const fmtP = (p: number) => (p < 0.001 ? '< 0.001' : p.toFixed(3));
const fmtTop = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

function MetricTable() {
  const rows = [...TESTED].sort((a, b) => a.controlledP - b.controlledP);
  const groups: [string, typeof rows][] = [
    [`p < ${P_STRICT.toFixed(4)} — ${TESTED.length}개를 함께 본 기준으로도 작음`, rows.filter(m => m.controlledP < P_STRICT)],
    ['p < 0.05 — 지표 하나만 볼 때 기준으로는 작음', rows.filter(m => m.controlledP >= P_STRICT && m.controlledP < 0.05)],
    ['p ≥ 0.05', rows.filter(m => m.controlledP >= 0.05)],
  ];
  return (
    <div className="rc-table-wrap">
      <table className="rc-table">
        <thead><tr><th scope="col">지표(예선 마감)</th><th scope="col">본선작</th><th scope="col">나머지</th><th scope="col">조회를 맞춘 뒤 p</th></tr></thead>
        {groups.map(([h, g]) => (
          <tbody key={h}>
            <tr className="rc-table__group"><th scope="rowgroup" colSpan={4}>{h}</th></tr>
            {g.map(m => (
              <tr key={m.key}>
                <th scope="row">{m.label}</th>
                <td>{fmtMetric(m.finMedian, m.unit)}</td>
                <td>{fmtMetric(m.restMedian, m.unit)}</td>
                <td><b>{fmtP(m.controlledP)}</b>{m.controlledP < 0.05 ? <small>{m.controlledCoef > 0 === !m.lowerIsBetter ? '높을수록 본선작 많음' : '낮을수록 본선작 많음'}</small> : null}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function EventChart() {
  const e = R.eventStudy;
  const n = e.dates.length;
  const base = (k: 'awarded' | 'unawarded' | 'matched') => {
    const v = e.dates.map((d, i) => (d >= e.baseFrom && d <= e.baseTo ? e[k][i] : null)).filter((x): x is number => x != null);
    return v.reduce((a, b) => a + b, 0) / v.length;
  };
  const S = ([['awarded', '수상 본선작', e.n_awarded], ['unawarded', '무수상 본선작', e.n_unawarded], ['matched', '발표 직전 조회가 비슷했던 본선 밖 작품', e.n_matched]] as const)
    .map(([k, name, cnt]) => { const b = base(k); return { k, name, cnt, v: e[k].map(x => (x == null ? null : x / b * 100)) }; });
  const yMax = Math.ceil(Math.max(...S.flatMap(s => s.v.filter((x): x is number => x != null))) / 100) * 100;
  const y = (v: number) => 100 - v / yMax * 100;
  const x = (i: number) => i / (n - 1) * 100;
  const path = (v: (number | null)[]) => v.map((p, i) => (p == null ? '' : `${i && v[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(2)} ${y(p).toFixed(2)}`)).join('');
  const marks = [['2026-11-12', '본선 발표'], ['2026-12-03', '수상 발표']].map(([d, l]) => ({ i: e.dates.indexOf(d), l }));
  const ticks = ['2026-11-01', '2026-11-12', '2026-11-26', '2026-12-03'];
  return (
    <figure className="rc-ev">
      <ul className="rc-ev__legend">
        {S.map(s => <li key={s.k}><i className={`rc-ev__key rc-ev__key--${s.k}`} />{s.name} <span>{s.cnt}편</span></li>)}
      </ul>
      <div className="rc-ev__plot">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img"
          aria-label={`11월 1일부터 ${Number(e.dates[n - 1].slice(5, 7))}월 ${Number(e.dates[n - 1].slice(8))}일까지 세 그룹의 하루 조회 중앙값. 11월 5~11일 평균을 100으로 둔 지수`}>
          {[100, ...Array.from({ length: yMax / 100 }, (_, i) => (i + 1) * 100)].filter((g, i, a) => a.indexOf(g) === i).map(g =>
            <line key={g} className={g === 100 ? 'rc-ev__base' : 'rc-ev__grid'} x1={0} x2={100} y1={y(g)} y2={y(g)} vectorEffect="non-scaling-stroke" />)}
          {marks.map(m => <line key={m.l} className="rc-ev__mark" x1={x(m.i)} x2={x(m.i)} y1={0} y2={100} vectorEffect="non-scaling-stroke" />)}
          {S.map(s => <path key={s.k} className={`rc-ev__line rc-ev__line--${s.k}`} d={path(s.v)} vectorEffect="non-scaling-stroke" />)}
        </svg>
        {/* 오른쪽 끝 가까운 표시는 선 왼쪽에 붙여 좁은 화면에서 넘치지 않게 */}
        {marks.map(m => <span key={m.l} className={`rc-ev__marklabel${x(m.i) > 70 ? ' is-end' : ''}`} style={{ left: `${x(m.i)}%` }}>{m.l}</span>)}
        <span className="rc-ev__ylabel" style={{ top: `${y(100)}%` }}>100</span>
        <span className="rc-ev__ylabel" style={{ top: `${y(yMax)}%` }}>{yMax}</span>
      </div>
      <div className="rc-ev__x" aria-hidden="true">
        {ticks.map(d => <span key={d} style={{ left: `${x(e.dates.indexOf(d))}%` }}>{formatDateDot(d).slice(5)}</span>)}
      </div>
      <div className="rc-table-wrap">
        <table className="rc-table rc-table--ev">
          <thead><tr><th scope="col">그룹</th><th scope="col">본선 발표 뒤 첫 주</th><th scope="col">수상 발표 뒤</th></tr></thead>
          <tbody>
            {S.map(s => (
              <tr key={s.k}>
                <th scope="row">{s.name}</th>
                <td>×{e.change[s.k].final.toFixed(2)}</td>
                <td>×{e.change[s.k].award.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

const TIER_CLASS: Record<string, string> = { 대상: 'top', 최우수상: 'top', 우수상: 'top', 특별상: 'special', 성인상: 'adult', 무수상: 'none' };

function Strip() {
  return (
    <figure className="rc-strip">
      <ol className="rc-strip__dots" aria-label="본선 마감 누적 조회 순으로 늘어놓은 본선작 50편의 수상 결과">
        {R.strip.map((s, i) => (
          <li key={i} className={`rc-strip__dot rc-strip__dot--${TIER_CLASS[s.tier]}`} title={`${i + 1}위 · ${s.tier} · 누적 조회 ${formatInt(s.v)}`}>
            <span className="visually-hidden">{i + 1}위 {s.tier}</span>
          </li>
        ))}
      </ol>
      <div className="rc-strip__axis" aria-hidden="true"><span>누적 조회 1위</span><span>50위</span></div>
      <ul className="rc-strip__legend">
        <li><i className="rc-strip__dot rc-strip__dot--top" />대상 · 최우수상 · 우수상</li>
        <li><i className="rc-strip__dot rc-strip__dot--special" />특별상</li>
        <li><i className="rc-strip__dot rc-strip__dot--adult" />성인상</li>
        <li><i className="rc-strip__dot rc-strip__dot--none" />무수상</li>
      </ul>
    </figure>
  );
}

export default function ContestRecapPage() {
  const g = R.groups;
  const top = R.metrics.find(m => m.key === 'pre_View')!;
  const metricsByTop = [...R.metrics].sort((a, b) => b.top50 - a.top50);
  const fav = TESTED.find(m => m.key === 'pre_fav_per_view')!;
  const strict = TESTED.filter(m => m.controlledP < P_STRICT);
  const mainTags = R.tags.filter(t => t.eligible >= 60);
  const smallTags = R.tags.filter(t => t.eligible < 60);
  const tagMax = Math.max(...R.tags.map(t => Math.max(t.hi, t.finalists)));
  const tagOut = R.tags.filter(t => t.finalists < t.lo || t.finalists > t.hi).length;
  const tagRow = (t: (typeof R.tags)[number]) => (
    <RangeRow key={t.tag} label={t.tag} max={tagMax} actual={t.finalists} expected={t.expected} lo={t.lo} hi={t.hi}
      sub={<>참가작 {pct(t.shareEntries, 0)} → 본선작 {pct(t.shareFinalists, 0)} · 예선 조회 중앙값 {formatInt(t.medianView)}</>} />
  );
  const weekMax = Math.max(...R.weeks.map(w => Math.max(w.hi, w.finalists)));
  const dl = R.deletions;
  const ev = R.eventStudy.change;
  const restCram = O.eligible - R.cram.n;

  return (
    <div className="page-shell recap-page">
      <Link to="/contests/2026" className="detail-back">‹ 우주최강 공모전 2026</Link>
      <PageTitle title="우주최강 공모전 2026 결산"
        meta={`${formatDateDot(R.timeline.dates[0])} ~ ${formatDateDot(R.asOf)} 매일 자정 기록`} />

      <section className="recap-hero" aria-label="규모">
        <p className="recap-hero__line">
          <b>{R.days}</b>일 동안 <b>{formatInt(O.entries)}</b>편이 참가했고, <b>{formatInt(O.authors)}</b>명이 썼고, <b>{formatInt(O.episodes)}</b>화가 올라왔습니다.
        </p>
      </section>

      <Chapter id="funnel" title="참가에서 수상까지" big={formatInt(O.finalists)} unit="편"
        cap={<>예선 자격작 {formatInt(O.eligible)}편 중 본선에 오른 작품</>}
        facts={[[pct(O.finViewFinalistShare), <>본선 마감일 누적 조회 {formatMan(O.finViewTotal)}회 중 50편의 비중</>]]}>
        <ul className="rc-bars rc-bars--funnel">
          <Bar label="참가" value={O.entries} max={O.entries} text={`${formatInt(O.entries)}편`} />
          <Bar label="예선 자격(20화)" sub={pct(O.eligible / O.entries)} value={O.eligible} max={O.entries} text={`${formatInt(O.eligible)}편`} />
          <Bar label="본선" sub={`자격작의 ${pct(O.finalists / O.eligible)}`} value={O.finalists} max={O.entries} text={`${O.finalists}편`} on />
          <Bar label="수상" sub={`본선작 ${O.finalistsAwarded} + 본선 밖 성인상 ${O.awarded - O.finalistsAwarded}`} value={O.awarded} max={O.entries} text={`${O.awarded}편`} on />
        </ul>
        <div className="rc-share" role="img" aria-label={`본선 마감 누적 조회 중 본선 50편 ${pct(O.finViewFinalistShare)}`}>
          <span className="rc-share__on" style={{ width: `${O.finViewFinalistShare * 100}%` }}><i>본선 50편 {pct(O.finViewFinalistShare)}</i></span>
          <span className="rc-share__rest"><i>나머지 {formatInt(O.finAlive - O.finalists)}편</i></span>
        </div>
        <Foot>예선 자격 = 10/29 기록 기준 20화 이상. 조회 비중은 11/26 기록이 있는 {formatInt(O.finAlive)}편의 누적 조회 합({formatInt(O.finViewTotal)}회) 기준입니다.</Foot>
      </Chapter>

      <Chapter id="schedule" title={`${R.days}일의 일정`} big={formatInt(R.days)} unit="일"
        cap="개막부터 수상 발표 뒤까지 기록한 기간">
        <Timeline />
        <Foot>막대 하나가 하루치(다음 날 자정에 수집한 값)입니다. 신규 등록 막대는 첫날 값이 커서 높이를 제곱근으로 줄였습니다.</Foot>
      </Chapter>

      <Chapter id="when" title="언제 등록했나" big={R.weeks[0].finalists} unit="편"
        cap="개막일(10/01)에 등록한 본선작"
        facts={[[pct(R.weeks[0].entries / O.entries, 0), '참가작 중 개막일 등록작']]}>
        <ul className="rc-rrs">
          <RangeScale max={weekMax} />
          {R.weeks.map(w => (
            <RangeRow key={w.label} label={`${w.label} 등록`} max={weekMax} actual={w.finalists} expected={w.expected} lo={w.lo} hi={w.hi}
              sub={<>참가 {formatInt(w.entries)} · 자격 {formatInt(w.eligible)} · 본상 {w.topAwards}</>} />
          ))}
        </ul>
        <Foot>
          점 = 실제 본선작 수. 막대 = 기대 범위: 예선 조회만으로 작품마다 본선 진출 확률을 정해 5,000번 뽑아 구한 95% 범위입니다. 범위 안이면 조회 규모만으로도 나오는 수입니다.
          본상 = 대상, 최우수상, 우수상(13편). 등록일은 처음 값이 기록된 날입니다.
        </Foot>
      </Chapter>

      <Chapter id="cram" title="마지막 나흘에 채운 20화" big={formatInt(R.cram.n)} unit="편"
        cap="연재 제한이 풀린 10/26~29에 20화를 채운 작품"
        facts={[[`${R.cram.finalists}편`, '그중 본선작']]}>
        <div className="rc-table-wrap">
          <table className="rc-table">
            <thead><tr><th scope="col">예선 자격작</th><th scope="col">작품</th><th scope="col">예선 조회 중앙값</th><th scope="col">본선</th><th scope="col">기대 범위</th></tr></thead>
            <tbody>
              <tr><th scope="row">나흘에 채운 작품</th><td>{formatInt(R.cram.n)}</td><td>{formatInt(R.cram.medianView)}</td><td><b>{R.cram.finalists}</b></td><td>{R.cram.lo}~{R.cram.hi}</td></tr>
              <tr><th scope="row">나머지</th><td>{formatInt(restCram)}</td><td>{formatInt(R.cram.restMedianView)}</td><td><b>{O.finalists - R.cram.finalists}</b></td><td>–</td></tr>
            </tbody>
          </table>
        </div>
        <Foot>
          10/25까지 20화 미만이었다가 10/26~29에 10화 이상 올린 예선 자격작입니다. 기대 범위는 이 {formatInt(R.cram.n)}편의 예선 조회로 계산했습니다(기댓값 {R.cram.expected}편).
          올린 날짜는 회차 목록 기준입니다.
        </Foot>
      </Chapter>

      <Chapter id="top50" title="지표별 상위 50편" big={fmtTop(top.top50)} unit={`/ 50편`}
        cap="예선 누적 조회 상위 50편 중 본선작"
        facts={[[`${top.random}편`, '무작위로 50편을 뽑았을 때의 평균']]}>
        <ul className="rc-bars">
          {metricsByTop.map(m => (
            <Bar key={m.key} label={m.label} sub={m.n !== O.eligible ? `${formatInt(m.n)}편 중` : undefined}
              value={m.top50} max={50} base={m.random} text={fmtTop(m.top50)} />
          ))}
        </ul>
        <Foot>
          막대 = 각 지표 상위 50편 중 본선작, 눈금 = 무작위 평균. 지표는 모두 예선 자격작의 10/29 값이고, 순위, 공백, 등록 순서는 낮을수록 상위입니다.
          동점이 많으면 경계 동점작을 무작위로 골라 기댓값을 구했습니다. 잔류율은 초반 30화 이상인 작품만 셉니다.
          비율 지표의 상위 50편은 대부분 조회가 아주 적은 작품입니다.
        </Foot>
      </Chapter>

      <Chapter id="controlled" title="조회 규모를 맞추면" big={strict.length} unit={`/ ${TESTED.length}개`}
        cap="조회를 맞춘 뒤에도 차이가 남은 지표"
        facts={strict.map(m => [`p ${m.controlledP < 0.001 ? '< 0.001' : `= ${m.controlledP.toFixed(3)}`}`, m.label] as [string, string])}>
        <MetricTable />
        <Foot>
          p = 예선 조회가 같을 때 그 차이가 우연으로 나올 확률입니다. 작을수록 조회와 따로 움직인 차이입니다.{' '}
          {TESTED.length}개를 한꺼번에 보면 관계가 없어도 p &lt; 0.05가 평균 {(0.05 * TESTED.length).toFixed(2)}개 나와서, 0.05를 {TESTED.length}로 나눈 {P_STRICT.toFixed(4)}를 함께 적었습니다.
          본선작과 나머지 열은 중앙값입니다. 모형은 본선 여부 ~ log(1 + 예선 조회) + 표준화한 지표(로지스틱 회귀)이고, 누적 조회는 맞추는 기준이라 뺐습니다.
        </Foot>
      </Chapter>

      <Chapter id="ratio" title="거꾸로 보이는 비율" big={pct(fav.finMedian ?? 0)} unit={`본선작 · 나머지 ${pct(fav.restMedian ?? 0)}`}
        cap="본선작의 선호/조회 중앙값"
        facts={[
          [`p = ${fav.controlledP.toFixed(3)}`, '조회를 맞추면 뒤집혀 높을수록 본선작이 많음'],
          [`${R.ratio.bins[4].finalists}편`, `본선작 ${fav.nFinalists}편 중 조회 최상위 구간에 속한 작품`],
        ]}>
        <ul className="rc-bars">
          {R.ratio.bins.map(b => (
            <Bar key={b.viewMin} label={`조회 ${formatMan(b.viewMin)}~${formatMan(b.viewMax)}`} sub={`본선 ${b.finalists}편`}
              value={b.favPerView} max={R.ratio.bins[0].favPerView} text={pct(b.favPerView)} />
          ))}
        </ul>
        <Foot>
          예선 자격작을 예선 조회 순으로 5등분한 구간별 중앙값입니다. 선호는 한 사람이 한 번 누르지만 조회는 정주행과 다회독으로 계속 늘어,
          조회가 10배일 때 선호는 약 {(10 ** R.ratio.favElasticity).toFixed(1)}배입니다(선호 ∝ 조회^{R.ratio.favElasticity}, 알림은 ^{R.ratio.alrElasticity}).
        </Foot>
      </Chapter>

      <Chapter id="tags" title="태그" big={tagOut} unit={`/ ${R.tags.length}개`}
        cap="본선작 수가 기대 범위를 벗어난 태그">
        <ul className="rc-rrs">
          <RangeScale max={tagMax} />
          {mainTags.map(tagRow)}
        </ul>
        <details className="rc-more">
          <summary>자격작 30~59편인 태그 {smallTags.length}개 더 보기</summary>
          <ul className="rc-rrs">{smallTags.map(tagRow)}</ul>
        </details>
        <Foot>
          자격작 30편 이상에 달린 태그 {R.tags.length}개입니다. 참가작 → 본선작은 그 태그가 달린 작품의 비율이고, 한 작품에 태그가 여럿이라 합이 100%를 넘습니다.
          태그는 마지막 기록 기준입니다.
        </Foot>
      </Chapter>

      <Chapter id="veteran" title="기성 작가와 신인" big={pct(g.veteran.shareFinalists, 0)} unit={`본선작 · 참가작 ${pct(g.veteran.shareEntries, 0)}`}
        cap="본선작 중 기성 작가의 작품 비율"
        facts={[
          [`${g.veteran.finalistsAwarded}편`, `기성 본선작 ${g.veteran.finalists}편 중 수상(${pct(g.veteran.awardRateInFinal, 0)})`],
          [`${g.rookie.finalistsAwarded}편`, `신인 본선작 ${g.rookie.finalists}편 중 수상(${pct(g.rookie.awardRateInFinal, 0)})`],
        ]}>
        <ul className="rc-rrs">
          <RangeScale max={50} />
          <RangeRow label="기성" sub={`자격 ${formatInt(g.veteran.eligible)}편`} actual={g.veteran.finalists} expected={g.veteran.expected} lo={g.veteran.lo} hi={g.veteran.hi} max={50} />
          <RangeRow label="신인" sub={`자격 ${formatInt(g.rookie.eligible)}편`} actual={g.rookie.finalists} expected={g.rookie.expected} lo={g.rookie.lo} hi={g.rookie.hi} max={50} />
        </ul>
        <Foot>기성 작가 = 공모전 전에 다른 작품을 낸 작가. 신인 본선작이 {g.rookie.finalists}편뿐이라 수상 비율 차이는 우연으로도 나올 만한 크기입니다.</Foot>
      </Chapter>

      <Chapter id="adult" title="성인작" big={g.adult.finalists} unit="편"
        cap={<>예선 자격 성인작 {formatInt(g.adult.eligible)}편 중 본선작</>}
        facts={[
          [pct(g.adult.shareEntries, 0), '참가작 중 성인작'],
          [`${g.adult.adultAwardsFinalists}편`, `성인상 ${g.adult.adultAwards}편 중 본선작(나머지 ${g.adult.adultAwards - g.adult.adultAwardsFinalists}편은 본선 밖)`],
        ]}>
        <ul className="rc-rrs">
          <RangeScale max={50} />
          <RangeRow label="성인작" sub={`본선 비율 ${pct(g.adult.rate)}`} actual={g.adult.finalists} expected={g.adult.expected} lo={g.adult.lo} hi={g.adult.hi} max={50} />
          <RangeRow label="성인작 외" sub={`본선 비율 ${pct(g.nonAdult.rate)}`} actual={g.nonAdult.finalists} expected={g.nonAdult.expected} lo={g.nonAdult.lo} hi={g.nonAdult.hi} max={50} />
        </ul>
        <Foot>성인작은 로그인해야 목록에 보여 노출 경로가 다릅니다.</Foot>
      </Chapter>

      <Chapter id="final" title="본선 안에서" big={7} unit="편"
        cap="본선 누적 조회 1~7위가 모두 대상, 최우수상, 우수상"
        facts={[['8위', '여기부터 수상 등급이 섞임']]}>
        <Strip />
        <div className="rc-table-wrap">
          <table className="rc-table rc-table--tiers">
            <thead><tr><th scope="col">수상 등급</th><th scope="col">누적 조회</th><th scope="col">본선 기간 증가</th><th scope="col">선호</th><th scope="col">알림</th><th scope="col">최신 잔류</th></tr></thead>
            <tbody>
              {R.tiers.map(t => (
                <tr key={t.tier}>
                  <th scope="row">{t.tier}{t.tier === '성인상' ? '(본선)' : ''} <small>{t.n}편</small></th>
                  <td>{formatMan(t.finView)}</td><td>{formatMan(t.finalGain)}</td><td>{formatMan(t.fav)}</td><td>{formatInt(t.alr)}</td><td>{pct(t.recentRet, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Foot>표는 본선 마감(11/26) 기준 중앙값입니다. 본선 기간 증가 = 11/12~26 조회 증가량 합. 11/12 이후 수치에는 본선 노출(공모전 목록, 배지) 영향이 섞여 있습니다.</Foot>
      </Chapter>

      <Chapter id="announce" title="발표 전후의 조회" big={`×${ev.unawarded.award.toFixed(2)}`}
        cap="수상 발표 뒤 무수상 본선작의 하루 조회(본선 심사 기간 대비)"
        facts={[[`×${ev.awarded.award.toFixed(2)}`, '같은 기간 수상 본선작']]}>
        <EventChart />
        <Foot>
          선은 그룹별 하루 조회 중앙값이고, 본선 발표 직전 일주일(11/05~11) 평균이 100입니다. 비교 그룹은 11/11에 PLUS로 전환해 본선 마감까지 남은 본선 밖 작품 중에서,
          본선작마다 발표 직전 하루 조회가 가장 가까운 한 편씩 겹치지 않게 골랐습니다. 최상위 본선작은 짝이 없어 이 비교는 중상위권에 가깝습니다.
        </Foot>
      </Chapter>

      <Chapter id="gone" title="본선 발표 뒤 사라진 작품" big={formatInt(dl.total)} unit="편"
        cap={<>본선 밖 {formatInt(dl.nonFinalists)}편 중 {formatDateDot(R.asOf).slice(5)} 기록에서 사라진 작품</>}
        facts={[[`${dl.finalists}편`, '사라진 본선작']]}>
        <ul className="rc-bars">
          {dl.beforeAnnounce > 0 ? <Bar label="본선 발표 전" value={dl.beforeAnnounce} max={Math.max(...dl.weeks.map(w => w.n))} text={`${dl.beforeAnnounce}편`} /> : null}
          {dl.weeks.map(w => (
            <Bar key={w.from} label={`${formatDateDot(w.from).slice(5)} ~ ${formatDateDot(w.to).slice(5)}`} sub={w.from === '2026-11-12' ? '발표 주' : undefined}
              value={w.n} max={Math.max(...dl.weeks.map(x => x.n))} text={`${formatInt(w.n)}편`} />
          ))}
        </ul>
        <Foot>삭제나 비공개로 수집되지 않은 작품을 처음 빠진 날 기준으로 묶었습니다. 11/12부터 7일씩이고 마지막 칸은 {formatDateDot(R.asOf).slice(5)}까지입니다.</Foot>
      </Chapter>

      <section className="recap-ch recap-ch--plain" aria-labelledby="limits-h">
        <div className="recap-ch__head"><h2 id="limits-h">이 숫자로 알 수 없는 것</h2></div>
        <div className="recap-ch__body">
          <ul className="recap-limits">
            <li>본문, 심사 점수, 댓글, 결제, 후원 기록은 없습니다.</li>
            <li>공식 심사 기준(캐릭터, 발전성, 대중성, 독창성, 확장성, 성실성)은 대부분 숫자로 잡히지 않습니다.</li>
            <li>조회, 추천, 선호, 알림은 작품 페이지에 보이는 누적 수이지 사람 수가 아닙니다.</li>
            <li>같이 움직였다고 원인은 아닙니다. 조회가 많아서 뽑혔는지, 뽑힐 만한 작품이라 조회가 많았는지는 가릴 수 없습니다.</li>
            <li>11/12 본선 발표 뒤로는 본선작에 공모전 노출이 더해지고, 본선 밖 작품은 많이 지워졌습니다. 그 뒤의 비교는 이 점을 감안해야 합니다.</li>
          </ul>
          <p className="recap-foot">수집 방법과 빠진 날은 <Link to="/data-collection-info">수집 및 랭킹 기준</Link>에 있습니다.</p>
        </div>
      </section>
    </div>
  );
}
