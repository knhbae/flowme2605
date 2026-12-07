// 오늘 화면 정리 2 — D5 (TODAY2-PLAN-v3 §5, mockup today2-v3 s5): a line lifted on the phone list goes to the timetable.
// '들어 올린 줄은 놓는 곳이 정한다': a timetable cell is that day at that time. These are the pure decisions — how long the
// finger rests before the view switches, which 30-minute cell is under it, which rows may lift, and what a drop on a cell
// commits. The first load (gestures.ts, TuToday, TaskActions) reads only drag-ids.ts (the drag ids, the lift rule, the
// switch event, the '그대로예요' note), re-exported here; the rest is read by the drag view (move-v2-drag.ts, preview
// parts) and the timetables, so it stays off the first load (G-02, today2 r1).
import type { TuUnit } from '../model/types';

export { DWELL_BAND_TEXT, TT_SWITCH_EVENT, canLiftRepeat, readDragId, repeatDragId, staysNote, timedSubsLeft, type DragSubject } from './drag-ids';

/** A lifted line resting this long on the bottom band or on [시간표] switches the list to the timetable. */
export const DWELL_MS = 500;
/** The timetable's cells while dropping (30 minutes, decision 12/4). */
export const CELL_MINUTES = 30;
/** The last cell a drop can start in (23:30). */
export const LAST_CELL = 23 * 60 + 30;

export type DwellZone = 'band' | 'seg';
export type Dwell = { zone: DwellZone; since: number; fired: boolean } | null;
/**
 * One step of the rest timer: the zone under the finger now (null: none) at `now` ms. Entering a zone starts the clock,
 * leaving it stops it; the switch fires once, DWELL_MS after the finger came into the zone (band and [시간표] alike).
 */
export function dwellStep(prev: Dwell, zone: DwellZone | null, now: number, wait = DWELL_MS): { dwell: Dwell; fire: boolean } {
  if (!zone) return { dwell: null, fire: false };
  if (!prev || prev.zone !== zone) return { dwell: { zone, since: now, fired: false }, fire: false };
  if (prev.fired || now - prev.since < wait) return { dwell: prev, fire: false };
  return { dwell: { ...prev, fired: true }, fire: true };
}

/** The 30-minute cell under y on the phone grid (gridTop: the grid's top on screen; slotPx: one cell's height). */
export function cellMinute(y: number, gridTop: number, startHour: number, slotPx: number): number {
  const first = startHour * 60;
  const at = first + Math.floor((y - gridTop) / slotPx) * CELL_MINUTES;
  return Math.max(first, Math.min(LAST_CELL, at));
}

/**
 * What a drop on a timetable cell commits (규칙 가: the place decides; the row's own deadline stays):
 * - 'occurrence': a repeat — this occurrence only (occ.put).
 * - 'block': a week / month / year task, one without a date (a subtask that follows its task too), or a 하는 중 task — a
 *   time block on that day (block.put).
 * - 'time': a one-off day task — its own day and time (task.move; an own-dated subtask through '따로 정하기', ownDateOp).
 * B 1단계 (NOTES B② 끌기): a subtask drops like any task (it was always its own time, 'own-time').
 * - 'refuse': a done or deleted row.
 */
export type GridDrop = 'occurrence' | 'block' | 'time' | 'refuse';
export function gridDropKind(row: { repeat?: boolean; parent?: boolean; unit?: TuUnit; ongoing?: boolean; done?: boolean; deleted?: boolean }): GridDrop {
  if (row.repeat) return 'occurrence';
  if (row.done || row.deleted) return 'refuse';
  if (row.unit !== 'day' || row.ongoing) return 'block';
  return 'time';
}
/** The words on the cell under the finger: '13:00에 놓기 · 이번 회차만' (mockup s5c). */
export function gridDropLabel(time: string, kind: GridDrop): string {
  return time + '에 놓기' + (kind === 'occurrence' ? ' · 이번 회차만' : '');
}

/**
 * B 1단계 (mockup B ⑥ 'PC에서는 블록을 Alt(맥은 Option)를 누른 채 다른 날로 끌면 그 자리에 한 칸이 더 생깁니다'): a task's
 * block on the PC grid dropped on a time cell with Alt held adds one more block of the same length there (block.put); the
 * block it came from stays. Without Alt, or from the list, the all-day row or a day head, the drop is as before.
 */
export function altDropAddsBlock(d: { origin: 'block' | 'allday' | 'list'; subject: 'task' | 'repeat'; altKey: boolean; hover: 'grid' | 'allday' | 'list-head' | null; done?: boolean }): boolean {
  return d.altKey && d.origin === 'block' && d.subject === 'task' && d.hover === 'grid' && !d.done;
}