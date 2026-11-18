import { newBatchId, newCmdId, newOpId } from '../model/ids';
import { TU_BATCH_TARGET_BYTES, TU_REQUEST_MAX_BYTES } from '../model/limits';
import type { TuBatch, TuCommand, TuOp, TuOpResult } from '../model/ops';
import { isTuOp } from '../model/wire';
import type { Queued, Snapshot } from './idb';

const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

export function enqueue(s:Snapshot, ops:readonly TuOp[], now:number, merge = true): Queued {
  const op = ops[0];
  if (!ops.length || ops.length > 500) throw new RangeError('command size');
  if (merge && ops.length === 1 && op.kind === 'task.set') {
    const previous = [...s.outbox.values()].reverse().find(cmd=>cmd.ops.some(o=>o.id===op.id));
    const old = previous?.ops[0];
    if (previous && !previous.batchId && previous.ops.length===1 && old?.kind==='task.set' && old.group===op.group) {
      const combined = {...previous,ops:[{...op,base:old.base}]};
      s.outbox.set(previous.key,combined);
      return combined;
    }
  }
  const q = {key:++s.meta.serial,cmdId:newCmdId(),ops:[...ops],createdAt:now};
  s.outbox.set(q.key,q);
  return q;
}
export function nextBatch(s: Snapshot, now = Date.now()): TuBatch | null {
  if (s.meta.batch) {
    if (bytes({kind:'apply',batch:s.meta.batch}) <= TU_REQUEST_MAX_BYTES) return s.meta.batch;
    // A legacy batch above the HTTP ceiling could never have reached apply.
    // Repack its commands with their original operation IDs.
    for (const [key,q] of s.outbox) {
      if (q.batchId === s.meta.batch.batchId) s.outbox.set(key,{...q,batchId:undefined});
    }
    s.meta.batch=null;
  }
  const commands: TuCommand[] = [];
  const batchId = newBatchId();
  const batch: TuBatch = {schema:'flowme-tu-batch/1',epoch:s.meta.epoch,deviceId:s.meta.deviceId,batchId,cursor:s.meta.cursor,commands};
  const overhead = bytes({kind:'apply',batch});
  let size = overhead;
  let count = 0;
  for (const q of [...s.outbox.values()].sort((a,b)=>a.key-b.key)) {
    if (commands.length >= 200) break;
    const command = {cmdId:q.cmdId,ops:q.ops};
    const commandSize = bytes(command);
    const invalid = !q.ops.length || q.ops.length > 500 || !q.ops.every(isTuOp);
    const reason = invalid ? 'shape' : overhead + commandSize > TU_BATCH_TARGET_BYTES ? 'limit' : null;
    if (reason) {
      s.held.set(q.cmdId,{cmdId:q.cmdId,key:q.key,ops:q.ops,reason,heldAt:now});
      s.outbox.delete(q.key);
      continue;
    }
    const nextSize = size + commandSize + (commands.length ? 1 : 0);
    if (count + q.ops.length > 500 || nextSize > TU_BATCH_TARGET_BYTES) break;
    size = nextSize;
    count += q.ops.length;
    s.outbox.set(q.key,{...q,batchId});
    commands.push(command);
  }
  if (!commands.length) return null;
  return s.meta.batch = batch;
}

function cell(op: TuOp): string {
  const field = op.kind === 'task.set' ? op.group :
    op.kind === 'task.delete' || op.kind === 'task.restore' ? 'lifecycle' : op.kind;
  return JSON.stringify([op.id,field]);
}

export function supersedeHeld(s:Snapshot, saved:Queued) {
  if (!s.held.size) return;
  const cells = new Set(saved.ops.map(cell));
  for (const [cmdId,held] of s.held) {
    if (held.previousEpoch || held.key >= saved.key) continue;
    const obsolete = held.ops.filter(op => cells.has(cell(op))).map(op=>op.opId);
    if (obsolete.length) s.held.set(cmdId,{...held,superseded:[...new Set([...(held.superseded ?? []),...obsolete])]});
  }
}
export function completeReceipt(batch:TuBatch, results:readonly TuOpResult[],ordered=false): boolean {
  const orderedIds=batch.commands.flatMap(c=>c.ops.map(op=>op.opId));
  if(ordered)return orderedIds.length===results.length && results.every((r,i)=>r.opId===orderedIds[i]);
  const ids = new Set(orderedIds);
  const actual = new Set(results.map(r=>r.opId));
  return ids.size===orderedIds.length && ids.size===results.length && actual.size===results.length && [...ids].every(id=>actual.has(id));
}
export function keepPending(s:Snapshot,reason:string,now:number,previousEpoch=false) {
  for (const q of s.outbox.values()) s.held.set(q.cmdId,{cmdId:q.cmdId,key:q.key,ops:q.ops,reason,heldAt:now,previousEpoch});
  s.outbox.clear();
  s.meta.batch=null;
}
export function freshOps(ops:readonly TuOp[], now:number): TuOp[] {
  const ids = new Map(ops.map(op=>[op.opId,newOpId()]));
  return ops.map(op=>({...op,opId:ids.get(op.opId)!,at:now,
    ...(op.kind==='task.move' && op.undoOf && ids.has(op.undoOf) ? {undoOf:ids.get(op.undoOf)!} : {})}));
}
