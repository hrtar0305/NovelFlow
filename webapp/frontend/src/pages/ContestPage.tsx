import { missingDateState } from '../utils/format';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { isValid, parseISO } from 'date-fns';
import { getContestAvailableDates, getContestDataByDate, getContestShowcase } from '../services/api';
import ContestHeader from '../components/contest/ContestHeader';
import NovelCover from '../components/NovelCover';
import ChangeMark from '../components/ui/ChangeMark';
import TagLinks from '../components/ui/TagLinks';
import Footnotes, { FootnoteRef } from '../components/ui/Footnotes';
import FilterDrawer from '../components/ranking/FilterDrawer';
import Showcase, { ShowcaseSkeleton, type ShowcaseItem } from '../components/ranking/Showcase';
import { useIsMobile } from '../hooks/useIsMobile';
import { SkeletonRows, Stale } from '../components/ui/Loading';
import AppliedFilters from '../components/ranking/AppliedFilters';
import RankToolbar from '../components/ranking/RankToolbar';
import RankTable, { type RankColumn } from '../components/ranking/RankTable';
import NovelRowExpand from '../components/ranking/NovelRowExpand';
import AwardText from '../components/contest/AwardText';
import ColumnConditionEditor from '../components/ranking/ColumnConditionEditor';
import { applyColumnConditions, contestColumns, describeCondition, type ColumnCondition } from '../utils/columnConditions';
import { EMPTY_FILTER, activeFilterCount, applyRankingFilter, tagCounts, toggleTag, type RankingFilter } from '../utils/rankingQuery';
import {
  AWARD_ORDER, awardTier, CONTEST_DAILY_SORT, CONTEST_DEFAULT_SORT, isDeletedContestNovel, isFlatContestDay, nextContestSort, sortContestNovels,
  type ContestNovel, type ContestSort, type ContestSortKey,
} from '../utils/contestNovels';
import { formatInt, formatRatio } from '../utils/format';
import { LATEST_CONTEST_YEAR, contestConfig, deltaSpan, type ContestLate } from '../utils/contest';

/**
 * 공모전 작품 랭킹(2026-09-30 개편) — 일간 랭킹과 같은 문법(필터 서랍, 10열 표, 제목 칸 안 표지,
 * 왼쪽 정렬, 정렬 기준 볼드, 검색은 엔터로 적용). 탭은 두지 않는다 — 급상승은 변동 정렬, 수상작은
 * 필터 서랍의 '수상작만'으로 본다. 수상은 제목 위 작은 굵은 색 글자(AwardText, 2026-12-06).
 *
 * 2026 부터는 대표 순위가 일간 순위다(적재 때 확정한 DailyRank, `utils/contest.ts`). 본선 발표(수상 값이 생기기) 전에는
 * '수상작만'을 숨기고, 기성/신인 열·필터와 잔류율 두 열을 둔다. 쇼케이스는 일간 랭킹과 같은 배치(상위 5 +
 * 급상승 5)·같은 규칙(고른 날짜의 표에서) — 2025 의 시상대 배치는 수상작을 놓기 위한 것이라 일간 순위에는 맞지 않는다(사용자 검토 2026-10-03).
 */

const NOTES = [
  { id: 'crank', content: <>순위 = 공모전 참여 작품을 누적 조회수 순으로 이 사이트에서 매긴 순위입니다. 노벨피아 공식 순위가 아닙니다.</> },
  { id: 'cview', content: <>조회 증가 = 직전 수집일보다 누적 조회수가 늘어난 양입니다. 그날 하루의 조회수가 아닙니다.</> },
];
const DAILY_NOTES = [
  { id: 'crank', content: <>순위 = 일간 조회 순위입니다(같으면 누적 조회수 순). 직전 수집 뒤 새로 등록된 작품은 누적 조회수 전체가 그날 조회수이고, 직전 값을 알 수 없는 작품(잠시 비공개였던 작품 등)은 그날 순위에서 뺍니다. 노벨피아 공식 순위가 아닙니다.</> },
  { id: 'cview', content: <>일간 조회 = 직전 수집일 자정보다 누적 조회수가 늘어난 양입니다.</> },
  { id: 'early', content: <>초반 잔류 = 30화 조회수 ÷ 1화 조회수</> },
  { id: 'recent', content: <>최신 잔류 = 최신화 조회수 ÷ 30화 전 조회수. 최신화는 수집일에 올라온 회차를 뺀 가장 최근 회차입니다.</> },
];

