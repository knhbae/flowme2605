import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId,newCmdId,newDeviceId,newFolderId,newMemoId,newOpId,newRepeatId,newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { isTuApplyResult,isTuOp,isTuPullResult,type TuOpenValue } from '../model/wire';
import { occurrencesBetween } from '../repeat/engine';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';

const owner='stage3-fixture',other='stage3-isolated',date='2026-11-18',time=Date.parse(date+'T07:00:00Z');
const h=(id:string)=>({id,opId:newOpId(),at:time});
const repeat=(id:string,title='기록'):TuOp=>({...h(id),kind:'repeat.put',row:{title,rule:{freq:'daily'},start_date:date,ends:{kind:'none'},
  checklist:[{id:'a',title:'하나'},{id:'b',title:'둘'}]}});
const open:TuOpenValue={exists:true,state:'moved',epoch:1,purgeFloor:0,seq:0,schemaVersion:1,settings:{}};
function fixture(){
  let clock=time;
  const db=memoryDatabase({durable:true}),browser=new Map<string,string>();
  const storage={getItem:(k:string)=>browser.get(k)??null,setItem:(k:string,v:string)=>{browser.set(k,v);},removeItem:(k:string)=>{browser.delete(k);}};
  const server=new TuMemoryBackend([owner,other],()=>clock),peer=newDeviceId();
  const start=()=>createTuStore({owner,database:db,storage,open,autoSync:false,now:()=>clock,online:()=>true,transport:async req=>server.handle(owner,req)});
  const send=(ops:TuOp[],device=peer,who=owner)=>{
    const r=server.handle(who,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:device,
      commands:[{cmdId:newCmdId(),ops}]}});
    assert.ok(isTuApplyResult(r)&&r.ok);return r.value;
  };
  const page=(cursor=0,max=2000,who=owner)=>{
    const r=server.handle(who,{kind:'pull',cursor,max});assert.ok(isTuPullResult(r)&&r.ok);return r.value;
  };
  return {start,send,page,db,peer,advance:(ms:number)=>{clock=time+ms;}};
}
test('repeat history is sparse, repeat splitting and deletion preserve touched past dates across devices',async()=>{
  const f=fixture(),id=newRepeatId(),next=newRepeatId(),a=newDeviceId(),b=newDeviceId();
  const creation=repeat(id);f.send([creation],a);f.send([creation],a);
  const first=f.page().rows.repeats![0];
  assert.equal(occurrencesBetween(first,'2027-11-18','2027-11-18').length,1);
  assert.deepEqual(f.page().rows.occurrences??[],[]);assert.equal(f.page(0,10,other).rows.repeats,undefined);
  const item=(key:string):TuOp=>({...h(id),kind:'occ.put',day:date,base:0,value:{item:{id:key,done:true}}});
  const check=item('a');f.send([check],a);f.send([item('b')],b);f.send([check],a);
  const finished=f.page().rows.occurrences!;
  assert.equal(finished.length,1);assert.deepEqual(finished[0].done_item_ids,['a','b']);assert.equal(finished[0].done_on,date);
  const split:TuOp={...h(id),kind:'repeat.split',base:first.seq,day:'2026-11-19',newId:next,row:{title:'새 제목',ends:{kind:'none'},rule:{freq:'weekdays'},start_date:'2026-11-19'}};
  assert.equal(f.send([split],a).results[0].result,'applied');f.send([split],a);
  assert.equal(f.page().rows.repeats!.length,2);assert.deepEqual(f.page().rows.occurrences,finished);
  f.send([{...h(id),kind:'repeat.delete',base:999,deleteBatch:newCmdId()}],a);
  f.send([{...h(id),kind:'occ.put',base:999,day:date,value:{status:'open'}}],b);
  assert.deepEqual(f.page().rows.occurrences!.map(r=>[r.title_snapshot,r.status,r.percent,r.done_on]),[['기록','open',0,null]]);
  assert.equal(f.send([{...h(id),kind:'occ.put',base:999,day:'2026-11-20',value:{percent:50}}],b).results[0].reason,'date');
  assert.equal(f.send([{...h(next),kind:'repeat.stop',base:999,day:'2026-11-21'}],b).results[0].result,'applied');
  assert.ok(f.page().rows.repeats!.find(r=>r.id===next)?.stopped_on);
});
test('invalid dates, bad rule shapes, stale splits and atomic detach rollback',()=>{
  const f=fixture(),id=newRepeatId(),task=newTaskId();
  const create:TuOp={...h(id),kind:'repeat.put',row:{title:'월말',start_date:'2026-10-01',ends:{kind:'count',count:2},rule:{freq:'monthly',month_day:31}}};
  f.send([create]);assert.equal(isTuOp({...create,row:{...create.row,rule:{freq:'monthly',month_day:0}}}),false);
  for(const day of ['2026-11-29','2026-12-31'])assert.equal(f.send([{...h(id),kind:'occ.put',base:0,day,value:{percent:4}}]).results[0].reason,'date');
  const det:TuOp={...h(id),kind:'occ.put',base:0,day:'2026-11-30',value:{status:'detached',detached_task_id:task}};
  assert.equal(f.send([det]).results[0].reason,'missing');
  const put:TuOp={...h(task),kind:'task.put',row:{title:'이 날짜만',do_unit:'none',sort_key:'K'}};
  const bad:TuOp={...det,opId:newOpId(),day:'2026-11-29'};
  assert.deepEqual(f.send([put,bad]).results.map(r=>r.result),['rejected','rejected']);
  assert.equal(f.page().rows.tasks.length,0);
  const good=f.send([{...put,opId:newOpId()},{...det,opId:newOpId()}]);assert.deepEqual(good.results.map(r=>r.result),['applied','applied']);
  assert.deepEqual(f.page().rows.tasks[0].repeat_from,{repeat_id:id,day:'2026-11-30'});
  assert.equal(f.page().rows.occurrences?.length,1);
});
test('day note and settings survive reopen, stale body is retained, subscribers see unacknowledged work',async()=>{
  const f=fixture(),id=newMemoId();let s=await f.start();let events=0;const unsubscribe=s.subscribeStatus(()=>events++);
  try{
    await s.putDayMemo(id,{day:date,body:'첫 원문'});assert.equal(s.getHasUnsent(),true);await s.flush();
    assert.equal(s.getHasUnsent(),false);assert.ok(events);
    await s.updateSettings({displayName:'작성자',notifications:{leadMinutes:25}},s.settingsBase!());await s.flush();
    f.send([{...h('account'),kind:'settings.set',base:0,value:{notifications:{evening:false}}}]);
    await s.flush();assert.equal(s.getSettings().notifications.evening,false);assert.equal(s.getSettings().notifications.leadMinutes,25);
    s.close();s=await f.start();assert.equal(s.getSettings().displayName,'작성자');
    const original=s.getDayMemos()[0];assert.equal(original.body,'첫 원문');
    f.send([{...h(id),kind:'memo.set',base:original.seq,value:{body:'다른 기기'}}]);
    await s.updateDayMemo(id,'이 기기 원문',original.seq);await s.flush();
    assert.equal(f.page().rows.dayMemos![0].body,'다른 기기');assert.equal(s.getHasUnsent(),true);
    const held=s.getHeld()[0];const op=held.ops[0];assert.ok(op.kind==='memo.set');assert.equal(op.value.body,'이 기기 원문');
    await s.discardHeld(held.cmdId);await s.flush();assert.equal(s.getDayMemos()[0].body,'다른 기기');
    await s.deleteDayMemo(id);await s.flush();assert.ok(s.getDayMemos()[0].deleted_at);await s.undo();await s.flush();
    assert.equal(s.getDayMemos()[0].deleted_at,null);assert.equal(f.page().rows.dayMemos![0].deleted_at,null);
  }finally{unsubscribe();s.close();}
});
test('a restore reaches the server after 30 days, 1 ms before expiry and exactly at 744 hours',async()=>{
  for(const elapsed of [720*3600000,744*3600000-1,744*3600000]){
    const f=fixture(),s=await f.start(),id=newTaskId();
    try{
      await s.putTask(id,{title:'복구',do_unit:'none',sort_key:'V'});await s.flush();
      await s.deleteTasks([id]);await s.flush();
      f.advance(elapsed);await s.purgeExpired();await s.flush();
      assert.ok(f.page().rows.tasks.find(t=>t.id===id)?.deleted_at);
      await s.restoreTasks([id]);await s.flush();
      assert.equal(f.page().rows.tasks.find(t=>t.id===id)?.deleted_at,null);
    }finally{s.close();}
  }
});
test('only an explicit cleanup after 744 hours purges a family and keeps touched repeat history',async()=>{
  const f=fixture(),s=await f.start(),root=newTaskId(),child=newTaskId(),prior=newTaskId(),folder=newFolderId(),id=newRepeatId();
  try{
    await s.putFolder(folder,'폴더','K');await s.putTask(root,{title:'위',folder_id:folder,do_unit:'none',sort_key:'K'});
    for(const target of [child,prior])await s.putTask(target,{title:'아래',parent_id:root,do_unit:'none',sort_key:'M'});
    await s.deleteTasks([prior]);await s.flush();await s.deleteTasks([root]);await s.flush();
    assert.equal(s.getTask(child)?.delete_batch,s.getTask(root)?.delete_batch);assert.notEqual(s.getTask(prior)?.delete_batch,s.getTask(root)?.delete_batch);
    await s.restoreTasks([root]);await s.flush();assert.equal(s.getTask(child)?.deleted_at,null);assert.ok(s.getTask(prior)?.deleted_at);
    await s.commitOps([repeat(id),{...h(id),kind:'occ.put',base:0,day:date,value:{status:'done'}}]);await s.flush();
    await s.commitOps([{...h(id),kind:'repeat.delete',base:999,deleteBatch:newCmdId()}]);await s.deleteTasks([root]);await s.flush();
    const end=744*3600000;
    for(const elapsed of [720*3600000,end-1,end]){
      f.advance(elapsed);await s.purgeExpired();await s.flush();
      assert.equal(f.page().purgeFloor,0);assert.ok(s.getTask(root)?.deleted_at);
      assert.ok(s.getTask(child)?.deleted_at);
    }
    f.advance(end+1);await s.flush();assert.ok(s.getTask(root));await s.purgeExpired();await s.flush();
    // 12/8 (repeat/stop-day): the repeat holds a done round, so its delete stopped it instead; nothing of it is purged.
    assert.ok(f.page().purgeFloor>0);assert.equal(s.getTask(root),undefined);
    assert.deepEqual(s.getRepeats().map(r=>[r.id,r.deleted_at,!!r.stopped_on]),[[id,null,true]]);
    assert.equal(s.getOccurrences()[0].title_snapshot,'기록');assert.equal(s.getHeld().length,0);
  }finally{s.close();}
});

