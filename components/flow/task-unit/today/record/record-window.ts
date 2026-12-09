// 다음 묶음 C · D · F (next-batch-v2.1 C②·C③·D②·D③·D④·F②, record-one-place-v1): one record window per task. A 하위 할 일 has
// no window of its own: its records stay under its own id (tu_day_records_v1, tu_record_notes_v1) and are gathered here, one
// line per 하위 per day, with its name on the line. The window opens with a step chosen ('전체' = the task itself), writes
// only what changed when it closes, and one notice takes all of it back (store.undoGroup). The pure part lives here.
import { daysBetween, localToday, weekday } from '../../../../../lib/flow/task-unit/compute/dates';
import { checkless, rowMark } from '../../../../../lib/flow/task-unit/model/event-read';
import { amountText, setAmount, type RecordView } from '../../../../../lib/flow/task-unit/compute/record-kind';
import { slashDay } from '../../../../../lib/flow/task-unit/compute/today-d4';
import { newOpId } from '../../../../../lib/flow/task-unit/model/ids';
import { ongoingOf } from '../../../../../lib/flow/task-unit/model/ongoing-read';
import type { TuOp } from '../../../../../lib/flow/task-unit/model/ops';
import {
  nextRecordValues, noteAt, noteFields, recordValueText, sameRecordValues, smallPercent, type TuRecordValues,
} from '../../../../../lib/flow/task-unit/model/record-extra';
import { compareOrder } from '../../../../../lib/flow/task-unit/model/sort-key';
import type { RecordNote } from '../../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import { readGoal } from '../../../../../lib/flow/task-unit/model/task-extra';

import type { TuDayRecord, TuTask } from '../../../../../lib/flow/task-unit/model/types';
import { recordNoteOp, taskPercentOps, taskRecordOp, taskView } from './record-model';

export type WindowData = Pick<TuStore, 'getTask' | 'getTasks' | 'getDayRecords' | 'getRecordNotes'>;
const WEEKDAY = '월화수목금토일';
/** "12/7 (월)". */
export const dayWithWeekday = (day: string) => slashDay(day) + ' (' + WEEKDAY[weekday(day) - 1] + ')';
const live = (t: TuTask | undefined): t is TuTask => !!t && !t.deleted_at;
const subsOf = (data: WindowData, id: string) => data.getTasks().filter(t => t.parent_id === id && !t.deleted_at).sort(compareOrder);

/**
 * Where the window for `id` opens: a 하위 할 일 under a live task opens that task's window with it chosen; a done task (or a
 * done 하위) opens on its done day's line (F②, `retro`). Null when the task is gone.
 */
export function windowTarget(data: WindowData, id: string): { rootId: string; step: string; retro: string | null } | null {
  const task = data.getTask(id);
  if (!live(task)) return null;
  const above = task.parent_id ? data.getTask(task.parent_id) : undefined;
  const root = live(above) ? above : task;
  const retro = task.status === 'done' && !!task.done_on ? task.id : null;
  return { rootId: root.id, step: root.id !== task.id && task.status === 'open' ? task.id : root.id, retro };
}

/** The chips of '오늘 어디까지': '전체' (the task itself), then its 하위 할 일 still open, in order (C③: finished ones drop out). */
export function windowSteps(data: WindowData, rootId: string): { id: string; label: string }[] {
  return [{ id: rootId, label: '전체' },
    ...subsOf(data, rootId).filter(t => t.status === 'open' && !checkless(t)).map(t => ({ id: t.id, label: t.title.trim() || '제목 없음' }))];
}

/** The window's view of a task: its own record kind, a check written as a percent (C: a check task may carry a % beside it). */
export function windowView(task: TuTask, records: readonly TuDayRecord[], today: string): RecordView {
  const view = taskView(task, records, today);
  return view.mode === 'check' ? { mode: 'pct', goal: null, amount: task.percent, period: 'task', done: task.status === 'done' } : view;
}

/** The head's second line: '하는 중 · 12/5 시작 · 3일째', '끝냄 · 12/7', '마감 12/11' or '할 일'. */
export function windowStatus(task: TuTask, today: string): string {
  const ongoing = task.status === 'open' ? ongoingOf(task) : null;
  if (ongoing) {
    const start = ongoing.started_on > today ? today : ongoing.started_on;
    return ongoing.mode === 'paused' ? '잠시 멈춤 · ' + slashDay(start) + ' 시작'
      : '하는 중 · ' + slashDay(start) + ' 시작 · ' + (Math.round(daysBetween(start, today)) + 1) + '일째';
  }
  if (task.status === 'done') return '끝냄' + (task.done_on ? ' · ' + slashDay(task.done_on) : '');
  return task.due_date ? '마감 ' + slashDay(task.due_date) : '할 일';
}

