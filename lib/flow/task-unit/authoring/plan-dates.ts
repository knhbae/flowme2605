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

/** The same day `months` months away, or that month's last day (11/27 + 2 → 1/27; 1/31 + 1 → 2/28). */
export function addMonthsClamped(date: string, months: number): string {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  const year = Math.floor(total / 12), month = total - year * 12 + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(Math.min(Number(date.slice(8, 10)), last)).padStart(2, '0');
}

/**
 * 12/1 flow-dates: the Mondays of the weeks a "주 N회" without days runs in (one "매주 안에" task each). Each 7-day stretch of
 * its span, counted from its first day, is the Monday–Sunday week holding most of that stretch, so a span that starts
 * mid-week (6주 달리기 from a Tuesday, 8~7주 전 from a Sunday) neither shares its last week with the next phase nor adds a
 * week at the end. to-flow-draft stores it as that many weeks; the preview shows the same weeks.
 */
export function periodWeekStarts(start: string, end: string): string[] {
  const out: string[] = [];
  for (let s = start; s <= end; s = addDays(s, 7)) {
    const e = addDays(s, 6) < end ? addDays(s, 6) : end;
    const mid = addDays(s, Math.floor(daysBetween(s, e) / 2));
    const monday = addDays(mid, 1 - isoWeekday(mid));
    if (out[out.length - 1] !== monday) out.push(monday);
  }
  return out;
}


/**
 * 12/1 flow-dates (Codex r3): `date` as months and days from `base` (its own day, or with `first` the 1st of its month), the
 * months chosen so the days are fewest (flow/types FlowMonthOffset; flow/projection monthOffsetOf is the same rule).
 */
export function monthOffsetOf(base: string, date: string, first = false): { months: number; days: number; first?: true } {
  const origin = first ? base.slice(0, 8) + '01' : base;
  const guess = (Number(date.slice(0, 4)) - Number(origin.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(origin.slice(5, 7));
  let best = { months: guess, days: daysBetween(addMonthsClamped(origin, guess), date) };
  for (const m of [guess - 1, guess + 1]) {
    const days = daysBetween(addMonthsClamped(origin, m), date);
    if (Math.abs(days) < Math.abs(best.days)) best = { months: m, days };
  }
  return first ? { ...best, first: true } : best;
}

/** The day an offset names from `anchor`: days, or months by the same-day rule (flow/projection offsetDate). */
export function offsetDate(anchor: string, off: number | { months: number; days: number; first?: true }): string {
  if (typeof off === 'number') return addDays(anchor, off);
  return addDays(addMonthsClamped(off.first ? anchor.slice(0, 8) + '01' : anchor, off.months), off.days);
}
