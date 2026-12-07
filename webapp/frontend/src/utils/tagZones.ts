import { DASH } from './format';
import { finiteOrNull, sortBy, type Sort } from './rankingQuery';
import type { TagSeriesResponse } from './tagTrends';

/**
 * 태그 랭킹의 구역 판정과 정렬.
 *
 * N = 화면에 보이는 작품 수(데일리 500위 안에서 성인작을 뺀 약 377편), p0 = 그중 100위 안 편수 ÷ N(약 22.5%), cut = ceil(cutShare·N)(약 23편).
 * **구역은 우연 범위(95%) 밖일 때만 붙인다**(2026-12-06). 작품 n편을 아무렇게나 뽑아도 100위 안 비율은 p0 ± 1.96·√(p0(1−p0)/n · (N−n)/(N−1))
 * 안에서 흔들린다 — 하루 판정으로 붙인 구역 28개 중 그 범위 밖은 4개뿐이었다(12-05). 판정 재료는 **최근 7일 합산**(평균 작품 수 · 평균 100위 안)이다 —
 * 하루로 재면 같은 태그가 대세와 과포화를 오갔다(90일 동안 17개). 시계열이 없으면(공모전) 그날 하루로 잰다.
 *  - 대세: n ≥ cut, 비율이 범위 위 / 상위권 약세(옛 '과포화'): n ≥ cut, 범위 아래 — 데일리는 공급량을 모르므로 '넘친다'고 말하지 않는다.
 *  - 숨은 강자: 5 ≤ n < cut, 100위 안 gemMinTop 편 이상, 범위 위.
 *  - 그 밖은 구역 없음(지도에서는 이름 없는 회색 점). 범위가 기준선 근처의 흔들림을 이미 걷어 내므로 '문턱' 배지는 없앴다.
 * 측정 스크립트 scripts/measure_tag_zones.py 는 아직 옛 규칙(하루 · 평균선 이분)이다.
 */
export type ZoneKey = 'mainstream' | 'gem' | 'saturated';

/** 이보다 작품이 적은 태그는 100위 안 비율을 내지 않는다(구역 없음 · 지도에 안 그림 · 비율 정렬 끝). */
export const MIN_WORKS = 5;

/** 필터 줄·칩의 읽기 순서 */
export const ZONE_ORDER: ZoneKey[] = ['mainstream', 'gem', 'saturated'];

export const ZONE_LABEL: Record<ZoneKey, string> = {
  mainstream: '대세',
  gem: '숨은 강자',
  saturated: '상위권 약세',
};

/** z = 우연 범위의 폭(1.96 = 95%) */
export interface ZoneRules { cutShare: number; gemMinTop: number; z: number }
export const DAILY_RULES: ZoneRules = { cutShare: 0.06, gemMinTop: 4, z: 1.96 };

/** 구역을 판정하는 기간(최근 수집일 수) */
export const POOL_DAYS = 7;

export interface DailyTag {
  Rank: number;
  tag: string;
  power_score: number;
  local_lift?: number | null;
  count: number;
  /** 100위 안 작품 수 */
  top100?: number | null;
  /** 인기 점수 = 그날 전체 랭킹 점수(공모전은 조회 증가) 중 이 태그 작품들의 몫(0~1) */
  score_share?: number | null;
  /** 그날 순위 범위(데일리 500) */
  ranked_total?: number | null;
  /** 그중 화면에 보이는 작품 수 · 그중 100위 안 편수(성인작을 뺀 뒤) — 구역 평균선의 재료 */
  shown_total?: number | null;
  shown_top100?: number | null;
  /** 성과: 이 태그 작품들의 초반 · 최신 잔류, 추천비 중앙값(5편 미만 null) · 태그 구분 없는 중앙값 */
  early_median?: number | null;
  recent_median?: number | null;
  like_median?: number | null;
  perf_all?: { early: number | null; recent: number | null; like: number | null } | null;
}

/** n · share = 판정에 쓴 작품 수와 100위 안 비율(7일 합산이면 그 값, 아니면 그날 값). share 는 5편 미만이면 null.
 *  z = (share − p0) ÷ 그 크기의 우연 흔들림(표준오차) — 평균에서 떨어진 정도를 작품 수를 감안해 잰 값(기본 정렬). */
export type ZonedTag<T extends DailyTag = DailyTag> = T & { zone: ZoneKey | null; n: number; top: number | null; share: number | null; z: number | null };

/** 구역 판정의 기준이 되는 값(태그 행 하나면 된다 — 같은 날 행은 모두 같은 값). 7일 합산이면 하루 평균. */
export type ZoneBasis = { ranked_total?: number | null; shown_total?: number | null; shown_top100?: number | null };

export interface ZoneLines { p0: number; cut: number; shown: number; top: number; z: number }

