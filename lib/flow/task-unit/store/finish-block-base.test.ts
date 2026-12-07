// fix1 P0-2 (Codex 12/8 reply in codex-qa-next-batch §P0-2): an offline 끝내기 that reaches the server late must not empty a
// block another device moved meanwhile. block.delete carries the slot this device saw (base); the server keeps a block that
// moved (kept-other, quietly); a server before 20261208120000 that cannot read base never gets an emptying that waited.
// fix1 P1-3 (reply61): the one 끝남 rule (endsTask) — a goal reached by the ring empties the time ahead too, and the notice
// names only what is really emptied.
import assert from 'node:assert/strict';
import test from 'node:test';
import { taskFinishOps } from '../../../../components/flow/task-unit/today/record/record-model';
import { addDays } from '../compute/dates';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId, newTimeBlockId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { finishFreedText, localDayMinutes, type TuTimeBlock } from '../model/time-blocks';
import { placeBlockOps } from '../model/time-block-ops';
import type { TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import type { TuServerOp } from '../server/validate-batch';
import { createTuStore, type TuActiveStore } from './create-store';
import { memoryDatabase } from './idb';

const OWNER = 'fix1-finish-block-base-synthetic';
const START = Date.parse('2026-12-08T03:00:00Z');
const { day: L } = localDayMinutes(START);
const TOMORROW = addDays(L, 1);

type Ctx = { store: TuActiveStore; backend: TuMemoryBackend; requests: TuRequest[]; peer: (ops: TuOp[]) => unknown;
  net: (on: boolean) => void; tick: (ms: number) => void };
/** The SQL before 20261208120000: tu_keys_internal_v1 refuses a block op's extra key (base), so the whole command is 'shape'. */
const based = (op: TuOp) => (op.kind === 'block.delete' || op.kind === 'block.put') && !!op.base;
function beforeFix1(req: TuRequest): TuRequest<TuServerOp> {
  if (req.kind !== 'apply') return req;
  return { ...req, batch: { ...req.batch, commands: req.batch.commands.map(c => ({ ...c, ops: c.ops.map((op): TuServerOp =>
    based(op) ? { opId: op.opId, id: 'invalid', kind: 'invalid', digest: 'base' } : op) })) } };
}
async function withStore(work: (c: Ctx) => Promise<void>, o: { oldServer?: boolean; after?: (req: TuRequest) => void } = {}) {
  let clock = START, online = true;
  const backend = new TuMemoryBackend([OWNER], () => clock);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => clock, timeBlocksWrite: true,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => {
      if (!online) throw new TypeError('offline');
      requests.push(req);
      const reply = backend.handle(OWNER, o.oldServer ? beforeFix1(req) : req);
      o.after?.(req);
      return reply;
    },
    wait: async () => {},
  });
  const device = newDeviceId();
  const peer = (ops: TuOp[]) => backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0,
    batchId: newBatchId(), deviceId: device, commands: [{ cmdId: newCmdId(), ops }] } });
  try { await work({ store, backend, requests, peer, net: on => { online = on; }, tick: ms => { clock += ms; } }); } finally { store.close(); }
}
const serverBlocks = (backend: TuMemoryBackend) =>
  (backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 }) as { value: { rows: { timeBlocks?: TuTimeBlock[] } } }).value.rows.timeBlocks ?? [];
const live = (backend: TuMemoryBackend) => serverBlocks(backend).filter(b => !b.deleted_at).map(b => [b.id, b.day, b.start_min]);
const kinds = (c: { ops: readonly TuOp[] }) => c.ops.map(op => op.kind + (based(op) ? '+base' : ''));
const sentKinds = (requests: TuRequest[], from: number) =>
  requests.slice(from).flatMap(r => r.kind === 'apply' ? r.batch.commands.map(kinds) : []);
/** The same, batch by batch (which commands went together). */
const sentBatches = (requests: TuRequest[], from: number) =>
  requests.slice(from).flatMap(r => r.kind === 'apply' ? [r.batch.commands.map(kinds)] : []);
async function taskWithBlock(store: TuActiveStore, start = 1140) {
  const id = newTaskId(), block = newTimeBlockId();
  await store.putTask(id, { title: '초안', do_unit: 'day', do_date: L, do_time: null, sort_key: 'J', folder_id: null, parent_id: null } as never);
  await store.commitOps(placeBlockOps({ id }, block, TOMORROW, start, 45, { writeBlocks: true, now: START }));
  await store.flush();
  return { id, block };
}
const settle = async (store: TuActiveStore) => { for (let i = 0; i < 4; i++) await store.flush().catch(() => {}); };

