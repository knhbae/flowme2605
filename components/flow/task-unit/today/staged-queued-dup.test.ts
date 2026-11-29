import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuOp } from '@/lib/flow/task-unit/model/ops';
import type { TuStore } from '@/lib/flow/task-unit/model/store-port';
import { drainStagedDetailOps, readStagedDetailOps, stageDetailOp, releaseInFlightDetailOp } from './detail-autosave';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}

function setup(state: () => 'queued' | 'pending' | null) {
  const storage = memoryStorage();
  const committed: TuOp[][] = [];
  const noteA = { kind: 'note.put', target: 'task', id: 'task-a', day: '2026-11-29', at: 1, opId: 'op-a', expected: null, values: { note: '첫 메모' } } as unknown as TuOp;
  const store = {
    deviceId: 'device-1', owner: 'owner-1', readOnly: false, durable: true,
    getHeld: () => [], getRepeats: () => [], getTask: () => undefined,
    // the screen already shows the newer note B, so the version check alone would miss A
    getRecordNotes: () => [{ target: 'task', id: 'task-a', day: '2026-11-29', version: 'op-b', note: '둘째 메모' }],
    localOpState: (opId: string) => (opId === 'op-a' ? state() : null),
    commitOps: async (ops: readonly TuOp[]) => { committed.push([...ops]); },
  } as unknown as TuStore;
  stageDetailOp(store, noteA, undefined, storage);
  releaseInFlightDetailOp(store, 'op-a');
  return { store, storage, committed };
}

test('a staged note whose op id is already queued is cleared, not committed a second time', async () => {
  const { store, storage, committed } = setup(() => 'queued');
  assert.equal(await drainStagedDetailOps(store, storage, true, true), 0);
  assert.equal(committed.length, 0);
  assert.equal(readStagedDetailOps('device-1', storage, 'owner-1').length, 0);
});

test('a staged note whose local commit is still in flight is kept and not written again', async () => {
  let state: 'queued' | 'pending' | null = 'pending';
  const { store, storage, committed } = setup(() => state);
  assert.equal(await drainStagedDetailOps(store, storage, true, true), 0);
  assert.equal(committed.length, 0, 'no second write while the first commit runs');
  assert.equal(readStagedDetailOps('device-1', storage, 'owner-1').length, 1, 'staged copy survives in case that commit fails');
  state = null; // the in-flight commit failed: nothing queued
  assert.equal(await drainStagedDetailOps(store, storage, true, true), 1);
  assert.equal(committed.length, 1, 'the staged copy is replayed once');
});
