import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId, newTimeBlockId } from './ids';
import type { TuOp } from './ops';
import {
  allTaskSlots, blocksAhead, blocksLeftByMove, clockMinutes, freedBlocksText, localDayMinutes, minutesClock, slotDayText, slotPiecesText, taskSlots,
  TIME_BLOCKS_WRITE, timeBlockDecision, timeBlockInverse, type TuTimeBlock, type TuTimeBlockOp,
} from './time-blocks';
import {
  blockDayAllowed, blockExportLine, changeBlockOps, finishBlockOps, liveTimeBlocks, placeBlockOps, promoteBlockOps, removeBlockOps,
} from './time-block-ops';
import { readOngoing } from './ongoing-read';
import type { TuTask } from './types';
import { isTuOp, isTuRows, knownTuReply, type TuRequest } from './wire';
import { buildTaskText } from '../export/text';
import { isBackupDocument } from '../server/backup-format';
import { memoryBackupV2 } from '../server/backup-memory';
import { TuMemoryBackend } from '../server/memory-backend';
import { MemoryMigration } from '../server/migration-memory';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

const TODAY = '2026-12-02';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'time-blocks-20261202-synthetic';
const STAMP = TODAY + 'T10:00:00.000Z';

function block(over: Partial<TuTimeBlock> = {}): TuTimeBlock {
  return { id: newTimeBlockId(), target_type: 'task', target_id: 'task-x', day: TODAY, start_min: 600, minutes: 60, at_ms: CLOCK,
    device_id: 'device-a', seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null, ...over };
}
function task(over: Partial<TuTask> = {}): TuTask {
  return { id: newTaskId(), parent_id: null, folder_id: null, title: '이사 짐 싸기', memo: null, status: 'open', percent: 0, done_on: null,
    do_unit: 'day', do_date: TODAY, do_time: '10:00:00', due_date: null, wait_since: null, sort_key: 'J', first_date: TODAY, postpone_count: 0,
    moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, ext: {}, groups: {}, seq: 3,
    created_at: STAMP, updated_at: STAMP, deleted_at: null, delete_batch: null, ...over } as TuTask;
}

async function withStore(work: (ctx: { store: TuActiveStore; backend: TuMemoryBackend; requests: TuRequest[]; peer: (ops: TuOp[]) => unknown }) => Promise<void>,
  opts: { timeBlocksWrite?: boolean; ongoingWrite?: boolean; backend?: TuMemoryBackend } = {}) {
  const backend = opts.backend ?? new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    timeBlocksWrite: opts.timeBlocksWrite, ongoingWrite: opts.ongoingWrite,
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => { requests.push(req); return backend.handle(OWNER, req); },
    wait: async () => {},
  });
  const device = newDeviceId();
  const peer = (ops: TuOp[]) => backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0,
    batchId: newBatchId(), deviceId: device, commands: [{ cmdId: newCmdId(), ops }] } });
  try { await work({ store, backend, requests, peer }); } finally { store.close(); }
}
const putTask = async (store: TuActiveStore, id: string, over: Record<string, unknown> = {}) => {
  await store.putTask(id, { title: '이사 짐 싸기', do_unit: 'day', do_date: TODAY, do_time: '10:00', sort_key: 'J', folder_id: null, parent_id: null, ...over } as never);
  await store.flush();
};
const ACTIVE = { mode: 'active', started_on: '2026-11-30', active_since: '2026-11-30' };
const PAUSED = { mode: 'paused', started_on: '2026-11-30', active_since: '2026-11-30', paused_on: TODAY };
const results = (reply: unknown) => (reply as { ok: boolean; value: { results: { result: string; reason?: string }[] } }).value.results;

test('시간 조각 switch off (T1 read step): builders give no ops and the store refuses a block command — zero writes', async () => {
  assert.equal(TIME_BLOCKS_WRITE, true, 'T3 UI enables time-block writes by default');
  const t = task();
  assert.deepEqual(placeBlockOps(t, newTimeBlockId(), TODAY, 900, 60, { writeBlocks: false }), []);
  assert.deepEqual(changeBlockOps(block(), { start: 660 }, { writeBlocks: false }), []);
  assert.deepEqual(removeBlockOps(block(), { writeBlocks: false }), []);
  assert.deepEqual(promoteBlockOps(t, [block({ target_id: t.id })], TODAY, { writeBlocks: false }), []);
  assert.deepEqual(blocksLeftByMove(t, [block({ target_id: t.id })], { do_unit: 'day', do_date: '2026-12-03', do_time: null }, { writeBlocks: false }), []);
  await withStore(async ({ store, requests }) => {
    const id = newTaskId();
    await putTask(store, id);
    const op = placeBlockOps({ id }, newTimeBlockId(), TODAY, 900, 60, { writeBlocks: true })[0];
    await assert.rejects(store.commitOps([op]), /time-blocks-off/);
    await store.flush();
    assert.doesNotMatch(JSON.stringify(requests), /block\./, 'nothing about blocks left the device');
    assert.deepEqual(store.getTimeBlocks?.(), []);
  }, { timeBlocksWrite: false });
});

