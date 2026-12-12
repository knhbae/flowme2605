import test from 'node:test';
import assert from 'node:assert/strict';
import { newBatchId,newCmdId,newDeviceId,newMemoId,newOpId,newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuRequest,TuOpenValue } from '../model/wire';
import { isTuApplyResult,isTuOpenResult,isTuPullResult } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore,type TuStoreOptions } from './create-store';
import { memoryDatabase } from './idb';
import { nextBatch } from './outbox';

const day='2026-11-18',time=Date.parse(day+'T03:00:00Z'),owner='synthetic-purge-memo';
const head=(id:string)=>({id,at:time,opId:newOpId()});
const place={do_unit:'day' as const,do_date:day,folder_id:null,parent_id:null,sort_key:'K'};
const input=(text:string,base=0)=>({text,base,caret:text.length,at:time,place});
const put=(id:string,title:string):TuOp=>({...head(id),kind:'task.put',row:{...place,title}});
function fixture(db=memoryDatabase({durable:true})){
  let clock=time;
  const server=new TuMemoryBackend([owner],()=>clock),peer=newDeviceId();
  const data=new Map<string,string>();
  const storage={get length(){return data.size;},key:(i:number)=>[...data.keys()][i]??null,
    getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  const requests:TuRequest[]=[];
  const transport=async(req:TuRequest)=>{requests.push(req);return server.handle(owner,req);};
  const opened=():TuOpenValue=>{
    const response=server.handle(owner,{kind:'open'});assert.ok(isTuOpenResult(response)&&response.ok);return response.value;
  };
  const start=(options:Partial<TuStoreOptions>={})=>createTuStore({owner,open:opened(),database:db,storage,tabs:{},
    online:()=>true,now:()=>clock,autoSync:false,transport,...options});
  function send(ops:TuOp[]){
    const response=server.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',batchId:newBatchId(),deviceId:peer,
      epoch:1,cursor:0,commands:[{cmdId:newCmdId(),ops}]}});
    assert.ok(isTuApplyResult(response)&&response.ok);return response.value;
  }
  function purge(id:string){
    send([{...head(id),kind:'task.delete',base:opened().seq,deleteBatch:newCmdId()}]);
    clock+=31*86400000+1;
    send([{...head('account'),kind:'trash.purge'}]);assert.ok(opened().purgeFloor>0);
  }
  return {start,send,opened,transport,requests,purge,db,data,storage,server};
}

test('same-epoch reopen preserves an active receipt, offline creates and both new and purged-row journal input',async t=>{
  const f=fixture(),gone=newTaskId(),known=newTaskId(),one=newTaskId(),two=newTaskId(),three=newTaskId();
  f.send([put(gone,'정리 대상'),put(known,'남는 줄')]);
  let s=await f.start();t.after(()=>s.close());
  await s.flush();
  const oldBase=s.getTask(gone)!.seq;
  await s.putTask(one,{...place,title:'이미 받은 묶음'});
  const active=(await f.db.change('meta',state=>{nextBatch(state,time);})).meta.batch!;
  assert.ok(f.server.handle(owner,{kind:'apply',batch:active}).ok);
  await s.putTask(two,{...place,title:'미전송 줄'});
  s.noteInput(three,input('새 입력'),true);
  s.noteInput(gone,input('정리된 줄의 원문',oldBase),true);
  s.close();f.purge(gone);
  s=await f.start();
  const before=await f.db.read();
  assert.equal(before.meta.generation,0);assert.deepEqual(before.meta.batch,active);
  assert.equal(before.outbox.size,4);assert.equal(before.held.size,0);
  assert.equal(s.getTask(three)?.title,'새 입력');
  f.requests.length=0;
  await s.flush();
  assert.deepEqual(f.requests.filter(r=>r.kind==='lookup').map(r=>r.batchId),[active.batchId]);
  assert.ok(!f.requests.some(r=>r.kind==='apply' && r.batch.batchId===active.batchId));
  assert.deepEqual(s.getTasks().map(r=>r.id).sort(),[known,one,two,three].sort());
  const [held]=s.getHeld();
  assert.equal(held.reason,'missing');assert.ok(!held.previousEpoch);
  assert.ok(held.ops[0].kind==='task.set' && held.ops[0].group==='title' && held.ops[0].value.title==='정리된 줄의 원문');
  assert.equal((await f.db.read()).outbox.size,0);
});