/** 평균 100위 안 비율 p0 와 흔한 태그 기준 cut, 그 재료(shown 편 중 top 편). 순위 범위가 100 이하면(비율 판정이 무의미) null. */
export function zoneLines(b: ZoneBasis | null | undefined, rules: ZoneRules = DAILY_RULES): ZoneLines | null {
  const range = b?.ranked_total;
  if (!range || range <= 100) return null;
  const known = b.shown_total != null && b.shown_total > 0 && b.shown_top100 != null;
  const shown = known ? b.shown_total! : range;
  const top = known ? b.shown_top100! : 100;
  return { p0: top / shown, cut: Math.ceil(rules.cutShare * shown), shown, top, z: rules.z };
}

/** 작품 n편의 100위 안 비율이 우연으로도 나올 범위의 반폭(유한 모집단 보정 포함). */
export const funnelHalf = (l: ZoneLines, n: number): number =>
  (n <= 0 ? Infinity : l.z * Math.sqrt((l.p0 * (1 - l.p0)) / n * Math.max(0, (l.shown - n) / Math.max(1, l.shown - 1))));

export function zoneOf(
  t: { count: number; top100?: number | null } & ZoneBasis,
  rules: ZoneRules = DAILY_RULES,
): { zone: ZoneKey | null } {
  const lines = zoneLines(t, rules);
  if (!lines || t.top100 == null || t.count < MIN_WORKS) return { zone: null };
  const share = t.top100 / t.count;
  const half = funnelHalf(lines, t.count);
  const above = share > lines.p0 + half + 1e-9;
  const below = share < lines.p0 - half - 1e-9;
  if (t.count >= lines.cut) return { zone: above ? 'mainstream' : below ? 'saturated' : null };
  return { zone: above && t.top100 >= rules.gemMinTop - 1e-9 ? 'gem' : null };
}

/** 최근 days 개 수집일을 합산한 판정 재료 — 태그마다 하루 평균 작품 수 · 100위 안, 기준도 하루 평균. 집계에 없는 날(2편 미만)은 0. */
export interface TagPool { basis: ZoneBasis; days: number; tags: Map<string, { count: number; top: number }> }
export function poolFromSeries(s: TagSeriesResponse | null | undefined, days = POOL_DAYS): TagPool | null {
  const L = s?.dates.length ?? 0;
  if (!s || !L || !s.ranked_total?.[L - 1]) return null;
  const idx = Array.from({ length: Math.min(days, L) }, (_, i) => L - 1 - i);
  const k = idx.length;
  const avg = (f: (i: number) => number) => idx.reduce((a, i) => a + f(i), 0) / k;
  const basis: ZoneBasis = {
    ranked_total: s.ranked_total[L - 1],
    shown_total: avg(i => s.shown_total?.[i] ?? s.ranked_total?.[i] ?? 0),
    shown_top100: avg(i => s.shown_top100?.[i] ?? 100),
  };
  const tags = new Map<string, { count: number; top: number }>();
  for (const [tag, v] of Object.entries(s.tags)) {
    tags.set(tag, { count: avg(i => v.count[i] ?? 0), top: avg(i => v.top?.[i] ?? 0) });
  }
  return { basis, days: k, tags };
}

/** pool 이 있으면 7일 합산으로, 없으면 그날 값으로 판정한다. */
export function withZones<T extends DailyTag>(tags: T[], pool?: TagPool | null, rules: ZoneRules = DAILY_RULES): ZonedTag<T>[] {
  return tags.map(t => {
    const p = pool?.tags.get(t.tag);
    const src = pool && p ? { count: p.count, top100: p.top, ...pool.basis } : t;
    const top = src.top100 ?? null;
    const share = top != null && src.count >= MIN_WORKS ? top / src.count : null;
    const l = zoneLines(src, rules);
    const se = l && share != null ? funnelHalf(l, src.count) / l.z : 0;
    return { ...t, ...zoneOf(src, rules), n: src.count, top, share, z: l && share != null && se > 0 ? (share - l.p0) / se : null };
  });
}

export function zoneCounts(rows: { zone: ZoneKey | null }[]): Record<ZoneKey, number> {
  const out: Record<ZoneKey, number> = { mainstream: 0, gem: 0, saturated: 0 };
  for (const r of rows) if (r.zone) out[r.zone] += 1;
  return out;
}

export type TagSortKey = 'zone' | 'count' | 'score_share' | 'top_share' | 'early_median' | 'recent_median' | 'like_median';
export type TagSort = Sort<TagSortKey>;
/** 기본 = 평균 대비(z) 큰 순 — 100위 안에 평균보다 확실히 많이 드는 태그가 위, 확실히 덜 드는 태그가 아래(구역이 붙은 태그는 양 끝에 모인다).
 *  인기 점수 · 작품 수 순으로 두면 표가 매일 '판타지가 많다'만 말했다(2026-12-06). */
export const DEFAULT_TAG_SORT: TagSort = { key: 'zone', direction: 'descending' };

/** 처음 누르면 큰 값부터. */
export const nextTagSort = (s: TagSort, key: TagSortKey): TagSort =>
  (s.key === key ? { key, direction: s.direction === 'ascending' ? 'descending' : 'ascending' } : { key, direction: 'descending' });

