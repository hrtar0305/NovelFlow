import { describe, expect, it } from 'vitest';
import {
  EMPTY_FILTER, DEFAULT_SORT, SERIAL_STATUSES, activeFilterCount, hasStatusData, resetFilter, statusCounts, applyRankingFilter, nextSort, normalizeNovels,
  sortBy, sortRankings, tagCounts, toggleTag, type RankingNovel,
} from './rankingQuery';

const n = (o: Partial<RankingNovel> & { ID: string; Ranking: number }): RankingNovel => ({
  Title: `작품${o.ID}`, AuthorName: `작가${o.ID}`, Score: 1000 - o.Ranking, Eps: 100, Tags: [], ...o,
});
const rows = [
  n({ ID: '1', Ranking: 1, Tags: ['판타지', '하렘'], rank_change: 0, Eps: 121 }),
  n({ ID: '2', Ranking: 2, Tags: ['판타지'], rank_change: 'New', Eps: 26, Title: '초월자 티어표' }),
  n({ ID: '3', Ranking: 3, Tags: ['현대', 'BL'], rank_change: -1, Eps: 315, AuthorName: '쉼게지는꽃' }),
  n({ ID: '4', Ranking: 4, Tags: ['하렘'], rank_change: 12, Eps: 60, EarlyRetentionRate: null }),
];

describe('applyRankingFilter', () => {
  it('빈 필터는 그대로', () => expect(applyRankingFilter(rows, EMPTY_FILTER).items).toHaveLength(4));
  it('태그 모두 포함', () => {
    const r = applyRankingFilter(rows, { ...EMPTY_FILTER, tags: ['판타지', '하렘'] });
    expect(r.items.map(x => x.ID)).toEqual(['1']);
  });
  it('태그 하나라도 포함', () => {
    const r = applyRankingFilter(rows, { ...EMPTY_FILTER, tagMode: 'include-or', tags: ['현대', '하렘'] });
    expect(r.items.map(x => x.ID)).toEqual(['1', '3', '4']);
  });
  it('태그 제외', () => {
    const r = applyRankingFilter(rows, { ...EMPTY_FILTER, tagMode: 'exclude', tags: ['BL'] });
    expect(r.items.map(x => x.ID)).toEqual(['1', '2', '4']);
  });
  it('조건식이 있으면 태그 선택보다 우선', () => {
    const r = applyRankingFilter(rows, { ...EMPTY_FILTER, tags: ['BL'], rule: '판타지 AND NOT 하렘' });
    expect(r.items.map(x => x.ID)).toEqual(['2']);
    expect(r.error).toBeNull();
  });
  it('틀린 조건식은 빈 결과와 오류 문장', () => {
    const r = applyRankingFilter(rows, { ...EMPTY_FILTER, rule: '(판타지 AND 하렘' });
    expect(r.items).toEqual([]);
    expect(r.error).toMatch(/^조건식 오류/);
  });
  it('틀린 조건식은 목록이 비어 있어도 오류', () => {
    expect(applyRankingFilter([], { ...EMPTY_FILTER, rule: 'AND 판타지' }).error).toMatch(/^조건식 오류/);
  });
  it('검색은 제목·작가, 대소문자 무시', () => {
    expect(applyRankingFilter(rows, { ...EMPTY_FILTER, search: '티어표' }).items.map(x => x.ID)).toEqual(['2']);
    expect(applyRankingFilter(rows, { ...EMPTY_FILTER, search: '쉼게' }).items.map(x => x.ID)).toEqual(['3']);
    const latin = [...rows, n({ ID: '5', Ranking: 5, Title: 'Abc 헌터' })];
    expect(applyRankingFilter(latin, { ...EMPTY_FILTER, search: 'abc' }).items.map(x => x.ID)).toEqual(['5']);
    expect(applyRankingFilter(latin, { ...EMPTY_FILTER, search: 'ABC' }).items.map(x => x.ID)).toEqual(['5']);
  });
  it('제목·작가가 없는 행도 검색에서 오류 없이 빠진다', () => {
    const odd = [...rows, { ...n({ ID: '9', Ranking: 9 }), Title: null, AuthorName: null } as unknown as RankingNovel];
    expect(applyRankingFilter(odd, { ...EMPTY_FILTER, search: '티어표' }).items.map(x => x.ID)).toEqual(['2']);
  });
  it('회차 범위', () => {
    const r = applyRankingFilter(rows, { ...EMPTY_FILTER, minEps: 50, maxEps: 200 });
    expect(r.items.map(x => x.ID)).toEqual(['1', '4']);
  });
  it('회차 범위는 경계값을 포함한다', () => {
    expect(applyRankingFilter(rows, { ...EMPTY_FILTER, minEps: 60, maxEps: 121 }).items.map(x => x.ID)).toEqual(['1', '4']);
  });
});