test('fix1 P0-2: an offline 끝내기 that arrives late keeps the block another device moved; nothing held, nothing said', async () => {
  await withStore(async ({ store, backend, requests, peer, net, tick }) => {
    const { id, block } = await taskWithBlock(store);
    net(false);
    await store.setDone(id, true, L);
    await store.flush().catch(() => {});
    // The other device moves tomorrow's block from 19:00 to 20:00 while this one is offline.
    tick(5 * 60_000);
    peer([{ kind: 'block.put', id: block, opId: newOpId(), at: START + 5 * 60_000, target: 'task', targetId: id, day: TOMORROW, start: 1200, minutes: 45 } as TuOp]);
    const from = requests.length;
    net(true);
    await settle(store);
    assert.deepEqual(live(backend), [[block, TOMORROW, 1200]], 'the moved block stays on the server');
    assert.equal(store.getTask(id)!.status, 'done', 'the finish itself landed');
    assert.deepEqual(store.getTimeBlocks!().filter(b => !b.deleted_at).map(b => [b.id, b.start_min]), [[block, 1200]], 'and here');
    assert.deepEqual(sentKinds(requests, from), [['task.set']], 'the device saw the move in the answer and kept the emptying');
    assert.deepEqual(store.getHeld(), [], 'nothing held');
    assert.equal(store.getSyncNotice(), null, 'no notice');
  });
});

test('fix1 P0-2: moved after the finish was answered (this device has not seen it) — the server keeps it, quietly', async () => {
  let move: (() => void) | null = null;
  await withStore(async ({ store, backend, requests, peer }) => {
    const { id, block } = await taskWithBlock(store);
    move = () => { move = null; peer([{ kind: 'block.put', id: block, opId: newOpId(), at: START + 1, target: 'task', targetId: id, day: TOMORROW, start: 1200, minutes: 45 } as TuOp]); };
    const from = requests.length;
    await store.setDone(id, true, L);
    await settle(store);
    assert.deepEqual(sentKinds(requests, from), [['task.set'], ['block.delete+base']], 'the emptying went with the slot it saw');
    assert.deepEqual(live(backend), [[block, TOMORROW, 1200]], 'the server kept the moved block');
    assert.deepEqual(store.getHeld(), [], 'nothing held');
    assert.equal(store.getSyncNotice(), null, 'no notice');
    assert.deepEqual(store.getTimeBlocks!().filter(b => !b.deleted_at).map(b => [b.id, b.start_min]), [[block, 1200]], 'this device shows it again');
  }, { after: req => { if (req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(op => op.kind === 'task.set'))) move?.(); } });
});

test('fix1 P0-2: the server keeps a block whose slot differs from base (kept-other, no reason); the same slot is emptied', async () => {
  await withStore(async ({ store, backend, peer }) => {
    const { id, block } = await taskWithBlock(store);
    const stale = peer([{ kind: 'block.delete', id: block, opId: newOpId(), at: START, base: { day: TOMORROW, start: 1080, minutes: 45 } } as TuOp]);
    assert.deepEqual((stale as { value: { results: unknown[] } }).value.results.map(r => ({ ...(r as object), opId: undefined })),
      [{ opId: undefined, result: 'kept-other' }]);
    assert.equal(live(backend).length, 1);
    const same = peer([{ kind: 'block.delete', id: block, opId: newOpId(), at: START, base: { day: TOMORROW, start: 1140, minutes: 45 } } as TuOp]);
    assert.equal((same as { value: { results: { result: string }[] } }).value.results[0].result, 'applied');
    assert.deepEqual(live(backend), []);
    void id;
  });
});

