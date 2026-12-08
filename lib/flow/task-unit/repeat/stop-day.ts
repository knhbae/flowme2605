// 반복을 지울지 멈출지 (12/8, 서버 판정): the server decides when it applies a repeat.delete. A repeat holding a record (a live
// round row, record note or time block, any day, from any device) is stopped instead, from today (its start at the latest);
// one holding none goes to the trash. model/stage3-decision.ts (the store's own view and the synthetic server) and SQL
// tu_apply_internal_v1 (20261208150000) apply the same rule. Every path that takes a repeat away sends repeat.delete, the
// user's intent: 반복 지우기, 묶음 빼기 (FolderV2Detail) and 폴더 지우기 → 할 일도 같이 지우기 (store deleteFolder). What
// this device reads here only words the confirmations (r4 rule 4 / r5d, Codex r3 P0-05 and r5c: today even when today holds
// one). The ordinary 반복 그만두기 (repeat/commands stopSeries) picks its own day and does not use this.
// r2 (Codex FIX 9): one rule on every server path. A repeat that would go to the trash, or out of it for good, while it holds
// a record is stopped instead: a delete, a Flow write (flow-import 날짜 없는 할 일로, memory-backend commitFlow) and 휴지통
// 비우기 (memory-backend purgeExpired). holdsRecord is that one condition; SQL flowme_private.tu_repeat_holds_v1 reads the same.
// r3 (Codex r2 P0): the same condition for tasks. A server recompute (a Flow 기준 날 change, an 이정표 move, a step turning
// into a repeat or out of one) that would trash or purge a repeat or a task while it (or one under it) holds a record keeps
// it: a repeat stops, a task stays with its id. holdsRecord(ids, rows, 'task') reads a task's records (a day record, record
// note or time block); the server reads it in flow-import, commitFlow and purgeExpired, SQL in the same places.
// r4 (Codex r3): the records are looked for wherever the delete reaches. A task's delete reaches it and every task under it
// at any depth by the parent links as they are now (taskTree; 휴지통 비우기 takes them all), so that is where its records are
// read. A Flow plan never trashes, and 휴지통 비우기 never purges, a task in a Flow trash batch while its tree holds a record:
// a step made a repeat again keeps its task, and 빼기 takes a step out of the plan, never a record (the task stays).
import type { TuOp } from '../model/ops';
import type { TuOccurrence, TuRepeat } from '../model/types';

type Notes = readonly { target_type: string; target_id: string; day: string; deleted_at: string | null }[];
type Rounds = readonly Pick<TuOccurrence, 'repeat_id' | 'day' | 'deleted_at'>[];
type Blocks = readonly { target_type: string; target_id: string; day: string; deleted_at: string | null }[];
/**
 * Any stored row, read for holdsRecord: a round row has repeat_id, a day record task_id, a record note or time block a
 * target (repeat or task).
 */
export type RecordRow = { deleted_at?: string | null; repeat_id?: unknown; task_id?: unknown; target_type?: unknown; target_id?: unknown; day?: unknown };
/** What a record is on. */
export type RecordTarget = 'repeat' | 'task';

/** The day a repeat holding a record stops on: `today`, never before its start (one rule with the server). */
export const stopFrom = (start: string, today: string) => (today > start ? today : start);
/** Seoul's day of a command's time: the server reads a repeat.delete's day so (as an occurrence's done_on). */
export const seoulDay = (t: number) => new Date(t + 9 * 3600000).toISOString().slice(0, 10);

/**
 * One record on `id`: a live round row (repeat_id) of a repeat or a live day record (task_id) of a task, or a live record
 * note or time block on it (target).
 */
export const recordOn = (id: string, row: RecordRow, target: RecordTarget = 'repeat') =>
  !row.deleted_at && ((target === 'repeat' ? row.repeat_id : row.task_id) === id || (row.target_type === target && row.target_id === id));
/**
 * The one condition (r2; r3 for tasks too): does any of these rows (rounds or day records, notes, time blocks, mixed or not)
 * hold a record on one of `ids` (a repeat, or a task and the ones under it), on `day` when given?
 */
export function holdsRecord(ids: string | readonly string[], rows: Iterable<RecordRow>, target: RecordTarget = 'repeat', day?: string): boolean {
  const list = typeof ids === 'string' ? [ids] : ids;
  for (const row of rows) if ((day === undefined || row.day === day) && list.some(id => recordOn(id, row, target))) return true;
  return false;
}
/**
 * r4 (Codex r3): the tasks a task's delete reaches — it and every task under it at any depth, by the parent links as they
 * are now (휴지통 비우기 takes all of them with it). A task's records are read over these, never over the links an import
 * wrote down.
 */
export function taskTree(id: string, tasks: Iterable<{ id: string; parent_id: string | null }>): string[] {
  const children = new Map<string, string[]>();
  for (const t of tasks) if (t.parent_id) { const list = children.get(t.parent_id) ?? []; list.push(t.id); children.set(t.parent_id, list); }
  const out = [id], seen = new Set(out);
  for (let i = 0; i < out.length; i++) for (const c of children.get(out[i]) ?? []) if (!seen.has(c)) { seen.add(c); out.push(c); }
  return out;
}
/** r4: a Flow plan's trash batches (server/flow-import): a step 빼기 (flow-omit-) and a step made a repeat again (flow-promote-). */
export const FLOW_TASK_BATCHES = ['flow-omit-', 'flow-promote-'] as const;
export const flowTaskBatch = (batch: string | null | undefined): batch is string => !!batch && FLOW_TASK_BATCHES.some(p => batch.startsWith(p));
/**
 * A trashed or trashing repeat kept instead because it holds a record: live, out of its trash batch, stopped from `today`
 * (its start at the latest) unless it already stopped earlier.
 */
