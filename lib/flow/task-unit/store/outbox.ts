import { redirectedOps } from './folder-recovery';
import { newBatchId, newCmdId, newOpId } from '../model/ids';
import { TU_BATCH_TARGET_BYTES, TU_REQUEST_MAX_BYTES } from '../model/limits';
import type { TuBatch, TuCommand, TuOp, TuOpResult } from '../model/ops';
import { activeHeldOps } from '../model/store-port';
import { isTuOp } from '../model/wire';
import type { Held, Queued, Snapshot } from './idb';

const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
// These reject a new task's fields or placement. An identity collision is a separate failure.
const createDraftReasons = new Set(['shape','id','parent-missing','parent-cycle','folder-missing','date','limit']);

export function enqueue(s:Snapshot, ops:readonly TuOp[], now:number, merge = true): Queued {
  if (!ops.length || ops.length > 500) throw new RangeError('command size');
  const {ops:placed,unfiled}=redirectedOps(ops,s.meta.folderRedirects);
  const op=placed[0];
  if (merge && ops.length === 1 && op.kind === 'task.set') {
    const previous = [...s.outbox.values()].reverse().find(cmd=>cmd.ops.some(o=>o.id===op.id));
    const old = previous?.ops[0];
    if (previous && !previous.batchId && previous.ops.length===1 && old?.kind==='task.set' && old.group===op.group) {
      const combined = {...previous,unfiled,ops:[{...op,base:old.base}]};
      s.outbox.set(previous.key,combined);
      return combined;
    }
  }
  const q = {key:++s.meta.serial,cmdId:newCmdId(),ops:placed,createdAt:now,...(unfiled?{unfiled}:{})};
  s.outbox.set(q.key,q);
  return q;
}
export function holdRejected(s:Snapshot, q:Queued, reason:string, now:number) {
  let latest:Held = {cmdId:q.cmdId,key:q.key,ops:q.ops,reason,heldAt:now};
  const edit = q.ops[0];
  if (q.ops.length === 1 && reason === 'missing' && edit?.kind === 'task.set' && edit.group === 'title') {
    // The title was queued while its create was in flight. Both now have a definitive rejection.
    const previous = [...s.held.values()].filter(h => !h.previousEpoch && h.key < q.key &&
      activeHeldOps(h).some(op => op?.id === edit.id)).sort((a,b)=>b.key-a.key)[0];
    const create = previous?.ops[0];
    if (previous?.ops.length === 1 && !previous.superseded?.length && createDraftReasons.has(previous.reason) &&
        create?.kind === 'task.put') {
      latest = {...latest,reason:previous.reason,ops:[{...create,opId:newOpId(),at:edit.at,row:{...create.row,title:edit.value.title}}]};
    }
  }
  const put = latest.ops[0];
  // Only a standalone rejected create can replace another draft in full.
  // Other commands may contain independent edits that must remain recoverable.
  if (latest.ops.length === 1 && put?.kind === 'task.put' && typeof put.id === 'string' && put.id.trim() &&
      createDraftReasons.has(latest.reason)) {
    for (const [cmdId,held] of s.held) {
      const old = held.ops[0];
      if (held.previousEpoch || held.superseded?.length || held.reason !== latest.reason || held.ops.length !== 1 ||
          old?.kind !== 'task.put' || old.id !== put.id) continue;
      if (held.key > latest.key) latest = held;
      s.held.delete(cmdId);
    }
  }
  s.held.set(latest.cmdId,latest);
  s.outbox.delete(q.key);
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
      holdRejected(s,q,reason,now);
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
  const field = op.kind==='occ.put' ? JSON.stringify(['occurrence',op.day,Object.keys(op.value).sort(),op.value.item?.id]) : op.kind==='record.put' ? 'progress:'+op.day : op.kind === 'task.set' ? op.group :
    op.kind === 'task.delete' || op.kind === 'task.restore' ? 'lifecycle' : op.kind;
  return JSON.stringify([op.id,field]);
}

export function supersedeHeld(s:Snapshot, saved:Queued) {
  if (!s.held.size) return;
  const cells = new Set(saved.ops.filter(op=>op.kind!=='folder.set').map(cell));
  const folderFields=new Map<string,Set<string>>();
  for(const op of saved.ops)if(op.kind==='folder.set'){
    const fields=folderFields.get(op.id)??new Set<string>();
    for(const k of Object.keys(op.value))fields.add(k);
    folderFields.set(op.id,fields);
  }
  for (const [cmdId,held] of s.held) {
    if (held.previousEpoch || held.key >= saved.key) continue;
    const obsolete = held.ops.filter(op => cells.has(cell(op))).map(op=>op.opId);
    const supersededFields={...held.supersededFields};
    let partial=false;
    for(const op of held.ops)if(op.kind==='folder.set' && folderFields.has(op.id)){
      const names=Object.keys(op.value);
      const matched=names.filter(k=>folderFields.get(op.id)!.has(k)||supersededFields[op.opId]?.includes(k));
      if(matched.length===names.length)obsolete.push(op.opId);
      else if(matched.length){supersededFields[op.opId]=matched;partial=true;}
    }
    if (obsolete.length || partial) s.held.set(cmdId,{...held,...(partial?{supersededFields}:{}),superseded:[...new Set([...(held.superseded ?? []),...obsolete])]});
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
    ...((op.kind==='task.move'||op.kind==='record.put'||op.kind==='conflict.reopen'||op.kind==='stage3.undo') && op.undoOf && ids.has(op.undoOf) ? {undoOf:ids.get(op.undoOf)!} : {})}));
}
