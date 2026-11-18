import test from 'node:test';
import assert from 'node:assert/strict';
import { newTaskId,newFolderId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuPlace } from '../../../../lib/flow/task-unit/model/store-port';
import { buildTaskBlocks,blockKey } from '../../../../lib/flow/task-unit/compute/today-window';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { splitPlan,splitSiblingPlace } from './split-merge';

const today='2026-11-18';
const place:TuPlace={do_unit:'none',do_date:null,folder_id:null,parent_id:null,sort_key:'G',due_date:today,do_time:null};

test('Enter after a projected deadline keeps its source undated and saves the next blank on the visible day after reopening',async()=>{
  const owner='deadline-enter',backend=new TuMemoryBackend([owner]),database=memoryDatabase({durable:true}),storage=new Map<string,string>();
  const open=()=>createTuStore({owner,database,autoSync:false,tabs:{},open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,schemaVersion:1,settings:{}},
    storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{storage.set(k,v);},removeItem:k=>{storage.delete(k);}},
    transport:async req=>backend.handle(owner,req),wait:async()=>{}});
  let s=await open();
  try{
    const id=newTaskId(),neighbor=newTaskId(),f=newFolderId(),p={...place,folder_id:f};
    await s.putFolder(f,'제출','B');await s.putTask(id,{...p,title:'보고서',memo:'원래 메모'});await s.putTask(neighbor,{title:'다음 할 일',sort_key:'Q',do_unit:'day',do_date:today,folder_id:f});await s.flush();
    const row=s.getTask(id)!,next=splitPlan(id,row,[row.title,''],p,[s.getTask(neighbor)!],'XY',row.seq,splitSiblingPlace(p,today));
    assert.deepEqual(next.ops,[]);const blank=next.blank!;assert.equal(blank.place.due_date,undefined);
    s.beginEdit(blank.id);s.noteInput(blank.id,{text:'자료 출력',base:0,at:Date.now(),caret:5,place:blank.place});s.endEdit(blank.id);await s.flush();s.close();s=await open();
    const orig=s.getTask(id)!,created=s.getTask(blank.id)!;
    assert.deepEqual([orig.do_unit,orig.do_date,orig.due_date,orig.title,orig.memo],['none',null,today,'보고서','원래 메모']);
    assert.deepEqual([created.do_unit,created.do_date,created.due_date,created.folder_id,created.title],['day',today,null,f,'자료 출력']);
    const visible=buildTaskBlocks(s.getTasks(),s.getFolders(),today).get(blockKey('day',today))!.folders[0].lines.map(line=>line.task.id);
    assert.deepEqual(visible,[id,created.id,neighbor]);assert.deepEqual(s.getHeld(),[]);
  }finally{s.close();}
});
test('pasted siblings use the deadline projection only in its matching day group; hidden child values remain original',()=>{
  const following=splitSiblingPlace(place,today);
  const plan=splitPlan('id',undefined,['원래','둘째','셋째',''],place,[],'AB',0,following);
  const puts=plan.ops.filter(o=>o.kind==='task.put');
  assert.deepEqual([puts[0].row.do_date,puts[0].row.due_date],[null,today]);
  assert.ok(puts.slice(1).every(o=>o.row.do_unit==='day' && o.row.do_date===today && o.row.due_date===undefined));
  assert.equal(plan.blank?.place.do_date,today);
  assert.equal(splitSiblingPlace(place,null).do_date,null);assert.equal(splitSiblingPlace(place,'2026-11-19').do_date,null);
  assert.equal(splitSiblingPlace({...place,due_date:null},today).do_date,null);
  assert.equal(splitSiblingPlace({...place,do_unit:'day',do_date:'2026-11-23'},today).do_date,'2026-11-23');
  const legacy={...place,parent_id:'부모',folder_id:'저장된 폴더',do_time:'11:15',do_date:'2026-10-30',do_unit:'day' as const};
  const child=splitSiblingPlace(legacy,today);assert.deepEqual([child.parent_id,child.do_unit,child.do_date,child.do_time,child.folder_id],['부모','none',null,null,null]);
  assert.equal(legacy.do_time,'11:15');assert.equal(legacy.folder_id,'저장된 폴더');assert.equal(legacy.do_date,'2026-10-30');
});