test('account notification settings accept every valid HH:MM and reject malformed fields atomically',async()=>{
  const f=fixture(),s=await f.start();
  const notifications={morning:true,morningTime:'08:38',timed:true,leadMinutes:37,evening:false,eveningTime:'23:59',quiet:true,quietFrom:'22:15',quietTo:'00:00'};
  try{
    await s.updateSettings({notifications},s.settingsBase!());await s.flush();assert.equal(s.getHasUnsent(),false);
    assert.deepEqual(s.getSettings().notifications,notifications);
    assert.deepEqual(f.page().rows.preferences![0].settings.notifications,notifications);
    // r4 원칙 1: the stored settings also hold each key's writer mark ('~' keys), so 'unchanged' compares the whole row.
    const stored=f.page().rows.preferences![0].settings;
    for(const invalid of ['24:00','08:60','8:38','08:38:00']){
      const op:TuOp={...h('account'),kind:'settings.set',base:0,value:{displayName:'invalid atomic patch',notifications:{...notifications,quietFrom:invalid}}};
      assert.equal(isTuOp(op),false);assert.equal(f.send([op]).results[0].reason,'shape');
      assert.deepEqual(f.page().rows.preferences![0].settings,stored);assert.equal(stored.displayName,undefined);
    }
  }finally{s.close();}
});

