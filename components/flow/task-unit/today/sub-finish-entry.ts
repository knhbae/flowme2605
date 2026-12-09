// fix1 P1-6: the one 하위 할 일 끝내기 of the screens that load later (하는 중 펼침, PC 시간표 블록, 폰 시간표 시트, 폰 날짜
// 목록, 자세히). Apart from sub-finish.ts (subDoneSnack, finishParent), which the line loads on the first screen (fix1 G-02).
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { checkless, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { doneText } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

import { finishFreedText } from '../../../../lib/flow/task-unit/model/time-blocks';
import { snack, type Snack } from './preview-context';
import { subDoneSnack } from './sub-finish';

type Store = Pick<TuStore, 'getTask' | 'getTasks' | 'readOnly' | 'setDone' | 'getDayRecords'>;

/** A 하위 할 일's 끝내기 command (record-model taskFinishOps): a check, or its goal filled and ended. */
export type SubFinishCommand = { ops: readonly TuOp[]; notice: string | null; check: boolean };
/**
 * fix1 P1-6, the one 하위 할 일 끝내기 every entry goes through (하는 중 펼침, PC 시간표 블록, 폰 시간표 시트, 폰 날짜 목록, 자세히):
 * the command as its own circle sends, then the notice with the 끝내기 막대 (finish: its feel and line, naming the task
 * above) and, when it was the last open one, '하위를 모두 끝냈어요. X도 끝낼까요? [끝내기]' (subDoneSnack). The time still
 * ahead it empties stays in the notice (finishFreedText, the store's rule; read before the command goes). Null when there
 * is nothing to end (gone, done, an 이정표, not a 하위 할 일).
 */
export function subFinish(store: Store & Pick<TuStore, 'getTimeBlocks'>, id: string, command: SubFinishCommand, today: string, nowMs = Date.now()):
  { ops: readonly TuOp[]; snack: () => Snack } | null {
  const t = store.getTask(id);
  if (!t || t.deleted_at || !t.parent_id || t.status !== 'open' || checkless(t) || !command.ops.length) return null;
  const freed = finishFreedText(command.ops, store, nowMs), title = t.title.trim() || '할 일';
  return { ops: command.ops, snack: () => {
    const done = store.getTask(id)?.status === 'done';
    return subDoneSnack(store, id, done, { text: command.notice ?? doneText(title, true), ...(done && freed ? { sub: freed } : {}),
      undo: { firstOpId: command.ops[0].opId }, ...(done ? { finish: { taskId: id, day: today } } : {}), ...(done && command.check ? { redoDone: id } : {}) });
  } };
}
/** subFinish, committed: the entries without a command of their own call this (the record model loads with it). */
export async function finishSub(store: TuStore, id: string, today = localToday(), nowMs = Date.now(), notify: (s: Snack) => void = snack): Promise<boolean> {
  const t = store.getTask(id);
  if (!t || store.readOnly || t.status !== 'open' || !t.parent_id) return false;
  const { taskFinishOps } = await import('./record/record-model');
  const now = store.getTask(id);
  const plan = now && subFinish(store, id, taskFinishOps(now, store.getDayRecords(id), today), today, nowMs);
  if (!plan) return false;
  await store.commitOps(plan.ops);
  notify(plan.snack());
  return true;
}
