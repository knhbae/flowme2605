// Pure rules for the test-account-only "today-v4" preview screen.
import { addDays, endOfMonth, isTuDate, weekday } from './dates';
import { monthOf, periodStart, shiftMonth, shortDayWithWeekday, type PeriodUnit } from './workspace';
import type { TuTaskLine } from './today-window';
import { compareOrder } from '../model/sort-key';
import type { TuFolder, TuJsonObject, TuTask } from '../model/types';

export const UI_PREVIEW_TODAY_V4 = 'today-v4';
/** The preview is on only when the account settings name it exactly. */
export function previewFromSettings(settings: TuJsonObject | null | undefined): boolean {
  return !!settings && settings.ui_preview === UI_PREVIEW_TODAY_V4;
}
const cacheKey = (owner: string) => 'flowme:tu:ui-preview:' + owner;
type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** The open response is the source of truth; this copy only serves offline starts and the migration pages. */
export function rememberPreview(storage: KeyStore | undefined, owner: string, on: boolean) {
  try { if (on) storage?.setItem(cacheKey(owner), UI_PREVIEW_TODAY_V4); else storage?.removeItem(cacheKey(owner)); } catch { /* Private mode keeps the default screen. */ }
}
export function rememberedPreview(storage: KeyStore | undefined, owner: string): boolean {
  try { return storage?.getItem(cacheKey(owner)) === UI_PREVIEW_TODAY_V4; } catch { return false; }
}
/**
 * - settings: a successful open. It decides, and the remembered copy follows it.
 * - offline: the device is offline (a network error or navigator.onLine false). Only the 오늘 screen may use the copy.
 * - unsure: anything else (5xx, 4xx, a malformed reply, a timeout). The old screen shows; the copy is left as it is.
 */
export type PreviewAnswer = { kind: 'settings'; settings: TuJsonObject | null | undefined } | { kind: 'offline' } | { kind: 'unsure' };
export function previewFromAnswer(storage: KeyStore | undefined, owner: string, answer: PreviewAnswer, allowCopy: boolean): boolean {
  if (answer.kind === 'unsure') return false;
  if (answer.kind === 'offline') return allowCopy && rememberedPreview(storage, owner);
  const on = previewFromSettings(answer.settings);
  rememberPreview(storage, owner, on);
  return on;
}

// ---------- list rows ----------
/** Future View v1.2 (phone stage 1): a month bucket starting after the 7-day window (8+ days ahead). */
export type V4Bucket = {
  kind: 'bucket';
  key: string;
  /** First day of the month (YYYY-MM-01). */
  month: string;
  /** First day covered by this bucket (equals `month` unless the 7-day window reaches into this month). */
  from: string;
  /** Last day of this month (YYYY-MM-DD). */
  to: string;
  /** True when the 7-day window already covered the beginning of this month ("N월 남은 날"). */
  partial: boolean;
  /** True when this bucket owns the month's "N월 안에" block (false for today's month, which stays in the fold row). */
  hasMonthBlock: boolean;
  /** True when the month's "N월 안에" block currently has content. */
  monthHasContent: boolean;
  /** True when this bucket is today's month (hasMonthBlock = false) and "이번 달 안에" above has content. */
  monthFoldHasContent?: boolean;
  /** Dated days inside [from, to] that have content, in ascending order. */
  days: string[];
  /** Week periods (Monday dates) inside [from, to] that have content, in ascending order. */
  weeks: string[];
};
/** Today Tidy v1.3 (B): two or more consecutive empty month buckets folded into one faint row. */
export type V4BucketGroup = {
  kind: 'bucket-group';
  key: string;
  buckets: V4Bucket[];
};
export type V4Row =
  | { kind: 'month'; key: string; month: string }
  | { kind: 'period'; key: string; unit: PeriodUnit; date: string }
  | { kind: 'day'; key: string; date: string }
  /** Empty day row (in bucket mode, one row per empty day from tomorrow through +7 days). */
  | { kind: 'empty'; key: string; dates: string[] }
  /** V12-2: from next week on, a header for a week that holds anything (start = its Monday). */
  | { kind: 'whead'; key: string; start: string }
  /** V12-2: a header for a later month that holds anything (month = its first day); replaces the month divider. */
  | { kind: 'mhead'; key: string; month: string }
  | V4Bucket;
export type V4Plan = {
  /** First day of the list. Earlier days are never shown. */
  start: string; end: string; today: string;
  dayHasContent: (date: string) => boolean;
  periodHasContent: (unit: PeriodUnit, date: string) => boolean;
  /**
   * A period row ("week/2026-11-30") that is being written in. It stays a row before its first day even when that
   * day is now the start or the period now holds today (midnight), so its lines keep their place until writing ends.
   */
  keep?: string;
  /** V12-1: up to this day (the end of this week), an empty day after tomorrow is a thin "empty" row instead of nothing. */
  emptyUntil?: string;
  /** Days whose thin row was split from a run (each shows on its own row). */
  split?: ReadonlySet<string>;
  /**
   * V12-2: after this week, weeks and later months that hold anything get a header row; "그 주 안에" / "N월 안에" tasks
   * sit right under it. In a later month whose tasks fall in one week only, that week's header is left out.
   */
  heads?: boolean;
  /**
   * Future View v1.2: tomorrow through 7 days show one row per day (empty days get an individual "+ 쓰기" row);
   * from 8 days ahead, months become collapsible buckets (replaces V12-2 week/month heads).
   */
  buckets?: boolean;
  /** Today Tidy v1.3 (B, phone only): fold runs of 2+ empty days from the day after tomorrow onward (same month). */
  foldEmpty?: boolean;
  /** Empty month buckets are included up to this many months ahead of today's month (default 3). */
  emptyMonths?: number;
};
/** Default number of months ahead that still render an empty month bucket (11/25 user decision: 3 months). */
export const FUTURE_EMPTY_MONTHS = 3;
// A year bucket stays under 그 밖. A month bucket comes before a week bucket on the same day.
const PERIODS: readonly PeriodUnit[] = ['month', 'week'];
/**
 * Today and tomorrow always show (and the start day, when the list was opened at an earlier day). Any other day
 * shows only when it has something in it; empty days are left out entirely. A month divider sits only between
 * two shown rows of different months. A later period bucket comes just before its first day, only when it has
 * something in it. The periods holding today (this week, this month) are not rows: they sit in one folded row above
 * today (see periodFold).
 * When `plan.buckets` is true (Future View v1.2), tomorrow through +7 days each get their own row (empty days as
 * single-day `empty` rows), and days from +8 onward are grouped into monthly `bucket` rows.
 */
