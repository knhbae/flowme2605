// Pure command builders for Time Blocks UI (T3 — phone & PC timetables).
// Lazy-loaded with timetable UI/actions; wraps model/time-blocks.ts builders with UI eligibility,
// 5-minute span validation, promotion on main-slot removal, and Korean notice strings.
import { localToday } from '../compute/dates';
import { DAY_MINUTES, formatTimeMinutes, parseTimeMinutes, readTaskDuration } from '../compute/line-time';
import { BLOCK_SNAP_MINUTES, canPlaceBlockOnDay } from '../compute/time-block-ui';
import { blockDurationMinutes, formatDurationMinutes } from '../compute/time-grid';
import { euroRo, monthDay } from '../compute/today-d4';
import { newOpId, newTimeBlockId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuStore } from '../model/store-port';
import {
  changeBlockOps, placeBlockOps, promoteBlockOps, removeBlockOps, taskSlots,
  TIME_BLOCK_LIMITS, validBlockSpan, type TuTimeBlock,
} from '../model/time-blocks';
import type { TuTask } from '../model/types';
import { checkCommand } from './commands';

export type TimeBlockStoreData = Pick<TuStore, 'getTask' | 'getTasks' | 'getFolders' | 'deviceId'> & Partial<Pick<TuStore, 'getTimeBlocks'>>;

export type TimeBlockCmdResult =
  | { ok: true; ops: TuOp[]; notice: string; undo: boolean; slotKind: 'main' | 'block'; blockId?: string }
  | { ok: false; reason: 'missing' | 'done' | 'paused' | 'day' | 'limit' | 'midnight' | 'noop' | 'off' | 'subtask'; message?: string };

const MIDNIGHT_MSG = '24:00을 넘을 수 없어요';

function defaultBlockMinutes(task: Pick<TuTask, 'own_values'>, startMin: number, explicit?: number): number {
  const info = readTaskDuration(task.own_values);
  const raw = explicit ?? (info.kind !== 'unknown' ? info.minutes : TIME_BLOCK_LIMITS.defaultMinutes);
  const snapped = Math.round(raw / BLOCK_SNAP_MINUTES) * BLOCK_SNAP_MINUTES;
  const clamped = Math.max(TIME_BLOCK_LIMITS.minMinutes, Math.min(TIME_BLOCK_LIMITS.maxMinutes, snapped));
  void startMin;
  return clamped;
}

/**
 * Places a task on `(day, startMin)`:
 * - One-day task on its own day with no representative time yet (and `!forceBlock`) → sets `do_time` (`task.move`).
 * - Otherwise (already has `do_time`, `forceBlock`, `week`/`month`/`year`/`none`, or `하는 중` on another day) →
 *   adds a `block.put` row in `tu_time_blocks_v1` WITHOUT mutating `do_unit`/`do_date`!
 */
