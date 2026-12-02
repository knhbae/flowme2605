// v1.4 Folder v2 & Today pure view helpers (TECH-DESIGN §1 & §2-2, BATCH-PLAN-v1.4 §1, §7~§12).
// Every exported function here is temporary UI-side view logic to be replaced by lib/flow/task-unit/compute/* on integration.
import { addDays, daysBetween, isTuDate, periodEnd, startOfWeek, weekday } from '../../../lib/flow/task-unit/compute/dates';
import { eulReul, euroRo, gwaWa } from '../../../lib/flow/task-unit/compute/today-d4';
import { goalKind } from '../../../lib/flow/task-unit/model/goal';
import type { TuJson, TuJsonObject, TuOccurrence, TuRepeat, TuTask } from '../../../lib/flow/task-unit/model/types';
import { intervalSchedule, nextOccurrence, occurrencesBetween, repeatUnit, ruleLabel } from '../../../lib/flow/task-unit/repeat/engine';

const WEEKDAYS_KO = '월화수목금토일';
const MAX_BASE_DEPTH = 32;
const MIN_GAP_MONTHS = -1200;
const MAX_GAP_MONTHS = 1200;
const MIN_GAP_DAYS = -36500;
const MAX_GAP_DAYS = 36500;

/** Today screen folding & due-soon thresholds (BATCH-PLAN-v1.4 §1 P7, §10 e5, §12). */
export const TODAY_FOLDER_FOLD_MIN = 5;
export const MISSED_REPEAT_FOLD_MIN = 4;
export const DUE_SOON_DAYS = 3;
export const UNDATED_BANNER_MIN = 3;

export const V14_CHECK_KINDS = [
  'no-base',
  'near-name',
  'ampm',
  'unreadable',
  'multiple-dates',
  'duplicate',
  'checkmark',
  'year-far',
  'typo',
  'weekday-mismatch',
] as const;

export type V14CheckKind = (typeof V14_CHECK_KINDS)[number];
const CHECK_KIND_SET: ReadonlySet<string> = new Set(V14_CHECK_KINDS);

export type V14BaseGap = { months: number; days: number };
export type V14TaskBase = { id: string; gap: V14BaseGap };
export type V14SectionDef = { key: string; label: string; anchorKey?: string | null };

export type V14TaskLike = Pick<
  TuTask,
  'id' | 'parent_id' | 'folder_id' | 'title' | 'sort_key' | 'do_unit' | 'do_date' | 'do_time' | 'status' | 'done_on' | 'due_date' | 'deleted_at' | 'own_values' | 'origin'
>;

export type V14RepeatLike = Pick<
  TuRepeat,
  'id' | 'folder_id' | 'title' | 'time' | 'rule' | 'start_date' | 'ends' | 'stopped_on' | 'deleted_at' | 'goal' | 'own_values' | 'origin'
>;

export type V14OccurrenceLike = Pick<
  TuOccurrence,
  'repeat_id' | 'day' | 'status' | 'done_on' | 'deleted_at' | 'amount'
>;

