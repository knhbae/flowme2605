import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCommand } from '../actions/commands';
import { overdueMoveOps, watchOverdueRejection } from '../compute/overdue';
import { newOpId, newTaskId, newTimeBlockId } from '../model/ids';
import type { TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { journalKey } from './line-journal';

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
  return { backend, store, local };
}

const atYesterday = { do_unit: 'day' as const, do_date: yesterday, do_time: null, folder_id: null, parent_id: null, sort_key: 'M' };
const toToday = { do_unit: 'day' as const, do_date: today, do_time: null };

test('a refusal with changed rows restores the server date even when row listeners fire before status listeners', async () => {
  const id = newTaskId(), other = newTaskId();
  let reject = false;
  const { store } = await setup((req, fallback) => {
    if (!reject || req.kind !== 'apply') return fallback();
    const latest = { ...store.getConfirmedTask!(id)!, do_date: '2026-12-04', seq: 3 };
    const updated = { ...store.getConfirmedTask!(other)!, title: '다른 기기에서 변경', seq: 4 };
    return { ok: true, value: {
      epoch: 1, seq: 4, pullNeeded: false, conflicts: [],
      results: [{ opId: req.batch.commands[0].ops[0].opId, result: 'rejected', reason: 'today' }],
      changed: { tasks: [latest, updated], folders: [], dayRecords: [] },
    } };
  });
  try {
    await store.putTask(id, { ...atYesterday, title: '이동' });
    await store.putTask(other, { ...atYesterday, title: '다른 행' });
    await store.flush();
    reject = true;
    const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
    await store.commitOps(ops);
    const watching = watchOverdueRejection(store, [ops[0].opId], [id]);
    await store.flush();
    assert.equal(await watching, 'rejected');
    assert.equal(store.getConfirmedTask!(id)?.do_date, '2026-12-04');
    assert.equal(store.getTask(id)?.do_date, '2026-12-04');
    assert.equal(store.getTask(other)?.title, '다른 기기에서 변경');
    assert.equal(store.getHeld().length, 0);
  } finally { store.close(); }
});

for (const mode of ['invalid', 'rejected'] as const) test(mode + ' move skips its queued inverse and block restore, preserving later edits and IME', async () => {
  const id = newTaskId(), other = newTaskId(), block = newTimeBlockId();
  const sent: string[][] = [];
  let reject = false;
  const { store, backend, local } = await setup((req, fallback) => {
    if (req.kind === 'apply') {
      sent.push(req.batch.commands.flatMap(c => c.ops.map(op => op.kind === 'task.set' ? op.group : op.kind)));
      if (reject) {
        reject = false;
        if (mode === 'invalid') return { ok: false, reason: 'invalid' };
        return { ok: true, value: {
          epoch: 1, seq: req.batch.cursor, pullNeeded: false, conflicts: [],
          changed: { tasks: [], folders: [], dayRecords: [] },
          results: [{ opId: req.batch.commands[0].ops[0].opId, result: 'rejected', reason: 'today' }],
        } };
      }
    }
    return fallback();
  });
  try {
    await store.putTask(id, { ...atYesterday, title: '이동' });
    await store.putTask(other, { ...atYesterday, title: '다른 행' });
    await store.commitOps([{ kind: 'block.put', opId: newOpId(), at: now, id: block,
      target: 'task', targetId: id, day: yesterday, start: 720, minutes: 60 }]);
    await store.flush();
    sent.length = 0;
    reject = true;
    const ops = overdueMoveOps(store.getTask(id)!, toToday, today, store.getTimeBlocks!());
    assert.equal(ops.length, 2);
    await store.commitOps(ops);
    const watching = watchOverdueRejection(store, ops.map(o => o.opId), [id, block]);
    await store.undo({ firstOpId: ops[0].opId });
    await store.setTitle(id, '나중 제목');
    await store.setMemo(other, '다른 메모');
    store.beginEdit(other);
    store.noteInput(other, { text: '조합 중', base: store.getTask(other)!.seq, at: now, caret: 4, place: atYesterday }, true);
    await store.flush();
    assert.equal(await watching, 'rejected');
    await store.flush();
    assert.deepEqual(sent, [['task.move'], ['title', 'memo']]);
    assert.equal(store.getHeld().length, 0);
    assert.equal(store.getTask(id)?.do_date, yesterday);
    assert.equal(store.getTimeBlocks!().find(b => b.id === block)?.deleted_at, null);
    assert.equal(JSON.parse(local.get(journalKey(owner))!)[other].text, '조합 중');
    const rows = backend.inspectMigration(owner).rows.tasks;
    assert.equal(rows.find(t => t.id === id)?.title, '나중 제목');
    assert.equal(rows.find(t => t.id === other)?.memo, '다른 메모');
  } finally { store.close(); }
});

