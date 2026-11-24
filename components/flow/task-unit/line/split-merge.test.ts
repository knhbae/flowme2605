import test from 'node:test';
import assert from 'node:assert/strict';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuPlace } from '../../../../lib/flow/task-unit/model/store-port';
import { backPlan, belowPlan, cleanInput, insertionKeys, mergePlan, splitPlan } from './split-merge';

const place: TuPlace = {do_unit: 'day', do_date: '2099-06-01', folder_id: 'group', parent_id: 'parent', sort_key: 'E'};
const source = {id: 'original', ...place, seq: 7, title: '세탁소 들르기', memo: '찾을 옷'} as TuTask;
test('가운데 엔터는 원래 번호에 앞 제목만 쓰고, 같은 묶음에 다음 줄을 넣는다', () => {
  const next = {...source, id:'neighbor', sort_key:'F'};
  const result = splitPlan(source.id, source, ['세탁소', ' 들르기'], place, [next], 'ab', 7);
  assert.equal(result.blank, null);
  const [first, second] = result.ops;
  assert.equal(first.kind, 'task.set');
  if (first.kind !== 'task.set' || first.group !== 'title' || second.kind !== 'task.put') assert.fail();
  assert.equal(first.id, source.id); assert.deepEqual(first.value, {title: '세탁소'});
  assert.equal(second.row.title, ' 들르기'); assert.equal(second.row.parent_id, place.parent_id);
  assert.deepEqual([second.row.folder_id,second.row.do_unit,second.row.do_date,second.row.do_time],[null,'none',null,null]);
  assert.equal(source.folder_id,place.folder_id);assert.equal(source.do_date,place.do_date);
  assert.ok(place.sort_key < second.row.sort_key && second.row.sort_key < next.sort_key);
  assert.equal(second.id, result.focusId);
});
test('끝 엔터는 빈 할 일을 저장하지 않고 포커스할 번호를 마련한다', () => {
  const result = splitPlan(source.id, source, [source.title, ''], place, [], 'ab', 7);
  assert.deepEqual(result.ops, []); assert.equal(result.blank?.after, source.id); assert.equal(result.blank?.id, result.focusId);
  assert.deepEqual([result.blank?.place.parent_id,result.blank?.place.do_unit,result.blank?.place.do_date,
    result.blank?.place.do_time,result.blank?.place.folder_id],['parent','none',null,null,null]);
});
test('30줄과 1,001줄 붙여넣기를 한 번의 저장소 호출에 넣을 순서대로 만든다', () => {
  for (const count of [30, 1001]) {
    const titles = Array.from({length:count}, (_, i) => '합성 할 일 ' + i);
    const result = splitPlan('draft', undefined, titles, place, [], 'ab', 0);
    assert.equal(result.ops.length, count);
    assert.deepEqual(result.ops.map(op => op.kind === 'task.put' && op.row.title), titles);
    assert.ok(result.ops.every(op=>op.kind==='task.put' && op.row.parent_id===place.parent_id && op.row.do_unit==='none' &&
      op.row.do_date===null && op.row.folder_id===null && op.row.do_time===null));
    const keys = result.ops.map(op => op.kind === 'task.put' ? op.row.sort_key : '');
    assert.ok(keys.every((key, i) => i === 0 || keys[i - 1] < key));
  }
});
test('같은 순서 키인 이웃은 새 줄 뒤에 다시 놓는다', () => {
  const {keys, reorder} = insertionKeys(1, 'E', [source, {...source, sort_key:'F'}], 'cd');
  assert.equal(reorder.length, 1); const op = reorder[0];
  if (op.kind !== 'task.set' || op.group !== 'order') assert.fail();
  assert.ok('E' < keys[0] && keys[0] < op.value.sort_key && op.value.sort_key < 'F');
});
test('합치기는 두 작업을 함께 넣고, 메모·기록·하위 항목 보호 시 커서만 이동한다', () => {
  // A plain lower line (open, 0%, no memo/due/time/own values, never moved); a memo alone now keeps it (merge guard).
  const below = {...source, id:'below', title:'빵 사기', memo:null, status:'open', percent:0, postpone_count:0, first_date:null, due_date:null, do_time:null, own_values:null} as TuTask;
  const above = {...source, title:'우유 사기'};
  const result = mergePlan(above, below, below.title, false);
  assert.equal(result.join, above.title.length);
  assert.deepEqual(result.ops.map(op => op.kind), ['task.set', 'task.delete']);
  assert.deepEqual(mergePlan(above, below, below.title, true), {ops:[], join:above.title.length});
  assert.deepEqual(mergePlan(above, {...below, memo:'찾을 옷'}, below.title, false), {ops:[], join:above.title.length});
});
test('Codex r5: Backspace under a 2,000-character title keeps a line not saved yet and its text; only the caret moves', () => {
  const full = {...source, title:'가'.repeat(2000)}, typed = '아래 줄에 쓴 스물네 글자 정도의 할 일 제목';
  const refused = backPlan(full, undefined, typed, false);
  assert.deepEqual([refused.ops, refused.discard, refused.join], [[], false, 2000], 'not merged, not dropped (24 characters were lost)');
  const fits = backPlan({...source, title:'가'.repeat(1976)}, undefined, '나'.repeat(24), false);
  assert.deepEqual([fits.ops.map(op => op.kind), fits.discard], [['task.set'], true], 'fits: the text joins the title above and the line goes');
  assert.equal(backPlan(full, undefined, '', false).discard, true, 'an empty line not saved yet still goes');
  const saved = {...source, id:'below', title:'빵', memo:null, status:'open', percent:0, postpone_count:0, first_date:null, due_date:null, do_time:null, own_values:null} as TuTask;
  assert.deepEqual([backPlan(full, saved, '빵', false).discard, backPlan(full, saved, '빵', false).ops], [false, []], 'a saved line over the limit stays too');
  assert.deepEqual(backPlan({...source, title:'우유'}, saved, '빵', false).ops.map(op => op.kind), ['task.set', 'task.delete']);
});
test('클립보드 제어 글자는 제거하고 줄바꿈과 한글 자모를 보존한다', () => {
  assert.equal(cleanInput('엄\u0000마\r\nㄱ\u001f'), '엄마\nㄱ');
});

