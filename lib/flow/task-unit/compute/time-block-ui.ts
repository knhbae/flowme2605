// Time Blocks UI pure rules (T3, TIME-BLOCKS-PLAN-v1 §§2–4, user feedback 2026-12-01/02).
// Lazy-loaded by timetable compute/views only — never imported on the initial TuApp / TuLine path.
import { amountAsOf } from './continue-day';
import { amountText, type RecordView } from './record-kind';
import { DAY_MINUTES } from './line-time';
import { readGoal } from '../model/task-extra';
import { readOngoing } from '../model/ongoing-read';
import {
  blockDayAllowed, taskSlots, TIME_BLOCK_LIMITS, type TuTimeBlock,
} from '../model/time-blocks';
import type { TuDayRecord, TuTask } from '../model/types';

/** Drag / resize step granularity for time blocks (5 minutes, per spec & TIME_BLOCK_LIMITS.minMinutes). */
export const BLOCK_SNAP_MINUTES = 5;
/** Blocks >= 45 minutes show the folder name below the title; shorter blocks keep the folder bar only. */
export const BLOCK_FOLDER_MIN_MINUTES = 45;
/** Blocks >= 60 minutes allow 2-line title clamping at 150% text size. */
export const BLOCK_TWO_LINE_MIN_MINUTES = 60;

/** Item #5: show small folder name below block title iff folder exists and block is >= 45 minutes. */
export function blockShowsFolderName(minutes: number, folderName: string | null | undefined): boolean {
  return Boolean(folderName && folderName.trim() && minutes >= BLOCK_FOLDER_MIN_MINUTES);
}

/** Snaps minutes to `step` (default 5 min), clamped to [0, 1440]. */
export function snapBlockMinutes(minutes: number, step = BLOCK_SNAP_MINUTES): number {
  const snapped = Math.round(minutes / step) * step;
  return Math.max(0, Math.min(DAY_MINUTES, snapped));
}

/**
 * Converts a pointer Y position during a block move drag into a snapped start minute (default 5-min step),
 * clamped so the block stays inside [startHour * 60, 1440 - durationMin].
 */
export function dragStartMinutesSnapped(
  pointerY: number,
  gridTop: number,
  grabOffset: number,
  durationMin: number,
  startHour: number,
  hourPx: number,
  step = BLOCK_SNAP_MINUTES,
): number {
  const raw = startHour * 60 + ((pointerY - gridTop - grabOffset) / hourPx) * 60;
  const minStart = startHour * 60;
  const maxStart = Math.max(minStart, DAY_MINUTES - Math.max(TIME_BLOCK_LIMITS.minMinutes, durationMin));
  const snapped = Math.round(raw / step) * step;
  return Math.max(minStart, Math.min(maxStart, snapped));
}

/**
 * Converts a vertical pixel delta during a bottom-edge resize drag into a snapped duration in minutes
 * (default 5-min step, min 5 min, max 1440 - startMin).
 */
export function resizeDurationMinutesSnapped(
  startMin: number,
  initialMinutes: number,
  deltaY: number,
  hourPx: number,
  step = BLOCK_SNAP_MINUTES,
  minMinutes: number = TIME_BLOCK_LIMITS.minMinutes,
): number {
  const maxMinutes = Math.max(minMinutes, DAY_MINUTES - startMin);
  const raw = initialMinutes + (deltaY / hourPx) * 60;
  const snapped = Math.round(raw / step) * step;
  return Math.max(minMinutes, Math.min(maxMinutes, snapped));
}

export type BlockEligibility =
  | { ok: true; currentSlots: number; liveBlocks: number }
  | { ok: false; reason: 'done' | 'paused' | 'day' | 'limit'; message: string };