export function planV4Rows(plan: V4Plan): V4Row[] {
  if (plan.buckets) return planV4BucketRows(plan);
  const rows: V4Row[] = [];
  const tomorrow = addDays(plan.today, 1);
  let month = '';
  const push = (row: V4Row, m: string) => {
    if (month && m !== month) rows.push({ kind: 'month', key: 'month/' + m, month: m + '-01' });
    month = m;
    rows.push(row);
  };
  // ---- V12-2 headers (only with plan.heads, only after this week) ----
  const weekEnd = addDays(periodStart('week', plan.today), 6), thisMonth = plan.today.slice(0, 7);
  const later = (date: string) => !!plan.heads && date > weekEnd;
  // Per month (after this week): the weeks that hold a dated task in that month, or a "그 주 안에" task starting there.
  const weeksIn = new Map<string, Set<string>>();
  // The month a later week belongs to: the month of its first task (a week from 11/30 holding only 12/3 is December's).
  const weekMonth = new Map<string, string>();
  if (plan.heads) for (let d = addDays(weekEnd, 1); d <= plan.end; d = addDays(d, 1)) {
    const ws = periodStart('week', d), has = d === tomorrow || plan.dayHasContent(d) || (d === ws && plan.periodHasContent('week', ws));
    if (has) { const set = weeksIn.get(d.slice(0, 7)) ?? new Set<string>(); set.add(ws); weeksIn.set(d.slice(0, 7), set);
      if (!weekMonth.has(ws)) weekMonth.set(ws, d.slice(0, 7)); }
  }
  const headed = new Set<string>();
  const ensureMonth = (m: string) => {
    if (m <= thisMonth || headed.has('m' + m)) return;
    headed.add('m' + m); month = m;
    rows.push({ kind: 'mhead', key: 'mhead/' + m, month: m + '-01' });
    if (plan.periodHasContent('month', m + '-01')) rows.push({ kind: 'period', key: 'month/' + m + '-01', unit: 'month', date: m + '-01' });
  };
  // Headers follow dates: a week header on its Monday, a month header on its 1st (the month first when both fall on the
  // same day). In a later month whose tasks fall in one week only, that week has no header of its own.
  for (let date = plan.start; date <= plan.end; date = addDays(date, 1)) {
    const m = date.slice(0, 7);
    if (later(date)) {
      if (date === m + '-01' && m > thisMonth && ((weeksIn.get(m)?.size ?? 0) > 0 || plan.periodHasContent('month', date))) ensureMonth(m);
      const ws = periodStart('week', date), wm = weekMonth.get(ws);
      if (date === ws && wm && !headed.has('w' + ws)) {
        headed.add('w' + ws);
        if (!(wm > thisMonth && (weeksIn.get(wm)?.size ?? 0) <= 1)) rows.push({ kind: 'whead', key: 'whead/' + ws, start: ws });
        if (plan.periodHasContent('week', ws)) rows.push({ kind: 'period', key: 'week/' + ws, unit: 'week', date: ws });
      }
      // Tomorrow always shows (when today is Sunday it is already next week).
      if (date === tomorrow || plan.dayHasContent(date)) { ensureMonth(m); month = m; rows.push({ kind: 'day', key: 'day/' + date, date }); }
      continue;
    }
    for (const unit of PERIODS) {
      const kept = plan.keep === unit + '/' + date && periodStart(unit, date) === date;
      if (kept || date > plan.start && periodStart(unit, date) === date && periodStart(unit, plan.today) !== date && plan.periodHasContent(unit, date))
        push({ kind: 'period', key: unit + '/' + date, unit, date }, m);
    }
    if (date === plan.today || date === tomorrow || date === plan.start || plan.dayHasContent(date))
      push({ kind: 'day', key: 'day/' + date, date }, m);
    else if (plan.emptyUntil && date > tomorrow && date <= plan.emptyUntil) {
      const last = rows[rows.length - 1];
      if (last?.kind === 'empty' && last.dates[last.dates.length - 1] === addDays(date, -1) && last.dates[0].slice(0, 7) === m
        && !plan.split?.has(date) && !plan.split?.has(last.dates[0])) last.dates.push(date);
      else push({ kind: 'empty', key: 'empty/' + date, dates: [date] }, m);
    }
  }
  return rows;
}
function planV4BucketRows(plan: V4Plan): V4Row[] {
  const rows: V4Row[] = [];
  const tomorrow = addDays(plan.today, 1);
  const windowEnd = addDays(plan.today, 7);
  const bucketStart = addDays(plan.today, 8);
  const thisMonth = monthOf(plan.today);
  const thisWeek = periodStart('week', plan.today);
  const emptyMonths = Math.max(0, plan.emptyMonths ?? FUTURE_EMPTY_MONTHS);
  const lastEmptyMonth = shiftMonth(thisMonth, emptyMonths);

  // 1. Start through today + 7 days: past days (when opened earlier) show only when start or non-empty;
  //    today and tomorrow are never folded; from day+2 onward, foldEmpty (B) merges 2+ consecutive same-month empty days.
  for (let date = plan.start; date <= windowEnd; date = addDays(date, 1)) {
    const isWeekStart = periodStart('week', date) === date;
    const keptWeek = plan.keep === 'week/' + date && isWeekStart;
    if (keptWeek || (isWeekStart && date > plan.today && date !== thisWeek && plan.periodHasContent('week', date))) {
      rows.push({ kind: 'period', key: 'week/' + date, unit: 'week', date });
    }
    if (date < plan.today) {
      if (date === plan.start || plan.dayHasContent(date)) rows.push({ kind: 'day', key: 'day/' + date, date });
    } else if (date === plan.today) {
      rows.push({ kind: 'day', key: 'day/' + date, date });
    } else if (plan.dayHasContent(date)) {
      rows.push({ kind: 'day', key: 'day/' + date, date });
    } else if (plan.foldEmpty && date > tomorrow) {
      const last = rows[rows.length - 1];
      if (
        last?.kind === 'empty'
        && last.dates[0] > tomorrow
        && last.dates[last.dates.length - 1] === addDays(date, -1)
        && last.dates[0].slice(0, 7) === date.slice(0, 7)
        && !plan.split?.has(date)
        && !plan.split?.has(last.dates[0])
      ) {
        last.dates.push(date);
      } else {
        rows.push({ kind: 'empty', key: 'empty/' + date, dates: [date] });
      }
    } else {
      rows.push({ kind: 'empty', key: 'empty/' + date, dates: [date] });
    }
  }

  // 2. From today + 8 days onward: monthly buckets. Empty months up to `emptyMonths` ahead of today's month
  //    are always included; months beyond that appear only when they hold dated tasks, "N월 안에" tasks, or week tasks.
  const firstBucketMonth = monthOf(bucketStart);
  const endMonth = plan.end >= bucketStart ? monthOf(plan.end) : firstBucketMonth;
  const lastScanMonth = endMonth > lastEmptyMonth ? endMonth : lastEmptyMonth;
  for (let m = firstBucketMonth; m <= lastScanMonth; m = shiftMonth(m, 1)) {
    const from = m === firstBucketMonth ? bucketStart : m;
    const to = endOfMonth(m);
    const partial = from > m;
    const hasMonthBlock = m > thisMonth;
    const monthBlockPresent = plan.periodHasContent('month', m) || plan.keep === 'month/' + m;
    const monthHasContent = hasMonthBlock && monthBlockPresent;
    const monthFoldHasContent = !hasMonthBlock && monthBlockPresent;
    const days: string[] = [];
    const weeks: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (d === periodStart('week', d) && d !== thisWeek && (plan.periodHasContent('week', d) || plan.keep === 'week/' + d)) {
        weeks.push(d);
      }
      if (plan.dayHasContent(d)) days.push(d);
    }
    const hasAny = monthHasContent || days.length > 0 || weeks.length > 0;
    if (m <= lastEmptyMonth || hasAny) {
      rows.push({
        kind: 'bucket',
        key: 'bucket/' + m.slice(0, 7),
        month: m,
        from,
        to,
        partial,
        hasMonthBlock,
        monthHasContent,
        monthFoldHasContent,
        days,
        weeks,
      });
    }
  }
  return rows;
}

