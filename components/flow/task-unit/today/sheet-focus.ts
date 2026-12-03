'use client';
// 부품 규칙 시트 (12/3 phone feedback: the record sheet opened with the number keyboard up, hiding − + and 저장). One rule:
// on a phone a sheet or screen that opens never focuses a field. The keyboard comes up only when the person presses a
// field (or a control that turns into the field where it is, or a '…쓰기' button). Focus for a screen reader goes to the
// panel (tabIndex=-1). A PC keeps the 11/27 keyboard audit: the first field, else the first control.
// While a keyboard is up the sheet sits on it, its body above the keys and its main button (a sticky footer) right under
// the body (useKeyboardLift).
import { useEffect, type RefObject } from 'react';
import { phoneScreen } from '../phone';
import { keyboardInset } from './reveal';

const FIELD = 'input:not(:disabled):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea:not(:disabled)';

/** What a sheet focuses as it opens: a PC its first field, else `fallback`, else the panel; a phone the panel. */
export function openFocusTarget(panel: Pick<HTMLElement, 'querySelector'>, fallback: HTMLElement | null | undefined, phone: boolean) {
  return (phone ? null : panel.querySelector<HTMLElement>(FIELD) ?? fallback) || null;
}

/** Focuses what openFocusTarget names; the panel itself when it names nothing. */
export function focusOnOpen(panel: HTMLElement, fallback?: HTMLElement | null, phone = phoneScreen()): void {
  const target = openFocusTarget(panel, fallback, phone);
  if (!target && !panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
  (target ?? panel).focus({ preventScroll: true });
}

/**
 * How far a sheet at the bottom of the layout goes up while an on-screen keyboard is up, and how tall it may be. Android
 * Chrome shrinks only the visual viewport, so a fixed bottom sheet stays under the keys. 0 / null: no keyboard.
 */
export function keyboardLift(vv: { offsetTop: number; height: number } | null | undefined, layoutHeight: number): { lift: number; maxHeight: number | null } {
  const lift = keyboardInset(vv, layoutHeight);
  return { lift, maxHeight: lift && vv ? Math.max(160, Math.round(vv.height) - 12) : null };
}

/** Keeps `box` (a bottom sheet in a fixed scrim aligned to the end) on top of the on-screen keyboard while it is up. */
export function useKeyboardLift(box: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const vv = typeof window === 'undefined' ? null : window.visualViewport;
    const el = box.current;
    if (!vv || !el) return;
    const update = () => {
      const { lift, maxHeight } = keyboardLift(vv, window.innerHeight);
      el.style.marginBottom = lift ? lift + 'px' : '';
      el.style.maxHeight = maxHeight ? maxHeight + 'px' : '';
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      el.style.marginBottom = '';
      el.style.maxHeight = '';
    };
  }, [box]);
}
