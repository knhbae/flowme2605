// The reader's repeat rule → the app's TuRepeatRule (model/stage3.ts), with the v1.4 keys (D1 months, D2 from:'plan',
// D6 calendar:'lunar'/leap) mirrored locally until the data branch's TuRepeatRule lands here.
import type { TuGoal } from '../../model/goal';
import { weekday as isoWeekday, isTuDate } from '../../compute/dates';
import type { FlowRepeatRuleV14 } from '../types';
import type { ReadRepeatRule } from './types';

/** = data branch TuRepeatRule (c141916c model/stage3.ts): switch the import when it lands. */
export type ReadTuRepeatRule = FlowRepeatRuleV14;

export type RepeatRuleNote =
  /** '매주 …' with no day and no start day to take it from: once a week, any day ('매주 안에'). */
  | 'weekly-any-day'
  /** 'N주마다' kept as every 7N days (same days from the start, no weekday needed). */
  | 'weeks-as-days';
export type RepeatRuleRefusal =
  /** 'N개월마다' needs the start's day of the month, and there is no start day yet. */
  | 'needs-start-day'
  /** A number the app's rule does not hold (매달 32일, 13월, 400일마다, 3년마다 …). */
  | 'out-of-range'
  /** '1개월 10일마다': months and days together. */
  | 'mixed-interval';
export type MappedRepeat =
  | { ok: true; rule: ReadTuRepeatRule; goal: TuGoal | null; notes: RepeatRuleNote[] }
  | { ok: false; why: RepeatRuleRefusal };

/** Reader weekdays are 0 = Sunday … 6; the app's are ISO 1 = Monday … 7. */
const iso = (d: number) => (d === 0 ? 7 : d);
const inRange = (n: number, lo: number, hi: number) => Number.isSafeInteger(n) && n >= lo && n <= hi;

/**
 * One reader rule as the app stores it. `start` is the series' first day when it is known (a paste or one line); a Flow step
 * counted from a milestone has none, so a rule that takes its day from the start ('매주' alone, 'N개월마다') cannot be fixed.
 */
export function toTuRepeatRule(r: ReadRepeatRule, start: string | null): MappedRepeat {
  const ok = (rule: ReadTuRepeatRule, notes: RepeatRuleNote[] = [], goal: TuGoal | null = null): MappedRepeat => ({ ok: true, rule, goal, notes });
  const startDay = start && isTuDate(start) ? start : null;
  switch (r.type) {
    case 'daily': return ok({ freq: 'daily' });
    case 'weekly': {
      if (!r.days) return startDay ? ok({ freq: 'weekly', weekdays: [isoWeekday(startDay)] }) : ok({ freq: 'weekly', period_only: true }, ['weekly-any-day']);
      const days = [...new Set(r.days.map(iso))].sort((a, b) => a - b);
      if (!days.length || !days.every(d => inRange(d, 1, 7))) return { ok: false, why: 'out-of-range' };
      // rules v2 '격주 토요일': every 2 weeks on those days
      if (r.every !== undefined && r.every !== 1) return inRange(r.every, 2, 52) ? ok({ freq: 'weekly', interval: r.every, weekdays: days }) : { ok: false, why: 'out-of-range' };
      return days.join() === '1,2,3,4,5' ? ok({ freq: 'weekdays' }) : ok({ freq: 'weekly', weekdays: days });
    }
    // 주 N회: once in each week ('매주 안에'), the count is each week's goal (기록 종류 v3, as authoring/to-flow-draft does)
    case 'perWeek': return inRange(r.count, 1, 7) ? ok({ freq: 'weekly', period_only: true }, [], { target: r.count, unit: '회' }) : { ok: false, why: 'out-of-range' };
    // month_day 31 is the month's last day in a shorter month (repeat/engine dateInMonth)
    case 'monthlyLast': return ok({ freq: 'monthly', month_day: 31 });
    case 'monthlyNth':
      return (r.nth === -1 || inRange(r.nth, 1, 5)) && inRange(r.dow, 0, 6) ? ok({ freq: 'monthly', nth: { week: r.nth, weekday: iso(r.dow) } }) : { ok: false, why: 'out-of-range' };
    case 'monthlyDay': return inRange(r.day, 1, 31) ? ok({ freq: 'monthly', month_day: r.day }) : { ok: false, why: 'out-of-range' };
    case 'yearly': {
      const months = [...new Set(r.months)].sort((a, b) => a - b);
      if (!months.length || !months.every(m => inRange(m, 1, 12)) || !inRange(r.day, 1, 31)) return { ok: false, why: 'out-of-range' };
      // D1: several months in one rule, ascending, never with `month`
      return months.length === 1 ? ok({ freq: 'yearly', month: months[0], month_day: r.day }) : ok({ freq: 'yearly', months, month_day: r.day });
    }
    case 'interval': {
      const from = r.from === 'plan' ? { from: 'plan' as const } : {}; // D2: absent = from the day it was finished
      if (r.months && r.days) return { ok: false, why: 'mixed-interval' };
      if (r.months) {
        if (!inRange(r.months, 1, 24)) return { ok: false, why: 'out-of-range' };
        if (!startDay) return { ok: false, why: 'needs-start-day' };
        return ok({ freq: 'monthly', interval: r.months, month_day: Number(startDay.slice(8)), ...from });
      }
      if (!inRange(r.days, 1, 365)) return { ok: false, why: 'out-of-range' };
      if (r.days === 1 && r.from === 'done') return ok({ freq: 'daily' }); // as authoring/to-flow-draft: '1일마다' is 매일
      // N주마다 with a start day: weekly on its weekday; without one, the same days counted as 7N days
      if (r.days % 7 === 0 && startDay && inRange(r.days / 7, 1, 52)) return ok({ freq: 'weekly', interval: r.days / 7, weekdays: [isoWeekday(startDay)], ...from });
      return ok({ freq: 'daily', interval: r.days, ...from }, r.days % 7 === 0 ? ['weeks-as-days'] : []);
    }
  }
}

/** D6: '음력 8월 15일' as a yearly lunar rule (month_day 1..30; leap only as true). */
export function lunarRule(month: number, day: number, leap: boolean): ReadTuRepeatRule | null {
  if (!inRange(month, 1, 12) || !inRange(day, 1, 30)) return null;
  return { freq: 'yearly', calendar: 'lunar', month, month_day: day, ...(leap ? { leap: true as const } : {}) };
}
