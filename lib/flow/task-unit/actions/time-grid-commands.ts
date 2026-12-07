// Pure command builders for the PC time grid (drag drops and duration chip picks).
// Reuses the existing task.move / transferTasks and task.set(extra) + checkCommand + base-version rules.
import { localToday } from '../compute/dates';
import { taskRecordMetaInput } from '../compute/record-kind';
import { buildUncheckTaskOp } from '../compute/task-detail';
import { doneText, euroRo, monthDay } from '../compute/today-d4';
import {
  blockDurationMinutes, DAY_MINUTES, exceedsMidnight, FLOW_DRAG_TIP, formatDurationMinutes,
  isDurationChipExceedingMidnight, isImportedFlowTask, MIN_DURATION_MINUTES, parseTimeMinutes,
  readRepeatDuration, readTaskDuration, REPEAT_CHANGED_TIP, REPEAT_CROSS_DAY_TIP, REPEAT_DRAG_TIP,
} from '../compute/time-grid';
import { goalPercent } from '../model/goal';
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOccurrence, TuRepeat } from '../model/stage3';
import type { TuStore } from '../model/store-port';
import { nextExtra, readExtra, readOwnValues, resolveRepeatExtras } from '../model/task-extra';
import type { TuDayRecord, TuTask } from '../model/types';
import { buildOccurrenceCheckOp, buildOccurrenceEditOp } from '../repeat/edit-model';
import { checkCommand, transferTasks } from './commands';
import { seenSeq } from '../store/memory-store';

type StoreData = Pick<TuStore, 'getTask' | 'getTasks' | 'getFolders' | 'deviceId'> & Partial<Pick<TuStore, 'getTimeBlocks'>>;

export type TimeGridDragSource =
  | { kind: 'task'; id: string; baseSeq?: number; originDay?: string | null }
  | { kind: 'repeat'; repeatId: string; day: string };

export type TimeGridDropTarget =
  | { kind: 'set-time'; day: string; time: string }
  | { kind: 'clear-time'; day: string };

export type TimeGridDropResult =
  | { ok: true; ops: TuOp[]; notice: string; sub?: string; view?: string }
  | { ok: false; reason: 'repeat' | 'flow' | 'done' | 'missing' | 'subtask' | 'midnight' | 'noop' | 'changed'; message?: string };

export type DurationChipResult =
  | { ok: true; ops: TuOp[]; notice: string }
  | { ok: false; reason: 'missing' | 'done' | 'goal' | 'midnight' | 'noop' };

export type DurationResizeResult =
  | { ok: true; ops: TuOp[]; notice: string; label: string }
  | { ok: false; reason: 'missing' | 'done' | 'flow' | 'goal' | 'bounds' | 'noop' | 'changed'; message?: string };

export const DELETED_REPEAT_UNCHECK_TIP = '반복이 지워져서 되돌릴 수 없어요';

export type UncheckCommandResult =
  | { ok: true; ops: TuOp[]; notice: string }
  | { ok: false; reason: 'missing' | 'not-done'; message?: string };

function normalizeHM(time: string | null | undefined): string | null {
  if (!time) return null;
  const mins = parseTimeMinutes(time);
  if (mins === null) return null;
  return String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
}

export function patchDropBase(ops: TuOp[], taskId: string, baseSeq: number | undefined): TuOp[] {
  const out: TuOp[] = [];
  for (const op of ops) {
    if (op.kind === 'task.move' && op.id === taskId) {
      out.push(baseSeq !== undefined ? { ...op, base: baseSeq } : op);
    } else if (op.kind === 'task.set' && op.group === 'order') {
      if (op.id === taskId && baseSeq !== undefined) {
        out.push({ ...op, base: baseSeq });
      }
    } else {
      out.push(op);
    }
  }
  return out;
}

/**
 * Builds the ops for dropping a list line or grid block onto a grid slot, all-day row, or list date head.
 * - Repeat occurrences are refused with the exact Korean guidance message.
 * - Drops whose block end would pass 24:00 (or >= 23:30 for unknown duration) are refused (snap back).
 * - Same-day time changes keep `row.sort_key` and emit a single `task.move` with `base` set to the observed seq.
 * - Cross-day moves delegate to `transferTasks` so destination ordering and move records match the date sheet path.
 */
