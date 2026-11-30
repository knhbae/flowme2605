// 기록 종류 v3, preview accounts (lazy): reads a task or a repeat occurrence as a RecordView and turns what the person
// did into the commands of 개발-A's interface (model/goal.ts; record.put / occ.put amount · add · started · end, the
// goal in own_values / the repeat). The store and server apply them (migration 20261124140000).
import { checkCommand } from '../../../../../lib/flow/task-unit/actions/commands';
import { isOpenOngoing } from '../../../../../lib/flow/task-unit/model/ongoing-read';
import { ringResult, setAmount, timerAdds, type Goal, type RecordPeriod, type RecordResult, type RecordView } from '../../../../../lib/flow/task-unit/compute/record-kind';
import { goalPercent } from '../../../../../lib/flow/task-unit/model/goal';
import { newOpId } from '../../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../../lib/flow/task-unit/model/ops';
import { PROGRESS_NOTES_WRITE, type TuRecordValues } from '../../../../../lib/flow/task-unit/model/record-extra';
import { nextGoal, readExtra, readGoal } from '../../../../../lib/flow/task-unit/model/task-extra';
import type { NoteTarget, TuDayRecord, TuOccurrence, TuRepeat, TuTask } from '../../../../../lib/flow/task-unit/model/types';
import { buildOccurrenceCheckOp } from '../../../../../lib/flow/task-unit/repeat/edit-model';

const ms = (iso: string | null | undefined) => iso ? Date.parse(iso) : null;
/** 걸리는 시간 written as "30분", "1시간 30분", "45" → minutes; anything else gives no helper timer. */
export function durationMinutes(text: string | undefined): number | null {
  if (!text) return null;
  const h = /(\d+(?:\.\d+)?)\s*시간/.exec(text), m = /(\d+)\s*분/.exec(text), plain = /^\s*(\d+)\s*$/.exec(text);
  const total = (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0) || (plain ? Number(plain[1]) : 0);
  return total > 0 ? total : null;
}
/** A percent written before goals (1~99, or 100 while still open); a done task at 100 is a plain check. Same rule as TuLine's. */
export const legacyPercent = (task: Pick<TuTask, 'percent' | 'status'>) => task.percent > 0 && !(task.status === 'done' && task.percent === 100);
/** A task's record: its goal, the number as of today (a one-off task carries it to its end), a running timer. */
export function taskView(task: TuTask, records: readonly TuDayRecord[], today: string): RecordView {
  const goal = readGoal(task.own_values), done = task.status === 'done';
  const live = records.filter(r => !r.deleted_at && r.day <= today).sort((a, b) => a.day.localeCompare(b.day));
  // Ended by 여기까지 (done_kind partial): it keeps that look (Codex int-g r2 P2). 진행률 ended so keeps its percent as the
  // record's amount (a done task's percent reads 100), at most 100 (a goal of 300쪽 ended at 120 and turned into 진행률).
  const last = live.at(-1), part = done && last?.done_kind === 'partial';
  const partPct = part && last?.amount != null ? Math.min(100, last.amount) : null;
  // An older task with a percent and no goal is 진행률 (it was set through the old progress sheet). 여기까지 gives an older
  // one the 100 '%' goal, so a task without a goal and a partial record was turned into 체크: it reads as 체크.
  if (!goal) return legacyPercent(task) ? { mode: 'pct', goal: null, amount: task.percent, period: 'task', done }
    : { mode: 'check', goal: null, amount: 0, period: 'task', done };
  const withAmount = [...live].reverse().find(r => r.amount != null), timer = runningTimer(records, today);
  const pct = goal.unit === '%';
  return { mode: pct ? 'pct' : 'goal', goal: pct ? null : goal, amount: pct ? partPct ?? task.percent : withAmount?.amount ?? 0, period: 'task', done, part,
    durationMin: durationMinutes(readExtra(task.own_values).duration), timerStartedAt: ms(timer?.startedAt) };
}
/**
 * The record sheet's view of a task. A 하는 중 still on 체크 (no goal, no percent yet) records as 진행률, so a number typed in
 * saves (Codex 11/30: it used to send nothing and only close); its first save makes it 진행률 like the old progress sheet.
 */
export function sheetTaskView(task: TuTask, records: readonly TuDayRecord[], today: string): RecordView {
  const view = taskView(task, records, today);
  return view.mode === 'check' && isOpenOngoing(task) ? { mode: 'pct', goal: null, amount: task.percent, period: 'task', done: false } : view;
}
/**
 * A task's running timer: the day record holding it and the start exactly as saved. The stop goes to that day (a timer
 * past midnight counts on the day it started) with that start, which the store matches before adding (two devices stop once).
 */
