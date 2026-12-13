// v1.4 Folder v2 & Today view helpers (TECH-DESIGN §1 & §2-2, BATCH-PLAN-v1.4 §1, §7~§12).
// Integration (int-v14, 12/3): the rules live in lib/flow/task-unit — reading own_values (model/task-base), following
// links (compute/linked-dates), 밀린 일 / 곧 마감 / 마감 남은 일 (compute/overdue). What stays here only shapes those answers
// for the screens (labels, groups, folding, plans the screens confirm before writing).
import { addDays, daysBetween, isTuDate, periodEnd, startOfWeek, weekday } from '../../../lib/flow/task-unit/compute/dates';
import { linkedDateChanges, readLink, rowsById } from '../../../lib/flow/task-unit/compute/linked-dates';
import { baseFollow, eventEnd, isEventRow } from '../../../lib/flow/task-unit/model/event-read';
import { DUE_SOON_DAYS as COMPUTE_DUE_SOON_DAYS, overdueState } from '../../../lib/flow/task-unit/compute/overdue';
import { liveParentAndRoot, ownDated } from '../../../lib/flow/task-unit/compute/subtask-own';
import { eulReul, euroRo, gwaWa } from '../../../lib/flow/task-unit/compute/today-d4';
import { goalKind } from '../../../lib/flow/task-unit/model/goal';
import { newOpId } from '../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../lib/flow/task-unit/model/ops';
import { noteAt, noteFields } from '../../../lib/flow/task-unit/model/record-extra';
import { compareOrder } from '../../../lib/flow/task-unit/model/sort-key';
import type { TuPlace, TuStore } from '../../../lib/flow/task-unit/model/store-port';
import {
  applyGap as countGap, BASE_DEPTH_LIMIT, baseRefusal, isMilestone, readBase, readChecks, readDueBase, readSection,
  TASK_CHECK_WORDS, type TaskCheck, type TuGap, type TuTaskBase,
} from '../../../lib/flow/task-unit/model/task-base';
import type { TuJson, TuJsonObject, TuOccurrence, TuRepeat, TuTask } from '../../../lib/flow/task-unit/model/types';
import { intervalSchedule, nextOccurrence, ruleLabel } from '../../../lib/flow/task-unit/repeat/engine';
import { projectRepeats } from '../../../lib/flow/task-unit/repeat/projection';
import { repeatStopDay } from '../../../lib/flow/task-unit/repeat/stop-day';
import { sectionNames } from '../../../lib/flow/task-unit/flow/section-names';
import type { FlowSectionDef } from '../../../lib/flow/task-unit/flow/types';
import { dueSoonStatus, formatV14Day, type V14DueStatus } from './due-status';
import { belowPlan } from './line/split-merge';
import { I3_WEEK_PICK } from './v14-flag';

export { dueSoonStatus, formatV14Day, repeatStopDay, type V14DueStatus };
const WEEKDAYS_KO = '월화수목금토일';
const MAX_BASE_DEPTH = BASE_DEPTH_LIMIT;

/** Today screen folding & due-soon thresholds (BATCH-PLAN-v1.4 §1 P7, §10 e5, §12). */
export const TODAY_FOLDER_FOLD_MIN = 5;
export const MISSED_REPEAT_FOLD_MIN = 4;
/** compute/overdue DUE_SOON_DAYS (3). */
export const DUE_SOON_DAYS = COMPUTE_DUE_SOON_DAYS;

/** The one '확인' list (model/task-base TASK_CHECK_WORDS, fixed by the 20261204100000 own_values check). */
export const V14_CHECK_KINDS = TASK_CHECK_WORDS;
export type V14CheckKind = TaskCheck;

export type V14BaseGap = TuGap;
export type V14TaskBase = TuTaskBase;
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

function eunNeun(word: string): '은' | '는' {
  return eulReul(word) === '을' ? '은' : '는';
}

/** model/task-base readBase. */
export function readTaskBase(own: unknown): V14TaskBase | null {
  return readBase(own);
}

/** model/task-base readDueBase. */
export function readTaskDueBase(own: unknown): V14TaskBase | null {
  return readDueBase(own);
}

/** model/task-base isMilestone, for a live top-level row. */
export function isTaskMilestone(row: Pick<V14TaskLike, 'own_values' | 'parent_id' | 'deleted_at'>): boolean {
  if (row.deleted_at || row.parent_id) return false;
  return isMilestone(row.own_values);
}

/** model/task-base readSection. */
export function readTaskSection(own: unknown): string | null {
  return readSection(own);
}

