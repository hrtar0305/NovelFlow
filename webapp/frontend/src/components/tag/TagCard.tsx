import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import Sparkline from '../ui/Sparkline';
import { formatDateKo, formatRatio } from '../../utils/format';
import { MIN_WORKS } from '../../utils/tagZones';
import type { RankingNovel } from '../../utils/rankingQuery';

/**
 * 태그 한 장(행 펼침, 2026-12-06) — 예전 펼침은 14일 순위선이었는데 상위 태그는 순위가 거의 안 움직여 늘 일직선이었다.
 * 30일 인기 점수 선 · 이 태그에서 추천비 · 초반 잔류가 높은 작품 · 함께 달면 100위 안 비율이 높은 태그를 한 줄에 둔다.
 * 작품 재료는 그날 일간 랭킹 목록(펼칠 때 한 번 받는다, 하루 캐시).
 */

export type Loadable<T> = T | 'loading' | 'error';
export interface ShareLine { values: (number | null)[]; from: string; to: string }

interface Props {
  tag: string;
  line: Loadable<ShareLine | null>;
  novels: Loadable<RankingNovel[]>;
  novelsHref: string;
  novelHref: (id: string) => string;
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;   // 자리 고정 — 15.7% 와 15% 가 섞였다
const TOP = 3;

export default function TagCard({ tag, line, novels, novelsHref, novelHref }: Props) {
  const facts = useMemo(() => {
    if (!Array.isArray(novels)) return null;
    const mine = novels.filter(n => !n.failed && n.Tags.includes(tag));
    const by = (f: (n: RankingNovel) => number | null | undefined) => mine
      .filter(n => f(n) != null).sort((a, b) => f(b)! - f(a)! || a.Ranking - b.Ranking).slice(0, TOP);
    // 함께 단 태그별로 이 태그 작품 중 몇 편 · 그중 100위 안 몇 편. 5편 이상만, 100위 안 비율 순.
    const co = new Map<string, { n: number; top: number }>();
    for (const n of mine) for (const t of n.Tags) {
      if (t === tag) continue;
      const c = co.get(t) ?? { n: 0, top: 0 };
      c.n += 1;
      c.top += n.Ranking <= 100 ? 1 : 0;
      co.set(t, c);
    }
    const partners = [...co.entries()].filter(([, c]) => c.n >= MIN_WORKS)
      .sort((a, b) => b[1].top / b[1].n - a[1].top / a[1].n || b[1].n - a[1].n).slice(0, TOP);
    const top = mine.filter(n => n.Ranking <= 100).length;
    return { n: mine.length, top, like: by(n => n.like_to_view_ratio), early: by(n => n.EarlyRetentionRate), partners };
  }, [novels, tag]);

  const go = <Link to={novelsHref} className="row-expand__go" onClick={e => e.stopPropagation()}>'{tag}' 작품 보기</Link>;
  const works = (title: string, list: RankingNovel[], value: (n: RankingNovel) => string) => (
    <div className="tag-card__col">
      <h4>{title}</h4>
      {list.length ? <ol>{list.map(n => (
        <li key={n.ID}><Link to={novelHref(n.ID)} onClick={e => e.stopPropagation()}><span className="tag-card__rank">{n.Ranking}위</span> {n.Title}</Link> <b>{value(n)}</b></li>
      ))}</ol> : <p className="tag-card__none">값이 있는 작품이 없습니다.</p>}
    </div>
  );

  return (
    <div className="row-expand row-expand--tag tag-card">
      <div className="tag-card__col tag-card__line">
        <h4>인기 점수 흐름</h4>
        {line === 'loading' ? <p className="tag-card__none">불러오는 중</p>
          : line === 'error' || !line || !line.values.some(v => v != null) ? <p className="tag-card__none">기록이 없습니다.</p>
          : (() => {
            const vals = line.values.filter((v): v is number => v != null);
            return (
              <>
                <Sparkline values={line.values} width={220} height={44} label={`${tag} 인기 점수 추이`} />
                <div className="row-expand__cap"><span>{formatDateKo(line.from)}</span><span>{formatDateKo(line.to)}</span></div>
                <p className="tag-card__sub">{formatRatio(vals[0])} → <b>{formatRatio(vals.at(-1)!)}</b></p>
              </>
            );
          })()}
      </div>
      {novels === 'loading' ? <p className="tag-card__none tag-card__wide">작품을 불러오는 중</p>
        : novels === 'error' || !facts ? <p className="tag-card__none tag-card__wide">작품 목록을 불러오지 못했습니다.</p>
        : (
          <>
            {works('추천비 높은 작품', facts.like, n => pct(n.like_to_view_ratio!))}
            {works('초반 잔류 높은 작품', facts.early, n => pct(n.EarlyRetentionRate!))}
            <div className="tag-card__col">
              <h4>함께 달면 100위 안이 많은 태그</h4>
              {facts.partners.length ? <ol>{facts.partners.map(([t, c]) => (
                <li key={t}><span>{t}</span> <b>{c.top}/{c.n}편</b></li>
              ))}</ol> : <p className="tag-card__none">함께 단 작품이 {MIN_WORKS}편 이상인 태그가 없습니다.</p>}
              <p className="tag-card__sub">이 태그 전체 {facts.top}/{facts.n}편</p>
            </div>
          </>
        )}
      {go}
    </div>
  );
}
