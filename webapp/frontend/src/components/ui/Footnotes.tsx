import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface Footnote { id: string; content: ReactNode; }

// 화면에 걸린 주석 내용. 번호(FootnoteRef)는 id 만 알아서, 같은 화면의 Footnotes 가 여기에 내용을 올려 둔다.
const registry = new Map<string, ReactNode>();

/** 책 주석. 번호는 notes 순서(1, 2, …)이며 FootnoteRef의 n과 맞춰 쓴다.
 *  본문 번호를 누르면 이 목록으로 내려가지 않고 그 자리에 같은 내용이 열린다(FootnoteRef) — 목록은 훑어 읽기용으로 남긴다. */
export default function Footnotes({ notes }: { notes: Footnote[] }) {
  useEffect(() => {
    for (const n of notes) registry.set(n.id, n.content);
    return () => { for (const n of notes) if (registry.get(n.id) === n.content) registry.delete(n.id); };
  }, [notes]);
  return (
    <ol className="footnotes">
      {notes.map((n, i) => (
        <li key={n.id}>
          <span className="footnotes__mark">{i + 1}</span>
          {n.content}
        </li>
      ))}
    </ol>
  );
}

/**
 * 본문 쪽 주석 번호. 누르면 번호 옆에 정의가 열린다(Esc · 바깥 누르기로 닫힘).
 * 전에는 표 맨 아래 주석으로 건너뛰었는데, 수천 행 표에서는 수십만 px 아래였고 고정 머리글 때문에 ↩도 제자리로 돌아오지 못했다(2026-12-06).
 */
export function FootnoteRef({ id, n }: { id: string; n: number }) {
  const [open, setOpen] = useState<null | 'start' | 'end'>(null);
  const wrap = useRef<HTMLElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); btn.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const popId = `fnpop-${id}`;
  return (
    <sup className="fn-ref" ref={wrap}>
      <button ref={btn} type="button" className="fn-ref__btn" aria-label={`주석 ${n}`} aria-expanded={!!open} aria-controls={open ? popId : undefined}
        onClick={e => {
          // 오른쪽 열의 번호는 정의를 왼쪽으로 펼친다(화면 밖으로 넘치지 않게).
          const end = e.currentTarget.getBoundingClientRect().left + 300 > window.innerWidth;
          setOpen(o => (o ? null : end ? 'end' : 'start'));
        }}>{n}</button>
      {open ? <span id={popId} className={`fn-pop is-${open}`}>{registry.get(id)}</span> : null}
    </sup>
  );
}