const WEEKDAY_KO = '월화수목금토일';
/** Label for a month bucket header: "12월 남은 날", "1월", "2월" (year prefix only from 12 months ahead). */
export function bucketLabel(bucket: Pick<V4Bucket, 'month' | 'partial'>, today: string): string {
  const monthNum = Number(bucket.month.slice(5, 7));
  const sameHorizon = bucket.month < shiftMonth(monthOf(today), 12);
  const prefix = sameHorizon ? '' : bucket.month.slice(0, 4) + '년 ';
  return prefix + monthNum + (bucket.partial ? '월 남은 날' : '월');
}
/** Label for an empty day row inside the 7-day window: "27일 금", "12월 1일 화", "내일 · 26일 목". */
export function emptyDayLabel(date: string, today: string): string {
  const wd = WEEKDAY_KO[weekday(date) - 1];
  const d = Number(date.slice(8));
  const m = Number(date.slice(5, 7));
  const core = d === 1 ? m + '월 1일 ' + wd : d + '일 ' + wd;
  return date === addDays(today, 1) ? '내일 · ' + core : core;
}
/** Today Tidy v1.3 (B): label for an empty day or folded run of 2+ same-month empty days ("28~29일 · 비어 있음", "12월 1~3일 · 비어 있음"). */
export function emptyRunLabel(dates: readonly string[], today: string): string {
  if (dates.length <= 1) return emptyDayLabel(dates[0], today);
  const first = dates[0], last = dates[dates.length - 1];
  const d1 = Number(first.slice(8)), d2 = Number(last.slice(8));
  const prefix = d1 === 1 ? Number(first.slice(5, 7)) + '월 ' : '';
  return prefix + d1 + '~' + d2 + '일 · 비어 있음';
}
/** True when a month bucket has no tasks (including "이번 달 안에" tasks held above for today's month). */
export function isBucketEmpty(bucket: Pick<V4Bucket, 'monthHasContent' | 'monthFoldHasContent' | 'days' | 'weeks'>): boolean {
  return !bucket.monthHasContent && !bucket.monthFoldHasContent && bucket.days.length === 0 && bucket.weeks.length === 0;
}
/** Open "N월 안에" tasks held above in the fold row when this bucket is today's month ("N월 남은 날"). */
export function bucketMonthFoldCount(
  bucket: Pick<V4Bucket, 'month' | 'hasMonthBlock'>,
  periodOpen: (unit: PeriodUnit, date: string) => number,
): number {
  return bucket.hasMonthBlock ? 0 : periodOpen('month', bucket.month);
}
/** Today Tidy v1.3 (B): fold runs of 2+ consecutive empty month buckets into one bucket-group row. */
export function groupEmptyBuckets(
  rows: readonly V4Row[],
  keepSingle?: (bucket: V4Bucket) => boolean,
): Array<V4Row | V4BucketGroup> {
  const out: Array<V4Row | V4BucketGroup> = [];
  let run: V4Bucket[] = [];
  const flush = () => {
    if (run.length >= 2) {
      out.push({
        kind: 'bucket-group',
        key: 'bucket-group/' + run[0].month.slice(0, 7) + '..' + run[run.length - 1].month.slice(0, 7),
        buckets: run,
      });
    } else if (run.length === 1) {
      out.push(run[0]);
    }
    run = [];
  };
  for (const row of rows) {
    if (row.kind === 'bucket' && isBucketEmpty(row) && !keepSingle?.(row)) {
      run.push(row);
    } else {
      flush();
      out.push(row);
    }
  }
  flush();
  return out;
}
/** Label for a folded range of consecutive empty month buckets: "12월 남은 날~2월", "1월~2월". */
export function emptyBucketGroupLabel(buckets: readonly Pick<V4Bucket, 'month' | 'partial'>[], today: string): string {
  if (buckets.length <= 1) return bucketLabel(buckets[0], today);
  return bucketLabel(buckets[0], today) + '~' + bucketLabel(buckets[buckets.length - 1], today);
}
/** Fixed height (px) of the phone top row (v1.3) and bucket scroll margin top (44 + 8). */
export const PHONE_TOP_ROW_HEIGHT = 44;
export const BUCKET_SCROLL_MARGIN_TOP = PHONE_TOP_ROW_HEIGHT + 8;
/** Month (YYYY-MM-01) shown in the phone date head when a bucket is at the top, or null in the today/7-day area. */
export function activePhoneBucketMonth(today: string, viewDay?: string, topBucket?: string | null): string | null {
  if (topBucket) return monthOf(topBucket);
  if (topBucket === null) return null;
  if (viewDay && viewDay >= addDays(today, 8)) return monthOf(viewDay);
  return null;
}
/**
 * Phone date head label (v1.3):
 * - While writing on a chosen date (date sheet -> day): that date ("12월 18일 금").
 * - Scrolled into a month bucket: "12월" (year prefix from 12 months ahead).
 * - Otherwise: today's date ("11월 26일 목", without "오늘 ·").
 */
