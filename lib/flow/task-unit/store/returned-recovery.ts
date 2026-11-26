import type { TuOp } from '../model/ops';
import { submittedDetail } from '../compute/held-text';
import type { Snapshot, TuDatabase } from './idb';
import { journalKey } from './line-journal';

export type LocalText = {id:string;text:string};
export type ReturnedRecovery = {entries:LocalText[]; incomplete:boolean; otherChanges:number};
type Reader=Pick<Storage,'length'|'key'|'getItem'>;

export function opText(op:TuOp):string|undefined{
  if(op.kind==='task.put' || op.kind==='folder.put')return [op.row.title,op.row.memo].filter(v=>v!=null).join('\n');
  if(op.kind==='task.set' && op.group==='title')return op.value.title;
  if(op.kind==='task.set' && op.group==='memo')return op.value.memo??'';
  if(op.kind==='folder.set' && ('title' in op.value || 'memo' in op.value))return [op.value.title,op.value.memo].filter(v=>v!=null).join('\n');
  return submittedDetail(op);
}

/** Only owner-scoped journals and unsent operations are included. The saved row cache is never exported. */
export async function readReturnedRecovery(owner:string,open:(owner:string)=>Promise<TuDatabase>,local:Reader|null,
  live:readonly LocalText[]=[]):Promise<ReturnedRecovery>{
  const entries=new Map<string,LocalText>(),operations=new Set<string>();
  let incomplete=false,otherChanges=0;
  function add(id:string,text:unknown){
    if(typeof text!=='string'){incomplete=true;return;}
    entries.set(JSON.stringify([id,text]),{id,text});
  }
  function command(ops:readonly TuOp[]){
    for(const op of ops){
      if(operations.has(op.opId))continue;
      operations.add(op.opId);
      const text=opText(op);
      if(text===undefined)otherChanges++;else add('op:'+op.opId,text);
    }
  }
  function snapshot(s:Snapshot){
    for(const queued of s.outbox.values())command(queued.ops);
    for(const item of s.meta.batch?.commands??[])command(item.ops);
    for(const held of s.held.values()){
      if(held.recoveryNote!==undefined)add('undo:'+held.cmdId,held.recoveryNote);
      if(held.source)add('journal:'+held.source.journalId,held.source.text);
      command(held.ops);
    }
  }
  for(const entry of live)add(entry.id,entry.text);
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
  }catch{incomplete=true;}
  return {entries:[...entries.values()],incomplete,otherChanges};
}
