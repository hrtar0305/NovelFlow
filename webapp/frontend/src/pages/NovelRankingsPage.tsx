import { missingDateState } from '../utils/format';
import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { isValid, parseISO } from 'date-fns';
import { getAvailableDates, getNovelRankingsByDate } from '../services/api';
import PageTitle from '../components/ui/PageTitle';
import DateNav from '../components/ui/DateNav';
import TagLinks from '../components/ui/TagLinks';
import ChangeMark from '../components/ui/ChangeMark';
import Footnotes, { FootnoteRef } from '../components/ui/Footnotes';
import NovelCover from '../components/NovelCover';
import Showcase, { ShowcaseSkeleton, type ShowcaseItem } from '../components/ranking/Showcase';
import { useIsMobile } from '../hooks/useIsMobile';
import { SkeletonRows, Stale } from '../components/ui/Loading';
import FilterDrawer from '../components/ranking/FilterDrawer';
import AppliedFilters from '../components/ranking/AppliedFilters';
import RankToolbar from '../components/ranking/RankToolbar';
import RankTable, { type RankColumn } from '../components/ranking/RankTable';
import NovelRowExpand from '../components/ranking/NovelRowExpand';
import {
  DEFAULT_SORT, EMPTY_FILTER, SERIAL_STATUS_NOTICE, activeFilterCount, hasStatusData, statusCounts, applyRankingFilter, nextSort, normalizeNovels, sortRankings, tagCounts, toggleTag,
  type RankingFilter, type RankingNovel, type SortConfig, type SortKey,
} from '../utils/rankingQuery';
import { formatInt, formatRatio } from '../utils/format';
import { previousCalendarDay } from '../utils/currentRank';

// 잔류율 산식은 책 주석처럼 표 아래에 두고, 열 이름 옆 작은 번호로 잇는다 — 머리글 아래에 두면
// 그 두 열만 머리글이 높아져 어색했다. 추천비는 이름으로 뜻이 전해져 설명을 두지 않는다.
const NOTES = [
  { id: 'early', content: <>초반 잔류 = 30화 조회수 ÷ 1화 조회수</> },
  { id: 'recent', content: <>최신 잔류 = 최신화 조회수 ÷ 30화 전 조회수</> },
];

/** 수집 실패 행은 오류 원문 대신 '수집 실패 (ID)' — 상세 페이지는 직전 정상 기록을 보여 준다(2026-12-06). */
const titleOf = (n: RankingNovel) => (n.failed ? `수집 실패 (${n.ID})` : n.Title || '(제목 없음)');
const toShowcase = (n: RankingNovel, stat: ReactNode, jump: number | null = null): ShowcaseItem => ({
  id: n.ID, href: `/novels/${n.ID}`, title: titleOf(n), cover: n.ThumbnailURL, author: n.AuthorName, rank: n.Ranking, stat, jump,
});

/** '500위 안 377편(성인작 제외)' — 순위 번호는 500까지인데 보이는 편수만 적으면 어긋나 보였다(태그 랭킹 머리말과 같은 꼴, 2026-12-06).
 *  범위는 그날 가장 큰 순위 번호(500). 빈 순위는 숨긴 성인작이다(자리표시 행은 순위 · 점수가 있어 목록에 남는다). */
const rankedLabel = (rows: RankingNovel[]) => {
  const range = rows.reduce((m, n) => Math.max(m, n.Ranking || 0), 0);
  if (!range) return '상위 500위';
  return rows.length < range ? `상위 ${formatInt(range)}위 안 ${formatInt(rows.length)}편(성인작 제외)` : `상위 ${formatInt(range)}편`;
};
/** 작가 ID '0'(2025-07-20 이전 기록 · 수집 실패 행)은 작가 페이지가 없다 — 링크하면 '기록이 없습니다'로 갔다(공모전 표와 같은 규칙). */
const hasAuthorPage = (n: RankingNovel) => n.AuthorID != null && String(n.AuthorID) !== '' && String(n.AuthorID) !== '0';

