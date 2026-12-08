import test from 'node:test';
import assert from 'node:assert/strict';
import { newBatchId,newOpId,newTaskId } from '../model/ids';
import { createTuStore,type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { TuMemoryBackend } from '../server/memory-backend';
import { localToday } from '../compute/dates';
import { showDeletedRepeat,trashRows } from '../compute/trash';
import { createFromLine, detachOccurrence, detachOps, draftFromLine, getDraft, occurrenceOf, remainingEnd, setOccurrence, shiftedRule, splitSeries, stopSeries } from './commands';
import { projectRepeats } from './projection';
import { occurrencesBetween } from './engine';
import type { TuRequest } from '../model/wire';
import { readGoal } from '../model/task-extra';
import { occurrenceItemMemoOp } from '../actions/item-memo-commands';
import { DETACH_MEMO_TOO_LONG } from './memo';
import { resolveRepeatOccurrence } from './projection';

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
test('today checked before splitting keeps the same row id, time, and single completed record after rechecking',async()=>{
  await fixture(async s=>{
    const id=newTaskId();await createFromLine(s,id,draftFromLine(s,id,'오늘 할 일',place,today));await settle(s);
    const r=s.getRepeats()[0];await setOccurrence(s,r,today,{status:'done'});await settle(s);
    await splitSeries(s,r,today,{...getDraft(r),start_date:today,time:'13:20'});await settle(s);
    const rows=()=>projectRepeats(s.getRepeats(),s.getOccurrences(),today,today,today);
    assert.equal(rows().length,1);assert.equal(rows()[0].repeat.id,r.id);assert.equal(rows()[0].status,'done');assert.equal(rows()[0].time?.slice(0,5),'09:15');
    await setOccurrence(s,rows()[0].repeat,today,{status:'open'});await settle(s);
    await setOccurrence(s,rows()[0].repeat,today,{status:'done'});await settle(s);
    assert.deepEqual(s.getOccurrences().filter(o=>o.status==='done').map(o=>o.repeat_id),[r.id]);
    assert.equal(projectRepeats(s.getRepeats(),s.getOccurrences(),date2,date2,today)[0].time?.slice(0,5),'13:20');
  });
});
test('a single overdue action or a mixed bulk move only undoes its own changes after another title edit',async()=>{
  await fixture(async s=>{
    const a=newTaskId(),b=newTaskId(),other=newTaskId(),rId=newTaskId();
    for(const id of [a,b,other])await s.putTask(id,{...place,title:id===other?'다른 일':'밀린 일'});
    await createFromLine(s,rId,draftFromLine(s,rId,'놓친 일',place,today));await settle(s);
    const r=s.getRepeats()[0],when={do_unit:'day' as const,do_date:date2,do_time:null};
    const move=(id:string)=>({kind:'task.move' as const,at:clock,opId:newOpId(),id,base:s.getTask(id)!.seq,today:date2,to:when,sort_key:'K'});
    for(const group of [[move(a)],[move(a),move(b),...detachOps(s,r,today,when)]]){
      const target={firstOpId:group[0].opId};
      await s.commitOps(group);await settle(s);
      const title=s.getTask(other)!.title+' 수정';await s.setTitle(other,title);await settle(s);
      assert.equal(s.canUndoCommand(target),true);await s.undo(target);await settle(s);
      assert.equal(s.getTask(other)?.title,title);assert.equal(s.getTask(a)?.do_date,today);assert.equal(s.getTask(b)?.do_date,today);
      assert.equal(s.getTasks().filter(t=>!t.deleted_at).length,3);assert.equal(occurrenceOf(s,r.id,today),undefined);
      assert.equal(s.canUndoCommand(target),false);await assert.rejects(s.undo(target));assert.deepEqual(s.getHeld(),[]);
    }
    const op=move(a),target={firstOpId:op.opId};await s.commitOps([op]);await s.setTitle(a,'그 뒤에 고친 값');
    assert.equal(s.canUndoCommand(target),false);await assert.rejects(s.undo(target));
    assert.equal(s.getTask(a)?.do_date,date2);assert.equal(s.getTask(a)?.title,'그 뒤에 고친 값');
  });
});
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

test('trash excludes undone repeat creation, split and detach (including children) and retains explicit deletes after acknowledgment',async()=>{
  await fixture(async s=>{
    const make=async(title:string)=>{
      const id=newTaskId();await createFromLine(s,id,{...draftFromLine(s,id,title,place,today),checklist:[{id:newTaskId(),title:'하위'}]});
      await settle(s);return s.getRepeats().find(r=>!r.deleted_at&&r.title===title)!;
    };
    const first=await make('생성 취소');await s.undo();await settle(s);
    assert.ok(s.getRepeats().find(r=>r.id===first.id)!.deleted_at);
    assert.deepEqual(s.getRepeats().filter(showDeletedRepeat),[]);
    const series=await make('직접 지울 반복');
    await splitSeries(s,series,date2,{...getDraft(series),title:'분할 취소',start_date:date2});await settle(s);
    await s.undo();await settle(s);
    assert.ok(s.getRepeats().some(r=>r.title==='분할 취소'&&r.deleted_at));assert.deepEqual(s.getRepeats().filter(showDeletedRepeat),[]);
    const move=async(day:string)=>{
      await detachOccurrence(s,series,day,{do_unit:'day',do_date:date3,do_time:null});await settle(s);
      return occurrenceOf(s,series.id,day)!.detached_task_id!;
    };
    const canceled=await move(today);await s.undo();await settle(s);
    assert.ok(s.getTasks().find(t=>t.parent_id===canceled)!.deleted_at);
    const trash=()=>trashRows(s.getTasks(),s.getFolders(),today);
    assert.deepEqual(trash(),[]);
    const manual=await move(date2);await s.deleteTasks([manual]);await settle(s);
    assert.deepEqual(trash().map(t=>t.id),[manual]);assert.equal(trash()[0].family.length,2);
    await s.commitOps([{kind:'repeat.delete',opId:newOpId(),id:series.id,at:clock,base:s.getRepeats().find(r=>r.id===series.id)!.seq,deleteBatch:newBatchId()}]);await settle(s);
    // 12/8 (repeat/stop-day): it holds a round row (the moved round), so the delete stops it instead; it is not in the trash.
    const kept=s.getRepeats().find(r=>r.id===series.id)!;assert.deepEqual([kept.deleted_at,!!kept.stopped_on],[null,true]);
    const plain=await make('기록 없는 반복');
    await s.commitOps([{kind:'repeat.delete',opId:newOpId(),id:plain.id,at:clock,base:plain.seq,deleteBatch:newBatchId()}]);await settle(s);
    assert.deepEqual(s.getRepeats().filter(showDeletedRepeat).map(r=>r.id),[plain.id]);
  });
});

test('Codex int-g P1: a task made a repeat, an edit from a round on, and a moved round all keep the goal; the moved round keeps its number',async()=>{
  await fixture(async s=>{
    const goal={target:8,unit:'잔'},task=newTaskId();
    await s.commitOps([{kind:'task.put',id:task,opId:newOpId(),at:clock,row:{title:'물',sort_key:'A',do_unit:'day',do_date:today}},
      {kind:'task.set',id:task,opId:newOpId(),at:clock,base:0,group:'extra',value:{own_values:{goal}}}]);await settle(s);
    const draft=draftFromLine(s,task,'물',place,today);
    assert.deepEqual(draft.goal,goal,'하루 8잔 → 날마다 8잔');
    await createFromLine(s,task,draft);await settle(s);
    const r=s.getRepeats()[0];assert.deepEqual([r.goal,getDraft(r).goal],[goal,goal]);
    await splitSeries(s,r,date2,{...getDraft(r),time:'08:00',start_date:date2});await settle(s);
    assert.deepEqual(s.getRepeats().find(x=>x.prev_repeat_id===r.id)?.goal,goal,'이번부터 바꾸기 keeps it');
    const plain=newTaskId();await createFromLine(s,plain,draftFromLine(s,plain,'체크만',place,today));await settle(s);
    const check=s.getRepeats().find(x=>x.title==='체크만')!;assert.ok(!('goal' in getDraft(check)),'no goal, no key');
    // 3/8잔 on today's round, then the round moves to another day: the task has the goal and the 3, still open.
    await s.commitOps([{kind:'occ.put',id:r.id,opId:newOpId(),at:clock,base:0,day:today,value:{},add:3}]);await settle(s);
    assert.equal(occurrenceOf(s,r.id,today)?.amount,3);
    await detachOccurrence(s,s.getRepeats().find(x=>x.id===r.id)!,today,{do_unit:'day',do_date:date3,do_time:null});await settle(s);
    const moved=s.getTask(occurrenceOf(s,r.id,today)!.detached_task_id!)!;
    assert.deepEqual([readGoal(moved.own_values),moved.status,moved.percent],[goal,'open',37]);
    assert.deepEqual(s.getDayRecords(moved.id).filter(x=>!x.deleted_at).map(x=>[x.day,x.amount,x.done_kind]),[[today,3,null]]);
    const kid=s.getTasks().find(t=>t.parent_id===moved.id);assert.equal(kid,undefined);
  });
});
test('Neon audit P1-6 (r7): moving a goal round with a number out and undoing it puts the round back and removes the task',async()=>{
  await fixture(async s=>{
    const goal={target:8,unit:'잔'},task=newTaskId();
    await s.commitOps([{kind:'task.put',id:task,opId:newOpId(),at:clock,row:{title:'물',sort_key:'A',do_unit:'day',do_date:today}},
      {kind:'task.set',id:task,opId:newOpId(),at:clock,base:0,group:'extra',value:{own_values:{goal}}}]);await settle(s);
    await createFromLine(s,task,draftFromLine(s,task,'물',place,today));await settle(s);
    const r=s.getRepeats()[0];
    await s.commitOps([{kind:'occ.put',id:r.id,opId:newOpId(),at:clock,base:0,day:today,value:{status:'done',done_on:today,done_kind:'partial'},add:3}]);await settle(s);
    await detachOccurrence(s,s.getRepeats().find(x=>x.id===r.id)!,today,{do_unit:'day',do_date:date3,do_time:null});await settle(s);
    const moved=s.getTask(occurrenceOf(s,r.id,today)!.detached_task_id!)!;
    assert.deepEqual([moved.status,s.getDayRecords(moved.id).find(x=>!x.deleted_at)?.amount],['done',3]);
    // The undo deletes the task it made (no record or check undo on it, which the server would count as later writes).
    await s.undo();await settle(s);
    assert.ok(s.getTask(moved.id)?.deleted_at,'the moved task goes');
    const back=occurrenceOf(s,r.id,today)!;
    assert.deepEqual([back.status,back.amount,back.done_kind,back.detached_task_id],['done',3,'partial',null],'the round as it was');
  });
});
// Codex a2a38062 FIX 2: '이번만' saved first, '모든 회차' saved later from that day (a split newer than the round's owner):
// moving the round off keeps both, read the way 자세히 reads them (newest series' 모든 회차 + the round's 이번만).
test('a round whose 이번만 came before a later 모든 회차 split keeps both memos when moved off, for the task and its sub-task',async()=>{
  await fixture(async s=>{
    const id=newTaskId(),item=newTaskId();
    await createFromLine(s,id,{...draftFromLine(s,id,'운동',place,today),checklist:[{id:item,title:'스쿼트'}]});await settle(s);
    const r=s.getRepeats()[0];
    await setOccurrence(s,r,today,{memo:'먼저 쓴 이번만'});await settle(s);
    await s.commitOps([occurrenceItemMemoOp(r,today,occurrenceOf(s,r.id,today),item,'먼저 쓴 하위 이번만',true)!]);await settle(s);
    await splitSeries(s,r,today,{...getDraft(r),start_date:today,memo:'나중에 쓴 모든 회차',checklist:[{id:item,title:'스쿼트',memo:'나중에 쓴 하위 모든 회차'}]});await settle(s);
    const owned=resolveRepeatOccurrence(s.getRepeats(),s.getOccurrences(),r,today,today);
    assert.equal(owned.repeat.id,r.id,'the round stays on the older series');
    assert.ok(s.getRepeats().some(x=>x.id!==r.id && x.memo==='나중에 쓴 모든 회차'),'a newer series holds 모든 회차');
    await s.commitOps(detachOps(s,owned.repeat,today,{do_unit:'day',do_date:date2,do_time:null},owned.occurrence));await settle(s);
    const moved=s.getTasks().find(x=>!x.deleted_at && !x.parent_id && x.title==='운동')!;
    assert.equal(moved.memo,'나중에 쓴 모든 회차\n먼저 쓴 이번만');
    const child=s.getTasks().find(x=>!x.deleted_at && x.parent_id===moved.id)!;
    assert.equal(child.memo,'나중에 쓴 하위 모든 회차\n먼저 쓴 하위 이번만');
  });
});
// Codex a2a38062 FIX 3: two memos too long for one task memo together: refused, nothing dropped or changed.
test('moving off a round whose two memos together pass 20,000 characters is refused and changes nothing',async()=>{
  await fixture(async s=>{
    const id=newTaskId();await createFromLine(s,id,{...draftFromLine(s,id,'긴 메모',place,today),memo:'가'.repeat(15000)});await settle(s);
    const r=s.getRepeats()[0];await setOccurrence(s,r,today,{memo:'나'.repeat(15000)});await settle(s);
    const before=s.getTasks().length;
    assert.throws(()=>detachOps(s,r,today,{do_unit:'day',do_date:date2,do_time:null}),(e:unknown)=>e instanceof RangeError && e.message===DETACH_MEMO_TOO_LONG);
    assert.equal(s.getTasks().length,before);assert.equal(occurrenceOf(s,r.id,today)?.status,'open');
    assert.equal(occurrenceOf(s,r.id,today)?.memo?.length,15000);assert.equal(s.getRepeats()[0].memo?.length,15000);
  });
});