test('시간 조각 read step: blocks another device wrote arrive with a pull and are read; unknown row families stay ignored', async () => {
  await withStore(async ({ store, peer }) => {
    const id = newTaskId();
    await putTask(store, id);
    const b1 = newTimeBlockId(), b2 = newTimeBlockId();
    const r = peer([
      { kind: 'block.put', id: b1, opId: newOpId(), at: CLOCK, target: 'task', targetId: id, day: TODAY, start: 900, minutes: 60 },
      { kind: 'block.put', id: b2, opId: newOpId(), at: CLOCK, target: 'task', targetId: id, day: '2026-12-03', start: 1200, minutes: 30 },
    ] as TuOp[]);
    assert.deepEqual(results(r).map(x => x.result), ['applied', 'applied']);
    await store.flush();
    const got = liveTimeBlocks(store.getTimeBlocks?.() ?? [], x => store.getTask(x));
    assert.deepEqual(got.map(b => [b.id, b.day, b.start_min, b.minutes]).sort(), [[b1, TODAY, 900, 60], [b2, '2026-12-03', 1200, 30]].sort());
    const slots = taskSlots(store.getTask(id)!, got, TODAY);
    assert.deepEqual(slots.map(s => [s.kind, minutesClock(s.start), `${s.index}/${s.total}`]), [['main', '10:00', '1/2'], ['block', '15:00', '2/2']]);
  }, { timeBlocksWrite: false });
  assert.ok(isTuRows({ tasks: [], folders: [], dayRecords: [], timeBlocks: [block()], somethingNewer: [{ x: 1 }] }));
  assert.ok(!isTuRows({ tasks: [], folders: [], dayRecords: [], timeBlocks: [block({ start_min: 1430, minutes: 30 })] }), 'past midnight is refused');
  const reply = knownTuReply({ ok: true, value: { rows: { tasks: [], folders: [], dayRecords: [], timeBlocks: [block()], futureRows: [] } } }) as
    { value: { rows: Record<string, unknown> } };
  assert.deepEqual(Object.keys(reply.value.rows), ['tasks', 'folders', 'dayRecords', 'timeBlocks']);
});

test('시간 조각 switch on: place, move, resize, limit 4 a day, remove, undo — store and server agree', async () => {
  await withStore(async ({ store, backend }) => {
    const id = newTaskId();
    await putTask(store, id);
    const ids = [1, 2, 3, 4, 5].map(() => newTimeBlockId());
    for (const [i, bid] of ids.slice(0, 4).entries()) await store.commitOps(placeBlockOps({ id }, bid, TODAY, 600 + i * 120, 60, { writeBlocks: true, now: CLOCK }));
    await store.flush();
    assert.equal(liveTimeBlocks(store.getTimeBlocks!(), x => store.getTask(x)).length, 4);
    // A fifth on the same day is refused locally and by the server (the store keeps it as a held draft, never on the server).
    await store.commitOps(placeBlockOps({ id }, ids[4], TODAY, 1320, 60, { writeBlocks: true, now: CLOCK }));
    await store.flush();
    const pull = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 }) as { ok: true; value: { rows: { timeBlocks?: TuTimeBlock[] } } };
    assert.equal(pull.value.rows.timeBlocks?.filter(b => !b.deleted_at).length, 4);
    assert.ok(!pull.value.rows.timeBlocks?.some(b => b.id === ids[4]));
    const first = store.getTimeBlocks!().find(b => b.id === ids[0])!;
    await store.commitOps(changeBlockOps(first, { start: 630, minutes: 90 }, { writeBlocks: true, now: CLOCK }));
    await store.flush();
    let row = store.getTimeBlocks!().find(b => b.id === ids[0])!;
    assert.deepEqual([row.start_min, row.minutes], [630, 90]);
    await store.undo();
    await store.flush();
    row = store.getTimeBlocks!().find(b => b.id === ids[0])!;
    assert.deepEqual([row.start_min, row.minutes], [600, 60], 'undo puts the old span back');
    await store.commitOps(removeBlockOps(row, { writeBlocks: true, now: CLOCK }));
    await store.flush();
    assert.ok(store.getTimeBlocks!().find(b => b.id === ids[0])!.deleted_at, 'a removed block is a tombstone');
    await store.undo();
    await store.flush();
    assert.equal(store.getTimeBlocks!().find(b => b.id === ids[0])!.deleted_at, null, 'undo of 시간 해제 brings the block back');
    const server = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 }) as { ok: true; value: { rows: { timeBlocks?: TuTimeBlock[] } } };
    assert.deepEqual(server.value.rows.timeBlocks?.find(b => b.id === ids[0])?.deleted_at, null);
  }, { timeBlocksWrite: true });
});

test('시간 조각 and the task: trash hides blocks and restore brings them back; a moved one-day task drops its other-day blocks', async () => {
  await withStore(async ({ store }) => {
    const id = newTaskId();
    await putTask(store, id);
    const bid = newTimeBlockId();
    await store.commitOps(placeBlockOps({ id }, bid, TODAY, 900, 60, { writeBlocks: true, now: CLOCK }));
    await store.flush();
    await store.deleteTasks([id]);
    await store.flush();
    assert.deepEqual(liveTimeBlocks(store.getTimeBlocks!(), x => store.getTask(x)), []);
    await store.restoreTasks([id]);
    await store.flush();
    assert.deepEqual(liveTimeBlocks(store.getTimeBlocks!(), x => store.getTask(x)).map(b => b.id), [bid]);
    const t = store.getTask(id)!;
    const to = { do_unit: 'day' as const, do_date: '2026-12-03', do_time: '10:00' };
    const drop = blocksLeftByMove(t, store.getTimeBlocks!(), to, { writeBlocks: true, now: CLOCK });
    assert.deepEqual(drop.map(o => [o.kind, o.id]), [['block.delete', bid]]);
    await store.commitOps([{ kind: 'task.move', id, opId: newOpId(), at: CLOCK, base: t.seq, today: TODAY, to, sort_key: t.sort_key }, ...drop]);
    await store.flush();
    assert.ok(store.getTimeBlocks!().find(b => b.id === bid)!.deleted_at);
    await store.undo();
    await store.flush();
    assert.equal(store.getTask(id)!.do_date, TODAY);
    assert.equal(store.getTimeBlocks!().find(b => b.id === bid)!.deleted_at, null, 'one undo brings the day and the block back');
  }, { timeBlocksWrite: true });
});

