import { describe, expect, it } from 'vitest';
import { bandBaseline, bandOf, median } from './rankBand';

describe('rankBand — 작품 상세 비교 기준', () => {
  it('중앙값 · 50위 칸', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(bandOf(1)).toEqual([1, 50]);
    expect(bandOf(50)).toEqual([1, 50]);
    expect(bandOf(206)).toEqual([201, 250]);
  });

  it('같은 칸만 · 수집 실패 행 제외 · 조회 증가는 전날과 둘 다 있는 작품만(5편 미만이면 null)', () => {
    const today = Array.from({ length: 8 }, (_, i) => ({
      ID: `n${i}`, Ranking: 51 + i * 10, View: 1000 + i * 100,
      like_to_view_ratio: 0.01 * (i + 1), EarlyRetentionRate: i === 0 ? null : 0.5, RecentRetentionRate: 0.6,
    }));
    today.push({ ID: 'fail', Ranking: 60, View: 0, like_to_view_ratio: 0.99, EarlyRetentionRate: 0.99, RecentRetentionRate: 0.99, failed: true } as never);
    const prev = today.map(n => ({ ID: n.ID, View: (n.View ?? 0) - 10 * Number(n.ID.slice(1) || 0) }));
    const b = bandBaseline(today, prev, 77);
    expect([b.lo, b.hi, b.n]).toEqual([51, 100, 5]);       // 51 · 61 · 71 · 81 · 91 (실패 행 · 101위 이후 제외)
    expect(b.ratio).toBeCloseTo(0.03);
    expect(b.early).toBe(0.5);                                // null 은 건너뛴다
    expect(b.view).toBe(20);                                  // 증가 0 · 10 · 20 · 30 · 40
    expect(bandBaseline(today, null, 77).view).toBeNull();
    expect(bandBaseline(today, prev.slice(0, 3), 77).view).toBeNull();
  });
});
