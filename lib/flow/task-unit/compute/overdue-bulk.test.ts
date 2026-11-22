import test from 'node:test';
import assert from 'node:assert/strict';
import { newTaskId } from '../model/ids';
import { checkCommand } from '../actions/commands';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { addDays } from './dates';
import { overdueList, overdueMoveOps } from './overdue';
import { BULK_TODAY_LIMIT, bulkMessage, bulkOps, bulkWhen, groupOverdue, needsSkipConfirm, overdueGroupKey, showAllToToday, uniqueItems } from './overdue-bulk';

const today = '2028-02-29';
const ago = (n: number) => addDays(today, -n);
function testStore() {
  return createTuStore({ owner: 'synthetic-overdue-bulk', database: memoryDatabase({ durable: true }), autoSync: false, now: () => Date.parse(today + 'T12:00:00Z'),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} }, tabs: {} });
}

test('밀린 일 groups: 어제 = 1 day, 이번 주 = 2~7 days, 그 전 = 8 days or more; empty groups are left out', () => {
  assert.deepEqual([1, 2, 7, 8, 30].map(age => overdueGroupKey({ age })), ['yesterday', 'week', 'week', 'older', 'older']);
  const items = [{ id: 'a', age: 1 }, { id: 'b', age: 8 }, { id: 'c', age: 2 }, { id: 'd', age: 7 }];
  assert.deepEqual(groupOverdue(items).map(g => [g.label, g.items.map(i => i.id)]), [['어제', ['a']], ['이번 주', ['c', 'd']], ['그 전', ['b']]]);
  assert.deepEqual(groupOverdue([{ id: 'x', age: 3 }]).map(g => g.key), ['week'], 'only non-empty groups');
});

test('more than 10 in a group hides 모두 오늘로 until it is opened; 안 하기 asks from 10 on', () => {
  assert.equal(BULK_TODAY_LIMIT, 10);
  assert.equal(showAllToToday(10, false), true);
  assert.equal(showAllToToday(11, false), false);
  assert.equal(showAllToToday(11, true), true);
  assert.equal(needsSkipConfirm(9), false);
  assert.equal(needsSkipConfirm(10), true);
  assert.deepEqual(bulkWhen('today', today), { do_unit: 'day', do_date: today, do_time: null });
  assert.deepEqual(bulkWhen('tomorrow', today), { do_unit: 'day', do_date: '2028-03-01', do_time: null });
  assert.deepEqual(bulkWhen('undated', today), { do_unit: 'none', do_date: null, do_time: null });
  assert.equal(bulkMessage('today', 3, '어제'), '어제 3개를 오늘로 옮겼습니다.');
  assert.equal(bulkMessage('skip', 12), '12개를 안 하기로 했습니다.');
});

test('a repeat counts once; tasks and repeats with the same id stay apart', () => {
  const items = [{ id: 'r', kind: 'repeat' as const }, { id: 'r', kind: 'repeat' as const }, { id: 'r', kind: 'task' as const }, { id: 't', kind: 'task' as const }];
  assert.deepEqual(uniqueItems(items).map(i => i.kind + i.id), ['repeatr', 'taskr', 'taskt']);
  assert.equal(bulkOps(items, () => []).length, 0);
});

test('a bulk move is one command: one undo restores every item', async () => {
  const store = await testStore();
  try {
    const ages = [1, 1, 2, 3, 5, 7, 8, 9, 12, 15, 20, 30];
    const ids = ages.map(() => newTaskId());
    for (const [i, id] of ids.entries()) await store.putTask(id, { title: '합성 ' + i, sort_key: 'A' + String(i).padStart(2, '0'), do_unit: 'day', do_date: ago(ages[i]) });
    const list = overdueList(store.getTasks(), today);
    const all = [...list.items, ...list.older];
    assert.equal(all.length, 12);
    const older = groupOverdue(all).find(g => g.key === 'older')!;
    assert.equal(older.items.length, 6, '8, 9, 12, 15, 20, 30 days');
    const ops = checkCommand(bulkOps(all, item => overdueMoveOps(store.getTask(item.id)!, bulkWhen('today', today), today)));
    const target = { firstOpId: ops[0].opId };
    await store.commitOps(ops);
    assert.ok(ids.every(id => store.getTask(id)?.do_date === today), 'all moved to today');
    assert.equal(store.canUndoCommand(target), true);
    await store.undo(target);
    assert.deepEqual(ids.map(id => store.getTask(id)?.do_date), ages.map(ago), 'every item is back on its own day');
  } finally { store.close(); }
});

test('a bulk 안 하기 is one command: one undo reopens every item', async () => {
  const store = await testStore();
  try {
    const ids = [newTaskId(), newTaskId(), newTaskId()];
    for (const [i, id] of ids.entries()) await store.putTask(id, { title: '안 할 일 ' + i, sort_key: 'B' + i, do_unit: 'day', do_date: ago(2 + i) });
    const all = overdueList(store.getTasks(), today).items;
    const ops = checkCommand(bulkOps(all, item => { const row = store.getTask(item.id)!;
      return [{ id: row.id, opId: 'skip-' + row.id, at: Date.now(), kind: 'task.set' as const, group: 'done' as const, base: row.seq, value: { status: 'skipped' as const, percent: 0, done_on: null } }]; }));
    await store.commitOps(ops);
    assert.ok(ids.every(id => store.getTask(id)?.status === 'skipped'));
    await store.undo({ firstOpId: ops[0].opId });
    assert.ok(ids.every(id => store.getTask(id)?.status === 'open'), 'all open again');
  } finally { store.close(); }
});
