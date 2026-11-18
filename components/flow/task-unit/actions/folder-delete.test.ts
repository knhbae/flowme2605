import test from 'node:test';
import assert from 'node:assert/strict';
import { newTaskId,newFolderId } from '../../../../lib/flow/task-unit/model/ids';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase,type TuDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import type { TuRequest } from '../../../../lib/flow/task-unit/model/wire';
import { deleteFolderForUndo,isFolderDeletionCurrent } from './folder-delete';

const owner='folder-delete-front-fix';
function open(backend:TuMemoryBackend,db:TuDatabase,log:TuRequest[]=[],online=()=>true){
  const storage=new Map<string,string>();
  return createTuStore({owner,database:db,autoSync:false,tabs:{},online,open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1},
    storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{storage.set(k,v);},removeItem:k=>{storage.delete(k);}},
    transport:async req=>{log.push(req);return backend.handle(owner,req);},wait:async()=>{}});
}
for(const mode of ['empty','keep','remove'] as const)test('folder delete '+mode+' keeps one Undo across offline edits and restores only its folder',async()=>{
  let connected=true;
  const backend=new TuMemoryBackend([owner]),db=memoryDatabase({durable:true}),log:TuRequest[]=[],s=await open(backend,db,log,()=>connected);
  try{
    const f=newFolderId(),id=newTaskId(),kid=newTaskId(),other=newTaskId();
    await s.putFolder(f,'폴더','D');
    if(mode!=='empty'){
      await s.putTask(id,{title:'부모',memo:'원문',do_unit:'none',sort_key:'B',folder_id:f});
      await s.putTask(kid,{title:'하위',do_unit:'none',parent_id:id,sort_key:'K'});
    }
    await s.putTask(other,{title:'다른 일',do_unit:'none',sort_key:'Z'});await s.flush();connected=false;
    const start=(await db.read()).meta.undo.length;
    const ticket=await deleteFolderForUndo(s,f,mode==='remove');
    assert.ok(isFolderDeletionCurrent(ticket,s.getFolders(),s.getHeld()));assert.equal((await db.read()).meta.undo.length,start+1);
    if(mode==='keep'){assert.equal(s.getTask(id)?.folder_id,null);assert.equal(s.getTask(id)?.deleted_at,null);}
    if(mode==='remove'){assert.ok(s.getTask(id)?.deleted_at);assert.ok(s.getTask(kid)?.deleted_at);}
    await s.setTitle(other,'나중 편집');
    await s.undo(ticket);assert.ok(!isFolderDeletionCurrent(ticket,s.getFolders(),s.getHeld()));assert.equal(s.getTask(other)?.title,'나중 편집');
    assert.equal((await db.read()).meta.undo.length,start+1);
    await assert.rejects(s.undo(ticket));assert.equal((await db.read()).meta.undo.length,start+1);
    connected=true;await s.flush();assert.deepEqual(s.getHeld(),[]);assert.equal(s.getFolders()[0].deleted_at,null);
    if(mode!=='empty'){assert.equal(s.getTask(id)?.folder_id,f);assert.equal(s.getTask(id)?.memo,'원문');assert.equal(s.getTask(kid)?.deleted_at,null);}
    const wire=log.flatMap(req=>req.kind==='apply'?req.batch.commands.flatMap(c=>c.ops):[]);
    assert.equal(wire.filter(o=>o.kind==='folder.delete').length,1);
    assert.deepEqual(wire.filter(o=>o.kind==='folder.restore').map(o=>o.deleteBatch),[ticket.deleteBatch]);
    await s.undo();await s.flush();assert.equal(s.getTask(other)?.title,'다른 일');assert.equal(s.getFolders()[0].deleted_at,null);
  }finally{s.close();}
});
test('failed local deletion restores the visible folder immediately, emits no ticket and can be retried',async()=>{
  let fail=false;const db=memoryDatabase({durable:true,beforeComplete:kind=>{if(fail&&kind==='local')throw Error('write failed');}});
  const s=await open(new TuMemoryBackend([owner]),db);
  try{
    const id=newFolderId();await s.putFolder(id,'폴더','D');await s.flush();const before=(await db.read()).meta.undo.length;
    fail=true;await assert.rejects(deleteFolderForUndo(s,id,false));assert.equal(s.getFolders()[0].deleted_at,null);
    assert.equal((await db.read()).meta.undo.length,before);assert.equal(s.getStatus().state,'failed');
    fail=false;const ticket=await deleteFolderForUndo(s,id,false);assert.ok(isFolderDeletionCurrent(ticket,s.getFolders(),[]));
    const held={cmdId:'held',heldAt:0,reason:'invalid',ops:[{id,kind:'folder.delete' as const,opId:'op',base:0,at:0,withTasks:false,deleteBatch:ticket.deleteBatch}]};
    assert.equal(isFolderDeletionCurrent(ticket,s.getFolders(),[held]),false);
    await db.change('ack',snapshot=>{snapshot.held.set(held.cmdId,{...held,key:99});});
    const undoCount=(await db.read()).meta.undo.length;await assert.rejects(s.undo(ticket));
    assert.equal((await db.read()).meta.undo.length,undoCount);
  }finally{s.close();}
});
test('volatile storage cannot report a durable folder deletion',async()=>{
  const s=await open(new TuMemoryBackend([owner]),memoryDatabase());
  try{
    const id=newFolderId();await s.putFolder(id,'기기에 저장되지 않은 폴더','B');
    await assert.rejects(deleteFolderForUndo(s,id,false));assert.equal(s.getFolders()[0].deleted_at,null);
  }finally{s.close();}
});
test('stale device deletion yields to another edit; an old ticket cannot undo a later deletion',async()=>{
  const backend=new TuMemoryBackend([owner]),a=await open(backend,memoryDatabase({durable:true})),b=await open(backend,memoryDatabase({durable:true}));
  try{
    const id=newFolderId();await a.putFolder(id,'폴더','A');await a.flush();await b.flush();
    const token=await deleteFolderForUndo(a,id,false);
    await b.updateFolder(id,{title:'다른 기기에서 바꿈'});await b.flush();await a.flush();
    assert.equal(isFolderDeletionCurrent(token,a.getFolders(),a.getHeld()),false);
    assert.equal(a.getFolders()[0].title,'다른 기기에서 바꿈');assert.equal(a.getFolders()[0].deleted_at,null);
    await assert.rejects(a.undo(token));
    const current=await deleteFolderForUndo(a,id,false);await a.flush();
    assert.notEqual(current.deleteBatch,token.deleteBatch);await assert.rejects(a.undo(token));
    assert.ok(isFolderDeletionCurrent(current,a.getFolders(),a.getHeld()));
    await a.undo(current);await a.flush();assert.equal(a.getFolders()[0].title,'다른 기기에서 바꿈');
  }finally{a.close();b.close();}
});