export function buildTimeGridDrop(
  data: StoreData,
  source: TimeGridDragSource,
  drop: TimeGridDropTarget,
  today = localToday(),
): TimeGridDropResult {
  if (source.kind === 'repeat') {
    return { ok: false, reason: 'repeat', message: REPEAT_DRAG_TIP };
  }
  const row = data.getTask(source.id);
  if (!row || row.deleted_at) return { ok: false, reason: 'missing' };
  if (row.parent_id) return { ok: false, reason: 'subtask' };
  if (row.status === 'done') return { ok: false, reason: 'done' };

  const title = row.title.trim() || '할 일';
  const curDay = row.do_unit === 'day' ? row.do_date : null;
  const curTime = normalizeHM(row.do_time);
  const base = source.baseSeq ?? row.seq;
  const sameDay = curDay === drop.day;
  const flowCrossDay = !sameDay || (source.originDay !== undefined && source.originDay !== drop.day);

  // Imported Flow steps cannot move across days from the time grid because import.move does not carry the task's base seq.
  // Same-day time edits remain allowed since they use task.move with base.
  if (isImportedFlowTask(row) && flowCrossDay) {
    return { ok: false, reason: 'flow', message: FLOW_DRAG_TIP };
  }

  if (drop.kind === 'set-time') {
    const startMin = parseTimeMinutes(drop.time);
    if (startMin === null) return { ok: false, reason: 'midnight' };
    const info = readTaskDuration(row.own_values);
    const durForCheck = info.kind === 'unknown' ? null : blockDurationMinutes(info);
    if (exceedsMidnight(startMin, durForCheck)) {
      return { ok: false, reason: 'midnight' };
    }
    const targetTime = normalizeHM(drop.time)!;
    if (curDay === drop.day && curTime === targetTime) {
      return { ok: false, reason: 'noop' };
    }

    let ops: TuOp[];
    if (sameDay) {
      ops = checkCommand([{
        kind: 'task.move',
        id: row.id,
        opId: newOpId(),
        at: Date.now(),
        base,
        today,
        to: { do_unit: 'day', do_date: drop.day, do_time: targetTime },
        sort_key: row.sort_key,
      }]);
    } else {
      ops = checkCommand(patchDropBase(
        transferTasks(data, [row.id], { when: { do_unit: 'day', do_date: drop.day, do_time: targetTime } }, 'move', today),
        row.id,
        source.baseSeq,
      ));
    }
    if (!ops.length) return { ok: false, reason: 'noop' };

    const droppedBlocks = ops.filter(op => op.kind === 'block.delete').length;
    const droppedNote = droppedBlocks > 0 ? `나눠 둔 시간 ${droppedBlocks}개는 뺐어요` : null;
    const notice = sameDay
      ? (curTime ? `${title} 시간을 ${targetTime}${euroRo(targetTime)} 옮겼어요` : `${title} 시간을 ${targetTime}${euroRo(targetTime)} 정했어요`)
      : `${monthDay(drop.day)} ${targetTime}${euroRo(targetTime)} 옮겼어요`;
    const sub = sameDay
      ? (droppedNote ?? undefined)
      : (droppedNote ? `“${title}” · ${droppedNote}` : `“${title}”`);
    return {
      ok: true,
      ops,
      notice,
      ...(sub ? { sub } : {}),
      ...(sameDay ? {} : { view: drop.day }),
    };
  }

  // drop.kind === 'clear-time'
  if (sameDay && curTime === null) {
    return { ok: false, reason: 'noop' };
  }
  let ops: TuOp[];
  if (sameDay) {
    ops = checkCommand([{
      kind: 'task.move',
      id: row.id,
      opId: newOpId(),
      at: Date.now(),
      base,
      today,
      to: { do_unit: 'day', do_date: drop.day, do_time: null },
      sort_key: row.sort_key,
    }]);
  } else {
    ops = checkCommand(patchDropBase(
      transferTasks(data, [row.id], { when: { do_unit: 'day', do_date: drop.day, do_time: null } }, 'move', today),
      row.id,
      source.baseSeq,
    ));
  }
  if (!ops.length) return { ok: false, reason: 'noop' };

  const droppedBlocks = ops.filter(op => op.kind === 'block.delete').length;
  const droppedNote = droppedBlocks > 0 ? `나눠 둔 시간 ${droppedBlocks}개는 뺐어요` : null;
  const dayText = monthDay(drop.day);
  const notice = sameDay
    ? `${title} 시간을 뺐어요`
    : `${dayText}${euroRo(dayText)} 옮기고 시간을 뺐어요`;
  const sub = sameDay
    ? (droppedNote ?? undefined)
    : (droppedNote ? `“${title}” · ${droppedNote}` : `“${title}”`);
  return {
    ok: true,
    ops,
    notice,
    ...(sub ? { sub } : {}),
    ...(sameDay ? {} : { view: drop.day }),
  };
}

