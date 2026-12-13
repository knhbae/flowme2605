import { programLocalDate } from '../../integrated-poc/execution';
import type { TuUnit } from '../model/types';

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function noon(date: string): Date {
  return new Date(date + 'T12:00:00.000Z');
}
function format(date: Date): string {
  const year = date.getUTCFullYear();
  if (!(year >= 1 && year <= 9999)) throw new RangeError('date');
  return date.toISOString().slice(0, 10);
}
export function isTuDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 10 || !DATE.test(value) || value.startsWith('0000')) return false;
  const date = noon(value);
  return Number.isFinite(date.getTime()) && format(date) === value;
}

/** Bounds for new deadline writes only. Existing rows and other calendar dates remain readable. */
export const MIN_DUE_DATE = '2000-01-01';
export const MAX_DUE_DATE = '2100-12-31';
export function isTuDueDate(value: unknown): value is string {
  return isTuDate(value) && value >= MIN_DUE_DATE && value <= MAX_DUE_DATE;
}

function calendar(date: string): Date {
  if (!isTuDate(date)) throw new RangeError('date');
  return noon(date);
}
export function addDays(date: string, days: number): string {
  if (!Number.isSafeInteger(days)) throw new RangeError('days');
  return format(new Date(calendar(date).getTime() + days * DAY_MS));
}
export function daysBetween(from: string, to: string): number {
  return (calendar(to).getTime() - calendar(from).getTime()) / DAY_MS;
}
/** ISO weekday, Monday = 1. */
export function weekday(date: string): number {
  return calendar(date).getUTCDay() || 7;
}
export function startOfWeek(date: string): string {
  return addDays(date, 1 - weekday(date));
}
export function endOfMonth(date: string): string {
  const day = calendar(date);
  day.setUTCMonth(day.getUTCMonth() + 1, 0);
  return format(day);
}
export function periodEnd(unit: TuUnit, date: string | null): string | null {
  if (unit === 'none' || date === null) return null;
  calendar(date);
  if (unit === 'week') return addDays(date, 6);
  if (unit === 'month') return endOfMonth(date);
  if (unit === 'year') return date.slice(0, 4) + '-12-31';
  return date;
}
export function localToday(now = new Date()): string { return programLocalDate(now); }
