// 시간표 v5 (today-v5 item 5, 12/1): the pure rules behind the phone '시간 없음 N · 이번 주 안에 N ›' row and its 할 일 메뉴 row
// '오늘 빈 시간에 놓기', the PC all-day '+N' and the PC empty-slot one-line write. Lazy (preview parts), like the timetables.
import { isImeComposing, type ImeEventLike } from '../../../../lib/flow/task-unit/compute/line-input';
import { periodEnd } from '../../../../lib/flow/task-unit/compute/dates';
import { blockDurationMinutes, DAY_MINUTES, type DurationInfo } from '../../../../lib/flow/task-unit/compute/time-grid';
import { isOpenOngoing, ongoingOf } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import { taskSlots, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

type Timed = { startMin: number; durationInfo: DurationInfo };

/**
 * The open top-level tasks of the week and of the month the day lies in ('이번 주 안에' · '12월 안에'), in list order. A 하는 중
 * task lives in its own row and is left out; done, skipped and deleted ones too.
 * When `excludePlacedOnDay` is true (default), tasks that already have a block on `day` are left out of the waiting strip.
 */
export function periodCandidates(
  tasks: readonly TuTask[],
  day: string,
  timeBlocks: readonly TuTimeBlock[] = [],
  opts: { includePlaced?: boolean } = {},
): { week: TuTask[]; month: TuTask[] } {
  const week: TuTask[] = [], month: TuTask[] = [];
  for (const t of tasks) {
    if (t.deleted_at || t.parent_id || t.status !== 'open' || !t.do_date || isOpenOngoing(t)) continue;
    if (t.do_unit !== 'week' && t.do_unit !== 'month') continue;
    const end = periodEnd(t.do_unit, t.do_date);
    if (!end || t.do_date > day || end < day) continue;
    if (!opts.includePlaced && taskSlots(t, timeBlocks, day).length > 0) continue;
    (t.do_unit === 'week' ? week : month).push(t);
  }
  return { week: week.sort(compareOrder), month: month.sort(compareOrder) };
}

/**
 * Active 하는 중 tasks available for `day`:
 * - Intentional design change from pre-T3 ("Only today has them", confirmed in Round 3 review #2):
 *   active 하는 중 tasks also appear in other days' waiting strips so users can place time blocks on any day (Plan §2).
 *   (A 하는 중 task with a past `do_date` + `do_time` stays '지난 계획' per ongoing v2 and is not projected as a block on today.)
 * - When `includePlaced` is false (default, for waiting strip / all-day), tasks that already have a slot (main do_time or
 *   time block) on `day` or are already listed in `day`'s untimed tasks (`do_unit === 'day' && do_date === day`) are excluded.
 * - When `includePlaced` is true (for empty-slot picker), returns every active 하는 중 task so a 2nd block can be placed too.
 */
export function ongoingCandidates(
  tasks: readonly TuTask[],
  day: string,
  _today: string,
  timeBlocks: readonly TuTimeBlock[] = [],
  opts: { includePlaced?: boolean } = {},
): TuTask[] {
  return tasks.filter(t => {
    if (!isOpenOngoing(t) || ongoingOf(t)?.mode !== 'active') return false;
    if (opts.includePlaced) return true;
    if (t.do_unit === 'day' && t.do_date === day) return false;
    return taskSlots(t, timeBlocks, day).length === 0;
  }).sort(compareOrder);
}

/** The row's words: '시간 없음 1 · 이번 주 안에 2' (· '12월 안에 N' · '하는 중 N' when there are some) and the first titles in grey. */
export function adrSummary(day: string, noTime: readonly { title: string }[], week: readonly { title: string }[], month: readonly { title: string }[],
  ongoing: readonly { title: string }[] = []): { label: string; titles: string; total: number } {
  const parts = ['시간 없음 ' + noTime.length, '이번 주 안에 ' + week.length];
  if (month.length) parts.push(Number(day.slice(5, 7)) + '월 안에 ' + month.length);
  if (ongoing.length) parts.push('하는 중 ' + ongoing.length);
  const titles = [...noTime, ...ongoing, ...week, ...month].slice(0, 3).map(t => t.title.trim() || '제목 없음').join(' · ');
  return { label: parts.join(' · '), titles, total: noTime.length + week.length + month.length + ongoing.length };
}

const free = (timed: readonly Timed[], m: number, len: number) =>
  !timed.some(t => t.startMin < m + len && m < t.startMin + blockDurationMinutes(t.durationInfo));

/**
 * '오늘 빈 시간에 놓기: 15:00 · 16:00': the next whole hours where the task fits without touching a block (done blocks count),
 * today from the next hour, another day from 09:00; never past 24:00.
 */
export function freeHourSlots(timed: readonly Timed[], onToday: boolean, nowMin: number, minutes: number, count = 2): number[] {
  const out: number[] = [];
  const len = Math.max(30, minutes);
  for (let m = onToday ? Math.floor(nowMin / 60) * 60 + 60 : 9 * 60; m + len <= DAY_MINUTES && out.length < count; m += 60)
    if (free(timed, m, len)) out.push(m);
  return out;
}

/** '고르기': every free half hour left in the day (today from the next half hour, another day from the grid's first hour). */
export function freeHalfHours(timed: readonly Timed[], onToday: boolean, nowMin: number, minutes: number, startHour: number): number[] {
  const out: number[] = [];
  const len = Math.max(30, minutes);
  for (let m = onToday ? Math.floor(nowMin / 30) * 30 + 30 : startHour * 60; m + len <= DAY_MINUTES; m += 30)
    if (free(timed, m, len)) out.push(m);
  return out;
}

/** PC all-day row: at most 2 chips a day, then '+N'; opened, all of them. */
export const ALLDAY_ROWS = 2;
export function allDayShown<T>(entries: readonly T[], open: boolean, rows = ALLDAY_ROWS): { shown: readonly T[]; more: number } {
  if (open || entries.length <= rows) return { shown: entries, more: 0 };
  return { shown: entries.slice(0, rows), more: entries.length - rows };
}

/** PC empty slot: the half hour under the pointer (y from the day column's top). */
export function slotAt(y: number, hourPx: number): number {
  const m = Math.floor(Math.max(0, y) / (hourPx / 2)) * 30;
  return Math.min(DAY_MINUTES - 30, m);
}

/** The one-line write's keys: Enter saves, Esc cancels; while a Korean syllable is composed, neither (it only confirms it). */
export function inlineKey(e: ImeEventLike & { key: string }, composing: boolean): 'save' | 'cancel' | null {
  if (isImeComposing(e, composing)) return null;
  return e.key === 'Enter' ? 'save' : e.key === 'Escape' ? 'cancel' : null;
}

/** Bottom space under the timetable while a bottom bar (끝낸 일 바 / 되돌리기 notice) is up: the tallest bar plus 8px. */
export function bottomSpace(heights: readonly number[]): number {
  const h = Math.max(0, ...heights);
  return h > 0 ? Math.ceil(h) + 8 : 0;
}

export type BottomBarBox = {
  /** Viewport top of the bar (getBoundingClientRect().top). */
  top: number;
  /** Visual height of the bar (rect.height or offsetHeight). */
  height: number;
  /** True when computed bottom is 'auto' (bar was moved to the top, e.g. write sheet open). */
  bottomAuto?: boolean;
  /** True when hidden (visibility: hidden or display: none). */
  hidden?: boolean;
};

export type BottomBarMetrics = {
  /** Tallest active bottom bar + 8px (legacy bottomSpace contract). */
  space: number;
  /** Smallest viewport top among active bottom-docked bars (null when none or no geometry). */
  barTop: number | null;
  /** Distance from the viewport bottom to the top edge of the highest active bottom bar. */
  topFromBottom: number;
};

/**
 * next14 #7 & #8: measures active bottom-docked bars (FinishBar / D4Snackbar), excluding hidden bars and bars
 * docked at the top of the screen (e.g. write-sheet snackbar with top: 12px; bottom: auto).
 */
export function measureBottomBarLayout(bars: readonly BottomBarBox[], viewportHeight: number): BottomBarMetrics {
  const heights: number[] = [];
  let minTop = Infinity;
  for (const b of bars) {
    if (b.hidden || b.bottomAuto || b.height <= 0) continue;
    const hasGeo = viewportHeight > 0 && Number.isFinite(b.top) && (b.top > 0 || b.height > 0);
    // Exclude bars docked in the upper half of the viewport (top-positioned notices).
    if (hasGeo && b.top >= 0 && b.top + b.height / 2 < viewportHeight / 2) continue;
    heights.push(b.height);
    if (viewportHeight > 0 && Number.isFinite(b.top) && b.top > 0 && b.top < minTop) minTop = b.top;
  }
  const space = bottomSpace(heights);
  const barTop = Number.isFinite(minTop) ? minTop : null;
  const topFromBottom = barTop !== null && viewportHeight > 0 ? Math.ceil(Math.max(0, viewportHeight - barTop)) : 0;
  return { space, barTop, topFromBottom };
}

/**
 * next14 #7: how many pixels to shrink the phone timetable's visible scroll viewport from the bottom so the
 * exposed grid never extends behind the finish bar or bottom snackbar (0px overlap).
 */
export function timetableBarCut(rootBottom: number, barTop: number | null, fallbackSpace: number, gap = 8): number {
  if (barTop !== null && rootBottom > 0) return Math.max(0, Math.ceil(rootBottom - barTop + gap));
  return fallbackSpace;
}

export type TimetableBlockRect = { top: number; bottom: number; done: boolean };

/**
 * next14 #7: minimum scroll delta when the timetable viewport shrinks by a bottom bar, keeping the last block
 * anchored if already at the bottom or scrolling just enough so a previously visible next block isn't clipped.
 */
export function timetableScrollForClipped(params: {
  bodyTop: number;
  oldBottom: number;
  newBottom: number;
  scrollTop: number;
  scrollHeight: number;
  oldClientHeight: number;
  blocks: readonly TimetableBlockRect[];
}): number {
  const { bodyTop, oldBottom, newBottom, scrollTop, scrollHeight, oldClientHeight, blocks } = params;
  const delta = oldBottom - newBottom;
  if (delta <= 0) return 0;
  if (scrollHeight - scrollTop - oldClientHeight <= 4) return Math.ceil(delta);
  const clipped = blocks.filter(b => b.bottom > bodyTop && b.top < oldBottom && b.bottom > newBottom);
  if (!clipped.length) return 0;
  const open = clipped.filter(b => !b.done);
  const pool = open.length ? open : clipped;
  const fullyVisibleBefore = pool.filter(b => b.bottom <= oldBottom + 2);
  let target: TimetableBlockRect;
  if (fullyVisibleBefore.length) {
    target = fullyVisibleBefore.reduce((a, b) => (b.bottom > a.bottom ? b : a));
  } else {
    target = pool.reduce((a, b) => (b.top < a.top ? b : a));
  }
  const need = Math.min(delta, target.bottom - newBottom);
  const maxWithoutHidingTop = Math.max(0, target.top - bodyTop);
  return Math.max(0, Math.ceil(Math.min(need, maxWithoutHidingTop)));
}
