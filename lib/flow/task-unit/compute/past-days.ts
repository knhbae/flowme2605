// Pure rules for '지난 날' (today2 D6a) shared with CompletedSheet so [끝낸 것만] and '끝낸 기록' always agree.
import { completedGroups, finishedTasks, type FinishedItem } from './completed';
import { isEventRow } from '../model/event-read';
import { addDays, isTuDate } from './dates';
import { liveParentAndRoot } from './subtask-own';
import { PAST_PAGE_DAYS } from './today-v4';
import type { TuDayMemo, TuOccurrence, TuRepeat } from '../model/stage3';
import type { TuDayRecord, TuFolder, TuTask } from '../model/types';
import { repeatUnit, ruleLabel } from '../repeat/engine';

export type PastDaysMode = 'all' | 'done';
export type CompletedPeriod = 'all' | 'week' | 'month';

export type CompletedHistoryInput = {
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  period?: CompletedPeriod;
  folderId?: string | null;
  today: string;
};

/**
 * Every finished task and finished repeat occurrence in the workspace, matching what CompletedSheet shows.
 * Both CompletedSheet and PastDays [끝낸 것만] read through this function.
 */
export function completedHistoryItems(
  tasks: readonly TuTask[],
  repeats: readonly TuRepeat[],
  occurrences: readonly TuOccurrence[],
): FinishedItem[] {
  const items = finishedTasks(tasks);
  const byId = new Map(repeats.map(r => [r.id, r]));
  for (const occurrence of occurrences) {
    if (!occurrence.deleted_at && occurrence.status === 'done') {
      const repeat = byId.get(occurrence.repeat_id);
      items.push({
        title: occurrence.title_snapshot,
        doneDay: occurrence.done_on,
        repeatLabel: repeat ? ruleLabel(repeat.rule) : '반복',
        target: {
          kind: 'repeat',
          id: occurrence.repeat_id,
          day: occurrence.day,
          unit: repeat ? repeatUnit(repeat.rule) : 'day',
          folderId: repeat?.folder_id ?? null,
        },
      });
    }
  }
  return items;
}

/** Finished tasks + finished repeat occurrences grouped by completion day (descending, unknown date last). */
export function completedHistoryGroups({
  tasks,
  repeats,
  occurrences,
  period = 'all',
  folderId = null,
  today,
}: CompletedHistoryInput): [string | null, FinishedItem[]][] {
  const items = completedHistoryItems(tasks, repeats, occurrences);
  return completedGroups(items, period, folderId || null, today);
}

export type CompletedGroupPage = {
  groups: [string | null, FinishedItem[]][];
  /** The newest date the next page would start from ("M월 D일 이전 더 보기"), or null when only unknown-date rows remain. */
  more: string | null;
  hasMore: boolean;
};

/** Pages completed date groups the same way `pastPage` pages past days (newest first, `perPage` groups per page). */
export function pageCompletedGroups(
  groups: readonly [string | null, FinishedItem[]][],
  pages: number,
  perPage = PAST_PAGE_DAYS,
  reach?: string,
): CompletedGroupPage {
  const safePages = Math.max(1, pages);
  const reached = reach
    ? groups.filter(([day]) => day !== null && day >= reach).length + 1
    : 0;
  const limit = Math.max(safePages * perPage, reached ? reached + (safePages - 1) * perPage : 0);
  const shown = groups.slice(0, limit);
  const hasMore = groups.length > shown.length;
  const lastDay = shown.length ? shown[shown.length - 1][0] : null;
  const nextHiddenDay = hasMore ? groups[shown.length][0] : null;
  const more = hasMore && nextHiddenDay && lastDay && isTuDate(lastDay) ? addDays(lastDay, -1) : null;
  return { groups: shown, more, hasMore };
}

