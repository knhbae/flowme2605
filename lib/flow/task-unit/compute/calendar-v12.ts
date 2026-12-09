// today-v4 (calendar-v1, 11/22): what the 캘린더 tab shows for a day and for a month of the year view.
import { addDays, daysBetween, startOfWeek, weekday } from './dates';
import { ownDatedSubtasks } from './subtask-own';
import { isLate, todayPeriodLabel } from './workspace';
import type { TuTask } from '../model/types';
import { rowShow } from '../model/event-read';
import { eventsOn } from './event-day';

/** The folded row under a picked day: "이번 주 안에" / "다음 주 안에" / "11/30 ~ 6일 안에" and "11월 안에".
 * todayPeriodLabel already ends in " 안에" (11/22 QA found "이번 주 안에 안에"). */
export function periodLabels(day: string, today: string): { week: string; month: string } {
  return { week: todayPeriodLabel('week', day, today), month: Number(day.slice(5, 7)) + '월 안에' };
}

/** One day cell: teal dots for what is left (up to three, orange when any is late), a grey ✓ once everything is
 * finished, and a red corner for a due date. */
export type DayMark = { kind: 'open' | 'done' | null; count: number; late: boolean; due: boolean;
  /** today-v4 D (11/23): an open repeat that is not late is one faint dot (repeats are not listed after today). */
  faint: boolean;
  /** 일정 줄 (Codex 3차 FIX 6): an 일정 on the day (its own purple dot; never a 할 일 left or done). */
  event?: boolean };
export function dayMark(all: readonly { status: string; late: boolean; repeat?: boolean; event?: boolean }[], due: boolean): DayMark {
  const rows = all.filter(row => !row.event), event = rows.length < all.length;
  // A repeat's unfinished past occurrence is 'missed': still left, and late (Codex QA 3489f442 P3).
  const open = rows.filter(row => row.status === 'open' || row.status === 'missed');
  const quiet = open.filter(row => row.repeat && !row.late && row.status !== 'missed'), counted = open.filter(row => !quiet.includes(row));
  if (open.length) return { kind: 'open', count: Math.min(3, counted.length), late: counted.some(row => row.late || row.status === 'missed'), due, faint: quiet.length > 0, ...(event ? { event } : {}) };
  return { kind: rows.length ? 'done' : null, count: 0, late: false, due, faint: false, ...(event ? { event } : {}) };
}

export type MonthCell = 'today' | 'late' | 'open' | 'done' | 'event' | null;
export type YearMonth = { month: string; done: number; open: number; late: number; past: boolean; current: boolean;
  /** Monday-first: blanks before the 1st, then one entry per day. */ lead: number; days: MonthCell[] };