/**
 * r5c (Codex r5b browser P1 2): the 묶음 of each repeat a v1.4 Flow import made. A repeat row cannot hold own_values.section
 * (the database and the apps' read check refuse the v1.4 keys on a repeat), so the folder reads it from the import: the
 * step it came from (origin.step_id), that step's 묶음 in the Flow and the name the 묶음 took here (flow/section-names, as
 * take-v14 names it). A 묶음 none of whose tasks holds that name (left out at import, or emptied) has none, and so has a
 * repeat a live date rule shows (`skip`: a series is in no 묶음, r4 rule 9).
 */
export function importedRepeatSections(run: { id: string; flow: unknown } | undefined, tasks: readonly Pick<V14TaskLike, 'own_values'>[],
  repeats: readonly Pick<V14RepeatLike, 'id' | 'origin'>[], skip?: ReadonlySet<string | null>): Map<string, string> {
  const out = new Map<string, string>(), flow = run?.flow as { steps?: { id: string; sectionKey?: string }[]; sections?: FlowSectionDef[] } | undefined;
  if (!flow?.sections?.length || !Array.isArray(flow.steps)) return out;
  const names = sectionNames(flow), held = new Set(tasks.map(t => readTaskSection(t.own_values)));
  for (const r of repeats) {
    const o = r.origin as { import_id?: unknown; step_id?: unknown } | null, key = o?.import_id === run!.id ? flow.steps.find(s => s.id === o.step_id)?.sectionKey : undefined;
    const name = key ? names.get(key) : undefined;
    if (name && held.has(name) && !skip?.has(r.id)) out.set(r.id, name);
  }
  return out;
}
/** A repeat's 묶음: its own (none is written today) or the one its import gives it (importedRepeatSections). */
const repeatSection = (r: Pick<V14RepeatLike, 'id' | 'own_values'>, map?: ReadonlyMap<string, string>) => readTaskSection(r.own_values) ?? map?.get(r.id) ?? null;

/** model/task-base readChecks. */
export function readTaskChecks(own: unknown): V14CheckKind[] {
  return readChecks(own);
}

/** model/task-base applyGap (months first, clamped to the month's end, then days); throws where that gives no date. */
export function applyGap(baseDate: string, gap: V14BaseGap): string {
  const out = isTuDate(baseDate) ? countGap(baseDate, gap) : null;
  if (!out) throw new RangeError('invalid base date');
  return out;
}

/** The days between two dates as a gap (a pinned task linked to a milestone keeps where it is). */
export function computeGap(baseDate: string, targetDate: string): V14BaseGap {
  if (!isTuDate(baseDate) || !isTuDate(targetDate)) throw new RangeError('invalid date');
  return { months: 0, days: Math.round(daysBetween(baseDate, targetDate)) };
}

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

/** model/task-base baseRefusal ('cycle-self' reads 'self' here). */
export function hasBaseCycle(
  tasks: readonly Pick<V14TaskLike, 'id' | 'folder_id' | 'deleted_at' | 'own_values'>[],
  taskId: string,
  baseId: string,
): BaseRefusalReason | null {
  const why = baseRefusal(tasks, taskId, baseId);
  return why === 'cycle-self' ? 'self' : why;
}

export type ResolvedLinkedDate = {
  date: string | null;
  waiting: boolean;
  broken: boolean;
  linked: boolean;
  baseId: string | null;
  rootMilestoneId: string | null;
};

type LinkViewRow = Pick<V14TaskLike, 'id' | 'folder_id' | 'deleted_at' | 'do_date' | 'own_values' | 'parent_id'>;
function liveRows<T extends Pick<V14TaskLike, 'id' | 'deleted_at'>>(tasks: readonly T[]): Map<string, T> {
  return rowsById(tasks.filter(t => !t.deleted_at));
}
/** The topmost 이정표 up `row`'s base chain (same folder, depth cap), for grouping only. */
function rootMilestoneOf(rows: ReadonlyMap<string, LinkViewRow>, row: LinkViewRow): string | null {
  let root: string | null = null, cur: LinkViewRow | undefined = row;
  const seen = new Set<string>();
  for (let depth = 0; cur && depth <= MAX_BASE_DEPTH && !seen.has(cur.id); depth++) {
    seen.add(cur.id);
    const up = readBase(cur.own_values);
    const next = up ? rows.get(up.id) : undefined;
    if (!next || (next.folder_id ?? null) !== (cur.folder_id ?? null)) break;
    if (isTaskMilestone(next)) root = next.id;
    cur = next;
  }
  return root;
}

