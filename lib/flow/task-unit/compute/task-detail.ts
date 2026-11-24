// today-v4 preview (v11 priority 3): the task row's one status, the 100% question, 자세히 rows, and
// "다른 날 이어 하기" (was "오늘은 여기까지, 이어 하기") built from existing ops only (record.put + task.move).
import { addDays, startOfWeek, weekday } from './dates';
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { readGoal } from '../model/task-extra';
import type { TuDayRecord, TuTask, TuWhen } from '../model/types';

type StatusRow = Pick<TuTask, 'status' | 'percent' | 'due_date'>;
export type RowStatus = { kind: 'progress'; percent: number } | { kind: 'due'; label: string } | null;
/** One status at the row's end: progress when there is any, otherwise the due date as plain text; nothing when done. */
export function rowStatus(row: StatusRow): RowStatus {
  if (row.status !== 'open') return null;
  if (row.percent > 0) return { kind: 'progress', percent: row.percent };
  if (row.due_date) return { kind: 'due', label: '마감 ' + Number(row.due_date.slice(5, 7)) + '/' + Number(row.due_date.slice(8)) };
  return null;
}
/** Progress set to 100 on an open task asks once whether to finish it (it never finishes by itself). */
export function shouldAskDone(row: Pick<TuTask, 'status'>, percent: number) {
  return row.status === 'open' && percent === 100;
}
export const QUICK_PERCENTS = [0, 20, 40, 60, 80, 100] as const;

type ContinueRow = Pick<TuTask, 'id' | 'seq' | 'status' | 'percent' | 'parent_id' | 'do_unit' | 'do_date' | 'sort_key'> & Partial<Pick<TuTask, 'own_values'>>;
type DayAmount = Pick<TuDayRecord, 'day' | 'deleted_at'> & { amount?: number | null };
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
/**
 * 다른 날 이어 하기 (정리 v1, 11/24): an open top-level day task on today or an earlier day that has a record — 진행률
 * 1~99%, or a number toward its goal (횟수 · 시간 · 양). Its side text: "40%까지", "120/300쪽까지"; null when it cannot
 * (a check-only task changes its date the usual way).
 */
export function continueNote(row: ContinueRow, records: readonly DayAmount[], today: string): string | null {
  if (row.status !== 'open' || row.parent_id || row.do_unit !== 'day' || !row.do_date || row.do_date > today) return null;
  const goal = numberGoal(row);
  if (goal) { const amount = amountAsOf(records, today); return amount > 0 ? num(amount) + '/' + num(goal.target) + goal.unit + '까지' : null; }
  return row.percent >= 1 && row.percent <= 99 ? row.percent + '%까지' : null;
}
export function canContinue(row: ContinueRow, today: string, records: readonly DayAmount[] = []) {
  return continueNote(row, records, today) !== null;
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
export function continueOps(row: ContinueRow, to: TuWhen, today: string, recordedOnDay: number | null, at = Date.now()): TuOp[] {
  const ops: TuOp[] = [];
  const day = row.do_date ?? today;
  if (!numberGoal(row) && recordedOnDay !== row.percent) ops.push({ kind: 'record.put', id: row.id, base: row.seq, opId: newOpId(), at, day, percent: row.percent });
  ops.push({ kind: 'task.move', id: row.id, base: row.seq, opId: newOpId(), at, today, to, sort_key: row.sort_key });
  return ops;
}
/** The continue commands of this session, by task, so the trace can offer 되돌리기 while the store can still undo it. */
const continued = new Map<string, string>();
export const continuedCommand = { set: (taskId: string, firstOpId: string) => { continued.set(taskId, firstOpId); },
  get: (taskId: string) => continued.get(taskId) ?? null, drop: (taskId: string) => { continued.delete(taskId); } };
/** The month label follows today when the person was looking at today; another day they scrolled to stays. */
export function followToday(viewDay: string, previousToday: string, today: string) {
  return viewDay === previousToday ? today : viewDay;
}

/** V12-3: a task dated on a day before today: its date changes only in 밀린 일 (자세히 locks 언제, ⋯ shows a note). */
export function pastDated(row: { do_unit: string; do_date: string | null }, today: string): boolean {
  return row.do_unit === 'day' && !!row.do_date && row.do_date < today;
}
