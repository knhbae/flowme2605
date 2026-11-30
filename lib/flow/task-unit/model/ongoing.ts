// '하는 중' 1단계 (ONGOING-STEP1-DESIGN.md, reduced scope of 11/27): a task that runs over many days with no do-date.
// The state lives in tu_tasks_v1.ext.ongoing (no new columns or tables). A task without the key is an ordinary task.
// The 3-day / 14-day nudges, the 6th-item notice and their offer_seen storage are step 2 and absent here.
import { addDays, isTuDate } from '../compute/dates';
import { sameValue } from './goal';
import { groupValue } from './groups';
import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuOngoingOp, TuOp, TuRejectReason } from './ops';
import type { RecordNote } from './stage3';
import type { TuDayRecord, TuJson, TuJsonObject, TuMark, TuTask, TuWhen } from './types';
import { readRecordValuesFromExt } from './record-extra';
import { goalPercent } from './goal';
import { readGoal } from './task-extra';
import type { TuRecordOp } from './ops';

/**
 * Two-step deploy gate (like PROGRESS_NOTES_WRITE / REPEAT_EXTRAS_WRITE):
 * - false (step A, this build): rows that already carry ext.ongoing are read and shown as 하는 중, but no new entry is
 *   offered and task.ongoing is never sent (a queued one waits in the outbox).
 * - true (step B, after DB migration 20261130120000 and the orchestrator's go-ahead): 하는 중으로 · 잠시 멈춤 · 다시 시작 ·
 *   일반 할 일로 are offered and sent.
 */
export const ONGOING_WRITE: boolean = false;

export type TuOngoingMode = 'active' | 'paused';
/** ext.ongoing. started_on: first_date → do_date → the day it became 하는 중; active_since: the last start or resume. */
export type TuOngoing = { mode: TuOngoingMode; started_on: string; active_since: string; paused_on?: string };
export type TuOngoingAction = TuOngoingOp['action'];
/** What a task.ongoing changed: enough for its undo to put the placement and the state back. */
export type TuOngoingState = { when: TuWhen; sort_key: string; first_date: string | null; ongoing: TuOngoing | null };
export type TuOngoingEffect = { action: Exclude<TuOngoingAction, 'undo'>; before: TuOngoingState;
  after: { when: TuWhen; ongoing: TuOngoing | null } };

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
/** An open 하는 중 task: no 밀린 일, no 마감 fold row, no day line; it lives in the 하는 중 group. */
export function isOpenOngoing(task: Pick<TuTask, 'ext' | 'parent_id' | 'deleted_at' | 'status'>): boolean {
  return task.status === 'open' && ongoingOf(task) !== null;
}
export function withoutOngoing(ext: TuJsonObject): TuJsonObject {
  if (!Object.hasOwn(ext, 'ongoing')) return ext;
  const { ongoing: _drop, ...rest } = ext;
  return rest;
}
function withOngoing(ext: TuJsonObject, ongoing: TuOngoing | null): TuJsonObject {
  return ongoing ? { ...ext, ongoing: ongoing as unknown as TuJson } : withoutOngoing(ext);
}
const sameWhen = (a: TuWhen, b: TuWhen) => a.do_unit === b.do_unit && a.do_date === b.do_date &&
  (a.do_time ?? null)?.slice(0, 5) === (b.do_time ?? null)?.slice(0, 5);

/**
 * task.ongoing, decided the same way on the device (optimistic), in the memory backend and in SQL
 * (flowme_private.tu_task_ongoing_op_v1, 20261130120000):
 * - start: an open top-level task leaves its date (when → none; the time and its notice go), keeps its deadline, goal,
 *   memo, folder, subtasks and records. Already 하는 중: noop. Another device moved it since base: kept-other.
 * - pause / resume: mode only (resume renews active_since). Not 하는 중 (someone returned it): kept-other.
 * - return: back to an ordinary task on the picked date (to, sort_key); the records stay. Not 하는 중: kept-other.
 * - undo (undoOf): puts back the placement and state the command found, only while nobody changed them since
 *   (kept-other otherwise); records and notes written meanwhile are never touched. A resent op (same opId) answers as before.
 */