test('interrupted paging after a purge keeps the earlier cache and queue until a complete authoritative read',async t=>{
  const f=fixture(),gone=newTaskId(),first=newTaskId(),last=newTaskId(),local=newTaskId();
  f.send([put(gone,'정리'),put(first,'앞'),put(last,'끝')]);
  let s=await f.start();t.after(()=>s.close());await s.flush();
  await s.putTask(local,{...place,title:'기기 원문'});s.close();
  f.purge(gone);
  const cursors:number[]=[];
  s=await f.start({transport:async req=>{
    if(req.kind==='pull'){
      cursors.push(req.cursor);
      if(cursors.length===2)throw new Error('synthetic connection loss');
      return f.transport({...req,max:1});
    }
    return f.transport(req);
  }});
  const before=s.getTasks(),queue=(await f.db.read()).outbox;
  await s.flush();
  assert.deepEqual(cursors,[0,2]);assert.equal(s.getTasks(),before);
  assert.deepEqual((await f.db.read()).outbox,queue);assert.ok(s.getTask(gone));
  s.close();s=await f.start({transport:req=>f.transport(req.kind==='pull'?{...req,max:1}:req)});await s.flush();
  assert.deepEqual(s.getTasks().map(r=>r.id).sort(),[first,last,local].sort());
  assert.equal(s.getHasUnsent(),false);assert.equal((await f.db.read()).meta.generation,0);
});

test('purge discovered during apply keeps the receipt until the full pull and processes a later edit separately',async t=>{
  const f=fixture(),gone=newTaskId(),one=newTaskId(),two=newTaskId();
  f.send([put(gone,'정리')]);
  let resume=()=>{},arrive=()=>{},purged=false;
  const wait=new Promise<void>(resolve=>{resume=resolve;}),reading=new Promise<void>(resolve=>{arrive=resolve;});
  const s=await f.start({transport:async req=>{
    if(req.kind==='apply' && !purged){f.purge(gone);purged=true;}
    if(req.kind==='pull' && purged && req.cursor===0){arrive();await wait;}
    return f.transport(req);
  }});
  t.after(()=>{resume();s.close();});
  await s.flush();await s.putTask(one,{...place,title:'첫 글'});
  const sending=s.flush();await reading;await s.putTask(two,{...place,title:'읽는 중 쓴 글'});
  const during=await f.db.read();assert.equal(during.outbox.size,2);assert.ok(during.meta.batch);
  resume();await sending;
  assert.deepEqual(f.requests.filter(r=>r.kind==='apply').map(r=>r.batch.commands.flatMap(c=>c.ops.map(op=>op.id))),[[one],[two]]);
  assert.deepEqual(s.getTasks().map(r=>r.id).sort(),[one,two].sort());
  assert.equal(s.getHeld().length,0);assert.equal((await f.db.read()).meta.batch,null);
});

test('legacy day-memo drafts affect the save badge and sign-out before their date is opened, then retain the original base',async t=>{
  const f=fixture(),id=newMemoId();
  f.send([{...head(id),kind:'memo.put',row:{day,body:'첫 메모'}}]);
  let s=await f.start();t.after(()=>s.close());await s.flush();
  const base=s.getDayMemos()[0].seq,key='flowme:tu:day-memo:'+owner+':'+s.deviceId+':'+id;
  s.close();f.data.set(key,JSON.stringify({base,body:'이전 버전 임시 글'}));
  f.data.set('flowme:tu:day-memo:다른 계정:'+key,'{');
  f.send([{...head(id),kind:'memo.set',base,value:{body:'다른 기기'}}]);
  s=await f.start();await s.flush();
  assert.deepEqual(s.getStatus(),{state:'memo-draft',count:1});
  assert.equal(s.getHasUnsent(),true);assert.deepEqual(s.getDayMemoDrafts(),[{id,base,body:'이전 버전 임시 글'}]);
  s.editDayMemoDraft(id,'이어 쓴 글',s.getDayMemos()[0].seq);
  assert.equal(s.getDayMemoDrafts()[0].base,base);
  await s.saveDayMemoDraft(id);assert.equal(f.data.has(key),false);
  await s.flush();const [held]=s.getHeld();
  assert.ok(held.ops[0].kind==='memo.set' && held.ops[0].value.body==='이어 쓴 글');
  const server=f.server.handle(owner,{kind:'pull',cursor:0,max:500});
  assert.ok(isTuPullResult(server)&&server.ok);assert.equal(server.value.rows.dayMemos![0].body,'다른 기기');
  assert.equal(s.getHasUnsent(),true);
});

