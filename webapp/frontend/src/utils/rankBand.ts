/** 중앙값. 빈 배열은 null. */
export const median = (vs: number[]): number | null => {
  if (vs.length === 0) return null;
  const s = [...vs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 같은 순위대 = 50위 단위 칸(1~50, 51~100 …). 이름표가 읽기 쉽고, 성인작을 빼도 칸마다 약 40편이 남는다. */
export const BAND = 50;
export const bandOf = (rank: number): [number, number] => {
  const lo = Math.floor((rank - 1) / BAND) * BAND + 1;
  return [lo, lo + BAND - 1];
};

interface BandRow {
  ID: string; Ranking: number; View?: number | null; failed?: boolean;
  like_to_view_ratio?: number | null; EarlyRetentionRate?: number | null; RecentRetentionRate?: number | null;
}
export interface RankBand {
  lo: number; hi: number; n: number;
  ratio: number | null; early: number | null; recent: number | null;
  /** 하루 조회 증가 중앙값(그날 − 달력 전날 누적). 전날 목록이 없거나 견줄 작품이 5편 미만이면 null. */
  view: number | null;
}

const nums = (vs: Array<number | null | undefined>) => vs.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

/**
 * 작품 상세의 비교 기준(2026-12-06): 그날 일간 랭킹에서 이 작품과 같은 순위대 작품들의 중앙값.
 * 추천비 · 잔류율은 순위와 거의 무관한 값이라 순위대 중앙값과 견줘도 순위를 다시 말하지 않는다. 조회 증가는 순위와 함께 움직이므로
 * 같은 순위대끼리만 견준다. 수집 실패 행은 값이 비어 있어 뺀다. 이 작품 자신도 칸에 든다(중앙값이라 영향이 작다).
 */
export function bandBaseline(today: BandRow[], prev: Array<{ ID: string; View?: number | null }> | null, rank: number): RankBand {
  const [lo, hi] = bandOf(rank);
  const band = today.filter(n => !n.failed && n.Ranking >= lo && n.Ranking <= hi);
  const before = new Map((prev ?? []).map(p => [p.ID, p.View] as const));
  const inc = nums(band.map(n => {
    const b = before.get(n.ID);
    return typeof n.View === 'number' && typeof b === 'number' && n.View >= b ? n.View - b : null;
  }));
  return {
    lo, hi, n: band.length,
    ratio: median(nums(band.map(n => n.like_to_view_ratio))),
    early: median(nums(band.map(n => n.EarlyRetentionRate))),
    recent: median(nums(band.map(n => n.RecentRetentionRate))),
    view: inc.length >= 5 ? median(inc) : null,
  };
}