export function phoneDateHeadLabel(
  today: string,
  viewDay?: string,
  topBucket?: string | null,
  chosenDay?: string | null,
): string {
  if (chosenDay) {
    const sameHorizon = monthOf(chosenDay) < shiftMonth(monthOf(today), 12);
    return (sameHorizon ? '' : chosenDay.slice(0, 4) + '년 ') + shortDayWithWeekday(chosenDay);
  }
  const m = activePhoneBucketMonth(today, viewDay, topBucket);
  if (m) {
    const sameHorizon = m < shiftMonth(monthOf(today), 12);
    return (sameHorizon ? '' : m.slice(0, 4) + '년 ') + Number(m.slice(5, 7)) + '월';
  }
  return shortDayWithWeekday(today);
}
/** Open task count inside a bucket: its "N월 안에" tasks plus its dated tasks (and any week tasks starting inside it). */
export function bucketOpenCount(
  bucket: V4Bucket,
  dayOpen: (date: string) => number,
  periodOpen: (unit: PeriodUnit, date: string) => number,
): number {
  let total = bucket.hasMonthBlock ? periodOpen('month', bucket.month) : 0;
  for (const ws of bucket.weeks) total += periodOpen('week', ws);
  for (const d of bucket.days) total += dayOpen(d);
  return total;
}
/** Count for the top "다음 달까지 n개 ›" button: open tasks in buckets up through next month. */
export function aheadThroughNextMonth(
  rows: readonly V4Row[],
  today: string,
  countOf: (bucket: V4Bucket) => number,
): number {
  const limit = shiftMonth(monthOf(today), 1);
  let total = 0;
  for (const row of rows) {
    if (row.kind === 'bucket' && row.month <= limit) total += countOf(row);
  }
  return total;
}
export const BUCKET_OPEN_KEY = 'flowme:v4:bucket-open:v1';
export function readOpenBuckets(storage: Pick<Storage, 'getItem'> | undefined): Set<string> {
  try {
    const raw = storage?.getItem(BUCKET_OPEN_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}
export function writeOpenBuckets(storage: Pick<Storage, 'setItem'> | undefined, open: ReadonlySet<string>) {
  try {
    storage?.setItem(BUCKET_OPEN_KEY, JSON.stringify([...open]));
  } catch {
    /* Private mode or full storage keeps in-memory state only. */
  }
}
/** Repeat notice ("이후 반복은 숨김 · 날짜를 누르면 보여요"): shown until dismissed once or for the first 3 days. */
export const REPEAT_HINT_KEY = 'flowme:v4:repeat-hint:v1';
export const REPEAT_HINT_MAX_DAYS = 3;
export type RepeatHintState = { dismissed: boolean; firstSeen: string | null };
export function readRepeatHintState(storage: Pick<Storage, 'getItem'> | undefined): RepeatHintState {
  try {
    const raw = storage?.getItem(REPEAT_HINT_KEY);
    if (!raw) return { dismissed: false, firstSeen: null };
    if (raw === 'dismissed') return { dismissed: true, firstSeen: null };
    const parsed = JSON.parse(raw) as { dismissed?: unknown; firstSeen?: unknown } | null;
    if (!parsed || typeof parsed !== 'object') return { dismissed: false, firstSeen: null };
    const firstSeen = typeof parsed.firstSeen === 'string' && isTuDate(parsed.firstSeen) ? parsed.firstSeen : null;
    return { dismissed: parsed.dismissed === true, firstSeen };
  } catch {
    return { dismissed: false, firstSeen: null };
  }
}
export function shouldShowRepeatHint(state: RepeatHintState, today: string): boolean {
  if (state.dismissed) return false;
  if (state.firstSeen && isTuDate(state.firstSeen) && isTuDate(today)) {
    return today < addDays(state.firstSeen, REPEAT_HINT_MAX_DAYS);
  }
  return true;
}
export function recordRepeatHintSeen(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, today: string) {
  if (!isTuDate(today)) return;
  try {
    const cur = readRepeatHintState(storage);
    if (cur.dismissed || cur.firstSeen) return;
    storage?.setItem(REPEAT_HINT_KEY, JSON.stringify({ dismissed: false, firstSeen: today }));
  } catch {
    /* Private mode or full storage keeps default state only. */
  }
}
export function dismissRepeatHint(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined) {
  try {
    const cur = readRepeatHintState(storage);
    storage?.setItem(REPEAT_HINT_KEY, JSON.stringify({ dismissed: true, firstSeen: cur.firstSeen }));
  } catch {
    /* Private mode or full storage keeps in-memory state only. */
  }
}
/** Today's done-row open state ("✓ 끝낸 일 N ▾"): persisted per device for today only, auto-resets on a new day. */
export const TODAY_DONE_OPEN_KEY = 'flowme:v4:today-done-open:v1';
export function readTodayDoneOpen(storage: Pick<Storage, 'getItem'> | undefined, today: string): boolean {
  if (!isTuDate(today)) return false;
  try {
    const raw = storage?.getItem(TODAY_DONE_OPEN_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { day?: unknown; open?: unknown } | null;
    if (!parsed || typeof parsed !== 'object') return false;
    return parsed.day === today && parsed.open === true;
  } catch {
    return false;
  }
}
export function writeTodayDoneOpen(storage: Pick<Storage, 'setItem'> | undefined, today: string, open: boolean): void {
  if (!isTuDate(today)) return;
  try {
    storage?.setItem(TODAY_DONE_OPEN_KEY, JSON.stringify({ day: today, open }));
  } catch {
    /* Private mode or full storage keeps in-memory state only. */
  }
}
export type TodayGroupEntry<TTask, TRepeat> =
  | { kind: 'task'; id: string; time: string | null; item: TTask }
  | { kind: 'repeat'; id: string; time: string | null; item: TRepeat };
const shortHM = (time: string | null | undefined): string | null => {
  const clean = time?.trim();
  return clean && clean.length >= 5 ? clean.slice(0, 5) : null;
};
/**
 * Today's in-folder ordering (TODAY-REPEAT-DONE-v1 §2.1):
 * timed items (normal and repeat together, sorted by HH:MM ascending; task before repeat on tie)
 * -> untimed normal tasks (preserving existing order)
 * -> untimed repeats (preserving existing order).
 */
export function orderTodayGroupItems<TTask, TRepeat>(
  tasks: readonly { id: string; time: string | null | undefined; item: TTask }[],
  repeats: readonly { id: string; time: string | null | undefined; item: TRepeat }[],
): TodayGroupEntry<TTask, TRepeat>[] {
  const timed: (TodayGroupEntry<TTask, TRepeat> & { time: string; order: number })[] = [];
  const untimedTasks: TodayGroupEntry<TTask, TRepeat>[] = [];
  const untimedRepeats: TodayGroupEntry<TTask, TRepeat>[] = [];
  tasks.forEach((entry, idx) => {
    const hm = shortHM(entry.time);
    if (hm) timed.push({ kind: 'task', id: entry.id, time: hm, item: entry.item, order: idx });
    else untimedTasks.push({ kind: 'task', id: entry.id, time: null, item: entry.item });
  });
  repeats.forEach((entry, idx) => {
    const hm = shortHM(entry.time);
    if (hm) timed.push({ kind: 'repeat', id: entry.id, time: hm, item: entry.item, order: idx });
    else untimedRepeats.push({ kind: 'repeat', id: entry.id, time: null, item: entry.item });
  });
  timed.sort((a, b) => a.time.localeCompare(b.time) || (a.kind === b.kind ? a.order - b.order : a.kind === 'task' ? -1 : 1));
  return [
    ...timed.map(({ kind, id, time, item }) => ({ kind, id, time, item }) as TodayGroupEntry<TTask, TRepeat>),
    ...untimedTasks,
    ...untimedRepeats,
  ];
}
/** Show the "폴더 없음" heading only when other folders are present on today alongside folderless items (option A). */
export function shouldShowFolderlessHead(hasOtherFolders: boolean, hasFolderlessItems: boolean): boolean {
  return hasOtherFolders && hasFolderlessItems;
}
/**
 * Partitions today's due day repeats (`unit === 'day'` and `day === today`) into live folder buckets and folderless.
 * Future or past occurrences are excluded so tomorrow's pre-checked repeats never leak into today.
 */
export function partitionTodayRepeatsByFolder<T extends { day: string; unit: string; repeat: { folder_id: string | null } }>(
  repeats: readonly T[],
  today: string,
  liveFolderIds: ReadonlySet<string>,
): { byFolder: Map<string, T[]>; unfiled: T[] } {
  const byFolder = new Map<string, T[]>();
  const unfiled: T[] = [];
  for (const row of repeats) {
    if (row.unit !== 'day' || row.day !== today) continue;
    const fid = row.repeat.folder_id;
    if (fid && liveFolderIds.has(fid)) {
      const list = byFolder.get(fid);
      if (list) list.push(row);
      else byFolder.set(fid, [row]);
    } else {
      unfiled.push(row);
    }
  }
  return { byFolder, unfiled };
}
/** The folded "이번 주 안에 N · 이번 달 안에 N" row above today; hidden (null) when both are 0. */
export function periodFold(week: number, month: number) {
  if (week <= 0 && month <= 0) return null;
  return { week: Math.max(0, week), month: Math.max(0, month) };
}

// ---------- past days ----------
type PastRow = Pick<TuTask, 'id' | 'title' | 'status' | 'parent_id' | 'deleted_at' | 'do_unit' | 'do_date' | 'sort_key'>;
export type PastDay<T extends PastRow> = { date: string; tasks: T[]; done: number };
/** Days shown per page of the past view. */
export const PAST_PAGE_DAYS = 7;
/** Tasks on a day before today, top-level only. */
function pastTask(row: PastRow, today: string) {
  return !row.deleted_at && !row.parent_id && row.do_unit === 'day' && !!row.do_date && row.do_date < today;
}
/** Done tasks on days before today. */
export function pastDoneCount(rows: readonly PastRow[], today: string) {
  let n = 0;
  for (const row of rows) if (pastTask(row, today) && row.status === 'done') n++;
  return n;
}
/**
 * The past view: days before today that have tasks (or, from `extraDays`, other traces such as moved or late
 * records, progress and day memos), newest first, `pages` pages of PAST_PAGE_DAYS days.
 * `more` is the newest day the next page would start from (shown as "M월 D일 이전 더 보기"), or null when nothing is left.
 */
export function pastPage<T extends PastRow>(rows: readonly T[], today: string, pages: number, perPage = PAST_PAGE_DAYS, extraDays: Iterable<string> = [],
  /** V12-D2: a day picked on the calendar; every day back to it is shown (plus the next one before it, if any). */
  reach?: string) {
  const byDay = new Map<string, T[]>();
  for (const row of rows) if (pastTask(row, today)) {
    const list = byDay.get(row.do_date!);
    if (list) list.push(row); else byDay.set(row.do_date!, [row]);
  }
  for (const day of extraDays) if (isTuDate(day) && day < today && !byDay.has(day)) byDay.set(day, []);
  const dates = [...byDay.keys()].sort((a, b) => b.localeCompare(a));
  const reached = reach ? dates.filter(d => d >= reach).length + 1 : 0;
  // Pages count on from what a jump reached, so the first 이전 더 보기 after it adds days (Codex P3 on 3489f442).
  const shown = dates.slice(0, Math.max(Math.max(1, pages) * perPage, reached ? reached + (Math.max(1, pages) - 1) * perPage : 0));
  const days: PastDay<T>[] = shown.map(date => {
    const tasks = byDay.get(date)!.sort((a, b) => a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : a.id.localeCompare(b.id));
    return { date, tasks, done: tasks.filter(t => t.status === 'done').length };
  });
  const more = dates.length > shown.length ? addDays(shown[shown.length - 1], -1) : null;
  return { days, more };
}
/** "3개 끝냄" when all are done, a plain "2개" when none are (some may be skipped), otherwise "2개 중 1개 끝냄". */
export function pastDayMeta(day: { tasks: readonly unknown[]; done: number }) {
  if (day.done === day.tasks.length) return day.done + '개 끝냄';
  return day.done ? day.tasks.length + '개 중 ' + day.done + '개 끝냄' : day.tasks.length + '개';
}
/** "· 23~29일" for a week, "· 12월" for a month. */
export function periodRangeLabel(unit: PeriodUnit, date: string) {
  if (unit === 'week') {
    const end = addDays(date, 6);
    if (end.slice(0, 7) === date.slice(0, 7)) return Number(date.slice(8)) + '~' + Number(end.slice(8)) + '일';
    const md = (d: string) => Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8)) + '일';
    return md(date) + '~' + md(end);
  }
  if (unit === 'month') return Number(date.slice(5, 7)) + '월';
  return date.slice(0, 4) + '년';
}

// ---------- done folding ----------
export const DONE_FOLD_MIN = 3;
/** Root lines with their descendants, split by the root's status. Order is kept. */
export function splitDoneLines(lines: readonly TuTaskLine[]) {
  const open: TuTaskLine[] = [], done: TuTaskLine[] = [];
  let target = open;
  for (const line of lines) {
    if (!line.depth) target = line.task.status === 'done' ? done : open;
    target.push(line);
  }
  return { open, done };
}
export function doneRootCount(groups: readonly (readonly TuTaskLine[])[]) {
  let n = 0;
  for (const lines of groups) for (const line of lines) if (!line.depth && line.task.status === 'done') n++;
  return n;
}
/** A day folds its done tasks into one row only from three done tasks on. */
export function shouldFoldDone(groups: readonly (readonly TuTaskLine[])[]) {
  return doneRootCount(groups) >= DONE_FOLD_MIN;
}
/** How long a line just marked done stays in place before the day folds (spec 2.9 "자리 정리"). */
export const DONE_SETTLE_MS = 3000;
/**
 * Lines marked done a moment ago count as open until the day settles, so nothing moves under the finger.
 * Lines that were already done when first seen never settle.
 */
export function settlingLines<T extends TuTaskLine>(groups: readonly (readonly T[])[], settling: ReadonlySet<string>): T[][] {
  if (!settling.size) return groups.map(g => [...g]);
  return groups.map(g => g.map(l => settling.has(l.task.id) && l.task.status === 'done' ? { ...l, task: { ...l.task, status: 'open' as const } } : l));
}
/** Ids that just turned done (open before, done now). */
export function newlyDone(before: ReadonlyMap<string, string>, lines: readonly TuTaskLine[]) {
  return lines.filter(l => !l.depth && l.task.status === 'done' && before.get(l.task.id) === 'open').map(l => l.task.id);
}

// ---------- similar titles ----------
const ENDINGS = ['하기로', '하기', '하자', '할것', '해야함', '하는것', '해보기'];
const PARTICLES = ['에서', '으로', '로', '을', '를', '은', '는', '이', '가', '에', '와', '과', '의', '도'];
function plain(text: string) { return text.normalize('NFC').toLowerCase(); }
function stripEnding(word: string) {
  for (const end of ENDINGS) if (word.length > end.length + 1 && word.endsWith(end)) return word.slice(0, -end.length);
  return word;
}
function stripParticle(word: string) {
  for (const p of PARTICLES) if (word.length > p.length + 1 && word.endsWith(p)) return word.slice(0, -p.length);
  return word;
}
const letters = (text: string) => plain(text).replace(/[^\p{L}\p{N}]+/gu, '');
/** Spaces and punctuation removed, then a common ending such as 하기 or 하기로. */
export function titleKey(title: string) { return stripEnding(letters(title)); }
function tokens(title: string) {
  return plain(title).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => stripParticle(stripEnding(w))).filter(w => w.length >= 2);
}
/**
 * Conservative: the same text once spaces and a common ending are removed, or every word (two or more)
 * of the shorter title appears in the longer one and covers at least half of it.
 */