/**
 * Builds the op for dropping a repeat occurrence (list row, all-day chip or grid block) on the PC time grid.
 * Only this occurrence's time changes (`occ.put` { time } with base), the same this-only edit the date list's 시간 picker
 * makes; the series and other days keep their time. Moving to another day is refused (a day change detaches the occurrence
 * and stays in the date list). A done, skipped or detached occurrence and a stopped or deleted series are refused.
 * When `baseSeq` (the occurrence seq seen at drag start) no longer matches the occurrence now in the store, another device
 * or tab changed it during the drag: the drop is refused instead of overwriting (the server does not compare time per field).
 */
export function buildRepeatTimeGridDrop(
  repeat: TuRepeat | undefined,
  day: string,
  occurrence: TuOccurrence | undefined,
  drop: TimeGridDropTarget,
  baseSeq?: number,
): TimeGridDropResult {
  if (!repeat || repeat.deleted_at || (repeat.stopped_on && day >= repeat.stopped_on)) return { ok: false, reason: 'missing' };
  if (drop.day !== day) return { ok: false, reason: 'repeat', message: REPEAT_CROSS_DAY_TIP };
  if (occurrence && occurrence.status !== 'open') return { ok: false, reason: 'done' };
  if (baseSeq !== undefined && baseSeq !== (seenSeq(occurrence))) return { ok: false, reason: 'changed', message: REPEAT_CHANGED_TIP };
  const title = (occurrence?.title_snapshot || repeat.title).trim() || '반복';
  const curTime = normalizeHM(occurrence ? occurrence.time : repeat.time);
  const base = baseSeq ?? seenSeq(occurrence);
  if (drop.kind === 'set-time') {
    const startMin = parseTimeMinutes(drop.time);
    if (startMin === null) return { ok: false, reason: 'midnight' };
    const info = readRepeatDuration(repeat.goal, repeat.memo, repeat, occurrence);
    if (exceedsMidnight(startMin, info.kind === 'unknown' ? null : blockDurationMinutes(info))) return { ok: false, reason: 'midnight' };
    const targetTime = normalizeHM(drop.time)!;
    if (curTime === targetTime) return { ok: false, reason: 'noop' };
    const op = buildOccurrenceEditOp(repeat, day, { time: targetTime }, occurrence, base);
    return {
      ok: true,
      ops: [op],
      notice: `${title} 이번 회차만 ${targetTime}${euroRo(targetTime)} ${curTime ? '옮겼어요' : '정했어요'}`,
    };
  }
  if (curTime === null) return { ok: false, reason: 'noop' };
  const op = buildOccurrenceEditOp(repeat, day, { time: null }, occurrence, base);
  return { ok: true, ops: [op], notice: `${title} 이번 회차 시간을 뺐어요` };
}

/**
 * Builds the op for resizing a repeat occurrence's block on the PC time grid: only this occurrence's length changes
 * (`occ.put` { own_values } = the occurrence's own override values + duration; the series' place, cost and other values
 * stay underneath, since occurrence values are merged over the series). Same refusals as the time drop, plus time goals.
 */
