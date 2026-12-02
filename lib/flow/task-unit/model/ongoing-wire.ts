// '하는 중' 1단계: what the queue needs to know about task.ongoing on the initial path (kind, send gate, undo op). Its shape
// check is model/wire.ts; its decision is model/ongoing.ts (loaded later, see op-registry.ts).
import { ONGOING_WRITE } from './ongoing-read';
import type { TuOngoingOp, TuOp } from './ops';
import type { TuTask, TuWhen } from './types';

/** Send gate: with the switch off the command stays in the outbox (it is never dropped). */
export function gateOngoingOpForSend(op: TuOp, writeOngoing = ONGOING_WRITE): TuOp | null {
  return !writeOngoing && op.kind === 'task.ongoing' ? null : op;
}
/** The inverse a device queues for its own task.ongoing (store/undo.ts). */
export function ongoingUndoOp(op: TuOngoingOp, row: TuTask | undefined, now: number, opId: string, today: string): TuOngoingOp | undefined {
  if (op.action === 'undo') return undefined;
  return { kind: 'task.ongoing', id: op.id, at: now, opId, base: row?.seq ?? op.base, today, action: 'undo', undoOf: op.opId };
}
/** The dated place a '하는 중' return puts a task in (a date set by hand, compute/linked-dates.ts), or null for any other op. */
export function ongoingReturnTo(op: TuOp): TuWhen | null {
  return op.kind === 'task.ongoing' && op.action === 'return' ? op.to : null;
}
