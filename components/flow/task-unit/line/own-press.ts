// 12/10 next18 FIX 2 (Codex): a finger on a repeat's title, 5px in from its left edge and 4px down, finished the round.
// Chromium's touch adjustment sends the whole tap to the 44px 끝냄 circle beside it: pointerdown and pointerup arrive on the
// circle but keep the finger's real position (inside the title); only the click is moved into the circle. (abcc3fea
// checked only that the press began on the circle, which this tap also passes: Codex FIX 1.) So a check mark acts only
// on a press whose finger point is inside the mark's own box, or on a keyboard / assistive click (detail 0). A press that
// landed on the title instead puts the cursor in the title, as a tap on the title does; any other press does nothing.
const PRESS_MS = 1500;
type Press = { at: number; inside: boolean; x: number; y: number };
const pressed = new WeakMap<object, Press>();
type Box = { getBoundingClientRect(): { left: number; right: number; top: number; bottom: number } };
type PressEvent = { currentTarget: object; timeStamp: number; clientX?: number; clientY?: number };

/** The finger (or mouse) point lies inside the mark's own box. */
export function insideBox(target: object, x: number, y: number): boolean {
  const box = (target as Partial<Box>).getBoundingClientRect?.();
  if (!box) return true;
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/** The mark's onPointerDown: a press began, at the finger's real point. */
export function ownPressDown(e: PressEvent): void {
  const x = e.clientX ?? NaN, y = e.clientY ?? NaN;
  const known = Number.isFinite(x) && Number.isFinite(y);
  pressed.set(e.currentTarget, { at: e.timeStamp, x, y, inside: known ? insideBox(e.currentTarget, x, y) : true });
}

/** The mark's onClick asks first: true for a click it may act on. */
export function ownPress(e: PressEvent & { detail: number }): boolean {
  if (e.detail === 0) return true;
  const press = pressed.get(e.currentTarget);
  pressed.delete(e.currentTarget);
  if (!press || e.timeStamp < press.at || e.timeStamp - press.at >= PRESS_MS) return false;
  if (press.inside) return true;
  // The finger was on something else (the title): give that the tap it meant.
  const doc = (globalThis as { document?: { elementFromPoint?(x: number, y: number): unknown } }).document;
  const hit = doc?.elementFromPoint?.(press.x, press.y) as { tagName?: string; readOnly?: boolean; focus?(): void } | null | undefined;
  if (hit && hit !== e.currentTarget && (hit.tagName === 'TEXTAREA' || hit.tagName === 'INPUT') && !hit.readOnly) hit.focus?.();
  return false;
}
