import { describe, expect, it } from 'vitest';
import { conclusionLines, paceBuckets, quantile } from './summary';
import type { AnalysisReport, DiagnoseWork } from './types';

const w = (id: number, band: number, per_week: number | null, avg_rank: number): DiagnoseWork => ({
  id: String(id), title: null, author: null, avg_rank, best_rank: avg_rank, band, score: null, eps: 10,
  delta_view: 0, period_ratio: null, per_week, early: null, recent: null,
});

describe('analysis summary', () => {
  it('quantile interpolates', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([], 0.5)).toBeNull();
  });

  it('pace buckets: rounded integer bins, null skipped, <3 dropped', () => {
    const ws = [w(1, 0, 0, 300), w(2, 0, -1, 310), w(3, 0, 0, 320), w(4, 0, 6.6, 100), w(5, 0, 7.2, 120), w(6, 0, 9.4, 140), w(7, 0, null, 1)];
    const b = paceBuckets(ws);
    expect(b.map(x => x.label)).toEqual(['늘지 않음', '7~9화']);
    expect(b[1]).toMatchObject({ count: 3, median: 120 });
  });

  it('conclusion lines: turnover compared with previous window, tag only for 30+ days', () => {
    const base = {
      days_requested: 7,
      totals: { end_works: 375, entrants: 40, first_entrants: 23, leavers: 42 },
      turnover: { rate: 0.107, prev: 0.125, prev_start: '2026-11-22' },
      rising_tag: { tag: '하렘', from: 0.48, to: 0.51 },
      diagnose: { quartiles: [{}, {}, {}, {}], works: [w(1, 0, 7, 10), w(2, 3, 4.5, 400)] },
    } as unknown as AnalysisReport;
    const l7 = conclusionLines(base);
    expect(l7[0].text).toBe('마지막 날 목록 375편 중 40편(11%)은 첫날 목록에 없던 작품으로, 직전 7일(13%)과 비슷합니다. 그중 23편은 처음 순위에 든 작품입니다.');
    expect(l7[1].text).toContain('주당 7.0화, 하위 25%는 4.5화');
    expect(l7.some(l => l.key === 'tag')).toBe(false);
    const l30 = conclusionLines({ ...base, days_requested: 30, turnover: { rate: 0.26, prev: 0.36, prev_start: null } });
    expect(l30[0].text).toContain('직전 30일(36%)보다 적습니다');
    expect(l30.find(l => l.key === 'tag')?.text).toBe('인기 점수 비중이 가장 많이 오른 태그는 #하렘입니다(48.0% → 51.0%).');
  });
});
