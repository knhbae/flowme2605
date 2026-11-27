// today-v4: keep the line being written fully inside the visible band, by geometry.
// The band runs from the top of its scrolling list plus the pinned day header (+16px) down to the first of: the write
// bar's top (LineBoard / PropertyBar), the visual viewport's bottom minus the write bar's height (the keyboard), and
// the list's bottom (-16px). The browser's own scroll-to-focus ignores the sticky header and the write bar, so this
// runs after it as well (see watchReveal).
const MARGIN = 16;
const WRITE_BAR_SELECTOR = '[data-tu-line-board]:not([data-board-inline]), [data-tu-date-chips]';
const SCROLLER_SELECTOR = '[data-tu-scroll], [data-detail] > section[data-tu-pane]';

/**
 * How far to scroll so a field [top, bottom] sits inside [edge, floor]: positive moves content up. A field taller than
 * the band keeps its top at the edge.
 */
export function fitDelta(field: { top: number; bottom: number }, edge: number, floor: number): number {
  if (field.bottom > floor) return Math.max(0, Math.min(field.bottom - floor, field.top - edge));
  if (field.top < edge) return field.top - edge;
  return 0;
}

export type BandInput = {
  listTop: number;
  listBottom: number;
  pinnedHeaderHeight: number;
  innerHeight: number;
  visualViewport?: { offsetTop: number; height: number } | null;
  /** Fixed write bar rect (LineBoard or PropertyBar), or null when none / inline. */
  barRect?: { top: number; bottom: number; height: number } | null;
  margin?: number;
};

export type VisibleBandGeometry = {
  top: number;
  bottom: number;
  topEdge: number;
  barDocked: 'bottom' | 'top' | 'none';
};

/**
 * Pure geometry for the visible writing band inside a scrolling list.
 * Subtracts visualViewport keyboard height and a bottom-docked write bar's height (even before the bar's
 * CSS keyboard inset finishes updating), while keeping a top-docked tablet/PC bar as part of the top edge.
 */
export function computeVisibleBand(input: BandInput): VisibleBandGeometry {
  const margin = input.margin ?? MARGIN;
  const vvTop = input.visualViewport ? input.visualViewport.offsetTop : 0;
  const vvBottom = input.visualViewport ? input.visualViewport.offsetTop + input.visualViewport.height : input.innerHeight;
  const bar = input.barRect && input.barRect.height > 0 ? input.barRect : null;
  let barDocked: 'bottom' | 'top' | 'none' = 'none';
  if (bar) {
    const barMid = (bar.top + bar.bottom) / 2;
    const visTop = Math.max(input.listTop, vvTop);
    const visBottom = Math.min(input.listBottom, vvBottom);
    const viewMid = (visTop + visBottom) / 2;
    barDocked = bar.top <= input.listTop + 8 && barMid < viewMid ? 'top' : 'bottom';
  }
  let topEdge = Math.max(input.listTop + input.pinnedHeaderHeight, vvTop);
  if (bar && barDocked === 'top') topEdge = Math.max(topEdge, bar.bottom);
  let bottomEdge = Math.min(input.listBottom, vvBottom);
  if (bar && barDocked === 'bottom') {
    bottomEdge = Math.min(bottomEdge, vvBottom - bar.height, bar.top);
  }
  return {
    top: topEdge + margin,
    bottom: bottomEdge - margin,
    topEdge,
    barDocked,
  };
}

/** A task or repeat row paired with its progress/record meta line ("55% · 4일째") below it. */
export type MetaBundle = { titleTop: number; titleBottom: number; metaBottom: number };

/**
 * Scroll delta to keep `field` inside `band` while avoiding landing with a task's title clipped above
 * `band.topEdge` and its progress meta line ("55% · 4일째") left orphaned right under the date head.
 */
export function computeRevealDelta(
  field: { top: number; bottom: number },
  band: { top: number; bottom: number; topEdge: number },
  bundles: readonly MetaBundle[] = [],
): number {
  let delta = 0;
  if (field.bottom > band.bottom) delta = field.bottom - band.bottom;
  if (field.top - delta < band.top) delta = field.top - band.top;
  for (const b of bundles) {
    const newTitleBottom = b.titleBottom - delta;
    const newMetaBottom = b.metaBottom - delta;
    if (newTitleBottom <= band.topEdge + 2 && newMetaBottom > band.topEdge + 2) {
      const pushPast = delta + (newMetaBottom - band.topEdge);
      if (field.top - pushPast >= band.top) {
        delta = pushPast;
      } else {
        const pullWhole = b.titleTop - band.topEdge;
        if (field.bottom - pullWhole <= band.bottom) {
          delta = pullWhole;
        }
      }
      break;
    }
  }
  return delta;
}

/** Room needed under the list's last row so a line near the end can scroll above the write bar and keyboard. */
export function computeKeyboardSpacer(listBottom: number, bandBottom: number, currentSpace: number, allowShrink: boolean): number {
  const needed = Math.max(0, Math.ceil(listBottom - bandBottom));
  return allowShrink ? needed : Math.max(currentSpace, needed);
}

