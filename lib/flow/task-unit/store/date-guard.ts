import type { TuOp, TuOpResult } from '../model/ops';
import type { DateReceipt } from '../model/store-port';
import { hasDateLink, isMilestone, readBase, readDueBase } from '../model/task-base';
import type { TuTask, TuFolder } from '../model/types';
import { sameSlot, type TuTimeBlock } from '../model/time-blocks';
import { rowKey, type Queued, type Snapshot, type StoredRow } from './idb';

/** Local metadata only. Nothing is added to the wire operation or to own_values. */
type Seen = { id: string; seq: number; fields: string };
export type DateCheck = { seen: Seen[]; edges: string[]; together: boolean; inverse?: boolean };

/** An inverse never runs the link rule again. Only the rows it writes need a guard,
 * including their own links (in fields), not followers outside the applied set. */
export function inverseCheck(check: DateCheck, ops: readonly TuOp[]): DateCheck {
  const ids = new Set(ops.filter(op => op.kind.startsWith('task.')).map(op => op.id));
  return {seen: check.seen.filter(row => ids.has(row.id)), edges: [], together: check.together, inverse: true};
}
const seen = (t: TuTask): Seen => ({
  id: t.id, seq: t.seq,
  fields: JSON.stringify([t.parent_id, t.folder_id, t.status, t.percent, t.done_on, t.do_unit, t.do_date, t.do_time,
    t.due_date, t.wait_since, t.repeat_from, t.sort_key, t.ext?.ongoing, t.ext?.event, t.own_values]),
});
const matches = (before: Seen, task: TuTask | undefined, device?: string) => {
  if (!task || task.deleted_at || task.delete_batch || task.id !== before.id || before.fields !== seen(task).fields) return false;
  if (task.seq === before.seq) return true;
  // An earlier local edit (including an IME create) can have acquired its server sequence in the meantime.
  const newer = Object.values(task.groups).filter(m => m.s > before.seq);
  return !!device && newer.some(m => m.s === task.seq) && newer.every(m => m.d === device);
};
export function changedDates(rows: readonly TuTask[], get: (id: string) => TuTask | undefined) {
  return rows.filter(t => !matches(seen(t), get(t.id)));
}
const read = (row: StoredRow | undefined, server: boolean) => server && row?.local ? row.local.server : row?.value;
function edges(s: Snapshot, ids: Set<string>, server: boolean) {
  const list: string[] = [];
  for (const r of s.rows.values()) {
    if (r.kind !== 'task') continue;
    const t = read(r, server) as TuTask | undefined;
    if (!t || t.deleted_at) continue;
    const base = readBase(t.own_values), due = readDueBase(t.own_values);
    if ((base && ids.has(base.id)) || (due && ids.has(due.id))) list.push(JSON.stringify([t.id, base, due]));
  }
  return list.sort();
}
export function dateCheck(s: Snapshot, ids: Set<string>, ops: readonly TuOp[]): DateCheck {
  const rows = Array.from(ids, id => s.rows.get(rowKey('task', id))?.value as TuTask | undefined);
  const seenRows = rows.map(t => {
    if (!t || t.deleted_at || t.delete_batch) throw new Error('date-changed');
    return seen(t);
  });
  const links = edges(s, ids, false);
  return { seen: seenRows, edges: links, together: links.length > 0 || ops.some(o => o.kind !== 'task.move') ||
    rows.some(t => isMilestone(t?.own_values) || hasDateLink(t?.own_values)) };
}
export function staleDates(s: Snapshot, check: DateCheck, server: boolean): string[] {
  const ids = new Set(check.seen.map(t => t.id));
  if (!check.inverse && JSON.stringify(edges(s, ids, server)) !== JSON.stringify(check.edges)) return [...ids];
  return check.seen.flatMap(before => {
    const t = read(s.rows.get(rowKey('task', before.id)), server) as TuTask | undefined;
    if (!matches(before, t, s.meta.deviceId)) return [before.id];
    if (t?.folder_id) {
      const f = read(s.rows.get(rowKey('folder', t.folder_id)), server) as TuFolder | undefined;
      if (!f || f.deleted_at || f.delete_batch || f.closed_on) return [before.id];
    }
    const ancestors = new Set([before.id]);
    let parentId = t?.parent_id;
    while (parentId) {
      const parent = read(s.rows.get(rowKey('task', parentId)), server) as TuTask | undefined;
      if (!parent || parent.deleted_at || parent.delete_batch || ancestors.has(parentId)) return [before.id];
      ancestors.add(parentId);
      parentId = parent.parent_id;
    }
    return [];
  });
}

/** A block that moved or was resized while waiting for its task stays put. */
export function staleCommand(s: Snapshot, q: Queued) {
  const stale = staleDates(s, q.dateGuard!, true);
  for (const op of q.ops) {
    if (op.kind !== 'block.delete' && op.kind !== 'block.put') continue;
    const b = read(s.rows.get(rowKey('timeBlock', op.id)), true) as TuTimeBlock | undefined;
    if (!b || !op.base || !sameSlot(b, op.base) || !!b.deleted_at !== (op.kind === 'block.put')) stale.push(op.id);
  }
  return stale;
}

/** Keep a small command-specific receipt, including for a sender in a different tab. */
export function recordDateResult(s: Snapshot, q: Queued, answers: readonly TuOpResult[]) {
  const prior = q.dateLead?.receipt;
  const receipt: DateReceipt = {changed: [...prior?.changed ?? []],
    conflicts: [...prior?.conflicts ?? [], ...q.skippedDates ?? []], rejected: [...prior?.rejected ?? []]};
  const keptDates = new Set(s.meta.keptDates);
  for (const [i, op] of q.ops.entries()) {
    const answer = answers[i];
    if (answer?.result === 'applied') receipt.changed.push(op.id);
    else if (!answer || answer.result === 'rejected') receipt.rejected.push(op.id);
    else if (answer.result === 'revived') {
      (receipt.revived ??= []).push(op.id);
      s.meta.syncNotice = {id: op.opId, kind: 'revived', taskId: op.id};
    } else if (answer.result !== 'noop') {
      receipt.conflicts.push(op.id);
      if (answer.result === 'conflict' && op.kind === 'task.move') keptDates.add(op.id);
    }
  }
  if (keptDates.size) s.meta.keptDates = [...keptDates];
  const side = [...s.outbox.values()].find(other => other.dateLead?.cmdId === q.cmdId);
  if (side) {
    s.outbox.set(side.key, {...side, dateLead: {cmdId: q.cmdId, receipt}});
    return;
  }
  const results = { ...s.meta.dateReceipts, [q.dateLead?.cmdId ?? q.cmdId]: receipt };
  const ids = Object.keys(results);
  if (ids.length > 100) delete results[ids[0]];
  s.meta.dateReceipts = results;
}