export function decideOngoing(row: TuTask | null | undefined, op: TuOngoingOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision {
  const rejected = (reason: TuRejectReason): TuDecision => ({ result: 'rejected', reason });
  if (ctx.ongoingAllowed === false) return rejected('shape');
  if (op.today > addDays(stamp.slice(0, 10), 1)) return rejected('today');
  if (!row || row.deleted_at !== null) return rejected('missing');
  const current = readOngoing(row.ext);
  const before: TuOngoingState = { when: groupValue(row, 'when'), sort_key: row.sort_key, first_date: row.first_date, ongoing: current };
  const whenMark = row.groups.when;
  const movedByOther = !!whenMark && whenMark.s > op.base && whenMark.d !== mark.d;
  const update = { seq: mark.s, updated_at: stamp };
  const put = (patch: Partial<TuTask>, ongoing: TuOngoing | null, action: TuOngoingEffect['action'], undoOf?: string): TuDecision => {
    const next: TuTask = { ...row, ...patch, ext: withOngoing(row.ext, ongoing), ...update };
    const whenChanged = !sameWhen(before.when, groupValue(next, 'when'));
    const orderChanged = next.sort_key !== row.sort_key;
    if (whenChanged || orderChanged) next.groups = { ...row.groups, ...(whenChanged ? { when: mark } : {}), ...(orderChanged ? { order: mark } : {}) };
    const effect: TuOngoingEffect = { action, before, after: { when: groupValue(next, 'when'), ongoing } };
    return undoOf ? { result: 'applied', row: next, undoneOngoing: undoOf } : { result: 'applied', row: next, ongoingEffect: effect };
  };
  switch (op.action) {
    case 'start': {
      if (row.parent_id !== null || row.status !== 'open') return rejected('shape');
      if (current) return { result: 'noop' };
      if (movedByOther || ctx.getOpenConflict?.(row.id, 'when')) return { result: 'kept-other' };
      const ongoing: TuOngoing = { mode: 'active', started_on: row.first_date ?? row.do_date ?? op.today, active_since: op.today };
      return put({ do_unit: 'none', do_date: null, do_time: null }, ongoing, 'start');
    }
    case 'pause': {
      if (!current) return { result: 'kept-other' };
      if (current.mode === 'paused') return { result: 'noop' };
      return put({}, { ...current, mode: 'paused', paused_on: op.today }, 'pause');
    }
    case 'resume': {
      if (!current) return { result: 'kept-other' };
      if (current.mode === 'active') return { result: 'noop' };
      const { paused_on: _p, ...rest } = current;
      return put({}, { ...rest, mode: 'active', active_since: op.today }, 'resume');
    }
    case 'return': {
      if (!current) return { result: 'kept-other' };
      if (movedByOther) return { result: 'kept-other' };
      const to = op.to;
      return put({ do_unit: to.do_unit, do_date: to.do_date, do_time: to.do_time, sort_key: op.sort_key,
        first_date: row.first_date ?? to.do_date }, null, 'return');
    }
    case 'undo': {
      const prior = ctx.getOngoing?.(op.undoOf);
      if (!prior || prior.id !== row.id || (prior.device && prior.device !== mark.d) || prior.undone ||
        (prior.result !== 'applied' && prior.result !== 'revived')) return rejected('undo-missing');
      const e = prior.effect;
      // The device's own store applies the undo and the server's answer settles it (as record.put's undo).
      if (!ctx.optimistic && (!sameWhen(before.when, e.after.when) || !sameValue(current, e.after.ongoing))) return { result: 'kept-other' };
      const b = e.before;
      return put({ ...b.when, sort_key: b.sort_key, first_date: b.first_date }, b.ongoing, e.action, op.undoOf);
    }
  }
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

/** The inverse a device queues for its own task.ongoing (store/undo.ts). */
export function ongoingUndoOp(op: TuOngoingOp, row: TuTask | undefined, now: number, opId: string, today: string): TuOngoingOp | undefined {
  if (op.action === 'undo') return undefined;
  return { kind: 'task.ongoing', id: op.id, at: now, opId, base: row?.seq ?? op.base, today, action: 'undo', undoOf: op.opId };
}

type Head = { opId: string; at: number; today: string };
/** 하는 중으로 (the … menu or 자세히). */
export function startOngoingOp(task: Pick<TuTask, 'id' | 'seq'>, h: Head): TuOngoingOp {
  return { kind: 'task.ongoing', id: task.id, base: task.seq, action: 'start', ...h };
}
export function pauseOngoingOp(task: Pick<TuTask, 'id' | 'seq'>, h: Head, resume = false): TuOngoingOp {
  return { kind: 'task.ongoing', id: task.id, base: task.seq, action: resume ? 'resume' : 'pause', ...h };
}
/** 일반 할 일로: an ordinary task again, on the picked day (or week / month bucket). */
export function returnOngoingOp(task: Pick<TuTask, 'id' | 'seq'>, to: TuWhen, sortKey: string, h: Head): TuOngoingOp {
  if (to.do_unit === 'none') throw new RangeError('날짜를 골라 주세요.');
  return { kind: 'task.ongoing', id: task.id, base: task.seq, action: 'return', to, sort_key: sortKey, ...h };
}

/** The … menu's 하는 중으로 note (mockup ①), or null when the row does not apply (a subtask, not open, already 하는 중). */
export function ongoingMenuNote(task: Pick<TuTask, 'parent_id' | 'status' | 'do_date' | 'do_time' | 'ext' | 'deleted_at'>, today: string): string | null {
  if (task.deleted_at !== null || task.parent_id !== null || task.status !== 'open' || readOngoing(task.ext)) return null;
  const slash = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8));
  const when = task.do_date ? (task.do_date === today ? '오늘(' + slash(today) + ')' : slash(task.do_date)) + '은 시작일로만 남고 밀리지 않아요'
    : '날짜 없이 이어 가고, 밀리지 않아요';
  return task.do_time ? when + ' · 시각 알림은 빠져요' : when;
}

/** Send gate: with the switch off a task.ongoing stays in the outbox (it is never dropped). */
export function gateOngoingOpForSend(op: TuOp, writeOngoing = ONGOING_WRITE): TuOp | null {
  return !writeOngoing && op.kind === 'task.ongoing' ? null : op;
}

/**
 * The days this task holds a record: a number, an ending or a timer saved on the day, or a one-line note (progress notes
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
