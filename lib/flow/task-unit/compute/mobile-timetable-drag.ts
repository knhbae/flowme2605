// next48 — phone timetable: long-press (0.35s) a '시간 없음' card and drag it onto the timetable,
// or tap the card then tap a timetable slot (contract: r8-drag-to-timetable.html).
// Pure rules only (zero DOM/React): 15-min snap, default length (own length else 30 min),
// hold-vs-scroll decision, overlap detection & Korean particle hint, drop/cancel decision, edge scroll.
import type { TuOccurrence, TuRepeat } from '../model/stage3';
import { TIME_BLOCK_LIMITS } from '../model/time-blocks';
import type { TuTask } from '../model/types';
import {
  TT_HOUR_PX, hm, type TtUnplaced,
} from './mobile-timetable';
import {
  blockDurationMinutes, DAY_MINUTES, formatDurationMinutes, readRepeatDuration, readTaskDuration, STEP_MINUTES,
  type DurationInfo,
} from './time-grid';
import { gwaWa } from './today-d4';

/** Long-press hold time (ms) before a '시간 없음' card lifts into drag mode. */
export const TT_CARD_HOLD_MS = 350;
/** Movement slop (px) before the hold fires: moving this far cancels the hold so horizontal/vertical scroll wins. */
export const TT_CARD_SCROLL_SLOP_PX = 8;
/** Snap interval (minutes) when dragging or tapping a '시간 없음' card onto the timetable. */
export const TT_CARD_SNAP_MIN = 15;
/** Auto-scroll edge zones inside the timetable body while dragging a card. */
export const TT_CARD_EDGE_TOP_PX = 44;
/** Pointer must enter this far below the timetable body top before upward auto-scroll arms. */
export const TT_CARD_EDGE_ARM_PX = 60;
export const TT_CARD_EDGE_BOTTOM_PX = 56;
/** Toast copy when a lifted card is dropped back on the card row / outside the timetable. */
export const CARD_CANCEL_NOTICE = '그대로 뒀어요';

export type CardPressOutcome = 'wait' | 'scroll' | 'lift';

/**
 * Hold-vs-scroll decision before the card lifts:
 * - Any movement >= 8px (horizontal or vertical) before the 0.35s hold cancels the press so scrolling wins.
 * - Drag starts ONLY after holding still for 0.35s.
 */
export function cardPressOutcome(elapsedMs: number, dx: number, dy: number): CardPressOutcome {
  if (Math.hypot(dx, dy) >= TT_CARD_SCROLL_SLOP_PX) return 'scroll';
  return elapsedMs >= TT_CARD_HOLD_MS ? 'lift' : 'wait';
}

/** Pointer-move classification for a card press: once lifted it drags; before lift >= 8px cancels to scroll. */
export function cardPressMove(lifted: boolean, dx: number, dy: number): 'drag' | 'scroll' | 'wait' {
  if (lifted) return 'drag';
  return cardPressOutcome(0, dx, dy) === 'scroll' ? 'scroll' : 'wait';
}

/** A native pan normally sends pointercancel. Only finish an unhandled horizontal swipe on pointerup. */
export function cardSwipeFallback(dx: number, dy: number, initialLeft: number, currentLeft: number): number {
  if (initialLeft !== currentLeft || Math.abs(dx) < TT_CARD_SCROLL_SLOP_PX || Math.abs(dx) <= Math.abs(dy)) return 0;
  return -dx;
}

/** A card press/tap may start only when writable and no bottom sheet is open. */
export function canStartCardPress(s: { readOnly: boolean; sheetOpen: boolean }): boolean {
  return !s.readOnly && !s.sheetOpen;
}

export type CardDurationSubject =
  | { kind: 'task'; task: Pick<TuTask, 'own_values'> }
  | { kind: 'repeat'; repeat: Pick<TuRepeat, 'goal' | 'memo' | 'own_values'>; occurrence?: Pick<TuOccurrence, 'ext'> };

/**
 * Default placement length for a '시간 없음' card:
 * uses the task/repeat's own length (or time goal) if it has one, otherwise 30 minutes.
 */
export function cardDurationMinutes(entry: CardDurationSubject | TtUnplaced): { minutes: number; unknownRepeat: boolean } {
  if (entry.kind === 'task') {
    const info = readTaskDuration(entry.task.own_values);
    return { minutes: blockDurationMinutes(info), unknownRepeat: false };
  }
  const info = readRepeatDuration(entry.repeat.goal, entry.repeat.memo, entry.repeat, entry.occurrence);
  return { minutes: blockDurationMinutes(info), unknownRepeat: info.kind === 'unknown' };
}

/** Duration chip label shown on a '시간 없음' card (e.g. '30분', '1시간', '45분'). */
export function cardDurationLabel(minutes: number): string {
  return formatDurationMinutes(minutes);
}

/** Latest 15-minute start minute that stays within 24:00 (and within repeat unknown-duration bounds). */
export function latestCardStart(durationMin: number, unknownRepeat = false, step = TT_CARD_SNAP_MIN): number {
  const safeDur = Math.max(TIME_BLOCK_LIMITS.minMinutes, durationMin);
  // buildRepeatTimeGridDrop uses exceedsMidnight(start, null) which rejects >= 23:30 (1410).
  const rawMax = unknownRepeat ? DAY_MINUTES - STEP_MINUTES - step : DAY_MINUTES - safeDur;
  return Math.max(0, Math.floor(rawMax / step) * step);
}

