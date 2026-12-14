import test from 'node:test';
import assert from 'node:assert/strict';
import { splitPlan } from '../../../../components/flow/task-unit/line/split-merge';
import { TuMemoryBackend } from '../server/memory-backend';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newTaskId } from '../model/ids';
import { SaveRefused } from './deadline';
import { sendPhase, startSendWatch } from '../compute/send-watch';
import { TU_BATCH_TARGET_BYTES } from '../model/limits';
import type { TuBatch, TuOp, TuSetOp } from '../model/ops';
import type { TuTask } from '../model/types';
import type { TuJournalEntry } from '../model/store-port';
import { activeHeldOps } from '../model/store-port';
import type { TuOpenValue, TuRequest } from '../model/wire';
import { createTuStore, type TuActiveStore, type TuStoreOptions } from './create-store';
import { memoryDatabase } from './idb';
import { journalKey, type TuStorage } from './line-journal';
import { enqueue, nextBatch } from './outbox';
import { saveStatus } from './status';

const owner='synthetic-store';
const now=Date.UTC(2026,10,18,12), today='2026-11-18';
const open:TuOpenValue={exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{synthetic:true},schemaVersion:1};
const place={do_unit:'day' as const,do_date:today,folder_id:null,parent_id:null,sort_key:'K1'};
const entry=(text:string,base=0):TuJournalEntry=>({text,base,caret:text.length,at:now,place});
const storage=():TuStorage=>{const data=new Map<string,string>();return {getItem:k=>data.get(k) ?? null,setItem:(k,v)=>{data.set(k,v);},removeItem:k=>{data.delete(k);}};};
const opTitle=(id:string,title:string,base=0):TuSetOp=>({kind:'task.set',group:'title',value:{title},opId:newOpId(),id,at:now,base});
const put=(id:string,title:string,parent_id:string|null=null):TuOp=>({kind:'task.put',id,opId:newOpId(),at:now,row:{...place,title,parent_id}});
const batch=(deviceId:string,ops:TuOp[],cursor=0):TuBatch=>({schema:'flowme-tu-batch/1',batchId:newBatchId(),deviceId,epoch:1,cursor,commands:[{cmdId:newCmdId(),ops}]});
const sharedLocks=()=>{
  let busy=false;
  const ports=new Set<{onmessage?: (ev:{data:unknown})=>void}>();
  const locks={async request(_n:string,_o:unknown,f:(lock:unknown)=>Promise<void>){
    if(busy){await f(null);return;}busy=true;try{await f({});}finally{busy=false;}
  }} as unknown as LockManager;
  const channel=()=>{
    const port={onmessage:undefined as ((ev:{data:unknown})=>void)|undefined,postMessage(msg:unknown){
      for(const other of ports)if(other!==port)queueMicrotask(()=>other.onmessage?.({data:msg}));
    },close(){ports.delete(port);}};
    ports.add(port);return port as unknown as BroadcastChannel;
  };
  return {locks,channel};
};
function fixture(opts:Partial<TuStoreOptions>={}){
  const server=new TuMemoryBackend([owner],()=>now);
  const database=opts.database ?? memoryDatabase({durable:true});
  const ls=opts.storage ?? storage();
  const tabs=opts.tabs ?? sharedLocks();
  const log:TuRequest[]=[];
  const start=(extra:Partial<TuStoreOptions>={})=>createTuStore({owner,open,database,storage:ls,tabs,autoSync:false,
    now:()=>now,wait:async()=>{},online:()=>true,transport:async req=>{log.push(req);return server.handle(owner,req);},...opts,...extra});
  const remote=(ops:TuOp[],device='peer')=>server.handle(owner,{kind:'apply',batch:batch(device,ops)});
  return {server,database,ls,log,start,remote};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
async function using(fn:(f:ReturnType<typeof fixture>,s:TuActiveStore)=>Promise<void>,opts:Partial<TuStoreOptions>={}) {
  const f=fixture(opts), s=await f.start();try{await fn(f,s);}finally{s.close();}
}

test('Fix 2 hidden composition end persists and sends during an in-flight pull with background timers frozen',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const doc=Object.assign(new EventTarget(),{visibilityState:'visible'});
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:doc});
  t.after(()=>{if(prior)Object.defineProperty(globalThis,'document',prior);else Reflect.deleteProperty(globalThis,'document');});
  const f=fixture(),id=newTaskId(),requests:TuRequest[]=[];
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const nextTurn=()=>new Promise<void>(resolve=>setImmediate(resolve));
  const s=await f.start({autoSync:true,transport:async req=>{
    requests.push(req);
    if(requests.length===1 && req.kind==='pull')await gate;
    return f.server.handle(owner,req);
  }});
  try{
    s.noteInput(id,entry('장보ㄱ'),true);
    doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));
    await nextTurn();
    assert.deepEqual(requests.map(r=>r.kind),['pull']);
    assert.equal(s.getTask(id),undefined);
    s.noteInput(id,entry('장보기'),false);
    await nextTurn();
    assert.equal((await f.database.read()).outbox.size,1);
    assert.equal(s.getTask(id)?.title,'장보기');
    assert.equal(f.ls.getItem(journalKey(owner)),null);
    release();await nextTurn();
    assert.equal(requests.filter(req=>req.kind==='apply').length,1);
    assert.equal((await f.database.read()).outbox.size,0);
    assert.equal(s.getStatus().state,'saved');

    const first=newTaskId(),second=newTaskId(),finishing=entry('앞뒤');
    s.noteInput(first,finishing,false);
    await s.commitOps([put(first,'앞'),put(second,'뒤')],{id:first,entry:finishing});
    await nextTurn();
    const ops=requests.filter(req=>req.kind==='apply').flatMap(req=>req.batch.commands.flatMap(c=>c.ops));
    assert.equal(ops.filter(op=>op.id===first).length,1);
    assert.equal(s.getTask(first)?.title,'앞');
    assert.equal(s.getTask(second)?.title,'뒤');
  }finally{release();s.close();}
});

