/** `/api/analysis/report/{days}` 응답. 계산은 전부 백엔드가 한다 —
 *  기간 전체(최대 90일)를 클라이언트에서 모으는 건 페이로드 30MB라 불가능했다. */

export interface ReportWork {
  id: string;
  title: string | null;
  author: string | null;
  author_id?: string | null;
  tags: string[];
  eps: number | null;
  added_eps: number | null;
  /** 마지막 7일에 늘어난 회차 */
  rank: number | null;
  best_rank: number | null;
  avg_rank: number | null;
  early: number | null;
  recent: number | null;
  period_ratio: number | null;
  per_week: number | null;
  observations: number | null;
  /** 들어온 작품: 수집 시작 이후 처음 목록에 든 작품인가 */
  first?: boolean;
}

export interface ReportLeaver {
  id: string;
  title: string | null;
  author: string | null;
  author_id?: string | null;
  tags: string[];
  early: number | null;
  recent: number | null;
  rank_at_start: number;
  best_rank: number;
  last_seen: string;
  observations: number;
  eps: number;
  added_eps: number;
}

export interface Quartile { label: string; min: number; max: number | null; count: number }

export interface DiagnoseWork {
  id: string; title: string | null; author: string | null;
  avg_rank: number; best_rank: number; band: number | null;
  score: number | null; eps: number;
  delta_view: number; period_ratio: number | null;
  /** 주당 회차 수 증가. 값을 하루만 읽은 작품은 null(2026-12-06 — 0 으로 두면 '늘지 않음'에 섞였다). */
  per_week: number | null;
  early: number | null; recent: number | null;
}

/** '처음 진입'을 어떻게 판정했는지.
 *
 *  들어온 작품(지금 있고 기간 첫날엔 없던 작품)마다 **자기 과거 행**을 한 건 조회해 기간 전에
 *  랭킹에 든 적이 있는지 확인한다 — 그래서 확인 범위가 수집 전 기간이고, 스냅샷 보유
 *  기간에 묶이지 않는다. `checked − returning` 이 처음 진입 수(`totals.first_entrants`)다. */
export interface EntrantsBasis {
  checked: number;
  returning: number;
  first_collected: string;
}

export interface AnalysisReport {
  days_requested: number;
  dates: string[];
  dates_missing: number;
  start: string;
  end: string;
  entrants_basis: EntrantsBasis;
  totals: { end_works: number; entrants: number; first_entrants: number; leavers: number };
  pace: {
    growing: number; flat: number;
    /** 이 기간에 회차가 가장 많이 늘어난 작품. 분포만으로는 "어떤 작품이"에 답하지 못한다. */
    top: ReportWork[];
  };
  entrants: ReportWork[];
  leavers: ReportLeaver[];
  period_ratio: {
    floor_delta_view: number; counted: number;
    hidden: ReportWork[];
  };
  diagnose: { quartiles: Quartile[]; works: DiagnoseWork[] };
  /** 교체율 = 마지막 날 목록 중 첫날 목록에 없던 비율. prev = 직전 같은 길이 기간(그 스냅샷이 없으면 null). */
  turnover: { rate: number | null; prev: number | null; prev_start: string | null };
  /** 인기 점수 비중(태그 작품 점수 합 ÷ 전체)이 첫날 → 마지막 날 가장 많이 오른 태그. 마지막 날 5편 이상. */
  rising_tag: { tag: string; from: number; to: number } | null;
}
