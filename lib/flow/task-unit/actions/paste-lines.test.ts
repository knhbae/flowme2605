// 붙여 넣기 규칙 (다음 묶음 A③·G④, 12/8): blank lines and the leading '-', '•', '1.', '[ ]' go; up to 10 lines go in at once,
// more are asked once; one paste holds 50 at most; 되돌리기 puts the tasks it made in 휴지통 as one batch (one deleteBatch).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { PASTE_ASK, PASTE_MAX, pasteAsks, pasteList, pasteMade, pasteUndoOps } from './paste-lines';

const row = (id: string, title: string, seq = 3): TuTask => ({
  id, parent_id: null, folder_id: 'f', title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'none', do_date: null, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq, created_at: '', updated_at: '', deleted_at: null,
});

test('pasteList: 빈 줄과 앞 기호를 걸러 줄마다 하나, 끝의 줄바꿈 하나는 빈 줄로 세지 않는다', () => {
  const list = pasteList('- 도시가스 신청\r\n\n• 인터넷 이전 예약\n1. 우편물 주소 바꾸기\n  [ ] 전입 신고\n- [x] 열쇠 받기\n   \n12) 짐 싸기\n')!;
  assert.deepEqual(list.items, ['도시가스 신청', '인터넷 이전 예약', '우편물 주소 바꾸기', '전입 신고', '열쇠 받기', '짐 싸기']);
  assert.equal(list.blank, 2);
  assert.equal(list.cut, 0);
  assert.equal(list.line, '도시가스 신청 인터넷 이전 예약 우편물 주소 바꾸기 전입 신고 열쇠 받기 짐 싸기');
  // Numbers that are part of the words stay.
  assert.deepEqual(pasteList('3시 회의\n12.5kg 쌀 사기\n2026. 12. 9 이사')!.items, ['3시 회의', '12.5kg 쌀 사기', '2026. 12. 9 이사']);
  assert.equal(pasteList('한 줄만'), null, 'one line: the paste stays as it was');
  assert.deepEqual(pasteList('하나\n\n')!.items, ['하나'], 'one line left after the blanks');
  assert.deepEqual(pasteList('\n  \n-\n')!.items, []);
});

test('pasteAsks: 10줄까지는 묻지 않고, 넘으면 한 번 묻는다; 50개가 넘으면 50개까지 넣고 나머지 수를 센다', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => '할 일 ' + (i + 1)).join('\n');
  assert.equal(PASTE_ASK, 10);
  assert.equal(PASTE_MAX, 50);
  assert.equal(pasteAsks(pasteList(lines(10))!), false);
  assert.equal(pasteAsks(pasteList(lines(11))!), true);
  const big = pasteList(lines(53))!;
  assert.equal(big.items.length, 50);
  assert.equal(big.cut, 3);
  assert.equal(big.items.at(-1), '할 일 50');
  assert.ok(big.line.endsWith('할 일 53'), '한 줄로 넣기 keeps every line');
});

test('pasteMade: 붙여 넣기가 만든 할 일과 바꾼 제목', () => {
  const put = (id: string, title: string): TuOp => ({ kind: 'task.put', id, opId: 'o-' + id, at: 1, row: { title, sort_key: id } as never });
  // An empty new line: the line's own task is one of those made.
  assert.deepEqual(pasteMade([put('a', 'x'), put('b', 'y')], 'a', ''), { made: ['a', 'b'], titled: null });
  // Text was there before (saved or not): the line keeps it, its title goes back on 되돌리기.
  assert.deepEqual(pasteMade([put('a', '메모: x'), put('b', 'y')], 'a', '메모: '), { made: ['b'], titled: { id: 'a', before: '메모: ', after: '메모: x' } });
  const set: TuOp = { kind: 'task.set', group: 'title', id: 'a', opId: 'o', at: 1, base: 2, value: { title: 'abx' } };
  assert.deepEqual(pasteMade([set, put('b', 'yc')], 'a', 'abc'), { made: ['b'], titled: { id: 'a', before: 'abc', after: 'abx' } });
});

test('pasteUndoOps: 만든 할 일을 한 deleteBatch로, 만들 때의 seq를 base로 지우고, 바꾼 제목은 그대로일 때만 되돌린다', () => {
  const rows = new Map([['a', row('a', 'abx', 4)], ['b', row('b', 'yc', 1)], ['c', row('c', 'z', 1)], ['gone', { ...row('gone', 'g'), deleted_at: 'x' }]]);
  const view = { row: (id: string) => rows.get(id), tasks: () => rows.values(), device: 'dev-pc' };
  const done = { made: ['b', 'c', 'gone', 'missing'].map(id => ({ id, seq: 0 })), titled: { id: 'a', before: 'abc', after: 'abx', seq: 3 } };
  const { ops, kept } = pasteUndoOps(view, done);
  assert.equal(kept, 0);
  assert.deepEqual(ops.map(op => op.kind + ':' + op.id), ['task.set:a', 'task.delete:b', 'task.delete:c']);
  const deletes = ops.filter((op): op is Extract<TuOp, { kind: 'task.delete' }> => op.kind === 'task.delete');
  assert.equal(new Set(deletes.map(op => op.deleteBatch)).size, 1, 'one batch: 휴지통 brings them back together');
  assert.deepEqual(deletes.map(op => op.base), [0, 0], 'the seq they went in with, not the one read now');
  const title = ops[0];
  assert.ok(title.kind === 'task.set' && title.group === 'title' && title.value.title === 'abc' && title.base === 3);
  // Edited since: its title stays (nothing typed after the paste is lost).
  rows.set('a', row('a', 'abx 더 씀', 5));
  assert.deepEqual(pasteUndoOps(view, { ...done, made: [{ id: 'b', seq: 0 }] }).ops.map(op => op.kind), ['task.delete']);
  assert.deepEqual(pasteUndoOps({ ...view, row: () => undefined }, { made: [{ id: 'b', seq: 0 }], titled: null }), { ops: [], kept: 0 });
});

test('pasteUndoOps (P1-7): 그 뒤 다른 기기가 바꾼 줄은(그 아래 하위 포함) 남기고 센다; 이 기기가 바꾼 것은 지운다', () => {
  const mark = (s: number, d: string) => ({ s, t: 1, d });
  const rows = new Map([
    ['blue', { ...row('blue', '파랑', 7), groups: { title: mark(2, 'dev-pc'), memo: mark(7, 'dev-phone') } }],
    ['red', { ...row('red', '빨강', 5), groups: { title: mark(5, 'dev-pc') } }],
    ['green', row('green', '초록', 2)], ['kid', { ...row('kid', '하위', 9), parent_id: 'green', groups: { title: mark(9, 'dev-phone') } }],
  ]);
  const view = { row: (id: string) => rows.get(id), tasks: () => rows.values(), device: 'dev-pc' };
  const { ops, kept } = pasteUndoOps(view, { made: ['blue', 'red', 'green'].map(id => ({ id, seq: 2 })), titled: null });
  assert.deepEqual(ops.map(op => op.id), ['red'], '파랑(다른 기기 메모)과 초록(다른 기기 하위)은 남는다');
  assert.equal(kept, 2);
});
