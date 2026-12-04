import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../model/conflict';
import { newFolderId, newTaskId } from '../model/ids';
import type { TuTask } from '../model/types';
import { buildTaskBlocks } from './today-window';
import { calendarIndex, folderSummary, getBlock, monthGrid, periodStart, rootCount, shiftMonth, todayPeriodLabel } from './workspace';

test('today headings name the current and next periods while distant week buttons show their Monday',()=>{
  const now='2026-11-19';
  assert.equal(todayPeriodLabel('week','2026-11-16',now),'이번 주 안에');
  assert.equal(todayPeriodLabel('week','2026-11-23',now),'다음 주 안에');
  assert.equal(todayPeriodLabel('week','2026-12-01',now,true),'11/30 주');
  assert.equal(todayPeriodLabel('week','2026-12-01',now),'11월 30일 ~ 12월 6일 안에');
  assert.equal(todayPeriodLabel('month','2026-11-01',now),'이번 달 안에');
  assert.equal(todayPeriodLabel('month','2027-01-01','2026-12-31'),'다음 달 안에');
  assert.equal(todayPeriodLabel('year','2026-01-01',now),'올해 안에');
  assert.equal(todayPeriodLabel('year','2027-01-01',now),'내년 안에');
});

const today='2028-02-29';
const folder=decide(null,{kind:'folder.put',id:newFolderId(),opId:'folder',at:0,row:{title:'합성 폴더',sort_key:'A'}},'fixture',0,null).folder!;
const base=decide(null,{kind:'task.put',id:newTaskId(),opId:'task',at:0,row:{title:'합성 할 일',do_date:today,do_unit:'day',sort_key:'M'}},'fixture',0,null).row!;
function row(id:string,changes:Partial<TuTask>={}):TuTask {return {...base,id,...changes};}

test('S2-U1 month navigation respects leap days and weeks that start in the previous year',()=>{
  assert.equal(periodStart('week','2027-01-01'),'2026-12-28');
  assert.equal(periodStart('month',today),'2028-02-01');assert.equal(periodStart('year',today),'2028-01-01');
  assert.equal(shiftMonth('2028-01-31',1),today);assert.equal(shiftMonth('2027-01-31',1),'2027-02-28');
  assert.equal(shiftMonth('2028-01-31',-1),'2027-12-31');
  const grid=monthGrid(today);assert.equal(grid[0],'2028-01-31');assert.equal(grid.at(-1),'2028-03-05');
  assert.equal(grid.filter(day=>day.startsWith('2028-02')).length,29);
});
test('S2-U1 equal calendar dates in separate day, week, month and year groups retain IDs and nested order',()=>{
  const date='2029-01-01';
  const rows=['day','week','month','year'].map(unit=>row(unit,{do_date:date,do_unit:unit as TuTask['do_unit'],folder_id:folder.id}));
  rows.push(row('child',{parent_id:'week',do_date:null,do_unit:'none'}),row('orphan',{parent_id:'gone',do_date:null,do_unit:'none'}));
  const blocks=buildTaskBlocks(rows,[folder]);
  for(const unit of ['day','week','month','year'] as const) {
    const group=getBlock(blocks,unit,date,folder.id);
    assert.equal(rootCount(group),1);assert.equal(group.unfiled[0].task.id,unit);
    assert.deepEqual(group.unfiled.slice(1).map(line=>line.task.id),unit==='week'?['child']:[]);
  }
  assert.equal(rootCount(getBlock(blocks,'none',null)),0);
});
test('S2-U1 today-only deadline is editable on today and keeps its original undated folder group',()=>{
  const due=row('limit',{do_unit:'none',do_date:null,due_date:today,folder_id:folder.id});
  const noDate=row('none',{do_unit:'none',do_date:null});
  const rows=[due,noDate];
  const todayBlocks=buildTaskBlocks(rows,[folder],today),native=buildTaskBlocks(rows,[folder]);
  assert.equal(getBlock(todayBlocks,'day',today,folder.id).unfiled[0].task,due);
  assert.equal(rootCount(getBlock(todayBlocks,'none',null)),1);
  assert.equal(getBlock(native,'none',null,folder.id).unfiled[0].task,due);
  assert.equal(due.do_date,null);
});
test('S2-U1 calendar counts roots and own-dated subtasks (excluding undated subs), filters folders and retains deadline marks',()=>{
  const rows=Array.from({length:5},(_,i)=>row(String(i),{folder_id:i===0?folder.id:null}));
  rows.push(row('sub',{parent_id:'0'}),row('sub-none',{parent_id:'0',do_unit:'none',do_date:null}),row('gone',{deleted_at:'2028-02-29T00:00:00Z'}),row('period',{do_unit:'week',do_date:'2028-02-28',due_date:today}));
  const all=calendarIndex(rows,today,null), own=calendarIndex(rows,today,folder.id);
  assert.equal(all.days.get(today)?.length,6);assert.ok(all.due.has(today));assert.equal(own.days.get(today)?.length,2);assert.ok(!own.due.has(today));
});
test('S2-U1 folder cards preserve an empty folder and distinguish completion, skipped tasks and an overdue deadline',()=>{
  assert.equal(folderSummary(folder,[],today).finished,false);
  const done=row('done',{folder_id:folder.id,status:'done',percent:100,done_on:'2028-02-28'});
  const skip=row('skip',{folder_id:folder.id,status:'skipped'});
  const late=row('late',{folder_id:folder.id,do_date:'2028-03-02',due_date:'2028-02-28'});
  const summary=folderSummary(folder,[done,skip,late,row('child',{parent_id:'late',folder_id:folder.id})],today);
  assert.equal(summary.rows.length,3);assert.equal(summary.done,1);assert.equal(summary.late,1);assert.equal(summary.open[0],late);
  const closed=folderSummary(folder,[done,skip],today);assert.ok(closed.finished);assert.equal(closed.ended,'2028-02-28');
});