/** The Flow draft sheet (preview): keep the focused field between the ✕ row and the pinned 초안 저장 bar. */
export function keepFieldInSheet(sheet: HTMLElement) {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || !sheet.contains(a) || !/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  const s = sheet.getBoundingClientRect(), head = sheet.querySelector('[data-flow-top]')?.getBoundingClientRect();
  const bar = sheet.querySelector('[data-flow-savebar]')?.getBoundingClientRect();
  const edge = (head ? head.bottom : s.top) + 8, floor = Math.min(bar && bar.height ? bar.top : s.bottom, s.bottom) - 8;
  const delta = fitDelta(a.getBoundingClientRect(), edge, floor);
  if (Math.abs(delta) >= 1) sheet.scrollTop += delta;
}

export function keyboardInset(vv: { offsetTop: number; height: number } | null | undefined, layoutHeight: number): number {
  return vv ? Math.max(0, Math.round(layoutHeight - (vv.offsetTop + vv.height))) : 0;
}

function scroller(el: Element): HTMLElement | null {
  const known = el.closest<HTMLElement>(SCROLLER_SELECTOR);
  if (known) return known;
  let fallback: HTMLElement | null = null;
  let view = el.parentElement;
  while (view) {
    if (/auto|scroll/.test(getComputedStyle(view).overflowY)) {
      if (view.scrollHeight > view.clientHeight) return view;
      if (!fallback) fallback = view;
    }
    view = view.parentElement;
  }
  return fallback;
}

function activeWriteBar(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const bars = document.querySelectorAll<HTMLElement>(WRITE_BAR_SELECTOR);
  for (const bar of bars) {
    const r = bar.getBoundingClientRect();
    if (r.height > 0 && r.width > 0) return bar;
  }
  return null;
}

/** The band [top, bottom] in client coordinates where the line must sit, or null when there is no list around it. */
export function visibleBand(field: Element) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof field.closest !== 'function') return null;
  const view = scroller(field);
  if (!view) return null;
  const v = view.getBoundingClientRect();
  // The header that pins at the top of this line's section (sticky); its band border hides above the edge.
  const head = field.closest('section')?.querySelector<HTMLElement>(':scope > h2');
  let pinned = 0;
  if (head && getComputedStyle(head).position === 'sticky') {
    const cs = getComputedStyle(head);
    pinned = head.getBoundingClientRect().height - (parseFloat(cs.borderTopWidth) || 0);
  }
  const bar = activeWriteBar()?.getBoundingClientRect() ?? null;
  const geom = computeVisibleBand({
    listTop: v.top,
    listBottom: v.bottom,
    pinnedHeaderHeight: pinned,
    innerHeight: window.innerHeight,
    visualViewport: window.visualViewport,
    barRect: bar,
  });
  return { view, ...geom, hasBar: bar !== null };
}

function metaBundlesIn(view: HTMLElement): MetaBundle[] {
  const bundles: MetaBundle[] = [];
  for (const meta of view.querySelectorAll<HTMLElement>('[data-v4-meta-row]')) {
    const prev = meta.previousElementSibling;
    if (!prev?.matches('[data-tu-line]')) continue;
    const pr = prev.getBoundingClientRect(), mr = meta.getBoundingClientRect();
    if (pr.height > 0 && mr.height > 0) bundles.push({ titleTop: pr.top, titleBottom: pr.bottom, metaBottom: mr.bottom });
  }
  for (const rep of view.querySelectorAll<HTMLElement>('[data-v4-repeat-row]')) {
    const meta = rep.querySelector<HTMLElement>('[data-v4-record-meta]');
    const row = rep.firstElementChild;
    if (!meta || !row) continue;
    const rr = row.getBoundingClientRect(), mr = meta.getBoundingClientRect();
    if (rr.height > 0 && mr.height > 0) bundles.push({ titleTop: rr.top, titleBottom: rr.bottom, metaBottom: mr.bottom });
  }
  return bundles;
}

let clearTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * While writing, the list gets room under its last row equal to the part of the list hidden under the write bar and
 * the keyboard (+16px): at the end of a short or long list the scroll could not lift the last line otherwise.
 * Never shrinks during active scrolling so layout height stays steady; removed once writing actually ends.
 */
function spacer(view: HTMLElement, band: { bottom: number }, allowShrink: boolean) {
  if (clearTimer !== undefined) { clearTimeout(clearTimer); clearTimer = undefined; }
  const current = parseFloat(view.style.getPropertyValue('--v4-kb-space')) || 0;
  const hidden = computeKeyboardSpacer(view.getBoundingClientRect().bottom, band.bottom, current, allowShrink);
  if (hidden !== current) {
    if (hidden > 0) view.style.setProperty('--v4-kb-space', hidden + 'px');
    else view.style.removeProperty('--v4-kb-space');
    // Lay out the new end room before scrolling so the browser does not clamp scrollTop right away.
    void view.scrollHeight;
  }
}