function isPlainRecord(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

function isRowId(x: unknown): x is string {
  return typeof x === 'string' && x.length >= 1 && x.length <= 160 && x.trim().length > 0;
}

function isGap(x: unknown): x is V14BaseGap {
  if (!isPlainRecord(x)) return false;
  const { months, days } = x;
  return (
    typeof months === 'number' &&
    Number.isSafeInteger(months) &&
    months >= MIN_GAP_MONTHS &&
    months <= MAX_GAP_MONTHS &&
    typeof days === 'number' &&
    Number.isSafeInteger(days) &&
    days >= MIN_GAP_DAYS &&
    days <= MAX_GAP_DAYS
  );
}

function parseTaskBase(x: unknown): V14TaskBase | null {
  if (!isPlainRecord(x)) return null;
  if (!isRowId(x.id) || !isGap(x.gap)) return null;
  return { id: x.id, gap: { months: x.gap.months, days: x.gap.days } };
}

function addMonthsClampedLocal(date: string, months: number): string {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12 + 1;
  if (!(year >= 1 && year <= 9999)) throw new RangeError('month out of range');
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Number(date.slice(8, 10)), last);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function eunNeun(word: string): '은' | '는' {
  return eulReul(word) === '을' ? '은' : '는';
}

// v14: 통합 때 compute/task-base으로 교체
export function readTaskBase(own: unknown): V14TaskBase | null {
  if (!isPlainRecord(own)) return null;
  return parseTaskBase(own.base);
}

// v14: 통합 때 compute/task-base으로 교체
export function readTaskDueBase(own: unknown): V14TaskBase | null {
  if (!isPlainRecord(own)) return null;
  return parseTaskBase(own.due_base);
}

// v14: 통합 때 compute/task-base으로 교체
export function isTaskMilestone(row: Pick<V14TaskLike, 'own_values' | 'parent_id' | 'deleted_at'>): boolean {
  if (row.deleted_at || row.parent_id) return false;
  return isPlainRecord(row.own_values) && row.own_values.milestone === true;
}

// v14: 통합 때 compute/task-section으로 교체
export function readTaskSection(own: unknown): string | null {
  if (!isPlainRecord(own)) return null;
  return isRowId(own.section) ? own.section : null;
}

// v14: 통합 때 compute/task-checks으로 교체
export function readTaskChecks(own: unknown): V14CheckKind[] {
  if (!isPlainRecord(own) || !Array.isArray(own.checks)) return [];
  const out: V14CheckKind[] = [];
  const seen = new Set<string>();
  for (const item of own.checks) {
    if (typeof item === 'string' && CHECK_KIND_SET.has(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item as V14CheckKind);
      if (out.length >= 8) break;
    }
  }
  return out;
}

// v14: 통합 때 compute/linked-dates으로 교체
export function applyGap(baseDate: string, gap: V14BaseGap): string {
  if (!isTuDate(baseDate)) throw new RangeError('invalid base date');
  const shifted = gap.months === 0 ? baseDate : addMonthsClampedLocal(baseDate, gap.months);
  return gap.days === 0 ? shifted : addDays(shifted, gap.days);
}

// v14: 통합 때 compute/linked-dates으로 교체
export function computeGap(baseDate: string, targetDate: string): V14BaseGap {
  if (!isTuDate(baseDate) || !isTuDate(targetDate)) throw new RangeError('invalid date');
  return { months: 0, days: Math.round(daysBetween(baseDate, targetDate)) };
}

// v14: 통합 때 compute/today-d4으로 교체
export function formatV14Day(date: string): string {
  if (!isTuDate(date)) return date;
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  const wd = WEEKDAYS_KO[weekday(date) - 1];
  return `${m}/${d} ${wd}`;
}

// v14: 통합 때 compute/today-d4으로 교체
export function formatV14ShortDay(date: string): string {
  if (!isTuDate(date)) return date;
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

function shortMilestonePrefix(title: string): string {
  const clean = title.trim();
  if (clean === '이삿날') return '이사';
  if (!clean.includes(' ') && clean.length >= 3 && clean.endsWith('일')) {
    return clean.slice(0, -1);
  }
  return clean;
}

function formatDayOffsetWords(days: number): string {
  const abs = Math.abs(days);
  const dir = days < 0 ? '전' : '뒤';
  if (abs === 1) return days < 0 ? '전날' : '다음 날';
  if (abs % 7 === 0) return `${abs / 7}주 ${dir}`;
  return `${abs}일 ${dir}`;
}

// v14: 통합 때 compute/linked-dates으로 교체
export function formatGapLabel(milestoneTitle: string, gap: V14BaseGap): string {
  const prefix = shortMilestonePrefix(milestoneTitle);
  const { months, days } = gap;
  if (months === 0 && days === 0) return `${prefix} 당일`;
  if (months === 0) return `${prefix} ${formatDayOffsetWords(days)}`;
  const absM = Math.abs(months);
  const mUnit = absM % 12 === 0 ? `${absM / 12}년` : `${absM}개월`;
  if (days === 0) return `${prefix} ${mUnit} ${months < 0 ? '전' : '뒤'}`;
  const mPart = `${mUnit} ${months < 0 ? '전' : '뒤'}`;
  const dPart = formatDayOffsetWords(days);
  if (months > 0 && days < 0 && absM === 12) {
    return `${prefix} 1년 ${dPart}`;
  }
  return `${prefix} ${mPart} ${dPart}`;
}

export type BaseRefusalReason = 'self' | 'missing' | 'other-folder' | 'cycle' | 'too-deep';

// v14: 통합 때 compute/task-base으로 교체
export function hasBaseCycle(
  tasks: readonly Pick<V14TaskLike, 'id' | 'folder_id' | 'deleted_at' | 'own_values'>[],
  taskId: string,
  baseId: string,
): BaseRefusalReason | null {
  if (baseId === taskId) return 'self';
  const byId = new Map(tasks.filter(t => !t.deleted_at).map(t => [t.id, t]));
  const self = byId.get(taskId);
  const target = byId.get(baseId);
  if (!target) return 'missing';
  if (self && self.folder_id !== target.folder_id) return 'other-folder';
  const visited = new Set<string>([taskId]);
  let cur: string | null = baseId;
  let depth = 0;
  while (cur) {
    if (visited.has(cur)) return 'cycle';
    if (depth >= MAX_BASE_DEPTH) return 'too-deep';
    visited.add(cur);
    const node = byId.get(cur);
    if (!node) return null;
    if (self && node.folder_id !== self.folder_id) return 'other-folder';
    const next = readTaskBase(node.own_values);
    if (!next) return null;
    if (next.id === taskId) return 'cycle';
    cur = next.id;
    depth++;
  }
  return null;
}

export type ResolvedLinkedDate = {
  date: string | null;
  waiting: boolean;
  broken: boolean;
  linked: boolean;
  baseId: string | null;
  rootMilestoneId: string | null;
};

// v14: 통합 때 compute/linked-dates으로 교체
export function resolveLinkedDate(
  tasks: readonly Pick<V14TaskLike, 'id' | 'folder_id' | 'parent_id' | 'do_date' | 'status' | 'deleted_at' | 'own_values'>[],
  taskId: string,
): ResolvedLinkedDate {
  const byId = new Map(tasks.filter(t => !t.deleted_at).map(t => [t.id, t]));
  const self = byId.get(taskId);
  if (!self) return { date: null, waiting: false, broken: false, linked: false, baseId: null, rootMilestoneId: null };
  const base = readTaskBase(self.own_values);
  if (!base) {
    return { date: self.do_date, waiting: false, broken: false, linked: false, baseId: null, rootMilestoneId: null };
  }
  const chain: { node: typeof self; gap: V14BaseGap }[] = [];
  const visited = new Set<string>([self.id]);
  let curBase: V14TaskBase | null = base;
  let curNode: typeof self | undefined = self;
  let rootMilestoneId: string | null = null;
  while (curBase) {
    if (chain.length >= MAX_BASE_DEPTH || visited.has(curBase.id)) {
      return { date: self.do_date, waiting: false, broken: true, linked: false, baseId: base.id, rootMilestoneId: null };
    }
    const parent = byId.get(curBase.id);
    if (!parent || parent.folder_id !== self.folder_id) {
      return { date: self.do_date, waiting: false, broken: true, linked: false, baseId: base.id, rootMilestoneId: null };
    }
    visited.add(parent.id);
    chain.push({ node: parent, gap: curBase.gap });
    if (isTaskMilestone(parent)) rootMilestoneId = parent.id;
    curNode = parent;
    if (parent.status === 'done' && !isTaskMilestone(parent)) break;
    curBase = readTaskBase(parent.own_values);
  }
  const root = curNode!;
  if (!root.do_date || !isTuDate(root.do_date)) {
    return { date: null, waiting: true, broken: false, linked: true, baseId: base.id, rootMilestoneId };
  }
  let computed = root.do_date;
  for (let i = chain.length - 1; i >= 0; i--) {
    computed = applyGap(computed, chain[i].gap);
  }
  return { date: computed, waiting: false, broken: false, linked: true, baseId: base.id, rootMilestoneId };
}

// v14: 통합 때 compute/linked-dates으로 교체
export function resolveLinkedDueDate(
  tasks: readonly Pick<V14TaskLike, 'id' | 'folder_id' | 'parent_id' | 'do_date' | 'due_date' | 'status' | 'deleted_at' | 'own_values'>[],
  taskId: string,
): string | null {
  const byId = new Map(tasks.filter(t => !t.deleted_at).map(t => [t.id, t]));
  const self = byId.get(taskId);
  if (!self) return null;
  const dueBase = readTaskDueBase(self.own_values);
  if (!dueBase) return self.due_date;
  const parent = byId.get(dueBase.id);
  if (!parent || parent.folder_id !== self.folder_id) return self.due_date;
  const parentResolved = resolveLinkedDate(tasks, parent.id);
  if (!parentResolved.date || !isTuDate(parentResolved.date)) return null;
  return applyGap(parentResolved.date, dueBase.gap);
}

export type V14DueStatus =
  | { kind: 'due-today'; daysLeft: 0; label: '오늘 마감'; dueLabel: string }
  | { kind: 'due-soon'; daysLeft: number; label: string; dueLabel: string }
  | { kind: 'due-later'; daysLeft: number; label: string; dueLabel: string }
  | { kind: 'due-late'; daysLeft: number; label: '마감 지남'; dueLabel: string };

// v14: 통합 때 compute/task-detail으로 교체
export function dueSoonStatus(
  row: Pick<V14TaskLike, 'status' | 'due_date'>,
  today: string,
): V14DueStatus | null {
  if (row.status !== 'open' || !row.due_date || !isTuDate(row.due_date) || !isTuDate(today)) return null;
  const diff = Math.round(daysBetween(today, row.due_date));
  const dueLabel = `마감 ${formatV14Day(row.due_date)}`;
  if (diff < 0) return { kind: 'due-late', daysLeft: diff, label: '마감 지남', dueLabel };
  if (diff === 0) return { kind: 'due-today', daysLeft: 0, label: '오늘 마감', dueLabel };
  if (diff <= DUE_SOON_DAYS) {
    return { kind: 'due-soon', daysLeft: diff, label: `곧 마감 · ${diff}일 남음`, dueLabel };
  }
  return { kind: 'due-later', daysLeft: diff, label: dueLabel, dueLabel };
}

export type V14OverdueSplit<T extends Pick<V14TaskLike, 'id' | 'parent_id' | 'deleted_at' | 'status' | 'do_unit' | 'do_date' | 'due_date' | 'own_values'>> = {
  overdue: T[];
  dueSoon: T[];
  dueWaiting: T[];
};

// v14: 통합 때 compute/overdue으로 교체
export function classifyOverdueAndDueWaiting<
  T extends Pick<V14TaskLike, 'id' | 'parent_id' | 'deleted_at' | 'status' | 'do_unit' | 'do_date' | 'due_date' | 'own_values'>,
>(tasks: readonly T[], today: string): V14OverdueSplit<T> {
  const overdue: T[] = [];
  const dueSoon: T[] = [];
  const dueWaiting: T[] = [];
  const soonCutoff = addDays(today, DUE_SOON_DAYS);
  for (const row of tasks) {
    if (row.deleted_at || row.parent_id || row.status !== 'open') continue;
    if (isTaskMilestone(row)) continue;
    const due = row.due_date && isTuDate(row.due_date) ? row.due_date : null;
    const end = periodEnd(row.do_unit, row.do_date);
    const pastDo = !!end && end < today;
    if (due) {
      if (due < today) {
        overdue.push(row);
      } else if (due <= soonCutoff) {
        if (pastDo || !row.do_date || row.do_date > today) dueSoon.push(row);
      } else if (pastDo) {
        dueWaiting.push(row);
      }
    } else if (pastDo) {
      overdue.push(row);
    }
  }
  dueSoon.sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? '') || a.id.localeCompare(b.id));
  dueWaiting.sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? '') || a.id.localeCompare(b.id));
  return { overdue, dueSoon, dueWaiting };
}

