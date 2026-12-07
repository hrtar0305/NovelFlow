import { previousCalendarDay } from './currentRank';
import { changeValue, finiteOrNull, nextSortOf, sortBy, type Sort } from './rankingQuery';

/** 공모전 작품 한 행(`/api/contests/:year/:date`). 순위는 누적 조회수 순으로 백엔드가 매긴다. */
export interface ContestNovel {
  ID: string;
  Rank: number;
  Title?: string | null;
  AuthorName?: string | null;
  AuthorID?: string | null;
  View?: number | null;
  Like?: number | null;
  Fav?: number | null;
  Eps?: number | null;
  Tags: string[];
  Date: string;
  /** 직전 수집일 대비 누적 조회수 증가량(공모전은 달력이 아니라 실제 직전 수집일 기준 — DECISIONS 2026-07-01). */
  view_change: number;
  like_to_view_ratio: number;
  rank_change?: number | 'New';
  award?: string | null;
  ThumbnailURL?: string | null;
  /** 2026~: 일간 순위(직전 수집일 대비 누적 조회 증가 순, 적재 때 확정). 비교할 직전 기록이 없으면 null. */
  daily_rank?: number | null;
  daily_rank_change?: number | 'New' | null;
  /** 2026~: 기성 작가(공모전 시작 전 작품이 있음). 모르면 null. */
  is_veteran?: boolean | null;
  serial_status?: string | null;
  /** 2026~: 잔류율(회차 30 이상만, 백엔드 `_compute_retention_rates`). 없으면 null → '–'. */
  EarlyRetentionRate?: number | null;
  RecentRetentionRate?: number | null;
}

export type ContestSortKey = 'daily_rank' | 'daily_rank_change' | 'rank_change' | 'view_change' | 'View' | 'like_to_view_ratio' | 'Eps'
  | 'EarlyRetentionRate' | 'RecentRetentionRate';
export type ContestSort = Sort<ContestSortKey>;
export const CONTEST_DEFAULT_SORT: ContestSort = { key: 'View', direction: 'descending' };
/** 2026~ 기본: 일간 순위 1위부터. 첫날처럼 일간 순위가 없으면 값 없는 행끼리 누적 순위순으로 선다. */
export const CONTEST_DAILY_SORT: ContestSort = { key: 'daily_rank', direction: 'ascending' };

/** 삭제되거나 비공개가 된 작품은 View = -1 자리표시로 온다 — 모든 지표를 '값 없음'으로 본다. */
export const isDeletedContestNovel = (x: ContestNovel) => x.View === -1;

/**
 * 2026~: 그날 조회가 하나도 늘지 않은 작품. 일간 순위는 조회 증가 순이라 이 작품들(12-05 기준 5,047편 중 2,457편)은 모두 0 으로
 * 동점인데, 적재가 번호를 끝까지 매겨 '3244위 ▲18' 같은 뜻 없는 순위 · 변동이 크게 보였다 — 화면에서는 순위 없음으로 본다(2026-12-06).
 */
export const isFlatContestDay = (x: Pick<ContestNovel, 'daily_rank' | 'view_change'>) => x.daily_rank != null && x.view_change === 0;

const valueOf = (x: ContestNovel, key: ContestSortKey, daily: boolean): number | null => {
  if (isDeletedContestNovel(x)) return null;
  if ((key === 'daily_rank' || key === 'daily_rank_change') && isFlatContestDay(x)) return null;
  // 2026~: 일간 순위가 없는 작품(직전 값을 몰라 화면이 '–')의 일간 조회는 0 이 아니라 모름이다.
  if (daily && key === 'view_change' && x.daily_rank == null) return null;
  if (key === 'rank_change' || key === 'daily_rank_change') return changeValue(x[key]);
  return finiteOrNull(x[key]);
};

/** 일간과 같은 규칙: 값 없는 행은 방향과 무관하게 맨 아래, 같으면 대표 순위순(2026~ 일간 순위 — 없는 작품은 뒤). */
export const sortContestNovels = (items: ContestNovel[], s: ContestSort, daily = false): ContestNovel[] =>
  sortBy(items, x => valueOf(x, s.key, daily), s.direction, x => (daily ? x.daily_rank ?? UNRANKED + (x.Rank ?? 0) : x.Rank));
const UNRANKED = 1e9;   // 일간 순위 없는 작품은 일간 순위 뒤에, 그들끼리는 누적 순위순

// 순위는 1위부터, 나머지는 큰 값부터.
export const nextContestSort = (current: ContestSort, key: ContestSortKey): ContestSort => nextSortOf(current, key, 'daily_rank');

