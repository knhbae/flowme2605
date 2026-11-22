// today-v4 preview (v11 priority 1): cleaning up 밀린 일 in bulk. Pure rules; the panel builds the ops with the
// existing per-item paths (overdueMoveOps, detachOps, task.set/occ.put skipped) and commits one command.
import { addDays } from './dates';
import type { OverdueItem } from './overdue';
import type { TuWhen } from '../model/types';
import type { TuOp } from '../model/ops';

export type OverdueGroupKey = 'yesterday' | 'week' | 'older';
export const OVERDUE_GROUPS: readonly { key: OverdueGroupKey; label: string }[] = [
  { key: 'yesterday', label: '어제' }, { key: 'week', label: '이번 주' }, { key: 'older', label: '그 전' },
];
/** 어제 (1 day late), 이번 주 (2~7 days), 그 전 (8 days or more). */
export function overdueGroupKey(item: Pick<OverdueItem, 'age'>): OverdueGroupKey {
  return item.age <= 1 ? 'yesterday' : item.age <= 7 ? 'week' : 'older';
}
/** Non-empty groups in order, each keeping the list's own order. */
export function groupOverdue<T extends Pick<OverdueItem, 'age'>>(items: readonly T[]) {
  return OVERDUE_GROUPS.map(g => ({ ...g, items: items.filter(i => overdueGroupKey(i) === g.key) })).filter(g => g.items.length > 0);
}
/** A group of more than 10 hides 모두 오늘로 until it is opened, so dozens of tasks are not dropped on today by mistake. */
export const BULK_TODAY_LIMIT = 10;
export function showAllToToday(count: number, expanded: boolean) { return count <= BULK_TODAY_LIMIT || expanded; }
/** 안 하기 on this many items or more asks once. */
export const SKIP_CONFIRM_AT = 10;
export function needsSkipConfirm(count: number) { return count >= SKIP_CONFIRM_AT; }
export type BulkAction = 'today' | 'tomorrow' | 'undated' | 'skip';
export function bulkWhen(action: Exclude<BulkAction, 'skip'>, today: string): TuWhen {
  return action === 'undated' ? { do_unit: 'none', do_date: null, do_time: null } : { do_unit: 'day', do_date: action === 'today' ? today : addDays(today, 1), do_time: null };
}
export function bulkMessage(action: BulkAction, count: number, group?: string) {
  const what = (group ? group + ' ' : '') + count + '개를 ';
  return what + (action === 'today' ? '오늘로 옮겼습니다.' : action === 'tomorrow' ? '내일로 옮겼습니다.' : action === 'undated' ? '날짜 없이 두었습니다.' : '안 하기로 했습니다.');
}
/** One item per task or repeat (a repeat counts once: its latest missed occurrence), in the given order. */
export function uniqueItems<T extends Pick<OverdueItem, 'id' | 'kind'>>(items: readonly T[]) {
  const seen = new Set<string>();
  return items.filter(i => { const k = i.kind + ':' + i.id; if (seen.has(k)) return false; seen.add(k); return true; });
}
/** All items' ops in one list, to be committed as one command (one undo restores every item). */
export function bulkOps<T extends Pick<OverdueItem, 'id' | 'kind'>>(items: readonly T[], build: (item: T) => TuOp[]): TuOp[] {
  return uniqueItems(items).flatMap(build);
}