/** C②: '하위 1/3 · ✓ 자료 조사 · 초안 40% · 리허설'; past three, the open ones only, then '…' (C③). Null without any. */
export function kidLine(data: WindowData, rootId: string): string | null {
  const subs = subsOf(data, rootId);
  if (!subs.length) return null;
  const done = subs.filter(t => t.status === 'done').length;
  const name = (t: TuTask) => t.title.trim() || '제목 없음';
  const openText = (t: TuTask) => { const p = smallPercent(t); return name(t) + (p !== null ? ' ' + p + '%' : ''); };
  const open = subs.filter(t => t.status === 'open');
  const items = subs.length <= 3
    ? subs.map(t => t.status === 'done' ? '✓ ' + name(t) : t.status === 'open' ? openText(t) : name(t))
    : [...open.slice(0, 3).map(openText), ...(open.length > 3 ? ['…'] : [])];
  return ['하위 ' + done + '/' + subs.length, ...items].join(' · ');
}

export type WindowLine = {
  key: string; id: string; day: string; root: boolean;
  /** '전체' or the 하위 할 일's name. */
  tag: string;
  /** '40% · 서론과 목차까지', '끝냄 · 수월 · 출처 세 곳 대조'. */
  text: string;
  /** The number of that day, read only ('45%', '3/8잔'); null without one. */
  value: string | null;
  done: boolean;
  fields: TuRecordValues;
  version: string | null;
  /** F③: the day a line was written later than its own day ('12/8'), else null. */
  appended: string | null;
};
const localDayOf = (iso: string | null | undefined) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? localToday(new Date(t)) : null; };
function valueOf(task: TuTask, rec: TuDayRecord | undefined): string | null {
  if (!rec) return null;
  const goal = readGoal(task.own_values);
  if (goal && goal.unit !== '%') return rec.amount != null ? amountText({ mode: 'goal', goal, amount: rec.amount, period: 'task', done: false }) : null;
  const pct = goal ? rec.amount ?? rec.percent : rec.percent;
  return pct != null && pct > 0 ? Math.round(pct) + '%' : null;
}

/** One line's words: '끝냄', the number, the feel, the line ('끝냄 · 수월 · 출처 세 곳 대조', '40% · 서론과 목차까지'). */
export function composeLine(done: boolean, value: string | null, fields: TuRecordValues): string {
  return [done ? '끝냄' : '', value ?? '', fields.feel ? recordValueText('feel', fields.feel) : '', fields.note ?? ''].filter(Boolean).join(' · ');
}

/**
 * Every record of the task and its 하위 할 일 up to today, one line per task per day, newest day first (the task itself before
 * its 하위 on one day). A done day reads '끝냄', with its feel and line; a day with nothing written is left out.
 */
export function gatherRecords(data: WindowData, rootId: string, today: string): WindowLine[] {
  const root = data.getTask(rootId);
  if (!live(root)) return [];
  const notes = data.getRecordNotes(), out: { line: WindowLine; order: number }[] = [];
  const tasks = [root, ...subsOf(data, rootId)];
  tasks.forEach((task, order) => {
    const records = data.getDayRecords(task.id).filter(r => !r.deleted_at && r.day <= today);
    const own = notes.filter(n => n.target_type === 'task' && n.target_id === task.id && !n.deleted_at && n.day <= today);
    const days = new Set([...records.map(r => r.day), ...own.map(n => n.day)]);
    if (task.status === 'done' && task.done_on && task.done_on <= today) days.add(task.done_on);
    for (const day of days) {
      const rec = records.find(r => r.day === day), note: RecordNote | undefined = own.find(n => n.day === day);
      const fields = noteFields(note, rec?.ext);
      const done = task.status === 'done' && task.done_on === day;
      const raw = valueOf(task, rec), value = done && raw === '100%' ? null : raw;
      const text = composeLine(done, value, fields);
      if (!text) continue;
      const written = localDayOf(note?.updated_at);
      out.push({ order, line: { key: task.id + ':' + day, id: task.id, day, root: order === 0, tag: order === 0 ? '전체' : task.title.trim() || '제목 없음',
        text, value, done, fields, version: note?.version ?? null, appended: written && written > day ? written : null } });
    }
  });
  return out.sort((a, b) => b.line.day.localeCompare(a.line.day) || a.order - b.order).map(x => x.line);
}