export function stopInstead<R extends Pick<TuRepeat, 'start_date' | 'stopped_on' | 'deleted_at'> & { delete_batch?: string | null }>(row: R, today: string): R {
  const day = stopFrom(row.start_date, today);
  return { ...row, deleted_at: null, delete_batch: null, stopped_on: row.stopped_on && row.stopped_on <= day ? row.stopped_on : day };
}

/** A repeat read to hold nothing (a screen that has not read it yet). */
export const NO_RECORDS: { readonly any: boolean; readonly today: boolean } = { any: false, today: false };
/** What this device reads a repeat to hold: any record (holdsRecord's three), and one on `today`. */
export function repeatRecords(id: string, occurrences: Rounds, notes: Notes, today: string, blocks: Blocks = []): { any: boolean; today: boolean } {
  const held = [...occurrences, ...notes, ...blocks].filter(row => recordOn(id, row as RecordRow));
  return { any: held.length > 0, today: held.some(row => row.day === today) };
}

/**
 * The day a repeat holding a record (a live round row, record note or time block, any day) stops on instead of being deleted:
 * always today (r5d, Codex r5c: a round of today holding only a memo stayed a to-do under '폴더 없음' when it stopped tomorrow),
 * never before its start. Its rows stay on it; from that day it has no round to do (repeat/projection). Null: it holds none.
 * What this device reads, for the confirmations: the server decides with what it holds when it applies the delete.
 */
export function repeatStopDay(r: Pick<TuRepeat, 'id' | 'start_date'>, occurrences: Rounds, notes: Notes, today: string, blocks: Blocks = []): string | null {
  return repeatRecords(r.id, occurrences, notes, today, blocks).any ? stopFrom(r.start_date, today) : null;
}

/** The ops taking a folder's running repeats away with it: each a repeat.delete in `deleteBatch` (the server stops one holding a record). */
export function folderRepeatOps(repeats: readonly TuRepeat[], folderId: string, deleteBatch: string,
  head: (id: string) => { id: string; opId: string; at: number }): TuOp[] {
  return repeats.filter(r => r.folder_id === folderId && !r.deleted_at && !r.stopped_on)
    .map(r => ({ ...head(r.id), kind: 'repeat.delete', base: r.seq, deleteBatch }) as TuOp);
}

const md = (day: string) => Number(day.slice(5, 7)) + '/' + Number(day.slice(8));
/**
 * The line of the 반복 그만두기 · 반복 지우기 confirmation (12/8). 지우기 of a repeat holding a record says it stops instead
 * (the server's rule), from its start when it has not started (r2 P2-2); one holding none says it goes to the trash.
 * 그만두기 says from which day and that today's record stays too when today holds one (Codex r5d P2: '지난 회차의 기록은
 * 남습니다' left today's memo unclear).
 */
export function repeatEndLine(kind: 'stop' | 'delete', held: { any: boolean; today: boolean }, from: string, today: string, start = today): string {
  if (kind === 'delete') {
    if (!held.any) return '반복을 휴지통으로 보내요.';
    return start > today ? md(start) + '부터 멈춰요. 기록은 남아요.' : '기록이 있어서 지우지 않고 멈춰요. 오늘부터 안 나오고 기록은 그대로 남아요.';
  }
  if (from > today) return md(from) + '부터 안 나와요. 기록은 그대로 남아요.';
  return held.today ? '오늘부터 안 나와요. 오늘 기록까지 모두 남아요.' : '오늘부터 안 나와요. 지난 기록은 남아요.';
}
/** The line under 반복 지우기 in its menu (r2 P2-2): what the delete will do, as the confirmation says it. */
export function repeatDeleteSub(held: { any: boolean }, start: string, today: string): string {
  if (!held.any) return '반복을 휴지통으로 보내요';
  return start > today ? md(start) + '부터 멈춰요' : '기록이 있어서 지우지 않고 멈춰요';
}
/** The notice after 반복 지우기: '반복을 지웠어요', or, for a repeat this device read to hold a record, that it stopped. */
export const repeatDeletedText = (held: { any: boolean }) => (held.any ? '기록이 있어서 지우지 않고 멈췄어요' : '반복을 지웠어요');
/** The same notice once the server has the delete (r2 P1-4): what it did with the repeat, as this device now reads it. */
export const repeatDeletedNow = (r: Pick<TuRepeat, 'deleted_at' | 'stopped_on'> | undefined) =>
  (r && !r.deleted_at && r.stopped_on ? '기록이 있어서 지우지 않고 멈췄어요' : '반복을 지웠어요');
/** The sync notice (store-port 'repeat-kept'): the server stopped a repeat this device deleted, for a record it had not read. */
export const REPEAT_KEPT_NOTICE = '다른 기기에서 쓴 기록이 있어 지우지 않고 멈췄어요.';