/** Counts done and undone items on a past day (tasks + repeat occurrences; skipped/detached are excluded from both). */
export function pastDayCounts(
  tasks: readonly (Pick<TuTask, 'status'> & Partial<Pick<TuTask, 'ext' | 'deleted_at'>>)[],
  repeats: readonly { row: { status: string } }[] = [],
): { done: number; undone: number } {
  let done = 0;
  let undone = 0;
  for (const task of tasks) {
    if (isEventRow(task)) continue; // 일정 줄 2a: shown on its day, never 한 일 / 못 한 일
    if (task.status === 'done') done++;
    else if (task.status === 'open') undone++;
  }
  for (const { row } of repeats) {
    if (row.status === 'done') done++;
    else if (row.status === 'open' || row.status === 'missed') undone++;
  }
  return { done, undone };
}

/** Day header summary in 지난 날: "끝냄 N · 못 한 일 M", "끝냄 N", "못 한 일 M", or "". */
export function pastDaySummary(done: number, undone: number): string {
  const parts: string[] = [];
  if (done > 0) parts.push('끝냄 ' + done);
  if (undone > 0) parts.push('못 한 일 ' + undone);
  return parts.join(' · ');
}

/** The "밀린 일 N개 처리하기 ›" row sits at the top of [모두] and hides in [끝낸 것만]. */
export function showPastOverdueRow(mode: PastDaysMode, overdue: number): boolean {
  return mode === 'all' && overdue > 0;
}

/** Filters past tasks by folder when a folder chip is active; null keeps every folder (resolves root folder for subtasks). */
export function filterPastTasksByFolder<T extends Pick<TuTask, 'folder_id'>>(
  tasks: readonly T[],
  folderId: string | null,
): readonly T[] {
  if (!folderId) return tasks;
  const hasTree = tasks.length > 0 && 'id' in tasks[0] && 'parent_id' in tasks[0] && 'deleted_at' in tasks[0];
  if (!hasTree) return tasks.filter(task => task.folder_id === folderId);
  type TreeRow = T & Pick<TuTask, 'id' | 'parent_id' | 'deleted_at'>;
  const byId = new Map((tasks as readonly TreeRow[]).map(t => [t.id, t]));
  return (tasks as readonly TreeRow[]).filter(task => {
    if (!task.parent_id) return task.folder_id === folderId;
    const anc = liveParentAndRoot(byId, task);
    return anc ? (anc.root.folder_id ?? task.folder_id) === folderId : task.folder_id === folderId;
  });
}

/** Filters past repeat occurrences by folder; empty days are omitted so they do not add blank trace days. */
export function filterPastRepeatsByFolder<T extends { row: { repeat: { folder_id: string | null } } }>(
  repeatDays: ReadonlyMap<string, T[]> | undefined,
  folderId: string | null,
): ReadonlyMap<string, T[]> | undefined {
  if (!repeatDays || !folderId) return repeatDays;
  const next = new Map<string, T[]>();
  for (const [day, list] of repeatDays) {
    const matched = list.filter(entry => entry.row.repeat.folder_id === folderId);
    if (matched.length) next.set(day, matched);
  }
  return next;
}

/** Filters day memos by folder when a folder chip is active. */
export function filterPastMemosByFolder(
  memos: ReadonlyMap<string | null, readonly TuDayMemo[]>,
  folderId: string | null,
): ReadonlyMap<string | null, readonly TuDayMemo[]> {
  if (!folderId) return memos;
  const next = new Map<string | null, readonly TuDayMemo[]>();
  for (const [day, list] of memos) {
    const matched = list.filter(memo => memo.folder_id === folderId);
    if (matched.length) next.set(day, matched);
  }
  return next;
}

/** Filters moved/late day-record traces by their task's folder when a folder chip is active. */
export function filterPastHistoryByFolder<T extends { record: Pick<TuDayRecord, 'task_id' | 'deleted_at'> }>(
  history: ReadonlyMap<string, T[]>,
  tasks: readonly Pick<TuTask, 'id' | 'folder_id'>[],
  folderId: string | null,
): ReadonlyMap<string, T[]> {
  if (!folderId) return history;
  const folderOfTask = new Map(tasks.map(task => [task.id, task.folder_id]));
  const next = new Map<string, T[]>();
  for (const [day, entries] of history) {
    const matched = entries.filter(entry => folderOfTask.get(entry.record.task_id) === folderId);
    if (matched.length) next.set(day, matched);
  }
  return next;
}

