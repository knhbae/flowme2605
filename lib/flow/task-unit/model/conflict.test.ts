import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from './conflict';
import { newOpId, newTaskId } from './ids';
import type { TuMoveOp, TuPutOp, TuSetOp } from './ops';

const now = Date.UTC(2026,10,18,12);
const put: TuPutOp = {opId:newOpId(),kind:'task.put',id:newTaskId(),at:now,
  row:{title:'합성 원문',do_unit:'day',do_date:'2026-11-15',do_time:'09:30:00',sort_key:'B'}};
const row = decide(null,put,'a',now,null).row!;
const title = (v: string): TuSetOp => ({opId:newOpId(),kind:'task.set',id:row.id,at:now,base:0,group:'title',value:{title:v}});

test('a losing device edits its pending value; kept-device edits remain resolvable',() => {
  const c = decide(row,title('다른 글'),'b',now,null).conflict!;
  const updated = decide(row,{...title('다시 수정'),base:9},'b',now,c).conflict!;
  assert.equal(updated.id,c.id); assert.deepEqual(updated.other,[{d:'b',t:now,v:{title:'다시 수정'}}]);
  const kept = decide(row,title('남긴 글'),'a',now,updated);
  assert.equal(kept.result,'applied'); assert.deepEqual(kept.conflict!.kept,{title:'남긴 글'});
  const resolved = decide(kept.row,{opId:newOpId(),kind:'conflict.resolve',id:c.id,at:now,choose:'other'},'a',now,kept.conflict);
  assert.equal(resolved.row!.title,'다시 수정');
  assert.equal(resolved.conflict!.resolution,'other');
  assert.equal(row.title,put.row.title);
});
test('move compares SQL time spellings, tracks previous day and undoes atomically',() => {
  const op: TuMoveOp = {opId:newOpId(),kind:'task.move',id:row.id,at:now,today:'2026-11-18',base:row.seq,
    to:{do_unit:'day',do_date:row.do_date,do_time:'09:30'},sort_key:row.sort_key};
  assert.equal(decide(row,op,'a',now,null).result,'noop');
  const canonicalPut=decide(null,{...put,row:{...put.row,do_time:'12:20'}},'a',now,null).row!;
  assert.equal(canonicalPut.do_time,'12:20:00');
  const precise=decide(row,{...op,to:{...op.to,do_time:'09:31:00.250000'}},'a',now,null);
  assert.equal(precise.row?.do_time,'09:31:00.25');
  const moved = decide(row,{...op,to:{...op.to,do_date:'2026-11-18'}},'a',now,null);
  assert.equal(moved.record!.late_days,3); assert.equal(moved.row!.postpone_count,1);
  const undone = decide(moved.row,{...op,base:moved.row!.seq,undoOf:op.opId},'a',now,null,{
    getMove:()=>({id:row.id,result:'applied',effect:moved.effect!}),getRecord:()=>moved.record});
  assert.equal(undone.undoneOpId,op.opId); assert.equal(undone.row!.do_date,row.do_date);
  assert.equal(undone.row!.postpone_count,0); assert.ok(undone.record!.deleted_at);
});
test('editing live child revives deleted ancestor and relational rejection has no side effects',() => {
  const parent = {...row,id:newTaskId(),deleted_at:new Date(now).toISOString(),delete_batch:'del'};
  const child = {...row,parent_id:parent.id};
  const result = decide(child,title('수정'),'a',now,null,{getTask:id=>id===parent.id?parent:undefined});
  assert.equal(result.result,'revived'); assert.equal(result.ancestors![0].deleted_at,null);
  assert.equal(result.row!.title,'수정'); assert.ok(parent.deleted_at);
  const bad = decide(child,{...title(''),group:'parent',value:{parent_id:child.id,sort_key:'Z'}},'a',now,null);
  assert.deepEqual(bad,{result:'rejected',reason:'parent-cycle'});
});
test('a same-place move that revives a task or an ancestor can be undone without undoing revival', () => {
  for (const deleteTask of [true, false]) {
    const deleted = new Date(now).toISOString();
    const parent = {...row, id:newTaskId(), deleted_at:deleted, delete_batch:'removed'};
    const task = {...row, parent_id:parent.id, deleted_at:deleteTask ? deleted : null,
      delete_batch:deleteTask ? 'removed' : null, postpone_count:3, first_date:'2026-10-12'};
    const to = {do_unit:task.do_unit, do_date:task.do_date, do_time:task.do_time};
    const move: TuMoveOp = {kind:'task.move',id:task.id,opId:newOpId(),at:now,base:task.seq,
      today:'2026-11-18',to,sort_key:task.sort_key};
    const moved = decide(task,move,'a',now,null,{getTask:()=>parent});
    assert.equal(moved.result,'revived');
    assert.deepEqual(moved.effect,{prev:{...to,sort_key:task.sort_key,first_date:task.first_date},postponed:false,record_prev:null});
    assert.equal(moved.record,undefined);
    const live = moved.row ?? task, liveParent=moved.ancestors![0];
    assert.equal(live.deleted_at,null); assert.equal(liveParent.deleted_at,null);
    const undo = decide(live,{...move,opId:newOpId(),undoOf:move.opId,base:live.seq},'a',now,null,{
      getTask:()=>liveParent, getMove:()=>({id:task.id,result:moved.result,effect:moved.effect!})});
    assert.equal(undo.result,'applied'); assert.equal(undo.undoneOpId,move.opId);
    assert.equal(undo.row?.do_date,task.do_date); assert.equal(undo.row?.do_unit,task.do_unit);
    assert.equal(undo.row?.do_time,task.do_time); assert.equal(undo.row?.first_date,task.first_date);
    assert.equal(undo.row?.sort_key,task.sort_key); assert.equal(undo.row?.postpone_count,3);
    assert.equal(undo.row?.deleted_at,null); assert.equal(undo.row?.delete_batch,null);
    assert.equal(undo.record,undefined); assert.equal(undo.ancestors,undefined);
  }
});
