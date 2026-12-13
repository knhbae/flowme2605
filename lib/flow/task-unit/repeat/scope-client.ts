import { newOpId, newRepeatId } from '../model/ids';
import type { TuConflict, TuRows } from '../model/types';
import { normalizeClock } from './scope-plan';

export const REPEAT_SCOPE_SCHEMA = 'flowme-tu-repeat-scope/1' as const;
export const REPEAT_SCOPE_UNDO_SCHEMA = 'flowme-tu-repeat-scope-undo/1' as const;
export const REPEAT_SCOPE_ENDPOINT = '/api/alpha/tasks/repeat-scope' as const;

export type RepeatScopeSplitRequest = {
  schema: typeof REPEAT_SCOPE_SCHEMA;
  epoch: number;
  deviceId: string;
  requestId: string;
  repeatId: string;
  newRepeatId: string;
  baseSeq: number;
  occBaseSeq?: number;
  day: string;
  newTime: string | null;
  cursor?: number;
  clientAt: number;
};

export type RepeatScopeSplitValue =
  | {
      result: 'applied' | 'noop';
      replay: boolean;
      epoch: number;
      seq: number;
      oldRepeatId: string;
      newRepeatId: string | null;
      effectiveSplitDay: string;
      dayWasDone: boolean;
      carriedCount: number;
      relinkedTasksCount: number;
      carriedNotesCount: number;
      changed?: TuRows | null;
      pullNeeded?: boolean;
      conflicts?: TuConflict[];
    }
  | {
      result: 'rejected';
      reason: string;
      replay: boolean;
      epoch: number;
      seq: number;
    };

export type RepeatScopeSplitResponse =
  | { ok: true; value: RepeatScopeSplitValue }
  | {
      ok: false;
      reason:
        | 'invalid'
        | 'origin-denied'
        | 'signing-config'
        | 'unauthenticated'
        | 'not-enabled'
        | 'epoch-mismatch'
        | 'idempotency-conflict'
        | 'unavailable';
    };

export type RepeatScopeUndoRequest = {
  schema: typeof REPEAT_SCOPE_UNDO_SCHEMA;
  epoch: number;
  deviceId: string;
  requestId: string;
  undoRequestId: string;
  cursor?: number;
  clientAt: number;
};

export type RepeatScopeUndoValue =
  | {
      result: 'applied' | 'kept-other';
      replay: boolean;
      epoch: number;
      seq: number;
      restoredRepeatId: string | null;
      removedRepeatId: string | null;
      changed?: TuRows | null;
      pullNeeded?: boolean;
      conflicts?: TuConflict[];
    }
  | {
      result: 'rejected';
      reason: string;
      replay: boolean;
      epoch: number;
      seq: number;
    };

export type RepeatScopeUndoResponse =
  | { ok: true; value: RepeatScopeUndoValue }
  | {
      ok: false;
      reason:
        | 'invalid'
        | 'origin-denied'
        | 'signing-config'
        | 'unauthenticated'
        | 'not-enabled'
        | 'epoch-mismatch'
        | 'idempotency-conflict'
        | 'unavailable';
    };

export interface RepeatScopeTransport {
  split(request: RepeatScopeSplitRequest): Promise<RepeatScopeSplitResponse>;
  undo(request: RepeatScopeUndoRequest): Promise<RepeatScopeUndoResponse>;
}

export function buildRepeatScopeSplitRequest(params: {
  epoch: number;
  deviceId: string;
  repeatId: string;
  baseSeq: number;
  day: string;
  newTime: string | null;
  newRepeatId?: string;
  requestId?: string;
  occBaseSeq?: number;
  cursor?: number;
  clientAt?: number;
}): RepeatScopeSplitRequest {
  const req: RepeatScopeSplitRequest = {
    schema: REPEAT_SCOPE_SCHEMA,
    epoch: params.epoch,
    deviceId: params.deviceId,
    requestId: params.requestId ?? newOpId(),
    repeatId: params.repeatId,
    newRepeatId: params.newRepeatId ?? newRepeatId(),
    baseSeq: params.baseSeq,
    day: params.day,
    newTime: normalizeClock(params.newTime),
    clientAt: params.clientAt ?? Date.now(),
  };
  if (params.occBaseSeq !== undefined) req.occBaseSeq = params.occBaseSeq;
  if (params.cursor !== undefined) req.cursor = params.cursor;
  return req;
}

export function buildRepeatScopeUndoRequest(params: {
  epoch: number;
  deviceId: string;
  undoRequestId: string;
  requestId?: string;
  cursor?: number;
  clientAt?: number;
}): RepeatScopeUndoRequest {
  const req: RepeatScopeUndoRequest = {
    schema: REPEAT_SCOPE_UNDO_SCHEMA,
    epoch: params.epoch,
    deviceId: params.deviceId,
    requestId: params.requestId ?? newOpId(),
    undoRequestId: params.undoRequestId,
    clientAt: params.clientAt ?? Date.now(),
  };
  if (params.cursor !== undefined) req.cursor = params.cursor;
  return req;
}

type ScopeRequest = RepeatScopeSplitRequest | RepeatScopeUndoRequest;

// Use the same owner-bound, token-refreshing endpoint transport as other task writes.
// A lost answer gets one retry of the identical request, including both generated IDs.
export function repeatScopeTransport(send: (req: ScopeRequest) => Promise<unknown>): RepeatScopeTransport {
  async function post(req: ScopeRequest) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const reply = await send(req) as RepeatScopeSplitResponse | RepeatScopeUndoResponse;
        if (reply?.ok === false) return reply;
        if (reply?.ok && reply.value?.epoch === req.epoch && Number.isSafeInteger(reply.value.seq) &&
            (req.schema === REPEAT_SCOPE_SCHEMA
              ? ['applied', 'noop', 'rejected'].includes(reply.value.result) &&
                (reply.value.result === 'rejected' || ('oldRepeatId' in reply.value && reply.value.oldRepeatId === req.repeatId &&
                  (reply.value.result === 'noop' || reply.value.newRepeatId === req.newRepeatId)))
              : ['applied', 'kept-other', 'rejected'].includes(reply.value.result))) return reply;
      } catch { /* The first attempt may already have committed. */ }
    }
    return { ok: false, reason: 'unavailable' } as const;
  }
  return {
    split: req => post(req) as Promise<RepeatScopeSplitResponse>,
    undo: req => post(req) as Promise<RepeatScopeUndoResponse>,
  };
}

export async function executeRepeatScopeSplit(
  request: RepeatScopeSplitRequest,
  transport: RepeatScopeTransport,
): Promise<RepeatScopeSplitResponse> {
  return transport.split(request);
}

export async function executeRepeatScopeUndo(
  request: RepeatScopeUndoRequest,
  transport: RepeatScopeTransport,
): Promise<RepeatScopeUndoResponse> {
  return transport.undo(request);
}