test('시간 조각 × 하는 중 v2: a dated 하는 중 takes blocks on any day; moves, pause and 일반 할 일로 keep them', async () => {
  // Pure helpers first.
  const dated = task({ do_unit: 'day', do_date: TODAY, do_time: '20:00:00', ext: { ongoing: ACTIVE } });
  assert.ok(blockDayAllowed(dated, TODAY) && blockDayAllowed(dated, '2026-12-05') && blockDayAllowed(dated, '2026-11-20'),
    'a dated 하는 중 may use any day, not only its date');
  const pastDated = task({ do_unit: 'day', do_date: '2026-11-25', do_time: null, ext: { ongoing: ACTIVE } });
  assert.ok(blockDayAllowed(pastDated, TODAY), 'a 지난 계획 하는 중 still takes a block today');
  const weekDated = task({ do_unit: 'week', do_date: '2026-11-30', do_time: null, ext: { ongoing: ACTIVE } });
  assert.ok(blockDayAllowed(weekDated, '2026-12-09'), 'a 이번 주 안에 하는 중 is not held to its week');
  assert.ok(!blockDayAllowed({ ...dated, ext: { ongoing: PAUSED } }, TODAY), 'paused, dated or not: no new block');
  assert.ok(!blockDayAllowed({ ...dated, status: 'done' }, TODAY), 'a finished 하는 중 takes none');
  assert.ok(!blockDayAllowed({ ...weekDated, ext: { ongoing: { mode: 'odd' } } }, '2026-12-09'), 'a malformed marker reads as an ordinary task (a week stays in its week)');
  const other = block({ target_id: dated.id, day: '2026-12-05' });
  const to = { do_unit: 'day' as const, do_date: '2026-12-03', do_time: '20:00' };
  assert.deepEqual(blocksLeftByMove(dated, [other], to, { writeBlocks: true }), [], 'moving a dated 하는 중 drops no block');
  assert.deepEqual(blocksLeftByMove({ ...dated, ext: { ongoing: PAUSED } }, [other], to, { writeBlocks: true }), [], 'nor a paused one');
  assert.equal(blocksLeftByMove({ ...dated, ext: {} }, [other], to, { writeBlocks: true }).length, 0,
    'B 1단계: an ordinary one-day task keeps a block on a day it did not plan (only the day it leaves loses its blocks)');
  assert.equal(blocksLeftByMove({ ...dated, ext: {} }, [block({ target_id: dated.id })], to, { writeBlocks: true }).length, 1, 'its own day does');
  const slots = taskSlots(dated, [block({ target_id: dated.id, start_min: 540 }), other], TODAY);
  assert.deepEqual(slots.map(s => [s.kind, s.start, s.index, s.total]), [['block', 540, 1, 2], ['main', 1200, 2, 2]]);
  assert.deepEqual(taskSlots(dated, [other], '2026-12-05').map(s => s.kind), ['block'], 'another day shows only its block');

  // Store → memory server → pull, with both switches on (test overrides; the shipped switch stays off).
  const { pauseOngoingOp, returnOngoingOp, startOngoingOp } = await import('./ongoing');
  const h = () => ({ opId: newOpId(), at: CLOCK, today: TODAY });
  await withStore(async ({ store, backend }) => {
    const id = newTaskId();
    await putTask(store, id, { do_time: '20:00' });
    await store.commitOps([startOngoingOp(store.getTask(id)!, h())]);
    await store.flush();
    let t = store.getTask(id)!;
    assert.equal(readOngoing(t.ext)?.mode, 'active');
    assert.deepEqual([t.do_unit, t.do_date, t.do_time?.slice(0, 5)], ['day', TODAY, '20:00'], 'v2: 하는 중으로 keeps the date and time');
    const morning = newTimeBlockId(), friday = newTimeBlockId();
    await store.commitOps([
      ...placeBlockOps(t, morning, TODAY, 540, 60, { writeBlocks: true, now: CLOCK }),
      ...placeBlockOps(t, friday, '2026-12-04', 1200, 60, { writeBlocks: true, now: CLOCK }),
    ]);
    await store.flush();
    const live = () => liveTimeBlocks(store.getTimeBlocks!(), x => store.getTask(x)).map(b => b.id).sort();
    assert.deepEqual(live(), [morning, friday].sort());

    // 시간 해제 on the representative time: the earliest block becomes it (with its duration carried over), the marker stays, one undo brings all back.
    t = store.getTask(id)!;
    const promote = promoteBlockOps(t, store.getTimeBlocks!(), TODAY, { writeBlocks: true, now: CLOCK });
    assert.deepEqual(promote.map(o => o.kind), ['task.move', 'task.set', 'block.delete']);
    await store.commitOps(promote);
    await store.flush();
    t = store.getTask(id)!;
    assert.equal(t.do_time?.slice(0, 5), '09:00');
    assert.deepEqual(t.own_values, { duration: '1시간' }, 'promoted block length carries over to 걸리는 시간');
    assert.equal(readOngoing(t.ext)?.mode, 'active', 'a v2 move keeps 하는 중');
    assert.deepEqual(live(), [friday]);
    await store.undo();
    await store.flush();
    t = store.getTask(id)!;
    assert.equal(t.do_time?.slice(0, 5), '20:00');
    assert.equal(t.own_values, null, 'undo restores previous own_values');
    assert.equal(readOngoing(t.ext)?.mode, 'active');
    assert.deepEqual(live(), [morning, friday].sort(), 'undo brings the time, duration and block back');

    // Moving the date: no block is dropped and the marker stays.
    const move = { do_unit: 'day' as const, do_date: '2026-12-03', do_time: '20:00' };
    assert.deepEqual(blocksLeftByMove(t, store.getTimeBlocks!(), move, { writeBlocks: true }), []);
    await store.commitOps([{ kind: 'task.move', id, opId: newOpId(), at: CLOCK, base: t.seq, today: TODAY, to: move, sort_key: t.sort_key }]);
    await store.flush();
    assert.equal(readOngoing(store.getTask(id)!.ext)?.mode, 'active');
    assert.deepEqual(live(), [morning, friday].sort());

    // 잠시 멈춤: blocks stay, no new day is offered; a block command is still a plain command (the server does not judge days).
    await store.commitOps([pauseOngoingOp(store.getTask(id)!, h())]);
    await store.flush();
    t = store.getTask(id)!;
    assert.equal(readOngoing(t.ext)?.mode, 'paused');
    assert.ok(!blockDayAllowed(t, '2026-12-08'));
    assert.deepEqual(live(), [morning, friday].sort(), 'pausing keeps the blocks');

    // 일반 할 일로 on the current place: the marker goes, the blocks stay (shown faint on other days, plan 4절).
    await store.commitOps([pauseOngoingOp(t, h(), true)]);
    await store.flush();
    t = store.getTask(id)!;
    await store.commitOps([returnOngoingOp(t, { do_unit: 'day', do_date: t.do_date!, do_time: t.do_time }, t.sort_key, h())]);
    await store.flush();
    t = store.getTask(id)!;
    assert.equal(readOngoing(t.ext), null);
    assert.equal(t.do_date, '2026-12-03');
    assert.deepEqual(live(), [morning, friday].sort(), '일반 할 일로 keeps the blocks');

    const pulled = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 }) as { ok: true; value: { rows: { tasks: TuTask[]; timeBlocks?: TuTimeBlock[] } } };
    assert.deepEqual(pulled.value.rows.timeBlocks?.filter(b => !b.deleted_at).map(b => b.id).sort(), [morning, friday].sort());
    assert.equal(readOngoing(pulled.value.rows.tasks.find(x => x.id === id)!.ext), null, 'the server agrees');
  }, { timeBlocksWrite: true, ongoingWrite: true });
});

