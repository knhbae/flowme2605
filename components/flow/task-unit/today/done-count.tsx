/** The check circle's moment: a tap on a line's 끝냄 marks the button for 0.45s so CSS can fill and pop it. */
export function markDonePop(target: EventTarget | null): void {
  const el = target instanceof Element ? target.closest<HTMLElement>('button[data-tu-check][aria-pressed="false"]') : null;
  if (!el) return;
  el.setAttribute('data-v4-pop', '');
  setTimeout(() => el.removeAttribute('data-v4-pop'), 450);
}
