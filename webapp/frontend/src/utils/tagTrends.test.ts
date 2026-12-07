import { describe, expect, it } from 'vitest';
import { buildTagTrends, crossesSampleChange, usualChange, type TagSeriesResponse } from './tagTrends';

/** 점유율 배열로 태그 한 줄 — 순위는 1, 작품 수는 count 고정. null = 그날 없음 */
const row = (score: (number | null)[], count = 10) => ({
  rank: score.map(v => (v == null ? null : 1)),
  score,
  count: score.map(v => (v == null ? null : count)),
});
const S = (tags: TagSeriesResponse['tags']): TagSeriesResponse => {
  const n = Object.values(tags)[0].score.length;
  return { dates: Array.from({ length: n }, (_, i) => `2026-09-${String(i + 1).padStart(2, '0')}`), tags };
};
/** 0.2 둘레를 ±0.001 로 번갈아 흔들리는 평소 기록 n 일 */
const calm = (n: number) => Array.from({ length: n }, (_, i) => 0.2 + (i % 2 ? 0.001 : -0.001));

describe('usualChange (평소 흔들림)', () => {
  it('k 칸 떨어진 차이들의 표준편차, 표본이 모자라면 null', () => {
    expect(usualChange([0, 1, 0, 1, 0], 1, 3)).toBeCloseTo(1);
    expect(usualChange([0, 1, 0, 1], 1, 5)).toBeNull();
    expect(usualChange([0.1, 0.1, 0.1, 0.1], 1, 2)).toBeNull();   // 흔들림 0 — 배수를 낼 수 없다
  });
});

describe('buildTagTrends (평소 대비 배수)', () => {
  it('평소 흔들림의 2배 이상 오른 태그만 상승 — 크기가 큰 태그의 큰 %p 변화라도 평소 그만큼 흔들리면 빠진다', () => {
    const base = 40;
    const jump = [...calm(base), 0.2, 0.21];          // 마지막 날 +1%p, 평소 1일 흔들림 약 0.2%p → 약 5배
    const noisy = Array.from({ length: base + 2 }, (_, i) => 0.5 + (i % 2 ? 0.02 : -0.02)); // 평소 ±4%p 로 흔들림
    noisy[base + 1] = noisy[base] + 0.03;               // +3%p 지만 평소보다 작다
    const r = buildTagTrends(S({ jump: row(jump), noisy: row(noisy) }), base);
    expect(r.risers.map(t => t.tag)).toEqual(['jump']);
    expect(r.risers[0].mult).toBeGreaterThan(2);
    expect(r.risers[0].line).toHaveLength(2);
  });

  it('하락은 −2배 이하, 많이 내린 순', () => {
    const base = 40;
    const a = [...calm(base), 0.2, 0.19];
    const b = [...calm(base), 0.2, 0.18];
    const r = buildTagTrends(S({ a: row(a), b: row(b) }), base);
    expect(r.fallers.map(t => t.tag)).toEqual(['b', 'a']);
  });

  it('평소 기록이 모자라면(표본 20개 미만) 배수를 내지 않고 목록에서 뺀다', () => {
    const r = buildTagTrends(S({ a: row([0.2, 0.2, 0.2, 0.3]) }), 2);
    expect(r.risers).toEqual([]);
  });

  it('양 끝 작품 5편 미만은 뺀다', () => {
    const base = 40;
    const r = buildTagTrends(S({ a: row([...calm(base), 0.2, 0.21], 4) }), base);
    expect(r.risers).toEqual([]);
  });

  it('반짝 = 최고가 처음 · 끝보다 평소의 2배 이상 높고 돌아온 것', () => {
    const base = 40;
    const back = [...calm(base), 0.2, 0.23, 0.201];
    const stay = [...calm(base), 0.2, 0.23, 0.23];
    const r = buildTagTrends(S({ back: row(back), stay: row(stay) }), base);
    expect(r.spikes.map(t => t.tag)).toEqual(['back']);
  });

  it('보는 기간이 2일 미만이거나 시계열이 없으면 빈 목록', () => {
    expect(buildTagTrends(null).risers).toEqual([]);
    expect(buildTagTrends(S({ a: row([0.1, 0.2]) }), 1).risers).toEqual([]);
  });
});

describe('crossesSampleChange', () => {
  it('2025-07-20(300편 마지막 날)을 사이에 두면 참', () => {
    expect(crossesSampleChange('2025-07-14', '2025-07-21')).toBe(true);
    expect(crossesSampleChange('2025-07-21', '2025-07-28')).toBe(false);
    expect(crossesSampleChange('2025-07-13', '2025-07-20')).toBe(false);
  });
});
