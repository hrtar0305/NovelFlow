import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { format, parseISO, subDays } from 'date-fns';
import { useContestNovelData } from '../hooks/useContestNovelData';
import { getContestNovelTrend } from '../services/api';
import NovelHeader from '../components/novel/NovelHeader';
import AwardText from '../components/contest/AwardText';
import { describeContestRank, type CurrentRank } from '../utils/currentRank';
import { contestTrendRow, type ContestTrendRow } from '../utils/contestNovels';
import { formatDateKo, formatMan, formatRatio } from '../utils/format';
import { LATEST_CONTEST_YEAR, contestConfig } from '../utils/contest';
import MetricsSection from '../components/novel/MetricsSection';
import { retentionNums } from '../components/novel/retention';
import { buildMetricPoints } from '../utils/metricSeries';
import { useUploads } from '../hooks/useUploads';
import ContestPhases from '../components/contest/ContestPhases';

/**
 * 공모전 작품 상세(2026-09-30 개편) — 일간 작품 상세와 같은 머리·섹션 문법.
 * 공모전 이름·수상은 제목 위 눈썹 라벨이 아니라 작가 줄에 둔다. 한 줄 수치는 공모전용으로 바꾼다 — 2025 는 잔류율이 없고,
 * 2026~ 은 목록 표처럼 초반·최신 잔류를 근거 조회수와 함께 붙인다.
 * 전일 대비는 실제 직전 수집일 기준이다(DECISIONS 2026-07-01).
 */
/** 이 공모전 참가작이면 모두 다는 배지 — 공모전 상세에서는 걸러 낸다(배지 이름은 백엔드 `_badge_labels`).
 *  '자유연재'는 지금은 모두에게 있지만 PLUS 로 옮기는 작품이 생기면 갈라지는 값이라 남긴다(2026-10-04 사용자). */
const CONTEST_COMMON_BADGES = new Set(['우주최강']);

// 같은 라우트에서 작품·연도만 바뀌면 컴포넌트가 재사용돼 기간·표지 상태와 늦게 온 이전 작품 응답이 남는다 — 작품마다 새로 띄운다
// (일간 상세 NovelDetailPage 와 같은 방식).
const ContestNovelDetailPage = () => {
  const { year = LATEST_CONTEST_YEAR, novelId } = useParams<{ year: string; novelId: string }>();
  return <ContestNovelDetailBody key={`${year}/${novelId}`} />;
};

