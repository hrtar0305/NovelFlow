import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import MissingDateNote from './MissingDateNote';

interface PageTitleProps {
  title: ReactNode; nav?: ReactNode; aside?: ReactNode; meta?: ReactNode;
  /** 데이터 한 줄 바로 아래 안내(공모전 늦은 날 등) — 머리 안에 붙여 아래 요소와 떨어뜨린다. */
  note?: ReactNode;
  /** meta 끝에 '수집 기준' 문서 링크. 바닥글에만 있던 링크라 긴 표 아래로는 사실상 닿지 않았다(2026-12-06). */
  sourceLink?: boolean;
}

/** 페이지 제목 줄. meta는 설명이 아니라 데이터 한 줄(예: 밤 9시 · 노벨피아 7일 조회순 상위 500). */
export default function PageTitle({ title, nav, aside, meta, note, sourceLink }: PageTitleProps) {
  return (
    <header className="page-title">
      <div className="page-title__row">
        <h1 className="page-title__h">{title}</h1>
        {/* 보기 전환(오늘 | 기간 트렌드 · 작품 | 태그)은 제목 바로 옆 — 오른쪽 끝에서는 기간 트렌드로 가는 유일한 길이 눈에 띄지 않았다(2026-12-06). */}
        {aside ? <div className="page-title__aside">{aside}</div> : null}
        {nav ? <div className="page-title__nav">{nav}</div> : null}
      </div>
      {meta ? (
        <p className="page-title__meta">
          {meta}
          {sourceLink ? <> · <Link to="/data-collection-info" className="page-title__link">수집 기준</Link></> : null}
        </p>
      ) : null}
      {note}
      {/* 날짜 페이지가 수집하지 않은 날짜를 최신일로 옮겼을 때만 보인다(그 navigate 의 state). */}
      <MissingDateNote />
    </header>
  );
}