export type V14FoldableTodayItem = {
  key: string;
  title: string;
  time: string | null;
  dueDate: string | null;
};

export type V14TodayFolderFold<T extends V14FoldableTodayItem> = {
  folded: boolean;
  pinned: T[];
  rest: T[];
  hiddenCount: number;
  previewText: string;
};

// v14: 통합 때 compute/today-v4으로 교체
export function planTodayFolderFold<T extends V14FoldableTodayItem>(
  items: readonly T[],
  today: string,
  threshold = TODAY_FOLDER_FOLD_MIN,
): V14TodayFolderFold<T> {
  const soonCutoff = isTuDate(today) ? addDays(today, DUE_SOON_DAYS) : today;
  const pinned: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    const hasTime = Boolean(item.time && item.time.trim().length > 0);
    const dueUrgent = Boolean(item.dueDate && isTuDate(item.dueDate) && item.dueDate >= today && item.dueDate <= soonCutoff);
    if (hasTime || dueUrgent) pinned.push(item);
    else rest.push(item);
  }
  const folded = rest.length >= threshold;
  const firstTitle = rest[0]?.title.trim() || '제목 없음';
  const previewText = rest.length <= 1 ? firstTitle : `${firstTitle} 외 ${rest.length - 1}개`;
  return {
    folded,
    pinned,
    rest,
    hiddenCount: folded ? rest.length : 0,
    previewText,
  };
}

export type V14MissedRepeatGroup<R extends V14RepeatLike = V14RepeatLike> = {
  repeat: R;
  missedDays: string[];
  latestDay: string;
  olderDays: string[];
  count: number;
  ruleText: string;
  nextDay: string | null;
  datesSummary: string;
};

export type V14MissedRepeatsPlan<R extends V14RepeatLike = V14RepeatLike> = {
  groups: V14MissedRepeatGroup<R>[];
  folded: boolean;
  totalRepeats: number;
  summaryPreview: string;
};

// v14: 통합 때 compute/today-v4으로 교체
export function planMissedRepeats<R extends V14RepeatLike>(
  repeats: readonly R[],
  occurrences: readonly V14OccurrenceLike[],
  today: string,
  threshold = MISSED_REPEAT_FOLD_MIN,
): V14MissedRepeatsPlan<R> {
  const yesterday = addDays(today, -1);
  const occByRepeat = new Map<string, Map<string, V14OccurrenceLike>>();
  const doneByRepeat = new Map<string, TuOccurrence[]>();
  for (const o of occurrences) {
    if (o.deleted_at) continue;
    let map = occByRepeat.get(o.repeat_id);
    if (!map) {
      map = new Map();
      occByRepeat.set(o.repeat_id, map);
    }
    map.set(o.day, o);
    if (o.status === 'done') {
      const list = doneByRepeat.get(o.repeat_id) ?? [];
      list.push(o as TuOccurrence);
      doneByRepeat.set(o.repeat_id, list);
    }
  }
  const groups: V14MissedRepeatGroup<R>[] = [];
  for (const rep of repeats) {
    if (rep.deleted_at || (rep.stopped_on && rep.stopped_on <= today)) continue;
    if (rep.start_date >= today) continue;
    const unit = repeatUnit(rep.rule);
    const schedule = intervalSchedule(rep as unknown as TuRepeat, doneByRepeat.get(rep.id) ?? []);
    // Scan up to 90 days back (or start_date, whichever is later) for missed occurrences.
    const floor = addDays(today, -90);
    const from = rep.start_date > floor ? rep.start_date : floor;
    const days = occurrencesBetween(schedule, from, yesterday);
    const touched = occByRepeat.get(rep.id);
    const missedDays: string[] = [];
    for (const d of days) {
      const end = periodEnd(unit, d) ?? d;
      if (end >= today) continue;
      const o = touched?.get(d);
      if (!o || o.status === 'open') missedDays.push(d);
    }
    if (!missedDays.length) continue;
    const latestDay = missedDays[missedDays.length - 1];
    const olderDays = missedDays.slice(0, -1);
    const shownDays = missedDays.length <= 3 ? missedDays : missedDays.slice(-2);
    const datesSummary = (missedDays.length > 3 ? '… ' : '') + shownDays.map(formatV14ShortDay).join(', ');
    const nextDay = nextOccurrence(schedule, today);
    groups.push({
      repeat: rep,
      missedDays,
      latestDay,
      olderDays,
      count: missedDays.length,
      ruleText: ruleLabel(rep.rule),
      nextDay,
      datesSummary,
    });
  }
  const folded = groups.length >= threshold;
  const names = groups.slice(0, 2).map(g => g.repeat.title.trim() || '제목 없음');
  const summaryPreview =
    groups.length <= 2 ? names.join(', ') : `${names.join(', ')} 외 ${groups.length - 2}개`;
  return {
    groups,
    folded,
    totalRepeats: groups.length,
    summaryPreview,
  };
}

export type V14UndatedSummary<T extends V14TaskLike = V14TaskLike> = {
  tasks: T[];
  count: number;
  showBanner: boolean;
};

// v14: 통합 때 compute/today-v4으로 교체
export function undatedTasksSummary<T extends V14TaskLike>(
  tasks: readonly T[],
  threshold = UNDATED_BANNER_MIN,
): V14UndatedSummary<T> {
  const list: T[] = [];
  for (const row of tasks) {
    if (row.deleted_at || row.parent_id || row.status !== 'open') continue;
    if (isTaskMilestone(row)) continue;
    if (row.do_unit !== 'none' || row.do_date !== null) continue;
    // Tasks waiting on an undated milestone are shown as '날짜 기다림', not plain undated tasks.
    const linked = resolveLinkedDate(tasks, row.id);
    if (linked.waiting) continue;
    list.push(row);
  }
  return {
    tasks: list,
    count: list.length,
    showBanner: list.length >= threshold,
  };
}

