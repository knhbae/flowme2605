// 다른 날 이어 하기 (정리 v1): compute helpers loaded only by the preview-only lazy chunk (v4-parts).
import { addDays, startOfWeek, weekday } from './dates';
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { readGoal } from '../model/task-extra';
import { blocksLeftByMove, type TuTimeBlock } from '../model/time-blocks';
import type { TuDayRecord, TuTask, TuWhen } from '../model/types';

export type ContinueRow = Pick<TuTask, 'id' | 'seq' | 'status' | 'percent' | 'parent_id' | 'do_unit' | 'do_date' | 'sort_key'> & Partial<Pick<TuTask, 'own_values' | 'deleted_at' | 'ext'>>;
export type DayAmount = Pick<TuDayRecord, 'day' | 'deleted_at'> & { amount?: number | null };

/** 기록 종류 v3: a goal task's number as of a day (each day's record holds the number as of that day; 개발-A 426be1fa). */
export function amountAsOf(records: readonly DayAmount[], day: string): number {
  let best: DayAmount | undefined;
  for (const r of records) if (!r.deleted_at && r.day <= day && r.amount != null && (!best || r.day > best.day)) best = r;
  return best?.amount ?? 0;
}
const num = (n: number) => String(Math.round(n * 100) / 100);
/** The goal of a task that counts a number (not 진행률 %), or null. */
function numberGoal(row: Partial<Pick<TuTask, 'own_values'>>) {
  const goal = readGoal(row.own_values);
  return goal && goal.unit !== '%' ? goal : null;
}

/** The days 이어 하기 offers first: 내일 · 모레 · 다음 주 월 (날짜 고르기 opens the date sheet). */
export function continueDays(today: string): { key: 'tomorrow' | 'after' | 'monday'; label: string; when: TuWhen }[] {
  const day = (date: string): TuWhen => ({ do_unit: 'day', do_date: date, do_time: null });
  return [{ key: 'tomorrow', label: '내일', when: day(addDays(today, 1)) }, { key: 'after', label: '모레', when: day(addDays(today, 2)) },
    { key: 'monday', label: '다음 주 월', when: day(addDays(startOfWeek(today), 7)) }];
}
/** "11/25(수)" for a day; other periods as the caller labels them. */
export function continueDay(date: string): string {
  return Number(date.slice(5, 7)) + '/' + Number(date.slice(8)) + '(' + '월화수목금토일'[weekday(date) - 1] + ')';
}
/** The trace's record text on the day it stopped: the 진행률 kept on that day, or the number as of that day. */
export function traceNote(record: Pick<TuDayRecord, 'day' | 'percent'>, records: readonly DayAmount[], row?: Partial<Pick<TuTask, 'own_values'>>): string | null {
  const goal = row ? numberGoal(row) : null;
  if (goal) { const amount = amountAsOf(records, record.day); return amount > 0 ? num(amount) + '/' + num(goal.target) + goal.unit + '까지' : null; }
  return (record.percent ?? 0) > 0 ? record.percent + '%까지' : null;
}
/**
 * One command: the progress is recorded on the task's day (unless that day's record already holds it), then the
 * task moves to the chosen day. The move keeps that record on the old day with where it went (moved_to), so the old day shows
 * "↪ … 40%까지 · M/D에 이어서" and the task continues from the same progress on the new day. A goal task's number is
 * already in its day records (as of each day), so only the move goes: the earlier days keep their numbers as they are and
 * the new day carries on from the latest one (기록 종류 v3, 426be1fa).
 */
export function continueOps(
  row: ContinueRow,
  to: TuWhen,
  today: string,
  recordedOnDay: number | null,
  at = Date.now(),
  blocks?: readonly TuTimeBlock[],
): TuOp[] {
  const ops: TuOp[] = [];
  const day = row.do_date ?? today;
  if (!numberGoal(row) && recordedOnDay !== row.percent) ops.push({ kind: 'record.put', id: row.id, base: row.seq, opId: newOpId(), at, day, percent: row.percent });
  ops.push({ kind: 'task.move', id: row.id, base: row.seq, opId: newOpId(), at, today, to, sort_key: row.sort_key });
  if (blocks?.length) {
    ops.push(...blocksLeftByMove({ id: row.id, status: row.status, deleted_at: row.deleted_at ?? null, ext: row.ext, do_unit: row.do_unit, do_date: row.do_date }, blocks, to, { now: at }));
  }
  return ops;
}
/** The continue commands of this session, by task, so the trace can offer 되돌리기 while the store can still undo it. */
const continued = new Map<string, string>();
export const continuedCommand = { set: (taskId: string, firstOpId: string) => { continued.set(taskId, firstOpId); },
  get: (taskId: string) => continued.get(taskId) ?? null, drop: (taskId: string) => { continued.delete(taskId); } };