export function buildPlaceTaskSlot(
  data: TimeBlockStoreData,
  taskId: string,
  day: string,
  startMin: number,
  today = localToday(),
  opts: { forceBlock?: boolean; minutes?: number; mode?: 'place' | 'extra' } = {},
): TimeBlockCmdResult {
  const task = data.getTask(taskId);
  if (!task || task.deleted_at) return { ok: false, reason: 'missing' };
  if (task.parent_id) return { ok: false, reason: 'subtask' };
  const blocks = data.getTimeBlocks?.() ?? [];
  const check = canPlaceBlockOnDay(task, blocks, day);
  if (!check.ok) return { ok: false, reason: check.reason, message: check.message };

  const canUseMain = !opts.forceBlock
    && task.do_unit === 'day'
    && task.do_date === day
    && parseTimeMinutes(task.do_time) === null;

  const minutes = canUseMain
    ? Math.max(TIME_BLOCK_LIMITS.minMinutes, Math.min(TIME_BLOCK_LIMITS.maxMinutes, Math.round(opts.minutes ?? defaultTaskSlotMinutes(task))))
    : defaultBlockMinutes(task, startMin, opts.minutes);
  if (!validBlockSpan(startMin, minutes)) {
    return { ok: false, reason: 'midnight', message: MIDNIGHT_MSG };
  }

  const time = formatTimeMinutes(startMin);

  if (canUseMain) {
    const ops = checkCommand([{
      kind: 'task.move',
      id: task.id,
      opId: newOpId(),
      at: Date.now(),
      base: task.seq,
      today,
      to: { do_unit: 'day', do_date: day, do_time: time },
      sort_key: task.sort_key,
    }]);
    return {
      ok: true,
      ops,
      notice: `${time}에 놓았어요`,
      undo: true,
      slotKind: 'main',
    };
  }

  const blockId = newTimeBlockId();
  const rawOps = placeBlockOps(task, blockId, day, startMin, minutes);
  if (!rawOps.length) return { ok: false, reason: 'off', message: '시간 조각을 저장할 수 없어요' };
  const ops = checkCommand(rawOps);
  const isExtra = opts.mode === 'extra' || check.currentSlots > 0;
  return {
    ok: true,
    ops,
    notice: isExtra ? `${time}에 한 칸 더 놓았어요` : `${time}에 놓았어요`,
    undo: true,
    slotKind: 'block',
    blockId,
  };
}

/** Moves an existing `tu_time_blocks_v1` block to `(toDay, toStartMin)`. Checks day eligibility & target day 4/day limit. */
export function buildMoveTimeBlock(
  data: TimeBlockStoreData,
  block: TuTimeBlock,
  toDay: string,
  toStartMin: number,
  mode: 'move' | 'shift' = 'move',
): TimeBlockCmdResult {
  const task = data.getTask(block.target_id);
  if (!task || task.deleted_at) return { ok: false, reason: 'missing' };
  if (task.status !== 'open') return { ok: false, reason: 'done' };
  if (toDay === block.day && toStartMin === block.start_min) return { ok: false, reason: 'noop' };

  const blocks = data.getTimeBlocks?.() ?? [];
  const check = canPlaceBlockOnDay(task, blocks, toDay, { ignoreBlockId: block.id });
  if (!check.ok) return { ok: false, reason: check.reason, message: check.message };
  if (!validBlockSpan(toStartMin, block.minutes)) {
    return { ok: false, reason: 'midnight', message: MIDNIGHT_MSG };
  }

  const rawOps = changeBlockOps(block, { day: toDay, start: toStartMin });
  if (!rawOps.length) return { ok: false, reason: 'noop' };
  const ops = checkCommand(rawOps);
  const time = formatTimeMinutes(toStartMin);
  const sameDay = toDay === block.day;
  const notice = mode === 'shift'
    ? ''
    : sameDay
      ? `${time}${euroRo(time)} 옮겼어요`
      : `${monthDay(toDay)} ${time}${euroRo(time)} 옮겼어요`;
  return {
    ok: true,
    ops,
    notice,
    undo: mode !== 'shift',
    slotKind: 'block',
    blockId: block.id,
  };
}

/** Resizes an existing `tu_time_blocks_v1` block (5–1440 min, within 24:00). */
export function buildResizeTimeBlock(
  data: TimeBlockStoreData,
  block: TuTimeBlock,
  minutes: number,
  mode: 'resize' | 'chip' = 'resize',
): TimeBlockCmdResult {
  const task = data.getTask(block.target_id);
  if (!task || task.deleted_at) return { ok: false, reason: 'missing' };
  if (task.status !== 'open') return { ok: false, reason: 'done' };
  const mins = Math.round(minutes);
  if (mins === block.minutes) return { ok: false, reason: 'noop' };
  if (!validBlockSpan(block.start_min, mins)) {
    return { ok: false, reason: 'midnight', message: MIDNIGHT_MSG };
  }
  const rawOps = changeBlockOps(block, { minutes: mins });
  if (!rawOps.length) return { ok: false, reason: 'noop' };
  const ops = checkCommand(rawOps);
  const label = formatDurationMinutes(mins);
  const title = task.title.trim() || '할 일';
  return {
    ok: true,
    ops,
    notice: mode === 'chip' ? '' : `${title} 이 칸 길이를 ${label}${euroRo(label)} 바꿨어요`,
    undo: mode !== 'chip',
    slotKind: 'block',
    blockId: block.id,
  };
}

