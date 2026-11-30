import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId } from './ids';
import { isOpenOngoing, todayListTasks, ONGOING_WRITE, pauseOngoingOp, readOngoing, recordDays, returnOngoingOp, startOngoingOp, gateOngoingOpForSend } from './ongoing';
import type { TuOngoingOp, TuOp } from './ops';
import type { RecordNote } from './stage3';
import type { TuDayRecord, TuTask } from './types';
import { isTuApplyResult, isTuOp, isTuTask, type TuRequest } from './wire';
import { overdueList } from '../compute/overdue';
import { calendarIndex, isLate, openTodayCount } from '../compute/workspace';
import { blockKey, buildTaskBlocks } from '../compute/today-window';
import { buildFolderCard } from '../compute/folder-journey';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { canReplayBatch, nextBatch } from '../store/outbox';

const TODAY = '2026-11-30';
const CLOCK = Date.parse(TODAY + 'T03:00:00Z');
const OWNER = 'ongoing-step1-20261130-synthetic';
const h = () => ({ opId: newOpId(), at: CLOCK, today: TODAY });

async function withFixture(work: (ctx: { store: TuActiveStore; backend: TuMemoryBackend; requests: TuRequest[];
  peer: (ops: TuOp[]) => string[]; server: (id: string) => TuTask | undefined }) => Promise<void>, ongoingWrite = true) {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    ongoingWrite,
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => { requests.push(req); return backend.handle(OWNER, req); },
    wait: async () => {},
  });
  const device = newDeviceId();
  const peer = (ops: TuOp[]) => {
    const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
      commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(isTuApplyResult(r) && r.ok);
    return r.value.results.map(x => x.result);
  };
  const server = (id: string) => backend.inspectBackup(OWNER).rows.tasks.find(t => t.id === id);
  try { await work({ store, backend, requests, peer, server }); } finally { store.close(); }
}
const sentOps = (requests: TuRequest[]) => requests.flatMap(r => r.kind === 'apply' ? r.batch.commands.flatMap(c => c.ops) : []);

async function putDated(store: TuActiveStore, title: string, extra: Partial<{ due_date: string; do_time: string; memo: string }> = {}) {
  const id = newTaskId();
  await store.putTask(id, { title, do_unit: 'day', do_date: '2026-11-26', do_time: extra.do_time ?? null, due_date: extra.due_date ?? null,
    memo: extra.memo ?? null, sort_key: 'M', folder_id: null, parent_id: null });
  await store.flush();
  return id;
}

test('task.ongoing wire shape: return needs a dated place, undo needs undoOf', () => {
  const id = newTaskId();
  const base = { kind: 'task.ongoing', id, opId: newOpId(), at: CLOCK, base: 1, today: TODAY };
  assert.equal(isTuOp({ ...base, action: 'start' }), true);
  assert.equal(isTuOp({ ...base, action: 'pause' }), true);
  assert.equal(isTuOp({ ...base, action: 'start', to: { do_unit: 'day', do_date: TODAY, do_time: null } }), false);
  assert.equal(isTuOp({ ...base, action: 'return', to: { do_unit: 'none', do_date: null, do_time: null }, sort_key: 'M' }), false);
  assert.equal(isTuOp({ ...base, action: 'return', to: { do_unit: 'day', do_date: TODAY, do_time: null }, sort_key: 'M' }), true);
  assert.equal(isTuOp({ ...base, action: 'undo' }), false);
  assert.equal(isTuOp({ ...base, action: 'undo', undoOf: newOpId() }), true);
  assert.equal(isTuOp({ ...base, action: 'archive' }), false);
});

test('start → server row: no date, ext.ongoing, title/memo/due/records kept; resend by opId is idempotent', async () => {
  await withFixture(async ({ store, backend, requests, server }) => {
    const id = await putDated(store, '도시 산책 에세이 읽기', { due_date: '2026-12-05', do_time: '21:00', memo: '1장부터' });
    await store.setProgress(id, 30, '2026-11-26');
    await store.flush();
    const op = startOngoingOp(store.getTask(id)!, h());
    await store.commitOps([op]);
    await store.flush();
    const row = server(id)!;
    assert.deepEqual([row.do_unit, row.do_date, row.do_time], ['none', null, null]);
    assert.deepEqual(readOngoing(row.ext), { mode: 'active', started_on: '2026-11-26', active_since: TODAY });
    assert.equal(row.title, '도시 산책 에세이 읽기');
    assert.equal(row.memo, '1장부터');
    assert.equal(row.due_date, '2026-12-05');
    assert.ok(backend.inspectBackup(OWNER).rows.dayRecords.some(r => r.task_id === id && r.percent === 30));
    assert.equal(isTuTask(row), true);
    // The same batch again (a lost answer): the receipt answers, nothing is written twice.
    const apply = requests.filter(r => r.kind === 'apply').at(-1)!;
    const seq = backend.inspectBackup(OWNER).head.seq;
    const again = backend.handle(OWNER, apply as never);
    assert.ok(isTuApplyResult(again) && again.ok);
    assert.equal(again.value.results.find(r => r.opId === op.opId)?.result, 'applied');
    assert.equal(backend.inspectBackup(OWNER).head.seq, seq);
    assert.ok(sentOps(requests).some(o => o.kind === 'task.ongoing'));
  });
});