/** What one step had when the window opened: the number and its version, today's note row, the view. */
export type StepOpened = { amount: number; base: number; recordBase: number; noteVersion: string | null; fields: TuRecordValues; view: RecordView };
export function openStep(data: WindowData, id: string, today: string): StepOpened | null {
  const task = data.getTask(id);
  if (!live(task)) return null;
  const records = data.getDayRecords(id), todayRec = records.find(r => !r.deleted_at && r.day === today);
  const view = windowView(task, records, today);
  const note = noteAt(data.getRecordNotes(), 'task', id, today);
  const base = Math.max(task.seq, todayRec?.seq ?? 0);
  return { amount: view.amount, base, recordBase: base, noteVersion: note?.version ?? null, fields: noteFields(note, todayRec?.ext), view };
}

/**
 * The steps' starting points after a save in the middle (pagehide, a button that leaves) (fix2, Codex closure reply68): only
 * what that save sent moves — a number it sent starts again from the step as it now reads, today's line it sent from its own
 * values and version. Everything it did not send keeps what it held when the window opened, so another device's line that
 * arrived in between is never taken for this window's and written over at 완료.
 */
export function stepsAfterSave(data: WindowData, opened: Readonly<Record<string, StepOpened>>, sent: WindowPlan, today: string): Record<string, StepOpened> {
  const next = { ...opened };
  for (const k of sent.kinds) {
    if (k.kind !== 'root-value' && k.kind !== 'step-value') continue;
    const was = next[k.id], now = openStep(data, k.id, today);
    if (was && now) next[k.id] = { ...now, fields: was.fields, noteVersion: was.noteVersion };
  }
  for (const op of sent.commands.flat())
    if ((op.kind === 'note.put' || op.kind === 'note.delete') && op.target === 'task' && op.day === today && next[op.id])
      next[op.id] = { ...next[op.id], fields: op.kind === 'note.put' ? op.values : {}, noteVersion: op.opId };
  return next;
}

/** What one line's row held when its editing started (fix1 P0-1): closing compares with it and sends it as the version. */
export type LineOpened = { id: string; day: string; fields: TuRecordValues; version: string | null };
export type WindowEdit = {
  /** The steps the person touched: the number and the line typed for today. */
  steps: Record<string, { amount: number; note: string }>;
  /** base: the task's seq when the memo was shown (another device's memo since then is a conflict, never overwritten). */
  memo?: { opened: string; text: string; base?: number };
  /** Earlier lines changed in place (D④): the line's text, or removed, over the row as it was when editing started. */
  past?: Record<string, { note: string; remove?: boolean; opened?: LineOpened }>;
  /** F②: the done day's line of a finished task (feel and text), over the row as it was when the window opened. */
  retro?: { id: string; day: string; feel: string | null; note: string; opened?: LineOpened };
};
/** The row of a task's line on `day` as it is now: what editing starts from (fix1 P0-1). */
export function lineOpened(data: Pick<WindowData, 'getRecordNotes' | 'getDayRecords'>, id: string, day: string): LineOpened {
  const row = noteAt(data.getRecordNotes(), 'task', id, day);
  return { id, day, fields: noteFields(row, data.getDayRecords(id).find(r => !r.deleted_at && r.day === day)?.ext), version: row?.version ?? null };
}
export type WindowSaveKind = 'root-value' | 'step-value' | 'retro' | 'line' | 'line-removed' | 'past' | 'past-removed' | 'memo';
export type WindowPlan = { commands: TuOp[][]; kinds: { kind: WindowSaveKind; id: string; day?: string; amount?: string }[] };
const head = (id: string) => ({ id, opId: newOpId(), at: Date.now() });

/**
 * D③: the commands for what changed since the window opened, one command per change (each its own undo entry); nothing for
 * what is unchanged. A number goes on today only (a past day's number is read only: record.put sets the task's own percent
 * from any day). Each line carries the fields its row keeps (feel with note, note.put replaces the whole row).
 * fix1 P0-1: every part (the number, a line, the done day's line, an earlier line, the memo) is compared with what it held
 * when its editing started and goes with that version as its base; a part left alone is never sent, so another device's
 * change since then is never written over (the server keeps theirs: the usual conflict notice).
 */
