// 일정 줄 2a: the command, task.kind (SQL tu_task_kind_op_v1, supabase/migrations/20261210100000). Loaded off the first
// path like model/ongoing.ts: the 언제 창's 할 일/일정 switch (preview lazy chunk), the store's dynamic import (write switch on)
// and the memory backend. Importing it registers the decision (model/op-registry.ts). The read side is model/event-read.ts.
// A switch is sent as action 'set'; its 되돌리기 is action 'undo' (undoOf: the switch's own op), the receipt-based undo of
// tu_task_kind_op_v1 (event-fix 20261215, Codex P0): it lands only while the switch is on the server and the kind is still
// what the switch left, and a command holding it is all or nothing, so the 마감 and 끝냄 that ride with it never come back
// over another device's newer change.
import { registerLaterKind } from './op-registry';
import { eventMarker, type TuEvent } from './event-read';
import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuKindOp, TuOp } from './ops';
import type { TuJson, TuJsonObject, TuMark, TuTask } from './types';
import type { TuOutcome } from './ops';
import { addDays, isTuDate } from '../compute/dates';
import { isMilestone } from './task-base';

export * from './event-read';
export const KIND_KIND = 'task.kind' as const;
/** The longest 여러 날 일정, in days after its start (SQL: +366). */
export const EVENT_SPAN_LIMIT = 366;
/** What a switch did (its receipt's effect, SQL: {action,before,after}); its undo reads it. */
export type TuKindEffect = { before: TuEvent | null; after: TuEvent | null };
/** A task.kind receipt as an undo reads it (memory backend: the server's; the device: its own undo history). */
export type TuKindReceipt = { id: string; device?: string; result: TuOutcome; effect: TuKindEffect; undone?: boolean };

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
  if (!row || row.deleted_at !== null) return { result: 'rejected', reason: 'missing' };
  const cur = eventMarker(row.ext);
  if (op.action === 'undo') {
    // SQL: the switch's receipt must be this device's, applied and not undone yet ('undo-missing'), and the kind still what
    // it left (kept-other). Either way the whole 되돌리기 command is refused (all or nothing).
    const prior = ctx.getKind?.(op.undoOf);
    if (!prior || prior.id !== row.id || (prior.device && prior.device !== mark.d) || prior.undone ||
      (prior.result !== 'applied' && prior.result !== 'revived')) return { result: 'rejected', reason: 'undo-missing' };
    if (!same(cur, prior.effect.after)) return { result: 'kept-other' };
    return { result: 'applied', undoneKind: op.undoOf,
      row: { ...row, ext: { ...withEvent(row.ext, prior.effect.before), kind_mark: mark as unknown as TuJson }, seq: mark.s, updated_at: stamp } };
  }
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
  return { result: 'applied', kindEffect: { before: cur, after: next },
    row: { ...row, ext: { ...withEvent(row.ext, next), kind_mark: mark as unknown as TuJson }, seq: mark.s, updated_at: stamp } };
}

type Head = { opId: string; at: number };
/** 할 일 ↔ 일정 (the 언제 창's last row). end only for a 여러 날 일정. */
export function kindOp(task: Pick<TuTask, 'id' | 'seq'>, to: 'event' | 'task', h: Head, end?: string): TuKindOp {
  return { kind: KIND_KIND, id: task.id, opId: h.opId, at: h.at, base: task.seq, action: 'set', to, ...(to === 'event' && end ? { end } : {}) };
}
/** What a 할 일 → 일정 switch takes off (an 일정 holds no 마감, 끝냄 or 진행률). */
export function toEventLoss(task: Pick<TuTask, 'status' | 'percent' | 'done_on' | 'due_date'>): { due: boolean; done: boolean; percent: boolean } {
  const done = task.status !== 'open' || !!task.done_on;
  return { due: !!task.due_date, done, percent: !done && !!task.percent };
}
/** The one line a switch's notice adds (event-fix P1-3): what it took off, null when nothing. */
export function toEventLossText(task: Pick<TuTask, 'status' | 'percent' | 'done_on' | 'due_date'>): string | null {
  const l = toEventLoss(task);
  const parts = [l.due && '마감', l.done && '완료 표시', l.percent && '진행률'].filter(Boolean) as string[];
  if (!parts.length) return null;
  return parts.join('·') + (parts.at(-1) === '완료 표시' ? '를' : '을') + ' 뺐어요';
}
/**
 * The ops of one 할 일 → 일정 switch (DECISIONS 12/9 ②, memo §4; event-fix P1-2): an 일정 holds no 끝냄, 진행률 or 마감, so a
 * done, skipped or part-done task opens at 0 % (a past time then simply does not ring) and a 마감 goes (the morning summary
 * would call it due). The marker goes first (Codex 3차 FIX 1): it checks the 마감 and 끝냄 this screen saw before this
 * command's own ops mark them. Its 되돌리기 (store/undo.ts) is the kind's receipt undo first, then the 마감 and 끝냄 as they
 * were: one command, all or nothing. 일정 → 할 일 is the marker alone; 마감 and 끝냄 come back only through 되돌리기.
 */
export function toEventOps(task: TuTask, h: () => Head, end?: string): TuOp[] {
  const ops: TuOp[] = [kindOp(task, 'event', h(), end)];
  const loss = toEventLoss(task);
  if (loss.done || loss.percent) ops.push({ kind: 'task.set', id: task.id, ...h(), base: task.seq, group: 'done', value: { status: 'open', percent: 0, done_on: null } } as TuOp);
  if (loss.due) ops.push({ kind: 'task.set', id: task.id, ...h(), base: task.seq, group: 'due', value: { due_date: null } } as TuOp);
  return ops;
}
export function toTaskOps(task: TuTask, h: () => Head): TuOp[] {
  return [kindOp(task, 'task', h())];
}
registerLaterKind(KIND_KIND, decideKind);
