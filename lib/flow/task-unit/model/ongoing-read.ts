// '하는 중' 1단계: the read side of tu_tasks_v1.ext.ongoing, small enough for the initial TU path (G-02). It holds no
// command code; the command (decide, builders, send gate) is model/ongoing.ts, loaded only from the preview UI's lazy
// chunk, the store's dynamic import (switch on) and the server.
import { addDays, isTuDate, periodEnd } from '../compute/dates';
import { goalPercent } from './goal';
import { readRecordValuesFromExt } from './record-extra';
import { readGoal } from './task-extra';
import type { TuDecision } from './conflict';
import type { TuOngoingOp, TuRecordOp } from './ops';
import type { RecordNote } from './stage3';
import type { TuDayRecord, TuJsonObject, TuTask, TuWhen } from './types';

/**
 * Two-step deploy gate (like PROGRESS_NOTES_WRITE / REPEAT_EXTRAS_WRITE):
 * - false (step A): rows that already carry ext.ongoing are read and shown as 하는 중, but no new entry is
 *   offered and the command is never sent (a queued one waits in the outbox).
 * - true (step B, this build; DB migration 20261130120000 applied 11/30): 하는 중으로 · 잠시 멈춤 · 다시 시작 ·
 *   일반 할 일로 are offered and sent.
 */
export const ONGOING_WRITE: boolean = true;

export type TuOngoingMode = 'active' | 'paused';
/** ext.ongoing. started_on: first_date → do_date → the day it became 하는 중; active_since: the last start or resume. */
export type TuOngoing = { mode: TuOngoingMode; started_on: string; active_since: string; paused_on?: string };
export type TuOngoingAction = TuOngoingOp['action'];
/** What a command changed: enough for its undo to put back only what it changed. */
export type TuOngoingState = { when: TuWhen; sort_key: string; first_date: string | null; ongoing: TuOngoing | null };
export type TuOngoingEffect = { action: Exclude<TuOngoingAction, 'undo'>; before: TuOngoingState; after: TuOngoingState };

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
/** Reads ext.ongoing; anything malformed reads as an ordinary task. (SQL: tu_ongoing_valid_v1.) */
export function readOngoing(ext: TuJsonObject | null | undefined): TuOngoing | null {
  const v = ext?.ongoing;
  if (!isObject(v) || (v.mode !== 'active' && v.mode !== 'paused') || !isTuDate(v.started_on) || !isTuDate(v.active_since)) return null;
  if (v.paused_on !== undefined && !isTuDate(v.paused_on)) return null;
  return { mode: v.mode, started_on: v.started_on, active_since: v.active_since, ...(v.paused_on !== undefined ? { paused_on: v.paused_on as string } : {}) };
}
/** A live top-level task in 하는 중 (active or paused), done ones included (끝낸 일 keeps the state for 끝냄 취소). */
export function ongoingOf(task: Pick<TuTask, 'ext' | 'parent_id' | 'deleted_at'>): TuOngoing | null {
  return task.deleted_at === null && task.parent_id === null ? readOngoing(task.ext) : null;
}
/**
 * An open 하는 중 task: no 밀린 일, no 마감 fold row, no day line; it lives in the 하는 중 group. 모델 v2 (12/1): this holds
 * whatever its date is (a date, a time, a past date): the marker decides, never the date. Its time still puts it on the
 * timetables (they read every task).
 */
export function isOpenOngoing(task: Pick<TuTask, 'ext' | 'parent_id' | 'deleted_at' | 'status'>): boolean {
  return task.status === 'open' && ongoingOf(task) !== null;
}
export function withoutOngoing(ext: TuJsonObject): TuJsonObject {
  if (!Object.hasOwn(ext, 'ongoing')) return ext;
  const { ongoing: _drop, ...rest } = ext;
  return rest;
}
/**
 * The today list's tasks (preview): an open 하는 중 lives in the folded row, not on a day (v2: even with a date, so it is
 * never listed twice; the row says when, ongoingWhenLabel); one finished today shows in
 * today's 끝낸 일 (on today, display only) so 끝냄 취소 stays reachable after the notice is gone. Others stay as they are.
 */
export function todayListTasks(tasks: readonly TuTask[], today: string): readonly TuTask[] {
  if (!tasks.some(row => ongoingOf(row))) return tasks;
  const out: TuTask[] = [];
  for (const row of tasks) {
    if (!ongoingOf(row)) out.push(row);
    else if (row.status === 'done' && row.done_on === today) out.push({ ...row, do_unit: 'day', do_date: today, do_time: null });
  }
  return out;
}
/**
 * The 캘린더's list (메뉴 나무 v2 ②, Codex r2): the same as todayListTasks, except that a finished 하는 중 is listed on the day
 * it was finished (any day, not only today), since it has no single day of its own. An open 하는 중 stays off the days.
 * The 캘린더's rows and its 'N개 끝냄' counts both come from this (calendar-done.ts).
 */
