import { newBatchId, newCmdId, newOpId } from '../model/ids';
import type { TuBatch, TuCommand, TuOp, TuOpResult } from '../model/ops';
import type { Queued, Snapshot } from './idb';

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
export function nextBatch(s: Snapshot): TuBatch | null {
  if (s.meta.batch) return s.meta.batch;
  const commands: TuCommand[] = [];
  const batchId = newBatchId();
  let count = 0;
  for (const q of s.outbox.values()) {
    if (commands.length >= 200 || count + q.ops.length > 500) break;
    count += q.ops.length;
    s.outbox.set(q.key,{...q,batchId});
    commands.push({cmdId:q.cmdId,ops:q.ops});
  }
  if (!commands.length) return null;
  return s.meta.batch = {schema:'flowme-tu-batch/1',epoch:s.meta.epoch,deviceId:s.meta.deviceId,batchId,cursor:s.meta.cursor,commands};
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