test('the watcher cannot discard an unrelated held edit or a partially matched compound command', async () => {
  for (const mixed of [false, true]) {
    let refuse = false;
    const { store } = await setup((req, fallback) =>
      refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : fallback());
    try {
      const id = newTaskId(), other = newTaskId();
      await store.putTask(id, { ...atYesterday, title: '이동' });
      await store.putTask(other, { ...atYesterday, title: '다른 행' });
      await store.flush();
      const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
      const memo = { kind: 'task.set' as const, group: 'memo' as const, id: other, at: now, opId: newOpId(),
        base: store.getTask(other)!.seq, value: { memo: '남겨 둘 원문' } };
      refuse = true;
      await store.commitOps(mixed ? [...ops, memo] : ops);
      if (!mixed) await store.commitOps([memo]);
      const watching = watchOverdueRejection(store, [ops[0].opId], [id]);
      await store.flush();
      assert.equal(await watching, 'rejected');
      assert.deepEqual(store.getHeld().map(h => h.ops), [mixed ? [...ops, memo] : [memo]]);
      assert.equal(store.getTask(other)?.memo, '남겨 둘 원문');
      assert.equal(store.getStatus().stopped, 'invalid');
      if (!mixed) assert.equal(store.getTask(id)?.do_date, yesterday);
    } finally { store.close(); }
  }
});

test('rejecting a linked move also rolls back the link removal generated by the store', async () => {
  let refuse = false;
  const { store } = await setup((req, fallback) =>
    refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : fallback());
  try {
    const id = newTaskId(), baseId = newTaskId();
    await store.putTask(id, { ...atYesterday, title: '연결된 할 일' });
    await store.putTask(baseId, { ...atYesterday, title: '기준' });
    const own_values = { base: { id: baseId, gap: { months: 0, days: 0 } }, place: '회의실' };
    await store.commitOps([{ kind: 'task.set', group: 'extra', id, opId: newOpId(), at: now, base: 0, value: { own_values } }]);
    await store.flush();
    assert.equal(store.getHeld().length, 0);
    const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
    await store.commitOps(ops);
    assert.deepEqual(store.getTask(id)?.own_values, { place: '회의실' });
    const watching = watchOverdueRejection(store, [ops[0].opId], [id]);
    refuse = true;
    await store.flush();
    assert.equal(await watching, 'rejected');
    assert.equal(store.getHeld().length, 0);
    assert.equal(store.getTask(id)?.do_date, yesterday);
    assert.deepEqual(store.getTask(id)?.own_values, own_values);
  } finally { store.close(); }
});

test('both overdue subscriptions are released on success, rejection and closing offline', async () => {
  for (const mode of ['success', 'rejected', 'close'] as const) {
    let refuse = false;
    const { store } = await setup((req, fallback) =>
      refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : fallback());
    try {
      const id = newTaskId();
      await store.putTask(id, { ...atYesterday, title: '이동' });
      await store.flush();
      const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
      await store.commitOps(ops);
      let active = 0;
      const count = (subscribe: typeof store.subscribe) => (fn: () => void) => {
        const off = subscribe(fn);
        active++;
        return () => { off(); active--; };
      };
      const watching = watchOverdueRejection({ ...store, subscribe: count(store.subscribe),
        subscribeStatus: count(store.subscribeStatus) }, [ops[0].opId], [id]);
      assert.equal(active, 2);
      refuse = mode === 'rejected';
      if (mode === 'close') store.close(); else await store.flush();
      assert.equal(active, 0);
      assert.equal(await watching, refuse ? 'rejected' : 'settled');
    } finally { store.close(); }
  }
});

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