test('fix2 (reply65): a server before 20261208120000 refuses base — nothing goes again without it; the moved block stays', async () => {
  let move: (() => void) | null = null;
  await withStore(async ({ store, backend, requests, peer, net, tick }) => {
    const { id, block } = await taskWithBlock(store);
    // Offline finish, 30 s, back online; between the finish's answer and the emptying the other device moves the block.
    move = () => { move = null; peer([{ kind: 'block.put', id: block, opId: newOpId(), at: START + 30_000, target: 'task', targetId: id, day: TOMORROW, start: 1200, minutes: 45 } as TuOp]); };
    net(false);
    await store.setDone(id, true, L);
    await store.flush().catch(() => {});
    tick(30_000);
    net(true);
    const from = requests.length;
    await settle(store);
    assert.deepEqual(sentKinds(requests, from), [['task.set'], ['block.delete+base']], 'refused once, never sent without base');
    assert.deepEqual(live(backend), [[block, TOMORROW, 1200]], 'the moved block stays');
    assert.equal(store.getTask(id)!.status, 'done');
    assert.deepEqual(store.getHeld(), [], 'nothing held');
    assert.equal(store.getSyncNotice(), null, 'nothing said');
    assert.deepEqual(store.getTimeBlocks!().filter(b => !b.deleted_at).map(b => [b.id, b.start_min]), [[block, 1200]], 'and here');
    // Its 되돌리기 takes back the finish only: the block it never emptied is not put back over the move.
    const undoFrom = requests.length;
    await store.undo();
    await settle(store);
    assert.deepEqual(sentKinds(requests, undoFrom), [['task.set']]);
    assert.deepEqual(live(backend), [[block, TOMORROW, 1200]]);
  }, { oldServer: true, after: req => { if (req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(op => op.kind === 'task.set'))) move?.(); } });
});

test('fix2 (reply59): the server kept another device\'s block (kept-other) — 되돌리기 takes back the finish and leaves the block', async () => {
  let move: (() => void) | null = null;
  await withStore(async ({ store, backend, requests, peer }) => {
    const { id, block } = await taskWithBlock(store);
    move = () => { move = null; peer([{ kind: 'block.put', id: block, opId: newOpId(), at: START + 1, target: 'task', targetId: id, day: L, start: 900, minutes: 75 } as TuOp]); };
    await store.setDone(id, true, L);
    await settle(store);
    assert.deepEqual(live(backend), [[block, L, 900]], 'kept-other: the moved block stays');
    const from = requests.length;
    await store.undo();
    await settle(store);
    assert.deepEqual(sentKinds(requests, from), [['task.set']], 'no block.put back to 12/9 19:00');
    assert.deepEqual(serverBlocks(backend).filter(b => !b.deleted_at).map(b => [b.day, b.start_min, b.minutes]), [[L, 900, 75]]);
    assert.equal(store.getTask(id)!.status, 'open', 'the finish itself is taken back');
  }, { after: req => { if (req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(op => op.kind === 'task.set'))) move?.(); } });
});

test('fix2 (reply59): a 되돌리기 queued behind the emptying loses its block.put when the block turns out moved', async () => {
  await withStore(async ({ store, backend, requests, peer, net, tick }) => {
    const { id, block } = await taskWithBlock(store);
    net(false);
    await store.setDone(id, true, L);
    await store.undo();
    await store.flush().catch(() => {});
    tick(60_000);
    peer([{ kind: 'block.put', id: block, opId: newOpId(), at: START + 60_000, target: 'task', targetId: id, day: L, start: 900, minutes: 75 } as TuOp]);
    net(true);
    const from = requests.length;
    await settle(store);
    assert.deepEqual(sentKinds(requests, from).flat().filter(k => k.startsWith('block.')), [], 'neither the emptying nor its undo touched the block');
    assert.deepEqual(serverBlocks(backend).filter(b => !b.deleted_at).map(b => [b.day, b.start_min, b.minutes]), [[L, 900, 75]]);
    assert.equal(store.getTask(id)!.status, 'open');
    assert.deepEqual(store.getHeld(), []);
  });
});

test('fix2 (reply59): a paste-undo task.delete the server kept (kept-other) leaves the history; its task.restore never goes', async () => {
  await withStore(async ({ store, peer }) => {
    const id = newTaskId();
    await store.putTask(id, { title: '파랑', do_unit: 'day', do_date: L, do_time: null, sort_key: 'J', folder_id: null, parent_id: null } as never);
    await store.flush();
    const seq = store.getTask(id)!.seq;
    peer([{ kind: 'task.set', group: 'memo', id, opId: newOpId(), at: START + 1, base: seq, value: { memo: '다른 기기 메모' } } as TuOp]);
    const del: TuOp = { kind: 'task.delete', id, opId: newOpId(), at: START + 2, base: seq, deleteBatch: newBatchId() } as TuOp;
    await store.commitOps([del]);
    await settle(store);
    assert.equal(store.getTask(id)?.deleted_at ?? null, null, 'the server kept the line another device changed');
    assert.equal(store.canUndoCommand({ firstOpId: del.opId }), false, 'its undo (task.restore) left the history');
  });
});

