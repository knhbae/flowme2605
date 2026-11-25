import { isStage3 } from '../model/stage3';
import { detachedUndoBatch } from '../compute/trash';
import { groupValue } from '../model/groups';
import { folderField } from '../model/folders';
import { newCmdId, newOpId } from '../model/ids';
import type { TuFolderPatch, TuOp } from '../model/ops';
import type { TuFolder, TuTask } from '../model/types';
import type { Inverse, Snapshot } from './idb';
import { localOp, value } from './memory-store';
import { activeHeldOps,type TuCommandUndoTarget } from '../model/store-port';

/** A delayed button can undo an older command if newer work did not touch that command's rows. */
export function commandUndoIndex(s:Snapshot,target:TuCommandUndoTarget){
  const index=s.meta.undo.findLastIndex(entry=>entry.firstOpId===target.firstOpId);
  if(index<0 || [...s.held.values()].some(cmd=>activeHeldOps(cmd).some(op=>op.opId===target.firstOpId)))return -1;
  const rows=new Set(s.meta.undo[index].ops.map(op=>op.id));
  const later=s.meta.undo.slice(index+1);
  if(later.some(entry=>entry.ops.some(op=>rows.has(op.id) || rows.has(value<TuTask>(s,'task',op.id)?.parent_id??''))))return -1;
  return index;
}

function inverseFor(op:TuOp, row:TuTask | undefined, folder:TuFolder|undefined, now:number): TuOp | undefined {
  const h = {id:op.id,at:now,opId:newOpId()};
  if(isStage3(op) && op.kind!=='trash.purge' && op.kind!=='stage3.undo')return {...h,kind:'stage3.undo',undoOf:op.opId};
  if (op.kind==='task.put') return {...h,kind:'task.delete',deleteBatch:newCmdId(),base:0};
  if(op.kind==='conflict.resolve')return {...h,kind:'conflict.reopen',undoOf:op.opId};
  if(op.kind==='folder.put'||op.kind==='folder.restore')return {...h,kind:'folder.delete',deleteBatch:newCmdId(),base:folder?.seq??0,withTasks:false};
  if(op.kind==='folder.delete')return {...h,kind:'folder.restore',deleteBatch:op.deleteBatch};
  if(op.kind==='folder.set' && folder){
    const prior=Object.fromEntries((Object.keys(op.value) as (keyof TuFolderPatch)[]).map(k=>[k,folderField(folder,k)]));
    return {...h,kind:'folder.set',base:folder.seq,value:prior};
  }
  if (!row) return;
  switch(op.kind) {
    case 'record.put':return {...h,kind:'record.put',base:op.base,day:op.day,percent:row.percent,undoOf:op.opId};
    case 'task.set': return {...h,kind:'task.set',group:op.group,value:groupValue(row,op.group),base:row.seq} as TuOp;
    case 'task.move': return {...h,kind:'task.move',to:groupValue(row,'when'),sort_key:row.sort_key,base:row.seq,today:op.today,undoOf:op.opId};
    case 'task.delete': return {...h,kind:'task.restore'};
    case 'task.restore': return {...h,kind:'task.delete',deleteBatch:newCmdId(),base:row.seq};
  }
}
export function applyLocal(s:Snapshot,ops:readonly TuOp[],now:number,logUndo:boolean,edit?:string) {
  const inverse:Inverse = {ops:[],...(logUndo?{firstOpId:ops[0]?.opId}:{}),...(edit?{edit}:{})};
  const detached=new Map<string,string>();
  for(const op of ops)if(op.kind==='occ.put'&&op.value.status==='detached'&&op.value.detached_task_id)
    detached.set(op.value.detached_task_id,detachedUndoBatch(op.opId));
  // 기록 종류 v3 r7 (Neon audit P1-6): a task this command makes goes back by its delete alone. Undoing what the same command
  // then wrote on it (a record, a check) is not needed, and the server would count those writes as later changes.
  const created=new Set<string>();
  for (const op of ops) {
    const row = value<TuTask>(s,'task',op.id);
    const madeHere=op.kind!=='task.put' && created.has(op.id);
    if(op.kind==='task.put' && !row)created.add(op.id);
    const back = madeHere ? undefined : inverseFor(op,row,value<TuFolder>(s,'folder',op.id),now);
    if(op.kind==='task.put'&&back?.kind==='task.delete'){
      const batch=detached.get(op.id)??(op.row.parent_id?detached.get(op.row.parent_id):undefined);
      if(batch)back.deleteBatch=batch;
    }
    const result=localOp(s,op,now);
    if (back && result.result!=='noop' && result.result!=='rejected') inverse.ops.unshift(back);
    if(result.s3Effect)(inverse.s3??=[]).push({opId:op.opId,effect:result.s3Effect});
    if(op.kind==='task.move' && result.effect)(inverse.moves??=[]).push({id:op.opId,effect:result.effect});
    if(op.kind==='record.put' && result.progressEffect)(inverse.progress??=[]).push({opId:op.opId,id:op.id,device:s.meta.deviceId,effect:result.progressEffect});
    if(op.kind==='conflict.resolve' && result.resolutionEffect)(inverse.resolutions??=[]).push({opId:op.opId,effect:result.resolutionEffect});
  }
  if (logUndo && inverse.ops.length && (!edit || s.meta.undo.at(-1)?.edit!==edit)) s.meta.undo=[...s.meta.undo,inverse].slice(-100);
}
