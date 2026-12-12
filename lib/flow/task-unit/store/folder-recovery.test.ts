import assert from 'node:assert/strict';
import test from 'node:test';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId,newTaskId} from '../model/ids';
import type {TuOp} from '../model/ops';
import {isTuApplyResult,isTuPullResult,type TuOpenValue,type TuRequest} from '../model/wire';
import {TuMemoryBackend} from '../server/memory-backend';
import {createTuStore} from './create-store';
import {emptySnapshot,memoryDatabase} from './idb';
import {recoverFolderCommands} from './folder-recovery';
import {localOp,putValue} from './memory-store';

const owner='synthetic-folder-race',at=Date.parse('2026-11-18T09:00:00Z');
const head=(id:string)=>({id,opId:newOpId(),at});
const folder=(id:string,title='운동'):TuOp=>({...head(id),kind:'folder.put',row:{title,sort_key:'K'}});
const task=(id:string,title:string,folder_id:string|null):TuOp=>({...head(id),kind:'task.put',row:{title,memo:'메모 '+title,do_unit:'none',sort_key:'K',folder_id}});
const open:TuOpenValue={exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1};
function setup(){
  const server=new TuMemoryBackend([owner],()=>at),database=memoryDatabase({durable:true}),peer=newDeviceId();
  const data=new Map<string,string>(),requests:TuRequest[]=[];
  const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  let drop=false;
  function send(ops:TuOp[]){
    const result=server.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',deviceId:peer,batchId:newBatchId(),epoch:1,cursor:0,commands:[{cmdId:newCmdId(),ops}]}});
    assert.ok(isTuApplyResult(result)&&result.ok);return result.value;
  }
  function rows(){
    const result=server.handle(owner,{kind:'pull',cursor:0,max:2000});assert.ok(isTuPullResult(result)&&result.ok);return result.value.rows;
  }
  const start=()=>createTuStore({owner,open,storage,database,autoSync:false,online:()=>true,now:()=>at,wait:async()=>{},transport:async req=>{
    requests.push(structuredClone(req));const result=server.handle(owner,req);
    if(req.kind==='apply' && drop){drop=false;throw Error('lost response');}
    return result;
  }});
  return {start,send,rows,database,requests,drop:()=>{drop=true;}};
}
test('two offline devices choose the same normalized root folder and keep five task IDs, titles and memos',async()=>{
  const f=setup(),winner=newFolderId(),loser=newFolderId(),s=await f.start();
  try{
    f.send([folder(winner,'운동 A')]);
    await s.putFolder(loser,'  운동   a  ','M');
    const ids=Array.from({length:5},()=>newTaskId());
    for(const [i,id] of ids.entries())await s.commitOps([task(id,'글 '+i,loser)]);
    await s.flush();assert.equal(s.getHeld().length,0);assert.equal(s.getHasUnsent(),false);
    const saved=f.rows();assert.deepEqual(saved.folders.map(r=>r.id),[winner]);
    for(const [i,id] of ids.entries()){
      const row=saved.tasks.find(r=>r.id===id)!;assert.deepEqual([row.folder_id,row.title,row.memo],[winner,'글 '+i,'메모 글 '+i]);
    }
    const retried=f.requests.filter(r=>r.kind==='apply').slice(1).flatMap(r=>r.batch.commands.flatMap(c=>c.ops));
    assert.deepEqual(retried.map(o=>o.kind),Array(5).fill('task.put'));
    assert.ok(retried.every(o=>o.at===at));assert.ok(!s.getSyncNotice());
    s.close();const reopened=await f.start();
    try{
      const id=newTaskId();await reopened.commitOps([task(id,'늦게 복구한 입력',loser)]);await reopened.flush();
      assert.equal(f.rows().tasks.find(t=>t.id===id)?.folder_id,winner);
    }finally{reopened.close();}
  }finally{s.close();}
});
test('the duplicate create and first task share a command, survive a lost receipt and undo only the new task',async()=>{
  const f=setup(),winner=newFolderId(),loser=newFolderId(),id=newTaskId(),s=await f.start();
  try{
    f.send([folder(winner)]);f.drop();
    await s.commitOps([folder(loser),task(id,'첫 글',loser)]);await s.flush();
    assert.ok(f.requests.some(r=>r.kind==='lookup'));assert.equal(s.getTask(id)?.folder_id,winner);assert.equal(s.getHeld().length,0);
    const sends=f.requests.filter(r=>r.kind==='apply').flatMap(r=>r.batch.commands);
    assert.deepEqual(sends.map(c=>c.ops.map(o=>o.kind)),[['folder.put','task.put'],['task.put']]);
    assert.notEqual(sends[0].ops[1].opId,sends[1].ops[0].opId);
    await s.undo();await s.flush();assert.ok(s.getTask(id)?.deleted_at);
    assert.equal(s.getFolders().find(r=>r.id===winner)?.deleted_at,null);assert.equal(s.getHeld().length,0);
  }finally{s.close();}
});
test('a removed destination saves new tasks and existing assignments without resending titles or memos',async()=>{
  const f=setup(),gone=newFolderId(),existing=newTaskId(),fresh=newTaskId(),s=await f.start();
  try{
    f.send([folder(gone),task(existing,'원래 글',null)]);await s.flush();
    f.send([{...head(gone),kind:'folder.delete',base:1000,deleteBatch:newCmdId(),withTasks:false},
      {...head(existing),kind:'task.set',group:'title',base:1000,value:{title:'다른 기기 편집'}}]);
    await s.setFolder(existing,gone);await s.commitOps([task(fresh,'오프라인 글',gone)]);await s.flush();
    assert.equal(s.getHeld().length,0);assert.equal(s.getSyncNotice()?.kind,'folder-removed');
    assert.deepEqual([s.getTask(existing)?.title,s.getTask(existing)?.folder_id,s.getTask(fresh)?.folder_id],['다른 기기 편집',null,null]);
    const sent=f.requests.filter(r=>r.kind==='apply').at(-1)!.batch.commands.flatMap(c=>c.ops);
    const edit=sent.find(o=>o.id===existing)!;assert.ok(edit.kind==='task.set' && edit.group==='folder');assert.deepEqual(edit.value,{folder_id:null});
    assert.equal(JSON.stringify(edit).includes('원래 글'),false);assert.equal(JSON.stringify(edit).includes('메모'),false);
  }finally{s.close();}
});
test('opening a pre-fix rejected folder retry removes undo by the remapped receipt even without the old ID',async()=>{
  const f=setup(),id=newTaskId(),op=task(id,'거절된 작업',null),cmdId=newCmdId(),firstOpId=newOpId();
  await f.database.change('meta',s=>{
    const back:TuOp={...head(id),kind:'task.delete',base:0,deleteBatch:newCmdId()};
    s.held.set(cmdId,{cmdId,key:1,heldAt:at,reason:'missing',ops:[op]});
    s.meta.undo=[{firstOpId,ops:[back],sources:{[op.opId]:back.opId}}];
  });
  const store=await f.start();
  try{
    assert.equal(store.canUndoCommand({firstOpId}),false);
    await store.undo();await store.flush();
    assert.equal(f.requests.some(r=>r.kind==='apply'),false);
  }finally{store.close();}
});
for(const offline of [false,true])test('a refused folder assignment cannot show a peer-deleted task as live, offline reopen='+offline,async()=>{
  const f=setup(),id=newTaskId(),winner=newFolderId(),cmdId=newCmdId();
  f.send([folder(winner),task(id,'다른 기기에서 삭제',null)]);
  const s=await f.start();
  try{
    await s.flush();
    const op:TuOp={...head(id),kind:'task.set',group:'folder',base:s.getTask(id)!.seq,value:{folder_id:winner}};
    f.send([{...head(id),kind:'task.delete',base:1000,deleteBatch:newCmdId()}]);
    const tombstone=f.rows().tasks.find(t=>t.id===id)!;
    assert(tombstone.deleted_at);
    await f.database.change('meta',state=>{
      state.held.set(cmdId,{cmdId,key:++state.meta.serial,ops:[op],reason:'missing',absorbed:[newOpId()],heldAt:at});
      if(offline){
        // The previous build overlaid the held assignment on the deletion in its local cache.
        putValue(state,'task',id,tombstone,false);
        localOp(state,op,at);
      }
    });
    if(!offline)await s.flush();
    const view=offline?await createTuStore({owner,database:f.database,autoSync:false,online:()=>false,tabs:{},now:()=>at}):s;
    try{
      assert.equal(view.getTask(id)?.deleted_at,tombstone.deleted_at);
      assert.equal(view.getHeld()[0].cmdId,cmdId);
      assert.equal((await f.database.read()).outbox.size,0);
      assert.equal(f.requests.some(r=>r.kind==='apply'),false);
    }finally{if(offline)view.close();}
  }finally{s.close();}
});
test('an unrelated nested or locally optimistic name never becomes the destination, and an earlier epoch is never retried',()=>{
  const f=setup(),real=newFolderId(),loser=newFolderId(),id=newTaskId(),s=emptySnapshot();
  f.send([folder(real)]);const root=f.rows().folders[0],nested={...root,id:newFolderId(),parent_id:real};
  putValue(s,'folder',root.id,root,true);putValue(s,'folder',nested.id,nested,false);
  const cmdId=newCmdId(),previous=newCmdId();
  s.held.set(cmdId,{cmdId,key:1,heldAt:at,reason:'folder-name',ops:[folder(loser),task(id,'본문',loser)]});
  s.held.set(previous,{cmdId:previous,key:2,heldAt:at,previousEpoch:true,reason:'folder-missing',ops:[task(newTaskId(),'이전 세대',loser)]});
  recoverFolderCommands(s,[],at);assert.equal(s.outbox.size,1);
  const q=s.outbox.get(1)!;assert.equal(q.unfiled,id);assert.ok(q.ops[0].kind==='task.put');assert.equal(q.ops[0].row.folder_id,null);
  assert.deepEqual([...s.held.keys()],[previous]);
});

