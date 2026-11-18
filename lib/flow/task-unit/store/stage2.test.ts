import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId,newCmdId,newDeviceId,newFolderId,newOpId,newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { isTuApplyResult,isTuOp,isTuPullResult,type TuOpenValue,type TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';

const owner='synthetic-stage2',day='2026-11-18',yesterday='2026-11-17',now=Date.parse(day+'T13:00:00Z');
const head=(id:string)=>({id,at:now,opId:newOpId()});
const row=(title:string)=>({title,do_unit:'day' as const,do_date:day,sort_key:'K'});
const open:TuOpenValue={exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1};
function fixture(){
  const database=memoryDatabase({durable:true}),data=new Map<string,string>(),server=new TuMemoryBackend([owner],()=>now);
  const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  const start=()=>createTuStore({owner,open,storage,database,autoSync:false,now:()=>now,online:()=>true,transport:async r=>server.handle(owner,r)});
  const peer=newDeviceId();
  function send(commands:TuOp[][],device=peer){
    const req:TuRequest={kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:device,
      commands:commands.map(ops=>({cmdId:newCmdId(),ops}))}};
    const result=server.handle(owner,req);
    assert.ok(isTuApplyResult(result) && result.ok);
    return result.value;
  }
  function rows(){
    const result=server.handle(owner,{kind:'pull',cursor:0,max:2000});
    assert.ok(isTuPullResult(result) && result.ok);
    return result.value.rows;
  }
  return {start,send,rows,server,database,peer};
}
test('stage2 progress stores each date once, retries safely and undoes after reopening',async()=>{
  const f=fixture(),id=newTaskId();let s=await f.start();
  try{
    await s.putTask(id,row('이어 할 일'));await s.flush();
    await s.setProgress(id,40,yesterday);await s.setProgress(id,70,day);await s.flush();
    s.close();s=await f.start();
    assert.equal(s.getTask(id)?.percent,70);
    assert.deepEqual(s.getDayRecords(id).map(r=>[r.day,r.percent]).sort(),[[yesterday,40],[day,70]]);
    await s.undo();await s.flush();
    assert.equal(s.getTask(id)?.percent,40);
    assert.deepEqual(s.getDayRecords(id).map(r=>[r.day,r.percent]),[[yesterday,40]]);
    await s.setProgress(id,100,day);await s.flush();
    assert.equal(s.getTask(id)?.done_on,day);
    const input:TuOp={...head(id),kind:'record.put',base:500,day,percent:85};
    f.send([[input]]);f.send([[input]]);
    assert.equal(f.rows().dayRecords.filter(r=>r.day===day && !r.deleted_at).length,1);
    assert.equal(f.rows().tasks.find(t=>t.id===id)?.percent,85);
  }finally{s.close();}
});
test('stage2 folder properties, name races, atomic rejection and distinct-field undo',async()=>{
  const f=fixture(),s=await f.start(),folder=newFolderId(),duplicate=newFolderId(),task=newTaskId();
  try{
    await s.putFolder(folder,'  나의   Work ','J',{icon:'book',color:'teal',memo:'원문',pinned:true});await s.flush();
    await s.updateFolder(folder,{color:'slate',sort_key:'M',end_date:day,memo:'새 메모'});await s.flush();
    const saved=s.getFolders()[0];assert.deepEqual([saved.sort_key,saved.color,saved.icon,saved.end_date,saved.ext.memo,saved.pinned],['M','slate','book',day,'새 메모',true]);
    await s.undo();await s.flush();
    assert.equal(s.getFolders()[0].ext.memo,'원문');assert.equal(s.getFolders()[0].color,'teal');
    assert.equal(isTuOp({...head(folder),kind:'folder.set',base:0,value:{color:'red'}}),false);
    const bad:TuOp={...head(duplicate),kind:'folder.put',row:{title:'나의 work'.normalize('NFD'),sort_key:'K'}};
    const dependent:TuOp={...head(task),kind:'task.put',row:{...row('같은 명령'),folder_id:duplicate}};
    const good:TuOp={...head(newTaskId()),kind:'task.put',row:row('다른 명령')};
    assert.deepEqual(f.send([[bad,dependent],[good]]).results.map(r=>r.result),['rejected','rejected','applied']);
    assert.equal(f.send([[bad]]).results[0].reason,'folder-name');
    const replay:TuOp={...head(newTaskId()),kind:'task.put',row:row('이것도 거절')};
    assert.deepEqual(f.send([[replay,bad]]).results.map(r=>r.result),['rejected','rejected']);
    assert.equal(f.rows().tasks.some(t=>t.id===replay.id || t.id===task),false);
  }finally{s.close();}
});
test('stage2 folder deletion respects concurrent child edits, inherited members and restoration boundaries',async()=>{
  const f=fixture(),s=await f.start(),folder=newFolderId(),parent=newTaskId(),child=newTaskId(),old=newTaskId(),other=newTaskId();
  try{
    await s.putFolder(folder,'폴더','K');await s.putTask(parent,{...row('위'),folder_id:folder});
    await s.putTask(child,{...row('아래'),parent_id:parent});await s.putTask(old,{...row('이전 삭제'),folder_id:folder});
    await s.putTask(other,row('밖'));await s.deleteTasks([old]);await s.flush();
    f.send([[{...head(child),kind:'task.set',base:s.getTask(child)!.seq,group:'title',value:{title:'다른 기기 확정'}}]]);
    await s.deleteFolder(folder,true);await s.flush();
    assert.equal(s.getFolders()[0].deleted_at,null);assert.equal(s.getSyncNotice()?.kind,'kept-other');
    await s.deleteFolder(folder,true);await s.flush();
    const batch=s.getFolders()[0].delete_batch;assert.ok(batch);
    for(const id of [parent,child]){assert.equal(s.getTask(id)?.delete_batch,batch);assert.ok(s.getTask(id)?.deleted_at);}
    assert.notEqual(s.getTask(old)?.delete_batch,batch);assert.equal(s.getTask(other)?.deleted_at,null);
    await s.undo();await s.flush();assert.equal(s.getTask(child)?.deleted_at,null);assert.equal(s.getTask(child)?.folder_id,null);
    assert.ok(s.getTask(old)?.deleted_at);
    await s.deleteFolder(folder,false);await s.flush();assert.equal(s.getTask(parent)?.folder_id,null);assert.equal(s.getTask(parent)?.deleted_at,null);
    await s.restoreFolder(folder);await s.flush();assert.equal(s.getTask(parent)?.folder_id,folder);assert.equal(s.getTask(child)?.folder_id,null);
  }finally{s.close();}
});
for(const group of ['memo','title','when'] as const)test('stage2 both preserves '+group+' values without duplicate copies on replay',()=>{
  const f=fixture(),a=newDeviceId(),b=newDeviceId(),id=newTaskId(),copyId=newTaskId();
  const first=f.send([[{...head(id),kind:'task.put',row:{...row('원래'),memo:'원본'}}]],a).seq;
  const edit=(word:string,date:string):TuOp=>group==='when'
    ? {...head(id),kind:'task.move',base:first,to:{do_unit:'day',do_date:date,do_time:null},sort_key:'Q',today:day}
    : group==='title'?{...head(id),kind:'task.set',base:first,group,value:{title:word}}
      :{...head(id),kind:'task.set',base:first,group,value:{memo:word}};
  f.send([[edit('첫 판','2026-11-20')]],a);
  const c=f.send([[edit('다른 판','2026-11-22')]],b).conflicts[0];assert.ok(c);
  const choice:TuOp={...head(c.id),kind:'conflict.resolve',choose:'both',otherDevice:b,...(group==='memo'?{}:{copyId})};
  const reply=f.send([[choice]],b);assert.equal(reply.results[0].result,'applied');assert.equal(reply.conflicts.length,0);
  f.send([[choice]],b);
  const tasks=f.rows().tasks;
  if(group==='memo'){assert.equal(tasks.length,1);assert.equal(tasks[0].memo,'첫 판\n\n다른 판');}
  else {
    assert.equal(tasks.length,2);
    const field=group==='when'?'do_date':'title';
    assert.equal(tasks.find(t=>t.id===id)?.[field],group==='when'?'2026-11-20':'첫 판');
    assert.equal(tasks.find(t=>t.id===copyId)?.[field],group==='when'?'2026-11-22':'다른 판');
  }
});
test('stage2 a move command undoes every row and its individual history locally and remotely',async()=>{
  const f=fixture(),s=await f.start(),ids=[newTaskId(),newTaskId()];
  try{
    for(const id of ids)await s.putTask(id,row(id));
    await s.flush();
    await s.commitOps(ids.map(id=>({...head(id),base:s.getTask(id)!.seq,kind:'task.move',to:{do_unit:'day',do_date:'2026-11-19',do_time:null},sort_key:'Q',today:day})));
    await s.flush();await s.undo();
    for(const id of ids){assert.equal(s.getTask(id)?.postpone_count,0);assert.equal(s.getDayRecords(id).length,0);}
    await s.flush();
    for(const id of ids){assert.equal(s.getTask(id)?.do_date,day);assert.equal(s.getDayRecords(id).length,0);}
  }finally{s.close();}
});

