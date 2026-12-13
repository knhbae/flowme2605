import type { TuOp, TuOpResult } from '../model/ops';
import type { DateReceipt } from '../model/store-port';
import { hasDateLink, isMilestone, readBase, readDueBase } from '../model/task-base';
import type { TuTask, TuFolder } from '../model/types';
import { sameSlot, TIME_BLOCK_LIMITS, type TuTimeBlock } from '../model/time-blocks';
import { rowKey, type Queued, type Snapshot, type StoredRow } from './idb';

/** Local metadata only. Nothing is added to the wire operation or to own_values. */
type Seen = { id: string; seq: number; fields: string };
export type DateCheck = { seen: Seen[]; edges: string[]; together: boolean; inverse?: boolean };

/** An inverse never runs the link rule again. Only the rows it writes need a guard,
 * including their own links (in fields), not followers outside the applied set. */
export function inverseCheck(check: DateCheck, ops: readonly TuOp[]): DateCheck {
  const ids = new Set(ops.filter(op => op.kind.startsWith('task.')).map(op => op.id));
  return {seen: check.seen.filter(row => ids.has(row.id)), edges: [], together: true, inverse: true};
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

/** Check all the restores before sending even the first half of an undo. Repeat the
 * check just before the block command in case a slot changed during the round trip. */
export function staleCommand(s: Snapshot, q: Queued) {
  const stale = staleDates(s, q.dateGuard!, true);
  const side = q.dateGuard?.inverse && !q.dateLead
    ? [...s.outbox.values()].find(other => other.dateLead?.cmdId === q.cmdId) : undefined;
  const ops = side ? [...q.ops, ...side.ops] : q.ops;
  const counts = new Map<string, number>();
  if (ops.some(op => op.kind === 'block.put')) {
    for (const row of s.rows.values()) {
      if (row.kind !== 'timeBlock') continue;
      const b = read(row, true) as TuTimeBlock | null;
      if (!b || b.deleted_at || b.target_type !== 'task') continue;
      const key = b.target_id + '|' + b.day;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  for (const op of ops) {
    if (op.kind !== 'block.delete' && op.kind !== 'block.put') continue;
    const b = read(s.rows.get(rowKey('timeBlock', op.id)), true) as TuTimeBlock | undefined;
    if (!b || !op.base || !sameSlot(b, op.base) || !!b.deleted_at !== (op.kind === 'block.put')) stale.push(op.id);
    if (op.kind === 'block.put') {
      const key = op.targetId + '|' + op.day;
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      if (count > TIME_BLOCK_LIMITS.perDay) stale.push(op.id);
    }
  }
  return stale;
}

/** A late conflict can land beside an applied move. Keep the slots of the applied
 * rows, never touch a losing row's slots, and publish one result for the gesture. */
export function settleDateOps(s: Snapshot, q: Queued, answers: readonly TuOpResult[]) {
  const lost = q.ops.filter((op, i) => {
    const result = answers[i]?.result;
    // An unchanged companion can still be required by the inverse.
    if (result === 'noop' && (op.kind === 'series.put' || op.kind === 'block.delete')) return false;
    return result !== 'applied';
  });
  const side = [...s.outbox.values()].find(other => other.dateLead?.cmdId === q.cmdId);
  if (side) {
    const applied = new Set(q.ops.flatMap((op, i) => {
      const result = answers[i]?.result;
      const ready = result === 'applied' || (q.dateGuard?.inverse && result === 'noop');
      return op.kind === 'task.move' && ready ? [op.id] : [];
    }));
    const ops = side.ops.filter(op => {
      const owner = op.kind === 'block.put' ? op.targetId :
        (s.rows.get(rowKey('timeBlock', op.id))?.value as TuTimeBlock | undefined)?.target_id;
      if (owner && applied.has(owner)) return true;
      lost.push(op);
      return false;
    });
    if (ops.length) s.outbox.set(side.key, {...side, ops});
    else s.outbox.delete(side.key);
  }
  recordDateResult(s, q, answers);
  return lost;
}

/** Keep a small command-specific receipt, including for a sender in a different tab. */
export function recordDateResult(s: Snapshot, q: Queued, answers: readonly TuOpResult[]) {
  const prior = q.dateLead?.receipt;
  const receipt: DateReceipt = {changed: [...prior?.changed ?? []],
    conflicts: [...prior?.conflicts ?? [], ...q.skippedDates ?? []], rejected: [...prior?.rejected ?? []],
    ...(prior?.revived ? {revived: [...prior.revived]} : {})};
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
      if (answer.result === 'conflict' && op.kind === 'task.move' && answer.conflictId) keptDates.add(answer.conflictId);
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
