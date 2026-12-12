// 다시 시도 of a held command (Codex 11/30, ON release): the originals first, then fresh ones only if they were not applied.
// A held command may already be applied on the server under its original opIds (another tab — an older build — resent the
// batch with a payload it rewrote, and the server answered idempotency-conflict). Resending the originals unchanged is safe:
// the server answers an applied one from its receipt (no second apply, no rebase over a newer change), applies one that
// never arrived, and rejects one it never applied. Only that rejection turns into the fresh retry (new opIds, current bases).
import { isStage3 } from '../model/stage3';
import { groupValue } from '../model/groups';
import type { TuOp } from '../model/ops';
import type { TuDayRecord, TuTask } from '../model/types';
import type { Snapshot } from './idb';
import { value } from './memory-store';
import { freshOps } from './outbox';
import { snapGuardNow } from './link-rule';

/**
 * The fresh retry of a held command. With the link kit loaded, what the link rule added and what a snap assumed are worked
 * out again from the server's copy (store/snap-guard retryWithRule: a date picked by hand is never written over); without
 * it, the rule's ops of the first try are left out (nothing is moved by an old count).
 */
export const retryOps = (s: Snapshot, ops: readonly TuOp[], now: number): TuOp[] =>
  snapGuardNow()?.retryWithRule(s, ops, now, freshRetryOps) ?? freshRetryOps(s, ops.filter(op => !s.meta.ruleOps?.includes(op.opId)), now);

/** The fresh retry: new opIds, bases and values as the device holds them now (the earlier 다시 시도 rule). */
export function freshRetryOps(s: Snapshot, ops: readonly TuOp[], now: number): TuOp[] {
  const moved = new Set(ops.flatMap(op => op.kind === 'task.move' ? [op.id] : []));
  return freshOps(ops, now).map(op => {
    // A refused move's extra is deliberately absent from the local row. Retry the submitted
    // value with its observed base so it cannot overwrite a newer edit from another device.
    if (op.kind === 'task.set' && op.group === 'extra' && moved.has(op.id)) return op;
    // A block op keeps the slot it saw (fix1 P0-2, fix3): a fresh retry never deletes, or brings back over, a block someone
    // moved since.
    if (op.kind === 'block.delete' || op.kind === 'block.put') return op;
    // r4 rule 2 (Codex r3 P0-01): a delete goes again with the base it was made with (an undo's delete keeps base 0), so a
    // retry never wins over another device's later change (a block) that refused it first. A command with a series op has
    // no 다시 시도 at all (r5 rule 3, model/store-port heldRetryable).
    if (op.kind === 'task.delete' || op.kind === 'folder.delete') return op;
    if (op.kind === 'folder.set' || isStage3(op) && 'base' in op) return { ...op, base: s.meta.cursor };
    const row = value<TuTask>(s, 'task', op.id);
    if (op.kind === 'task.set' && row) return { ...op, base: row.seq, value: groupValue(row, op.group) } as TuOp;
    if (op.kind === 'record.put') { const rec = value<TuDayRecord>(s, 'record', op.id + '|' + op.day); return { ...op, base: Math.max(row?.seq ?? 0, rec?.seq ?? 0) }; }
    return 'base' in op && row ? { ...op, base: row.seq } : op;
  });
}
