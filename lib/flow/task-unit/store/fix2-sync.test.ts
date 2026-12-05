import assert from 'node:assert/strict';
import test from 'node:test';
import { finishNoteOp } from '../compute/finish-prompt';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp, TuPutOp } from '../model/ops';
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
  const start=(transport:TuTransport=async req=>handle(req))=>createTuStore({owner,open,database,storage,transport,
    autoSync:false,now:()=>now,online:()=>true,wait:async()=>{}});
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

test('next14 #3: held completion note after HTTP 400 resends once preserving opId/expected/note+feel, clears stop, and leaves other held commands untouched',async()=>{
  const TODAY='2026-12-01';
  const database=memoryDatabase({durable:true});
  const server=new TuMemoryBackend([owner],()=>now);
  const data=new Map<string,string>();
  const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  const requests:TuRequest[]=[];
  let failNote400=false;
  const transport:TuTransport=async req=>{
    requests.push(req);
    if(failNote400 && req.kind==='apply' && req.batch.commands.some(c=>c.ops.some(o=>o.kind==='note.put')))
      return {ok:false,reason:'invalid'};
    return server.handle(owner,req);
  };
  const openStore=()=>createTuStore({owner,open,database,storage,transport,autoSync:false,now:()=>now,online:()=>true,wait:async()=>{}});
  const taskId=newTaskId(),otherBadId=newTaskId();
  let store=await openStore();
  let originalNoteOp!:Extract<TuOp,{kind:'note.put'}>;
  let heldNoteCmdId='';
  try {
    await store.putTask(taskId,{...place,do_unit:'day',do_date:TODAY,title:'완료 메모 테스트'});
    await store.setDone(taskId,true,TODAY);
    // Also create an unrelated held command to verify neither retrySync nor resendHeldNote sends it
    await store.putTask(otherBadId,{...place,title:'다른 거절',folder_id:newFolderId()});
    await store.flush();
    assert.equal(store.getHeld().length,1,'unrelated held command present');

    failNote400=true;
    originalNoteOp=finishNoteOp(store.getRecordNotes(),taskId,TODAY,{note:'완료 뒤 한 줄',feel:'easy'},{writeNotes:true,writeFeel:true}) as Extract<TuOp,{kind:'note.put'}>;
    assert.ok(originalNoteOp && originalNoteOp.kind==='note.put');
    await store.commitOps([originalNoteOp]);
    await store.flush();
    assert.equal(store.getStatus().stopped,'invalid');
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.length??0,0);
    const heldNote=store.getHeld().find(h=>h.ops[0]?.kind==='note.put');
    assert.ok(heldNote);
    heldNoteCmdId=heldNote.cmdId;
  } finally {store.close();}

  // Reopen: original text & feel survive; repeated 400 keeps held intact; global retrySync does not send held commands
  store=await openStore();
  try {
    const reopenedHeld=store.getHeld().find(h=>h.cmdId===heldNoteCmdId);
    assert.ok(reopenedHeld);
    assert.deepEqual(reopenedHeld.ops,[originalNoteOp]);

    // Repeat 400: stays held with same cmdId & original text/feel
    await store.resendHeldNote!(heldNoteCmdId);
    assert.equal(store.getStatus().stopped,'invalid');
    assert.equal(store.getHeld().filter(h=>h.ops[0]?.kind==='note.put').length,1);
    assert.equal(store.getHeld().find(h=>h.cmdId===heldNoteCmdId)?.reason,'shape');
    assert.equal(server.inspectBackup(owner).rows.recordNotes?.length??0,0);

    // Fault cleared: global retrySync alone clears stop but sends 0 held commands
    failNote400=false;
    const beforeApplies=requests.filter(r=>r.kind==='apply').length;
    await store.retrySync();
    assert.equal(requests.filter(r=>r.kind==='apply').length,beforeApplies,'retrySync does not resend held commands');
    assert.equal(store.getHeld().length,2);

    // Double-click resendHeldNote queues once with exact opId/expected/note+feel; held clears only on server receipt
    await Promise.all([store.resendHeldNote!(heldNoteCmdId),store.resendHeldNote!(heldNoteCmdId)]);
    await store.flush();
    const sentNoteApplies=requests.filter((r):r is Extract<TuRequest,{kind:'apply'}>=>r.kind==='apply' && r.batch.commands.some(c=>c.ops.some(o=>o.opId===originalNoteOp.opId)));
    const lastSent=sentNoteApplies.at(-1)!;
    assert.deepEqual(lastSent.batch.commands[0].ops,[originalNoteOp]);
    assert.equal(store.getHeld().some(h=>h.cmdId===heldNoteCmdId),false,'held note released after receipt');
    assert.equal(store.getHeld().length,1,'unrelated held command remains untouched');
    const savedNotes=server.inspectBackup(owner).rows.recordNotes??[];
    assert.equal(savedNotes.length,1);
    assert.deepEqual(savedNotes[0].fields,{note:'완료 뒤 한 줄',feel:'easy'});
  } finally {store.close();}
});

