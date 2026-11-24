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
import { memoryFlow } from './flow-handler';
import { randomUUID } from 'node:crypto';
import { decideProgress } from '../model/progress';
import type { TuRecordOp } from '../model/ops';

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
  assert.equal(f.record(cups), undefined, 'undone with nothing changed since: the record it made goes (Codex int-g r2: field by field, all back)');
});

test('Codex int-g P1 · r4: an add is its own increment — two devices both count; an undo runs only while nobody has changed the record since', () => {
  const f = fixture();
  // A count task at 5: both devices +1 (7). The first device's undo comes after the other's +1: nothing changes (kept-other).
  const id = f.task('팔굽혀펴기', { target: 20, unit: '회' });
  f.apply(put(id, f.row(id).seq, { amount: 5 }));
  const base = f.row(id).seq;
  const a = { ...put(id, base, { add: 1 }), at: T0 + 3 } as TuOp & { opId: string };
  assert.equal(f.apply(a, 'device-a').result, 'applied');
  const b = { ...put(id, base, { add: 1 }), at: T0 + 4 } as TuOp & { opId: string };
  assert.equal(f.apply(b, 'device-b').result, 'applied');
  assert.equal(f.record(id)!.amount, 7);
  const undo = { kind: 'record.put', id, opId: newOpId(), at: T0 + 5, base, day, percent: 0, undoOf: a.opId } as TuOp;
  assert.equal(f.apply(undo, 'device-a').result, 'kept-other');
  f.apply(undo, 'device-a');
  assert.deepEqual([f.record(id)!.amount, f.row(id).status, f.row(id).percent], [7, 'open', 35], 'both +1 stay; the resent undo does nothing either');
  // Device-b undoes its own +1 (nobody wrote since): exactly 6 again, the record version included, so device-a's undo now runs.
  assert.equal(f.apply({ kind: 'record.put', id, opId: newOpId(), at: T0 + 6, base, day, percent: 0, undoOf: b.opId } as TuOp, 'device-b').result, 'applied');
  assert.deepEqual([f.record(id)!.amount, f.row(id).percent], [6, 30]);
  assert.equal(f.apply({ ...undo, opId: newOpId() } as TuOp, 'device-a').result, 'applied', 'the record is again exactly as the +1 left it');
  assert.deepEqual([f.record(id)!.amount, f.row(id).status, f.row(id).percent], [5, 'open', 25]);
  assert.equal(f.apply({ ...undo, opId: newOpId() } as TuOp, 'device-a').result, 'rejected', 'one undo per add');

  // Reaching the goal with two devices: the first device's undo after the other's +1 does nothing; 2/2 stays done.
  const cups = f.task('물', { target: 2, unit: '잔' });
  const cupBase = f.row(cups).seq;
  const one = put(cups, cupBase, { add: 1 }) as TuOp & { opId: string };
  f.apply(one, 'device-a');
  f.apply(put(cups, cupBase, { add: 1 }), 'device-b');
  assert.deepEqual([f.record(cups)!.amount, f.row(cups).status], [2, 'done']);
  assert.equal(f.apply({ kind: 'record.put', id: cups, opId: newOpId(), at: T0, base: cupBase, day, percent: 0, undoOf: one.opId } as TuOp, 'device-a').result, 'kept-other');
  assert.deepEqual([f.record(cups)!.amount, f.row(cups).status, f.row(cups).percent, f.record(cups)!.done_kind], [2, 'done', 100, 'full']);

  // A repeat occurrence: the later tap reaches the server first, both sent the screen's ending (done) with their +1.
  const repeatId = 'repeat-' + newOpId().slice(3);
  f.apply({ kind: 'repeat.put', id: repeatId, opId: newOpId(), at: T0, row: { title: '보리차', folder_id: f.folderId, rule: { freq: 'daily' },
    start_date: day, ends: { kind: 'none' }, goal: { target: 1, unit: '회' } } } as TuOp);
  const occ = () => f.snap().occurrences.find((o) => o.repeat_id === repeatId && o.day === day);
  const tap = (at: number) => ({ kind: 'occ.put', id: repeatId, opId: newOpId(), at, base: 0, day,
    value: { status: 'done', done_on: day, done_kind: 'full', percent: 100 }, add: 1 }) as TuOp & { opId: string };
  const earlier = tap(T0 + 1), later = tap(T0 + 2);
  assert.equal(f.apply(later, 'device-b').result, 'applied');
  assert.equal(f.apply(earlier, 'device-a').result, 'applied', 'the earlier tap is not kept against base');
  assert.deepEqual([occ()!.amount, occ()!.status, occ()!.done_kind], [2, 'done', 'full']);
  // Device-a's tap was the last write: its undo puts back the round device-b left (1, done). That round is exactly device-b's
  // again (writer included), so device-b's undo runs too, and the round device-b made goes.
  assert.equal(f.apply({ kind: 'stage3.undo', id: repeatId, opId: newOpId(), at: T0 + 3, undoOf: earlier.opId } as TuOp, 'device-a').result, 'applied');
  assert.deepEqual([occ()!.amount, occ()!.status, occ()!.device_id], [1, 'done', 'device-b']);
  assert.equal(f.apply({ kind: 'stage3.undo', id: repeatId, opId: newOpId(), at: T0 + 4, undoOf: later.opId } as TuOp, 'device-b').result, 'applied');
  assert.ok(occ()!.deleted_at, 'the round device-b made goes');

  // Every field of a command applies (Codex int-g r2): 0 → 2 with 여기까지 on a 5-times goal stores 2 and done · partial.
  const five = 'repeat-' + newOpId().slice(3);
  f.apply({ kind: 'repeat.put', id: five, opId: newOpId(), at: T0, row: { title: '걷기', folder_id: f.folderId, rule: { freq: 'daily' },
    start_date: day, ends: { kind: 'none' }, goal: { target: 5, unit: '회' } } } as TuOp);
  const part = { kind: 'occ.put', id: five, opId: newOpId(), at: T0, base: 0, day, value: { status: 'done', done_on: day, done_kind: 'partial', percent: 40 }, add: 2 } as TuOp & { opId: string };
  assert.equal(f.apply(part, 'device-a').result, 'applied');
  const walked = () => f.snap().occurrences.find((o) => o.repeat_id === five)!;
  assert.deepEqual([walked().amount, walked().status, walked().percent, walked().done_kind], [2, 'done', 100, 'partial']);
  // Another device adds 1 later; the first command's undo then does nothing: 3, done · partial stay.
  f.apply({ kind: 'occ.put', id: five, opId: newOpId(), at: T0 + 9, base: walked().seq, day, value: {}, add: 1 } as TuOp, 'device-b');
  assert.deepEqual([walked().amount, walked().status, walked().done_kind], [3, 'done', 'partial'], '여기까지 stays below the goal');
  assert.equal(f.apply({ kind: 'stage3.undo', id: five, opId: newOpId(), at: T0 + 10, undoOf: part.opId } as TuOp, 'device-a').result, 'kept-other');
  assert.deepEqual([walked().amount, walked().status, walked().percent, walked().done_kind], [3, 'done', 100, 'partial'], "device-b's +1 and the ending stay");
  // With a newer change elsewhere the add still lands, and that change keeps its ending.
  f.apply({ kind: 'occ.put', id: five, opId: newOpId(), at: T0 + 20, base: walked().seq, day, value: { status: 'skipped' } } as TuOp, 'device-b');
  assert.equal(f.apply({ kind: 'occ.put', id: five, opId: newOpId(), at: T0 - 5, base: 0, day, value: { status: 'done', done_kind: 'partial', done_on: day, percent: 40 }, add: 1 } as TuOp, 'device-a').result, 'applied');
  assert.deepEqual([walked().amount, walked().status], [4, 'skipped']);
});

