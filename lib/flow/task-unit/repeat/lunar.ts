// 음력 반복 (D6, BATCH-PLAN-v1.4 §2 순서 5; TECH-DESIGN §1 D6, §5 Q3). A lunar yearly rule {freq:'yearly', calendar:'lunar',
// month 1..12, month_day 1..30, leap?:true} turns into one solar day per lunar year:
// - a 29-day month shows its 29th for a 30;
// - leap:true uses that year's 윤달 when the year has it, otherwise the ordinary month's same day.
//
// The lunar → solar table comes from a library (kor-lunar 1.6.1, KASI data, 1890..2050) whose install waits for the user's
// approval and a KASI cross-check. Until then this file is a stub: `lunarToSolar` throws 'lunar-unavailable', and the engine
// (repeat/engine.ts) shows no day for a lunar rule instead of guessing one. LUNAR_WRITE stays false, so no command writes a
// lunar rule; a row written by a newer build still reads (wire accepts it), it just has no days here.
import type { TuRepeatRule } from '../model/types';

/** App write switch (TECH-DESIGN §3 V4 `LUNAR_WRITE`): after the library is approved, installed and checked against KASI. */
export const LUNAR_WRITE: boolean = false;
/** Lunar years the table covers (kor-lunar: 1890..2050). Outside them a lunar rule has no day. */
export const LUNAR_LAST_YEAR = 2050;

/**
 * The solar day of lunar `year`/`month`/`day` (leap = that year's 윤달), or null when that lunar day does not exist
 * (a 29-day month's 30th, a leap month the year lacks, a year outside the table).
 */
export type LunarConverter = (year: number, month: number, day: number, leap: boolean) => string | null;

let converter: LunarConverter | null = null;

/** Whether a lunar table is loaded. False until the library lands. */
export function lunarAvailable(): boolean {
  return converter !== null;
}
/** The library adapter goes here once installed; tests install a fake table to exercise the engine branch. */
export function setLunarConverter(next: LunarConverter | null): void {
  converter = next;
}
export function lunarToSolar(year: number, month: number, day: number, leap: boolean): string | null {
  if (!converter) throw new Error('lunar-unavailable');
  return converter(year, month, day, leap);
}

export type LunarRule = TuRepeatRule & { calendar: 'lunar'; month: number; month_day: number };
export function isLunarRule(rule: TuRepeatRule): rule is LunarRule {
  return rule.freq === 'yearly' && rule.calendar === 'lunar';
}

/** The solar day of `rule` in lunar year `year` (rules above), or null. Throws 'lunar-unavailable' without a table. */
export function lunarDayIn(rule: LunarRule, year: number): string | null {
  if (year < 1 || year > LUNAR_LAST_YEAR) return null;
  const tryDay = (leap: boolean) => lunarToSolar(year, rule.month, rule.month_day, leap) ??
    (rule.month_day === 30 ? lunarToSolar(year, rule.month, 29, leap) : null);
  return (rule.leap ? tryDay(true) : null) ?? tryDay(false);
}

/** Every solar day of `rule` within from..to (inclusive), ascending. Empty without a table (read-safe, never throws). */
export function lunarDaysBetween(rule: LunarRule, from: string, to: string): string[] {
  if (!lunarAvailable() || from > to) return [];
  const out: string[] = [];
  // A lunar year's days fall in its solar year or early in the next one, so lunar year y−1 can land in solar year y.
  for (let y = Number(from.slice(0, 4)) - 1, last = Math.min(Number(to.slice(0, 4)), LUNAR_LAST_YEAR); y <= last; y++) {
    const day = lunarDayIn(rule, y);
    if (day && day >= from && day <= to && out[out.length - 1] !== day) out.push(day);
  }
  return out;
}
