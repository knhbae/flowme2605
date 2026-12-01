// 자세히·옮기기 v1 (묶음 5, 12/1 밤) 5절: a subtask's date. By default it follows the task above it ('위를 따라요'); only 자세히
// sets it apart ('따로 정하기') or puts it back ('위를 따르기'). No new field: a subtask follows when its own placement is the
// inherited one (do_unit 'none', no date, no time: actions/placement.ts inheritedPlacement, what every new subtask gets), and
// has its own date otherwise. Moving the task above (transferTasks) never moves its subtasks, so an own date stays put.
// A subtask with its own date also shows on that day's list and timetable as '위 제목 › 하위 제목'. Pure, no UI.
import { newOpId } from '../model/ids';
import type { TuMoveOp } from '../model/ops';
import type { TuTask, TuWhen } from '../model/types';

type Placed = Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>;

/** A subtask that follows the task above it (the default). */
export function followsParent(row: Placed): boolean {
  return !!row.parent_id && row.do_unit === 'none';
}
/** A subtask with a date of its own ('따로 정한 날짜'). */
export function ownDated(row: Placed): boolean {
  return !!row.parent_id && row.do_unit !== 'none' && !!row.do_date;
}
/** '보고서 초안 › 1단계 범위 적기'. */
export function subtaskTitle(parentTitle: string, title: string): string {
  return (parentTitle.trim() || '제목 없음') + ' › ' + (title.trim() || '제목 없음');
}

const FOLLOW: TuWhen = { do_unit: 'none', do_date: null, do_time: null };
/** '따로 정하기': the subtask gets its own day (and time); its order under the task above stays. */
export function ownDateOp(row: Pick<TuTask, 'id' | 'seq' | 'sort_key'>, to: TuWhen, today: string, at = Date.now()): TuMoveOp {
  if (to.do_unit === 'none' || !to.do_date) throw new RangeError('날짜를 골라 주세요.');
  return { kind: 'task.move', id: row.id, opId: newOpId(), at, base: row.seq, today,
    to: { do_unit: to.do_unit, do_date: to.do_date, do_time: to.do_unit === 'day' ? to.do_time : null }, sort_key: row.sort_key };
}
/** '위를 따르기': back to the inherited placement. */
export function followParentOp(row: Pick<TuTask, 'id' | 'seq' | 'sort_key'>, today: string, at = Date.now()): TuMoveOp {
  return { kind: 'task.move', id: row.id, opId: newOpId(), at, base: row.seq, today, to: { ...FOLLOW }, sort_key: row.sort_key };
}

export type OwnDatedSub = { task: TuTask; parent: TuTask; root: TuTask };
type Live = Pick<TuTask, 'id' | 'parent_id' | 'deleted_at'>;

function rootOf<T extends Live>(byId: ReadonlyMap<string, T>, row: T): T | null {
  const seen = new Set<string>();
  let cur: T | undefined = row;
  while (cur && cur.parent_id) {
    if (seen.has(cur.id)) return null;
    seen.add(cur.id);
    cur = byId.get(cur.parent_id);
    if (!cur || cur.deleted_at) return null;
  }
  return cur ?? null;
}

const cache = new WeakMap<readonly TuTask[], OwnDatedSub[]>();
/** Every live subtask with its own date (its parent and root alive), once per task snapshot. Skipped ones are left out. */
export function ownDatedSubtasks(tasks: readonly TuTask[]): OwnDatedSub[] {
  const hit = cache.get(tasks);
  if (hit) return hit;
  const byId = new Map(tasks.map(t => [t.id, t]));
  const out: OwnDatedSub[] = [];
  for (const task of tasks) {
    if (task.deleted_at || task.status === 'skipped' || !ownDated(task)) continue;
    const parent = byId.get(task.parent_id!);
    const root = rootOf(byId, task);
    if (!parent || parent.deleted_at || !root) continue;
    out.push({ task, parent, root });
  }
  cache.set(tasks, out);
  return out;
}
/**
 * The subtasks that show on one day block (unit + date) as '위 › 하위': own-dated there, while the root is somewhere else
 * (on the root's own block they already show under it).
 */
export function ownDatedOn(tasks: readonly TuTask[], unit: TuWhen['do_unit'], date: string | null): OwnDatedSub[] {
  if (!date || unit === 'none') return [];
  return ownDatedSubtasks(tasks).filter(s => s.task.do_unit === unit && s.task.do_date === date &&
    !(s.root.do_unit === unit && s.root.do_date === date));
}
/**
 * The timetable's part (phone timetableDay / PC time grid): own-dated subtasks with a time on that day, as blocks titled
 * '위 › 하위' in the root's folder. They are task blocks like any other (a drag is a task.move on the subtask, keeping its own date).
 */
export function ownDatedTimedOn(tasks: readonly TuTask[], day: string): { task: TuTask; title: string; folderId: string | null }[] {
  return ownDatedSubtasks(tasks)
    .filter(s => s.task.do_unit === 'day' && s.task.do_date === day && !!s.task.do_time)
    .map(s => ({ task: s.task, title: subtaskTitle(s.parent.title, s.task.title), folderId: s.root.folder_id }));
}
