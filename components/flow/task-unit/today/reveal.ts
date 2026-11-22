// today-v4: keep the line being written fully inside the visible band, by geometry.
// The band runs from the top of its scrolling list plus the pinned day header (+16px) down to the first of: the chip
// bar's top, the visual viewport's bottom (the keyboard), the list's bottom (-16px). The browser's own
// scroll-to-focus ignores the sticky header and the chip bar, so this runs after it as well (see watchReveal).
const MARGIN = 16;
/**
 * How much of the layout viewport's bottom the on-screen keyboard hides: the layout height minus the visual viewport's
 * bottom (offsetTop + height). 0 without a keyboard or without visualViewport.
 */
/**
 * How far to scroll so a field [top, bottom] sits inside [edge, floor]: positive moves content up. A field taller than
 * the band keeps its top at the edge.
 */
export function fitDelta(field: { top: number; bottom: number }, edge: number, floor: number): number {
  if (field.bottom > floor) return Math.max(0, Math.min(field.bottom - floor, field.top - edge));
  if (field.top < edge) return field.top - edge;
  return 0;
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
  let view = el.parentElement;
  while (view && !(view.scrollHeight > view.clientHeight && /auto|scroll/.test(getComputedStyle(view).overflowY))) view = view.parentElement;
  return view;
}
/** The band [top, bottom] in client coordinates where the line must sit, or null when there is no list around it. */
export function visibleBand(field: Element) {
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
  const vv = window.visualViewport;
  const bar = document.querySelector('[data-tu-date-chips]')?.getBoundingClientRect();
  const top = v.top + pinned + MARGIN;
  const bottom = Math.min(v.bottom, vv ? vv.offsetTop + vv.height : innerHeight, bar && bar.height ? bar.top : Infinity) - MARGIN;
  return { view, top, bottom };
}
/**
 * While writing, the list gets room under its last row equal to the part of the list hidden under the chip bar and
 * the keyboard (+16px): at the end of a long list the scroll is already at its maximum and could not lift the last
 * line otherwise. Removed when writing ends (clearSpacer).
 */
function spacer(view: HTMLElement, band: { bottom: number }) {
  const hidden = Math.max(0, Math.ceil(view.getBoundingClientRect().bottom - band.bottom));
  if (view.style.getPropertyValue('--v4-kb-space') !== hidden + 'px') view.style.setProperty('--v4-kb-space', hidden + 'px');
}
export function clearSpacer() {
  for (const view of document.querySelectorAll<HTMLElement>('[data-tu-scroll], [data-detail] > section[data-tu-pane]')) view.style.removeProperty('--v4-kb-space');
}
/** Scrolls the line's list so the whole line (or at least its top, when the band is shorter) is inside the band. */
export function revealLine(field: Element) {
  const band = visibleBand(field);
  if (!band) return;
  if (document.querySelector('[data-tu-date-chips]')) spacer(band.view, band);
  const r = (field.closest('[data-tu-line]') ?? field).getBoundingClientRect();
  let delta = 0;
  if (r.bottom > band.bottom) delta = r.bottom - band.bottom;
  if (r.top - delta < band.top) delta = r.top - band.top;
  if (Math.abs(delta) >= 1) band.view.scrollTop += delta;
}
/**
 * Re-checks the focused line for a short while after focus or a keyboard resize: on visual viewport resize and
 * scroll, and on the list's own scroll events (the browser's scroll-to-focus lands after ours). A touch on the list
 * ends the watch so the person's own scrolling is never fought. Returns a stop function.
 */
export function watchReveal(getField: () => Element | null, ms = 1500) {
  let until = performance.now() + ms, frame = 0, stopped = false;
  const view = () => { const f = getField(); return f ? scroller(f) : null; };
  const check = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
    if (stopped || performance.now() > until) return; const f = getField(); if (f) revealLine(f); }); };
  const extend = () => { until = performance.now() + ms; check(); };
  const touched = () => { until = 0; };
  const vv = window.visualViewport;
  vv?.addEventListener('resize', extend); vv?.addEventListener('scroll', check);
  const list = view();
  list?.addEventListener('scroll', check, { passive: true });
  list?.addEventListener('touchstart', touched, { passive: true }); list?.addEventListener('wheel', touched, { passive: true });
  document.addEventListener('focusin', extend);
  const timers = [setTimeout(check, 350), setTimeout(check, 800)];
  check();
  return () => { stopped = true; cancelAnimationFrame(frame); timers.forEach(clearTimeout); clearSpacer();
    vv?.removeEventListener('resize', extend); vv?.removeEventListener('scroll', check);
    list?.removeEventListener('scroll', check); list?.removeEventListener('touchstart', touched); list?.removeEventListener('wheel', touched);
    document.removeEventListener('focusin', extend); };
}