test('day-memo edits made while saving survive reopening, and a second save clears only its own durable draft',async t=>{
  let block:Promise<void>|undefined,release=()=>{};
  const f=fixture(memoryDatabase({durable:true,beforeComplete:kind=>kind==='local'?block:undefined})),id=newMemoId();
  f.send([{...head(id),kind:'memo.put',row:{day,body:'처음'}}]);
  let s=await f.start();t.after(()=>{release();s.close();});await s.flush();
  const base=s.getDayMemos()[0].seq;
  s.editDayMemoDraft(id,'첫 입력',base);assert.equal(s.getHasUnsent(),true);
  assert.deepEqual(s.getStatus(),{state:'memo-draft',count:1});
  block=new Promise<void>(resolve=>{release=resolve;});
  const saving=s.saveDayMemoDraft(id),again=s.saveDayMemoDraft(id);
  s.editDayMemoDraft(id,'두 번째 입력',base);
  release();await Promise.all([saving,again]);assert.equal((await f.db.read()).outbox.size,1);
  await s.flush();assert.equal(s.getDayMemoDrafts()[0].body,'두 번째 입력');s.close();
  s=await f.start();assert.equal(s.getHasUnsent(),true);
  assert.equal(s.getDayMemoDrafts()[0].body,'두 번째 입력');
  await s.saveDayMemoDraft(id);await s.flush();assert.equal(s.getHasUnsent(),false);
  assert.deepEqual(s.getStatus(),{state:'saved',count:0});assert.equal(s.getDayMemos()[0].body,'두 번째 입력');
});

test('real epoch changes keep an unsaved day-memo body copyable without submitting it against the new generation',async t=>{
  const f=fixture(),id=newMemoId();f.send([{...head(id),kind:'memo.put',row:{day,body:'기존 글'}}]);
  let s=await f.start();t.after(()=>s.close());await s.flush();
  s.editDayMemoDraft(id,'묵은 세대의 원문',s.getDayMemos()[0].seq);
  s.close();s=await f.start({open:{...f.opened(),epoch:2},online:()=>false});
  assert.deepEqual(s.getDayMemoDrafts(),[]);assert.equal((await f.db.read()).outbox.size,0);
  const [held]=s.getHeld();assert.equal(held.previousEpoch,true);
  assert.ok(held.ops[0].kind==='memo.set' && held.ops[0].value.body==='묵은 세대의 원문');
});

test('a failed local commit and the length limit preserve the day-memo draft for editing and a retry',async t=>{
  let fail=false;
  const f=fixture(memoryDatabase({durable:true,beforeComplete:kind=>{if(fail && kind==='local')throw new Error('synthetic write failure');}}));
  const id=newMemoId();f.send([{...head(id),kind:'memo.put',row:{day,body:'기존 글'}}]);
  const s=await f.start();t.after(()=>s.close());await s.flush();
  const base=s.getDayMemos()[0].seq;
  s.editDayMemoDraft(id,'가'.repeat(20001),base);
  await assert.rejects(s.saveDayMemoDraft(id),RangeError);assert.equal(s.getDayMemoDrafts()[0].body.length,20001);
  s.editDayMemoDraft(id,'다시 보낼 원문',base);
  fail=true;await assert.rejects(s.saveDayMemoDraft(id));
  assert.equal(s.getDayMemoDrafts()[0].body,'다시 보낼 원문');assert.equal(s.getHasUnsent(),true);
  fail=false;await s.saveDayMemoDraft(id);await s.flush();assert.equal(s.getHasUnsent(),false);
  s.editDayMemoDraft(id,'잠깐 쓴 글',s.getDayMemos()[0].seq);s.editDayMemoDraft(id,'다시 보낼 원문',s.getDayMemos()[0].seq);
  assert.deepEqual(s.getStatus(),{state:'saved',count:0});assert.equal(s.getHasUnsent(),false);
});