/**
 * Checks whether a new time slot for `task` may be placed on `day` (Plan §2):
 * - Done/deleted tasks: refused
 * - Paused 하는 중: refused ("잠시 멈춘 일은 다시 시작한 뒤 놓을 수 있어요")
 * - Day rules (`blockDayAllowed`): refused with Korean reason
 * - Max 4 slots per task per day (`TIME_BLOCK_LIMITS.perDay`): refused ("하루에 최대 4칸까지 놓을 수 있어요")
 */
export function canPlaceBlockOnDay(
  task: Pick<TuTask, 'id' | 'do_unit' | 'do_date' | 'do_time' | 'deleted_at' | 'status' | 'ext'>,
  blocks: readonly TuTimeBlock[],
  day: string,
  opts: { ignoreBlockId?: string } = {},
): BlockEligibility {
  if (task.deleted_at || task.status !== 'open') {
    return { ok: false, reason: 'done', message: '끝낸 일은 시간표에 더 놓을 수 없어요' };
  }
  const ongoing = readOngoing(task.ext);
  if (ongoing && ongoing.mode === 'paused') {
    return { ok: false, reason: 'paused', message: '잠시 멈춘 일은 다시 시작한 뒤 놓을 수 있어요' };
  }
  if (!blockDayAllowed(task, day)) {
    const message = task.do_unit === 'week'
      ? '이번 주 안의 날에만 놓을 수 있어요'
      : task.do_unit === 'month'
        ? '이번 달 안의 날에만 놓을 수 있어요'
        : task.do_unit === 'year'
          ? '올해 안의 날에만 놓을 수 있어요'
          : '하루 할 일은 원래 날짜에만 나눠 놓을 수 있어요';
    return { ok: false, reason: 'day', message };
  }
  const filtered = opts.ignoreBlockId ? blocks.filter(b => b.id !== opts.ignoreBlockId) : blocks;
  const slots = taskSlots(task, filtered, day);
  const liveBlocks = filtered.filter(b => !b.deleted_at && b.target_type === 'task' && b.target_id === task.id && b.day === day).length;
  if (slots.length >= TIME_BLOCK_LIMITS.perDay || liveBlocks >= TIME_BLOCK_LIMITS.perDay) {
    return { ok: false, reason: 'limit', message: `하루에 최대 ${TIME_BLOCK_LIMITS.perDay}칸까지 놓을 수 있어요` };
  }
  return { ok: true, currentSlots: slots.length, liveBlocks };
}

/**
 * Plan §4: when a 하는 중 task returns to an ordinary task, existing blocks on days that no longer match
 * its `하는 날` stay visible as faint blocks so the user can remove them from the block sheet.
 */
export function isOrphanBlock(
  task: Pick<TuTask, 'do_unit' | 'do_date' | 'deleted_at' | 'status' | 'ext'>,
  block: Pick<TuTimeBlock, 'day' | 'deleted_at'>,
): boolean {
  if (block.deleted_at || task.deleted_at || task.status !== 'open') return false;
  return !blockDayAllowed(task, block.day);
}

/** "1/2", "2/2" only when the task has more than one slot on that day (Plan §2). */
export function slotFractionLabel(index: number, total: number): string | null {
  return total > 1 ? `${index}/${total}` : null;
}

/**
 * Short progress cue for an open task on the timetable (Item #6 — 50% / goal progress tasks stay clearly identifiable).
 * Returns e.g. "50%", "3/8잔", or null when no progress has been recorded yet.
 */
export function openTaskProgressLabel(
  task: Pick<TuTask, 'status' | 'percent' | 'own_values'>,
  records: readonly TuDayRecord[],
  day: string,
): string | null {
  if (task.status !== 'open') return null;
  const goal = readGoal(task.own_values);
  if (goal && goal.unit !== '%') {
    const amount = amountAsOf(records, day);
    if (amount <= 0) return null;
    const view: RecordView = { mode: 'goal', goal, amount, period: 'task', done: false };
    return amountText(view);
  }
  const pct = task.percent > 0 ? task.percent : 0;
  return pct > 0 ? `${pct}%` : null;
}