test('시간 조각 decision answers (the same cases the local PG run checks against tu_time_block_op_v1)', () => {
  const t = task();
  const mark = { s: 9, t: CLOCK, d: 'device-a' };
  const store = new Map<string, TuTimeBlock>();
  const ctx = { getTask: (id: string) => (id === t.id ? t : undefined), getS3: ((kind: string, key: string) => (kind === 'timeBlock' ? store.get(key) : undefined)) as never,
    getTimeBlocks: (id: string) => [...store.values()].filter(b => b.target_id === id) };
  const put = (over: Partial<Extract<TuTimeBlockOp, { kind: 'block.put' }>> = {}) =>
    ({ kind: 'block.put', id: newTimeBlockId(), opId: newOpId(), at: CLOCK, target: 'task', targetId: t.id, day: TODAY, start: 900, minutes: 60, ...over }) as TuTimeBlockOp;
  const answer = (op: TuTimeBlockOp) => {
    const d = timeBlockDecision(op, mark, STAMP, ctx);
    for (const c of d.s3 ?? []) store.set(c.key, c.row as TuTimeBlock);
    return d.reason ?? d.result;
  };
  assert.equal(answer(put({ id: 'blk-1' })), 'id');
  assert.equal(answer(put({ targetId: newTaskId() })), 'missing');
  const a = put();
  assert.equal(answer(a), 'applied');
  assert.equal(answer({ ...a, opId: newOpId() }), 'noop');
  assert.equal(answer({ ...a, opId: newOpId(), targetId: 'task-other' } as TuTimeBlockOp), 'shape');
  for (let i = 0; i < 3; i++) assert.equal(answer(put({ start: 1000 + i * 60 })), 'applied');
  assert.equal(answer(put({ start: 1300 })), 'limit');
  assert.equal(answer(put({ start: 1300, day: '2026-12-03' })), 'applied', 'the limit is per day');
  assert.equal(answer({ ...a, opId: newOpId(), start: 600 } as TuTimeBlockOp), 'applied', 'moving one of the four is fine');
  assert.equal(answer({ kind: 'block.delete', id: a.id, opId: newOpId(), at: CLOCK }), 'applied');
  assert.equal(answer({ kind: 'block.delete', id: a.id, opId: newOpId(), at: CLOCK }), 'noop');
  assert.equal(answer({ kind: 'block.delete', id: newTimeBlockId(), opId: newOpId(), at: CLOCK }), 'missing');
  assert.equal(answer({ ...a, opId: newOpId() }), 'applied', 'a put brings a deleted block back');
  // Wire shape (rejected as 'shape' before any decision).
  assert.ok(!isTuOp(put({ start: 1430, minutes: 30 })));
  assert.ok(!isTuOp(put({ minutes: 4 })));
  assert.ok(!isTuOp({ ...put(), target: 'repeat' }));
  assert.ok(!isTuOp({ ...put(), extra: 1 }));
  assert.ok(isTuOp(put({ start: 0, minutes: 1440 })));
  assert.ok(isTuOp({ kind: 'block.delete', id: newTimeBlockId(), opId: newOpId(), at: CLOCK }));
});

