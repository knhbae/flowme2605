'use client';
// 부품 규칙 시트: the one bundle every sheet goes through (useSheetClose or useSheet; sheet-focus.test.ts walks them).
// Opening: a phone focuses the panel, never a field (no keyboard until a field is pressed); a PC [data-sheet-start], else
// the first field, else the first control; nothing moves if focus is inside or a field outside is being written in.
// Tab stays inside. With a keyboard up the sheet sits on it (`still`: it places itself). Closing gives focus back to the
// opener, taken before the sheet is on the page (Codex int-v14 r4); on a phone never to a field.
import { useEffect, useRef, type RefObject } from 'react';
import { keyboardInset, phoneScreen } from '../phone';

const FIELD = 'input:not(:disabled):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea:not(:disabled)';

/** The controls Tab can land on inside `root`, in order. */
export function focusablesIn(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])')]
    .filter(el => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.getClientRects().length > 0);
}

/** The opener: what has focus on each render while the sheet in `box` is not on the page. */
export function useOpener(box: RefObject<HTMLElement | null>) {
  const opener = useRef<Element | null>(null);
  if (!box.current && typeof document !== 'undefined') opener.current = document.activeElement;
  return opener;
}

/** Each open sheet's opener, and the open sheet that held it (a menu); `open` lists the sheets open now. */
const openerOf = new WeakMap<Element, Element | null>(), outerOf = new WeakMap<Element, Element>(), open = new Set<Element>();
/** Notes `el`'s opener; returns the hand-back for when `el` closes. next14d 6 (Codex next14c r2): an opener that was a row of a
 * sheet closed since (the menu row 폴더 바꾸기 · 자세히) hands focus to that sheet's own opener, the line's menu button. */
export function trackOpener(el: Element, opener: Element | null, phone: boolean): () => void {
  openerOf.set(el, opener);
  const outer = opener && [...open].find(s => s !== el && s.contains(opener));
  if (outer) outerOf.set(el, outer);
  open.add(el);
  return () => {
    open.delete(el);
    let s: Element | undefined = el, to = opener;
    while (to && !to.isConnected && (s = outerOf.get(s!))) to = openerOf.get(s) ?? null;
    const at = document.activeElement;
    if (to && to.isConnected && !(phone && to.matches(FIELD)) && (!at || at === document.body)) (to as HTMLElement).focus({ preventScroll: true });
  };
}

/** The bundle for the open sheet `el`; returns its undo. An opener gone by now (its menu closed) gives way to the focus. */
export function holdSheet(el: HTMLElement, opener: Element | null, still?: boolean): () => void {
  const now = document.activeElement, phone = phoneScreen();
  if (!opener || !opener.isConnected) opener = el.contains(now) ? null : now;
  const giveBack = trackOpener(el, opener, phone);
  if (!el.contains(now) && !(now && now.matches(FIELD))) {
    const first = phone ? null : el.querySelector<HTMLElement>('[data-sheet-start]') || el.querySelector<HTMLElement>(FIELD) || focusablesIn(el)[0];
    if (!first) el.tabIndex = -1;
    (first || el).focus({ preventScroll: true });
  }
  const tab = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    const list = focusablesIn(el), first = list[0], last = list[list.length - 1], at = document.activeElement;
    if (at === el || at === (e.shiftKey ? first : last)) { e.preventDefault(); if (first) (e.shiftKey ? last : first).focus(); }
  };
  const vv = still ? null : window.visualViewport, style = el.style;
  // Its own inline values, put back as the keyboard goes down.
  let kept: string[] | null = null;
  const place = () => {
    const up = keyboardInset(vv, window.innerHeight);
    if (up && !kept) kept = [style.marginBottom, style.maxHeight];
    if (kept) {
      style.marginBottom = up ? up + 'px' : kept[0];
      style.maxHeight = up ? Math.max(160, Math.round(vv!.height) - 12) + 'px' : kept[1];
      if (!up) kept = null;
    }
  };
  el.addEventListener('keydown', tab);
  if (vv) { place(); vv.addEventListener('resize', place); vv.addEventListener('scroll', place); }
  return () => {
    el.removeEventListener('keydown', tab);
    if (vv) { vv.removeEventListener('resize', place); vv.removeEventListener('scroll', place); if (kept) { style.marginBottom = kept[0]; style.maxHeight = kept[1]; } }
    giveBack();
  };
}

/** holdSheet for the sheet in `box`; `when` for a sheet drawn inside a screen that stays (its open state; left out: open). */
export function useSheet(box: RefObject<HTMLElement | null>, when?: unknown, still?: boolean): void {
  const opener = useOpener(box);
  useEffect(() => ((when === undefined || when) && box.current ? holdSheet(box.current, opener.current, still) : undefined), [box, when, still]);
}