test('Fix 2 a later hidden Enter plans against an in-flight composition save; ordinary hidden typing waits',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const doc=Object.assign(new EventTarget(),{visibilityState:'hidden'});
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:doc});
  t.after(()=>{if(prior)Object.defineProperty(globalThis,'document',prior);else Reflect.deleteProperty(globalThis,'document');});
  const nextTurn=()=>new Promise<void>(resolve=>setImmediate(resolve));
  for(const scenario of ['plain','end','middle','aborted-middle']){
    let release!:()=>void,writes=0;
    const waiting=new Promise<void>(resolve=>{release=resolve;});
    const db=memoryDatabase({durable:true,beforeComplete:async kind=>{
      if(kind==='local' && ++writes===1){
        await waiting;
        if(scenario==='aborted-middle')throw new Error('interrupted typing save');
      }
    }});
    const f=fixture({database:db}),s=await f.start(),id=newTaskId(),draft=entry('장보기');
    try{
      s.beginEdit(id);
      if(scenario!=='plain')s.noteInput(id,entry('장보ㄱ'),true);
      s.noteInput(id,draft,false);
      await nextTurn();
      assert.equal(writes,scenario==='plain'?0:1);
      const row=s.getTask(id);
      const middle=scenario.endsWith('middle');
      const plan=splitPlan(id,row,middle?['장','보기']:[draft.text,''],place,[],'ab',draft.base);
      if(scenario==='end')assert.equal(plan.ops.length,0);
      const committing=plan.ops.length?s.commitOps(plan.ops,{id,entry:draft}):Promise.resolve();
      s.endEdit(id);
      release();await committing;await nextTurn();await s.flush();
      assert.equal(s.getHeld().length,0);
      assert.deepEqual(s.getStatus(),{state:'saved',count:0});
      assert.deepEqual(s.getTasks().filter(task=>!task.deleted_at).map(task=>task.title).sort(),middle?['보기','장']:['장보기']);
      const sent=f.log.filter(req=>req.kind==='apply').flatMap(req=>req.batch.commands.flatMap(cmd=>cmd.ops));
      assert.equal(sent.filter(op=>op.kind==='task.put' && op.id===id).length,1);
    }finally{release();s.close();}
  }
});

test('Fix 2 reopening a long composition keeps Unicode-bounded lines, the unchanged memo and each distinct original',async()=>{
  const f=fixture(),id=newTaskId(),first='가'.repeat(1999)+'🙂',second='😺'.repeat(2000);
  const original=entry(first+'끝\r\n'+second+'나머지');
  const writing=await f.start();
  try{
    await writing.putTask(id,{...place,title:'제목',memo:'기존 메모'});await writing.flush();
    writing.noteInput(id,original,true);
  }finally{writing.close();}

  const recovered=await f.start({open:undefined});
  const backup=recovered.getHeld()[0];
  try{
    assert.deepEqual(recovered.getTasks().map(task=>task.title).sort(),[first,second].sort());
    assert.equal(recovered.getTask(id)?.memo,'기존 메모');
    assert.equal(backup.reason,'title-limit');
    assert.deepEqual(backup.source,{journalId:id,text:original.text});
    assert.deepEqual(backup.ops,[]);
    const before=await f.database.read();
    await recovered.retryHeld(backup.cmdId);
    assert.deepEqual((await f.database.read()).outbox,before.outbox);
    assert.equal(f.ls.getItem(journalKey(owner)),null);
    await recovered.flush();
    assert.equal((await f.database.read()).outbox.size,0);
    assert.deepEqual(recovered.getStatus(),{state:'failed',count:1});
    assert.ok(!JSON.stringify(f.log).includes('나머지'));
  }finally{recovered.close();}

  // A stop after DB commit and before journal cleanup must not create the second line twice.
  f.ls.setItem(journalKey(owner),JSON.stringify({[id]:original}));
  const repeated=await f.start({open:undefined});
  try{
    assert.equal(repeated.getHeld()[0].source?.text,original.text);
    assert.equal(repeated.getTasks().length,2);
    assert.equal((await f.database.read()).outbox.size,0);
    repeated.noteInput(id,entry(first+'새 원문'),true);
  }finally{repeated.close();}
  const updated=await f.start({open:undefined});
  try{
    const sources=updated.getHeld();
    assert.equal(sources.length,2);
    assert.equal(sources.find(s=>s.cmdId===backup.cmdId)?.source?.text,original.text);
    const latest=sources.find(s=>s.cmdId!==backup.cmdId)!;
    assert.equal(latest.source?.text,first+'새 원문');
    assert.equal((await f.database.read()).outbox.size,0);
    await updated.discardHeld(backup.cmdId);
    assert.equal(updated.getHeld()[0].source?.text,first+'새 원문');
    await updated.discardHeld(latest.cmdId);
    assert.equal(updated.getTask(id)?.title,first);
    assert.equal(updated.getTask(id)?.memo,'기존 메모');
    assert.equal(updated.getStatus().state,'saved');
  }finally{updated.close();}
});

