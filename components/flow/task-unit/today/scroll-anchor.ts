/** Preserve the same visible point when earlier days are inserted above the viewport. */
export function preserveAnchor(view: HTMLElement, change: () => void) {
  const top = view.getBoundingClientRect().top;
  const day = Array.from(view.querySelectorAll<HTMLElement>('[data-tu-day]')).find(el => el.getBoundingClientRect().bottom > top);
  const before = day?.getBoundingClientRect().top;
  change();
  if (day && before !== undefined) view.scrollTop += day.getBoundingClientRect().top - before;
}
/**
 * A deliberate jump (a day picked on the calendar, 오늘): the row-size anchor must take the new place as given, not put
 * the old row back. The mark lives until the rows' observers have seen the change (cleared on the next frame).
 */
const jumped = new WeakSet<HTMLElement>();
export function markJump(view: HTMLElement) {
  jumped.add(view);
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => jumped.delete(view));
}
export function takeJump(view: HTMLElement) { return jumped.delete(view); }
export function scrollToDay(view: HTMLElement, day: string) {
  const target = view.querySelector<HTMLElement>('[data-tu-day="' + day + '"]');
  if (target) { markJump(view); view.scrollTop += target.getBoundingClientRect().top - view.getBoundingClientRect().top; }
}

type ScrollBox = { scrollTop: number; scrollHeight: number; clientHeight: number; hold: number };
/**
 * Put the row the person was looking at back where it was (scroll by delta). Near the end of the list that can need more
 * room than the list has (the moved line left a day there): the extra room is a temporary end hold, exactly what is
 * missing, so the browser does not clamp the scroll and pull the view down (QA P3 on 16f367ec).
 */
export function anchorScroll(s: ScrollBox, delta: number) {
  const want = Math.max(0, s.scrollTop + delta), max = s.scrollHeight - s.hold - s.clientHeight;
  return { scrollTop: want, hold: Math.max(0, Math.ceil(want - max)) };
}
/** The end hold still needed: it only ever covers space below the visible bottom, so it shrinks as the list scrolls up. */
export function heldRoom(s: ScrollBox) {
  return Math.max(0, Math.ceil(s.scrollTop + s.clientHeight - (s.scrollHeight - s.hold)));
}
