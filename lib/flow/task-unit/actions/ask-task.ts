import { isTuDate } from '../compute/dates';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { compareOrder, keyBetween } from '../model/sort-key';
import type { TuTask } from '../model/types';
import { checkCommand } from './commands';
import { writeTitle } from './mobile-timetable-commands';
import { ASK_MEMO_MAX, type AskFields } from '../flow/ask';

/**
 * 부탁 링크 (ASK-LINK 2절 4): the ask stays in my own list as a task, and the link is sent from it (link.create's sourceId).
 * One new top-level task with no folder: the title, the 마감 as its due date, the memo. Empty when the title is blank.
 */
export function askTaskOps(tasks: readonly TuTask[], deviceId: string, f: Pick<AskFields, 'title' | 'due' | 'memo'>): { id: string; ops: TuOp[] } | null {
  const title = writeTitle(f.title);
  if (!title) return null;
  const due = f.due && isTuDate(f.due) ? f.due : null;
  const memo = f.memo.replace(/\s+/g, ' ').trim().slice(0, ASK_MEMO_MAX);
  const peers = tasks.filter(t => !t.deleted_at && !t.parent_id && t.folder_id === null && t.do_unit === 'none').sort(compareOrder);
  const sort_key = keyBetween(peers.at(-1)?.sort_key ?? null, null, deviceId.slice(-2));
  if (!sort_key) throw new RangeError('그 자리에 줄을 더 넣을 수 없습니다.');
  const id = newTaskId();
  return {
    id,
    ops: checkCommand([{ kind: 'task.put', id, opId: newOpId(), at: Date.now(),
      row: { title, memo: memo || null, folder_id: null, parent_id: null, do_unit: 'none', do_date: null, do_time: null, due_date: due, sort_key } }]),
  };
}