test('Fix 2 unreachable wake-up reports offline even with an empty queue, and clears after reconnecting',async()=>{
  for(const queued of [false,true]){
    const f=fixture();
    let unreachable=true;
    const s=await f.start({transport:async req=>{
      if(unreachable)throw new Error('network unavailable');
      return f.server.handle(owner,req);
    }});
    try{
      if(queued)await s.putTask(newTaskId(),{...place,title:'다시 연결되면 보낼 글'});
      await s.flush();
      assert.deepEqual(s.getStatus(),{state:'offline',count:queued?1:0});
      assert.equal((await f.database.read()).outbox.size,queued?1:0);
      unreachable=false;await s.flush();
      assert.deepEqual(s.getStatus(),{state:'saved',count:0});
    }finally{s.close();}
  }
  assert.deepEqual(saveStatus(false,0,0,false,[],0),{state:'saved',count:0});
  assert.equal(saveStatus(false,0,1,true,[],0,true).state,'conflict');
  assert.equal(saveStatus(true,0,1,true,[],0,true).state,'failed');
});

test('Fix 2 interrupted recovery preserves the original journal and releases the writer for another open',async()=>{
  let interrupted=false;
  const db=memoryDatabase({durable:true,beforeComplete:kind=>{
    if(interrupted && kind==='local')throw new Error('recovery interrupted');
  }});
  const f=fixture({database:db,tabs:{}}),id=newTaskId(),prefix='🙂'.repeat(2000);
  const original=entry(prefix+'초과');
  const writing=await f.start();
  try{writing.noteInput(id,original,true);}finally{writing.close();}
  interrupted=true;
  await assert.rejects(f.start({open:undefined}),/recovery interrupted/);
  const failed=await db.read();
  assert.deepEqual([failed.rows.size,failed.held.size,failed.outbox.size],[0,0,0]);
  assert.equal(failed.meta.lease,null);
  assert.deepEqual(JSON.parse(f.ls.getItem(journalKey(owner))!)[id],original);
  interrupted=false;
  const retry=await f.start({open:undefined});
  try{
    assert.equal(retry.readOnly,false);
    assert.equal(retry.getTask(id)?.title,prefix);
    assert.equal(retry.getHeld()[0].source?.text,original.text);
    assert.equal((await db.read()).outbox.size,1);
    assert.equal(f.ls.getItem(journalKey(owner)),null);
  }finally{retry.close();}
});

test('Fix 2 retry after a failed local write consumes the retained journal and clears the failure badge',async()=>{
  let fail=true;
  const db=memoryDatabase({durable:true,beforeComplete:kind=>{
    if(kind==='local' && fail)throw new Error('device write interrupted');
  }});
  await using(async(f,s)=>{
    const id=newTaskId();s.noteInput(id,entry('저장 다시 시도'));
    await assert.rejects(s.flush(),/device write interrupted/);
    assert.deepEqual(s.getStatus(),{state:'failed',count:0});
    assert.ok(f.ls.getItem(journalKey(owner))?.includes('저장 다시 시도'));
    assert.equal((await db.read()).outbox.size,0);
    const states:string[]=[];
    s.subscribeStatus(()=>states.push(s.getStatus().state));
    fail=false;await s.retrySync();
    assert.ok(states.includes('saving'));
    assert.equal(s.getTask(id)?.title,'저장 다시 시도');
    assert.equal(f.ls.getItem(journalKey(owner)),null);
    assert.equal((await db.read()).outbox.size,0);
    assert.deepEqual(s.getStatus(),{state:'saved',count:0});
  },{database:db});
});

test('Fix 1 unauthenticated pull or apply leaves the outbox intact across wake and restart',async()=>{
  for(const queued of [false,true]){
    const f=fixture(),id=newTaskId(),seen:TuRequest[]=[];
    let authorized=false,clock=now;
    const transport = async (req:TuRequest)=>{
      seen.push(req);
      return authorized ? f.server.handle(owner,req) : {ok:false,reason:'unauthenticated'};
    };
    const s=await f.start({transport,now:()=>clock});
    let interrupted: Awaited<ReturnType<typeof f.database.read>>;
    try {
      if(queued)await s.putTask(id,{...place,title:'다시 보낼 줄'});
      clock+=3_700_000;
      await s.flush();
      interrupted=await f.database.read();
      assert.equal(interrupted.meta.stop,null);
      assert.equal(interrupted.held.size,0);
      assert.equal(interrupted.outbox.size,queued ? 1 : 0);
      assert.equal(s.getStatus().state,'failed');
    } finally { s.close(); }
    authorized=true;
    const next=await f.start({transport,open:undefined,now:()=>clock});
    try {
      await next.retrySync();
      assert.equal(next.getStatus().state,'saved');
      if(queued){
        const sent=seen.filter(req=>req.kind==='apply').map(req=>req.batch);
        assert.equal(sent.length,2);
        assert.deepEqual(sent[0],sent[1]);
        assert.deepEqual(sent[0],interrupted!.meta.batch);
        assert.equal(next.getTask(id)?.title,'다시 보낼 줄');
      }
    } finally { next.close(); }
  }
});

test('Fix 1 reopening a legacy authentication hold retains the original operation IDs',async()=>{
  const f=fixture(), id=newTaskId(), op=put(id,'오류 전 글');
  await f.database.change('meta',state=>{
    state.meta.epoch=1;
    state.meta.state='moved';
    state.meta.stop='unauthenticated';
    state.held.set('old-auth',{key:++state.meta.serial,cmdId:'old-auth',ops:[op],reason:'unauthenticated',heldAt:now});
  });
  const s=await f.start();
  try{
    assert.equal((await f.database.read()).meta.stop,null);
    await s.flush();
    assert.ok(f.log.some(req=>req.kind==='apply' && req.batch.commands[0].ops[0].opId===op.opId));
    assert.equal(s.getHeld().length,0);
    assert.equal(s.getTask(id)?.title,'오류 전 글');
  }finally{s.close();}
});

