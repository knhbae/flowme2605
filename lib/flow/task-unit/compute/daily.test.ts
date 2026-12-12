import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../model/conflict';
import { newFolderId,newTaskId } from '../model/ids';
import type { TuTask } from '../model/types';
import { addDays } from './dates';
import { completedGroups, finishedTasks } from './completed';
import { nextOverdueWhen, overdueList, overdueMoveOps } from './overdue';
import { searchMatcher,searchRows } from './search';
import { nextTrashChange, retentionDays, trashExpired, trashRows } from './trash';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

const today='2028-02-29';
const base=decide(null,{kind:'task.put',id:newTaskId(),opId:'seed',at:0,
  row:{title:'합성',do_date:today,do_unit:'day',sort_key:'A'}},'fixture',0,null).row!;
const folder=decide(null,{kind:'folder.put',id:newFolderId(),opId:'folder',at:0,
  row:{title:'합성 폴더',sort_key:'A'}},'fixture',0,null).folder!;
const task=(id:string,changes:Partial<TuTask>={}):TuTask=>({...base,id,...changes});
const date=(days:number)=>addDays(today,-days);
test('S3-O thresholds are strictly greater than 7 days, 3 moves and 14 days; classification has no side effects',()=>{
  const tasks=[7,8,14,15].map(n=>task('d'+n,{do_date:date(n)}));
  tasks.push(task('3',{do_date:date(1),postpone_count:3}),task('4',{do_date:date(1),postpone_count:4}));
  const before=JSON.stringify(tasks);
  const result=overdueList(tasks,today),byId=new Map([...result.items,...result.older].map(item=>[item.id,item]));
  assert.equal(result.total,6);assert.deepEqual(result.older.map(item=>item.id),['d15']);
  assert.equal(byId.get('d7')?.suggestUndated,false);assert.equal(byId.get('d8')?.suggestUndated,true);
  assert.equal(byId.get('3')?.suggestUndated,false);assert.equal(byId.get('4')?.suggestUndated,true);
  assert.equal(JSON.stringify(tasks),before);assert.deepEqual(nextOverdueWhen(byId.get('d7')!,today),{do_unit:'day',do_date:today,do_time:null});
});
test('S3-O past deadline outranks recent overdue; past time today, unfinished period, done, skipped, child and undated alone are excluded',()=>{
  const rows=[task('future-deadline',{do_date:addDays(today,4),due_date:date(28)}),task('late',{do_date:date(1)}),
    task('due-only',{do_date:null,do_unit:'none',due_date:date(25)}),task('untimed',{do_unit:'none',do_date:null}),
    task('today',{do_time:'00:01'}),task('week',{do_unit:'week',do_date:'2028-02-28'}),
    task('last-week',{do_unit:'week',do_date:'2028-02-21'}),task('done',{do_date:date(2),status:'done'}),
    task('skip',{do_date:date(2),status:'skipped'}),task('child',{parent_id:'x',do_date:date(2)})];
  const result=overdueList(rows,today);
  assert.deepEqual(result.items.map(row=>row.id),['due-only','future-deadline','late','last-week']);assert.equal(result.older.length,0);
  assert.equal(result.items.at(-1)?.lateDays,2);
  const planned=overdueMoveOps(rows[0],{do_date:null,do_unit:'none',do_time:null},today);
  assert.deepEqual(planned.map(op=>op.kind),['task.move']);
  assert.deepEqual(overdueMoveOps(rows[2],{do_date:null,do_unit:'none',do_time:null},today),[]);
});
test('S3-S every Korean composition update matches from a source-letter boundary and across a compound final consonant',()=>{
  for(const q of ['세','세ㅌ','세타','세탁','세탃','세탁소','세탁소'])assert.ok(searchMatcher(q)('내일 세탁소 들르기'),q);
  assert.ok(searchMatcher('세탁ㅅ')('세탁소'));assert.ok(!searchMatcher('ㅔ탁')('세탁소'));
  assert.ok(!searchMatcher('세탇')('세탁소'));assert.ok(!searchMatcher('')('세탁소'));
  assert.ok(searchMatcher('WORK  it')('오늘 Work IT 정리'));
});
test('S3-S children use the real parent date and folder, and deleted ancestors hide results',()=>{
  const root=task('root',{folder_id:folder.id}), child=task('child',{parent_id:root.id,memo:'세탁소 봉투',title:'가져가기',do_date:null,do_unit:'none'});
  const done=task('done',{title:'세탁소 들르기',status:'done'}),deleted=task('gone',{title:'세탁소',deleted_at:today});
  const invisible=task('invisible',{parent_id:deleted.id,title:'세탁소 하위'}),matchingFolder={...folder,title:'세탁소 기록'};
  const result=searchRows([root,child,done,deleted,invisible],[matchingFolder], '세탃');
  assert.deepEqual(result.map(item=>item.target.id),['child','done',folder.id]);
  assert.equal(result[0].target.day,today);assert.equal(result[0].target.folderId,folder.id);assert.equal(result[0].detail,child.memo);
});
test('S3-C completion dates group descending, unknown dates are last and filters respect boundaries',()=>{
  const rows=finishedTasks([task('unknown',{status:'done'}),task('today',{status:'done',done_on:today,folder_id:folder.id}),
    task('feb',{status:'done',done_on:'2028-02-01'}),task('jan',{status:'done',done_on:'2028-01-30'}),task('skip',{status:'skipped'})]);
  assert.deepEqual(completedGroups(rows,'all',null,today).map(([day])=>day),[today,'2028-02-01','2028-01-30',null]);
  assert.deepEqual(completedGroups(rows,'week',null,today).map(([day])=>day),[today]);
  assert.deepEqual(completedGroups(rows,'month',folder.id,today).map(([day])=>day),[today]);
});
test('S3-C deletion is restorable through 744 elapsed hours, independent of midnight and DST',()=>{
  const day=86_400_000;
  for(const deleted of ['2026-11-01T23:59:00+09:00','2026-03-07T23:59:00-05:00','2026-10-31T23:59:00-04:00']){
    const start=Date.parse(deleted),end=start+31*day;
    for(const [now,remaining] of [[start,31],[start+60000,31],[start+day,30],[start+30*day,1],[end-1,1],[end,1],[end+1,0]]){
      assert.equal(retentionDays(deleted,now),remaining);
      assert.equal(trashExpired(deleted,now),remaining===0);
      if(remaining){
        const next=nextTrashChange({deleted,remaining});
        assert.ok(next>now);
        assert.equal(retentionDays(deleted,next-1),remaining);
        assert.equal(retentionDays(deleted,next),remaining-1);
      }
    }
  }
  assert.equal(retentionDays('invalid',0),0);
  assert.equal(trashExpired('invalid',0),false);
});
test('S3-C trash groups by deletion event, keeping independent deletions distinct',()=>{
  const stamp=today+'T12:00:00Z',now=Date.parse(stamp);
  const cut=new Date(now-744*3600000-1).toISOString(),last=new Date(now-744*3600000+1).toISOString();
  const trashed={...folder,deleted_at:stamp,delete_batch:'folder-group'};
  const rows=[task('parent',{deleted_at:last,delete_batch:'family'}),task('child',{parent_id:'parent',deleted_at:last,delete_batch:'family'}),
    task('independent',{parent_id:'parent',deleted_at:last,delete_batch:'own'}),task('in-folder',{deleted_at:stamp,delete_batch:'folder-group',ext:{deletedFolder:folder.id}}),
    task('expired',{deleted_at:cut,delete_batch:'expired'})];
  const list=trashRows(rows,[trashed],now);
  assert.deepEqual(list.map(item=>item.id).sort(),[folder.id,'parent','independent'].sort());
  assert.deepEqual(list.find(item=>item.id==='parent')?.family,['parent','child']);
  assert.deepEqual(list.find(item=>item.id===folder.id)?.family,['in-folder']);
});

