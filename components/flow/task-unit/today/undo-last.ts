import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack } from './preview-context';

/** Menus and Ctrl+Z must watch the same guarded undo through its last receipt. */
export async function undoLast(store: TuStore, reportOrdinary = false) {
  const last = store.peekUndo?.();
  if (store.peekUndo && !last) {
    if (reportOrdinary) snack({text: '되돌릴 변경이 없어요'});
    return;
  }
  if (last?.guardedDate && last.firstOpId) {
    const rows = last.ids.flatMap(id => store.getTask(id) ?? []);
    const {firstOpId} = last;
    return import('../i3-command').then(m => m.undoDates(store, firstOpId, {rows}),
      () => snack({text: '되돌리지 못했어요'}));
  }
  try {
    await store.undo();
    if (reportOrdinary) snack({text: '되돌렸어요', pending: '되돌리는 중이에요', ...(last ? {track: last.ids} : {})});
  } catch {
    if (reportOrdinary) snack({text: '되돌리지 못했어요'});
  }
}
