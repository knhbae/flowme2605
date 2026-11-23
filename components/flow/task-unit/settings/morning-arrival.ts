'use client';
// Opened from the morning summary (/alpha?from=morning): the due-today rows and the 밀린 일 badge get a soft tint for about
// 2.8 s, then it fades. No popup. The "from" key is removed from the address so a reload does not repeat it.
import { useEffect, useRef, type RefObject } from 'react';

export const MORNING_GLOW_MS = 2800;
/** True once per page load when the address says the morning summary opened it. */
export function takeMorningArrival(loc: Pick<Location, 'href'> = location, hist: Pick<History, 'replaceState' | 'state'> = history): boolean {
  const url = new URL(loc.href);
  if (url.searchParams.get('from') !== 'morning') return false;
  url.searchParams.delete('from');
  try { hist.replaceState(hist.state, '', url.pathname + url.search + url.hash); } catch { /* the tint still runs */ }
  return true;
}
export function morningTargets(root: ParentNode, dueIds: readonly string[]): HTMLElement[] {
  const due = new Set(dueIds);
  const rows = [...root.querySelectorAll<HTMLElement>('[data-tu-line]')].filter(el => due.has(el.dataset.tuLine ?? ''));
  const overdue = [...root.querySelectorAll<HTMLElement>('[aria-label="밀린 일"], button')]
    .filter(el => el.getAttribute('aria-label') === '밀린 일' || /^밀린 일(\s|$)/.test(el.textContent?.trim() ?? ''));
  return [...new Set([...rows, ...overdue])].filter(el => el.getClientRects().length > 0);
}
export function useMorningArrival(ready: boolean, area: RefObject<HTMLElement | null>, dueIds: readonly string[]) {
  const ids = useRef(dueIds); ids.current = dueIds;
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    if (!takeMorningArrival()) return;
    const timer = setTimeout(() => {
      const root = area.current; if (!root) return;
      for (const el of morningTargets(root, ids.current)) {
        el.setAttribute('data-morning-glow', '');
        const run = el.animate?.([{ backgroundColor: 'var(--v4-accbg, #e1f2ee)' }, { backgroundColor: 'var(--v4-accbg, #e1f2ee)', offset: 0.35 }, { backgroundColor: 'transparent' }],
          { duration: MORNING_GLOW_MS, easing: 'ease-out' });
        if (run) run.onfinish = () => el.removeAttribute('data-morning-glow'); else setTimeout(() => el.removeAttribute('data-morning-glow'), MORNING_GLOW_MS);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [ready, area]);
}