test('Fix 1 byte-limits UTF-8 batches and holds an oversized command intact',async()=>{
  const db=memoryDatabase({durable:true}), memo='🙂'.repeat(20_000);
  function note():TuOp{
    return {kind:'task.set',group:'memo',base:0,id:newTaskId(),opId:newOpId(),at:now,value:{memo}};
  }
  await db.change('meta',s=>{
    s.meta.deviceId=newDeviceId();
    const large=enqueue(s,Array.from({length:8},note),now);
    for(let n=0;n<10;n++)enqueue(s,[note()],now,false);
    const first=nextBatch(s,now)!;
    assert.equal(first.commands.length,7);
    assert.ok(Buffer.byteLength(JSON.stringify({kind:'apply',batch:first}))<=TU_BATCH_TARGET_BYTES);
    assert.equal(s.held.get(large.cmdId)?.reason,'limit');
    assert.deepEqual(s.held.get(large.cmdId)?.ops,large.ops);
    for(const [key,q] of s.outbox)if(q.batchId===first.batchId)s.outbox.delete(key);
    s.meta.batch=null;
    const second=nextBatch(s,now)!;
    assert.equal(second.commands.length,3);
    assert.ok(Buffer.byteLength(JSON.stringify({kind:'apply',batch:second}))<=TU_BATCH_TARGET_BYTES);
  });
});

test('Fix 1 an invalid local title stays copyable, a repaired create wins, and discarding leaves the saved title',async()=>{
  await using(async(f,s)=>{
    const id=newTaskId(), unrelated=newTaskId(), raw='긴'.repeat(2_001);
    await s.putTask(id,{...place,title:raw});
    await s.putTask(unrelated,{...place,title:'다른 정상 줄'});
    await s.flush();
    assert.equal(s.getTask(id)?.title,raw);
    assert.equal(s.getTask(unrelated)?.title,'다른 정상 줄');
    const failed=s.getHeld()[0];
    assert.equal(failed.reason,'shape');
    assert.equal(f.log.filter(req=>req.kind==='apply').length,1);
    s.noteInput(id,entry('고친 줄'));
    await s.flush();
    assert.equal(s.getTask(id)?.title,'고친 줄');
    assert.equal(s.getStatus().state,'saved');
    assert.equal(activeHeldOps(s.getHeld()[0]).length,0);
    const original=s.getHeld()[0].ops[0];
    assert.ok(original.kind==='task.put' && original.row.title===raw);
    await s.discardHeld(failed.cmdId);
    assert.equal((await f.database.read()).held.size,0);
    assert.equal(s.getTask(id)?.title,'고친 줄');
  });
});

