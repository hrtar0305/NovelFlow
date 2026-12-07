import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import InlineNums, { type InlineNum } from '../../components/ui/InlineNums';
import { formatDateDot, formatInt } from '../../utils/format';
import type { AnalysisReport, ReportWork, ReportLeaver, DiagnoseWork } from './types';
import { bandTypicals, conclusionLines, median, paceBuckets, quantile, TYPICAL_KEYS, type TypicalKey } from './summary';

/**
 * 분석 리포트(2026-09-30 개편 → 2026-12-06 재구성). 페이지가 답하는 물음은 둘 — "이 기간 랭킹판에 무슨 일이 있었나"와
 * "상위권 작품은 어떻게 연재하나". 맨 위 결론 줄 → 연재 속도와 순위 → 순위대별 전형(작품 견주기) → 들어온 · 빠진 작품 →
 * 덜 알려졌지만 추천이 많은 작품. '함께 쓰이는 태그'는 태그 페이지로 옮겼다(마지막 날 목록 하나라 기간과 무관했다).
 * 그림은 분포 · 관계만 그린다 — 옆 숫자를 다시 그린 막대는 여전히 두지 않는다(2026-09-30 결정의 이유는 그쪽에만 해당).
 * 섹션마다 h2 + 한 줄 수치 + 본문 + 끝에 용어 풀이.
 */

const pct = (v: number | null | undefined, digits = 0) => (v != null ? `${(v * 100).toFixed(digits)}%` : '–');
const rankText = (v: number | null | undefined) => (v != null ? `${formatInt(Math.round(v))}위` : '–');

/** defs = 섹션 끝 용어 풀이 [이름, 설명]. '{이름} = {설명}. …'을 한 문단에 이어 쓰던 것을 이름 | 설명 한 줄씩으로(2026-12-06 사용자 —
 *  등호 구조가 보기 싫고, 세로로 쌓으면 구분점도 필요 없다). 설명은 등호 없이 읽히는 말로 쓴다. */
const Section = ({ id, title, note, nums, defs, children }: { id: string; title: string; note?: string; nums?: InlineNum[]; defs?: [string, ReactNode][]; children: ReactNode }) => (
  <section className="an-sec" id={id}>
    <h2>{title}{note ? <span className="an-h3-note">{note}</span> : null}</h2>
    {nums ? <InlineNums items={nums} /> : null}
    {children}
    {defs ? <dl className="an-defs">{defs.map(([t, d]) => [<dt key={`${t}-t`}>{t}</dt>, <dd key={`${t}-d`}>{d}</dd>])}</dl> : null}
  </section>
);

const Work = ({ id, title, author }: { id: string; title: string | null; author: string | null }) => (
  <span className="an-work">
    <Link to={`/novels/${id}`} className="an-work__title">{title || '(제목 없음)'}</Link>
    {author ? <span className="an-work__author">{author}</span> : null}
  </span>
);

/** 표. 몇십 줄이라 가상화가 필요 없다. 좁은 화면에서는 행마다 제목 한 줄 + 이름표 붙은 수치로 접는다(`data-label` — 가로로 밀면
 *  이 섹션의 핵심 수치(잔류율·주당)가 화면 밖에 있었다). */