describe('sortRankings', () => {
  it('기본은 순위 오름차순', () => expect(sortRankings([...rows].reverse(), DEFAULT_SORT).map(x => x.ID)).toEqual(['1', '2', '3', '4']));
  it('변동 내림차순: NEW가 맨 위, 기록 없음이 맨 아래', () => {
    const withNone = [...rows, n({ ID: '5', Ranking: 5 })];
    const r = sortRankings(withNone, { key: 'rank_change', direction: 'descending' });
    expect(r.map(x => x.ID)).toEqual(['2', '4', '1', '3', '5']);
  });
  it('값이 없는 행은 방향과 무관하게 맨 아래', () => {
    const mixed = [
      n({ ID: '1', Ranking: 1, EarlyRetentionRate: 0.5 }),
      n({ ID: '2', Ranking: 2, EarlyRetentionRate: null }),
      n({ ID: '3', Ranking: 3, EarlyRetentionRate: 0.3 }),
      n({ ID: '4', Ranking: 4 }),
      n({ ID: '5', Ranking: 5, EarlyRetentionRate: 0.7 }),
    ];
    const ids = (direction: 'ascending' | 'descending') => sortRankings(mixed, { key: 'EarlyRetentionRate', direction }).map(x => x.ID);
    expect(ids('ascending')).toEqual(['3', '1', '5', '2', '4']);
    expect(ids('descending')).toEqual(['5', '1', '3', '2', '4']);
  });
});

describe('sortBy', () => {
  it('역순은 정순을 그대로 뒤집는다 — 값이 같은 행도 순위가 거꾸로(2026-10-28 사용자 지적), 값 없는 행은 둘 다 맨 아래', () => {
    const t = [{ r: 1, v: 5 }, { r: 2, v: 5 }, { r: 3, v: 7 }, { r: 4, v: 5 }, { r: 5, v: null }];
    const desc = sortBy(t, x => x.v, 'descending', x => x.r).map(x => x.r);
    const asc = sortBy(t, x => x.v, 'ascending', x => x.r).map(x => x.r);
    expect(desc).toEqual([3, 1, 2, 4, 5]);
    expect(asc).toEqual([4, 2, 1, 3, 5]);
  });
});

describe('nextSort', () => {
  it('같은 열을 다시 누르면 방향이 바뀐다', () =>
    expect(nextSort({ key: 'Eps', direction: 'descending' }, 'Eps')).toEqual({ key: 'Eps', direction: 'ascending' }));
  it('새 열은 내림차순부터(순위만 오름차순)', () => {
    expect(nextSort(DEFAULT_SORT, 'Eps')).toEqual({ key: 'Eps', direction: 'descending' });
    expect(nextSort({ key: 'Eps', direction: 'descending' }, 'Ranking')).toEqual(DEFAULT_SORT);
  });
});

