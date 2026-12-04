// A subtask's own date or the task above it (자세히·옮기기 v1 5절) and Rule A shared helpers. Kept apart from subtask-date.ts
// so first-load callers (commands, DayBlock, today-window, overdue, workspace) do not carry the lazy timetable/picker helpers (G-02).
import { newOpId } from '../model/ids';
import type { TuMoveOp } from '../model/ops';
import type { TuTask, TuWhen } from '../model/types';
import { addDays, startOfWeek } from './dates';

type Placed = Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date'> & { do_time?: string | null };

/** A subtask that follows the task above it (the default). */
export function followsParent(row: Placed): boolean {
  return !!row.parent_id && row.do_unit === 'none';
}
/** A subtask with a date of its own ('따로 정한 날짜'). */
export function ownDated(row: Placed): boolean {
  return !!row.parent_id && row.do_unit !== 'none' && !!row.do_date;
}
type When = Pick<TuTask, 'do_unit' | 'do_date' | 'do_time'>;
/**
 * 12/4 rule A (research/SUBTASK-RULE-A): the date a task keeps when it becomes a 하위 할 일 under `parent` — its own day and
 * time, unless it has none or is on the parent's day with no other time; then it follows the parent (null).
 */
export function keptUnder(row: When, parent: When): TuWhen | null {
  if (row.do_unit === 'none' || !row.do_date) return null;
  // A picked '09:00' is the stored '09:00:00'.
  if (row.do_unit === parent.do_unit && row.do_date === parent.do_date && (row.do_time === null || row.do_time.slice(0, 5) === parent.do_time?.slice(0, 5))) return null;
  return { do_unit: row.do_unit, do_date: row.do_date, do_time: row.do_time };
}
/** Rule A (12/4): unified subtask parent tag everywhere — '↳ 이사 준비'. */
export function subtaskTail(parentTitle: string): string {
  return '↳ ' + (parentTitle.trim() || '제목 없음');
}
/** Rule A (12/4): parent row meta when own-dated subtasks on other days are folded out — '하위 0/3 · 다른 날 2' (or '다른 날 N'). */
export function otherDaySubtasksLabel(subtaskCount?: { done: number; total: number } | null, otherDay?: number): string | null {
  if (!otherDay || otherDay <= 0) return null;
  if (subtaskCount && subtaskCount.total > 0) return `하위 ${subtaskCount.done}/${subtaskCount.total} · 다른 날 ${otherDay}`;
  return `다른 날 ${otherDay}`;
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

/** Returns the live immediate parent and topmost root of a subtask, or null if any ancestor is missing, deleted or cyclic. */
export function liveParentAndRoot<T extends Live>(byId: ReadonlyMap<string, T>, row: T): { parent: T; root: T } | null {
  if (!row.parent_id) return null;
  const parent = byId.get(row.parent_id);
  if (!parent || parent.deleted_at) return null;
  const seen = new Set<string>([row.id]);
  let cur: T | undefined = parent;
  while (cur && cur.parent_id) {
    if (seen.has(cur.id)) return null;
    seen.add(cur.id);
    cur = byId.get(cur.parent_id);
    if (!cur || cur.deleted_at) return null;
  }
  return cur ? { parent, root: cur } : null;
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
    const anc = liveParentAndRoot(byId, task);
    if (!anc) continue;
    out.push({ task, parent: anc.parent, root: anc.root });
  }
  cache.set(tasks, out);
  return out;
}

/**
 * D3: a subtask row under its task, when the subtask has its own date: on today's list the words of today ('오늘 14:00',
 * '내일 09:00'), elsewhere the date itself ('12/4 14:00', mockup today2-v3 s3next) so a task moved away still says where its
 * subtask stayed. Null when it follows the task above.
 */
export function subRowWhenLabel(task: Placed, today: string, onToday: boolean): string | null {
  if (!task.parent_id || !ownDated(task) || !task.do_date) return null;
  const time = task.do_time ? ' ' + task.do_time.slice(0, 5) : '';
  const slash = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
  if (task.do_unit === 'day') {
    if (onToday && task.do_date === today) return '오늘' + time;
    if (onToday && task.do_date === addDays(today, 1)) return '내일' + time;
    return slash(task.do_date) + time;
  }
  if (task.do_unit === 'week') {
    const week = startOfWeek(today);
    if (onToday && task.do_date === week) return '이번 주';
    if (onToday && task.do_date === addDays(week, 7)) return '다음 주';
    return slash(task.do_date) + ' 주';
  }
  if (task.do_unit === 'month') return Number(task.do_date.slice(5, 7)) + '월';
  if (task.do_unit === 'year') return task.do_date.slice(0, 4) + '년';
  return null;
}
