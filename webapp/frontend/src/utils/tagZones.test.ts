import { describe, expect, it } from 'vitest';
import { DEFAULT_TAG_SORT, funnelHalf, poolFromSeries, shareAxis, formatTop, formatTopShare, nextTagSort, sortTags, withZones, zoneCounts, zoneLines, zoneOf, type DailyTag } from './tagZones';
import type { TagSeriesResponse } from './tagTrends';

const t = (Rank: number, count: number, local_lift: number | null, power_score = 10 - Rank): DailyTag =>
  ({ Rank, tag: `t${Rank}`, count, local_lift, power_score });

describe('zoneOf (우연 범위 밖일 때만, 데일리 N=500)', () => {
  const z = (count: number, top100: number) => zoneOf({ count, top100, ranked_total: 500 }).zone;
  it('흔한 태그(30편 이상)는 범위(100편이면 13~27%) 위면 대세, 아래면 상위권 약세, 안이면 구역 없음', () => {
    expect(z(100, 28)).toBe('mainstream');
    expect(z(100, 12)).toBe('saturated');
    expect(z(100, 22)).toBeNull();            // 평균(20%)보다 높지만 우연 범위 안 — 하루 이분이면 대세였다
    expect(z(100, 18)).toBeNull();
  });
  it('숨은 강자 = 5~29편 · 100위 안 4편 이상 · 범위 위(작은 태그일수록 범위가 넓다)', () => {
    expect(z(10, 5)).toBe('gem');             // 50% > 44.6%
    expect(z(10, 4)).toBeNull();              // 40% — 범위 안
    expect(z(5, 4)).toBe('gem');              // 80% > 54.9%
    expect(z(6, 3)).toBeNull();               // 100위 안 3편
    expect(z(4, 4)).toBeNull();               // 5편 미만
  });
  it('보이는 작품 수가 오면 평균선 = 보이는 100위 안 ÷ 보이는 작품 수(성인작을 뺀 뒤)', () => {
    const b = { ranked_total: 500, shown_total: 377, shown_top100: 85 };   // 22.5% · cut 23편
    expect(zoneOf({ count: 100, top100: 21, ...b }).zone).toBeNull();
    expect(zoneOf({ count: 100, top100: 31, ...b }).zone).toBe('mainstream');
    expect(zoneOf({ count: 23, top100: 12, ...b }).zone).toBe('mainstream');   // 23편부터 흔한 태그
  });
  it('N 이 100 이하이거나 100위 안 · N 정보가 없으면 구역 없음', () => {
    expect(zoneOf({ count: 50, top100: 40, ranked_total: 90 }).zone).toBeNull();
    expect(zoneOf({ count: 50, top100: null, ranked_total: 500 }).zone).toBeNull();
    expect(zoneOf({ count: 50, top100: 20, ranked_total: null }).zone).toBeNull();
  });
});

describe('funnelHalf', () => {
  it('작품이 많을수록 좁고, 모집단 전체면 0', () => {
    const l = zoneLines({ ranked_total: 500, shown_total: 377, shown_top100: 85 })!;
    expect(funnelHalf(l, 30)).toBeGreaterThan(funnelHalf(l, 200));
    expect(funnelHalf(l, 377)).toBe(0);
  });
});

describe('poolFromSeries / withZones', () => {
  const series: TagSeriesResponse = {
    dates: ['d1', 'd2', 'd3'],
    tags: { a: { rank: [1, 1, 1], count: [100, 100, 100], score: [0.5, 0.5, 0.5], top: [30, 30, 30] },
      b: { rank: [2, null, 2], count: [60, null, 60], score: [0.3, null, 0.3], top: [6, null, 6] } },
    ranked_total: [500, 500, 500], shown_total: [400, 400, 400], shown_top100: [90, 90, 90],
  };
  it('최근 며칠을 하루 평균으로 합산하고, 집계에 없는 날은 0 으로 센다', () => {
    const p = poolFromSeries(series, 7)!;
    expect(p.days).toBe(3);
    expect(p.tags.get('b')).toEqual({ count: 40, top: 4 });
    expect(p.basis.shown_total).toBe(400);
  });
  it('pool 이 있으면 그 값으로 판정하고 n · share 도 그 값', () => {
    const p = poolFromSeries(series)!;
    const [a] = withZones([{ ...t(1, 120, null), tag: 'a', top100: 10, ranked_total: 500 }], p);
    expect(a.n).toBe(100);
    expect(a.share).toBeCloseTo(0.3);
    expect(a.zone).toBe('mainstream');
  });
  it('구역 없는 태그는 세지 않는다', () => {
    const rows = withZones([
      { ...t(1, 100, null), top100: 30, ranked_total: 500 },
      { ...t(2, 100, null), top100: 10, ranked_total: 500 },
      { ...t(3, 10, null), top100: 5, ranked_total: 500 },
      { ...t(4, 10, null), top100: 1, ranked_total: 500 },
    ]);
    expect(rows.map(r => r.zone)).toEqual(['mainstream', 'saturated', 'gem', null]);
    expect(zoneCounts(rows)).toEqual({ mainstream: 1, gem: 1, saturated: 1 });
  });
});

