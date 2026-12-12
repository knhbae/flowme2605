import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TuTask, TuFolder } from '../../../../lib/flow/task-unit/model/types';
import { belowPlan } from '../line/split-merge';
import { planDrop, moveIndent, type DropPosition } from './plus-position';

const day = '2026-12-12', tomorrow = '2026-12-13';
const row = (id:string, extra:Partial<TuTask> = {}) => ({
  id, title:id, sort_key:id, do_date:day, do_unit:'day', folder_id:null, parent_id:null,
  status:'open', deleted_at:null, do_time:null, due_date:null, seq:1, ...extra,
} as TuTask);
function fixture(rows: TuTask[]) {
  return {
    getTasks: () => rows, getTask: (id:string) => rows.find(r => r.id === id),
    getFolders: () => [{id:'f', deleted_at:null} as TuFolder], deviceId:'device-AB', readOnly:false,
  };
}
const pos: DropPosition = {day, folderId:null, parentId:null, at:'first'};
test('날짜 머리는 해당 날짜의 처음, 행 사이는 ⋯ 아래에 추가와 같은 위치', () => {
  const a = row('A'), b = row('B'), c = row('C',{do_date:tomorrow});
  const store = fixture([b,c,row('Az',{folder_id:'f'}),a]);
  const first = planDrop(store,{...pos,day:tomorrow})!.draft.place;
  assert.equal(first.do_date,tomorrow);
  assert.equal(first.folder_id,null);
  assert.ok(first.sort_key < 'C');
  const plan = planDrop(store,{...pos,at:'after',rowId:'A'})!;
  assert.deepEqual(plan.draft.place, belowPlan(a,[b],'AB',day).draft.place);
  assert.deepEqual(plan.draft.place,planDrop(store,{...pos,at:'before',rowId:'B'})!.draft.place);
  assert.ok(plan.draft.place.sort_key > 'A' && plan.draft.place.sort_key < 'B');
  assert.deepEqual(plan.ops,[]);
});
test('폴더 안의 첫 줄, 한 단계 하위와 그 형제는 각자 자기 목록의 순서만 사용', () => {
  const parent = row('A',{folder_id:'f'}), child = row('X',{parent_id:'A',do_date:null,do_unit:'none'});
  const store = fixture([row('B'),parent,child]);
  const folder = {...pos,folderId:'f'};
  const first = planDrop(store,folder)!.draft.place;
  assert.equal(first.folder_id,'f');
  assert.equal(first.do_date,day);
  assert.ok(first.sort_key < 'A');
  const under = {...folder,parentId:'A'};
  const last = planDrop(store,{...under,at:'last'})!.draft.place;
  assert.deepEqual(last,belowPlan(child,[],'AB',day).draft.place);
  assert.equal(last.parent_id,'A');
  assert.equal(last.folder_id,null); // inherited from A
  assert.equal(last.do_date,null);
  assert.ok(last.sort_key > 'X');
  assert.ok(planDrop(store,{...under,at:'before',rowId:'X'})!.draft.place.sort_key < 'X');
  assert.equal(planDrop(store,{...pos,parentId:'X'}),null);
});
test('저장 전 이동·삭제·읽기 전용 전환 시 다른 자리로 대체하지 않는다', () => {
  const store = fixture([row('moved',{do_date:tomorrow}),row('gone',{deleted_at:day}),row('filed',{folder_id:'f'})]);
  for (const rowId of ['moved','gone','filed','missing']) {
    assert.equal(planDrop(store,{...pos,at:'after',rowId}),null);
    assert.equal(planDrop(store,{...pos,parentId:rowId}),null);
  }
  assert.equal(planDrop(store,{...pos,folderId:'gone'}),null);
  assert.equal(planDrop({...store,readOnly:true},pos),null);
});
test('마감일로 오늘에 보이는 행 아래에는 마감 없는 오늘 할 일이 생긴다', () => {
  const due = row('D',{do_unit:'none',do_date:null,due_date:day});
  const store = fixture([due]);
  const plan = planDrop(store,{...pos,at:'after',rowId:'D'})!;
  assert.deepEqual(plan.draft.place,belowPlan(due,[],'AB',day).draft.place);
  assert.equal(plan.draft.place.do_date,day);
  assert.equal(plan.draft.place.due_date,undefined);
  assert.equal(planDrop(store,{...pos,day:tomorrow,at:'after',rowId:'D'}),null);
});
test('같은 정렬 키 사이에 넣을 때 다른 행의 상대 순서를 유지한다', () => {
  const store = fixture([row('A'), row('B',{sort_key:'A'}), row('C')]);
  const plan = planDrop(store,{...pos,at:'after',rowId:'A'})!;
  assert.deepEqual(plan.ops.map(o => o.id), ['B']);
  const op = plan.ops[0];
  assert.ok(op.kind === 'task.set' && op.group === 'order');
  assert.ok('A' < plan.draft.place.sort_key && plan.draft.place.sort_key < op.value.sort_key && op.value.sort_key < 'C');
});
test('한 행에서 100ms 지난 뒤 오른쪽 24px, 최고점에서 왼쪽 24px, 다른 행은 새로 시작', () => {
  const start = moveIndent(null,'a',100,0);
  assert.equal(moveIndent(start,'a',124,99)?.peak,null);
  assert.equal(moveIndent(start,'a',123,100)?.peak,null);
  const early = moveIndent(start,'a',140,80);
  assert.equal(moveIndent(early,'a',140,180)?.peak,null);
  const child = moveIndent(start,'a',124,100);
  assert.equal(child?.peak,124);
  const right = moveIndent(child,'a',156,110);
  assert.equal(moveIndent(right,'a',133,120)?.peak,156);
  assert.equal(moveIndent(right,'a',132,120)?.peak,null);
  assert.equal(moveIndent(child,'b',160,200)?.peak,null);
  assert.equal(moveIndent(child,null,200,300),null);
});
