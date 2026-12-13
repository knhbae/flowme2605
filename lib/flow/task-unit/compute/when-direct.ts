// Pure rules for the '언제' sheet improvements (next47: r1 direct time, r2 sub-task clear, r4 2-week calendar).
import type { TuOccurrence, TuRepeat } from '../model/stage3';
import type { TuStore } from '../model/store-port';
import { clockMinutes, minutesClock, type TuTimeBlock } from '../model/time-blocks';
import type { TuTask } from '../model/types';
import { projectRepeats } from '../repeat/projection';
import { addDays, endOfMonth, localToday, startOfWeek, weekday } from './dates';
import { readRepeatDuration, readTaskDuration } from './line-time';
import { liveParentAndRoot, ownDated } from './subtask-own';
import { gwaWa } from './today-d4';

/** Daytime 06–23 first, then 00–05 on the bottom row (r1-direct-time.html). */
export const DIRECT_HOURS: readonly number[] = [
  6, 7, 8, 9, 10, 11,
  12, 13, 14, 15, 16, 17,
  18, 19, 20, 21, 22, 23,
  0, 1, 2, 3, 4, 5,
];

/** 15-minute step buttons under '다른 시각' (r1-direct-time.html). */
export const DIRECT_MINUTES: readonly number[] = [0, 15, 30, 45];

export const DIRECT_TIME_ERROR = '시간을 15:00처럼 적어 주세요.';

const WEEKDAYS = '월화수목금토일';

const durationOf = (own: unknown): number => {
  const info = readTaskDuration(own);
  return info.kind === 'unknown' ? 30 : info.minutes;
};

