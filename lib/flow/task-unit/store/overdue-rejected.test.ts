import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCommand } from '../actions/commands';
import { overdueMoveOps, watchOverdueRejection } from '../compute/overdue';
import { newOpId, newTaskId, newTimeBlockId } from '../model/ids';
import type { TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';

const owner = 'overdue-rejected-synthetic';
const yesterday = '2026-12-06';
const today = '2026-12-07';
const now = Date.parse(today + 'T01:00:00.000Z');

async function setup(intercept?: (req: TuRequest, fallback: () => unknown) => unknown) {
  const backend = new TuMemoryBackend([owner], () => now);
  const opened = backend.handle(owner, { kind: 'open' });
  assert(opened.ok);
  const local = new Map<string, string>();
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    open: opened.value as never,
    now: () => now,
    timeBlocksWrite: true,
    storage: {
      getItem: k => local.get(k) ?? null,
      setItem: (k, v) => { local.set(k, v); },
      removeItem: k => { local.delete(k); },
    },
    transport: async req => {
      const fallback = () => backend.handle(owner, req);
      return intercept ? intercept(req, fallback) : fallback();
    },
    wait: async () => {},
  });
  await store.flush();
  return { backend, store };
}

test('overdue move rejected with HTTP 400 invalid: discarding held rolls back date AND clears stale invalid stop error', async () => {
  let rejectMove = false;
  const { backend, store } = await setup((req, fallback) => {
    if (rejectMove && req.kind === 'apply') return { ok: false, reason: 'invalid' };
    return fallback();
  });
  try {
    const id = newTaskId();
    await store.putTask(id, {
      title: '밀린 보고서',
      do_unit: 'day',
      do_date: yesterday,
      do_time: '10:00',
      folder_id: null,
      parent_id: null,
      sort_key: 'M',
    });
    await store.flush();

    rejectMove = true;
    const ops = overdueMoveOps(store.getTask(id)!, { do_unit: 'day', do_date: today, do_time: '10:00' }, today);
    await store.commitOps(checkCommand(ops));
    assert.equal(store.getTask(id)!.do_date, today, 'optimistic date applied locally');
    await store.flush();

    // Server rejected the batch with invalid; command is held.
    assert.equal(store.getHeld().length, 1);
    const heldId = store.getHeld()[0].cmdId;

    // Rollback discards the rejected held command.
    await store.discardHeld(heldId);

    // Date matches the server AND no stale invalid error remains!
    const serverDate = backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date;
    assert.equal(serverDate, yesterday);
    assert.equal(store.getTask(id)!.do_date, yesterday, 'row date agrees with server after rollback');
    assert.equal(store.getHeld().length, 0);
    assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 }, 'no stale invalid error left after discarding rejected command');

    // Subsequent valid overdue move syncs normally without being blocked by stale stop='invalid'.
    rejectMove = false;
    const retryOps = overdueMoveOps(store.getTask(id)!, { do_unit: 'day', do_date: today, do_time: '10:00' }, today);
    await store.commitOps(checkCommand(retryOps));
    await store.flush();
    assert.equal(store.getTask(id)!.do_date, today);
    assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date, today);
    assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 });
  } finally {
    store.close();
  }
});

