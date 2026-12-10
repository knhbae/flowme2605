// 일정 줄 2a: the command, task.kind (SQL tu_task_kind_op_v1, supabase/migrations/20261210100000). Loaded off the first
// path like model/ongoing.ts: the 언제 창's 할 일/일정 switch (preview lazy chunk), the store's dynamic import (write switch on)
// and the memory backend. Importing it registers the decision (model/op-registry.ts). The read side is model/event-read.ts.
// The device sends only action 'set' (the undo of a switch is a set back to what the row was, like task.set's undo); the
// server's 'undo' action stays for a later receipt-based undo.
import { registerLaterKind } from './op-registry';
import { eventMarker, type TuEvent } from './event-read';
import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuKindOp, TuOp } from './ops';
import type { TuJson, TuJsonObject, TuMark, TuTask } from './types';
import { addDays, isTuDate } from '../compute/dates';
import { isMilestone } from './task-base';

export * from './event-read';
export const KIND_KIND = 'task.kind' as const;
/** The longest 여러 날 일정, in days after its start (SQL: +366). */
export const EVENT_SPAN_LIMIT = 366;
/** A switch another device's 마감 or 끝냄 turned away (원칙 B); the screen then reads the row again. */
export const KIND_STALE_TEXT = '다른 기기에서 바뀌었어요';

function kindMarkOf(ext: TuJsonObject): TuMark | null {
  const m = ext.kind_mark as { s?: unknown; d?: unknown } | undefined;
  return m && typeof m === 'object' && typeof m.s === 'number' && typeof m.d === 'string' ? m as unknown as TuMark : null;
}
const same = (a: TuEvent | null, b: TuEvent | null) => (a?.end ?? null) === (b?.end ?? null) && !!a === !!b;
function withEvent(ext: TuJsonObject, ev: TuEvent | null): TuJsonObject {
  if (ev) return { ...ext, event: ev as unknown as TuJson };
  if (!Object.hasOwn(ext, 'event')) return ext;
  const { event: _drop, ...rest } = ext;
  return rest;
}
/**
 * task.kind set, decided the same way on the device (optimistic), in the memory backend and in SQL:
 * - to 'event': the row gets ext.event ({v:1}, with end for a 여러 날 일정: a day row, end after its day, at most 366 days on).
 *   Status, dates, memo, records stay as they are. 기준 날 (SQL 20261210110000): an 이정표 takes it too, without end only
 *   (a 기준 날 is one day; with end 'shape').
 * - to 'task': ext.event goes; nothing else changes. A row with the '기준' mark (own_values.milestone) is refused ('shape'):
 *   its linked dates and series hang on it.
 * - another device changed the kind after base: kept-other. Same value: noop.
 * - to 'event' when another device changed the 마감 or 끝냄 after base (Codex 3차 FIX 1, 원칙 B): rejected ('exists', the
 *   reason a stale switch command gets whole, tu_apply_internal_v1 phase3_compound); the screen says KIND_STALE_TEXT and
 *   reads the row again.
 */
export function decideKind(row: TuTask | null | undefined, op: TuKindOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision {
  if (ctx.ongoingAllowed === false) return { result: 'rejected', reason: 'shape' };
  if (op.action !== 'set') return { result: 'rejected', reason: 'shape' };
  if (!row || row.deleted_at !== null) return { result: 'rejected', reason: 'missing' };
  const cur = eventMarker(row.ext);
  let next: TuEvent | null = null;
  if (op.to === 'event') {
    if (isMilestone(row.own_values) && op.end !== undefined) return { result: 'rejected', reason: 'shape' };
    if (op.end !== undefined) {
      if (!isTuDate(op.end) || row.do_unit !== 'day' || !row.do_date || op.end <= row.do_date || op.end > addDays(row.do_date, EVENT_SPAN_LIMIT))
        return { result: 'rejected', reason: 'date' };
      next = { v: 1, end: op.end };
    } else next = { v: 1 };
  }
  if (op.to === 'task' && isMilestone(row.own_values)) return { result: 'rejected', reason: 'shape' };
  if (same(cur, next)) return { result: 'noop' };
  // The kind's own mark lives in ext.kind_mark, never in groups: every app's row check (wire.ts) refuses an unknown group
  // key, so a groups.kind would stop sync on every device, old builds included.
  const kindMark = kindMarkOf(row.ext);
  if (kindMark && kindMark.d !== mark.d && kindMark.s > op.base) return { result: 'kept-other' };
  const byOther = (m: TuMark | undefined) => !!m && m.d !== mark.d && m.s > op.base;
  if (next && !cur && (byOther(row.groups.due) || byOther(row.groups.done))) return { result: 'rejected', reason: 'exists' };
  return { result: 'applied', row: { ...row, ext: { ...withEvent(row.ext, next), kind_mark: mark as unknown as TuJson }, seq: mark.s, updated_at: stamp } };
}

type Head = { opId: string; at: number };
/** 할 일 ↔ 일정 (the 언제 창's last row). end only for a 여러 날 일정. */
export function kindOp(task: Pick<TuTask, 'id' | 'seq'>, to: 'event' | 'task', h: Head, end?: string): TuKindOp {
  return { kind: KIND_KIND, id: task.id, opId: h.opId, at: h.at, base: task.seq, action: 'set', to, ...(to === 'event' && end ? { end } : {}) };
}
/**
 * The ops of one 할 일 → 일정 switch (DECISIONS 12/9 ②, memo §4): a done or skipped task opens (an 일정 has no 끝냄; a past
 * time then simply does not ring), a 마감 goes (an 일정 has none, and the morning summary would call it due). The marker
 * goes first (Codex 3차 FIX 1): it checks the 마감 and 끝냄 this screen saw before this command's own ops mark them; its
 * 되돌리기 puts the marker back first (store/undo.ts), so the 마감 returns to a 할 일. 일정 → 할 일 is the marker alone.
 */
export function toEventOps(task: TuTask, h: () => Head, end?: string): TuOp[] {
  const ops: TuOp[] = [kindOp(task, 'event', h(), end)];
  if (task.status !== 'open') ops.push({ kind: 'task.set', id: task.id, ...h(), base: task.seq, group: 'done', value: { status: 'open', percent: 0, done_on: null } } as TuOp);
  if (task.due_date) ops.push({ kind: 'task.set', id: task.id, ...h(), base: task.seq, group: 'due', value: { due_date: null } } as TuOp);
  return ops;
}
export function toTaskOps(task: TuTask, h: () => Head): TuOp[] {
  return [kindOp(task, 'task', h())];
}
registerLaterKind(KIND_KIND, decideKind);
