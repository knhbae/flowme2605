// today-v4 preview (v11 priority 3): the task row's one status, the 100% question, 자세히 rows, and
// the menu's "다른 날 이어 하기" eligibility check (the sheet and trace compute live in continue-day.ts, lazy-loaded).
import { newOpId } from '../model/ids';
import type { TuSetOp } from '../model/ops';
import { readGoal } from '../model/task-extra';
import { isOpenOngoing } from '../model/ongoing-read';
import type { TuDayRecord, TuTask } from '../model/types';
import { daysBetween } from './dates';
import { DUE_SOON_DAYS } from './overdue';

type StatusRow = Pick<TuTask, 'status' | 'percent' | 'due_date'>;
export type RowStatus = { kind: 'progress'; percent: number } | { kind: 'due'; label: string } | { kind: 'due-soon'; label: string; days: number } | null;
/** One status at the row's end: progress when there is any, otherwise the due date as plain text; nothing when done. */
export function rowEndStatus(row: StatusRow): RowStatus {
  if (row.status !== 'open') return null;
  if (row.percent > 0) return { kind: 'progress', percent: row.percent };
  if (row.due_date) return { kind: 'due', label: '마감 ' + Number(row.due_date.slice(5, 7)) + '/' + Number(row.due_date.slice(8)) };
  return null;
}
/**
 * rowEndStatus, and 묶음 v1.4 §12 '곧 마감' (TECH-DESIGN §1 D7b): given `today`, a due date from today to DUE_SOON_DAYS ahead
 * reads '곧 마감 · N일 남음', and on the day '오늘 마감' (one wording everywhere: due-status, Codex int-v14 r1 P3). Callers that
 * pass no `today` get rowEndStatus. The line on the first load (line/TuLine) reads rowEndStatus and its chip comes with the
 * lazy parts (LineDueChip), so this branch stays off the first load (G-02, Codex int-v14 r2).
 */
export function rowStatus(row: StatusRow, today?: string): RowStatus {
  if (today && row.status === 'open' && !(row.percent > 0) && row.due_date && row.due_date >= today) {
    const days = daysBetween(today, row.due_date);
    if (days <= DUE_SOON_DAYS) return { kind: 'due-soon', label: days ? '곧 마감 · ' + days + '일 남음' : '오늘 마감', days };
  }
  return rowEndStatus(row);
}
/** Progress set to 100 on an open task asks once whether to finish it (it never finishes by itself). */
export function shouldAskDone(row: Pick<TuTask, 'status'>, percent: number) {
  return row.status === 'open' && percent === 100;
}
export const QUICK_PERCENTS = [0, 20, 40, 60, 80, 100] as const;

type ContinueRow = Pick<TuTask, 'id' | 'seq' | 'status' | 'percent' | 'parent_id' | 'do_unit' | 'do_date' | 'sort_key'> & Partial<Pick<TuTask, 'own_values'>>;
type DayAmount = Pick<TuDayRecord, 'day' | 'deleted_at'> & { amount?: number | null };
const num = (n: number) => String(Math.round(n * 100) / 100);
/**
 * 다른 날 이어 하기 (정리 v1, 11/24): an open top-level day task on today or an earlier day that has a record — 진행률
 * 1~99%, or a number toward its goal (횟수 · 시간 · 양). Its side text: "40%까지", "120/300쪽까지"; null when it cannot
 * (a check-only task changes its date the usual way).
 */
export function continueNote(row: ContinueRow, records: readonly DayAmount[], today: string): string | null {
  if (row.status !== 'open' || row.parent_id || row.do_unit !== 'day' || !row.do_date || row.do_date > today) return null;
  const goal = readGoal(row.own_values);
  if (goal && goal.unit !== '%') {
    let best: DayAmount | undefined;
    for (const r of records) if (!r.deleted_at && r.day <= today && r.amount != null && (!best || r.day > best.day)) best = r;
    const amount = best?.amount ?? 0;
    return amount > 0 ? num(amount) + '/' + num(goal.target) + goal.unit + '까지' : null;
  }
  return row.percent >= 1 && row.percent <= 99 ? row.percent + '%까지' : null;
}
export function canContinue(row: ContinueRow, today: string, records: readonly DayAmount[] = []) {
  return continueNote(row, records, today) !== null;
}
/** The month label follows today when the person was looking at today; another day they scrolled to stays. */
export function followToday(viewDay: string, previousToday: string, today: string) {
  return viewDay === previousToday ? today : viewDay;
}

/** V12-3: a task dated on a day before today: its date changes only in 밀린 일 (자세히 locks 언제, ⋯ shows a note). */
export function pastDated(row: { do_unit: string; do_date: string | null }, today: string): boolean {
  return row.do_unit === 'day' && !!row.do_date && row.do_date < today;
}

/**
 * Past-dated open tasks lock 언제 in 자세히 (changed in 밀린 일); done tasks stay date-editable (e.g. from folder history).
 * 하는 중 모델 v2 (Codex 12/1 P2): an open 하는 중 is never in 밀린 일, so its past date (지난 계획) is changed right here.
 */
export function whenLockedInDetail(row: { do_unit: string; do_date: string | null; status?: string } & Partial<Pick<TuTask, 'ext' | 'parent_id' | 'deleted_at'>>,
  today: string): boolean {
  if (row.ext && row.status === 'open' && isOpenOngoing({ ext: row.ext, parent_id: row.parent_id ?? null, deleted_at: row.deleted_at ?? null, status: 'open' })) return false;
  return row.status !== 'done' && pastDated(row, today);
}

/**
 * 12/4 rule A (mockup subtask-rule-a-v2 s11 가): a 하위 할 일 whose own date comes after its task's deadline says so under its
 * date in 자세히 — "위 할 일 마감(12/20)보다 늦어요". Only a hint: saving is never blocked. Null otherwise (no own date, no
 * deadline above, or on/before it).
 */
export function lateSubNote(sub: Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date'>, parent: Pick<TuTask, 'due_date'> | null | undefined): string | null {
  const due = parent?.due_date;
  if (!sub.parent_id || sub.do_unit === 'none' || !sub.do_date || !due || sub.do_date <= due) return null;
  return '위 할 일 마감(' + Number(due.slice(5, 7)) + '/' + Number(due.slice(8, 10)) + ')보다 늦어요';
}

/**
 * Uncheck/revive command for a done task (`task.set`, group `done`) carrying the observed task `seq` as `base`,
 * so version and kept-other rules apply identically to the today list.
 */
export function buildUncheckTaskOp(row: Pick<TuTask, 'id' | 'seq'>, at = Date.now()): TuSetOp {
  return {
    kind: 'task.set',
    group: 'done',
    id: row.id,
    opId: newOpId(),
    at,
    base: row.seq,
    value: { status: 'open', percent: 0, done_on: null },
  };
}
