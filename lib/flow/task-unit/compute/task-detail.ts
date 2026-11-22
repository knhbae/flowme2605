// today-v4 preview (v11 priority 3): the task row's one status, the 100% question, 자세히 rows, and
// "오늘은 여기까지, 이어 하기" built from existing ops only (record.put + task.move).
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask, TuWhen } from '../model/types';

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

type ContinueRow = Pick<TuTask, 'id' | 'seq' | 'status' | 'percent' | 'parent_id' | 'do_unit' | 'do_date' | 'sort_key'>;
/** 오늘은 여기까지, 이어 하기: an open top-level day task, 1~99% done, on today or an earlier day. */
export function canContinue(row: ContinueRow, today: string) {
  return row.status === 'open' && !row.parent_id && row.percent >= 1 && row.percent <= 99 && row.do_unit === 'day' && !!row.do_date && row.do_date <= today;
}
/**
 * One command: the progress is recorded on the task's day (unless that day's record already holds it), then the
 * task moves to the chosen day. The move keeps that record on the old day with where it went (moved_to), so the old day shows
 * "↪ … 40%까지 · 이어서 → M/D" and the task continues from the same progress on the new day.
 */
export function continueOps(row: ContinueRow, to: TuWhen, today: string, recordedOnDay: number | null, at = Date.now()): TuOp[] {
  const ops: TuOp[] = [];
  const day = row.do_date ?? today;
  if (recordedOnDay !== row.percent) ops.push({ kind: 'record.put', id: row.id, base: row.seq, opId: newOpId(), at, day, percent: row.percent });
  ops.push({ kind: 'task.move', id: row.id, base: row.seq, opId: newOpId(), at, today, to, sort_key: row.sort_key });
  return ops;
}
/** The month label follows today when the person was looking at today; another day they scrolled to stays. */
export function followToday(viewDay: string, previousToday: string, today: string) {
  return viewDay === previousToday ? today : viewDay;
}

/** V12-3: a task dated on a day before today: its date changes only in 밀린 일 (자세히 locks 언제, ⋯ shows a note). */
export function pastDated(row: { do_unit: string; do_date: string | null }, today: string): boolean {
  return row.do_unit === 'day' && !!row.do_date && row.do_date < today;
}
