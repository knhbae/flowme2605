// 시각 알림 1단계 (12/7): '이번 차례만 알리지 않기' — occ.put value.notify_off on one repeat round (20261207110000 for the
// database; stage3-decision.ts here, shared by this device's optimistic copy and the synthetic backend).
import assert from 'node:assert/strict';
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

test('wire: notify_off is a boolean or null on occ.put, nothing else', () => {
  assert.ok(isTuOp(occ('r1', TODAY, { notify_off: true })));
  assert.ok(isTuOp(occ('r1', TODAY, { notify_off: null })));
  assert.ok(isTuOp(occ('r1', TODAY, { notify_off: false, memo: 'x' })));
  assert.ok(!isTuOp(occ('r1', TODAY, { notify_off: 'yes' })));
  assert.ok(!isTuOp(occ('r1', TODAY, { notify_off: 1 })));
});

test('이번만 끔 on a round not yet written (virtual) and back: only ext.notify_off changes; the round stays open at its time', async () => {
  await withFixture(async ({ store, backend }) => {
    const rep = await daily(store);
    assert.equal(occurrenceOf(store, rep.id, TODAY), undefined, 'a virtual round');
    // Turning on what is already on writes nothing.
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { notify_off: false })]);
    await store.flush();
    assert.equal(occurrenceOf(store, rep.id, TODAY), undefined, 'noop: no row for an unchanged round');
    const off = buildOccurrenceEditOp(rep, TODAY, { notify_off: true });
    await store.commitOps([off]);
    let row = occurrenceOf(store, rep.id, TODAY)!;
    assert.equal(row.ext.notify_off, true, 'optimistic copy');
    await store.flush();
    row = occurrenceOf(store, rep.id, TODAY)!;
    assert.deepEqual([row.ext.notify_off, row.status, row.percent, row.time?.slice(0, 5), row.title_snapshot, row.done_on, row.detached_task_id],
      [true, 'open', 0, '14:00', '약 먹기', null, null]);
    const server = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
    assert.ok(isTuPullResult(server) && server.ok);
    assert.equal(server.value.rows.occurrences?.[0]?.ext.notify_off, true, 'the server row says the same');
    // The next round is not touched.
    assert.equal(occurrenceOf(store, rep.id, DAY2), undefined);
    // Back on: the key goes; other round values stay.
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { own_values: { place: '회사' } }, row)]);
    await store.flush();
    row = occurrenceOf(store, rep.id, TODAY)!;
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { notify_off: false }, row)]);
    await store.flush();
    row = occurrenceOf(store, rep.id, TODAY)!;
    assert.equal(Object.hasOwn(row.ext, 'notify_off'), false);
    assert.deepEqual(row.ext.own_values, { place: '회사' });
    assert.equal(row.status, 'open');
  });
});

test('되돌리기 takes 이번만 끔 back; a finished round is left as it is (kept-other)', async () => {
  await withFixture(async ({ store, peer }) => {
    const rep = await daily(store);
    const off = buildOccurrenceEditOp(rep, TODAY, { notify_off: true });
    await store.commitOps([off]);
    await store.flush();
    await store.undo({ firstOpId: off.opId });
    await store.flush();
    const back = occurrenceOf(store, rep.id, TODAY);
    assert.ok(!back || back.deleted_at || back.ext.notify_off !== true, 'after undo the round rings again');
    // Done on another device: muting it now changes nothing.
    assert.equal(peer([occ(rep.id, DAY2, { status: 'done', percent: 100, done_on: DAY2 })]), 'applied');
    await store.flush();
    const done = occurrenceOf(store, rep.id, DAY2)!;
    assert.equal(done.status, 'done');
    assert.equal(peer([occ(rep.id, DAY2, { notify_off: true }, done.seq)]), 'kept-other');
  });
});