test('undo of start puts the date, time and order back; undo is idempotent and never touches records', async () => {
  await withFixture(async ({ store, backend, server, peer }) => {
    const id = await putDated(store, '분기 보고서', { do_time: '10:00' });
    const op = startOngoingOp(store.getTask(id)!, h());
    await store.commitOps([op]);
    await store.flush();
    // Another device records on it meanwhile (this device's own later edits would block its undo button).
    assert.deepEqual(peer([{ kind: 'record.put', id, base: server(id)!.seq, day: TODAY, percent: 40, opId: newOpId(), at: CLOCK }]), ['applied']);
    await store.flush();
    await store.undo({ firstOpId: op.opId });
    await store.flush();
    const row = server(id)!;
    assert.deepEqual([row.do_unit, row.do_date, row.do_time?.slice(0, 5)], ['day', '2026-11-26', '10:00']);
    assert.equal(readOngoing(row.ext), null);
    assert.ok(backend.inspectBackup(OWNER).rows.dayRecords.some(r => r.task_id === id && r.day === TODAY && r.percent === 40));
    const undoOps = backend.inspectBackup(OWNER).operations.filter(o => o.kind === 'task.ongoing' && o.payload.action === 'undo');
    assert.equal(undoOps.length, 1);
    assert.equal(undoOps[0].result, 'applied');
  });
});

test('undo after another device moved it answers kept-other and keeps that device\'s date', async () => {
  await withFixture(async ({ store, server, peer }) => {
    const id = await putDated(store, '자격증 강의');
    const op = startOngoingOp(store.getTask(id)!, h());
    await store.commitOps([op]);
    await store.flush();
    const seq = server(id)!.seq;
    assert.deepEqual(peer([{ kind: 'task.ongoing', id, base: seq, action: 'return', to: { do_unit: 'day', do_date: '2026-12-02', do_time: null }, sort_key: 'N', ...h() }]), ['applied']);
    assert.deepEqual(peer([{ kind: 'task.ongoing', id, base: seq, action: 'undo', undoOf: op.opId, ...h() }]), ['rejected']);
    await store.flush();
    await store.undo({ firstOpId: op.opId }).catch(() => undefined);
    await store.flush();
    const row = server(id)!;
    assert.deepEqual([row.do_unit, row.do_date], ['day', '2026-12-02']);
    assert.equal(readOngoing(row.ext), null);
  });
});

test('pause / resume / return; return makes an ordinary task on the picked day', async () => {
  await withFixture(async ({ store, server }) => {
    const id = await putDated(store, '컴활 강의');
    await store.commitOps([startOngoingOp(store.getTask(id)!, h())]);
    await store.flush();
    await store.commitOps([pauseOngoingOp(store.getTask(id)!, { ...h(), today: '2026-11-30' })]);
    await store.flush();
    assert.equal(readOngoing(server(id)!.ext)?.mode, 'paused');
    assert.equal(readOngoing(server(id)!.ext)?.paused_on, TODAY);
    await store.commitOps([pauseOngoingOp(store.getTask(id)!, h(), true)]);
    await store.flush();
    assert.deepEqual(readOngoing(server(id)!.ext), { mode: 'active', started_on: '2026-11-26', active_since: TODAY });
    await store.commitOps([returnOngoingOp(store.getTask(id)!, { do_unit: 'day', do_date: '2026-12-01', do_time: null }, 'Q', h())]);
    await store.flush();
    const row = server(id)!;
    assert.deepEqual([row.do_unit, row.do_date, row.sort_key, row.first_date], ['day', '2026-12-01', 'Q', '2026-11-26']);
    assert.equal(readOngoing(row.ext), null);
    assert.throws(() => returnOngoingOp(row, { do_unit: 'none', do_date: null, do_time: null }, 'Q', h()), RangeError);
  });
});

