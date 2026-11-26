'use client';
// 기록 종류 v3 (총괄 11/25, Codex int-g r4 HOLD): an undo that another device's later change kept from happening (the
// server answers kept-other and changes nothing) says so in the snack — "다른 기기에서 바뀌어서 되돌리지 않았어요" — in place
// of the general sync note; the list shows the server's values. Preview accounts only, loaded with the today-v4 parts
// (nothing is added to the first load).
import { useEffect } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack } from './preview-context';

export const KEPT_TEXT = '다른 기기에서 바뀌어서 되돌리지 않았어요';
const GENERAL = '다른 기기에서 나중에 고친 값을 남겼습니다.';

/** Watches the snack's 되돌리기 for `element` (a day block's element, which carries the store). */
export function useUndoWatch(element: unknown) {
  const store = (element as { props?: { store?: TuStore } } | null)?.props?.store ?? null;
  useEffect(() => {
    if (!store) return;
    let pending: { ids: Set<string>; at: number; before: string | null } | null = null;
    // The snack's 되돌리기 (D4Snackbar): which rows it takes back, and the note there was before it.
    const press = (e: MouseEvent) => {
      const button = e.target instanceof Element ? e.target.closest('[data-v4-snack] button') : null;
      if (!button || button.textContent?.trim() !== '되돌리기') return;
      if (button.closest('[data-record-receipts]')) { pending = null; return; }
      pending = { ids: new Set(store.peekUndo?.()?.ids ?? []), at: Date.now(), before: store.getSyncNotice()?.id ?? null };
    };
    const off = store.subscribeStatus(() => {
      const note = store.getSyncNotice();
      if (!pending || !note || note.id === pending.before) return;
      if (Date.now() - pending.at > 15000) { pending = null; return; }
      if (note.kind !== 'kept-other' || (pending.ids.size > 0 && !pending.ids.has(note.taskId))) return;
      pending = null;
      snack({ text: KEPT_TEXT });
      // The general note for the same answer closes by its own 닫기 once it is on screen.
      let tries = 0;
      const close = () => {
        const general = [...document.querySelectorAll<HTMLElement>('p[role="status"]')].find(p => p.textContent?.includes(GENERAL));
        const button = general?.querySelector('button');
        if (button) button.click(); else if (++tries < 20) requestAnimationFrame(close);
      };
      requestAnimationFrame(close);
    });
    document.addEventListener('click', press, true);
    return () => { off(); document.removeEventListener('click', press, true); };
  }, [store]);
}
