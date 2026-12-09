// 일정 줄 2a, Codex FIX 5: 할 일 → 일정 (끝냄 풀기, 마감 비우기, task.kind) is one command that lands whole or not at all.
// Device A saw a 마감; device B changed it; A switches from its stale screen. Before the fix the 마감 op came back kept-other
// while task.kind applied, leaving an 일정 with a 마감. SQL: tu_apply_internal_v1 phase3_compound (20261210100000).
import assert from 'node:assert/strict';
import test from 'node:test';
import { toEventOps, toTaskOps } from '../model/event';
import { newBatchId, newCmdId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOpenValue } from '../model/wire';
import type { TuTask } from '../model/types';
import { TuMemoryBackend } from './memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

const owner = 'synthetic-event-switch';
const TODAY = '2026-12-09';
const now = Date.UTC(2026, 11, 9, 3);
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
const A = 'device-00000000-0000-4000-8000-0000000000aa', B = 'device-00000000-0000-4000-8000-0000000000bb';

async function start() {
  const server = new TuMemoryBackend([owner], () => now);
  const data = new Map<string, string>();
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), tabs: {},
    storage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } },
    transport: async req => server.handle(owner, req), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  const id = newTaskId();
  await store.putTask(id, { do_unit: 'day', do_date: TODAY, do_time: '15:00', folder_id: null, parent_id: null, sort_key: 'K', title: '리허설' });
  await store.flush();
  store.close();
  const row = () => server.inspectBackup(owner).rows.tasks.find(r => r.id === id)! as unknown as TuTask;
  let at = now;
  const send = (deviceId: string, ops: TuOp[]) => {
    const r = server.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: row().seq, deviceId,
      batchId: newBatchId(), commands: [{ cmdId: newCmdId(), ops }] } } as never) as unknown as { ok: boolean; value?: { results: { opId: string; result: string; reason?: string }[] } };
    assert.equal(r.ok, true);
    const results = r.value!.results.filter(x => ops.some(o => o.opId === x.opId));
    assert.equal(results.length, ops.length);
    // One answer for the command: every op the same, or the first that differs.
    const first = results.find(x => x.result !== results[0].result) ?? results[0];
    return { result: results.every(x => x.result === results[0].result) ? results[0].result : 'mixed:' + results.map(x => x.result).join(','), reason: first.reason };
  };
  const head = () => ({ opId: newOpId(), at: ++at });
  const setDue = (deviceId: string, due: string) =>
    send(deviceId, [{ kind: 'task.set', id, ...head(), base: row().seq, group: 'due', value: { due_date: due } } as TuOp]);
  return { id, row, send, head, setDue };
}

test('FIX 5: a stale 할 일 → 일정 switch is refused whole; a fresh one lands whole', async () => {
  const w = await start();
  assert.equal(w.setDue(B, '2026-12-12').result, 'applied');
  const seen = { ...w.row() };                       // A's screen: 마감 12/12
  let offline = 1;                                   // A switched offline, before B's next change (older at)
  assert.equal(w.setDue(B, '2026-12-15').result, 'applied');
  const stale = w.send(A, toEventOps(seen, () => ({ opId: newOpId(), at: now - 1000 + offline++ })));
  assert.equal(stale.result, 'rejected');
  assert.equal(stale.reason, 'exists');
  assert.equal(w.row().due_date, '2026-12-15', 'B\'s 마감 stays');
  assert.equal((w.row().ext as Record<string, unknown>).event, undefined, 'and the row stays a 할 일');

  const fresh = w.send(A, toEventOps({ ...w.row() }, w.head));
  assert.equal(fresh.result, 'applied');
  assert.equal(w.row().due_date, null);
  assert.deepEqual((w.row().ext as Record<string, unknown>).event, { v: 1 });
  // 일정 → 할 일 alone is one op (no compound needed) and applies.
  assert.equal(w.send(A, toTaskOps({ ...w.row() }, w.head)).result, 'applied');
  assert.equal((w.row().ext as Record<string, unknown>).event, undefined);
});