test('undo of pause/resume/return puts back only what it changed: another device\'s later order stays (M → Z stays Z)', async () => {
  await withFixture(async ({ store, server, peer }) => {
    const id = await putDated(store, '컴활 강의');
    await store.commitOps([startOngoingOp(store.getTask(id)!, h())]);
    await store.flush();
    const pause = pauseOngoingOp(store.getTask(id)!, h());
    await store.commitOps([pause]);
    await store.flush();
    assert.equal(server(id)!.sort_key, 'M');
    assert.deepEqual(peer([{ kind: 'task.set', id, base: server(id)!.seq, group: 'order', value: { sort_key: 'Z' }, opId: newOpId(), at: CLOCK }]), ['applied']);
    await store.flush();
    await store.undo({ firstOpId: pause.opId });
    await store.flush();
    assert.equal(readOngoing(server(id)!.ext)?.mode, 'active');
    assert.equal(server(id)!.sort_key, 'Z');
    // return: the undo puts the task back in 하는 중 but keeps an order set since by another device.
    const back = returnOngoingOp(store.getTask(id)!, { do_unit: 'day', do_date: '2026-12-01', do_time: null }, 'Q', h());
    await store.commitOps([back]);
    await store.flush();
    assert.deepEqual(peer([{ kind: 'task.set', id, base: server(id)!.seq, group: 'order', value: { sort_key: 'R' }, opId: newOpId(), at: CLOCK }]), ['applied']);
    await store.flush();
    await store.undo({ firstOpId: back.opId });
    await store.flush();
    const row = server(id)!;
    assert.deepEqual([row.do_unit, row.sort_key, readOngoing(row.ext)?.mode], ['none', 'R', 'active']);
  });
});

test('finish keeps ext.ongoing (끝냄 취소 puts it back in 하는 중); pause on a returned task is kept-other', async () => {
  await withFixture(async ({ store, server, peer }) => {
    const id = await putDated(store, '긴 보고서');
    await store.commitOps([startOngoingOp(store.getTask(id)!, h())]);
    await store.flush();
    await store.setDone(id, true, TODAY);
    await store.flush();
    let row = server(id)!;
    assert.equal(row.status, 'done');
    assert.equal(isOpenOngoing(row), false);
    assert.ok(readOngoing(row.ext));
    await store.setDone(id, false, TODAY);
    await store.flush();
    row = server(id)!;
    assert.equal(isOpenOngoing(row), true);
    const seq = row.seq;
    assert.deepEqual(peer([{ kind: 'task.ongoing', id, base: seq, action: 'return', to: { do_unit: 'day', do_date: TODAY, do_time: null }, sort_key: 'M', ...h() }]), ['applied']);
    assert.deepEqual(peer([{ kind: 'task.ongoing', id, base: seq, action: 'pause', ...h() }]), ['kept-other']);
    // A done task cannot start.
    assert.deepEqual(peer([{ kind: 'task.set', id, base: server(id)!.seq, group: 'done', value: { status: 'done', percent: 100, done_on: TODAY }, opId: newOpId(), at: CLOCK }]), ['applied']);
    assert.deepEqual(peer([{ kind: 'task.ongoing', id, base: server(id)!.seq, action: 'start', ...h() }]), ['rejected']);
  });
});

test('a move to a date (an older build) ends 하는 중; undoing that move brings it back; old writes keep ext.ongoing', async () => {
  await withFixture(async ({ store, server, peer }) => {
    const id = await putDated(store, '독서');
    await store.commitOps([startOngoingOp(store.getTask(id)!, h())]);
    await store.flush();
    // An older build's title, memo, due and extra saves keep ext.ongoing.
    const s = () => server(id)!.seq;
    peer([{ kind: 'task.set', id, base: s(), group: 'title', value: { title: '독서 (300쪽)' }, opId: newOpId(), at: CLOCK }]);
    peer([{ kind: 'task.set', id, base: s(), group: 'memo', value: { memo: '메모' }, opId: newOpId(), at: CLOCK }]);
    peer([{ kind: 'task.set', id, base: s(), group: 'due', value: { due_date: '2026-12-20' }, opId: newOpId(), at: CLOCK }]);
    peer([{ kind: 'task.set', id, base: s(), group: 'extra', value: { own_values: { place: '집' } }, opId: newOpId(), at: CLOCK }]);
    assert.equal(readOngoing(server(id)!.ext)?.mode, 'active');
    await store.flush();
    const move: TuOp = { kind: 'task.move', id, base: server(id)!.seq, today: TODAY, to: { do_unit: 'day', do_date: '2026-12-03', do_time: null }, sort_key: 'M', opId: newOpId(), at: CLOCK };
    await store.commitOps([move]);
    await store.flush();
    assert.equal(readOngoing(server(id)!.ext), null);
    assert.equal(server(id)!.do_date, '2026-12-03');
    await store.undo({ firstOpId: move.opId });
    await store.flush();
    const row = server(id)!;
    assert.equal(row.do_unit, 'none');
    assert.equal(readOngoing(row.ext)?.mode, 'active');
    assert.equal(row.title, '독서 (300쪽)');
  });
});

