import { sortBy, type Sort } from './rankingQuery';
import { zoneOf, type ZoneBasis, type ZoneKey } from './tagZones';

/**
 * 공모전 태그 '전체 참여작' 보기(2026-10-18) — 참여작들이 어떤 태그를 골랐고, 그 태그 작품이 얼마나 위로 올라가나.
 * 기본 보기(일간 500위 안 · 데일리와 같은 식)의 짝. 전체로 세면 100위 안이 2% 라 구역 · 지도를 두지 않고 표만 둔다.
 */
/** entered_total = 보이는 참여작 중 일간 pool 위 안에 든 편수(진입률 평균선의 분자, 성인작을 뺀 뒤 — 2026-12-06). 구 응답엔 없다. */
export interface EntryTag { tag: string; count: number; entered: number; entrants: number; pool: number; entered_total?: number | null }

/** 진입률을 내는 최소 참여작 수 — 5~9편은 0% · 50% 로 튀었다(전체에서는 데일리의 5편보다 높게). */
export const MIN_ENTRY = 10;

export const entryRate = (t: EntryTag): number | null => (t.count >= MIN_ENTRY ? t.entered / t.count : null);

export type EntrySortKey = 'count' | 'entered' | 'rate';
export type EntrySort = Sort<EntrySortKey>;
/** 기본 = 진입률 순(2026-12-06) — 참여작 수 순이면 '많이 쓰는 태그'만 보였다. 많이 쓰는 태그와 잘 드는 태그는 다르다. */
export const DEFAULT_ENTRY_SORT: EntrySort = { key: 'rate', direction: 'descending' };

/** 진입률 구역의 기준 — 모집단 = 보이는 참여작, '100위 안' 자리에 500위 진입. 태그 랭킹과 같은 판정(우연 범위 밖만). */
export const entryBasis = (t: EntryTag | undefined): ZoneBasis =>
  ({ ranked_total: t?.entrants, shown_total: t?.entrants, shown_top100: t?.entered_total ?? t?.pool });
export const entryZone = (t: EntryTag): ZoneKey | null =>
  (t.count >= MIN_ENTRY ? zoneOf({ count: t.count, top100: t.entered, ...entryBasis(t) }).zone : null);

/** 값 없는 행(10편 미만의 진입률)은 끝, 같으면 참여작 많은 순 → 이름. */
export const sortEntryTags = (rows: EntryTag[], s: EntrySort): EntryTag[] => {
  const order = [...rows].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ko'));
  const idx = new Map(order.map((r, i) => [r.tag, i]));
  return sortBy(order, r => (s.key === 'rate' ? entryRate(r) : r[s.key]), s.direction, r => idx.get(r.tag)!);
};
