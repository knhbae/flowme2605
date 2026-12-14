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

// Codex 3차 FIX 1 (원칙 B): the switch compares the 마감 and 끝냄 this screen saw (base) with the latest; another device's newer
// change turns the whole command away, even when this press comes later (a newer at).
test('3차 FIX 1: another device\'s 마감 or 끝냄 after this screen read the row turns the switch away, whatever the at', async () => {
  const w = await start();
  const seen = { ...w.row() };                       // A's screen: open, no 마감
  assert.equal(w.setDue(B, '2026-12-20').result, 'applied');
  const late = w.send(A, toEventOps(seen, w.head));  // A presses after B (newer at)
  assert.equal(late.result, 'rejected');
  assert.equal(w.row().due_date, '2026-12-20');
  assert.equal((w.row().ext as Record<string, unknown>).event, undefined);

  const seen2 = { ...w.row() };                      // A's screen: 마감 12/20
  assert.equal(w.setDue(B, '2026-12-24').result, 'applied');
  assert.equal(w.send(A, toEventOps(seen2, w.head)).result, 'rejected', 'B\'s new 마감 is not wiped');
  assert.equal(w.row().due_date, '2026-12-24');

  const seen3 = { ...w.row() };
  assert.equal(w.send(B, [{ kind: 'task.set', id: w.id, ...w.head(), base: w.row().seq, group: 'done',
    value: { status: 'done', percent: 100, done_on: TODAY } } as TuOp]).result, 'applied');
  assert.equal(w.send(A, toEventOps(seen3, w.head)).result, 'rejected', 'nor is B\'s 끝냄');
  assert.equal(w.row().status, 'done');
  // A's own 마감 change before the switch is no stranger's: the switch still lands.
  assert.equal(w.setDue(A, '2026-12-28').result, 'applied');
  assert.equal(w.send(A, toEventOps({ ...w.row() }, w.head)).result, 'applied');
});

// Codex 3차 FIX 2 (원칙 A): an 일정 has no 마감 — the server refuses one; 마감 빼기 is fine.
test('3차 FIX 2: a 마감 on an 일정 is refused; its 되돌리기 puts the kind back first', async () => {
  const w = await start();
  assert.equal(w.setDue(A, '2026-12-12').result, 'applied');
  const before = { ...w.row() };
  assert.equal(w.send(A, toEventOps(before, w.head)).result, 'applied');
  const set = w.setDue(A, '2026-12-30');
  assert.equal(set.result, 'rejected');
  assert.equal(set.reason, 'shape');
  assert.equal(w.row().due_date, null);
  // The undo order store/undo.ts builds: 일정 → 할 일 first, then the 마감 comes back on a 할 일.
  const back = w.send(A, [...toTaskOps({ ...w.row() }, w.head),
    { kind: 'task.set', id: w.id, ...w.head(), base: w.row().seq, group: 'due', value: { due_date: '2026-12-12' } } as TuOp]);
  assert.equal(back.result, 'applied');
  assert.equal(w.row().due_date, '2026-12-12');
});

test('3차 FIX 1: the device\'s 되돌리기 of a switch takes the kind back before the 마감 and 끝냄', async () => {
  const { emptySnapshot } = await import('../store/idb');
  const { applyLocal } = await import('../store/undo');
  const { value } = await import('../store/memory-store');
  const s = emptySnapshot(); s.meta.deviceId = A;
  const id = newTaskId();
  applyLocal(s, [{ kind: 'task.put', id, at: now, opId: newOpId(), row: { title: '리허설', sort_key: 'K', do_unit: 'day', do_date: TODAY, due_date: '2026-12-12' } } as TuOp], now, false);
  const row = value<TuTask>(s, 'task', id)!;
  applyLocal(s, toEventOps(row, () => ({ opId: newOpId(), at: now + 1 })), now + 1, true);
  const undo = s.meta.undo.at(-1)!.ops;
  // event-fix 20261215 (Codex P0): the kind goes back by its receipt (action 'undo'), still first in the command.
  assert.deepEqual(undo.map(o => o.kind === 'task.kind' ? 'kind:' + (o as { action: string }).action : o.kind + ':' + (o as { group?: string }).group),
    ['kind:undo', 'task.set:due']);
});