function testStore(){
  return createTuStore({owner:'synthetic-daily',database:memoryDatabase({durable:true}),autoSync:false,now:()=>Date.parse(today+'T12:00:00Z'),
    open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1},
    storage:{getItem:()=>null,setItem(){},removeItem(){}},tabs:{}});
}
test('S3-O moving the unfolded rows is a single device undo and preserves the old date and folded task',async()=>{
  const store=await testStore();
  try{
    const ids=[newTaskId(),newTaskId(),newTaskId()];
    for(const [index,id] of ids.entries())await store.putTask(id,{title:'합성 '+index,sort_key:'A'+index,do_unit:'day',do_date:date([1,2,15][index])});
    const list=overdueList(store.getTasks(),today);
    await store.commitOps(list.items.flatMap(item=>overdueMoveOps(store.getTask(item.id)!,{do_unit:'day',do_date:today,do_time:null},today)));
    assert.deepEqual(ids.map(id=>store.getTask(id)?.do_date),[today,today,date(15)]);
    assert.equal(store.getDayRecords(ids[0])[0].late_days,1);
    await store.undo();
    assert.deepEqual(ids.map(id=>store.getTask(id)?.do_date),[date(1),date(2),date(15)]);
  }finally{store.close();}
});
test('removing an overdue schedule keeps its past deadline visible and undo restores its original day and time',async()=>{
  const store=await testStore();
  try{
    const id=newTaskId(),due=date(10);
    await store.putTask(id,{title:'기한 지난 일',sort_key:'A',do_unit:'day',do_date:date(8),do_time:'16:00',due_date:due});
    const item=overdueList(store.getTasks(),today).items[0];
    const target=nextOverdueWhen(item,today);
    assert.equal(target.do_unit,'none');
    await store.commitOps(overdueMoveOps(store.getTask(id)!,target,today));
    const moved=store.getTask(id)!;
    assert.deepEqual([moved.do_unit,moved.do_date,moved.do_time,moved.due_date],['none',null,null,due]);
    assert.equal(overdueList(store.getTasks(),today).items[0]?.deadlineLate,true);
    await store.undo();
    const restored=store.getTask(id)!;
    assert.deepEqual([restored.do_date,restored.do_time,restored.due_date],[date(8),'16:00:00',due]);
  }finally{store.close();}
});
test('S3-C restoring a deleted family brings its memo and progress back with the original date and no dangling folder',async()=>{
  const store=await testStore();
  try{
    const parent=newTaskId(),child=newTaskId(),f=newFolderId();
    await store.putFolder(f,'합성 폴더','A');
    await store.putTask(parent,{title:'상위 줄',memo:'남길 메모',sort_key:'A',folder_id:f,do_unit:'day',do_date:date(1)});
    await store.putTask(child,{title:'하위 줄',parent_id:parent,sort_key:'B',do_unit:'none',do_date:null});
    await store.setProgress(parent,40,date(1));await store.deleteTasks([parent]);
    assert.ok(store.getTask(child)?.deleted_at);
    await store.deleteFolder(f,false);
    await store.restoreTasks([parent]);
    assert.equal(store.getTask(parent)?.folder_id,null);assert.equal(store.getTask(parent)?.do_date,date(1));
    assert.equal(store.getTask(parent)?.memo,'남길 메모');assert.equal(store.getDayRecords(parent)[0].percent,40);
    assert.equal(store.getTask(child)?.parent_id,parent);assert.equal(store.getTask(child)?.deleted_at,null);
  }finally{store.close();}
});