/** Parses '15:00', '1500', '9:30', '930' into minutes after midnight, or null when invalid. */
export function parseDirectTimeInput(raw: string): number | null {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export type FrequentTimeSlot = {
  min: number;
  time: string;
  source: 'frequent' | 'free';
};

type FrequentTask = Pick<TuTask, 'deleted_at' | 'do_unit' | 'do_date' | 'do_time'> &
  Partial<Pick<TuTask, 'updated_at' | 'created_at' | 'groups'>>;
type FrequentBlock = Pick<TuTimeBlock, 'deleted_at' | 'day' | 'start_min'> &
  Partial<Pick<TuTimeBlock, 'updated_at' | 'at_ms'>>;

// Count the last actual placement of each surviving task/block, not its scheduled day
// or an unrelated title edit. Older snapshots may have no per-field clock.
function recentStamp(ms: number | undefined, fallback: string | undefined, fromDay: string, today: string) {
  const date = new Date(ms ?? fallback ?? '');
  if (!Number.isFinite(date.getTime())) return null;
  const day = localToday(date);
  return day >= fromDay && day <= today ? date.getTime() : null;
}

/**
 * User's own set times in the last `windowDays` (default 30): top `limit` (default 4) by frequency
 * (tie-broken by recency, then chronological time), sorted chronologically, plus `nextFreeMin`
 * when available and not already among the top picks.
 */
export function frequentTimes(input: {
  tasks: readonly FrequentTask[];
  timeBlocks?: readonly FrequentBlock[];
  today: string;
  nextFreeMin?: number | null;
  limit?: number;
  windowDays?: number;
}): FrequentTimeSlot[] {
  const limit = input.limit ?? 4;
  const windowDays = input.windowDays ?? 30;
  const fromDay = addDays(input.today, 1 - windowDays);
  const stats = new Map<number, { count: number; last: number }>();

  const bump = (min: number, stamp: number) => {
    const cur = stats.get(min);
    if (cur) {
      cur.count += 1;
      if (stamp > cur.last) cur.last = stamp;
    } else {
      stats.set(min, { count: 1, last: stamp });
    }
  };

  for (const t of input.tasks) {
    if (t.deleted_at) continue;
    const min = clockMinutes(t.do_time);
    if (min === null) continue;
    const stamp = recentStamp(t.groups?.when?.t, t.updated_at || t.created_at, fromDay, input.today);
    if (stamp !== null) bump(min, stamp);
  }
  for (const b of input.timeBlocks ?? []) {
    if (b.deleted_at || !Number.isInteger(b.start_min) || b.start_min < 0 || b.start_min >= 1440) continue;
    const stamp = recentStamp(b.at_ms, b.updated_at, fromDay, input.today);
    if (stamp !== null) bump(b.start_min, stamp);
  }

  const top = [...stats.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last || a[0] - b[0])
    .slice(0, limit)
    .map(([min]) => min)
    .sort((a, b) => a - b);

  const out: FrequentTimeSlot[] = top.map(min => ({ min, time: minutesClock(min), source: 'frequent' }));
  const nextFree = input.nextFreeMin;
  if (nextFree != null && Number.isInteger(nextFree) && nextFree >= 0 && nextFree < 1440 && !top.includes(nextFree)) {
    out.push({ min: nextFree, time: minutesClock(nextFree), source: 'free' });
  }
  return out;
}

function repeatMinutes(repeat: TuRepeat, occurrence?: TuOccurrence | null) {
  const info = readRepeatDuration(repeat.goal, repeat.memo, repeat, occurrence);
  return info.kind === 'unknown' ? 30 : info.minutes;
}

export type TimedSpan = {
  id: string;
  taskId?: string;
  title: string;
  startMin: number;
  minutes: number;
};

/**
 * Every open timed item on `day` (top-level tasks, own-dated subtasks, live time blocks, and open day repeats)
 * for live overlap detection.
 */
export function timedSpansOnDay(input: {
  tasks: readonly TuTask[];
  timeBlocks?: readonly TuTimeBlock[];
  repeats?: readonly TuRepeat[];
  occurrences?: readonly TuOccurrence[];
  paused?: ReadonlySet<string>;
  day: string;
  today: string;
}): TimedSpan[] {
  const { tasks, day, today, paused } = input;
  const byId = new Map<string, TuTask>();
  for (const t of tasks) if (!t.deleted_at) byId.set(t.id, t);

  const liveAncestor = (t: TuTask) => liveParentAndRoot(byId, t)?.root;

  const out: TimedSpan[] = [];
  for (const t of tasks) {
    if (t.deleted_at || t.status !== 'open' || t.do_unit !== 'day' || t.do_date !== day) continue;
    if (t.parent_id && !ownDated(t)) continue;
    const root = t.parent_id ? liveAncestor(t) : t;
    if (!root) continue;
    const folderId = root.folder_id ?? t.folder_id;
    if (folderId && paused?.has(folderId)) continue;
    const startMin = clockMinutes(t.do_time);
    if (startMin === null) continue;
    out.push({
      id: t.id,
      taskId: t.id,
      title: t.title.trim() || '제목 없음',
      startMin,
      minutes: durationOf(t.own_values),
    });
  }

  for (const b of input.timeBlocks ?? []) {
    if (b.deleted_at || b.target_type !== 'task' || b.day !== day) continue;
    const t = byId.get(b.target_id);
    if (!t || t.status !== 'open') continue;
    const root = t.parent_id ? liveAncestor(t) : t;
    if (!root) continue;
    const folderId = root.folder_id ?? t.folder_id;
    if (folderId && paused?.has(folderId)) continue;
    out.push({
      id: 'blk|' + b.id,
      taskId: t.id,
      title: t.title.trim() || '제목 없음',
      startMin: b.start_min,
      minutes: b.minutes,
    });
  }

  if (input.repeats?.length) {
    const shown = paused?.size ? input.repeats.filter(r => !r.folder_id || !paused.has(r.folder_id)) : input.repeats;
    for (const occ of projectRepeats(shown, input.occurrences ?? [], day, day, today)) {
      if (occ.unit !== 'day' || occ.day !== day || occ.status !== 'open') continue;
      const startMin = clockMinutes(occ.time);
      if (startMin === null) continue;
      out.push({
        id: 'rep|' + occ.repeat.id + '|' + day,
        title: occ.title.trim() || '제목 없음',
        startMin,
        minutes: repeatMinutes(occ.repeat, occ.occurrence),
      });
    }
  }
  return out;
}

/** Finds all distinct overlapping items on the same day, excluding `excludeTaskId` / `excludeId`. */
export function findClashes(
  spans: readonly TimedSpan[],
  startMin: number,
  durationMin: number,
  excludeTaskId?: string | null,
  excludeId?: string | null,
): TimedSpan[] {
  const len = Math.max(1, durationMin);
  const hit: TimedSpan[] = [];
  const seen = new Set<string>();
  const ordered = spans.filter(s => s.startMin < startMin + len && startMin < s.startMin + Math.max(1, s.minutes))
    .sort((a, b) => a.startMin - b.startMin || a.id.localeCompare(b.id));
  for (const s of ordered) {
    if (excludeTaskId && s.taskId === excludeTaskId) continue;
    if (excludeId && s.id === excludeId) continue;
    const key = s.taskId ?? s.id;
    if (seen.has(key)) continue;
    seen.add(key);
    hit.push(s);
  }
  return hit;
}

// The row pill, its caption and the toast all read the same immutable store snapshots.
// Build one day per snapshot instead of scanning every task on each subscribed row.
type DayInput = Parameters<typeof timedSpansOnDay>[0];
const daysByTasks = new WeakMap<DayInput['tasks'], Map<string, { input: DayInput; spans: TimedSpan[] }>>();
function daySnapshot(input: DayInput) {
  let days = daysByTasks.get(input.tasks);
  if (!days) daysByTasks.set(input.tasks, days = new Map());
  const hit = days.get(input.day);
  const prev = hit?.input;
  if (hit && prev && prev.today === input.today && prev.repeats === input.repeats
      && prev.occurrences === input.occurrences && prev.timeBlocks === input.timeBlocks
      && (prev.paused === input.paused || (prev.paused?.size === input.paused?.size
          && [...(input.paused ?? [])].every(id => prev.paused?.has(id))))) return hit.spans;
  const spans = timedSpansOnDay(input);
  days.set(input.day, { input, spans });
  return spans;
}

export function findTaskTimeClashes(
  store: Pick<TuStore, 'getTasks'> & Partial<Pick<TuStore, 'getTimeBlocks' | 'getRepeats' | 'getOccurrences'>>,
  taskId: string,
  day: string,
  time: string | null | undefined,
  ownValues: unknown,
  today: string,
  paused?: ReadonlySet<string>,
): TimedSpan[] {
  const startMin = clockMinutes(time);
  if (startMin === null) return [];
  const spans = daySnapshot({
    tasks: store.getTasks(),
    timeBlocks: store.getTimeBlocks?.(),
    repeats: store.getRepeats?.(),
    occurrences: store.getOccurrences?.(),
    paused,
    day,
    today,
  });
  return findClashes(spans, startMin, durationOf(ownValues), taskId);
}

/** '회의 준비와' / '자료 16과' / '회의 준비 외 1건과'. */
export function withWho(clashes: readonly Pick<TimedSpan, 'title'>[]): string {
  if (!clashes.length) return '';
  if (clashes.length > 1) return clashes[0].title + ' 외 ' + (clashes.length - 1) + '건과';
  return clashes[0].title + gwaWa(clashes[0].title);
}

/** Under a frequent-time card or minute preview: '회의 준비와 겹쳐요' / '비어 있어요'. */
export function clashBusyText(clashes: readonly Pick<TimedSpan, 'title'>[]): string {
  return clashes.length ? withWho(clashes) + ' 겹쳐요' : '비어 있어요';
}

/** On overlapping rows in the list: '회의 준비와 같은 시간' / '' when none. */
export function clashRowText(clashes: readonly Pick<TimedSpan, 'title'>[]): string {
  return clashes.length ? withWho(clashes) + ' 같은 시간' : '';
}

/** Second line of the save toast when a picked time overlaps: '회의 준비와 같은 시간이에요.'. */
export function clashToastText(clashes: readonly Pick<TimedSpan, 'title'>[]): string {
  return clashes.length ? withWho(clashes) + ' 같은 시간이에요.' : '';
}

/** 14 days covering this week (Mon..Sun) and next week (Mon..Sun). */
export function twoWeekDays(today: string): string[] {
  const mon = startOfWeek(today);
  return Array.from({ length: 14 }, (_, i) => addDays(mon, i));
}

/** '12월 7일 ~ 20일' or '12월 28일 ~ 1월 10일'. */
export function twoWeekRangeLabel(today: string): string {
  const mon = startOfWeek(today);
  const sun = addDays(mon, 13);
  const m1 = Number(mon.slice(5, 7)), d1 = Number(mon.slice(8, 10));
  const m2 = Number(sun.slice(5, 7)), d2 = Number(sun.slice(8, 10));
  return mon.slice(0, 7) === sun.slice(0, 7) ? `${m1}월 ${d1}일 ~ ${d2}일` : `${m1}월 ${d1}일 ~ ${m2}월 ${d2}일`;
}

/** Full month grid metadata for inline month switching (Monday first). */
export function monthGridDays(monthStart: string): { leadingBlanks: number; days: string[]; label: string } {
  const first = monthStart.slice(0, 7) + '-01';
  const last = endOfMonth(first);
  const count = Number(last.slice(8, 10));
  return {
    leadingBlanks: weekday(first) - 1,
    days: Array.from({ length: count }, (_, i) => first.slice(0, 8) + String(i + 1).padStart(2, '0')),
    label: `${Number(first.slice(0, 4))}년 ${Number(first.slice(5, 7))}월`,
  };
}

/** Moves a YYYY-MM-01 month start forward or backward by one month. */
export function shiftMonthStart(monthStart: string, delta: -1 | 1): string {
  const first = monthStart.slice(0, 7) + '-01';
  return delta < 0 ? addDays(first, -1).slice(0, 7) + '-01' : addDays(endOfMonth(first), 1);
}

/** '12월 16일 (수)' for calendar day button accessible names. */
export function calendarDayAria(day: string): string {
  return `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일 (${WEEKDAYS[weekday(day) - 1]})`;
}

/**
 * Past dates are tappable only for undone tasks (allowPast = status !== 'done');
 * future dates past maxDay (Flow anchor limit) remain disabled.
 */
export function isCalendarDayDisabled(
  day: string,
  today: string,
  opts: { allowPast: boolean; maxDay?: string | null },
): boolean {
  if (!opts.allowPast && day < today) return true;
  if (opts.maxDay && day > opts.maxDay) return true;
  return false;
}
