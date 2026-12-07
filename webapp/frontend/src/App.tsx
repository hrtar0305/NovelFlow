import { Suspense, lazy, type ReactNode } from 'react';
import { Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import ErrorBoundary from './components/ui/ErrorBoundary';
import AppShell from './components/layout/AppShell';
import './styles/index.css';
import { LATEST_CONTEST_YEAR, isContestYear } from './utils/contest';

const NovelRankingsPage = lazy(() => import('./pages/NovelRankingsPage'));
const TagRankingsPage = lazy(() => import('./pages/TagRankingsPage'));
const AnalysisDashboardPage = lazy(() => import('./pages/AnalysisDashboardPage'));
const NovelDetailPage = lazy(() => import('./pages/NovelDetailPage'));
const AuthorPage = lazy(() => import('./pages/AuthorPage'));
const ContestPage = lazy(() => import('./pages/ContestPage'));
const ContestNovelDetailPage = lazy(() => import('./pages/ContestNovelDetailPage'));
const ContestTagRankingsPage = lazy(() => import('./pages/ContestTagRankingsPage'));
const ContestRecapPage = lazy(() => import('./pages/ContestRecapPage'));
const DataCollectionPage = lazy(() => import('./pages/DataCollectionPage'));
const TagTrendsPage = lazy(() => import('./pages/TagTrendsPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

/** 수집하지 않은 공모전 연도는 404 */
function ContestYear({ children }: { children: ReactNode }) {
  const { year } = useParams<{ year: string }>();
  return isContestYear(year) ? children : <NotFoundPage />;
}

const routeFallback = (
  <div className="route-loading" aria-live="polite">
    <span className="route-loading__spinner" />
  </div>
);

function App() {
  const { pathname } = useLocation();
  return (
    <AppShell>
      <ErrorBoundary resetKey={pathname}>
      <Suspense fallback={routeFallback}>
        <Routes>
          <Route path='/' element={<Navigate to="/novels/rankings" replace />} />
          <Route path='/contests' element={<Navigate to={`/contests/${LATEST_CONTEST_YEAR}`} replace />} />
          <Route path='/novels/rankings/:date?' element={<NovelRankingsPage />} />
          <Route path='/tags/rankings/:date?' element={<TagRankingsPage />} />
          <Route path='/trends' element={<AnalysisDashboardPage />} />
          <Route path='/tags/trends' element={<TagTrendsPage />} />
          {/* 태그 트렌드는 한때 데이터 분석의 하위 경로였다. 지금은 독립 화면이고
              `/tags/rankings` 와 짝을 이루므로 `/tags/trends` 로 옮겼다.
              옛 링크와 북마크를 위해 리다이렉트를 남긴다. */}
          <Route path='/trends/tags' element={<Navigate to="/tags/trends" replace />} />
          <Route path='/novels/:novelId' element={<NovelDetailPage />} />
          {/* 정적 경로라 '/contests/:year/:date?' 보다 먼저 맞는다(react-router 순위). 결산은 2026 만 있다. */}
          <Route path='/contests/2026/recap' element={<ContestRecapPage />} />
          <Route path='/contests/:year/:date?' element={<ContestYear><ContestPage /></ContestYear>} />
          <Route path='/contests/:year/tags/rankings/:date?' element={<ContestYear><ContestTagRankingsPage /></ContestYear>} />
          <Route path='/contests/:year/novels/:novelId' element={<ContestYear><ContestNovelDetailPage /></ContestYear>} />
          <Route path='/authors/:authorId' element={<AuthorPage />} />
          <Route path='/data-collection-info' element={<DataCollectionPage />} />
          <Route path='/trends/novels' element={<Navigate to="/novels/rankings" replace />} />
          <Route path='*' element={<NotFoundPage />} />
        </Routes>
      </Suspense>
      </ErrorBoundary>
    </AppShell>
  );
}

export default App;
