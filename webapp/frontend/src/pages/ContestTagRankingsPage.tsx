import { missingDateState } from '../utils/format';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { isValid, parseISO } from 'date-fns';
import { Search as SearchIcon } from 'react-bootstrap-icons';
import { getContestAvailableDates, getContestDailyTagRankingsByDate, getContestEntryTagsByDate, getContestTagRankingsByDate } from '../services/api';
import DailyTagBoard from '../components/tag/DailyTagBoard';
import EntryTagBoard from '../components/tag/EntryTagBoard';
import type { EntryTag } from '../utils/contestEntryTags';
import { populationLabel, type DailyTag } from '../utils/tagZones';
import ContestHeader from '../components/contest/ContestHeader';
import RankTable, { type RankColumn } from '../components/ranking/RankTable';
import Footnotes, { FootnoteRef } from '../components/ui/Footnotes';
import { SkeletonRows, Stale } from '../components/ui/Loading';
import { MIN_AVG, buildContestTagRows, type ContestTag, type ContestTagRow, type ContestTagSort, type ContestTagSortKey } from '../utils/contestTags';
import { formatInt } from '../utils/format';
import { LATEST_CONTEST_YEAR, contestConfig, type ContestLate } from '../utils/contest';

/**
 * 공모전 태그 랭킹(2026-09-30 개편). 연도마다 대표 순위를 따른다.
 * - 2026~: 기본은 '전체 참여작' 진입률(지도 + 표, 2026-12-06), '일간 500위 안'(`?pool=500`)은 데일리 태그 랭킹과 같은 판(`DailyTagBoard`).
 * - 2025(누적 순위가 대표): 저장값은 구 3-track 그대로(DECISIONS 2026-04), 화면은 등장 횟수 · 평균 순위 두 열(utils/contestTags).
 *   세 점수 열이 등장 횟수와 같은 순서였고, 이름 없는 점 20개의 포지셔닝 맵은 읽을 수 없어 뺐다.
 */

// 2026 공모전 태그 수치의 모집단 = 그날 일간 500위 안(백엔드 CONTEST_TAG_POOL). 응답의 shown_total 은 성인작을 뺀 '편수'라 순위 상한으로 쓰면 안 된다.
const CONTEST_TAG_POOL = 500;
const NOTES = [
  { id: 'avg', content: <>평균 순위 = 이 태그가 달린 작품들의 그날 누적 순위 평균(전체 작품 수 + 1 − 선형 점수 ÷ 등장 횟수). 작품 {MIN_AVG}편 미만 태그는 생략.</> },
];

export default function ContestTagRankingsPage() {
  const { year = LATEST_CONTEST_YEAR } = useParams<{ year: string }>();
  // 연도가 바뀌면 판을 새로 만든다(두 판의 상태가 섞이지 않게).
  return contestConfig(year).headline === 'daily' ? <DailyContestTags key={year} /> : <CumulativeContestTags key={year} />;
}

/** 2026~: 기본은 '전체 참여작' 진입률(2026-12-06 — 예전 `?pool=all`), '일간 500위 안'은 `?pool=500`(데일리 태그와 같은 판).
 *  두 보기 모두 고를 때만 받는다. 일간 순위가 없는 날(수집 첫날)은 500위 안 보기가 빈 상태. */
