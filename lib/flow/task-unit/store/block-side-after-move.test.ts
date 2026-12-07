// Codex int-20261202b P1 (repro.cjs.ts, 12/2): a change that moves a task and touches its time blocks in one command lost
// the blocks when the move lost to another device's earlier change (task.move 'conflict', block.delete 'applied'). The block
// side now goes as its own command after the task side is answered, and is dropped when the task side did not apply.
// Two devices on the memory server with the T2 gate, as in the repro; both sides are read back after their syncs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRemoveTaskSlot } from '../actions/time-block-commands';
import { buildTimeGridDrop } from '../actions/time-grid-commands';
import { newOpId, newTaskId, newTimeBlockId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { TuMemoryBackend } from '../server/memory-backend';
import { readTuReadGate, tuGateRefusal } from '../server/read-gate';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { splitBlockSide } from './outbox';

const day = '2026-12-02', next = '2026-12-03';
const now = Date.parse(day + 'T10:00:00.000Z');
const gate = readTuReadGate({ FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_OLD_SCREEN: 'closed', FLOWME_TU_MIN_READ: '2',
  FLOWME_TU_FIELDS_WRITE: 'on', FLOWME_TU_TIME_BLOCKS_WRITE: 'on' });

function world() {
  const owner = 'block-side-after-move', backend = new TuMemoryBackend([owner], () => now);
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
  return { backend, owner, sent, open };
}

async function scenario(kind: 'promotion' | 'promotion-race' | 'pc-cross-day-race') {
  const w = world();
  const a = await w.open();
  let b: Awaited<ReturnType<typeof w.open>> | undefined;
  try {
    const id = newTaskId(), block = newTimeBlockId();
    await a.putTask(id, { title: kind, do_unit: 'day', do_date: day, do_time: '09:00', folder_id: null, parent_id: null, sort_key: 'M' });
    await a.flush();
    await a.commitOps([{ kind: 'block.put', id: block, opId: newOpId(), at: now, target: 'task', targetId: id, day, start: 660, minutes: 35 }]);
    await a.flush();
    const stale = a.getTask(id)!;
    const cmd = kind === 'pc-cross-day-race'
      ? buildTimeGridDrop(a, { kind: 'task', id, baseSeq: stale.seq, originDay: day }, { kind: 'set-time', day: next, time: '13:00' }, day)
      : buildRemoveTaskSlot(a, id, { kind: 'main', day, baseSeq: stale.seq }, day);
    assert(cmd.ok);
    assert(cmd.ops.some(op => op.kind === 'block.delete' && op.id === block));
    if (kind !== 'promotion') {
      b = await w.open();
      const peer = buildTimeGridDrop(b, { kind: 'task', id, baseSeq: b.getTask(id)!.seq, originDay: day }, { kind: 'set-time', day, time: '09:30' }, day);
      assert(peer.ok);
      await b.commitOps(peer.ops);
      await b.flush();
    }
    const start = w.sent.length;
    await a.commitOps(cmd.ops);
    await a.flush();
    await a.flush();
    if (b) await b.flush();
    const rows = w.backend.inspectMigration(w.owner).rows;
    const task = rows.tasks.find(r => r.id === id)!, saved = rows.timeBlocks?.find(r => r.id === block)!;
    return { a, b, id, block, task, saved, sent: w.sent.slice(start), firstOpId: cmd.ops[0].opId };
  } catch (e) { a.close(); b?.close(); throw e; }
}

test('split: a task move with its block side goes as task side, then block side; other commands stay whole', () => {
  const move = { kind: 'task.move', id: 't1', opId: 'o1', at: 1, base: 1, today: day, to: { do_unit: 'day', do_date: day, do_time: '11:00' }, sort_key: 'M' } as TuOp;
  const length = { kind: 'task.set', id: 't1', opId: 'o2', at: 1, base: 1, group: 'extra', value: { own_values: {} } } as unknown as TuOp;
  const del = { kind: 'block.delete', id: 'block-x', opId: 'o3', at: 1 } as TuOp;
  const folder = { kind: 'task.set', id: 't1', opId: 'o4', at: 1, base: 1, group: 'folder', value: { folder_id: null } } as unknown as TuOp;
  assert.deepEqual(splitBlockSide([move, length, del])?.map(part => part.map(op => op.opId)), [['o1'], ['o2', 'o3']]);
  assert.deepEqual(splitBlockSide([folder, move, del])?.map(part => part.map(op => op.opId)), [['o4', 'o1'], ['o3']]);
  assert.equal(splitBlockSide([del]), null, 'a block change alone');
  assert.equal(splitBlockSide([move]), null, 'a move alone');
  assert.equal(splitBlockSide([length, del]), null, 'no move: nothing to wait for');
  const finish = { kind: 'task.set', id: 't1', opId: 'o5', at: 1, base: 1, group: 'done', value: { status: 'done', percent: 100, done_on: day } } as unknown as TuOp;
  assert.deepEqual(splitBlockSide([finish, del])?.map(part => part.map(op => op.opId)), [['o5'], ['o3']], 'B 1단계: a finish leads the time it empties');
});

test('no other change first: the promotion still applies (task side, then block side), and one undo puts both back', async () => {
  const r = await scenario('promotion');
  try {
    assert.equal(r.task.do_time?.slice(0, 5), '11:00', 'the 11:00 block became the representative time');
    assert.ok(r.saved.deleted_at, 'and its block row is gone');
    assert.deepEqual(r.sent.map(c => c.ops), [['task.move'], ['task.set', 'block.delete']], 'two commands, task side first (then the length and the block)');
    assert.ok(r.sent.every(c => c.results.every(x => x === 'applied')));
    await r.a.undo({ firstOpId: r.firstOpId });
    await r.a.flush(); await r.a.flush();
    assert.equal(r.a.getTask(r.id)!.do_time?.slice(0, 5), '09:00');
    assert.equal(r.a.getTimeBlocks().find(b => b.id === r.block)?.deleted_at, null, 'one undo brings the block back too');
  } finally { r.a.close(); r.b?.close(); }
});

for (const kind of ['promotion-race', 'pc-cross-day-race'] as const) {
  test(`${kind}: another device changed the time first — the block is kept on the server and on both devices`, async () => {
    const r = await scenario(kind);
    try {
      assert.equal(r.task.do_date, day);
      assert.equal(r.task.do_time?.slice(0, 5), '09:30', "the other device's time stays");
      assert.equal(r.saved.deleted_at, null, 'the 11:00 block is not deleted');
      assert.equal(r.saved.start_min, 660);
      assert.ok(r.sent.some(c => c.results.includes('conflict')), 'the task side lost');
      assert.ok(!r.sent.some(c => c.ops.includes('block.delete')), 'the block side was never sent');
      if (kind === 'promotion-race') assert.ok(!(r.task.own_values as { duration?: string } | null)?.duration, 'nor the 35분 length');
      assert.equal(r.a.getTimeBlocks().find(b => b.id === r.block)?.deleted_at, null, 'this device shows the block again');
      assert.equal(r.b!.getTimeBlocks().find(b => b.id === r.block)?.deleted_at, null, 'the other device keeps it');
      assert.equal(r.b!.getTask(r.id)!.do_time?.slice(0, 5), '09:30');
    } finally { r.a.close(); r.b?.close(); }
  });
}
