import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { useMediaQuery } from '../../hooks/useIsMobile';
import type { Footnote } from '../ui/Footnotes';

export interface RankColumn<T> {
  key: string;
  header: ReactNode;
  /** grid-template-columns 한 칸 (예: '64px', 'minmax(0,1.5fr)') */
  width: string;
  align?: 'left' | 'right' | 'center';
  sortKey?: string;
  /** 머리글 툴팁(산식). 터치 기기용으로는 표 아래 Footnotes에도 같은 문구를 둔다. */
  title?: string;
  /** 머리글 옆 주석 번호 등. 정렬 버튼 밖에 둔다(버튼 안에 링크를 넣지 않는다). */
  aside?: ReactNode;
  render: (row: T) => ReactNode;
}

interface RankTableProps<T> {
  rows: T[];
  rowKey: (row: T) => string;
  columns: RankColumn<T>[];
  sort?: { key: string; direction: 'ascending' | 'descending' };
  onSort?: (key: string) => void;
  expandedKey?: string | null;
  onToggleRow?: (row: T) => void;
  renderExpanded?: (row: T) => ReactNode;
  /** 펼친 내용을 이 열(key)의 왼쪽 끝부터 둔다 — 행과 같은 격자를 써서 표마다 열 위치가 달라도 제목 칸과 맞는다. 없으면 전체 폭. */
  expandFrom?: string;
  renderMobileRow: (row: T) => ReactNode;
  emptyText: string;
  rowHeight?: number;
  ariaLabel: string;
  /** 이 폭(px) 미만이면 표 대신 renderMobileRow로 그린다. 열이 많은 표는 md(768)보다 넓게 잡는다. */
  compactBelow?: number;
  /** 행에 마우스가 올라가거나(행) 표를 벗어날 때(null). 표와 짝인 차트를 강조할 때 쓴다. */
  onRowHover?: (row: T | null) => void;
  /** 있으면 이만큼만 보이고 아래 '전체 N개 보기'로 펼친다 — 긴 표(태그 수백 개) 아래의 지도·각주가 수만 px 밑에 묻히지 않게. */
  collapseAfter?: number;
  /** '전체 N개 보기'의 단위 — 작품 표는 '편'(사이트의 다른 곳과 같게, 2026-12-06) */
  countUnit?: string;
  /** 좁은 화면에서도 행을 눌러 펼친다(태그 표 — 모바일 행에 링크가 없어 펼침이 유일한 길이다). 작품 표는 제목 링크가 있어 끈다. */
  expandOnMobile?: boolean;
  /** 열 주석(표 아래 Footnotes와 같은 것). 좁은 화면에는 머리글이 없어 주석 번호에 닿을 수 없으므로 '열 설명'으로 펼쳐 보인다. */
  notes?: Footnote[];
}

const ariaSort = (on: boolean, dir?: 'ascending' | 'descending') => (on ? dir : 'none') as 'ascending' | 'descending' | 'none';