function DailyContestTags() {
  const { year = LATEST_CONTEST_YEAR, date: dateParam } = useParams<{ year: string; date?: string }>();
  const cfg = contestConfig(year);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const all = params.get('pool') !== '500';
  const [entry, setEntry] = useState<{ date: string; tags: EntryTag[] } | null>(null);
  // 기본 보기라 처음부터 받는 중 — 수집일 목록이 오기 전에 '데이터 없음'이 먼저 보이지 않게.
  const [entryState, setEntryState] = useState<{ loading: boolean; error: string | null }>({ loading: true, error: null });
  const [dates, setDates] = useState<Set<string>>(new Set());
  const [late, setLate] = useState<ContestLate>({});
  const [tags, setTags] = useState<DailyTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getContestAvailableDates(parseInt(year, 10))
      .then(r => { setDates(new Set<string>(r.data.available_dates || [])); setLate(r.data.late || {}); })
      .catch(() => {
        const msg = '수집일 목록을 불러오지 못했습니다.';
        setError(msg); setLoading(false); setEntryState({ loading: false, error: msg });   // 두 보기 모두에 알린다
      });
  }, [year]);

  useEffect(() => {
    if (dates.size === 0) return;
    if (!dateParam || !isValid(parseISO(dateParam)) || !dates.has(dateParam)) {
      // 쿼리(?pool=500)는 그대로 들고 간다 — params 를 의존성에 넣으면 보기 전환 때마다 이 판을 다시 받는다.
      navigate(`/contests/${year}/tags/rankings/${[...dates].sort().at(-1)}${window.location.search}`, { replace: true, state: missingDateState(dateParam) });
      return;
    }
    if (all) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getContestDailyTagRankingsByDate(parseInt(year, 10), dateParam)
      .then(r => { if (!cancelled) setTags(Array.isArray(r.data) ? r.data : []); })
      .catch(e => {
        if (cancelled) return;
        setTags([]);
        // 404 = 그날은 일간 순위가 없다(수집 첫날) — 오류가 아니라 빈 상태다.
        if (e?.response?.status !== 404) setError('태그 랭킹을 불러오지 못했습니다.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [year, dateParam, dates, navigate, all]);

  // 전체 참여작 보기(그날 참여작 전부를 읽어 센다).
  useEffect(() => {
    if (!all || !dateParam || !dates.has(dateParam) || entry?.date === dateParam) return;
    let cancelled = false;
    setEntryState({ loading: true, error: null });
    getContestEntryTagsByDate(parseInt(year, 10), dateParam)
      .then(r => { if (!cancelled) { setEntry({ date: dateParam, tags: Array.isArray(r.data) ? r.data : [] }); setEntryState({ loading: false, error: null }); } })
      .catch(() => { if (!cancelled) setEntryState({ loading: false, error: '태그 데이터를 불러오지 못했습니다.' }); });
    return () => { cancelled = true; };
  }, [all, year, dateParam, dates, entry?.date]);
  const pickPool = (next: boolean) => setParams(p => { const q = new URLSearchParams(p); if (next) q.delete('pool'); else q.set('pool', '500'); return q; }, { replace: true });
  const entrants = entry?.tags[0]?.entrants;

  return (
    <div className="page-shell contest-tags-page">
      <ContestHeader year={year} date={dateParam ?? null} availableDates={dates} late={late} view="tags"
        onDateChange={d => navigate(`/contests/${year}/tags/rankings/${d}`)}
        onYearChange={y => navigate(`/contests/${y}/tags/rankings`)}
        meta={all ? `${cfg.schedule} · 참여작${entrants ? ` ${formatInt(entrants)}편` : ''}에 달린 태그` : `${cfg.schedule} · ${populationLabel(tags[0])}에 달린 태그`} />
      <div className="text-toggle contest-pool" role="radiogroup" aria-label="집계 대상">
        {[true, false].map(v => (
          <button key={String(v)} type="button" role="radio" aria-checked={all === v} className={all === v ? 'is-on' : undefined} onClick={() => pickPool(v)}>
            {v ? '전체 참여작' : `일간 ${CONTEST_TAG_POOL}위 안`}
          </button>
        ))}
      </div>
      {all ? (
        <EntryTagBoard tags={entry?.tags ?? []} loading={entryState.loading} error={entryState.error}
          worksHref={tag => `/contests/${year}/${dateParam}?tag=${encodeURIComponent(tag)}`} />
      ) : <DailyTagBoard tags={tags} loading={loading} error={error} resetKey={dateParam}
        scoreLabel="조회 증가" scoreNote="조회 증가는 직전 수집일 대비 조회수가 늘어난 양(일간 순위의 기준)."
        ariaLabel="공모전 태그 순위"
        emptyText="이 날짜는 일간 순위가 없어 태그 순위도 없습니다. 일간 순위는 직전 수집일과 비교할 수 있는 다음 날부터 생깁니다."
        // 공모전 태그 시계열 API 가 아직 없어 순위선 없이 그 태그의 참가작 목록으로 가는 길만 둔다(DECISIONS 2026-10-03 의 미룸).
        renderExpanded={t => (
          <div className="row-expand row-expand--tag">
            <span>작품 <b>{formatInt(t.count)}편</b></span>
            {/* 태그 수치와 같은 모집단(일간 500위 안)으로 연다 — 작품 목록에 수치 조건 '일간 순위 N위 이내'가 걸린다. */}
            <Link to={`/contests/${year}/${dateParam}?tag=${encodeURIComponent(t.tag)}&within=${CONTEST_TAG_POOL}`} className="row-expand__go" onClick={e => e.stopPropagation()}>'{t.tag}' 작품 보기</Link>
          </div>
        )} />}
    </div>
  );
}

/** 2025: 누적 순위 — 등장 횟수 · 평균 순위 두 열(저장값은 구 3-track 그대로). */
function CumulativeContestTags() {
  const { year = LATEST_CONTEST_YEAR, date: dateParam } = useParams<{ year: string; date?: string }>();
  const cfg = contestConfig(year);
  const navigate = useNavigate();
  const [dates, setDates] = useState<Set<string>>(new Set());
  const [tags, setTags] = useState<ContestTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<ContestTagSort>({ key: 'count', direction: 'descending' });
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getContestAvailableDates(parseInt(year, 10))
      .then(r => setDates(new Set<string>(r.data.available_dates || [])))
      .catch(() => { setError('수집일 목록을 불러오지 못했습니다.'); setLoading(false); });
  }, [year]);

  useEffect(() => {
    if (dates.size === 0) return;
    if (!dateParam || !isValid(parseISO(dateParam)) || !dates.has(dateParam)) {
      navigate(`/contests/${year}/tags/rankings/${[...dates].sort().at(-1)}`, { replace: true, state: missingDateState(dateParam) });
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    getContestTagRankingsByDate(parseInt(year, 10), dateParam)
      .then(r => { if (!cancelled) setTags(r.data || []); })
      .catch(() => { if (!cancelled) { setTags([]); setError('태그 랭킹을 불러오지 못했습니다.'); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [year, dateParam, dates, navigate]);

  const rows = useMemo(() => buildContestTagRows(tags, sort, search), [tags, sort, search]);
  const total = tags[0]?.total;

  // 등장 횟수는 많은 순, 평균 순위는 상위권(작은 값)부터 시작한다.
  const onSort = (key: string) => setSort(s => (s.key === key
    ? { key: s.key, direction: s.direction === 'ascending' ? 'descending' : 'ascending' }
    : { key: key as ContestTagSortKey, direction: key === 'avg_rank' ? 'ascending' : 'descending' }));
  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    setSearch(searchInput.trim());
    const el = toolbarRef.current;
    if (el && el.getBoundingClientRect().top < 0) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 72 });
  };

  const strongIf = (key: ContestTagSortKey, v: ReactNode) => (sort.key === key ? <b className="rank-strong">{v}</b> : v);
  const avg = (r: ContestTagRow) => (r.avg_rank == null ? '–' : <>{formatInt(Math.round(r.avg_rank))}위{total ? <small className="rank-sub">상위 {Math.round((r.avg_rank / total) * 100)}%</small> : null}</>);

  const columns: RankColumn<ContestTagRow>[] = [
    { key: 'rank', header: '순위', width: '56px', render: r => <span className={`rank-num${r.Rank <= 3 ? ' is-top' : ''}`}>{r.Rank}</span> },
    { key: 'tag', header: '태그', width: 'minmax(0,1.4fr)', render: r => <span className="rank-title">{r.tag}</span> },
    { key: 'count', header: '등장 횟수', width: 'minmax(96px,0.8fr)', sortKey: 'count', render: r => strongIf('count', formatInt(r.count)) },
    { key: 'avg', header: '평균 순위', aside: <FootnoteRef id="avg" n={1} />, width: 'minmax(150px,1fr)', sortKey: 'avg_rank', render: r => strongIf('avg_rank', avg(r)) },
  ];

  const mobileRow = (r: ContestTagRow) => (
    <div className="rank-mrow rank-mrow--tag">
      <div className="rank-mrow__rank"><span className={`rank-num${r.Rank <= 3 ? ' is-top' : ''}`}>{r.Rank}</span></div>
      <div className="rank-mrow__main">
        <span className="rank-title">{r.tag}</span>
        <p className="mrow-facts"><span>{formatInt(r.count)}회</span><span>평균&nbsp;<b>{avg(r)}</b></span></p>
      </div>
    </div>
  );

  return (
    <div className="page-shell contest-tags-page">
      <ContestHeader year={year} date={dateParam ?? null} availableDates={dates} view="tags"
        onDateChange={d => navigate(`/contests/${year}/tags/rankings/${d}`)}
        onYearChange={y => navigate(`/contests/${y}/tags/rankings`)}
        meta={tags.length ? `${cfg.schedule} · ${total ? `작품 ${formatInt(total)}편 · ` : ''}태그 ${formatInt(tags.length)}개` : cfg.schedule} />

      <div className="rank-toolbar" ref={toolbarRef}>
        <h2 className="rank-toolbar__title">
          태그 순위
          <span className="rank-toolbar__count">{search ? <>검색 결과 <b>{formatInt(rows.length)}</b>개 / {formatInt(tags.length)}개</> : <>{formatInt(tags.length)}개</>}</span>
        </h2>
        <form className="toolbar-searchform" role="search" onSubmit={submitSearch}>
          <input className="toolbar-search" type="search" placeholder="태그 검색" aria-label="태그 검색"
            value={searchInput} onChange={e => { setSearchInput(e.target.value); if (e.target.value === '' && search) setSearch(''); }} />
          <button type="submit" className="toolbar-searchbtn" aria-label="검색"><SearchIcon size={15} aria-hidden="true" /></button>
        </form>
      </div>

      {error ? <p className="empty-line">{error}</p>
        : loading && tags.length === 0 ? <SkeletonRows />
        : (
          <Stale loading={loading}><RankTable ariaLabel="공모전 태그 순위" notes={NOTES} rows={rows} rowKey={r => r.tag} columns={columns} rowHeight={48} collapseAfter={50}
            sort={sort} onSort={onSort} renderMobileRow={mobileRow}
            emptyText={tags.length === 0 ? '이 날짜의 태그 랭킹이 없습니다.' : '검색된 태그가 없습니다.'} /></Stale>
        )}

      {!error && tags.length > 0 ? <Stale loading={loading}><Footnotes notes={NOTES} /></Stale> : null}
    </div>
  );
}