test('next14 #3: resendHeldNote handles lost reply + reopen, peer newer note (kept-other), and approved compare-save clears stop while preserving feel',async()=>{
  const TODAY='2026-12-01';
  const database=memoryDatabase({durable:true});
  const server=new TuMemoryBackend([owner],()=>now);
  const data=new Map<string,string>();
  const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  let mode:'ok'|'invalid'|'drop-after-apply'='ok';
  const transport:TuTransport=async req=>{
    if(req.kind==='apply' && req.batch.commands.some(c=>c.ops.some(o=>o.kind==='note.put'))){
      if(mode==='invalid')return {ok:false,reason:'invalid'};
      if(mode==='drop-after-apply'){
        server.handle(owner,req);
        mode='ok';
        throw new Error('reply lost');
      }
    }
    return server.handle(owner,req);
  };
  const openStore=()=>createTuStore({owner,open,database,storage,transport,autoSync:false,now:()=>now,online:()=>true,wait:async()=>{}});
  const task1=newTaskId(),task2=newTaskId();
  let store=await openStore();
  let held1='';
  try {
    await store.putTask(task1,{...place,do_unit:'day',do_date:TODAY,title:'응답 유실'});
    await store.putTask(task2,{...place,do_unit:'day',do_date:TODAY,title:'비교와 완료감'});
    await store.flush();
    mode='invalid';
    const op1=finishNoteOp(store.getRecordNotes(),task1,TODAY,{note:'유실 뒤 복구',feel:'ok'},{writeNotes:true,writeFeel:true})!;
    await store.commitOps([op1]);
    await store.flush();
    held1=store.getHeld()[0].cmdId;
    // Lose reply after server applied during resend -> held remains until confirmed on reopen
    mode='drop-after-apply';
    await store.resendHeldNote!(held1);
  } finally {store.close();}

  store=await openStore();
  try {
    await store.flush();
    assert.equal(store.getHeld().length,0);
    assert.equal(store.getStatus().state,'saved');
    assert.deepEqual(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===task1)?.fields,{note:'유실 뒤 복구',feel:'ok'});

    // Peer writes newer note with feel='hard'; local note.put hits 400 -> resend gets kept-other -> compare-save clears stop and keeps feel='hard'
    const peerOp=finishNoteOp([],task2,TODAY,{note:'다른 기기 최신 메모',feel:'hard'},{writeNotes:true,writeFeel:true})!;
    server.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops:[peerOp]}]}});
    mode='invalid';
    const localOp=finishNoteOp([],task2,TODAY,{note:'내 완료 메모'},{writeNotes:true})!;
    await store.commitOps([localOp]);
    await store.flush();
    const held2=store.getHeld()[0].cmdId;
    assert.equal(store.getStatus().stopped,'invalid');

    // Resend against newer peer version -> server returns kept-other, original stays held for compare
    mode='ok';
    await store.resendHeldNote!(held2);
    const afterKept=store.getHeld().find(h=>h.cmdId===held2);
    assert.ok(afterKept && afterKept.reason==='kept-other');
    assert.equal(store.getSavedNote('task',task2,TODAY).text,'다른 기기 최신 메모');

    // Unconfirmed overwrite still rejects (represents confirm dialog cancel)
    const saved=store.getSavedNote('task',task2,TODAY);
    await assert.rejects(store.resolveHeldNote(held2,{expected:saved.expected,text:'내 완료 메모',confirmed:false}),/confirm-note/);

    // Now simulate stop='invalid' again before approved compare-save: resolveHeldNote itself clears stop and preserves feel='hard'
    await database.change('meta',s=>{s.meta.stop='invalid';});
    await store.resolveHeldNote(held2,{expected:saved.expected,text:'내 완료 메모',confirmed:true});
    assert.equal(store.getHeld().length,0);
    assert.equal(store.getStatus().state,'saved');
    assert.deepEqual(server.inspectBackup(owner).rows.recordNotes?.find(r=>r.target_id===task2)?.fields,{note:'내 완료 메모',feel:'hard'});
  } finally {store.close();}
});