export default function NovelRankingsPage() {
  const { date: dateParam } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const [dates, setDates] = useState<Set<string>>(new Set());
  const [rows, setRows] = useState<RankingNovel[]>([]);
  const [loading, setLoading] = useState(true);
  // 폰에서는 쇼케이스를 그리지 않는다 — 표지 원본 10장(약 3.6MB)이 모바일 첫 화면 시간을 정했고, 폰에서는 표가 곧 목록이다(사용자 2026-10-19).
  const mobile = useIsMobile();
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RankingFilter>(() => {
    const tag = params.get('tag');
    return tag ? { ...EMPTY_FILTER, tags: [tag] } : EMPTY_FILTER;
  });
  const [sort, setSort] = useState<SortConfig>(DEFAULT_SORT);
  const [drawer, setDrawer] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    getAvailableDates()
      .then(r => setDates(new Set<string>(r.data.available_dates || [])))
      .catch(() => { setError('수집일 목록을 불러오지 못했습니다.'); setLoading(false); });
  }, []);

  useEffect(() => {
    if (dates.size === 0) return;
    const latest = [...dates].sort().at(-1)!;
    if (!dateParam || !isValid(parseISO(dateParam)) || !dates.has(dateParam)) {
      navigate(`/novels/rankings/${latest}${params.get('tag') ? `?tag=${encodeURIComponent(params.get('tag')!)}` : ''}`, { replace: true, state: missingDateState(dateParam) });
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOpenId(null);
    getNovelRankingsByDate(dateParam)
      .then(r => { if (!cancelled) setRows(normalizeNovels(r.data.message ? [] : r.data)); })
      .catch(() => { if (!cancelled) { setRows([]); setError('랭킹을 불러오지 못했습니다.'); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [dateParam, dates, navigate, params]);

  // 입력은 즉시 반영하고 500행 필터·정렬만 늦춘다(제어 입력을 트랜지션으로 갱신하면 글자가 밀린다).
  const deferredFilter = useDeferredValue(filter);
  const isPending = deferredFilter !== filter;

  const result = useMemo(() => applyRankingFilter(rows, deferredFilter), [rows, deferredFilter]);
  const sorted = useMemo(() => sortRankings(result.items, sort), [result.items, sort]);
  const stats = useMemo(() => tagCounts(rows), [rows]);
  const statusStats = useMemo(() => statusCounts(rows), [rows]);
  const statusAvailable = useMemo(() => hasStatusData(rows), [rows]);
  // 상태를 골랐는데 그날 기록이 없으면(2026-09-05 이전) 결과 0의 이유를 그대로 적는다.
  const statusBlocked = (filter.statuses ?? []).length > 0 && !statusAvailable && rows.length > 0;
  const hit = useMemo(() => new Set(filter.rule ? [] : filter.tags), [filter]);
  const onTag = useCallback((t: string) => setFilter(toggleTag(filter, t)), [filter]);

  // 쇼케이스는 고른 날짜의 표에서 바로 고른다 — 날짜 선택이 쇼케이스 위에 있어 날짜를 바꾸면 쇼케이스도 바뀌길 기대한다
  // (사용자 검토 2026-10-03). 목록 응답에 순위·변동이 다 있어 따로 부를 API 도 없다(전에는 최신일 쇼케이스 API 를 따로 불렀다).
  const showcase = useMemo(() => {
    const byRank = [...rows].sort((a, b) => a.Ranking - b.Ranking);
    const movers = rows.filter(n => typeof n.rank_change === 'number' && n.rank_change > 0)
      .sort((a, b) => (b.rank_change as number) - (a.rank_change as number) || a.Ranking - b.Ranking);
    return {
      top: byRank.slice(0, 5).map(n => toShowcase(n, <>점수 {formatInt(n.Score)}</>)),
      movers: movers.slice(0, 5).map(n => toShowcase(n, null, n.rank_change as number)),
      hasCover: rows.some(n => n.ThumbnailURL),
    };
  }, [rows]);

  // 그날 새로 든 작품 수(전날 목록에 없던 작품 — 변동 열의 NEW). 전날을 수집하지 않았으면 모두 NEW 라 세지 않는다(2026-12-06).
  const newCount = useMemo(() => {
    if (!dateParam || rows.length === 0 || !dates.has(previousCalendarDay(dateParam))) return null;
    return rows.filter(n => n.rank_change === 'New').length;
  }, [rows, dateParam, dates]);

  const strongIf = (keys: SortKey[], v: ReactNode) => (keys.includes(sort.key) ? <b className="rank-strong">{v}</b> : v);

  const columns: RankColumn<RankingNovel>[] = [
    { key: 'rank', header: '순위', width: '48px', sortKey: 'Ranking',
      render: n => <span className={`rank-num${n.Ranking <= 3 ? ' is-top' : ''}`}>{n.Ranking}</span> },
    { key: 'chg', header: '변동', width: '44px', sortKey: 'rank_change', render: n => <ChangeMark value={n.rank_change} /> },
    // 표지는 제목 열 안에 둔다 — 따로 열을 두면 머리글 없는 표지 칸이 빈 '제목' 열처럼 보였다.
    { key: 'title', header: '제목', width: 'minmax(0,1fr)',
      render: n => (
        <span className="rank-titlecell">
          <span className="rank-cover"><NovelCover url={n.ThumbnailURL} title={n.Title} imageClassName="rank-cover__img" placeholder /></span>
          <Link to={`/novels/${n.ID}`} className={n.failed ? 'rank-title rank-title--muted' : 'rank-title'} onClick={e => e.stopPropagation()}>{titleOf(n)}</Link>
        </span>
      ) },
    // 볼드: 순위·제목·작가는 늘, 숫자 열은 지금 정렬 기준인 것만. 순위는 점수로 매기므로
    // 순위순(기본)일 때도 점수를 볼드로 둔다.
    { key: 'author', header: '작가', width: '92px',
      // 좁은 열이라 긴 이름은 두 줄까지 글자 단위로 꺾이고 넘치면 잘린다(redesign.css .rank-table__td .rank-author) — title로 전체 이름을 보인다.
      render: n => hasAuthorPage(n) ? <Link to={`/authors/${n.AuthorID}`} className="rank-author" title={n.AuthorName} onClick={e => e.stopPropagation()}>{n.AuthorName}</Link> : <span className="rank-author" title={n.AuthorName}>{n.failed ? '–' : n.AuthorName || '(작자 미상)'}</span> },
    { key: 'score', header: '점수', width: '76px', sortKey: 'Score', render: n => strongIf(['Score', 'Ranking'], formatInt(n.Score)) },
    { key: 'eps', header: '회차', width: '54px', sortKey: 'Eps', render: n => strongIf(['Eps'], formatInt(n.Eps)) },
    { key: 'ratio', header: '추천비', width: '62px', sortKey: 'like_to_view_ratio', render: n => strongIf(['like_to_view_ratio'], formatRatio(n.like_to_view_ratio, 2)) },
    { key: 'early', header: '초반 잔류', aside: <FootnoteRef id="early" n={1} />, width: '72px', sortKey: 'EarlyRetentionRate', render: n => strongIf(['EarlyRetentionRate'], formatRatio(n.EarlyRetentionRate, 0)) },
    { key: 'recent', header: '최신 잔류', aside: <FootnoteRef id="recent" n={2} />, width: '72px', sortKey: 'RecentRetentionRate', render: n => strongIf(['RecentRetentionRate'], formatRatio(n.RecentRetentionRate, 0)) },
    { key: 'tags', header: '태그', width: 'minmax(0,1.3fr)', render: n => <TagLinks tags={n.Tags} highlighted={hit} onSelect={onTag} /> },
  ];

  const mobileRow = (n: RankingNovel) => (
    <div className="rank-mrow">
      <div className="rank-mrow__rank"><span className={`rank-num${n.Ranking <= 3 ? ' is-top' : ''}`}>{n.Ranking}</span><ChangeMark value={n.rank_change} /></div>
      <span className="rank-cover"><NovelCover url={n.ThumbnailURL} title={n.Title} imageClassName="rank-cover__img" placeholder /></span>
      <div className="rank-mrow__main">
        <Link to={`/novels/${n.ID}`} className={`rank-title rank-title--wrap${n.failed ? ' rank-title--muted' : ''}`}>{titleOf(n)}</Link>
        <p className="mrow-facts">{n.failed ? null : <span>{n.AuthorName}</span>}<span>점수&nbsp;<b>{formatInt(n.Score)}</b></span>{n.Eps != null ? <span>{formatInt(n.Eps)}화</span> : null}</p>
        <p className="mrow-facts"><span>추천비&nbsp;<b>{formatRatio(n.like_to_view_ratio, 2)}</b></span><span>초반&nbsp;<b>{formatRatio(n.EarlyRetentionRate, 0)}</b></span><span>최신&nbsp;<b>{formatRatio(n.RecentRetentionRate, 0)}</b></span></p>
        <TagLinks tags={n.Tags} highlighted={hit} onSelect={onTag} />
      </div>
    </div>
  );

  // 10열은 1160px 미만에서 제목 칸이 남지 않는다 — 그 폭부터 모바일 행(RankTable compactBelow)으로 그린다. 992 로 두었더니
  // 1000px 에서 제목 칸이 66px 라 4~8자만 보였다(1024 노트북 · iPad 가로, 2026-12-06 점검). 공모전 표도 1100 이다.
  return (
    <div className="page-shell novel-rankings-page">
      <PageTitle title="일간 랭킹"
        nav={<DateNav value={dateParam ?? null} availableDates={dates} onChange={d => navigate(`/novels/rankings/${d}`)} />}
        meta={`매일 밤 9시 갱신 · 노벨피아 7일 조회순 ${rankedLabel(rows)}${newCount != null ? ` · 새로 들어온 작품 ${formatInt(newCount)}편` : ''}`} sourceLink />

      {/* 표지를 받지 않던 날(2025 초)은 쇼케이스가 큰 회색 판 10장이 된다 — 표지가 하나도 없으면 그리지 않는다(2026-12-06). */}
      {error || mobile ? null : rows.length > 0 ? (showcase.hasCover ? <Stale loading={loading}><Showcase top={showcase.top} movers={showcase.movers} moversNote="전날보다 순위가 많이 오른 순" /></Stale> : null)
        : loading ? <ShowcaseSkeleton /> : null}

      {/* 급상승·신규 진입 탭은 두지 않는다 — 변동 열 내림차순이 곧 NEW → 상승 폭 순이다. */}
      <RankToolbar filter={filter} onChange={setFilter} count={activeFilterCount(filter)} shown={sorted.length} total={rows.length} onOpenFilter={() => setDrawer(true)} />
      <AppliedFilters filter={filter} onChange={setFilter} />

      <div className={isPending ? 'is-pending' : undefined}>
        {error ? <p className="empty-line">{error} <button type="button" className="link-button" onClick={() => window.location.reload()}>다시 시도</button></p>
          : loading && rows.length === 0 ? <SkeletonRows />
          : (
            <Stale loading={loading}><RankTable ariaLabel="일간 랭킹" notes={NOTES} compactBelow={1160} rowHeight={84} rows={sorted} rowKey={n => n.ID} columns={columns}
              // 폰에서는 100위까지만 펼친다(공모전과 같게, 나머지는 '전체 보기' — 사용자 2026-10-19).
              collapseAfter={mobile ? 100 : undefined} countUnit="편"
              sort={sort} onSort={k => setSort(s => nextSort(s, k as SortKey))}
              expandedKey={openId}
              onToggleRow={n => setOpenId(id => (id === n.ID ? null : n.ID))}
              expandFrom="title"
              renderExpanded={n => <NovelRowExpand novelId={n.ID} date={dateParam!} availableDates={dates} synopsis={n.Synopsis} />}
              renderMobileRow={mobileRow}
              emptyText={result.error ?? (statusBlocked ? SERIAL_STATUS_NOTICE : rows.length === 0 ? '이 날짜의 랭킹 데이터가 없습니다.' : '조건에 맞는 작품이 없습니다.')} /></Stale>
          )}
      </div>


      {!error && rows.length > 0 ? <Footnotes notes={NOTES} /> : null}

      <FilterDrawer open={drawer} onClose={() => setDrawer(false)} filter={filter} onChange={setFilter}
        tagStats={stats} resultCount={sorted.length} error={result.error}
        statusStats={statusStats} statusAvailable={statusAvailable} />
    </div>
  );
}
