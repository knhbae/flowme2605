// Commands added after the initial TU bundle was fixed (G-02, '하는 중' 1단계): their shape check, decision and undo live in
// a module loaded later (the preview UI's lazy chunk, the store's dynamic import, the server), which registers them here.
// The initial path knows no kind name: an op whose kind is neither built in nor registered waits in the outbox.
import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuOngoingOp, TuOp } from './ops';
import type { TuMark, TuTask } from './types';

/** The commands this registry serves (types only; erased at runtime). */
export type TuLaterOp = TuOngoingOp;
export type TuLaterKind = {
  isOp(x: unknown): boolean;
  decide(row: TuTask | null | undefined, op: TuLaterOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision;
  /** The device's own undo of op, or none. */
  inverse?(op: TuLaterOp, row: TuTask | undefined, now: number, opId: string): TuOp | undefined;
};
const kinds = new Map<string, TuLaterKind>();
export function registerLaterKind(kind: string, ext: TuLaterKind) { kinds.set(kind, ext); }
export function laterKind(kind: unknown): TuLaterKind | undefined { return typeof kind === 'string' ? kinds.get(kind) : undefined; }
/** A registered later command (its module is loaded). */
export function isLaterOp(op: { kind: string }): op is TuLaterOp { return kinds.has(op.kind); }
