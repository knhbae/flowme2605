'use client';
// 줄 쓰기 v2.1 (11/24): the board right above the keyboard. It holds what this line can do now; a panel (폴더 · 날짜 ·
// 반복) replaces it in the same place, with "← 이름" to go back. 완료 is always the last cell. Three choices or fewer
// make one row; more make three columns in two rows. A shared part: today's write line uses it now, 계획 만들기 later.
// Tapping it never takes focus from the line (keyboard and Korean composition stay).
import { useEffect, useRef, type ReactNode, type SyntheticEvent } from 'react';
import { boardRows } from '../../../../lib/flow/task-unit/compute/line-input';
import { watchReveal } from '../today/reveal';
import styles from './LineBoard.module.css';

export type BoardItem = {
  key: string; label: string; value?: string | null; pressed?: boolean; expanded?: boolean; disabled?: boolean;
  /** The back cell of a panel ("← 날짜"). */
  back?: boolean;
  onClick: (button: HTMLButtonElement) => void;
};
export function LineBoard({ items, label, done, sheet, reveal = true }: {
  items: readonly BoardItem[]; label: string; done: () => void;
  /** A larger picker (날짜·마감 정하기, 다른 폴더) shown above the board. */
  sheet?: ReactNode; reveal?: boolean;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const rows = boardRows(items.length);
  useEffect(() => {
    const el = bar.current, pane = el?.closest<HTMLElement>('[data-tu-pane]');
    if (!el || !pane) return;
    const position = () => { const r = pane.getBoundingClientRect();
      el.style.setProperty('--tu-pane-left', r.left + 'px'); el.style.setProperty('--tu-pane-top', Math.max(0, r.top) + 'px'); el.style.setProperty('--tu-pane-width', r.width + 'px'); };
    position(); const observer = new ResizeObserver(position); observer.observe(pane); window.addEventListener('resize', position);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); };
  }, []);
  // A tap acts on touchend without moving focus (the same handling as the property bar before it).
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    let tapped: { button: HTMLButtonElement; x: number; y: number } | null = null;
    const touchStart = (event: TouchEvent) => {
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      if (!target || target.disabled || event.touches.length !== 1 || target.closest('[data-board-sheet]')) return;
      const point = event.touches[0];
      tapped = { button: target, x: point.clientX, y: point.clientY };
      event.preventDefault();
    };
    const touchEnd = (event: TouchEvent) => {
      const point = event.changedTouches[0], action = tapped;
      tapped = null;
      if (!action || !point) return;
      event.preventDefault();
      if (Math.hypot(point.clientX - action.x, point.clientY - action.y) < 10) action.button.click();
    };
    const cancel = () => { tapped = null; };
    element.addEventListener('touchstart', touchStart, { passive: false });
    element.addEventListener('touchend', touchEnd, { passive: false });
    element.addEventListener('touchcancel', cancel);
    return () => { element.removeEventListener('touchstart', touchStart); element.removeEventListener('touchend', touchEnd); element.removeEventListener('touchcancel', cancel); };
  }, []);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const follow = () => bar.current?.style.setProperty('--tu-keyboard-inset', Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height) + 'px');
    follow(); viewport.addEventListener('resize', follow); viewport.addEventListener('scroll', follow);
    return () => { viewport.removeEventListener('resize', follow); viewport.removeEventListener('scroll', follow); };
  }, []);
  // The line being written stays in view above the board and the keyboard.
  useEffect(() => {
    if (!reveal) return;
    return watchReveal(() => document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null);
  }, [reveal]);
  const keepFocus = (event: SyntheticEvent) => {
    if (event.target instanceof Element && event.target.closest('button') && !event.target.closest('[data-board-sheet]')) event.preventDefault();
  };
  return <div ref={bar} className={styles.board} role="group" aria-label={label} data-tu-line-board="" data-rows={rows}
    onPointerDown={keepFocus} onMouseDown={keepFocus}>
    {sheet && <div className={styles.sheet} data-board-sheet="">{sheet}</div>}
    <div className={styles.grid + (rows === 1 ? ' ' + styles.one : '')} style={rows === 1 ? { gridTemplateColumns: 'repeat(' + (items.length + 1) + ', minmax(0, 1fr))' } : undefined}>
      {items.map(item => <button key={item.key} type="button" data-board-key={item.key} disabled={item.disabled}
        className={styles.cell + (item.back ? ' ' + styles.back : '')} aria-pressed={item.pressed} aria-expanded={item.expanded}
        onClick={event => item.onClick(event.currentTarget)}>
        <span className={styles.name}>{item.label}</span>{item.value ? <small className={styles.value}>{item.value}</small> : null}</button>)}
      <button type="button" data-board-key="done" className={styles.cell + ' ' + styles.done} onClick={done}><span className={styles.name}>완료</span></button>
    </div>
  </div>;
}
