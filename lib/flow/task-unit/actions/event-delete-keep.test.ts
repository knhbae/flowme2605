// 일정 줄 2a, Codex FIX 10: 지우기 on a task with an 일정 under it. [일정은 남기기] moves the 일정 out and deletes the rest in
// one command; one 되돌리기 puts the task, its 하위 할 일 and the 일정's place back. [모두 지우기] is the plain delete.
import assert from 'node:assert/strict';
import test from 'node:test';
import { batchTasks, subEventRoots } from './commands';
import { deleteKeepingEvents } from './event-delete';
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
  const [p, c, e, ec, h, q, qe] = [newTaskId(), newTaskId(), newTaskId(), newTaskId(), newTaskId(), newTaskId(), newTaskId()];
  const at = { do_unit: 'day' as const, do_date: TODAY, do_time: null, folder_id: null };
  await store.putTask(p, { ...at, do_time: '11:00', parent_id: null, sort_key: 'K', title: '이사 준비' });
  // 3차 FIX 3: a 소제목 (an 일정 with no date) under the 11:00 task, and a second task with an 일정 for 고르기.
  await store.putTask(h, { do_unit: 'none', do_date: null, do_time: null, folder_id: null, parent_id: p, sort_key: 'C', title: '준비물' });
  await store.putTask(q, { ...at, parent_id: null, sort_key: 'M', title: '청소' });
  await store.putTask(qe, { ...at, parent_id: q, sort_key: 'A', title: '입주 청소 방문' });
  await store.putTask(c, { ...at, parent_id: p, sort_key: 'A', title: '짐 싸기' });
  await store.putTask(e, { ...at, parent_id: p, sort_key: 'B', title: '이삿짐 센터 방문' });
  await store.putTask(ec, { ...at, parent_id: e, sort_key: 'A', title: '계약서 챙기기' });
  await store.flush();
  // A 하위 할 일 is put following its task; these two get their own day and time (12/10).
  for (const [id, time] of [[e, '10:00'], [qe, '16:00']] as const) await store.commitOps([{ kind: 'task.move', id, opId: newOpId(), at: now,
    base: store.getTask(id)!.seq, today: TODAY, to: { do_unit: 'day', do_date: '2026-12-10', do_time: time }, sort_key: store.getTask(id)!.sort_key } as never]);
  await store.flush();
  // The 일정 mark comes from another device (this build's write switch is off).
  const r = server.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0,
    deviceId: 'device-00000000-0000-4000-8000-0000000000bb', batchId: newBatchId(),
    commands: [e, h, qe].map(id => ({ cmdId: newCmdId(), ops: [kindOp(store.getTask(id)!, 'event', { opId: newOpId(), at: now })] })) } } as never) as { ok: boolean };
  assert.equal(r.ok, true);
  await store.flush(); await store.flush();
  const live = (id: string) => { const row = server.inspectBackup(owner).rows.tasks.find(x => x.id === id)!; return row.deleted_at ? null : row; };
  return { store, server, p, c, e, ec, h, q, qe, live };
}

