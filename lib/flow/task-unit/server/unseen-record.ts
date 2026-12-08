// Rule A (r5, Codex r4; r6, Codex r5): one who deletes deletes only the records they saw. The one judgment every server path
// that deletes a task reads (SQL: the one `unseen` statement of supabase/generators/20261208150000_repeat_stop.mjs). Server only
// (G-02: not in the app's model).
import type { TuDayRecord, TuTask } from '../model/types';
import { taskTree } from '../repeat/stop-day';

type Written = { seq: number; device_id: string | null; deleted_at: string | null };
/** What a record.put found on its day row and later days (its receipt's effect: model/progress ProgressEffect ver, dev, later). */
export type UnseenPrior = { ver?: number; dev?: string | null; later?: readonly (readonly unknown[])[] };
/**
 * An op receipt as the server keeps it (memory-backend's ops; SQL tu_ops_v1): its seq, device, batch, entity, result and op,
 * and for a record.put what it found on the rows it wrote (prior).
 */
export type UnseenReceipt = { seq: number; device: string | null; batch: string; entity: string; result: string; payload: string; prior?: UnseenPrior };
/** What the judgment reads; the Flow plan's snapshot has no record notes, time blocks or receipts (recordHolders there). */
export type UnseenRows = { tasks: Iterable<TuTask>; dayRecords: Iterable<TuDayRecord>; records?: Iterable<object>; receipts?: Iterable<UnseenReceipt> };
/** Receipt results that wrote something. */
const WROTE = new Set(['applied', 'conflict', 'revived']);

/**
 * Anywhere a delete reaches (the roots and every task under them now, at any depth, through a task already in the trash too:
 * taskTree, as far as 휴지통 비우기 reaches), something changed after the read the delete was sent from, by a writer other
 * than `device`: a record note, time block or day record, a task made or changed there (a mark on its fields), or (r6) an op
 * another device sent that wrote there. Seen is read from what changed after the read, not from who wrote a row last: a row
 * the same device took over later (a timer start on another device's minutes) still holds what it had not read, and its
 * receipt says so. A writer with no device counts (as SQL IS DISTINCT FROM). A Flow write passes device 'flow'.
 * P2 (Codex r6 closure): the read is the deleting tab's, not its device's. With `batch` (the batch that sent the delete) and
 * a read (base > 0), an op of the same device in another batch after the read counts too (another tab of that device: one
 * device id, one local database, its own read); the ops of the deleting batch itself are the tab's own. And a row the deleting batch took over
 * (its record.put) holds what it held before: a version after the read by another writer, or one no receipt of that batch
 * wrote (a migrated row the device never received: no receipt at all), counts as not seen.
 */
export function unseenRecord(rows: UnseenRows, roots: Iterable<string>, read: number, device: string | null, batch?: string): boolean {
  const tasks = [...rows.tasks], ids = new Set<string>();
  for (const root of roots) for (const id of taskTree(root, tasks)) ids.add(id);
  const after = (r: Written) => !r.deleted_at && r.seq > read && r.device_id !== device;
  for (const t of tasks) if (ids.has(t.id) && Object.values(t.groups ?? {}).some(m => !!m && m.s > read && m.d !== device)) return true;
  for (const r of rows.dayRecords) if (ids.has(r.task_id) && after(r)) return true;
  for (const r of rows.records ?? []) {
    const x = r as Partial<Written> & { target_type?: string; target_id?: string };
    if (x.target_type === 'task' && ids.has(x.target_id!) && after(x as Written)) return true;
  }
  const receipts = [...rows.receipts ?? []].filter(o => o.seq > read && WROTE.has(o.result));
  // The tab's read is the base a delete carries from its gesture. A delete with none (base 0: an undo of a create reads
  // nothing; its device made the task) and a reopen (the resolve's read) keep the device's: any batch of it is its own.
  const tab = batch !== undefined && read > 0;
  const own = (o: UnseenReceipt) => o.device === device && (!tab || o.batch === batch);
  const ownAt = (seq: number) => receipts.some(o => own(o) && o.seq === seq);
  for (const o of receipts) {
    let here = ids.has(o.entity);
    if (!here && o.entity.startsWith('block-')) {
      const op = JSON.parse(o.payload) as { kind?: string; targetId?: string };
      here = op.kind === 'block.put' && ids.has(op.targetId ?? '');
    }
    if (!here) continue;
    if (!own(o)) return true;
    const p = o.prior;
    if (p && (typeof p.ver === 'number' && p.ver > read && (p.dev ?? null) !== device
      || (p.later ?? []).some(l => typeof l[3] === 'number' && l[3] > read && !ownAt(l[3])))) return true;
  }
  return false;
}
