import { missingDateState } from '../utils/format';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { format, isValid, parseISO, subDays } from 'date-fns';
import { getAvailableDates, getNovelRankingsByDate, getTagPairsByDate, getTagRankingsByDate, getTagSeries } from '../services/api';
import PageTitle from '../components/ui/PageTitle';
import DateNav from '../components/ui/DateNav';
import ViewSwitch from '../components/ui/ViewSwitch';
import TagCard, { type Loadable } from '../components/tag/TagCard';
import TagPairs, { type TagPairsResponse } from '../components/tag/TagPairs';
import type { TagSeriesResponse } from '../utils/tagTrends';
import DailyTagBoard from '../components/tag/DailyTagBoard';
import { populationLabel, poolFromSeries, type DailyTag } from '../utils/tagZones';
import { normalizeNovels, type RankingNovel } from '../utils/rankingQuery';

/**
 * 태그 랭킹. 표 하나 + 구역 필터 + 행 펼침(태그 한 장) + 지형 지도(판은 `DailyTagBoard` — 2026 공모전 태그와 공유) + 함께 쓰이는 태그.
 * 들어올 때 30일 시계열을 함께 받는다 — 구역은 최근 7일 합산으로 판정하고(2026-12-06), 태그 한 장의 인기 점수 선도 여기서 그린다.
 * 태그 한 장의 작품 목록은 처음 펼칠 때 그날 일간 랭킹 목록을 한 번 받는다(하루 캐시, 일간 랭킹 페이지와 같은 요청).
 */

const HISTORY_DAYS = 30;

export default function TagRankingsPage() {
  const { date: dateParam } = useParams();
  const navigate = useNavigate();

  const [dates, setDates] = useState<Set<string>>(new Set());
  const [tags, setTags] = useState<DailyTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openTag, setOpenTag] = useState<string | null>(null);
  const [series, setSeries] = useState<{ date: string; data: Loadable<TagSeriesResponse> } | null>(null);
  const [novels, setNovels] = useState<{ date: string; data: Loadable<RankingNovel[]> } | null>(null);
  const [pairs, setPairs] = useState<{ date: string; data: TagPairsResponse } | null>(null);

  useEffect(() => {
    getAvailableDates()
      .then(r => setDates(new Set<string>(r.data.available_dates || [])))
      .catch(() => { setError('수집일 목록을 불러오지 못했습니다.'); setLoading(false); });
  }, []);

  const valid = !!dateParam && isValid(parseISO(dateParam)) && dates.has(dateParam);
  useEffect(() => {
    if (dates.size === 0) return;
    if (!valid) {
      navigate(`/tags/rankings/${[...dates].sort().at(-1)}`, { replace: true, state: missingDateState(dateParam) });
      return;
    }
    let cancelled = false;
    const key = dateParam!;
    setLoading(true);
    setError(null);
    setOpenTag(null);
    setSeries({ date: key, data: 'loading' });
    getTagRankingsByDate(key)
      .then(r => { if (!cancelled) setTags(Array.isArray(r.data) ? r.data : []); })
      .catch(() => { if (!cancelled) { setTags([]); setError('태그 랭킹을 불러오지 못했습니다.'); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    // 시계열이 실패해도 표는 그날 하루 판정으로 낸다.
    getTagSeries(format(subDays(parseISO(key), HISTORY_DAYS - 1), 'yyyy-MM-dd'), key)
      .then(r => { if (!cancelled) setSeries({ date: key, data: r.data as TagSeriesResponse }); })
      .catch(() => { if (!cancelled) setSeries({ date: key, data: 'error' }); });
    getTagPairsByDate(key)
      .then(r => { if (!cancelled) setPairs({ date: key, data: r.data as TagPairsResponse }); })
      .catch(() => { if (!cancelled) setPairs(null); });
    return () => { cancelled = true; };
  }, [dateParam, dates, navigate, valid]);

  // 처음 펼칠 때 그날 작품 목록을 받는다.
  useEffect(() => {
    if (!openTag || !dateParam || novels?.date === dateParam) return;
    const key = dateParam;
    setNovels({ date: key, data: 'loading' });
    getNovelRankingsByDate(key)
      .then(r => setNovels(cur => (cur?.date === key ? { date: key, data: normalizeNovels(Array.isArray(r.data) ? r.data : []) } : cur)))
      .catch(() => setNovels(cur => (cur?.date === key ? { date: key, data: 'error' } : cur)));
  }, [openTag, dateParam, novels?.date]);

  const s = series && series.date === dateParam ? series.data : 'loading';
  const pool = useMemo(() => (typeof s === 'object' ? poolFromSeries(s) : null), [s]);

  return (
    <div className="page-shell tag-rankings-page">
      <PageTitle title="태그 랭킹"
        nav={<DateNav value={dateParam ?? null} availableDates={dates} onChange={d => navigate(`/tags/rankings/${d}`)} />}
        aside={<ViewSwitch label="태그 보기" items={[
          { to: `/tags/rankings${dateParam ? `/${dateParam}` : ''}`, label: '오늘', on: true },
          { to: '/tags/trends', label: '기간 트렌드', on: false },
        ]} />}
        meta={`매일 밤 9시 갱신 · ${populationLabel(tags[0])}에 달린 태그`} sourceLink />

      <DailyTagBoard tags={tags} pool={pool} loading={loading || s === 'loading'} error={error} resetKey={dateParam}
        scoreLabel="랭킹 점수" scoreNote="랭킹 점수는 노벨피아가 매긴 일간 랭킹 점수(랭킹 표의 '점수')."
        ariaLabel="태그 순위" emptyText="이 날짜의 태그 랭킹이 없습니다."
        onOpenTag={setOpenTag}
        renderExpanded={t => {
          const row = typeof s === 'object' ? s.tags[t.tag] : undefined;
          return (
            <TagCard tag={t.tag}
              line={typeof s === 'object' ? (row ? { values: row.score, from: s.dates[0], to: s.dates.at(-1)! } : null) : s}
              novels={novels && novels.date === dateParam ? novels.data : 'loading'}
              novelHref={id => `/novels/${id}`}
              novelsHref={`/novels/rankings/${dateParam}?tag=${encodeURIComponent(t.tag)}`} />
          );
        }} />

      {pairs && pairs.date === dateParam && !error ? <TagPairs data={pairs.data} date={dateParam} /> : null}
    </div>
  );
}