export type V14MilestoneTaskEntry<T extends V14TaskLike = V14TaskLike> = {
  task: T;
  date: string | null;
  gap: V14BaseGap | null;
  gapLabel: string | null;
  waiting: boolean;
  viaChain: boolean;
};

export type V14MilestoneSummary<T extends V14TaskLike = V14TaskLike> = {
  milestone: T;
  sectionKey: string | null;
  date: string | null;
  remainingDays: number | null;
  remainingLabel: string | null;
  parentBase: V14TaskBase | null;
  parentTitle: string | null;
  parentGapLabel: string | null;
  chainedChildren: {
    milestone: T;
    date: string | null;
    gap: V14BaseGap;
    gapLabel: string;
  }[];
  linkedOpen: V14MilestoneTaskEntry<T>[];
  waitingTasks: V14MilestoneTaskEntry<T>[];
  pinnedOpen: T[];
  doneTasks: T[];
  linkedCount: number;
  waitingCount: number;
  pinnedCount: number;
  doneCount: number;
};

function directFollowersOf<T extends V14TaskLike>(
  tasks: readonly T[],
  rootId: string,
  includeChainedMilestones: boolean,
): { tasks: { task: T; viaChain: boolean }[]; childMilestones: T[] } {
  const byId = new Map(tasks.filter(t => !t.deleted_at && !t.parent_id).map(t => [t.id, t]));
  const childrenByBase = new Map<string, T[]>();
  for (const t of byId.values()) {
    const b = readTaskBase(t.own_values);
    if (!b || !byId.has(b.id)) continue;
    const list = childrenByBase.get(b.id) ?? [];
    list.push(t);
    childrenByBase.set(b.id, list);
  }
  const visited = new Set<string>([rootId]);
  const queue: { id: string; viaChain: boolean; depth: number }[] = [{ id: rootId, viaChain: false, depth: 0 }];
  const foundTasks: { task: T; viaChain: boolean }[] = [];
  const childMilestones: T[] = [];
  while (queue.length) {
    const { id, viaChain, depth } = queue.shift()!;
    if (depth >= MAX_BASE_DEPTH) continue;
    for (const child of childrenByBase.get(id) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      const isMs = isTaskMilestone(child);
      if (isMs) {
        if (includeChainedMilestones) {
          childMilestones.push(child);
          queue.push({ id: child.id, viaChain: true, depth: depth + 1 });
        }
        continue;
      }
      if (child.status !== 'open') continue;
      foundTasks.push({ task: child, viaChain });
      queue.push({ id: child.id, viaChain: true, depth: depth + 1 });
    }
  }
  return { tasks: foundTasks, childMilestones };
}

// v14: 통합 때 compute/linked-dates으로 교체
export function summarizeMilestones<T extends V14TaskLike>(
  folderTasks: readonly T[],
  folderRepeats: readonly V14RepeatLike[],
  today: string,
): V14MilestoneSummary<T>[] {
  const live = folderTasks.filter(t => !t.deleted_at && !t.parent_id);
  const byId = new Map(live.map(t => [t.id, t]));
  const milestones = live.filter(isTaskMilestone);
  const milestoneIds = new Set(milestones.map(m => m.id));
  const nonMilestone = live.filter(t => !milestoneIds.has(t.id));

  // Determine which tasks are pinned (open, dated, not linked to any live same-folder task).
  const allPinnedOpen = nonMilestone.filter(t => {
    if (t.status !== 'open' || !t.do_date || !isTuDate(t.do_date)) return false;
    const res = resolveLinkedDate(live, t.id);
    return !res.linked;
  });
  const allDone = nonMilestone.filter(t => t.status === 'done');

  // Top-level milestones first (those not chained under another milestone), then chained ones.
  const ordered = [
    ...milestones.filter(m => {
      const b = readTaskBase(m.own_values);
      return !b || !milestoneIds.has(b.id);
    }),
    ...milestones.filter(m => {
      const b = readTaskBase(m.own_values);
      return !!b && milestoneIds.has(b.id);
    }),
  ];

  // Note: folderRepeats kept in signature for parity with compute/linked-dates.
  void folderRepeats;

  return ordered.map(ms => {
    const resolvedMs = resolveLinkedDate(live, ms.id);
    const msDate = resolvedMs.date && isTuDate(resolvedMs.date) ? resolvedMs.date : null;
    const rem = msDate && msDate > today ? Math.round(daysBetween(today, msDate)) : null;
    const parentBase = readTaskBase(ms.own_values);
    const parentNode = parentBase ? byId.get(parentBase.id) : undefined;
    const parentTitle = parentNode ? parentNode.title : null;
    const parentGapLabel = parentBase && parentTitle ? formatGapLabel(parentTitle, parentBase.gap) : null;

    const { tasks: followers, childMilestones } = directFollowersOf(live, ms.id, true);
    const linkedOpen: V14MilestoneTaskEntry<T>[] = [];
    const waitingTasks: V14MilestoneTaskEntry<T>[] = [];
    for (const { task, viaChain } of followers) {
      const res = resolveLinkedDate(live, task.id);
      const b = readTaskBase(task.own_values);
      const bNode = b ? byId.get(b.id) : undefined;
      const gapLabel = b && bNode ? formatGapLabel(bNode.title, b.gap) : null;
      const entry: V14MilestoneTaskEntry<T> = {
        task,
        date: res.date,
        gap: b?.gap ?? null,
        gapLabel,
        waiting: res.waiting,
        viaChain,
      };
      if (res.waiting) waitingTasks.push(entry);
      else linkedOpen.push(entry);
    }
    const sectionKey = readTaskSection(ms.own_values);
    const pinnedOpen = sectionKey
      ? allPinnedOpen.filter(t => readTaskSection(t.own_values) === sectionKey)
      : allPinnedOpen;
    const doneTasks = sectionKey
      ? allDone.filter(t => readTaskSection(t.own_values) === sectionKey)
      : allDone;
    const chainedChildren = childMilestones
      .filter(cm => readTaskBase(cm.own_values)?.id === ms.id)
      .map(cm => {
        const cb = readTaskBase(cm.own_values)!;
        const cmDate = resolveLinkedDate(live, cm.id).date;
        return {
          milestone: cm,
          date: cmDate,
          gap: cb.gap,
          gapLabel: formatGapLabel(ms.title, cb.gap),
        };
      });

    return {
      milestone: ms,
      sectionKey,
      date: msDate,
      remainingDays: rem,
      remainingLabel: rem !== null ? `${rem}일 남음` : null,
      parentBase,
      parentTitle,
      parentGapLabel,
      chainedChildren,
      linkedOpen,
      waitingTasks,
      pinnedOpen,
      doneTasks,
      linkedCount: linkedOpen.length,
      waitingCount: waitingTasks.length,
      pinnedCount: pinnedOpen.length,
      doneCount: doneTasks.length,
    };
  });
}

export type V14MovedEntry<T extends V14TaskLike = V14TaskLike> = {
  task: T;
  isMilestone: boolean;
  oldDate: string | null;
  newDate: string | null;
  oldDueDate: string | null;
  newDueDate: string | null;
  becamePast: boolean;
};

export type V14MilestoneMoveToast = {
  line1: string;
  line2: string;
  unlinkedNote: string | null;
};

