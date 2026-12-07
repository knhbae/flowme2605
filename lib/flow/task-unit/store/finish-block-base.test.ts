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
/** The SQL before 20261208120000: tu_keys_internal_v1 refuses block.delete's extra key, so the whole command is 'shape'. */
function beforeFix1(req: TuRequest): TuRequest<TuServerOp> {
  if (req.kind !== 'apply') return req;
  return { ...req, batch: { ...req.batch, commands: req.batch.commands.map(c => ({ ...c, ops: c.ops.map((op): TuServerOp =>
    op.kind === 'block.delete' && op.base ? { opId: op.opId, id: 'invalid', kind: 'invalid', digest: 'base' } : op) })) } };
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
const sentKinds = (requests: TuRequest[], from: number) =>
  requests.slice(from).flatMap(r => r.kind === 'apply' ? r.batch.commands.map(c => c.ops.map(op => op.kind + (op.kind === 'block.delete' && op.base ? '+base' : ''))) : []);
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

test('fix1 P0-2: a server before 20261208120000 — a fresh emptying goes again without base; one that waited offline never goes', async () => {
  await withStore(async ({ store, backend, requests, net, tick }) => {
    // Online finish: the based delete is refused 'shape' whole; the device learns it and sends it again without base.
    const a = await taskWithBlock(store);
    const from = requests.length;
    await store.setDone(a.id, true, L);
    await settle(store);
    assert.deepEqual(sentKinds(requests, from), [['task.set'], ['block.delete+base'], ['block.delete']]);
    assert.deepEqual(live(backend), [], 'the time ahead was emptied');
    assert.deepEqual(store.getHeld(), [], 'the refusal was not held');

    // Offline finish that waits 5 minutes: the device already knows the server cannot check, so it does not send it.
    const b = await taskWithBlock(store, 600);
    net(false);
    await store.setDone(b.id, true, L);
    await store.flush().catch(() => {});
    tick(5 * 60_000);
    net(true);
    const later = requests.length;
    await settle(store);
    assert.deepEqual(sentKinds(requests, later), [['task.set']], 'only the finish went');
    assert.deepEqual(live(backend).map(x => x[0]), [b.block], 'the block stays rather than risk emptying a moved one');
    assert.equal(store.getTask(b.id)!.status, 'done');
    assert.deepEqual(store.getHeld(), []);
  }, { oldServer: true });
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
