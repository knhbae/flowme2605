// G-02 ('하는 중' 1단계): task.ongoing is a known kind everywhere (wire, queue, undo), but its decision lives in
// model/ongoing.ts, loaded off the initial path (the preview UI's lazy chunk, the store's dynamic import, the server), which
// registers it here. Until then the device's own optimistic copy leaves the task as it is and the server decides.
import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuKindOp, TuOngoingOp } from './ops';
import type { TuMark, TuTask } from './types';

export type TuLaterDecide = (row: TuTask | null | undefined, op: TuOngoingOp | TuKindOp, mark: TuMark, stamp: string, ctx: TuDecisionContext) => TuDecision;
const decisions = new Map<string, TuLaterDecide>();
/** Each kind registers its own decide (its op type); the caller passes that kind's op. */
export function registerLaterKind(kind: string, decide: (row: TuTask | null | undefined, op: never, mark: TuMark, stamp: string, ctx: TuDecisionContext) => TuDecision) { decisions.set(kind, decide as TuLaterDecide); }
export function laterDecide(kind: string): TuLaterDecide | undefined { return decisions.get(kind); }