export function runningTimer(records: readonly TuDayRecord[], today: string): { day: string; startedAt: string } | null {
  const held = records.filter(r => !r.deleted_at && r.day <= today && r.started_at).sort((a, b) => a.day.localeCompare(b.day)).at(-1);
  return held?.started_at ? { day: held.day, startedAt: held.started_at } : null;
}
/**
 * A repeat's 걸리는 시간: a repeat row has no field for it, so a plan's 넣기 leaves it as the memo line "걸리는 시간: 30분"
 * (개발-C 460349eb; the same rule as flow/plan-ops stepDuration, copied so plan-ops stays off the today screen).
 */
export function repeatDuration(memo: string | null | undefined): number | null {
  return durationMinutes(/^걸리는 시간:[ \t]*(\S.*?)[ \t]*$/m.exec(memo ?? '')?.[1]);
}
/** A repeat occurrence's record: 날마다 for a daily or weekday repeat, 한 주마다 for a weekly one without days. */
export function occurrenceView(repeat: TuRepeat, occurrence: TuOccurrence | undefined, unit: 'day' | 'week' | 'month'): RecordView {
  const goal = repeat.goal ?? null, done = occurrence?.status === 'done';
  const period: RecordPeriod = unit === 'week' ? 'week' : unit === 'day' ? 'day' : 'task';
  if (!goal) return { mode: 'check', goal: null, amount: 0, period, done };
  const pct = goal.unit === '%', part = done && occurrence?.done_kind === 'partial';
  const amount = pct ? (part && occurrence?.amount != null ? Math.min(100, occurrence.amount) : occurrence?.percent) : occurrence?.amount;
  return { mode: pct ? 'pct' : 'goal', goal: pct ? null : goal, amount: amount ?? 0, period, done, part,
    durationMin: repeatDuration(repeat.memo), timerStartedAt: ms(occurrence?.started_at) };
}

/**
 * What the person did to the number: set it (sheet, ring), add (+1, quick add), or start / stop a timer. A set from the
 * record sheet says the number it opened with (`from`) and the version it saw (`base`): only the change goes, so another
 * device's +1 since the sheet opened is kept, and an end is applied only over what the sheet showed (Codex int-g P2).
 */
export type RecordChange =
  | { kind: 'set'; result: RecordResult; from?: number; base?: number }
  | { kind: 'add'; add: number }
  | { kind: 'timer-start'; at: string }
  | { kind: 'timer-stop'; from: string; at: string };
const head = (id: string) => ({ id, opId: newOpId(), at: Date.now() });
/** The end a result means for a goal: full (met or filled), partial (여기까지), open (완료 풀기), none (no change). */
function endOf(view: RecordView, result: RecordResult): 'full' | 'partial' | 'open' | undefined {
  if (result.done && !view.done) return result.amount < (view.goal?.target ?? 100) ? 'partial' : 'full';
  if (!result.done && view.done) return 'open';
  if (result.done && view.done && view.amount < (view.goal?.target ?? 100) && result.amount >= (view.goal?.target ?? 100)) return 'full';
  return undefined;
}
/** The number after a change, as the screen shows it before the store answers. */
export function projected(view: RecordView, change: RecordChange, now = Date.now()): RecordResult {
  if (change.kind === 'set') return change.result;
  if (change.kind === 'add') return setAmount(view, view.amount + change.add);
  if (change.kind === 'timer-stop') return setAmount(view, view.amount + timerAdds(view, Date.parse(change.from), now));
  return { amount: view.amount, done: view.done };
}
const diffOf = (to: number, from: number) => Math.round((to - from) * 100) / 100;
/**
 * record.put for a task with a goal (진행률 keeps its percent commands; this is the goal path). Null when a record sheet
 * changed nothing.
 */
