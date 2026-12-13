'use client';
// 시간표 v5 + next14 #7/#8: measures active bottom-docked bars (FinishBar / D4Snackbar), excluding hidden and
// top-positioned notices. Reused by MobileTimetable (shrink visible scroll area -> 0px overlap) and D4Snackbar
// (lift the phone '+' FAB above bottom snackbars via --v4-fab-bar-top without adding first-load JS).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { measureBottomBarLayout, type BottomBarBox, type BottomBarMetrics } from './timetable-v5';

const BARS = '[data-v4-finish-bar], [data-v4-snack]';
const ZERO: BottomBarMetrics = { space: 0, barTop: null, topFromBottom: 0 };

function readBarBox(el: HTMLElement, viewportHeight: number): BottomBarBox {
  const cs = el.ownerDocument.defaultView?.getComputedStyle(el);
  const hidden = cs ? cs.visibility === 'hidden' || cs.display === 'none' : false;
  const bottomAuto = cs ? cs.bottom === 'auto' && cs.top !== 'auto' : false;
  const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
  const height = rect && rect.height > 0 ? rect.height : el.offsetHeight;
  // A fixed bar can still be sliding into place when its ResizeObserver fires.
  const bottom = cs?.position === 'fixed' && cs.bottom.endsWith('px') ? Number.parseFloat(cs.bottom) : NaN;
  const top = Number.isFinite(bottom) && viewportHeight > 0 ? viewportHeight - bottom - height : rect?.top ?? 0;
  return { top, height, bottomAuto, hidden };
}

export function readBottomBarMetrics(doc: Pick<Document, 'querySelectorAll'> = document, viewportHeight?: number): BottomBarMetrics {
  const vh = viewportHeight ?? (typeof window !== 'undefined' ? window.innerHeight : 0);
  const bars = [...doc.querySelectorAll<HTMLElement>(BARS)].filter(el => el.getClientRects().length > 0);
  if (!bars.length) return ZERO;
  return measureBottomBarLayout(bars.map(el => readBarBox(el, vh)), vh);
}

export function useBottomBarMetrics(): BottomBarMetrics {
  const [metrics, setMetrics] = useState<BottomBarMetrics>(ZERO);
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    let sized: ResizeObserver | null = null;
    let seen: readonly Element[] = [];
    const measure = () => {
      const bars = [...document.querySelectorAll<HTMLElement>(BARS)].filter(el => el.getClientRects().length > 0);
      if (bars.length !== seen.length || bars.some((el, i) => el !== seen[i])) {
        sized?.disconnect();
        seen = bars;
        if (bars.length && typeof ResizeObserver !== 'undefined') {
          sized = new ResizeObserver(measure);
          bars.forEach(el => sized!.observe(el));
        }
      }
      const vh = window.innerHeight;
      const next = bars.length
        ? measureBottomBarLayout(bars.map(el => readBarBox(el, vh)), vh)
        : ZERO;
      setMetrics(old => (old.space === next.space && old.barTop === next.barTop && old.topFromBottom === next.topFromBottom ? old : next));
    };
    const added = new MutationObserver(measure);
    added.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (typeof window !== 'undefined') window.addEventListener('resize', measure);
    vv?.addEventListener('resize', measure);
    vv?.addEventListener('scroll', measure);
    measure();
    return () => {
      added.disconnect();
      sized?.disconnect();
      if (typeof window !== 'undefined') window.removeEventListener('resize', measure);
      vv?.removeEventListener('resize', measure);
      vv?.removeEventListener('scroll', measure);
    };
  }, []);
  return metrics;
}

export function useBottomBarSpace(): number {
  return useBottomBarMetrics().space;
}

/**
 * next14 #8: lifts the phone '+' FAB above any visible bottom-docked snackbar or finish bar by setting
 * --v4-fab-bar-top on [data-tu-workspace] (or documentElement). Called from lazy D4Snackbar -> 0B first-load JS.
 */
