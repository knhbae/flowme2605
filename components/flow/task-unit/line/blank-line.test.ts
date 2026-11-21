import test from 'node:test';
import assert from 'node:assert/strict';
import { newFolderId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { blockKey, buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { blankNeedsNewId } from './blank-line';

const today='2026-11-20';

// B1 (2026-11-20): typed into the blank line at the end of today, then picked a folder while typing.
// The task moved into the folder group, and the day's blank line kept its id and drew it a second time.
test('a blank line whose task moved to a folder group gets a new id instead of drawing the task again',async()=>{
  const owner='blank-moved',backend=new TuMemoryBackend([owner]);
  const s=await createTuStore({owner,database:memoryDatabase({durable:true}),autoSync:false,tabs:{},
    open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,schemaVersion:1,settings:{}},
    storage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},transport:async req=>backend.handle(owner,req),wait:async()=>{}});
  try{
    const blank=newTaskId(),folder=newFolderId();
    const unfiledIds=()=>buildTaskBlocks(s.getTasks(),s.getFolders(),today).get(blockKey('day',today))?.unfiled.map(line=>line.task.id)??[];
    // Nothing typed yet: the blank keeps its id.
    assert.equal(blankNeedsNewId(blank,unfiledIds(),null,!!s.getTask(blank)),false);
    await s.putFolder(folder,'벤처투자','B');
    await s.putTask(blank,{title:'투자 미팅 준비',sort_key:'M',do_unit:'day',do_date:today,folder_id:folder});
    await s.flush();
    const day=buildTaskBlocks(s.getTasks(),s.getFolders(),today).get(blockKey('day',today))!;
    assert.deepEqual(day.folders.map(group=>group.lines.map(line=>line.task.id)),[[blank]]);
    assert.deepEqual(unfiledIds(),[]);
    // Still being typed: keep the line where the user is writing.
    assert.equal(blankNeedsNewId(blank,unfiledIds(),blank,true),false);
    // Editing ended: the day's list must stop drawing the folder group's task.
    assert.equal(blankNeedsNewId(blank,unfiledIds(),null,true),true);
  }finally{s.close();}
});

test('a blank line that became a task of the same list still gets a new id once editing ends',()=>{
  const blank=newTaskId();
  assert.equal(blankNeedsNewId(blank,['other',blank],null,true),true);
  assert.equal(blankNeedsNewId(blank,['other',blank],blank,true),false);
  assert.equal(blankNeedsNewId(blank,['other'],'other',false),false);
});