export function planWindow(data: WindowData, input: { rootId: string; today: string; opened: Record<string, StepOpened>; lines: readonly WindowLine[]; edit: WindowEdit }): WindowPlan {
  const { rootId, today, opened, lines, edit } = input;
  const commands: TuOp[][] = [], kinds: WindowPlan['kinds'] = [];
  for (const [id, draft] of Object.entries(edit.steps)) {
    const task = data.getTask(id), o = opened[id];
    if (!live(task) || !o) continue;
    if (draft.amount !== o.amount) {
      const result = setAmount(o.view, draft.amount);
      const ops = o.view.mode === 'pct'
        ? taskPercentOps(task, o.view, { amount: result.amount, done: result.done }, today, o.base)
        : [taskRecordOp(task, o.recordBase, today, o.view, { kind: 'set', result, from: o.amount, base: o.base })].filter((op): op is TuOp => !!op);
      if (ops.length) {
        commands.push(ops);
        kinds.push({ kind: id === rootId ? 'root-value' : 'step-value', id, amount: amountText({ ...o.view, amount: result.amount }) });
      }
    }
    const next = nextRecordValues(o.fields, 'note', draft.note);
    if (!sameRecordValues(o.fields, next)) {
      const op = recordNoteOp('task', id, today, o.noteVersion, next ?? null, true);
      if (op) { commands.push([op]); kinds.push({ kind: next?.note ? 'line' : 'line-removed', id, day: today }); }
    }
  }
  if (edit.retro) {
    const { id, day, feel, note } = edit.retro;
    const was = edit.retro.opened ?? lineOpened(data, id, day);
    let next = nextRecordValues(was.fields, 'note', note);
    next = nextRecordValues(next ?? {}, 'feel', feel ?? '');
    if (!sameRecordValues(was.fields, next)) {
      const op = recordNoteOp('task', id, day, was.version, next ?? null, true);
      if (op) { commands.push([op]); kinds.push({ kind: 'retro', id, day }); }
    }
  }
  for (const [key, change] of Object.entries(edit.past ?? {})) {
    const line = lines.find(l => l.key === key);
    const was = change.opened ?? (line ? { id: line.id, day: line.day, fields: line.fields, version: line.version } : null);
    if (!was) continue;
    const next = change.remove ? null : nextRecordValues(was.fields, 'note', change.note);
    if (sameRecordValues(was.fields, next)) continue;
    const op = recordNoteOp('task', was.id, was.day, was.version, next, true);
    if (op) { commands.push([op]); kinds.push({ kind: next ? 'past' : 'past-removed', id: was.id, day: was.day }); }
  }
  if (edit.memo && edit.memo.text.trim() !== edit.memo.opened.trim()) {
    const task = data.getTask(rootId);
    if (live(task)) {
      commands.push([{ ...head(rootId), kind: 'task.set', group: 'memo', base: edit.memo.base ?? task.seq, value: { memo: edit.memo.text.trim() ? edit.memo.text : null } } as TuOp]);
      kinds.push({ kind: 'memo', id: rootId });
    }
  }
  return { commands, kinds };
}

/**
 * The one notice after closing (D③): the first change in this order names it — the task's number ('오늘 기록을 저장했어요 ·
 * 60%'), a step's ('초안 40%를 저장했어요'), the done day's line ('12/7 기록에 덧붙였어요'), today's line, an earlier line, the
 * memo. One 되돌리기 takes back everything.
 */
export function windowNotice(data: WindowData, kinds: WindowPlan['kinds']): string {
  const order: WindowSaveKind[] = ['root-value', 'step-value', 'retro', 'line', 'line-removed', 'past', 'past-removed', 'memo'];
  const first = [...kinds].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0];
  if (!first) return '';
  const name = data.getTask(first.id)?.title.trim() || '할 일';
  switch (first.kind) {
    case 'root-value': return '오늘 기록을 저장했어요 · ' + first.amount;
    case 'step-value': return name + ' ' + first.amount + '를 저장했어요';
    case 'retro': return slashDay(first.day!) + ' 기록에 덧붙였어요';
    case 'line': return '한 줄을 기록했어요';
    case 'line-removed': return '한 줄을 지웠어요';
    case 'past': return slashDay(first.day!) + ' 기록을 고쳤어요';
    case 'past-removed': return slashDay(first.day!) + ' 기록을 지웠어요';
    case 'memo': return '메모를 저장했어요';
  }
}

/** The rows a saved window touched (its notice waits on them). */
export const windowTrack = (rootId: string, kinds: WindowPlan['kinds']) => [...new Set([rootId, ...kinds.map(k => k.id)])];
/** F③: the date line on a done day's row says when a later line was added. */
export const appendedText = (day: string | null) => day ? slashDay(day) + '에 덧붙임' : null;
/** F③: the day a task's line for `day` was last written, when later than that day (지난 날 rows); else null. */
export function appendedOn(data: Pick<WindowData, 'getRecordNotes'>, id: string, day: string | null | undefined): string | null {
  if (!day) return null;
  const written = localDayOf(noteAt(data.getRecordNotes(), 'task', id, day)?.updated_at);
  return written && written > day ? written : null;
}
