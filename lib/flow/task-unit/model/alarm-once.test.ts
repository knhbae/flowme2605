// 시각 알림 1단계 (12/7). r5 원칙 6 (Codex r4 P1-12, P1-15): v1 has no per-round mute ('이번 차례만 알리지 않기'); the app
// neither makes nor sends occ.put notify_off (the wire refuses it as 'shape'). 02 still reads a stored one, and nothing writes
// it. What stays here: a round's memo and time keep their own marks, and the switch hold-back order for round commands.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newTaskId } from './ids';
import type { TuOp } from './ops';
import { isTuApplyResult, isTuOp, isTuPullResult } from './wire';
import { createFromLine, draftFromLine, occurrenceOf } from '../repeat/commands';
import { buildOccurrenceEditOp } from '../repeat/edit-model';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { nextBatch } from '../store/outbox';

const TODAY = '2026-12-07', DAY2 = '2026-12-08';
const CLOCK = Date.parse(TODAY + 'T01:00:00Z');
const OWNER = 'alarm-once-20261207-synthetic';
const PLACE = { do_unit: 'day' as const, do_date: TODAY, do_time: '14:00', sort_key: 'J', folder_id: null, parent_id: null };

async function withFixture(work: (ctx: { store: TuActiveStore; backend: TuMemoryBackend; peer: (ops: TuOp[]) => string }) => Promise<void>) {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(OWNER, req), wait: async () => {},
  });
  const device = newDeviceId();
  const peer = (ops: TuOp[]) => {
    const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
      commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(isTuApplyResult(r) && r.ok);
    return r.value.results[0].result;
  };
  try { await work({ store, backend, peer }); } finally { store.close(); }
}
async function daily(store: TuActiveStore) {
  const id = newTaskId();
  await createFromLine(store, id, { ...draftFromLine(store, id, '약 먹기', PLACE, TODAY, true), own_values: { place: '집' } }, undefined, true);
  await store.flush();
  return store.getRepeats()[0];
}
const occ = (id: string, day: string, value: Record<string, unknown>, base = 0): TuOp =>
  ({ kind: 'occ.put', id, opId: newOpId(), at: CLOCK, base, day, value } as TuOp);

test('r5 원칙 6 (Codex r4 P1-12, P1-15): the app cannot make or send a round mute', () => {
  assert.ok(!isTuOp(occ('r1', TODAY, { notify_off: true })), 'refused as shape');
  assert.ok(!isTuOp(occ('r1', TODAY, { notify_off: null })));
  assert.ok(!isTuOp(occ('r1', TODAY, { notify_off: false, memo: 'x' })));
  assert.ok(isTuOp(occ('r1', TODAY, { memo: 'x' })));
  const src = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
  assert.ok(!existsSync(join(process.cwd(), 'lib/flow/task-unit/model/alarm-write.ts')), 'no ALARM_ONCE_WRITE build switch');
  const detail = src('components/flow/task-unit/today/TaskDetail.tsx');
  assert.ok(!/setOnceNotify|ALARM_ONCE_WRITE|roundAlarm|이번 차례만/.test(detail), '자세히 has no per-round switch');
  assert.ok(!/alarmHas|alarmMuted|alarmOnly|alarmChanges|ext\.notify_off/.test(src('lib/flow/task-unit/model/stage3-decision.ts')), 'the local mirror has no round mute branch');
});
test('r3 규칙 2 (Codex r2 P1-4): a queued old memo and a newer memo on the same round land in the order they were made; the undo lands after it', async () => {
  await withFixture(async ({ store, backend }) => {
    const rep = await daily(store);
    const serverOcc = () => backend.inspectBackup(OWNER).rows.occurrences?.find(o => o.repeat_id === rep.id && o.day === TODAY);
    // Offline: an older memo, its 되돌리기, then a newer memo. Nothing holds any of them back.
    const mute = buildOccurrenceEditOp(rep, TODAY, { memo: '예전 메모' });
    await store.commitOps([mute]);
    await store.undo({ firstOpId: mute.opId });
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { memo: '새 메모' }, occurrenceOf(store, rep.id, TODAY))]);
    await store.flush();
    const row = serverOcc()!;
    assert.equal(row.memo, '새 메모', 'the older memo never lands after the newer one');
    assert.equal(store.getHeld().length, 0, 'no undo-missing, nothing held');
    assert.equal(store.getHasUnsent(), false);
  });
});