test('Codex int-g r4: an undo after another device\'s change does nothing (kept-other) — that device\'s number, percent and ending stay; without one it puts the record back exactly', () => {
  const f = fixture(), id = f.task('보고서', null);
  const thirty = put(id, f.row(id).seq, { percent: 30 }) as TuOp & { opId: string };
  assert.equal(f.apply(thirty, 'device-a').result, 'applied');
  // A goal is not the record; device-b's +1 (20%) is.
  f.apply({ kind: 'task.set', id, opId: newOpId(), at: T0 + 1, base: f.row(id).seq, group: 'extra', value: { own_values: nextGoal(null, { target: 5, unit: '회' }) } } as TuOp, 'device-b');
  f.apply({ ...put(id, f.row(id).seq, { add: 1 }), percent: 20, at: T0 + 2 } as TuOp, 'device-b');
  assert.deepEqual([f.record(id)!.amount, f.row(id).percent], [1, 20]);
  assert.equal(f.apply({ ...put(id, 0, { undoOf: thirty.opId }), at: T0 + 3 } as TuOp, 'device-a').result, 'kept-other');
  assert.deepEqual([f.record(id)!.amount, f.row(id).status, f.row(id).percent, f.record(id)!.percent], [1, 'open', 20, 20], 'the 1 and the 20% stay');
  // A number set (8) then an add elsewhere (+1): the undo of the set does nothing — 9.
  const cups = f.task('물', { target: 10, unit: '잔' });
  f.apply(put(cups, f.row(cups).seq, { amount: 5 }), 'device-a');
  const eight = put(cups, f.row(cups).seq, { amount: 8 }) as TuOp & { opId: string };
  f.apply(eight, 'device-a');
  f.apply({ ...put(cups, f.row(cups).seq, { add: 1 }), at: T0 + 5 } as TuOp, 'device-b');
  assert.equal(f.apply({ ...put(cups, 0, { undoOf: eight.opId }), at: T0 + 6 } as TuOp, 'device-a').result, 'kept-other');
  assert.deepEqual([f.record(cups)!.amount, f.row(cups).percent], [9, 90]);
  // 7/8 then the circle (8, full) on device-a, +1 on device-b (9): the undo of the circle does nothing — 9, done, full.
  const read = f.task('읽기', { target: 8, unit: '쪽' });
  f.apply(put(read, f.row(read).seq, { amount: 7 }), 'device-a');
  const circle = put(read, f.row(read).seq, { amount: 8, end: 'full' }) as TuOp & { opId: string };
  f.apply(circle, 'device-a');
  f.apply({ ...put(read, f.row(read).seq, { add: 1 }), at: T0 + 7 } as TuOp, 'device-b');
  assert.equal(f.apply({ ...put(read, 0, { undoOf: circle.opId }), at: T0 + 8 } as TuOp, 'device-a').result, 'kept-other');
  assert.deepEqual([f.record(read)!.amount, f.row(read).status, f.record(read)!.done_kind], [9, 'done', 'full']);
  // Nobody wrote since: the circle's undo puts the record back exactly — 7, open, 87%, no ending.
  const page = f.task('쓰기', { target: 8, unit: '쪽' });
  f.apply(put(page, f.row(page).seq, { amount: 7 }), 'device-a');
  const before = { row: f.row(page), record: f.record(page)! };
  const fill = put(page, f.row(page).seq, { amount: 8, end: 'full' }) as TuOp & { opId: string };
  f.apply(fill, 'device-a');
  assert.equal(f.apply({ ...put(page, 0, { undoOf: fill.opId }), at: T0 + 9 } as TuOp, 'device-a').result, 'applied');
  const pick = (r: Record<string, unknown>, keys: string[]) => keys.map((k) => r[k] ?? null);
  const rowKeys = ['status', 'percent', 'done_on'], recKeys = ['amount', 'percent', 'done_kind', 'started_at'];
  assert.deepEqual([pick(f.row(page), rowKeys), pick(f.record(page)!, recKeys), f.row(page).groups.done],
    [pick(before.row, rowKeys), pick(before.record, recKeys), before.row.groups.done], 'exactly as before, the record version included');
});

