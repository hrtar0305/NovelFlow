import { sortBy, type Sort } from './rankingQuery';

/**
 * 2025 공모전 태그 랭킹 한 행. 저장값은 구 3-track(선형 · 역순위 · 로그 — DECISIONS 2026-04)이지만, 세 점수가 상위 50개에서 등장 횟수와
 * 순위상관 0.99 라 열 셋이 등장 횟수 한 열과 같았다(2026-12-06 점검). 화면은 등장 횟수와 **평균 순위**(= N + 1 − 선형 점수 ÷ 등장 횟수,
 * N = 그날 전체 작품 수 `total`) 두 값만 보인다. 평균 순위는 작품 MIN_AVG 편 이상만 — 1편 태그가 정렬 맨 위를 채웠다.
 */
export interface ContestTag {
  Rank: number;
  tag: string;
  score_linear: number;
  score_inverse: number;
  score_log: number;
  count: number;
  /** 그날 전체 작품 수 N(선형 점수의 재료) */
  total?: number | null;
}

export interface ContestTagRow extends ContestTag { avg_rank: number | null }

export const MIN_AVG = 5;
export type ContestTagSortKey = 'count' | 'avg_rank';
export type ContestTagSort = Sort<ContestTagSortKey>;

/** 순위 = 등장 횟수 순(같으면 가나다) — 검색 전에 매겨 거른 뒤에도 전체 안의 자리가 보인다. 값 없는 행은 정렬 방향과 무관하게 끝. */
export function buildContestTagRows(tags: ContestTag[], sort: ContestTagSort, search: string): ContestTagRow[] {
  const ranked = tags
    .map(t => ({ ...t, avg_rank: t.total && t.count >= MIN_AVG ? t.total + 1 - t.score_linear / t.count : null }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ko'))
    .map((r, i) => ({ ...r, Rank: i + 1 }));
  const rows = sortBy(ranked, r => (sort.key === 'count' ? r.count : r.avg_rank), sort.direction, r => r.Rank);
  const q = search.trim().toLowerCase();
  return q ? rows.filter(r => r.tag.toLowerCase().includes(q)) : rows;
}
