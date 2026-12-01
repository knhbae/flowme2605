import assert from 'node:assert/strict';
import test from 'node:test';
import { newDeviceId, newOpId, newTaskId } from '../model/ids';
import { readOngoing } from '../model/ongoing';
import type { TuBatch, TuOp } from '../model/ops';
import { isTuApplyResult, type TuApplyResult, type TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';

// Codex 11/30 (ON release): an older build resent a batch the server had already applied, with task.ongoing rewritten to
// 'invalid', and held it as idempotency-conflict. 다시 시도 must send the originals first: never a second apply.
const TODAY = '2026-11-30';
const CLOCK = Date.parse(TODAY + 'T03:00:00Z');
const OWNER = 'held-retry-20261130-synthetic';
type Mode = 'applied-elsewhere' | 'old-build-invalid';

async function fixture(trap: (ops: TuOp[]) => boolean, mode: Mode) {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  let armed = true;
  const transport = async (req: TuRequest) => {
    if (req.kind === 'apply' && armed && req.batch.commands.some(c => trap(c.ops))) {
      armed = false;
      if (mode === 'applied-elsewhere') {
        // The original reached the server (applied), then the older tab's rewritten resend was answered.
        backend.handle(OWNER, req);
        const rewritten: TuBatch = { ...req.batch, commands: req.batch.commands.map(c => ({ ...c, ops: c.ops.map(op => op.kind === 'task.ongoing'
          ? { opId: op.opId, kind: 'invalid', id: 'invalid', digest: 'x' } as never : op) })) };
        return backend.handle(OWNER, { kind: 'apply', batch: rewritten });
      }
      // The older tab sent it first, rewritten: the server stored a shape rejection under the original opIds.
      const rewritten: TuBatch = { ...req.batch, commands: req.batch.commands.map(c => ({ ...c, ops: c.ops.map(op => op.kind === 'task.ongoing'
        ? { opId: op.opId, kind: 'invalid', id: 'invalid', digest: 'x' } as never : op) })) };
      return backend.handle(OWNER, { kind: 'apply', batch: rewritten });
    }
    return backend.handle(OWNER, req);
  };
  const store = await createTuStore({ owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 }, ongoingWrite: true,
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport, wait: async () => {} });
  const row = (id: string) => backend.inspectBackup(OWNER).rows.tasks.find(t => t.id === id)!;
  const day = (id: string) => backend.inspectBackup(OWNER).rows.dayRecords.find(r => r.task_id === id && r.day === TODAY);
  const peer = (ops: TuOp[]) => {
    const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newOpId(), deviceId: newDeviceId(),
      commands: [{ cmdId: newOpId(), ops }] } }) as TuApplyResult;
    assert.ok(isTuApplyResult(r) && r.ok);
    return r.value.results.map(x => x.result);
  };
  const id = newTaskId();
  await store.putTask(id, { title: '도시 산책 에세이 읽기', do_unit: 'day', do_date: TODAY, sort_key: 'M' });
  await store.flush();
  return { store, backend, row, day, peer, id };
}
const isOngoing = (ops: TuOp[]) => ops.some(op => op.kind === 'task.ongoing');
const start = (id: string, base: number): TuOp => ({ kind: 'task.ongoing', id, base, action: 'start', opId: newOpId(), at: CLOCK, today: TODAY });
const add7 = (id: string, base: number): TuOp => ({ kind: 'record.put', id, base, day: TODAY, percent: 0, add: 7, opId: newOpId(), at: CLOCK });

test('(a) already applied under its opIds, held as idempotency-conflict: 다시 시도 keeps 7, never 14', async () => {
  const { store, row, day, id } = await fixture(isOngoing, 'applied-elsewhere');
  const base = row(id).seq;
  await store.commitOps([start(id, base), add7(id, base)]);
  await store.flush();
  const held = store.getHeld();
  assert.equal(held.length, 1);
  assert.equal(held[0].reason, 'idempotency-conflict');
  assert.equal(day(id)?.amount, 7);
  await store.retryHeld(held[0].cmdId);
  await store.flush();
  assert.equal(day(id)?.amount, 7);
  assert.equal(readOngoing(row(id).ext)?.mode, 'active');
  assert.equal(store.getHeld().length, 0);
  assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 });
  store.close();
});

