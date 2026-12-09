// Pure rules for the test-account-only "today-v4" preview screen.
import { addDays, endOfMonth, isTuDate, weekday } from './dates';
import { isEventRow } from '../model/event-read';
import { liveParentAndRoot, ownDated } from './subtask-own';
import { monthOf, periodStart, shiftMonth, type PeriodUnit } from './workspace';
import type { TuTaskLine } from './today-window';
import type { TuJsonObject, TuTask } from '../model/types';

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
/** Label for an empty day row inside the 7-day window: "27일 (금)", "12월 1일 (화)", "26일 (목) · 내일" — the same words as a
 * day head (오늘 화면 정리 3, 12/5; 머리 3단계 v2: '내일' after the date): the month only when it is not today's month. */
export function emptyDayLabel(date: string, today: string): string {
  const wd = '(' + WEEKDAY_KO[weekday(date) - 1] + ')';
  const d = Number(date.slice(8));
  const m = Number(date.slice(5, 7));
  const core = date.slice(0, 7) !== today.slice(0, 7) ? m + '월 ' + d + '일 ' + wd : d + '일 ' + wd;
  return date === addDays(today, 1) ? core + ' · 내일' : core;
}
/** 머리 3단계 v2 (12/5): the PC top line names today ('오늘 · 12월 5일 (토)'), so today's list has no head of its own. */
export function todayTopLabel(today: string): string {
  return Number(today.slice(5, 7)) + '월 ' + Number(today.slice(8)) + '일 (' + WEEKDAY_KO[weekday(today) - 1] + ')';
}
/**
 * 머리 3단계 v2 r1 (12/5): an empty later day's write row ('26일 (목) · 내일') and the empty '다음 주 안에' write row show
 * only on an empty list (nothing on today, no period tasks, nothing after today), where they are the ways to start writing.
 * On any other list empty ranges are not shown (next9 rule); a later day is written from + 할 일 or the date sheet.
 */
export function emptyWriteRowsShown(rows: readonly (V4Row | V4BucketGroup)[], today: string, todayHasContent: boolean, hasPeriodTasks: boolean): boolean {
  if (todayHasContent || hasPeriodTasks) return false;
  return !rows.some(r => (r.kind === 'day' && r.date > today) || r.kind === 'period' || r.kind === 'whead'
    || (r.kind === 'bucket' && (r.monthHasContent || r.days.length > 0 || r.weeks.length > 0)));
}
/**
 * 머리 3단계 v2 r1 (12/5): today's folders holding two or more open tasks, for 'FM 3건 옮기기' in the today ⋯ / 보기 menu
 * (a folder head on the today screen only folds now; the folder tab keeps its own menu).
 */
export function todayFolderMoves(folders: readonly { folder: { id: string; title: string }; lines: readonly TuTaskLine[] }[]): { folder: { id: string; title: string }; ids: string[] }[] {
  return folders
    .map(g => ({ folder: { id: g.folder.id, title: g.folder.title }, ids: g.lines.filter(l => !l.depth && l.task.status === 'open').map(l => l.task.id) }))
    .filter(m => m.ids.length >= 2);
}
/** Today Tidy v1.3 (B): label for an empty day or folded run of 2+ same-month empty days ("28~29일 · 비어 있음", "12월 1~3일 · 비어 있음"). */
export function emptyRunLabel(dates: readonly string[], today: string): string {
  if (dates.length <= 1) return emptyDayLabel(dates[0], today);
  const first = dates[0], last = dates[dates.length - 1];
  const d1 = Number(first.slice(8)), d2 = Number(last.slice(8));
  const prefix = d1 === 1 ? Number(first.slice(5, 7)) + '월 ' : '';
  return prefix + d1 + '~' + d2 + '일 · 비어 있음';
}
/** 오늘 화면 정리 3 (12/5): the word in front of the folded period row, so its numbers say what they count. */
export const FOLD_SUMMARY_HEAD = '기간 할 일';
/**
 * The folded period row's parts with the zeros left out ('기간 할 일 · 12월 안에 1 · 끝냄 1'): open tasks set for this week /
 * this month / this year (those due then included) and the finished ones among them. Empty: nothing to count (row hidden).
 */