test('Codex int-g r2·r4: undoing a percent-only command recorded before the migration runs only while nobody wrote the record since', () => {
  const f = fixture(), id = f.task('물', { target: 8, unit: '잔' });
  const legacy = { day, done: { status: 'open' as const, percent: 0, done_on: null }, percent: null, hadRecord: false };
  // Nobody wrote it since (the task's done mark is still that command's seq): ending back, the record it made goes.
  f.apply(put(id, f.row(id).seq, { percent: 30 }), 'device-a');
  const mine = f.row(id), mineRec = f.record(id)!;
  const undo = { kind: 'record.put', id, opId: newOpId(), at: T0, base: mine.seq, day, percent: 0, undoOf: 'op-before' } as TuRecordOp;
  const ctx = (seq: number, rec: typeof mineRec) => ({ getRecord: () => rec, getProgress: () => ({ id, device: 'device-a', effect: legacy, seq }) });
  const back = decideProgress(mine, undo, { s: mine.seq + 1, d: 'device-a', t: T0 }, new Date(T0).toISOString(), ctx(mine.groups.done!.s, mineRec)) as
    { result: string; record: { deleted_at: string | null }; row?: { status: string; percent: number } };
  assert.deepEqual([back.result, back.row?.status, back.row?.percent, !!back.record.deleted_at], ['applied', 'open', 0, true]);
  // Device-b wrote it since (+3 on the 8-cup goal): the undo does nothing — its 3, open, 37% stay.
  f.apply(put(id, f.row(id).seq, { add: 3 }), 'device-b');
  const task = f.row(id), rec = f.record(id)!;
  const d = decideProgress(task, undo, { s: task.seq + 1, d: 'device-a', t: T0 }, new Date(T0).toISOString(), ctx(mine.groups.done!.s, rec));
  assert.deepEqual([d.result, 'row' in d, 'record' in d, rec.amount, task.status, task.percent], ['kept-other', false, false, 3, 'open', 37]);
});

