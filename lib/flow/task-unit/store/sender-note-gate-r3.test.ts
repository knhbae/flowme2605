// Codex r2 P1 (11/28 batch r3): with the memo gate OFF a mixed [task.put, note.put] command waits on this device and holds
// back only the later changes of the same task. Changes of other tasks are sent, and server changes keep being pulled.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp, TuPutRow } from '../model/ops';
import { isTuPullResult, type TuOpenValue, type TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase, type Snapshot } from './idb';
import { localOp } from './memory-store';
import { enqueue, nextBatch } from './outbox';
import { acceptOpen } from './sender';

const owner = 'synthetic-note-gate-r3';
const today = '2026-11-28';
const now = Date.UTC(2026, 10, 28, 12, 0, 0);
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: { synthetic: true }, schemaVersion: 1 };
const place = { do_unit: 'day' as const, do_date: today, folder_id: null, parent_id: null, sort_key: 'K1' };

function makeStorage() {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}
const put = (id: string, title: string, at = now, row: Partial<TuPutRow> = {}): TuOp =>
  ({ kind: 'task.put', id, opId: newOpId(), at, row: { ...place, ...row, title } });
const note = (id: string, text: string, at = now): TuOp =>
  ({ kind: 'note.put', target: 'task', id, day: today, opId: newOpId(), at, expected: null, values: { note: text } });
const del = (id: string, at: number): TuOp => ({ kind: 'task.delete', id, opId: newOpId(), at, base: 0, deleteBatch: newCmdId() });

/** Another device writes a task straight to the server. */
function otherDevicePut(server: TuMemoryBackend, title: string): string {
  const id = newTaskId();
  const r = server.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', batchId: newBatchId(), deviceId: newDeviceId(), epoch: 1, cursor: 0,
    commands: [{ cmdId: newCmdId(), ops: [put(id, title, now, { sort_key: 'Z9' })] }] } });
  assert.equal(r.ok, true);
  return id;
}
function serverTasks(server: TuMemoryBackend) {
  const pulled = server.handle(owner, { kind: 'pull', cursor: 0, max: 500 });
  assert.ok(isTuPullResult(pulled) && pulled.ok);
  return new Map(pulled.value.rows.tasks.map(t => [t.id, t]));
}
const applied = (requests: TuRequest[]) => requests.flatMap(r => r.kind === 'apply' ? r.batch.commands.flatMap(c => c.ops.map(o => o.opId)) : []);
const storeOptions = (db: ReturnType<typeof memoryDatabase>, ls: ReturnType<typeof makeStorage>, progressNotesWrite: boolean,
  transport: (req: TuRequest) => Promise<unknown>) => ({
  owner, open, database: db, storage: ls, autoSync: false, progressNotesWrite, now: () => now + 10, wait: async () => {},
  online: () => true, tabs: {}, transport,
});

