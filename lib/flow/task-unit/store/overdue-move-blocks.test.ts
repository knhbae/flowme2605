// today2 r1 FIX 2 (Codex date-conflict.cjs, 12/3): [오늘로] on a task whose time block is on yesterday sends task.move plus
// block.delete. Sent as one command straight to the backend, a move that lost to another device's change still deleted the
// block. The app never sends it that way: store.commitOps applies both locally as one undo entry, sends the task side
// first and the block side only after the task side applied (outbox splitBlockSide, Codex int-20261202b P1). These tests
// drive the real [오늘로] builders (overdueMoveOps for the 어제 못 한 일 row and 밀린 일, bulkOps for 고른 것 옮기기) through
// the real store on two devices and the memory server, so the rule is pinned where the app uses it:
// a time block is deleted only when the move of its task applied.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCommand } from '../actions/commands';
import { overdueMoveOps } from '../compute/overdue';
import { bulkOps } from '../compute/overdue-bulk';
import { newOpId, newTaskId, newTimeBlockId } from '../model/ids';
import type { TuWhen } from '../model/types';
import { TuMemoryBackend } from '../server/memory-backend';
import { readTuReadGate, tuGateRefusal } from '../server/read-gate';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';

const yesterday = '2026-12-03', today = '2026-12-04';
const now = Date.parse(today + 'T01:00:00.000Z');
const gate = readTuReadGate({ FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_OLD_SCREEN: 'closed', FLOWME_TU_MIN_READ: '2',
  FLOWME_TU_FIELDS_WRITE: 'on', FLOWME_TU_TIME_BLOCKS_WRITE: 'on' });
const toToday = (time: string | null): TuWhen => ({ do_unit: 'day', do_date: today, do_time: time });

function world() {
  const owner = 'overdue-move-blocks', backend = new TuMemoryBackend([owner], () => now);
  const sent: { ops: string[]; results: string[] }[] = [];
  async function open() {
    const opened = backend.handle(owner, { kind: 'open' });
    assert(opened.ok);
    const local = new Map<string, string>();
    const store = await createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {},
      open: opened.value as never, now: () => now, timeBlocksWrite: true,
      storage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => { local.set(k, v); }, removeItem: k => { local.delete(k); } },
      transport: async request => {
        assert.equal(tuGateRefusal(gate, 2, request), null);
        const reply = backend.handle(owner, request);
        if (request.kind === 'apply' && reply.ok) {
          const results = (reply.value as { results: { result: string }[] }).results;
          for (const command of request.batch.commands) sent.push({ ops: command.ops.map(op => op.kind), results: results.splice(0, command.ops.length).map(r => r.result) });
        }
        return reply;
      },
      wait: async () => {} });
    await store.flush();
    return store;
  }
  const server = () => backend.inspectMigration(owner).rows;
  return { backend, owner, sent, open, server };
}
type Store = Awaited<ReturnType<ReturnType<typeof world>['open']>>;
const blocksOf = (s: Store) => s.getTimeBlocks?.() ?? [];

/** A task done yesterday at 10:00 with a 12:00–13:00 time block on yesterday. */
async function setup(a: Store, title: string) {
  const id = newTaskId(), block = newTimeBlockId();
  await a.putTask(id, { title, do_unit: 'day', do_date: yesterday, do_time: '10:00', folder_id: null, parent_id: null, sort_key: 'M' });
  await a.flush();
  await a.commitOps([{ kind: 'block.put', id: block, opId: newOpId(), at: now, target: 'task', targetId: id, day: yesterday, start: 720, minutes: 60 }]);
  await a.flush();
  return { id, block };
}
/** The other device changes the time first (same day, so no block op of its own). */
async function otherDeviceTime(b: Store, id: string) {
  const row = b.getTask(id)!;
  const ops = overdueMoveOps(row, { do_unit: 'day', do_date: yesterday, do_time: '11:00' }, today, blocksOf(b));
  assert.deepEqual(ops.map(op => op.kind), ['task.move']);
  await b.commitOps(checkCommand(ops));
  await b.flush();
}