export type V14MilestoneMovePlan<T extends V14TaskLike = V14TaskLike, R extends V14RepeatLike = V14RepeatLike> = {
  milestone: T;
  oldDate: string | null;
  newDate: string | null;
  unlinkedParentTitle: string | null;
  movedTasks: V14MovedEntry<T>[];
  movedChainedMilestones: V14MovedEntry<T>[];
  stayedDone: T[];
  stayedPinned: T[];
  stayedRepeats: { repeat: R; ruleText: string; untilDate: string | null }[];
  becamePastCount: number;
  toast: V14MilestoneMoveToast;
};

// v14: 통합 때 compute/linked-dates으로 교체
export function formatMilestoneMoveToast(args: {
  milestoneTitle: string;
  oldDate: string | null;
  newDate: string | null;
  movedCount: number;
  doneCount: number;
  becamePastCount: number;
  repeatCount: number;
  singleRepeatUntil?: string | null;
  unlinkedParentTitle?: string | null;
}): V14MilestoneMoveToast {
  const { milestoneTitle, oldDate, newDate, movedCount, doneCount, becamePastCount, repeatCount, singleRepeatUntil, unlinkedParentTitle } = args;
  let line1: string;
  if (!newDate) {
    line1 = `${milestoneTitle} 날짜를 뺐어요`;
  } else if (!oldDate) {
    line1 = `${milestoneTitle}${eulReul(milestoneTitle)} ${formatV14ShortDay(newDate)}${euroRo(formatV14ShortDay(newDate))} 정했어요`;
  } else {
    const a = formatV14ShortDay(oldDate);
    const b = formatV14ShortDay(newDate);
    line1 = `${milestoneTitle}${eulReul(milestoneTitle)} ${a} → ${b}${euroRo(b)} 옮겼어요`;
  }
  const parts: string[] = [];
  if (!newDate) {
    parts.push(`날짜 기다림 ${movedCount}개`);
  } else {
    parts.push(`같이 움직인 일 ${movedCount}`);
    if (doneCount > 0) parts.push(`끝낸 일 ${doneCount}은 그대로`);
    if (becamePastCount > 0) parts.push(`지난 날짜 ${becamePastCount}`);
    if (repeatCount > 0) {
      const untilSuffix = repeatCount === 1 && singleRepeatUntil ? `(끝 ${formatV14ShortDay(singleRepeatUntil)})` : '';
      parts.push(`반복 ${repeatCount}개는 그대로${untilSuffix}`);
    }
  }
  const unlinkedNote = unlinkedParentTitle
    ? `${unlinkedParentTitle}${gwaWa(unlinkedParentTitle)} 연결이 풀려요`
    : null;
  return { line1, line2: parts.join(' · '), unlinkedNote };
}

// v14: 통합 때 compute/linked-dates으로 교체
export function planMilestoneMove<T extends V14TaskLike, R extends V14RepeatLike>(
  folderTasks: readonly T[],
  folderRepeats: readonly R[],
  milestoneId: string,
  newDate: string | null,
  today: string,
): V14MilestoneMovePlan<T, R> | null {
  const live = folderTasks.filter(t => !t.deleted_at && !t.parent_id);
  const ms = live.find(t => t.id === milestoneId);
  if (!ms) return null;
  const oldDate = resolveLinkedDate(live, ms.id).date;
  const msBase = readTaskBase(ms.own_values);
  const parentNode = msBase ? live.find(t => t.id === msBase.id) : undefined;
  const unlinkedParentTitle = parentNode ? parentNode.title : null;

  // Build simulated tasks list where this milestone has newDate and its own base removed (moved by hand -> P3).
  const simulated: T[] = live.map(t => {
    if (t.id !== milestoneId) return t;
    const nextOwn = isPlainRecord(t.own_values) ? { ...t.own_values } : {};
    delete nextOwn.base;
    return {
      ...t,
      do_unit: newDate ? 'day' : 'none',
      do_date: newDate,
      own_values: nextOwn as TuJson,
    };
  });

  const { tasks: followers, childMilestones } = directFollowersOf(live, milestoneId, true);
  const movedTasks: V14MovedEntry<T>[] = [];
  const movedChainedMilestones: V14MovedEntry<T>[] = [];
  const followerIds = new Set<string>();

  for (const cm of childMilestones) {
    followerIds.add(cm.id);
    const before = resolveLinkedDate(live, cm.id).date;
    const after = resolveLinkedDate(simulated, cm.id).date;
    movedChainedMilestones.push({
      task: cm,
      isMilestone: true,
      oldDate: before,
      newDate: after,
      oldDueDate: null,
      newDueDate: null,
      becamePast: false,
    });
  }

  let becamePastCount = 0;
  for (const { task } of followers) {
    followerIds.add(task.id);
    const before = resolveLinkedDate(live, task.id).date;
    const after = resolveLinkedDate(simulated, task.id).date;
    const oldDue = resolveLinkedDueDate(live, task.id);
    const newDue = resolveLinkedDueDate(simulated, task.id);
    const dueForCheck = newDue ?? task.due_date;
    const becamePast =
      !!after &&
      isTuDate(after) &&
      after < today &&
      (!dueForCheck || dueForCheck < today);
    if (becamePast) becamePastCount++;
    movedTasks.push({
      task,
      isMilestone: false,
      oldDate: before,
      newDate: after,
      oldDueDate: oldDue,
      newDueDate: newDue,
      becamePast,
    });
  }

  // Also check open tasks whose only link to this milestone is due_base.
  const movedIds = new Set(movedTasks.map(m => m.task.id));
  for (const t of live) {
    if (t.id === milestoneId || isTaskMilestone(t) || t.status !== 'open' || movedIds.has(t.id)) continue;
    const db = readTaskDueBase(t.own_values);
    if (!db) continue;
    if (db.id === milestoneId || followerIds.has(db.id)) {
      const oldDue = resolveLinkedDueDate(live, t.id);
      const newDue = resolveLinkedDueDate(simulated, t.id);
      if (oldDue !== newDue) {
        movedTasks.push({
          task: t,
          isMilestone: false,
          oldDate: t.do_date,
          newDate: t.do_date,
          oldDueDate: oldDue,
          newDueDate: newDue,
          becamePast: false,
        });
        movedIds.add(t.id);
      }
    }
  }

  const stayedDone = live.filter(t => !isTaskMilestone(t) && t.status === 'done');
  const stayedPinned = live.filter(
    t => !isTaskMilestone(t) && t.status === 'open' && !movedIds.has(t.id) && !!t.do_date,
  );
  const activeRepeats = folderRepeats
    .filter(r => !r.deleted_at && !r.stopped_on)
    .map(r => ({
      repeat: r,
      ruleText: ruleLabel(r.rule),
      untilDate: r.ends.kind === 'until' ? r.ends.date : null,
    }));

  const toast = formatMilestoneMoveToast({
    milestoneTitle: ms.title,
    oldDate,
    newDate,
    movedCount: movedTasks.length,
    doneCount: stayedDone.length,
    becamePastCount,
    repeatCount: activeRepeats.length,
    singleRepeatUntil: activeRepeats.length === 1 ? activeRepeats[0].untilDate : null,
    unlinkedParentTitle,
  });

  return {
    milestone: ms,
    oldDate,
    newDate,
    unlinkedParentTitle,
    movedTasks,
    movedChainedMilestones,
    stayedDone,
    stayedPinned,
    stayedRepeats: activeRepeats,
    becamePastCount,
    toast,
  };
}

