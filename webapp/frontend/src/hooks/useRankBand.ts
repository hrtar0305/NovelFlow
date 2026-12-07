import { useEffect, useState } from 'react';
import { getNovelRankingsByDate } from '../services/api';
import { previousCalendarDay } from '../utils/currentRank';
import { normalizeNovels, type RankingNovel } from '../utils/rankingQuery';
import { bandBaseline, type RankBand } from '../utils/rankBand';

const list = (data: unknown): RankingNovel[] => (Array.isArray(data) ? normalizeNovels(data) : []);

/**
 * 작품 상세의 비교 기준 — 그 작품의 마지막 기록일 일간 랭킹(랭킹 화면과 같은 URL 이라 거기서 왔으면 캐시)과
 * 달력 전날 랭킹(하루 조회 증가 계산용, 데일리 rank_change 와 같은 달력 −1일)을 받아 같은 순위대 중앙값을 낸다.
 * 전날이 수집되지 않았으면 조회 증가 중앙값만 비운다. 실패하면 null(머리 · 차트에서 기준만 빠진다).
 */
export function useRankBand(date: string | undefined, rank: number | null | undefined) {
  const [state, setState] = useState<{ key: string; band: RankBand } | null>(null);
  const key = date && rank ? `${date}#${rank}` : null;
  useEffect(() => {
    if (!date || !rank) return;
    let cancelled = false;
    Promise.all([getNovelRankingsByDate(date), getNovelRankingsByDate(previousCalendarDay(date)).catch(() => null)])
      .then(([cur, prev]) => {
        if (!cancelled) setState({ key: `${date}#${rank}`, band: bandBaseline(list(cur.data), prev ? list(prev.data) : null, rank) });
      })
      .catch(() => { /* 기준 없이 그린다 */ });
    return () => { cancelled = true; };
  }, [date, rank]);
  return state && state.key === key ? state.band : null;
}