test('Codex int-g r2 P2 · r4: a one-off task stays cumulative — a timer past midnight stopped after the next day was recorded moves that day too; its undo runs only if the next day was not written since', () => {
  const day1 = '2026-11-23', day2 = '2026-11-24', start = '2026-11-23T14:55:00.000Z';
  for (const stopFirst of [true, false]) {
    const f = fixture(), id = f.task('공부', { target: 60, unit: '분' });
    f.apply(put(id, f.row(id).seq, { started: { from: null, to: start } }, day1), 'device-a');
    const stop = put(id, 0, { add: 30, started: { from: start, to: null } }, day1) as TuOp & { opId: string };
    const ten = () => f.apply({ ...put(id, f.row(id).seq, { add: 10 }, day2), at: T0 + 1 } as TuOp, 'device-b');
    if (stopFirst) { f.apply(stop, 'device-a'); ten(); } else { ten(); f.apply(stop, 'device-a'); }
    assert.deepEqual([f.record(id, day1)!.amount, f.record(id, day2)!.amount, f.row(id).percent, f.row(id).status], [30, 40, 66, 'open'],
      stopFirst ? 'stop first' : 'stop last: day 2 moves by the 30 too');
    const result = f.apply({ kind: 'record.put', id, opId: newOpId(), at: T0 + 2, base: 0, day: day1, percent: 0, undoOf: stop.opId } as TuOp, 'device-a').result;
    const now = [f.record(id, day1)?.amount ?? null, f.record(id, day1)?.started_at, f.record(id, day2)!.amount, f.record(id, day2)!.percent, f.row(id).percent];
    // Device-b's 10 came after the stop: the undo does nothing. The stop was the last write: day 1 (the timer runs again) and
    // day 2 go back exactly.
    if (stopFirst) assert.deepEqual([result, ...now], ['kept-other', 30, null, 40, 66, 66]);
    else assert.deepEqual([result, ...now], ['applied', null, start, 10, 16, 16]);
  }
});

test('Codex int-g r2: a task add with 여기까지 in one command stores both', () => {
  const f = fixture(), id = f.task('팔굽혀펴기', { target: 5, unit: '회' });
  f.apply(put(id, f.row(id).seq, { add: 2, end: 'partial' }));
  assert.deepEqual([f.record(id)!.amount, f.row(id).status, f.row(id).percent, f.record(id)!.done_kind], [2, 'done', 100, 'partial']);
});

