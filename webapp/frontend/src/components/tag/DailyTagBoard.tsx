import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Search as SearchIcon } from 'react-bootstrap-icons';
import Footnotes, { FootnoteRef } from '../ui/Footnotes';
import { SkeletonBox, SkeletonRows, Stale } from '../ui/Loading';
import RankTable, { type RankColumn } from '../ranking/RankTable';
import TagTerrainMap, { type MapPoint } from './TagTerrainMap';
import { useIsMobile } from '../../hooks/useIsMobile';
import {
  DEFAULT_TAG_SORT, MIN_WORKS, ZONE_LABEL, ZONE_ORDER, nextTagSort, populationLabel, shareNoteText, sharePct, zoneNoteText, sortTags, withZones, zoneCounts, zoneLines,
  type DailyTag, type TagPool, type TagSort, type TagSortKey, type ZonedTag, type ZoneKey,
} from '../../utils/tagZones';
import { DASH, formatInt, formatRatio } from '../../utils/format';

/**
 * 태그 순위판 — 구역 칩 → 지형 지도 → 표(상위 50 + 전체 보기) → 각주. 데일리 태그 랭킹과 2026~ 공모전 태그 랭킹(일간 500위 안)이 같이 쓴다.
 * **규모와 성과를 나눈다**(2026-12-06): 규모 = 작품 수(비중) · 인기 점수, 성과 = 100위 안 비율 · 초반/최신 잔류 · 추천비 중앙값.
 * 인기 점수는 작품 수와 순위상관 0.91 이라(상위 20개가 같다) 표가 매일 '판타지가 많다'만 말했다 — 기본 정렬은 구역 순(성과 판정)이다.
 * 구역은 우연 범위 밖일 때만, 재료는 최근 7일 합산(pool, 데일리만 — 공모전은 그날 하루). 대표 작품 열은 태그 한 장(펼침)으로 옮겼다.
 */

type Zone = 'all' | ZoneKey;
type Row = ZonedTag<DailyTag>;

/** none = 구역이 없을 때 쓸 말 */
export const ZoneName = ({ zone, none = '–' }: { zone: ZoneKey | null; none?: string }) => (zone
  ? <span className={`zone-name zone-name--${zone}`}><i className="zone-dot" aria-hidden="true" />{ZONE_LABEL[zone]}</span>
  : <span className="zone-name zone-name--none">{none}</span>);

/** 열 머리 위 작은 묶음 이름(규모 · 성과) */
const Group = ({ name, children }: { name: string; children: ReactNode }) => <span className="col-group"><small>{name}</small>{children}</span>;

const pct = (v: number | null | undefined, digits = 0) => (v == null ? DASH : `${(v * 100).toFixed(digits)}%`);

interface DailyTagBoardProps {
  tags: DailyTag[];
  /** 최근 7일 합산 판정 재료 — 없으면 그날 하루로 판정한다. */
  pool?: TagPool | null;
  loading: boolean;
  error: string | null;
  /** 날짜가 바뀌면 펼친 행을 닫는다. */
  resetKey: string | undefined;
  /** 인기 점수의 재료 이름(데일리 '랭킹 점수', 공모전 '조회 증가')과 그 뜻 한 줄 */
  scoreLabel: string;
  scoreNote: ReactNode;
  ariaLabel: string;
  emptyText: string;
  /** 있으면 행을 눌러 펼친다. */
  renderExpanded?: (t: Row) => ReactNode;
  onOpenTag?: (tag: string | null) => void;
}

