import type { TuOp } from '../model/ops';
import { readRecordValues } from '../model/record-extra';
import { noteKey, type NoteTarget } from '../model/stage3';
import { submittedDetail } from '../compute/held-text';
import { detailDraftPrefix, pendingDetailOpsKey } from './detail-draft-key';
import type { Snapshot, TuDatabase } from './idb';
import { journalKey } from './line-journal';

export type LocalText = {id:string;text:string;note?:{key:string;text:string}};
export type ReturnedRecovery = {entries:LocalText[]; incomplete:boolean; otherChanges:number};
type Reader=Pick<Storage,'length'|'key'|'getItem'>;
type StagedReader=Pick<Storage,'getItem'> & Partial<Pick<Storage,'length'|'key'>>;

export function opText(op:TuOp):string|undefined{
  if(op.kind==='task.put' || op.kind==='folder.put')return [op.row.title,op.row.memo].filter(v=>v!=null).join('\n');
  if(op.kind==='task.set' && op.group==='title')return op.value.title;
  if(op.kind==='task.set' && op.group==='memo')return op.value.memo??'';
  if(op.kind==='folder.set' && ('title' in op.value || 'memo' in op.value))return [op.value.title,op.value.memo].filter(v=>v!=null).join('\n');
  return submittedDetail(op);
}

export function localOpText(op:TuOp):LocalText|undefined{
  const text=opText(op);
  if(text===undefined)return undefined;
  if(op.kind==='note.put' && (op.target==='task' || op.target==='repeat') && typeof op.id==='string' && typeof op.day==='string'){
    const values=readRecordValues(op.values);
    const keys=Object.keys(values);
    if(keys.length===1 && keys[0]==='note'){
      return {id:'op:'+op.opId,text,note:{key:noteKey(op.target as NoteTarget,op.id,op.day),text:values.note}};
    }
  }
  return {id:'op:'+op.opId,text};
}

/** Reads staged detail ops from localStorage scoped strictly to this owner (plus this owner's deviceId legacy slot). */
export function readOwnerStagedDetailOps(owner:string,deviceId:string|undefined,storage:StagedReader|null|undefined,onError?:()=>void):TuOp[]{
  if(!storage)return [];
  const prefix=detailDraftPrefix(owner);
  const keys=new Set<string>();
  if(deviceId){
    keys.add(pendingDetailOpsKey(deviceId,owner));
    keys.add(pendingDetailOpsKey(deviceId));
  }
  if(typeof storage.length==='number' && typeof storage.key==='function'){
    try{
      for(let i=0;i<storage.length;i++){
        const slot=storage.key(i);
        if(slot?.startsWith(prefix))keys.add(slot);
      }
    }catch{onError?.();}
  }
  const ops:TuOp[]=[],seen=new Set<string>();
  for(const key of keys){
    let raw:string|null=null;
    try{raw=storage.getItem(key);}catch{onError?.();continue;}
    if(raw===null)continue;
    try{
      const parsed:unknown=JSON.parse(raw);
      if(!Array.isArray(parsed)){onError?.();continue;}
      for(const item of parsed){
        const op=item && typeof item==='object' ? (item as {op?:unknown}).op : undefined;
        if(!op || typeof op!=='object' || typeof (op as {opId?:unknown}).opId!=='string' || typeof (op as {kind?:unknown}).kind!=='string'){
          onError?.();continue;
        }
        const typed=op as TuOp;
        if(seen.has(typed.opId))continue;
        seen.add(typed.opId);
        ops.push(typed);
      }
    }catch{onError?.();}
  }
  return ops;
}

/** Only owner-scoped journals and unsent operations are included. The saved row cache is never exported. */
export async function readReturnedRecovery(owner:string,open:(owner:string)=>Promise<TuDatabase>,local:Reader|null,
  live:readonly LocalText[]=[]):Promise<ReturnedRecovery>{
  const entries=new Map<string,LocalText>(),operations=new Set<string>();
  let incomplete=false,otherChanges=0,deviceId:string|undefined;
  function add(id:string,text:unknown,note?:LocalText['note']){
    if(typeof text!=='string'){incomplete=true;return;}
    const key=JSON.stringify([id,text]);
    const prev=entries.get(key);
    entries.set(key,note?{id,text,note}:prev??{id,text});
  }
  function command(ops:readonly TuOp[]){
    for(const op of ops){
      if(operations.has(op.opId))continue;
      operations.add(op.opId);
      const entry=localOpText(op);
      if(!entry)otherChanges++;else add(entry.id,entry.text,entry.note);
    }
  }
  function snapshot(s:Snapshot){
    if(s.meta.deviceId)deviceId=s.meta.deviceId;
    for(const queued of s.outbox.values())command(queued.ops);
    for(const item of s.meta.batch?.commands??[])command(item.ops);
    for(const batch of s.meta.unconfirmedBatches??[])for(const item of batch.commands)command(item.ops);
    for(const held of s.held.values()){
      if(held.recoveryNote!==undefined)add('undo:'+held.cmdId,held.recoveryNote);
      if(held.source)add('journal:'+held.source.journalId,held.source.text);
      command(held.ops);
    }
  }
  for(const entry of live)add(entry.id,entry.text,entry.note);
  try{const db=await open(owner);try{snapshot(await db.read());}finally{db.close();}}
  catch{incomplete=true;}
  if(!local)incomplete=true;
  else try{
    const key=journalKey(owner),memoPrefix='flowme:tu:day-memo:'+owner+':';
    // Partial reads still expose the surviving entries when one particular slot is malformed.
    function read(key:string,parse:(value:unknown)=>void){
      try{const text=local!.getItem(key);if(text!==null)parse(JSON.parse(text));}
      catch{incomplete=true;}
    }
    read(key,value=>{
      if(!value||typeof value!=='object'||Array.isArray(value))throw Error('journal');
      for(const [id,entry] of Object.entries(value))add('journal:'+id,entry?.text);
    });
    for(let i=0;i<local.length;i++){
      const slot=local.key(i);
      if(slot?.startsWith(key+'|entry|'))read(slot,value=>{
        const row=value as {id:string;entry:{text:string}};
        if(typeof row.id!=='string')throw Error('slot');
        add('journal:'+row.id,row.entry.text);
      });
      if(slot?.startsWith(memoPrefix))read(slot,value=>{
        const suffix=slot.slice(memoPrefix.length),separator=suffix.indexOf(':');
        if(separator===-1)throw Error('memo');
        add('memo:'+suffix.slice(separator+1),(value as {body:unknown}).body);
      });
    }
    command(readOwnerStagedDetailOps(owner,deviceId,local,()=>{incomplete=true;}));
  }catch{incomplete=true;}
  return {entries:[...entries.values()],incomplete,otherChanges};
}