test('overdue move with time block rejected by server: rollback restores both server date and time block cleanly', async () => {
  let rejectMove = false;
  const { backend, store } = await setup((req, fallback) => {
    if (rejectMove && req.kind === 'apply') return { ok: false, reason: 'invalid' };
    return fallback();
  });
  try {
    const id = newTaskId();
    const blockId = newTimeBlockId();
    await store.putTask(id, {
      title: '밀린 일정',
      do_unit: 'day',
      do_date: yesterday,
      do_time: '10:00',
      folder_id: null,
      parent_id: null,
      sort_key: 'M',
    });
    await store.flush();
    await store.commitOps([{
      kind: 'block.put',
      id: blockId,
      opId: newOpId(),
      at: now,
      target: 'task',
      targetId: id,
      day: yesterday,
      start: 720,
      minutes: 60,
    }]);
    await store.flush();

    rejectMove = true;
    const ops = overdueMoveOps(
      store.getTask(id)!,
      { do_unit: 'day', do_date: today, do_time: '10:00' },
      today,
      store.getTimeBlocks?.(),
    );
    assert.deepEqual(ops.map(o => o.kind), ['task.move', 'block.delete']);
    await store.commitOps(checkCommand(ops));
    await store.flush();

    assert.equal(store.getHeld().length, 1);
    await store.discardHeld(store.getHeld()[0].cmdId);

    assert.equal(store.getTask(id)!.do_date, yesterday);
    assert.equal(store.getTimeBlocks?.().find(b => b.id === blockId)?.deleted_at, null);
    assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 });
    assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date, yesterday);
  } finally {
    store.close();
  }
});

test('watchOverdueRejection rolls back rejected overdue move (invalid & per-op rejected) so date matches server with no stale error', async () => {
  for (const mode of ['invalid', 'op-rejected'] as const) {
    let rejectMove = false;
    const { backend, store } = await setup((req, fallback) => {
      if (rejectMove && req.kind === 'apply') {
        if (mode === 'invalid') return { ok: false, reason: 'invalid' };
        const opIds = req.batch.commands.flatMap(c => c.ops.map(o => o.opId));
        return {
          ok: true,
          value: {
            epoch: 1,
            seq: 1,
            results: opIds.map(opId => ({ opId, result: 'rejected', reason: 'today' })),
            changed: { tasks: [], folders: [], dayRecords: [] },
            pullNeeded: false,
            conflicts: [],
          },
        };
      }
      return fallback();
    });
    try {
      const id = newTaskId();
      await store.putTask(id, {
        title: '밀린 일 ' + mode,
        do_unit: 'day',
        do_date: yesterday,
        do_time: null,
        folder_id: null,
        parent_id: null,
        sort_key: 'M',
      });
      await store.flush();

      rejectMove = true;
      const ops = overdueMoveOps(store.getTask(id)!, { do_unit: 'day', do_date: today, do_time: null }, today);
      await store.commitOps(checkCommand(ops));
      const watching = watchOverdueRejection(store, ops.map(o => o.opId), [...new Set(ops.map(o => o.id))]);
      await store.flush();

      const outcome = await watching;
      assert.equal(outcome, 'rejected');
      assert.equal(store.getTask(id)!.do_date, yesterday, 'row reverts to server date');
      assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date, yesterday);
      assert.equal(store.getHeld().length, 0);
      assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 });
    } finally {
      store.close();
    }
  }
});

test('watchOverdueRejection does not roll back when server is temporarily unavailable (503/offline) and settles once synced', async () => {
  let unavailable = false;
  const { backend, store } = await setup((req, fallback) => {
    if (unavailable && req.kind === 'apply') return { ok: false, reason: 'unavailable' };
    return fallback();
  });
  try {
    const id = newTaskId();
    await store.putTask(id, {
      title: '오프라인 밀린 일',
      do_unit: 'day',
      do_date: yesterday,
      do_time: null,
      folder_id: null,
      parent_id: null,
      sort_key: 'M',
    });
    await store.flush();

    unavailable = true;
    const ops = overdueMoveOps(store.getTask(id)!, { do_unit: 'day', do_date: today, do_time: null }, today);
    await store.commitOps(checkCommand(ops));
    const watching = watchOverdueRejection(store, ops.map(o => o.opId), [id]);
    await store.flush();

    assert.equal(store.getTask(id)!.do_date, today, 'queued move stays intact while offline');
    assert.equal(store.getHeld().length, 0);

    unavailable = false;
    await store.flush();
    assert.equal(await watching, 'settled');
    assert.equal(store.getTask(id)!.do_date, today);
    assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date, today);
  } finally {
    store.close();
  }
});