export default function DailyTagBoard({
  tags, pool, loading, error, resetKey, scoreLabel, scoreNote, ariaLabel, emptyText, renderExpanded, onOpenTag,
}: DailyTagBoardProps) {
  const [sort, setSort] = useState<TagSort>(DEFAULT_TAG_SORT);
  const [zone, setZone] = useState<Zone>('all');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [openTag, setOpenTagState] = useState<string | null>(null);
  const mobile = useIsMobile();
  const toolbarRef = useRef<HTMLDivElement>(null);

  const setOpenTag = useCallback((tag: string | null) => { setOpenTagState(tag); onOpenTag?.(tag); }, [onOpenTag]);
  useEffect(() => { setOpenTagState(null); }, [resetKey]);

  const basis = tags[0] ?? null;
  const zoneBasis = pool?.basis ?? basis;
  const days = pool?.days ?? 1;
  const lines = zoneLines(zoneBasis);
  const all = basis?.perf_all;
  const shownToday = basis?.shown_total ?? basis?.ranked_total ?? null;
  // 각주 = 열 순서대로 그 값의 식. 숫자는 그날 값으로 채운다.
  const notes = useMemo(() => {
    const n = populationLabel(basis);
    const vs = (v: number | null | undefined, digits = 0) => (v != null ? ` 태그 구분 없이 ${pct(v, digits)}.` : '');
    const only = '순위권에 든 작품만의 값이라 \'이 태그를 달면 높다\'는 뜻은 아니다.';
    return [
      { id: 'count', content: <>작품 수 = {n} 중 이 태그를 단 작품 수(그날). 옆 작은 숫자 = 비중(작품 수 ÷ {formatInt(shownToday)}편).</> },
      { id: 'score', content: <>인기 점수 = 이 태그 작품들의 {scoreLabel} 합 ÷ {n} 전체의 {scoreLabel} 합. {scoreNote} 작품 수와 거의 같은 순서라 규모로 묶었다.</> },
      { id: 'share', content: shareNoteText(zoneBasis, days) },
      { id: 'early', content: `초반 잔류 = 이 태그 작품들의 초반 잔류(30화 조회 ÷ 1화 조회) 중앙값.${vs(all?.early)} 30화 미만 작품은 빠지고, 값이 있는 작품이 ${MIN_WORKS}편 미만이면 –. ${only}` },
      { id: 'recent', content: `최신 잔류 = 최신화 조회 ÷ 30화 전 회차 조회의 중앙값.${vs(all?.recent)}` },
      { id: 'like', content: `추천비 = 추천 ÷ 조회의 중앙값.${vs(all?.like, 1)}` },
      { id: 'zone', content: `${zoneNoteText(zoneBasis, days) ?? ''} 표의 기본 순서 = 100위 안 비율이 전체에서 떨어진 정도 ÷ 그 크기의 우연 흔들림(큰 순) — 구역이 붙은 태그가 위아래 끝에 모인다.` },
    ];
  }, [basis, zoneBasis, days, all, shownToday, scoreLabel, scoreNote]);
  const ref = (id: string) => <FootnoteRef id={id} n={notes.findIndex(x => x.id === id) + 1} />;

  const zoned = useMemo(() => withZones(tags, pool), [tags, pool]);
  const counts = useMemo(() => zoneCounts(zoned), [zoned]);
  const hasZones = lines != null;
  const activeZone: Zone = hasZones ? zone : 'all';
  const q = search.trim().toLowerCase();
  const rows = useMemo(() => sortTags(
    zoned.filter(t => (activeZone === 'all' || t.zone === activeZone) && (!q || t.tag.toLowerCase().includes(q))), sort,
  ), [zoned, activeZone, q, sort]);
  const mapRows = useMemo<MapPoint[]>(() => zoned.filter(t => t.share != null && t.top != null && t.n >= MIN_WORKS)
    .map(t => ({ tag: t.tag, zone: t.zone, n: t.n, share: t.share!, top: t.top! })), [zoned]);
  const matches = useMemo(() => (activeZone !== 'all' || q ? new Set(rows.map(r => r.tag)) : null), [rows, activeZone, q]);
  // 칩의 대표 태그: 구역마다 작품 수 상위 3개
  const leaders = useMemo(() => Object.fromEntries(ZONE_ORDER.map(z => [z,
    zoned.filter(t => t.zone === z).sort((a, b) => b.n - a.n).slice(0, 3).map(t => t.tag)])) as Record<ZoneKey, string[]>, [zoned]);

  const scrollToToolbar = () => {
    const el = toolbarRef.current;
    if (el && el.getBoundingClientRect().top < 0) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 72 });
  };
  const applySearch = (v: string) => { setSearch(v); scrollToToolbar(); };
  const submitSearch = (e: FormEvent) => { e.preventDefault(); applySearch(searchInput.trim()); };
  // 지도의 점 = 그 태그의 펼침 열기/닫기(2026-10-18).
  const pickFromMap = useCallback((tag: string) => {
    if (renderExpanded) setOpenTag(openTag === tag ? null : tag);
  }, [renderExpanded, openTag, setOpenTag]);

  const strongIf = (keys: TagSortKey[], v: ReactNode) => (keys.includes(sort.key) ? <b className="rank-strong">{v}</b> : v);
  const shareText = (t: Row) => (t.share == null ? DASH : sharePct(t.share, t.ranked_total));
  const weight = (t: Row) => (shownToday ? <small className="rank-sub">{Math.round((t.count / shownToday) * 100)}%</small> : null);

  const columns: RankColumn<Row>[] = [
    { key: 'tag', header: '태그', width: 'minmax(0,1.1fr)', render: t => <span className="rank-title">{t.tag}</span> },
    { key: 'count', header: <Group name="규모">작품 수</Group>, aside: ref('count'), width: 'minmax(96px,0.8fr)', sortKey: 'count', render: t => <>{strongIf(['count'], formatInt(t.count))} {weight(t)}</> },
    { key: 'score', header: '인기 점수', aside: ref('score'), width: 'minmax(92px,0.7fr)', sortKey: 'score_share', render: t => strongIf(['score_share'], formatRatio(t.score_share)) },
    { key: 'share', header: <Group name={`성과${days > 1 ? ` · 최근 ${days}일` : ''}`}>100위 안 비율</Group>, aside: ref('share'), width: 'minmax(124px,0.9fr)', sortKey: 'top_share', render: t => strongIf(['top_share'], shareText(t)) },
    { key: 'early', header: '초반 잔류', aside: ref('early'), width: 'minmax(88px,0.7fr)', sortKey: 'early_median', render: t => strongIf(['early_median'], pct(t.early_median)) },
    { key: 'recent', header: '최신 잔류', aside: ref('recent'), width: 'minmax(88px,0.7fr)', sortKey: 'recent_median', render: t => strongIf(['recent_median'], pct(t.recent_median)) },
    { key: 'like', header: '추천비', aside: ref('like'), width: 'minmax(80px,0.6fr)', sortKey: 'like_median', render: t => strongIf(['like_median'], pct(t.like_median, 1)) },
    { key: 'zone', header: '구역', aside: ref('zone'), width: 'minmax(112px,0.8fr)', sortKey: 'zone', render: t => <ZoneName zone={t.zone} /> },
  ];

  const mobileRow = (t: Row) => (
    <div className="rank-mrow rank-mrow--plain">
      <div className="rank-mrow__main">
        <span className="rank-title">{t.tag}</span>
        <p className="mrow-facts">{t.zone ? <span><ZoneName zone={t.zone} /></span> : null}<span>작품&nbsp;<b>{formatInt(t.count)}</b></span><span>100위&nbsp;안&nbsp;<b>{shareText(t)}</b></span>
          <span>잔류&nbsp;<b>{pct(t.early_median)}</b>·<b>{pct(t.recent_median)}</b></span><span>추천비&nbsp;<b>{pct(t.like_median, 1)}</b></span></p>
      </div>
    </div>
  );

  const filtered = activeZone !== 'all' || q !== '';
  const ready = !error && tags.length > 0;
  const firstLoad = loading && !error && tags.length === 0;
  const outside = tags.length - ZONE_ORDER.reduce((a, z) => a + counts[z], 0);
  // 폰에서는 지도를 두지 않는다(2026-10-19) — 칩이 요약을 맡는다.
  const map = mobile ? null : ready && lines && mapRows.length > 0 ? (
    <Stale loading={loading}><section className="tag-map" aria-label="태그 분포도">
      <TagTerrainMap rows={mapRows} lines={lines} active={openTag} matches={matches} onPick={pickFromMap}
        xName={days > 1 ? `작품 수(${days}일 평균)` : '작품 수'} />
    </section></Stale>
  ) : firstLoad ? (
    <section className="tag-map" aria-hidden="true"><SkeletonBox className="tag-map__chart" /></section>
  ) : null;

  return (
    <>
      {ready && hasZones ? (
        <Stale loading={loading}><div className="zone-chips" role="radiogroup" aria-label="구역">
          <button type="button" role="radio" aria-checked={zone === 'all'} className={`zone-chip${zone === 'all' ? ' is-on' : ''}`} onClick={() => setZone('all')}>
            <span className="zone-chip__name">전체</span> <span className="zone-chip__n">{formatInt(tags.length)}</span>
            <span className="zone-chip__lead" title="100위 안 비율이 우연 범위 안이거나 작품이 5편 미만인 태그">우연 범위 안 {formatInt(outside)}</span>
          </button>
          {ZONE_ORDER.map(z => (
            <button key={z} type="button" role="radio" aria-checked={zone === z} className={`zone-chip zone-name--${z}${zone === z ? ' is-on' : ''}`} onClick={() => setZone(zone === z ? 'all' : z)}>
              <span className="zone-chip__name"><i className="zone-dot" aria-hidden="true" />{ZONE_LABEL[z]}</span> <span className="zone-chip__n">{formatInt(counts[z])}</span>
              <span className="zone-chip__lead">{leaders[z].length ? leaders[z].join(' · ') : '없음'}</span>
            </button>
          ))}
        </div></Stale>
      ) : firstLoad ? (
        <div className="zone-chips">{[96, 280, 280, 280].map((w, i) => <SkeletonBox key={i} className="zone-chip" style={{ width: w, maxWidth: '100%', height: 61 }} />)}</div>
      ) : null}
      {map}

      <div className="rank-toolbar" ref={toolbarRef}>
        <h2 className="rank-toolbar__title">
          태그 순위
          {filtered ? <span className="rank-toolbar__count">조건에 맞는 <b>{formatInt(rows.length)}</b>개</span> : null}
        </h2>
        <form className="toolbar-searchform" role="search" onSubmit={submitSearch}>
          <input className="toolbar-search" type="search" placeholder="태그 검색" aria-label="태그 검색"
            value={searchInput} onChange={e => { setSearchInput(e.target.value); if (e.target.value === '' && search) applySearch(''); }} />
          <button type="submit" className="toolbar-searchbtn" aria-label="검색"><SearchIcon size={15} aria-hidden="true" /></button>
        </form>
      </div>

      {error ? <p className="empty-line">{error} <button type="button" className="link-button" onClick={() => window.location.reload()}>다시 시도</button></p>
        : firstLoad ? <SkeletonRows />
        : (
          <Stale loading={loading}><RankTable ariaLabel={ariaLabel} notes={notes} rows={rows} rowKey={t => t.tag} columns={columns} rowHeight={52} compactBelow={1040}
            sort={sort} onSort={k => setSort(s => nextTagSort(s, k as TagSortKey))}
            {...(renderExpanded ? {
              expandedKey: openTag,
              onToggleRow: (t: Row) => setOpenTag(openTag === t.tag ? null : t.tag),
              renderExpanded,
            } : {})}
            collapseAfter={50} expandOnMobile
            renderMobileRow={mobileRow}
            emptyText={tags.length === 0 ? emptyText : '조건에 맞는 태그가 없습니다.'} /></Stale>
        )}

      {ready ? <Footnotes notes={notes} /> : null}
    </>
  );
}
