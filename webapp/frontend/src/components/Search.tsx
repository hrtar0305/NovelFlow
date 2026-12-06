import { useRef, useEffect } from 'react';
import { liteClient } from 'algoliasearch/lite';
import { InstantSearch, SearchBox, Hits, useInstantSearch, useSearchBox } from 'react-instantsearch';
import { Link } from 'react-router-dom';
import type { Hit, SearchClient } from 'instantsearch.js';
import { debounce } from 'instantsearch.js/es/lib/utils';
import './Search.css';

const appId = import.meta.env.VITE_ALGOLIA_APP_ID || 'YOUR_APP_ID';
const apiKey = import.meta.env.VITE_ALGOLIA_SEARCH_API_KEY || 'YOUR_SEARCH_ONLY_API_KEY';

const originalSearchClient = liteClient(appId, apiKey) as SearchClient;

// 500ms 디바운스 — 빠른 타이핑 중 불필요한 요청 차단
const debouncedSearch = debounce(
  originalSearchClient.search.bind(originalSearchClient),
  500
) as SearchClient['search'];

// 빈 쿼리(초기 마운트 등)는 API 요청 자체를 건너뜀
const searchClient: SearchClient = {
  ...originalSearchClient,
  search(requests) {
    if (requests.every(({ params }) => !params?.query)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return Promise.resolve({ results: requests.map(() => ({ hits: [], nbHits: 0, page: 0, nbPages: 0, hitsPerPage: 0, processingTimeMS: 0, exhaustiveNbHits: true, query: '', params: '' })) }) as any;
    }
    return debouncedSearch(requests);
  },
};

function HitComponent({ hit }: { hit: Hit }) {
  const { clear } = useSearchBox();
  const isNovel = hit.type === 'novel';
  const url = isNovel ? `/novels/${hit.id}` : `/authors/${hit.id}`;

  // 한 줄에 [종류 | 이름]. 전에는 이름 아래 줄마다 '소설'이 반복돼 결과가 두 배로 길었다 — 종류는 맨 앞 고정 폭 칸에 흐리게 두어
  // 이름 시작선을 맞춘다(2026-12-06). 작품 색인에는 이름·ID 말고 실린 값이 없어(update_search_index.py) 작가명 같은 구별 정보는 아직 못 붙인다.
  return (
    <Link to={url} className="aa-ItemLink" onClick={clear}>
      <div className="aa-ItemContent">
        <span className="aa-ItemType">{isNovel ? '작품' : '작가'}</span>
        <div className="aa-ItemTitle">{hit.name}</div>
      </div>
    </Link>
  );
}

function SearchContent({ autoFocus }: { autoFocus?: boolean }) {
  const { uiState, results } = useInstantSearch();
  const { clear } = useSearchBox();
  const query = uiState.novels_and_authors?.query || '';
  const showResults = query.length > 0 && results.query === query;
  const wrapperRef = useRef<HTMLDivElement>(null);

  // 검색창 바깥 클릭 시 결과창 닫기
  useEffect(() => {
    if (!showResults) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        clear();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showResults, clear]);

  return (
    <div className="search-wrapper" ref={wrapperRef}>
      {/* 표 위 '이 목록에서 찾기'와 범위를 가른다 — 이 상자는 수집한 모든 작품·작가를 찾는다. */}
      <SearchBox placeholder="작품·작가 검색" className="search-box" autoFocus={autoFocus} />
      {showResults && (
        <div className="search-results">
          {results.nbHits === 0 ? (
            <div className="search-no-results">검색 결과가 없습니다.</div>
          ) : (
            <Hits hitComponent={HitComponent} />
          )}
        </div>
      )}
    </div>
  );
}

export function Search({ autoFocus }: { autoFocus?: boolean } = {}) {
  if (!appId || appId === 'YOUR_APP_ID') {
    return (
      <div className="search-placeholder">잠시 검색할 수 없습니다.</div>
    );
  }

  return (
    <InstantSearch
      searchClient={searchClient}
      indexName="novels_and_authors"
      future={{ preserveSharedStateOnUnmount: true }}
    >
      <SearchContent autoFocus={autoFocus} />
    </InstantSearch>
  );
}