test('an older app writing the round (check, memo) keeps the new key; a stale mute from another device is held as a conflict', async () => {
  await withFixture(async ({ store, peer }) => {
    const rep = await daily(store);
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { notify_off: true })]);
    await store.flush();
    let row = occurrenceOf(store, rep.id, TODAY)!;
    // An older app does not know notify_off: its memo and check land and the key stays.
    assert.equal(peer([occ(rep.id, TODAY, { memo: '식후' }, row.seq)]), 'applied');
    assert.equal(peer([occ(rep.id, TODAY, { status: 'done', percent: 100, done_on: TODAY }, row.seq)]), 'applied');
    await store.flush();
    row = occurrenceOf(store, rep.id, TODAY)!;
    assert.deepEqual([row.ext.notify_off, row.memo, row.status], [true, '식후', 'done']);
    // On DAY2 this device mutes; another device that had not seen it turns it back on from base 0: refused, not overwritten.
    await store.commitOps([buildOccurrenceEditOp(rep, DAY2, { notify_off: true })]);
    await store.flush();
    const muted = occurrenceOf(store, rep.id, DAY2)!;
    assert.equal(peer([occ(rep.id, DAY2, { notify_off: false }, 0)]), 'rejected');
    assert.equal(peer([occ(rep.id, DAY2, { notify_off: false }, muted.seq)]), 'applied', 'from the current base it lands');
    // A repeat that is gone cannot take it.
    assert.equal(peer([occ('rep_missing_0000000000', TODAY, { notify_off: true })]), 'rejected');
  });
});

test('r2 P0-1: a mute keeps the round record\'s writer — B saves 50, A\'s held mute then A\'s stale 5: the 5 is kept-other', async () => {
  await withFixture(async ({ store, backend }) => {
    const rep = await daily(store);
    const A = newDeviceId(), B = newDeviceId(), early = CLOCK - 60_000;
    const send = (device: string, at: number, base: number, value: Record<string, unknown>) => {
      const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
        commands: [{ cmdId: newCmdId(), ops: [{ ...occ(rep.id, TODAY, value, base), at } as TuOp] }] } });
      assert.ok(isTuApplyResult(r) && r.ok);
      return r.value.results[0].result;
    };
    const serverRow = () => {
      const pull = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
      assert.ok(isTuPullResult(pull) && pull.ok);
      return pull.value.rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
    };
    assert.equal(send(A, early, 0, { memo: '식후' }), 'applied');
    const base = serverRow().seq;
    assert.equal(send(B, CLOCK, base, { percent: 50 }), 'applied');
    // A comes back online with two held commands from before it saw B's 50.
    assert.equal(send(A, early, base, { notify_off: true }), 'applied', 'the mute itself lands');
    let row = serverRow();
    assert.equal(row.device_id, B, 'the record keeps its writer');
    assert.equal(row.at_ms, CLOCK);
    assert.deepEqual((row.ext.textMarks as Record<string, { d: string }>).notify_off.d, A, 'the mute keeps its own writer');
    assert.equal(send(A, early, base, { percent: 5 }), 'kept-other');
    row = serverRow();
    assert.deepEqual([row.percent, row.ext.notify_off], [50, true]);
    // A mute that creates the round is not a record write either: B's older offline 30 on DAY2 still lands after A mutes it.
    const day2 = (device: string, at: number, value: Record<string, unknown>) => {
      const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
        commands: [{ cmdId: newCmdId(), ops: [{ ...occ(rep.id, DAY2, value, 0), at } as TuOp] }] } });
      assert.ok(isTuApplyResult(r) && r.ok);
      return r.value.results[0].result;
    };
    assert.equal(day2(A, CLOCK, { notify_off: true }), 'applied');
    assert.equal(day2(B, early, { percent: 30 }), 'applied');
  });
});

test('r2 P1-2: a mute the server refused stays recoverable but the screen shows the server value (the round still rings)', async () => {
  await withFixture(async ({ store, peer, backend }) => {
    const rep = await daily(store);
    // Another device mutes the round, writes a memo and turns it back on; this device, not yet caught up, mutes it from base 0.
    assert.equal(peer([occ(rep.id, TODAY, { notify_off: true })]), 'applied');
    const seen = () => {
      const p = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
      assert.ok(isTuPullResult(p) && p.ok);
      return p.value.rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!.seq;
    };
    assert.equal(peer([occ(rep.id, TODAY, { memo: '식후' }, seen())]), 'applied');
    assert.equal(peer([occ(rep.id, TODAY, { notify_off: false }, seen())]), 'applied');
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { notify_off: true })]);
    assert.equal(occurrenceOf(store, rep.id, TODAY)?.ext.notify_off, true, 'optimistic copy while it is unsent');
    await store.flush();
    const held = store.getHeld();
    assert.equal(held.length, 1, 'kept for recovery');
    assert.equal(held[0].reason, 'exists');
    const row = occurrenceOf(store, rep.id, TODAY)!;
    assert.equal(row.memo, '식후');
    assert.notEqual(row.ext.notify_off, true, 'the screen follows the server: not muted');
    const pull = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
    assert.ok(isTuPullResult(pull) && pull.ok);
    assert.notEqual(pull.value.rows.occurrences?.[0]?.ext.notify_off, true);
  });
});