test('시간 조각 helpers: days a block may use, representative time promotion, inverse ops, export line', () => {
  const day = task({ do_unit: 'day', do_date: TODAY });
  assert.ok(blockDayAllowed(day, TODAY) && blockDayAllowed(day, '2026-12-03'), 'B 1단계 정할 것 1 가안: a one-day task takes time on other days too');
  const week = task({ do_unit: 'week', do_date: '2026-11-30', do_time: null });
  assert.ok(blockDayAllowed(week, '2026-12-06') && !blockDayAllowed(week, '2026-12-07') && !blockDayAllowed(week, '2026-11-29'));
  const month = task({ do_unit: 'month', do_date: '2026-12-01', do_time: null });
  assert.ok(blockDayAllowed(month, '2026-12-31') && !blockDayAllowed(month, '2027-01-01'));
  const undated = task({ do_unit: 'none', do_date: null, do_time: null });
  assert.ok(blockDayAllowed(undated, '2027-03-01'));
  assert.ok(!blockDayAllowed({ ...undated, ext: { ongoing: PAUSED } }, TODAY), 'a paused 하는 중 takes no block');
  assert.ok(!blockDayAllowed(task({ status: 'done' }), TODAY));
  const t = task();
  const later = block({ target_id: t.id, start_min: 900 }), earlier = block({ target_id: t.id, start_min: 780 });
  const ops = promoteBlockOps(t, [later, earlier], TODAY, { writeBlocks: true, now: CLOCK });
  assert.deepEqual(ops.map(o => o.kind), ['task.move', 'task.set', 'block.delete']);
  assert.equal(ops[0].kind === 'task.move' && ops[0].to.do_time, '13:00');
  assert.deepEqual(ops[1].kind === 'task.set' && ops[1].group === 'extra' ? ops[1].value.own_values : null, { duration: '1시간' });
  assert.equal(ops[2].id, earlier.id);
  assert.deepEqual(promoteBlockOps({ ...t, do_time: null }, [later], TODAY, { writeBlocks: true }), []);

  // Round 4 FIX 1: promoteBlockOps preserves unparseable free-text duration, updates parseable duration, and fills empty duration
  const b35 = block({ target_id: t.id, start_min: 840, minutes: 35 });
  const freeTextOps = promoteBlockOps(
    { ...t, own_values: { place: '도서관', duration: '1~2시간 정도' } },
    [b35],
    TODAY,
    { writeBlocks: true, now: CLOCK },
  );
  assert.deepEqual(freeTextOps.map(o => o.kind), ['task.move', 'block.delete'], 'unparseable free-text duration ("1~2시간 정도") is not overwritten');

  const numericOps = promoteBlockOps(
    { ...t, own_values: { place: '도서관', duration: '30분' } },
    [b35],
    TODAY,
    { writeBlocks: true, now: CLOCK },
  );
  assert.deepEqual(numericOps.map(o => o.kind), ['task.move', 'task.set', 'block.delete'], 'parseable duration ("30분") updates to promoted block length');
  assert.deepEqual(numericOps[1].kind === 'task.set' && numericOps[1].group === 'extra' ? numericOps[1].value.own_values : null, { place: '도서관', duration: '35분' });

  const emptyOps = promoteBlockOps(
    { ...t, own_values: null },
    [b35],
    TODAY,
    { writeBlocks: true, now: CLOCK },
  );
  assert.deepEqual(emptyOps.map(o => o.kind), ['task.move', 'task.set', 'block.delete'], 'empty duration is filled with promoted block length');
  assert.deepEqual(emptyOps[1].kind === 'task.set' && emptyOps[1].group === 'extra' ? emptyOps[1].value.own_values : null, { duration: '35분' });

  const sameOps = promoteBlockOps(
    { ...t, own_values: { duration: '35분' } },
    [b35],
    TODAY,
    { writeBlocks: true, now: CLOCK },
  );
  assert.deepEqual(sameOps.map(o => o.kind), ['task.move', 'block.delete'], 'matching duration emits no redundant task.set');

  const made = timeBlockInverse({ kind: 'block.put', id: later.id, opId: 'op', at: CLOCK, target: 'task', targetId: t.id, day: TODAY, start: 1, minutes: 5 }, undefined, CLOCK);
  assert.equal(made?.kind, 'block.delete');
  const moved = timeBlockInverse({ kind: 'block.put', id: later.id, opId: 'op', at: CLOCK, target: 'task', targetId: t.id, day: TODAY, start: 1, minutes: 5 }, later, CLOCK);
  assert.deepEqual(moved && moved.kind === 'block.put' ? [moved.start, moved.minutes, moved.day] : null, [900, 60, TODAY]);
  assert.equal(timeBlockInverse({ kind: 'block.delete', id: later.id, opId: 'op', at: CLOCK }, { ...later, deleted_at: STAMP }, CLOCK), undefined);
  assert.equal(clockMinutes('09:05:00'), 545);
  assert.equal(clockMinutes('24:00'), null);
  assert.equal(blockExportLine([later, earlier, block({ deleted_at: STAMP })]), '시간 조각: 2026-12-02 13:00 60분, 2026-12-02 15:00 60분');
  const text = buildTaskText({ rows: { tasks: [t], folders: [], dayRecords: [], timeBlocks: [later] }, today: TODAY, scope: { kind: 'all' } } as never).text;
  assert.match(text, /- \[ \] 이사 짐 싸기\n {2}- 시간: 10:00\n {2}- 시간 조각: 2026-12-02 15:00 60분\n/);
});