test('stage2 restoring a folder preserves both identities after its name has been reused',async()=>{
  const f=fixture(),s=await f.start(),original=newFolderId(),later=newFolderId(),one=newTaskId(),two=newTaskId();
  try{
    await s.putFolder(original,'같은 이름','A');await s.putTask(one,{...row('원래 할 일'),folder_id:original});
    await s.flush();await s.deleteFolder(original,true);await s.flush();
    await s.putFolder(later,'같은 이름','B');await s.putTask(two,{...row('새 폴더 할 일'),folder_id:later});
    await s.restoreFolder(original);await s.flush();
    assert.deepEqual(s.getFolders().filter(x=>!x.deleted_at && x.title==='같은 이름').map(x=>x.id).sort(),[original,later].sort());
    assert.equal(s.getTask(one)?.folder_id,original);assert.equal(s.getTask(two)?.folder_id,later);
    assert.equal(s.getTask(one)?.deleted_at,null);
  }finally{s.close();}
});
test('stage2 undoing a move preserves progress later entered by a peer for its original day',async()=>{
  const f=fixture(),s=await f.start(),id=newTaskId();
  try{
    await s.putTask(id,row('할 일'));await s.flush();await s.moveTask(id,{do_unit:'day',do_date:'2026-11-20',do_time:null},'Q',day);await s.flush();
    f.send([[{...head(id),kind:'record.put',day,percent:55,base:s.getTask(id)!.seq}]]);await s.flush();
    await s.undo();await s.flush();
    assert.equal(s.getTask(id)?.do_date,day);assert.equal(s.getTask(id)?.percent,55);
    const [record]=s.getDayRecords(id);assert.equal(record.percent,55);assert.equal(record.moved_unit,null);
  }finally{s.close();}
});
test('stage2 large folder membership uses bounded pull pages and never crosses accounts',()=>{
  const f=fixture(),folder=newFolderId(),a=newDeviceId();
  f.send([[{...head(folder),kind:'folder.put',row:{title:'큰 폴더',sort_key:'K'}}]],a);
  for(let i=0;i<2;i++)f.send([Array.from({length:260},()=>({...head(newTaskId()),kind:'task.put' as const,row:{...row('폴더의 일'),folder_id:folder}}))],a);
  const current=f.server.handle(owner,{kind:'pull',cursor:0,max:2000});assert.ok(isTuPullResult(current) && current.ok);
  const before=current.value.seq;
  const deleted=f.send([[{...head(folder),kind:'folder.delete',base:before,withTasks:true,deleteBatch:newCmdId()}]],a);
  assert.equal(deleted.changed,null);assert.equal(deleted.seq-before,521);
  const ids=new Set<string>();let cursor=before;
  for(let i=0;i<2;i++){
    const result=f.server.handle(owner,{kind:'pull',cursor,max:500});assert.ok(isTuPullResult(result)&&result.ok);
    assert.ok(result.value.rows.tasks.length+result.value.rows.folders.length<=500);
    result.value.rows.tasks.forEach(t=>{assert.ok(t.deleted_at);ids.add(t.id);});
    cursor=result.value.next;
  }
  assert.equal(ids.size,520);assert.equal(cursor,deleted.seq);
  assert.deepEqual(f.server.handle('unrelated-synthetic-owner',{kind:'pull',cursor:0,max:500}),{ok:false,reason:'not-enabled'});
});
test('stage2 an over-limit merge retains both original memos and the open conflict',()=>{
  const f=fixture(),id=newTaskId(),a=newDeviceId(),b=newDeviceId();
  const before=f.send([[{...head(id),kind:'task.put',row:row('긴 충돌')}]],a).seq;
  const left='가'.repeat(11000),right='나'.repeat(11000);
  f.send([[{...head(id),kind:'task.set',group:'memo',value:{memo:left},base:before}]],a);
  const conflict=f.send([[{...head(id),kind:'task.set',group:'memo',value:{memo:right},base:before}]],b).conflicts[0];
  const answer=f.send([[{...head(conflict.id),kind:'conflict.resolve',choose:'both',otherDevice:b}]],a);
  assert.equal(answer.results[0].reason,'limit');assert.deepEqual(answer.conflicts[0].kept,{memo:left});
  assert.deepEqual(answer.conflicts[0].other[0].v,{memo:right});
});

