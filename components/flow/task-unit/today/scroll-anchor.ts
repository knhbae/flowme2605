/** Preserve the same visible point when earlier days are inserted above the viewport. */
export function preserveAnchor(view: HTMLElement, change: () => void) {
  const top = view.getBoundingClientRect().top;
  const day = Array.from(view.querySelectorAll<HTMLElement>('[data-tu-day]')).find(el => el.getBoundingClientRect().bottom > top);
  const before = day?.getBoundingClientRect().top;
  change();
  if (day && before !== undefined) view.scrollTop += day.getBoundingClientRect().top - before;
}
export function scrollToDay(view: HTMLElement, day: string) {
  const target = view.querySelector<HTMLElement>('[data-tu-day="' + day + '"]');
  if (target) view.scrollTop += target.getBoundingClientRect().top - view.getBoundingClientRect().top;
}
