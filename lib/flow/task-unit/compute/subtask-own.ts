// A subtask's own date or the task above it (자세히·옮기기 v1 5절), the two tests only. Kept apart from subtask-date.ts so the
// first-load move commands (actions/commands.ts) do not carry the subtask-date screens' helpers (G-02, Codex combined r4).
import type { TuTask } from '../model/types';

type Placed = Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>;

/** A subtask that follows the task above it (the default). */
export function followsParent(row: Placed): boolean {
  return !!row.parent_id && row.do_unit === 'none';
}
/** A subtask with a date of its own ('따로 정한 날짜'). */
export function ownDated(row: Placed): boolean {
  return !!row.parent_id && row.do_unit !== 'none' && !!row.do_date;
}