const ContestNovelDetailBody = () => {
  const { year = LATEST_CONTEST_YEAR, novelId } = useParams<{ year: string; novelId: string }>();
  const cfg = contestConfig(year);
  const daily = cfg.headline === 'daily';
  const data = useContestNovelData(year, novelId);
  const { trendData, dataStart, details, error, contestDatesSet } = data;


  // 머리의 전일 대비는 차트 기간과 따로, 마지막 기록일까지 열흘치를 불러와 직전 수집일과 비교한다.
  const [head, setHead] = useState<{ id: string; series: Array<{ Date: string; Ranking: number | null }> } | null>(null);
  const detailDate = (details as { Date?: string } | null)?.Date;
  useEffect(() => {
    if (!novelId || !detailDate) return;
    let cancelled = false;
    const end = parseISO(detailDate);
    getContestNovelTrend(parseInt(year, 10), novelId, format(subDays(end, 10), 'yyyy-MM-dd'), detailDate)
      .then(r => { if (!cancelled) setHead({ id: novelId, series: (r.data || []).map((d: ContestTrendRow) => ({ Date: d.Date, Ranking: contestTrendRow(d, daily).Ranking })) }); })
      .catch(() => { /* 변동만 비워 둔다 */ });
    return () => { cancelled = true; };
  }, [year, novelId, detailDate, daily]);
  // 그날 조회가 늘지 않았으면 일간 순위는 0 끼리 동점에 매긴 번호라 크게 띄우지 않는다(2026-12-06). 상세 API 의 view_change 는
  // 늘 0 이라 쓸 수 없고, 위 열흘치 추이(ViewDelta)를 contestTrendRow 가 거른 결과 — 그날 순위가 비었는데 상세에는 순위가 있으면 — 로 본다.
  const headDay = head && head.id === novelId ? head.series.find(p => p.Date === detailDate) : undefined;
  const flat = daily && details != null && !details.is_unavailable && details.Ranking != null && headDay != null && headDay.Ranking == null;
  const current = useMemo((): CurrentRank => (flat ? { kind: 'none', note: '조회가 늘지 않아 일간 순위 없음' } : describeContestRank({
    detailDate, detailRank: (details as { Ranking?: number } | null)?.Ranking,
    series: head && head.id === novelId ? head.series : [], collected: contestDatesSet,
  })), [flat, details, detailDate, head, novelId, contestDatesSet]);

  // 공모전은 전날 = 실제 직전 수집일(DECISIONS 2026-07-01).
  const points = useMemo(() => buildMetricPoints(trendData, 'collection', dataStart ?? undefined), [trendData, dataStart]);
  // 연재 기록은 2026 공모전부터(2025 는 넣지 않는다 — 연재 줄을 숨긴다).
  const uploads = useUploads(novelId, points[0]?.date, points.at(-1)?.date, year !== '2025');

  if (error) return <div className="page-shell"><p className="empty-line">{error} <Link to={`/contests/${year}`}>공모전 {year} 목록으로 가기</Link></p></div>;
  if (!details) return <div className="page-shell"><div className="rank-skeleton" aria-busy="true"><div /><div /><div /></div></div>;

  const ratio = details.View && details.View > 0 && details.Like != null ? details.Like / details.View : null;
  const award = details.award;
  const veteran = (details as { is_veteran?: boolean | null }).is_veteran;
  const byExtraParts: ReactNode[] = [
    veteran === true ? '기성 작가' : veteran === false ? '신인 작가' : null,
    // 최신 수집이 자리표시(삭제·비공개 등)면 알린다 — 수치는 직전 정상 수집일 것이거나 비어 있다.
    details.is_unavailable ? `최근 수집 때 열리지 않음${details.values_date ? `(수치는 ${formatDateKo(details.values_date)} 기준)` : ''}` : null,
  ].filter(Boolean);
  // 참가작이면 모두 다는 공모전 배지는 이 화면에서 정보가 아니다.
  const headDetails = { ...details, badges: (details.badges ?? []).filter(b => !CONTEST_COMMON_BADGES.has(b)) };

  return (
    <div>
      <NovelHeader
        details={headDetails}
        current={current}
        backTo={{ to: `/contests/${year}`, label: `우주최강 공모전 ${year}` }}
        tagHref={t => `/contests/${year}?tag=${encodeURIComponent(t)}`}
        // 공모전 이름은 위 '‹ 우주최강 공모전 {year}' 링크에 이미 있다 — 작가 줄에는 기성/신인·열리지 않음만.
        // 수상은 표처럼 제목 위 머리말(작가 줄 태그는 눈에 띄지 않았다, 2026-12-06).
        byExtra={byExtraParts.length ? <span className="detail-head__contest">{byExtraParts.map((p, i) => <span key={i}>{i ? ' · ' : ''}{p}</span>)}</span> : undefined}
        kicker={<AwardText award={award} />}
        nums={[
          { label: '조회', value: formatMan(details.View) },
          { label: '추천', value: formatMan(details.Like) },
          { label: '선호', value: formatMan(details.Fav) },
          { label: '추천비', value: formatRatio(ratio, 2) },
          // 2026~ 목록 표에 있는 잔류율은 상세에도 둔다(유효 회차 30 미만이면 '–' — 대체 계산으로 채우지 않는다).
          ...(daily ? retentionNums(details) : []),
        ]}
      />

      <MetricsSection {...data} fetchRange={data.fetchTrendData} kind="contest" points={points} uploads={uploads} events={cfg.events} />

      {/* 구간별 표(2026~) — 공모전 전체 기간을 따로 받아 일정 구간으로 나눈다. */}
      {cfg.phases && novelId && data.maxDate ? (
        <ContestPhases year={year} novelId={novelId} phases={cfg.phases} novelDates={data.novelAvailableDatesSet}
          last={format(data.maxDate, 'yyyy-MM-dd')} daily={daily} />
      ) : null}

    </div>
  );
};

export default ContestNovelDetailPage;
