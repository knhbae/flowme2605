// 모바일 시간표 (11/30 사용자 승인, style-mockup/mobile-timetable-v1.html v8): the pure rules behind the phone 오늘 tab's
// one-day timetable — which tasks and repeat occurrences are blocks and which wait for a time, where blocks sit, the strip
// numbers, the 30-minute snapping of a long-press drag and of the sheet's ±30 chips, and the write sheet's folder default.
// Layout and duration reuse the PC time grid (time-grid.ts); the press rule is 옮기기 v2's (move-v2.ts). Lazy (preview parts).
import { pressOutcome } from '../actions/move-v2';
import { isOpenOngoing } from '../model/ongoing-read';
import type { TuOccurrence, TuRepeat } from '../model/stage3';
import { compareOrder } from '../model/sort-key';
import { liveTimeBlocks, taskSlots, TIME_BLOCK_LIMITS, type TuTimeBlock } from '../model/time-blocks';
import type { TuDayRecord, TuFolder, TuTask } from '../model/types';
import { projectRepeats } from '../repeat/projection';
import { weekday } from './dates';
import { taskDoneSummary } from './record-kind';
import { ownDatedTimedOn } from './subtask-date';
import { blockPeriodTail } from './today-window';
import { quickTimes } from './line-input';
import { isOrphanBlock, openTaskProgressLabel } from './time-block-ui';
import {
  blockDurationMinutes, blockedBandStartMinutes, DAY_MINUTES, formatDurationMinutes, formatTimeMinutes, layoutDayBlocks, parseTimeMinutes,
  readRepeatDuration, readTaskDuration, STEP_MINUTES, type DurationInfo,
} from './time-grid';

/** The day starts at 06:00 (mockup); an earlier block pulls the start up to its hour so nothing is hidden. */
export const TT_START_HOUR = 6;
/** 30 minutes = 40px (mockup ROW). */
export const TT_SLOT_PX = 40;
export const TT_HOUR_PX = TT_SLOT_PX * 2;
/** Near the body's top or bottom edge a lifted block scrolls the timetable 8px a frame. */
export const TT_EDGE_PX = 48;
export const TT_EDGE_STEP_PX = 8;
/** The sheet's ±30 chips; a length stays between 30 minutes and 4 hours (mockup). */
export const TT_ADJUST_MIN = 30;
export const TT_MIN_LEN = 30;
export const TT_MAX_LEN = 240;
/** The write sheet's folder follows the previous one only when writing again within 10 minutes (Gemini review, v4). */
export const WRITE_FOLDER_RECENT_MS = 10 * 60 * 1000;
/** A drop's tap that follows the lift is not a block tap. */
export const TT_SUPPRESS_CLICK_MS = 350;
export const TT_NO_FOLDER = '폴더 없음';

type Base = { key: string; title: string; folderId: string | null };
/** A block on the timetable: a timed task (representative do_time or time block, open or done), or a repeat occurrence with a time on this day. */
export type TtTimed = Base & { startMin: number; durationInfo: DurationInfo; done: boolean } & (
  | { kind: 'task'; task: TuTask; slotKind?: 'main' | 'block'; block?: TuTimeBlock; slotIndex?: number; slotTotal?: number; faint?: boolean; progressLabel?: string | null;
    /** 오늘 화면 정리 2 — D3: an own-dated subtask's small second line, '하위 · 위 할 일'. */
    subLabel?: string;
    /** D3: a 이번 주 · 이번 달 · 올해 안에 task's block in its current period ends its time line with '이번 주 안에'. */
    periodLabel?: string | null }
  | { kind: 'repeat'; repeat: TuRepeat; occurrence?: TuOccurrence; day: string });
/** An open task of the day without a time, or today's open repeat occurrence without a time (↻, this occurrence only). */
export type TtUnplaced = Base & (
  | { kind: 'task'; task: TuTask; progressLabel?: string | null }
  | { kind: 'repeat'; repeat: TuRepeat; occurrence?: TuOccurrence; day: string });
export type TtPlaced = TtTimed & { id: string; top: number; height: number; lane: number; lanes: number };

const titleOf = (text: string) => text.trim() || '제목 없음';

