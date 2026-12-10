// 기준 날 옮기기 (폴더 시안 FOLDER-FINITE-v1 2절 '날짜 바꾸기', 결정 4; design planning BASEDATE-MERGE-v1.md 3-1).
// When a folder's 기준 날 moves by N days, its open one-time tasks with a day move by the same N days, in the same command as
// the 기준 날 (one 되돌리기 puts all of it back). One rule for a folder I made and a received one: in a received folder the
// tasks I added move too (v1.4 moved only the linked ones). Never moved: done or skipped tasks, repeats, 일정 줄, other 기준 날,
// a period row (week · month · year keeps its period), a row from a repeat (repeat_from). A task that would land before today
// lands on today. A 마감 of its own moves by the same N days, never before the task's new day.
// The linked ones (own_values.base / due_base on this 기준 날) follow the same conditions (Codex 14143f4d P2-4), not the
// store's link rule alone: this command moves a linked task itself to its counted day (the rule then keeps the link; landing
// on today instead drops it in the same command, as any hand move does); a linked 일정 or row from a repeat stays and stops counting (link
// dropped); with [할 일은 그대로 두기] every linked task stays and stops counting. A linked week/month row is left to the link
// rule (it keeps its period, as v1.4).
// No server change: these are ordinary task.move / task.set due ops (the SQL already takes a command touching an 이정표
// whole, 20261204100000; the series ops for the 기준 날 itself are the screen's, as before).
import { addDays, daysBetween, isTuDate } from './dates';
import { isEventStored, isBaseDay } from '../model/event-read';
import { applyGap, readBase, readDueBase } from '../model/task-base';
import { ownWithout } from './linked-dates';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';

/**
 * 끝이 있는 폴더 v1.2 (12/10 사용자 확정 A′, ROLES-v1): a 기준 날 move moves only the tasks set to it (the link rule) — this
 * switch stays off. The folder-wide move below is kept for [할 일은 그대로 두기] and history, not offered.
 * Screen switch: on with the 기준 날 sheet of the folder mockup (its [할 일은 그대로 두기] switch and the '열린 할 일 N개도
 * N일 뒤로 옮겨요' line). Off: a 기준 날 move moves the linked tasks only, as today.
 */
export const BASEDAY_MOVES_OPEN: boolean = false;

export type BaseDayShift = { task: TuTask; from: string; to: string; dueFrom: string | null; dueTo: string | null };
/** A linked task that stays where it is and stops counting from the 기준 날. */
export type BaseDayUnlink = { task: TuTask; drop: ('base' | 'due_base')[] };
export type BaseDayPlan = { shifts: BaseDayShift[]; unlinks: BaseDayUnlink[] };

/** The folder a row belongs to: its own, or (a 하위 줄) the top row's above it. */
function folderOf(t: TuTask, byId: ReadonlyMap<string, TuTask>): string | null {
  let top = t;
  for (let n = 0; top.parent_id && n < 64; n++) { const up = byId.get(top.parent_id); if (!up) break; top = up; }
  return top.folder_id ?? null;
}

/**
 * What a 기준 날 going from `from` to `to` does to the folder's open tasks (both days; nothing when either is missing or
 * they are the same day). `tasks`: the account's live rows (any order). keepTasks: [할 일은 그대로 두기].
 */
export function baseDayPlan(tasks: readonly TuTask[], baseDayId: string, from: string | null, to: string | null, today: string,
  keepTasks = false): BaseDayPlan {
  const plan: BaseDayPlan = { shifts: [], unlinks: [] };
  if (!from || !to || !isTuDate(from) || !isTuDate(to) || from === to) return plan;
  const byId = new Map(tasks.map(t => [t.id, t]));
  const base = byId.get(baseDayId);
  if (!base || !isBaseDay(base)) return plan;
  const folder = folderOf(base, byId);
  if (!folder) return plan;
  const n = daysBetween(from, to);
  for (const t of tasks) {
    if (t.id === baseDayId || t.deleted_at || t.status !== 'open' || folderOf(t, byId) !== folder) continue;
    const link = readBase(t.own_values), dueLink = readDueBase(t.own_values);
    const here = link?.id === baseDayId, dueHere = dueLink?.id === baseDayId;
    if (keepTasks) {
      if (here || dueHere) plan.unlinks.push({ task: t, drop: [...(here ? ['base' as const] : []), ...(dueHere ? ['due_base' as const] : [])] });
      continue;
    }
    if (isBaseDay(t) || isEventStored(t) || t.repeat_from) {
      if (here) plan.unlinks.push({ task: t, drop: ['base'] });
      continue;
    }
    if (t.do_unit !== 'day' || !t.do_date || !isTuDate(t.do_date) || (link && !here)) continue;
    let day = (here ? applyGap(to, link!.gap) : null) ?? addDays(t.do_date, n);
    if (day < today) {
      day = today;
      // Landing on today, not on its counted day: the link goes in this command, so the link rule cannot count it back into
      // the past — also when today is already its day and no move is written (Codex e5e05c7d P2-4).
      if (here) plan.unlinks.push({ task: t, drop: ['base'] });
    }
    const own = t.due_date && !dueLink ? t.due_date : null;
    let due = own ? addDays(own, n) : null;
    if (due && due < day) due = day;
    plan.shifts.push({ task: t, from: t.do_date, to: day, dueFrom: own, dueTo: due });
  }
  return plan;
}
/** The open tasks that move (baseDayPlan without [할 일은 그대로 두기]). */
export function baseDayShifts(tasks: readonly TuTask[], baseDayId: string, from: string | null, to: string | null, today: string): BaseDayShift[] {
  return baseDayPlan(tasks, baseDayId, from, to, today).shifts;
}

/** The ops for a plan (after the 기준 날's own ops, in the same command): links dropped first, then the moves. */
export function baseDayPlanOps(plan: BaseDayPlan, today: string, head: () => { opId: string; at: number }): TuOp[] {
  const ops: TuOp[] = plan.unlinks.map(u => ({ kind: 'task.set', id: u.task.id, ...head(), base: u.task.seq, group: 'extra',
    value: { own_values: ownWithout(u.task.own_values, u.drop) } } as TuOp));
  return [...ops, ...baseDayShiftOps(plan.shifts, today, head)];
}
/** The ops for those moves. */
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
