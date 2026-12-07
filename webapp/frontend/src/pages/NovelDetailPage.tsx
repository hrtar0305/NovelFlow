import { useMemo, useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useNovelData } from '../hooks/useNovelData';
import NovelHeader from '../components/novel/NovelHeader';
import { describeCurrentRank, previousCalendarDay } from '../utils/currentRank';
import { getNovelTrend } from '../services/api';
import { format } from 'date-fns';
import MetricsSection from '../components/novel/MetricsSection';
import { buildMetricPoints } from '../utils/metricSeries';
import { useUploads } from '../hooks/useUploads';
import { useRankBand } from '../hooks/useRankBand';
import { formatDateKo, formatMan, formatRatio } from '../utils/format';

// 같은 라우트에서 작품만 바뀌면(헤더 검색 등) 컴포넌트가 재사용돼 기간 버튼·표지 '보기' 같은 상태가
// 이전 작품 것으로 남는다. 작품 ID를 key로 줘 작품마다 본문을 새로 띄운다.
const NovelDetailPage = () => {
  const { novelId } = useParams<{ novelId: string }>();
  return <NovelDetailBody key={novelId} novelId={novelId} />;
};

const NovelDetailBody = ({ novelId }: { novelId: string | undefined }) => {
  const data = useNovelData(novelId);
  const { novelData, dataStart, details, error, maxDate } = data;

  // 머리의 전일 대비는 차트 기간과 따로, 달력 기준 전날~마지막 기록일 2일치를 불러와 계산한다.
  // 차트 창은 작품의 첫 기록일에서 잘리므로(처음 진입한 작품은 하루뿐) 거기서 계산하면 NEW가 빠진다.
  const latestDate = maxDate ? format(maxDate, 'yyyy-MM-dd') : null;
  const [head, setHead] = useState<{ id: string; series: Array<{ Date: string; Ranking: number | null }> } | null>(null);
  useEffect(() => {
    const lastDate = details?.Date;
    if (!novelId || !lastDate || details?.ID !== novelId) return;
    let cancelled = false;
    getNovelTrend(novelId, previousCalendarDay(lastDate), lastDate)
      .then(r => { if (!cancelled) setHead({ id: novelId, series: r.data }); })
      .catch(() => { /* 실패하면 변동만 비워 둔다(순위는 상세 API 값으로 보인다) */ });
    return () => { cancelled = true; };
  }, [novelId, details]);
  const current = useMemo(
    () => describeCurrentRank({
      detailDate: details?.Date, detailRank: details?.Ranking, latestDate,
      series: head && head.id === novelId ? head.series : [],
    }),
    [details, latestDate, head, novelId],
  );

  const points = useMemo(() => buildMetricPoints(novelData, 'calendar', dataStart ?? undefined), [novelData, dataStart]);
  const uploads = useUploads(novelId, points[0]?.date, points.at(-1)?.date);

  // 비교 기준(2026-12-06): 마지막 기록일 일간 랭킹에서 같은 순위대(50위 칸)의 중앙값 — 머리에는 추천비 · 잔류, 조회 증가 줄에는 가로 점선.
  const band = useRankBand(details?.Date, details?.Ranking);
  const baseline = band && band.n >= 5 ? (
    <p className="detail-head__base"><span className="detail-head__base-row">
      <span>같은 순위대 {band.lo}~{band.hi}위 {band.n}편의 중앙값</span>
      <span>추천비 <b>{formatRatio(band.ratio, 2)}</b></span>
      <span>초반 잔류 <b>{formatRatio(band.early, 0)}</b></span>
      <span>최신 잔류 <b>{formatRatio(band.recent, 0)}</b></span>
    </span></p>
  ) : null;
  const viewRef = band?.view && details?.Date ? {
    value: band.view, label: formatMan(band.view),
    note: `조회 증가의 가로 점선(왼쪽 값) = ${formatDateKo(details.Date)} 같은 순위대(${band.lo}~${band.hi}위)의 하루 조회 증가 중앙값 +${formatMan(band.view)}. 그날 하루 기준이라, 기간 중 순위가 크게 달랐던 날과는 바로 견주기 어렵습니다.`,
  } : undefined;

  // 돌아갈 길을 둔다 — 없는 작품 번호로 들어오면 문구 하나만 남았다(2026-12-06).
  if (error) return <div className="page-shell"><p className="empty-line">{error} <Link to="/novels/rankings">일간 랭킹으로 가기</Link></p></div>;
  if (!details) return <div className="page-shell"><div className="rank-skeleton" aria-busy="true"><div /><div /><div /></div></div>;

  return (
    <div>
      <NovelHeader details={details} backTo={{ to: '/novels/rankings', label: '일간 랭킹' }} current={current} baseline={baseline} />
      <MetricsSection {...data} fetchRange={data.fetchNovelData} kind="daily" points={points} uploads={uploads} viewRef={viewRef} />
    </div>
  );
};

export default NovelDetailPage;