test('switch off: no task.ongoing leaves the device (it waits in the outbox), rows with ext.ongoing still read', async () => {
  await withFixture(async ({ store, requests, server, backend }) => {
    const id = await putDated(store, '읽기');
    // Written by a switch-on device: this device (switch off) pulls it and reads it.
    const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(),
      commands: [{ cmdId: newCmdId(), ops: [{ kind: 'task.ongoing', id, base: server(id)!.seq, action: 'start', ...h() }] }] } });
    assert.ok(isTuApplyResult(r) && r.ok);
    await store.flush();
    assert.equal(isOpenOngoing(store.getTask(id)!), true);
    const before = sentOps(requests).length;
    await store.commitOps([pauseOngoingOp(store.getTask(id)!, h())]);
    await store.flush();
    assert.equal(sentOps(requests).slice(before).some(o => o.kind === 'task.ongoing'), false);
    assert.equal(readOngoing(server(id)!.ext)?.mode, 'active');
    // Other writes keep flowing past it.
    await store.setTitle(id, '읽기 2');
    await store.flush();
    assert.equal(server(id)!.title, '읽기 2');
    assert.equal(readOngoing(server(id)!.ext)?.mode, 'active');
  }, false);
  // Step B: the switch is on; the off behaviour above is kept by passing false.
  assert.equal(ONGOING_WRITE, true);
  const op: TuOngoingOp = { kind: 'task.ongoing', id: newTaskId(), base: 0, action: 'start', ...h() };
  assert.equal(gateOngoingOpForSend(op), op);
  assert.equal(gateOngoingOpForSend(op, false), null);
  assert.equal(gateOngoingOpForSend(op, true), op);
});

test('nextBatch keeps a waiting task.ongoing command in the outbox while the switch is off', () => {
  const op: TuOngoingOp = { kind: 'task.ongoing', id: newTaskId(), base: 0, action: 'start', ...h() };
  const s = { rows: new Map(), held: new Map(), outbox: new Map([[1, { key: 1, cmdId: newCmdId(), ops: [op], createdAt: CLOCK }]]),
    meta: { deviceId: 'd', cursor: 0, epoch: 1, state: 'moved', undo: [], batch: null, serial: 1, generation: 0, stop: null, persisted: true, lease: null } } as never;
  assert.equal(nextBatch(s, CLOCK, true, true, false), null);
  assert.equal((s as { outbox: Map<number, unknown> }).outbox.size, 1);
  const batch = nextBatch(s, CLOCK, true, true, true);
  assert.equal(batch?.commands[0].ops[0], op);
});

const meta = { deviceId: 'd', cursor: 0, epoch: 1, state: 'moved', undo: [], batch: null, serial: 9, generation: 0, stop: null, persisted: true, lease: null };
const queued = (key: number, ops: TuOp[], batchId?: string) => [key, { key, cmdId: newCmdId(), ops, createdAt: CLOCK, ...(batchId ? { batchId } : {}) }] as const;
const titleOp = (id: string, title: string): TuOp => ({ kind: 'task.set', id, base: 1, group: 'title', value: { title }, opId: newOpId(), at: CLOCK });

