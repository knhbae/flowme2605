// 목록에서 보기 for a done block (phone timetable and PC time grid's done menu):
// - Normalizes task IDs (never blk|...) and repeat ID + occurrence day (rep|<id>|<day>).
// - If the completed row is still settling in today's open list (~3s DONE_SETTLE_MS), highlights it right away AND keeps
//   watching until it moves into '끝낸 일', then opens the fold once (with a same-frame guard against double-toggling),
//   scrolls to the actual done row, and highlights it.
// - Cancels any pending reveal on day change, undo (no longer done in store), or a newer reveal request.
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import daily from '../daily/Daily.module.css';

export type DoneRevealTarget =
  | string
  | { kind: 'task'; id: string }
  | { kind: 'repeat'; id: string; day: string };

export type DoneRevealOptions = {
  store?: Pick<TuStore, 'subscribe' | 'getTask' | 'getOccurrences'>;
  /** Maximum wait while a newly-finished row is settling into the done fold (default 8000ms). */
  maxWaitMs?: number;
};

/** Normalizes a task or repeat target into the exact key used by TodayDoneFold's data-v4-done-item attribute. */
export function doneRevealKey(target: DoneRevealTarget): string {
  if (typeof target === 'string') return target;
  return target.kind === 'task' ? target.id : 'rep|' + target.id + '|' + target.day;
}

/**
 * Clicks a collapsed done-fold toggle at most once per animation frame so concurrent callers
 * (e.g. highlightDailyTarget and revealDoneRow) can never double-toggle it open and immediately closed.
 */
export function openDoneFoldOnce(toggle: Pick<HTMLButtonElement, 'click'> & Partial<Pick<HTMLButtonElement, 'getAttribute' | 'setAttribute' | 'removeAttribute'>>): boolean {
  if (toggle.getAttribute?.('aria-expanded') === 'true') return false;
  if (toggle.getAttribute?.('data-v4-done-opening') === '1') return false;
  toggle.setAttribute?.('data-v4-done-opening', '1');
  toggle.click();
  const clear = () => toggle.removeAttribute?.('data-v4-done-opening');
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(clear);
  else setTimeout(clear, 0);
  return true;
}

let activeCancel: (() => void) | null = null;

/** Cancels any pending done-row reveal (e.g. on day navigation or undo). */
export function cancelDoneReveal(): void {
  const fn = activeCancel;
  activeCancel = null;
  fn?.();
}

const esc = (s: string) => s.replace(/["\\]/g, m => '\\' + m);

function parseRepeatKey(key: string): { id: string; day: string } | null {
  if (!key.startsWith('rep|')) return null;
  const parts = key.split('|');
  return parts.length >= 3 && parts[1] && parts[2] ? { id: parts[1], day: parts[2] } : null;
}

export function revealDoneRow(
  target: DoneRevealTarget,
  onToday: boolean,
  doc: Pick<Document, 'querySelector'> = document,
  frame: (cb: () => void) => unknown = requestAnimationFrame,
  flash = daily.highlight,
  opts?: DoneRevealOptions,
): () => void {
  cancelDoneReveal();
  const key = doneRevealKey(target);
  const q = esc(key);
  const rep = parseRepeatKey(key);
  const liveSelector = rep
    ? '[data-tu-repeat="' + esc(rep.id) + '"][data-tu-occ-day="' + esc(rep.day) + '"]'
    : '[data-tu-line="' + q + '"]';
  const shown = (el: Element | null) => !!el && el.getClientRects().length > 0;

  let cancelled = false;
  let tries = 0;
  let opened = false;
  let sawSettling = false;
  let flashedLive = false;
  let observer: MutationObserver | null = null;
  let unsub: (() => void) | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingFrame = false;
  const startedAt = Date.now();
  const maxWaitMs = opts?.maxWaitMs ?? 8000;
  const isCustomFrame = typeof requestAnimationFrame === 'undefined' || frame !== requestAnimationFrame;

  const cleanup = () => {
    if (cancelled) return;
    cancelled = true;
    if (activeCancel === cleanup) activeCancel = null;
    observer?.disconnect();
    observer = null;
    unsub?.();
    unsub = null;
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };
  activeCancel = cleanup;

  const isStillDone = (): boolean => {
    const store = opts?.store;
    if (!store) return true;
    if (rep) {
      const occ = store.getOccurrences().find(o => o.repeat_id === rep.id && o.day === rep.day && !o.deleted_at);
      return occ?.status === 'done';
    }
    const task = store.getTask(key);
    return !!task && !task.deleted_at && task.status === 'done';
  };

  const highlightEl = (el: HTMLElement) => {
    el.scrollIntoView({ block: 'nearest' });
    el.classList.add(flash);
    setTimeout(() => el.classList.remove(flash), 1500);
  };

  const schedule = () => {
    if (cancelled || pendingFrame) return;
    pendingFrame = true;
    frame(() => {
      pendingFrame = false;
      step();
    });
  };

  const step = () => {
    if (cancelled) return;
    if (!isStillDone()) { cleanup(); return; }
    const root = doc.querySelector('[data-tu-workspace]') ?? doc;
    // Cancel if the user navigated away from today's list to another day screen or past days while waiting.
    if (onToday && (shown(root.querySelector('[data-v4-day-screen]')) || shown(root.querySelector('[data-v4-past-days]')))) {
      cleanup();
      return;
    }

    const row = root.querySelector<HTMLElement>('[data-v4-done-item="' + q + '"]');
    if (row && shown(row)) {
      highlightEl(row);
      cleanup();
      return;
    }

    const liveRow = root.querySelector<HTMLElement>(liveSelector);
    if (liveRow && shown(liveRow)) {
      if (!onToday) {
        highlightEl(liveRow);
        cleanup();
        return;
      }
      // Still settling in today's list (~3s DONE_SETTLE_MS): highlight it immediately and keep watching until it
      // moves into TodayDoneFold, then expand the fold once and reveal the settled done row.
      sawSettling = true;
      if (!flashedLive) {
        flashedLive = true;
        highlightEl(liveRow);
      }
      if (!observer && typeof MutationObserver !== 'undefined' && typeof Node !== 'undefined' && root instanceof Node) {
        observer = new MutationObserver(() => schedule());
        observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'aria-expanded'] });
      }
      if (Date.now() - startedAt >= maxWaitMs) { cleanup(); return; }
      if (isCustomFrame) {
        if (++tries < 240) schedule();
        else cleanup();
      } else {
        if (fallbackTimer !== null) clearTimeout(fallbackTimer);
        fallbackTimer = setTimeout(() => { fallbackTimer = null; schedule(); }, 120);
      }
      return;
    }

    const toggle = onToday && !opened
      ? root.querySelector<HTMLButtonElement>('[data-v4-today-done-toggle][aria-expanded="false"]')
      : null;
    if (toggle && shown(toggle)) {
      opened = true;
      openDoneFoldOnce(toggle);
    }

    const withinTime = sawSettling && !isCustomFrame && Date.now() - startedAt < maxWaitMs;
    if (++tries < 60 || withinTime) schedule();
    else cleanup();
  };

  if (opts?.store) {
    unsub = opts.store.subscribe(() => {
      if (cancelled) return;
      if (!isStillDone()) { cleanup(); return; }
      schedule();
    });
  }

  schedule();
  return cleanup;
}
