'use client';
import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';

/** Enter (or any key) pressed while a Hangul syllable is still being composed. */
export function composingKey(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

/**
 * Hangul input safety for the whole authoring screen (v6.2 criterion 7): a button pressed while a syllable is still
 * being composed does not act on the half-typed text. The click is dropped, the field is let go so the syllable is
 * committed, and the same button is pressed again once the committed text is in place.
 */
export function useCompositionGuard(root: RefObject<HTMLElement | null>): RefObject<boolean> {
  const composing = useRef(false);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let held: HTMLButtonElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => { composing.current = true; };
    const end = () => { timer = setTimeout(() => { composing.current = false; }, 0); };
    const down = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      // The 줄 쓰기 board (PlanLines) takes the field's text with the syllable as it is and keeps the field: no blur here.
      held = composing.current && target instanceof HTMLButtonElement && !target.disabled && !target.closest('[data-tu-line-board]') ? target : null;
    };
    const click = (event: MouseEvent) => {
      if (!held || !(event.target instanceof Node) || !held.contains(event.target)) return;
      const button = held;
      held = null;
      event.preventDefault();
      event.stopPropagation();
      const active = document.activeElement;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) active.blur();
      setTimeout(() => { composing.current = false; if (button.isConnected && !button.disabled) button.click(); }, 30);
    };
    el.addEventListener('compositionstart', start, true);
    el.addEventListener('compositionend', end, true);
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('click', click, true);
    return () => {
      clearTimeout(timer);
      el.removeEventListener('compositionstart', start, true);
      el.removeEventListener('compositionend', end, true);
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('click', click, true);
    };
  }, [root]);
  return composing;
}