test('FIX 10: [일정은 남기기] keeps the 일정 (and its own 하위), deletes the rest, and one 되돌리기 puts all back', async () => {
  const w = await start();
  try {
    assert.deepEqual(subEventRoots(w.store.getTasks(), w.p).map(t => t.id), [w.e, w.h], 'only the topmost 일정; its 하위 goes with it');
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

test('3차 FIX 3: a kept 일정 keeps its own date and time — a 소제목 stays without one', async () => {
  const w = await start();
  try {
    await w.store.commitOps(deleteKeepingEvents(w.store, w.p, TODAY));
    await w.store.flush();
    const h = w.live(w.h)!, e = w.live(w.e)!;
    assert.equal(h.parent_id, null);
    assert.deepEqual([h.do_unit, h.do_date, h.do_time], ['none', null, null], 'not the 11:00 of the task it was under');
    assert.deepEqual([e.do_unit, e.do_date, e.do_time], ['day', '2026-12-10', '10:00:00'], 'an own-dated 일정 keeps its day and time');
  } finally { w.store.close(); }
});

test('3차 FIX 3: 고르기 지우기 keeps the 일정 under every chosen task in one command', async () => {
  const w = await start();
  try {
    assert.deepEqual(subEventRoots(w.store.getTasks(), [w.p, w.q]).map(t => t.id).sort(), [w.e, w.h, w.qe].sort());
    await w.store.commitOps(deleteKeepingEvents(w.store, [w.p, w.q], TODAY));
    await w.store.flush();
    assert.equal(w.live(w.p), null);
    assert.equal(w.live(w.q), null);
    for (const id of [w.e, w.h, w.qe]) assert.equal(w.live(id)?.parent_id, null);
    assert.equal(w.live(w.qe)?.do_time, '16:00:00');
  } finally { w.store.close(); }
});

test('3차 FIX 3: the notice 되돌리기 takes back the delete, not a title written after it', async () => {
  const w = await start();
  try {
    const ops = deleteKeepingEvents(w.store, w.p, TODAY);
    await w.store.commitOps(ops);
    await w.store.commitOps([{ kind: 'task.set', id: w.q, opId: newOpId(), at: now + 5, base: w.store.getTask(w.q)!.seq, group: 'title', value: { title: '대청소' } } as never]);
    await w.store.flush();
    await w.store.undo({ firstOpId: ops[0].opId });
    await w.store.flush(); await w.store.flush();
    assert.ok(w.live(w.p), 'the deleted task is back');
    assert.equal(w.live(w.q)?.title, '대청소', 'the later title stays');
  } finally { w.store.close(); }
});

// Codex 4차 FIX 1 (재현): a 12/9 task in a folder with a 12/20 하위 일정, and no other top line on 12/20. [일정은 남기기]
// kept the 일정 out of every folder (parent_id and folder_id both null). It takes the deleted task's folder.
test('4차 FIX 1: a kept 일정 stays in the folder of the task that went, even with no line to sit after', async () => {
  const w = await start();
  try {
    const { newFolderId } = await import('../model/ids');
    const folder = newFolderId(), p = newTaskId(), e = newTaskId();
    await w.store.commitOps([{ kind: 'folder.put', id: folder, opId: newOpId(), at: now, row: { title: '이사', sort_key: 'F' } } as never]);
    await w.store.putTask(p, { do_unit: 'day', do_date: '2026-12-09', do_time: null, folder_id: folder, parent_id: null, sort_key: 'P', title: '계약' });
    await w.store.putTask(e, { do_unit: 'none', do_date: null, do_time: null, folder_id: null, parent_id: p, sort_key: 'A', title: '잔금일' });
    await w.store.commitOps([{ kind: 'task.move', id: e, opId: newOpId(), at: now, base: w.store.getTask(e)!.seq, today: TODAY,
      to: { do_unit: 'day', do_date: '2026-12-20', do_time: null }, sort_key: 'A' } as never]);
    await w.store.flush();
    w.server.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, deviceId: 'device-00000000-0000-4000-8000-0000000000bb',
      batchId: newBatchId(), commands: [{ cmdId: newCmdId(), ops: [kindOp(w.store.getTask(e)!, 'event', { opId: newOpId(), at: now })] }] } } as never);
    await w.store.flush(); await w.store.flush();
    await w.store.commitOps(deleteKeepingEvents(w.store, p, TODAY));
    await w.store.flush();
    const kept = w.live(e)!;
    assert.equal(w.live(p), null);
    assert.equal(kept.parent_id, null);
    assert.equal(kept.folder_id, folder, 'the folder of the task that went');
    assert.deepEqual([kept.do_unit, kept.do_date], ['day', '2026-12-20']);
  } finally { w.store.close(); }
});
