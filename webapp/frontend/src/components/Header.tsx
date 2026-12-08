import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Search } from './Search';
import ThemeToggle from './ThemeToggle';
import CoverMaskToggle from './CoverMaskToggle';
import { List, Search as SearchIcon, X } from 'react-bootstrap-icons';

// '태그'는 태그 랭킹과 태그 트렌드 두 경로에서 모두 켜진다 — 트렌드는 태그 페이지 안에서 전환한다.
const NAV_LINKS = [
  { to: '/novels/rankings', label: '랭킹', match: ['/novels'] },
  { to: '/tags/rankings', label: '태그', match: ['/tags'] },
  { to: '/contests', label: '공모전', match: ['/contests'] },
  { to: '/trends', label: '분석', match: ['/trends'] },
];

type Panel = 'menu' | 'search';

const Header = () => {
  const { pathname } = useLocation();
  // 열린 판을 경로에 묶어 둔다 — 메뉴 링크·검색 결과로 다른 화면에 가면 따로 닫지 않아도 닫힌다.
  const [opened, setOpened] = useState<{ panel: Panel; at: string } | null>(null);
  const panel = opened?.at === pathname ? opened.panel : null;
  const toggle = (p: Panel) => setOpened(panel === p ? null : { panel: p, at: pathname });
  const close = () => setOpened(null);
  const isOn = (match: string[]) => match.some(m => pathname === m || pathname.startsWith(m + '/'));

  return (
    <header className="app-header">
      <div className="app-header-inner">
        {/* 좁은 화면에서는 설명 · 이름이 숨으므로 링크 이름을 따로 준다. */}
        <NavLink to="/" className="app-header-brand" onClick={close} aria-label="Readerboard 노벨피아 랭킹">
          {/* 책 세 권 = 순위 막대: 가운데 가장 높은 책이 1위(강조색), 오른쪽 책은 기대 서 있다. 파비콘(src/assets/favicon.svg)과 같은 모양. */}
          <svg className="app-header-mark" viewBox="0 0 22 20" width="22" height="20" aria-hidden="true" focusable="false">
            <rect x="2.2" y="7" width="4.4" height="11" rx="1" />
            <rect className="app-header-mark-top" x="7.6" y="2" width="4.4" height="16" rx="1" />
            <rect x="15.2" y="8" width="4.4" height="10" rx="1" transform="rotate(-18 15.2 18)" />
          </svg>
          <span className="app-header-name">Readerboard</span>
          <span className="app-header-tagline">노벨피아 랭킹</span>
        </NavLink>

        <div className="app-header-center">
          <nav className="app-header-nav" aria-label="주요 메뉴">
            {NAV_LINKS.map(({ to, label, match }) => (
              <NavLink
                key={to}
                to={to}
                className={`app-header-link${isOn(match) ? ' app-header-link--active' : ''}`}
                onClick={close}
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="app-header-search">
            <Search />
          </div>
        </div>

        <div className="app-header-actions">
          {/* 좁은 화면에서는 헤더 검색창을 숨기므로 메뉴 안에 묻지 않고 아이콘 하나로 바로 연다. */}
          <button
            type="button"
            className="app-header-menu-button app-header-search-button"
            onClick={() => toggle('search')}
            aria-label={panel === 'search' ? '검색 닫기' : '작품·작가 검색'}
            aria-expanded={panel === 'search'}
          >
            {panel === 'search' ? <X size={22} /> : <SearchIcon size={18} />}
          </button>
          <CoverMaskToggle />
          <ThemeToggle />
          <button
            type="button"
            className="app-header-menu-button"
            onClick={() => toggle('menu')}
            aria-label={panel === 'menu' ? '메뉴 닫기' : '메뉴 열기'}
            aria-expanded={panel === 'menu'}
          >
            {panel === 'menu' ? <X size={22} /> : <List size={20} />}
          </button>
        </div>
      </div>

      {panel === 'search' ? (
        <div className="app-header-mobile-search">
          <Search autoFocus />
        </div>
      ) : null}

      {panel === 'menu' ? (
        <nav className="app-header-mobile-menu" aria-label="주요 메뉴">
          {NAV_LINKS.map(({ to, label, match }) => (
            <NavLink
              key={to}
              to={to}
              className={`mobile-nav-link${isOn(match) ? ' mobile-nav-link--active' : ''}`}
              onClick={close}
            >
              {label}
            </NavLink>
          ))}
          {/* 바닥글에만 있던 수집 기준 문서 — 표가 길어 바닥글에 사실상 닿지 않는다. */}
          <NavLink to="/data-collection-info" onClick={close}
            className={`mobile-nav-link mobile-nav-link--sub${isOn(['/data-collection-info']) ? ' mobile-nav-link--active' : ''}`}>
            수집 및 랭킹 기준
          </NavLink>
        </nav>
      ) : null}
    </header>
  );
};

export default Header;
