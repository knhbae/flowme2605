import { isTuDate } from '../compute/dates';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { compareOrder, keyBetween } from '../model/sort-key';
import type { TuTask } from '../model/types';
import { checkCommand } from './commands';
import { writeTitle } from './mobile-timetable-commands';
import { askMemo, type AskFields } from '../flow/ask';

/**
 * 부탁 링크 (ASK-LINK 2절 4): the ask stays in my own list as a task, and the link is sent from it (link.create's sourceId).
 * One new top-level task with no folder: the title, the 마감 as its due date, the memo. Empty when the title is blank.
 */
export function askTaskOps(tasks: readonly TuTask[], deviceId: string, f: Pick<AskFields, 'title' | 'due' | 'memo'>): { id: string; ops: TuOp[] } | null {
  const title = writeTitle(f.title);
  if (!title) return null;
  const due = f.due && isTuDate(f.due) ? f.due : null;
  const memo = askMemo(f.memo);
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

/**
 * 할 일 칸 붙여 넣기 (Codex 3차 FIX): the pasted words are already a task in the line; [부탁 초안으로] moves that same task
 * into the ask (its title, memo and 마감 become the draft's), so nothing is made twice and its place stays. Null when it is
 * gone or nothing changes.
 */
export function askIntoTaskOps(task: TuTask | null | undefined, f: Pick<AskFields, 'title' | 'due' | 'memo'>): TuOp[] | null {
  const title = writeTitle(f.title);
  if (!task || task.deleted_at || !title) return null;
  const due = f.due && isTuDate(f.due) ? f.due : null;
  const memo = askMemo(f.memo) || null;
  const head = () => ({ id: task.id, opId: newOpId(), at: Date.now(), base: task.seq });
  const ops: TuOp[] = [];
  if (task.title !== title) ops.push({ ...head(), kind: 'task.set', group: 'title', value: { title } });
  if ((task.memo ?? null) !== memo) ops.push({ ...head(), kind: 'task.set', group: 'memo', value: { memo } });
  if ((task.due_date ?? null) !== due) ops.push({ ...head(), kind: 'task.set', group: 'due', value: { due_date: due } });
  return ops.length ? checkCommand(ops) : [];
}
