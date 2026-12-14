'use client';
// 줄 쓰기 v2.1 (11/24): the board right above the keyboard. It holds what this line can do now; a panel (폴더 · 날짜 ·
// 반복) replaces it in the same place, with "← 이름" to go back. 닫기 (data-board-key "done") is always the last cell; '완료' only ever means finishing a task (12/14). Three choices or fewer
// make one row; more make two rows (three columns, four when there are seven cells, so never a third row). A shared
// part: today's write line uses it, and 계획 만들기's. Tapping it never takes focus from the line (keyboard and Korean
// composition stay).
// With a physical keyboard (11/24 19:3x, tablet feedback) it is `inline`: one small row right under the line, not pinned
// over the list, its keys shown on the buttons. From the line Ctrl+. moves onto it; ←→↑↓ move, Enter picks, Esc goes back.
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react';
import { watchReveal } from '../today/reveal';
import styles from './LineBoard.module.css';

export type BoardItem = {
  key: string; label: ReactNode; ariaLabel?: string; value?: string | null; pressed?: boolean; expanded?: boolean; disabled?: boolean;
  /** The back cell of a panel ("← 날짜"). */
  back?: boolean;
  /** The key that does the same from the line (shown on the inline board, e.g. "Tab"). */
  hint?: string;
  onClick: (button: HTMLButtonElement) => void;
};
/** Arrow keys on the board: the next cell to focus (−1 / +1 across, ± the columns up and down), or null. */
export function nextCell(index: number, key: string, count: number, columns: number): number | null {
  const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : key === 'ArrowDown' ? columns : key === 'ArrowUp' ? -columns : 0;
  if (!step) return null;
  return Math.max(0, Math.min(count - 1, index + step));
}
export function shouldHoldBoardFocus(target: Element, pointerType?: string): boolean {
  if (target.closest('input, textarea, select, label')) return false;
  // Sheet buttons rely on native clicks. WebKit drops the click if touch pointerdown is
  // cancelled on a folder result. The following mousedown still keeps the input focused.
  if (pointerType === 'touch' && target.closest('[data-folder-row], [data-folder-recent]')) return false;
  return !!target.closest('button');
}
export function LineBoard({ items, label, done, sheet, reveal = true, inline = false, doneHint, onEscape, chips }: {
  items: readonly BoardItem[]; label: string; done: () => void;
  /** A larger picker (날짜·마감 정하기, 다른 폴더) shown above the board. */
  sheet?: ReactNode; reveal?: boolean;
  /** Under the line as one row, keys shown (a physical keyboard). */
  inline?: boolean; doneHint?: string;
  /** Esc on the board: back to the text. */
  onEscape?: () => void;
  /** A row above the buttons (자동 완성: up to two earlier titles); given even when empty, it keeps its height. */
  chips?: ReactNode;
}) {
  const bar = useRef<HTMLDivElement>(null);
  /** The board is being used from the keyboard: after a pick changes the cells, focus stays on the board. */
  const byKeys = useRef(false);
  // 총괄 11/25: one row of buttons, here too (it scrolls sideways; 닫기 stays at the right).
  const rows = 1, columns = items.length + 1;
  useEffect(() => {
    const el = bar.current, pane = el?.closest<HTMLElement>('[data-tu-pane]');
    if (!el || !pane || inline) return;
    const position = () => { const r = pane.getBoundingClientRect();
      el.style.setProperty('--tu-pane-left', r.left + 'px'); el.style.setProperty('--tu-pane-top', Math.max(0, r.top) + 'px'); el.style.setProperty('--tu-pane-width', r.width + 'px'); };
    position(); const observer = new ResizeObserver(position); observer.observe(pane); window.addEventListener('resize', position);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); };
  }, [inline]);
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
    if (!viewport || inline) return;
    const follow = () => bar.current?.style.setProperty('--tu-keyboard-inset', Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height) + 'px');
    follow(); viewport.addEventListener('resize', follow); viewport.addEventListener('scroll', follow);
    return () => { viewport.removeEventListener('resize', follow); viewport.removeEventListener('scroll', follow); };
  }, [inline]);
  // The line being written stays in view above the board and the keyboard.
  useEffect(() => {
    if (!reveal) return;
    return watchReveal(() => document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null);
  }, [reveal]);
  // Used from the keyboard: a pick that replaced the cells (a panel opened or closed) left focus nowhere; the first cell
  // takes it. Focus gone back to the line (or elsewhere) ends the keyboard use.
  useLayoutEffect(() => {
    if (!byKeys.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && bar.current?.contains(active)) return;
    if (active && active !== document.body) { byKeys.current = false; return; }
    cellButtons()[0]?.focus();
  });
  const cellButtons = () => [...(bar.current?.querySelectorAll<HTMLButtonElement>('button[data-board-key]:not(:disabled)') ?? [])];
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof HTMLButtonElement) || !event.target.dataset.boardKey) return;
    if (event.key === 'Escape') { event.preventDefault(); byKeys.current = false; onEscape?.(); return; }
    const cells = cellButtons(), at = cells.indexOf(event.target);
    const next = at < 0 ? null : nextCell(at, event.key, cells.length, inline ? 1 : columns);
    if (next === null) { if (event.key === 'Enter' || event.key === ' ') byKeys.current = true; return; }
    event.preventDefault(); byKeys.current = true; cells[next].focus();
  };
  const keepFocus = (event: SyntheticEvent & { pointerType?: string }) => {
    byKeys.current = false;
    const target = event.target instanceof Element ? event.target : null;
    if (target && shouldHoldBoardFocus(target, event.pointerType)) event.preventDefault();
  };
  return <div ref={bar} className={styles.board + (inline ? ' ' + styles.inline : '')} role="group" aria-label={label} data-tu-line-board=""
    data-rows={rows} data-board-inline={inline ? '' : undefined} onPointerDown={keepFocus} onMouseDown={keepFocus} onKeyDown={keyDown}>
    {sheet && <div className={styles.sheet} data-board-sheet="">{sheet}</div>}
    {chips !== undefined && chips !== null && <div className={styles.chips} data-board-chips="">{chips}</div>}
    <div className={styles.grid + (rows === 1 ? ' ' + styles.one : '')} data-board-row="">
      {/* ux-eval 12/9 (real phone): the cells scroll in their own strip that ends where 닫기 begins, so 닫기 never sits on a cell. */}
      <div className={styles.cells} data-board-cells="">
      {items.map(item => <button key={item.key} type="button" data-board-key={item.key} aria-label={item.ariaLabel} disabled={item.disabled}
        className={styles.cell + (item.back ? ' ' + styles.back : '')} aria-pressed={item.pressed} aria-expanded={item.expanded}
        aria-keyshortcuts={inline && item.hint ? item.hint.replace('Ctrl+', 'Control+').replace('⌘', 'Meta+').replace('⇧Tab', 'Shift+Tab') : undefined}
        onClick={event => item.onClick(event.currentTarget)}>
        <span className={styles.name}>{item.label}</span>{item.value ? <small className={styles.value}>{item.value}</small> : null}
        {inline && item.hint ? <kbd className={styles.key}>{item.hint}</kbd> : null}</button>)}
      </div>
      <button type="button" data-board-key="done" className={styles.cell + ' ' + styles.done} onClick={done}><span className={styles.name}>닫기</span>
        {inline && doneHint ? <kbd className={styles.key}>{doneHint}</kbd> : null}</button>
    </div>
  </div>;
}