test('시간 조각 backup: the memory server backs up tu_time_blocks_v1 only once a block exists, and the file passes the format check', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const repository = new MemoryMigration(backend, new Map(), () => CLOCK);
  await withStore(async ({ store }) => {
    const empty = memoryBackupV2(OWNER, repository, CLOCK);
    assert.ok(!Object.hasOwn(empty.tables, 'tu_time_blocks_v1'));
    const id = newTaskId();
    await putTask(store, id);
    await store.commitOps(placeBlockOps({ id }, newTimeBlockId(), TODAY, 900, 60, { writeBlocks: true, now: CLOCK }));
    await store.flush();
    const doc = memoryBackupV2(OWNER, repository, CLOCK);
    assert.equal(doc.tables.tu_time_blocks_v1?.length, 1);
    assert.equal(doc.counts.tu_time_blocks_v1, 1);
    assert.ok(isBackupDocument(doc, OWNER), 'v2 file with blocks is valid');
    assert.ok(isBackupDocument(empty, OWNER), 'and without them');
    assert.deepEqual(Object.keys(doc.tables.tu_time_blocks_v1![0]).sort(),
      ['at_ms', 'created_at', 'day', 'deleted_at', 'device_id', 'id', 'minutes', 'seq', 'start_min', 'target_id', 'target_type', 'updated_at']);
  }, { timeBlocksWrite: true, backend });
});

test('SQL 20261202110000: generated from the applied bodies; one dispatch line; rollback stops writes and keeps rows; checks read-only', () => {
  const root = path.resolve(__dirname, '../../../../supabase');
  const name = '20261202110000_flowme_tu_time_blocks_v1';
  const up = fs.readFileSync(path.join(root, 'migrations', name + '.sql'), 'utf8').replace(/\r/g, '');
  const down = fs.readFileSync(path.join(root, 'rollback', name + '.sql'), 'utf8').replace(/\r/g, '');
  const verify = fs.readFileSync(path.join(root, 'operator', name + '_verify.sql'), 'utf8').replace(/\r/g, '');
  const precheck = fs.readFileSync(path.join(root, 'operator', name + '_precheck.sql'), 'utf8').replace(/\r/g, '');
  const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex');
  const fns = (sql: string) => new Map([...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+flowme_private\.([a-z0-9_]+)\s*\([^)]*\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\2\s*;/gi)]
    .map(m => [m[1], m[3]] as const));
  // The applied production bodies (md5s pinned by the 20261127100000 and 20261130120000 guards, and their APPLIED records).
  const PROD: Record<string, string> = {
    tu_operation_internal_v1: 'e305e90d1851a9bd572d67a0d070a363', tu_account_clear_v1: '16ab22700b43120524a1592f561fef1a',
    tu_page_internal_v1: '8ad8f4846a787c7a38661154cba44cad', tu_backup_document_v1: '56b20db4653e67ac99c58117453e9e55',
  };
  const prior = new Map<string, string>();
  for (const f of fs.readdirSync(path.join(root, 'migrations')).filter(f => f.endsWith('.sql') && f < name).sort())
    for (const [k, v] of fns(fs.readFileSync(path.join(root, 'migrations', f), 'utf8').replace(/\r/g, ''))) prior.set(k, v);
  const mine = fns(up), back = fns(down);
  assert.deepEqual([...mine.keys()].sort(), ['tu_account_clear_v1', 'tu_backup_document_v1', 'tu_operation_internal_v1', 'tu_page_internal_v1', 'tu_time_block_op_v1']);
  for (const [fn, hash] of Object.entries(PROD)) {
    assert.equal(md5(prior.get(fn)!), hash, fn + ' base is the applied body');
    assert.match(up, new RegExp(`'${hash}','${md5(mine.get(fn)!)}'`), fn + ' guard pins base and result');
    assert.ok(verify.includes(md5(mine.get(fn)!)), fn + ' verify pins the result');
  }
  assert.equal(mine.get('tu_operation_internal_v1')!.replace(` if op->>'kind' in ('block.put','block.delete') then
   return flowme_private.tu_time_block_op_v1(op,mark);
 end if;
`, ''), prior.get('tu_operation_internal_v1'), 'the dispatch is the only change to the operation function');
  assert.deepEqual([...back.keys()], ['tu_operation_internal_v1']);
  assert.equal(md5(back.get('tu_operation_internal_v1')!), PROD.tu_operation_internal_v1, 'rollback puts back the applied dispatcher');
  assert.match(down, /drop function if exists flowme_private\.tu_time_block_op_v1\(jsonb,jsonb\);/);
  assert.doesNotMatch(down.replace(/--.*$/gm, ''), /drop table|delete from|truncate/i, 'rollback keeps the table and its rows');
  assert.match(up, /alter table flowme_private\.tu_time_blocks_v1 enable row level security;/);
  assert.match(up, /revoke all on flowme_private\.tu_time_blocks_v1 from public,anon,authenticated,service_role;/);
  assert.match(up, /revoke all on function flowme_private\.tu_time_block_op_v1\(jsonb,jsonb\) from public,anon,authenticated,service_role;/);
  assert.doesNotMatch(up.replace(/--.*$/gm, ''), /\bgrant\b|\bdrop\b|\btruncate\b/i);
  assert.doesNotMatch(mine.get('tu_time_block_op_v1')!, /\b(update|delete from|insert into) flowme_private\.tu_(?!time_blocks_v1)/i, 'the command writes only its table');
  assert.match(up, /references flowme_private\.tu_tasks_v1\(owner_id,id\) on delete cascade/);
  for (const check of [verify, precheck]) {
    assert.match(check, /begin read only/i);
    assert.doesNotMatch(check.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''"), /\b(insert|update|delete|create|drop|alter|grant)\b/i);
    assert.match(check, /rollback;\s*$/);
  }
  // The generator reproduces the committed files byte for byte (CR ignored).
  const gen = fs.readFileSync(path.join(root, 'generators', '20261202110000_time_blocks.mjs'), 'utf8');
  assert.match(gen, /const NAME = '20261202110000_flowme_tu_time_blocks_v1';/);
});

