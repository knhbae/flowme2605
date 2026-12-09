// 일정 줄 2a, Codex FIX 10: 지우기 on a task with an 일정 under it. [일정은 남기기] moves the 일정 out and deletes the rest in
// one command; one 되돌리기 puts the task, its 하위 할 일 and the 일정's place back. [모두 지우기] is the plain delete.
import assert from 'node:assert/strict';
import test from 'node:test';
import { batchTasks, deleteKeepingEvents, subEventRoots } from './commands';
import { kindOp } from '../model/event';
import { newBatchId, newCmdId, newOpId, newTaskId } from '../model/ids';
import type { TuOpenValue } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

const owner = 'synthetic-event-delete';
const TODAY = '2026-12-09';
const now = Date.UTC(2026, 11, 9, 3);
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

async function start() {
  const server = new TuMemoryBackend([owner], () => now);
  const data = new Map<string, string>();
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), tabs: {},
    storage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } },
    transport: async req => server.handle(owner, req), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  const [p, c, e, ec] = [newTaskId(), newTaskId(), newTaskId(), newTaskId()];
  const at = { do_unit: 'day' as const, do_date: TODAY, do_time: null, folder_id: null };
  await store.putTask(p, { ...at, parent_id: null, sort_key: 'K', title: '이사 준비' });
  await store.putTask(c, { ...at, parent_id: p, sort_key: 'A', title: '짐 싸기' });
  await store.putTask(e, { ...at, do_time: '10:00', parent_id: p, sort_key: 'B', title: '이삿짐 센터 방문' });
  await store.putTask(ec, { ...at, parent_id: e, sort_key: 'A', title: '계약서 챙기기' });
  await store.flush();
  // The 일정 mark comes from another device (this build's write switch is off).
  const r = server.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0,
    deviceId: 'device-00000000-0000-4000-8000-0000000000bb', batchId: newBatchId(),
    commands: [{ cmdId: newCmdId(), ops: [kindOp(store.getTask(e)!, 'event', { opId: newOpId(), at: now })] }] } } as never) as { ok: boolean };
  assert.equal(r.ok, true);
  await store.flush(); await store.flush();
  const live = (id: string) => { const row = server.inspectBackup(owner).rows.tasks.find(x => x.id === id)!; return row.deleted_at ? null : row; };
  return { store, p, c, e, ec, live };
}

test('FIX 10: [일정은 남기기] keeps the 일정 (and its own 하위), deletes the rest, and one 되돌리기 puts all back', async () => {
  const w = await start();
  try {
    assert.deepEqual(subEventRoots(w.store.getTasks(), w.p).map(t => t.id), [w.e], 'only the topmost 일정; its 하위 goes with it');
    await w.store.commitOps(deleteKeepingEvents(w.store, w.p, TODAY));
    await w.store.flush();
    assert.equal(w.live(w.p), null);
    assert.equal(w.live(w.c), null);
    assert.equal(w.live(w.e)?.parent_id, null, 'the 일정 stays, out at the top');
    assert.equal(w.live(w.ec)?.parent_id, w.e, 'its own 하위 stays under it');
    await w.store.undo();
    await w.store.flush(); await w.store.flush();
    assert.ok(w.live(w.p) && w.live(w.c), 'the task and its 하위 할 일 come back');
    assert.equal(w.live(w.e)?.parent_id, w.p, 'the 일정 is under the task again');
    assert.equal(w.live(w.ec)?.parent_id, w.e);
  } finally { w.store.close(); }
});

test('FIX 10: [모두 지우기] is the plain delete (the 일정 goes too)', async () => {
  const w = await start();
  try {
    await w.store.commitOps(batchTasks(w.store, [w.p], 'delete', TODAY));
    await w.store.flush();
    assert.equal(w.live(w.e), null);
    assert.equal(w.live(w.ec), null);
  } finally { w.store.close(); }
});