// fix3 (Codex fix2 closure reply30/31): 끝내기 then 되돌리기 offline; right after the finish's answer another device moves the
// block, so the emptying and the restore go in the same batch. The restore brings back only the block this device emptied.
for (const oldServer of [false, true]) test(`fix3 (${oldServer ? 'reply31, old server' : 'reply30'}): emptying and restore in one batch — the moved block stays`, async () => {
  let move: (() => void) | null = null;
  await withStore(async ({ store, backend, requests, peer, net, tick }) => {
    const { id, block } = await taskWithBlock(store);
    move = () => { move = null; peer([{ kind: 'block.put', id: block, opId: newOpId(), at: START + 30_000, target: 'task', targetId: id, day: L, start: 900, minutes: 75 } as TuOp]); };
    net(false);
    await store.setDone(id, true, L);
    await store.undo();
    await store.flush().catch(() => {});
    tick(30_000);
    net(true);
    const from = requests.length;
    await settle(store);
    const sent = sentBatches(requests, from);
    assert.deepEqual(sent.slice(0, 2), [[['task.set']], [['block.delete+base'], ['block.put+base', 'task.set']]], 'the emptying and the restore went together');
    if (oldServer) assert.deepEqual(sent.slice(2), [[['task.set']]], 'refused as shape: only 끝냄 취소 goes again, never the block');
    else assert.equal(sent.length, 2);
    assert.deepEqual(serverBlocks(backend).filter(b => !b.deleted_at).map(b => [b.day, b.start_min, b.minutes]), [[L, 900, 75]], 'the other device\'s block stays');
    assert.equal(store.getTask(id)!.status, 'open', 'the finish is taken back');
    assert.deepEqual(store.getTimeBlocks!().filter(b => !b.deleted_at).map(b => [b.day, b.start_min]), [[L, 900]], 'and here');
    assert.deepEqual(store.getHeld(), []);
    assert.equal(store.getSyncNotice(), null);
  }, { oldServer, after: req => { if (req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(op => op.kind === 'task.set' && op.group === 'done' && op.value.status === 'done'))) move?.(); } });
});

test('fix3: the restore brings back a block this device emptied, in its slot (deleted, unmoved), in the same batch or later', async () => {
  await withStore(async ({ store, backend }) => {
    const { id, block } = await taskWithBlock(store);
    await store.setDone(id, true, L);
    await settle(store);
    assert.deepEqual(live(backend), [], 'emptied');
    await store.undo();
    await settle(store);
    assert.deepEqual(live(backend), [[block, TOMORROW, 1140]], 'restored');
    assert.equal(store.getTask(id)!.status, 'open');
  });
});

// fix3 (Codex fix2 closure P1, store-comparison.json): the undo history loses the op the server kept for another device by its
// op id, never a later change of the same task and field.
test('fix3: due 12/9 lost to another device (kept-other), then 12/10 saved — 되돌리기 takes back 12/10', async () => {
  await withStore(async ({ store, backend, peer, net, tick }) => {
    const id = newTaskId();
    await store.putTask(id, { title: '보고', do_unit: 'day', do_date: L, do_time: null, sort_key: 'J', folder_id: null, parent_id: null } as never);
    await store.flush();
    const due = (day: string, at: number): TuOp => ({ kind: 'task.set', group: 'due', id, opId: newOpId(), at, base: store.getTask(id)!.seq, value: { due_date: day } } as TuOp);
    net(false);
    const first = due('2026-12-09', START);
    await store.commitOps([first]);
    await store.flush().catch(() => {});
    tick(2000);
    const second = due('2026-12-10', START + 2000);
    await store.commitOps([second]);
    // Another device sets 12/11 between the two (later than the first, earlier than the second).
    peer([{ kind: 'task.set', group: 'due', id, opId: newOpId(), at: START + 1000, base: 1, value: { due_date: '2026-12-11' } } as TuOp]);
    net(true);
    await settle(store);
    const server = () => (backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 }) as { value: { rows: { tasks: { id: string; due_date: string | null }[] } } }).value.rows.tasks.find(t => t.id === id)!.due_date;
    assert.equal(server(), '2026-12-10');
    assert.equal(store.canUndoCommand({ firstOpId: first.opId }), false, 'the lost change left the history');
    assert.equal(store.canUndoCommand({ firstOpId: second.opId }), true, 'the saved one is still there');
    await store.undo();
    await settle(store);
    assert.notEqual(server(), '2026-12-10', '12/10 is taken back');
    assert.equal(server(), '2026-12-09', 'to the value before it, as this device had it (fix1 did the same)');
  });
});