/** 2026~ 시상대 자리: 탑툰상이 없어져 옛 탑툰상 자리(4)와 그 오른쪽 작은 두 칸(5·6)을 같은 크기 두 장(4 · 4b)으로, 아래 5칸(7~11)은 그대로. */
const PODIUM_2026 = ['1', '2', '3', '4', '4b', '7', '8', '9', '10', '11'];

const toShowcase = (year: string, n: ContestNovel, stat: ReactNode, jump: number | null = null): ShowcaseItem => ({
  id: n.ID, href: `/contests/${year}/novels/${n.ID}`, title: n.Title || '(제목 없음)', cover: n.ThumbnailURL,
  author: n.AuthorName, rank: n.daily_rank ?? 0, stat, jump,
});

/** 기성/신인 — 작가 칸 아래 작은 글씨로 두면 눈에 띄지 않아 열로 뺐다. 판정 못 한 작가는 '–'. */
const CareerText = ({ v }: { v?: boolean | null }) => (v == null ? <span className="career career--none">–</span>
  : <span className="career">{v ? '기성' : '신인'}</span>);
type Career = 'all' | 'veteran' | 'rookie';

const mapRows = (items: ContestNovel[]) => items.map(n => ({
  ...n,
  Tags: n.Tags || [],
  like_to_view_ratio: n.View && n.View > 0 ? (n.Like ?? 0) / n.View : 0,
}));


/** '참여 작품 3,547편(삭제·비공개 1,500편 별도)' — 볼 수 없는 작품까지 한 수로 세면 결산의 '사라진 작품'과 어긋나 보였다(2026-12-06). */
const participantsLabel = (rows: ContestNovel[]) => {
  const gone = rows.filter(isDeletedContestNovel).length;
  return gone ? `참여 작품 ${formatInt(rows.length - gone)}편(삭제·비공개 ${formatInt(gone)}편 별도)` : `참여 작품 ${formatInt(rows.length)}편`;
};

