// 12/4 rule A (mockup subtask-rule-a-v2 s5, s11): what a task with 하위 할 일 says when it is ended or deleted. Ending it never
// asks first: the task ends, and the notice offers [같이 끝내기] for the 하위 할 일 still open — one command, so its own
// 되돌리기 reopens just those. Deleting it takes its 하위 할 일 along (model/conflict task.delete), and the notice names them.
import { compareOrder } from '../model/sort-key';
import { isEventStored, noCheckStored } from '../model/event-read';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { doneText, gwaWa } from '../compute/today-d4';
import { batchTasks } from './commands';

type Data = Parameters<typeof batchTasks>[0];

/**
 * The 하위 할 일 right under `parentId` still to do: not done, not skipped (안 하기), not deleted; in their order. An 일정 is
 * never one (no 끝냄; 일정 줄 rules ③ ④): not counted in '안 끝낸 하위 N개', never ended by [같이 끝내기], and it does not hold
 * back '하위를 모두 끝냈어요'. Read from the stored marker, whatever the screen flag says.
 */
export function openSubIds(tasks: readonly TuTask[], parentId: string): string[] {
  return tasks.filter(t => t.parent_id === parentId && !t.deleted_at && t.status === 'open' && !isEventStored(t)).sort(compareOrder).map(t => t.id);
}
/** Every live row under `id` (any depth): what a delete of `id` takes along. */
export function liveSubCount(tasks: readonly TuTask[], id: string): number {
  const under = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tasks) if (!t.deleted_at && t.parent_id && under.has(t.parent_id) && !under.has(t.id)) { under.add(t.id); grew = true; }
  }
  return under.size - 1;
}
/** "“이사 준비”를 끝냈어요 · 안 끝낸 하위 2개가 남았어요". */
export function parentDoneText(title: string, open: number): string {
  return doneText(title.trim() || '할 일', true) + ' · 안 끝낸 하위 ' + open + '개가 남았어요';
}
export const SUBS_DONE_LABEL = '같이 끝내기';
/** "하위 2개도 끝냈어요". */
export function subsDoneText(n: number): string {
  return '하위 ' + n + '개도 끝냈어요';
}
/** [같이 끝내기]: the ones among `ids` still open, ended in one command (an 이정표 has no 끝냄 and is left out). */
export function subsDoneOps(data: Data, ids: readonly string[], today: string): TuOp[] {
  const open = ids.filter(id => { const r = data.getTask(id); return !!r && !r.deleted_at && r.status === 'open'; });
  return open.length ? batchTasks(data, open, 'done', today) : [];
}
/**
 * 12/4 rule A: the [고르기] bar's 끝냄 ended `ended` at once (`chosen` = every chosen line): the 하위 할 일 still open under
 * them, in order, leaving out the ones that were chosen themselves.
 */
export function chosenOpenSubs(tasks: readonly TuTask[], ended: readonly string[], chosen: readonly string[]): string[] {
  const picked = new Set(chosen), out: string[] = [];
  for (const id of new Set(ended)) for (const sub of openSubIds(tasks, id)) if (!picked.has(sub) && !out.includes(sub)) out.push(sub);
  return out;
}
/** One line for the bar's 끝냄 that left 하위 할 일 open: one task is named; more say "할 일 3개를 끝냈어요 · 안 끝낸 하위 4개가 남았어요". */
export function chosenDoneText(titles: readonly string[], open: number): string {
  if (titles.length === 1) return parentDoneText(titles[0], open);
  return '할 일 ' + titles.length + '개를 끝냈어요 · 안 끝낸 하위 ' + open + '개가 남았어요';
}
/**
 * 다음 묶음 C④: the task above `subId` when `subId` is done and was the last open 하위 할 일 of a task still open — the bar
 * (or the notice) then offers to end that task too. It never ends by itself (rule A). Null otherwise.
 */
export function lastSubParent(tasks: readonly TuTask[], subId: string): TuTask | null {
  const sub = tasks.find(t => t.id === subId);
  const parent = sub?.parent_id ? tasks.find(t => t.id === sub.parent_id && !t.deleted_at) : undefined;
  // 일정 줄 2a (Codex FIX 9): an 일정 (or 이정표) above has no 끝냄, so it is never offered: the save path refuses it.
  if (!sub || sub.deleted_at || sub.status !== 'done' || !parent || parent.status !== 'open' || noCheckStored(parent)) return null;
  return openSubIds(tasks, parent.id).length ? null : parent;
}
/** "하위를 모두 끝냈어요. 발표 자료 만들기도 끝낼까요?" */
export function allSubsDoneText(title: string): string {
  return '하위를 모두 끝냈어요. ' + (title.trim() || '위 할 일') + '도 끝낼까요?';
}
export const PARENT_FINISH_LABEL = '끝내기';
/** "이사 준비와 하위 3개를 휴지통으로 옮겼어요" (next-batch E⑤); null when the task has no 하위 할 일 (the plain notice stays). */
export function deleteWithSubsText(title: string, subs: number): string | null {
  if (subs <= 0) return null;
  const t = title.trim() || '제목 없음';
  return t + gwaWa(t) + ' 하위 ' + subs + '개를 휴지통으로 옮겼어요';
}
