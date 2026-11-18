import test from 'node:test';
import assert from 'node:assert/strict';
import { newBatchId,newOpId,newTaskId } from '../model/ids';
import { createTuStore,type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { TuMemoryBackend } from '../server/memory-backend';
import { localToday } from '../compute/dates';
import { createFromLine, detachOccurrence, draftFromLine, getDraft, occurrenceOf, remainingEnd, setOccurrence, shiftedRule, splitSeries, stopSeries } from './commands';
import { projectRepeats } from './projection';
import { occurrencesBetween } from './engine';
import type { TuRequest } from '../model/wire';

const today='2026-11-18',date2='2026-11-19',date3='2026-11-20';
const clock=Date.parse(today+'T12:00:00Z'),owner='step3-repeat-synthetic';
const place={do_unit:'day' as const,do_date:today,do_time:'09:15',sort_key:'J',folder_id:null,parent_id:null};
async function fixture(work:(s:TuActiveStore,requests:TuRequest[])=>Promise<void>){
  const backend=new TuMemoryBackend([owner],()=>clock),requests:TuRequest[]=[],storage=new Map<string,string>();
  const s=await createTuStore({owner,database:memoryDatabase({durable:true}),autoSync:false,tabs:{},now:()=>clock,
    open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1},
    storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{storage.set(k,v);},removeItem:k=>{storage.delete(k);}},
    transport:async req=>{requests.push(req);return backend.handle(owner,req);},wait:async()=>{}});
  try{await work(s,requests);}finally{s.close();}
}
async function settle(s:TuActiveStore){await s.flush();assert.deepEqual(s.getHeld().map(r=>[r.reason,r.ops.map(o=>o.kind)]),[]);}
test('typed blank becomes only a repeat; untouched projected dates produce no operations even a year later',async()=>{
  await fixture(async(s,requests)=>{
    const id=newTaskId(),entry={text:'물 주기',caret:4,base:0,at:clock,place};
    s.beginEdit(id);s.noteInput(id,entry);
    assert.throws(()=>draftFromLine(s,id,'   ',place,today),/먼저/);
    const draft=draftFromLine(s,id,entry.text,place,today);
    await createFromLine(s,id,draft,{id,entry});s.endEdit(id);await settle(s);
    assert.equal(s.getTasks().filter(t=>!t.deleted_at).length,0);assert.equal(s.getRepeats().length,1);
    const writes=()=>requests.filter(r=>r.kind==='apply').flatMap(r=>r.batch.commands.flatMap(c=>c.ops));
    assert.deepEqual(writes().map(op=>op.kind),['repeat.put']);
    assert.equal(projectRepeats(s.getRepeats(),s.getOccurrences(),'2027-11-18','2027-11-18',today)[0].title,entry.text);
    assert.deepEqual(s.getOccurrences(),[]);assert.equal(writes().length,1);
  });
});
test('existing task conversion carries memo, checklist, time and notification setting; one undo restores family',async()=>{
  await fixture(async(s,requests)=>{
    const id=newTaskId(),child=newTaskId();
    await s.putTask(id,{...place,title:'물 주기',memo:'메모'});await s.putTask(child,{parent_id:id,title:'화분',sort_key:'J',do_unit:'none',do_date:null});
    await s.commitOps([{kind:'task.set',opId:newOpId(),id,at:clock,base:0,group:'notify',value:{notify_off:true}}]);await settle(s);
    const draft=draftFromLine(s,id,s.getTask(id)!.title,place,today);await createFromLine(s,id,draft);await settle(s);
    const r=s.getRepeats()[0];assert.deepEqual(r.checklist,[{id:child,title:'화분'}]);assert.equal(r.memo,'메모');assert.equal(r.notify_off,true);
    assert.equal(r.time?.slice(0,5),'09:15');assert.ok(s.getTask(id)?.deleted_at);assert.ok(s.getTask(child)?.deleted_at);
    assert.ok(requests.some(req=>req.kind==='apply' && req.batch.commands.some(c=>c.ops.map(o=>o.kind).join()==='repeat.put,task.delete')));
    await s.undo();await settle(s);assert.equal(s.getTask(id)?.deleted_at,null);assert.equal(s.getTask(child)?.deleted_at,null);assert.ok(s.getRepeats()[0].deleted_at);
  });
});
test('per-occurrence checklist, progress, skip/reopen and snapshot never alter the next occurrence',async()=>{
  await fixture(async s=>{
    const source=newTaskId(),a=newTaskId(),b=newTaskId();
    await createFromLine(s,source,{...draftFromLine(s,source,'걷기',place,today),checklist:[{id:a,title:'신발'},{id:b,title:'걷기'}]});await settle(s);
    const r=s.getRepeats()[0];await setOccurrence(s,r,today,{item:{id:a,done:true}});await settle(s);
    assert.equal(occurrenceOf(s,r.id,today)?.percent,50);assert.equal(occurrenceOf(s,r.id,date2),undefined);
    await setOccurrence(s,r,today,{item:{id:b,done:true}});await settle(s);
    assert.equal(occurrenceOf(s,r.id,today)?.status,'done');assert.equal(occurrenceOf(s,r.id,today)?.done_on,localToday());
    await setOccurrence(s,r,date2,{title_snapshot:'이번만 걷기',time:'18:20'});await setOccurrence(s,r,date2,{status:'skipped'});await settle(s);
    assert.equal(occurrenceOf(s,r.id,date2)?.status,'skipped');await setOccurrence(s,r,date2,{status:'open',percent:45});await settle(s);
    assert.equal(occurrenceOf(s,r.id,date2)?.percent,45);assert.deepEqual(occurrenceOf(s,r.id,date2)?.done_item_ids,[]);
    const prior=occurrenceOf(s,r.id,today)!;assert.equal(prior.title_snapshot,'걷기');assert.equal(prior.status,'done');assert.deepEqual(prior.done_item_ids,[a,b]);
  });
});
test('splitting the third occurrence preserves prior done snapshot, remaining count and series identity; stop and delete keep history',async()=>{
  await fixture(async s=>{
    const id=newTaskId();await createFromLine(s,id,{...draftFromLine(s,id,'셋까지',place,today),ends:{kind:'count',count:3}});await settle(s);
    const original=s.getRepeats()[0];await setOccurrence(s,original,today,{status:'done'});await settle(s);
    await splitSeries(s,original,date3,{...getDraft(original),title:'셋째 새 제목',start_date:date3,ends:remainingEnd(original,date3)});await settle(s);
    const next=s.getRepeats().find(r=>r.prev_repeat_id===original.id)!;assert.deepEqual(next.ends,{kind:'count',count:1});
    assert.deepEqual(projectRepeats(s.getRepeats(),s.getOccurrences(),today,'2026-11-25',today).map(r=>[r.day,r.title]),[
      [today,'셋까지'],[date2,'셋까지'],[date3,'셋째 새 제목']]);
    await stopSeries(s,next,date3,today);await settle(s);assert.deepEqual(occurrencesBetween(s.getRepeats().find(r=>r.id===next.id)!,date3,'2028-01-01'),[]);
    const old=s.getRepeats().find(r=>r.id===original.id)!;
    await s.commitOps([{kind:'repeat.delete',opId:newOpId(),id:old.id,at:clock,base:old.seq,deleteBatch:newBatchId()}]);await settle(s);
    assert.equal(projectRepeats(s.getRepeats(),s.getOccurrences(),today,today,today)[0].title,'셋까지');assert.equal(occurrenceOf(s,old.id,today)?.status,'done');
  });
});
test('moving only one occurrence detaches a regular task and child atomically with original source and one undo',async()=>{
  await fixture(async(s,requests)=>{
    const id=newTaskId(),child=newTaskId();await createFromLine(s,id,{...draftFromLine(s,id,'옮길 일',place,today),memo:'원문',notify_off:true,checklist:[{id:child,title:'하위'}]});await settle(s);
    const r=s.getRepeats()[0];await setOccurrence(s,r,today,{title_snapshot:'이번 제목',item:{id:child,done:true}});await settle(s);
    await detachOccurrence(s,r,today,{do_unit:'day',do_date:date3,do_time:'17:10'});await settle(s);
    const task=s.getTask(occurrenceOf(s,r.id,today)!.detached_task_id!)!;assert.deepEqual(task.repeat_from,{repeat_id:r.id,day:today});
    assert.equal(task.title,'이번 제목');assert.equal(task.memo,'원문');assert.equal(task.do_date,date3);assert.equal(task.notify_off,true);
    const kid=s.getTasks().find(t=>t.parent_id===task.id)!;assert.equal(kid.title,'하위');assert.equal(kid.status,'done');assert.equal(kid.do_date,null);
    assert.equal(projectRepeats(s.getRepeats(),s.getOccurrences(),today,today,today).length,0);
    assert.ok(requests.some(req=>req.kind==='apply' && req.batch.commands.some(c=>c.ops.some(o=>o.kind==='task.put') && c.ops.some(o=>o.kind==='occ.put'))));
    await s.undo();await settle(s);assert.ok(s.getTask(task.id)?.deleted_at);assert.equal(occurrenceOf(s,r.id,today)?.status,'done');
    assert.deepEqual(shiftedRule({freq:'weekly',weekdays:[1,3]},today,date2),{freq:'weekly',weekdays:[1,4]});
  });
});
