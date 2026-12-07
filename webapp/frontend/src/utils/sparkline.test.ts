import { describe, expect, it } from 'vitest';
import { rankPath } from './sparkline';

describe('rankPath', () => {
  it('1위가 위, 큰 순위가 아래', () => {
    const r = rankPath([10, 1], 100, 50, 0);
    expect(r.d.startsWith('M0.0,')).toBe(true);
    const ys = [...r.d.matchAll(/[ML][\d.]+,([\d.]+)/g)].map(m => Number(m[1]));
    expect(ys[0]).toBeGreaterThan(ys[1]);
  });
  it('순위권 밖(null)에서 선이 끊긴다', () => {
    const r = rankPath([5, null, 3, 2], 90, 30);
    expect(r.d.match(/M/g)).toHaveLength(2);
  });
  it('마지막 점은 순위가 있는 마지막 날', () => {
    const r = rankPath([30, 4, null], 80, 40);
    expect(r.last).toEqual({ x: r.X(1), y: r.Y(4) });
  });
  it('순위가 모두 같아도 좌표가 유한하다', () => {
    const r = rankPath([5, 5], 100, 50);
    expect(r.d).not.toMatch(/NaN|Infinity/);
    expect(Number.isFinite(r.last!.y)).toBe(true);
  });
  it('점이 하나면 가로 가운데', () => {
    const r = rankPath([7], 80, 40);
    expect(r.last).toEqual({ x: 40, y: r.Y(7) });
    expect(r.d).not.toMatch(/NaN/);
  });
  it('값이 하나도 없으면 빈 경로', () => {
    const r = rankPath([null, null], 50, 20);
    expect(r.d).toBe('');
    expect(r.last).toBeNull();
  });
});