export function buildRepeatDurationResizeOp(
  repeat: TuRepeat | undefined,
  day: string,
  occurrence: TuOccurrence | undefined,
  minutes: number,
  baseSeq?: number,
): DurationResizeResult {
  if (!repeat || repeat.deleted_at || (repeat.stopped_on && day >= repeat.stopped_on)) return { ok: false, reason: 'missing' };
  if (occurrence && occurrence.status !== 'open') return { ok: false, reason: 'done' };
  if (baseSeq !== undefined && baseSeq !== (seenSeq(occurrence))) return { ok: false, reason: 'changed', message: REPEAT_CHANGED_TIP };
  if (readRepeatDuration(repeat.goal, repeat.memo, repeat, occurrence).kind === 'goal') return { ok: false, reason: 'goal' };
  const mins = Math.round(minutes);
  if (!Number.isFinite(mins) || mins < MIN_DURATION_MINUTES) return { ok: false, reason: 'bounds' };
  const startMin = parseTimeMinutes(occurrence ? occurrence.time : repeat.time);
  if (startMin !== null && startMin + mins > DAY_MINUTES) return { ok: false, reason: 'bounds' };
  const label = formatDurationMinutes(mins);
  if ((resolveRepeatExtras(repeat, occurrence).duration ?? null) === label) return { ok: false, reason: 'noop' };
  // The occurrence's own override keeps its other keys, 링크 included (readOwnValues).
  const own = { ...readOwnValues(occurrence?.ext?.own_values), duration: label };
  const op = buildOccurrenceEditOp(repeat, day, { own_values: own }, occurrence, baseSeq ?? seenSeq(occurrence));
  const title = (occurrence?.title_snapshot || repeat.title).trim() || '반복';
  return { ok: true, ops: [op], label, notice: `${title} 이번 회차만 ${label}${euroRo(label)} 정했어요` };
}

/**
 * Builds the `task.set` (group: 'extra') op for picking a duration chip ("30분", "1시간", "2시간").
 * Keeps other `own_values` keys intact, refuses tasks with a time goal, and carries `base` for data safety.
 * When `baseDuration` is provided and matches the latest store row's `duration`, other already-synced keys
 * (such as `place`) are merged cleanly against `task.seq`; otherwise `baseSeq` is sent so a stale write
 * never overwrites another device's change.
 */
export function buildDurationChipOp(
  task: TuTask | undefined,
  chip: string,
  baseSeq?: number,
  baseDuration?: string | null,
): DurationChipResult {
  if (!task || task.deleted_at) return { ok: false, reason: 'missing' };
  if (task.status === 'done') return { ok: false, reason: 'done' };
  if (readTaskDuration(task.own_values).kind === 'goal') return { ok: false, reason: 'goal' };
  const clean = chip.trim();
  if (!clean) return { ok: false, reason: 'noop' };
  const startMin = parseTimeMinutes(task.do_time);
  if (startMin !== null && isDurationChipExceedingMidnight(startMin, clean)) {
    return { ok: false, reason: 'midnight' };
  }
  const currentDuration = readExtra(task.own_values).duration ?? null;
  if (currentDuration === clean) return { ok: false, reason: 'noop' };

  const next = nextExtra(task.own_values, 'duration', clean);
  const effectiveBase = baseSeq === undefined
    ? task.seq
    : (baseDuration !== undefined && currentDuration === baseDuration ? task.seq : baseSeq);
  const ops = checkCommand([{
    kind: 'task.set',
    group: 'extra',
    id: task.id,
    opId: newOpId(),
    at: Date.now(),
    base: effectiveBase,
    value: { own_values: next },
  }]);
  const title = task.title.trim() || '할 일';
  return {
    ok: true,
    ops,
    notice: `${title} 걸리는 시간을 ${clean}${euroRo(clean)} 정했어요`,
  };
}

/**
 * Builds the `task.set` (group: 'extra') op for resizing a grid block's bottom edge on PC.
 * - Refuses imported Flow steps, tasks with a time goal (goal defines block length), and out-of-bounds durations (< 15 min or ending past 24:00).
 * - Updates ONLY `own_values.duration`, keeping all other extra keys untouched.
 * - Sends `base` with the exact same stale-guard rule as duration chips.
 */
export function buildDurationResizeOp(
  task: TuTask | undefined,
  minutes: number,
  baseSeq?: number,
  baseDuration?: string | null,
  minMinutes: number = MIN_DURATION_MINUTES,
): DurationResizeResult {
  if (!task || task.deleted_at) return { ok: false, reason: 'missing' };
  if (task.status === 'done') return { ok: false, reason: 'done' };
  if (isImportedFlowTask(task)) return { ok: false, reason: 'flow' };
  if (readTaskDuration(task.own_values).kind === 'goal') return { ok: false, reason: 'goal' };
  const mins = Math.round(minutes);
  if (!Number.isFinite(mins) || mins < minMinutes) return { ok: false, reason: 'bounds' };
  const startMin = parseTimeMinutes(task.do_time);
  if (startMin !== null && startMin + mins > DAY_MINUTES) return { ok: false, reason: 'bounds' };

  const label = formatDurationMinutes(mins);
  const currentDuration = readExtra(task.own_values).duration ?? null;
  if (currentDuration === label) return { ok: false, reason: 'noop' };

  const next = nextExtra(task.own_values, 'duration', label);
  const effectiveBase = baseSeq === undefined
    ? task.seq
    : (baseDuration !== undefined && currentDuration === baseDuration ? task.seq : baseSeq);
  const ops = checkCommand([{
    kind: 'task.set',
    group: 'extra',
    id: task.id,
    opId: newOpId(),
    at: Date.now(),
    base: effectiveBase,
    value: { own_values: next },
  }]);
  const title = task.title.trim() || '할 일';
  return {
    ok: true,
    ops,
    label,
    notice: `${title} 걸리는 시간을 ${label}${euroRo(label)} 정했어요`,
  };
}

