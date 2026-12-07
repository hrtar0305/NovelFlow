import { describe, expect, it } from 'vitest';
import { entryRate, entryZone, sortEntryTags, type EntryTag } from './contestEntryTags';

const t = (tag: string, count: number, entered: number): EntryTag => ({ tag, count, entered, entrants: 4666, pool: 500 });

describe('contestEntryTags (전체 참여작 태그)', () => {
  it('진입률 = 500위 진입 ÷ 참여작, 참여작 10편 미만은 null', () => {
    expect(entryRate(t('a', 100, 17))).toBeCloseTo(0.17);
    expect(entryRate(t('b', 9, 5))).toBeNull();
    expect(entryRate(t('c', 10, 3))).toBeCloseTo(0.3);   // 정확히 10편은 낸다
  });
  it('진입률 정렬에서 10편 미만 태그는 끝 — 2편 중 1편(50%)이 맨 위를 차지하지 않게', () => {
    const rows = [t('big', 3034, 258), t('tiny', 2, 1), t('mid', 40, 13)];
    expect(sortEntryTags(rows, { key: 'rate', direction: 'descending' }).map(r => r.tag)).toEqual(['mid', 'big', 'tiny']);
  });
  it('참여작 수 정렬, 같으면 이름', () => {
    expect(sortEntryTags([t('나', 5, 0), t('가', 5, 0), t('다', 9, 0)], { key: 'count', direction: 'descending' }).map(r => r.tag)).toEqual(['다', '가', '나']);
  });
  it('진입률 구역 — 보이는 참여작 중 500위 안 비율(10.8%)을 가운데 둔 우연 범위 밖만', () => {
    const e = (count: number, entered: number): EntryTag => ({ tag: 'x', count, entered, entrants: 3547, pool: 500, entered_total: 382 });
    expect(entryZone(e(337, 83))).toBe('mainstream');   // TS 24.6%
    expect(entryZone(e(320, 8))).toBe('saturated');     // 드라마 2.5%
    expect(entryZone(e(300, 36))).toBeNull();           // 12% — 범위 안
    expect(entryZone(e(9, 9))).toBeNull();              // 10편 미만
  });
});
