// 모바일 시간표 (11/30 사용자 승인, style-mockup/mobile-timetable-v1.html v8): the pure rules behind the phone 오늘 tab's
// one-day timetable — which tasks and repeat occurrences are blocks and which wait for a time, where blocks sit, the strip
// numbers, the 30-minute snapping of a long-press drag and of the sheet's ±30 chips, and the write sheet's folder default.
// Layout and duration reuse the PC time grid (time-grid.ts); the press rule is 옮기기 v2's (move-v2.ts). Lazy (preview parts).
import { pressOutcome } from '../actions/move-v2';
import { isOpenOngoing, readOngoing } from '../model/ongoing-read';
import type { TuOccurrence, TuRepeat } from '../model/stage3';
import { compareOrder } from '../model/sort-key';
import { allTaskSlots, taskSlots, TIME_BLOCK_LIMITS, type TuTimeBlock, type TuTimeSlot } from '../model/time-blocks';
import { liveTimeBlocks } from '../model/time-block-ops';
import { liveParentAndRoot, subtaskTail } from './subtask-own';
import type { TuDayRecord, TuFolder, TuTask } from '../model/types';
import { projectRepeats } from '../repeat/projection';
import { taskDoneSummary } from './record-kind';
import { ownDatedTimedOn } from './subtask-date';
import { blockPeriodTail } from './today-window';
import { quickTimes } from './line-input';
import { canPlaceBlockOnDay, isOrphanBlock, openTaskProgressLabel } from './time-block-ui';
import { addDays, weekday } from './dates';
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
    /** B 1단계: a subtask's slot carries the id of the task above; its blocks share that task's band colour. */
    band?: string;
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
  // Time blocks (tu_time_blocks_v1) placed on this day. B 1단계: a subtask's blocks too, as its own-dated time is drawn.
  for (const b of liveBlocks) {
    const task = byId.get(b.target_id);
    if (!task || task.status === 'skipped') continue;
    const sub = task.parent_id ? subtaskLook(byId, task) : null;
    if (task.parent_id && !sub) continue;
    const folderId = sub ? sub.folderId : task.folder_id;
    if (task.status === 'open' && folderId && paused.has(folderId)) continue;
    timed.push({
      kind: 'task', key: 'blk|' + b.id, task, title: titleOf(task.title), folderId, startMin: b.start_min,
      durationInfo: { kind: 'duration', minutes: b.minutes, raw: formatDurationMinutes(b.minutes) },
      done: task.status === 'done', slotKind: 'block', block: b, faint: isOrphanBlock(task, b),
      progressLabel: progressOf(task), periodLabel: sub ? null : blockPeriodTail(task, day, today),
      ...(sub ? { subLabel: sub.subLabel, band: sub.band } : {}),
    });
  }
  // 묶음 5 (하위 날짜): a subtask with its own date and time is a block on that day, in its root's folder: its own name with
  // a small '하위 · 위 할 일' (D3, was '위 › 하위').
  for (const s of ownDatedTimedOn(input.tasks, day)) {
    const startMin = parseTimeMinutes(s.task.do_time);
    if (startMin === null) continue;
    timed.push({ kind: 'task', key: s.task.id, task: s.task, title: s.title, subLabel: s.subLabel, folderId: s.folderId, startMin,
      durationInfo: readTaskDuration(s.task.own_values), done: s.task.status === 'done', slotKind: 'main', progressLabel: progressOf(s.task),
      band: s.task.parent_id ?? undefined });
  }
  // Slot numbers ('1/2', '2/2'): B 1단계 the whole task's across its days; a 하는 중 keeps the day's own number.
  numberSlots(timed, blocks, day);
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

/** B 1단계: how a subtask's block reads — '↳ 위 이름', the root's folder, the band of the task above. Null: an ancestor is gone. */
export function subtaskLook(byId: ReadonlyMap<string, TuTask>, task: TuTask): { subLabel: string; folderId: string | null; band: string } | null {
  const anc = liveParentAndRoot(byId, task);
  return anc ? { subLabel: subtaskTail(anc.parent.title), folderId: anc.root.folder_id, band: anc.parent.id } : null;
}
const BANDS = ['#8a5cd6', '#d0679d', '#2f9e8f', '#c98a1b', '#4f7fd8', '#7a8f2b'];
/**
 * B 1단계 (mockup B ①·⑥ '같은 위 할 일의 칸은 같은 색 띠'): the inner band colour of a subtask's block, one per task above
 * (the left line stays the folder colour). The same on every device.
 */