export function useFabBarLift(active: boolean): void {
  const metrics = useBottomBarMetrics();
  const restoreList = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => () => {
    restoreList.current?.();
    restoreList.current = undefined;
  }, []);
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    const host = document.querySelector<HTMLElement>('[data-tu-workspace]') ?? document.documentElement;
    if (!host) return;
    const barHeight = active ? readBottomBarMetrics().topFromBottom : 0;
    const showingSnack = barHeight > 0 && host.querySelector('[data-v4-snack]');
    if (!showingSnack) {
      restoreList.current?.();
      restoreList.current = undefined;
    }
    if (barHeight > 0) {
      host.style.setProperty('--v4-fab-bar-top', (barHeight + 12) + 'px');
      host.setAttribute('data-v4-fab-lifted', 'true');
      holdListRoom(host, barHeight + 12);
      // A second measurement of the same notice must not replace the original scroll position.
      if (showingSnack) restoreList.current ??= revealLastTask(host);
    } else {
      host.style.removeProperty('--v4-fab-bar-top');
      host.removeAttribute('data-v4-fab-lifted');
    }
    return () => {
      host.style.removeProperty('--v4-fab-bar-top');
      host.removeAttribute('data-v4-fab-lifted');
    };
  }, [active, metrics.topFromBottom]);
}

/** Extra padding alone leaves an already visible last row under the lifted + until the user scrolls. */
export function lastTaskShift(row: Pick<DOMRect, 'top' | 'bottom'>, listBottom: number, fabTop: number) {
  if (row.top >= listBottom || row.bottom <= fabTop) return 0;
  return Math.ceil(row.bottom - fabTop + 8);
}

function revealLastTask(host: HTMLElement) {
  if (host.dataset.v4Layout !== 'phone') return;
  const list = host.querySelector<HTMLElement>('[data-tu-scroll="days"]:not([hidden])');
  const fab = host.querySelector<HTMLElement>('[data-v4-fab]');
  if (!list || !fab?.getClientRects().length) return;
  const today = list.querySelector('[data-v4-drop-day]');
  const handles = today?.querySelectorAll<HTMLElement>('[data-tu-handle]:enabled, [data-tu-repeat-menu]:enabled');
  if (!handles?.length) return;
  const last = handles[handles.length - 1];
  const shift = lastTaskShift(last.getBoundingClientRect(), list.getBoundingClientRect().bottom, fab.getBoundingClientRect().top);
  if (shift) return shiftListForSnack(list, shift);
}

/** Ignore the scroll event from our own shift. Any later movement gives the user control, even if they scroll back. */
export function shiftListForSnack(list: Pick<HTMLElement, 'scrollTop' | 'addEventListener' | 'removeEventListener'>, shift: number) {
  const before = list.scrollTop;
  list.scrollTop += shift;
  const raised = list.scrollTop;
  let scrolled = false;
  const track = () => { if (list.scrollTop !== raised) scrolled = true; };
  list.addEventListener('scroll', track);
  return () => {
    list.removeEventListener('scroll', track);
    if (!scrolled && list.scrollTop === raised) list.scrollTop = before;
  };
}

/** Pixels of empty room that dropping `room` px of bottom padding would remove without pulling the list down. */
export function listRoomFree(box: { scrollHeight: number; scrollTop: number; clientHeight: number }) {
  return box.scrollHeight - box.scrollTop - box.clientHeight;
}

let roomHost: HTMLElement | null = null, roomPx = 0;
/**
 * QA 12/9 (stage-1 re-check): the list's room over a bottom bar (--v4-list-room) grows with the bar and is given back only
 * when that moves nothing. The finish bar closes on the pointerdown of a tap on another row; dropping the room right then
 * pulled a list scrolled to its end down by 166–214px under the finger, and the tap opened a different row (R4).
 */
export function holdListRoom(host: HTMLElement, px: number) {
  if (roomHost && roomHost !== host) roomHost.style.removeProperty('--v4-list-room');
  const first = roomHost !== host || roomPx === 0;
  roomHost = host;
  roomPx = Math.max(roomPx, px);
  host.style.setProperty('--v4-list-room', roomPx + 'px');
  if (!first || typeof document === 'undefined') return;
  const release = (e: Event) => {
    if (!roomHost || roomHost.hasAttribute('data-v4-fab-lifted')) return;
    const t = e.target;
    const box = t instanceof Element ? t : document.scrollingElement;
    // The page, or a list that scrolls inside the workspace (a day screen scrolls its own box); never a sheet.
    if (!box || (box !== document.scrollingElement && (!roomHost.contains(box) || box.closest('[role="dialog"]')))) return;
    if (listRoomFree(box) < roomPx) return;
    roomHost.style.removeProperty('--v4-list-room');
    roomHost = null; roomPx = 0;
    document.removeEventListener('scroll', release, true);
  };
  document.addEventListener('scroll', release, true);
}
