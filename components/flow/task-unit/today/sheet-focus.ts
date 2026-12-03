'use client';
// 부품 규칙 시트, one bundle every sheet goes through (12/3: the record sheet opened with the number keyboard up, hiding − +
// and 저장; Codex int-v14 r3: 찾기 stayed under the keyboard, and Tab left 새 폴더 / 폴더 고치기 and Flow 할 일·단계 고치기 on
// a PC). holdSheet does what a sheet does while it is open:
//  1. Opening: on a phone the panel takes focus (tabIndex=-1), never a field, so the keyboard comes up only when the
//     person presses a field (or a control that turns into the field where it is, or a '…쓰기' button). A PC keeps the
//     11/27 keyboard audit: the first field, else the first control. Nothing moves when focus is already inside (a sheet
//     that focuses its own title or field), or when a field outside is being written in (a line's chips open their sheets
//     keeping the line and its keyboard).
//  2. Tab and Shift+Tab go round inside the sheet.
//  3. While an on-screen keyboard is up the sheet sits on it: its body above the keys, its main button (a sticky footer)
//     right under the body (Android Chrome shrinks only the visual viewport, so a fixed bottom sheet stays under the
//     keys). `still` where a sheet places itself (full screens, the phone timetable, Flow).
// Closing gives focus back to what opened it when focus fell to the page (on a phone never to a field: no keyboard pops up).
// Every sheet calls it, through the shell (useSheetClose: SheetSection and the shell sheets) or useSheet; sheet-focus.test.ts
// checks every dialog in task-unit.
import { useEffect, type RefObject } from 'react';
import { keyboardInset, phoneScreen } from '../phone';

const FIELD = 'input:not(:disabled):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea:not(:disabled)';

/** The controls Tab can land on inside `root`, in order. */
export function focusablesIn(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])')]
    .filter(el => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.getClientRects().length > 0);
}

/** The bundle for the open sheet `el`; returns what undoes it as the sheet closes. */
export function holdSheet(el: HTMLElement, still?: boolean): () => void {
  const opener = document.activeElement as HTMLElement | null, phone = phoneScreen(), inside = el.contains(opener);
  const writing = !inside && !!opener && opener.matches(FIELD);
  if (!inside && !writing) {
    const first = phone ? null : el.querySelector<HTMLElement>(FIELD) || focusablesIn(el)[0];
    if (!first) el.tabIndex = -1;
    (first || el).focus({ preventScroll: true });
  }
  const tab = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    const list = focusablesIn(el), first = list[0], last = list[list.length - 1], at = document.activeElement;
    if (at === el || at === (e.shiftKey ? first : last)) { e.preventDefault(); if (first) (e.shiftKey ? last : first).focus(); }
  };
  const vv = still ? null : window.visualViewport, style = el.style;
  // The sheet's own inline values while the keyboard is up, put back as it goes down. Never taller than what is left
  // above the keys.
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
    const now = document.activeElement;
    if (opener && opener.isConnected && !(phone && writing) && (!now || now === document.body)) opener.focus({ preventScroll: true });
  };
}

/** holdSheet for the sheet in `box`; `when` for a sheet drawn inside a screen that stays (its open state; left out: open). */
export function useSheet(box: RefObject<HTMLElement | null>, when?: unknown, still?: boolean): void {
  useEffect(() => ((when === undefined || when) && box.current ? holdSheet(box.current, still) : undefined), [box, when, still]);
}
