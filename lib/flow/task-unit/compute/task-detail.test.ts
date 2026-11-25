import test from 'node:test';
import assert from 'node:assert/strict';
import { newTaskId } from '../model/ids';
import { checkCommand } from '../actions/commands';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { addDays } from './dates';
import { canContinue, continueNote, followToday, QUICK_PERCENTS, rowStatus, shouldAskDone } from './task-detail';
import { amountAsOf, continueDay, continueDays, continueOps, traceNote } from './continue-day';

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

test('다른 날 이어 하기 (정리 v1): only a task with a record; side text "40%까지" or "120/300쪽까지"; days 내일 · 모레 · 다음 주 월', () => {
  const row = { id: 'a', seq: 3, status: 'open' as const, percent: 0, parent_id: null, do_unit: 'day' as const, do_date: today, sort_key: 'A', own_values: null };
  assert.equal(continueNote(row, [], today), null, 'a check-only task changes its date the usual way');
  assert.equal(continueNote({ ...row, percent: 40 }, [], today), '40%까지');
  const book = { ...row, own_values: { goal: { target: 300, unit: '쪽' } } };
  const recs = [{ day: addDays(today, -2), amount: 80, deleted_at: null }, { day: addDays(today, -1), amount: 120, deleted_at: null }, { day: addDays(today, 1), amount: 999, deleted_at: null }];
  assert.equal(amountAsOf(recs, today), 120, 'the latest day up to today');
  assert.equal(amountAsOf(recs, addDays(today, -2)), 80);
  assert.equal(continueNote(book, recs, today), '120/300쪽까지');
  assert.equal(continueNote(book, [], today), null, 'a goal task with nothing recorded yet');
  assert.equal(continueNote({ ...book, own_values: { goal: { target: 1.5, unit: '시간' } } }, [{ day: today, amount: 0.75, deleted_at: null }], today), '0.75/1.5시간까지');
  assert.equal(canContinue({ ...book, parent_id: 'p' }, today, recs), false);
  // A goal task's numbers are already in its day records: only the move goes (the earlier days stay as they are).
  const to = { do_unit: 'day' as const, do_date: addDays(today, 1), do_time: null };
  assert.deepEqual(continueOps(book, to, today, null).map(o => o.kind), ['task.move']);
  assert.deepEqual(continueDays(today).map(d => [d.label, continueDay(d.when.do_date!)]), [['내일', '3/1(수)'], ['모레', '3/2(목)'], ['다음 주 월', '3/6(월)']]);
  // The trace: the number as of the day it stopped.
  assert.equal(traceNote({ day: addDays(today, -2), percent: null }, recs, book), '80/300쪽까지');
  assert.equal(traceNote({ day: today, percent: 40 }, [], row), '40%까지');
  assert.equal(traceNote({ day: today, percent: null }, [], row), null);
});

test('이어 하기 of a goal task on the store: the stop day keeps its number and where it went, the new day carries on from it', async () => {
  const store = await testStore();
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '책 읽기', sort_key: 'A', do_unit: 'day', do_date: today });
    await store.commitOps([{ kind: 'task.set', id, base: store.getTask(id)!.seq, opId: 'goal', at: Date.now(), group: 'extra', value: { own_values: { goal: { target: 300, unit: '쪽' } } } }]);
    await store.commitOps([{ kind: 'record.put', id, base: store.getTask(id)!.seq, opId: 'rec', at: Date.now(), day: today, percent: 40, amount: 120 }]);
    const row = store.getTask(id)!, records = store.getDayRecords(id);
    assert.equal(continueNote(row, records, today), '120/300쪽까지');
    const to = { do_unit: 'day' as const, do_date: addDays(today, 1), do_time: null };
    await store.commitOps(checkCommand(continueOps(row, to, today, null)));
    const rec = store.getDayRecords(id).find(r => r.day === today && !r.deleted_at)!;
    assert.deepEqual([rec.amount, rec.moved_to], [120, addDays(today, 1)], 'the stop day keeps 120 and where it went');
    assert.equal(store.getTask(id)!.do_date, addDays(today, 1));
    assert.equal(amountAsOf(store.getDayRecords(id), addDays(today, 1)), 120, 'the new day carries on from 120');
    assert.equal(traceNote(rec, store.getDayRecords(id), store.getTask(id)), '120/300쪽까지');
  } finally { store.close(); }
});