export function bandColor(parentId: string): string {
  let h = 0;
  for (let i = 0; i < parentId.length; i++) h = (h * 31 + parentId.charCodeAt(i)) >>> 0;
  return BANDS[h % BANDS.length];
}
type Numbered = { kind: 'task'; task: TuTask; slotKind?: 'main' | 'block'; block?: TuTimeBlock; slotIndex?: number; slotTotal?: number };
const numbered = (i: { kind: string }): i is Numbered => i.kind === 'task' && 'task' in i;
/**
 * B 1단계 (NOTES B① '초안 1/2 · 초안 2/2'): each task slot's number among all the task's slots across its days (its
 * representative time and live blocks, earliest first). A 하는 중 keeps the day's own number (its blocks run on for weeks).
 * Shared by the phone timetable and the PC time grid.
 */
export function numberSlots(items: readonly { kind: string }[], blocks: readonly TuTimeBlock[], day: string): void {
  const cache = new Map<string, TuTimeSlot[]>();
  for (const item of items) {
    if (!numbered(item)) continue;
    const t = item.task;
    let slots = cache.get(t.id);
    if (!slots) { slots = !t.parent_id && readOngoing(t.ext) ? taskSlots(t, blocks, day) : allTaskSlots(t, blocks); cache.set(t.id, slots); }
    const hit = item.slotKind === 'block' && item.block
      ? slots.find(s => s.kind === 'block' && s.blockId === item.block!.id)
      : slots.find(s => s.kind === 'main' && s.day === day);
    if (hit) { item.slotIndex = hit.index; item.slotTotal = hit.total; }
  }
}