export function foldSummaryParts(fold: { week: number; month: number; year: number; done: number }, monthLabel: string): [string, number][] {
  const parts: [string, number][] = [['이번 주 안에', fold.week], [monthLabel, fold.month], ['올해 안에', fold.year], ['끝냄', fold.done]];
  return parts.filter(([, n]) => n > 0);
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
 * - While writing on a chosen date (date sheet -> day): that date ("12월 18일 (금)").
 * - Scrolled into a month bucket: "12월" (year prefix from 12 months ahead).
 * - Otherwise: today's date ("11월 26일 (목)", without "오늘 ·").
 */
export function phoneDateHeadLabel(
  today: string,
  viewDay?: string,
  topBucket?: string | null,
  chosenDay?: string | null,
): string {
  if (chosenDay) {
    const sameHorizon = monthOf(chosenDay) < shiftMonth(monthOf(today), 12);
    return (sameHorizon ? '' : chosenDay.slice(0, 4) + '년 ') + todayTopLabel(chosenDay);
  }
  const m = activePhoneBucketMonth(today, viewDay, topBucket);
  if (m) {
    const sameHorizon = m < shiftMonth(monthOf(today), 12);
    return (sameHorizon ? '' : m.slice(0, 4) + '년 ') + Number(m.slice(5, 7)) + '월';
  }
  return todayTopLabel(today);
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
export {
  TODAY_DONE_OPEN_KEY,
  readTodayDoneOpen,
  writeTodayDoneOpen,
  orderTodayGroupItems,
  shouldShowFolderlessHead,
  partitionTodayRepeatsByFolder,
  type TodayGroupEntry,
} from './today-repeat-done';
/** The folded "이번 주 안에 N · 이번 달 안에 N" row above today; hidden (null) when both are 0. */
export function periodFold(week: number, month: number) {
  if (week <= 0 && month <= 0) return null;
  return { week: Math.max(0, week), month: Math.max(0, month) };
}

// ---------- past days ----------
type PastRow = Pick<TuTask, 'id' | 'title' | 'status' | 'parent_id' | 'deleted_at' | 'do_unit' | 'do_date' | 'sort_key'> & Partial<Pick<TuTask, 'done_on'>>;
export type PastDay<T extends PastRow> = { date: string; tasks: T[]; done: number };
/** Days shown per page of the past view. */
export const PAST_PAGE_DAYS = 7;
/**
 * The day before today a task is on in 지난 날, or null: top-level day tasks plus live non-skipped own-dated subtasks (Rule A,
 * 12/4). 다음 묶음 F①: a task finished on an earlier day is on that day, a 하위 할 일 of a live task too (own date or not).
 */
function pastDay<T extends PastRow>(row: T, today: string, byId: ReadonlyMap<string, T>): string | null {
  if (row.deleted_at) return null;
  if (row.parent_id && (row.status === 'skipped' || !liveParentAndRoot(byId, row))) return null;
  if (row.status === 'done' && row.done_on && isTuDate(row.done_on) && row.done_on < today) return row.done_on;
  if (row.do_unit !== 'day' || !row.do_date || row.do_date >= today) return null;
  return !row.parent_id || ownDated(row) ? row.do_date : null;
}
/** Done tasks on days before today (the same tasks the past days show). */
export function pastDoneCount(rows: readonly PastRow[], today: string) {
  const byId = new Map(rows.map(r => [r.id, r]));
  let n = 0;
  for (const row of rows) if (pastDay(row, today, byId) && row.status === 'done') n++;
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
  const byId = new Map(rows.map(r => [r.id, r]));
  const byDay = new Map<string, T[]>();
  for (const row of rows) {
    const day = pastDay(row, today, byId);
    if (!day) continue;
    const list = byDay.get(day);
    if (list) list.push(row); else byDay.set(day, [row]);
  }
  for (const day of extraDays) if (isTuDate(day) && day < today && !byDay.has(day)) byDay.set(day, []);
  const dates = [...byDay.keys()].sort((a, b) => b.localeCompare(a));
  const reached = reach ? dates.filter(d => d >= reach).length + 1 : 0;
  // Pages count on from what a jump reached, so the first 이전 더 보기 after it adds days (Codex P3 on 3489f442).
  const shown = dates.slice(0, Math.max(Math.max(1, pages) * perPage, reached ? reached + (Math.max(1, pages) - 1) * perPage : 0));
  const days: PastDay<T>[] = shown.map(date => {
    const tasks = byDay.get(date)!.sort((a, b) => a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : a.id.localeCompare(b.id));
    return { date, tasks, done: tasks.filter(t => t.status === 'done' && !isEventRow(t)).length };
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
export {
  planTodayDoneItems,
  planTodayGroups,
  type TodayDoneEntry,
  type TodayFolderSection,
  type TodayGroupItem,
  type TodayRepeatBundle,
  type TodayRepeatLike,
  type TodayTaskBundle,
} from './today-repeat-done';
