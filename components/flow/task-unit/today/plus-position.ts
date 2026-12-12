import { placedTodayIds } from '../../../../lib/flow/task-unit/compute/today-window';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { newTaskPlace } from '../../../../lib/flow/task-unit/actions/placement';
import { belowPlan, insertionKeys } from '../line/split-merge';

export type DropPosition = {
  day: string;
  folderId: string | null;
  parentId: string | null;
  at: 'first' | 'last' | 'before' | 'after';
  rowId?: string;
};

// Resolve again at submit. Never fall back to today, a different group or the end of
// the list if a remote change removed the row that the user actually pointed at.
type ListStore = Pick<TuStore, 'getTask' | 'getTasks' | 'getFolders' | 'getTimeBlocks' | 'deviceId' | 'readOnly'>;
export function resolveDrop(store: ListStore, dest: DropPosition) {
  const { day, folderId, parentId, at, rowId } = dest;
  if (store.readOnly || !/^\d{4}-\d\d-\d\d$/.test(day)) return null;
  if (folderId && !store.getFolders().some(f => f.id === folderId && !f.deleted_at)) return null;
  const tasks = store.getTasks();
  const placed = placedTodayIds(tasks, store.getTimeBlocks?.() ?? [], day);
  // As in buildTaskBlocks, a deadline-only row or period task can appear on this day.
  // Only a parent actually scheduled here can lend its day to a new child.
  const parent = parentId ? store.getTask(parentId) : null;
  if (parentId && (!parent || parent.deleted_at || parent.parent_id || parent.folder_id !== folderId ||
      parent.do_unit !== 'day' || parent.do_date !== day)) return null;
  const rows = tasks.filter(row => parentId
    ? !row.deleted_at && row.parent_id === parentId
    : !row.deleted_at && !row.parent_id && row.folder_id === folderId &&
      (row.do_unit === 'day' && row.do_date === day || placed.has(row.id) ||
        row.do_unit === 'none' && row.status === 'open' && row.due_date === day)).sort(compareOrder);
  let index = 0;
  if (at === 'last') index = rows.length;
  if (at === 'before' || at === 'after') {
    index = rows.findIndex(row => row.id === rowId);
    if (index < 0) return null;
    if (at === 'after') index++;
  }
  return { rows, index };
}

export function planDrop(store: ListStore, dest: DropPosition) {
  const resolved = resolveDrop(store, dest);
  if (!resolved) return null;
  const {day, folderId, parentId} = dest;
  const {rows, index} = resolved;
  const suffix = store.deviceId.slice(-2);
  // Like ⋯ → 아래에 할 일 추가, make one draft and include any necessary
  // equal-key repairs in the same local transaction as the new title.
  if (index > 0) return belowPlan(rows[index - 1], rows.slice(index), suffix, day);
  const {keys, reorder} = insertionKeys(1, null, rows, suffix);
  const place = newTaskPlace({do_unit:'day', do_date:day, folder_id:folderId, parent_id:parentId, sort_key:keys[0]});
  return {ops:reorder, draft:{id:newTaskId(), place}};
}

type Anchor = { id: string; ready: number; x: number; last: number; peak: number | null };
export function moveIndent(anchor: Anchor | null, rootId: string | null, x: number, now: number): Anchor | null {
  if (!rootId) return null;
  if (anchor?.id !== rootId) return {id:rootId, ready:now + 100, x, last:x, peak:null};
  if (anchor.peak !== null) {
    const peak = Math.max(x, anchor.peak);
    if (peak - x >= 24) return {...anchor, x, last:x, peak:null};
    return {...anchor, last:x, peak};
  }
  const indent = now >= anchor.ready && x > anchor.last && x - anchor.x >= 24;
  return {...anchor, last:x, peak:indent ? x : null};
}
