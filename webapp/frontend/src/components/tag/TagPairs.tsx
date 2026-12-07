import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import RankTable, { type RankColumn } from '../ranking/RankTable';
import Footnotes, { FootnoteRef } from '../ui/Footnotes';
import { DASH, formatInt } from '../../utils/format';
import { sortBy, type Sort } from '../../utils/rankingQuery';

/**
 * 함께 쓰이는 태그(분석 페이지에서 옮김, 2026-12-06). 순서는 예전처럼 '우연히 겹칠 때보다 몇 배'지만, 그 조합 작품 중 100위 안 편수 · 비율을
 * 옆에 둔다 — 배수만 있으면 1위 '피폐 + 후회'(14편 중 100위 안 0편)가 잘 되는 조합처럼 읽혔다. 그날 목록 하나로 센다(기간과 무관).
 */

export interface TagCombo { tags: string[]; count: number; lift: number; top100: number }
export interface TagPairsResponse { shown_total: number; shown_top100: number; pairs: TagCombo[]; triples: TagCombo[] }

type Key = 'lift' | 'count' | 'top_share';
const pct = (v: number) => `${Math.round(v * 100)}%`;

export default function TagPairs({ data, date }: { data: TagPairsResponse; date: string }) {
  const [size, setSize] = useState<2 | 3>(2);
  const [sort, setSort] = useState<Sort<Key>>({ key: 'lift', direction: 'descending' });
  const p0 = data.shown_top100 / Math.max(1, data.shown_total);
  const list = size === 2 ? data.pairs : data.triples;
  const rows = useMemo(() => sortBy(list, c => (sort.key === 'top_share' ? c.top100 / c.count : c[sort.key]), sort.direction,
    c => list.indexOf(c)), [list, sort]);

  const notes = [
    { id: 'p-lift', content: size === 2
      ? '함께 달리는 정도 = 두 태그를 함께 단 작품 수 ÷ 우연히 겹칠 기댓값(두 태그 작품 수의 곱 ÷ 목록 편수). 거의 같은 뜻으로 겹치는 짝은 뺐다.'
      : '함께 달리는 정도 = 세 태그를 함께 단 작품 수 ÷ 그 안의 가장 강한 두 태그 짝으로 기대되는 수.' },
    { id: 'p-top', content: `100위 안 = 이 조합 작품 중 그날 100위 안에 든 편수. 전체 ${pct(p0)}(${formatInt(data.shown_top100)} ÷ ${formatInt(data.shown_total)}편). 편수가 적어 몇 편 차이로 크게 흔들린다.` },
  ];
  const columns: RankColumn<TagCombo>[] = [
    { key: 'tags', header: '조합', width: 'minmax(0,1.6fr)', render: c => (
      <span className="tag-combo">{c.tags.map((t, i) => (
        <span key={t}>{i > 0 ? <i> + </i> : null}<Link to={`/novels/rankings/${date}?tag=${encodeURIComponent(t)}`} onClick={e => e.stopPropagation()}>{t}</Link></span>
      ))}</span>) },
    { key: 'count', header: '작품 수', width: 'minmax(80px,0.6fr)', sortKey: 'count', render: c => `${formatInt(c.count)}편` },
    { key: 'lift', header: '함께 달리는 정도', aside: <FootnoteRef id="p-lift" n={1} />, width: 'minmax(140px,0.8fr)', sortKey: 'lift', render: c => `${c.lift.toFixed(1)}배` },
    { key: 'top', header: '100위 안', aside: <FootnoteRef id="p-top" n={2} />, width: 'minmax(120px,0.8fr)', sortKey: 'top_share',
      render: c => <span className={c.top100 / c.count < p0 ? 'tag-combo__low' : undefined}>{c.top100}편 · {c.count ? pct(c.top100 / c.count) : DASH}</span> },
  ];

  return (
    <section className="tag-pairs" aria-label="함께 쓰이는 태그">
      <div className="rank-toolbar">
        <h2 className="rank-toolbar__title">함께 쓰이는 태그<span className="rank-toolbar__count">{size === 2 ? '10편 이상' : '6편 이상'}</span></h2>
        <div className="text-toggle" role="radiogroup" aria-label="조합 크기">
          {([2, 3] as const).map(n => (
            <button key={n} type="button" role="radio" aria-checked={size === n} className={size === n ? 'is-on' : undefined} onClick={() => setSize(n)}>{n === 2 ? '두 태그' : '세 태그'}</button>
          ))}
        </div>
      </div>
      <RankTable<TagCombo> ariaLabel="함께 쓰이는 태그" rows={rows} rowKey={c => c.tags.join('+')} columns={columns} rowHeight={48} notes={notes}
        sort={sort} onSort={k => setSort(s => (s.key === k ? { key: s.key, direction: s.direction === 'descending' ? 'ascending' : 'descending' } : { key: k as Key, direction: 'descending' }))}
        renderMobileRow={c => (
          <div className="rank-mrow rank-mrow--plain"><div className="rank-mrow__main"><span className="rank-title">{c.tags.join(' + ')}</span>
            <p className="mrow-facts"><span>{formatInt(c.count)}편</span><span>함께&nbsp;<b>{c.lift.toFixed(1)}배</b></span><span>100위&nbsp;안&nbsp;<b>{c.top100}편&nbsp;·&nbsp;{pct(c.top100 / c.count)}</b></span></p></div></div>
        )}
        emptyText="함께 쓰인 횟수가 충분한 조합이 없습니다." />
      <Footnotes notes={notes} />
    </section>
  );
}
