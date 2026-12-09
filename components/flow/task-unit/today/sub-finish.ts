// 다음 묶음 C① · C④ (next-batch-v2.1): a 하위 할 일 ends with the same 끝내기 막대 as any task (its feel and line are kept under
// its own id and gathered in the record window of the task above). When it was the last open one, the bar — or, with the bar
// off, the notice — asks "하위를 모두 끝냈어요. X도 끝낼까요? [끝내기]"; the task above never ends by itself (rule A).
// Small and free of the record chunk: the line (TuLine, first load) uses it. The 끝내기 of the later screens (subFinish,
// finishSub, fix1 P1-6) is in sub-finish-entry.ts.
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { allSubsDoneText, lastSubParent, PARENT_FINISH_LABEL } from '../../../../lib/flow/task-unit/actions/parent-done';
import { noCheckStored } from '../../../../lib/flow/task-unit/model/event-read';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack, type Snack } from './preview-context';

type Store = Pick<TuStore, 'getTask' | 'getTasks' | 'readOnly' | 'setDone' | 'getDayRecords'>;

/** `base` for a check, or — when `id` was the last open 하위 할 일 of an open task — the question with [끝내기]. */
export function subDoneSnack(store: Store, id: string, done: boolean, base: Snack): Snack {
  if (!done) return base;
  const parent = lastSubParent(store.getTasks(), id);
  if (!parent) return base;
  return { ...base, text: allSubsDoneText(parent.title), action: { label: PARENT_FINISH_LABEL, run: () => { void finishParent(store as TuStore, parent.id); } } };
}

/**
 * [끝내기] for the task above: ended like its own circle (a goal fills and ends through the record ring, anything else is a
 * check), then the plain done notice with `finish`, so its own 끝내기 막대 takes the place of the 하위 one.
 */
export async function finishParent(store: TuStore, parentId: string, today = localToday(), notify: (s: Snack) => void = snack): Promise<void> {
  const t = store.getTask(parentId);
  // Codex FIX 9: checked again right before it runs (the row may have become an 일정 since the notice showed).
  if (!t || t.deleted_at || store.readOnly || t.status !== 'open' || noCheckStored(t)) return;
  try {
    if ((t.own_values as { goal?: unknown } | null)?.goal) await (await import('./record/RecordSlots')).ringTask(store, t.id);
    else await store.setDone(t.id, true, today);
    notify({ text: '끝냈어요', sub: '“' + (t.title.trim() || '할 일') + '”', undo: 'last', redoDone: t.id, finish: { taskId: t.id, day: today } });
  } catch { notify({ text: '저장하지 못했어요. 다시 시도해 주세요.' }); }
}