/** compute/linked-dates readLink: the date the base's stored date counts to (the store keeps every linked date current). */
export function resolveLinkedDate(
  tasks: readonly Pick<V14TaskLike, 'id' | 'folder_id' | 'parent_id' | 'do_date' | 'status' | 'deleted_at' | 'own_values'>[],
  taskId: string,
): ResolvedLinkedDate {
  const rows = liveRows(tasks);
  const self = rows.get(taskId);
  if (!self) return { date: null, waiting: false, broken: false, linked: false, baseId: null, rootMilestoneId: null };
  const read = readLink(rows, self, 'base');
  if (read.kind === 'none') return { date: self.do_date, waiting: false, broken: false, linked: false, baseId: null, rootMilestoneId: null };
  if (read.kind === 'broken') return { date: self.do_date, waiting: false, broken: true, linked: false, baseId: read.base, rootMilestoneId: null };
  return { date: read.date, waiting: read.date === null, broken: false, linked: true, baseId: read.base, rootMilestoneId: rootMilestoneOf(rows, self) };
}

/** compute/linked-dates readLink on due_base: the counted due, else the stored one. */
export function resolveLinkedDueDate(
  tasks: readonly Pick<V14TaskLike, 'id' | 'folder_id' | 'parent_id' | 'do_date' | 'due_date' | 'status' | 'deleted_at' | 'own_values'>[],
  taskId: string,
): string | null {
  const rows = liveRows(tasks);
  const self = rows.get(taskId);
  if (!self) return null;
  const read = readLink(rows, self, 'due_base');
  return read.kind === 'linked' ? read.date : self.due_date;
}

export type V14OverdueSplit<T extends Pick<V14TaskLike, 'id' | 'parent_id' | 'deleted_at' | 'status' | 'do_unit' | 'do_date' | 'due_date' | 'own_values'>> = {
  overdue: T[];
  dueSoon: T[];
  dueWaiting: T[];
};

/**
 * compute/overdue overdueState (§12): 'overdue' → 밀린 일, 'due-pending' → 마감 남은 일, 'due-soon' → 곧 마감. The today
 * screen's 곧 마감 also lists a task with no day yet or a later day whose due is within DUE_SOON_DAYS (not late, just near).
 */
export function classifyOverdueAndDueWaiting<
  T extends Pick<V14TaskLike, 'id' | 'parent_id' | 'deleted_at' | 'status' | 'do_unit' | 'do_date' | 'due_date' | 'own_values'>,