test('r3 규칙 2: behind a command a switch holds back, a later command on the same round and an undo of it wait too; other work goes', () => {
  const repId = newRepeatId(), task = newTaskId();
  const note = { kind: 'note.put', target: 'repeat', id: repId, day: TODAY, values: { note: '메모' }, opId: newOpId(), at: CLOCK } as unknown as TuOp;
  const mixed = [note, occ(repId, TODAY, { memo: '예전' })];
  const later = [occ(repId, TODAY, { memo: '새것' })];
  const undo = [{ kind: 'stage3.undo', id: repId, undoOf: note.opId, opId: newOpId(), at: CLOCK } as unknown as TuOp];
  const otherDay = [occ(repId, DAY2, { memo: '다른 날' })];
  const title = [{ kind: 'task.set', id: task, base: 1, group: 'title', value: { title: 'x' }, opId: newOpId(), at: CLOCK } as TuOp];
  const queued = (key: number, ops: TuOp[]) => [key, { key, cmdId: newCmdId(), ops, createdAt: CLOCK }] as const;
  const s = { rows: new Map(), held: new Map(), outbox: new Map([queued(1, mixed), queued(2, later), queued(3, undo), queued(4, otherDay), queued(5, title)]),
    meta: { deviceId: 'd', cursor: 0, epoch: 1, state: 'moved', undo: [], batch: null, serial: 5, generation: 0, stop: null, persisted: true, lease: null } } as never as Parameters<typeof nextBatch>[0];
  // Notes switched off: the note command waits, and with it what must follow it.
  const batch = nextBatch(s, CLOCK, true, false, true)!;
  assert.deepEqual(batch.commands.map(c => c.ops), [otherDay, title]);
  for (const key of [1, 2, 3]) assert.equal(s.outbox.get(key)!.batchId, undefined, 'still waiting: ' + key);
  assert.equal(s.held.size, 0);
});

test('r4 원칙 3 (Codex r3 P1-4): an undo a switch holds back keeps the round it undoes; a later write to that round waits behind it', () => {
  const repId = newRepeatId();
  // Already applied (so only in the undo history): the mixed note + memo command.
  const note = { kind: 'note.put', target: 'repeat', id: repId, day: TODAY, values: { note: '메모' }, opId: newOpId(), at: CLOCK } as unknown as TuOp;
  const memo = occ(repId, TODAY, { memo: '예전' });
  const effect = { opId: memo.opId, effect: { id: repId, device: 'd', entries: [{ kind: 'occurrence', key: repId + '|' + TODAY, before: null, after: { seq: 2 } }] } };
  const history = [{ ops: [note, memo], firstOpId: note.opId, s3: [effect] }];
  const queued = (key: number, ops: TuOp[]) => [key, { key, cmdId: newCmdId(), ops, createdAt: CLOCK }] as const;
  const snapshot = (outbox: (readonly [number, unknown])[]) => ({ rows: new Map(), held: new Map(), outbox: new Map(outbox),
    meta: { deviceId: 'd', cursor: 0, epoch: 1, state: 'moved', undo: history, batch: null, serial: 9, generation: 0, stop: null, persisted: true, lease: null } } as never as Parameters<typeof nextBatch>[0]);
  const undoBoth = [{ kind: 'note.undo', target: 'repeat', id: repId, day: TODAY, undoOf: note.opId, opId: newOpId(), at: CLOCK },
    { kind: 'stage3.undo', id: repId, undoOf: memo.opId, opId: newOpId(), at: CLOCK }] as unknown as TuOp[];
  const undoMemo = [{ kind: 'stage3.undo', id: repId, undoOf: memo.opId, opId: newOpId(), at: CLOCK } as unknown as TuOp];
  const later = [occ(repId, TODAY, { memo: '새것' })], otherDay = [occ(repId, DAY2, { memo: '다른 날' })];
  const waitingNote = [{ kind: 'note.put', target: 'repeat', id: repId, day: TODAY, values: { note: '또' }, opId: newOpId(), at: CLOCK } as unknown as TuOp, occ(repId, TODAY, { memo: '같이' })];
  // [queue] → what the batch takes with the notes switch off (r3 took `later` in both rows: the undo held only op ids).
  const table: [string, (readonly [number, unknown])[], TuOp[][]][] = [
    ['note.undo + stage3.undo held by the notes switch, then a later memo', [queued(1, undoBoth), queued(2, later), queued(3, otherDay)], [otherDay]],
    ['stage3.undo alone behind a held write to its round, then a later memo', [queued(1, waitingNote), queued(2, undoMemo), queued(3, later), queued(4, otherDay)], [otherDay]],
    ['with nothing held the undo goes first, then the later memo', [queued(1, undoMemo), queued(2, later)], [undoMemo, later]],
  ];
  for (const [label, outbox, want] of table)
    assert.deepEqual(nextBatch(snapshot(outbox), CLOCK, true, false, true)?.commands.map(c => c.ops) ?? [], want, label);
});

