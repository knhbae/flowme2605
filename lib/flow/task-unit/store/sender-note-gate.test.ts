import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId } from '../model/ids';
import type { TuBatch, TuOp } from '../model/ops';
import { isTuPullResult, type TuOpenValue, type TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { enqueue, nextBatch } from './outbox';
import { acceptOpen } from './sender';

const owner = 'synthetic-note-gate';
const today = '2026-11-28';
const now = Date.UTC(2026, 10, 28, 12, 0, 0);
const open: TuOpenValue = {
  exists: true,
  state: 'moved',
  epoch: 1,
  seq: 0,
  purgeFloor: 0,
  settings: { synthetic: true },
  schemaVersion: 1,
};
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

test('gate OFF: confirmed-unreached batch containing note.put splits so normal ops sync, while note stays parked and syncs once gate turns ON', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const db = memoryDatabase({ durable: true });
  const ls = makeStorage();
  const t1 = newTaskId();
  const t2 = newTaskId();
  const putOp: TuOp = { kind: 'task.put', id: t1, opId: newOpId(), at: now, row: { ...place, title: '첫 할 일' } };
  const noteOp: TuOp = {
    kind: 'note.put',
    target: 'task',
    id: t1,
    day: today,
    opId: newOpId(),
    at: now,
    expected: null,
    values: { note: '게이트 오프 메모' },
  };
  const setOp: TuOp = { kind: 'task.set', id: t1, opId: newOpId(), at: now + 1, base: 0, group: 'title', value: { title: '첫 할 일 수정' } };

  // Simulate an older parked unconfirmed batch that had both normal ops and a note.put, never reaching the server.
  await db.change('meta', s => {
    s.meta.deviceId = newDeviceId();
    acceptOpen(s, open, now);
    const q1 = enqueue(s, [putOp], now, false);
    const q2 = enqueue(s, [noteOp], now, false);
    const q3 = enqueue(s, [setOp], now, false);
    const parked = nextBatch(s, now, true, true)!;
    assert.equal(parked.commands.length, 3);
    s.meta.unconfirmedBatches = [parked];
    assert.ok(q1 && q2 && q3);
  });

  const sentRequests: TuRequest[] = [];
  const storeOff = await createTuStore({
    owner,
    open,
    database: db,
    storage: ls,
    autoSync: false,
    progressNotesWrite: false,
    now: () => now,
    wait: async () => {},
    online: () => true,
    tabs: {},
    transport: async req => {
      sentRequests.push(req);
      return server.handle(owner, req);
    },
  });
  try {
    // Queue another normal task while gate is OFF.
    await storeOff.putTask(t2, { ...place, sort_key: 'K2', title: '나중 할 일' });
    await storeOff.flush();

    // Non-note ops reached the server in order and status is not stuck offline.
    const pulled = server.handle(owner, { kind: 'pull', cursor: 0, max: 100 });
    assert.equal(isTuPullResult(pulled) && pulled.ok, true);
    if (isTuPullResult(pulled) && pulled.ok) {
      const titles = new Map(pulled.value.rows.tasks.map(t => [t.id, t.title]));
      assert.equal(titles.get(t1), '첫 할 일 수정');
      assert.equal(titles.get(t2), '나중 할 일');
      assert.equal(pulled.value.rows.recordNotes?.length ?? 0, 0, 'note.put must not be sent while gate is OFF');
    }

    // Original opIds were preserved in the split batch, and note.put remains on device and in localUnsentText().
    const applyReqs = sentRequests.filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply');
    const appliedOpIds = applyReqs.flatMap(r => r.batch.commands.flatMap(c => c.ops.map(o => o.opId)));
    assert.ok(appliedOpIds.includes(putOp.opId));
    assert.ok(appliedOpIds.includes(setOp.opId));
    assert.equal(appliedOpIds.includes(noteOp.opId), false);

    const snapOff = await db.read();
    assert.equal(snapOff.meta.unconfirmedBatches?.length ?? 0, 0);
    assert.equal(snapOff.meta.batch, null);
    assert.equal(snapOff.outbox.size, 1);
    const parkedRemaining = [...snapOff.outbox.values()][0];
    assert.equal(parkedRemaining.ops[0]?.opId, noteOp.opId);
    assert.equal(parkedRemaining.batchId, undefined);
    assert.ok(storeOff.localUnsentText().some(e => e.text.includes('게이트 오프 메모')));
    assert.notEqual(storeOff.getStatus().state, 'offline');
  } finally {
    storeOff.close();
  }

  // Turn gate ON later -> parked note.put syncs cleanly to server.
  const storeOn = await createTuStore({
    owner,
    open,
    database: db,
    storage: ls,
    autoSync: false,
    progressNotesWrite: true,
    now: () => now,
    wait: async () => {},
    online: () => true,
    tabs: {},
    transport: async req => server.handle(owner, req),
  });
  try {
    await storeOn.flush();
    const snapOn = await db.read();
    assert.equal(snapOn.outbox.size, 0);
    const pulled = server.handle(owner, { kind: 'pull', cursor: 0, max: 100 });
    assert.equal(isTuPullResult(pulled) && pulled.ok, true);
    if (isTuPullResult(pulled) && pulled.ok) {
      assert.equal(pulled.value.rows.recordNotes?.length, 1);
      assert.equal(pulled.value.rows.recordNotes?.[0]?.fields.note, '게이트 오프 메모');
    }
  } finally {
    storeOn.close();
  }
});