export function clearSpacer() {
  if (clearTimer !== undefined) { clearTimeout(clearTimer); clearTimer = undefined; }
  if (typeof document === 'undefined') return;
  for (const view of document.querySelectorAll<HTMLElement>(SCROLLER_SELECTOR)) view.style.removeProperty('--v4-kb-space');
}

/**
 * Defers clearing the keyboard spacer by one tick so switching lines (e.g. pressing Enter, which unmounts
 * one LineBoard and mounts the next in the same frame) never collapses scrollHeight in between.
 */
function scheduleClearSpacer() {
  if (clearTimer !== undefined) clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    clearTimer = undefined;
    if (typeof document === 'undefined') return;
    if (activeWriteBar()) return;
    const a = document.activeElement;
    if ((a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && a.closest(SCROLLER_SELECTOR)) return;
    clearSpacer();
  }, 60);
}

/** Scrolls the line's list so the whole line (or at least its top, when the band is shorter) is inside the band. */
export function revealLine(field: Element, opts: { allowShrinkSpacer?: boolean } = {}) {
  const band = visibleBand(field);
  if (!band) return;
  const kbUp = keyboardInset(window.visualViewport, window.innerHeight) > 0;
  if (band.barDocked === 'bottom' || (band.hasBar && band.barDocked !== 'top') || kbUp) {
    spacer(band.view, band, !!opts.allowShrinkSpacer);
  }
  const r = (field.closest('[data-tu-line], [data-v4-repeat-row]') ?? field).getBoundingClientRect();
  const delta = computeRevealDelta(r, band, metaBundlesIn(band.view));
  if (Math.abs(delta) >= 1) band.view.scrollTop += delta;
}

/**
 * Re-checks the focused line while writing: on visual viewport resize/scroll (keyboard animation), write bar
 * resize (panels/suggestions opening), focus changes (Enter moving to a new line), input (line wrapping), and
 * the list's own scroll events (the browser's scroll-to-focus lands after ours). A touch or wheel on the list
 * pauses the watch until the person types or focuses again, so manual scrolling is never fought.
 */
export function watchReveal(getField: () => Element | null, ms = 1500) {
  let until = performance.now() + ms, frame = 0, stopped = false;
  let pendingShrink = false;
  let observedList: HTMLElement | null = null;
  let observedBar: HTMLElement | null = null;
  const bindList = () => {
    const f = getField();
    const next = f ? scroller(f) : null;
    if (next === observedList) return;
    if (observedList) {
      observedList.removeEventListener('scroll', check);
      observedList.removeEventListener('touchstart', touched);
      observedList.removeEventListener('wheel', touched);
    }
    observedList = next;
    if (observedList) {
      observedList.addEventListener('scroll', check, { passive: true });
      observedList.addEventListener('touchstart', touched, { passive: true });
      observedList.addEventListener('wheel', touched, { passive: true });
    }
  };
  const check = () => {
    bindList();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (stopped || performance.now() > until) return;
      const f = getField();
      const allowShrinkSpacer = pendingShrink;
      pendingShrink = false;
      if (f) revealLine(f, { allowShrinkSpacer });
    });
  };
  const extend = () => { until = performance.now() + ms; check(); };
  let lastVvHeight = window.visualViewport?.height ?? window.innerHeight;
  const onVvResize = () => {
    const nextHeight = window.visualViewport?.height ?? window.innerHeight;
    if (nextHeight > lastVvHeight + 8) pendingShrink = true;
    lastVvHeight = nextHeight;
    extend();
  };
  const onInput = (e: Event) => {
    const f = getField();
    if (f && (e.target === f || (e.target instanceof Node && f.contains(e.target)))) extend();
  };
  const touched = () => { until = 0; };
  const vv = window.visualViewport;
  vv?.addEventListener('resize', onVvResize);
  vv?.addEventListener('scroll', check);
  document.addEventListener('focusin', extend);
  document.addEventListener('input', onInput, true);
  let barObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') {
    observedBar = activeWriteBar();
    if (observedBar) {
      barObserver = new ResizeObserver(extend);
      barObserver.observe(observedBar);
    }
  }
  bindList();
  const timers = [setTimeout(check, 120), setTimeout(check, 350), setTimeout(check, 800)];
  check();
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    timers.forEach(clearTimeout);
    barObserver?.disconnect();
    vv?.removeEventListener('resize', onVvResize);
    vv?.removeEventListener('scroll', check);
    if (observedList) {
      observedList.removeEventListener('scroll', check);
      observedList.removeEventListener('touchstart', touched);
      observedList.removeEventListener('wheel', touched);
    }
    document.removeEventListener('focusin', extend);
    document.removeEventListener('input', onInput, true);
    scheduleClearSpacer();
  };
}