/**
 * Converts a pointer Y coordinate over the timetable grid into a 15-minute snapped start minute.
 * Past slots today are allowed (lower clamp is `startHour * 60`, never `nowMin`).
 */
export function snapCardStartMinutes(
  pointerY: number,
  gridTop: number,
  startHour: number,
  durationMin: number,
  opts: { hourPx?: number; step?: number; unknownRepeat?: boolean } = {},
): number {
  const hourPx = opts.hourPx ?? TT_HOUR_PX;
  const step = opts.step ?? TT_CARD_SNAP_MIN;
  const minStart = startHour * 60;
  const maxStart = Math.max(minStart, latestCardStart(durationMin, opts.unknownRepeat ?? false, step));
  const raw = minStart + ((pointerY - gridTop) / hourPx) * 60;
  const snapped = Math.round(raw / step) * step;
  return Math.max(minStart, Math.min(maxStart, snapped));
}

export type TimedSpan = { key: string; title: string; startMin: number; durationInfo: DurationInfo };

/** Returns existing timetable blocks that overlap `[startMin, startMin + durationMin)`, earliest first. */
export function findOverlaps<T extends TimedSpan>(
  timed: readonly T[],
  startMin: number,
  durationMin: number,
  excludeKey?: string,
): T[] {
  const endMin = startMin + durationMin;
  return timed
    .filter(item => {
      if (excludeKey !== undefined && item.key === excludeKey) return false;
      const itemEnd = item.startMin + blockDurationMinutes(item.durationInfo);
      return item.startMin < endMin && startMin < itemEnd;
    })
    .sort((a, b) => a.startMin - b.startMin || a.key.localeCompare(b.key));
}

/** Yellow overlap hint wording with proper Korean 과/와 particle (and '외 N건' when multiple overlap). */
export function overlapHintText(overlaps: readonly Pick<TimedSpan, 'title'>[]): string | null {
  if (!overlaps.length) return null;
  const first = overlaps[0].title.trim() || '제목 없음';
  if (overlaps.length === 1) return `${first}${gwaWa(first)} 겹쳐요`;
  return `${first} 외 ${overlaps.length - 1}건과 겹쳐요`;
}

/** Time span text shown on the floating bubble and toast (e.g. '14:15–14:45'). */
export function cardTimeRange(startMin: number, durationMin: number): string {
  return `${hm(startMin)}–${hm(Math.min(DAY_MINUTES, startMin + durationMin))}`;
}

/** Whether pointer Y is inside the timetable scroll body (above = back on card row -> cancel). */
export function isOverTimetable(y: number, rect: { top: number; bottom: number }): boolean {
  return y >= rect.top && y <= rect.bottom;
}

export type CardDropOutcome =
  | { action: 'place'; minute: number }
  | { action: 'cancel'; notice: string };

/** Resolve the preview and the release independently. A final move before pointerup is not guaranteed. */
export function resolveCardDrop(y: number, target: {
  body: { top: number; bottom: number }; gridTop: number; startHour: number; durationMin: number; unknownRepeat: boolean;
}): CardDropOutcome {
  if (!isOverTimetable(y, target.body)) return { action: 'cancel', notice: CARD_CANCEL_NOTICE };
  const minute = snapCardStartMinutes(y, target.gridTop, target.startHour, target.durationMin, { unknownRepeat: target.unknownRepeat });
  return { action: 'place', minute };
}

/**
 * Edge auto-scroll while dragging a card over the timetable.
 * Upward scroll arms only after the finger has entered > 60px into the timetable so dragging down
 * from the card tray never triggers an accidental scroll up.
 */
export function cardEdgeScrollStep(
  y: number,
  top: number,
  bottom: number,
  armed: boolean,
): { step: number; armed: boolean } {
  const nextArmed = armed || y > top + TT_CARD_EDGE_ARM_PX;
  if (nextArmed && y >= top && y < top + TT_CARD_EDGE_TOP_PX) {
    return { step: -Math.ceil((top + TT_CARD_EDGE_TOP_PX - y) / 5), armed: nextArmed };
  }
  if (y > bottom - TT_CARD_EDGE_BOTTOM_PX && y <= bottom + 40) {
    return { step: Math.ceil((y - (bottom - TT_CARD_EDGE_BOTTOM_PX)) / 5), armed: nextArmed };
  }
  return { step: 0, armed: nextArmed };
}

/** Tap-to-place card selection toggle: tapping the selected card again cancels selection. */
export function togglePlacingKey(current: string | null, tappedKey: string): string | null {
  return current === tappedKey ? null : tappedKey;
}

/** Toast copy after placing a card (drag or tap): yellow overlap detail when overlapping, else title + range. */
export function cardPlaceNotice(input: {
  title: string;
  startMin: number;
  durationMin: number;
  overlaps: readonly Pick<TimedSpan, 'title'>[];
  baseText: string;
}): { text: string; sub: string; warn: boolean } {
  const overlap = overlapHintText(input.overlaps);
  if (overlap) return { text: input.baseText, sub: overlap, warn: true };
  return { text: input.baseText, sub: `${input.title} · ${cardTimeRange(input.startMin, input.durationMin)}`, warn: false };
}