test('gate OFF: unknown reachability (lookup network error or incomplete receipt) never splits the original batch', async () => {
  for (const mode of ['network-error', 'incomplete-receipt'] as const) {
    const db = memoryDatabase({ durable: true });
    const ls = makeStorage();
    const t1 = newTaskId();
    const putOp: TuOp = { kind: 'task.put', id: t1, opId: newOpId(), at: now, row: { ...place, title: '보류 할 일' } };
    const noteOp: TuOp = {
      kind: 'note.put',
      target: 'task',
      id: t1,
      day: today,
      opId: newOpId(),
      at: now,
      expected: null,
      values: { note: '미확인 메모' },
    };
    let originalBatch!: TuBatch;
    await db.change('meta', s => {
      s.meta.deviceId = newDeviceId();
      acceptOpen(s, open, now);
      enqueue(s, [putOp], now, false);
      enqueue(s, [noteOp], now, false);
      originalBatch = nextBatch(s, now, true, true)!;
      s.meta.unconfirmedBatches = [originalBatch];
    });

    const applies: TuBatch[] = [];
    const store = await createTuStore({
      owner,
      open,
      database: db,
      storage: ls,
      autoSync: false,
      progressNotesWrite: false,
      now: () => now,
      wait: async () => {},
      online: () => true,
      tabs: {},
      transport: async req => {
        if (req.kind === 'lookup') {
          if (mode === 'network-error') throw new Error('network timeout');
          return { ok: true, value: { batchId: req.batchId, results: [{ opId: putOp.opId, result: 'applied', seq: 1 }] } };
        }
        if (req.kind === 'apply') applies.push(req.batch);
        throw new Error('unexpected request: ' + req.kind);
      },
    });
    try {
      await store.flush();
      assert.equal(applies.length, 0, mode + ': must not apply split batch when reachability is unknown');
      const snap = await db.read();
      assert.equal(snap.meta.batch?.batchId, originalBatch.batchId);
      assert.equal(snap.meta.unconfirmedBatches?.length, 1);
      assert.equal(snap.meta.unconfirmedBatches?.[0]?.batchId, originalBatch.batchId);
      assert.equal(snap.outbox.size, 2);
    } finally {
      store.close();
    }
  }
});