export function isSimilarTitle(a: string, b: string): boolean {
  const ka = titleKey(a), kb = titleKey(b);
  if (ka.length < 2 || kb.length < 2) return false;
  if (ka === kb) return true;
  const [short, long] = ka.length <= kb.length ? [a, kb] : [b, ka];
  const words = tokens(short);
  if (words.length < 2) return false;
  const covered = words.reduce((n, w) => n + w.length, 0);
  return covered * 2 >= long.length && words.every(w => long.includes(w));
}
type SimilarRow = Pick<TuTask, 'id' | 'title' | 'folder_id' | 'parent_id' | 'status' | 'deleted_at' | 'do_date' | 'do_unit'>;
/** Another open task in the same folder with a near-identical title. Display only. */
export function similarOpenTask(target: SimilarRow, rows: readonly SimilarRow[]): SimilarRow | null {
  if (!target.title.trim()) return null;
  let best: SimilarRow | null = null;
  for (const row of rows) {
    if (row.id === target.id || row.parent_id || row.deleted_at || row.status !== 'open' || row.folder_id !== target.folder_id) continue;
    if (!isSimilarTitle(target.title, row.title)) continue;
    if (!best || (row.do_date ?? '9999') < (best.do_date ?? '9999')) best = row;
  }
  return best;
}

