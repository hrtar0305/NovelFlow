import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Search as SearchIcon } from 'react-bootstrap-icons';
import RankTable, { type RankColumn } from '../ranking/RankTable';
import Footnotes, { FootnoteRef } from '../ui/Footnotes';
import { SkeletonBox, SkeletonRows, Stale } from '../ui/Loading';
import TagTerrainMap, { type MapPoint } from './TagTerrainMap';
import { ZoneName } from './DailyTagBoard';
import { DEFAULT_ENTRY_SORT, MIN_ENTRY, entryBasis, entryRate, entryZone, sortEntryTags, type EntrySort, type EntrySortKey, type EntryTag } from '../../utils/contestEntryTags';
import { funnelRange, zoneLines } from '../../utils/tagZones';
import { nextSortOf } from '../../utils/rankingQuery';
import { useIsMobile } from '../../hooks/useIsMobile';
import { formatInt } from '../../utils/format';

const pct = (v: number | null) => (v == null ? '–' : `${(v * 100).toFixed(1)}%`);   // 자리 고정 — '60%' 와 '66.7%' 가 섞였다

/**
 * 공모전 태그 '전체 참여작' 보기 — 2026 공모전 태그의 **기본 보기**(2026-12-06). 참여작 3,547편 대비 500위 진입률은 표본이 커서 태그 차이가
 * 분명하다(TS 24.6% · 드라마 2.5%, 전체 10.8%) — 일간 500위 안 보기의 인기 점수는 상위 10편이 조회 증가의 42%를 가져 그 10편의 태그 목록에 가까웠다.
 * 지도(참여작 수 × 진입률, 우연 범위 깔때기) → 표(진입률 순). 구역 판정은 태그 랭킹과 같다(모집단 = 보이는 참여작, 100위 안 자리에 500위 진입).
 */
