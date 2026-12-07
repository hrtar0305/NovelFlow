import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { differenceInCalendarDays, format, max as maxDate, parseISO, subDays } from 'date-fns';
import { getAvailableDates, getNovelRankingsByDate, getTagSeries } from '../services/api';
import { SkeletonRows, Stale } from '../components/ui/Loading';
import PageTitle from '../components/ui/PageTitle';
import ViewSwitch from '../components/ui/ViewSwitch';
import TabBar from '../components/ui/TabBar';
import Footnotes, { FootnoteRef } from '../components/ui/Footnotes';
import Sparkline from '../components/ui/Sparkline';
import RankTable, { type RankColumn } from '../components/ranking/RankTable';
import TagCard, { type Loadable } from '../components/tag/TagCard';
import DateRangePicker from '../components/novel/DateRangePicker';
import { BASE_DAYS, MIN_WORKS, MULT_MIN, buildTagTrends, crossesSampleChange, type TagSeriesResponse, type TagTrend } from '../utils/tagTrends';
import { normalizeNovels, type RankingNovel } from '../utils/rankingQuery';
import { formatDateKo, formatInt, formatRatio } from '../utils/format';

/** 점유율 차이 → '+1.2%p'(0 은 부호 없이) */
const pctp = (v: number) => { const r = Math.round(v * 1000) / 10; return r === 0 ? '0%p' : `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(1)}%p`; };
/** 화면에 보이는 두 값(소수 첫째 자리 %)끼리의 차(2026-12-06). */
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pctpShown = (from: number, to: number) => pctp(r3(to) - r3(from));
const times = (v: number | null) => (v == null ? '–' : `${Math.abs(v).toFixed(1)}배`);

/**
 * 태그 트렌드 — 정한 기간 동안 인기 점수가 **평소보다 크게** 움직인 태그(2026-12-06). 고정 문턱(±0.2%p)은 태그 94%의 평소 흔들림보다 작아
 * 목록이 태그 크기 순이었다 — 기간 앞 BASE_DAYS 일을 더 받아 태그마다 평소 흔들림을 재고, 그 몇 배인지로 자르고 줄 세운다(utils/tagTrends).
 * 기본 30일(7일은 넷 중 하나가 끝날 출렁임이었다), 표에 흐름선 열. 진입 · 이탈(늘 빔) · 구역 이동(하루 판정끼리라 잡음) 탭은 없앴다.
 */

const RANGES = [7, 30, 90];
const DEFAULT_DAYS = 30;
/** 백엔드 /api/trends/tags/series 의 기간 상한(main.py `TAG_RANGE_MAX_DAYS`). 평소 흔들림용 앞 기간까지 이 안에 든다. */
const MAX_SPAN_DAYS = 180;

type Tab = 'risers' | 'fallers' | 'spikes';
const TAB_LABEL: Record<Tab, string> = { risers: '상승', fallers: '하락', spikes: '반짝' };
const EMPTY_TEXT: Record<Tab, string> = {
  risers: `이 기간에 인기 점수가 평소의 ${MULT_MIN}배 넘게 오른 태그가 없습니다.`,
  fallers: `이 기간에 인기 점수가 평소의 ${MULT_MIN}배 넘게 내린 태그가 없습니다.`,
  spikes: '이 기간에 반짝 올랐다 돌아온 태그가 없습니다.',
};

const SCORE_NOTE = "인기 점수 = 이 태그 작품들의 랭킹 점수 합 ÷ 그날 순위권 작품 전체의 랭킹 점수 합. 랭킹 점수는 노벨피아가 매긴 일간 랭킹 점수(랭킹 표의 '점수').";
const USUAL_NOTE = `평소 대비 = 이번 변화 ÷ 평소 흔들림. 평소 흔들림 = 기간 앞 ${BASE_DAYS}일을 더한 기록에서 같은 간격(이 기간의 수집일 간격)으로 잰 변화의 표준편차. `
  + `${MULT_MIN}배 이상만 목록에 넣는다(우연이면 스무 번에 한 번꼴). 기록이 모자라 평소 흔들림을 잴 수 없는 태그는 뺀다.`;