test('gate OFF (unassigned, assigned, earlier-version parked): another task is sent behind a held mixed note, the same task keeps its order, server changes are received', async () => {
  for (const mode of ['unassigned', 'assigned', 'legacy'] as const) {
    const server = new TuMemoryBackend([owner], () => now);
    const db = memoryDatabase({ durable: true });
    const ls = makeStorage();
    const t1 = newTaskId(), t2 = newTaskId();
    const putOp = put(t1, '메모 붙은 할 일'), noteOp = note(t1, '보류 메모'), delOp = del(t1, now + 1), put2 = put(t2, '별개 할 일', now + 2, { sort_key: 'K2' });
    await db.change('meta', s => {
      s.meta.deviceId = newDeviceId();
      acceptOpen(s, open, now);
      enqueue(s, [putOp, noteOp], now, false);
      if (mode !== 'unassigned') {
        const batch = nextBatch(s, now, true, true)!;
        assert.equal(batch.commands.length, 1);
        if (mode === 'legacy') s.meta.unconfirmedBatches = [batch];
      }
      enqueue(s, [delOp], now + 1, false);
      enqueue(s, [put2], now + 2, false);
    });
    const t3 = otherDevicePut(server, '다른 기기 할 일');

    const offRequests: TuRequest[] = [];
    const storeOff = await createTuStore(storeOptions(db, ls, false, async req => { offRequests.push(req); return server.handle(owner, req); }));
    try {
      await storeOff.flush();
      assert.deepEqual(applied(offRequests), [put2.opId], mode + ': only the other task is sent while the gate is OFF');
      const onServer = serverTasks(server);
      assert.equal(onServer.get(t2)?.title, '별개 할 일', mode);
      assert.equal(onServer.has(t1), false, mode + ': the held mixed command and its delete never reach the server');
      assert.ok(storeOff.getTasks().some(t => t.id === t3), mode + ': the other device\'s change is received');
      const snap: Snapshot = await db.read();
      assert.equal(snap.held.size, 0, mode + ': nothing is rejected');
      assert.equal(snap.meta.batch, null, mode);
      assert.equal(snap.meta.unconfirmedBatches?.length ?? 0, 0, mode);
      assert.deepEqual([...snap.outbox.values()].sort((a, b) => a.key - b.key).map(q => q.ops.map(o => o.opId)),
        [[putOp.opId, noteOp.opId], [delOp.opId]], mode + ': the mixed command and its delete wait whole, with their opIds');
      assert.ok(storeOff.localUnsentText().some(e => e.text.includes('보류 메모')), mode + ': the held note stays in the TXT');
      assert.notEqual(storeOff.getStatus().state, 'offline', mode);
    } finally {
      storeOff.close();
    }

    const onRequests: TuRequest[] = [];
    const storeOn = await createTuStore(storeOptions(db, ls, true, async req => { onRequests.push(req); return server.handle(owner, req); }));
    try {
      await storeOn.flush();
      assert.deepEqual(applied(onRequests), [putOp.opId, noteOp.opId, delOp.opId], mode + ': create → note → delete in order');
      const snap = await db.read();
      assert.equal(snap.outbox.size, 0, mode);
      assert.equal(snap.held.size, 0, mode);
      assert.notEqual(serverTasks(server).get(t1)?.deleted_at ?? null, null, mode + ': the task ends deleted');
    } finally {
      storeOn.close();
    }
  }
});

test('gate OFF: packing holds back the same task, its sub-tasks and the removal of its folder while other tasks go', async () => {
  const s = memoryDatabase({ durable: true });
  await s.change('meta', snap => {
    snap.meta.deviceId = newDeviceId();
    acceptOpen(snap, open, now);
    const folder = newFolderId(), t1 = newTaskId(), sub = newTaskId(), t2 = newTaskId(), t3 = newTaskId();
    const mixed = enqueue(snap, [put(t1, '폴더 안 할 일', now, { folder_id: folder }), note(t1, '메모')], now, false);
    const title = enqueue(snap, [{ kind: 'task.set', id: t1, opId: newOpId(), at: now + 1, base: 0, group: 'title', value: { title: '고친 제목' } }], now + 1, false);
    const child = enqueue(snap, [put(sub, '하위', now + 2, { parent_id: t1 })], now + 2, false);
    const other = enqueue(snap, [put(t2, '다른 할 일', now + 3, { folder_id: folder, sort_key: 'K3' })], now + 3, false);
    const removeFolder = enqueue(snap, [{ kind: 'folder.delete', id: folder, opId: newOpId(), at: now + 4, base: 0, withTasks: false, deleteBatch: newCmdId() }], now + 4, false);
    const noteOnly = enqueue(snap, [note(t3, '단독 메모', now + 5)], now + 5, false);
    const later = enqueue(snap, [put(t3, '나중 할 일', now + 6, { sort_key: 'K4' })], now + 6, false);
    const parent = newTaskId(), existingChild = newTaskId();
    assert.equal(localOp(snap, put(parent, '기존 상위 할 일'), now).result, 'applied');
    assert.equal(localOp(snap, put(existingChild, '기존 하위 할 일', now, { parent_id: parent }), now).result, 'applied');
    const childEdit = enqueue(snap, [
      { kind: 'task.set', id: existingChild, opId: newOpId(), at: now + 7, base: 0, group: 'title', value: { title: '하위 제목 수정' } },
      note(existingChild, '하위 메모', now + 7),
    ], now + 7, false);
    const parentDelete = enqueue(snap, [del(parent, now + 8)], now + 8, false);
    const batch = nextBatch(snap, now + 10, true, false);
    assert.ok(batch);
    assert.deepEqual(batch.commands.map(c => c.cmdId), [other.cmdId, later.cmdId], 'only independent commands are packed, in order');
    for (const q of [mixed, title, child, removeFolder, noteOnly, childEdit, parentDelete]) {
      assert.equal(snap.outbox.get(q.key)?.batchId, undefined);
    }
    assert.equal(snap.held.size, 0);

    // Gate ON: everything goes in the original order.
    snap.meta.batch = null;
    for (const [key, q] of snap.outbox) snap.outbox.set(key, { ...q, batchId: undefined });
    const all = nextBatch(snap, now + 20, true, true);
    assert.deepEqual(all?.commands.map(c => c.cmdId), [mixed, title, child, other, removeFolder, noteOnly, later, childEdit, parentDelete].map(q => q.cmdId));
  });
});

