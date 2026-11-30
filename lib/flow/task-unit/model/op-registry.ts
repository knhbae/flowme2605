// G-02 ('하는 중' 1단계): task.ongoing is a known kind everywhere (wire, queue, undo), but its decision lives in
// model/ongoing.ts, loaded off the initial path (the preview UI's lazy chunk, the store's dynamic import, the server), which
// registers it here. Until then the device's own optimistic copy leaves the task as it is and the server decides.
import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuOngoingOp } from './ops';
import type { TuMark, TuTask } from './types';

export type TuLaterDecide = (row: TuTask | null | undefined, op: TuOngoingOp, mark: TuMark, stamp: string, ctx: TuDecisionContext) => TuDecision;
const decisions = new Map<string, TuLaterDecide>();
export function registerLaterKind(kind: string, decide: TuLaterDecide) { decisions.set(kind, decide); }
export function laterDecide(kind: string): TuLaterDecide | undefined { return decisions.get(kind); }
