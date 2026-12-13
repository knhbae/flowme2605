import type { TuOp, TuOpResult } from '../model/ops';
import type { DateReceipt } from '../model/store-port';
import { hasDateLink, isMilestone, readBase, readDueBase } from '../model/task-base';
import type { TuTask, TuFolder } from '../model/types';
import { rowKey, type Queued, type Snapshot, type StoredRow } from './idb';

/** Local metadata only. Nothing is added to the wire operation or to own_values. */
type Seen = { id: string; seq: number; fields: string };
export type DateCheck = { seen: Seen[]; edges: string[]; together: boolean };
const seen = (t: TuTask): Seen => ({
  id: t.id, seq: t.seq,
  fields: JSON.stringify([t.parent_id, t.folder_id, t.status, t.percent, t.done_on, t.do_unit, t.do_date, t.do_time,
    t.due_date, t.wait_since, t.repeat_from, t.ext?.ongoing, t.ext?.event, t.own_values]),
});
const matches = (before: Seen, task: TuTask | undefined, device?: string) => {
  if (!task || task.deleted_at || task.id !== before.id || before.fields !== seen(task).fields) return false;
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
    if (!t || t.deleted_at) throw new Error('date-changed');
    return seen(t);
  });
  const links = edges(s, ids, false);
  return { seen: seenRows, edges: links, together: links.length > 0 || ops.some(o => o.kind !== 'task.move') ||
    rows.some(t => isMilestone(t?.own_values) || hasDateLink(t?.own_values)) };
}
export function staleDates(s: Snapshot, check: DateCheck, server: boolean): string[] {
  const ids = new Set(check.seen.map(t => t.id));
  if (JSON.stringify(edges(s, ids, server)) !== JSON.stringify(check.edges)) return [...ids];
  return check.seen.flatMap(before => {
    const t = read(s.rows.get(rowKey('task', before.id)), server) as TuTask | undefined;
    if (!matches(before, t, s.meta.deviceId)) return [before.id];
    if (t?.folder_id) {
      const f = read(s.rows.get(rowKey('folder', t.folder_id)), server) as TuFolder | undefined;
      if (!f || f.deleted_at || f.closed_on) return [before.id];
    }
    if (t?.parent_id) {
      const parent = read(s.rows.get(rowKey('task', t.parent_id)), server) as TuTask | undefined;
      if (!parent || parent.deleted_at) return [before.id];
    }
    return [];
  });
}

/** Keep a small command-specific receipt, including for a sender in a different tab. */
export function recordDateResult(s: Snapshot, q: Queued, answers: readonly TuOpResult[]) {
  const receipt: DateReceipt = {changed: [], conflicts: [...(q.skippedDates ?? [])], rejected: []};
  const keptDates = new Set(s.meta.keptDates);
  for (const [i, op] of q.ops.entries()) {
    const answer = answers[i];
    if (answer?.result === 'applied') receipt.changed.push(op.id);
    else if (!answer || answer.result === 'rejected') receipt.rejected.push(op.id);
    else if (answer.result !== 'noop') {
      receipt.conflicts.push(op.id);
      if (answer.result === 'conflict' && op.kind === 'task.move') keptDates.add(op.id);
    }
  }
  if (keptDates.size) s.meta.keptDates = [...keptDates];
  const results = { ...s.meta.dateReceipts, [q.cmdId]: receipt };
  const ids = Object.keys(results);
  if (ids.length > 100) delete results[ids[0]];
  s.meta.dateReceipts = results;
}
