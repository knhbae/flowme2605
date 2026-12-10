// 12/10 next18 FIX 2 (Codex): a finger on a repeat's title 5px from its left edge finished the round. Chromium's touch
// adjustment moves a tap near a small button onto it (the click and its mouse events), while pointerdown stays on the
// element under the finger. So a check mark acts only on a press that began on it: a pointer click whose pointerdown was
// on the mark itself, or a keyboard / assistive click (detail 0). Anything else did not mean the check: nothing happens.
const PRESS_MS = 1500;
const pressedAt = new WeakMap<object, number>();
type PressEvent = { currentTarget: object; timeStamp: number };

/** The mark's onPointerDown: a press began on it. */
export function ownPressDown(e: PressEvent): void {
  pressedAt.set(e.currentTarget, e.timeStamp);
}
/** The mark's onClick asks first: true for a click it may act on. */
export function ownPress(e: PressEvent & { detail: number }): boolean {
  if (e.detail === 0) return true;
  const at = pressedAt.get(e.currentTarget);
  pressedAt.delete(e.currentTarget);
  return at !== undefined && e.timeStamp >= at && e.timeStamp - at < PRESS_MS;
}