for(const group of ['title','memo','when'] as const)test('stage2 undo reopens both '+group+' versions after reopening the store',async()=>{
  const f=fixture(),id=newTaskId(),a=newDeviceId(),b=newDeviceId();let s=await f.start();
  const seq=f.send([[{...head(id),kind:'task.put',row:row('처음')}]],a).seq;
  const edit=(v:string,date:string):TuOp=>group==='when'?{...head(id),kind:'task.move',base:seq,to:{do_unit:'day',do_date:date,do_time:null},today:day,sort_key:'K'}:
    group==='memo'?{...head(id),kind:'task.set',group,base:seq,value:{memo:v}}:{...head(id),kind:'task.set',group,base:seq,value:{title:v}};
  try{
    f.send([[edit('첫 판','2026-11-21')]],a);const before=f.send([[edit('둘째 판','2026-11-22')]],b).conflicts[0];
    await s.flush();await s.resolveConflict(before.id,'both',b);await s.flush();assert.equal(s.getConflicts().length,0);
    s.close();s=await f.start();await s.undo();await s.flush();
    assert.equal(s.getConflicts()[0].id,before.id);
    assert.deepEqual(s.getConflicts()[0].kept,before.kept);assert.deepEqual(s.getConflicts()[0].other,before.other);
    assert.equal(f.rows().tasks.filter(t=>!t.deleted_at).length,1);
    const restored=s.getTask(id)!;
    assert.deepEqual(group==='title'?{title:restored.title}:group==='memo'?{memo:restored.memo}:
      {do_unit:restored.do_unit,do_date:restored.do_date,do_time:restored.do_time},before.kept);
  }finally{s.close();}
});
for(const changed of ['copy','child'] as const)test('stage2 conflict undo protects a later '+changed+' edit by another device',async()=>{
  const f=fixture(),s=await f.start(),id=newTaskId(),a=newDeviceId(),b=newDeviceId();
  try{
    const seq=f.send([[{...head(id),kind:'task.put',row:row('처음')}]],a).seq;
    const edit=(title:string):TuOp=>({...head(id),kind:'task.set',group:'title',base:seq,value:{title}});
    f.send([[edit('원본')]],a);const conflict=f.send([[edit('사본')]],b).conflicts[0];
    await s.flush();await s.resolveConflict(conflict.id,'both',b);await s.flush();
    const copy=s.getTasks().find(t=>t.id!==id)!;
    if(changed==='copy')f.send([[{...head(copy.id),kind:'task.set',group:'title',base:copy.seq,value:{title:'다른 기기가 고친 사본'}}]],b);
    else f.send([[{...head(newTaskId()),kind:'task.put',row:{...row('사본의 새 하위'),parent_id:copy.id}}]],b);
    await s.flush();await s.undo();assert.equal(s.getTask(copy.id)?.deleted_at,null);await s.flush();
    assert.equal(s.getSyncNotice()?.kind,'kept-other');assert.equal(s.getConflicts().length,0);
    assert.ok(f.rows().tasks.every(t=>!t.deleted_at));
    assert.ok(f.rows().tasks.some(t=>t.title===(changed==='copy'?'다른 기기가 고친 사본':'사본의 새 하위')));
  }finally{s.close();}
});
test('stage2 new child creates store only their inherited placement while later edits preserve existing raw values',async()=>{
  const f=fixture(),s=await f.start(),folder=newFolderId(),parent=newTaskId(),child=newTaskId();
  try{
    await s.putFolder(folder,'상위 폴더','K');await s.putTask(parent,{...row('상위'),folder_id:folder});
    await s.putTask(child,{...row('하위'),parent_id:parent,folder_id:folder,do_time:'09:30',due_date:day});await s.flush();
    const created=s.getTask(child)!;
    assert.deepEqual([created.parent_id,created.do_unit,created.do_date,created.do_time,created.folder_id,created.due_date],
      [parent,'none',null,null,null,day]);
    await s.moveTask(child,{do_unit:'day',do_date:day,do_time:'10:00'},'Q',day);await s.flush();
    await s.setTitle(child,'기존 하위의 제목만 바꿈');await s.flush();
    assert.equal(s.getTask(child)?.do_date,day);assert.equal(s.getTask(child)?.do_time,'10:00:00');
  }finally{s.close();}
});