// ---------- 확인할 것 context ----------
type LedgerLike = { doc_id: string; line_index: number; kind: string; dest_id: string | null; raw: string };
type DocumentLike = { id: string; lines: { text: string }[] };
const indent = (text: string) => /^ */.exec(text)![0].length;
const DATE_HEADER = /^\[(\d{4}-\d{2}-\d{2})\]$/;
export function dateFromHeader(raw: string): string | null {
  const m = DATE_HEADER.exec(raw.trim());
  return m && isTuDate(m[1]) ? m[1] : null;
}
/** A checkbox list line such as "- [ ] 장보기". Property, memo and header lines are not tasks. */
export function isTaskLine(raw: string) { return /^\s*[-*+]\s+\[[ xX]\]\s*\S/.test(raw); }
/** The task text of a line: list mark and checkbox removed. */
export function lineTitle(raw: string) {
  return raw.replace(/^\s*(?:[-*+]\s+)?(?:\[[ xX]\]\s*)?/, '').trim();
}
/**
 * The date and folder a legacy line belonged to, from the document's preceding date header and the nearest
 * enclosing folder line, plus two lines above and below.
 */
export function archiveLineContext(doc: DocumentLike | undefined, ledger: readonly LedgerLike[], folders: readonly { id: string; title: string }[],
  lineIndex: number, raw: string, around = 2) {
  const lines = doc?.lines ?? [];
  const rows = new Map(ledger.filter(r => r.doc_id === doc?.id).map(r => [r.line_index, r]));
  let date: string | null = null, folder: string | null = null, folderKey: string | null = null;
  // A broken date header belongs to no earlier day.
  const ownHeader = /^\s*\[.*\]\s*$/.test(lines[lineIndex]?.text ?? raw);
  const own = indent(lines[lineIndex]?.text ?? raw);
  let level = own;
  for (let i = lineIndex - 1; i >= 0 && doc && !ownHeader; i--) {
    const text = lines[i]?.text ?? '';
    const header = dateFromHeader(text);
    const row = rows.get(i);
    if (header !== null || row?.kind === 'date-header') { date = header; break; }
    if (!text.trim()) continue;
    const depth = indent(text);
    if (depth >= level) continue;
    level = depth;
    if (!folder && (row?.kind === 'folder-line' || row?.kind === 'folder-name-line') && row.dest_id)
      { folder = folders.find(f => f.id === row.dest_id)?.title ?? null; folderKey = folder === null ? null : row.dest_id; }
  }
  const valid = doc && lines[lineIndex] !== undefined;
  const before = valid ? lines.slice(Math.max(0, lineIndex - around), lineIndex).map(l => l.text) : [];
  const after = valid ? lines.slice(lineIndex + 1, lineIndex + 1 + around).map(l => l.text) : [];
  return { date, folder, folderId: folderKey, before, after, title: lineTitle(raw) };
}
type ExistingRow = Pick<TuTask, 'id' | 'title' | 'status' | 'deleted_at' | 'do_date' | 'do_unit' | 'folder_id'>;
const sameText = (a: string, b: string) => plain(a).replace(/\s+/g, ' ').trim() === plain(b).replace(/\s+/g, ' ').trim();
/**
 * The same task in the new screen, only when certain:
 * - day known: same title on that day, in the line's folder when the folder is known, otherwise the only one that day;
 * - day unknown: the only task with that title in the line's folder (folderless lines compare with folderless tasks).
 */
