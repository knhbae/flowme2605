// 시간표 v5 (today-v5 item 5, 12/1): the pure rules behind the phone '시간 없음 N · 이번 주 안에 N ›' row and its 할 일 메뉴 row
// '오늘 빈 시간에 놓기', the PC all-day '+N' and the PC empty-slot one-line write. Lazy (preview parts), like the timetables.
import { isImeComposing, type ImeEventLike } from '../../../../lib/flow/task-unit/compute/line-input';
import { periodEnd } from '../../../../lib/flow/task-unit/compute/dates';
import { blockDurationMinutes, DAY_MINUTES, type DurationInfo } from '../../../../lib/flow/task-unit/compute/time-grid';
import { isOpenOngoing, ongoingOf } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

type Timed = { startMin: number; durationInfo: DurationInfo };

/**
 * The open top-level tasks of the week and of the month the day lies in ('이번 주 안에' · '12월 안에'), in list order. A 하는 중
 * task lives in its own row and is left out; done, skipped and deleted ones too.
 */
export function periodCandidates(tasks: readonly TuTask[], day: string): { week: TuTask[]; month: TuTask[] } {
  const week: TuTask[] = [], month: TuTask[] = [];
  for (const t of tasks) {
    if (t.deleted_at || t.parent_id || t.status !== 'open' || !t.do_date || isOpenOngoing(t)) continue;
    if (t.do_unit !== 'week' && t.do_unit !== 'month') continue;
    const end = periodEnd(t.do_unit, t.do_date);
    if (!end || t.do_date > day || end < day) continue;
    (t.do_unit === 'week' ? week : month).push(t);
  }
  return { week: week.sort(compareOrder), month: month.sort(compareOrder) };
}

/**
 * Today's active 하는 중 tasks that have no block today: no date, a week or month, another day, or today without a time (the
 * last one is already among the day's tasks without a time, so it is left out here). 모델 v2 keeps a 하는 중 task's own date
 * and time, so one dated another day with a time is a block on that day only; today it waits here for a time. A paused one
 * (잠시 멈춤) is out of the today screen. Only today has them.
 */
export function ongoingCandidates(tasks: readonly TuTask[], day: string, today: string): TuTask[] {
  if (day !== today) return [];
  return tasks.filter(t => isOpenOngoing(t) && ongoingOf(t)?.mode === 'active' && !(t.do_unit === 'day' && t.do_date === day)).sort(compareOrder);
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