/** The day's blocks (main do_time + tu_time_blocks_v1 + own-dated subtasks + repeats) and its open tasks without a time. */
export function timetableDay(input: {
  tasks: readonly TuTask[]; repeats: readonly TuRepeat[]; occurrences: readonly TuOccurrence[];
  paused: ReadonlySet<string>; day: string; today: string;
  timeBlocks?: readonly TuTimeBlock[];
  dayRecords?: (taskId: string) => readonly TuDayRecord[];
}): { timed: TtTimed[]; unplaced: TtUnplaced[] } {
  const { day, today, paused } = input;
  const blocks = input.timeBlocks ?? [];
  const byId = new Map<string, TuTask>();
  for (const t of input.tasks) if (!t.deleted_at) byId.set(t.id, t);
  const liveBlocks = liveTimeBlocks(blocks, id => byId.get(id)).filter(b => b.day === day);
  const hasBlockOnDay = new Set(liveBlocks.map(b => b.target_id));
  const progressOf = (task: TuTask): string | null => {
    const recs = input.dayRecords?.(task.id) ?? [];
    if (task.status === 'done') {
      const s = taskDoneSummary(task, recs, today);
      return s.partial ? s.label : null;
    }
    return openTaskProgressLabel(task, recs, day);
  };
  const timed: TtTimed[] = [], unplacedTasks: TuTask[] = [], unplacedRepeats: TtUnplaced[] = [];
  for (const task of input.tasks) {
    if (task.deleted_at || task.parent_id || task.status === 'skipped') continue;
    // Item #6: deadline-today tasks with no do_date are shown on today's list, so keep them in 시간 없음 unless already placed via a block.
    const dueTodayUndated = day === today && task.do_unit === 'none' && task.status === 'open' && task.due_date === today && !isOpenOngoing(task);
    if (dueTodayUndated) {
      if (!hasBlockOnDay.has(task.id)) unplacedTasks.push(task);
      continue;
    }
    if (task.do_unit !== 'day' || task.do_date !== day) continue;
    const startMin = parseTimeMinutes(task.do_time);
    if (startMin === null) {
      if (task.status !== 'done' && !hasBlockOnDay.has(task.id)) unplacedTasks.push(task);
      continue;
    }
    timed.push({
      kind: 'task', key: task.id, task, title: titleOf(task.title), folderId: task.folder_id, startMin,
      durationInfo: readTaskDuration(task.own_values), done: task.status === 'done',
      slotKind: 'main', progressLabel: progressOf(task),
    });
  }
  // Time blocks (tu_time_blocks_v1) placed on this day.
  for (const b of liveBlocks) {
    const task = byId.get(b.target_id);
    if (!task || task.parent_id || task.status === 'skipped') continue;
    if (task.status === 'open' && task.folder_id && paused.has(task.folder_id)) continue;
    timed.push({
      kind: 'task', key: 'blk|' + b.id, task, title: titleOf(task.title), folderId: task.folder_id, startMin: b.start_min,
      durationInfo: { kind: 'duration', minutes: b.minutes, raw: formatDurationMinutes(b.minutes) },
      done: task.status === 'done', slotKind: 'block', block: b, faint: isOrphanBlock(task, b),
      progressLabel: progressOf(task), periodLabel: blockPeriodTail(task, day, today),
    });
  }
  // Assign 1/N .. N/N slot indices for tasks that have multiple slots on this day.
  const slotCache = new Map<string, ReturnType<typeof taskSlots>>();
  for (const item of timed) {
    if (item.kind !== 'task' || item.task.parent_id) continue;
    let slots = slotCache.get(item.task.id);
    if (!slots) { slots = taskSlots(item.task, blocks, day); slotCache.set(item.task.id, slots); }
    const hit = item.slotKind === 'block' && item.block
      ? slots.find(s => s.kind === 'block' && s.blockId === item.block!.id)
      : slots.find(s => s.kind === 'main');
    if (hit) { item.slotIndex = hit.index; item.slotTotal = hit.total; }
  }
  // 묶음 5 (하위 날짜): a subtask with its own date and time is a block on that day, in its root's folder: its own name with
  // a small '하위 · 위 할 일' (D3, was '위 › 하위').
  for (const s of ownDatedTimedOn(input.tasks, day)) {
    const startMin = parseTimeMinutes(s.task.do_time);
    if (startMin === null) continue;
    timed.push({ kind: 'task', key: s.task.id, task: s.task, title: s.title, subLabel: s.subLabel, folderId: s.folderId, startMin,
      durationInfo: readTaskDuration(s.task.own_values), done: s.task.status === 'done', slotKind: 'main', progressLabel: progressOf(s.task) });
  }
  for (const occ of projectRepeats(input.repeats, input.occurrences, day, day, today)) {
    if (occ.unit !== 'day' || occ.day !== day || occ.status === 'skipped') continue;
    if (occ.status === 'open' && occ.repeat.folder_id && paused.has(occ.repeat.folder_id)) continue;
    const key = 'rep|' + occ.repeat.id + '|' + occ.day;
    const base = { kind: 'repeat' as const, key, repeat: occ.repeat, occurrence: occ.occurrence, day: occ.day,
      title: titleOf(occ.title), folderId: occ.repeat.folder_id };
    const startMin = parseTimeMinutes(occ.time);
    if (startMin === null) { if (occ.status === 'open') unplacedRepeats.push(base); continue; }
    timed.push({ ...base, startMin, done: occ.status === 'done',
      durationInfo: readRepeatDuration(occ.repeat.goal, occ.repeat.memo, occ.repeat, occ.occurrence) });
  }
  const unplaced: TtUnplaced[] = [...unplacedTasks.sort(compareOrder).map(task => ({
    kind: 'task' as const, key: task.id, task, title: titleOf(task.title), folderId: task.folder_id, progressLabel: progressOf(task),
  })), ...unplacedRepeats];
  return { timed, unplaced };
}

