// 이어진 일 명령 (detail-move step2-survey 2). Data layer only: no screen calls these yet. taskAfterOp returns null while
// AFTER_WRITE is false, so the read step never writes an `after` (it only keeps ones that already exist).
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { readExtra, type TuExtraValues } from '../model/task-extra';
import { AFTER_WRITE, isAfterId, readAfter } from '../model/task-after';

/** The task's own_values with this `after` (null removes it; nothing left is null). Texts, links and goal are kept. */
export function nextTaskAfter(own: unknown, after: string | null): TuExtraValues | null {
  const next = { ...readExtra(own) };
  if (after) next.after = after; else delete next.after;
  return Object.keys(next).length ? next : null;
}

/**
 * task.set group 'extra' linking `task` to the one it follows (null unlinks), or null: switch off, a deleted or missing task,
 * itself, a value that is not an id, or nothing changes. The screen picks `after` among live tasks; this does not look it up.
 */
export function taskAfterOp(task: TuTask | undefined, after: string | null, writeAfter = AFTER_WRITE, now = Date.now()): TuOp | null {
  if (!writeAfter || !task || task.deleted_at) return null;
  if (after !== null && (!isAfterId(after) || after === task.id)) return null;
  if (readAfter(task.own_values) === after) return null;
  return { kind: 'task.set', group: 'extra', id: task.id, opId: newOpId(), at: now, base: task.seq,
    value: { own_values: nextTaskAfter(task.own_values, after) } } as TuOp;
}