>(tasks: readonly T[], today: string): V14OverdueSplit<T> {
  const overdue: T[] = [];
  const dueSoon: T[] = [];
  const dueWaiting: T[] = [];
  const byId = new Map(tasks.map(t => [t.id, t]));
  const soonCutoff = addDays(today, DUE_SOON_DAYS);
  for (const row of tasks) {
    if (row.deleted_at || row.status !== 'open') continue;
    if (row.parent_id && ((!ownDated(row) && !row.due_date) || !liveParentAndRoot(byId, row))) continue;
    // 일정 줄 2a (Codex FIX 15): an 일정 is never 밀림 or 마감 (its own span shows on the row).
    if (isTaskMilestone(row) || isEventRow(row)) continue;
    const state = overdueState(row, today);
    if (state === 'overdue') overdue.push(row);
    else if (state === 'due-pending') dueWaiting.push(row);
    else if (state === 'due-soon') dueSoon.push(row);
    else if (row.due_date && isTuDate(row.due_date) && row.due_date >= today && row.due_date <= soonCutoff && (!row.do_date || row.do_date > today)) {
      dueSoon.push(row);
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
  /** The series that owns the latest missed day (its title is the line's name). */
  repeat: R;
  missedDays: string[];
  /** Each missed day with the series whose day it is (a split day's record may sit on the stopped earlier series). */
  owners: { day: string; repeat: R }[];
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

const prevOf = (r: V14RepeatLike) => (r as { prev_repeat_id?: string | null }).prev_repeat_id ?? null;
const stoppedBy = (r: V14RepeatLike, today: string) => !!r.stopped_on && r.stopped_on <= today;

/**
 * 놓친 반복 (one rule, Codex int-v14 r9): a missed day is shown under, and written to, the series that owns that day —
 * the calendar's projection (repeat/projection projectRepeats, repeatHistory.owner) decides, so a split day the earlier
 * series kept a record for belongs to it, done, skipped or still open. A stopped series' days up to its stop can be missed.
 * One line per repeat across its splits (prev_repeat_id), named after the owner of the latest missed day, while the repeat
 * still runs (a series that is not stopped); a repeat stopped for good stays out, as before.
 */
export function planMissedRepeats<R extends V14RepeatLike>(
  repeats: readonly R[],
  occurrences: readonly V14OccurrenceLike[],
  today: string,
  threshold = MISSED_REPEAT_FOLD_MIN,
): V14MissedRepeatsPlan<R> {
  const byId = new Map(repeats.map(r => [r.id, r]));
  const lineOf = (r: R) => {
    let cur = r;
    const seen = new Set([r.id]);
    for (let prev = byId.get(prevOf(cur) ?? ''); prev && !seen.has(prev.id); prev = byId.get(prevOf(cur) ?? '')) {
      seen.add(prev.id);
      cur = prev;
    }
    return cur.id;
  };
  const rows = projectRepeats(repeats as unknown as readonly TuRepeat[], occurrences as unknown as readonly TuOccurrence[],
    addDays(today, -90), addDays(today, -1), today);
  const missedByLine = new Map<string, { day: string; repeat: R }[]>();
  for (const row of rows) {
    if (row.occurrence && row.occurrence.status !== 'open') continue;
    if ((periodEnd(row.unit, row.day) ?? row.day) >= today) continue;
    const owner = byId.get(row.repeat.id);
    if (!owner || owner.deleted_at) continue;
    const list = missedByLine.get(lineOf(owner)) ?? [];
    if (!list.some(o => o.day === row.day)) list.push({ day: row.day, repeat: owner });
    missedByLine.set(lineOf(owner), list);
  }
  // Each repeat's running series (the one in force today, else the next to start): its rule and next day are the line's.
  const running = new Map<string, R>();
  for (const rep of repeats) {
    if (rep.deleted_at || stoppedBy(rep, today)) continue;
    const line = lineOf(rep), cur = running.get(line);
    if (!cur || rep.start_date <= today && (cur.start_date > today || rep.start_date > cur.start_date)) running.set(line, rep);
  }
  const groups: V14MissedRepeatGroup<R>[] = [];
  for (const [line, rep] of running) {
    const owners = missedByLine.get(line)?.slice().sort((a, b) => a.day.localeCompare(b.day));
    if (!owners?.length) continue;
    const missedDays = owners.map(o => o.day);
    const done = occurrences.filter(o => o.repeat_id === rep.id && o.status === 'done' && !o.deleted_at) as TuOccurrence[];
    const schedule = intervalSchedule(rep as unknown as TuRepeat, done);
    const latestDay = missedDays[missedDays.length - 1];
    const olderDays = missedDays.slice(0, -1);
    const shownDays = missedDays.length <= 3 ? missedDays : missedDays.slice(-2);
    const datesSummary = (missedDays.length > 3 ? '… ' : '') + shownDays.map(formatV14ShortDay).join(', ');
    const nextDay = nextOccurrence(schedule, today);
    groups.push({
      repeat: owners[owners.length - 1].repeat,
      missedDays,
      owners,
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

/**
 * 오늘 화면 정리 2 — D4: missed repeats are one quiet line at the end of today (TODAY2-PLAN-v3 §1, mockup s1a/s1c):
 * '놓친 반복 1 · 점심 산책 12/3'. 12/4 피드백 ("안놓친거 같은데 그렇게 하단에 떠있네"): an older miss used to read only
 * '놓친 반복 1', so it was unclear which repeat and day it meant. The line now always names the repeat with the latest
 * missed day, and that day ('… 외 N개' when more repeats are missed).
 */
export function missedRepeatLineText(plan: Pick<V14MissedRepeatsPlan, 'groups' | 'totalRepeats'>, today: string): string {
  const head = `놓친 반복 ${plan.totalRepeats}`;
  if (!isTuDate(today) || !plan.groups.length) return head;
  const latest = plan.groups.reduce((a, b) => (b.latestDay > a.latestDay ? b : a));
  const name = latest.repeat.title.trim() || '제목 없음';
  const others = plan.groups.length > 1 ? ` 외 ${plan.groups.length - 1}개` : '';
  return `${head} · ${name}${others} ${formatV14ShortDay(latest.latestDay)}`;
}

/** [날짜 빼기]'s notice (mockup s1e): "'세탁소 맡기기' 날짜를 뺐어요. 폴더 탭 '날짜 없는 일'에 있어요". */
export function undatedNotice(title: string): string {
  return `'${title.trim() || '제목 없음'}' 날짜를 뺐어요. 폴더 탭 '날짜 없는 일'에 있어요`;
}

/**
 * [했음 3회] / [했음] (the latest missed day done today, the older ones skipped) or [넘김] (all skipped), each on the day's
 * owner. 반복 기록 보기 (12/5): with a count, time or amount goal [했음 3회] also records the goal (or more, if more was
 * already recorded) and ends it full, so the day reads as 했음 3회 and not as 덜 함.
 */
export function missedRepeatOps(
  group: Pick<V14MissedRepeatGroup, 'owners' | 'latestDay'>,
  occurrences: readonly (Pick<TuOccurrence, 'repeat_id' | 'day' | 'seq'> & { amount?: number | null })[],
  how: 'once' | 'skip',
  today: string,
  at = Date.now(),
): TuOp[] {
  const find = (id: string, day: string) => occurrences.find(o => o.repeat_id === id && o.day === day);
  return group.owners.map(({ day, repeat }): TuOp => {
    const occ = find(repeat.id, day), goal = repeat.goal ?? null;
    const filled = goal && goal.unit !== '%' ? { done_kind: 'full' as const, amount: Math.max(occ?.amount ?? 0, goal.target) } : {};
    return {
      kind: 'occ.put', id: repeat.id, opId: newOpId(), at, day, base: occ?.seq ?? 0,
      value: how === 'once' && day === group.latestDay
        ? { status: 'done', percent: 100, done_on: today, title_snapshot: repeat.title, ...filled }
        : { status: 'skipped', percent: 0 },
    };
  });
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

export function summarizeMilestones<T extends V14TaskLike>(
  folderTasks: readonly T[],
  folderRepeats: readonly V14RepeatLike[],
  today: string,
): V14MilestoneSummary<T>[] {
  const live = folderTasks.filter(t => !t.deleted_at && !t.parent_id);
  const byId = new Map(live.map(t => [t.id, t]));
  const milestones = live.filter(isTaskMilestone);
  const milestoneIds = new Set(milestones.map(m => m.id));
  const nonMilestone = live.filter(t => !milestoneIds.has(t.id) && !isEventRow(t)); // 일정 줄 2a: no check, no progress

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

/**
 * A repeat a date rule moved: its first day before and after (null: none, the rule waits for a date) and its end day (an
 * 'until' end; null: none). `was`: the row before.
 */
export type V14MovedRepeat<R extends V14RepeatLike = V14RepeatLike> = { repeat: R; was: string | null; oldDate: string | null; newDate: string | null;
  oldEnd: string | null; newEnd: string | null };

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
  /** r5c (Codex r5b browser P2 3): the repeats a date rule placed again with this move (withMovedRepeats, after the save). */
  movedRepeats: V14MovedRepeat<R>[];
  movedChainedMilestones: V14MovedEntry<T>[];
  stayedDone: T[];
  stayedPinned: T[];
  stayedRepeats: { repeat: R; ruleText: string; untilDate: string | null }[];
  becamePastCount: number;
  toast: V14MilestoneMoveToast;
};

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
  // compute/linked-dates linkedDateChanges: exactly what the store's link rule writes for this move.
  const changes = baseFollow() ? linkedDateChanges(rowsById(simulated), new Map([[milestoneId, newDate]])) : [];
  const newDo = new Map(changes.filter(c => c.field === 'do').map(c => [c.id, c.date]));
  const newDueOf = new Map(changes.filter(c => c.field === 'due').map(c => [c.id, c.date]));
  const afterOf = (t: T) => (newDo.has(t.id) ? newDo.get(t.id)! : resolveLinkedDate(live, t.id).date);
  const dueAfterOf = (t: T) => (newDueOf.has(t.id) ? newDueOf.get(t.id)! : resolveLinkedDueDate(live, t.id));
  const movedTasks: V14MovedEntry<T>[] = [];
  const movedChainedMilestones: V14MovedEntry<T>[] = [];
  const followerIds = new Set<string>();

  for (const cm of childMilestones) {
    followerIds.add(cm.id);
    const before = resolveLinkedDate(live, cm.id).date;
    const after = afterOf(cm);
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
    const after = afterOf(task);
    const oldDue = resolveLinkedDueDate(live, task.id);
    const newDue = dueAfterOf(task);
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
      const newDue = dueAfterOf(t);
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
    movedRepeats: [],
    movedChainedMilestones,
    stayedDone,
    stayedPinned,
    stayedRepeats: activeRepeats,
    becamePastCount,
    toast,
  };
}

/**
 * r5c (Codex r5b browser P2 3): the repeats the date rules (compute/anchor-series-rule) placed again with an 이정표's move:
 * each series' repeat before (`before`: series id → projection id) and after the save, kept when its first or its last day
 * changed (a 매주 round counted to the day before keeps its first day and moves its end).
 */
export function seriesMovedRepeats<R extends V14RepeatLike>(before: ReadonlyMap<string, string | null>,
  after: readonly { id: string; projection_id: string | null; deleted_at: string | null }[], repeats: ReadonlyMap<string, R>,
  now: ReadonlyMap<string, R>): V14MovedRepeat<R>[] {
  const out: V14MovedRepeat<R>[] = [], endDay = (r?: R) => (r?.ends.kind === 'until' ? r.ends.date : null);
  for (const [id, was] of before) {
    const x = after.find(s => s.id === id), old = was ? repeats.get(was) : undefined;
    const row = x && !x.deleted_at && x.projection_id ? now.get(x.projection_id) : undefined, next = row && !row.deleted_at ? row : undefined;
    const oldDate = old?.start_date ?? null, newDate = next?.start_date ?? null, oldEnd = endDay(old), newEnd = endDay(next);
    if ((oldDate !== newDate || oldEnd !== newEnd) && (next ?? old)) out.push({ repeat: (next ?? old)!, was: was ?? null, oldDate, newDate, oldEnd, newEnd });
  }
  return out;
}

/** The move plan with the repeats that moved counted with the moved work (toast and 보기), not with what stayed. */
export function withMovedRepeats<T extends V14TaskLike, R extends V14RepeatLike>(plan: V14MilestoneMovePlan<T, R>,
  moved: V14MovedRepeat<R>[]): V14MilestoneMovePlan<T, R> {
  if (!moved.length) return plan;
  const gone = new Set(moved.flatMap(m => [m.was, m.repeat.id]));
  const stayedRepeats = plan.stayedRepeats.filter(r => !gone.has(r.repeat.id));
  return { ...plan, movedRepeats: moved, stayedRepeats, toast: formatMilestoneMoveToast({
    milestoneTitle: plan.milestone.title, oldDate: plan.oldDate, newDate: plan.newDate, movedCount: plan.movedTasks.length + moved.length,
    doneCount: plan.stayedDone.length, becamePastCount: plan.becamePastCount, repeatCount: stayedRepeats.length,
    singleRepeatUntil: stayedRepeats.length === 1 ? stayedRepeats[0].untilDate : null, unlinkedParentTitle: plan.unlinkedParentTitle,
  }) };
}

export type V14MilestoneDeletePlan<T extends V14TaskLike = V14TaskLike> = {
  milestone: T;
  milestoneHadDate: boolean;
  /** Direct followers whose base/due_base must be cleared (pinned at current date, or undated + 'no-base' check per §12). */
  directDependents: { task: T; pinnedDate: string | null; addNoBaseCheck: boolean }[];
  totalAffectedOpenCount: number;
};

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

export function buildSectionGroups<T extends V14TaskLike, R extends V14RepeatLike>(
  folderTasks: readonly T[],
  folderRepeats: readonly R[],
  occurrences: readonly V14OccurrenceLike[],
  today: string,
  sectionDefs?: readonly V14SectionDef[],
  repeatSections?: ReadonlyMap<string, string>,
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
    const sec = repeatSection(r, repeatSections);
    if (sec && !known.has(sec)) {
      known.add(sec);
      order.push({ key: sec, label: sec });
    }
  }

  const weekStart = startOfWeek(today);
  const weekEnd = addDays(weekStart, 6);

  const bundles: V14BundleGroup<T, R>[] = order.map(def => {
    const secTasks = live.filter(t => !isTaskMilestone(t) && readTaskSection(t.own_values) === def.key);
    // 일정 줄 2a: an 일정 is shown in its section but never counted in its progress (no 끝냄).
    const counted = secTasks.filter(t => !isEventRow(t));
    // 12/7 (Codex QA ④): shown by date, then saved order key, as 날짜별 보기 is (the order read changed on reload, and a line
    // written under a row is kept right under it by that key).
    const openTasks = byShownOrder(live, secTasks.filter(t => t.status === 'open'));
    const doneTasks = secTasks.filter(t => t.status === 'done');
    const secRepeats = liveRepeats
      .filter(r => repeatSection(r, repeatSections) === def.key)
      .map(r => ({
        repeat: r,
        ruleText: ruleLabel(r.rule),
        weekDone: weeklyDoneOf(r, occurrences, weekStart, weekEnd),
        weekTarget: weeklyTargetOf(r),
      }));

    const repeatOnly = counted.length === 0 && secRepeats.length > 0;
    let done: number;
    let total: number;
    let label: string;
    if (repeatOnly) {
      done = secRepeats.reduce((acc, r) => acc + r.weekDone, 0);
      total = secRepeats.reduce((acc, r) => acc + (r.weekTarget ?? 1), 0);
      label = `이번 주 ${done}/${total}`;
    } else {
      done = counted.filter(t => t.status === 'done').length;
      total = counted.filter(t => t.status === 'open' || t.status === 'done').length;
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

  const unbundledOpen = byShownOrder(live, live.filter(
    t => !isTaskMilestone(t) && t.status === 'open' && !readTaskSection(t.own_values),
  ));
  const unbundledRepeats = liveRepeats.filter(r => !repeatSection(r, repeatSections));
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

export function planSectionRemove<T extends V14TaskLike, R extends V14RepeatLike>(
  folderTasks: readonly T[],
  folderRepeats: readonly R[],
  occurrences: readonly V14OccurrenceLike[],
  sectionKey: string,
  flowItemIds?: ReadonlySet<string>,
  repeatSections?: ReadonlyMap<string, string>,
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

  // r4 rule 9 (Codex r3 P1-15): a series is in no 묶음 in the first release; 묶음 빼기 leaves it (and the repeat it shows).
  // r5c (Codex r5b browser P1 2): an ordinary repeat of the 묶음 is found by the 묶음 its import gives it.
  const repeatInSection = (r: R) => repeatSection(r, repeatSections) === sectionKey;
  const openFlowRepeats = liveRepeats.filter(r => !r.stopped_on && repeatInSection(r));
  const secRepeatIds = new Set(liveRepeats.filter(repeatInSection).map(r => r.id));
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

export function folderDateUnit(task: Pick<V14TaskLike, 'do_unit' | 'do_date'>, date: string | null) {
  if (!date) return 'none';
  return I3_WEEK_PICK && task.do_unit === 'week' && task.do_date === date ? 'week' : 'day';
}

export function buildFolderDateGroups<T extends V14TaskLike, R extends V14RepeatLike>(
  folderTasks: readonly T[],
  folderRepeats: readonly R[],
  occurrences: readonly V14OccurrenceLike[],
  today: string,
  sectionLabels?: ReadonlyMap<string, string>,
  repeatSections?: ReadonlyMap<string, string>,
): { pastFold: V14PastFoldSummary<T>; groups: V14FolderDateGroup<T, R>[] } {
  const live = folderTasks.filter(t => !t.deleted_at && !t.parent_id && !isTaskMilestone(t));
  const byId = new Map(folderTasks.filter(t => !t.deleted_at && !t.parent_id).map(t => [t.id, t]));
  // 12/7 (Codex folder-add-sim ⑧): within one day the saved order key decides, so a reload (another read order) shows the same list.
  const doneTasks = live
    .filter(t => t.status === 'done')
    .sort((a, b) => (a.done_on ?? a.do_date ?? '').localeCompare(b.done_on ?? b.do_date ?? '') || compareOrder(a, b));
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
    // 일정 줄 2a (Codex FIX 15): an 일정 is never 지난 날짜 (밀림). One running through today sits with today's; one that is
    // over goes under '지난 일정', apart from late work. Its pill shows its span (rowWhen).
    const ev = isEventRow(t), evEnd = ev ? eventEnd(t as unknown as Parameters<typeof eventEnd>[0]) ?? effDate : null;
    const groupDay = !ev && !res.linked && isTuDate(effDate) && folderDateUnit(t, effDate) === 'week'
      ? periodEnd('week', effDate) : effDate;
    const late = !ev && !!groupDay && isTuDate(groupDay) && groupDay < today && (!due || due < today);
    const b = readTaskBase(t.own_values);
    const bNode = b ? byId.get(b.id) : undefined;
    const gapLabel = res.linked && b && bNode ? formatGapLabel(bNode.title, b.gap) : null;
    const sec = readTaskSection(t.own_values);
    const sectionLabel = sec ? sectionLabels?.get(sec) ?? sec : null;
    const bucket = ev && effDate && isTuDate(effDate) && effDate < today
      ? (evEnd && evEnd >= today ? bucketForDate(today, false, false) : { key: '0-past-event', label: '지난 일정', late: false })
      : bucketForDate(groupDay, res.waiting, late);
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
    const sec = repeatSection(r, repeatSections);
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
  // 12/7 (Codex folder-add-sim ⑧): the same date (or 날짜 없음) is ordered by the saved order key, not by the order the rows were
  // read in (it changed on reload). Tasks still come before repeats of that date; repeats keep their order.
  for (const g of groups) {
    g.items.sort((a, b) => (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31')
      || (a.kind === 'task' ? (b.kind === 'task' ? compareOrder(a.task, b.task) : -1) : b.kind === 'task' ? 1 : 0));
  }

  return {
    pastFold: { count: doneTasks.length, subtitle, tasks: doneTasks },
    groups,
  };
}

/** A folder list's row as shown: its task and the date it is shown under (its link's date when it follows one). */
export type FolderShownRow = { task: TuTask; date: string | null };
export function folderShownRows(live: readonly TuTask[], rows: readonly TuTask[]): FolderShownRow[] {
  return rows.map(task => ({ task, date: shownDate(live, task) }));
}
function shownDate(live: readonly V14TaskLike[], t: V14TaskLike): string | null {
  const res = resolveLinkedDate(live, t.id);
  return res.linked ? res.date : t.do_date;
}
/** 날짜별 보기 within a date, 묶음별 보기 throughout (12/7): the shown date, then the saved order key (not the order read). */
function byShownOrder<T extends V14TaskLike>(live: readonly T[], rows: T[]): T[] {
  const date = new Map(rows.map(t => [t.id, shownDate(live, t) ?? '9999-12-31']));
  return rows.sort((a, b) => date.get(a.id)!.localeCompare(date.get(b.id)!) || compareOrder(a, b));
}

/** The rows shown right after `id` in its list under the same date, in shown order; null when no list shows it. */
export function folderShownAfter(lists: readonly (readonly FolderShownRow[])[], id: string): TuTask[] | null {
  for (const list of lists) {
    const at = list.findIndex(r => r.task.id === id);
    if (at < 0) continue;
    const out: TuTask[] = [];
    for (const r of list.slice(at + 1)) {
      if (r.date !== list[at].date) break;
      out.push(r.task);
    }
    return out;
  }
  return null;
}
/** A row no list shows as a row to write under (지난 일): the tasks of its own place after it, by order key. */
export function folderPeersAfter(row: TuTask, tasks: readonly TuTask[]): TuTask[] {
  return tasks.filter(t => !t.deleted_at && t.id !== row.id && t.parent_id === row.parent_id && t.folder_id === row.folder_id
    && t.do_unit === row.do_unit && t.do_date === row.do_date && compareOrder(t, row) > 0).sort(compareOrder);
}

/**
 * 폴더 화면 '아래에 할 일 추가' (12/7, Codex folder-add-sim ④·⑧, QA P1·③): the line opened under a folder row is the sibling
 * the today screen opens there (line/split-merge belowPlan: same folder, day or period and level, no time or 마감). Its order
 * key sits between the row and the rows shown right after it (`shownAfter`: same list and date, in shown order, a 주 task
 * among 일 ones too). No row's key is rewritten (keep): a row with the row's own key, or one leaving no room, is passed, and
 * the line opens after the last one passed (`after`), where it will be shown once saved. `before`: the rows still after it,
 * so a line made by Enter there keeps its key before them as well.
 */
export function folderBelowPlan(row: TuTask, shownAfter: readonly TuTask[], suffix: string):
  { after: string; seed: { id: string; place: TuPlace }; before: string[] } {
  const rest = shownAfter.filter(t => t.id !== row.id);
  const { draft } = belowPlan(row, rest, suffix, undefined, false, undefined, true);
  const cut = rest.findIndex(t => t.sort_key > draft.place.sort_key);
  const passed = cut < 0 ? rest.length : cut;
  return { after: passed ? rest[passed - 1].id : row.id, seed: { id: draft.id, place: draft.place }, before: rest.slice(passed).map(t => t.id) };
}

/** 묶음 안 행 아래에서 쓴 줄 (12/7, Codex QA ④): a new row carries no own_values, so its 묶음 follows as its own 'extra' change. */
export function folderSectionOps(rows: readonly TuTask[], section: string): TuOp[] {
  return rows.filter(t => !t.deleted_at && readSection(t.own_values) !== section).map(t => ({
    kind: 'task.set', group: 'extra', id: t.id, base: t.seq, at: Date.now(), opId: newOpId(),
    value: { own_values: buildOwnValuesPatch(t.own_values, { section }) },
  }));
}

export type PastDoneNoteStore = Pick<TuStore, 'getRecordNotes' | 'getDayRecords'> &
  Partial<Pick<TuStore, 'getSavedNote'>>;

/**
 * next14 #10: resolves the confirmed saved completion memo for a completed task on its exact `done_on` date.
 * Reuses `store.getSavedNote` (confirmed server rows + `noteFields` merge rules for independent notes, legacy
 * day-record notes, and deletion markers, ignoring held-only drafts and other-day progress notes).
 */
export function resolvePastTaskDoneNote(
  store: PastDoneNoteStore,
  task: Pick<TuTask, 'id' | 'done_on'>,
): string | null {
  const day = task.done_on;
  if (!day || !isTuDate(day)) return null;
  let text = '';
  if (typeof store.getSavedNote === 'function') {
    text = store.getSavedNote('task', task.id, day).text;
  } else {
    const note = noteAt(store.getRecordNotes(), 'task', task.id, day);
    const rec = store.getDayRecords(task.id).find(r => !r.deleted_at && r.day === day);
    text = noteFields(note, rec?.ext).note ?? '';
  }
  const trimmed = text.trim();
  return trimmed || null;
}


/** r4 rule 9 (Codex r3 P1-14): the links of a follower that point at the deleted 이정표 (a link to another one stays). */
export function linksTo(own: TuJson, milestoneId: string): { base?: null; due_base?: null } {
  return { ...(readTaskBase(own)?.id === milestoneId ? { base: null } : {}), ...(readTaskDueBase(own)?.id === milestoneId ? { due_base: null } : {}) };
}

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