/** The first hour drawn: 06, or an earlier block's hour. */
export function gridStartHour(timed: readonly { startMin: number }[]): number {
  return timed.reduce((h, t) => Math.min(h, Math.floor(t.startMin / 60)), TT_START_HOUR);
}
/** Pixels from the grid top for a minute of the day. */
export function minuteY(minute: number, startHour: number): number {
  return ((minute - startHour * 60) / 30) * TT_SLOT_PX;
}
/** Grid height from the start hour to 24:00, plus room for the last label. */
export function gridHeight(startHour: number): number {
  return minuteY(DAY_MINUTES, startHour) + 20;
}

/** Blocks laid out with the PC grid's lanes (overlapping blocks side by side), 2px in from their slot lines. */
export function layoutTimetable(timed: readonly TtTimed[], startHour: number): TtPlaced[] {
  return layoutDayBlocks(timed.map(t => ({ ...t, id: t.key })), TT_HOUR_PX).map(p => {
    const end = Math.min(DAY_MINUTES, p.startMin + blockDurationMinutes(p.durationInfo));
    return { ...p, top: minuteY(p.startMin, startHour) + 2, height: Math.max(26, minuteY(end, startHour) - minuteY(p.startMin, startHour) - 4) };
  });
}

/** Where the folder name goes (v8): before the title on a short block, a small second line from 1 hour; '폴더 없음' is not written. */
export function blockFolderPlace(minutes: number, folderName: string | null): 'inline' | 'line' | null {
  if (!folderName) return null;
  return minutes >= 60 ? 'line' : 'inline';
}

/** "2.5" hours (no ".0"). */
export function hoursText(minutes: number): string {
  return (minutes / 60).toFixed(1).replace(/\.0$/, '');
}
/** The strip under the segment: '배치 N개 · h시간 / 미배치 N개 ▾'. */
export function stripSummary(timed: readonly TtTimed[], unplaced: readonly TtUnplaced[]): { placed: number; hours: string; unplaced: number } {
  const minutes = timed.reduce((sum, t) => sum + Math.min(DAY_MINUTES - t.startMin, blockDurationMinutes(t.durationInfo)), 0);
  return { placed: timed.length, hours: hoursText(minutes), unplaced: unplaced.length };
}

/** The latest start a block may take: it never passes 24:00 (a block without a length not at 23:30, as on PC). */
export function latestStart(info: DurationInfo): number {
  return blockedBandStartMinutes(info.kind === 'unknown' ? null : blockDurationMinutes(info)) - STEP_MINUTES;
}
export function clampStart(minute: number, info: DurationInfo, startHour: number): number {
  return Math.max(startHour * 60, Math.min(latestStart(info), minute));
}
/** A lifted block's start under the finger: 30-minute steps, kept inside the day. */
export function dragStartMinutes(pointerY: number, gridTop: number, grabOffset: number, info: DurationInfo, startHour: number): number {
  const steps = Math.round((pointerY - gridTop - grabOffset) / TT_SLOT_PX);
  return clampStart(startHour * 60 + steps * STEP_MINUTES, info, startHour);
}
/** 시작 ±30분: the new start, or null when it cannot move that way. */
export function shiftedStart(startMin: number, delta: number, info: DurationInfo, startHour: number): number | null {
  const next = clampStart(startMin + delta, info, startHour);
  return next === startMin ? null : next;
}
/** 길이 ±delta (5-minute fine tune or ±30분 on a block): stays in [minLen, maxLen] and inside 24:00. */
export function nextBlockLength(currentMinutes: number, delta: number, startMin: number, isGoal = false): number | null {
  if (isGoal) return null;
  const next = Math.max(TIME_BLOCK_LIMITS.minMinutes, Math.min(TIME_BLOCK_LIMITS.maxMinutes, Math.round(currentMinutes + delta)));
  if (next === currentMinutes || startMin + next > DAY_MINUTES) return null;
  return next;
}
export function nextLength(info: DurationInfo, delta: number, startMin: number): number | null {
  if (info.kind === 'goal') return null;
  const cur = blockDurationMinutes(info);
  const next = Math.max(TT_MIN_LEN, Math.min(TT_MAX_LEN, Math.round(cur / TT_ADJUST_MIN) * TT_ADJUST_MIN + delta));
  if (next === cur || startMin + next > DAY_MINUTES) return null;
  return next;
}

