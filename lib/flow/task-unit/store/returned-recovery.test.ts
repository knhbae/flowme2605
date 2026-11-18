import assert from 'node:assert/strict';
import test from 'node:test';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { journalKey } from './line-journal';
import { enqueue,nextBatch } from './outbox';
import { acceptOpen } from './sender';
import { readReturnedRecovery } from './returned-recovery';
import { newCmdId,newDeviceId,newOpId,newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOpenValue,TuRequest } from '../model/wire';

const moved:TuOpenValue={state:'moved',epoch:3,seq:2,exists:true,settings:{},purgeFloor:0,schemaVersion:1};
const returned:TuOpenValue={...moved,state:'returned'};
const place={do_unit:'day' as const,do_date:'2026-11-18',folder_id:null,parent_id:null,sort_key:'K'};
const h=(id:string)=>({id,opId:newOpId(),at:100});
const input=(text:string)=>({text,caret:2,at:100,base:0,place});
const put=(text:string):TuOp=>({...h(newTaskId()),kind:'task.put',row:{...place,title:text}});
function storage(){
  const map=new Map<string,string>();
  return {map,get length(){return map.size;},key:(i:number)=>[...map.keys()][i]??null,getItem:(k:string)=>map.get(k)??null,
    setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
}

test('returned account keeps its prior batch, outbox, journals and held originals read-only, isolated across accounts and retries',async()=>{
  const a='synthetic-A',b='synthetic-B',db=memoryDatabase({durable:true}),dbB=memoryDatabase({durable:true}),local=storage();
  const heldId=newCmdId();
  await db.change('meta',s=>{
    s.meta.deviceId=newDeviceId();acceptOpen(s,moved,100);enqueue(s,[put('대기  원문')],100,false);nextBatch(s,100);
    s.held.set(heldId,{cmdId:heldId,key:12,reason:'not-enabled',heldAt:1,ops:[],source:{journalId:'overflow',text:'보류\n원문'}});
  });
  await dbB.change('meta',s=>{enqueue(s,[put('타 계정 할 일')],100,false);});
  local.setItem(journalKey(a),JSON.stringify({draft:input('조합 중  글')}));
  local.setItem(journalKey(a)+'|entry|1',JSON.stringify({id:'draft',entry:input('조합 중  글'),serial:1}));
  local.setItem('flowme:tu:day-memo:'+a+':device-id:memo-2',JSON.stringify({body:'메모\n 두 줄',base:0}));
  local.setItem(journalKey(b),JSON.stringify({draft:input('다른 사람 줄')}));
  local.setItem('flowme:tu:day-memo:'+b+':device-id:memo-2',JSON.stringify({body:'다른 사람 메모',base:0}));
  const before=await db.read(),beforeKeys=[...local.map];
  await db.change('ack',s=>acceptOpen(s,returned,101));
  const after=await db.read();assert.equal(after.meta.state,'returned');assert.deepEqual(after.meta.batch,before.meta.batch);
  assert.deepEqual(after.outbox,before.outbox);assert.deepEqual(after.held,before.held);
  const opened:string[]=[];const open=async(id:string)=>{opened.push(id);return id===a?db:dbB;};
  for(let i=0;i<2;i++){
    const r=await readReturnedRecovery(a,open,local);
    assert.equal(r.incomplete,false);assert.deepEqual(r.entries.map(e=>e.text).sort(),['대기  원문','조합 중  글','메모\n 두 줄','보류\n원문'].sort());
  }
  assert.deepEqual(opened,[a,a]);assert.deepEqual(await db.read(),after);assert.deepEqual([...local.map],beforeKeys);
  const other=await readReturnedRecovery(b,open,local);
  assert.deepEqual(other.entries.map(e=>e.text).sort(),['타 계정 할 일','다른 사람 줄','다른 사람 메모'].sort());
  local.setItem(journalKey(a)+'|entry|broken','{');
  const partial=await readReturnedRecovery(a,async()=>{throw Error('blocked');},local);
  assert.equal(partial.incomplete,true);assert(partial.entries.some(e=>e.text==='메모\n 두 줄'));
  await db.change('ack',s=>acceptOpen(s,{...moved,epoch:4},103));
  const again=await db.read();assert.equal(again.outbox.size,0);assert.equal(again.meta.batch,null);
  assert([...again.held.values()].some(row=>row.previousEpoch&&row.ops[0]?.opId===before.meta.batch!.commands[0].ops[0].opId));
});

test('an already open writer stops after returned denial while preserving the batch, IME and memo text for copying',async()=>{
  const db=memoryDatabase({durable:true}),local=storage(),owner='synthetic-remote-return',calls:TuRequest[]=[];
  const transport=async(req:TuRequest)=>{
    calls.push(req);
    return req.kind==='open'?{ok:true,value:returned}:{ok:false,reason:'not-enabled'};
  };
  const store=await createTuStore({owner,open:moved,transport,storage:local,database:db,autoSync:false,tabs:{}});
  try{
    await store.putTask(newTaskId(),{...place,title:'다른 기기에만 쓴 글'});
    store.noteInput(newTaskId(),input('아직 조합 중'),true);
    store.editDayMemoDraft('memo-id','저장 전 메모',0);
    await store.flush();assert.equal(store.account.state,'returned');assert.equal(store.readOnly,true);
    const before=await db.read();assert.equal(before.outbox.size,1);assert(before.meta.batch);
    const recovery=await readReturnedRecovery(owner,async()=>db,local,store.localUnsentText());
    assert.deepEqual(recovery.entries.map(e=>e.text).sort(),['다른 기기에만 쓴 글','아직 조합 중','저장 전 메모'].sort());
    const sent=calls.length;await store.flush();assert.equal(calls.length,sent);
    assert.deepEqual(await db.read(),before);
  }finally{store.close();}
});
