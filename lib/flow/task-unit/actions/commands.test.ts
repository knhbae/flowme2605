import test from 'node:test';
import assert from 'node:assert/strict';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { TuMemoryBackend } from '../server/memory-backend';
import { newTaskId, newFolderId, newOpId } from '../model/ids';
import type { TuRequest } from '../model/wire';
import type { TuPutRow } from '../model/ops';
import { batchTasks, checkCommand, convertToFolder, copySubtask, detachTask, transferTasks } from './commands';
import { swipeAction } from '../../../../components/flow/task-unit/actions/gestures';
import { splitPlan } from '../../../../components/flow/task-unit/line/split-merge';
import { newTaskPlace } from './placement';
import { buildTaskBlocks,blockKey } from '../compute/today-window';
import type { TuTask } from '../model/types';

const today='2026-11-18',tomorrow='2026-11-19',clock=Date.parse(today+'T12:00:00Z'),owner='step2-action-fixture';
async function fixture(work:(s:TuActiveStore,log:TuRequest[])=>Promise<void>){
  const server=new TuMemoryBackend([owner],()=>clock),log:TuRequest[]=[];
  const storage=new Map<string,string>();
  const s=await createTuStore({owner,database:memoryDatabase({durable:true}),autoSync:false,tabs:{},now:()=>clock,
    open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1},
    storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{storage.set(k,v);},removeItem:k=>{storage.delete(k);}},
    transport:async req=>{log.push(req);return server.handle(owner,req);},wait:async()=>{}});
  try{await work(s,log);}finally{s.close();}
}
const row=(title:string,sort_key:string,extra:Partial<TuPutRow>={}):TuPutRow=>({title,sort_key,do_unit:'day',do_date:today,...extra});
const live=(s:TuActiveStore)=>s.getTasks().filter(t=>!t.deleted_at);
test('step 2 period and due/time on first input survive split while the next line only inherits its group',()=>{
  const p={sort_key:'J',parent_id:null,folder_id:null,do_unit:'day' as const,do_date:today,do_time:'09:35',due_date:tomorrow};
  const plan=splitPlan(newTaskId(),undefined,['첫째','둘째',''],p,[],'aa',0);
  const puts=plan.ops.filter(op=>op.kind==='task.put');
  assert.equal(puts[0].row.do_time,'09:35');assert.equal(puts[0].row.due_date,tomorrow);
  assert.equal(puts[1].row.do_time,undefined);assert.equal(puts[1].row.due_date,undefined);
  assert.equal(plan.blank?.place.do_date,today);assert.equal(plan.blank?.place.due_date,undefined);
  const period=splitPlan(newTaskId(),undefined,['기간',''],{...p,do_unit:'month',do_date:'2026-11-01',do_time:null},[],'aa',0);
  assert.equal(period.blank?.place.do_unit,'month');
});
test('step 2 moving a selection to a date keeps IDs, separate times, memos and history; one undo restores all',async()=>{
  await fixture(async(s,log)=>{
    const a=newTaskId(),b=newTaskId(),f=newFolderId();
    await s.putFolder(f,'묶음','A');
    await s.putTask(a,row('첫째','A',{do_time:'08:00',memo:'메모',due_date:tomorrow}));
    await s.putTask(b,row('둘째','B',{folder_id:f,do_time:'17:45'}));await s.flush();
    const ops=transferTasks(s,[a,b],{when:{do_unit:'day',do_date:tomorrow}},'move',today);
    await s.commitOps(ops);await s.flush();assert.equal(s.getHeld().length,0);
    assert.deepEqual([s.getTask(a)?.do_time,s.getTask(b)?.do_time],['08:00:00','17:45:00']);
    assert.deepEqual([s.getTask(a)?.do_date,s.getTask(b)?.do_date],[tomorrow,tomorrow]);
    assert.equal(s.getTask(a)?.memo,'메모');assert.equal(s.getTask(b)?.folder_id,f);
    assert.ok(s.getDayRecords(a).some(r=>r.moved_to===tomorrow));assert.ok(s.getDayRecords(b).some(r=>r.moved_to===tomorrow));
    assert.ok(log.some(r=>r.kind==='apply' && r.batch.commands.some(c=>c.ops.length===2 && c.ops.every(o=>o.kind==='task.move'))));
    await s.undo();await s.flush();
    assert.equal(s.getHeld().length,0);for(const id of [a,b]){assert.equal(s.getTask(id)?.do_date,today);
      assert.equal(s.getDayRecords(id).filter(r=>!r.deleted_at).length,0);assert.equal(s.getTask(id)?.postpone_count,0);}
  });
});
test('step 2 copy into a folder preserves the tree and properties, resets progress and history',async()=>{
  await fixture(async s=>{
    const a=newTaskId(),child=newTaskId(),folder=newFolderId();
    await s.putFolder(folder,'복사 목적지','A');
    await s.putTask(a,row('원본','A',{memo:'원본 메모',do_time:'08:00',due_date:tomorrow}));
    await s.putTask(child,row('자식','A',{parent_id:a,memo:'자식 메모',do_unit:'none',do_date:null}));await s.setDone(child,true,today);await s.setProgress(a,40,today);await s.flush();
    await s.commitOps(transferTasks(s,[a],{folderId:folder},'copy',today));await s.flush();
    assert.equal(s.getHeld().length,0);
    const root=live(s).find(t=>t.folder_id===folder && !t.parent_id)!,kid=live(s).find(t=>t.parent_id===root.id)!;
    assert.equal(live(s).length,4);assert.notEqual(root.id,a);assert.equal(root.memo,'원본 메모');assert.equal(root.do_time,'08:00:00');assert.equal(root.due_date,tomorrow);
    assert.deepEqual([kid.do_unit,kid.do_date,kid.do_time,kid.folder_id],['none',null,null,null]);
    assert.equal(root.percent,0);assert.equal(root.postpone_count,0);assert.equal(s.getDayRecords(root.id).length,0);
    assert.equal(kid.memo,'자식 메모');assert.equal(kid.status,'open');assert.equal(s.getTask(a)?.percent,40);
  });
});
test('G4 복사 keeps a sibling’s own date, time, deadline and memo, resets progress and undoes in one step',async()=>{
  await fixture(async s=>{
    const p=newTaskId(),a=newTaskId(),b=newTaskId();
    await s.putTask(p,row('상위','A'));
    await s.putTask(a,row('첫 단계','A',{parent_id:p,memo:'메모'}));
    await s.putTask(b,row('다음 단계','B',{parent_id:p}));
    await s.flush();
    await s.commitOps(transferTasks(s,[a],{when:{do_unit:'day',do_date:tomorrow,do_time:'12:30'}},'move',today));
    await s.commitOps([{id:a,opId:newOpId(),at:clock,base:s.getTask(a)!.seq,kind:'task.set',group:'due',value:{due_date:tomorrow}}]);
    await s.setProgress(a,40,today);await s.flush();
    const before=s.getTask(a)!;
    assert.throws(()=>copySubtask(s,p,today));
    await s.commitOps(copySubtask(s,a,today));await s.flush();
    assert.equal(s.getHeld().length,0);
    const copy=live(s).find(t=>t.title===before.title && t.id!==a)!;
    assert.ok(copy.sort_key>'A' && copy.sort_key<'B');
    assert.deepEqual([copy.parent_id,copy.folder_id,copy.memo,copy.due_date,copy.do_date,copy.do_time,copy.status,copy.percent],
      [p,null,'메모',tomorrow,tomorrow,'12:30:00','open',0]);
    assert.deepEqual(s.getTask(a),before);
    await s.undo();await s.flush();
    assert.equal(live(s).length,3);assert.equal(s.getHeld().length,0);
    await s.commitOps(copySubtask(s,b,today));await s.flush();
    const following=live(s).find(t=>t.title==='다음 단계' && t.id!==b)!;
    assert.deepEqual([following.parent_id,following.do_unit,following.do_date,following.do_time],[p,'none',null,null]);
  });
});
test('step 2 child drafts, split and paste store only the parent link, then follow its moved display group',async()=>{
  await fixture(async s=>{
    const parent=newTaskId(),draft=newTaskId(),a=newFolderId(),b=newFolderId();
    await s.putFolder(a,'첫 폴더','A');await s.putFolder(b,'둘째 폴더','B');
    await s.putTask(parent,row('위 할 일','A',{folder_id:a,do_time:'12:00'}));await s.flush();
    const group={do_unit:'day' as const,do_date:today,do_time:'12:00',folder_id:a,parent_id:parent,sort_key:'J'};
    const entry={text:'첫 하위',place:newTaskPlace(group),base:0,at:clock,caret:4};
    s.noteInput(draft,entry,false);await s.flush();
    const split=splitPlan(draft,s.getTask(draft),['첫','둘','셋'],group,[],'aa',0);
    await s.commitOps(split.ops);await s.flush();
    const ids=live(s).filter(r=>r.parent_id===parent).map(r=>r.id);
    const placement=(r:TuTask)=>[r.do_unit,r.do_date,r.do_time,r.folder_id];
    assert.equal(ids.length,3);for(const id of ids)assert.deepEqual(placement(s.getTask(id)!),['none',null,null,null]);
    await s.commitOps(transferTasks(s,[parent],{folderId:b,when:{do_unit:'week',do_date:'2026-11-23'}},'move',today));await s.flush();
    const blocks=buildTaskBlocks(s.getTasks(),s.getFolders());
    const lines=blocks.get(blockKey('week','2026-11-23'))!.folders.find(group=>group.folder.id===b)!.lines;
    assert.deepEqual(lines.filter(l=>l.depth===1).map(l=>l.task.id).sort(),[...ids].sort());
    assert.ok(!blocks.has(blockKey('none',null)));assert.equal(s.getHeld().length,0);
    for(const id of ids)assert.deepEqual(placement(s.getTask(id)!),['none',null,null,null]);
    // Legacy storage may still have its own placement. Editing or moving the parent must leave that source intact.
    const legacy={...s.getTask(draft)!,do_unit:'day' as const,do_date:'2025-04-01',do_time:'16:45:00',folder_id:a};
    const legacyRows=s.getTasks().map(r=>r.id===draft?legacy:r);
    const data={deviceId:s.deviceId,getTask:(id:string)=>legacyRows.find(r=>r.id===id),getTasks:()=>legacyRows,getFolders:s.getFolders};
    const oldPlace={...group,do_date:legacy.do_date,do_time:legacy.do_time,folder_id:legacy.folder_id};
    const edited=splitPlan(draft,legacy,['바꾼 제목','새 하위'],oldPlace,[],'aa',0);
    assert.ok(edited.ops[0].kind==='task.set' && edited.ops[0].group==='title');
    assert.ok(edited.ops[1].kind==='task.put' && edited.ops[1].row.do_date===null && edited.ops[1].row.folder_id===null);
    assert.ok(transferTasks(data,[parent],{folderId:a},'move',today).every(op=>op.id!==draft));
    const copied=transferTasks(data,[parent],{folderId:a},'copy',today);
    const childCopy=copied.find(op=>op.kind==='task.put' && op.row.title===legacy.title);
    assert.ok(childCopy?.kind==='task.put' && childCopy.row.parent_id && childCopy.row.do_unit==='none' &&
      childCopy.row.do_time===null && childCopy.row.do_date===null && childCopy.row.folder_id===null);
    assert.deepEqual(placement(legacy),['day','2025-04-01','16:45:00',a]);
  });
});
test('step 2 detach, convert to folder, and reverse conversion retain title, memo, child and completion',async()=>{
  await fixture(async s=>{
    const a=newTaskId(),b=newTaskId(),child=newTaskId();
    await s.putTask(a,row('준비하기','A',{memo:'폴더 메모'}));await s.putTask(b,row('다음 줄','C'));
    await s.putTask(child,row('준비물','K',{parent_id:a,memo:'자식 메모',do_unit:'none',do_date:null}));await s.setDone(child,true,today);await s.flush();
    await s.commitOps(detachTask(s,s.getTask(child)!,today));await s.flush();
    let task=s.getTask(child)!;assert.equal(task.parent_id,null);assert.equal(task.do_date,today);assert.ok(task.sort_key>'A' && task.sort_key<'C');
    await s.undo();await s.flush();assert.equal(s.getTask(child)?.parent_id,a);
    await s.commitOps(convertToFolder(s,s.getTask(a)!,today));await s.flush();
    assert.equal(s.getHeld().length,0);
    const folder=s.getFolders().find(f=>!f.deleted_at && f.title==='준비하기')!;
    assert.equal(folder.ext.memo,'폴더 메모');assert.ok(s.getTask(a)?.deleted_at);
    task=s.getTask(child)!;assert.equal(task.folder_id,folder.id);assert.equal(task.parent_id,null);assert.equal(task.status,'done');
    await s.undo();await s.flush();
    assert.equal(s.getHeld().length,0);assert.equal(s.getTask(a)?.deleted_at,null);assert.equal(s.getTask(a)?.memo,'폴더 메모');
    assert.equal(s.getTask(child)?.parent_id,a);assert.equal(s.getTask(child)?.memo,'자식 메모');assert.equal(s.getTask(child)?.status,'done');
    assert.equal(s.getTask(child)?.do_unit,'none');assert.equal(s.getTask(child)?.do_date,null);
    assert.ok(!s.getFolders().some(f=>f.id===folder.id && !f.deleted_at));
  });
});
test('12/4 rule A: 폴더로 만들기 keeps a subtask\'s own date, time, deadline and memo; a follower takes the day, not the time',async()=>{
  await fixture(async s=>{
    const a=newTaskId(),own=newTaskId(),follow=newTaskId(),later='2026-11-21';
    await s.putTask(a,row('이사 준비','A',{do_time:'14:00:00',due_date:'2026-11-30'}));
    await s.putTask(own,row('견적 받기','K',{parent_id:a,due_date:'2026-11-22',memo:'세 곳'}));
    await s.putTask(follow,row('짐 목록','L',{parent_id:a,do_unit:'none',do_date:null}));await s.flush();
    // A put sub-task follows its task (conflict.ts); its own date comes by a move, as 따로 정하기 does.
    const o0=s.getTask(own)!;
    await s.commitOps([{kind:'task.move',id:own,opId:newOpId(),at:clock,base:o0.seq,today,to:{do_unit:'day',do_date:later,do_time:'10:30:00'},sort_key:o0.sort_key}]);await s.flush();
    assert.equal(s.getTask(own)!.do_date,later);
    await s.commitOps(convertToFolder(s,s.getTask(a)!,today));await s.flush();
    assert.equal(s.getHeld().length,0);
    const folder=s.getFolders().find(f=>!f.deleted_at && f.title==='이사 준비')!;
    assert.equal(folder.end_date,'2026-11-30','the task\'s deadline is the folder\'s end');
    const o=s.getTask(own)!,f=s.getTask(follow)!;
    assert.deepEqual([o.parent_id,o.folder_id,o.do_unit,o.do_date,o.do_time,o.due_date,o.memo],[null,folder.id,'day',later,'10:30:00','2026-11-22','세 곳']);
    assert.deepEqual([f.parent_id,f.folder_id,f.do_unit,f.do_date,f.do_time],[null,folder.id,'day',today,null]);
    await s.undo();await s.flush();
    assert.deepEqual([s.getTask(own)!.parent_id,s.getTask(own)!.do_date,s.getTask(own)!.do_time],[a,later,'10:30:00']);
    assert.deepEqual([s.getTask(follow)!.parent_id,s.getTask(follow)!.do_unit],[a,'none']);
  });
});
test('moving a partial task to tomorrow continues its history and one undo restores the day without losing progress',async()=>{
  await fixture(async s=>{
    const id=newTaskId(),child=newTaskId();
    await s.putTask(id,row('진행','A',{memo:'자료',do_time:'10:30',due_date:tomorrow}));
    await s.putTask(child,row('검토','B',{parent_id:id,do_unit:'none',do_date:null}));
    await s.setProgress(id,40,'2026-11-17');await s.setProgress(id,70,today);await s.flush();
    await s.commitOps(transferTasks(s,[id],{when:{do_unit:'day',do_date:tomorrow}},'move',today));
    await s.flush();assert.equal(s.getHeld().length,0);
    const rec=s.getDayRecords(id);
    assert.equal(rec.find(r=>r.day==='2026-11-17')?.percent,40);assert.equal(rec.find(r=>r.day===today)?.percent,70);
    assert.equal(rec.find(r=>r.day===today)?.moved_to,tomorrow);
    const moved=s.getTask(id)!;
    assert.deepEqual([moved.do_date,moved.percent,moved.memo,moved.do_time,moved.due_date],[tomorrow,70,'자료','10:30:00',tomorrow]);
    assert.equal(s.getTask(child)?.parent_id,id);assert.equal(live(s).length,2);
    await s.undo();await s.flush();
    assert.equal(s.getTask(id)?.do_date,today);assert.equal(s.getTask(id)?.percent,70);
    assert.deepEqual(s.getDayRecords(id).filter(r=>!r.deleted_at).map(r=>[r.day,r.percent,r.moved_to]).sort(),
      [['2026-11-17',40,null],[today,70,null]]);
  });
});
test('step 2 child drag stays within its parent; vertical and short swipes do nothing; large commands stop before writes',async()=>{
  await fixture(async s=>{
    const p=newTaskId(),c=newTaskId(),sibling=newTaskId(),elsewhere=newTaskId();
    await s.putTask(p,row('위','A'));await s.putTask(c,row('아래','B',{parent_id:p}));await s.putTask(sibling,row('같은 목록','C',{parent_id:p}));
    await s.putTask(elsewhere,row('밖','D',{do_date:tomorrow}));
    // 12/4 rule A: on a line of another day it keeps its task and takes that day as its own; a copy still stays inside.
    const own=transferTasks(s,[c],{rowId:elsewhere},'move',today);
    assert.deepEqual(own.map(op=>op.kind==='task.move'?[op.id,op.to.do_unit,op.to.do_date]:[op.kind]),[[c,'day',tomorrow]]);
    assert.throws(()=>transferTasks(s,[c],{rowId:elsewhere},'copy',today),/같은 할 일/);
    await s.commitOps(transferTasks(s,[c],{rowId:sibling},'move',today));await s.flush();
    assert.ok(s.getTask(c)!.sort_key>s.getTask(sibling)!.sort_key);
    assert.equal(s.getTask(c)?.parent_id,p);
    const [single]=batchTasks(s,[p],'done',today);assert.throws(()=>checkCommand(Array(501).fill(single)),/한 번에/);
    const heavy={kind:'task.put' as const,id:newTaskId(),opId:single.opId,at:clock,row:row('메모','A',{memo:'🙂'.repeat(20_000)})};
    assert.throws(()=>checkCommand(Array(8).fill(heavy)),/글의 양/);
  });
  assert.equal(swipeAction(-90,10,false),'move');assert.equal(swipeAction(90,-12,false),'done');
  for(const [dx,dy] of [[15,100],[63,0],[80,49],[0,120]])assert.equal(swipeAction(dx,dy,false),null);
  assert.equal(swipeAction(-90,0,true),null);
});