export function taskRecordOp(task: TuTask, base: number, day: string, view: RecordView, change: RecordChange): TuOp | null {
  const goal = view.goal, result = projected(view, change);
  // A timer start changes neither the ending nor the percent (Codex r5b): it sends the percent the task already has.
  const percent = change.kind === 'timer-start' ? task.percent : goalPercent(result.amount, goal) ?? task.percent;
  const op: TuOp = { ...head(task.id), kind: 'record.put', base, day, percent };
  if (change.kind === 'set') {
    const end = endOf(view, result);
    if (change.from === undefined) Object.assign(op, { amount: result.amount });
    else {
      const diff = diffOf(result.amount, change.from);
      if (!diff && !end) return null;
      // An end never rides on an add (Codex int-g r2 P1): the number itself, over the version the sheet saw.
      Object.assign(op, end ? (diff ? { amount: result.amount } : {}) : { add: diff }, change.base !== undefined ? { base: change.base } : {});
    }
    if (end) Object.assign(op, { end });
  }
  else if (change.kind === 'add') Object.assign(op, { add: change.add });
  else if (change.kind === 'timer-start') Object.assign(op, { started: { from: null, to: change.at } });
  else Object.assign(op, { started: { from: change.from, to: null }, add: timerAdds(view, Date.parse(change.from), Date.parse(change.at)) || undefined });
  return op;
}
/**
 * occ.put for a repeat occurrence with a goal: the number (or +), how it ended, and the timer's start. An add (+1, a
 * stopped timer) carries no end: it lands on what the occurrence holds now and the server ends it at the goal (Codex
 * int-g P1: the end made a second device's +1 lose). 진행률's 여기까지 keeps its percent as the amount. Null when a
 * record sheet changed nothing.
 */
export function occurrenceRecordOp(repeat: TuRepeat, occurrence: TuOccurrence | undefined, day: string, view: RecordView, change: RecordChange,
  pressedOn = day): TuOp | null {
  const result = projected(view, change), additive = change.kind === 'add' || change.kind === 'timer-stop';
  const end = additive ? undefined : endOf(view, result), pct = view.mode === 'pct';
  const sheet = change.kind === 'set' && change.from !== undefined && !pct;
  const diff = change.kind === 'set' && sheet ? diffOf(result.amount, change.from!) : 0;
  const pctUnchanged = pct && change.kind === 'set' && change.from !== undefined && result.amount === view.amount && result.done === view.done;
  if ((sheet && !diff || pctUnchanged) && !end) return null;
  const value: Record<string, unknown> = {};
  // The sheet sends only its change as an add, unless it ends: an end never rides on an add (Codex int-g r2 P1), so an
  // ending sheet sends the number itself over the version it saw. The ring and 진행률's 여기까지 send the number.
  if (change.kind === 'set' && (sheet ? !!end && !!diff : !pct || end === 'partial')) value.amount = result.amount;
  if (change.kind === 'timer-start') value.started_at = change.at;
  if (change.kind === 'timer-stop') value.started_at = null;
  // 완료일 is the day it was ended (a week's occurrence ended on Wednesday: Wednesday, not its Monday; Codex int-g r2 P2).
  if (end) Object.assign(value, end === 'open' ? { status: 'open', done_on: null, done_kind: null }
    : { status: 'done', done_on: pressedOn, done_kind: end });
  // A timer start changes neither how it ended nor its percent (Codex r5b): it sends the timer alone.
  if (change.kind !== 'timer-start') value.percent = goalPercent(result.amount, repeat.goal ?? null) ?? occurrence?.percent ?? 0;
  const add = change.kind === 'add' ? change.add : change.kind === 'timer-stop' ? timerAdds(view, Date.parse(change.from), Date.parse(change.at)) : end ? 0 : diff;
  const base = change.kind === 'set' && change.base !== undefined ? change.base : occurrence?.seq ?? 0;
  // A start always says which start it saw (none: null), so it never lands over a start another device saved meanwhile (Codex
  // r6d P1-5); a stop says which start it stops.
  const startedFrom = change.kind === 'timer-start' ? occurrence?.started_at ?? null : change.kind === 'timer-stop' ? change.from : undefined;
  return { ...head(repeat.id), kind: 'occ.put', base, day, value,
    ...(add ? { add } : {}), ...(startedFrom !== undefined ? { startedFrom } : {}) } as TuOp;
}
/** task.set extra: the goal (or none) chosen in the edit sheet; 진행률 is the 100 '%' goal. */
export function taskGoalOp(task: TuTask, goal: Goal | null): TuOp {
  return { ...head(task.id), kind: 'task.set', group: 'extra', base: task.seq, value: { own_values: nextGoal(task.own_values, goal) } } as TuOp;
}
/**
 * 진행률 (a '%' goal, or an older task with a percent and no goal): one record.put with the day's percent (Codex int-g
 * P1). A plain number change stays the older command. 100 without 끝냄 ("아니요") stays open (end open; a plain 100
 * would end it). 여기까지 ends partial and keeps its percent as the amount, since a done task's percent reads 100; an
 * older task without a goal gets the 100 '%' goal with it, so it still reads as 진행률. 완료 풀기 keeps the number.
 * `base` is what the record sheet saw when it opened.
 */