test('아래에 할 일 추가: 원래 할 일(제목이 빈 것 포함)에는 아무것도 쓰지 않고, 같은 날·폴더·부모 바로 아래 새 줄을 마련한다', () => {
  for (const title of ['세탁소 들르기', '']) {
    const row = {...source, title, parent_id: null, folder_id: 'group', do_unit: 'day', do_date: '2099-06-01', do_time: '09:00', sort_key: 'E'} as TuTask;
    const next = {...row, id: 'neighbor', sort_key: 'F'};
    const plan = belowPlan(row, [next], 'ab', '2099-06-01');
    assert.ok(plan.ops.every(op => op.id !== row.id), 'the source is never written');
    assert.ok(!plan.ops.some(op => op.kind === 'task.delete'));
    assert.deepEqual([plan.draft.after, plan.draft.place.parent_id, plan.draft.place.folder_id, plan.draft.place.do_unit, plan.draft.place.do_date],
      [row.id, null, 'group', 'day', '2099-06-01']);
    assert.notEqual(plan.draft.id, row.id);
    assert.ok(row.sort_key < plan.draft.place.sort_key! && plan.draft.place.sort_key! < next.sort_key, 'right under it');
  }
  // No room: only the neighbour is renumbered, never the source.
  const tight = {...source, title: '', sort_key: 'E', parent_id: null} as TuTask;
  const same = {...tight, id: 'same-key', sort_key: 'E', seq: 3};
  const plan = belowPlan(tight, [same], 'ab', null);
  assert.ok(plan.ops.length >= 1 && plan.ops.every(op => op.id === 'same-key' && op.kind === 'task.set'));
  // A subtask's line stays under the same parent.
  assert.equal(belowPlan({...source, parent_id: 'parent'} as TuTask, [], 'ab').draft.place.parent_id, 'parent');
});

test('아래에 할 일 추가: 마감 목록의 줄 아래에서는 같은 마감일을 이어받는다', () => {
  const row = {...source, title: '마감 보고', parent_id: null, folder_id: null, do_unit: 'none', do_date: null, do_time: null, due_date: '2099-06-04', sort_key: 'E'} as TuTask;
  const plan = belowPlan(row, [], 'ab', null, true);
  assert.deepEqual([plan.draft.place.do_unit, plan.draft.place.do_date, plan.draft.place.due_date], ['none', null, '2099-06-04']);
  assert.equal(belowPlan(row, [], 'ab', null).draft.place.due_date, undefined, 'elsewhere no due date is copied');
  assert.ok(plan.ops.every(op => op.id !== row.id));
});