test('cross-device conversion or second detach cannot leave a duplicate task or template',()=>{
  const f=fixture(),a=newDeviceId(),b=newDeviceId(),id=newTaskId(),series=newRepeatId();
  const base=f.send([{...h(id),kind:'task.put',row:{title:'원본',do_unit:'none',sort_key:'K'}}],a).seq;
  f.send([{...h(id),kind:'task.set',base,group:'title',value:{title:'먼저 고친 값'}}],b);
  const rejected=f.send([repeat(series),{...h(id),kind:'task.delete',base,deleteBatch:newCmdId()}],a);
  assert.deepEqual(rejected.results.map(r=>r.result),['rejected','rejected']);
  assert.equal(f.page().rows.repeats,undefined);assert.equal(f.page().rows.tasks[0].title,'먼저 고친 값');
  f.send([repeat(series)],a);
  const detach=(task:string):TuOp[]=>[{...h(task),kind:'task.put',row:{title:'이 회차',do_unit:'none',sort_key:'L'}},
    {...h(series),kind:'occ.put',day:date,base:0,value:{status:'detached',detached_task_id:task}}];
  const first=newTaskId(),second=newTaskId();
  assert.deepEqual(f.send(detach(first),a).results.map(r=>r.result),['applied','applied']);
  assert.deepEqual(f.send(detach(second),b).results.map(r=>r.result),['rejected','rejected']);
  assert.equal(f.page().rows.occurrences![0].detached_task_id,first);assert.ok(!f.page().rows.tasks.some(t=>t.id===second));
});