const Table = ({ head, rows, num = [] }: { head: ReactNode[]; rows: { key: string; cells: ReactNode[] }[]; /** 오른쪽 정렬할 숫자 열 */ num?: number[] }) => {
  const cls = (i: number) => (num.includes(i) ? 'an-num' : undefined);
  return (
    <div className="an-table-wrap">
      <table className="an-table">
        <thead><tr>{head.map((h, i) => <th key={i} scope="col" className={cls(i)}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(r => <tr key={r.key}>{r.cells.map((c, i) => <td key={i} className={cls(i)} data-label={typeof head[i] === 'string' ? head[i] : undefined}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
};

const Empty = ({ children }: { children: ReactNode }) => <p className="empty-line">{children}</p>;

// ── 새로 들어온 작품과 빠진 작품 ─────────────────────────────────────────────

/** 들어온 = 지금 있고 첫날 없던 작품, 빠진 = 첫날 있고 지금 없는 작품 — 같은 기준이라 두 수가 견줄 만하다(2026-10-07).
 *  어떤 태그가 뜨고 식었는지는 여기서 세지 않는다 — 작품 수 배수로 세던 '많이 달린 태그'가 인기 점수로 재는 태그 트렌드와
 *  반대로 말해 그쪽으로 넘겼다. */
/** 목록이 잘렸으면 그 사실을 적는다 — '들어온 작품 99편'인데 15편만 보였다(2026-12-06). */
const shownNote = (shown: number, total: number, order: string) => (shown < total ? `${order} 상위 ${formatInt(shown)}편` : order);

export const FlowSection = ({ report }: { report: AnalysisReport }) => {
  const { entrants, leavers, totals, entrants_basis: b } = report;
  const list = (items: ReactNode[]) => <ol className="an-list">{items}</ol>;
  return (
    <Section id="an-flow" title="새로 들어온 작품과 빠진 작품"
      nums={[
        ...(report.turnover?.rate != null ? [{
          label: '교체율',
          value: `${pct(report.turnover.rate)}${report.turnover.prev != null ? ` (직전 ${report.days_requested}일 ${pct(report.turnover.prev)})` : ''}`,
        }] : []),
        { label: '들어온 작품', value: `${formatInt(totals.entrants)}편` },
        { label: '그중 처음 진입', value: `${formatInt(totals.first_entrants)}편` },
        { label: '빠진 작품', value: `${formatInt(totals.leavers)}편` },
        { label: '마지막 날 목록', value: `${formatInt(totals.end_works)}편` },
      ]}
      defs={[
        ['교체율', '마지막 날 목록 가운데 첫날 목록에 없던 작품의 비율. 기간이 길수록 커지므로 직전 같은 길이 기간과 견줌'],
        ['들어온 작품', '마지막 날 목록에 있고 첫날에는 없던 작품'],
        ['빠진 작품', '첫날 목록에 있고 마지막 날에는 없는 작품'],
        ['처음 진입', `수집 시작(${formatDateDot(b.first_collected)}) 뒤 처음 목록에 든 작품`],
      ]}>
      <div className="an-split">
        <div>
          <h3>새로 들어온 작품 <span className="an-h3-note">{shownNote(entrants.length, totals.entrants, '현재 순위순')}</span></h3>
          {entrants.length === 0 ? <Empty>이 기간에 새로 들어온 작품이 없습니다.</Empty> : list(entrants.map((n: ReportWork) => (
            <li key={n.id}>
              <span className="an-list__rank">{rankText(n.rank)}</span>
              <Work id={n.id} title={n.title} author={n.author} />
              <span className="an-list__meta">{n.first ? '처음 진입 · ' : ''}최고 {rankText(n.best_rank)} · {formatInt(n.eps)}화{n.added_eps ? ` (+${n.added_eps})` : ''}</span>
            </li>
          )))}
        </div>
        <div>
          <h3>빠진 작품 <span className="an-h3-note">{shownNote(leavers.length, totals.leavers, '첫날 순위순')}</span></h3>
          {leavers.length === 0 ? <Empty>이 기간에 빠진 작품이 없습니다.</Empty> : list(leavers.map((n: ReportLeaver) => (
            <li key={n.id}>
              <span className="an-list__rank">{rankText(n.rank_at_start)}</span>
              <Work id={n.id} title={n.title} author={n.author} />
              <span className="an-list__meta">최고 {rankText(n.best_rank)} · {formatInt(n.eps)}화{n.added_eps > 0 ? ` (+${n.added_eps})` : ''} · {formatDateDot(n.last_seen).slice(5)}까지</span>
            </li>
          )))}
        </div>
      </div>
    </Section>
  );
};

// ── 맨 위 결론 줄 ───────────────────────────────────────────────────────────

/** 결론 2~3줄. 규칙으로 만든다(`summary.conclusionLines`) — 비어 있던 요약 자리(생성 경로 없는 AI 요약)를 대신한다. */
export const SummaryLines = ({ report }: { report: AnalysisReport }) => {
  const lines = conclusionLines(report);
  if (lines.length === 0) return null;
  return (
    <ul className="an-lines" aria-label="이 기간 요약">
      {lines.map(l => <li key={l.key}>{l.text}{l.link ? <> <Link to={l.link.to}>{l.link.label}</Link></> : null}</li>)}
    </ul>
  );
};

// ── 연재 속도와 순위 ─────────────────────────────────────────────────────────

/** 점 그림 한 줄: 막대 = 가운데 절반(25~75%), 점 = 중앙값. 가로축은 순위(왼쪽이 상위). */
const RangeRow = ({ label, sub, lo, hi, mid, dot, max, value, valueSub }: {
  label: ReactNode; sub?: ReactNode; lo: number; hi: number; mid?: number; dot?: number; max: number; value: ReactNode; valueSub?: ReactNode;
}) => {
  const x = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  return (
    <li className="an-rr">
      <span className="an-rr__label">{label}{sub ? <small>{sub}</small> : null}</span>
      <span className="an-rr__track" aria-hidden="true">
        <span className="an-rr__range" style={{ left: x(lo), width: `calc(${x(hi)} - ${x(lo)})` }} />
        {mid != null ? <span className="an-rr__mid" style={{ left: x(mid) }} /> : null}
        {dot != null ? <span className="an-rr__dot" style={{ left: x(dot) }} /> : null}
      </span>
      <span className="an-rr__nums"><b>{value}</b>{valueSub ? <small>{valueSub}</small> : null}</span>
    </li>
  );
};

export const PaceSection = ({ report }: { report: AnalysisReport }) => {
  const p = report.pace;
  const f = (v: number | null) => (v != null ? `${v.toFixed(1)}화` : '–');
  const buckets = useMemo(() => paceBuckets(report.diagnose.works), [report]);
  // 축 끝 = 100 단위로 올린 가장 낮은 순위 — 377편 목록이면 400위.
  const max = Math.max(100, Math.ceil(Math.max(...report.diagnose.works.map(w => w.avg_rank), 1) / 100) * 100);
  return (
    <Section id="an-pace" title="연재 속도와 순위"
      nums={[
        { label: '회차 수 늘어난 작품', value: `${formatInt(p.growing)}편` },
        { label: '그대로', value: `${formatInt(p.flat)}편` },
      ]}
      defs={[
        ['주당 회차 수 증가', '마지막 날 회차 수에서 첫날 회차 수를 뺀 값을 관측 일수로 나눠 7을 곱한 값(반올림해 구간을 나눔). 실제로 올린 날이 아니라 회차 수의 차이'],
        ['점과 막대', '구간에 든 작품들의 기간 평균 순위 — 점은 중앙값, 막대는 가운데 절반(25~75%)'],
        ['늘지 않음', '회차 수가 그대로이거나 준 작품(완결 · 휴재 · 회차 삭제를 구분하지 않음)'],
      ]}>
      {buckets.length === 0 ? <Empty>구간을 나눌 만큼 작품이 없습니다.</Empty> : (
        <>
          <p className="an-lede">주당 회차 수 증가 구간별 순위. 함께 나타나는 경향이며 원인은 아닙니다.</p>
          <ul className="an-rrs">
            <li className="an-rr an-rr--scale" aria-hidden="true">
              <span />
              <span className="an-rr__scale"><span>1위</span><span>{max / 2}위</span><span>{max}위</span></span>
              <span />
            </li>
            {buckets.map(b => (
              <RangeRow key={b.label} label={b.label} sub={`${formatInt(b.count)}편`}
                lo={b.lo} hi={b.hi} dot={b.median} max={max}
                value={rankText(b.median)} valueSub={`${formatInt(Math.round(b.lo))}~${rankText(b.hi)}`} />
            ))}
          </ul>
        </>
      )}
      {p.top.length > 0 ? (
        <details className="an-more">
          <summary>회차 수가 가장 많이 는 작품 {formatInt(p.top.length)}편</summary>
          <Table head={['현재 순위', '제목', '회차 수 증가', '주당', '전체 회차']} num={[2, 3, 4]}
            rows={p.top.map(n => ({
              key: n.id,
              cells: [rankText(n.rank), <Work key="w" id={n.id} title={n.title} author={n.author} />, `+${formatInt(n.added_eps)}`, f(n.per_week), `${formatInt(n.eps)}화`],
            }))} />
        </details>
      ) : null}
    </Section>
  );
};

// ── 덜 알려졌지만 추천이 많은 작품 ─────────────────────────────────────────

/** 100위 밖에서 기간 추천비가 높은 작품. 100위 안 목록은 뺐다 — 위에서 이미 보이는 작품이고, 제목이 '덜 알려진'을 약속한다(2026-12-06). */
export const RatioSection = ({ report }: { report: AnalysisReport }) => {
  const r = report.period_ratio;
  const med = useMemo(() => median(report.diagnose.works.flatMap(w => (w.period_ratio != null ? [w.period_ratio] : []))), [report]);
  return (
    <Section id="an-ratio" title="덜 알려졌지만 추천이 많은 작품" note="현재 100위 밖"
      nums={[
        { label: '비교 대상', value: `${formatInt(r.counted)}편` },
        ...(med != null ? [{ label: '기간 추천비 중앙값', value: pct(med, 1) }] : []),
      ]}
      defs={[['기간 추천비', `기간 추천 증가를 기간 조회 증가로 나눈 값(조회 증가 ${formatInt(r.floor_delta_view)} 이상인 작품만)`]]}>
      {r.hidden.length === 0 ? <Empty>해당 작품이 없습니다.</Empty> : (
        <ol className="an-list an-list--cols">
          {r.hidden.map(n => (
            <li key={n.id}>
              <span className="an-list__rank an-list__rank--value">{pct(n.period_ratio, 1)}</span>
              <Work id={n.id} title={n.title} author={n.author} />
              <span className="an-list__meta">{rankText(n.rank)} · {formatInt(n.eps)}화{med && n.period_ratio != null ? ` · 중앙값의 ${(n.period_ratio / med).toFixed(1)}배` : ''}</span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
};

// ── 순위대별 전형과 작품 견주기 ─────────────────────────────────────────────

const METRIC: Record<TypicalKey, { label: string; fmt: (v: number) => string }> = {
  per_week: { label: '주당 회차 수 증가', fmt: v => `${v.toFixed(1)}화` },
  early: { label: '초반 잔류', fmt: v => `${(v * 100).toFixed(0)}%` },
  recent: { label: '최신 잔류', fmt: v => `${(v * 100).toFixed(0)}%` },
  period_ratio: { label: '기간 추천비', fmt: v => `${(v * 100).toFixed(1)}%` },
};

/** 순위대 경계를 겹치지 않게 — 앞 구간의 끝 + 1 부터('1~123위 | 123~222위'로 같은 순위가 두 구간에 걸쳐 보였다, 2026-12-06). */
const bandRange = (q: AnalysisReport['diagnose']['quartiles'], i: number) => {
  const lo = i === 0 ? Math.max(1, Math.round(q[i].min)) : Math.round(q[i - 1].max ?? q[i].min) + 1;
  const hi = q[i].max;
  return `평균 ${lo}${hi ? `~${Math.max(lo, Math.round(hi))}위` : '위~'}`;
};

export const DiagnoseSection = ({ report }: { report: AnalysisReport }) => {
  const [q, setQ] = useState('');
  // undefined = 아직 고르지 않음 → 예시(기간 평균 순위가 가장 높은 작품). 빈 입력창만으로는 무엇을 하는 곳인지 드러나지 않았다(2026-12-06).
  // null = '선택 해제'로 비운 상태.
  const [pickedId, setPickedId] = useState<string | null | undefined>(undefined);
  const { works, quartiles } = report.diagnose;
  const typical = useMemo(() => bandTypicals(works, quartiles.length), [works, quartiles]);
  const example = useMemo(() => works.reduce<DiagnoseWork | null>((a, w) => (w.band != null && (!a || w.avg_rank < a.avg_rank) ? w : a), null), [works]);

  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    // 대소문자를 가리지 않는다 — 'sf' 로 'Sf 별겜의 …'를 못 찾았다(2026-12-06).
    return works.filter(w => (w.title ?? '').toLowerCase().includes(t) || (w.author ?? '').toLowerCase().includes(t)).slice(0, 8);
  }, [q, works]);
  const target = useMemo(() => (pickedId === undefined ? example : works.find(w => w.id === pickedId) ?? null), [works, pickedId, example]);
  const peers = useMemo(() => (target?.band != null ? works.filter(w => w.band === target.band) : []), [works, target]);
  // 지표마다 축은 전체 작품의 5~95% — 순위대가 바뀌어도 같은 축이라 막대 위치끼리 견줄 수 있다.
  const strips = useMemo(() => {
    if (!target || peers.length < 5) return [];
    return TYPICAL_KEYS.flatMap(k => {
      const mine = target[k];
      const vals = peers.flatMap(p => (typeof p[k] === 'number' ? [p[k] as number] : []));
      const all = works.flatMap(p => (typeof p[k] === 'number' ? [p[k] as number] : []));
      if (typeof mine !== 'number' || vals.length < 5) return [];
      const lo = quantile(all, 0.05)!, hi = quantile(all, 0.95)!;
      const span = hi - lo || 1;
      const at = (v: number) => ((v - lo) / span) * 100;
      return [{
        key: k, label: METRIC[k].label, mine, med: median(vals)!,
        q1: quantile(vals, 0.25)!, q3: quantile(vals, 0.75)!, at,
        top: 1 - vals.filter(v => v < mine).length / vals.length,
      }];
    });
  }, [target, peers, works]);
  const band = target?.band != null ? quartiles[target.band] : null;

  return (
    <Section id="an-diagnose" title="순위대별 전형"
      defs={[
        ['순위대', '이 기간 목록을 기간 평균 순위로 4등분한 구간'],
        ['전형', '순위대 안 작품들의 중앙값. 점수 · 조회 증가는 순위와 거의 같은 값이라 뺐음'],
        ['순위대 안 위치', '같은 순위대에서 이 작품 이상인 작품의 비율'],
      ]}>
      <Table head={['순위대', '편수', ...TYPICAL_KEYS.map(k => METRIC[k].label)]} num={[1, 2, 3, 4, 5]}
        rows={typical.map(t => ({
          key: String(t.band),
          cells: [
            <span key="b" className={target?.band === t.band ? 'an-on' : undefined}>{quartiles[t.band].label} <small className="an-faint">{bandRange(quartiles, t.band)}</small></span>,
            `${formatInt(t.count)}편`,
            ...TYPICAL_KEYS.map(k => (t[k] != null ? METRIC[k].fmt(t[k]!) : '–')),
          ],
        }))} />

      <h3 className="an-sub">작품 견주기</h3>
      <div className="an-search">
        <input type="search" className="toolbar-search" value={q} onChange={e => setQ(e.target.value)} placeholder="제목 또는 작가" aria-label="견줄 작품 검색" />
        {hits.length > 0 ? (
          <ul className="an-search__hits">
            {hits.map(w => (
              <li key={w.id}>
                <button type="button" onClick={() => { setPickedId(w.id); setQ(''); }}>
                  <b>{w.title}</b><span>{w.author} · 평균 {rankText(w.avg_rank)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {target ? (
        <>
          <p className="an-picked">
            <Work id={target.id} title={target.title} author={target.author} />
            <span className="an-list__meta">{pickedId === undefined ? '예시 · ' : ''}평균 {rankText(target.avg_rank)} · 최고 {rankText(target.best_rank)}{band ? ` · ${band.label} ${formatInt(peers.length)}편과 견줌` : ''}</span>
            <button type="button" className="link-button" onClick={() => setPickedId(null)}>선택 해제</button>
          </p>
          {strips.length === 0 ? <Empty>같은 순위대에 견줄 작품이 부족합니다.</Empty> : (
            <ul className="an-rrs">
              <li className="an-rr an-rr--scale" aria-hidden="true">
                <span />
                <span className="an-rr__legend"><i className="an-key-dot" />이 작품 <i className="an-key-range" />순위대 가운데 절반 <i className="an-key-mid" />중앙값</span>
                <span />
              </li>
              {strips.map(r => (
                <RangeRow key={r.key} label={r.label} lo={r.at(r.q1)} hi={r.at(r.q3)} mid={r.at(r.med)} dot={r.at(r.mine)} max={100}
                  value={METRIC[r.key].fmt(r.mine)}
                  valueSub={<>중앙 {METRIC[r.key].fmt(r.med)}<br />순위대 상위 {Math.max(1, Math.round(r.top * 100))}%</>} />
              ))}
            </ul>
          )}
        </>
      ) : <Empty>제목이나 작가로 작품을 찾으면 같은 순위대 작품들과 견줍니다.</Empty>}
    </Section>
  );
};