/**
 * Unchecks a done task in place (from today's done fold or PC time grid popover), using existing commands with `base`:
 * - Plain check tasks use `buildUncheckTaskOp` (`task.set`, group `'done'`, `base`).
 * - Goal / 진행률 / 여기까지 tasks emit `record.put` with `end: 'open'` and `base` so recorded progress is preserved.
 */
export function buildUncheckTaskCommand(
  task: TuTask | undefined,
  records: readonly TuDayRecord[],
  today = localToday(),
  expectedBase?: number,
): UncheckCommandResult {
  if (!task || task.deleted_at) return { ok: false, reason: 'missing' };
  if (task.status !== 'done') return { ok: false, reason: 'not-done' };
  const base = expectedBase ?? task.seq;
  const title = task.title.trim() || '할 일';
  const meta = taskRecordMetaInput(task, records, today);
  let ops: TuOp[];
  if (meta && meta.view.mode !== 'check') {
    const view = meta.view;
    const at = Date.now();
    if (view.mode === 'pct') {
      ops = checkCommand([{
        kind: 'record.put',
        id: task.id,
        opId: newOpId(),
        at,
        base,
        day: today,
        percent: Math.round(view.amount),
        end: 'open',
      } as TuOp]);
    } else {
      const percent = goalPercent(view.amount, view.goal) ?? task.percent;
      ops = checkCommand([{
        kind: 'record.put',
        id: task.id,
        opId: newOpId(),
        at,
        base,
        day: today,
        percent,
        amount: view.amount,
        end: 'open',
      } as TuOp]);
    }
  } else {
    ops = checkCommand([buildUncheckTaskOp({ id: task.id, seq: base })]);
  }
  return { ok: true, ops, notice: doneText(title, false) };
}

/**
 * Unchecks a done repeat occurrence in place (from today's done fold or PC time grid popover), using `occ.put` with `base`:
 * - Plain check repeats use `buildOccurrenceCheckOp(repeat, day, false, today, occurrence, base)`.
 * - Goal / 여기까지 repeats reopen via `occ.put` with `status: 'open'`, `done_on: null`, `done_kind: null`, preserving amount.
 */
export function buildUncheckRepeatCommand(
  repeat: TuRepeat | undefined,
  day: string,
  occurrence: TuOccurrence | undefined,
  today = localToday(),
  expectedBase?: number,
): UncheckCommandResult {
  if (!repeat || repeat.deleted_at) return { ok: false, reason: 'missing', message: DELETED_REPEAT_UNCHECK_TIP };
  if (occurrence?.status !== 'done') return { ok: false, reason: 'not-done' };
  const base = expectedBase ?? occurrence.seq;
  const title = (occurrence.title_snapshot || repeat.title).trim() || '할 일';
  let op: TuOp;
  if (repeat.goal) {
    const pct = repeat.goal.unit === '%';
    const part = occurrence.done_kind === 'partial';
    const amount = pct
      ? (part && occurrence.amount != null ? Math.min(100, occurrence.amount) : occurrence.percent)
      : (occurrence.amount ?? 0);
    const percent = goalPercent(amount, repeat.goal) ?? occurrence.percent;
    op = {
      kind: 'occ.put',
      id: repeat.id,
      opId: newOpId(),
      at: Date.now(),
      base,
      day,
      value: {
        status: 'open',
        done_on: null,
        done_kind: null,
        percent,
      },
    } as TuOp;
  } else {
    op = buildOccurrenceCheckOp(repeat, day, false, today, occurrence, base);
  }
  const ops = checkCommand([op]);
  return { ok: true, ops, notice: doneText(title, false) };
}
