import { isTuDate } from './dates';
import { linkedDateChanges, ownWithout, rowsById, type LinkField } from './linked-dates';
import { isBaseDay } from '../model/event-read';
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { readBase, readDueBase } from '../model/task-base';
import type { TuTask, TuWhen } from '../model/types';

export function baseDateAllowed(when: Pick<TuWhen, 'do_unit' | 'do_date'>) {
  return when.do_unit === 'day' && isTuDate(when.do_date) || when.do_unit === 'none' && when.do_date === null;
}

/** Preview from the rows the user saw. Only an edge straight to an edited base is cut by 그대로 두기. */
export function baseDateChoice(tasks: readonly TuTask[], ops: readonly TuOp[]) {
  const byId = rowsById(tasks);
  const moved = new Map<string, string | null>();
  const guarded = new Set(ops.map(op => op.id));
  const bases: TuTask[] = [];
  for (const op of ops) {
    if (op.kind !== 'task.move') continue;
    const row = byId.get(op.id);
    if (!row || row.deleted_at || !isBaseDay(row)) continue;
    if (!baseDateAllowed(op.to)) throw new RangeError('기준 날은 하루를 고르거나 날짜를 뺄 수 있어요.');
    if (op.to.do_unit === row.do_unit && op.to.do_date === row.do_date) continue;
    bases.push(row);
    moved.set(op.id, op.to.do_date);
  }
  const direct = new Map<string, LinkField[]>();
  const followers = new Set<string>();
  for (const row of tasks) {
    if (row.deleted_at) continue;
    for (const [field, link] of [['base', readBase(row.own_values)], ['due_base', readDueBase(row.own_values)]] as const) {
      if (!link || link.id === row.id || !moved.has(link.id) || byId.get(link.id)?.folder_id !== row.folder_id) continue;
      direct.set(row.id, [...direct.get(row.id) ?? [], field]);
      followers.add(row.id);
    }
  }
  const changes = linkedDateChanges(byId, moved);
  for (const change of changes) followers.add(change.id);
  for (const id of followers) guarded.add(id);
  const rows = tasks.filter(row => guarded.has(row.id));
  const membership = [...guarded].sort().join('|');
  return { bases, direct, changes, rows, followers: tasks.filter(row => followers.has(row.id)), membership };
}

export function keepBaseDateOps(tasks: readonly TuTask[], direct: ReadonlyMap<string, LinkField[]>, at = Date.now()): TuOp[] {
  return tasks.flatMap(row => {
    const fields = direct.get(row.id);
    if (!fields) return [];
    return [{ id: row.id, base: row.seq, opId: newOpId(), at, kind: 'task.set', group: 'extra',
      value: { own_values: ownWithout(row.own_values, fields) } } as TuOp];
  });
}