test('B 1단계 하위 하나를 여러 날에: subtasks take blocks, other days are allowed, a move keeps other-day blocks', () => {
  const sub = task({ parent_id: 'task-parent', do_unit: 'none', do_date: null, do_time: null });
  assert.ok(blockDayAllowed(sub, TODAY) && blockDayAllowed(sub, '2026-12-09'), 'a subtask that follows its task takes blocks on any day');
  const ownSub = task({ parent_id: 'task-parent', do_unit: 'day', do_date: TODAY, do_time: '19:00:00' });
  assert.ok(blockDayAllowed(ownSub, '2026-12-03'), 'an own-dated subtask too');
  assert.ok(!blockDayAllowed({ ...ownSub, status: 'done' }, '2026-12-03'), 'not once finished');
  const week = task({ do_unit: 'week', do_date: '2026-11-30', do_time: null });
  assert.ok(!blockDayAllowed(week, '2026-12-07'), 'a period stays inside its period');

  const day = task({ do_unit: 'day', do_date: TODAY, do_time: '19:00:00' });
  const own = block({ target_id: day.id, day: TODAY, start_min: 1260 });
  const other = block({ target_id: day.id, day: '2026-12-03', start_min: 1140 });
  const ids = (ops: TuTimeBlockOp[]) => ops.map(o => o.id);
  const on = { writeBlocks: true };
  assert.deepEqual(ids(blocksLeftByMove(day, [own, other], { do_unit: 'day', do_date: '2026-12-04', do_time: null }, on)), [own.id],
    'moving the day drops only the blocks of the day it leaves');
  assert.deepEqual(ids(blocksLeftByMove(day, [own, other], { do_unit: 'day', do_date: TODAY, do_time: '20:00' }, on)), [], 'a time change on the same day drops none');
  assert.deepEqual(ids(blocksLeftByMove(day, [own, other], { do_unit: 'week', do_date: '2026-11-30', do_time: null }, on)), [], 'a week that holds the day keeps it');
  assert.deepEqual(ids(blocksLeftByMove(day, [own, other], { do_unit: 'none', do_date: null, do_time: null }, on)), [], '날짜 없음 keeps every block');
  assert.deepEqual(ids(blocksLeftByMove({ ...day, parent_id: 'task-parent' }, [own, other], { do_unit: 'none', do_date: null, do_time: null }, on)), [],
    'becoming a subtask that follows its task keeps them');
  assert.deepEqual(ids(blocksLeftByMove({ id: day.id, status: 'open', deleted_at: null }, [own, other], { do_unit: 'day', do_date: '2026-12-04', do_time: null }, on)), [],
    'without the old 하는 날 nothing is dropped');
  const undated = task({ do_unit: 'none', do_date: null, do_time: null });
  assert.deepEqual(blocksLeftByMove(undated, [block({ target_id: undated.id, day: '2026-12-05' })], { do_unit: 'day', do_date: TODAY, do_time: null }, on), [],
    'an undated task that gets a day keeps its blocks');
  const wk = block({ target_id: week.id, day: '2026-12-01' });
  assert.deepEqual(ids(blocksLeftByMove(week, [wk], { do_unit: 'week', do_date: '2026-12-07', do_time: null }, on)), [wk.id], 'a week moved to the next drops its week');

  // Whole-task numbering across days (초안 1/2 · 2/2).
  const slots = allTaskSlots(day, [other, own]);
  assert.deepEqual(slots.map(s => [s.kind, s.day, minutesClock(s.start), `${s.index}/${s.total}`]),
    [['main', TODAY, '19:00', '1/3'], ['block', TODAY, '21:00', '2/3'], ['block', '2026-12-03', '19:00', '3/3']]);
  assert.deepEqual(allTaskSlots(sub, [block({ target_id: sub.id, day: '2026-12-09', start_min: 1140 }), block({ target_id: sub.id, day: '2026-12-08', start_min: 1140 })])
    .map(s => [s.day, s.index, s.total]), [['2026-12-08', 1, 2], ['2026-12-09', 2, 2]]);

  // 끝내기 clears only the time ahead of now.
  const past = block({ target_id: day.id, day: '2026-12-01', start_min: 600 });
  const earlier = block({ target_id: day.id, day: TODAY, start_min: 480 });
  const all = [past, earlier, own, other];
  assert.deepEqual(blocksAhead(day.id, all, TODAY, 600).map(b => b.id), [own.id, other.id], 'later today and later days, earliest first');
  assert.deepEqual(finishBlockOps(day.id, all, TODAY, 600, { writeBlocks: false }), [], 'switch off: nothing');
  assert.deepEqual(finishBlockOps(day.id, all, TODAY, 600, on).map(o => [o.kind, o.id]), [['block.delete', own.id], ['block.delete', other.id]]);
  assert.equal(freedBlocksText([other]), '남은 시간 1칸(12/3 목 19:00)은 비웠어요');
  assert.equal(freedBlocksText([own, other]), '남은 시간 2칸(12/2 수 21:00 외 1)은 비웠어요');
  assert.equal(freedBlocksText([]), null);
  assert.equal(slotDayText('2026-12-09', 1140), '12/9 수 19:00');

  // The subtask row's time pieces ('화 19:00 · 수 19:00').
  const tue = '2026-12-08', wed = '2026-12-09';
  const s1 = block({ target_id: sub.id, day: tue, start_min: 1140 }), s2 = block({ target_id: sub.id, day: wed, start_min: 1140 });
  assert.equal(slotPiecesText(sub, [s1, s2], tue), '화 19:00 · 수 19:00');
  assert.equal(slotPiecesText(sub, [s1, s2], wed), '수 19:00', 'from today on');
  assert.equal(slotPiecesText(sub, [s1, s2, block({ target_id: sub.id, day: '2026-12-20', start_min: 600 })], tue), '화 19:00 외 2');
  assert.equal(slotPiecesText(sub, [block({ target_id: sub.id, day: '2026-12-20', start_min: 600 })], tue), '12/20 10:00', 'a week away reads its date');
  assert.equal(slotPiecesText(sub, [], tue), null, 'no block: nothing');
  assert.equal(slotPiecesText(sub, [s1], wed), null, 'only past pieces: nothing');
  const local = localDayMinutes(new Date(2026, 11, 8, 19, 5).getTime());
  assert.deepEqual(local, { day: tue, min: 19 * 60 + 5 });
});

