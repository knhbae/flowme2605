// today2 D2 (12/4): pure grouping, counting, search-routing and toast copy for 폴더 탭 '날짜 없는 일'.
// Reuses compute/today-window buildTaskBlocks (read-only) so folder order and unfiled fallback match the rest of the app.
import { addDays, startOfWeek } from './dates';
import { eulReul, euroRo, slashDay } from './today-d4';
import { blockKey, buildTaskBlocks, emptyBlock } from './today-window';
import { monthOf, shiftMonth } from './workspace';
import { isOpenOngoing } from '../model/ongoing-read';
import type { TuFolder, TuTask, TuWhen } from '../model/types';

/** Rows shown per folder group before 'N개 더 보기'. */
export const UNDATED_GROUP_PREVIEW_LIMIT = 3;

/** Key used for the bottom '폴더 없음' group in expand state. */
export const UNDATED_UNFILED_KEY = '__unfiled__';

export type UndatedFolderGroup = {
  id: string;
  title: string;
  color: string | null;
  icon: string | null;
  tasks: TuTask[];
};

export type UndatedGroups = {
  total: number;
  groups: UndatedFolderGroup[];
  unfiled: TuTask[];
};

export type UndatedQuickKey = 'today' | 'this-week' | 'next-month';

/** Open top-level undated task that belongs in '날짜 없는 일' (excludes 하는 중, which lives in Today's 하는 중). */
export function isOpenUndatedRoot(task: Pick<TuTask, 'deleted_at' | 'parent_id' | 'status' | 'do_unit' | 'do_date' | 'ext'>): boolean {
  return task.deleted_at === null && task.parent_id === null && task.status === 'open'
    && task.do_unit === 'none' && task.do_date === null && !isOpenOngoing(task);
}

/**
 * Groups open top-level undated tasks by live folder (in folder sort order) plus '폴더 없음' at the bottom.
 * Built directly from compute/today-window buildTaskBlocks so deleted folders fall back to unfiled identically.
 */
export function buildUndatedGroups(tasks: readonly TuTask[], folders: readonly TuFolder[]): UndatedGroups {
  const blocks = buildTaskBlocks(tasks, folders);
  const none = blocks.get(blockKey('none', null)) ?? emptyBlock('none', null);
  const groups: UndatedFolderGroup[] = [];
  let total = 0;
  for (const group of none.folders) {
    const open = group.lines.filter(line => line.depth === 0 && isOpenUndatedRoot(line.task)).map(line => line.task);
    if (!open.length) continue;
    groups.push({
      id: group.folder.id,
      title: group.folder.title,
      color: group.folder.color,
      icon: group.folder.icon,
      tasks: open,
    });
    total += open.length;
  }
  const unfiled = none.unfiled.filter(line => line.depth === 0 && isOpenUndatedRoot(line.task)).map(line => line.task);
  total += unfiled.length;
  return { total, groups, unfiled };
}

/** Count of open top-level undated tasks (N in '날짜 없는 일 · N ›'; 0 hides the row). */
export function countOpenUndated(tasks: readonly TuTask[], folders: readonly TuFolder[]): number {
  return buildUndatedGroups(tasks, folders).total;
}

/** Resolves a task or subtask ID to its root task ID when that root lives in '날짜 없는 일'; otherwise null. */
export function undatedRootTaskId(tasks: readonly TuTask[], taskId: string): string | null {
  const byId = new Map(tasks.map(row => [row.id, row]));
  let cur = byId.get(taskId);
  const seen = new Set<string>();
  while (cur?.parent_id && !cur.deleted_at && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parent_id);
  }
  if (!cur || !isOpenUndatedRoot(cur)) return null;
  return cur.id;
}

/** Group key (folder id or UNDATED_UNFILED_KEY) that holds taskId, or null if absent. */
export function undatedGroupKeyForTask(data: UndatedGroups, taskId: string): string | null {
  for (const g of data.groups) {
    if (g.tasks.some(t => t.id === taskId)) return g.id;
  }
  if (data.unfiled.some(t => t.id === taskId)) return UNDATED_UNFILED_KEY;
  return null;
}

/** Destination TuWhen for the three quick chips in the '날짜 없는 일' row sheet: 오늘 · 이번 주 · 다음 달. */
export function undatedQuickWhen(key: UndatedQuickKey, today: string): TuWhen {
  if (key === 'today') return { do_unit: 'day', do_date: today, do_time: null };
  if (key === 'this-week') return { do_unit: 'week', do_date: startOfWeek(today), do_time: null };
  return { do_unit: 'month', do_date: monthOf(shiftMonth(today, 1)), do_time: null };
}

/** Short destination label for the move toast: 오늘 / 12/5 / 이번 주 / 다음 주 / 이번 달 / 다음 달 / 2027년. */
export function undatedMovePlace(when: Pick<TuWhen, 'do_unit' | 'do_date'>, today: string): string {
  if (when.do_unit === 'none' || !when.do_date) return '날짜 없음';
  if (when.do_unit === 'day') {
    if (when.do_date === today) return '오늘';
    return slashDay(when.do_date);
  }
  if (when.do_unit === 'week') {
    const thisWeek = startOfWeek(today);
    if (when.do_date === thisWeek) return '이번 주';
    if (when.do_date === addDays(thisWeek, 7)) return '다음 주';
    return slashDay(when.do_date) + ' 주';
  }
  if (when.do_unit === 'month') {
    const thisMonth = monthOf(today);
    if (when.do_date === thisMonth) return '이번 달';
    if (when.do_date === monthOf(shiftMonth(today, 1))) return '다음 달';
    return (when.do_date.slice(0, 4) === today.slice(0, 4) ? '' : when.do_date.slice(0, 4) + '년 ') + Number(when.do_date.slice(5, 7)) + '월';
  }
  return when.do_date.slice(0, 4) + '년';
}

/** "'○○'를 12/5로 옮겼어요" / "'○○'를 이번 주로 옮겼어요" with natural Korean particles. */
export function undatedMoveToast(title: string, when: Pick<TuWhen, 'do_unit' | 'do_date'>, today: string): string {
  const clean = title.trim() || '할 일';
  const place = undatedMovePlace(when, today);
  return `'${clean}'${eulReul(clean)} ${place}${euroRo(place)} 옮겼어요`;
}
