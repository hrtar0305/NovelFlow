import type { MetricPoint } from './metricSeries';
import { uploadSummary, type UploadsState } from './uploads';
import { median } from './rankBand';

/** 공모전 연도 목록(최신 먼저). 새 공모전 파이프라인이 붙으면 여기에 더한다. */
export const CONTEST_YEARS = ['2026', '2025'];
export const LATEST_CONTEST_YEAR = CONTEST_YEARS[0];

export interface ContestYearConfig {
  /** 머리 한 줄의 갱신 시각 표기 */
  schedule: string;
  /**
   * 대표 순위. 2025 는 누적 조회수 순위(`Rank`), 2026 부터는 적재 때 확정한 일간 순위(`DailyRank` —
   * 직전 수집일 대비 누적 조회 증가 순). 누적 순위는 공모전 중반부터 거의 움직이지 않는다(면접 D22).
   */
  headline: 'cumulative' | 'daily';
  /**
   * 수상 발표일(노벨피아 공지 날짜). 이 날짜부터 쇼케이스가 시상대, 그 전 날짜는 발표 전 쇼케이스(일간 상위 · 급상승)다 —
   * 쇼케이스는 고른 날짜의 모습이고 그때는 수상작을 몰랐다(사용자 2026-12-05). 날짜 D 는 D+1 자정 수집이라 발표 당일 조회가 D 에 든다.
   * 수상은 모든 날짜 목록에 붙어 와서 목록으로는 가를 수 없다.
   */
  awardedOn?: string;
  /** 작품 상세 차트의 기준선(세로선). `short` 는 차트 위 이름표, `label` 은 범례 · 툴팁. */
  events?: ContestEvent[];
  /** 작품 상세의 구간별 표. 마지막 구간은 끝이 없다(수집이 이어지는 동안 자란다). */
  phases?: ContestPhase[];
}

export interface ContestEvent { date: string; label: string; short: string }
export interface ContestPhase { label: string; start: string; end?: string }

/**
 * 2026 일정 → **기록 날짜**. 기록 D = D+1 자정 수집이라 D 의 조회 증가는 D 하루치다(위 awardedOn 과 같은 규칙).
 * 그래서 사건이 일어난 날 = 그 날짜의 기록이다: 정오 발표(본선 · 수상)는 그날 기록에 반나절이 섞인다.
 * 2025 는 수상 발표일이 기록에 없어 넣지 않는다(개막 10/02 · 본선 발표 11/13 만 DECISIONS 에 있다).
 * PLUS · 독점 전환일은 넣지 않는다(사용자 2026-12-06 — 작품마다 달라 기준선으로 의미가 없다).
 */
const EVENTS_2026: ContestEvent[] = [
  // 이름은 맥락 없이 읽히게(2026-12-06 — '무제한' · '재진입'은 뜻이 와닿지 않았다). 10/30 선은 그 기록 칸의 왼쪽 끝 = 10/29 자정이라
  // 이름표는 '예선 마감', 그날(10/30) 일어난 일은 범례 · 툴팁에 적는다. 10/26 업로드 제한 해제는 뺐다(사용자 2026-12-06 — 선은
  // 예선 마감 · 본선 발표 · 수상 발표 셋만).
  { date: '2026-10-30', label: '일반 랭킹 복귀, PLUS 신청 시작(예선은 전날 마감)', short: '예선 마감' },
  { date: '2026-11-12', label: '본선 발표', short: '본선 발표' },
  { date: '2026-12-03', label: '수상 발표', short: '수상 발표' },
];
const PHASES_2026: ContestPhase[] = [
  { label: '예선', start: '2026-10-01', end: '2026-10-29' },
  { label: '예선 심사', start: '2026-10-30', end: '2026-11-11' },
  { label: '본선', start: '2026-11-12', end: '2026-11-26' },
  { label: '본선 심사', start: '2026-11-27', end: '2026-12-02' },
  { label: '발표 후', start: '2026-12-03' },
];

const CONFIG: Record<string, ContestYearConfig> = {
  2025: { schedule: '매일 오후 2시 갱신', headline: 'cumulative' },
  2026: { schedule: '매일 자정 갱신', headline: 'daily', awardedOn: '2026-12-03', events: EVENTS_2026, phases: PHASES_2026 },
};

export const contestConfig = (year: string): ContestYearConfig => CONFIG[year] ?? CONFIG[LATEST_CONTEST_YEAR];
/** 수집한 공모전 연도인가 — 아니면 404(예전엔 '/contests/2027' 이 '수집일 목록을 불러오지 못했습니다'였다, 2026-12-06). */
export const isContestYear = (year: string | undefined): boolean => year != null && year in CONFIG;

/**
 * 그날 일간 값(조회 증가 · 일간 순위)이 며칠치인가. 공모전은 달력 −1 이 아니라 **실제 직전 수집일**과 견주므로(DECISIONS 2026-07-01),
 * 수집이 빠진 날 다음 날은 여러 날치다 — 그때 화면이 '일간'이라고만 쓰면 하루치인 척하게 된다(2026-10-27). 직전 수집이 없으면 null.
 */
export function deltaSpan(date: string, dates: Iterable<string>): { prev: string; days: number } | null {
  let prev: string | null = null;
  for (const d of dates) if (d < date && (prev == null || d > prev)) prev = d;
  return prev == null ? null : { prev, days: Math.round((Date.parse(date) - Date.parse(prev)) / 86_400_000) };
}

/**
 * 공모전 구간별 표의 값(작품 상세). 증가량은 그 기록 날짜가 든 구간에 넣는다 — 수집이 빠져 여러 날치인 증가량이 구간 경계를 넘으면
 * 뒤 구간에 다 들어간다. 아직 시작하지 않은 구간은 빼고, 마지막 구간은 `last` 에서 끊는다. 순위는 순위가 있는 기록만.
 */
export function phaseRows(points: MetricPoint[], uploads: UploadsState | undefined, phases: ContestPhase[], last: string) {
  return phases.filter(ph => ph.start <= last).map(ph => {
    const end = ph.end && ph.end < last ? ph.end : last;
    const inside = (d: string) => d >= ph.start && d <= end;
    const ds = points.filter(p => inside(p.date) && p.d);
    const ranks = points.filter(p => inside(p.date) && p.rec && p.rank != null).map(p => p.rank!);
    return {
      ...ph, end,
      view: ds.length ? ds.reduce((a, p) => a + (p.d!.view ?? 0), 0) : null,
      // 증가량이 덮는 날 수(여러 날치는 그 일수) — 구간 길이가 3일 ~ 29일로 달라 합끼리는 견줄 수 없어 하루 평균의 분모로 쓴다.
      // 구간 길이가 아니라 기록이 덮는 날이라 중간에 등록한 작품도 등록 전 날로 나누지 않는다.
      days: ds.reduce((a, p) => a + p.span, 0),
      like: ds.length ? ds.reduce((a, p) => a + (p.d!.like ?? 0), 0) : null,
      up: typeof uploads === 'object' ? uploadSummary(Object.fromEntries(Object.entries(uploads).filter(([d]) => inside(d)))) : null,
      best: ranks.length ? Math.min(...ranks) : null,
      mid: ranks.length ? Math.round(median(ranks)!) : null,
    };
  });
}