test('undo settings preserves independent remote preferences and refuses to overwrite later edits to the same switch',async()=>{
  const f=fixture(),s=await f.start();
  try{
    await s.updateSettings({displayName:'로컬',notifications:{morningTime:'07:10'}},s.settingsBase!());await s.flush();
    f.send([{...h('account'),kind:'settings.set',base:0,value:{notifications:{quiet:false}}}]);
    await s.flush();await s.undo();await s.flush();
    // r4 원칙 1: '~' keys are the writer marks beside the values; the values are what the test is about.
    const values=(o:Record<string,unknown>)=>Object.fromEntries(Object.entries(o).filter(([k])=>!k.startsWith('~')));
    // r5 원칙 2 (Codex r4 P1-5): the undo is a new settings write of the values shown before (the defaults here), not a
    // restore of the old row and its marks; the other device's quiet:false stays.
    assert.deepEqual(values(f.page().rows.preferences![0].settings),{notifications:{quiet:false,morningTime:'08:00'},displayName:''});
    assert.deepEqual([s.getSettings().displayName,s.getSettings().notifications.morningTime,s.getSettings().notifications.quiet],['','08:00',false]);
    await s.updateSettings({notifications:{leadMinutes:45}},s.settingsBase!());await s.flush();
    // r4 원칙 1 (새 위험 1): the other device's later edit has seen this one (from base 0 it would be stale and kept out).
    f.send([{...h('account'),kind:'settings.set',base:f.page().rows.preferences![0].seq,value:{notifications:{leadMinutes:12}}}]);
    await s.flush();await s.undo();await s.flush();
    assert.equal(s.getSettings().notifications.leadMinutes,12);
  }finally{s.close();}
});

