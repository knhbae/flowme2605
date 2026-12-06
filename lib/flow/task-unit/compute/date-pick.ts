// today-v5 #7 (12/1): picking a far date. Quick chips (오늘 · 내일 · 다음 주 · 다음 달) and the year/month grid that the
// month title '2027년 3월 ▾' opens, so a date a year away takes two or three taps instead of paging month by month.
import { addDays, endOfMonth } from './dates';

export type DateQuickKey = 'today' | 'tomorrow' | 'next-week' | 'next-month';
export type DateQuickChip = { key: DateQuickKey; label: string; date: string };

/** The same day of the month `step` months on, clamped to that month's last day (1/31 + 1 month = 2/28 or 2/29). */
export function sameDayMonthsOn(day: string, step: number): string {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7)) - 1 + step;
  const year = y + Math.floor(m / 12), month = ((m % 12) + 12) % 12 + 1;
  const first = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-01';
  const last = Number(endOfMonth(first).slice(8));
  return first.slice(0, 8) + String(Math.min(Number(day.slice(8)), last)).padStart(2, '0');
}

/** 오늘 · 내일 · 다음 주 (same weekday, +7 days) · 한 달 뒤 (same day next month, clamped). next14d 5 (평가 3회 A): the
 * month arrow beside it was also named '다음 달' and a press meant to page the calendar saved 1/1; the chip says how far it
 * moves the date and the arrows say they only show another month (다음 달 보기 · 지난달 보기). */
export function dateQuickChips(today: string): DateQuickChip[] {
  return [
    { key: 'today', label: '오늘', date: today },
    { key: 'tomorrow', label: '내일', date: addDays(today, 1) },
    { key: 'next-week', label: '다음 주', date: addDays(today, 7) },
    { key: 'next-month', label: '한 달 뒤', date: sameDayMonthsOn(today, 1) },
  ];
}

/** How many years the year row shows at once. */
export const YEAR_SPAN = 4;

/** The first year of the year row that holds `year`: rows are counted from this year (2026–2029, 2030–2033, …). */
export function yearRowStart(year: number, thisYear: number): number {
  return thisYear + Math.floor((year - thisYear) / YEAR_SPAN) * YEAR_SPAN;
}

/** The month a year/month grid pick shows: 'YYYY-MM-01'. */
export function monthStart(year: number, month: number): string {
  return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-01';
}

/** '2027년 3월' for a day or month string. */
export function yearMonthTitle(day: string): string {
  return day.slice(0, 4) + '년 ' + Number(day.slice(5, 7)) + '월';
}
