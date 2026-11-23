/** Small calendar helpers for plan authoring (UTC noon, no locale or timezone dependence). */
const DAY_MS = 86_400_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

function noon(date: string): Date {
  return new Date(date + 'T12:00:00.000Z');
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_RE.test(value)) return false;
  const d = noon(value);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, days: number): string {
  return new Date(noon(date).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((noon(to).getTime() - noon(from).getTime()) / DAY_MS);
}

/** ISO weekday, Monday = 1 … Sunday = 7. */
export function isoWeekday(date: string): number {
  return noon(date).getUTCDay() || 7;
}

/** The Monday after `today` (a Monday counts the next week's). */
export function nextMonday(today: string): string {
  return addDays(today, 8 - isoWeekday(today));
}

export function weekdayName(isoDay: number): string {
  return WEEKDAY_NAMES[isoDay % 7];
}

/** 11/29 */
export function shortDate(date: string): string {
  return Number(date.slice(5, 7)) + '/' + Number(date.slice(8, 10));
}

/** 11/29(일) */
export function shortDateWeekday(date: string): string {
  return shortDate(date) + '(' + WEEKDAY_NAMES[noon(date).getUTCDay()] + ')';
}

/** 11월 29일(일) */
export function longDate(date: string): string {
  return Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8, 10)) + '일(' + WEEKDAY_NAMES[noon(date).getUTCDay()] + ')';
}

/** "12월 14일", with the year when it is far from `near` (a phase's own date written into the plan text). */
export function dateWords(date: string, near?: string | null): string {
  const md = Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8, 10)) + '일';
  if (near && Math.abs(daysBetween(near, date)) > 260) return Number(date.slice(0, 4)) + '년 ' + md;
  return md;
}

export function isWholeMonth(start: string, end: string): boolean {
  return start.slice(8) === '01' && start.slice(0, 7) === end.slice(0, 7) && addDays(end, 1).slice(8) === '01';
}