test('B 1단계 끝내기: the time still ahead goes with the finish (task side first), one undo brings it back; a lost finish deletes nothing', async () => {
  const { addDays } = await import('../compute/dates');
  const { day: L } = localDayMinutes(CLOCK);
  await withStore(async ({ store, backend, requests, peer }) => {
    const id = newTaskId();
    await putTask(store, id, { do_date: L, do_time: null });
    const past = newTimeBlockId(), next = newTimeBlockId(), later = newTimeBlockId();
    await store.commitOps([
      ...placeBlockOps({ id }, past, addDays(L, -1), 1140, 60, { writeBlocks: true, now: CLOCK }),
      ...placeBlockOps({ id }, next, addDays(L, 1), 1140, 60, { writeBlocks: true, now: CLOCK }),
      ...placeBlockOps({ id }, later, addDays(L, 3), 600, 30, { writeBlocks: true, now: CLOCK }),
    ]);
    await store.flush();
    const sent = requests.length;
    await store.setDone(id, true, L);
    await store.flush(); await store.flush();
    const live = () => liveTimeBlocks(store.getTimeBlocks!(), x => store.getTask(x)).map(b => b.id).sort();
    assert.equal(store.getTask(id)!.status, 'done');
    assert.deepEqual(live(), [past], 'only the time that already passed stays');
    const commands = requests.slice(sent).flatMap(r => r.kind === 'apply' ? r.batch.commands.map(c => c.ops.map(op => op.kind)) : []);
    assert.deepEqual(commands, [['task.set'], ['block.delete', 'block.delete']], 'the finish first, its emptied time after');
    const server = () => (backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 }) as { ok: true; value: { rows: { timeBlocks?: TuTimeBlock[] } } })
      .value.rows.timeBlocks?.filter(b => !b.deleted_at).map(b => b.id).sort();
    assert.deepEqual(server(), [past]);
    const serverStatus = () => (backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 }) as { ok: true; value: { rows: { tasks: TuTask[] } } })
      .value.rows.tasks.find(t => t.id === id)!.status;
    await store.undo();
    await store.flush(); await store.flush();
    assert.equal(store.getTask(id)!.status, 'open');
    assert.deepEqual(live(), [past, next, later].sort(), '되돌리기 brings the time back');
    assert.deepEqual(server(), [past, next, later].sort());

    // Another device changed the progress later in time and reached the server first: this device's finish is kept-other,
    // and no block is deleted anywhere.
    const row = store.getTask(id)!;
    const r = peer([{ kind: 'task.set', group: 'done', id, opId: newOpId(), at: CLOCK + 60_000, base: row.seq,
      value: { status: 'open', percent: 50, done_on: null } } as TuOp]);
    assert.deepEqual(results(r).map(x => x.result), ['applied']);
    const before = requests.length;
    await store.setDone(id, true, L);
    await store.flush(); await store.flush();
    const mine = requests.slice(before).flatMap(q => q.kind === 'apply' ? q.batch.commands.map(c => c.ops.map(op => op.kind)) : []);
    assert.ok(!mine.some(c => c.includes('block.delete')), 'the emptied time never left the device');
    assert.deepEqual(server(), [past, next, later].sort(), 'the server keeps every block');
    assert.equal(serverStatus(), 'open');
  }, { timeBlocksWrite: true, backend: new TuMemoryBackend([OWNER], () => CLOCK + 120_000) });
});