// ---- B 1단계 '시간 더 잡기' (mockup B ②, phone sheet and PC popover alike) ----
const KO_DAY = '월화수목금토일';
const koDay = (d: string) => KO_DAY[(weekday(d) + 6) % 7];
/** '12/9 (수)': a day in short (a slot's place, the day a lifted block is carried to). */
export function ttDayShort(d: string): string { return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))} (${koDay(d)})`; }
/** '12/9 (수) 19:00–20:00' (a slot's place; the end only when it has a length). */
export function slotRangeText(d: string, start: number, minutes: number | null): string {
  const head = `${ttDayShort(d)} ${formatTimeMinutes(start)}`;
  return minutes && start + minutes <= DAY_MINUTES ? `${head}–${formatTimeMinutes(start + minutes)}` : head;
}
/** A day chip: '수 9'. */
export function dayChipLabel(d: string): string { return `${koDay(d)} ${Number(d.slice(8, 10))}`; }
/** The length chips (30분 · 1시간 · 2시간, then 직접). */
export const MORE_LENGTHS = [30, 60, 120] as const;
/** The form's start: the slot's day and the next two as chips, the next day picked, the same start and the same length. */
export function moreTimeStart(slot: { day: string; startMin: number; minutes: number | null }): { days: string[]; day: string; start: number; minutes: number } {
  const minutes = slot.minutes && slot.minutes >= TIME_BLOCK_LIMITS.minMinutes ? slot.minutes : 60;
  return { days: [slot.day, addDays(slot.day, 1), addDays(slot.day, 2)], day: addDays(slot.day, 1), start: slot.startMin, minutes };
}
/** Whether that day and span can take one more block of the task: 4 a day ('이 날은 4칸이 다 찼어요'), 24:00, the period. */
export function moreTimeCheck(task: TuTask, blocks: readonly TuTimeBlock[], d: string, start: number, minutes: number): { ok: true } | { ok: false; message: string } {
  const elig = canPlaceBlockOnDay(task, blocks, d);
  if (!elig.ok) return { ok: false, message: elig.reason === 'limit' ? `이 날은 ${TIME_BLOCK_LIMITS.perDay}칸이 다 찼어요` : elig.message };
  if (!Number.isInteger(start) || !Number.isInteger(minutes) || minutes < TIME_BLOCK_LIMITS.minMinutes || start < 0 || start + minutes > DAY_MINUTES)
    return { ok: false, message: '24:00을 넘을 수 없어요' };
  return { ok: true };
}
/**
 * '이 할 일의 다른 시간' (mockup B ② block sheet): the task's other slots, numbered over the whole task — '2 · 12/9 (수)
 * 19:00–20:00 ›' — each opening that day's block.
 */
export function otherSlots(task: TuTask, blocks: readonly TuTimeBlock[], here: { day: string; blockId?: string }): { index: number; day: string; key: string; text: string }[] {
  const mainMinutes = (() => { const d = readTaskDuration(task.own_values); return d.kind === 'unknown' ? null : blockDurationMinutes(d); })();
  return allTaskSlots(task, blocks, mainMinutes)
    .filter(s => !(s.day === here.day && (here.blockId ? s.blockId === here.blockId : s.kind === 'main')))
    .map(s => ({ index: s.index, day: s.day, key: s.kind === 'block' ? 'blk|' + s.blockId : task.id, text: `${s.index} · ${slotRangeText(s.day, s.start, s.minutes)}` }));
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
    return { ...p, top: minuteY(p.startMin, startHour) + 2, height: Math.max(14, Math.round(minuteY(end, startHour) - minuteY(p.startMin, startHour) - 4)) };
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

// ---- 좌우 손짓 (12/8 사용자): a sideways swipe views the next or previous day (as › and ‹); a lifted block held at the left or
// right edge goes to that day with the finger. 12/11 (폰 확인 "블록 위에서 밀면 안움직임"): a swipe that starts on a block turns
// the day too — a finger on a block that moves before the long press is no press any more (no lift, no tap), the same swipe
// as on the empty grid. Once lifted, the finger moves the block and is never a swipe.
/** The direction is decided once the finger has gone 10px: sideways only when |dx| is at least 1.5 times |dy|. */
export const TT_SWIPE_LOCK_PX = 10;
export const TT_SWIPE_RATIO = 1.5;
/** A fifth of the timetable's width turns the day, or a flick: 30px or more at 0.5 px/ms or faster, the same way. */
export const TT_SWIPE_TURN = 0.2;
export const TT_SWIPE_FLICK_PX = 30;
export const TT_SWIPE_FLICK_SPEED = 0.5;
/** The grid follows the finger a third of the way, at most 48px (a hint of the turn, not a page drag). */
export const TT_SWIPE_FOLLOW = 0.35;
export const TT_SWIPE_FOLLOW_MAX_PX = 48;
/**
 * A lifted block's finger within 44px of the left or right edge (the width of the edge's mark) for 0.6 s turns a day; staying
 * there turns one more each 0.6 s. 12/11: 32px sat under a phone's curved or guarded edge, where a thumb hardly gets; 44px
 * counts only once the finger has gone 12px toward that edge since the press (a block picked up near the edge and moved up
 * or down stays on its day).
 */
export const TT_DAY_EDGE_PX = 44;
export const TT_DAY_EDGE_PUSH_PX = 12;
export const TT_DAY_HOLD_MS = 600;

/** null until the finger has gone 10px; then 'x' (the day's gesture) or 'y' (the page scrolls, the swipe is over). */
export function swipeAxis(dx: number, dy: number): 'x' | 'y' | null {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (Math.max(ax, ay) < TT_SWIPE_LOCK_PX) return null;
  return ax >= TT_SWIPE_RATIO * ay ? 'x' : 'y';
}
/** The day a let-go swipe turns to: +1 (to the left: the next day), -1 (to the right: the day before) or 0 (springs back). */
export function swipeDayStep(dx: number, speed: number, width: number): -1 | 0 | 1 {
  const far = Math.abs(dx) >= width * TT_SWIPE_TURN;
  const flick = Math.abs(dx) >= TT_SWIPE_FLICK_PX && Math.abs(speed) >= TT_SWIPE_FLICK_SPEED && Math.sign(speed) === Math.sign(dx);
  if (!dx || (!far && !flick)) return 0;
  return dx < 0 ? 1 : -1;
}
/** How far the grid follows a sideways finger. */
export function swipeFollowPx(dx: number): number {
  const px = Math.round(Math.min(TT_SWIPE_FOLLOW_MAX_PX, Math.abs(dx) * TT_SWIPE_FOLLOW));
  return dx < 0 ? -px : px;
}
/** -1 / 1 when a lifted block's finger (pressed at fromX) is at the left / right edge of the timetable and went toward it, else 0. */
export function edgeDaySide(x: number, left: number, right: number, fromX: number): -1 | 0 | 1 {
  if (x < left + TT_DAY_EDGE_PX && fromX - x >= TT_DAY_EDGE_PUSH_PX) return -1;
  if (x > right - TT_DAY_EDGE_PX && x - fromX >= TT_DAY_EDGE_PUSH_PX) return 1;
  return 0;
}
export type EdgeHold = { side: -1 | 1; since: number } | null;
/** The edge hold at time now: the day to turn (step) and the hold to keep (its clock starts again after each turn). */
export function edgeHold(hold: EdgeHold, side: -1 | 0 | 1, now: number): { hold: EdgeHold; step: -1 | 0 | 1 } {
  if (!side) return { hold: null, step: 0 };
  if (!hold || hold.side !== side) return { hold: { side, since: now }, step: 0 };
  if (now - hold.since >= TT_DAY_HOLD_MS) return { hold: { side, since: now }, step: side };
  return { hold, step: 0 };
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
export { todayTopLabel as ttDayLabel } from './today-v4';
