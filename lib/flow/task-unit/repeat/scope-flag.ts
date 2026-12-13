/**
 * next49: Repeat time-sheet '이번만 / 이번부터' scope switcher.
 * Default OFF until server RPCs (tu_repeat_split_scope_v1 / tu_repeat_split_scope_undo_v1)
 * and route wiring are deployed and verified.
 * When OFF, the repeat time sheet keeps today's single-occurrence behavior identically.
 */
export const REPEAT_SCOPE: boolean = process.env.NEXT_PUBLIC_REPEAT_SCOPE === 'on';

export function isRepeatScopeEnabled(override?: boolean): boolean {
  return override ?? REPEAT_SCOPE;
}