// fix4 (Codex fix3 closure P0, upgrade.json): an update opens history a build before fix3 kept. next14d (live, 8a5e4432) and
// fix2 store an entry as {ops, firstOpId, edit?, move?, moves?, s3?, progress?, resolutions?, ongoing?}: no sources, and a
// block.put without base; a queued command has no takesBack. Such an entry is not undoable; what was queued goes as it was.
const NEXT14D_INVERSE = new Set(['ops', 'firstOpId', 'edit', 'move', 'moves', 's3', 'progress', 'resolutions', 'ongoing']);
for (const scenario of ['block', 'due'] as const) test(`fix4 (upgrade.json, ${scenario}): history from before fix3 is not undone over another device's change`, async () => {
  let clock = START, online = true, afterDone = false;
  const backend = new TuMemoryBackend([OWNER], () => clock), database = memoryDatabase({ durable: true }), storage = new Map<string, string>();
  const device = newDeviceId();
  const peer = (ops: TuOp[]) => backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0,
    batchId: newBatchId(), deviceId: device, commands: [{ cmdId: newCmdId(), ops }] } });
  let block = '';
  const open = () => createTuStore({
    owner: OWNER, database, autoSync: false, tabs: {}, now: () => clock, timeBlocksWrite: true, wait: async () => {},
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => {
      if (!online) throw new TypeError('offline');
      const reply = backend.handle(OWNER, req);
      // Right after the finish lands, the other device moves the block (upgrade.cjs).
      if (afterDone && req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(op => op.kind === 'task.set' && op.group === 'done'))) {
        afterDone = false; clock += 1000;
        peer([{ kind: 'block.put', id: block, opId: newOpId(), at: clock, target: 'task', targetId: id, day: L, start: 900, minutes: 75 } as TuOp]);
      }
      return reply;
    },
  });
  const id = newTaskId();
  let store = await open();
  let target: { firstOpId: string };
  try {
    await store.putTask(id, { title: '보고', do_unit: 'day', do_date: L, do_time: null, sort_key: 'J', folder_id: null, parent_id: null } as never);
    await store.flush();
    online = false;
    if (scenario === 'block') {
      block = newTimeBlockId();
      online = true;
      await store.commitOps(placeBlockOps({ id }, block, TOMORROW, 1140, 45, { writeBlocks: true, now: START }));
      await store.flush();
      online = false;
      await store.setDone(id, true, L);
      afterDone = true;
    } else {
      await store.commitOps([{ kind: 'task.set', group: 'due', id, opId: newOpId(), at: clock, base: store.getTask(id)!.seq, value: { due_date: '2026-12-09' } } as TuOp]);
      clock += 5000;
      peer([{ kind: 'task.set', group: 'due', id, opId: newOpId(), at: clock, base: 1, value: { due_date: '2026-12-11' } } as TuOp]);
    }
    target = { firstOpId: store.peekUndo!()!.firstOpId! };
  } finally { store.close(); }
  // As the old build left it on disk.
  await database.change('meta', s => {
    s.meta.undo = s.meta.undo.map(({ sources: _sources, ...e }) => ({ ...e,
      ops: e.ops.map(op => op.kind === 'block.put' ? (({ base: _base, ...rest }) => rest)(op) as TuOp : op) }));
    for (const [key, q] of s.outbox) { const { takesBack: _back, ...rest } = q; s.outbox.set(key, rest); }
  });
  const disk = await database.read();
  assert.ok(disk.meta.undo.length && disk.meta.undo.every(e => Object.keys(e).every(k => NEXT14D_INVERSE.has(k))), 'the next14d shape');
  clock += 60_000;
  online = true;
  store = await open();
  try {
    assert.equal(store.canUndoCommand(target), false, 'not undoable after the update');
    assert.equal(store.peekUndo!(), null);
    await settle(store);
    await store.undo();
    await settle(store);
    const task = backend.inspectBackup(OWNER).rows.tasks.find(t => t.id === id)!;
    if (scenario === 'block') {
      assert.equal(task.status, 'done', 'the queued finish went as it was');
      assert.deepEqual(serverBlocks(backend).filter(b => !b.deleted_at).map(b => [b.day, b.start_min, b.minutes]), [[L, 900, 75]], 'the moved block stays');
    } else assert.equal(task.due_date, '2026-12-11', 'the other device\'s due stays');
    assert.deepEqual(store.getHeld(), []);
  } finally { store.close(); }
});

