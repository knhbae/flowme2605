'use client';
// 뒤로 버튼 (next14d 0, 12/7 사용자 피드백): back = close the most recently opened thing first. While the workspace is open on
// a touch screen, one history entry of ours (state.flowmeBack) sits on top of the page. A back press takes it off
// (popstate); after closing one thing we put it back, so there is never more than one entry of ours, however often a sheet
// opens and closes. The order: the newest registered sheet or menu, another open dialog (as Esc would), then
// the workspace's own step (자세히, a page inside 오늘, a folder page, another tab → 오늘, another day → today's date).
// At 오늘 itself the first press only says '한 번 더 누르면 닫혀요' for 2 s, and a second press in that time leaves the page
// (the installed app closes). A screen of ours above this entry (Flow 만들기 keeps its own entries, spread from ours) answers
// its own back. The entry keeps the Next.js router's state (spread from the current one), so the router stays as it was.
// A PC (fine pointer) keeps the browser's own back and forward: nothing is added there.
// 12/8 (t6 3, "그냥 닫힐때도 있고"): Chrome's back button skips an entry its page pushed another past before any user activation
// (history manipulation intervention), so a freshly opened app closed on the first back. Until the first touch a close watcher
// (Chrome 126+) takes that press instead and answers it the same way; the first touch lifts the skip, the history entry goes on.
import { useEffect, useRef } from 'react';
import { closeTopLayer, onLayerOpen } from './back-layers';
import { snack } from './preview-context';

export const BACK_KEY = 'flowmeBack';
export const BACK_NOTICE = '한 번 더 누르면 닫혀요';
export const BACK_HOLD_MS = 2000;

type BackDocument = { querySelector(q: string): Element | null; activeElement: Element | null };
export type BackWindow = {
  history: Pick<History, 'state' | 'pushState' | 'back'>;
  addEventListener(type: 'popstate', f: (e: PopStateEvent) => void): void;
  removeEventListener(type: 'popstate', f: (e: PopStateEvent) => void): void;
  setTimeout(f: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  document?: Document;
  CloseWatcher?: new () => { addEventListener(type: 'close', f: () => void): void; destroy(): void };
  navigator?: { userActivation?: { hasBeenActive: boolean } };
};
const TOUCHES = ['pointerup', 'touchend', 'keydown', 'click'] as const;

const ours = (state: unknown) => !!state && typeof state === 'object' && BACK_KEY in state;
const flowDepth = (state: unknown) => ours(state) && 'flowmePlan' in state && typeof state.flowmePlan === 'number' ? state.flowmePlan : 0;

/** An open dialog that is not one of SheetShell's sheets (its own close is not on the list) gets the Esc a keyboard would send. */
export function escapeDialog(doc: BackDocument | undefined) {
  const dialog = doc?.querySelector('[role="dialog"][aria-modal="true"]');
  if (!dialog) return false;
  const at = doc!.activeElement;
  (at && dialog.contains(at) ? at : dialog).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return true;
}

/** Puts our entry on top and answers each back press; returns the removal (the entry stays, it is the same page). */
export function installBackGuard(win: BackWindow, step: () => boolean, notice: () => void, hold = BACK_HOLD_MS) {
  const h = win.history;
  let timer: unknown, armed = false;
  const mark = () => { if (!ours(h.state)) h.pushState({ ...(h.state ?? {}), [BACK_KEY]: 1 }, ''); };
  const rearm = () => {
    if (!armed) return;
    armed = false;
    win.clearTimeout(timer);
    mark();
    watch();
  };
  const key = (e: KeyboardEvent) => { if (e.key.length === 1 || e.key === 'Enter') rearm(); };
  const doc = win.document;
  // Refresh restores Today, while the browser can still be on a Flow editor entry.
  // Walk only its marked entries, then replace the old forward stack with one workspace guard.
  const orphanedFlow = flowDepth(h.state) > 0 && !doc?.querySelector('[data-plan-authoring]');
  let restoring: 'flow' | 'workspace' | null = orphanedFlow ? 'flow' : null;
  // A history event carries no isComposing flag. A composing field must stay mounted.
  let composing: Element | null = null;
  const start = (e: Event) => { composing = e.target as Element; };
  const end = (e: Event) => { if (e.target === composing) composing = null; };
  doc?.addEventListener('compositionstart', start, true);
  doc?.addEventListener('compositionend', end, true);
  doc?.addEventListener('focusout', end, true);
  const forgetOpen = onLayerOpen(rearm);
  doc?.addEventListener('click', rearm, true);
  doc?.addEventListener('input', rearm, true);
  doc?.addEventListener('keydown', key, true);
  // Before the first touch: one close watcher stands for the back press Chrome would not bring to our entry.
  let watcher: { destroy(): void } | null = null;
  const untouched = () => win.navigator?.userActivation?.hasBeenActive === false;
  const watch = () => {
    if (watcher || !win.CloseWatcher || !untouched()) return;
    const w = new win.CloseWatcher();
    w.addEventListener('close', () => {
      if (watcher !== w) return;
      watcher = null;
      // Still on our entry: a handled press keeps it; the notice steps under it like a popped press, so the next one leaves.
      if (!answer()) h.back();
    });
    watcher = w;
  };
  const touched = () => {
    if (untouched()) return;
    watcher?.destroy();
    watcher = null;
    for (const t of TOUCHES) doc?.removeEventListener(t, touched, true);
  };
  for (const t of TOUCHES) doc?.addEventListener(t, touched, true);
  /** One back press at the workspace: true when something closed or moved (our entry stays), false after the exit notice. */
  const answer = () => {
    if (composing?.isConnected || closeTopLayer() || escapeDialog(doc) || step()) { mark(); watch(); return true; }
    armed = true;
    notice();
    timer = win.setTimeout(rearm, hold);
    return false;
  };
  const pop = (e: PopStateEvent) => {
    if (restoring) {
      if (restoring === 'flow' && ours(e.state)) {
        if (!flowDepth(e.state)) restoring = 'workspace';
        h.back();
      } else {
        restoring = null;
        mark();
        watch();
      }
      return;
    }
    // Back onto our own entry (a screen above it went back), or the second press after the notice: not ours to answer.
    if (ours(e.state) || armed) return;
    answer();
  };
  win.addEventListener('popstate', pop);
  // Scheduling the first step also lets a development effect remount cancel it before navigation.
  const restoreTimer = restoring ? win.setTimeout(() => h.back(), 0) : undefined;
  if (!restoring) { mark(); watch(); }
  return () => {
    win.removeEventListener('popstate', pop);
    watcher?.destroy();
    watcher = null;
    for (const t of TOUCHES) doc?.removeEventListener(t, touched, true);
    if (restoreTimer !== undefined) win.clearTimeout(restoreTimer);
    if (armed) win.clearTimeout(timer);
    doc?.removeEventListener('click', rearm, true);
    doc?.removeEventListener('input', rearm, true);
    doc?.removeEventListener('keydown', key, true);
    doc?.removeEventListener('compositionstart', start, true);
    doc?.removeEventListener('compositionend', end, true);
    doc?.removeEventListener('focusout', end, true);
    forgetOpen();
  };
}

/** Mounted once by the workspace (preview); `step` closes the workspace's own top thing and says whether there was one. */
export function BackGuard({ step }: { step: () => boolean }) {
  const latest = useRef(step);
  latest.current = step;
  useEffect(() => {
    if (!window.matchMedia?.('(pointer: coarse)').matches) return;
    return installBackGuard(window, () => latest.current(), () => snack({ text: BACK_NOTICE, duration: BACK_HOLD_MS }));
  }, []);
  return null;
}
