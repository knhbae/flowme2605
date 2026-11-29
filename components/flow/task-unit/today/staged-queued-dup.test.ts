import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuOp } from '@/lib/flow/task-unit/model/ops';
import type { TuStore } from '@/lib/flow/task-unit/model/store-port';
import { drainStagedDetailOps, readStagedDetailOps, setStagedPageAliveCheck, stageDetailOp, releaseInFlightDetailOp } from './detail-autosave';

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

test('another open tab that is still committing the staged note keeps it; it is recovered once that tab is gone', async () => {
  const storage = memoryStorage();
  const committed: TuOp[][] = [];
  const noteA = { kind: 'note.put', target: 'task', id: 'task-a', day: '2026-11-29', at: 1, opId: 'op-a', expected: null, values: { note: '첫 메모' } } as unknown as TuOp;
  const tabB = { deviceId: 'device-1', owner: 'owner-1', readOnly: false, durable: true, getHeld: () => [], getRepeats: () => [], getTask: () => undefined,
    getRecordNotes: () => [], localOpState: () => null,
    commitOps: async (ops: readonly TuOp[]) => { committed.push([...ops]); } } as unknown as TuStore;
  // tab A (another page) staged it and is committing
  storage.setItem('flowme:v4:detail-pending:owner-1:device-1', JSON.stringify([{ op: noteA, inflightBy: 'page-A' }]));
  let aliveA = true;
  setStagedPageAliveCheck(async id => id === 'page-A' && aliveA);
  try {
    assert.equal(await drainStagedDetailOps(tabB, storage, true, true), 0, 'tab B waits while tab A is open and committing');
    assert.equal(committed.length, 0);
    aliveA = false; // tab A was closed or killed before its commit finished
    assert.equal(await drainStagedDetailOps(tabB, storage, true, true), 1, 'tab B recovers it once');
    assert.equal(committed.length, 1);
  } finally { setStagedPageAliveCheck(); }
});
test('a note still on screen after a failed commit is replayed, not treated as saved', async () => {
  const storage = memoryStorage();
  const committed: TuOp[][] = [];
  const noteA = { kind: 'note.put', target: 'task', id: 'task-a', day: '2026-11-29', at: 1, opId: 'op-a', expected: null, values: { note: '첫 메모' } } as unknown as TuOp;
  const store = { deviceId: 'device-1', owner: 'owner-1', readOnly: false, durable: true, getHeld: () => [], getRepeats: () => [], getTask: () => undefined,
    getRecordNotes: () => [{ target: 'task', id: 'task-a', day: '2026-11-29', version: 'op-a', note: '첫 메모' }], localOpState: () => null,
    commitOps: async (ops: readonly TuOp[]) => { committed.push([...ops]); } } as unknown as TuStore;
  stageDetailOp(store, noteA, undefined, storage);
  releaseInFlightDetailOp(store, 'op-a');
  assert.equal(await drainStagedDetailOps(store, storage, true, true), 1);
  assert.equal(committed.length, 1);
});

test('closing the sheet while its commit is pending does not let another open tab replay the note', async () => {
  const storage = memoryStorage();
  const committed: TuOp[][] = [];
  const noteA = { kind: 'note.put', target: 'task', id: 'task-a', day: '2026-11-29', at: 1, opId: 'op-a', expected: null, values: { note: '첫 메모' } } as unknown as TuOp;
  const tabA = { deviceId: 'device-1', owner: 'owner-1', readOnly: false, durable: true, getHeld: () => [], getRepeats: () => [], getTask: () => undefined,
    getRecordNotes: () => [], localOpState: () => 'pending', commitOps: async () => {} } as unknown as TuStore;
  stageDetailOp(tabA, noteA, undefined, storage);
  releaseInFlightDetailOp(tabA, 'op-a'); // the sheet closes while the commit is still running
  const marked = readStagedDetailOps('device-1', storage, 'owner-1')[0];
  assert.ok(marked.inflightBy, 'the page mark stays after the sheet closes');
  // another tab sees this page still open
  const tabB = { deviceId: 'device-1', owner: 'owner-1', readOnly: false, durable: true, getHeld: () => [], getRepeats: () => [], getTask: () => undefined,
    getRecordNotes: () => [], localOpState: () => null, commitOps: async (ops: readonly TuOp[]) => { committed.push([...ops]); } } as unknown as TuStore;
  storage.setItem('flowme:v4:detail-pending:owner-1:device-1', JSON.stringify([{ ...marked, inflightBy: 'page-A' }]));
  setStagedPageAliveCheck(async id => id === 'page-A');
  try {
    assert.equal(await drainStagedDetailOps(tabB, storage, true, true), 0);
    assert.equal(committed.length, 0);
  } finally { setStagedPageAliveCheck(); }
});