export function calendarListTasks(tasks: readonly TuTask[]): readonly TuTask[] {
  if (!tasks.some(row => ongoingOf(row))) return tasks;
  const out: TuTask[] = [];
  for (const row of tasks) {
    if (!ongoingOf(row)) out.push(row);
    else if (row.status === 'done' && row.done_on) out.push({ ...row, do_unit: 'day', do_date: row.done_on, do_time: null });
  }
  return out;
}
/**
 * 여기까지 on a 하는 중 task (총괄 11/30): the day is closed as a partial end (the day record keeps done_kind 'partial'), but the
 * task stays 하는 중 and open; only 끝내기 finishes it. Its percent follows that day's number over the goal (the task's own percent
 * when there is no goal). An ordinary task is unchanged. (SQL: the same rule in tu_operation_internal_v1, 20261130120000.)
 */
export function keepOngoingOpen(task: TuTask, op: TuRecordOp, d: TuDecision): TuDecision {
  if (op.end !== 'partial' || op.undoOf || !readOngoing(task.ext) || !d.row || d.row.status !== 'done' || d.record?.done_kind !== 'partial') return d;
  const goal = readGoal(d.row.own_values);
  const pct = goal && d.record.amount != null ? goalPercent(d.record.amount, goal) : null;
  return { ...d, row: { ...d.row, status: 'open', done_on: null, percent: pct ?? task.percent }, record: { ...d.record, percent: pct ?? d.record.percent } };
}
/**
 * The … menu's 하는 중으로 note (mockup ①), or null when the row does not apply (a subtask, not open, already 하는 중).
 * 모델 v2: the date and time stay as they are; only 밀리지 않아요 changes.
 */
export function ongoingMenuNote(task: Pick<TuTask, 'parent_id' | 'status' | 'do_date' | 'do_time' | 'ext' | 'deleted_at'>, _today: string): string | null {
  if (task.deleted_at !== null || task.parent_id !== null || task.status !== 'open' || readOngoing(task.ext)) return null;
  if (!task.do_date) return '날짜 없이 이어 가고, 밀리지 않아요';
  return (task.do_time ? '날짜·시각은 그대로 두고' : '날짜는 그대로 두고') + ', 지나도 밀리지 않아요';
}
const slash = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8));
/**
 * 모델 v2 (ONGOING-MODEL-v2.md §3 표): what the 하는 중 row says about its date. null with no date. A date already behind
 * today is never 밀림: it reads '지난 계획 12/1' (past: shown grey). A day: 오늘 20:00 · 내일 · 12/5 09:30. A week or month
 * bucket: 이번 주 안에 · 12/8 주 · 12월 안에 · 1월, and its past period reads 지난 계획 too.
 */
export function ongoingWhenLabel(task: Pick<TuTask, 'do_unit' | 'do_date' | 'do_time'>, today: string): { text: string; past: boolean } | null {
  const d = task.do_date;
  if (task.do_unit === 'none' || !d || !isTuDate(d)) return null;
  const time = task.do_time ? ' ' + task.do_time.slice(0, 5) : '';
  if (task.do_unit === 'day') {
    if (d < today) return { text: '지난 계획 ' + slash(d), past: true };
    return { text: (d === today ? '오늘' : d === addDays(today, 1) ? '내일' : slash(d)) + time, past: false };
  }
  const end = periodEnd(task.do_unit, d)!;
  const name = task.do_unit === 'week' ? slash(d) + ' 주' : task.do_unit === 'month' ? Number(d.slice(5, 7)) + '월' : d.slice(0, 4) + '년';
  if (end < today) return { text: '지난 계획 ' + name, past: true };
  const current = d <= today;
  const text = task.do_unit === 'week' ? (current ? '이번 주 안에' : name) : task.do_unit === 'month' ? (current ? name + ' 안에' : name)
    : (current ? '올해 안에' : name);
  return { text, past: false };
}
/**
 * The days this task holds a record: a number, an ending or a percent saved on the day, or a one-line note (progress notes
 * v2, or an earlier rec_values). A day only moved, a timer only started, an empty or deleted note do not count. One task,
 * one day: one entry, however many saves.
 */
export function recordDays(taskId: string, records: readonly TuDayRecord[], notes: readonly RecordNote[] = []): string[] {
  const days = new Set<string>();
  const noted = new Set<string>();
  for (const n of notes) if (n.target_type === 'task' && n.target_id === taskId) {
    noted.add(n.day);
    if (!n.deleted_at && Object.keys(n.fields).length) days.add(n.day);
  }
  for (const r of records) if (r.task_id === taskId && !r.deleted_at) {
    const value = r.amount != null || r.done_kind != null || (r.percent != null && r.percent > 0 && !r.moved_to);
    // A newer note row (even a deletion) wins over the older rec_values on the same day.
    const legacyNote = !noted.has(r.day) && Object.keys(readRecordValuesFromExt(r.ext)).length > 0;
    if (value || legacyNote) days.add(r.day);
  }
  return [...days].sort();
}
export function lastRecordDay(taskId: string, records: readonly TuDayRecord[], notes: readonly RecordNote[] = []): string | null {
  return recordDays(taskId, records, notes).at(-1) ?? null;
}
