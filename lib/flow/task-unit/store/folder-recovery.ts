import { folderField,normalizedFolderTitle } from '../model/folders';
import { newCmdId,newOpId } from '../model/ids';
import { isSeriesOp } from '../model/anchor-series';
import type { TuFolderPatch,TuFolderPutOp,TuOp } from '../model/ops';
import type { TuFolder } from '../model/types';
import type { Held,Inverse,Queued,Snapshot } from './idb';

type Redirects=Record<string,string|null>;
const folderRef=(op:TuOp)=>op.kind==='task.put'?op.row.folder_id:
  op.kind==='task.set' && op.group==='folder'?op.value.folder_id:undefined;
const assignFolder=(op:TuOp,id:string|null):TuOp=>op.kind==='task.put'?{...op,row:{...op.row,folder_id:id}}:
  op.kind==='task.set' && op.group==='folder'?{...op,value:{folder_id:id}}:op;
export function redirectedTaskFolder(op:TuOp,redirects:Redirects|undefined):TuOp{
  const ref=folderRef(op);
  return ref && redirects && Object.hasOwn(redirects,ref)?assignFolder(op,redirects[ref]):op;
}
export function redirectedOps(ops:readonly TuOp[],redirects:Redirects|undefined){
  let unfiled:string|undefined;
  const placed=ops.map(op=>{
    const next=redirectedTaskFolder(op,redirects);
    if(next!==op && folderRef(next)===null)unfiled=next.id;
    return next;
  });
  return {ops:placed,unfiled};
}
function confirmedFolders(s:Snapshot,incoming:readonly TuFolder[]){
  const folders=new Map<string,TuFolder>();
  for(const r of s.rows.values())if(r.kind==='folder'){
    const row=(r.local?r.local.server:r.value) as TuFolder|null;
    if(row)folders.set(row.id,row);
  }
  for(const f of incoming)folders.set(f.id,f);
  return folders;
}
function remainingProperties(create:TuFolderPutOp,target:TuFolder|undefined){
  return (Object.keys(create.row) as (keyof TuFolderPatch)[]).some(k=>{
    if(k==='title'||k==='sort_key')return false;
    const desired=create.row[k];
    if(desired==null || desired===false || k==='color' && desired==='indigo' || k==='icon' && desired==='folder')return false;
    return !target || folderField(target,k)!==desired;
  });
}
function redoRef(op:TuOp,ids:ReadonlyMap<string,string>):TuOp{
  return 'undoOf' in op && op.undoOf && ids.has(op.undoOf)?{...op,undoOf:ids.get(op.undoOf)!}:op;
}
/** The rejected command cannot have committed. Reuse its entity IDs and original edit times,
 * replace just its receipt IDs, and preserve its place before later edits in the outbox. */