test('Fix 1 during composition, flush sends committed tasks and preserves the composing entry',async()=>{
  await using(async(f,s)=>{
    const done=newTaskId(), writing=newTaskId();
    await s.putTask(done,{...place,title:'먼저 확정'});
    s.noteInput(writing,entry('조합 중'),true);
    await s.flush();
    assert.equal((await f.database.read()).outbox.size,0);
    assert.equal(s.getTask(writing),undefined);
    assert.ok(f.ls.getItem(journalKey(owner))?.includes('조합 중'));
    assert.equal(s.getStatus().state,'saving');
    s.noteInput(writing,entry('조합 끝'),false);
    await s.flush();
    assert.equal(s.getTask(writing)?.title,'조합 끝');
    assert.equal(s.getStatus().state,'saved');
  });
});
test('U-24/25 input journal survives two rapid lines and is owner scoped, including composition',async()=>{
  const f=fixture();const a=newTaskId(),b=newTaskId();
  const s=await f.start();s.beginEdit(a);s.noteInput(a,entry('합성 첫줄'),true);
  assert.equal(JSON.parse(f.ls.getItem(journalKey(owner))!)[a].text,'합성 첫줄');
  s.noteInput(b,entry('둘째 글'),true);s.close();
  assert.ok(!f.ls.getItem(journalKey('another-owner')));
  const reopened=await f.start({open:undefined,online:()=>false});
  try {
    assert.equal(reopened.account.state,'moved');assert.equal(reopened.getTask(a)?.title,'합성 첫줄');assert.equal(reopened.getTask(b)?.title,'둘째 글');
    assert.equal((await f.database.read()).outbox.size,2);assert.ok(!f.ls.getItem(journalKey(owner)));
  }finally{reopened.close();}
});
test('U-25 exact oncomplete journal removal preserves a newer entry during a structural command',async()=>{
  let release!:()=>void,gate=false;
  const db=memoryDatabase({durable:true,beforeComplete:kind=>kind==='local' && gate?new Promise<void>(r=>{release=r;}):undefined});
  await using(async(f,s)=>{
    const id=newTaskId(),first=entry('첫 글'),later=entry('뒤 글');
    s.noteInput(id,first,true);gate=true;
    const saving=s.commitOps([put(id,first.text)],{id,entry:first});
    await tick();
    s.noteInput(id,later,true);
    assert.equal(JSON.parse(f.ls.getItem(journalKey(owner))!)[id].text,later.text);
    gate=false;release();await saving;
    assert.equal(JSON.parse(f.ls.getItem(journalKey(owner))!)[id].text,later.text);
  },{database:db});
});
test('U-26 journal recovers against newer rows with the original base, without timestamps',async()=>{
  const f=fixture();const id=newTaskId();f.remote([put(id,'서버')]);const s=await f.start();await s.flush();s.close();
  f.ls.setItem(journalKey(owner),JSON.stringify({[id]:{...entry('보존한 글'),at:0}}));
  const r=await f.start({open:undefined,online:()=>false});
  try {assert.equal(r.getTask(id)?.title,'보존한 글');const op=[...(await f.database.read()).outbox.values()][0].ops[0];assert.ok(op.kind==='task.set' && op.base===0);}
  finally{r.close();}
});
test('U-30 last unbatched same-row set only; command boundaries and sent batches',async()=>{
  const db=memoryDatabase({durable:true}),a=newTaskId(),b=newTaskId();
  await db.change('local',s=>{
    enqueue(s,[opTitle(a,'1')],now);enqueue(s,[opTitle(b,'1')],now);enqueue(s,[opTitle(a,'2')],now);assert.equal(s.outbox.size,2);
    enqueue(s,[opTitle(a,'앞'),put(newTaskId(),'뒤')],now);enqueue(s,[opTitle(a,'새')],now);assert.equal(s.outbox.size,4);
    nextBatch(s);enqueue(s,[opTitle(a,'묶음 뒤')],now);assert.equal(s.outbox.size,5);
  });
});
test('U-31 reject one command, retain typed content, sync later commands and retry with new IDs',async()=>{
  await using(async(f,s)=>{
    const a=newTaskId(),b=newTaskId(), missing=newTaskId();
    await s.putTask(a,{...place,title:'원래 글'});await s.flush();
    const rejected=[opTitle(a,'보관할 글',s.getTask(a)!.seq),{kind:'task.set' as const,id:a,at:now,opId:newOpId(),group:'folder' as const,base:0,value:{folder_id:missing}}];
    await s.commitOps(rejected);await s.putTask(b,{...place,title:'다음 명령'});await s.flush();
    assert.equal(s.getHeld().length,1);assert.equal(s.getStatus().state,'failed');assert.equal(s.getTask(a)?.title,'보관할 글');
    assert.ok(f.log.some(x=>x.kind==='apply' && x.batch.commands.length===2));
    const held=s.getHeld()[0];await s.retryHeld(held.cmdId);
    // Codex 11/30: the originals go first (an applied one answers from its receipt); their rejection sends new IDs.
    const queued=[...(await f.database.read()).outbox.values()][0];assert.equal(queued.ops[0].opId,held.ops[0].opId);assert.equal(queued.originalRetry,true);
    await s.flush();
    const again=s.getHeld();assert.equal(again.length,1);assert.notEqual(again[0].ops[0].opId,held.ops[0].opId);
    assert.ok(f.log.filter(x=>x.kind==='apply').some(x=>x.batch.commands.some(c=>c.ops.some(o=>o.opId===again[0].ops[0].opId))));
    assert.equal(s.getTask(b)?.title,'다음 명령');
  });
});
test('next59: shared save deadlines survive wakes, another tab and reopen, and reset after an acknowledgement',async t=>{
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  let clock=now,fail=true;
  const attempts:TuBatch[]=[],calls:string[]=[];
  const f=fixture({autoSync:true,now:()=>clock,transport:async req=>{
    calls.push(req.kind);
    if(req.kind==='apply'){
      attempts.push(structuredClone(req.batch));
      if(fail)return {ok:false,reason:'unavailable'};
    }
    return f.server.handle(owner,req);
  }});
  const a=await f.start(),b=await f.start();
  t.after(()=>{a.close();b.close();});
  await a.putTask(newTaskId(),{...place,title:'한 번만 저장'});
  await a.flush();
  assert.deepEqual(calls,['apply']);
  await b.flush();
  assert.equal(calls.length,1);
  a.close();
  const reopened=await f.start();
  t.after(()=>reopened.close());
  for(const delay of [1500,3000,6000,12000,24000,48000,60000,60000]){
    const n:number=calls.length;
    clock+=delay-1;
    await reopened.flush();await b.flush();
    assert.equal(calls.length,n);
    clock++;
    // The previous flush armed a timer for the last millisecond. No further
    // interaction is needed, even if both tabs wake at the same instant.
    t.mock.timers.tick(1);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls.slice(n),['lookup','apply']);
    assert.deepEqual(attempts.at(-1),attempts[0]);
  }
  fail=false;await reopened.retrySync();
  assert.equal((await f.database.read()).outbox.size,0);
  assert.equal(reopened.getStatus().state,'saved');
  fail=true;await reopened.putTask(newTaskId(),{...place,title:'그다음'});
  await reopened.flush();
  assert.equal((await f.database.read()).meta.sendRetry?.delay,1500);
});

test('next59: permanent HTTP refusal stops across reload without changing the assigned batch or later lines',async()=>{
  let blocked=true,applies=0;
  const f=fixture({transport:async req=>{
    if(req.kind==='apply'){applies++;if(blocked)throw new SaveRefused();}
    return f.server.handle(owner,req);
  }});
  const s=await f.start();
  const id=newTaskId(),watch=startSendWatch(s,[id]);
  await s.putTask(id,{...place,title:'첫 줄'});await s.flush();
  assert.equal(sendPhase(s,watch),'failed');
  const original=(await f.database.read()).meta.batch;
  assert.ok(original);assert.equal(s.getStatus().stopped,'refused');s.close();
  const next=await f.start();
  try{
    await next.putTask(newTaskId(),{...place,title:'둘째 줄'});await next.flush();await next.flush();
    assert.equal(applies,1);assert.deepEqual((await f.database.read()).meta.batch,original);
    assert.equal((await f.database.read()).outbox.size,2);
    blocked=false;await next.retrySync();assert.equal(next.getStatus().state,'saved');
    assert.equal(next.getTasks().length,2);
  }finally{next.close();}
});