test('[오늘로] with no other change: task side then block side both apply, and one undo puts both back', async () => {
  const w = world(), a = await w.open();
  try {
    const { id, block } = await setup(a, '보고서');
    const ops = overdueMoveOps(a.getTask(id)!, toToday('10:00'), today, blocksOf(a));
    assert.deepEqual(ops.map(op => op.kind), ['task.move', 'block.delete'], 'the yesterday block no longer fits a task on today');
    const start = w.sent.length;
    await a.commitOps(checkCommand(ops));
    await a.flush(); await a.flush();
    const rows = w.server();
    assert.equal(rows.tasks.find(r => r.id === id)!.do_date, today);
    assert.ok(rows.timeBlocks?.find(r => r.id === block)!.deleted_at, 'the block went with the applied move');
    assert.deepEqual(w.sent.slice(start).map(c => c.ops), [['task.move'], ['block.delete']], 'task side first, block side after');
    assert.ok(w.sent.slice(start).every(c => c.results.every(x => x === 'applied')));
    await a.undo({ firstOpId: ops[0].opId });
    await a.flush(); await a.flush();
    assert.equal(a.getTask(id)!.do_date, yesterday);
    assert.equal(blocksOf(a).find(b => b.id === block)?.deleted_at, null, 'one undo brings the block back too');
    const back = w.server();
    assert.equal(back.tasks.find(r => r.id === id)!.do_date, yesterday);
    assert.equal(back.timeBlocks?.find(r => r.id === block)!.deleted_at, null);
  } finally { a.close(); }
});

test('[오늘로] after another device changed the time: the move conflicts and no block is deleted anywhere', async () => {
  const w = world(), a = await w.open();
  let b: Store | undefined;
  try {
    const { id, block } = await setup(a, '보고서');
    const stale = a.getTask(id)!;
    b = await w.open();
    await otherDeviceTime(b, id);
    // Device A has not heard of it yet: its [오늘로] is built from the old row.
    const ops = overdueMoveOps(stale, toToday('10:00'), today, blocksOf(a));
    assert.deepEqual(ops.map(op => op.kind), ['task.move', 'block.delete']);
    const start = w.sent.length;
    await a.commitOps(checkCommand(ops));
    await a.flush(); await a.flush();
    await b.flush();
    const rows = w.server(), task = rows.tasks.find(r => r.id === id)!, saved = rows.timeBlocks?.find(r => r.id === block)!;
    assert.equal(task.do_date, yesterday);
    assert.equal(task.do_time?.slice(0, 5), '11:00', "the other device's time stays");
    assert.equal(saved.deleted_at, null, 'the block is not deleted on the server');
    assert.equal(saved.day, yesterday);
    assert.equal(saved.start_min, 720);
    const mine = w.sent.slice(start);
    assert.ok(mine.some(c => c.ops.includes('task.move') && c.results.includes('conflict')), 'the move lost');
    assert.ok(!mine.some(c => c.ops.includes('block.delete')), 'block.delete was never sent');
    assert.equal(blocksOf(a).find(x => x.id === block)?.deleted_at, null, 'this device shows the block again');
    assert.equal(blocksOf(b).find(x => x.id === block)?.deleted_at, null, 'the other device keeps it');
    assert.equal(a.getConflicts().find(c => c.entity_id === id)?.grp, 'when', 'this device asks which time to keep (the usual conflict choice)');
  } finally { a.close(); b?.close(); }
});

test('고른 것 옮기기 (bulk) with one conflicting task: no block of a task whose move lost is deleted', async () => {
  const w = world(), a = await w.open();
  let b: Store | undefined;
  try {
    const x = await setup(a, '보고서'), y = await setup(a, '장보기');
    const staleX = a.getTask(x.id)!, staleY = a.getTask(y.id)!;
    b = await w.open();
    await otherDeviceTime(b, x.id);
    const rows = new Map([[x.id, staleX], [y.id, staleY]]);
    const ops = bulkOps([{ id: x.id, kind: 'task' as const }, { id: y.id, kind: 'task' as const }],
      item => overdueMoveOps(rows.get(item.id)!, toToday('10:00'), today, blocksOf(a)));
    assert.deepEqual(ops.map(op => op.kind), ['task.move', 'block.delete', 'task.move', 'block.delete']);
    const start = w.sent.length;
    await a.commitOps(checkCommand(ops));
    await a.flush(); await a.flush();
    await b.flush();
    const server = w.server();
    assert.equal(server.timeBlocks?.find(r => r.id === x.block)!.deleted_at, null, "the conflicting task's block stays");
    assert.equal(server.tasks.find(r => r.id === x.id)!.do_time?.slice(0, 5), '11:00');
    assert.ok(!w.sent.slice(start).some(c => c.ops.includes('block.delete')), 'the block side waits for every move of the change');
    assert.equal(blocksOf(a).find(r => r.id === x.block)?.deleted_at, null);
    assert.equal(blocksOf(b).find(r => r.id === x.block)?.deleted_at, null);
  } finally { a.close(); b?.close(); }
});

test('the 밀린 일 paths never reach the 500-op split: checkCommand refuses a change over one command first', () => {
  const ops = Array.from({ length: 501 }, () => ({ kind: 'block.delete' as const, id: newTimeBlockId(), opId: newOpId(), at: now }));
  assert.throws(() => checkCommand(ops), RangeError, 'a move and its block side always travel in one change, split only by the block-side rule');
});