export default function RankTable<T>(props: RankTableProps<T>) {
  const { rows: allRows, rowKey, columns, sort, onSort, expandedKey, onToggleRow, renderExpanded, expandFrom, renderMobileRow, emptyText, rowHeight = 60, ariaLabel, compactBelow = 768, onRowHover, collapseAfter, countUnit = '개', expandOnMobile, notes } = props;
  const [showAll, setShowAll] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const collapsed = collapseAfter != null && !showAll && allRows.length > collapseAfter;
  const rows = collapsed ? allRows.slice(0, collapseAfter) : allRows;
  const isMobile = useMediaQuery(`(max-width: ${compactBelow - 0.02}px)`);
  const listRef = useRef<HTMLDivElement>(null);
  // 창 스크롤 가상화는 목록이 문서 맨 위에서 얼마나 떨어져 있는지(scrollMargin)를 알아야 한다.
  // 위쪽 쇼케이스·적용 조건 줄이 늦게 그려져 목록이 밀리므로, 레이아웃 뒤에 재고 크기 변화마다 다시 잰다.
  const [scrollMargin, setScrollMargin] = useState(0);
  const isEmpty = rows.length === 0;
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => setScrollMargin(el.getBoundingClientRect().top + window.scrollY);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    return () => ro.disconnect();
  }, [isEmpty, isMobile]);
  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => (isMobile ? 112 : rowHeight),
    // 필터로 줄이 바뀌어도 잰 높이를 번호가 아니라 작품에 붙인다(앞 작품의 높이가 남아 줄 사이가 비었다).
    getItemKey: i => rowKey(rows[i]),
    overscan: 8,
    scrollMargin,
  });
  const template = columns.map(c => c.width).join(' ');
  const expandCol = expandFrom ? columns.findIndex(c => c.key === expandFrom) + 1 : 0;

  if (isEmpty) return <p className="empty-line">{emptyText}</p>;

  // 좁은 화면에는 정렬 버튼이 든 머리글이 없다 — 같은 정렬 상태를 고르는 선택 상자와 방향 버튼을 표 위에 둔다.
  // onSort 는 모든 화면에서 '같은 열 = 방향 뒤집기, 새 열 = 그 열의 기본 방향'이라 둘 다 onSort 하나로 된다.
  const sortable = onSort ? columns.filter(c => c.sortKey) : [];
  const sortOn = sortable.some(c => c.sortKey === sort?.key);
  const toggles = !!onToggleRow && (!isMobile || !!expandOnMobile);
  const mobileBar = isMobile && (sortable.length > 0 || !!notes?.length) ? (
    <div className="rank-table__mbar">
      {sortable.length > 0 ? (
        <label className="rank-table__msort">
          <span>정렬</span>
          <select value={sortOn ? sort!.key : ''} onChange={e => onSort!(e.target.value)}>
            {sortOn ? null : <option value="" disabled>선택</option>}
            {sortable.map(c => <option key={c.key} value={c.sortKey}>{typeof c.header === 'string' ? c.header : c.key}</option>)}
          </select>
        </label>
      ) : null}
      {sortOn ? (
        <button type="button" className="rank-table__mdir" onClick={() => onSort!(sort!.key)}
          aria-label={`${sort!.direction === 'ascending' ? '오름차순' : '내림차순'}, 눌러서 순서 바꾸기`}>
          {sort!.direction === 'ascending' ? '↑ 오름차순' : '↓ 내림차순'}
        </button>
      ) : null}
      {notes?.length ? (
        <button type="button" className="link-button rank-table__mnotes-btn" aria-expanded={notesOpen} onClick={() => setNotesOpen(o => !o)}>
          열 설명
        </button>
      ) : null}
    </div>
  ) : null;

  // 누를 수 있는 행은 키보드로도 연다(Tab → Enter/Space). 안의 링크에서 누른 키는 링크가 받는다.
  const rowKeys = (row: T) => (onToggleRow ? {
    tabIndex: 0,
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      onToggleRow(row);
    },
  } : {});
  // 접을 때 버튼이 화면에서 같은 자리에 남게 한다 — 표가 수천 px 줄어 버튼과 읽던 자리가 화면 밖으로 날아갔다.
  const toggleAll = (e: MouseEvent<HTMLButtonElement>) => {
    const btn = e.currentTarget;
    const before = btn.getBoundingClientRect().top;
    setShowAll(v => !v);
    requestAnimationFrame(() => window.scrollBy(0, btn.getBoundingClientRect().top - before));
  };

  return (
    <>
    {mobileBar}
    {mobileBar && notesOpen && notes ? (
      <ol className="footnotes rank-table__mnotes">
        {notes.map((n, i) => <li key={n.id}><span className="footnotes__mark">{i + 1}</span>{n.content}</li>)}
      </ol>
    ) : null}
    <div className={`rank-table${toggles ? ' has-toggle' : ''}`} role="table" aria-label={ariaLabel} aria-rowcount={allRows.length}>
      {!isMobile ? (
        <div className="rank-table__head" role="row" style={{ gridTemplateColumns: template }}>
          {columns.map(c => {
            const on = !!c.sortKey && sort?.key === c.sortKey;
            return (
              <div key={c.key} role="columnheader" aria-sort={c.sortKey ? ariaSort(on, sort?.direction) : undefined}
                className={`rank-table__th is-${c.align ?? 'left'}${c.sortKey ? ' is-sortable' : ''}${on ? ' is-on' : ''}`} title={c.title}>
                {c.sortKey ? (
                  // 이름 → 주석 번호 → 정렬 표시 순서. 주석 링크를 버튼 안에 넣을 수 없어 버튼을 나눴다.
                  // 정렬 표시도 눌리지만 키보드·낭독에서는 빼서 같은 버튼이 두 번 잡히지 않게 한다.
                  <>
                    <button type="button" onClick={() => onSort?.(c.sortKey!)}>{c.header}</button>
                    {c.aside}
                    <button type="button" className="rank-table__sort" tabIndex={-1} aria-hidden="true" onClick={() => onSort?.(c.sortKey!)}>
                      {on ? (sort?.direction === 'ascending' ? '↑' : '↓') : '↕'}
                    </button>
                  </>
                ) : <>{c.header}{c.aside}</>}
              </div>
            );
          })}
        </div>
      ) : null}
      <div ref={listRef} className="rank-table__body" style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
        onMouseLeave={onRowHover ? () => onRowHover(null) : undefined}>
        {virtualizer.getVirtualItems().map(v => {
          const row = rows[v.index];
          const key = rowKey(row);
          const open = expandedKey === key;
          return (
            <div key={key} data-index={v.index} ref={virtualizer.measureElement}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${v.start - virtualizer.options.scrollMargin}px)` }}>
              {isMobile ? (
                expandOnMobile && onToggleRow ? (
                  <Fragment>
                    <div className={`rank-table__mrow is-clickable${open ? ' is-open' : ''}`} role="row" onClick={() => onToggleRow(row)}
                      aria-expanded={renderExpanded ? open : undefined} {...rowKeys(row)}>{renderMobileRow(row)}</div>
                    {open && renderExpanded ? <div className="rank-table__expand rank-table__expand--m">{renderExpanded(row)}</div> : null}
                  </Fragment>
                ) : <div className="rank-table__mrow" role="row">{renderMobileRow(row)}</div>
              ) : (
                <Fragment>
                  <div role="row" className={`rank-table__row${open ? ' is-open' : ''}${onToggleRow ? ' is-clickable' : ''}`}
                    style={{ gridTemplateColumns: template, minHeight: rowHeight }}
                    onClick={() => onToggleRow?.(row)} aria-expanded={renderExpanded ? open : undefined} {...rowKeys(row)}
                    onMouseEnter={onRowHover ? () => onRowHover(row) : undefined}>
                    {columns.map(c => <div key={c.key} role="cell" className={`rank-table__td is-${c.align ?? 'left'}`}>{c.render(row)}</div>)}
                  </div>
                  {open && renderExpanded ? (
                    <div className="rank-table__expand" style={expandCol > 0 ? { gridTemplateColumns: template } : undefined}>
                      <div style={expandCol > 0 ? { gridColumn: `${expandCol} / -1`, minWidth: 0 } : undefined}>{renderExpanded(row)}</div>
                    </div>
                  ) : null}
                </Fragment>
              )}
            </div>
          );
        })}
      </div>
    </div>
    {collapseAfter != null && allRows.length > collapseAfter ? (
      <button type="button" className="link-button rank-table__more" onClick={toggleAll}>
        {showAll ? `상위 ${collapseAfter}${countUnit}만 보기` : `전체 ${allRows.length.toLocaleString('ko-KR')}${countUnit} 보기`}
      </button>
    ) : null}
    </>
  );
}
