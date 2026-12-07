import { useEffect, useMemo, useState } from 'react';
import { format, parseISO, subDays } from 'date-fns';
import { getContestNovelTrend } from '../../services/api';
import { useUploads } from '../../hooks/useUploads';
import { contestTrendRow, withDebutBaseline, type ContestTrendRow } from '../../utils/contestNovels';
import { buildMetricPoints, signedMan, type MetricRow, type MetricPoint } from '../../utils/metricSeries';
import { phaseRows, type ContestPhase } from '../../utils/contest';
import { formatInt, formatMan } from '../../utils/format';

/**
 * 공모전 작품 상세의 구간별 표(2026-12-06) — 예선 · 예선 심사 · 본선 · 본선 심사 · 발표 후.
 * 위 차트는 고른 기간만 받으므로, 여기서 공모전 전체 기간을 한 번 따로 받아 화면에서 나눈다(새 API 없음, 계산은 `phaseRows`).
 * 증가량은 차트와 같은 규칙(실제 직전 수집일 대비, 신작은 첫 기록 전날 = 0)이다.
 */
const md = (iso: string) => `${+iso.slice(5, 7)}.${+iso.slice(8)}`;

export default function ContestPhases({ year, novelId, phases, novelDates, last, daily }: {
  year: string; novelId: string; phases: ContestPhase[];
  /** 이 작품의 수집일 — 추이 API 가 수집하지 않은 날도 빈 행으로 채워 주므로 거른다. */
  novelDates: Set<string>;
  /** 공모전 마지막 수집일 */
  last: string;
  daily: boolean;
}) {
  const start = phases[0].start;
  const [state, setState] = useState<MetricPoint[] | 'loading' | 'error'>('loading');
  useEffect(() => {
    let cancelled = false;
    getContestNovelTrend(parseInt(year, 10), novelId, format(subDays(parseISO(start), 7), 'yyyy-MM-dd'), last)
      .then(r => {
        if (cancelled) return;
        const rows = withDebutBaseline<MetricRow>((r.data as ContestTrendRow[]).filter(d => novelDates.has(d.Date)).map(d => contestTrendRow(d, daily)), year);
        setState(buildMetricPoints(rows, 'collection', start));
      })
      .catch(() => { if (!cancelled) setState('error'); });
    return () => { cancelled = true; };
  }, [year, novelId, start, last, novelDates, daily]);
  const uploads = useUploads(novelId, start, last);

  const rows = useMemo(() => (typeof state === 'object' ? phaseRows(state, uploads, phases, last) : []), [state, uploads, phases, last]);

  // 구간 길이가 3일 ~ 29일로 달라 합끼리는 견줄 수 없다 — 하루 평균을 앞에, 구간 합을 아래 작게(2026-12-06).
  const perDay = (sum: number | null, days: number, fmt: (v: number) => string) => (sum == null || days === 0 ? '–'
    : <>{fmt(Math.round(sum / days))}<small>합 {fmt(sum)}</small></>);
  const upCell = (u: ReturnType<typeof phaseRows>[number]['up']) => (uploads === 'loading' ? '…' : !u || u.known === 0 ? '–'
    : <>{u.uploaded}/{u.days}일{u.unknown ? <small>미확인 {u.unknown}</small> : null}</>);

  return (
    <section className="detail-sec contest-phases">
      <h2 className="detail-sec__h">구간별 기록</h2>
      {state === 'loading' ? <p className="empty-line" aria-busy="true">불러오는 중</p>
        : state === 'error' ? <p className="empty-line">구간별 기록을 불러오지 못했습니다.</p>
        : (
          <>
            <div className="mx-table-wrap ph-wrap">
              <table className="mx-table ph-table">
                <thead>
                  <tr>
                    <th scope="col">구간</th><th scope="col">일평균 조회</th><th scope="col">일평균 추천</th>
                    <th scope="col">연재한 날</th><th scope="col">최고 순위</th><th scope="col">중앙 순위</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.label}>
                      <th scope="row"><b>{r.label}</b><span className="ph-dates">{md(r.start)}–{md(r.end)}</span></th>
                      <td>{perDay(r.view, r.days, v => `+${formatMan(v)}`)}</td>
                      <td>{perDay(r.like, r.days, signedMan)}</td>
                      <td>{upCell(r.up)}</td>
                      <td>{r.best != null ? <b>{formatInt(r.best)}위</b> : '–'}</td>
                      <td>{r.mid != null ? `${formatInt(r.mid)}위` : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mx-cap">
              일평균 조회 · 추천 = 구간 안 조회 · 추천 증가의 합 ÷ 그 증가가 덮는 날 수(직전 수집일 대비, 아래 작은 값이 구간 합). 순위 = 그 구간 일간 순위의 최고와 중앙값(조회가 늘지 않은 날은 순위 없음).
              연재한 날 = 연재 기록에서 회차를 올린 날 / 구간 일수. 날짜는 기록 날짜(그날 자정까지)이고, 마지막 구간은 {md(last)}까지입니다.
            </p>
          </>
        )}
    </section>
  );
}