test('r3 규칙 1 (Codex r2 P0-1): a memo is not a record write — B saves 50; A\'s held memo, then A\'s stale 5: kept-other', async () => {
  await withFixture(async ({ store, backend }) => {
    const rep = await daily(store);
    const A = newDeviceId(), B = newDeviceId(), early = CLOCK - 60_000;
    const send = (device: string, at: number, base: number, value: Record<string, unknown>) => {
      const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
        commands: [{ cmdId: newCmdId(), ops: [{ ...occ(rep.id, TODAY, value, base), at } as TuOp] }] } });
      assert.ok(isTuApplyResult(r) && r.ok);
      return r.value.results[0].result;
    };
    const serverRow = () => backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
    assert.equal(send(A, early, 0, { memo: '처음' }), 'applied');
    const base = serverRow().seq;
    assert.equal(send(B, CLOCK, base, { percent: 50 }), 'applied');
    assert.equal(send(A, early, base, { memo: '식후' }), 'applied', 'the memo lands (its own mark)');
    let row = serverRow();
    assert.deepEqual([row.device_id, row.at_ms, row.memo], [B, CLOCK, '식후'], 'the record keeps B as its writer');
    assert.equal(send(A, early, base, { percent: 5 }), 'kept-other');
    row = serverRow();
    assert.equal(row.percent, 50);
    // And again from the current version.
    assert.equal(send(A, early, row.seq, { memo: '다시' }), 'applied');
    assert.equal(serverRow().device_id, B);
  });
});

test('r3 규칙 1 (Codex r2 추가 1): a round\'s time has its own mark — B saves 16:00, A\'s stale 14:00 is refused, not merged', async () => {
  await withFixture(async ({ store, backend }) => {
    const rep = await daily(store);
    const A = newDeviceId(), B = newDeviceId();
    const send = (device: string, base: number, value: Record<string, unknown>) => {
      const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
        commands: [{ cmdId: newCmdId(), ops: [occ(rep.id, TODAY, value, base)] }] } });
      assert.ok(isTuApplyResult(r) && r.ok);
      return r.value.results[0];
    };
    assert.equal(send(B, 0, { time: '16:00' }).result, 'applied');
    const row = backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
    assert.equal(row.ext.recVer, 0, 'a time is not a record');
    const stale = send(A, 0, { time: '14:00' });
    assert.deepEqual([stale.result, stale.reason], ['rejected', 'exists']);
    const after = backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
    assert.equal(after.time?.slice(0, 5), '16:00');
    // From the current base the same change lands; a time equal to the stored one (14:00 vs 14:00:00) is no change.
    assert.equal(send(A, after.seq, { time: '14:00' }).result, 'applied');
    const latest = backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
    assert.equal(send(B, 0, { time: '14:00:00' }).result, 'applied', 'unchanged value: no mark is checked');
    assert.equal(latest.device_id, B, 'a time is not a record write either');
  });
});
