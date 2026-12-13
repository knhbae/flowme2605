import { ConsentBlocked } from '../consent';
import assert from 'node:assert/strict';
import test from 'node:test';
import { finishNoteOp } from '../compute/finish-prompt';
import { newDeviceId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuPutOp } from '../model/ops';
import type { TuOpenValue, TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { enqueue } from './outbox';
import { Sender, type TuTransport } from './sender';

const owner='synthetic-fix2-sync';
const now=Date.UTC(2026,10,18);
const place={do_unit:'none' as const,do_date:null,folder_id:null,parent_id:null,sort_key:'K'};
const open:TuOpenValue={exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1};
const put=(id:string,title:string,folder_id:string|null=null):TuPutOp=>({
  id,opId:newOpId(),kind:'task.put',at:now,row:{...place,title,folder_id},
});
function fixture() {
  const database=memoryDatabase({durable:true});
  const server=new TuMemoryBackend([owner],()=>now);
  const data=new Map<string,string>();
  const storage={getItem:(k:string)=>data.get(k) ?? null,setItem:(k:string,v:string)=>{data.set(k,v);},
    removeItem:(k:string)=>{data.delete(k);}};
  const handle=(req:TuRequest)=>server.handle(owner,req);
  const start=(transport:TuTransport=async req=>handle(req),autoSync=false)=>createTuStore({owner,open,database,storage,transport,
    autoSync,now:()=>now,online:()=>true,wait:async()=>{}});
  return {database,handle,start};
}
function gate() {
  let release!:()=>void;
  const promise=new Promise<void>(resolve=>{release=resolve;});
  return {promise,release};
}

test('Fix 2 repeated rejected creates keep the latest draft per row and preserve compound commands',async()=>{
  const f=fixture(),store=await f.start();
  const id=newTaskId(),other=newTaskId(),saved=newTaskId(),folder=newFolderId();
  const compound=[put(id,'묶음 첫 줄',folder),put(other,'묶음 둘째 줄')];
  try {
    await store.commitOps(compound);
    await store.flush();
    for (const title of ['첫 수정','둘째 수정','마지막 수정']) {
      store.noteInput(id,{text:title,base:0,at:now,caret:title.length,place:{...place,folder_id:folder}});
      await store.flush();
    }
    await store.putTask(saved,{...place,title:'따로 저장할 줄'});
    await store.flush();
    const held=store.getHeld();
    assert.equal(held.length,2);
    assert.deepEqual(held.find(h=>h.ops.length===2)?.ops,compound);
    const latest=held.find(h=>h.ops.length===1);
    assert.equal(latest?.reason,'folder-missing');
    const op=latest?.ops[0];
    assert.equal(op?.kind==='task.put' && op.row.title,'마지막 수정');
    assert.equal(store.getTask(id)?.title,'마지막 수정');
    assert.equal(store.getTask(other)?.title,'묶음 둘째 줄');
    assert.equal(store.getTask(saved)?.title,'따로 저장할 줄');
    assert.equal((await f.database.read()).outbox.size,0);
  } finally {store.close();}
});

test('Fix 2 an invalid apply holds exactly its batch and never resends it after reopening',async()=>{
  const f=fixture(),started=gate(),resume=gate();
  const requests:TuRequest[]=[];
  const transport:TuTransport=async req=>{
    requests.push(req);
    if(req.kind==='apply' && requests.filter(r=>r.kind==='apply').length===1){
      started.release();
      await resume.promise;
      return {ok:false,reason:'invalid'};
    }
    return f.handle(req);
  };
  const store=await f.start(transport);
  const first=put(newTaskId(),'묶음에서 거절된 줄'),second=put(newTaskId(),'함께 거절된 줄');
  const late=put(newTaskId(),'보내는 동안 고친 줄');
  try {
    await store.commitOps([first,second]);
    const flushing=store.flush();
    await started.promise;
    await store.commitOps([late]);
    resume.release();
    await flushing;
    const saved=await f.database.read();
    assert.equal(saved.meta.batch,null);
    assert.equal(saved.meta.stop,'invalid');
    assert.deepEqual([...saved.outbox.values()].map(q=>q.ops),[[late]]);
    assert.equal(store.getStatus().stopped,'invalid');
    assert.equal(saved.held.size,1);
    const [held]=store.getHeld();
    assert.equal(held.reason,'shape');
    assert.deepEqual(held.ops,[first,second]);
    assert.equal(store.getStatus().state,'failed');
    assert.equal(store.getTask(first.id)?.title,first.row.title);
  } finally {resume.release();store.close();}
  const reopened=await f.start(transport);
  try {
    await reopened.flush();
    assert.equal(requests.filter(r=>r.kind==='apply').length,1);
    assert.equal(reopened.getStatus().stopped,'invalid');
    await reopened.retrySync();
    assert.equal((await f.database.read()).outbox.size,0);
    assert.equal(reopened.getHeld().length,1);
    assert.equal(reopened.getTask(late.id)?.title,late.row.title);
    assert.deepEqual(requests.filter(r=>r.kind==='apply').map(r=>r.batch.commands.flatMap(c=>c.ops)),[[first,second],[late]]);
  } finally {reopened.close();}
});

test('discard resumes only later queued edits in order and stops again on another invalid apply',async()=>{
  const f=fixture(),first=put(newTaskId(),'첫 거절'),late=put(newTaskId(),'나중 1'),last=put(newTaskId(),'나중 2');
  const sent:string[][]=[];
  const store=await f.start(async req=>{
    if(req.kind!=='apply')return f.handle(req);
    sent.push(req.batch.commands.flatMap(c=>c.ops.map(op=>op.opId)));
    return {ok:false,reason:'invalid'};
  },true);
  try{
    await store.commitOps([first]);
    await store.flush();
    await store.commitOps([late]);
    await store.commitOps([last]);
    await store.flush();
    assert.deepEqual(sent,[[first.opId]]);
    await store.discardHeld(store.getHeld()[0].cmdId);
    for(let n=0;n<100 && store.getHeld().length<2;n++)await new Promise(resolve=>setTimeout(resolve,20));
    assert.deepEqual(store.getHeld().map(h=>h.ops),[[late],[last]]);
    await store.flush();
    assert.equal(store.getStatus().stopped,'invalid');
    assert.deepEqual(sent,[[first.opId],[late.opId,last.opId]]);
  }finally{store.close();}
});

test('discarding a refused move drops its dependent link but never a later edit in the same extra group',async()=>{
  const f=fixture(), id=newTaskId();
  let refuse=false;
  const store=await f.start(async req=>req.kind==='apply' && refuse?{ok:false,reason:'invalid'}:f.handle(req));
  try{
    await store.commitOps([put(id,'이동')]);
    await store.flush();
    const base=store.getTask(id)!.seq;
    await store.moveTask(id,{do_unit:'day',do_date:'2026-11-18',do_time:null},'K','2026-11-18');
    // The link side of prepareSnaps waits for the move. Editing the place is a separate gesture.
    await f.database.change('local',s=>{
      const [lead]=s.outbox.values();
      enqueue(s,[{kind:'task.set',group:'extra',base,id,opId:newOpId(),at:now,
        value:{own_values:{base:{id:newTaskId(),gap:{months:0,days:1}}}}}],now,false,lead.cmdId);
    });
    await store.commitOps([{kind:'task.set',group:'extra',base,id,opId:newOpId(),at:now,value:{own_values:{place:'회의실'}}}]);
    refuse=true;
    await store.flush();
    await store.discardHeld(store.getHeld()[0].cmdId);
    refuse=false;
    await store.flush();
    assert.deepEqual(store.getConfirmedTask?.(id)?.own_values,{place:'회의실'});
    assert.equal(store.getConfirmedTask?.(id)?.do_date,null);
  }finally{store.close();}
});

test('an older queue that merged a later edit into a dependent link keeps that edit recoverable on refusal',async()=>{
  const f=fixture(), id=newTaskId();
  let refuse=false;
  const store=await f.start(async req=>req.kind==='apply' && refuse?{ok:false,reason:'invalid'}:f.handle(req));
  try{
    await store.commitOps([put(id,'이동')]);
    await store.flush();
    await store.moveTask(id,{do_unit:'day',do_date:'2026-11-18',do_time:null},'K','2026-11-18');
    const edit={kind:'task.set' as const,group:'extra' as const,base:store.getTask(id)!.seq,id,opId:newOpId(),at:now,
      value:{own_values:{place:'보존할 장소'}}};
    await f.database.change('local',s=>{
      const [lead]=s.outbox.values();
      const side=enqueue(s,[edit],now,false,lead.cmdId);
      s.outbox.set(side.key,{...side,absorbed:[newOpId()]});
    });
    refuse=true;
    await store.flush();
    await store.discardHeld(store.getHeld().find(h=>h.ops[0].kind==='task.move')!.cmdId);
    assert.deepEqual(store.getHeld().map(h=>h.ops),[[edit]]);
    assert.equal(store.getTask(id)?.do_date,null);
  }finally{store.close();}
});

test('discarding an unrelated hold cannot resume a move stopped during invalid receipt lookup',async()=>{
  const f=fixture(),id=newTaskId(), applied:string[]=[];
  let block=false;
  const store=await f.start(async req=>{
    if(req.kind==='apply' && block){
      applied.push(req.batch.batchId);
      return {ok:false,reason:'invalid'};
    }
    if(req.kind==='lookup' && block)return {ok:false,reason:'invalid'};
    return f.handle(req);
  });
  try{
    await store.commitOps([put(id,'할 일')]);
    await store.commitOps([put(newTaskId(),'다른 보류',newFolderId())]);
    await store.flush();
    const [other]=store.getHeld();
    assert.equal(other.reason,'folder-missing');
    block=true;
    await store.moveTask(id,{do_unit:'day',do_date:'2026-11-18',do_time:null},'K','2026-11-18');
    await store.flush();
    assert.equal(store.getStatus().stopped,'invalid');
    assert.equal((await f.database.read()).meta.batch?.batchId,applied[0]);
    await store.discardHeld(other.cmdId);
    block=false;
    await store.flush();
    assert.equal(store.getStatus().stopped,'invalid');
    assert.equal((await f.database.read()).meta.batch?.batchId,applied[0]);
    assert.equal(store.getConfirmedTask?.(id)?.do_date,null);
    await store.retrySync();
    assert.equal(store.getConfirmedTask?.(id)?.do_date,'2026-11-18');
  }finally{store.close();}
});

for (const reason of ['origin-denied','signing-config'] as const) test('server setting '+reason+' keeps the batch through reload until explicit retry',async()=>{
  const f=fixture(), recorded:TuRequest[]=[];
  let fixed=false;
  const transport:TuTransport=async req=>{
    recorded.push(req);
    return req.kind==='apply'&&!fixed?{ok:false,reason}:f.handle(req);
  };
  const item=put(newTaskId(),'설정 복구 뒤 보낼 줄');
  const store=await f.start(transport);
  try {
    await store.commitOps([item]); await store.flush();
    assert.equal(store.getStatus().stopped,reason);
    assert.equal(store.getHeld().length,0);
  } finally {store.close();}
  fixed=true;
  const next=await f.start(transport);
  try {
    await next.flush();
    assert.equal(recorded.filter(r=>r.kind==='apply').length,1);
    assert.equal(next.getStatus().stopped,reason);
    await next.retrySync();
    const submitted=recorded.filter(r=>r.kind==='apply');
    assert.equal(submitted.length,2);
    assert.deepEqual(submitted[0],submitted[1]);
    assert.equal(next.getStatus().state,'saved');
    assert.equal(next.getTask(item.id)?.title,item.row.title);
  } finally {next.close();}
});

test('Fix 2 a title edited during a rejected create remains one copyable, retryable draft',async()=>{
  const f=fixture(),started=gate(),resume=gate(),folder=newFolderId(),id=newTaskId();
  let applies=0;
  const store=await f.start(async req=>{
    if(req.kind==='apply' && ++applies===2){started.release();await resume.promise;}
    return f.handle(req);
  });
  const input=(text:string)=>({text,at:now,caret:text.length,base:0,place:{...place,folder_id:folder}});
  try {
    await store.putTask(id,{...place,title:'처음',folder_id:folder,memo:'유지할 메모'});
    await store.flush();
    store.noteInput(id,input('첫 수정'));
    const flushing=store.flush();
    await started.promise;
    store.noteInput(id,input('보내는 도중 고친 제목'));
    store.endEdit(id);
    const pending=await f.database.read();
    assert.deepEqual([...pending.outbox.values()].map(q=>q.ops[0].kind),['task.put','task.set']);
    resume.release();
    await flushing;
    const held=store.getHeld();
    assert.equal(held.length,1);
    assert.equal(held[0].reason,'folder-missing');
    const latest=held[0].ops[0];
    assert.equal(latest.kind==='task.put' && latest.row.title,'보내는 도중 고친 제목');
    assert.equal(latest.kind==='task.put' && latest.row.memo,'유지할 메모');
    await store.putFolder(folder,'이제 있는 폴더','K');
    await store.retryHeld(held[0].cmdId);
    await store.flush();
    assert.equal(store.getStatus().state,'saved');
    assert.equal(store.getTask(id)?.title,'보내는 도중 고친 제목');
    assert.equal(store.getTask(id)?.memo,'유지할 메모');
  } finally {resume.release();store.close();}
});

test('Fix 2 create collisions on a saved row stay individually visible',async()=>{
  const f=fixture(),store=await f.start(),id=newTaskId();
  try {
    await store.putTask(id,{...place,title:'저장된 줄'});
    await store.flush();
    const first=put(id,'첫 중복'),second=put(id,'둘째 중복');
    await store.commitOps([first]);
    await store.commitOps([second]);
    await store.flush();
    assert.deepEqual(store.getHeld().map(h=>[h.reason,h.ops]),[['exists',[first]],['exists',[second]]]);
  } finally {store.close();}
});

test('Fix 2 a flush during the final pull drains newly committed work before its promise settles',async()=>{
  const f=fixture(),pulling=gate(),resume=gate();
  const op=put(newTaskId(),'숨긴 뒤 확정한 줄'),requests:TuRequest[]=[];
  await f.database.change('meta',s=>{s.meta.epoch=1;s.meta.state='moved';s.meta.deviceId=newDeviceId();});
  const sender=new Sender({read:f.database.read,write:f.database.change,lead:work=>work(),online:()=>true,
    now:()=>now,wait:async()=>{},network:()=>{},transport:async req=>{
      requests.push(req);
      if(req.kind==='pull'){pulling.release();await resume.promise;}
      return f.handle(req);
    }});
  try {
    const first=sender.flush();
    await pulling.promise;
    await f.database.change('local',s=>{enqueue(s,[op],now);});
    const second=sender.flush();
    resume.release();
    await Promise.all([first,second]);
    assert.deepEqual(requests.map(r=>r.kind),['pull','apply']);
    assert.equal((await f.database.read()).outbox.size,0);
  } finally {resume.release();sender.close();}
});

test('next14 r2: held note matches next13 (no resendHeldNote, resolveHeldNote returns locally without blocking on server reply, offline discard never saves to server)',async()=>{
  const TODAY='2026-12-01';
  const database=memoryDatabase({durable:true});
  const server=new TuMemoryBackend([owner],()=>now);
  const data=new Map<string,string>();
  const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  let online=true;
  let mode:'ok'|'invalid'|'pause'='ok';
  const paused=gate(),reply=gate();
  const transport:TuTransport=async req=>{
    if(req.kind==='apply' && req.batch.commands.some(c=>c.ops.some(o=>o.kind==='note.put'))){
      if(mode==='invalid')return {ok:false,reason:'invalid'};
      if(mode==='pause'){
        const res=server.handle(owner,req);
        paused.release();
        await reply.promise;
        return res;
      }
    }
    return server.handle(owner,req);
  };
  const store=await createTuStore({owner,open,database,storage,transport,autoSync:false,now:()=>now,online:()=>online,wait:async()=>{}});
  const t1=newTaskId(),t2=newTaskId();
  try {
    assert.equal('resendHeldNote' in store,false,'resendHeldNote is removed as in next13');
    await store.putTask(t1,{...place,do_unit:'day',do_date:TODAY,title:'보관 메모 1'});
    await store.putTask(t2,{...place,do_unit:'day',do_date:TODAY,title:'보관 메모 2'});
    await store.flush();

    // 1) Offline discard after HTTP 400 leaves 0 outbox items and 0 server notes after reconnect.
    mode='invalid';
    const op1=finishNoteOp(store.getRecordNotes(),t1,TODAY,{note:'버릴 원문',feel:'easy'},{writeNotes:true,feelWrite:true});
    assert.ok(op1 && op1.kind==='note.put');
    await store.commitOps([op1]);
    await store.flush();
    const held1=store.getHeld().find(h=>h.ops[0]?.opId===op1.opId);
    assert.ok(held1);
    online=false;
    await store.discardHeld(held1.cmdId);
    assert.equal(store.getHeld().length,0);
    assert.equal((await database.read()).outbox.size,0);
    online=true;mode='ok';
    await store.retrySync();
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===t1),undefined);

    // 2) resolveHeldNote returns immediately after local commit (never blocks waiting for a delayed server reply).
    mode='invalid';
    const op2=finishNoteOp(store.getRecordNotes(),t2,TODAY,{note:'비교할 원문'},{writeNotes:true,feelWrite:true});
    assert.ok(op2 && op2.kind==='note.put');
    await store.commitOps([op2]);
    await store.flush();
    const held2=store.getHeld().find(h=>h.ops[0]?.opId===op2.opId);
    assert.ok(held2);
    mode='pause';
    await store.resolveHeldNote(held2.cmdId,{expected:null,text:'수정한 문장',confirmed:false});
    // Local outbox has the command immediately, while transport has not even had to finish.
    assert.equal((await database.read()).outbox.size,1);
    const syncing=store.retrySync();
    await paused.promise;
    reply.release();
    await syncing;
    assert.equal(store.getHeld().length,0);
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===t2)?.fields.note,'수정한 문장');
  } finally {reply.release();store.close();}
});

