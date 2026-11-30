// 옮기기 v2 (11/27 07:4x 사용자 "추천대로 해주고", mockup style-mockup/move-v2-v1.html): the small decisions the list's
// gestures make — when a press lifts a line and which lines a drag or a Shift/Ctrl click takes.
// Existing commands only (transferTasks · batchTasks · organize v1); no new operation, server or queue change.
// On the first load (gestures, TaskActions), so only tiny pure helpers with no imports live here; the drop words, the
// 고르기 bar and folder drops live in move-v2-select.ts and the drag's look in move-v2-drag.ts, with the preview parts.

/** 폰: a press held this long (still) lifts the line (사용자 11/27: 0.45초). */
export const LONG_PRESS_MS = 450;
/** A finger that moves this far before the lift is scrolling, not dragging. */
export const PRESS_SLOP_PX = 8;
/** The short buzz when a drag starts. */
export const LIFT_VIBRATE_MS = 15;

export type PressOutcome = 'wait' | 'scroll' | 'lift';
/** A press that has not lifted yet: moved 8px → scroll; held 450 ms in place → lift; else keep waiting. */
export function pressOutcome(elapsed: number, dx: number, dy: number): PressOutcome {
  if (Math.hypot(dx, dy) >= PRESS_SLOP_PX) return 'scroll';
  return elapsed >= LONG_PRESS_MS ? 'lift' : 'wait';
}
/**
 * Whether a long press may lift a line. Never while its title is being written (the press selects text there) or while
 * a Korean syllable is being composed anywhere, never on the blank write line, a read-only tab or under an open sheet.
 */
export function canLiftLine(s: { editing: boolean; composing: boolean; blank: boolean; readOnly: boolean; modal: boolean }): boolean {
  return !s.editing && !s.composing && !s.blank && !s.readOnly && !s.modal;
}

/** The lines a drag takes: every chosen line when the dragged one is chosen (list order), else just that one. */
export function dragIds(id: string, selected: ReadonlySet<string>, order: readonly string[] = []): string[] {
  if (!selected.has(id) || selected.size < 2) return [id];
  const inOrder = order.filter(x => selected.has(x));
  for (const x of selected) if (!inOrder.includes(x)) inOrder.push(x);
  return inOrder;
}

/** PC: Shift adds the range from the last clicked line; Ctrl (Cmd) adds or removes one line and moves the anchor. */
export function pickWithModifiers(selected: ReadonlySet<string>, anchor: string | null, order: readonly string[], id: string,
  mod: { shift: boolean; toggle: boolean }): { selected: Set<string>; anchor: string } {
  const next = new Set(selected);
  if (mod.shift && anchor && order.includes(anchor) && order.includes(id)) {
    const a = order.indexOf(anchor), b = order.indexOf(id);
    for (const x of order.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x);
    return { selected: next, anchor };
  }
  if (!next.delete(id)) next.add(id);
  return { selected: next, anchor: id };
}
