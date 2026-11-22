import test from 'node:test';
import assert from 'node:assert/strict';
import { newTaskId } from '../model/ids';
import { checkCommand } from '../actions/commands';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { addDays } from './dates';
import { canContinue, continueOps, followToday, QUICK_PERCENTS, rowStatus, shouldAskDone } from './task-detail';

const today = '2028-02-29';
function testStore() {
  return createTuStore({ owner: 'synthetic-task-detail', database: memoryDatabase({ durable: true }), autoSync: false, now: () => Date.parse(today + 'T12:00:00Z'),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} }, tabs: {} });
}

test('row status: one only — progress first, else the due date as text; none when done or nothing to show', () => {
  assert.deepEqual(rowStatus({ status: 'open', percent: 50, due_date: '2028-03-04' }), { kind: 'progress', percent: 50 });
  assert.deepEqual(rowStatus({ status: 'open', percent: 0, due_date: '2028-03-04' }), { kind: 'due', label: '마감 3/4' });
  assert.equal(rowStatus({ status: 'open', percent: 0, due_date: null }), null);
  assert.equal(rowStatus({ status: 'done', percent: 100, due_date: '2028-03-04' }), null);
  assert.equal(rowStatus({ status: 'skipped', percent: 30, due_date: null }), null);
});

test('100% asks once to finish (only an open task, only at 100); quick buttons 0~100 by 20', () => {
  assert.equal(shouldAskDone({ status: 'open' }, 100), true);
  assert.equal(shouldAskDone({ status: 'open' }, 80), false);
  assert.equal(shouldAskDone({ status: 'done' }, 100), false);
  assert.deepEqual([...QUICK_PERCENTS], [0, 20, 40, 60, 80, 100]);
});

test('오늘은 여기까지, 이어 하기: 1~99%, top-level, a day task on today or earlier', () => {
  const row = { id: 'a', seq: 3, status: 'open' as const, percent: 40, parent_id: null, do_unit: 'day' as const, do_date: today, sort_key: 'A' };
  assert.equal(canContinue(row, today), true);
  assert.equal(canContinue({ ...row, percent: 0 }, today), false);
  assert.equal(canContinue({ ...row, percent: 100 }, today), false);
  assert.equal(canContinue({ ...row, parent_id: 'p' }, today), false);
  assert.equal(canContinue({ ...row, do_date: addDays(today, 1) }, today), false, 'a future day has nothing to stop yet');
  assert.equal(canContinue({ ...row, do_unit: 'week' as const }, today), false);
  assert.equal(canContinue({ ...row, do_date: addDays(today, -2) }, today), true);
  const to = { do_unit: 'day' as const, do_date: addDays(today, 3), do_time: null };
  assert.deepEqual(continueOps(row, to, today, null).map(o => o.kind), ['record.put', 'task.move']);
  assert.deepEqual(continueOps(row, to, today, 40).map(o => o.kind), ['task.move'], 'the day already records 40%');
});

test('이어 하기 is one command: the old day keeps "40%까지" with where it went; one undo puts everything back', async () => {
  const store = await testStore();
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '이사 준비', sort_key: 'A', do_unit: 'day', do_date: today });
    await store.commitOps([{ kind: 'task.set', id, base: store.getTask(id)!.seq, opId: 'pct', at: Date.now(), group: 'done', value: { status: 'open', percent: 40, done_on: null } }]);
    const row = store.getTask(id)!;
    assert.equal(row.percent, 40);
    const to = { do_unit: 'day' as const, do_date: addDays(today, 3), do_time: null };
    const ops = checkCommand(continueOps(row, to, today, null));
    await store.commitOps(ops);
    const moved = store.getTask(id)!;
    assert.equal(moved.do_date, addDays(today, 3)); assert.equal(moved.percent, 40, 'continues from the same progress');
    const rec = store.getDayRecords(id).find(r => r.day === today && !r.deleted_at)!;
    assert.equal(rec.percent, 40); assert.equal(rec.moved_to, addDays(today, 3), 'the old day keeps where it went');
    await store.undo({ firstOpId: ops[0].opId });
    assert.equal(store.getTask(id)!.do_date, today);
    assert.ok(!store.getDayRecords(id).some(r => r.day === today && !r.deleted_at && r.moved_to), 'the trace is gone with the undo');
  } finally { store.close(); }
});

test('the month label follows today only when it was showing today', () => {
  assert.equal(followToday('2028-02-29', '2028-02-29', '2028-03-01'), '2028-03-01');
  assert.equal(followToday('2028-02-10', '2028-02-29', '2028-03-01'), '2028-02-10');
});

test('100%: 끝냄 = the day record at 100 (finishes, as before); 그대로 = open at 100 via the done group', async () => {
  const store = await testStore();
  try {
    const a = newTaskId(), b = newTaskId();
    await store.putTask(a, { title: '끝낼 일', sort_key: 'A', do_unit: 'day', do_date: today });
    await store.putTask(b, { title: '그대로 둘 일', sort_key: 'B', do_unit: 'day', do_date: today });
    assert.equal(shouldAskDone(store.getTask(a)!, 100), true, 'asked before anything is written');
    await store.commitOps([{ kind: 'record.put', id: a, base: store.getTask(a)!.seq, opId: 'rec-100', at: Date.now(), day: today, percent: 100 }]);
    assert.equal(store.getTask(a)!.status, 'done', '끝냄: the existing 100% record finishes the task');
    await store.commitOps([{ kind: 'task.set', group: 'done', id: b, base: store.getTask(b)!.seq, opId: 'keep-100', at: Date.now(), value: { status: 'open', percent: 100, done_on: null } }]);
    assert.deepEqual([store.getTask(b)!.status, store.getTask(b)!.percent], ['open', 100], '그대로: open at 100%');
  } finally { store.close(); }
});