test('OFF: a queued task.ongoing never blocks later writes (same id, other id), across an assigned batch, and replays on ON', async () => {
  const database = memoryDatabase({ durable: true });
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const requests: TuRequest[] = [];
  const open = (ongoingWrite: boolean) => createTuStore({ owner: OWNER, database, autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 }, ongoingWrite,
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => { requests.push(req); return backend.handle(OWNER, req); }, wait: async () => {} });
  const row = (id: string) => backend.inspectBackup(OWNER).rows.tasks.find(t => t.id === id)!;
  let store = await open(true);
  const a = await putDated(store, '읽기'), b = await putDated(store, '장보기');
  await store.commitOps([startOngoingOp(store.getTask(a)!, h())]);
  await store.flush();
  store.close();
  store = await open(false);
  await store.commitOps([pauseOngoingOp(store.getTask(a)!, h())]);
  await store.setTitle(a, '읽기 300쪽');
  await store.setTitle(b, '장보기 저녁');
  await store.flush();
  assert.deepEqual([row(a).title, row(b).title, readOngoing(row(a).ext)?.mode], ['읽기 300쪽', '장보기 저녁', 'active']);
  assert.equal(store.getHasUnsent(), true);
  assert.equal(store.getHeld().length, 0);
  store.close();
  store = await open(true);
  await store.flush();
  assert.equal(readOngoing(row(a).ext)?.mode, 'paused');
  assert.equal(row(a).title, '읽기 300쪽');
  assert.equal(store.getHasUnsent(), false);
  store.close();
  // An assigned (not yet answered) batch holding it may already have reached the server: an OFF build resends it
  // whole, same batchId and op list (Codex 11/30 r3); later writes follow in the next batch.
  const ongoing: TuOngoingOp = { kind: 'task.ongoing', id: a, base: 0, action: 'resume', ...h() };
  const other = titleOp(b, '다른 일'), same = titleOp(a, '같은 일');
  const assigned = { schema: 'flowme-tu-batch/1', epoch: 1, deviceId: 'd', batchId: 'batch-1', cursor: 0,
    commands: [{ cmdId: 'c1', ops: [ongoing] }, { cmdId: 'c2', ops: [other] }] };
  const s = { rows: new Map(), held: new Map(), meta: { ...meta, batch: assigned },
    outbox: new Map([[1, { key: 1, cmdId: 'c1', ops: [ongoing], createdAt: CLOCK, batchId: 'batch-1' }], [2, { key: 2, cmdId: 'c2', ops: [other], createdAt: CLOCK, batchId: 'batch-1' }],
      queued(3, [same])]) } as never as Parameters<typeof nextBatch>[0];
  const sent = nextBatch(s, CLOCK, true, true, false)!;
  assert.equal(sent.batchId, 'batch-1');
  assert.deepEqual(sent.commands.flatMap(c => c.ops), [ongoing, other]);
  assert.equal(s.outbox.get(1)!.batchId, 'batch-1');
  assert.equal(s.outbox.get(3)!.batchId, undefined, 'the later write waits for the next batch, not blocked');
  // An unanswered batch already sent goes again as it was, task.ongoing included: the switch never stalls the queue.
  assert.equal(canReplayBatch(assigned as never), true);
});

test('OFF: a create and 하는 중으로 in one command wait together; a later same-id edit waits behind them; status says 하는 중 변경 대기; ON replays in order', async () => {
  const database = memoryDatabase({ durable: true });
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const open = (ongoingWrite: boolean) => createTuStore({ owner: OWNER, database, autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 }, ongoingWrite,
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(OWNER, req), wait: async () => {} });
  const row = (id: string) => backend.inspectBackup(OWNER).rows.tasks.find(t => t.id === id);
  let store = await open(false);
  const x = newTaskId(), child = newTaskId(), other = await putDated(store, '장보기');
  await store.commitOps([{ kind: 'task.put', id: x, opId: newOpId(), at: CLOCK, row: { title: '긴 보고서', do_unit: 'day', do_date: TODAY, sort_key: 'M' } },
    { kind: 'task.ongoing', id: x, base: 0, action: 'start', ...h() }]);
  await store.flush();
  assert.deepEqual(store.getStatus(), { state: 'saving', count: 1, ongoingWaiting: 1 });
  await store.setTitle(x, '분기 보고서');
  await store.putTask(child, { title: '표 정리', parent_id: x, do_unit: 'none', sort_key: 'M' });
  await store.setTitle(other, '장보기 저녁');
  await store.flush();
  assert.equal(row(x), undefined);
  assert.equal(row(child), undefined);
  assert.equal(row(other)?.title, '장보기 저녁');
  assert.equal(store.getHeld().length, 0);
  assert.equal(store.getStatus().ongoingWaiting, 1);
  store.close();
  store = await open(true);
  await store.flush();
  assert.equal(row(x)?.title, '분기 보고서');
  assert.equal(readOngoing(row(x)!.ext)?.mode, 'active');
  assert.equal(row(child)?.parent_id, x);
  assert.equal(store.getHeld().length, 0);
  assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 });
  store.close();
});

test('a refused task.ongoing is held and visible; an unknown kind still goes to shape as on the live build', async () => {
  await withFixture(async ({ store, backend }) => {
    const id = await putDated(store, '읽기');
    backend.setOngoingAllowed(OWNER, false);
    await store.commitOps([startOngoingOp(store.getTask(id)!, h())]);
    await store.flush();
    const held = store.getHeld();
    assert.equal(held.length, 1);
    assert.equal(held[0].ops[0].kind, 'task.ongoing');
  });
  const unknown = { kind: 'task.someday', id: newTaskId(), opId: newOpId(), at: CLOCK } as never as TuOp;
  const s = { rows: new Map(), held: new Map(), meta: { ...meta }, outbox: new Map([queued(1, [unknown]), queued(2, [titleOp(newTaskId(), 'x')])]) } as never as Parameters<typeof nextBatch>[0];
  const batch = nextBatch(s, CLOCK, true, true, false)!;
  assert.equal(batch.commands.length, 1);
  assert.equal(s.outbox.has(1), false);
  assert.equal([...s.held.values()][0].reason, 'shape');
  assert.equal(isTuOp(unknown), false);
});