export default function ContestPage() {
  const { year = LATEST_CONTEST_YEAR, date: dateParam } = useParams<{ year: string; date?: string }>();
  const cfg = contestConfig(year);
  const daily = cfg.headline === 'daily';
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // 날짜 목록은 받은 연도와 함께 둔다 — 연도를 바꾼 첫 렌더에 이전 연도 날짜로 리다이렉트하지 않게(같은 라우트라 다시 마운트되지 않는다).
  const [datesOf, setDatesOf] = useState<{ year: string; set: Set<string>; late: ContestLate }>({ year: '', set: new Set(), late: {} });
  const dates = useMemo(() => (datesOf.year === year ? datesOf.set : new Set<string>()), [datesOf, year]);
  // 직전 수집일이 전날이 아니면(수집이 빠진 날 다음 날) 그날 일간 값은 여러 날치다 — '일간'이라고만 쓰지 않는다(2026-10-27).
  const multi = useMemo(() => {
    const s = daily && dateParam ? deltaSpan(dateParam, dates) : null;
    return s && s.days > 1 ? s : null;
  }, [daily, dateParam, dates]);
  // 2025 는 대표 순위가 누적 조회라 이 열은 직전 수집일 대비 증가분이다('일간 조회'는 그날 하루의 조회수로 읽혔다, 2026-12-06).
  const deltaLabel = !daily ? '조회 증가' : multi ? `${multi.days}일치 조회` : '일간 조회';
  const [rows, setRows] = useState<ContestNovel[]>([]);
  const [showcase, setShowcase] = useState<ContestNovel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // ?tag= 로 들어오면(공모전 작품 상세의 태그 링크) 그 태그를 '모두 포함'으로 건다.
  const [filter, setFilter] = useState<RankingFilter>(() => {
    const tag = params.get('tag');
    return tag ? { ...EMPTY_FILTER, tags: [tag] } : EMPTY_FILTER;
  });
  const [winnersOnly, setWinnersOnly] = useState(false);
  const [sort, setSort] = useState<ContestSort>(daily ? CONTEST_DAILY_SORT : CONTEST_DEFAULT_SORT);
  const [career, setCareer] = useState<Career>('all');
  // ?within=N 으로 들어오면(공모전 태그 랭킹의 '작품 보기' — 태그 수치는 일간 500위 안 작품만 센다) '일간 순위 N위 이내'를 건다.
  const [conds, setConds] = useState<ColumnCondition[]>(() => {
    const within = Number(params.get('within'));
    return daily && within > 0 ? [{ key: 'daily_rank', op: 'lte', value: within }] : [];
  });
  // 2025 ↔ 2026 는 열이 달라(일간 순위 · 잔류율) 수치 조건도 비운다. 처음 그릴 때는 건너뛴다(위 ?within= 을 지우지 않게).
  const lastDaily = useRef(daily);
  useEffect(() => {
    if (lastDaily.current === daily) return;
    lastDaily.current = daily;
    setSort(daily ? CONTEST_DAILY_SORT : CONTEST_DEFAULT_SORT); setCareer('all'); setWinnersOnly(false); setConds([]);
  }, [daily]);
  const [drawer, setDrawer] = useState(false);
  // 폰에서는 쇼케이스(일간 상위 · 급상승, 2025 수상작)를 그리지 않는다 — 표지 원본이 모바일 첫 화면 시간을 정했다(사용자 2026-10-19).
  const mobile = useIsMobile();
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const y = parseInt(year, 10);
    // 연도를 빠르게 오가면 늦게 온 이전 연도 응답이 지금 연도를 덮지 않게 버린다.
    let cancelled = false;
    setLoading(true);
    setError(null);
    setShowcase([]);
    getContestAvailableDates(y)
      .then(r => { if (!cancelled) setDatesOf({ year, set: new Set<string>(r.data.available_dates || []), late: r.data.late || {} }); })
      .catch(() => { if (!cancelled) { setError('수집일 목록을 불러오지 못했습니다.'); setLoading(false); } });
    // 수상작 쇼케이스(2025 — 운영자가 고른 수상작 순서)만 API 로 받는다. 일간 쇼케이스는 표에서 고른다.
    if (contestConfig(year).headline !== 'daily') {
      getContestShowcase(y).then(r => { if (!cancelled) setShowcase(mapRows(r.data.items || [])); }).catch(() => { if (!cancelled) setShowcase([]); });
    }
    return () => { cancelled = true; };
  }, [year]);

  useEffect(() => {
    if (dates.size === 0) return;
    if (!dateParam || !isValid(parseISO(dateParam)) || !dates.has(dateParam)) {
      navigate(`/contests/${year}/${[...dates].sort().at(-1)}${params.size ? `?${params}` : ''}`, { replace: true, state: missingDateState(dateParam) });
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOpenId(null);
    getContestDataByDate(parseInt(year, 10), dateParam)
      .then(r => { if (!cancelled) setRows(mapRows(r.data || [])); })
      .catch(() => { if (!cancelled) { setRows([]); setError('공모전 랭킹을 불러오지 못했습니다.'); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [year, dateParam, dates, navigate, params]);

  const deferredFilter = useDeferredValue(filter);
  const deferredWinners = useDeferredValue(winnersOnly);
  const deferredCareer = useDeferredValue(career);
  const deferredConds = useDeferredValue(conds);
  const result = useMemo(() => {
    // 수상작만 = 수상 값이 있는 작품(본선 포함) — 개편 전 '수상작만 보기'와 같은 기준.
    let base = deferredWinners ? rows.filter(n => !!n.award) : rows;
    if (deferredCareer !== 'all') base = base.filter(n => n.is_veteran === (deferredCareer === 'veteran'));
    base = applyColumnConditions(base, deferredConds, daily);
    return applyRankingFilter(base, deferredFilter);
  }, [rows, deferredFilter, deferredWinners, deferredCareer, deferredConds, daily]);
  const hasAwards = useMemo(() => rows.some(n => !!n.award), [rows]);
  const careerCount = useMemo(() => ({
    veteran: rows.filter(n => n.is_veteran === true).length, rookie: rows.filter(n => n.is_veteran === false).length,
  }), [rows]);
  const sorted = useMemo(() => sortContestNovels(result.items, sort, daily), [result.items, sort, daily]);
  const stats = useMemo(() => tagCounts(rows), [rows]);
  const hit = useMemo(() => new Set(filter.rule ? [] : filter.tags), [filter]);
  const onTag = useCallback((t: string) => setFilter(toggleTag(filter, t)), [filter]);
  const isPending = deferredFilter !== filter || deferredWinners !== winnersOnly || deferredCareer !== career || deferredConds !== conds;

  // 쇼케이스 — 날짜 선택 바로 아래라 고른 날짜를 따른다(사용자 검토 2026-10-03, 일간 랭킹과 같은 규칙).
  // · 시상대 배치: 2025 는 모든 날짜에서 API(운영자 지정 순서). 2026 은 수상 발표일(`awardedOn`)부터 그날 표의 수상작 —
  //   대상 · 최우수상 고정, 나머지 7자리는 그 밖의 수상작(본선 제외)을 그날 일간 조회수순(사용자 2026-12-05).
  // · 2026 발표일 전 날짜(본선만 있는 기간 포함 — 사용자 2026-11-12): 일간 랭킹과 같은 상위 5 + 급상승 5 를 그날 표에서 고른다
  //   (목록 응답에 일간 순위·변동이 다 있다). 수상 · 본선은 표(제목 아래)와 '수상작만'에 나온다.
  //   날짜 없이 들어온 첫 로딩은 최신일로 리다이렉트되므로 발표 뒤로 본다(일간 뼈대가 비치지 않게).
  const awardShowcase = !daily || (!!cfg.awardedOn && (!dateParam || dateParam >= cfg.awardedOn));
  const showcaseItems = useMemo(() => {
    if (!awardShowcase) return [];
    const byAward = (a: ContestNovel, b: ContestNovel) => ((AWARD_ORDER[a.award ?? ''] ?? 99) - (AWARD_ORDER[b.award ?? ''] ?? 99)) || ((b.View ?? -1) - (a.View ?? -1));
    if (!daily) return [...showcase].sort(byAward).slice(0, 11);
    const won = rows.filter(n => !!n.award && n.award !== '본선');
    const fixed = won.filter(n => n.award === '대상' || n.award === '최우수상').sort(byAward);
    return [...fixed, ...sortContestNovels(won.filter(n => !fixed.includes(n)), CONTEST_DAILY_SORT, true).slice(0, 7)];
  }, [showcase, rows, daily, awardShowcase]);
  const dailyShowcase = useMemo(() => {
    if (awardShowcase) return { top: [], movers: [] };
    const ranked = rows.filter(n => n.daily_rank != null && !isFlatContestDay(n)).sort((a, b) => a.daily_rank! - b.daily_rank!);
    const movers = ranked.filter(n => typeof n.daily_rank_change === 'number' && n.daily_rank_change > 0)
      .sort((a, b) => (b.daily_rank_change as number) - (a.daily_rank_change as number) || a.daily_rank! - b.daily_rank!);
    return {
      top: ranked.slice(0, 5).map(n => toShowcase(year, n, <>+{formatInt(n.view_change)}{multi ? ` · ${multi.days}일치` : ''}</>)),
      movers: movers.slice(0, 5).map(n => toShowcase(year, n, null, n.daily_rank_change as number)),
    };
  }, [rows, awardShowcase, year, multi]);

  const count = activeFilterCount(filter) + (winnersOnly ? 1 : 0) + (career !== 'all' ? 1 : 0) + conds.filter(c => c.value != null).length;

  const strongIf = (keys: ContestSortKey[], v: ReactNode) => (keys.includes(sort.key) ? <b className="rank-strong">{v}</b> : v);
  const dash = '–';

  // 조회가 늘지 않은 작품(2026~)은 0 끼리 동점이라 순위 · 변동을 '–' 로 둔다(isFlatContestDay).
  const headRank = (n: ContestNovel) => (daily ? (isFlatContestDay(n) ? null : n.daily_rank ?? null) : n.Rank);
  const headChange = (n: ContestNovel) => (daily ? (isFlatContestDay(n) ? null : n.daily_rank_change ?? null) : n.rank_change);
  const RankNum = ({ n }: { n: ContestNovel }) => {
    const r = headRank(n);
    return r == null ? <span className="rank-num rank-num--none" title={isFlatContestDay(n) ? '조회가 늘지 않아 순위가 없습니다(0끼리 동점)' : '비교할 직전 기록이 없습니다'}>–</span>
      : <span className={`rank-num${r <= 3 ? ' is-top' : ''}`}>{r}</span>;
  };
  // 열 폭 = max(머리글 글자, 가장 긴 값) — 14px 표 글꼴 실측(2026-10-03). 2025 예선 기간 실측 최댓값: 누적 843,670 · 일간 49,355 ·
  // 변동 3,492(4자리) · 순위 4,719. 2025 는 예선 뒤에도 모아 누적이 8자리(16,677,971)까지 가서 누적 열을 더 넓게 둔다.
  // 잔류·일간 조회는 숫자보다 머리글('초반 잔류 ³ ↕' 71px — 제자리 각주 버튼이 된 뒤 2026-12-06 실측, 70px 에서 ↕ 가 아랫줄로
  // 내려갔다)이 길어 머리글 기준. 남는 폭은 제목·태그로 간다.
  const columns: RankColumn<ContestNovel>[] = [
    { key: 'rank', header: '순위', aside: <FootnoteRef id="crank" n={1} />, width: '56px',
      sortKey: daily ? 'daily_rank' : undefined, render: n => <RankNum n={n} /> },
    { key: 'chg', header: '변동', width: '48px', sortKey: daily ? 'daily_rank_change' : 'rank_change', render: n => <ChangeMark value={headChange(n)} /> },
    // 수상은 열이 아니라 제목 위 머리말(AwardText)로 둔다 — 값은 5천여 편 중 본선 50편에만 있어 열(64px)은 거의 비었고 그만큼
    // 제목 · 태그가 줄었다(사용자 2026-11-12, 2026). 제목 아래 점 · 태그, 표지 띠는 눈에 띄지 않거나 어색했다(2026-12-06) — 2025 도 같게.
    { key: 'title', header: '제목', width: 'minmax(0,1fr)',
      render: n => (
        <span className="rank-titlecell">
          <span className="rank-cover"><NovelCover url={n.ThumbnailURL} title={n.Title} imageClassName="rank-cover__img" placeholder /></span>
          <span className="rank-titlecell__text">
            <AwardText award={n.award} />
            {isDeletedContestNovel(n)
              ? <span className="rank-title rank-title--muted">삭제된 작품 ({n.ID})</span>
              : <Link to={`/contests/${year}/novels/${n.ID}`} className="rank-title" onClick={e => e.stopPropagation()}>{n.Title || '(제목 없음)'}</Link>}
          </span>
        </span>
      ) },
    { key: 'author', header: '작가', width: '104px',
      render: n => (isDeletedContestNovel(n) ? dash
        : n.AuthorID && n.AuthorID !== '0'
          ? <Link to={`/authors/${n.AuthorID}`} className="rank-author" title={n.AuthorName ?? undefined} onClick={e => e.stopPropagation()}>{n.AuthorName || '(작자 미상)'}</Link>
          : <span className="rank-author" title={n.AuthorName ?? undefined}>{n.AuthorName || '(작자 미상)'}</span>) },
    ...(daily ? [{ key: 'career', header: '구분', width: '32px', render: (n: ContestNovel) => <CareerText v={n.is_veteran} /> }] : []),
    { key: 'vchg', header: deltaLabel, aside: <FootnoteRef id="cview" n={2} />, width: '72px', sortKey: 'view_change',
      // 2026: 비교할 직전 기록이 없으면(일간 순위 없음) 0 이 아니라 '알 수 없음'이다.
      render: n => (isDeletedContestNovel(n) || (daily && n.daily_rank == null) ? dash : strongIf(['view_change', 'daily_rank'], formatInt(n.view_change))) },
    // 2025 는 누적이 천만 단위(16,731,510)라 80px 에서 줄바꿈됐다(1920 폭 실측).
    { key: 'view', header: '누적 조회', width: daily ? '72px' : '96px', sortKey: 'View',
      render: n => (isDeletedContestNovel(n) ? dash : strongIf(['View'], formatInt(n.View))) },
    { key: 'ratio', header: '추천비', width: '56px', sortKey: 'like_to_view_ratio',
      render: n => (isDeletedContestNovel(n) ? dash : strongIf(['like_to_view_ratio'], formatRatio(n.like_to_view_ratio, 2))) },
    { key: 'eps', header: '회차', width: '44px', sortKey: 'Eps',
      render: n => (isDeletedContestNovel(n) ? dash : strongIf(['Eps'], formatInt(n.Eps))) },
    ...(daily ? [
      { key: 'early', header: '초반 잔류', aside: <FootnoteRef id="early" n={3} />, width: '72px', sortKey: 'EarlyRetentionRate',
        render: (n: ContestNovel) => strongIf(['EarlyRetentionRate'], formatRatio(n.EarlyRetentionRate ?? null, 0)) },
      { key: 'recent', header: '최신 잔류', aside: <FootnoteRef id="recent" n={4} />, width: '72px', sortKey: 'RecentRetentionRate',
        render: (n: ContestNovel) => strongIf(['RecentRetentionRate'], formatRatio(n.RecentRetentionRate ?? null, 0)) },
    ] as RankColumn<ContestNovel>[] : []),
    // 2026 은 열이 셋(구분·잔류 둘) 늘어 태그 폭을 줄여 제목이 덜 잘리게 한다.
    { key: 'tags', header: '태그', width: daily ? 'minmax(0,0.85fr)' : 'minmax(0,1.2fr)', render: n => <TagLinks tags={n.Tags} highlighted={hit} onSelect={onTag} /> },
  ];

  const mobileRow = (n: ContestNovel) => (
    <div className="rank-mrow">
      <div className="rank-mrow__rank"><RankNum n={n} /><ChangeMark value={headChange(n)} /></div>
      <span className="rank-cover"><NovelCover url={n.ThumbnailURL} title={n.Title} imageClassName="rank-cover__img" placeholder /></span>
      <div className="rank-mrow__main">
        <AwardText award={n.award} />
        {isDeletedContestNovel(n)
          ? <span className="rank-title rank-title--wrap rank-title--muted">삭제된 작품 ({n.ID})</span>
          : <Link to={`/contests/${year}/novels/${n.ID}`} className="rank-title rank-title--wrap">{n.Title || '(제목 없음)'}</Link>}
        {/* 삭제작은 제목 한 줄만 — 작가 'N/A' · '-1화' · 추천비 0.00% 가 1,500행 나왔다(데스크톱 행과 같게, 2026-12-06). */}
        {isDeletedContestNovel(n) ? null : <>
        <p className="mrow-facts"><span>{[n.AuthorName || '(작자 미상)', daily && n.is_veteran != null ? (n.is_veteran ? '기성' : '신인') : null, `${formatInt(n.Eps)}화`].filter(Boolean).join('\u00a0·\u00a0')}</span></p>
        <p className="mrow-facts"><span>{deltaLabel.replace(' ', '\u00a0')}&nbsp;<b>{daily && n.daily_rank == null ? dash : formatInt(n.view_change)}</b></span><span>누적&nbsp;<b>{formatInt(n.View)}</b></span><span>추천비&nbsp;<b>{formatRatio(n.like_to_view_ratio, 2)}</b></span>{daily ? <><span>초반&nbsp;<b>{formatRatio(n.EarlyRetentionRate ?? null, 0)}</b></span><span>최신&nbsp;<b>{formatRatio(n.RecentRetentionRate ?? null, 0)}</b></span></> : null}</p>
        <TagLinks tags={n.Tags} highlighted={hit} onSelect={onTag} />
        </>}
      </div>
    </div>
  );

  return (
    <div className="page-shell contest-page novel-rankings-page">
      <ContestHeader year={year} date={dateParam ?? null} availableDates={dates} late={datesOf.year === year ? datesOf.late : undefined} view="novels"
        onDateChange={d => navigate(`/contests/${year}/${d}`)} onYearChange={y => navigate(`/contests/${y}`)}
        // 순위 기준은 해마다 다르다(2026 일간 조회 증가 · 2025 누적 조회) — 두 해를 오가면 헷갈려 머리 한 줄 앞에 둔다(2026-12-06).
        meta={<>{[cfg.schedule, daily ? '순위는 전날보다 늘어난 조회순' : '순위는 누적 조회순', rows.length ? participantsLabel(rows) : null,
          multi ? `일간 값은 ${Number(multi.prev.slice(5, 7))}월 ${Number(multi.prev.slice(8))}일 수집부터 ${multi.days}일치(그 사이 수집 없음)` : null]
          .filter(Boolean).join(' · ')}</>} />

      {awardShowcase || error || mobile ? null : rows.length > 0 ? <Stale loading={loading}><Showcase top={dailyShowcase.top} movers={dailyShowcase.movers} moversNote="전날보다 일간 순위가 많이 오른 순" /></Stale>
        : loading && daily ? <ShowcaseSkeleton /> : null}

      {!mobile && showcaseItems.length > 0 ? (
        <section className="contest-award-showcase showcase-section" aria-label="수상작">
          <div className={`contest-award-showcase__grid${daily ? ' contest-award-showcase__grid--2026' : ''}`}>
            {showcaseItems.map((n, i) => (
              <Link key={`${n.ID}-award`} to={`/contests/${year}/novels/${n.ID}`}
                className={`media-rank-card media-rank-card--poster media-rank-card--link contest-award-poster contest-award-poster--podium-${daily ? PODIUM_2026[i] : i + 1}`}
                aria-label={`${n.Title || '공모전 작품'} 상세 보기`}>
                <div className="media-rank-card__cover">
                  <NovelCover url={n.ThumbnailURL} title={n.Title} imageClassName="media-rank-card__cover-image" />
                  {n.award ? <div className={`media-rank-card__rank contest-award-chip contest-award-chip--${awardTier(n.award)}`}>{n.award}</div> : null}
                </div>
                <div className="media-rank-card__overlay">
                  <div className="media-rank-card__title">{n.Title || '(제목 없음)'}</div>
                  <div className="media-rank-card__meta">
                    <span className="mini-kpi">{n.AuthorName || '(작자 미상)'}</span>
                    {/* 2026 은 대표 순위가 일간이라 시상대도 그날 일간 조회(표의 '일간 조회' 열과 같은 값), 2025 는 누적(2026-12-06).
                        '조회'만 쓰면 어느 쪽인지 몰라 앞에 짧은 이름을 붙인다. */}
                    <span className="mini-kpi">{daily
                      ? <>{multi ? `${multi.days}일치` : '일간'} {n.daily_rank == null ? dash : formatInt(n.view_change)}</>
                      : <>누적 {formatInt(n.View)}</>}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <RankToolbar filter={filter} onChange={setFilter} count={count} shown={sorted.length} total={rows.length} onOpenFilter={() => setDrawer(true)}
        basis={daily ? '일간 순위 · 전일 대비 조회 증가순' : '누적 조회순'} />
      <AppliedFilters filter={filter} onChange={setFilter} extra={[
        ...(winnersOnly ? [{ key: 'winners', label: <b>본선·수상작</b>, onClear: () => setWinnersOnly(false) }] : []),
        ...(career !== 'all' ? [{ key: 'career', label: <b>{career === 'veteran' ? '기성 작가' : '신인 작가'}</b>, onClear: () => setCareer('all') }] : []),
        ...conds.flatMap((c, i) => (c.value == null ? [] : [{ key: `cond-${i}`, label: <b>{describeCondition(c)}</b>, onClear: () => setConds(cs => cs.filter(x => x !== c)) }])),   // 인덱스로 지우면 '초기화'가 연달아 부를 때 앞 삭제로 당겨져 일부가 남는다
      ]} />

      <div className={isPending ? 'is-pending' : undefined}>
        {error ? <p className="empty-line">{error}</p>
          : loading && rows.length === 0 ? <SkeletonRows />
          : (
            <Stale loading={loading}><RankTable ariaLabel="공모전 작품 순위" notes={daily ? DAILY_NOTES : NOTES} /* 2026 은 열이 12개라 992~1100px 에서 제목 칸이 114px 까지 준다 — 그 폭부터 모바일 행 */ compactBelow={daily ? 1100 : 992} rowHeight={84} rows={sorted} rowKey={n => n.ID} columns={columns}
              // 폰에서는 100위까지만 펼쳐 둔다 — 4,700편을 다 그리면 화면 높이가 53만 px 였다(나머지는 '전체 보기').
              collapseAfter={mobile ? 100 : undefined} countUnit="편"
              sort={sort} onSort={k => setSort(s => nextContestSort(s, k as ContestSortKey))}
              // 2025 는 행 펼침이 없다 — 연재 기록을 넣지 않아 펼침에 보일 것이 순위선·소개뿐이다(2026-10-05 사용자).
              {...(year !== '2025' ? {
                expandedKey: openId,
                onToggleRow: (n: ContestNovel) => setOpenId(id => (id === n.ID ? null : n.ID)),
                expandFrom: 'title' as const,
                renderExpanded: (n: ContestNovel) => <NovelRowExpand novelId={n.ID} date={dateParam!} availableDates={dates} contest={{ year, daily }} />,
              } : {})}
              renderMobileRow={mobileRow}
              emptyText={result.error ?? (rows.length === 0 ? '이 날짜의 공모전 데이터가 없습니다.' : '조건에 맞는 작품이 없습니다.')} /></Stale>
          )}
      </div>

      {!error && rows.length > 0 ? <Footnotes notes={daily ? DAILY_NOTES : NOTES} /> : null}

      <FilterDrawer open={drawer} onClose={() => setDrawer(false)} filter={filter} onChange={setFilter}
        tagStats={stats} resultCount={sorted.length} error={result.error} onResetExtra={() => { setWinnersOnly(false); setCareer('all'); setConds([]); }}
        extra={(
          <>
            <h3 className="filter-drawer__h">수치 조건</h3>
            <ColumnConditionEditor columns={contestColumns(daily)} value={conds} onChange={setConds} />
            {hasAwards || !daily ? (
              <>
                <h3 className="filter-drawer__h">수상</h3>
                <div className="filter-drawer__statuses">
                  <button type="button" aria-pressed={winnersOnly} className={winnersOnly ? 'is-on' : ''} onClick={() => setWinnersOnly(w => !w)}>
                    {/* 수상하지 않은 본선작도 든다(DECISIONS) — '수상작만'이라 부르면 무수상 본선 13편이 틀려 보였다(2026-12-06). */}
                    <span>본선·수상작</span><i>{rows.filter(n => !!n.award).length}</i>
                  </button>
                </div>
              </>
            ) : null}
            {daily ? (
              <>
                <h3 className="filter-drawer__h">작가</h3>
                {/* 기성 = 공모전 시작 전에 낸 작품이 있는 작가. 아직 판정하지 못한 작가는 어느 쪽에도 들지 않는다. */}
                <div className="filter-drawer__statuses">
                  {(['veteran', 'rookie'] as const).map(k => (
                    <button key={k} type="button" aria-pressed={career === k} className={career === k ? 'is-on' : ''} onClick={() => setCareer(c => (c === k ? 'all' : k))}>
                      <span>{k === 'veteran' ? '기성 작가' : '신인 작가'}</span><i>{careerCount[k]}</i>
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </>
        )} />
    </div>
  );
}
