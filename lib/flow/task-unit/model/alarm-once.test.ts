// 시각 알림 1단계 (12/7): '이번 차례만 알리지 않기' — occ.put value.notify_off on one repeat round (20261207110000 for the
// database; stage3-decision.ts here, shared by this device's optimistic copy and the synthetic backend).
import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId } from './ids';
import type { TuOp } from './ops';
import { isTuApplyResult, isTuOp, isTuPullResult } from './wire';
import { createFromLine, draftFromLine, occurrenceOf } from '../repeat/commands';
import { buildOccurrenceEditOp } from '../repeat/edit-model';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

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
