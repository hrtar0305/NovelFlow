import type { AnalysisReport, DiagnoseWork } from './types';

/** 분석 페이지의 계산 — 응답(`diagnose.works` · `totals` · `turnover` · `rising_tag`)만으로 센다(2026-12-06). 화면 글자는 sections.tsx. */

export const median = (vs: number[]): number | null => quantile(vs, 0.5);

/** 선형 보간 분위수. 값이 없으면 null. */
export function quantile(vs: number[], p: number): number | null {
  if (vs.length === 0) return null;
  const s = [...vs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
}

const nums = <K extends keyof DiagnoseWork>(ws: DiagnoseWork[], k: K) =>
  ws.map(w => w[k]).filter((v): v is NonNullable<DiagnoseWork[K]> & number => typeof v === 'number');

/** 순위와 무관한 지표만 — 점수 · 조회 증가는 순위와 상관 1.00 / −0.91 이라 순위를 다시 말할 뿐이었다(2026-12-06 점검). */
export const TYPICAL_KEYS = ['per_week', 'early', 'recent', 'period_ratio'] as const;
export type TypicalKey = (typeof TYPICAL_KEYS)[number];

/** 순위대(4분위)마다 편수와 지표 중앙값. */
export const bandTypicals = (works: DiagnoseWork[], bands: number) =>
  Array.from({ length: bands }, (_, b) => {
    const ws = works.filter(w => w.band === b);
    return { band: b, count: ws.length, ...Object.fromEntries(TYPICAL_KEYS.map(k => [k, median(nums(ws, k))])) as Record<TypicalKey, number | null> };
  });

/** 주당 회차 수 증가 구간. 반올림한 정수로 나눈다 — 실수 경계('5~7화 | 7~10화')는 7화가 어디 드는지 읽히지 않는다.
 *  0 이하(완결 · 휴재 · 회차 삭제)는 '늘지 않음'으로 따로 둔다. 하루만 관측된 작품(per_week null)은 뺀다. */
export const PACE_BUCKETS = [
  { label: '늘지 않음', test: (v: number) => v <= 0 },
  { label: '1~4화', test: (v: number) => v > 0 && Math.round(v) <= 4 },
  { label: '5~6화', test: (v: number) => Math.round(v) >= 5 && Math.round(v) <= 6 },
  { label: '7~9화', test: (v: number) => Math.round(v) >= 7 && Math.round(v) <= 9 },
  { label: '10~13화', test: (v: number) => Math.round(v) >= 10 && Math.round(v) <= 13 },
  { label: '14화 이상', test: (v: number) => Math.round(v) >= 14 },
] as const;

/** 구간마다 기간 평균 순위의 중앙값과 가운데 절반(25~75%). 3편 미만 구간은 점 하나가 우연이라 뺀다. */
export const paceBuckets = (works: DiagnoseWork[]) =>
  PACE_BUCKETS.flatMap(({ label, test }) => {
    const ranks = works.filter(w => w.per_week != null && test(w.per_week)).map(w => w.avg_rank);
    if (ranks.length < 3) return [];
    return [{ label, count: ranks.length, median: quantile(ranks, 0.5)!, lo: quantile(ranks, 0.25)!, hi: quantile(ranks, 0.75)! }];
  });

const pctText = (v: number) => `${Math.round(v * 100)}%`;

/** 맨 위 결론 줄. 규칙으로 만든다(모델 없음) — 같은 응답이면 같은 문장.
 *  - 판 교체: 교체율은 기간이 길수록 커지므로(7 · 30 · 90일 약 11 · 26 · 49%) 직전 같은 길이 기간과 견줘 말한다.
 *  - 연재: 상위 25% 와 하위 25% 의 주당 회차 수 증가 중앙값.
 *  - 태그: 30 · 90일만. 7일 변화는 다음 주에도 이어지는 비율이 35% 라 평소 흔들림과 구별되지 않았다(2026-12-06 점검). */
export function conclusionLines(r: AnalysisReport): { key: string; text: string; link?: { to: string; label: string } }[] {
  const out: ReturnType<typeof conclusionLines> = [];
  const t = r.turnover;
  if (t?.rate != null) {
    // ponytail: '비슷' 문턱 3%p 는 눈대중 — 기간별 교체율의 평소 흔들림을 재면 그 값으로 바꾼다.
    const head = `마지막 날 목록 ${r.totals.end_works}편 중 ${r.totals.entrants}편(${pctText(t.rate)})은 첫날 목록에 없던 작품`;
    const prev = t.prev == null ? null : `직전 ${r.days_requested}일(${pctText(t.prev)})`;
    const cmp = prev == null ? `${head}입니다.`
      : Math.abs(t.rate - t.prev!) < 0.03 ? `${head}으로, ${prev}과 비슷합니다.`
        : `${head}으로, ${prev}보다 ${t.rate > t.prev! ? '많습니다' : '적습니다'}.`;
    const first = r.totals.first_entrants > 0 ? ` 그중 ${r.totals.first_entrants}편은 처음 순위에 든 작품입니다.` : '';
    out.push({ key: 'turnover', text: cmp + first });
  }
  const typ = bandTypicals(r.diagnose.works, r.diagnose.quartiles.length);
  const top = typ[0]?.per_week, bottom = typ[typ.length - 1]?.per_week;
  if (typ.length >= 2 && top != null && bottom != null) {
    out.push({ key: 'pace', text: `상위 25% 작품은 회차 수가 주당 ${top.toFixed(1)}화, 하위 25%는 ${bottom.toFixed(1)}화 늘었습니다.` });
  }
  if (r.days_requested >= 30 && r.rising_tag) {
    const g = r.rising_tag;
    out.push({
      key: 'tag',
      text: `인기 점수 비중이 가장 많이 오른 태그는 #${g.tag}입니다(${(g.from * 100).toFixed(1)}% → ${(g.to * 100).toFixed(1)}%).`,
      link: { to: '/tags/trends', label: '태그 트렌드' },
    });
  }
  return out;
}
