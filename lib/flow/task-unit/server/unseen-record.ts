// Rule A (r5, Codex r4; r6, Codex r5): one who deletes deletes only the records they saw. The one judgment every server path
// that deletes a task reads (SQL: the one `unseen` statement of supabase/generators/20261208150000_repeat_stop.mjs). Server only
// (G-02: not in the app's model).
import type { TuDayRecord, TuTask } from '../model/types';
import { taskTree } from '../repeat/stop-day';

type Written = { seq: number; device_id: string | null; deleted_at: string | null };
/** An op receipt as the server keeps it (memory-backend's ops; SQL tu_ops_v1): its seq, device, entity, result and op. */
export type UnseenReceipt = { seq: number; device: string | null; entity: string; result: string; payload: string };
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
 */
export function unseenRecord(rows: UnseenRows, roots: Iterable<string>, read: number, device: string | null): boolean {
  const tasks = [...rows.tasks], ids = new Set<string>();
  for (const root of roots) for (const id of taskTree(root, tasks)) ids.add(id);
  const after = (r: Written) => !r.deleted_at && r.seq > read && r.device_id !== device;
  for (const t of tasks) if (ids.has(t.id) && Object.values(t.groups ?? {}).some(m => !!m && m.s > read && m.d !== device)) return true;
  for (const r of rows.dayRecords) if (ids.has(r.task_id) && after(r)) return true;
  for (const r of rows.records ?? []) {
    const x = r as Partial<Written> & { target_type?: string; target_id?: string };
    if (x.target_type === 'task' && ids.has(x.target_id!) && after(x as Written)) return true;
  }
  for (const o of rows.receipts ?? []) {
    if (!(o.seq > read) || o.device === device || !WROTE.has(o.result)) continue;
    if (ids.has(o.entity)) return true;
    if (o.entity.startsWith('block-')) {
      const op = JSON.parse(o.payload) as { kind?: string; targetId?: string };
      if (op.kind === 'block.put' && ids.has(op.targetId ?? '')) return true;
    }
  }
  return false;
}
