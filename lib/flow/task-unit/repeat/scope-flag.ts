import type { FirstCut } from '../flow/first-cut';

/** The build switch alone never grants access. A missing or stale account response defaults to OFF. */
export const REPEAT_SCOPE: boolean = process.env.NEXT_PUBLIC_REPEAT_SCOPE === 'on';

export function isRepeatScopeEnabled(cut: FirstCut, enabled = REPEAT_SCOPE): boolean {
  return enabled && cut.creator && cut.repeatScope === true;
}