test('server refuses task.ongoing for an account outside the preview', () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const id = newTaskId();
  const put = { kind: 'task.put' as const, id, opId: newOpId(), at: CLOCK, row: { title: 'x', do_unit: 'day' as const, do_date: TODAY, sort_key: 'M' } };
  backend.setOngoingAllowed(OWNER, false);
  const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(),
    commands: [{ cmdId: newCmdId(), ops: [put] }, { cmdId: newCmdId(), ops: [{ kind: 'task.ongoing', id, base: 1, action: 'start', ...h() }] }] } });
  assert.ok(isTuApplyResult(r) && r.ok);
  assert.deepEqual(r.value.results.map(x => x.result), ['applied', 'rejected']);
});

const task = (over: Partial<TuTask>): TuTask => ({
  id: newTaskId(), parent_id: null, folder_id: null, title: 't', sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'none', do_date: null, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: CLOCK + '', updated_at: CLOCK + '', deleted_at: null, ...over,
});
const ONGOING = { ongoing: { mode: 'active', started_on: '2026-11-02', active_since: '2026-11-02' } };

test('여기까지 on a 하는 중 closes the day as partial but keeps it open; an ordinary task still ends; only 끝내기 finishes', async () => {
  await withFixture(async ({ store, backend, server, peer }) => {
    const goal = { own_values: { goal: { target: 300, unit: '쪽' } } };
    const id = await putDated(store, '도시 산책 에세이 읽기');
    const plain = await putDated(store, '보통 할 일');
    for (const t of [id, plain]) assert.deepEqual(peer([{ kind: 'task.set', id: t, base: server(t)!.seq, group: 'extra', value: goal, opId: newOpId(), at: CLOCK }]), ['applied']);
    await store.flush();
    await store.commitOps([startOngoingOp(store.getTask(id)!, h())]);
    await store.flush();
    const partial = (t: string): TuOp => ({ kind: 'record.put', id: t, base: server(t)!.seq, day: TODAY, percent: 15, amount: 45, end: 'partial', opId: newOpId(), at: CLOCK });
    await store.commitOps([partial(id)]);
    await store.commitOps([partial(plain)]);
    await store.flush();
    const day = (t: string) => backend.inspectBackup(OWNER).rows.dayRecords.find(r => r.task_id === t && r.day === TODAY)!;
    const row = server(id)!;
    assert.deepEqual([row.status, row.done_on, row.percent], ['open', null, 15]);
    assert.equal(isOpenOngoing(row), true);
    assert.equal(readOngoing(row.ext)?.mode, 'active');
    assert.deepEqual([day(id).done_kind, day(id).amount, day(id).percent], ['partial', 45, 15]);
    // The device shows the same (its optimistic copy agrees with the server).
    assert.equal(store.getTask(id)!.status, 'open');
    // An ordinary task: 여기까지 ends it exactly as before.
    assert.deepEqual([server(plain)!.status, server(plain)!.percent, day(plain).done_kind], ['done', 100, 'partial']);
    // 끝내기 finishes the 하는 중 task.
    await store.setDone(id, true, TODAY);
    await store.flush();
    assert.equal(server(id)!.status, 'done');
    assert.equal(isOpenOngoing(server(id)!), false);
  });
});

test('today\'s remaining count leaves out an open 하는 중 even when it is due today; the deadline mark stays', () => {
  const ongoingDue = task({ title: '보고서', due_date: TODAY, ext: ONGOING });
  const plainDue = task({ title: '서류', due_date: TODAY });
  const dated = task({ title: '장보기', do_unit: 'day', do_date: TODAY });
  const cal = calendarIndex([ongoingDue, plainDue, dated], TODAY, null);
  assert.equal(openTodayCount(cal, TODAY), 2);
  assert.equal(cal.days.get(TODAY)?.some(t => t.id === ongoingDue.id), false);
  assert.equal(cal.due.has(TODAY), true);
  assert.equal(openTodayCount({ days: new Map([[TODAY, [ongoingDue, dated]]]) }, TODAY), 1);
});

