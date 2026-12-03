// 오늘 화면 정리 2 — D5 (TODAY2-PLAN-v3 §5, mockup today2-v3 s5): a line lifted on the phone list goes to the timetable.
// '들어 올린 줄은 놓는 곳이 정한다': a timetable cell is that day at that time. These are the pure decisions — how long the
// finger rests before the view switches, which 30-minute cell is under it, which rows may lift, and what a drop on a cell
// commits. gestures.ts (first load) reads the lift rules and the drag ids; the drag view (move-v2-drag.ts, preview parts)
// reads the rest. Only subtask-own (already on the first load) is imported.
import { ownDated } from '../compute/subtask-own';
import type { TuTask, TuUnit } from '../model/types';

/** A lifted line resting this long on the bottom band or on [시간표] switches the list to the timetable. */
export const DWELL_MS = 500;
/** The timetable's cells while dropping (30 minutes, decision 12/4). */
export const CELL_MINUTES = 30;
/** The last cell a drop can start in (23:30). */
export const LAST_CELL = 23 * 60 + 30;
/** The window event the drag view sends when the finger has rested long enough (TuToday switches to [시간표]). */
export const TT_SWITCH_EVENT = 'flowme:tt-drag-switch';
/** The bottom thumb band's words (mockup s5a). */
export const DWELL_BAND_TEXT = '여기 잠깐 두면 시간표로';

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

/** A repeat row's drag id: this occurrence (the series id and the day). Task lines keep their task id. */
export function repeatDragId(repeatId: string, day: string): string {
  return 'rep|' + repeatId + '|' + day;
}
export type DragSubject = { kind: 'task'; id: string } | { kind: 'repeat'; repeatId: string; day: string };
export function readDragId(id: string): DragSubject {
  const m = /^rep\|(.+)\|(\d{4}-\d{2}-\d{2})$/.exec(id);
  return m ? { kind: 'repeat', repeatId: m[1], day: m[2] } : { kind: 'task', id };
}

/**
 * A repeat row lifts after the same 0.45 s press as a line (the old '끌기 잠금' is gone): an open occurrence, not while its
 * title is being written or a Korean syllable is composed, not on its buttons (끝냄, the time), never read-only.
 */
export function canLiftRepeat(s: { status: string | null | undefined; editing: boolean; composing: boolean; readOnly: boolean; onControl: boolean }): boolean {
  return (s.status ?? 'open') === 'open' && !s.editing && !s.composing && !s.readOnly && !s.onControl;
}

/**
 * What a drop on a timetable cell commits (규칙 가: the place decides; the row's own deadline stays):
 * - 'occurrence': a repeat — this occurrence only (occ.put).
 * - 'own-time': a subtask — its own day and time through '따로 정하기' (ownDateOp), never a time block.
 * - 'block': a week / month / year task, one without a date, or a 하는 중 task — a time block on that day (block.put).
 * - 'time': a one-off day task — its own day and time (task.move).
 * - 'refuse': a done or deleted row.
 */
export type GridDrop = 'occurrence' | 'own-time' | 'block' | 'time' | 'refuse';
export function gridDropKind(row: { repeat?: boolean; parent?: boolean; unit?: TuUnit; ongoing?: boolean; done?: boolean; deleted?: boolean }): GridDrop {
  if (row.repeat) return 'occurrence';
  if (row.done || row.deleted) return 'refuse';
  if (row.parent) return 'own-time';
  if (row.unit !== 'day' || row.ongoing) return 'block';
  return 'time';
}
/** The words on the cell under the finger: '13:00에 놓기 · 이번 회차만' (mockup s5c). */
export function gridDropLabel(time: string, kind: GridDrop): string {
  return time + '에 놓기' + (kind === 'occurrence' ? ' · 이번 회차만' : kind === 'own-time' ? ' · 이 하위만' : '');
}

/**
 * 규칙 3 (질문 5, decided 12/4: they stay): the subtasks with their own day and time that stay where they are when the tasks
 * `ids` move to `to` — open, timed, under one of the moved tasks (at any depth), and not already on that same day.
 */
export function timedSubsLeft(tasks: readonly TuTask[], ids: readonly string[], to: { do_unit: TuUnit; do_date: string | null } | undefined): number {
  if (!to || !ids.length) return 0;
  const moved = new Set(ids), byId = new Map(tasks.map(t => [t.id, t]));
  const under = (t: TuTask) => {
    const seen = new Set<string>();
    for (let at = t.parent_id; at && !seen.has(at); at = byId.get(at)?.parent_id ?? null) {
      if (moved.has(at)) return true;
      seen.add(at);
    }
    return false;
  };
  let n = 0;
  for (const t of tasks) {
    if (t.deleted_at || t.status !== 'open' || moved.has(t.id) || !ownDated(t) || t.do_unit !== 'day' || !t.do_time) continue;
    if (to.do_unit === 'day' && to.do_date === t.do_date) continue;
    if (under(t)) n++;
  }
  return n;
}
/** The toast's note: '시간 정한 하위 1개는 그대로예요' (mockup s3move), or null. */
export function staysNote(n: number): string | null {
  return n > 0 ? '시간 정한 하위 ' + n + '개는 그대로예요' : null;
}