test('a stopped timer adds at most 12 hours (720분), on a task and on an occurrence; undoing the stop runs the timer again', () => {
  const f = fixture(), id = f.task('공부', { target: 60, unit: '분' });
  const start = '2026-11-23T03:00:00.000Z';
  f.apply(put(id, f.row(id).seq, { started: { from: null, to: start } }));
  const stop = put(id, f.row(id).seq, { add: 1500, started: { from: start, to: null } }) as TuOp & { opId: string };
  f.apply(stop);
  assert.deepEqual([f.record(id)!.amount, f.record(id)!.started_at], [720, null]);
  f.apply({ kind: 'record.put', id, opId: newOpId(), at: T0, base: f.row(id).seq, day, percent: 0, undoOf: stop.opId } as TuOp);
  assert.deepEqual([f.record(id)!.amount, f.record(id)!.started_at, f.row(id).status], [null, start, 'open']);
  const hours = 'repeat-' + newOpId().slice(3);
  f.apply({ kind: 'repeat.put', id: hours, opId: newOpId(), at: T0, row: { title: '독서', folder_id: f.folderId, rule: { freq: 'daily' },
    start_date: day, ends: { kind: 'none' }, goal: { target: 2, unit: '시간' } } } as TuOp);
  f.apply({ kind: 'occ.put', id: hours, opId: newOpId(), at: T0, base: 0, day, value: { started_at: start } } as TuOp);
  const seq = f.snap().occurrences.find((o) => o.repeat_id === hours)!.seq;
  f.apply({ kind: 'occ.put', id: hours, opId: newOpId(), at: T0, base: seq, day, value: { started_at: null }, startedFrom: start, add: 30 } as TuOp);
  assert.equal(f.snap().occurrences.find((o) => o.repeat_id === hours)!.amount, 12, '12시간 at most');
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

test('Codex int-g P2: an import gives a step goal to its task only, not to the sub-checks under it; numbers stay behind', () => {
  const f = fixture(), id = f.task('물 마시기', { target: 8, unit: '잔' });
  f.apply({ kind: 'task.put', id: newTaskId(), opId: newOpId(), at: T0, row: { title: '컵 씻기', parent_id: id, sort_key: 'A', do_unit: 'none' } } as TuOp);
  f.apply(put(id, f.row(id).seq, { add: 3 }));
  const snap = f.snap();
  const draft = folderDraft({ tasks: snap.tasks, folders: snap.folders, dayRecords: snap.dayRecords, repeats: snap.repeats }, f.folderId, 'first');
  const run = (body: Record<string, unknown>) => memoryFlow(f.db, owner, { requestId: randomUUID(), epoch: 1, ...body }, T0);
  const created = run({ kind: 'draft.create', draft: { ...draft, summary: '하루 8잔', authorLabel: 'FlowMe' }, folderId: f.folderId }), flowId = created.flowId!;
  run({ kind: 'flow.publish', flowId, base: created.flows.find((x) => x.id === flowId)!.seq, confirmed: true });
  const flow = f.db.publishedFlow(flowId)!;
  assert.deepEqual([flow.steps[0].goal, flow.steps[0].subchecks.map((c) => c.title)], [{ target: 8, unit: '잔' }, ['컵 씻기']]);
  const res = run({ kind: 'import.create', flowId, versionId: flow.versionId, folderName: '가져온 물', today: day, choice: { anchor: day, selected: flow.steps.map((x) => x.id), past: {} } });
  const folderId = f.db.flowSnapshot(owner).imports.find((x) => x.id === res.importId)!.folder_id;
  const tasks = f.snap().tasks.filter((t) => t.folder_id === folderId || f.snap().tasks.some((p) => p.id === t.parent_id && p.folder_id === folderId));
  const root = tasks.find((t) => !t.parent_id)!, kid = tasks.find((t) => t.parent_id === root.id)!;
  assert.deepEqual([root.own_values, kid.own_values], [{ goal: { target: 8, unit: '잔' } }, null]);
  assert.ok(!f.snap().dayRecords.some((r) => tasks.some((t) => t.id === r.task_id)), 'the 3 cups stay with the author');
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