test('next59: publish guards cover a parent, both sides of a move and unsent imports, leaving a saved folder available',async()=>{
  await using(async(_f,s)=>{
    const [a,b,c,d]=Array.from({length:4},newFolderId),parent=newTaskId(),child=newTaskId();
    for(const [i,id] of [a,b,c].entries())await s.putFolder(id,'폴더'+i,'K'+i);
    await s.putTask(parent,{...place,title:'큰 일',folder_id:a});
    await s.putTask(child,{...place,title:'작은 일',parent_id:parent});await s.flush();
    await s.setTitle(child,'하위 줄 수정');
    assert.ok(s.getHasUnsent(a));assert.equal(s.getHasUnsent(b),false);
    await s.setFolder(parent,b);
    assert.ok(s.getHasUnsent(a));assert.ok(s.getHasUnsent(b));
    await s.putFolder(d,'새로 넣은 폴더','K9');
    assert.ok(s.getHasUnsent());assert.ok(s.getHasUnsent(d));assert.equal(s.getHasUnsent(c),false);
    await s.flush();assert.equal(s.getHasUnsent(),false);
  });
});

test('next59b: publishing sees a silent rename from another tab during an unrelated save backoff',async t=>{
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  const f=fixture(),x=newFolderId(),y=newFolderId(),z=newFolderId();
  let fail=false,attempts=0;
  const a=await f.start({autoSync:true,transport:async req=>{
    if(fail && req.kind==='apply'){attempts++;return {ok:false,reason:'unavailable'};}
    return f.server.handle(owner,req);
  }});
  t.after(()=>a.close());
  for(const [i,id] of [x,y,z].entries())await a.putFolder(id,'폴더'+i,'K'+i);
  await a.flush();
  fail=true;
  await a.updateFolder(x,{title:'재시도 대기'});await a.flush();
  const retry=(await f.database.read()).meta.sendRetry;
  assert.equal(retry?.at,now+1500);
  const b=await f.start();
  const rename=b.updateFolder(y,{title:'새 이름'});
  b.close(); // The transaction commits without broadcasting its completion.
  await rename;
  await a.flush();
  assert.equal(a.getFolders().find(row=>row.id===y)?.title,'폴더1');
  assert.equal((await f.database.read()).outbox.size,2);
  assert.equal(a.getHasUnsent(y),false);
  assert.equal(await a.hasUnsentForPublish(y),true);
  assert.equal(await a.hasUnsentForPublish(z),false);
  assert.equal(attempts,1);
  assert.deepEqual((await f.database.read()).meta.sendRetry,retry);
});

test('next59b: a clean tab blocks publishing if the shared queue cannot be read',async t=>{
  await using(async(f,s)=>{
    const id=newFolderId();
    await s.putFolder(id,'저장된 폴더','K1');await s.flush();
    assert.equal(s.getHasUnsent(),false);
    assert.equal(await s.hasUnsentForPublish(id),false);
    t.mock.method(f.database,'read',async()=>{throw Error('read failed');});
    assert.equal(await s.hasUnsentForPublish(id),true);
  });
});