test('today list: an open 하는 중 leaves, one finished today shows on today (끝낸 일), older finished ones stay out', () => {
  const open = task({ title: '읽기', ext: ONGOING });
  const doneToday = task({ title: '보고서', status: 'done', percent: 100, done_on: TODAY, ext: ONGOING });
  const doneBefore = task({ title: '강의', status: 'done', percent: 100, done_on: '2026-11-20', ext: ONGOING });
  const plain = task({ title: '장보기', do_unit: 'day', do_date: TODAY });
  const list = todayListTasks([open, doneToday, doneBefore, plain], TODAY);
  assert.deepEqual(list.map(t => t.title), ['보고서', '장보기']);
  assert.deepEqual([list[0].do_unit, list[0].do_date, list[0].status], ['day', TODAY, 'done']);
  const blocks = buildTaskBlocks(list, [], TODAY);
  assert.ok(blocks.get(blockKey('day', TODAY))?.unfiled.some(l => l.task.id === doneToday.id && l.task.status === 'done'));
  assert.equal(todayListTasks([plain], TODAY)[0], plain);
});

test('G-02: the initial TU path (static imports from TuApp) names task.ongoing only in the queue files and never loads the command module', () => {
  const root = path.resolve(__dirname, '../../../..');
  const seen = new Set<string>();
  const resolve = (from: string, spec: string) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')])
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    return null;
  };
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = fs.readFileSync(file, 'utf8');
    // Static value imports and re-exports only; import()/lazy()/v4Part chunks and type-only imports are not initial.
    for (const m of src.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
      if (/.css$/.test(m[1])) continue;
      const next = resolve(file, m[1]);
      if (next) walk(next);
    }
  };
  walk(path.join(root, 'components/flow/task-unit/TuApp.tsx'));
  const files = [...seen].map(f => path.relative(root, f).replace(/\\/g, '/'));
  assert.ok(files.includes('lib/flow/task-unit/compute/workspace.ts') && files.includes('lib/flow/task-unit/store/create-store.ts'), 'walk reached the store');
  assert.ok(files.includes('lib/flow/task-unit/model/ongoing-read.ts'));
  assert.equal(files.includes('lib/flow/task-unit/model/ongoing.ts'), false);
  // The kind string is allowed where the queue must know it (Codex r2); the decision module never is.
  const literal = (f: string) => /(?<!<)['"]task\.ongoing['"]/.test(fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''));
  const allowed = ['model/wire.ts', 'model/conflict.ts', 'model/ongoing-wire.ts', 'store/outbox.ts', 'store/undo.ts', 'store/create-store.ts'].map(f => 'lib/flow/task-unit/' + f);
  assert.deepEqual([...seen].filter(literal).map(f => path.relative(root, f).split(path.sep).join('/')).filter(f => !allowed.includes(f)), []);
});

test('overdue and late exclude an open 하는 중 even past its deadline; the deadline itself stays', () => {
  const ongoing = task({ due_date: '2026-11-20', ext: ONGOING });
  const plain = task({ due_date: '2026-11-20' });
  assert.equal(isLate(ongoing, TODAY), false);
  assert.equal(isLate(plain, TODAY), true);
  const list = overdueList([ongoing, plain], TODAY);
  assert.deepEqual(list.items.concat(list.older).map(i => i.id), [plain.id]);
  assert.equal(ongoing.due_date, '2026-11-20');
});

test('record days: a number, an ending or a note counts once a day; a move, a timer start or a deleted note does not', () => {
  const id = newTaskId();
  const rec = (day: string, over: Partial<TuDayRecord>): TuDayRecord => ({ task_id: id, day, percent: null, moved_to: null, moved_unit: null, late_days: null,
    memo: null, do_time: null, done_subtask_ids: null, source: 'user', ext: {}, at_ms: CLOCK, device_id: 'd', seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over });
  const note = (day: string, fields: Record<string, string>, deleted = false): RecordNote => ({ target_type: 'task', target_id: id, day, fields,
    version: 'v', device_id: 'd', at_ms: CLOCK, seq: 1, created_at: '', updated_at: '', deleted_at: deleted ? 'x' : null });
  const records = [rec('2026-11-02', { amount: 45 }), rec('2026-11-03', { moved_to: '2026-11-04', percent: null }),
    rec('2026-11-05', { started_at: '2026-11-05T01:00:00Z' }), rec('2026-11-06', { ext: { rec_values: { note: '예전 메모' } } }),
    rec('2026-11-07', { ext: { rec_values: { note: '지운 메모' } } }), rec('2026-11-09', { amount: 60, deleted_at: 'x' })];
  const notes = [note('2026-11-02', { note: '1장' }), note('2026-11-08', { note: '메모만' }), note('2026-11-07', {}, true)];
  assert.deepEqual(recordDays(id, records, notes), ['2026-11-02', '2026-11-06', '2026-11-08']);
});

