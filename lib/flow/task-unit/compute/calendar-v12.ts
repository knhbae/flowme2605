// today-v4 (calendar-v1, 11/22): what the 캘린더 tab shows for a day and for a month of the year view.
import { addDays, startOfWeek, weekday } from './dates';
import { todayPeriodLabel } from './workspace';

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

// 년 보기 (yearMonths, yearMonthLabel) is in ./calendar-year: it loads when 년 is first opened (Codex 4차 FIX 5, G-02).
export type { MonthCell, YearMonth } from './calendar-year';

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
