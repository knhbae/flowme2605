// today2 D2: which open top-level task lives in 폴더 탭 '날짜 없는 일' (and the root a search hit belongs to). Kept apart
// from undated.ts so the first-load search routing (TuToday go) does not carry the '날짜 없는 일' screen's grouping and copy
// (G-02, today2 r1); undated.ts re-exports both.
import { isOpenOngoing } from '../model/ongoing-read';
import type { TuTask } from '../model/types';

/** Open top-level undated task that belongs in '날짜 없는 일' (excludes 하는 중, which lives in Today's 하는 중). */
export function isOpenUndatedRoot(task: Pick<TuTask, 'deleted_at' | 'parent_id' | 'status' | 'do_unit' | 'do_date' | 'ext'>): boolean {
  return task.deleted_at === null && task.parent_id === null && task.status === 'open'
    && task.do_unit === 'none' && task.do_date === null && !isOpenOngoing(task);
}

/** Resolves a task or subtask ID to its root task ID when that root lives in '날짜 없는 일'; otherwise null. */
export function undatedRootTaskId(tasks: readonly TuTask[], taskId: string): string | null {
  const byId = new Map(tasks.map(row => [row.id, row]));
  let cur = byId.get(taskId);
  const seen = new Set<string>();
  while (cur?.parent_id && !cur.deleted_at && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parent_id);
  }
  if (!cur || !isOpenUndatedRoot(cur)) return null;
  return cur.id;
}