test('held note lock: (1) offline compare-save refuses discardHeld and keeps outbox intact; (2) pending receipt locks card until ack; (control) plain discard still works',async()=>{
  const TODAY='2026-12-06';
  const database=memoryDatabase({durable:true});
  const server=new TuMemoryBackend([owner],()=>now);
  const data=new Map<string,string>();
  const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  let online=true;
  let mode:'ok'|'invalid'|'pause'='ok';
  let paused=gate(),reply=gate();
  const transport:TuTransport=async req=>{
    if(req.kind==='apply' && req.batch.commands.some(c=>c.ops.some(o=>o.kind==='note.put'))){
      if(mode==='invalid')return {ok:false,reason:'invalid'};
      if(mode==='pause'){
        const res=server.handle(owner,req);
        paused.release();
        await reply.promise;
        return res;
      }
    }
    return server.handle(owner,req);
  };
  const openStore=()=>createTuStore({owner,open,database,storage,transport,autoSync:false,now:()=>now,online:()=>online,wait:async()=>{}});
  let store=await openStore();
  const t1=newTaskId(),t1b=newTaskId(),t2=newTaskId(),t3=newTaskId(),t4=newTaskId();
  try {
    for(const [id,title] of [[t1,'경로1 수정'],[t1b,'경로1 덮어쓰기'],[t2,'경로2 응답대기'],[t3,'대조군 버리기'],[t4,'새400 재보관']] as const){
      await store.putTask(id,{...place,do_unit:'day',do_date:TODAY,title});
    }
    await store.flush();

    // (1a) HTTP 400 -> offline compare-save -> discardHeld rejects with pending-note & outbox stays 1 -> reconnect saves compare-saved text only.
    mode='invalid';
    const op1=finishNoteOp(store.getRecordNotes(),t1,TODAY,{note:'원래 메모'},{writeNotes:true});
    assert.ok(op1 && op1.kind==='note.put');
    await store.commitOps([op1]);
    await store.flush();
    const held1=store.getHeld().find(h=>h.ops[0]?.opId===op1.opId);
    assert.ok(held1);
    assert.equal(store.heldNoteState?.(held1.cmdId),null);
    assert.equal((await store.readHeldNoteForReview?.(held1.cmdId))?.cmdId,held1.cmdId);
    let statusNotified=0;
    const unsub=store.subscribeStatus(()=>{statusNotified++;});
    online=false;
    await store.resolveHeldNote(held1.cmdId,{expected:null,text:'비교해서 고친 글',confirmed:false});
    assert.ok(statusNotified>0,'subscribeStatus fires when a held card locks even though status stays failed');
    assert.equal(store.heldNoteState?.(held1.cmdId),'waiting');
    assert.equal(await store.readHeldNoteForReview?.(held1.cmdId),null);
    await assert.rejects(store.discardHeld(held1.cmdId),/pending-note/);
    assert.equal(store.getHeld().length,1,'held card stays intact while compare-save is queued');
    assert.equal((await database.read()).outbox.size,1,'outbox keeps the 1 compare-save command');
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===t1),undefined);
    unsub();
    online=true;mode='ok';
    await store.retrySync();
    assert.equal(store.getHeld().length,0);
    assert.equal((await database.read()).outbox.size,0);
    assert.equal(store.heldNoteState?.(held1.cmdId),null);
    assert.equal(await store.readHeldNoteForReview?.(held1.cmdId),null);
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===t1)?.fields.note,'비교해서 고친 글');

    // (1b) After stop cleared by retrySync, offline overwrite still locks across reload, refuses discardHeld, and reconnect flush saves it once.
    mode='invalid';
    const op1b=finishNoteOp(store.getRecordNotes(),t1b,TODAY,{note:'원문 덮어쓰기'},{writeNotes:true});
    assert.ok(op1b && op1b.kind==='note.put');
    await store.commitOps([op1b]);
    await store.flush();
    const held1b=store.getHeld().find(h=>h.ops[0]?.opId===op1b.opId);
    assert.ok(held1b);
    mode='ok';
    await store.retrySync(); // clears stop='invalid' while held card remains
    assert.equal(store.getStatus().stopped,undefined);
    online=false;
    await store.resolveHeldNote(held1b.cmdId,{expected:null,text:'원문 덮어쓰기',confirmed:true});
    assert.equal(store.heldNoteState?.(held1b.cmdId),'waiting');
    await assert.rejects(store.discardHeld(held1b.cmdId),/pending-note/);
    store.close();
    store=await openStore();
    assert.equal(store.heldNoteState?.(held1b.cmdId),'waiting','lock persists across store reload');
    await assert.rejects(store.discardHeld(held1b.cmdId),/pending-note/);
    online=true;
    assert.equal(store.heldNoteState?.(held1b.cmdId),'sending');
    await store.flush();
    assert.equal(store.getHeld().length,0);
    assert.equal((await database.read()).outbox.size,0);
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===t1b)?.fields.note,'원문 덮어쓰기');

    // (2) Compare-save awaiting delayed receipt locks card (cannot edit/resolve again or discard); receipt clears card and leaves 1 server note.
    mode='invalid';
    const op2=finishNoteOp(store.getRecordNotes(),t2,TODAY,{note:'응답 전 원문'},{writeNotes:true});
    assert.ok(op2 && op2.kind==='note.put');
    await store.commitOps([op2]);
    await store.flush();
    const held2=store.getHeld().find(h=>h.ops[0]?.opId===op2.opId);
    assert.ok(held2);
    await store.resolveHeldNote(held2.cmdId,{expected:null,text:'첫 비교 문장',confirmed:false});
    // Send-stopped by 400 -> waiting until retrySync clears stop.
    assert.equal(store.heldNoteState?.(held2.cmdId),'waiting');
    paused=gate();reply=gate();
    mode='pause';
    const syncing=store.retrySync();
    await paused.promise;
    // Stop cleared, apply in flight -> locked as sending; neither re-edit nor discard can proceed.
    assert.equal(store.heldNoteState?.(held2.cmdId),'sending');
    await assert.rejects(store.resolveHeldNote(held2.cmdId,{expected:null,text:'둘째 비교 문장',confirmed:false}),/pending-note/);
    await assert.rejects(store.discardHeld(held2.cmdId),/pending-note/);
    reply.release();
    await syncing;
    assert.equal(store.getHeld().length,0);
    assert.equal((await database.read()).outbox.size,0);
    assert.equal(store.heldNoteState?.(held2.cmdId),null);
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===t2)?.fields.note,'첫 비교 문장');

    // (control) Without compare-save, offline discard works as before and server stays at 0 notes after reconnect.
    mode='invalid';
    const op3=finishNoteOp(store.getRecordNotes(),t3,TODAY,{note:'그냥 버릴 원문'},{writeNotes:true});
    assert.ok(op3 && op3.kind==='note.put');
    await store.commitOps([op3]);
    await store.flush();
    const held3=store.getHeld().find(h=>h.ops[0]?.opId===op3.opId);
    assert.ok(held3);
    assert.equal(store.heldNoteState?.(held3.cmdId),null);
    online=false;
    await store.discardHeld(held3.cmdId);
    assert.equal(store.getHeld().length,0);
    assert.equal((await database.read()).outbox.size,0);
    online=true;mode='ok';
    await store.retrySync();
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===t3),undefined);

    // (new 400) If server rejects the compare-save too, a new held card is created and lock releases.
    mode='invalid';
    const op4=finishNoteOp(store.getRecordNotes(),t4,TODAY,{note:'거절 원문'},{writeNotes:true});
    assert.ok(op4 && op4.kind==='note.put');
    await store.commitOps([op4]);
    await store.flush();
    const held4=store.getHeld().find(h=>h.ops[0]?.opId===op4.opId);
    assert.ok(held4);
    await store.resolveHeldNote(held4.cmdId,{expected:null,text:'다시 거절될 수정문',confirmed:false});
    assert.equal(store.heldNoteState?.(held4.cmdId),'waiting');
    await store.retrySync(); // still mode='invalid' -> server rejects compare-save too
    assert.equal((await database.read()).outbox.size,0);
    assert.equal(store.heldNoteState?.(held4.cmdId),null);
    assert.ok(store.getHeld().some(h=>h.ops[0]?.kind==='note.put' && h.ops[0].values.note==='다시 거절될 수정문'));
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===t4),undefined);
  } finally {reply.release();store.close();}
});

test('a consent refusal retires the sender and preserves the exact batch until a confirmed session reopens',async()=>{
  for(const locked of [false,true]){
    const f=fixture(),requests:string[]=[];
    const op=put(newTaskId(),'기다리는 수정');
    const store=await f.start(async request=>{requests.push(request.kind);throw new ConsentBlocked(locked);});
    await store.commitOps([op]);
    await store.flush();
    const blocked=await f.database.read();
    assert.deepEqual(blocked.meta.batch?.commands[0].ops,[op]);
    assert.equal(blocked.outbox.size,1);
    assert.equal(blocked.held.size,0);
    await store.flush();await store.retrySync();
    assert.deepEqual(requests,['apply']);
    assert.deepEqual((await f.database.read()).outbox,blocked.outbox);
    store.close();
    if(!locked){
      const resumed=await f.start(async request=>{
        if(request.kind==='apply')assert.deepEqual(request.batch,blocked.meta.batch);
        return f.handle(request);
      });
      try{await resumed.flush();assert.equal((await f.database.read()).outbox.size,0);}
      finally{resumed.close();}
    }
  }
});