export type V14MilestoneDeletePlan<T extends V14TaskLike = V14TaskLike> = {
  milestone: T;
  milestoneHadDate: boolean;
  /** Direct followers whose base/due_base must be cleared (pinned at current date, or undated + 'no-base' check per §12). */
  directDependents: { task: T; pinnedDate: string | null; addNoBaseCheck: boolean }[];
  totalAffectedOpenCount: number;
};

// v14: 통합 때 compute/linked-dates으로 교체
export function planMilestoneDelete<T extends V14TaskLike>(
  folderTasks: readonly T[],
  milestoneId: string,
): V14MilestoneDeletePlan<T> | null {
  const live = folderTasks.filter(t => !t.deleted_at && !t.parent_id);
  const ms = live.find(t => t.id === milestoneId);
  if (!ms) return null;
  const msDate = resolveLinkedDate(live, ms.id).date;
  const milestoneHadDate = !!msDate && isTuDate(msDate);
  const directDependents: V14MilestoneDeletePlan<T>['directDependents'] = [];
  for (const t of live) {
    if (t.id === milestoneId) continue;
    const b = readTaskBase(t.own_values);
    const db = readTaskDueBase(t.own_values);
    if (b?.id !== milestoneId && db?.id !== milestoneId) continue;
    const resolved = resolveLinkedDate(live, t.id);
    directDependents.push({
      task: t,
      pinnedDate: milestoneHadDate ? resolved.date : null,
      addNoBaseCheck: b?.id === milestoneId && !milestoneHadDate,
    });
  }
  const { tasks: allOpenFollowers } = directFollowersOf(live, milestoneId, true);
  return {
    milestone: ms,
    milestoneHadDate,
    directDependents,
    totalAffectedOpenCount: allOpenFollowers.length,
  };
}

export type V14BundleProgress = {
  done: number;
  total: number;
  percent: number;
  label: string;
  repeatOnly: boolean;
};

export type V14BundleGroup<T extends V14TaskLike = V14TaskLike, R extends V14RepeatLike = V14RepeatLike> = {
  key: string;
  label: string;
  milestone: V14MilestoneSummary<T> | null;
  openTasks: T[];
  doneTasks: T[];
  repeats: { repeat: R; ruleText: string; weekDone: number; weekTarget: number | null }[];
  progress: V14BundleProgress;
};

function weeklyTargetOf(repeat: Pick<V14RepeatLike, 'rule' | 'goal'>): number | null {
  const { rule, goal } = repeat;
  if (rule.freq === 'daily') return rule.interval && rule.interval > 1 ? null : 7;
  if (rule.freq === 'weekdays') return 5;
  if (rule.freq === 'weekly') {
    if (rule.interval && rule.interval > 1) return null;
    if (rule.period_only) {
      // 요일 없는 주 N회: authoring/to-flow-draft & plan-view는 { freq: 'weekly', period_only: true } + goal { target: N, unit: '회' }로 저장
      if (goal && goalKind(goal) === 'count' && goal.target > 0) return Math.round(goal.target);
      return 1;
    }
    if (rule.weekdays && rule.weekdays.length > 0) return new Set(rule.weekdays).size;
    return 1;
  }
  return null;
}

function weeklyDoneOf(
  repeat: Pick<V14RepeatLike, 'id' | 'rule' | 'goal'>,
  occurrences: readonly V14OccurrenceLike[],
  weekStart: string,
  weekEnd: string,
): number {
  const isPeriodCountGoal =
    repeat.rule.freq === 'weekly' &&
    !!repeat.rule.period_only &&
    !!repeat.goal &&
    goalKind(repeat.goal) === 'count' &&
    repeat.goal.target > 0;
  let doneCount = 0;
  let amountSum = 0;
  let hasAmount = false;
  for (const o of occurrences) {
    if (o.deleted_at || o.repeat_id !== repeat.id) continue;
    if (o.day < weekStart || o.day > weekEnd) continue;
    if (isPeriodCountGoal && typeof o.amount === 'number' && Number.isFinite(o.amount)) {
      hasAmount = true;
      amountSum += Math.max(0, o.amount);
    }
    if (o.status === 'done') doneCount++;
  }
  if (isPeriodCountGoal && hasAmount) return Math.round(amountSum);
  return doneCount;
}

// v14: 통합 때 compute/folder-screen으로 교체
export function buildSectionGroups<T extends V14TaskLike, R extends V14RepeatLike>(
  folderTasks: readonly T[],
  folderRepeats: readonly R[],
  occurrences: readonly V14OccurrenceLike[],
  today: string,
  sectionDefs?: readonly V14SectionDef[],
): { bundles: V14BundleGroup<T, R>[]; unbundledOpen: T[]; unbundledRepeats: R[] } {
  const live = folderTasks.filter(t => !t.deleted_at && !t.parent_id);
  const liveRepeats = folderRepeats.filter(r => !r.deleted_at && !r.stopped_on);
  const milestoneSummaries = summarizeMilestones(live, liveRepeats, today);
  const milestoneBySection = new Map<string, V14MilestoneSummary<T>>();
  for (const ms of milestoneSummaries) {
    if (ms.sectionKey && !milestoneBySection.has(ms.sectionKey)) {
      milestoneBySection.set(ms.sectionKey, ms);
    }
  }

  const order: V14SectionDef[] = [];
  const known = new Set<string>();
  for (const def of sectionDefs ?? []) {
    if (!known.has(def.key)) {
      known.add(def.key);
      order.push(def);
    }
  }
  for (const t of live) {
    const sec = readTaskSection(t.own_values);
    if (sec && !known.has(sec)) {
      known.add(sec);
      order.push({ key: sec, label: sec });
    }
  }
  for (const r of liveRepeats) {
    const sec = readTaskSection(r.own_values);
    if (sec && !known.has(sec)) {
      known.add(sec);
      order.push({ key: sec, label: sec });
    }
  }

  const weekStart = startOfWeek(today);
  const weekEnd = addDays(weekStart, 6);

  const bundles: V14BundleGroup<T, R>[] = order.map(def => {
    const secTasks = live.filter(t => !isTaskMilestone(t) && readTaskSection(t.own_values) === def.key);
    const openTasks = secTasks.filter(t => t.status === 'open');
    const doneTasks = secTasks.filter(t => t.status === 'done');
    const secRepeats = liveRepeats
      .filter(r => readTaskSection(r.own_values) === def.key)
      .map(r => ({
        repeat: r,
        ruleText: ruleLabel(r.rule),
        weekDone: weeklyDoneOf(r, occurrences, weekStart, weekEnd),
        weekTarget: weeklyTargetOf(r),
      }));

    const repeatOnly = secTasks.length === 0 && secRepeats.length > 0;
    let done: number;
    let total: number;
    let label: string;
    if (repeatOnly) {
      done = secRepeats.reduce((acc, r) => acc + r.weekDone, 0);
      total = secRepeats.reduce((acc, r) => acc + (r.weekTarget ?? 1), 0);
      label = `이번 주 ${done}/${total}`;
    } else {
      done = doneTasks.length;
      total = openTasks.length + doneTasks.length;
      label = `${done}/${total}`;
    }
    const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

    return {
      key: def.key,
      label: def.label,
      milestone: milestoneBySection.get(def.key) ?? null,
      openTasks,
      doneTasks,
      repeats: secRepeats,
      progress: { done, total, percent, label, repeatOnly },
    };
  });

  const unbundledOpen = live.filter(
    t => !isTaskMilestone(t) && t.status === 'open' && !readTaskSection(t.own_values),
  );
  const unbundledRepeats = liveRepeats.filter(r => !readTaskSection(r.own_values));
  return { bundles, unbundledOpen, unbundledRepeats };
}

