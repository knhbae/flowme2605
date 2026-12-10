// 끝이 있는 폴더 v1.2 따라가기 (A′) for TaskActions deliver: one task given a new day by picking it (the 언제 창, 달력,
// 옮기기 — not a drag) in a folder holding a 기준 날 is set to the nearest 기준 날 on or after that day, in the same command;
// a 기준 날 moved says how many tasks set to it followed (the store's link rule moves them). TaskActions loads this only while
// baseFollow() is on (next20: off in the app, so this and compute/base-snap are never on the first load — G-02).
import type { Destination, TransferMode } from '../../../../lib/flow/task-unit/actions/commands';
import { movePlan } from '../../../../lib/flow/task-unit/compute/base-snap';
import { isBaseDay } from '../../../../lib/flow/task-unit/model/event-read';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

/** words: the notice's words for the move; add: puts the snapped task's link after its move in the command. */
export type FollowSnap = { words: string; add?: (ops: TuOp[]) => void };

export function followSnap(store: TuStore, t: { ids: readonly string[]; mode: TransferMode; direct: boolean }, d: Destination): FollowSnap | null {
  const row = t.ids.length === 1 ? store.getTask(t.ids[0]) : undefined, day = d.when?.do_unit === 'day' ? d.when.do_date : null;
  // Codex a5fab5b5 FIX 2: only a new day snaps. A pick on the day it already has (a time, the same day again) leaves the
  // link as it is: a task set by [날짜 고정] stays 고정, one that follows keeps following (its gap still counts).
  const sameDay = !!row && row.do_unit === 'day' && row.do_date === day;
  const folder = row?.folder_id ?? null;
  if (!row || !day || sameDay || t.mode !== 'move' || t.direct || d.parentId || d.rowId || (d.folderId !== undefined && d.folderId !== folder)
    || !folder || !store.getTasks().some(x => !x.deleted_at && !x.parent_id && x.folder_id === folder && isBaseDay(x))) return null;
  const plan = movePlan(store.getTasks(), row, folder, day);
  if (!plan) return null;
  const own = plan.own;
  if (own === undefined) return { words: plan.words };
  return {
    words: plan.words,
    // The link rides after the move: a task.set 'extra' of the screen's decides that task's link (no rule drops it).
    add: ops => {
      const now = store.getTask(row.id);
      if (now && ops.some(op => op.kind === 'task.move' && op.id === row.id))
        ops.push({ kind: 'task.set', id: row.id, opId: newOpId(), at: Date.now(), base: now.seq, group: 'extra', value: { own_values: own } } as TuOp);
    },
  };
}
