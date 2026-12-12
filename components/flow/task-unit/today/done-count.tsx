// today v5 (묶음 4, 답 4): the date head's '✓ N' — what was finished today. On by default; ⋯ '오늘 보기 · 끝낸 개수'
// turns it off on this device. The number gives a small bump when it goes up (the device's reduce-motion setting wins, in CSS).
import { useEffect, useRef, useState } from 'react';
import v4 from './TuTodayV4.module.css';

export const DONE_COUNT_KEY = 'flowme.v4.doneCount';

export function readDoneCountOn(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): boolean {
  try { return storage?.getItem(DONE_COUNT_KEY) !== 'off'; } catch { return true; }
}

/** Stores the choice and returns it (so a caller can set its state in one step). */
export function writeDoneCountOn(on: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined): boolean {
  try { if (on) storage?.removeItem(DONE_COUNT_KEY); else storage?.setItem(DONE_COUNT_KEY, 'off'); } catch { /* storage off: this visit only */ }
  return on;
}

export function DoneCount({ n }: { n: number }) {
  const last = useRef(n), [bump, setBump] = useState(0);
  useEffect(() => {
    if (n > last.current) setBump(b => b + 1);
    last.current = n;
  }, [n]);
  return <span className={v4.doneCnt} data-v4-done-count={n} aria-label={'오늘 끝낸 일 ' + n + '개'} role="status">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    <b key={bump} className={bump ? v4.bump : undefined}>{n}</b></span>;
}

/** The check circle's moment: a tap on a line's 끝냄 marks the button for 0.45s so CSS can fill and pop it. */
export function markDonePop(target: EventTarget | null): void {
  const el = target instanceof Element ? target.closest<HTMLElement>('button[data-tu-check][aria-pressed="false"]') : null;
  if (!el) return;
  el.setAttribute('data-v4-pop', '');
  setTimeout(() => el.removeAttribute('data-v4-pop'), 450);
}