export type V14BundleRemovePlan<T extends V14TaskLike = V14TaskLike, R extends V14RepeatLike = V14RepeatLike> = {
  sectionKey: string;
  openFlowTasks: T[];
  openFlowRepeats: R[];
  doneTasks: T[];
  doneRepeatCount: number;
  userAddedOpenTasks: T[];
  bundleMilestone: T | null;
  bundleMilestoneDate: string | null;
  /** Tasks outside this bundle (or user-added tasks if kept) that depend on this bundle's milestone and will be pinned (§12). */
  outsideDependents: { task: T; pinnedDate: string | null; addNoBaseCheck: boolean }[];
};

function isFlowOriginated(row: { id: string; origin: TuJson }, flowItemIds?: ReadonlySet<string>): boolean {
  if (flowItemIds?.has(row.id)) return true;
  if (isPlainRecord(row.origin) && (row.origin.kind === 'flow' || typeof row.origin.import_id === 'string' || typeof row.origin.stepId === 'string')) {
    return true;
  }
  return false;
}

// v14: 통합 때 compute/folder-screen으로 교체
export function planSectionRemove<T extends V14TaskLike, R extends V14RepeatLike>(
  folderTasks: readonly T[],
  folderRepeats: readonly R[],
  occurrences: readonly V14OccurrenceLike[],
  sectionKey: string,
  flowItemIds?: ReadonlySet<string>,
): V14BundleRemovePlan<T, R> {
  const live = folderTasks.filter(t => !t.deleted_at && !t.parent_id);
  const liveRepeats = folderRepeats.filter(r => !r.deleted_at);
  const inSection = live.filter(t => readTaskSection(t.own_values) === sectionKey);
  const bundleMilestone = inSection.find(isTaskMilestone) ?? null;
  const bundleMilestoneDate = bundleMilestone ? resolveLinkedDate(live, bundleMilestone.id).date : null;
  const nonMs = inSection.filter(t => !isTaskMilestone(t));

  const doneTasks = nonMs.filter(t => t.status === 'done');
  const openInSection = nonMs.filter(t => t.status === 'open');
  const hasOriginHint = !!flowItemIds?.size || nonMs.some(t => isPlainRecord(t.origin));
  const openFlowTasks = hasOriginHint
    ? openInSection.filter(t => isFlowOriginated(t, flowItemIds))
    : openInSection;
  const userAddedOpenTasks = hasOriginHint
    ? openInSection.filter(t => !isFlowOriginated(t, flowItemIds))
    : [];

  const openFlowRepeats = liveRepeats.filter(
    r => !r.stopped_on && readTaskSection(r.own_values) === sectionKey,
  );
  const secRepeatIds = new Set(liveRepeats.filter(r => readTaskSection(r.own_values) === sectionKey).map(r => r.id));
  const doneRepeatCount = occurrences.filter(o => !o.deleted_at && o.status === 'done' && secRepeatIds.has(o.repeat_id)).length;

  const outsideDependents: V14BundleRemovePlan<T, R>['outsideDependents'] = [];
  if (bundleMilestone) {
    const msHadDate = !!bundleMilestoneDate && isTuDate(bundleMilestoneDate);
    for (const t of live) {
      if (t.id === bundleMilestone.id) continue;
      const inSame = readTaskSection(t.own_values) === sectionKey;
      if (inSame && !userAddedOpenTasks.some(u => u.id === t.id)) continue;
      const b = readTaskBase(t.own_values);
      const db = readTaskDueBase(t.own_values);
      if (b?.id !== bundleMilestone.id && db?.id !== bundleMilestone.id) continue;
      const resolved = resolveLinkedDate(live, t.id);
      outsideDependents.push({
        task: t,
        pinnedDate: msHadDate ? resolved.date : null,
        addNoBaseCheck: b?.id === bundleMilestone.id && !msHadDate,
      });
    }
  }

  return {
    sectionKey,
    openFlowTasks,
    openFlowRepeats,
    doneTasks,
    doneRepeatCount,
    userAddedOpenTasks,
    bundleMilestone,
    bundleMilestoneDate,
    outsideDependents,
  };
}

export type V14FolderDateRow<T extends V14TaskLike = V14TaskLike, R extends V14RepeatLike = V14RepeatLike> =
  | {
      kind: 'task';
      task: T;
      date: string | null;
      waiting: boolean;
      late: boolean;
      sectionLabel: string | null;
      gapLabel: string | null;
      dueStatus: V14DueStatus | null;
    }
  | {
      kind: 'repeat';
      repeat: R;
      date: string | null;
      ruleText: string;
      sectionLabel: string | null;
      weekDone: number;
      weekTarget: number | null;
      untilDate: string | null;
    };

export type V14FolderDateGroup<T extends V14TaskLike = V14TaskLike, R extends V14RepeatLike = V14RepeatLike> = {
  key: string;
  label: string;
  late?: boolean;
  items: V14FolderDateRow<T, R>[];
};

export type V14PastFoldSummary<T extends V14TaskLike = V14TaskLike> = {
  count: number;
  subtitle: string;
  tasks: T[];
};

