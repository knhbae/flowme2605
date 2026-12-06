// [했음 N회] on the 놓친 반복 sheet (today screen) and on the 기록 tab's fix line. Kept apart from repeat-history.ts so the
// today screen does not pull the calendar and stats into the first load (Codex next7 r2). Type-only import: no code.
import type { TuGoal } from '../model/goal';

/** [끝낸 일 3회] with a goal (진행률: [끝낸 일]), [끝낸 일] without. */
export function doneButtonText(goal: TuGoal | null | undefined): string {
  return goal && goal.unit !== '%' ? '끝낸 일 ' + String(Math.round(goal.target * 10) / 10) + goal.unit : '끝낸 일';
}
