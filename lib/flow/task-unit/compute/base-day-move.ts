// 기준 날 옮기기 (폴더 시안 FOLDER-FINITE-v1 2절 '날짜 바꾸기', 결정 4; design planning BASEDATE-MERGE-v1.md 3-1).
// When a folder's 기준 날 moves by N days, its open one-time tasks with a day move by the same N days, in the same command as
// the 기준 날 (one 되돌리기 puts all of it back). One rule for a folder I made and a received one: in a received folder the
// tasks I added move too (v1.4 moved only the linked ones). The linked ones (own_values.base) are left to the store's link
// rule, which moves them by their own gap. Never moved: done or skipped tasks, repeats, 일정 줄, other 기준 날, a period row
// (week · month · year keeps its period), a row from a repeat (repeat_from). A task that would land before today lands on
// today. A 마감 of its own moves by the same N days, never before the task's new day.
// No server change: these are ordinary task.move / task.set due ops (the SQL already takes a command touching an 이정표
// whole, 20261204100000; the series ops for the 기준 날 itself are the screen's, as before).
import { addDays, daysBetween, isTuDate } from './dates';
import { isEventStored, isBaseDay } from '../model/event-read';
import { readBase, readDueBase } from '../model/task-base';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';

/**
 * Screen switch: on with the 기준 날 sheet of the folder mockup (its [할 일은 그대로 두기] switch and the '열린 할 일 N개도
 * N일 뒤로 옮겨요' line). Off: a 기준 날 move moves the linked tasks only, as today.
 */
export const BASEDAY_MOVES_OPEN: boolean = false;

export type BaseDayShift = { task: TuTask; from: string; to: string; dueFrom: string | null; dueTo: string | null };

/** The folder a row belongs to: its own, or (a 하위 줄) the top row's above it. */
function folderOf(t: TuTask, byId: ReadonlyMap<string, TuTask>): string | null {
  let top = t;
  for (let n = 0; top.parent_id && n < 64; n++) { const up = byId.get(top.parent_id); if (!up) break; top = up; }
  return top.folder_id ?? null;
}

/**
 * The open tasks that move with a 기준 날 going from `from` to `to` (both days; nothing when either is missing or they are
 * the same day). `tasks`: the account's live rows (any order).
 */
export function baseDayShifts(tasks: readonly TuTask[], baseDayId: string, from: string | null, to: string | null, today: string): BaseDayShift[] {
  if (!from || !to || !isTuDate(from) || !isTuDate(to) || from === to) return [];
  const byId = new Map(tasks.map(t => [t.id, t]));
  const base = byId.get(baseDayId);
  if (!base || !isBaseDay(base)) return [];
  const folder = folderOf(base, byId);
  if (!folder) return [];
  const n = daysBetween(from, to);
  const out: BaseDayShift[] = [];
  for (const t of tasks) {
    if (t.id === baseDayId || t.deleted_at || t.status !== 'open' || isBaseDay(t) || isEventStored(t) || t.repeat_from) continue;
    if (t.do_unit !== 'day' || !t.do_date || !isTuDate(t.do_date) || readBase(t.own_values)) continue;
    if (folderOf(t, byId) !== folder) continue;
    let day = addDays(t.do_date, n);
    if (day < today) day = today;
    const own = t.due_date && !readDueBase(t.own_values) ? t.due_date : null;
    let due = own ? addDays(own, n) : null;
    if (due && due < day) due = day;
    out.push({ task: t, from: t.do_date, to: day, dueFrom: own, dueTo: due });
  }
  return out;
}

/** The ops for those moves (after the 기준 날's own ops, in the same command). */
export function baseDayShiftOps(shifts: readonly BaseDayShift[], today: string, head: () => { opId: string; at: number }): TuOp[] {
  const ops: TuOp[] = [];
  for (const s of shifts) {
    if (s.to !== s.from) ops.push({ kind: 'task.move', id: s.task.id, ...head(), base: s.task.seq, today,
      to: { do_unit: 'day', do_date: s.to, do_time: s.task.do_time }, sort_key: s.task.sort_key } as TuOp);
    if (s.dueFrom && s.dueTo && s.dueTo !== s.dueFrom)
      ops.push({ kind: 'task.set', id: s.task.id, ...head(), base: s.task.seq, group: 'due', value: { due_date: s.dueTo } } as TuOp);
  }
  return ops;
}