/** Year view: per month the finished count (past months) or what is left, late work, and a bar per day. */
export function yearMonths(year: string, tasks: readonly TuTask[], folderId: string | null, today: string,
  missed: readonly { day: string; folderId: string | null }[] = []): YearMonth[] {
  const byDay = new Map<string, { open: number; done: number; late: number; event?: boolean }>();
  const months = Array.from({ length: 12 }, (_, i) => {
    const month = year + '-' + String(i + 1).padStart(2, '0'), first = month + '-01';
    const length = Math.round(daysBetween(first, addDays(first, 32).slice(0, 7) + '-01'));
    return { month, done: 0, open: 0, late: 0, past: month < today.slice(0, 7), current: month === today.slice(0, 7),
      lead: weekday(first) - 1, days: [] as MonthCell[], length };
  });
  const record = (task: TuTask) => {
    // 일정 줄: an 일정 is no month count; its days come from eventsOn below (Codex 4차 4).
    if (!rowShow(task).counts) return;
    const m = months[Number(task.do_date!.slice(5, 7)) - 1];
    const late = task.status === 'open' && isLate(task, today);
    if (task.status === 'done') m.done++;
    else if (task.status === 'open') { m.open++; if (late) m.late++; }
    if (task.do_unit !== 'day') return;
    const d = byDay.get(task.do_date!) ?? { open: 0, done: 0, late: 0 };
    if (task.status === 'open') { d.open++; if (late) d.late++; } else if (task.status === 'done') d.done++;
    byDay.set(task.do_date!, d);
  };
  for (const task of tasks) {
    if (task.parent_id || task.deleted_at || !task.do_date?.startsWith(year + '-') || (folderId && task.folder_id !== folderId)) continue;
    if (task.do_unit !== 'day' && task.do_unit !== 'week' && task.do_unit !== 'month') continue;
    record(task);
  }
  // Rule A (12/4): live non-skipped own-dated subtasks join the year view (undated, skipped, or orphaned subtasks stay out).
  for (const s of ownDatedSubtasks(tasks)) {
    const task = s.task;
    const effFolder = s.root.folder_id ?? task.folder_id;
    if (!task.do_date?.startsWith(year + '-') || (folderId && effFolder !== folderId)) continue;
    if (task.do_unit !== 'day' && task.do_unit !== 'week' && task.do_unit !== 'month') continue;
    record(task);
  }
  // Codex 4차 4: every 일정 whose span overlaps the year marks its days in it (12/31~1/2 shows on 1/1 and 1/2 too).
  for (const d of eventsOn(tasks, year + '-01-01', year + '-12-31', folderId).keys()) byDay.set(d, { open: 0, done: 0, late: 0, ...byDay.get(d), event: true });
  for (const row of missed) {
    if (!row.day.startsWith(year + '-') || (folderId && row.folderId !== folderId)) continue;
    const m = months[Number(row.day.slice(5, 7)) - 1]; m.open++; m.late++;
    const d = byDay.get(row.day) ?? { open: 0, done: 0, late: 0 }; d.open++; d.late++; byDay.set(row.day, d);
  }
  return months.map(({ length, ...m }) => ({ ...m, days: Array.from({ length }, (_, i) => {
    const date = m.month + '-' + String(i + 1).padStart(2, '0'), d = byDay.get(date);
    if (!d) return null;
    if (!(d.open + d.done)) return d.event ? 'event' : null;
    if (date === today) return 'today';
    return d.late ? 'late' : d.open ? 'open' : 'done';
  }) }));
}

/** "끝냄 9" for a past month, "남은 일 9" otherwise; late work is added by the caller in its own colour. */
export function yearMonthLabel(m: YearMonth): string {
  if (m.past) return m.done ? '끝냄 ' + m.done : '';
  return m.open ? '남은 일 ' + m.open : m.done ? '끝냄 ' + m.done : '';
}

/** The week row a picked day sits in (Monday first), for the calendar folded while writing. */
export function weekOf(day: string): string[] {
  const start = startOfWeek(day);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** "11월 19일 목" */
export function dayChip(day: string): string {
  const wd = '월화수목금토일'[weekday(day) - 1];
  return Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8)) + '일 ' + wd;
}

// 폰 달력 날짜 누르기 (12/2 사용자 피드백, GEMINI-REVIEW-PHONE-CALENDAR-TAP): pressing a day only shows it; writing starts
// from the day's write line or the '+' at its head. Pure rules here, the screen in CalendarV12.

/** A day with nothing on it: no task, no repeat round, and no 이번 주·이번 달 task covering it (2번). */
export function calendarDayEmpty(content: { tasks: number; repeats: number; periods: number }): boolean {
  return content.tasks === 0 && content.repeats === 0 && content.periods === 0;
}

/**
 * The write line's words, the date shown (3번): '12월 5일에 할 일 쓰기'; a past day records what was done that day. The '+'
 * before them is the write line's own mark (its circle column), so the words carry none.
 */
export function calendarWritePlaceholder(day: string, today: string): string {
  const m = Number(day.slice(5, 7)), d = Number(day.slice(8));
  return day < today ? `${m}월 ${d}일에 한 일 적기` : `${m}월 ${d}일에 할 일 쓰기`;
}

/** The '+' at the day's head (3번), read aloud with its date. */
export function calendarWriteLabel(day: string, today: string): string {
  return calendarWritePlaceholder(day, today);
}

/** The month grid folds to the picked week while a line on the picked day is being written (4번). */
export function calendarFolded(opts: { annual: boolean; writing: string | null; day: string; full: boolean }): boolean {
  return !opts.annual && opts.writing === opts.day && !opts.full;
}

/**
 * Whether the line being written holds text that a move to another day saves first (5번): text typed since the line was
 * focused (`before`: '' for the write line, the title for a task). Blank text is nothing to save.
 */
export function calendarDraftPending(value: string, before: string): boolean {
  return !!value.trim() && value !== before;
}

/** '12/5에 저장했어요' (5번). */
export function calendarSavedNotice(day: string): string {
  return Number(day.slice(5, 7)) + '/' + Number(day.slice(8)) + '에 저장했어요';
}