describe('보조 함수', () => {
  it('normalizeNovels가 추천비를 계산', () => {
    const [x] = normalizeNovels([n({ ID: '9', Ranking: 9, View: 1000, Like: 64 })]);
    expect(x.like_to_view_ratio).toBeCloseTo(0.064);
  });
  it('tagCounts는 많은 순, 같으면 가나다', () => {
    const r = tagCounts(rows);
    expect(r.slice(0, 2)).toEqual([{ tag: '판타지', count: 2 }, { tag: '하렘', count: 2 }]);
    expect(r.map(t => t.count)).toEqual([2, 2, 1, 1]);
  });
  it('tagCounts는 한 작품에 같은 태그가 두 번 있어도 1로 센다', () => {
    expect(tagCounts([{ Tags: ['판타지', '판타지'] }, { Tags: ['판타지'] }])).toEqual([{ tag: '판타지', count: 2 }]);
  });
  it('activeFilterCount는 태그 수 + 회차 1', () => {
    expect(activeFilterCount(EMPTY_FILTER)).toBe(0);
    expect(activeFilterCount({ ...EMPTY_FILTER, tags: ['a', 'b'], minEps: 10 })).toBe(3);
    expect(activeFilterCount({ ...EMPTY_FILTER, tags: ['a'], rule: 'x OR y' })).toBe(1);
  });
  it('초기화는 검색어만 남기고 모든 조건을 푼다 — 전 행이 보인다', () => {
    const f = resetFilter({ ...EMPTY_FILTER, search: '', tags: ['BL'], tagMode: 'exclude', minEps: 50, rule: 'a' });
    expect(f).toEqual(EMPTY_FILTER);
    expect(applyRankingFilter(rows, f).items).toHaveLength(rows.length);
    expect(resetFilter({ ...EMPTY_FILTER, search: '티어' }).search).toBe('티어');
  });
  it('toggleTag는 조건식을 비우고 태그를 넣고 뺀다', () => {
    const f = toggleTag({ ...EMPTY_FILTER, rule: 'a' }, '판타지');
    expect(f).toMatchObject({ rule: '', tags: ['판타지'] });
    expect(toggleTag(f, '판타지').tags).toEqual([]);
  });
});

describe('연재 상태', () => {
  const st = [
    n({ ID: 'a', Ranking: 1, serial_status: '연재중' }),
    n({ ID: 'b', Ranking: 2, serial_status: '완결' }),
    n({ ID: 'c', Ranking: 3, serial_status: '연재지연' }),
    n({ ID: 'd', Ranking: 4, serial_status: '휴재' }),
    n({ ID: 'e', Ranking: 5, serial_status: null }),
  ];
  it('고른 상태 중 하나라도 맞으면 남긴다', () => {
    expect(applyRankingFilter(st, { ...EMPTY_FILTER, statuses: ['완결', '연재지연'] }).items.map(x => x.ID)).toEqual(['b', 'c']);
  });
  it('기록 없는 행은 상태 조건에서 빠진다', () => {
    expect(applyRankingFilter(st, { ...EMPTY_FILTER, statuses: ['연재중'] }).items.map(x => x.ID)).toEqual(['a']);
  });
  it('선택지는 네 가지를 늘 보이고, 모르는 상태는 뒤에 붙인다', () => {
    expect(SERIAL_STATUSES).toEqual(['완결', '연재중단', '연재지연', '연재중']);
    expect(statusCounts(st)).toEqual([
      { status: '완결', count: 1 }, { status: '연재중단', count: 0 }, { status: '연재지연', count: 1 },
      { status: '연재중', count: 1 }, { status: '휴재', count: 1 },
    ]);
  });
  it('그날 기록이 하나도 없으면 hasStatusData는 false', () => {
    expect(hasStatusData(st)).toBe(true);
    expect(hasStatusData([n({ ID: 'x', Ranking: 1, serial_status: null }), n({ ID: 'y', Ranking: 2 })])).toBe(false);
  });
  it('상태 조건은 조건 수에 1로 센다', () => {
    expect(activeFilterCount({ ...EMPTY_FILTER, statuses: ['완결', '연재중'] })).toBe(1);
  });
});