export function taskPercentOps(task: TuTask, view: RecordView, result: RecordResult, day: string, base = task.seq): TuOp[] {
  if (result.amount === view.amount && result.done === view.done) return [];
  const op = { ...head(task.id), kind: 'record.put', base, day, percent: result.amount } as TuOp & Record<string, unknown>;
  if (result.done) Object.assign(op, result.amount < 100 ? { end: 'partial', amount: result.amount } : { end: 'full' });
  else if (view.done || result.amount === 100) op.end = 'open';
  return op.end === 'partial' && !readGoal(task.own_values) ? [taskGoalOp(task, { target: 100, unit: '%' }), op] : [op];
}
export type RecordSheetSaveMeta = { noteOnly?: boolean };
export type RecordSheetSaveOutcome =
  | { action: 'ask-overwrite'; part: boolean }
  | { action: 'ask-end-100' }
  | { action: 'save'; result: RecordResult; noteText?: string; noteOnly: boolean };

/**
 * Decides what saving the record sheet does:
 * - When `writeNotes` is on and neither `part` nor the numeric `draft` changed since the sheet opened (`openedAmount`),
 *   bypasses `setAmount(view, draft)` and stale/end-100 prompts so only the note-only command is emitted and existing or
 *   synced completion state is never disturbed.
 * - Otherwise follows the exact value/completion save path.
 */
export function decideRecordSheetSave(params: {
  view: RecordView;
  openedAmount: number;
  draft: number;
  part: boolean;
  sure: boolean;
  newer: boolean;
  stale: number | null;
  writeNotes: boolean;
  noteText: string;
}): RecordSheetSaveOutcome {
  const { view, openedAmount, draft, part, sure, newer, stale, writeNotes, noteText } = params;
  if (writeNotes && !part && draft === openedAmount) {
    return { action: 'save', result: { amount: view.amount, done: view.done }, noteText, noteOnly: true };
  }
  if (newer && !sure && Math.round(draft) !== stale) {
    return { action: 'ask-overwrite', part };
  }
  const result = setAmount(view, draft, { part });
  if (result.ask === 'end-100') {
    return { action: 'ask-end-100' };
  }
  return { action: 'save', result, noteText: writeNotes ? noteText : undefined, noteOnly: false };
}

export function recordNoteOp(
  target: NoteTarget, id: string, day: string, expected: string | null,
  values: TuRecordValues | null | undefined, writeNotes = PROGRESS_NOTES_WRITE,
): TuOp | null {
  if (!writeNotes || values === undefined) return null;
  const header = { ...head(id), target, day, expected };
  return values && Object.keys(values).length ? { ...header, kind: 'note.put', values } : { ...header, kind: 'note.delete' };
}
/**
 * Plans the command(s) for saving a normal task's record sheet:
 * - When only the note changed (`noteOnly`), emits ONLY the note-only command and nothing else.
 * - When the value or completion changed too, emits the value command as today (without `rec_values`), plus a separate note-only command.
 */
export function planTaskRecordSheetCommands(params: {
  task: TuTask;
  view: RecordView;
  day: string;
  recordBase: number;
  opened: { amount: number; base: number; noteVersion: string | null };
  result: RecordResult;
  noteOnly?: boolean;
  recValues?: TuRecordValues | null;
  writeNotes?: boolean;
}): TuOp[][] {
  const { task, view, day, recordBase, opened, result, noteOnly = false, recValues, writeNotes = PROGRESS_NOTES_WRITE } = params;
  const noteOp = recordNoteOp('task', task.id, day, opened.noteVersion, recValues, writeNotes);
  if (noteOnly) return noteOp ? [[noteOp]] : [];
  const valueOps: TuOp[] = view.mode === 'pct'
    ? taskPercentOps(task, view, result, day, opened.base)
    : [taskRecordOp(task, recordBase, day, view, { kind: 'set', result, from: opened.amount, base: opened.base })].filter((op): op is TuOp => !!op);
  const commands: TuOp[][] = [];
  if (valueOps.length) commands.push(valueOps);
  if (noteOp) commands.push([noteOp]);
  return commands;
}
/**
 * Plans the command(s) for saving a repeat occurrence's record sheet:
 * - When only the note changed (`noteOnly`), emits ONLY the note-only command and nothing else.
 * - When the value or completion changed too, emits the value command as today (without `rec_values`), plus a separate note-only command.
 */
