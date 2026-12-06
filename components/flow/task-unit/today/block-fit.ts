'use client';
// next14d 6 (Codex eval r3 A #10 · next14c r2): a PC timetable block's time line never cuts its words off. The start time stays
// whole; '길이 미정' goes first, then 진행 · 기간 · 하위 from the end, then the folder name, until nothing on the line is cut.
// Lines carry [data-v4-fit]; the pieces that may go carry [data-v4-fit-drop] (the higher number goes first, then the later one),
// and the folder name ([data-v4-block-folder]) goes last. PcTimePanel only (lazy, PC).
import { useEffect, useLayoutEffect, type RefObject } from 'react';

/** True when the line, or a part of it (title, time, 앞 일 연결), is cut short. */
function cut(row: HTMLElement): boolean {
  if (row.scrollWidth > row.clientWidth) return true;
  for (const c of Array.from(row.children) as HTMLElement[]) if (c.scrollWidth > c.clientWidth) return true;
  return false;
}

const rank = (el: HTMLElement) => (el.hasAttribute('data-v4-block-folder') ? 1 : Number(el.getAttribute('data-v4-fit-drop')) || 2);

/** Shows every piece of `row`, then hides them one at a time while something on it is cut. */
export function fitPieces(row: HTMLElement): void {
  const drop = Array.from(row.querySelectorAll<HTMLElement>('[data-v4-fit-drop], [data-v4-block-folder]'));
  for (const p of drop) p.hidden = false;
  if (!cut(row)) return;
  drop.reverse().sort((a, b) => rank(b) - rank(a));
  for (const p of drop) {
    p.hidden = true;
    if (!cut(row)) return;
  }
}

let watch: ResizeObserver | null = null;
const widthOf = new WeakMap<Element, number>(), textOf = new WeakMap<Element, string>(), watched = new Set<Element>();

/** Fits every [data-v4-fit] line in `box` once it is drawn, again when its words or the text size change, and when it is resized. */
export function useBlockFit(box: RefObject<HTMLElement | null>, scale: unknown): void {
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    if (!watch && typeof ResizeObserver !== 'undefined') watch = new ResizeObserver(list => {
      for (const e of list) {
        const w = Math.round(e.contentRect.width);
        if (widthOf.get(e.target) !== w) { widthOf.set(e.target, w); fitPieces(e.target as HTMLElement); }
      }
    });
    for (const el of watched) if (!el.isConnected) { watch?.unobserve(el); watched.delete(el); }
    for (const row of Array.from(root.querySelectorAll<HTMLElement>('[data-v4-fit]'))) {
      const key = row.textContent + '|' + String(scale), seen = textOf.has(row);
      if (textOf.get(row) === key) continue;
      textOf.set(row, key);
      // A new line is fitted by the first size report (still before paint); a changed one now.
      if (!seen && watch) { watched.add(row); watch.observe(row); } else fitPieces(row);
    }
  });
  useEffect(() => () => { for (const el of watched) if (!el.isConnected) { watch?.unobserve(el); watched.delete(el); } }, []);
}