// v14: 통합 때 compute/folder-screen으로 교체
export function buildFolderDateGroups<T extends V14TaskLike, R extends V14RepeatLike>(
  folderTasks: readonly T[],
  folderRepeats: readonly R[],
  occurrences: readonly V14OccurrenceLike[],
  today: string,
  sectionLabels?: ReadonlyMap<string, string>,
): { pastFold: V14PastFoldSummary<T>; groups: V14FolderDateGroup<T, R>[] } {
  const live = folderTasks.filter(t => !t.deleted_at && !t.parent_id && !isTaskMilestone(t));
  const byId = new Map(folderTasks.filter(t => !t.deleted_at && !t.parent_id).map(t => [t.id, t]));
  const doneTasks = live
    .filter(t => t.status === 'done')
    .sort((a, b) => (a.done_on ?? a.do_date ?? '').localeCompare(b.done_on ?? b.do_date ?? ''));
  const openTasks = live.filter(t => t.status === 'open');
  const activeRepeats = folderRepeats.filter(r => !r.deleted_at && !r.stopped_on);

  // Past fold subtitle
  let subtitle = '';
  if (doneTasks.length > 0) {
    const bySection = new Map<string, number>();
    for (const t of doneTasks) {
      const sec = readTaskSection(t.own_values);
      if (sec) {
        const lbl = sectionLabels?.get(sec) ?? sec;
        bySection.set(lbl, (bySection.get(lbl) ?? 0) + 1);
      }
    }
    if (openTasks.length === 0 && activeRepeats.length === 0) {
      const dates = doneTasks.map(t => t.done_on ?? t.do_date).filter((d): d is string => !!d && isTuDate(d)).sort();
      subtitle = dates.length >= 2
        ? `모두 끝냄 · ${formatV14ShortDay(dates[0])} ~ ${formatV14ShortDay(dates[dates.length - 1])}`
        : '모두 끝냄';
    } else if (bySection.size > 0) {
      const parts = [...bySection.entries()].map(([k, v]) => `${k} ${v}`);
      subtitle = `끝낸 일 ${doneTasks.length} · ${parts.join(', ')}`;
    } else {
      const dates = [...new Set(doneTasks.map(t => t.done_on ?? t.do_date).filter((d): d is string => !!d && isTuDate(d)))];
      subtitle = dates.length > 0 && dates.length <= 3
        ? `${dates.map(formatV14ShortDay).join(', ')}에 끝냄`
        : `${doneTasks[0].title} · 끝냄`;
    }
  }

  const weekStart = startOfWeek(today);
  const thisWeekEnd = addDays(weekStart, 6);
  const nextWeekEnd = addDays(thisWeekEnd, 7);
  const thisMonth = today.slice(0, 7);
  const thisMonthNum = Number(today.slice(5, 7));

  const bucketMap = new Map<string, V14FolderDateGroup<T, R>>();
  const pushRow = (key: string, label: string, row: V14FolderDateRow<T, R>, late = false) => {
    let g = bucketMap.get(key);
    if (!g) {
      g = { key, label, late, items: [] };
      bucketMap.set(key, g);
    }
    g.items.push(row);
  };

  const bucketForDate = (date: string | null, waiting: boolean, late: boolean): { key: string; label: string; late: boolean } => {
    if (waiting) return { key: 'z-waiting', label: '날짜 기다림', late: false };
    if (!date || !isTuDate(date)) return { key: 'z-undated', label: '날짜 없음', late: false };
    if (late) return { key: '0-late', label: '지난 날짜', late: true };
    if (date <= thisWeekEnd) return { key: '1-this-week', label: '이번 주', late: false };
    if (date <= nextWeekEnd) return { key: '2-next-week', label: '다음 주', late: false };
    if (date.slice(0, 7) === thisMonth) return { key: '3-this-month', label: `${thisMonthNum}월 안에`, late: false };
    const ym = date.slice(0, 7);
    const mNum = Number(date.slice(5, 7));
    return { key: `4-${ym}`, label: `${mNum}월`, late: false };
  };

  for (const t of openTasks) {
    const res = resolveLinkedDate(folderTasks, t.id);
    const effDate = res.linked ? res.date : t.do_date;
    const due = resolveLinkedDueDate(folderTasks, t.id) ?? t.due_date;
    const late = !!effDate && isTuDate(effDate) && effDate < today && (!due || due < today);
    const b = readTaskBase(t.own_values);
    const bNode = b ? byId.get(b.id) : undefined;
    const gapLabel = res.linked && b && bNode ? formatGapLabel(bNode.title, b.gap) : null;
    const sec = readTaskSection(t.own_values);
    const sectionLabel = sec ? sectionLabels?.get(sec) ?? sec : null;
    const bucket = bucketForDate(effDate, res.waiting, late);
    pushRow(
      bucket.key,
      bucket.label,
      {
        kind: 'task',
        task: t,
        date: effDate,
        waiting: res.waiting,
        late,
        sectionLabel,
        gapLabel,
        dueStatus: dueSoonStatus({ status: t.status, due_date: due }, today),
      },
      bucket.late,
    );
  }

  const doneOccsByRepeat = new Map<string, TuOccurrence[]>();
  for (const o of occurrences) {
    if (o.deleted_at || o.status !== 'done') continue;
    const list = doneOccsByRepeat.get(o.repeat_id) ?? [];
    list.push(o as TuOccurrence);
    doneOccsByRepeat.set(o.repeat_id, list);
  }

  for (const r of activeRepeats) {
    const schedule = intervalSchedule(r as unknown as TuRepeat, doneOccsByRepeat.get(r.id) ?? []);
    const nextDay = nextOccurrence(schedule, today);
    const sec = readTaskSection(r.own_values);
    const sectionLabel = sec ? sectionLabels?.get(sec) ?? sec : null;
    const bucket = bucketForDate(nextDay, false, false);
    pushRow(bucket.key, bucket.label, {
      kind: 'repeat',
      repeat: r,
      date: nextDay,
      ruleText: ruleLabel(r.rule),
      sectionLabel,
      weekDone: weeklyDoneOf(r, occurrences, weekStart, thisWeekEnd),
      weekTarget: weeklyTargetOf(r),
      untilDate: r.ends.kind === 'until' ? r.ends.date : null,
    });
  }

  const groups = [...bucketMap.values()].sort((a, b) => a.key.localeCompare(b.key));
  for (const g of groups) {
    g.items.sort((a, b) => (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31'));
  }

  return {
    pastFold: { count: doneTasks.length, subtitle, tasks: doneTasks },
    groups,
  };
}

// v14: 통합 때 compute/task-base으로 교체
export function buildOwnValuesPatch(
  existingOwn: TuJson,
  patch: Partial<{
    base: V14TaskBase | null;
    due_base: V14TaskBase | null;
    milestone: boolean | null;
    checks: V14CheckKind[] | null;
    section: string | null;
  }>,
): TuJsonObject | null {
  const next: TuJsonObject = isPlainRecord(existingOwn) ? { ...(existingOwn as TuJsonObject) } : {};
  if ('base' in patch) {
    if (patch.base) next.base = { id: patch.base.id, gap: { months: patch.base.gap.months, days: patch.base.gap.days } };
    else delete next.base;
  }
  if ('due_base' in patch) {
    if (patch.due_base) next.due_base = { id: patch.due_base.id, gap: { months: patch.due_base.gap.months, days: patch.due_base.gap.days } };
    else delete next.due_base;
  }
  if ('milestone' in patch) {
    if (patch.milestone) next.milestone = true;
    else delete next.milestone;
  }
  if ('checks' in patch) {
    if (patch.checks && patch.checks.length > 0) next.checks = [...patch.checks];
    else delete next.checks;
  }
  if ('section' in patch) {
    if (patch.section) next.section = patch.section;
    else delete next.section;
  }
  return Object.keys(next).length > 0 ? next : null;
}

// v14: 통합 때 compute/today-d4으로 교체
export function formatDependentPinNote(
  dependents: readonly { task: Pick<V14TaskLike, 'title'>; pinnedDate: string | null; addNoBaseCheck: boolean }[],
): string {
  if (dependents.length === 0) return '기대는 묶음 밖 일이 없어요';
  if (dependents.length === 1) {
    const d = dependents[0];
    if (d.pinnedDate) {
      const dayLabel = formatV14Day(d.pinnedDate);
      return `묶음 밖 '${d.task.title}'${eunNeun(d.task.title)} ${dayLabel}${euroRo(dayLabel)} 날짜가 박혀서 남아요`;
    }
    return `묶음 밖 '${d.task.title}'${eunNeun(d.task.title)} 날짜 없이 '확인'이 붙어 남아요`;
  }
  const hasDate = dependents.some(d => !!d.pinnedDate);
  return hasDate
    ? `묶음 밖 ${dependents.length}개는 지금 날짜로 박혀서 남아요`
    : `묶음 밖 ${dependents.length}개는 날짜 없이 '확인'이 붙어 남아요`;
}