// fix4 (Codex fix3 closure P1, reply17): a goal reached offline and taken back at once. The other device moves the block, so
// the restore is kept-other; in the same command the 끝냄 취소 (record.put undoOf) still lands: a block op's kept-other is no
// failure. Another kept-other or a conflict still refuses the whole command (undo-group.test fix1 P1-1).
test('fix4 (reply17): a goal reached offline and taken back — 끝냄 취소 lands beside a restore the server kept', async () => {
  let move: (() => void) | null = null;
  await withStore(async ({ store, backend, requests, peer, net, tick }) => {
    const { id, block } = await taskWithBlock(store);
    await store.commitOps([{ kind: 'task.set', group: 'extra', id, opId: newOpId(), at: START, base: store.getTask(id)!.seq,
      value: { own_values: { goal: { target: 3, unit: '쪽' } } } } as TuOp]);
    await store.flush();
    move = () => { move = null; peer([{ kind: 'block.put', id: block, opId: newOpId(), at: START + 30_000, target: 'task', targetId: id, day: L, start: 900, minutes: 75 } as TuOp]); };
    net(false);
    const res = taskFinishOps(store.getTask(id)!, store.getDayRecords(id), L);
    assert.ok(res.ops.some(op => op.kind === 'record.put'), 'the ring (the commit adds the emptying)');
    await store.commitOps(res.ops);
    await store.undo();
    await store.flush().catch(() => {});
    tick(30_000);
    net(true);
    const from = requests.length;
    await settle(store);
    assert.deepEqual(sentBatches(requests, from).slice(1, 2), [[['block.delete+base'], ['block.put+base', 'record.put']]], 'the restore and the 끝냄 취소 went as one command');
    const task = backend.inspectBackup(OWNER).rows.tasks.find(t => t.id === id)!;
    assert.equal(task.status, 'open', 'the finish is taken back on the server');
    assert.notEqual(task.percent, 100);
    assert.deepEqual(serverBlocks(backend).filter(b => !b.deleted_at).map(b => [b.day, b.start_min, b.minutes]), [[L, 900, 75]], 'the other device\'s block stays');
    assert.deepEqual(store.getHeld(), [], 'nothing held (no 저장 못 함)');
    assert.equal(store.getSyncNotice(), null);
    assert.equal(store.getTask(id)!.status, 'open');
  }, { after: req => { if (req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(op => op.kind === 'record.put' && !op.undoOf))) move?.(); } });
});

test('fix1 P1-3 (reply61): a goal reached through the ring (record.put end=full) empties the time ahead, as the notice says', async () => {
  await withStore(async ({ store, backend }) => {
    const { id, block } = await taskWithBlock(store);
    await store.commitOps([{ kind: 'task.set', group: 'extra', id, opId: newOpId(), at: START, base: store.getTask(id)!.seq,
      value: { own_values: { goal: { target: 3, unit: '쪽' } } } } as TuOp]);
    await store.flush();
    const res = taskFinishOps(store.getTask(id)!, store.getDayRecords(id), L);
    assert.ok(res.ops.some(op => op.kind === 'record.put') && !res.ops.some(op => op.kind === 'task.set'), 'the ring, not a check');
    const notice = finishFreedText(res.ops, store, START);
    assert.match(notice ?? '', /^남은 시간 1칸\(.+ 19:00\)은 비웠어요$/);
    await store.commitOps(res.ops);
    await settle(store);
    assert.equal(store.getTask(id)!.status, 'done');
    assert.deepEqual(live(backend), [], 'the block named in the notice is gone on the server');
    void block;

    // A record that does not reach the goal ends nothing: no notice, the block stays.
    const other = await taskWithBlock(store);
    await store.commitOps([{ kind: 'task.set', group: 'extra', id: other.id, opId: newOpId(), at: START, base: store.getTask(other.id)!.seq,
      value: { own_values: { goal: { target: 3, unit: '쪽' } } } } as TuOp]);
    await store.flush();
    const partial: TuOp[] = [{ kind: 'record.put', id: other.id, opId: newOpId(), at: START, base: store.getTask(other.id)!.seq, day: L, amount: 1 } as TuOp];
    assert.equal(finishFreedText(partial, store, START), null);
    await store.commitOps(partial);
    await settle(store);
    assert.deepEqual(live(backend).map(x => x[0]), [other.block]);
  });
});
