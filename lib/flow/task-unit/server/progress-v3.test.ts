/**
 * 기록 종류 v3 on the memory backend (the server rules the SQL mirrors, 20261124140000): numbers, +1 from two devices, a
 * resent op, timers stopped twice, goals met / 여기까지 / 완료 풀기, percent for the older screens, a one-off task carrying
 * its number, undo, occurrences, and goals going with a Flow while numbers stay behind.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId, newCmdId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { nextGoal } from '../model/task-extra';
import { folderDraft } from '../flow/tasks';
import { isBackupDocument } from './backup-format';
import { TuMemoryBackend } from './memory-backend';
import { memoryBackupV2 } from './backup-memory';
import { MemoryMigration } from './migration-memory';

const owner = '00000000-0000-4000-8000-000000000001', T0 = Date.UTC(2026, 10, 24, 3), day = '2026-11-24';
function fixture() {
  let now = T0;
  const db = new TuMemoryBackend([owner], () => now);
  const apply = (op: TuOp, device = 'device-a') => {
    const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: db.flowSnapshot(owner).cursor, batchId: newBatchId(), deviceId: device, commands: [{ cmdId: newCmdId(), ops: [op] }] } });
    assert.ok(reply.ok && reply.value && 'results' in reply.value, JSON.stringify(reply));
    return (reply.value.results as { result: string; reason?: string }[])[0];
  };
  const snap = () => db.flowSnapshot(owner);
  const folderId = newFolderId();
  apply({ kind: 'folder.put', id: folderId, opId: newOpId(), at: now, row: { title: '물', sort_key: 'A' } });
  const task = (title: string, goal: { target: number; unit: string } | null) => {
    const id = newTaskId();
    assert.equal(apply({ kind: 'task.put', id, opId: newOpId(), at: now, row: { title, folder_id: folderId, do_unit: 'day', do_date: day, sort_key: 'A' } }).result, 'applied');
    if (goal) assert.equal(apply({ kind: 'task.set', id, opId: newOpId(), at: now, base: snap().tasks.find((t) => t.id === id)!.seq, group: 'extra', value: { own_values: nextGoal(null, goal) } }).result, 'applied');
    return id;
  };
  const row = (id: string) => snap().tasks.find((t) => t.id === id)!;
  const record = (id: string, d = day) => snap().dayRecords.find((r) => r.task_id === id && r.day === d && !r.deleted_at);
  return { db, apply, snap, task, row, record, folderId, tick: (ms = 1000) => { now += ms; return now; } };
}
const put = (id: string, base: number, extra: Record<string, unknown>, d = day) => ({ kind: 'record.put' as const, id, opId: newOpId(), at: T0, base, day: d, percent: 0, ...extra }) as TuOp;

test('+1 from two devices counts twice; a resent op counts once; the goal met ends it, percent at most 100', () => {
  const f = fixture(), id = f.task('물 마시기', { target: 8, unit: '잔' });
  const base = f.row(id).seq;
  assert.equal(f.apply(put(id, base, { add: 1 }), 'phone').result, 'applied');
  assert.equal(f.apply(put(id, base, { add: 1 }), 'tablet').result, 'applied', 'an add is not kept against base');
  assert.deepEqual([f.record(id)!.amount, f.row(id).percent, f.row(id).status], [2, 25, 'open']);
  const again = put(id, f.row(id).seq, { add: 6 });
  f.apply(again, 'phone');
  const resent = f.db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: f.snap().cursor, batchId: newBatchId(), deviceId: 'phone', commands: [{ cmdId: newCmdId(), ops: [again] }] } });
  assert.ok(resent.ok);
  assert.deepEqual([f.record(id)!.amount, f.row(id).status, f.record(id)!.done_kind, f.row(id).percent], [8, 'done', 'full', 100], 'counted once; 8/8 ends it');
  f.apply(put(id, f.row(id).seq, { add: 2 }));
  assert.deepEqual([f.record(id)!.amount, f.row(id).percent], [10, 100], '10/8 keeps percent at 100');
});

test('a number below the goal opens it again; 여기까지 stays done as partial; the circle fills it; 완료 풀기 keeps the number', () => {
  const f = fixture(), id = f.task('읽기', { target: 300, unit: '쪽' });
  f.apply(put(id, f.row(id).seq, { amount: 300 }));
  assert.equal(f.row(id).status, 'done');
  f.apply(put(id, f.row(id).seq, { amount: 120 }));
  assert.deepEqual([f.row(id).status, f.row(id).percent, f.record(id)!.done_kind], ['open', 40, null], 'lowered below the goal: open again (Gemini 3차)');
  f.apply(put(id, f.row(id).seq, { amount: 120, end: 'partial' }));
  assert.deepEqual([f.row(id).status, f.record(id)!.done_kind, f.record(id)!.amount], ['done', 'partial', 120], '여기까지');
  f.apply(put(id, f.row(id).seq, { amount: 130 }));
  assert.deepEqual([f.row(id).status, f.record(id)!.done_kind], ['done', 'partial'], 'a number change keeps how it ended');
  f.apply(put(id, f.row(id).seq, { amount: 300, end: 'partial' }));
  assert.equal(f.record(id)!.done_kind, 'full', '여기까지 at the goal is full');
  f.apply(put(id, f.row(id).seq, { end: 'open' }));
  assert.deepEqual([f.row(id).status, f.record(id)!.amount, f.record(id)!.done_kind], ['open', 300, null], '완료 풀기 keeps the number');
});

test('a timer stopped on two devices records once; a one-off task carries its number to the next day; undo puts it back', () => {
  const f = fixture(), id = f.task('걷기', { target: 30, unit: '분' });
  const start = '2026-11-24T10:00:00.000Z';
  assert.equal(f.apply(put(id, f.row(id).seq, { started: { from: null, to: start } })).result, 'applied');
  assert.equal(f.record(id)!.started_at, start);
  const stopBase = f.row(id).seq;
  assert.equal(f.apply(put(id, stopBase, { add: 25, started: { from: start, to: null } }), 'phone').result, 'applied');
  assert.equal(f.apply(put(id, stopBase, { add: 25, started: { from: start, to: null } }), 'tablet').result, 'kept-other', 'the second stop does nothing');
  assert.deepEqual([f.record(id)!.amount, f.record(id)!.started_at], [25, null]);
  const next = '2026-11-25';
  f.apply(put(id, f.row(id).seq, { add: 10 }, next));
  assert.deepEqual([f.record(id, next)!.amount, f.row(id).status], [35, 'done'], 'carried 25 + 10 on the next day');
  // Undo of a +1 on a count task.
  const cups = f.task('물', { target: 8, unit: '잔' });
  const plus = put(cups, f.row(cups).seq, { add: 1 }) as TuOp & { opId: string };
  f.apply(plus);
  f.apply({ kind: 'record.put', id: cups, opId: newOpId(), at: T0, base: f.row(cups).seq, day, percent: 0, undoOf: plus.opId } as TuOp);
  assert.equal(f.record(cups)?.amount ?? null, null, 'undone');
});

test('older devices: percent-only record.put works as before on every task', () => {
  const f = fixture(), id = f.task('보고서', null);
  f.apply(put(id, f.row(id).seq, { percent: 100 }));
  assert.deepEqual([f.row(id).status, f.row(id).percent, f.record(id)!.amount ?? null], ['done', 100, null]);
  const goal = f.task('물', { target: 8, unit: '잔' });
  f.apply({ kind: 'record.put', id: goal, opId: newOpId(), at: T0, base: f.row(goal).seq, day, percent: 50 } as TuOp);
  assert.deepEqual([f.row(goal).percent, f.row(goal).status], [50, 'open']);
});

test('occurrences: +1 on a weekly 3-times repeat ends the week at 3/3; a timer stop is guarded; numbers below reopen it', () => {
  const f = fixture(), repeatId = 'repeat-' + newOpId().slice(3);
  assert.equal(f.apply({ kind: 'repeat.put', id: repeatId, opId: newOpId(), at: T0, row: { title: '걷기', folder_id: f.folderId, rule: { freq: 'weekly', period_only: true },
    start_date: '2026-11-23', ends: { kind: 'none' }, goal: { target: 3, unit: '회' } } } as TuOp).result, 'applied');
  assert.deepEqual(f.snap().repeats[0].goal, { target: 3, unit: '회' });
  const occ = () => f.snap().occurrences.find((o) => o.repeat_id === repeatId && o.day === '2026-11-23');
  const plus = (device: string) => f.apply({ kind: 'occ.put', id: repeatId, opId: newOpId(), at: T0, base: 0, day: '2026-11-23', value: {}, add: 1 } as TuOp, device);
  plus('phone'); plus('tablet');
  assert.deepEqual([occ()!.amount, occ()!.status, occ()!.percent], [2, 'open', 66]);
  plus('phone');
  assert.deepEqual([occ()!.amount, occ()!.status, occ()!.done_kind, occ()!.percent], [3, 'done', 'full', 100]);
  f.apply({ kind: 'occ.put', id: repeatId, opId: newOpId(), at: T0, base: occ()!.seq, day: '2026-11-23', value: { amount: 1 } } as TuOp);
  assert.deepEqual([occ()!.status, occ()!.percent, occ()!.done_kind], ['open', 33, null]);
  const start = '2026-11-23T10:00:00.000Z';
  f.apply({ kind: 'occ.put', id: repeatId, opId: newOpId(), at: T0, base: occ()!.seq, day: '2026-11-23', value: { started_at: start } } as TuOp);
  const stop = { kind: 'occ.put', id: repeatId, at: T0, base: occ()!.seq, day: '2026-11-23', value: { started_at: null }, startedFrom: start, add: 1 };
  assert.equal(f.apply({ ...stop, opId: newOpId() } as TuOp, 'phone').result, 'applied');
  assert.equal(f.apply({ ...stop, opId: newOpId() } as TuOp, 'tablet').result, 'kept-other');
  assert.equal(occ()!.amount, 2);
});

test('a Flow carries goals, never numbers: folder → steps with goals; an import gives tasks and repeats their goals', () => {
  const f = fixture(), id = f.task('물 마시기', { target: 8, unit: '잔' });
  f.apply(put(id, f.row(id).seq, { add: 3 }));
  const snap = f.snap();
  const draft = folderDraft({ tasks: snap.tasks, folders: snap.folders, dayRecords: snap.dayRecords, repeats: snap.repeats }, f.folderId, 'first');
  assert.deepEqual(draft.steps[0].goal, { target: 8, unit: '잔' });
  assert.ok(!JSON.stringify(draft).includes('amount'), 'no recorded number in the Flow');
});

test('backups carry the numbers and goals, and still take files made before (rows without the new columns)', () => {
  const f = fixture(), id = f.task('물', { target: 8, unit: '잔' });
  const before = memoryBackupV2(owner, new MemoryMigration(f.db, new Map()), T0);
  assert.ok(isBackupDocument(before), 'no number yet');
  f.apply(put(id, f.row(id).seq, { add: 3 }));
  const after = memoryBackupV2(owner, new MemoryMigration(f.db, new Map()), T0);
  assert.ok(isBackupDocument(after));
  assert.equal((after.tables.tu_day_records_v1 as { amount?: number }[]).find((r) => r.amount === 3)?.amount, 3, 'the number is in the file');
  const bad = structuredClone(after);
  (bad.tables.tu_day_records_v1 as Record<string, unknown>[])[0].secret = 1;
  assert.equal(isBackupDocument(bad), false, 'only the named new columns');
});