/**
 * The slot the strip's list (no slot tapped) places at: today from the next half hour, another day from 09:00 (the line's
 * 시간 panel rule), moved down to the first 30 minutes no block covers ('지금 다음 빈칸').
 */
export function nextFreeSlot(timed: readonly { startMin: number; durationInfo: DurationInfo }[], onToday: boolean, nowMin: number): number {
  const first = parseTimeMinutes(quickTimes(onToday, nowMin, 1)[0]) ?? 9 * 60;
  const taken = (m: number) => timed.some(t => t.startMin < m + STEP_MINUTES && m < t.startMin + blockDurationMinutes(t.durationInfo));
  for (let m = first; m < DAY_MINUTES; m += STEP_MINUTES) if (!taken(m)) return m;
  return first;
}

/** Before the lift: a finger that moved 8px is scrolling (the press ends); a lifted block follows the finger. */
export function pressMove(lifted: boolean, dx: number, dy: number): 'cancel' | 'wait' | 'drag' {
  if (lifted) return 'drag';
  return pressOutcome(0, dx, dy) === 'scroll' ? 'cancel' : 'wait';
}
/** A long press may lift only an open block, not from its check circle, not read-only, not under an open sheet. */
export function canLiftBlock(s: { done: boolean; onCheck: boolean; readOnly: boolean; sheetOpen: boolean }): boolean {
  return !s.done && !s.onCheck && !s.readOnly && !s.sheetOpen;
}
/** The edge scroll step for a lifted block's finger at y inside a body from top to bottom. */
export function edgeScrollStep(y: number, top: number, bottom: number): number {
  if (y < top + TT_EDGE_PX) return -TT_EDGE_STEP_PX;
  if (y > bottom - TT_EDGE_PX) return TT_EDGE_STEP_PX;
  return 0;
}

/** The write sheet's folder: '폴더 없음', or the previous folder when it was written within 10 minutes and still exists. */
export function defaultWriteFolder(last: { folderId: string | null; at: number } | null, now: number, folders: readonly Pick<TuFolder, 'id' | 'deleted_at'>[]): string | null {
  if (!last || last.folderId === null || now - last.at >= WRITE_FOLDER_RECENT_MS || now < last.at) return null;
  return folders.some(f => f.id === last.folderId && !f.deleted_at) ? last.folderId : null;
}
/** The folder chips' folders in folder order ('폴더 없음' goes first, outside this list). */
export function writeFolders<F extends Pick<TuFolder, 'id' | 'deleted_at' | 'sort_key' | 'title'>>(folders: readonly F[]): F[] {
  return folders.filter(f => !f.deleted_at).sort((a, b) => (a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : a.title.localeCompare(b.title)));
}

/**
 * What the write sheet keeps between openings (v4): the text left when it was closed, the folder written last (10-minute
 * rule) and the line just written (its text comes back if that line is undone). One slot for the signed-in owner only:
 * another owner on the same page (account switch) starts empty, and the earlier owner's text is dropped (Codex 11/30).
 */
export type WriteMemo = { draft: string; last: { folderId: string | null; at: number } | null; written: { id: string; text: string; at: number } | null };
let memo: { owner: string; value: WriteMemo } | null = null;
export function writeMemoFor(owner: string): WriteMemo {
  if (!memo || memo.owner !== owner) memo = { owner, value: { draft: '', last: null, written: null } };
  return memo.value;
}
/** A written line that is gone again within a minute (its notice's 되돌리기, Ctrl+Z) gives its text back to the sheet (v8). */
export const WRITE_UNDO_REFILL_MS = 60_000;
export function undoneWriteText(written: WriteMemo['written'], task: { deleted_at: string | null } | undefined, now: number): string | null {
  if (!written || now - written.at > WRITE_UNDO_REFILL_MS || now < written.at) return null;
  return !task || task.deleted_at ? written.text : null;
}

/** Enter / Space on a block itself opens its sheet; keys from the check circle inside it (and IME keys) are not the block's. */
export function blockKeyOpens(e: { key: string; target: unknown; currentTarget: unknown; isComposing?: boolean; keyCode?: number }): boolean {
  if (e.target !== e.currentTarget || e.isComposing || e.keyCode === 229) return false;
  return e.key === 'Enter' || e.key === ' ';
}

export const hm = formatTimeMinutes;
const WEEKDAY_KO = '월화수목금토일';
/** "11.30 (월)" (mockup). */
export function ttDayLabel(day: string): string {
  return Number(day.slice(5, 7)) + '.' + Number(day.slice(8)) + ' (' + WEEKDAY_KO[weekday(day) - 1] + ')';
}