test('an observed child edit allows family deletion and conversion, while unseen child edits still prevent both writes',async()=>{
  const f=fixture(),s=await f.start(),parent=newTaskId(),child=newTaskId(),rid=newRepeatId();
  try{
    await s.putTask(parent,{title:'가족',do_unit:'none',sort_key:'K'});await s.flush();
    f.send([{...h(child),kind:'task.put',row:{title:'하위',parent_id:parent,do_unit:'none',sort_key:'L'}},
      {...h(child),kind:'task.set',base:0,group:'done',value:{status:'done',percent:100,done_on:date}}]);
    await s.flush();assert.ok(s.getTask(parent)!.seq<s.getTask(child)!.seq);
    await s.deleteTasks([parent]);await s.flush();
    assert.ok(s.getTask(parent)?.deleted_at);assert.ok(s.getTask(child)?.deleted_at);
    await s.undo();await s.flush();
    f.send([{...h(child),kind:'task.set',base:9999,group:'title',value:{title:'아직 못 본 고침'}}]);
    await s.commitOps([repeat(rid),{...h(parent),kind:'task.delete',base:s.getTask(parent)!.seq,deleteBatch:newCmdId()}]);await s.flush();
    assert.equal(f.page().rows.tasks.find(t=>t.id===parent)?.deleted_at,null);assert.ok(!f.page().rows.repeats);
    const held=s.getHeld()[0];assert.equal(held.reason,'exists');
    // item 6 r4 rule 2 (Codex r3 P0-01): 다시 시도 sends the delete with the base it was made with, so it is refused again;
    // deleting again from the view that now holds the edit is the way.
    await s.retryHeld(held.cmdId);await s.flush();await s.flush();
    assert.equal(f.page().rows.tasks.find(t=>t.id===parent)?.deleted_at,null,'the retry never wins over the unseen edit');
    for(const c of s.getHeld())await s.discardHeld(c.cmdId);
    await s.commitOps([repeat(rid),{...h(parent),kind:'task.delete',base:s.getTask(parent)!.seq,deleteBatch:newCmdId()}]);await s.flush();
    assert.equal(s.getHeld().length,0);
    assert.ok(f.page().rows.tasks.filter(t=>[parent,child].includes(t.id)).every(t=>t.deleted_at));assert.equal(f.page().rows.repeats?.length,1);
  }finally{s.close();}
});
test('race on occurrence text retains both versions across clocks, reopen and unrelated same-series edits',async()=>{
  const f=fixture(),rid=newRepeatId();let s=await f.start();
  const set=(value:Extract<TuOp,{kind:'occ.put'}>['value'],base:number,at=time):TuOp=>({...h(rid),at,kind:'occ.put',day:date,base,value});
  try{
    await s.commitOps([repeat(rid)]);await s.flush();
    f.send([set({title_snapshot:'다른 기기 제목'},0,time-10000)]);
    await s.commitOps([set({memo:'독립 메모'},0,time-20000)]);await s.flush();
    assert.equal(s.getOccurrences()[0].memo,'독립 메모');assert.equal(s.getHeld().length,0);
    await s.commitOps([set({title_snapshot:'이 기기 제목'},0,time)]);await s.flush();
    assert.equal(s.getOccurrences()[0].title_snapshot,'다른 기기 제목');
    const original=s.getHeld()[0];assert.equal(original.reason,'exists');assert.ok(original.ops[0].kind==='occ.put');
    assert.equal(original.ops[0].value.title_snapshot,'이 기기 제목');
    s.close();s=await f.start();assert.equal(s.getOccurrences()[0].title_snapshot,'다른 기기 제목');
    await s.commitOps([set({item:{id:'a',done:true}},0),{...h(rid),kind:'occ.put',day:'2026-11-19',base:0,value:{title_snapshot:'다음 날'}}]);await s.flush();
    assert.equal(s.getHeld()[0].superseded,undefined);
    await s.retryHeld(original.cmdId);await s.flush();assert.equal(s.getHeld().length,0);
    const after=f.page().rows.occurrences!.find(o=>o.day===date)!;
    assert.equal(after.title_snapshot,'이 기기 제목');assert.equal(after.memo,'독립 메모');assert.deepEqual(after.done_item_ids,['a']);
    const later=f.send([set({memo:'저장된 메모'},after.seq,time-2000)]);
    assert.equal(later.results[0].result,'applied');
    await s.commitOps([set({memo:'초기 초안'},after.seq,time-9999)]);await s.flush();
    assert.equal(s.getHeld()[0].reason,'exists');assert.equal(s.getOccurrences().find(o=>o.day===date)?.memo,'저장된 메모');
  }finally{s.close();}
});