test('gate OFF: a purge never passes a held mixed note command', async () => {
  const s = memoryDatabase({ durable: true });
  await s.change('meta', snap => {
    snap.meta.deviceId = newDeviceId();
    acceptOpen(snap, open, now);
    const t1 = newTaskId(), t2 = newTaskId(), t3 = newTaskId();
    enqueue(snap, [put(t1, '메모 할 일'), note(t1, '메모')], now, false);
    const before = enqueue(snap, [put(t2, '앞 할 일', now + 1, { sort_key: 'K2' })], now + 1, false);
    enqueue(snap, [{ kind: 'trash.purge', id: 'all', opId: newOpId(), at: now + 2 }], now + 2, false);
    enqueue(snap, [put(t3, '뒤 할 일', now + 3, { sort_key: 'K3' })], now + 3, false);
    const batch = nextBatch(snap, now + 10, true, false);
    assert.deepEqual(batch?.commands.map(c => c.cmdId), [before.cmdId]);
  });
});

async function assertUnknownMixedBatchKeepsPulling(mode: 'partial' | 'network-error') {
  const server = new TuMemoryBackend([owner], () => now);
  const db = memoryDatabase({ durable: true });
  const ls = makeStorage();
  const t1 = newTaskId();
  const putOp = put(t1, '미확인 할 일'), noteOp = note(t1, '미확인 메모');
  let batchId = '';
  await db.change('meta', s => {
    s.meta.deviceId = newDeviceId();
    acceptOpen(s, open, now);
    enqueue(s, [putOp, noteOp], now, false);
    batchId = nextBatch(s, now, true, true)!.batchId;
  });
  const t3 = otherDevicePut(server, '다른 기기 할 일');
  const requests: TuRequest[] = [];
  const store = await createTuStore(storeOptions(db, ls, false, async req => {
    requests.push(req);
    if (req.kind === 'lookup') {
      if (mode === 'network-error') throw new Error('lookup unavailable');
      return { ok: true, value: { batchId: req.batchId, results: [{ opId: putOp.opId, result: 'applied', seq: 1 }] } };
    }
    return server.handle(owner, req);
  }));
  try {
    await store.flush();
    assert.equal(applied(requests).length, 0, 'unknown reachability never resends a changed batch');
    assert.ok(requests.some(r => r.kind === 'pull'), 'pull keeps running');
    assert.ok(store.getTasks().some(t => t.id === t3), 'the other device\'s change is received');
    const snap = await db.read();
    assert.equal(snap.meta.batch?.batchId, batchId);
    assert.equal(snap.outbox.size, 1);
    assert.deepEqual(snap.meta.batch?.commands[0].ops, [putOp, noteOp]);
    assert.notEqual(store.getStatus().state, 'offline');
  } finally {
    store.close();
  }
}

test('gate OFF: a partial receipt for a mixed batch preserves the batch and still pulls', async () => {
  await assertUnknownMixedBatchKeepsPulling('partial');
});

test('gate OFF: a failed lookup for a mixed batch preserves the batch and still pulls', async () => {
  await assertUnknownMixedBatchKeepsPulling('network-error');
});

test('gate OFF: with only held commands left, the cycle still pulls', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const db = memoryDatabase({ durable: true });
  const ls = makeStorage();
  const t1 = newTaskId();
  await db.change('meta', s => {
    s.meta.deviceId = newDeviceId();
    acceptOpen(s, open, now);
    enqueue(s, [put(t1, '혼합'), note(t1, '메모')], now, false);
    enqueue(s, [del(t1, now + 1)], now + 1, false);
  });
  const t3 = otherDevicePut(server, '다른 기기 할 일');
  const requests: TuRequest[] = [];
  const store = await createTuStore(storeOptions(db, ls, false, async req => { requests.push(req); return server.handle(owner, req); }));
  try {
    await store.flush();
    assert.equal(applied(requests).length, 0);
    assert.ok(requests.some(r => r.kind === 'pull'));
    assert.ok(store.getTasks().some(t => t.id === t3));
    assert.equal((await db.read()).outbox.size, 2);
  } finally {
    store.close();
  }
});