const sortValue = (t: ZonedTag, key: TagSortKey): number | null => {
  if (key === 'zone') return t.z;
  if (key === 'top_share') return t.share;
  return finiteOrNull(t[key]);
};

/** 값이 없는 행은 방향과 무관하게 늘 끝. 동점은 인기 점수 순위 순. */
export const sortTags = <T extends ZonedTag>(rows: T[], sort: TagSort): T[] => sortBy(rows, t => sortValue(t, sort.key), sort.direction, t => t.Rank);

/** 100위 안 비율 → 비율 소수 자리. 평균(100/N)이 10% 아래면(공모전 3% 대) 한 자리. */
export const sharePct = (share: number, N: number | null | undefined): string =>
  (N && 100 / N < 0.1 ? `${(share * 100).toFixed(1)}%` : `${Math.round(share * 100)}%`);

type TopLike = { count: number; top100?: number | null; ranked_total?: number | null };

/** 100위 안 비율(100위 안 ÷ 작품 수). 작품 5편 미만은 –. */
export const formatTopShare = (t: TopLike): string =>
  (t.top100 == null || t.count < MIN_WORKS ? DASH : sharePct(t.top100 / t.count, t.ranked_total));

/** 100위 안 'N편 · x%'(설명창 한 줄용). 작품 5편 미만은 편수만. */
export const formatTop = (t: TopLike): string =>
  (t.top100 == null || t.count <= 0 ? DASH
    : t.count < MIN_WORKS ? `${t.top100}편`
    : `${t.top100}편 · ${formatTopShare(t)}`);

/**
 * 지형 지도 세로축(100위 안 비율). 위 끝은 평균 3배와 '가장 높은 점보다 한 칸 위' 중 큰 쪽, 아래 끝은 0 보다 조금 아래(2026-10-18).
 */
export function shareAxis(p0: number, maxShare: number) {
  const want = Math.max(p0 * 3, maxShare * 1.08);
  const step = [0.01, 0.02, 0.05, 0.1, 0.2].find(st => want / st <= 7) ?? 0.2;
  const n = Math.ceil(want / step - 1e-9);
  const ticks = Array.from({ length: n + 1 }, (_, i) => Math.round(i * step * 1000) / 1000);
  return { top: ticks[n], bottom: -step * 0.25, ticks };
}

/** 모집단 이름 — '일간 500위 안 377편(성인작 제외)'. 태그 랭킹 머리말 · 각주, 공모전 태그가 같은 말을 쓴다(2026-12-06). */
export const populationLabel = (b: ZoneBasis | null | undefined): string => {
  const range = b?.ranked_total;
  if (!range) return '순위권 작품';
  const shown = b.shown_total;
  return shown != null && shown < range
    ? `일간 ${range.toLocaleString('ko-KR')}위 안 ${shown.toLocaleString('ko-KR')}편(성인작 제외)`
    : `일간 ${range.toLocaleString('ko-KR')}위 안 작품`;
};

const pct1 = (v: number) => `${Math.round(v * 1000) / 10}%`;
const pct0 = (v: number) => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
/** n 편 태그의 우연 범위 '16~30%' */
export const funnelRange = (l: ZoneLines, n: number): string => { const h = funnelHalf(l, n); return `${pct0(l.p0 - h)}~${pct0(l.p0 + h)}`; };

const daysText = (days: number) => (days > 1 ? `최근 ${days}일 합산 ` : '');
export const shareNoteText = (b: ZoneBasis | null | undefined, days = 1): string => {
  const l = zoneLines(b);
  const all = l ? `전체 ${pct1(l.p0)} = ${Math.round(l.top).toLocaleString('ko-KR')} ÷ ${Math.round(l.shown).toLocaleString('ko-KR')}(태그 구분 없이, 보이는 작품 중 100위 안 비율${days > 1 ? ', 하루 평균' : ''}). ` : '';
  return `100위 안 비율 = ${daysText(days)}100위 안 ÷ 작품 수. ${all}${MIN_WORKS}편 미만 태그는 생략.`;
};
export const zoneNoteText = (b: ZoneBasis | null | undefined, days = 1, rules: ZoneRules = DAILY_RULES): string | null => {
  const l = zoneLines(b, rules);
  if (!l) return null;
  return `구역 — 100위 안 비율이 우연 범위(95%) 밖인 태그에만 붙인다. 범위는 전체 ${pct1(l.p0)}를 가운데 두고 작품이 적을수록 넓다`
    + `(${l.cut}편 ${funnelRange(l, l.cut)}, 100편 ${funnelRange(l, 100)}). 대세: 작품 ${l.cut}편 이상 · 범위 위 / 상위권 약세: 작품 ${l.cut}편 이상 · 범위 아래 / `
    + `숨은 강자: 작품 ${MIN_WORKS}~${l.cut - 1}편 · 100위 안 ${rules.gemMinTop}편 이상 · 범위 위.${days > 1 ? ` 작품 수 · 비율은 ${daysText(days)}값(하루 평균).` : ''}`;
};
