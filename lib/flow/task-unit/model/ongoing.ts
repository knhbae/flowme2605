// '하는 중' 1단계 (ONGOING-STEP1-DESIGN.md, reduced scope of 11/27): the command, task.ongoing. A task that runs over many
// days with no do-date; the state lives in tu_tasks_v1.ext.ongoing (no new columns or tables). Loaded only from the preview
// UI's lazy chunk, the store's dynamic import (switch on) and the server, never on the initial TU path (G-02); importing it
// registers the command (model/op-registry.ts). The read side is model/ongoing-read.ts.
// The 3-day / 14-day nudges, the 6th-item notice and their offer_seen storage are step 2 and absent here.
import { addDays, isTuDate, localToday } from '../compute/dates';
import { sameValue } from './goal';
import { groupValue } from './groups';
import { registerLaterKind } from './op-registry';
import { readOngoing, withoutOngoing, ONGOING_WRITE, type TuOngoing, type TuOngoingEffect, type TuOngoingState } from './ongoing-read';
import { wireChecks } from './wire';
import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuOngoingOp, TuOp, TuRejectReason } from './ops';
import type { TuJson, TuJsonObject, TuMark, TuTask, TuWhen } from './types';

export * from './ongoing-read';
export const ONGOING_KIND = 'task.ongoing' as const;

function withOngoing(ext: TuJsonObject, ongoing: TuOngoing | null): TuJsonObject {
  return ongoing ? { ...ext, ongoing: ongoing as unknown as TuJson } : withoutOngoing(ext);
}
const sameWhen = (a: TuWhen, b: TuWhen) => a.do_unit === b.do_unit && a.do_date === b.do_date &&
  (a.do_time ?? null)?.slice(0, 5) === (b.do_time ?? null)?.slice(0, 5);
const stateOf = (row: TuTask): TuOngoingState =>
  ({ when: groupValue(row, 'when'), sort_key: row.sort_key, first_date: row.first_date, ongoing: readOngoing(row.ext) });

/** The wire shape (model/wire.ts asks the registry): return carries a dated place and its order; undo carries undoOf. */
export function isOngoingOp(x: unknown): x is TuOngoingOp {
  const c = wireChecks;
  if (!c.object(x) || x.kind !== ONGOING_KIND) return false;
  const action = x.action;
  const extra = action === 'return' ? ['to', 'sort_key'] : action === 'undo' ? ['undoOf'] : [];
  if (!['start', 'pause', 'resume', 'return', 'undo'].includes(String(action))) return false;
  const keys = ['opId', 'kind', 'id', 'at', 'base', 'today', 'action', ...extra];
  if (Object.keys(x).length !== keys.length || !keys.every(k => Object.hasOwn(x, k))) return false;
  if (!c.token(x.opId) || !c.id(x.id) || !c.millis(x.at) || !c.nat(x.base) || !isTuDate(x.today)) return false;
  if (action === 'return') return c.when(x.to) && (x.to as { do_unit: string }).do_unit !== 'none' && c.order(x.sort_key);
  return action !== 'undo' || c.token(x.undoOf);
}

/**
 * task.ongoing, decided the same way on the device (optimistic), in the memory backend and in SQL
 * (flowme_private.tu_task_ongoing_op_v1, 20261130120000):
 * - start: an open top-level task leaves its date (when → none; the time and its notice go), keeps its deadline, goal,
 *   memo, folder, subtasks and records. Already 하는 중: noop. Another device moved it since base: kept-other.
 * - pause / resume: mode only (resume renews active_since). Not 하는 중 (someone returned it): kept-other.
 * - return: back to an ordinary task on the picked date (to, sort_key); the records stay. Not 하는 중: kept-other.
 * - undo (undoOf): only while the placement and state are still what the command left (kept-other otherwise). It puts back
 *   only the fields the command changed, each only while it still holds the command's value: an order another device set
 *   since stays (Codex 11/30). Records and notes written meanwhile are never touched. A resent op answers as before.
 */