/**
 * Removes one slot of a task:
 * - For a `block` slot: deletes that block only (`removeBlockOps`).
 * - For a `main` slot (`do_time`): if other live blocks remain on `day`, promotes the earliest block to `do_time`
 *   in one undoable command (`promoteBlockOps`); otherwise clears `do_time` (`task.move`).
 */
export function buildRemoveTaskSlot(
  data: TimeBlockStoreData,
  taskId: string,
  slot: { kind: 'main'; day: string; baseSeq?: number } | { kind: 'block'; block: TuTimeBlock },
  today = localToday(),
): TimeBlockCmdResult {
  const task = data.getTask(taskId);
  if (!task || task.deleted_at) return { ok: false, reason: 'missing' };
  if (task.parent_id) return { ok: false, reason: 'subtask' };
  const blocks = data.getTimeBlocks?.() ?? [];

  if (slot.kind === 'block') {
    const rawOps = removeBlockOps(slot.block);
    if (!rawOps.length) return { ok: false, reason: 'noop' };
    const ops = checkCommand(rawOps);
    const remaining = taskSlots(task, blocks.filter(b => b.id !== slot.block.id), slot.block.day).length;
    const notice = remaining > 0
      ? '이 칸 시간을 뺐어요'
      : `시간을 뺐어요 · ${slot.block.day === today ? '오늘' : monthDay(slot.block.day)} 목록에 있어요`;
    return { ok: true, ops, notice, undo: true, slotKind: 'block', blockId: slot.block.id };
  }

  // Removing representative time (`main`)
  const promoted = promoteBlockOps(task, blocks, today);
  if (promoted.length) {
    const patched = slot.baseSeq !== undefined
      ? promoted.map(op => ((op.kind === 'task.move' || op.kind === 'task.set') && op.id === task.id ? { ...op, base: slot.baseSeq! } : op))
      : promoted;
    const ops = checkCommand(patched);
    return { ok: true, ops, notice: '이 칸 시간을 뺐어요', undo: true, slotKind: 'main' };
  }

  if (parseTimeMinutes(task.do_time) === null) return { ok: false, reason: 'noop' };
  const ops = checkCommand([{
    kind: 'task.move',
    id: task.id,
    opId: newOpId(),
    at: Date.now(),
    base: slot.baseSeq ?? task.seq,
    today,
    to: { do_unit: task.do_unit, do_date: task.do_date, do_time: null },
    sort_key: task.sort_key,
  }]);
  return {
    ok: true,
    ops,
    notice: `시간을 뺐어요 · ${slot.day === today ? '오늘' : monthDay(slot.day)} 목록에 있어요`,
    undo: true,
    slotKind: 'main',
  };
}

/** Counts `block.delete` ops generated by a move (for the toast "나눠 둔 시간 N개는 뺐어요"). */
export function droppedBlocksNotice(ops: readonly TuOp[]): string | null {
  const n = ops.filter(op => op.kind === 'block.delete').length;
  return n > 0 ? `나눠 둔 시간 ${n}개는 뺐어요` : null;
}

/** Resolves effective duration in minutes for placing a task's new slot. */
export function defaultTaskSlotMinutes(task: Pick<TuTask, 'own_values'>): number {
  return blockDurationMinutes(readTaskDuration(task.own_values));
}

/** Validates whether a slot at `(startMin, minutes)` fits before 24:00. */
export function fitsDay(startMin: number, minutes: number): boolean {
  return startMin >= 0 && minutes >= TIME_BLOCK_LIMITS.minMinutes && startMin + minutes <= DAY_MINUTES;
}