test('gate OFF: splitting an unreached note batch never steals or reorders a later unconfirmed delete/restore sequence', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const db = memoryDatabase({ durable: true });
  const ls = makeStorage();
  const deviceId = newDeviceId();
  const t1 = newTaskId();
  const seedPut: TuOp = { kind: 'task.put', id: t1, opId: newOpId(), at: now, row: { ...place, title: '삭제 후 복구' } };
  // Seed t1 on server.
  const seeded = server.handle(owner, {
    kind: 'apply',
    batch: { schema: 'flowme-tu-batch/1', batchId: newBatchId(), deviceId, epoch: 1, cursor: 0, commands: [{ cmdId: newCmdId(), ops: [seedPut] }] },
  });
  assert.equal(seeded.ok, true);

  const noteOp: TuOp = {
    kind: 'note.put',
    target: 'task',
    id: t1,
    day: today,
    opId: newOpId(),
    at: now + 1,
    expected: null,
    values: { note: '앞선 배치 메모' },
  };
  const delOp: TuOp = { kind: 'task.delete', id: t1, opId: newOpId(), at: now + 2, base: 1, deleteBatch: newCmdId() };
  const restoreOp: TuOp = { kind: 'task.restore', id: t1, opId: newOpId(), at: now + 3 };

  let batchB1!: TuBatch;
  let batchB2!: TuBatch;
  await db.change('meta', s => {
    s.meta.deviceId = deviceId;
    acceptOpen(s, { ...open, seq: 1 }, now);
    const qNote = enqueue(s, [noteOp], now + 1, false);
    const qDel = enqueue(s, [delOp], now + 2, false);
    enqueue(s, [restoreOp], now + 3, false);

    batchB1 = {
      schema: 'flowme-tu-batch/1',
      batchId: newBatchId(),
      deviceId,
      epoch: 1,
      cursor: 1,
      commands: [{ cmdId: qNote.cmdId, ops: qNote.ops }],
    };
    batchB2 = {
      schema: 'flowme-tu-batch/1',
      batchId: newBatchId(),
      deviceId,
      epoch: 1,
      cursor: 1,
      commands: [{ cmdId: qDel.cmdId, ops: qDel.ops }],
    };
    s.outbox.set(qNote.key, { ...qNote, batchId: batchB1.batchId });
    s.outbox.set(qDel.key, { ...qDel, batchId: batchB2.batchId });
    s.meta.batch = batchB1;
    s.meta.unconfirmedBatches = [batchB1, batchB2];
  });

  // B2 actually already reached the server before reload, while B1 did not!
  const b2OnServer = server.handle(owner, { kind: 'apply', batch: batchB2 });
  assert.equal(b2OnServer.ok, true);

  const order: string[] = [];
  const store = await createTuStore({
    owner,
    open: { ...open, seq: 1 },
    database: db,
    storage: ls,
    autoSync: false,
    progressNotesWrite: false,
    now: () => now + 10,
    wait: async () => {},
    online: () => true,
    tabs: {},
    transport: async req => {
      if (req.kind === 'lookup') order.push('lookup:' + (req.batchId === batchB1.batchId ? 'B1' : req.batchId === batchB2.batchId ? 'B2' : 'other'));
      if (req.kind === 'apply') order.push('apply:' + req.batch.commands.flatMap(c => c.ops.map(o => o.kind)).join(','));
      return server.handle(owner, req);
    },
  });
  try {
    await store.flush();
    // B1 looked up (absent -> split/parked), then B2 looked up (found -> acked), THEN restore applied!
    assert.deepEqual(order, ['lookup:B1', 'lookup:B2', 'apply:task.restore']);

    const pulled = server.handle(owner, { kind: 'pull', cursor: 0, max: 100 });
    assert.equal(isTuPullResult(pulled) && pulled.ok, true);
    if (isTuPullResult(pulled) && pulled.ok) {
      const task = pulled.value.rows.tasks.find(t => t.id === t1);
      assert.ok(task);
      assert.equal(task.deleted_at, null, 'restore ran strictly after delete was confirmed');
    }
  } finally {
    store.close();
  }
});