export function existingTask<T extends ExistingRow>(rows: readonly T[], title: string, date: string | null, folderId: string | null = null): T | null {
  if (!title) return null;
  const same = rows.filter(row => !row.deleted_at && sameText(row.title, title));
  if (date) {
    const onDay = same.filter(row => row.do_date === date);
    if (folderId !== null) return onDay.find(row => row.folder_id === folderId) ?? null;
    return onDay.length === 1 ? onDay[0] : null;
  }
  const inFolder = same.filter(row => row.folder_id === folderId);
  return inFolder.length === 1 ? inFolder[0] : null;
}
export type ReviewRecommendation = { kind: 'keep' } | null;
/**
 * Only 그대로 두기, and only when the same task is already in the new screen. A day choice is never recommended:
 * the server turns it into a day memo when the line has no linked task, which its label would not say.
 */
export function recommendReview(exists: boolean): ReviewRecommendation {
  return exists ? { kind: 'keep' } : null;
}

// ---------- 확인할 것 bundles (v11 priority 2) ----------
type BundleRow = { id: string; reason: string; source: 'device' | 'migration' };
/**
 * - noPlace: lines kept in the old text because they had no date or folder ("no-place-text"): one card, 그대로 두기.
 * - deviceExisting: lines left on this device whose task is already in the new screen: one card, 확인 끝으로 닫기.
 * - singles: everything else keeps its own card with context.
 */
export function reviewBundles<T extends BundleRow>(rows: readonly T[], exists: (row: T) => boolean) {
  const noPlace = rows.filter(r => r.reason === 'no-place-text');
  const deviceExisting = rows.filter(r => r.reason !== 'no-place-text' && r.source === 'device' && exists(r));
  const singles = rows.filter(r => !noPlace.includes(r) && !deviceExisting.includes(r));
  return { noPlace, deviceExisting, singles, bundleCount: Number(noPlace.length > 0) + Number(deviceExisting.length > 0) };
}
/**
 * 추천대로 모두 저장: the two bundles and every single card whose recommendation is 그대로 두기 are kept; nothing else is
 * saved (no memo, no day or folder move: a day choice would become a day memo on the server).
 */
export function recommendedSaves<T extends BundleRow>(b: { noPlace: readonly T[]; deviceExisting: readonly T[]; singles: readonly T[] },
  recommend: (row: T) => ReviewRecommendation) {
  const keep = { kind: 'keep' } as const;
  return [...b.noPlace, ...b.deviceExisting, ...b.singles.filter(r => recommend(r)?.kind === 'keep')].map(row => ({ row, decision: keep }));
}
/** Split into batches (the save path writes one review at a time; progress is shown per batch). */
export function inBatches<T>(items: readonly T[], size = 20): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Repeat occurrences on the today list: only up to the end of this week (11/22 decision). Later ones stay on the
 * calendar; they make no week or month header and no row, so a weekly repeat does not run the list into next year.
 */
export function repeatOnTodayList(day: string, today: string): boolean {
  // Tomorrow always shows on the list, so its repeats do too (on a Sunday it is already next week).
  return day <= addDays(periodStart('week', today), 6) || day === addDays(today, 1);
}

// ---------- today inline repeats, 폴더 없음 & done fold (11/26) ----------
export type TodayRepeatLike = {
  repeat: { id: string; folder_id: string | null };
  day: string;
  title: string;
  time: string | null;
  status: 'open' | 'done' | 'skipped' | 'detached' | 'missed';
};

export type TodayTaskBundle = {
  kind: 'task';
  key: string;
  task: TuTask;
  lines: TuTaskLine[];
  time: string | null;
};

export type TodayRepeatBundle<R extends TodayRepeatLike> = {
  kind: 'repeat';
  key: string;
  entry: R;
  time: string | null;
};

export type TodayGroupItem<R extends TodayRepeatLike> = TodayTaskBundle | TodayRepeatBundle<R>;

export type TodayFolderSection<R extends TodayRepeatLike> = {
  folder: TuFolder;
  lines: TuTaskLine[];
  repeats: R[];
  items: TodayGroupItem<R>[];
};

export type TodayDoneEntry<R extends TodayRepeatLike> =
  | { kind: 'task'; key: string; task: TuTask; folderTitle: string | null; time: string | null }
  | { kind: 'repeat'; key: string; entry: R; folderTitle: string | null; time: string | null };

function shortHm(time: string | null | undefined): string | null {
  if (!time) return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)/.exec(time.trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

function bundleTaskLines(lines: readonly TuTaskLine[]): TodayTaskBundle[] {
  const out: TodayTaskBundle[] = [];
  for (const line of lines) {
    if (!line.depth) {
      out.push({
        kind: 'task',
        key: line.task.id,
        task: line.task,
        lines: [line],
        time: shortHm(line.task.do_time),
      });
    } else if (out.length) {
      out[out.length - 1].lines.push(line);
    }
  }
  return out;
}

function sortTodayGroupItems<R extends TodayRepeatLike>(
  taskLines: readonly TuTaskLine[],
  repeats: readonly R[],
): TodayGroupItem<R>[] {
  const indexed: Array<{ item: TodayGroupItem<R>; rank: number; hm: string; idx: number }> = [];
  let idx = 0;
  for (const bundle of bundleTaskLines(taskLines)) {
    indexed.push({
      item: bundle,
      rank: bundle.time ? 0 : 1,
      hm: bundle.time ?? '',
      idx: idx++,
    });
  }
  for (const entry of repeats) {
    const time = shortHm(entry.time);
    indexed.push({
      item: { kind: 'repeat', key: 'rep|' + entry.repeat.id + '|' + entry.day, entry, time },
      rank: time ? 0 : 2,
      hm: time ?? '',
      idx: idx++,
    });
  }
  indexed.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.rank === 0) {
      const cmp = a.hm.localeCompare(b.hm);
      if (cmp !== 0) return cmp;
      if (a.item.kind !== b.item.kind) return a.item.kind === 'task' ? -1 : 1;
    }
    return a.idx - b.idx;
  });
  return indexed.map(x => x.item);
}

