import { describe, expect, it } from 'vitest';
import { buildContestTagRows, type ContestTag } from './contestTags';

const t = (tag: string, count: number, avgRank: number, total = 1000): ContestTag =>
  ({ Rank: 0, tag, count, total, score_linear: (total + 1 - avgRank) * count, score_inverse: 0, score_log: 0 });

describe('buildContestTagRows (2025)', () => {
  const tags = [t('가', 10, 300), t('나', 50, 600), t('다', 2, 1), t('라', 10, 100)];
  it('평균 순위 = N + 1 − 선형 점수 ÷ 등장 횟수, 5편 미만은 null', () => {
    const rows = buildContestTagRows(tags, { key: 'count', direction: 'descending' }, '');
    expect(rows.find(r => r.tag === '가')!.avg_rank).toBeCloseTo(300);
    expect(rows.find(r => r.tag === '다')!.avg_rank).toBeNull();
  });
  it('순위는 등장 횟수 순(같으면 가나다)', () => {
    expect(buildContestTagRows(tags, { key: 'count', direction: 'descending' }, '').map(r => [r.tag, r.Rank]))
      .toEqual([['나', 1], ['가', 2], ['라', 3], ['다', 4]]);
  });
  it('평균 순위 오름차순 = 상위권부터, 값 없는 태그는 끝', () => {
    expect(buildContestTagRows(tags, { key: 'avg_rank', direction: 'ascending' }, '').map(r => r.tag)).toEqual(['라', '가', '나', '다']);
  });
  it('검색어 앞뒤 공백은 무시한다', () => {
    expect(buildContestTagRows(tags, { key: 'count', direction: 'descending' }, '  라 ').map(r => r.tag)).toEqual(['라']);
  });
  it('동점은 방향과 무관하게 같은 순위 숫자', () => {
    const asc = buildContestTagRows(tags, { key: 'count', direction: 'ascending' }, '');
    const desc = buildContestTagRows(tags, { key: 'count', direction: 'descending' }, '');
    expect(Object.fromEntries(asc.map(r => [r.tag, r.Rank]))).toEqual(Object.fromEntries(desc.map(r => [r.tag, r.Rank])));
  });
  it('검색은 순위를 바꾸지 않고 거르기만 한다', () => {
    expect(buildContestTagRows(tags, { key: 'count', direction: 'descending' }, '라').map(r => r.Rank)).toEqual([3]);
  });
  it('N 이 없으면 평균 순위 없음', () => {
    expect(buildContestTagRows([{ ...t('가', 10, 300), total: null }], { key: 'count', direction: 'descending' }, '')[0].avg_rank).toBeNull();
  });
});
