import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getAnalysisReport } from '../services/api';
import { SkeletonBox, Stale } from '../components/ui/Loading';
import PageTitle from '../components/ui/PageTitle';
import type { AnalysisReport } from './analysis/types';
import {
  SummaryLines, FlowSection, PaceSection, RatioSection, DiagnoseSection,
} from './analysis/sections';
import { formatDateDot } from '../utils/format';

/**
 * 분석 — "이 기간 랭킹판에 무슨 일이 있었나"와 "상위권 작품은 어떻게 연재하나"에 답하는 리포트(2026-09-30 개편, 2026-12-06 재구성).
 *
 * **기간 전체를 쓴다. 표본을 뽑지 않는다.** 날짜당 랭킹이 340KB라 90일을 브라우저에서 모으는 건
 * 페이로드 30MB로 불가능해, 적재가 날짜마다 16KB 압축 스냅샷(`RSNAP#<date>`)을 남기고
 * 백엔드가 `batch_get_item` 한 번으로 계산한다. 이 페이지는 그 결과를 받아 그리기만 한다.
 *
 * 기간은 고정 프리셋(7/30/90일)이다 — 고정하면 하루에 창마다 한 번만 계산되고 CDN이 받아 준다. 고른 기간은 `?days=` 로 남긴다
 * (공유·새로고침에서 30일로 돌아가지 않게).
 */
const DAYS = [7, 30, 90] as const;
/** 제목 아래 목차 한 줄 — 첫 화면이 진입 · 이탈 목록으로 차서 아래 섹션이 있는 줄 몰랐다(2026-12-06). id 는 sections.tsx 의 Section. */
const TOC = [
  ['an-pace', '연재 속도와 순위'], ['an-diagnose', '순위대별 전형'], ['an-flow', '들어온 작품과 빠진 작품'],
  ['an-ratio', '덜 알려졌지만 추천이 많은 작품'],
] as const;
type Days = (typeof DAYS)[number];

export default function AnalysisDashboardPage() {
  const [params, setParams] = useSearchParams();
  const days: Days = DAYS.find(d => String(d) === params.get('days')) ?? 30;
  const setDays = (d: Days) => setParams(d === 30 ? {} : { days: String(d) }, { replace: true });
  const [report, setReport] = useState<AnalysisReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    getAnalysisReport(days)
      .then(res => { if (alive) setReport(res.data as AnalysisReport); })
      .catch(err => {
        if (!alive) return;
        setReport(null);
        setError(err?.response?.status === 404 ? '이 기간의 수집 기록이 아직 부족합니다.' : '분석 결과를 불러오지 못했습니다.');
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [days, retry]);

  // 빠진 날이 있을 때만 적는다 — '수집일 N일 전체'를 굳이 밝히면 뭔가 빼는 게 있나 하고 읽힌다.
  // 기간을 바꾸는 동안 이전 기간의 날짜를 흐리게 둔다 — 지우면 제목 줄이 한 줄 줄었다 늘며 아래가 밀린다(2026-10-18).
  const meta = report
    ? <span className={loading ? 'is-stale-text' : undefined}>{formatDateDot(report.start)} ~ {formatDateDot(report.end)}{report.dates_missing > 0 ? ` · 수집이 없는 ${report.dates_missing}일 제외` : ''}</span>
    : '\u00a0'; // 처음 받는 동안에도 줄을 비워 두어 아래가 밀리지 않게

  return (
    <div className="page-shell analysis-page">
      <PageTitle title="분석"
        nav={
          <div className="period-pick" role="group" aria-label="기간">
            {DAYS.map(d => (
              <button key={d} type="button" className={d === days ? 'is-on' : undefined} aria-pressed={d === days} onClick={() => setDays(d)}>{d}일</button>
            ))}
          </div>
        }
        meta={meta} />
      {report ? <nav className="an-toc" aria-label="페이지 목차">{TOC.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav> : null}

      {error ? <p className="empty-line">{error} <button type="button" className="link-button" onClick={() => setRetry(n => n + 1)}>다시 시도</button></p>
        : !report ? (
          <div aria-busy="true">{Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="an-sec"><SkeletonBox style={{ height: 22, width: 240, maxWidth: '60%' }} /><SkeletonBox style={{ height: 260, marginTop: 14 }} /></div>
          ))}</div>
        ) : (
          <Stale loading={loading}>
            {/* 결론 줄은 규칙으로 만든다(2026-12-06) — AI 요약(`ai_summary`)은 생성 경로가 없어 늘 비어 있었다. */}
            <SummaryLines report={report} />
            <PaceSection report={report} />
            <DiagnoseSection report={report} />
            <FlowSection report={report} />
            <RatioSection report={report} />
          </Stale>
        )}
    </div>
  );
}
