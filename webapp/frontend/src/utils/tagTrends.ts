/**
 * 태그 트렌드 — 기간 안의 모든 수집일 시계열(`/api/trends/tags/series`)에서 시작과 끝을 견준 목록들.
 * 기준은 인기 점수(그날 랭킹 점수 점유율)의 변화다(2026-10-07).
 *
 * **고정 문턱(±0.2%p) 대신 '평소 대비 배수'로 자른다**(2026-12-06). 0.2%p 는 태그 94%의 평소 7일 흔들림보다 작아 목록이 사실상 태그 크기
 * 순이었고, 이번 주에 오른 태그가 다음 주에도 오를 비율이 35%뿐이었다. 그래서 기간 앞 BASE_DAYS 일을 더 받아 '같은 간격(k 수집일)의 변화'가
 * 평소 얼마나 흔들리는지(표준편차)를 태그마다 재고, 이번 변화가 그 몇 배인지로 줄 세운다.
 *  - 상승 · 하락: 배수 ≥ MULT_MIN / ≤ −MULT_MIN, 양 끝 작품 MIN_WORKS 편 이상.
 *  - 반짝: 기간 최고가 처음 · 끝 중 높은 쪽보다 평소 흔들림의 MULT_MIN 배 이상 높고, 처음과 끝 차이가 그 폭의 절반 이하(= 돌아옴).
 *  - 진입 · 이탈 탭(늘 비어 있었다)과 구역 이동 탭(하루 판정끼리 견줘 잡음이 대부분)은 없앴다.
 */
import { MIN_WORKS, type ZoneBasis } from './tagZones';

export { MIN_WORKS };
/** 평소 대비 몇 배 이상이면 목록에 넣나 */
export const MULT_MIN = 2;
/** 평소 흔들림을 재려고 기간 앞에 더 받는 날 수 */
export const BASE_DAYS = 60;
/** 평소 흔들림을 재는 최소 표본 수(같은 간격 변화의 개수) — 모자라면 배수를 내지 않는다. */
export const MIN_SAMPLES = 20;
/** 데일리 수집 범위가 300 → 500편으로 바뀐 날(이날까지 300편). 작품 수는 이 경계를 넘어 견줄 수 없다. */
export const SAMPLE_CHANGE_LAST_300 = '2025-07-20';

export type TagSeriesResponse = {
  dates: string[];
  /** score = 그날 인기 점수(점유율 0~1), top = 100위 안 작품 수 */
  tags: Record<string, { rank: (number | null)[]; count: (number | null)[]; score: (number | null)[]; top?: (number | null)[] }>;
  /** 날짜별 순위 범위 N. 없는 응답이면 구역을 판정하지 않는다. */
  ranked_total?: (number | null)[];
  /** 날짜별 보이는 작품 수 · 그중 100위 안(구역 평균선 재료, 성인작을 뺀 뒤 — 2026-12-06) */
  shown_total?: (number | null)[];
  shown_top100?: (number | null)[];
};

/** i 번째 날의 구역 기준(태그 랭킹의 행과 같은 모양) */
export const basisAt = (s: TagSeriesResponse, i: number): ZoneBasis =>
  ({ ranked_total: s.ranked_total?.[i], shown_total: s.shown_total?.[i], shown_top100: s.shown_top100?.[i] });

export type TrendPoint = { date: string; rank: number; count: number; score: number };

export interface TagTrend {
  tag: string;
  first: TrendPoint;
  last: TrendPoint;
  /** 점유율 변화(%p 의 소수: 0.012 = +1.2%p) */
  shareChange: number;
  /** 기간 최고 점유율 */
  peak: TrendPoint;
  /** 최고 점유율이 처음·끝 중 높은 쪽보다 얼마나 높았나 */
  spike: number;
  /** 평소(같은 간격) 변화의 표준편차 — 표본이 모자라면 null */
  usual: number | null;
  /** shareChange ÷ usual, spike ÷ usual */
  mult: number | null;
  spikeMult: number | null;
  /** 기간 안 날짜별 점유율(흐름선) */
  line: (number | null)[];
}

export interface TagTrendLists { risers: TagTrend[]; fallers: TagTrend[]; spikes: TagTrend[] }

/** 기간이 수집 범위 변경(2025-07-20 → 21)을 사이에 두는가 */
export const crossesSampleChange = (first: string, last: string) => first <= SAMPLE_CHANGE_LAST_300 && last > SAMPLE_CHANGE_LAST_300;

/** k 칸 떨어진 두 값의 차이들의 표준편차(모집단). 표본이 minSamples 미만이면 null. */
export function usualChange(values: (number | null)[], k: number, minSamples = MIN_SAMPLES): number | null {
  if (k <= 0) return null;
  const d: number[] = [];
  for (let i = 0; i + k < values.length; i++) {
    const a = values[i];
    const b = values[i + k];
    if (a != null && b != null) d.push(b - a);
  }
  if (d.length < minSamples) return null;
  const m = d.reduce((x, y) => x + y, 0) / d.length;
  const sd = Math.sqrt(d.reduce((x, y) => x + (y - m) ** 2, 0) / d.length);
  return sd > 0 ? sd : null;
}

/**
 * series = 평소 흔들림을 잴 앞 기간까지 포함한 시계열, from = 보는 기간의 첫날 인덱스(마지막 날은 끝).
 * 양 끝에 모두 있고 작품 MIN_WORKS 편 이상인 태그만 본다.
 */
export function buildTagTrends(series: TagSeriesResponse | null, from = 0): TagTrendLists {
  const empty: TagTrendLists = { risers: [], fallers: [], spikes: [] };
  if (!series || series.dates.length - from < 2 || from < 0) return empty;
  const { dates, tags } = series;
  const lastIdx = dates.length - 1;
  const k = lastIdx - from;
  const trends: TagTrend[] = [];

  for (const [tag, s] of Object.entries(tags)) {
    if (s.rank[from] == null || s.rank[lastIdx] == null) continue;
    if ((s.count[from] ?? 0) < MIN_WORKS || (s.count[lastIdx] ?? 0) < MIN_WORKS) continue;
    const points: TrendPoint[] = [];
    for (let i = from; i <= lastIdx; i++) {
      if (s.rank[i] != null) points.push({ date: dates[i], rank: s.rank[i]!, count: s.count[i] ?? 0, score: s.score[i] ?? 0 });
    }
    const first = points[0];
    const last = points[points.length - 1];
    const peak = points.reduce((m, p) => (p.score > m.score ? p : m), first);
    const usual = usualChange(s.score, k);
    const shareChange = last.score - first.score;
    const spike = peak.score - Math.max(first.score, last.score);
    trends.push({
      tag, first, last, peak, shareChange, spike, usual,
      mult: usual ? shareChange / usual : null,
      spikeMult: usual ? spike / usual : null,
      line: s.score.slice(from),
    });
  }

  const byName = (a: { tag: string }, b: { tag: string }) => a.tag.localeCompare(b.tag, 'ko');
  return {
    risers: trends.filter(t => t.mult != null && t.mult >= MULT_MIN - 1e-9).sort((a, b) => b.mult! - a.mult! || byName(a, b)),
    fallers: trends.filter(t => t.mult != null && t.mult <= -MULT_MIN + 1e-9).sort((a, b) => a.mult! - b.mult! || byName(a, b)),
    spikes: trends.filter(t => t.spikeMult != null && t.spikeMult >= MULT_MIN - 1e-9 && Math.abs(t.shareChange) <= t.spike / 2)
      .sort((a, b) => b.spikeMult! - a.spikeMult! || byName(a, b)),
  };
}
