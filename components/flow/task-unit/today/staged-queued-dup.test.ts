import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuOp } from '@/lib/flow/task-unit/model/schema';
import type { TuStore } from '@/lib/flow/task-unit/model/store-port';
import { drainStagedDetailOps, stageDetailOp, releaseInFlightDetailOp } from './detail-autosave';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}

test('a staged note whose op id is already queued is cleared, not committed a second time', async () => {
  const storage = memoryStorage();
  const committed: TuOp[][] = [];
  const queued = new Set<string>();
  const noteA = { kind: 'note.put', target: 'task', id: 'task-a', day: '2026-11-29', at: 1, opId: 'op-a', expected: null, values: { note: '첫 메모' } } as unknown as TuOp;
  const store = {
    deviceId: 'device-1', owner: 'owner-1', readOnly: false, durable: true,
    getHeld: () => [], getRepeats: () => [], getTask: () => undefined,
    // the screen already shows the newer note B, so the version check alone would miss A
    getRecordNotes: () => [{ target: 'task', id: 'task-a', day: '2026-11-29', version: 'op-b', note: '둘째 메모' }],
    hasLocalOp: (opId: string) => queued.has(opId),
    commitOps: async (ops: readonly TuOp[]) => { committed.push([...ops]); },
  } as unknown as TuStore;
  stageDetailOp(store, noteA, undefined, storage);
  releaseInFlightDetailOp(store, 'op-a');
  queued.add('op-a');
  const replayed = await drainStagedDetailOps(store, storage, true, true);
  assert.equal(replayed, 0);
  assert.equal(committed.length, 0);
});
