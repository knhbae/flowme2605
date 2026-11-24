/**
 * 기록 종류 v3, Neon review of 17819716 (총괄 11/25): the review's repro steps on the memory backend (the rules the SQL mirrors,
 * 20261124140000), each with the client times and bases the review gives.
 *
 * - P1-3: an undo puts back the state before its command with its metadata — the task's done mark, and the day record's writer
 *   and version (at_ms, device_id, ext.version) — and a deleted record never makes a later write stale: an offline device's
 *   write made before the command lands after the undo.
 * - P1-2: a check with the value the task already has still writes the done mark, so another device's undo leaves this 완료.
 *   The same opId resent does nothing.
 * - P2-1: a round's undo judges by the round's version (its seq, or the version an undo put back), not by equal values: three
 *   writes in the same millisecond (1 → 2 → 1) never let the first one's undo through.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId, newCmdId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { nextGoal } from '../model/task-extra';
import { TuMemoryBackend } from './memory-backend';

const owner = '00000000-0000-4000-8000-000000000001', T0 = Date.UTC(2026, 10, 24, 3), day = '2026-11-24';
function fixture() {
  const db = new TuMemoryBackend([owner], () => T0 + 5000);
  const apply = (op: TuOp, device: string) => {
    const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: db.flowSnapshot(owner).cursor, batchId: newBatchId(), deviceId: device, commands: [{ cmdId: newCmdId(), ops: [op] }] } });
    assert.ok(reply.ok && reply.value && 'results' in reply.value, JSON.stringify(reply));
    return (reply.value.results as { result: string }[])[0].result;
  };
  const snap = () => db.flowSnapshot(owner);
  const folderId = newFolderId(), id = newTaskId();
  apply({ kind: 'folder.put', id: folderId, opId: newOpId(), at: T0, row: { title: '기록', sort_key: 'A' } }, 'setup');
  apply({ kind: 'task.put', id, opId: newOpId(), at: T0, row: { title: '할 일', folder_id: folderId, do_unit: 'day', do_date: day, sort_key: 'A' } }, 'setup');
  const row = () => snap().tasks.find((t) => t.id === id)!;
  const record = (d = day) => snap().dayRecords.find((r) => r.task_id === id && r.day === d && !r.deleted_at);
  return { db, apply, snap, id, folderId, row, record };
}
type F = ReturnType<typeof fixture>;
const put = (f: F, at: number, base: number, extra: Record<string, unknown>) => ({ kind: 'record.put', id: f.id, opId: newOpId(), at, base, day, percent: 0, ...extra }) as TuOp & { opId: string };
const goal = (f: F, target: number, unit: string) => f.apply({ kind: 'task.set', id: f.id, opId: newOpId(), at: T0, base: f.row().seq, group: 'extra',
  value: { own_values: nextGoal(null, { target, unit }) } } as TuOp, 'setup');

test('Neon P1-3: A sets 5, an offline B saves 7 여기까지 made before A\'s undo; A undoes first — B\'s 7 lands, done · partial', () => {
  for (const initial of [true, false]) {
    const f = fixture();
    goal(f, 60, '분');
    if (initial) assert.equal(f.apply(put(f, T0 + 1000, f.row().seq, { amount: 3 }), 'setup'), 'applied');
    const base = f.row().seq, before = { row: f.row(), record: f.record() };
    const a = put(f, T0 + 1010, base, { amount: 5 });
    assert.equal(f.apply(a, 'A'), 'applied');
    const b = put(f, T0 + 1020, base, { amount: 7, end: 'partial', percent: 11 });   // written offline on B, sent later
    assert.equal(f.apply(put(f, T0 + 1030, f.row().seq, { undoOf: a.opId }), 'A'), 'applied');
    // Back exactly, metadata included: the task's done mark (none when there was none), the record's writer.
    assert.deepEqual([f.row().groups.done ?? null, f.record()?.at_ms ?? null, f.record()?.device_id ?? null],
      [before.row.groups.done ?? null, before.record?.at_ms ?? null, before.record?.device_id ?? null], initial ? 'with a record' : 'no record before');
    assert.equal(f.apply(b, 'B'), 'applied', 'B made its write before A\'s undo and saw what the undo put back');
    assert.deepEqual([f.record()?.amount, f.record()?.done_kind, f.row().status], [7, 'partial', 'done'], initial ? 'with a record' : 'no record before');
  }
});

test('Neon P1-3 (kept): a write that saw neither the command nor its undo but came after another device\'s newer record is still kept against it', () => {
  // The version the undo puts back is the record's before the command: a device whose base is older than that is still stale.
  const f = fixture();
  goal(f, 60, '분');
  const old = f.row().seq;
  f.apply(put(f, T0 + 1000, old, { amount: 3 }), 'C');
  const a = put(f, T0 + 1010, f.row().seq, { amount: 5 });
  f.apply(a, 'A');
  f.apply(put(f, T0 + 1030, f.row().seq, { undoOf: a.opId }), 'A');
  assert.equal(f.apply(put(f, T0 + 900, old, { amount: 9 }), 'B'), 'kept-other', 'B never saw C\'s 3 (newer than B\'s 9)');
  assert.equal(f.record()?.amount, 3);
});

test('Neon P1-2: A records 100%, B (not synced) checks it done from the list with the same value; A\'s undo then leaves B\'s 완료', () => {
  const f = fixture();
  const base = f.row().seq;
  const a = put(f, T0 + 10, base, { percent: 100 });
  assert.equal(f.apply(a, 'A'), 'applied');
  assert.deepEqual([f.row().status, f.row().percent], ['done', 100]);
  const check = { kind: 'task.set', id: f.id, opId: newOpId(), at: T0 + 20, base, group: 'done', value: { status: 'done', percent: 100, done_on: day } } as TuOp;
  assert.equal(f.apply(check, 'B'), 'applied', 'the same value still writes the done mark');
  assert.equal(f.row().groups.done?.d, 'B');
  const seq = f.row().seq;
  f.apply(check, 'B');
  assert.equal(f.row().seq, seq, 'the same opId resent does nothing');
  assert.equal(f.apply(put(f, T0 + 30, f.row().seq, { undoOf: a.opId }), 'A'), 'kept-other');
  assert.deepEqual([f.row().status, f.row().percent, f.row().done_on], ['done', 100, day]);
});

test('Neon P2-1: three writes in the same millisecond (1 → 2 → 1) on a round; the first one\'s undo is skipped and the round stays', () => {
  const f = fixture(), rid = 'repeat-' + newOpId().slice(3);
  f.apply({ kind: 'repeat.put', id: rid, opId: newOpId(), at: T0, row: { title: '운동', folder_id: f.folderId, rule: { freq: 'daily' }, start_date: day,
    ends: { kind: 'none' }, goal: { target: 5, unit: '회' } } } as TuOp, 'setup');
  const occ = (value: Record<string, unknown>) => ({ kind: 'occ.put', id: rid, opId: newOpId(), at: T0, base: 0, day, value }) as TuOp & { opId: string };
  const round = () => f.snap().occurrences.find((o) => o.repeat_id === rid && o.day === day && !o.deleted_at);
  const one = occ({ amount: 1 });
  for (const op of [one, occ({ amount: 2 }), occ({ amount: 1 })]) assert.equal(f.apply(op, 'A'), 'applied');
  assert.equal(round()?.amount, 1);
  assert.equal(f.apply({ kind: 'stage3.undo', id: rid, opId: newOpId(), at: T0, undoOf: one.opId } as TuOp, 'A'), 'kept-other');
  assert.equal(round()?.amount, 1, 'the round op 3 left stays');
});

test('Neon P2-1 (chain): undoing the last of three writes, then the one before, goes back step by step', () => {
  const f = fixture(), rid = 'repeat-' + newOpId().slice(3);
  f.apply({ kind: 'repeat.put', id: rid, opId: newOpId(), at: T0, row: { title: '운동', folder_id: f.folderId, rule: { freq: 'daily' }, start_date: day,
    ends: { kind: 'none' }, goal: { target: 5, unit: '회' } } } as TuOp, 'setup');
  const occ = (value: Record<string, unknown>) => ({ kind: 'occ.put', id: rid, opId: newOpId(), at: T0, base: 0, day, value }) as TuOp & { opId: string };
  const undo = (op: { opId: string }) => f.apply({ kind: 'stage3.undo', id: rid, opId: newOpId(), at: T0, undoOf: op.opId } as TuOp, 'A');
  const round = () => f.snap().occurrences.find((o) => o.repeat_id === rid && o.day === day && !o.deleted_at);
  const ops = [occ({ amount: 1 }), occ({ amount: 2 }), occ({ amount: 1 })];
  for (const op of ops) f.apply(op, 'A');
  assert.equal(undo(ops[2]), 'applied'); assert.equal(round()?.amount, 2);
  assert.equal(undo(ops[1]), 'applied'); assert.equal(round()?.amount, 1);
  assert.equal(undo(ops[0]), 'applied'); assert.equal(round(), undefined, 'the round op 1 made goes');
});