test('r3 규칙 2 (Codex r2 P1-4): a queued mute+old memo and a newer memo on the same round land in the order they were made; the mute\'s undo lands after it', async () => {
  await withFixture(async ({ store, backend }) => {
    const rep = await daily(store);
    const serverOcc = () => backend.inspectBackup(OWNER).rows.occurrences?.find(o => o.repeat_id === rep.id && o.day === TODAY);
    // Offline: the mute with an older memo, its 되돌리기, then a newer memo. Nothing holds any of them back.
    const mute = buildOccurrenceEditOp(rep, TODAY, { notify_off: true, memo: '예전 메모' });
    await store.commitOps([mute]);
    await store.undo({ firstOpId: mute.opId });
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { memo: '새 메모' }, occurrenceOf(store, rep.id, TODAY))]);
    await store.flush();
    const row = serverOcc()!;
    assert.equal(row.memo, '새 메모', 'the older memo never lands after the newer one');
    assert.notEqual(row.ext.notify_off, true, 'the undo went after the mute it undoes');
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

test('r3 규칙 1 (Codex r2 P0-1): a mute sent with a memo is not a record write — B saves 50; A\'s held mute+memo, then A\'s stale 5: kept-other', async () => {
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
    assert.equal(send(A, early, base, { notify_off: true, memo: '식후' }), 'applied', 'mute and memo land (their own marks)');
    let row = serverRow();
    assert.deepEqual([row.device_id, row.at_ms, row.memo, row.ext.notify_off], [B, CLOCK, '식후', true], 'the record keeps B as its writer');
    assert.equal(send(A, early, base, { percent: 5 }), 'kept-other');
    row = serverRow();
    assert.equal(row.percent, 50);
    // The same holds for a memo alone.
    assert.equal(send(A, early, row.seq, { memo: '다시' }), 'applied');
    assert.equal(serverRow().device_id, B);
  });
});

test('r3 규칙 1 (Codex r2 추가 1): a round\'s time has its own mark — B saves 16:00, A\'s stale mute+14:00 is refused, not merged', async () => {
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
    const stale = send(A, 0, { notify_off: true, time: '14:00' });
    assert.deepEqual([stale.result, stale.reason], ['rejected', 'exists']);
    const after = backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
    assert.deepEqual([after.time?.slice(0, 5), after.ext.notify_off], ['16:00', undefined]);
    // From the current base the same change lands; a time equal to the stored one (14:00 vs 14:00:00) is no change.
    assert.equal(send(A, after.seq, { time: '14:00' }).result, 'applied');
    const latest = backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
    assert.equal(send(B, 0, { time: '14:00:00' }).result, 'applied', 'unchanged value: no mark is checked');
    assert.equal(latest.device_id, B, 'a time is not a record write either');
  });
});

// r4 원칙 4 (Codex r3 P1-2): a refused command that carries a mute is undone whole, memo mixed in or not. The old model laid
// the +3 over the server's 2 without a memo (5) and left it out with one (2): one refusal, two screens.
for (const [name, extra, shownBefore] of [
  ['mute + add:3', {}, 5],
  ['mute + add:3 + memo', { memo: '같이 보낸 메모' }, 2],
] as const) {
  test('r4 원칙 4 (Codex r3 P1-2): refused ' + name + ' — the screen shows the server\'s 2 (r3 showed ' + shownBefore + ')', async () => {
    await withFixture(async ({ store, peer, backend }) => {
      const rep = await daily(store);
      const seen = () => backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!.seq;
      assert.equal(peer([occ(rep.id, TODAY, { notify_off: true })]), 'applied');
      assert.equal(peer([occ(rep.id, TODAY, { notify_off: false }, seen())]), 'applied');
      assert.equal(peer([occ(rep.id, TODAY, { amount: 2, memo: '서버 메모' }, seen())]), 'applied');
      // This device, not caught up, mutes and adds 3 in one command from base 0: refused (the mute is older than the peer's).
      const op = buildOccurrenceEditOp(rep, TODAY, { notify_off: true }) as TuOp & { value: Record<string, unknown> };
      await store.commitOps([{ ...op, value: { ...op.value, ...extra }, add: 3 } as TuOp]);
      await store.flush();
      assert.deepEqual(store.getHeld().map(h => h.reason), ['exists'], 'the refused command is kept for recovery');
      const row = occurrenceOf(store, rep.id, TODAY)!;
      assert.deepEqual([row.amount, row.ext.notify_off === true, row.memo], [2, false, '서버 메모'], 'nothing of it is laid over the server row');
    });
  });
}