/** Folders offered in the folder filter (live folders plus any deleted folder still referenced by completed items). */
export function pastFilterFolders<F extends Pick<TuFolder, 'id' | 'deleted_at'>>(
  folders: readonly F[],
  completed: readonly [string | null, readonly FinishedItem[]][],
): F[] {
  return folders.filter(
    folder => !folder.deleted_at || completed.some(([, list]) => list.some(item => item.target.folderId === folder.id)),
  );
}

export type PastRepeatEntryLike = {
  row: { repeat: Pick<TuRepeat, 'id' | 'title'>; day: string; status: string };
  late: boolean;
};

export type PastPauseRun<T extends PastRepeatEntryLike = PastRepeatEntryLike> = {
  key: string;
  repeatId: string;
  title: string;
  from: string;
  to: string;
  count: number;
  /** e.g. '쉬는 기간 4번 건너뜀 · 12/24~1/3' */
  label: string;
  items: T[];
};

const shortMd = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8));

/**
 * 쉬는 기간 지난 날 한 줄 접기 (S1): folds contiguous skipped runs (>= 2 occurrences of the same repeat) into one
 * summary row anchored on the most recent day of the run ('쉬는 기간 N번 건너뜀 · 12/24~1/3').
 * Single-day skips stay untouched as ordinary rows.
 */
export function foldPausedPastRepeats<T extends PastRepeatEntryLike>(
  repeatDays: ReadonlyMap<string, T[]> | undefined,
): {
  visibleDays: Map<string, T[]>;
  runsByDay: Map<string, PastPauseRun<T>[]>;
  foldedKeys: Set<string>;
} {
  const visibleDays = new Map<string, T[]>();
  const runsByDay = new Map<string, PastPauseRun<T>[]>();
  const foldedKeys = new Set<string>();
  if (!repeatDays || repeatDays.size === 0) return { visibleDays, runsByDay, foldedKeys };

  const byRepeat = new Map<string, T[]>();
  for (const list of repeatDays.values()) {
    for (const item of list) {
      const arr = byRepeat.get(item.row.repeat.id) ?? [];
      arr.push(item);
      byRepeat.set(item.row.repeat.id, arr);
    }
  }

  for (const [repeatId, items] of byRepeat) {
    items.sort((a, b) => a.row.day.localeCompare(b.row.day));
    let i = 0;
    while (i < items.length) {
      if (items[i].row.status !== 'skipped') { i++; continue; }
      let j = i;
      while (j < items.length && items[j].row.status === 'skipped') j++;
      if (j - i >= 2) {
        const runItems = items.slice(i, j);
        const from = runItems[0].row.day;
        const to = runItems[runItems.length - 1].row.day;
        const count = runItems.length;
        const title = runItems[0].row.repeat.title;
        const run: PastPauseRun<T> = {
          key: repeatId + '|' + from + '~' + to,
          repeatId,
          title,
          from,
          to,
          count,
          label: `쉬는 기간 ${count}번 건너뜀 · ${shortMd(from)}~${shortMd(to)}`,
          items: runItems,
        };
        const atDay = runsByDay.get(to) ?? [];
        atDay.push(run);
        runsByDay.set(to, atDay);
        for (const it of runItems) foldedKeys.add(repeatId + '|' + it.row.day);
      }
      i = j;
    }
  }

  for (const [day, list] of repeatDays) {
    const kept = list.filter(it => !foldedKeys.has(it.row.repeat.id + '|' + it.row.day));
    if (kept.length) visibleDays.set(day, kept);
  }
  return { visibleDays, runsByDay, foldedKeys };
}