test('gate OFF: unreached batch with mixed [task.put, note.put] stays intact so later task.delete never overtakes it', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const db = memoryDatabase({ durable: true });
  const ls = makeStorage();
  const deviceId = newDeviceId();
  const t1 = newTaskId();
  const putOp: TuOp = { kind: 'task.put', id: t1, opId: newOpId(), at: now, row: { ...place, title: '혼합 명령 할 일' } };
  const noteOp: TuOp = {
    kind: 'note.put',
    target: 'task',
    id: t1,
    day: today,
    opId: newOpId(),
    at: now,
    expected: null,
    values: { note: '같은 명령 메모' },
  };
  const delOp: TuOp = { kind: 'task.delete', id: t1, opId: newOpId(), at: now + 5, base: 0, deleteBatch: newCmdId() };

  let mixedBatch!: TuBatch;
  await db.change('meta', s => {
    s.meta.deviceId = deviceId;
    acceptOpen(s, open, now);
    enqueue(s, [putOp, noteOp], now, false);
    mixedBatch = nextBatch(s, now, true, true)!;
    s.meta.unconfirmedBatches = [mixedBatch];
    enqueue(s, [delOp], now + 5, false);
  });

  const appliedWhileOff: TuBatch[] = [];
  const storeOff = await createTuStore({
    owner,
    open,
    database: db,
    storage: ls,
    autoSync: false,
    progressNotesWrite: false,
    now: () => now + 10,
    wait: async () => {},
    online: () => true,
    tabs: {},
    transport: async req => {
      if (req.kind === 'apply') appliedWhileOff.push(req.batch);
      return server.handle(owner, req);
    },
  });
  try {
    await storeOff.flush();
    assert.equal(appliedWhileOff.length, 0, 'must not split or send task.delete ahead of mixed [task.put, note.put]');
    const snapOff = await db.read();
    assert.equal(snapOff.held.size, 0, 'task.delete must not be rejected as missing');
    assert.equal(snapOff.outbox.size, 2);
    // r3: a confirmed-unreached mixed batch goes back to the queue whole (same opIds); it and its delete wait on this device.
    assert.equal(snapOff.meta.batch, null);
    assert.equal(snapOff.meta.unconfirmedBatches?.length ?? 0, 0);
    assert.ok([...snapOff.outbox.values()].every(q => q.batchId === undefined));
  } finally {
    storeOff.close();
  }

  const appliedOrder: string[][] = [];
  const storeOn = await createTuStore({
    owner,
    open,
    database: db,
    storage: ls,
    autoSync: false,
    progressNotesWrite: true,
    now: () => now + 20,
    wait: async () => {},
    online: () => true,
    tabs: {},
    transport: async req => {
      if (req.kind === 'apply') appliedOrder.push(req.batch.commands.flatMap(c => c.ops.map(o => o.kind)));
      return server.handle(owner, req);
    },
  });
  try {
    await storeOn.flush();
    assert.deepEqual(appliedOrder.flat(), ['task.put', 'note.put', 'task.delete']);
    const snapOn = await db.read();
    assert.equal(snapOn.outbox.size, 0);
    assert.equal(snapOn.held.size, 0);
    const pulled = server.handle(owner, { kind: 'pull', cursor: 0, max: 100 });
    assert.equal(isTuPullResult(pulled) && pulled.ok, true);
    if (isTuPullResult(pulled) && pulled.ok) {
      const task = pulled.value.rows.tasks.find(t => t.id === t1);
      assert.ok(task, 'task was created before delete');
      assert.notEqual(task.deleted_at, null, 'task ended deleted after ON resume');
    }
  } finally {
    storeOn.close();
  }
});

test('gate OFF: unbatched mixed [task.put, note.put] in outbox holds later task.delete behind it until gate turns ON', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const db = memoryDatabase({ durable: true });
  const ls = makeStorage();
  const deviceId = newDeviceId();
  const t1 = newTaskId();
  const putOp: TuOp = { kind: 'task.put', id: t1, opId: newOpId(), at: now, row: { ...place, title: '미배정 혼합' } };
  const noteOp: TuOp = {
    kind: 'note.put',
    target: 'task',
    id: t1,
    day: today,
    opId: newOpId(),
    at: now,
    expected: null,
    values: { note: '미배정 메모' },
  };
  const delOp: TuOp = { kind: 'task.delete', id: t1, opId: newOpId(), at: now + 5, base: 0, deleteBatch: newCmdId() };

  await db.change('meta', s => {
    s.meta.deviceId = deviceId;
    acceptOpen(s, open, now);
    enqueue(s, [putOp, noteOp], now, false);
    enqueue(s, [delOp], now + 5, false);
  });

  const storeOff = await createTuStore({
    owner,
    open,
    database: db,
    storage: ls,
    autoSync: false,
    progressNotesWrite: false,
    now: () => now + 10,
    wait: async () => {},
    online: () => true,
    tabs: {},
    transport: async req => server.handle(owner, req),
  });
  try {
    await storeOff.flush();
    const snapOff = await db.read();
    assert.equal(snapOff.outbox.size, 2, 'both mixed command and dependent delete remain queued');
    assert.equal(snapOff.held.size, 0);
  } finally {
    storeOff.close();
  }

  const storeOn = await createTuStore({
    owner,
    open,
    database: db,
    storage: ls,
    autoSync: false,
    progressNotesWrite: true,
    now: () => now + 20,
    wait: async () => {},
    online: () => true,
    tabs: {},
    transport: async req => server.handle(owner, req),
  });
  try {
    await storeOn.flush();
    const snapOn = await db.read();
    assert.equal(snapOn.outbox.size, 0);
    assert.equal(snapOn.held.size, 0);
    const pulled = server.handle(owner, { kind: 'pull', cursor: 0, max: 100 });
    assert.equal(isTuPullResult(pulled) && pulled.ok, true);
    if (isTuPullResult(pulled) && pulled.ok) {
      const task = pulled.value.rows.tasks.find(t => t.id === t1);
      assert.ok(task);
      assert.notEqual(task.deleted_at, null);
    }
  } finally {
    storeOn.close();
  }
});