export function planOccurrenceRecordSheetCommands(params: {
  repeat: TuRepeat;
  occurrence: TuOccurrence | undefined;
  day: string;
  pressedOn: string;
  view: RecordView;
  opened: { amount: number; base: number; noteVersion: string | null };
  result: RecordResult;
  noteOnly?: boolean;
  recValues?: TuRecordValues | null;
  writeNotes?: boolean;
}): TuOp[][] {
  const { repeat, occurrence, day, pressedOn, view, opened, result, noteOnly = false, recValues, writeNotes = PROGRESS_NOTES_WRITE } = params;
  const noteOp = recordNoteOp('repeat', repeat.id, day, opened.noteVersion, recValues, writeNotes);
  if (noteOnly) return noteOp ? [[noteOp]] : [];
  const valueOp = occurrenceRecordOp(
    repeat,
    occurrence,
    day,
    view,
    { kind: 'set', result, from: opened.amount, base: opened.base },
    pressedOn,
  );
  const commands: TuOp[][] = [];
  if (valueOp) commands.push([valueOp]);
  if (noteOp) commands.push([noteOp]);
  return commands;
}
/** The line shown in the record sheet: the latest earlier days with a number (a repeat-less task counts on). */
export function recordHistory(records: readonly TuDayRecord[], today: string, unit: string): string | null {
  const valOf = (r: TuDayRecord) => (unit === '%' ? (r.amount ?? r.percent) : r.amount);
  const earlier = records.filter(r => !r.deleted_at && r.day < today && valOf(r) != null).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 2);
  return earlier.length ? earlier.map(r => Number(r.day.slice(5, 7)) + '/' + Number(r.day.slice(8)) + ' ' + valOf(r) + unit).join(' · ') : null;
}
/** Back to 체크: the percent a goal or 진행률 left goes back to the plain one (0 open, 100 done), or the line would still read as 진행률. */
export function checkOps(task: TuTask, mode: 'check' | 'pct' | 'goal'): TuOp[] {
  if (mode !== 'check' || task.status === 'skipped') return [];
  const percent = task.status === 'done' ? 100 : 0;
  return task.percent === percent ? [] : [{ ...head(task.id), kind: 'task.set', group: 'done', base: task.seq,
    value: { status: task.status, percent, done_on: task.status === 'done' ? task.done_on ?? null : null } } as TuOp];
}
/**
 * 시간표 블록의 끝냄 (PC time grid block actions, decided 11/30): the same commands the list sends for one tap.
 * A task with 진행률·목표 (or an open 하는 중) rings like the record ring (ringTask: fills to the goal and ends); a check task
 * is marked done like 자세히's check. `check` tells the caller to show the plain "끝냈어요" notice with 다시 끝내기.
 */
export function taskFinishOps(task: TuTask, records: readonly TuDayRecord[], today: string): { ops: TuOp[]; notice: string | null; check: boolean } {
  const view = sheetTaskView(task, records, today);
  if (view.mode === 'check') {
    const op = { ...head(task.id), kind: 'task.set', group: 'done', base: task.seq, value: { status: 'done', percent: 100, done_on: today } } as TuOp;
    return { ops: checkCommand([op]), notice: null, check: true };
  }
  const result = ringResult(view);
  const dayRec = records.find(r => !r.deleted_at && r.day === today);
  const base = Math.max(task.seq, dayRec?.seq ?? 0);
  const ops = view.mode === 'pct'
    ? taskPercentOps(task, view, result, today, base)
    : [taskRecordOp(task, base, today, view, { kind: 'set', result })].filter((op): op is TuOp => !!op);
  return { ops, notice: result.notice ?? null, check: false };
}
/** 시간표 블록의 끝냄 for a repeat occurrence: what 자세히's 이번 회차 끝냄 sends (occ.put; a goal fills and ends). */
export function occurrenceFinishOps(repeat: TuRepeat, occurrence: TuOccurrence | undefined, day: string, today: string): { ops: TuOp[]; notice: string | null } {
  const view = occurrenceView(repeat, occurrence, 'day');
  if (view.mode === 'check') return { ops: [buildOccurrenceCheckOp(repeat, day, true, today, occurrence)], notice: null };
  const result = ringResult(view);
  const op = occurrenceRecordOp(repeat, occurrence, day, view, { kind: 'set', result }, today);
  return { ops: op ? [op] : [], notice: result.notice ?? null };
}