test('folder 7-day rhythm counts an ongoing task\'s record days as dots', () => {
  const folder = { id: 'folder-1', title: '독서', parent_id: null, sort_key: 'M', groups: {}, ext: {}, delete_batch: null, color: null, icon: null,
    end_date: null, pinned: false, closed_on: null, source: null, seq: 1, created_at: '', updated_at: '', deleted_at: null };
  const t = task({ folder_id: 'folder-1', ext: ONGOING });
  const rec = (day: string): TuDayRecord => ({ task_id: t.id, day, percent: null, amount: 10, moved_to: null, moved_unit: null, late_days: null, memo: null,
    do_time: null, done_subtask_ids: null, source: 'user', ext: {}, at_ms: CLOCK, device_id: 'd', seq: 1, created_at: '', updated_at: '', deleted_at: null });
  const card = buildFolderCard(folder, [t], [], [], [rec('2026-11-28'), rec(TODAY), rec('2026-11-01')], TODAY);
  assert.equal(card.secondLine?.kind, 'rhythm');
  const dots = card.secondLine && 'dots' in card.secondLine ? card.secondLine.dots : [];
  assert.deepEqual(dots.filter(d => d.done).map(d => d.date), ['2026-11-28', TODAY]);
  assert.match(card.secondLine!.text, /기록 2일/);
});

test('SQL files: guard pins the replaced function, rollback restores it, verify is read-only', () => {
  const root = path.resolve(__dirname, '../../../../supabase');
  const name = '20261130120000_flowme_tu_ongoing_v1';
  const up = fs.readFileSync(path.join(root, 'migrations', name + '.sql'), 'utf8');
  const down = fs.readFileSync(path.join(root, 'rollback', name + '.sql'), 'utf8');
  const verify = fs.readFileSync(path.join(root, 'operator', name + '_verify.sql'), 'utf8');
  assert.match(up, /BASE_CHANGED/);
  assert.match(up, /34e363bd59aeca3ec6ac810e0d458766/);
  assert.match(up, /op->>'end'='partial'/);
  assert.match(up, /'sort_key',t\.sort_key,'first_date',t\.first_date/);
  assert.match(up, /task\.sort_key is not distinct from e#>>'\{after,sort_key\}'/);
  assert.match(verify, /actor\(role_name\)/);
  assert.match(verify, /coalesce\(o\.effect \? 'before'/);
  assert.match(up, /create or replace function flowme_private\.tu_task_ongoing_op_v1\(op jsonb, mark jsonb\)/);
  assert.match(up, /'task\.ongoing'/);
  assert.match(down, /create or replace function flowme_private\.tu_operation_internal_v1/);
  assert.match(down, /drop function if exists flowme_private\.tu_task_ongoing_op_v1/);
  assert.match(verify, /begin read only/i);
  assert.doesNotMatch(verify.replace(/--.*$/gm, ''), /\b(insert|update|delete|create|drop|alter)\b/i);
});

test('a task for tomorrow becomes 하는 중 starting today, never in the future (server and device agree)', async () => {
  await withFixture(async ({ store, server }) => {
    const id = newTaskId();
    await store.putTask(id, { title: '자동차 보험 등록', do_unit: 'day', do_date: '2026-12-01', sort_key: 'M', folder_id: null, parent_id: null });
    await store.flush();
    await store.commitOps([startOngoingOp(store.getTask(id)!, h())]);
    assert.equal(readOngoing(store.getTask(id)!.ext)?.started_on, TODAY);
    await store.flush();
    assert.deepEqual(readOngoing(server(id)!.ext), { mode: 'active', started_on: TODAY, active_since: TODAY });
  });
});

test('SQL 20261130180000: replaces only tu_task_ongoing_op_v1, pinned to the applied body; least(…, today)', () => {
  const root = path.resolve(__dirname, '../../../../supabase');
  const name = '20261130180000_flowme_tu_ongoing_start_clamp_v1';
  const up = fs.readFileSync(path.join(root, 'migrations', name + '.sql'), 'utf8');
  const down = fs.readFileSync(path.join(root, 'rollback', name + '.sql'), 'utf8');
  const verify = fs.readFileSync(path.join(root, 'operator', name + '_verify.sql'), 'utf8');
  assert.match(up, /9ee301842565175d564015aa9f96dc99/);
  assert.equal((up.match(/create or replace function/g) ?? []).length, 1);
  assert.match(up, /'started_on',least\(coalesce\(task\.first_date,task\.do_date,\(op->>'today'\)::date\),\(op->>'today'\)::date\)/);
  assert.match(down, /'started_on',coalesce\(task\.first_date,task\.do_date,\(op->>'today'\)::date\)/);
  assert.match(verify, /begin read only/i);
  assert.doesNotMatch(verify.replace(/--.*$/gm, ''), /\b(insert|update|delete|create|drop|alter)\b/i);
});