test('U-32 missing receipt resends identical batch; known receipt pulls rows before dequeue',async()=>{
  for(const found of [false,true]){
    const f=fixture(), seen:TuBatch[]=[],during:string[]=[];
    const s=await f.start({transport:async req=>{
      during.push(req.kind);
      if(req.kind==='apply'){
        seen.push(structuredClone(req.batch));
        if(seen.length===1){if(found)f.server.handle(owner,req);throw Error('lost reply');}
      }
      return f.server.handle(owner,req);
    }});
    try{await s.putTask(newTaskId(),{...place,title:'한 번'});await s.flush();
      const state=await f.database.read();assert.equal(state.meta.cursor,1);assert.equal(state.outbox.size,0);
      if(found){assert.deepEqual(during,['apply','lookup','pull']);assert.equal(seen.length,1);}
      else{assert.deepEqual(during,['apply','lookup','lookup','apply']);assert.deepEqual(seen[0],seen[1]);}
    }finally{s.close();}
  }
});
test('U-28/32 a partial lookup after process restart cannot dequeue a mixed replay',async()=>{
  let interrupted=true;
  const database=memoryDatabase({durable:true,beforeComplete:kind=>{
    if(kind==='ack' && interrupted){interrupted=false;throw Error('cut during ACK');}
  }});
  const f=fixture({database}),s=await f.start(),a=newTaskId(),b=newTaskId();
  await s.commitOps([put(a,'가'),put(b,'나')]);await s.flush();s.close();
  const lost=(await database.read()).meta.batch!;
  assert.ok(lost);assert.equal((await database.read()).meta.cursor,0);
  const reqs:TuRequest[]=[];
  const r=await f.start({open:undefined,transport:async req=>{
    reqs.push(req);
    if(req.kind==='lookup')return {ok:true,value:{results:[{opId:lost.commands[0].ops[0].opId,result:'applied'}]}};
    return f.server.handle(owner,req);
  }});
  try{
    await r.flush();assert.deepEqual(reqs.map(q=>q.kind),['lookup','apply']);
    assert.deepEqual(reqs[1],{kind:'apply',batch:lost});
    assert.equal((await database.read()).meta.cursor,2);assert.equal((await database.read()).outbox.size,0);
  }finally{r.close();}
});
test('paste over 500 operations commits all local commands and clears only the matching journal',async()=>{
  let cuts=0;
  const database=memoryDatabase({durable:true,beforeComplete:kind=>{if(kind==='local')cuts++;}});
  await using(async(f,s)=>{
    const ops=Array.from({length:507},(_,i)=>put(newTaskId(),'합성 '+i));
    const first=entry('붙인 글');
    s.noteInput(ops[0].id,first,true);
    await s.commitOps(ops,{id:ops[0].id,entry:first});
    assert.equal(cuts,1);assert.equal(s.getTasks().length,507);
    assert.equal(f.ls.getItem(journalKey(owner)),null);
    assert.deepEqual([...(await database.read()).outbox.values()].map(c=>c.ops.length),[500,7]);
  },{database});
});
test('U-33 precedence, unsaved journal and inaccessible durable storage',async()=>{
  const q={key:1,cmdId:'c',ops:[opTitle('id','a'),opTitle('id','b')],createdAt:1};
  assert.equal(saveStatus(false,0,0,true,[],0).state,'saved');
  assert.equal(saveStatus(false,0,0,true,[],1).state,'saving');
  assert.deepEqual(saveStatus(false,0,0,false,[q],1),{state:'offline',count:1});
  assert.equal(saveStatus(false,0,1,false,[q],1).state,'conflict');
  assert.equal(saveStatus(false,1,1,false,[q],1).state,'failed');
  await using(async(_f,s)=>{const id=newTaskId();await s.putTask(id,{...place,title:'메모리'});assert.equal(s.getTask(id)?.title,'메모리');assert.equal(s.getStatus().state,'failed');},
    {database:memoryDatabase()});
});
test('U-34 active child and ancestors defer remote edits to blur',async()=>{
  await using(async(f,s)=>{
    const parent=newTaskId(),child=newTaskId();f.remote([put(parent,'위'),put(child,'아래',parent)]);await s.flush();
    let p=0,c=0;s.subscribeTask(parent,()=>p++);s.subscribeTask(child,()=>c++);s.beginEdit(child);
    f.remote([opTitle(parent,'위 새 글',2),opTitle(child,'아래 새 글',2)]);await s.flush();
    assert.equal(s.getTask(parent)?.title,'위');assert.equal(s.getTask(child)?.title,'아래');assert.deepEqual([p,c],[0,0]);
    s.endEdit(child);assert.equal(s.getTask(parent)?.title,'위 새 글');assert.equal(s.getTask(child)?.title,'아래 새 글');assert.deepEqual([p,c],[1,1]);
  });
});
test('U-35 losing device keeps its draft until another device resolves',async()=>{
  await using(async(f,s)=>{
    const id=newTaskId();f.remote([put(id,'처음')]);await s.flush();
    f.remote([opTitle(id,'남긴 값',1)]);
    await s.setTitle(id,'이 기기 값');await s.flush();assert.equal(s.getTask(id)?.title,'이 기기 값');
    const conflict=s.getConflicts()[0];assert.ok(conflict);assert.equal(s.getStatus().state,'conflict');
    f.remote([{kind:'conflict.resolve',id:conflict.id,at:now,opId:newOpId(),choose:'kept'}]);await s.flush();
    assert.equal(s.getTask(id)?.title,'남긴 값');assert.equal(s.getConflicts().length,0);
  });
});
test('U-36 local undo grouped by editing session; moves use undoOf and history is bounded',async()=>{
  await using(async(f,s)=>{
    const a=newTaskId(),b=newTaskId();f.remote([put(a,'이동'),put(b,'제목')]);await s.flush();
    await s.moveTask(a,{do_unit:'day',do_date:'2026-11-19',do_time:null},'K2',today);await s.flush();
    s.beginEdit(b);await s.setTitle(b,'한');await s.setTitle(b,'한 글');s.endEdit(b);await s.flush();
    await s.undo();await s.flush();assert.equal(s.getTask(b)?.title,'제목');
    await s.undo();await s.flush();assert.equal(s.getTask(a)?.do_date,today);assert.equal(s.getTask(a)?.postpone_count,0);
    assert.ok(f.log.some(req=>req.kind==='apply' && req.batch.commands.some(c=>c.ops.some(op=>op.kind==='task.move' && op.undoOf))));
    for(let i=0;i<101;i++)await s.setTitle(b,'값'+i);
    assert.equal((await f.database.read()).meta.undo.length,100);
  });
});
test('U-37 one sync lock and cross-tab refresh including two simultaneous commands',async()=>{
  const f=fixture();let sends=0,max=0;
  const transport=async(req:TuRequest)=>{sends++;max=Math.max(max,sends);await tick();try{return f.server.handle(owner,req);}finally{sends--;}};
  const a=await f.start({transport}),b=await f.start({transport});
  try{
    const one=newTaskId(),two=newTaskId();
    await Promise.all([a.putTask(one,{...place,title:'가'}),b.putTask(two,{...place,title:'나'})]);
    await Promise.all([a.flush(),b.flush()]);await tick();
    assert.equal(max,1);assert.ok(a.getTask(two));assert.ok(b.getTask(one));assert.equal((await f.database.read()).outbox.size,0);
  }finally{a.close();b.close();}
});
test('U-37 absent coordination degrades second tab to read-only',async()=>{
  const f=fixture({tabs:{}});
  const a=await f.start(), b=await f.start();try{assert.equal(a.readOnly,false);assert.equal(b.readOnly,true);await assert.rejects(b.setTitle('x','쓰기'));}
  finally{a.close();b.close();}
});
test('U-38 authoritative replacement on a new epoch keeps old commands copyable',async()=>{
    const f=fixture();const stale=newTaskId(),fresh=newTaskId();f.remote([put(stale,'이전')]);const s=await f.start();await s.flush();
    await s.setTitle(stale,'보류');s.close();
    const dbstate=await f.database.read();const old=dbstate.rows.values().next().value!.value as TuTask;
    const epoch=2;
    const r=await f.start({open:{...open,epoch},transport:async req=> {
      assert.equal(req.kind,'pull');
      return {ok:true,value:{epoch,state:'moved',next:3,seq:3,purgeFloor:0,done:true,
        rows:{tasks:[{...old,id:fresh,title:'새 줄',seq:3}],folders:[],dayRecords:[]},conflicts:[]}};
    }});
    try{await r.flush();assert.ok(!r.getTask(stale));assert.equal(r.getTask(fresh)?.title,'새 줄');assert.equal(r.getHeld().length,1);
      assert.equal((await f.database.read()).meta.cursor,3);}
    finally{r.close();}
});
test('U-38 a previous epoch journal entry is held before its id can address a different task',async()=>{
  const f=fixture(),id=newTaskId();const s=await f.start();
  s.noteInput(id,entry('보존할 옛 입력'),true);s.close();
  const r=await f.start({open:{...open,epoch:2},online:()=>false});
  try{
    assert.equal(r.getTask(id),undefined);assert.equal((await f.database.read()).outbox.size,0);
    const held=r.getHeld()[0];assert.equal(held.reason,'epoch-mismatch');
    assert.ok(held.ops[0].kind==='task.put' && held.ops[0].row.title==='보존할 옛 입력');
    assert.ok(!f.ls.getItem(journalKey(owner)));
  }finally{r.close();}
});
test('U-39 (Codex int-g r4) the reading app\'s progress undo after another device\'s write is skipped: the device shows the server copy, nothing held or lost',async()=>{
  await using(async(f,s)=>{
    const id=newTaskId();f.remote([put(id,'보고서')]);await s.flush();
    await s.setProgress(id,30,today);await s.flush();
    // Another device records 80% since; this device has not pulled yet and undoes its 30% (applied here at once).
    f.remote([{kind:'record.put',id,opId:newOpId(),at:now+1,base:0,day:today,percent:80}]);
    await s.undo();
    assert.equal(s.getTask(id)?.percent,0,'the local undo shows at once');
    await s.flush();
    assert.equal(s.getSyncNotice()?.kind,'kept-other');
    assert.deepEqual([s.getTask(id)?.percent,s.getDayRecords(id).find(r=>r.day===today)?.percent],[80,80],'the server copy: the other device\'s 80%');
    const st=await f.database.read();
    assert.deepEqual([st.outbox.size,st.held.size,s.getHasUnsent()],[0,0,false]);
    // Without a write since, the undo runs and puts back exactly what its command found: 80%.
    await s.setProgress(id,50,today);await s.flush();
    assert.equal(s.getTask(id)?.percent,50);
    await s.undo();await s.flush();await s.flush();
    assert.deepEqual([s.getTask(id)?.percent,s.getDayRecords(id).find(r=>r.day===today)?.percent],[80,80]);
  });
});
test('U-40 (r5 P2) queued consecutive repeat.split ops resolve base sequentially from previous split result and never send base=0',async()=>{
  const f=fixture();
  let isOnline=true;
  let confirmedR1Seq=0;
  const r0='repeat-00000000-0000-4000-8000-0000000000a0',r1='repeat-00000000-0000-4000-8000-0000000000a1',r2='repeat-00000000-0000-4000-8000-0000000000a2';
  const s=await f.start({online:()=>isOnline,transport:async req=>{
    f.log.push(req);
    const reply=f.server.handle(owner,req);
    if(req.kind==='apply' && reply.ok && reply.value && 'changed' in reply.value && reply.value.changed?.repeats){
      const created=reply.value.changed.repeats.find(r=>r.id===r1 && !r.stopped_on);
      if(created)confirmedR1Seq=created.seq;
    }
    return reply;
  }});
  try{
    await s.commitOps([{kind:'repeat.put',id:r0,opId:newOpId(),at:now,row:{title:'원본',rule:{freq:'daily'},start_date:today,ends:{kind:'none'}}}]);
    await s.flush();
    const origSeq=s.getRepeats().find(r=>r.id===r0)!.seq;
    assert.ok(origSeq>0);
    f.log.length=0;

    isOnline=false;
    await s.commitOps([{kind:'repeat.split',id:r0,opId:newOpId(),at:now+1,base:origSeq,day:today,newId:r1,
      row:{title:'첫 분할',rule:{freq:'daily'},start_date:today,ends:{kind:'none'}}}]);
    await s.commitOps([{kind:'repeat.split',id:r1,opId:newOpId(),at:now+2,base:0,day:today,newId:r2,
      row:{title:'둘째 분할',rule:{freq:'daily'},start_date:today,ends:{kind:'none'}}}]);
    isOnline=true;
    await s.flush();

    const sentSplits=f.log.filter(r=>r.kind==='apply').flatMap(r=>r.batch.commands.flatMap(c=>c.ops)).filter(o=>o.kind==='repeat.split');
    assert.equal(sentSplits.length,2);
    assert.ok(confirmedR1Seq>origSeq);
    assert.deepEqual(sentSplits.map(o=>[o.id,o.row.title,o.base]),[[r0,'첫 분할',origSeq],[r1,'둘째 분할',confirmedR1Seq]]);
    assert.equal(s.getHeld().length,0);
    assert.equal(f.server.flowSnapshot(owner).repeats.find(r=>r.id===r2)?.title,'둘째 분할');
  }finally{s.close();}
});