export function decideOngoing(row: TuTask | null | undefined, op: TuOngoingOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision {
  const rejected = (reason: TuRejectReason): TuDecision => ({ result: 'rejected', reason });
  if (ctx.ongoingAllowed === false) return rejected('shape');
  if (op.today > addDays(stamp.slice(0, 10), 1)) return rejected('today');
  if (!row || row.deleted_at !== null) return rejected('missing');
  const before = stateOf(row), current = before.ongoing;
  const whenMark = row.groups.when;
  const movedByOther = !!whenMark && whenMark.s > op.base && whenMark.d !== mark.d;
  const update = { seq: mark.s, updated_at: stamp };
  const put = (patch: Partial<TuTask>, ongoing: TuOngoing | null, action: TuOngoingEffect['action'], undoOf?: string): TuDecision => {
    const next: TuTask = { ...row, ...patch, ext: withOngoing(row.ext, ongoing), ...update };
    const whenChanged = !sameWhen(before.when, groupValue(next, 'when'));
    const orderChanged = next.sort_key !== row.sort_key;
    if (whenChanged || orderChanged) next.groups = { ...row.groups, ...(whenChanged ? { when: mark } : {}), ...(orderChanged ? { order: mark } : {}) };
    return undoOf ? { result: 'applied', row: next, undoneOngoing: undoOf } : { result: 'applied', row: next, ongoingEffect: { action, before, after: stateOf(next) } };
  };
  switch (op.action) {
    case 'start': {
      if (row.parent_id !== null || row.status !== 'open') return rejected('shape');
      if (current) return { result: 'noop' };
      if (movedByOther || ctx.getOpenConflict?.(row.id, 'when')) return { result: 'kept-other' };
      const ongoing: TuOngoing = { mode: 'active', started_on: row.first_date ?? row.do_date ?? op.today, active_since: op.today };
      return put({ do_unit: 'none', do_date: null, do_time: null }, ongoing, 'start');
    }
    case 'pause': {
      if (!current) return { result: 'kept-other' };
      if (current.mode === 'paused') return { result: 'noop' };
      return put({}, { ...current, mode: 'paused', paused_on: op.today }, 'pause');
    }
    case 'resume': {
      if (!current) return { result: 'kept-other' };
      if (current.mode === 'active') return { result: 'noop' };
      const { paused_on: _p, ...rest } = current;
      return put({}, { ...rest, mode: 'active', active_since: op.today }, 'resume');
    }
    case 'return': {
      if (!current || movedByOther) return { result: 'kept-other' };
      const to = op.to;
      return put({ do_unit: to.do_unit, do_date: to.do_date, do_time: to.do_time, sort_key: op.sort_key,
        first_date: row.first_date ?? to.do_date }, null, 'return');
    }
    case 'undo': {
      const prior = ctx.getOngoing?.(op.undoOf);
      if (!prior || prior.id !== row.id || (prior.device && prior.device !== mark.d) || prior.undone ||
        (prior.result !== 'applied' && prior.result !== 'revived')) return rejected('undo-missing');
      const { before: b, after: a, action } = prior.effect;
      // The device's own store applies the undo and the server's answer settles it (as record.put's undo).
      if (!ctx.optimistic && (!sameWhen(before.when, a.when) || !sameValue(current, a.ongoing))) return { result: 'kept-other' };
      // A field goes back only if the command changed it and it still holds what the command wrote.
      const back = <K extends 'sort_key' | 'first_date'>(k: K): TuTask[K] => b[k] !== a[k] && row[k] === a[k] ? b[k] as TuTask[K] : row[k];
      const when = sameWhen(b.when, a.when) ? {} : { ...b.when };
      return put({ ...when, sort_key: back('sort_key'), first_date: back('first_date') }, b.ongoing, action, op.undoOf);
    }
  }
}

/** The inverse a device queues for its own task.ongoing (store/undo.ts, through the registry). */
export function ongoingUndoOp(op: TuOngoingOp, row: TuTask | undefined, now: number, opId: string, today: string): TuOngoingOp | undefined {
  if (op.action === 'undo') return undefined;
  return { kind: ONGOING_KIND, id: op.id, at: now, opId, base: row?.seq ?? op.base, today, action: 'undo', undoOf: op.opId };
}

type Head = { opId: string; at: number; today: string };
/** 하는 중으로 (the … menu). */
export function startOngoingOp(task: Pick<TuTask, 'id' | 'seq'>, h: Head): TuOngoingOp {
  return { kind: ONGOING_KIND, id: task.id, base: task.seq, action: 'start', ...h };
}
export function pauseOngoingOp(task: Pick<TuTask, 'id' | 'seq'>, h: Head, resume = false): TuOngoingOp {
  return { kind: ONGOING_KIND, id: task.id, base: task.seq, action: resume ? 'resume' : 'pause', ...h };
}
/** 일반 할 일로: an ordinary task again, on the picked day (or week / month bucket). */
export function returnOngoingOp(task: Pick<TuTask, 'id' | 'seq'>, to: TuWhen, sortKey: string, h: Head): TuOngoingOp {
  if (to.do_unit === 'none') throw new RangeError('날짜를 골라 주세요.');
  return { kind: ONGOING_KIND, id: task.id, base: task.seq, action: 'return', to, sort_key: sortKey, ...h };
}
/** Send gate: with the switch off the command stays in the outbox (it is never dropped). */
export function gateOngoingOpForSend(op: TuOp, writeOngoing = ONGOING_WRITE): TuOp | null {
  return !writeOngoing && op.kind === ONGOING_KIND ? null : op;
}

registerLaterKind(ONGOING_KIND, {
  isOp: isOngoingOp,
  decide: decideOngoing,
  inverse: (op, row, now, opId) => ongoingUndoOp(op, row, now, opId, localToday()),
});
