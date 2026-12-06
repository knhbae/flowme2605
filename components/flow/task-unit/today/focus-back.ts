'use client';
// next14d 6 (Codex next14c r2): the phone 자세히 and 반복 기록 are full screens, not sheets, so nothing gave focus back when ‹ 뒤로
// closed them and it fell to the page. They now give it back as a sheet does (sheet-focus trackOpener): to what had it as they
// opened, or, when that was a menu row, to the menu's own opener. They take no focus and keep no Tab of their own.
import { useEffect, type RefObject } from 'react';
import { phoneScreen } from '../phone';
import { trackOpener, useOpener } from './sheet-focus';

export function useFocusBack(box: RefObject<HTMLElement | null>, on: boolean) {
  const opener = useOpener(box);
  useEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const now = document.activeElement;
    let from = opener.current;
    if (!from || !from.isConnected) from = !now || now === document.body || el.contains(now) ? null : now;
    return trackOpener(el, from, phoneScreen());
  }, [box, on]); // eslint-disable-line react-hooks/exhaustive-deps
}
