// 자세히·옮기기 v1 (묶음 5, 12/1 밤) 5절: a subtask's date. By default it follows the task above it ('위를 따라요'); only 자세히
// sets it apart ('따로 정하기') or puts it back ('위를 따르기'). No new field: a subtask follows when its own placement is the
// inherited one (do_unit 'none', no date, no time: actions/placement.ts inheritedPlacement, what every new subtask gets), and
// has its own date otherwise. Moving the task above (transferTasks) never moves its subtasks, so an own date stays put.
// A subtask with its own date also shows on that day's list and timetable: its own name with a small '하위 · 위 제목'
// (오늘 화면 정리 2 — D3; was '위 제목 › 하위 제목'). Pure, no UI.
import { newOpId } from '../model/ids';
import type { TuMoveOp } from '../model/ops';
import type { TuTask, TuWhen } from '../model/types';
import { addDays, startOfWeek } from './dates';
import { compareOrder } from '../model/sort-key';

import { followsParent, ownDated } from './subtask-own';
export { followsParent, ownDated } from './subtask-own';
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
/** 오늘 화면 정리 2 — D5: the notice after a subtask got its own day (and time) — "'관리실에 전화하기' 오늘 14:00에 놓았어요". */
export function ownTimeText(title: string, day: string, time: string | null, today: string): string {
  const d = day === today ? '오늘' : day === addDays(today, 1) ? '내일' : Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8, 10)) + '일';
  const t = title.trim() || '제목 없음';
  return time ? `'${t}' ${d} ${time.slice(0, 5)}에 놓았어요` : `'${t}' ${d}로 정했어요`;
}
/** Its second line: only this subtask moved; the task above stays. */
export const OWN_TIME_SUB = '이 하위만 따로 정했어요';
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
 * The subtasks that show on one day block (unit + date) as their own rows: own-dated there, while the root is somewhere
 * else (on the root's own block they already show under it). 오늘 화면 정리 2 — D3: also not when the root is shown on
 * this block anyway (`shownRoots`: a period task placed on today, a due-only row, a 하는 중 under today), so a subtask of
 * the same day shows once, under the task above it.
 */
export function ownDatedOn(tasks: readonly TuTask[], unit: TuWhen['do_unit'], date: string | null, shownRoots?: ReadonlySet<string>): OwnDatedSub[] {
  if (!date || unit === 'none') return [];
  return ownDatedSubtasks(tasks).filter(s => s.task.do_unit === unit && s.task.do_date === date &&
    !(s.root.do_unit === unit && s.root.do_date === date) && !shownRoots?.has(s.root.id));
}
/** 오늘 화면 정리 2 — D3 (규칙 나): the small line under a subtask's own name on the timetable and its own row: '하위 · 이사 준비'. */
export function subtaskTail(parentTitle: string): string {
  return '하위 · ' + (parentTitle.trim() || '제목 없음');
}
/**
 * The timetable's part (phone timetableDay / PC time grid): own-dated subtasks with a time on that day, as blocks in the
 * root's folder titled with the subtask's own name first and a small '하위 · 위 할 일' (`subLabel`; D3, was '위 › 하위' so a
 * narrow block shows the subtask's name). They are task blocks like any other (a drag is a task.move on the subtask).
 */
export function ownDatedTimedOn(tasks: readonly TuTask[], day: string): { task: TuTask; title: string; subLabel: string; folderId: string | null }[] {
  return ownDatedSubtasks(tasks)
    .filter(s => s.task.do_unit === 'day' && s.task.do_date === day && !!s.task.do_time)
    .map(s => ({ task: s.task, title: s.task.title.trim() || '제목 없음', subLabel: subtaskTail(s.parent.title), folderId: s.root.folder_id }));
}
/**
 * 오늘 화면 정리 2 — D5 (규칙 3): the subtasks an empty timetable cell on `day` may take — open ones that follow a task of
 * that day (through any following levels) and ones with their own date there but no time yet — with their '하위 · 위' line.
 * Timed ones are blocks already; a task above that is done, skipped or gone leaves its subtasks out.
 */
export function subCandidatesOn(tasks: readonly TuTask[], day: string): { task: TuTask; subLabel: string }[] {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const out: { task: TuTask; subLabel: string }[] = [];
  for (const t of tasks) {
    if (!t.parent_id || t.deleted_at || t.status !== 'open') continue;
    const parent = byId.get(t.parent_id);
    if (!parent || parent.deleted_at || parent.status !== 'open') continue;
    if (ownDated(t)) {
      if (t.do_unit === 'day' && t.do_date === day && !t.do_time) out.push({ task: t, subLabel: subtaskTail(parent.title) });
      continue;
    }
    if (!followsParent(t)) continue;
    let holder: TuTask | undefined = parent;
    const seen = new Set<string>();
    while (holder && followsParent(holder) && !seen.has(holder.id)) { seen.add(holder.id); holder = holder.parent_id ? byId.get(holder.parent_id) : undefined; }
    if (holder && !holder.deleted_at && holder.status === 'open' && holder.do_unit === 'day' && holder.do_date === day)
      out.push({ task: t, subLabel: subtaskTail(parent.title) });
  }
  return out.sort((a, b) => compareOrder(a.task, b.task));
}
/** D5: where a subtask shows — its own place, else that of the nearest task above with one (through following levels). */
export function subPlaceOf(task: Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>, getTask: (id: string) => TuTask | undefined):
  Pick<TuTask, 'do_unit' | 'do_date' | 'do_time'> | null {
  if (ownDated(task)) return task;
  const seen = new Set<string>();
  let at = task.parent_id ? getTask(task.parent_id) : undefined;
  while (at && followsParent(at) && !seen.has(at.id)) { seen.add(at.id); at = at.parent_id ? getTask(at.parent_id) : undefined; }
  return at && at.do_unit !== 'none' && at.do_date ? { do_unit: at.do_unit, do_date: at.do_date, do_time: null } : null;
}
/** D5 (mockup s3menu '하위 할 일 · 이사 준비 · 오늘'): the words of subPlaceOf, as subRowWhenLabel says them on today's list. */
export function subWhenWords(task: Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>, getTask: (id: string) => TuTask | undefined, today: string): string | null {
  const at = subPlaceOf(task, getTask);
  return at && task.parent_id ? subRowWhenLabel({ parent_id: task.parent_id, ...at }, today, true) : null;
}
/**
 * D3: a subtask row under its task, when the subtask has its own date: on today's list the words of today ('오늘 14:00',
 * '내일 09:00'), elsewhere the date itself ('12/4 14:00', mockup today2-v3 s3next) so a task moved away still says where its
 * subtask stayed. Null when it follows the task above.
 */
export function subRowWhenLabel(task: Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>, today: string, onToday: boolean): string | null {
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
