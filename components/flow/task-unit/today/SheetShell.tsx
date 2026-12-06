'use client';
// Parts rules v1.3 (PARTS-RULES-v1.md 2-1): one sheet shell. Every sheet has the handle, a title and ✕ at the top right, and
// closes the same ways: ✕, a press on the scrim (each sheet's own overlay), a swipe down on the handle or head, and Esc.
// Only the top sheet answers Esc, so a picker opened over a sheet closes alone. 부품 규칙 시트 (12/3): every sheet also goes
// through the one bundle (sheet-focus holdSheet: focus as it opens, Tab stays inside, it sits on the on-screen keyboard).
import { useEffect, useRef, type HTMLAttributes, type ReactNode, type RefObject } from 'react';
import { holdSheet, useOpener } from './sheet-focus';
import v4 from './TuTodayV4.module.css';

/** How far down the head has to travel before the sheet closes, and how tall the head (the swipe area) is. */
export const SWIPE_CLOSE_PX = 72;
export const SWIPE_HEAD_PX = 64;

/** Esc closes this sheet when it is the top one and no composition or inner control has taken the key. */
export function escapeCloses(stack: readonly symbol[], id: symbol, e: { key: string; isComposing?: boolean; keyCode?: number; defaultPrevented?: boolean }) {
  return e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 && !e.defaultPrevented && stack[stack.length - 1] === id;
}
/** A mostly vertical pull down past the threshold closes the sheet. */
export function swipeCloses(dy: number, dx: number) {
  return dy > SWIPE_CLOSE_PX && Math.abs(dx) < dy;
}

const stack: symbol[] = [];
/** 뒤로 (next14d): every open sheet's close, oldest first; the back button closes the newest one (BackGuard). */
const layers: (() => void)[] = [];
/** Puts a close on the list; returns its removal. */
export function openLayer(close: () => void) {
  layers.push(close);
  return () => { const at = layers.indexOf(close); if (at >= 0) layers.splice(at, 1); };
}
/** Closes the newest open sheet; false when none is open. */
export function closeTopLayer() {
  const top = layers[layers.length - 1];
  if (top) top();
  return !!top;
}

/**
 * An open sheet takes every tap (live 12/3: a tap in a sheet drawn inside the today list opened a write line in the card under
 * it, since the sheet still sits inside the list). A tap inside a sheet or on its scrim, or any tap while a modal sheet is
 * open, is not a tap on what lies under it; the list's own tap handler (write-anywhere) asks this before it writes.
 */
export function sheetTakesTap(target: Element, doc: Pick<Document, 'querySelector'> | null = typeof document === 'undefined' ? null : document) {
  return !!target.closest('[role="dialog"], [data-v4-scrim]') || !!doc?.querySelector('[role="dialog"][aria-modal="true"]');
}

/** `escape: false` where a parent already closes the sheet on Esc (TaskActions for the task menu and the move sheet); such a
 *  sheet stays out of the Esc stack. `still` where the sheet places itself over the keyboard (sheet-focus). */
export function useSheetClose(close: () => void, box: RefObject<HTMLElement | null>, { escape = true, still }: { escape?: boolean; still?: boolean } = {}) {
  const latest = useRef(close), opener = useOpener(box);
  latest.current = close;
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const id = Symbol('sheet'), shut = openLayer(() => latest.current());
    if (escape) stack.push(id);
    const key = (e: KeyboardEvent) => {
      if (!escapeCloses(stack, id, e)) return;
      e.preventDefault();
      latest.current();
    };
    const el = box.current, release = el && holdSheet(el, opener.current, still);
    let start: { x: number; y: number; pointer: number } | null = null;
    const down = (e: PointerEvent) => {
      if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.clientY - el.getBoundingClientRect().top > SWIPE_HEAD_PX && !target?.closest('[data-v4-sheet-head]')) return;
      start = { x: e.clientX, y: e.clientY, pointer: e.pointerId };
    };
    const move = (e: PointerEvent) => {
      if (!el || !start || e.pointerId !== start.pointer) return;
      const dy = e.clientY - start.y;
      el.style.transform = dy > 0 && Math.abs(e.clientX - start.x) < dy ? 'translateY(' + dy + 'px)' : '';
    };
    const up = (e: PointerEvent) => {
      if (!el || !start || e.pointerId !== start.pointer) return;
      const shut = swipeCloses(e.clientY - start.y, e.clientX - start.x);
      start = null;
      el.style.transform = '';
      if (shut) latest.current();
    };
    if (escape) window.addEventListener('keydown', key);
    el?.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('keydown', key);
      el?.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const at = stack.indexOf(id);
      if (at >= 0) stack.splice(at, 1);
      shut();
      if (release) release();
    };
  }, [box, escape, still]);
}

/** The head: handle, title (2 lines at most) with anything that belongs beside it (a badge), and ✕ named 닫기. */
export function SheetHead({ title, close, children, as: Tag = 'h2' }: { title: ReactNode; close: () => void; children?: ReactNode; as?: 'h2' | 'h3' }) {
  return <div className={v4.shHead} data-v4-sheet-head="">
    <div className={v4.shGrab} aria-hidden="true" />
    <div className={v4.shRow}><Tag className={v4.shTitle} title={typeof title === 'string' ? title : undefined}>{title}</Tag>{children}
      <button type="button" className={v4.shX} aria-label="닫기" data-v4-sheet-x="" onClick={close}>✕</button></div>
  </div>;
}

/** The sheet itself, for a sheet component that has no hooks of its own (MoveSheet is also called as a plain function). */
export function SheetSection({ close, escape = true, still, children, ...rest }: HTMLAttributes<HTMLElement> & { close: () => void; escape?: boolean; still?: boolean; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useSheetClose(close, box, { escape, still });
  return <section ref={box} {...rest}>{children}</section>;
}