/** 수상 표시 순서(쇼케이스 배치) — 백엔드 `_AWARD_ENV` 와 같은 상금순. 순서에 없는 작품(본선·수상 없음)은 그 뒤에 조회수 순으로 선다. */
export const AWARD_ORDER: Record<string, number> = { 대상: 0, 최우수상: 1, 탑툰상: 2, 우수상: 3, 성인상: 4, 특별상: 5 };


/** 수상 단계(AwardText — 대상 · 최우수상은 코랄 채움, 나머지 상은 코랄 글자, 본선은 흐림). 모르는 상 이름은 가운데 단계. */
export type AwardTier = 'grand' | 'top' | 'mid' | 'minor';
export const awardTier = (award: string): AwardTier =>
  (award === '대상' ? 'grand' : award === '최우수상' ? 'top' : award === '본선' ? 'minor' : 'mid');

/** 공모전 추이 API(`/api/trends/contests/:year/novels/:id/...`)의 한 행. */
export interface ContestTrendRow {
  Date: string;
  Rank?: number | null;
  DailyRank?: number | null;
  View?: number | null;
  Like?: number | null;
  Fav?: number | null;
  Eps?: number | null;
  Alr?: number | null;
  Synopsis?: string | null;
  /** 직전 수집일 대비 누적 조회 증가(적재가 일간 순위를 매긴 값). */
  ViewDelta?: number | null;
  /** 직전 수집 뒤 새로 등록된 작품(적재가 판정 — 그날 일간 순위의 '신작'). */
  IsNew?: boolean;
}

/**
 * 공모전 추이 한 행 → 지표 계열(`MetricRow`) 모양. 대표 순위는 2025 누적(`Rank`), 2026~ 일간(`DailyRank`).
 * **삭제·비공개 자리표시(View = -1)는 '기록 없음'으로 바꾼다** — 그대로 두면 -1 이 실제 값으로 들어가 그날과 다음 날의
 * 증가량이 수천만으로 튄다(공모전은 일시 비공개 뒤 재공개가 실제로 있다).
 */
/** 공모전 접수 시작일. 참가작은 이날 이후 새로 등록한 작품이라, 이날이 첫 기록이면 전날의 회차·조회는 0 이다. */
export const CONTEST_OPEN_DATE: Record<string, string> = { 2026: '2026-10-01' };

/**
 * 공모전 신작의 첫 기록 앞에 '전날 = 0' 기준 행을 둔다 — 첫날의 조회·추천·선호·회차 증가량을 셀 수 있게(2026-10-05).
 * 연재 줄(올린 날)은 이것과 무관하다 — 연재 기록(`/api/uploads`)에서 그린다.
 * 붙이는 조건(셋 다): 받은 행 중 그보다 앞선 실제 기록이 없고, 첫 기록이 접수 시작일이거나 `IsNew`(직전 수집 뒤 등록)다.
 * 늦게 찾은 작품(재확인으로 찾음 — 등록은 더 일렀을 수 있다)은 `IsNew` 가 없어 붙지 않는다(그날 증가량은 그대로 '모름').
 * 기준 행은 `Baseline` 이라 `buildMetricPoints` 결과에는 나오지 않는다.
 */
export function withDebutBaseline<T extends { Date: string; View?: number | null; IsNew?: boolean }>(rows: T[], year: string): T[] {
  const sorted = [...rows].sort((a, b) => a.Date.localeCompare(b.Date));
  const i = sorted.findIndex(r => typeof r.View === 'number' && r.View >= 0);
  if (i < 0) return rows;
  const first = sorted[i];
  if (!(first.Date === CONTEST_OPEN_DATE[year] || first.IsNew === true)) return rows;
  const base = { ...first, Date: previousCalendarDay(first.Date), View: 0, Like: 0, Fav: 0, Eps: 0, Alr: 0, Ranking: null, Baseline: true } as T;
  return [...sorted, base];   // 같은 날짜의 실제 행(수집했지만 기록 없음)은 그대로 둔다 — buildMetricPoints 가 기준 행만 뺀다
}

export function contestTrendRow(d: ContestTrendRow, daily: boolean) {
  const placeholder = typeof d.View === 'number' && d.View < 0;
  const v = (x: number | null | undefined) => (placeholder || x == null || x < 0 ? null : x);
  return {
    ...d,
    // 조회가 늘지 않은 날의 일간 순위는 동점(0)끼리 매긴 번호라 뜻이 없다 — 순위 없음으로 둔다(isFlatContestDay 와 같은 규칙).
    Ranking: placeholder || (daily && d.ViewDelta === 0) ? null : (daily ? (d.DailyRank ?? null) : (d.Rank ?? null)),
    Score: null,
    View: v(d.View), Like: v(d.Like), Fav: v(d.Fav), Eps: v(d.Eps), Alr: v(d.Alr),
  };
}