describe('sortTags', () => {
  const Z = (rows: DailyTag[]) => withZones(rows.map(r => ({ ranked_total: 500, ...r })));
  it('기본(평균 대비 z 큰 순) = 확실히 많이 드는 태그 → 평균 근처 → 확실히 덜 드는 태그, 5편 미만은 끝', () => {
    const rows = Z([{ ...t(1, 100, null), top100: 10 }, { ...t(2, 100, null), top100: 20 }, { ...t(3, 10, null), top100: 5 }, { ...t(4, 100, null), top100: 30 }, { ...t(5, 3, null), top100: 3 }]);
    expect(sortTags(rows, DEFAULT_TAG_SORT).map(r => r.Rank)).toEqual([4, 3, 2, 1, 5]);   // 30% · 100편(z 2.8) > 50% · 10편(z 2.4)
  });
  it('동점은 순위 순', () => {
    const rows = Z([t(1, 10, null), t(2, 20, 1.5), t(3, 30, 0.4), t(4, 30, 2.0)]);
    expect(sortTags(rows, { key: 'count', direction: 'descending' }).map(r => r.Rank)).toEqual([3, 4, 2, 1]);
  });
  it('100위 안 비율로 정렬, 작품 5편 미만은 끝', () => {
    const rows = Z([{ ...t(1, 10, null), top100: 1 }, { ...t(2, 10, null), top100: 5 }, { ...t(3, 2, null), top100: 2 }]);
    expect(sortTags(rows, { key: 'top_share', direction: 'descending' }).map(r => r.Rank)).toEqual([2, 1, 3]);
  });
});

describe('nextTagSort', () => {
  it('새 열은 큰 값부터, 같은 열은 뒤집기', () => {
    expect(nextTagSort({ key: 'count', direction: 'descending' }, 'zone')).toEqual({ key: 'zone', direction: 'descending' });
    expect(nextTagSort({ key: 'zone', direction: 'ascending' }, 'count')).toEqual({ key: 'count', direction: 'descending' });
    expect(nextTagSort({ key: 'count', direction: 'descending' }, 'count')).toEqual({ key: 'count', direction: 'ascending' });
  });
});

describe('formatTop', () => {
  it('평균이 10% 이상(데일리)이면 정수 %, 그보다 작으면(공모전 3.4%) 소수 한 자리 — 3.41% 와 3.34% 가 둘 다 3% 로 보였다', () => {
    expect(formatTop({ count: 150, top100: 37, ranked_total: 500 })).toBe('37편 · 25%');
    expect(formatTop({ count: 381, top100: 13, ranked_total: 2981 })).toBe('13편 · 3.4%');
    expect(formatTop({ count: 10, top100: null, ranked_total: 500 })).toBe('–');
    expect(formatTop({ count: 3, top100: 2, ranked_total: 500 })).toBe('2편');   // 5편 미만은 편수만
  });
});


describe('shareAxis (지형 지도 세로축)', () => {
  it('가장 높은 점이 위 끝에 붙지 않게 한 칸 여유를 둔다 — 평균 3배(60%)에 딱 걸린 점이 테두리에 붙어 누르기 어려웠다', () => {
    const a = shareAxis(0.2, 0.6);
    expect(a.top).toBeGreaterThan(0.6);
    expect(a.ticks.at(-1)).toBe(a.top);
  });
  it('평균 3배보다 높은 점(100%)도 자르지 않는다', () => {
    expect(shareAxis(0.2, 1).top).toBeGreaterThan(1);
  });
  it('점이 낮으면 평균 3배까지는 보인다(구역선 자리)', () => {
    expect(shareAxis(0.2, 0.3).top).toBeGreaterThanOrEqual(0.6);
    expect(shareAxis(0.034, 0.05).top).toBeGreaterThanOrEqual(0.102);
  });
  it('아래 끝도 0 보다 조금 아래 — 0% 점이 축선에 겹치지 않게', () => {
    expect(shareAxis(0.2, 0.6).bottom).toBeLessThan(0);
    expect(shareAxis(0.2, 0.6).ticks[0]).toBe(0);
  });
});

describe('formatTopShare (100위 안 비율 열)', () => {
  it('비율만, 5편 미만은 –', () => {
    expect(formatTopShare({ count: 150, top100: 37, ranked_total: 500 })).toBe('25%');
    expect(formatTopShare({ count: 3, top100: 2, ranked_total: 500 })).toBe('–');
    expect(formatTopShare({ count: 10, top100: null, ranked_total: 500 })).toBe('–');
  });
  it('평균이 정확히 10%(N=1000)면 정수 %', () => {
    expect(formatTopShare({ count: 100, top100: 12, ranked_total: 1000 })).toBe('12%');
  });
});