export default function EntryTagBoard({ tags, loading, error, worksHref }: {
  tags: EntryTag[]; loading: boolean; error: string | null; worksHref: (tag: string) => string;
}) {
  const [sort, setSort] = useState<EntrySort>(DEFAULT_ENTRY_SORT);
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const mobile = useIsMobile();
  const N = tags[0]?.entrants ?? 0;
  const pool = tags[0]?.pool ?? 500;
  const inAll = tags[0]?.entered_total ?? pool;   // 전체 진입 편수 — 성인작을 빼면 pool(500)보다 적다
  const lines = zoneLines(entryBasis(tags[0]));
  const rows = useMemo(() => sortEntryTags(q ? tags.filter(t => t.tag.toLowerCase().includes(q.toLowerCase())) : tags, sort), [tags, q, sort]);
  const mapRows = useMemo<MapPoint[]>(() => tags.filter(t => t.count >= MIN_ENTRY)
    .map(t => ({ tag: t.tag, zone: entryZone(t), n: t.count, share: t.entered / t.count, top: t.entered })), [tags]);
  const matches = useMemo(() => (q ? new Set(rows.map(r => r.tag)) : null), [rows, q]);
  const strongIf = (k: EntrySortKey, v: ReactNode) => (sort.key === k ? <b className="rank-strong">{v}</b> : v);

  const notes = [
    { id: 'e-count', content: `참여작 = 그날 참여작 ${formatInt(N)}편(삭제 제외) 중 이 태그를 단 작품 수. 2편 미만 태그는 제외.` },
    { id: 'e-share', content: `참여 비율 = 참여작 ÷ ${formatInt(N)}편.` },
    { id: 'e-in', content: `${pool}위 진입 = 이 태그 참여작 중 그날 일간 ${pool}위 안에 든 작품 수.` },
    { id: 'e-rate', content: `진입률 = ${pool}위 진입 ÷ 참여작. 전체 ${N ? pct(inAll / N) : ''} = ${formatInt(inAll)} ÷ ${formatInt(N)}(태그 구분 없이, 보이는 참여작 중 ${pool}위 안 비율). 참여작 ${MIN_ENTRY}편 미만 태그는 생략.` },
    { id: 'e-zone', content: lines
      ? `구역 — 진입률이 우연 범위(95%) 밖인 태그에만 붙인다. 범위는 전체 ${pct(lines.p0)}를 가운데 두고 참여작이 적을수록 넓다(${formatInt(lines.cut)}편 ${funnelRange(lines, lines.cut)}, 1,000편 ${funnelRange(lines, 1000)}). `
        + `대세: 참여작 ${formatInt(lines.cut)}편 이상 · 범위 위 / 상위권 약세: ${formatInt(lines.cut)}편 이상 · 범위 아래 / 숨은 강자: 참여작 ${MIN_ENTRY}~${formatInt(lines.cut - 1)}편 · ${pool}위 진입 4편 이상 · 범위 위.`
      : '구역 — 참여작 수가 적어 판정하지 않는다.' },
  ];
  const columns: RankColumn<EntryTag>[] = [
    { key: 'tag', header: '태그', width: 'minmax(0,1.3fr)', render: t => <span className="rank-title">{t.tag}</span> },
    { key: 'count', header: '참여작', aside: <FootnoteRef id="e-count" n={1} />, width: 'minmax(88px,0.9fr)', sortKey: 'count', render: t => strongIf('count', `${formatInt(t.count)}편`) },
    { key: 'share', header: '참여 비율', aside: <FootnoteRef id="e-share" n={2} />, width: 'minmax(96px,0.9fr)', render: t => pct(N ? t.count / N : null) },
    { key: 'in', header: `${pool}위 진입`, aside: <FootnoteRef id="e-in" n={3} />, width: 'minmax(104px,0.9fr)', sortKey: 'entered', render: t => strongIf('entered', `${formatInt(t.entered)}편`) },
    { key: 'rate', header: '진입률', aside: <FootnoteRef id="e-rate" n={4} />, width: 'minmax(88px,0.9fr)', sortKey: 'rate', render: t => strongIf('rate', pct(entryRate(t))) },
    { key: 'zone', header: '구역', aside: <FootnoteRef id="e-zone" n={5} />, width: 'minmax(112px,0.9fr)', render: t => <ZoneName zone={entryZone(t)} /> },
  ];
  const submit = (e: FormEvent) => { e.preventDefault(); setQ(input.trim()); };
  const ready = !error && tags.length > 0;

  return (
    <>
      {mobile ? null : ready && lines && mapRows.length ? (
        <Stale loading={loading}><section className="tag-map" aria-label="참여작 수와 진입률">
          <TagTerrainMap rows={mapRows} lines={lines} active={open} matches={matches} onPick={tag => setOpen(o => (o === tag ? null : tag))}
            xName="참여작 수" yName={`${pool}위 진입률`} topName={`${pool}위 진입`} />
        </section></Stale>
      ) : loading && tags.length === 0 ? <section className="tag-map" aria-hidden="true"><SkeletonBox className="tag-map__chart" /></section> : null}
      <div className="rank-toolbar">
        <h2 className="rank-toolbar__title">태그 순위{q ? <span className="rank-toolbar__count">조건에 맞는 <b>{formatInt(rows.length)}</b>개</span> : null}</h2>
        <form className="toolbar-searchform" role="search" onSubmit={submit}>
          <input className="toolbar-search" type="search" placeholder="태그 검색" aria-label="태그 검색" value={input}
            onChange={e => { setInput(e.target.value); if (e.target.value === '' && q) setQ(''); }} />
          <button type="submit" className="toolbar-searchbtn" aria-label="검색"><SearchIcon size={15} aria-hidden="true" /></button>
        </form>
      </div>
      {error ? <p className="empty-line">{error}</p>
        : loading && tags.length === 0 ? <SkeletonRows />
        : (
          <Stale loading={loading}><RankTable ariaLabel="전체 참여작 태그" notes={notes} rows={rows} rowKey={t => t.tag} columns={columns} rowHeight={52}
            sort={sort} onSort={k => setSort(s => nextSortOf(s, k as EntrySortKey, 'count' as EntrySortKey))}
            expandedKey={open} onToggleRow={t => setOpen(o => (o === t.tag ? null : t.tag))}
            renderExpanded={t => (
              <div className="row-expand row-expand--tag">
                <span>참여작 <b>{formatInt(t.count)}편</b> · {pool}위 진입 <b>{formatInt(t.entered)}편</b>{lines && t.count >= MIN_ENTRY ? <> · 이 크기의 우연 범위 {funnelRange(lines, t.count)}</> : null}</span>
                <Link to={worksHref(t.tag)} className="row-expand__go" onClick={e => e.stopPropagation()}>'{t.tag}' 작품 보기</Link>
              </div>
            )}
            collapseAfter={50} expandOnMobile
            renderMobileRow={t => (
              <div className="rank-mrow rank-mrow--plain"><div className="rank-mrow__main"><span className="rank-title">{t.tag}</span>
                <p className="mrow-facts">{entryZone(t) ? <span><ZoneName zone={entryZone(t)} /></span> : null}<span>참여작&nbsp;<b>{formatInt(t.count)}편</b></span><span>{pool}위&nbsp;진입&nbsp;<b>{formatInt(t.entered)}편</b></span><span>진입률&nbsp;<b>{pct(entryRate(t))}</b></span></p></div></div>
            )}
            emptyText={tags.length === 0 ? '이 날짜의 공모전 데이터가 없습니다.' : '조건에 맞는 태그가 없습니다.'} /></Stale>
        )}
      {ready ? <Footnotes notes={notes} /> : null}
    </>
  );
}