const notesFor = (tab: Tab): { id: string; content: ReactNode }[] => [
  { id: 'elig', content: `첫날과 마지막 날 모두 작품 ${MIN_WORKS}편 이상인 태그. 흐름선은 기간 동안의 인기 점수.` },
  { id: 'score', content: SCORE_NOTE },
  tab === 'spikes'
    ? { id: 'chg', content: '치솟은 폭 = 기간 최고 − 첫날과 마지막 날 중 높은 쪽. 마지막 날 − 첫날이 그 폭의 절반 이하인 태그(= 돌아옴).' }
    : { id: 'chg', content: '변화 = 마지막 날 인기 점수 − 첫날 인기 점수.' },
  { id: 'usual', content: USUAL_NOTE },
];

type SortKey = 'mult' | 'share' | 'count';
const strong = (v: ReactNode) => <b className="rank-strong">{v}</b>;
const tagCell = (tag: string) => <span className="rank-title">{tag}</span>;
const shares = (a: number, b: number) => <>{formatRatio(a)} → {formatRatio(b)}</>;
const line = (t: TagTrend) => <Sparkline values={t.line} width={84} height={26} label={`${t.tag} 인기 점수 흐름`} />;

export default function TagTrendsPage() {
  const [available, setAvailable] = useState<string[]>([]);
  const [startDate, setStartDate] = useState<Date | null>(null);
  const [endDate, setEndDate] = useState<Date | null>(null);
  const [rangeDays, setRangeDays] = useState<number | null>(DEFAULT_DAYS);
  // 받은 시계열과 그때 본 기간(첫날 · 마지막 날)을 함께 둔다 — 시작일만 고른 동안이나 기간을 바꿔 받는 동안에도 직전 결과를 그 기간대로 보인다.
  const [series, setSeries] = useState<(TagSeriesResponse & { viewFirst: string; viewLast: string }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('risers');
  const [openTag, setOpenTag] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [sort, setSort] = useState<{ key: SortKey; direction: 'ascending' | 'descending' }>({ key: 'mult', direction: 'descending' });
  const [novels, setNovels] = useState<{ date: string; data: Loadable<RankingNovel[]> } | null>(null);

  const latest = useMemo(() => (available.length ? parseISO([...available].sort().at(-1)!) : null), [available]);
  const earliest = useMemo(() => (available.length ? parseISO([...available].sort()[0]) : null), [available]);

  useEffect(() => {
    getAvailableDates()
      .then(r => {
        const ds: string[] = r.data.available_dates ?? [];
        setAvailable(ds);
        if (ds.length) {
          const last = parseISO([...ds].sort().at(-1)!);
          setEndDate(last);
          // N일 = 첫날과 마지막 날이 N일 떨어진 기간(수집일 N+1개, 2026-12-06).
          setStartDate(subDays(last, DEFAULT_DAYS));
        } else setLoading(false);
      })
      .catch(() => { setError('수집일 목록을 불러오지 못했습니다.'); setLoading(false); });
  }, []);

  const windowDates = useMemo(() => {
    if (!startDate || !endDate) return [];
    const s = format(startDate, 'yyyy-MM-dd');
    const e = format(endDate, 'yyyy-MM-dd');
    return available.filter(d => d >= s && d <= e).sort();
  }, [available, startDate, endDate]);
  const hasDates = available.length > 0;
  const first = windowDates[0];
  const last = windowDates.at(-1);
  const tooLong = !!first && !!last && differenceInCalendarDays(parseISO(last), parseISO(first)) > MAX_SPAN_DAYS;
  // 평소 흔들림을 잴 앞 기간까지 받는다 — 상한(180일) 안에서, 수집 첫날보다 앞으로는 가지 않는다.
  const fetchFrom = useMemo(() => {
    if (!first || !last) return null;
    const want = subDays(parseISO(first), BASE_DAYS);
    const cap = subDays(parseISO(last), MAX_SPAN_DAYS);
    return format(maxDate([want, cap, earliest ?? want]), 'yyyy-MM-dd');
  }, [first, last, earliest]);

  // 달력에서 시작일만 고른 동안(종료일 없음)은 직전 결과를 그대로 둔다(2026-12-06).
  const picking = startDate != null && endDate == null;
  useEffect(() => {
    if (picking) return;
    if (tooLong) { setSeries(null); setError(null); setLoading(false); return; }
    if (!first || !last || first === last || !fetchFrom) { setSeries(null); if (hasDates) setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOpenTag(null);
    getTagSeries(fetchFrom, last)
      .then(r => { if (!cancelled) setSeries({ ...(r.data as TagSeriesResponse), viewFirst: first, viewLast: last }); })
      .catch(() => { if (!cancelled) { setSeries(null); setError('태그 데이터를 불러오지 못했습니다.'); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [first, last, fetchFrom, hasDates, tooLong, retry, picking]);

  const from = useMemo(() => (series ? series.dates.findIndex(d => d >= series.viewFirst) : -1), [series]);
  const shownLast = series?.viewLast;
  const lists = useMemo(() => buildTagTrends(series, from), [series, from]);
  const notes = notesFor(tab);
  const ref = (id: string) => <FootnoteRef id={id} n={notes.findIndex(x => x.id === id) + 1} />;

  // 처음 펼칠 때 마지막 날 작품 목록을 받는다(태그 한 장).
  useEffect(() => {
    if (!openTag || !shownLast || novels?.date === shownLast) return;
    const key = shownLast;
    setNovels({ date: key, data: 'loading' });
    getNovelRankingsByDate(key)
      .then(r => setNovels(cur => (cur?.date === key ? { date: key, data: normalizeNovels(Array.isArray(r.data) ? r.data : []) } : cur)))
      .catch(() => setNovels(cur => (cur?.date === key ? { date: key, data: 'error' } : cur)));
  }, [openTag, shownLast, novels?.date]);

  const pickRange = (n: number) => {
    if (!latest) return;
    setRangeDays(n);
    setStartDate(subDays(latest, n));
    setEndDate(latest);
  };
  const toggle = (tag: string) => setOpenTag(cur => (cur === tag ? null : tag));
  const expand = (t: TagTrend) => (series
    ? <TagCard tag={t.tag} line={{ values: t.line, from: series.viewFirst, to: series.viewLast }}
      novels={novels && novels.date === series.viewLast ? novels.data : 'loading'}
      novelHref={id => `/novels/${id}`}
      novelsHref={`/novels/rankings/${series.viewLast}?tag=${encodeURIComponent(t.tag)}`} />
    : null);

  // 기본 = 평소 대비 배수(상승은 큰 순, 하락은 많이 내린 순). 변화 · 작품 수로도 다시 볼 수 있다.
  const onSort = (k: string) => setSort(cur => (cur.key === k ? { key: cur.key, direction: cur.direction === 'ascending' ? 'descending' : 'ascending' } : { key: k as SortKey, direction: 'descending' }));
  const sortVal = (t: TagTrend) => (sort.key === 'mult' ? (tab === 'spikes' ? t.spikeMult ?? 0 : t.mult ?? 0) : sort.key === 'share' ? (tab === 'spikes' ? t.spike : t.shareChange) : t.last.count);
  const sorted = (rows: TagTrend[]) => {
    // 하락의 '변화 · 배수'는 내림차순 = 많이 내린 순(값이 작은 순)으로 읽힌다.
    const invert = tab === 'fallers' && sort.key !== 'count';
    const dir = (sort.direction === 'descending') !== invert ? -1 : 1;
    return [...rows].sort((a, b) => (sortVal(a) - sortVal(b)) * dir || a.tag.localeCompare(b.tag, 'ko'));
  };

  const trendCols: RankColumn<TagTrend>[] = [
    { key: 'tag', header: '태그', aside: ref('elig'), width: 'minmax(0,1.1fr)', render: t => tagCell(t.tag) },
    { key: 'line', header: '흐름', width: '104px', render: line },
    { key: 'score', header: '인기 점수', aside: ref('score'), width: 'minmax(136px,1fr)', render: t => shares(t.first.score, t.last.score) },
    { key: 'chg', header: '변화', aside: ref('chg'), width: 'minmax(88px,0.7fr)', sortKey: 'share', render: t => pctpShown(t.first.score, t.last.score) },
    { key: 'mult', header: '평소 대비', aside: ref('usual'), width: 'minmax(104px,0.7fr)', sortKey: 'mult', render: t => strong(times(t.mult)) },
    { key: 'count', header: '작품 수', width: 'minmax(96px,0.7fr)', sortKey: 'count', render: t => <>{formatInt(t.first.count)} → {formatInt(t.last.count)}</> },
  ];
  const spikeCols: RankColumn<TagTrend>[] = [
    { key: 'tag', header: '태그', aside: ref('elig'), width: 'minmax(0,1.1fr)', render: t => tagCell(t.tag) },
    { key: 'line', header: '흐름', width: '104px', render: line },
    { key: 'peak', header: '첫날 · 최고 · 마지막 날', aside: ref('score'), width: 'minmax(220px,1.3fr)', render: t => <>{formatRatio(t.first.score)} · {formatRatio(t.peak.score)} <small className="rank-sub">{formatDateKo(t.peak.date)}</small> · {formatRatio(t.last.score)}</> },
    { key: 'spike', header: '치솟은 폭', aside: ref('chg'), width: 'minmax(96px,0.7fr)', sortKey: 'share', render: t => pctpShown(Math.max(t.first.score, t.last.score), t.peak.score) },
    { key: 'mult', header: '평소 대비', aside: ref('usual'), width: 'minmax(104px,0.7fr)', sortKey: 'mult', render: t => strong(times(t.spikeMult)) },
  ];

  const mrow = (t: TagTrend) => (
    <div className="rank-mrow rank-mrow--plain">
      <div className="rank-mrow__main">{tagCell(t.tag)}
        <p className="mrow-facts">
          {tab === 'spikes'
            ? <><span>{formatRatio(t.first.score)} → 최고&nbsp;{formatRatio(t.peak.score)} → {formatRatio(t.last.score)}</span><span>평소의&nbsp;<b>{times(t.spikeMult)}</b></span></>
            : <><span>인기&nbsp;{shares(t.first.score, t.last.score)}&nbsp;{pctpShown(t.first.score, t.last.score)}</span><span>평소의&nbsp;<b>{times(t.mult)}</b></span><span>작품&nbsp;{t.first.count}&nbsp;→ {t.last.count}</span></>}
        </p>
      </div>
      <div className="rank-mrow__aside">{line(t)}</div>
    </div>
  );

  const tooShort = !loading && !error && windowDates.length > 0 && windowDates.length < 2;
  const rows = sorted(lists[tab]);

  return (
    <div className="page-shell tag-trends-page">
      <PageTitle title="태그 트렌드"
        nav={
          <div className="period-pick">
            {RANGES.map(n => (
              <button key={n} type="button" className={rangeDays === n ? 'is-on' : undefined} aria-pressed={rangeDays === n} onClick={() => pickRange(n)}>{n}일</button>
            ))}
            <DateRangePicker startDate={startDate} endDate={endDate}
              availableDates={available.map(d => parseISO(d))}
              onStartDateChange={d => { setRangeDays(null); setStartDate(d); }}
              onEndDateChange={d => { setRangeDays(null); setEndDate(d); }} />
          </div>
        }
        aside={<ViewSwitch label="태그 보기" items={[
          { to: '/tags/rankings', label: '오늘', on: false },
          { to: '/tags/trends', label: '기간 트렌드', on: true },
        ]} />}
        meta={picking ? '종료일을 고르세요' : first && last && first !== last ? `수집일 ${windowDates.length}일` : ' '} />

      {first && last && crossesSampleChange(first, last) ? (
        <p className="period-warn">2025년 7월 21일에 수집 범위가 300편에서 500편으로 바뀌어 이 기간의 작품 수는 비교할 수 없습니다(인기 점수는 비율이라 비교할 수 있습니다).</p>
      ) : null}

      <TabBar<Tab> ariaLabel="목록" value={tab} onChange={t => { setTab(t); setOpenTag(null); }}
        items={(Object.keys(TAB_LABEL) as Tab[]).map(k => ({ key: k, label: TAB_LABEL[k], count: series ? lists[k].length : undefined }))} />

      {error ? <p className="empty-line">{error} <button type="button" className="link-button" onClick={() => setRetry(n => n + 1)}>다시 시도</button></p>
        : loading && !series ? <SkeletonRows />
        : tooLong ? <p className="empty-line">기간은 최대 {MAX_SPAN_DAYS}일까지 고를 수 있습니다.</p>
        : tooShort ? <p className="empty-line">기간 안에 수집일이 2일 이상 있어야 비교할 수 있습니다.</p>
        : (
          <Stale loading={loading}><RankTable<TagTrend> ariaLabel={TAB_LABEL[tab]} rows={rows} rowKey={t => t.tag} columns={tab === 'spikes' ? spikeCols : trendCols}
            rowHeight={52} expandedKey={openTag} expandOnMobile emptyText={EMPTY_TEXT[tab]} notes={notes}
            sort={sort} onSort={onSort} onToggleRow={t => toggle(t.tag)} renderExpanded={expand} renderMobileRow={mrow} /></Stale>
        )}

      {!error && series ? <Footnotes notes={notes} /> : null}
    </div>
  );
}
