// Pure command builders for the PC time grid (drag drops and duration chip picks).
// Reuses the existing task.move / transferTasks and task.set(extra) + checkCommand + base-version rules.
import { localToday } from '../compute/dates';
import { euroRo, monthDay } from '../compute/today-d4';
import {
  blockDurationMinutes, DAY_MINUTES, exceedsMidnight, FLOW_DRAG_TIP, formatDurationMinutes,
  isDurationChipExceedingMidnight, isImportedFlowTask, MIN_DURATION_MINUTES, parseTimeMinutes,
  readTaskDuration, REPEAT_DRAG_TIP,
} from '../compute/time-grid';
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuStore } from '../model/store-port';
import { nextExtra, readExtra } from '../model/task-extra';
import type { TuTask } from '../model/types';
import { checkCommand, transferTasks } from './commands';

type StoreData = Pick<TuStore, 'getTask' | 'getTasks' | 'getFolders' | 'deviceId'>;

export type TimeGridDragSource =
  | { kind: 'task'; id: string; baseSeq?: number; originDay?: string | null }
  | { kind: 'repeat'; repeatId: string; day: string };

export type TimeGridDropTarget =
  | { kind: 'set-time'; day: string; time: string }
  | { kind: 'clear-time'; day: string };

export type TimeGridDropResult =
  | { ok: true; ops: TuOp[]; notice: string; sub?: string; view?: string }
  | { ok: false; reason: 'repeat' | 'flow' | 'missing' | 'subtask' | 'midnight' | 'noop'; message?: string };

export type DurationChipResult =
  | { ok: true; ops: TuOp[]; notice: string }
  | { ok: false; reason: 'missing' | 'goal' | 'midnight' | 'noop' };

export type DurationResizeResult =
  | { ok: true; ops: TuOp[]; notice: string; label: string }
  | { ok: false; reason: 'missing' | 'flow' | 'goal' | 'bounds' | 'noop' };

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

    const notice = sameDay
      ? (curTime ? `${title} 시간을 ${targetTime}${euroRo(targetTime)} 옮겼어요` : `${title} 시간을 ${targetTime}${euroRo(targetTime)} 정했어요`)
      : `${monthDay(drop.day)} ${targetTime}${euroRo(targetTime)} 옮겼어요`;
    return {
      ok: true,
      ops,
      notice,
      ...(sameDay ? {} : { sub: `“${title}”`, view: drop.day }),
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

  const dayText = monthDay(drop.day);
  const notice = sameDay
    ? `${title} 시간을 뺐어요`
    : `${dayText}${euroRo(dayText)} 옮기고 시간을 뺐어요`;
  return {
    ok: true,
    ops,
    notice,
    ...(sameDay ? {} : { sub: `“${title}”`, view: drop.day }),
  };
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
): DurationResizeResult {
  if (!task || task.deleted_at) return { ok: false, reason: 'missing' };
  if (isImportedFlowTask(task)) return { ok: false, reason: 'flow' };
  if (readTaskDuration(task.own_values).kind === 'goal') return { ok: false, reason: 'goal' };
  const mins = Math.round(minutes);
  if (!Number.isFinite(mins) || mins < MIN_DURATION_MINUTES) return { ok: false, reason: 'bounds' };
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
