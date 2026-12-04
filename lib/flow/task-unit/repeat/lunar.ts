// 음력 반복 (D6, BATCH-PLAN-v1.4 §2 순서 5; TECH-DESIGN §1 D6, §5 Q3; REPEAT-WIDE-PLAN-v2 §3-3, S3a). A lunar yearly rule
// {freq:'yearly', calendar:'lunar', month 1..12, month_day 1..30, leap?:true} turns into one solar day per lunar year:
// - a 29-day month shows its 29th for a 30;
// - leap:true uses that year's 윤달 when the year has it, otherwise the ordinary month's same day;
// - a lunar 12th month that reaches into the next solar year shows there (lunar year y−1 is read for solar year y);
// - past the table's last lunar day (2050-11-18 = solar 2050-12-31) there is no day ('unsupported'), never a guessed one.
//
// The lunar → solar table is the kor-lunar library (KASI data, lunar 1890-01-01..2050-11-18). It loads apart from the first
// load (G-02): repeat/lunar-loader.ts is the only place that imports it, and installs the converter here once loaded. Before
// that a lunar rule simply has no day (the engine never throws and never invents one) and asks the loader to load.
import type { TuRepeatRule } from '../model/types';

/**
 * App write switch (TECH-DESIGN §3 V4 `LUNAR_WRITE`). On after S3a: kor-lunar 1.7.0 installed and lunar.test.ts matches
 * KASI's published lunar months 2025~2028 and the holiday/leap/clamp/2050 cases (REPEAT-WIDE-PLAN-v2 §4).
 */
export const LUNAR_WRITE: boolean = true;
/** Lunar years the table covers (kor-lunar: 1890..2050). Outside them a lunar rule has no day. */
export const LUNAR_FIRST_YEAR = 1890;
export const LUNAR_LAST_YEAR = 2050;
/** The table's last lunar day (kor-lunar LunarTable.MAX_*): lunar 2050-11-18 = solar 2050-12-31. */
export const LUNAR_LAST_DAY = { year: 2050, month: 11, day: 18 } as const;

/**
 * The solar day of lunar `year`/`month`/`day` (leap = that year's 윤달), or null when that lunar day does not exist
 * (a 29-day month's 30th, a leap month the year lacks, a day outside the table).
 */
export type LunarConverter = (year: number, month: number, day: number, leap: boolean) => string | null;

let converter: LunarConverter | null = null;
let requestLoad: (() => void) | null = null;

/** Whether a lunar table is loaded. */
export function lunarAvailable(): boolean {
  return converter !== null;
}
/** repeat/lunar-loader.ts installs the kor-lunar adapter here; tests may install a stand-in table. */
export function setLunarConverter(next: LunarConverter | null): void {
  converter = next;
}
/** repeat/lunar-loader.ts registers how to start loading the table; the engine calls it when it meets a lunar rule unloaded. */
export function setLunarLoadRequest(next: (() => void) | null): void {
  requestLoad = next;
}
export function lunarToSolar(year: number, month: number, day: number, leap: boolean): string | null {
  if (!converter) throw new Error('lunar-unavailable');
  return converter(year, month, day, leap);
}

export type LunarRule = TuRepeatRule & { calendar: 'lunar'; month: number; month_day: number };
export function isLunarRule(rule: TuRepeatRule): rule is LunarRule {
  return rule.freq === 'yearly' && rule.calendar === 'lunar';
}

/**
 * One lunar year's day of a rule:
 * - 'day': the solar `date`; `leap` says whether the 윤달 was used, `day` is the lunar day used (29 when a 30 was clamped);
 * - 'unsupported': the lunar day lies outside the table (before 1890 or after 2050-11-18) — show nothing, never a guess;
 * - 'not-loaded': the table has not loaded yet (a load has been asked for).
 */
export type LunarDay =
  | { kind: 'day'; date: string; leap: boolean; day: number }
  | { kind: 'unsupported' }
  | { kind: 'not-loaded' };

type LunarDate = Pick<LunarRule, 'month' | 'month_day' | 'leap'>;
const afterTable = (year: number, month: number, day: number) =>
  year > LUNAR_LAST_DAY.year || year === LUNAR_LAST_DAY.year &&
    (month > LUNAR_LAST_DAY.month || month === LUNAR_LAST_DAY.month && day > LUNAR_LAST_DAY.day);

export function resolveLunarDay(rule: LunarDate, year: number): LunarDay {
  const { month, month_day: day } = rule;
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 30 ||
    year < LUNAR_FIRST_YEAR || afterTable(year, month, Math.min(day, 29))) return { kind: 'unsupported' };
  if (!converter) { requestLoad?.(); return { kind: 'not-loaded' }; }
  const leap = rule.leap === true && converter(year, month, 1, true) !== null;
  // A leap month after the table's last ordinary day (2050 has its 윤달 in the 3rd month, so this is a guard only).
  if (leap && year === LUNAR_LAST_DAY.year && month >= LUNAR_LAST_DAY.month) return { kind: 'unsupported' };
  const exact = converter(year, month, day, leap);
  if (exact) return { kind: 'day', date: exact, leap, day };
  const clamped = day === 30 && !afterTable(year, month, 29) ? converter(year, month, 29, leap) : null;
  return clamped ? { kind: 'day', date: clamped, leap, day: 29 } : { kind: 'unsupported' };
}

/** The solar day of `rule` in lunar year `year` (rules above), or null. Throws 'lunar-unavailable' without a table. */
export function lunarDayIn(rule: LunarRule, year: number): string | null {
  const r = resolveLunarDay(rule, year);
  if (r.kind === 'not-loaded') throw new Error('lunar-unavailable');
  return r.kind === 'day' ? r.date : null;
}

/**
 * Every solar day of `rule` within from..to (inclusive), ascending. Read-safe, never throws: empty while the table has not
 * loaded (and the load is asked for), and nothing past the table's last day.
 */
export function lunarDaysBetween(rule: LunarRule, from: string, to: string): string[] {
  if (from > to) return [];
  if (!lunarAvailable()) { requestLoad?.(); return []; }
  const out: string[] = [];
  // A lunar year's days fall in its solar year or early in the next one, so lunar year y−1 can land in solar year y.
  for (let y = Math.max(Number(from.slice(0, 4)) - 1, LUNAR_FIRST_YEAR), last = Math.min(Number(to.slice(0, 4)), LUNAR_LAST_YEAR); y <= last; y++) {
    const r = resolveLunarDay(rule, y);
    if (r.kind === 'day' && r.date >= from && r.date <= to && out[out.length - 1] !== r.date) out.push(r.date);
  }
  return out;
}