/**
 * Plans today's open folder sections and folderless items (inline repeats + tasks):
 * - Named folders are sorted by folder `compareOrder`, including folders that only have today's repeats.
 * - Folderless tasks and folderless repeats are grouped together into `unfiled`.
 * - `showUnfiledHead` ("폴더 없음") is true ONLY when at least one named folder is present AND unfiled has items.
 * - Inside every group: timed items (tasks & repeats, chronological) -> untimed normal tasks -> untimed repeats.
 */
export function planTodayGroups<R extends TodayRepeatLike>(params: {
  unfiledLines: readonly TuTaskLine[];
  folderGroups: readonly { folder: TuFolder; lines: readonly TuTaskLine[] }[];
  openRepeats: readonly R[];
  folders: readonly TuFolder[];
  writeFolder?: string | null;
}): {
  namedFolders: TodayFolderSection<R>[];
  unfiled: { lines: TuTaskLine[]; repeats: R[]; items: TodayGroupItem<R>[] };
  showUnfiledHead: boolean;
} {
  const liveFolders = new Map(params.folders.filter(f => !f.deleted_at).map(f => [f.id, f]));
  const map = new Map<string, { folder: TuFolder; lines: TuTaskLine[]; repeats: R[] }>();
  for (const g of params.folderGroups) {
    if (!g.lines.length) continue;
    map.set(g.folder.id, { folder: g.folder, lines: [...g.lines], repeats: [] });
  }
  const unfiledRepeats: R[] = [];
  for (const r of params.openRepeats) {
    const fid = r.repeat.folder_id;
    const folder = fid ? liveFolders.get(fid) : undefined;
    if (folder) {
      let bucket = map.get(folder.id);
      if (!bucket) {
        bucket = { folder, lines: [], repeats: [] };
        map.set(folder.id, bucket);
      }
      bucket.repeats.push(r);
    } else {
      unfiledRepeats.push(r);
    }
  }
  if (params.writeFolder && !map.has(params.writeFolder)) {
    const wf = liveFolders.get(params.writeFolder);
    if (wf) map.set(wf.id, { folder: wf, lines: [], repeats: [] });
  }
  const namedFolders: TodayFolderSection<R>[] = [...map.values()]
    .sort((a, b) => compareOrder(a.folder, b.folder))
    .map(g => ({
      folder: g.folder,
      lines: g.lines,
      repeats: g.repeats,
      items: sortTodayGroupItems(g.lines, g.repeats),
    }));
  const unfiledLines = [...params.unfiledLines];
  const unfiledItems = sortTodayGroupItems(unfiledLines, unfiledRepeats);
  const showUnfiledHead = namedFolders.length > 0 && unfiledItems.length > 0;
  return {
    namedFolders,
    unfiled: { lines: unfiledLines, repeats: unfiledRepeats, items: unfiledItems },
    showUnfiledHead,
  };
}

/**
 * Plans today's flat done items list (normal root tasks + repeat occurrences):
 * Timed items (chronological, tasks before repeats on tie) -> untimed normal tasks -> untimed repeats.
 */
export function planTodayDoneItems<R extends TodayRepeatLike>(params: {
  doneUnfiled: readonly TuTaskLine[];
  doneFolders: readonly { folder: TuFolder; lines: readonly TuTaskLine[] }[];
  doneRepeats: readonly R[];
  folders: readonly TuFolder[];
}): TodayDoneEntry<R>[] {
  const sortedFolders = params.folders.filter(f => !f.deleted_at).slice().sort(compareOrder);
  const folderRank = new Map(sortedFolders.map((f, i) => [f.id, i]));
  const folderName = new Map(sortedFolders.map(f => [f.id, f.title]));
  const unfiledRank = sortedFolders.length + 1;

  const indexed: Array<{
    entry: TodayDoneEntry<R>;
    rank: number;
    hm: string;
    fRank: number;
    idx: number;
  }> = [];
  let idx = 0;

  for (const g of params.doneFolders) {
    const fRank = folderRank.get(g.folder.id) ?? unfiledRank;
    for (const line of g.lines) {
      if (line.depth) continue;
      const time = shortHm(line.task.do_time);
      indexed.push({
        entry: { kind: 'task', key: line.task.id, task: line.task, folderTitle: g.folder.title, time },
        rank: time ? 0 : 1,
        hm: time ?? '',
        fRank,
        idx: idx++,
      });
    }
  }
  for (const line of params.doneUnfiled) {
    if (line.depth) continue;
    const time = shortHm(line.task.do_time);
    indexed.push({
      entry: { kind: 'task', key: line.task.id, task: line.task, folderTitle: null, time },
      rank: time ? 0 : 1,
      hm: time ?? '',
      fRank: unfiledRank,
      idx: idx++,
    });
  }
  for (const r of params.doneRepeats) {
    const fid = r.repeat.folder_id;
    const title = fid ? (folderName.get(fid) ?? null) : null;
    const fRank = fid && folderRank.has(fid) ? folderRank.get(fid)! : unfiledRank;
    const time = shortHm(r.time);
    indexed.push({
      entry: { kind: 'repeat', key: 'rep|' + r.repeat.id + '|' + r.day, entry: r, folderTitle: title, time },
      rank: time ? 0 : 2,
      hm: time ?? '',
      fRank,
      idx: idx++,
    });
  }

  indexed.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.rank === 0) {
      const cmp = a.hm.localeCompare(b.hm);
      if (cmp !== 0) return cmp;
      if (a.entry.kind !== b.entry.kind) return a.entry.kind === 'task' ? -1 : 1;
      return a.idx - b.idx;
    }
    if (a.fRank !== b.fRank) return a.fRank - b.fRank;
    return a.idx - b.idx;
  });

  return indexed.map(x => x.entry);
}
