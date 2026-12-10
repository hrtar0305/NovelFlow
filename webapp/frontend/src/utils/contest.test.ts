import { describe, expect, it } from 'vitest';
import { deltaSpan, lateNote, phaseRows } from './contest';
import { buildMetricPoints, type MetricRow } from './metricSeries';

describe('deltaSpan — 그날 일간 값이 며칠치인가(직전 수집일부터)', () => {
  const dates = new Set(['2026-10-23', '2026-10-24', '2026-10-26']);
  it('전날 수집이 있으면 1일치', () => {
    expect(deltaSpan('2026-10-24', dates)).toEqual({ prev: '2026-10-23', days: 1 });
  });
  it('수집이 빠진 날 다음 날은 여러 날치 — 공모전은 실제 직전 수집일과 견준다', () => {
    expect(deltaSpan('2026-10-26', dates)).toEqual({ prev: '2026-10-24', days: 2 });
  });
  it('직전 수집이 없으면 null', () => {
    expect(deltaSpan('2026-10-23', dates)).toBeNull();
  });
});

describe('phaseRows — 공모전 구간별 표', () => {
  const phases = [
    { label: 'A', start: '2026-10-01', end: '2026-10-02' },
    { label: 'B', start: '2026-10-03', end: '2026-10-05' },
    { label: 'C', start: '2026-10-06' },
    { label: 'D', start: '2026-10-09' },
  ];
  const rows: MetricRow[] = [
    { Date: '2026-09-30', Ranking: null, View: 0, Like: 0, Baseline: true },
    { Date: '2026-10-01', Ranking: 9, View: 100, Like: 10 },
    { Date: '2026-10-02', Ranking: 5, View: 150, Like: 12 },
    // 10-03 수집 없음 → 10-04 는 이틀치(+50)이고 B 에 든다
    { Date: '2026-10-04', Ranking: 3, View: 200, Like: 20 },
    { Date: '2026-10-05', Ranking: null, View: 260, Like: 21 },
    { Date: '2026-10-06', Ranking: 7, View: 300, Like: 25 },
  ];
  const points = buildMetricPoints(rows, 'collection', '2026-10-01');
  const up = { '2026-10-01': 1, '2026-10-02': 0, '2026-10-03': 2, '2026-10-04': 0, '2026-10-05': null, '2026-10-06': 1, '2026-10-07': 1 };

  it('증가량 합 · 최고 · 중앙 순위 · 연재한 날, 마지막 구간은 last 에서 끊고 시작 전 구간은 뺀다', () => {
    const r = phaseRows(points, up, phases, '2026-10-07');
    expect(r.map(x => x.label)).toEqual(['A', 'B', 'C']);
    expect(r[0]).toMatchObject({ view: 150, like: 12, best: 5, mid: 7, end: '2026-10-02' });
    // 하루 평균의 분모 = 증가량이 덮는 날(10-04 는 이틀치) — A 2일 · B 3일 · C 1일(10-07 기록 없음)
    expect(r.map(x => x.days)).toEqual([2, 3, 1]);
    expect(r[0].up).toMatchObject({ days: 2, uploaded: 1 });
    expect(r[1]).toMatchObject({ view: 110, like: 9, best: 3, mid: 3 });
    expect(r[1].up).toMatchObject({ days: 3, uploaded: 1, unknown: 1 });
    expect(r[2]).toMatchObject({ view: 40, like: 4, best: 7, end: '2026-10-07' });
    expect(r[2].up).toMatchObject({ days: 2, uploaded: 2 });
  });
  it('last 와 같은 날 시작하는 구간은 넣고, 끝이 last 뒤인 구간은 last 에서 끊는다', () => {
    const same = phaseRows(points, up, phases, '2026-10-09');
    expect(same.map(x => x.label)).toEqual(['A', 'B', 'C', 'D']);
    expect(same[3]).toMatchObject({ start: '2026-10-09', end: '2026-10-09' });
    const cut = phaseRows(points, up, phases, '2026-10-04');
    expect(cut.map(x => x.label)).toEqual(['A', 'B']);
    expect(cut[1]).toMatchObject({ end: '2026-10-04', view: 50, like: 8 });   // 10-05(+60)는 넣지 않는다
  });
  it('연재 기록을 받는 중이면 up 은 null', () => {
    expect(phaseRows(points, 'loading', phases, '2026-10-07')[0].up).toBeNull();
  });
});

describe('lateNote — 수집이 늦은 날과 그다음 수집일의 안내', () => {
  const dates = ['2026-12-09', '2026-12-10', '2026-12-11'];
  const late = { '2026-12-10': { cause: 'novelpia', count: 1971 } };
  it('늦은 날은 일간 값이 클 수 있다', () => {
    expect(lateNote('2026-12-10', dates, late)).toBe('12월 10일 값은 노벨피아 서버 문제로 수집이 늦어져, 일부 작품(1,971편)의 일간 조회 · 순위가 실제보다 클 수 있습니다.');
  });
  it('다음 수집일은 같은 작품들의 일간 값이 작을 수 있다', () => {
    expect(lateNote('2026-12-11', dates, late)).toBe('12월 10일 값은 노벨피아 서버 문제로 수집이 늦어져, 일부 작품(1,971편)의 이날 일간 조회 · 순위가 실제보다 작을 수 있습니다.');
  });
  it('수집이 빠져 건너뛴 날도 직전 수집일을 본다 · 그 밖의 날과 날짜 없음은 null', () => {
    expect(lateNote('2026-12-13', ['2026-12-10', '2026-12-13'], late)).toContain('이날 일간 조회');
    expect(lateNote('2026-12-09', dates, late)).toBeNull();
    expect(lateNote(null, dates, late)).toBeNull();
  });
  it('원인은 노벨피아 서버 · 수집 시스템 두 갈래, 이틀 연속이면 둘 다', () => {
    const both = { '2026-12-10': { cause: 'system', count: 60 }, '2026-12-11': { cause: 'novelpia', count: 70 } };
    expect(lateNote('2026-12-11', dates, both)).toBe('12월 11일 값은 노벨피아 서버 문제로 수집이 늦어져, 일부 작품(70편)의 일간 조회 · 순위가 실제보다 클 수 있습니다. '
      + '12월 10일 값은 수집 시스템 문제로 수집이 늦어져, 일부 작품(60편)의 이날 일간 조회 · 순위가 실제보다 작을 수 있습니다.');
  });
});
