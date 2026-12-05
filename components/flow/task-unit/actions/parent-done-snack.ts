// 12/4 rule A (mockup subtask-rule-a-v2 s5): the done notice of a task that still has open 하위 할 일 — no question first; the
// notice says how many are left and offers [같이 끝내기] beside 되돌리기. The 미니바 (finish) does not take its place then.
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { doneText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { chosenDoneText, chosenOpenSubs, openSubIds, parentDoneText, SUBS_DONE_LABEL, subsDoneOps, subsDoneText } from '../../../../lib/flow/task-unit/actions/parent-done';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack, type Snack } from '../today/preview-context';

type Store = Pick<TuStore, 'getTask' | 'getTasks' | 'getFolders' | 'deviceId' | 'commitOps' | 'readOnly'>;

export const SWIPE_DONE_TEXT = '끝냈습니다.';
export const SWIPE_DONE_DURATION_MS = 6000;

/**
 * next14 #12: plain single-task swipe-to-done on phone when reward is enabled routes through D4Snackbar with the
 * original command's firstOpId, 6s stay, send-watch/undo, and quiet finish so the first folder footprint attaches
 * once on the second line without opening FinishBar or picking up unrelated 같이 옮기기 offers.
 */
export function plainSwipeDoneSnack(target: { firstOpId: string }): Snack {
  return { text: SWIPE_DONE_TEXT, undo: target, duration: SWIPE_DONE_DURATION_MS, finish: { quiet: true } };
}

/**
 * Resolves the D4Snackbar notice for a swipe-to-done command, or null to keep the classic TaskActionToast path.
 * - Parent with open subtasks (preview): parentDoneSnack with [같이 끝내기].
 * - Plain single task on phone with reward enabled (preview): plainSwipeDoneSnack.
 * - Non-preview, wide screens (no open subtasks), or reward off (no open subtasks): null.
 */
export function swipeDoneSnack(
  store: Store,
  id: string,
  title: string,
  target: { firstOpId: string },
  options: { preview: boolean; phone: boolean; reward: boolean },
  notify: (s: Snack) => void = snack,
): Snack | null {
  if (!options.preview) return null;
  if (openSubIds(store.getTasks(), id).length > 0) {
    return parentDoneSnack(store, id, title, true, { text: doneText(title.trim() || '할 일', true), undo: target }, notify);
  }
  if (options.phone && options.reward) return plainSwipeDoneSnack(target);
  return null;
}

/** `base` as it is, unless `id` was just ended and has open 하위 할 일. */
export function parentDoneSnack(store: Store, id: string, title: string, done: boolean, base: Snack, notify: (s: Snack) => void = snack): Snack {
  if (!done) return base;
  const open = openSubIds(store.getTasks(), id);
  if (!open.length) return base;
  const rest: Snack = { ...base };
  delete rest.finish;
  return { ...rest, text: parentDoneText(title, open.length),
    action: { label: SUBS_DONE_LABEL, run: () => { void finishSubs(store, open, notify); } } };
}

/**
 * 12/4 rule A: the [고르기] bar's 끝냄 (`ops`, one command) — when tasks it ended still have open 하위 할 일 that were not
 * chosen, one notice for all of them with [같이 끝내기] beside 되돌리기; otherwise `base`.
 */
export function chosenDoneSnack(store: Store, chosen: readonly string[], ops: readonly TuOp[], base: Snack, notify: (s: Snack) => void = snack): Snack {
  const ended = ops.flatMap(op => op.kind === 'task.set' && op.group === 'done' ? [op.id] : []);
  const open = chosenOpenSubs(store.getTasks(), ended, chosen);
  if (!open.length) return base;
  return { ...base, text: chosenDoneText(ended.map(id => store.getTask(id)?.title ?? ''), open.length),
    action: { label: SUBS_DONE_LABEL, run: () => { void finishSubs(store, open, notify); } } };
}
/** [같이 끝내기]: one command, its own 되돌리기 reopens only those. */
export async function finishSubs(store: Store, ids: readonly string[], notify: (s: Snack) => void = snack): Promise<void> {
  if (store.readOnly) return;
  let ops;
  try { ops = subsDoneOps(store, ids, localToday()); } catch { notify({ text: '저장하지 못했어요. 다시 해 주세요.' }); return; }
  if (!ops.length) return;
  try {
    await store.commitOps(ops);
    notify({ text: subsDoneText(ops.length), undo: { firstOpId: ops[0].opId } });
  } catch { notify({ text: '저장하지 못했어요. 다시 해 주세요.' }); }
}