export function recoverFolderCommands(s:Snapshot,incoming:readonly TuFolder[],now:number){
  // r4 rule 2 (Codex r3 P1-08): a command on a series is never rewritten here (no split, no new opIds); it stays whole.
  const eligible=[...s.held.values()].filter(h=>!h.previousEpoch && !h.source && !h.superseded?.length && !h.supersededFields && !h.series && !h.ops.some(isSeriesOp))
    .sort((a,b)=>a.key-b.key);
  if(!eligible.some(h=>h.reason==='folder-name'||h.reason==='folder-missing'))return;
  const folders=confirmedFolders(s,incoming);
  const redirects:Redirects={...s.meta.folderRedirects};
  const claims=new Map<string,TuFolderPutOp>();
  for(const h of eligible)if(h.reason==='folder-name'){
    const creates=h.ops.filter((o):o is TuFolderPutOp=>o.kind==='folder.put');
    if(creates.length!==1 || h.ops.some(o=>o.kind==='folder.set' && o.value.title!==undefined))continue;
    const create=creates[0];
    const candidates=[...folders.values()].filter(f=>!f.deleted_at && f.parent_id===null && f.id!==create.id &&
      normalizedFolderTitle(f.title)===normalizedFolderTitle(create.row.title));
    // A name match is scoped to the parent. Never guess among ambiguous legacy rows.
    if(candidates.length>1)continue;
    claims.set(h.cmdId,create);
    redirects[create.id]=candidates[0]?.id??null;
  }
  if(claims.size)s.meta.folderRedirects=redirects;
  const retryTasks=new Set<string>(),ids=new Map<string,string>(),removedFolders=new Set<string>();
  const commands=new Map<string,string>();
  function queue(h:Held,ops:TuOp[],unfiled:string|undefined){
    const replacements=ops.map(op=>{const opId=newOpId();ids.set(op.opId,opId);return {...op,opId};});
    // The UI keeps the original firstOpId (even when it belonged to the removed folder.put).
    // A final rejection must retire that target as well as the replacement receipt IDs.
    const next:Queued={key:h.key,cmdId:newCmdId(),createdAt:now,ops:replacements,
      absorbed:[...(h.absorbed??[]),...h.ops.map(op=>op.opId)],...(unfiled?{unfiled}:{})};
    commands.set(h.cmdId,next.cmdId);
    s.outbox.set(next.key,next);
  }
  for(const h of eligible){
    const create=claims.get(h.cmdId);
    const dependent=h.reason==='missing'||h.reason==='parent-missing';
    if(!create && h.reason!=='folder-missing' && !dependent)continue;
    if(dependent && !h.ops.some(o=>retryTasks.has(o.id)||o.kind==='task.put' && o.row.parent_id && retryTasks.has(o.row.parent_id)))continue;
    let changed=dependent,unfiled:string|undefined;
    const ops:TuOp[]=[];
    const folderPuts=new Set(h.ops.filter(o=>o.kind==='folder.put' && o!==create).map(o=>o.id));
    for(const op of h.ops){
      if(op===create){changed=true;continue;}
      const original=folderRef(op);
      if(!original || folderPuts.has(original) || !folders.has(original) && !Object.hasOwn(redirects,original)){ops.push(op);continue;}
      const to=Object.hasOwn(redirects,original)?redirects[original]:original;
      const target=to && folders.get(to)?.deleted_at===null?to:null;
      if(target===original){ops.push(op);continue;}
      if(!target)unfiled=op.id;
      changed=true;ops.push(assignFolder(op,target));
    }
    if(!changed)continue;
    // A custom memo or property can differ from the winner's. Keep the local original copyable.
    // It must never overwrite the other device's folder as a side effect of attaching a task.
    const keepProperties=create && remainingProperties(create,folders.get(redirects[create.id]??''));
    if(keepProperties && ops.length===0){removedFolders.add(create.id);continue;}
    s.held.delete(h.cmdId);
    if(create){
      removedFolders.add(create.id);
      if(keepProperties){
        // The original IDs now identify the repaired command, including its undo on reopen.
        const cmdId=newCmdId();
        s.held.set(cmdId,{cmdId,key:++s.meta.serial,reason:h.reason,heldAt:h.heldAt,ops:[{...create,opId:newOpId()}]});
      }
    }
    if(ops.length){
      for(const op of ops)if(op.kind==='task.put')retryTasks.add(op.id);
      queue(h,ops,unfiled);
    }
  }
  // Keep the original firstOpId as the UI's undo target. Receipt references follow the replacement ops.
  const remapSources=(sources:Record<string,string>)=>Object.fromEntries(
    Object.entries(sources).map(([id,back])=>[ids.get(id)??id,back]));
  const correctInverse=(entry:Inverse):Inverse=>({...entry,ops:entry.ops
    .filter(o=>!(o.kind==='folder.delete' && removedFolders.has(o.id))).map(o=>redoRef(redirectedTaskFolder(o,redirects),ids)),
    ...(entry.sources?{sources:remapSources(entry.sources)}:{}),
    ...(entry.move?{move:{...entry.move,id:ids.get(entry.move.id)??entry.move.id}}:{}),
    ...(entry.moves?{moves:entry.moves.map(m=>({...m,id:ids.get(m.id)??m.id}))}:{}),
    ...(entry.progress?{progress:entry.progress.map(m=>({...m,opId:ids.get(m.opId)??m.opId}))}:{}),
    ...(entry.resolutions?{resolutions:entry.resolutions.map(m=>({...m,opId:ids.get(m.opId)??m.opId}))}:{}),
    ...(entry.s3?{s3:entry.s3.map(m=>({...m,opId:ids.get(m.opId)??m.opId}))}:{}),
    ...(entry.ongoing?{ongoing:entry.ongoing.map(m=>({...m,opId:ids.get(m.opId)??m.opId}))}:{}),
    ...(entry.kinds?{kinds:entry.kinds.map(m=>({...m,opId:ids.get(m.opId)??m.opId}))}:{})});
  if(removedFolders.size || ids.size){
    if(s.meta.ruleOps)s.meta.ruleOps=s.meta.ruleOps.map(id=>ids.get(id)??id);
    if(s.meta.snapWatch)s.meta.snapWatch=s.meta.snapWatch.map(w=>({...w,opId:ids.get(w.opId)??w.opId}));
    s.meta.undo=s.meta.undo.map(e=>e.ops.some(isSeriesOp)?e:correctInverse(e)).filter(e=>e.ops.length);
    for(const [k,q] of s.outbox)if(!q.batchId && !q.ops.some(isSeriesOp)){
      const placed=redirectedOps(q.ops.filter(o=>!(o.kind==='folder.delete' && removedFolders.has(o.id))),redirects);
      const ops=placed.ops.map(o=>redoRef(o,ids));
      if(!ops.length)s.outbox.delete(k);
      else s.outbox.set(k,{...q,ops,unfiled:placed.unfiled??q.unfiled,
        ...(q.after?{after:commands.get(q.after)??q.after}:{}),
        ...(q.takesBack?{takesBack:remapSources(q.takesBack)}:{}),
        ...(q.undoContext?{undoContext:correctInverse(q.undoContext)}:{})});
    }
  }
}