test('(b) a held 하는 중으로 already applied, then moved to 12/2 elsewhere: 다시 시도 keeps 12/2 (no second apply, no rebase)', async () => {
  const { store, row, peer, id } = await fixture(isOngoing, 'applied-elsewhere');
  await store.commitOps([start(id, row(id).seq)]);
  await store.flush();
  const held = store.getHeld();
  assert.equal(held[0].reason, 'idempotency-conflict');
  assert.deepEqual(peer([{ kind: 'task.move', id, base: row(id).seq, today: TODAY, to: { do_unit: 'day', do_date: '2026-12-02', do_time: null }, sort_key: 'M', opId: newOpId(), at: CLOCK }]), ['applied']);
  await store.retryHeld(held[0].cmdId);
  await store.flush();
  // 하는 중 모델 v2 (12/1): the move keeps the marker.
  assert.deepEqual([row(id).do_unit, row(id).do_date, readOngoing(row(id).ext)?.mode], ['day', '2026-12-02', 'active']);
  assert.equal(store.getHeld().length, 0);
  store.close();
});

test('control: never applied (the older tab\'s rewrite was refused as shape): 다시 시도 applies it once, 7', async () => {
  const { store, row, day, id } = await fixture(isOngoing, 'old-build-invalid');
  const base = row(id).seq;
  await store.commitOps([start(id, base), add7(id, base)]);
  await store.flush();
  const held = store.getHeld();
  assert.equal(held.length, 1);
  assert.equal(held[0].reason, 'shape');
  assert.equal(day(id)?.amount ?? null, null);
  await store.retryHeld(held[0].cmdId);
  await store.flush();
  assert.equal(day(id)?.amount, 7);
  assert.equal(readOngoing(row(id).ext)?.mode, 'active');
  assert.equal(store.getHeld().length, 0);
  store.close();
});

test('a fresh retry keeps its queue place: a date change queued while the originals were in flight still lands last (12/2)', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const invalid = (b: TuBatch): TuBatch => ({ ...b, commands: b.commands.map(c => ({ ...c, ops: c.ops.map(op => op.kind === 'task.ongoing'
    ? { opId: op.opId, kind: 'invalid', id: 'invalid', digest: 'x' } as never : op) })) });
  let phase: 'old-build' | 'in-flight' | 'plain' = 'old-build', originalId = '';
  let onFlight: (() => Promise<void>) | null = null;
  const store = await createTuStore({ owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 }, ongoingWrite: true,
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => {
      if (req.kind === 'apply' && req.batch.commands.some(c => isOngoing(c.ops))) {
        // An older tab sent it first, rewritten: the server keeps a shape rejection under the original opId.
        if (phase === 'old-build') { phase = 'plain'; return backend.handle(OWNER, { kind: 'apply', batch: invalid(req.batch) }); }
        if (phase === 'in-flight' && req.batch.commands.some(c => c.ops.some(op => op.opId === originalId))) {
          phase = 'plain';
          const answer = backend.handle(OWNER, req);
          await onFlight?.();
          return answer;
        }
      }
      return backend.handle(OWNER, req);
    }, wait: async () => {} });
  const row = (id: string) => backend.inspectBackup(OWNER).rows.tasks.find(t => t.id === id)!;
  const id = newTaskId();
  await store.putTask(id, { title: '긴 보고서', do_unit: 'day', do_date: TODAY, sort_key: 'M' });
  await store.flush();
  await store.commitOps([start(id, row(id).seq)]);
  await store.flush();
  const held = store.getHeld();
  assert.equal(held[0].reason, 'shape');
  originalId = held[0].ops[0].opId;
  // While the originals are in flight, the user puts the task on 12/2.
  onFlight = () => store.commitOps([{ kind: 'task.move', id, base: row(id).seq, today: TODAY, to: { do_unit: 'day', do_date: '2026-12-02', do_time: null },
    sort_key: 'M', opId: newOpId(), at: CLOCK }]);
  phase = 'in-flight';
  await store.retryHeld(held[0].cmdId);
  await store.flush();
  await store.flush();
  const final = row(id);
  // 하는 중 모델 v2 (12/1): the date change lands last and keeps the marker.
  assert.deepEqual([final.do_unit, final.do_date, readOngoing(final.ext)?.mode], ['day', '2026-12-02', 'active']);
  assert.equal(store.getHeld().length, 0);
  store.close();
});