test('later offline memo and title edits follow the repaired create, including after acknowledgements are lost',async()=>{
  const f=setup(),folderId=newFolderId(),id=newTaskId(),s=await f.start();
  try{
    f.send([folder(folderId)]);await s.flush();
    f.send([{...head(folderId),kind:'folder.delete',base:1000,withTasks:false,deleteBatch:newCmdId()}]);
    await s.commitOps([task(id,'입력 시작',folderId)]);
    await s.setMemo(id,'나중에 쓴 메모');await s.setTitle(id,'마지막 제목');f.drop();await s.flush();
    assert.equal(s.getHeld().length,0);assert.equal(s.getHasUnsent(),false);
    const row=f.rows().tasks.find(r=>r.id===id)!;
    assert.deepEqual([row.folder_id,row.title,row.memo],[null,'마지막 제목','나중에 쓴 메모']);
    assert.equal(f.rows().tasks.length,1);assert.equal(s.getSyncNotice()?.kind,'folder-removed');
  }finally{s.close();}
});

test('a different folder memo remains copyable without changing the existing folder or blocking task saves',async()=>{
  const f=setup(),winner=newFolderId(),loser=newFolderId(),id=newTaskId(),s=await f.start();
  try{
    f.send([{...head(winner),kind:'folder.put',row:{title:'운동',sort_key:'J',memo:'기존 폴더 메모'}}]);
    await s.putFolder(loser,'운동','K',{memo:'오프라인 폴더 메모'});await s.commitOps([task(id,'오프라인 할 일',loser)]);await s.flush();
    assert.equal(s.getTask(id)?.folder_id,winner);assert.equal(f.rows().folders[0].ext.memo,'기존 폴더 메모');
    const retained=s.getHeld()[0];assert.ok(retained.ops[0].kind==='folder.put');assert.equal(retained.ops[0].row.memo,'오프라인 폴더 메모');
    const sent=f.requests.filter(r=>r.kind==='apply').slice(1);
    assert.ok(sent.every(r=>!JSON.stringify(r.batch).includes('오프라인 폴더 메모')));
  }finally{s.close();}
});

test('a name winner on an earlier pull page is used for a later-page rejection',async()=>{
  const f=setup(),winner=newFolderId(),loser=newFolderId(),id=newTaskId(),s=await f.start();
  try{
    f.send([folder(winner),...Array.from({length:499},(_,i)=>task(newTaskId(),'합성 '+i,null))]);
    f.send([task(newTaskId(),'다음 쪽',null)]);
    await s.commitOps([folder(loser),task(id,'마지막',loser)]);await s.flush();
    assert.ok(f.requests.filter(r=>r.kind==='pull').length>=2);
    assert.equal(s.getTask(id)?.folder_id,winner);assert.equal(s.getHeld().length,0);
  }finally{s.close();}
});
