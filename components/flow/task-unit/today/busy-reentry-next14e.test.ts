// next14e #b (Codex next14c r3 #2): a '밀린 일 정리' move refused (400) after the page was reloaded ends as in the open sheet:
// the command leaves held and the row reads its server date again, with no '저장 못 함' card waiting for [다시 시도].
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { overdueMoveOps } from '../../../../lib/flow/task-unit/compute/overdue';
import { newOpId, newTaskId, newTimeBlockId } from '../../../../lib/flow/task-unit/model/ids';
import { isTuLookupResult, type TuRequest } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { BUSY_SETTLE_GRACE_MS, forgetBusySent, readBusySent, rememberBusySent, settleBusySent } = req('./TodayV14Parts') as typeof import('./TodayV14Parts');

const TODAY = '2026-12-01';
const YESTERDAY = '2026-11-30';
function memStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m };
}

test('remembered sheet moves: per owner, deduplicated, forgotten one by one', () => {
  const storage = memStorage();
  rememberBusySent('o1', ['op-a', 'op-b'], storage);
  rememberBusySent('o1', ['op-b', 'op-c'], storage);
  rememberBusySent('o2', ['op-x'], storage);
  assert.deepEqual(readBusySent('o1', storage), ['op-a', 'op-b', 'op-c']);
  forgetBusySent('o1', ['op-a', 'op-c'], storage);
  assert.deepEqual(readBusySent('o1', storage), ['op-b']);
  forgetBusySent('o1', ['op-b'], storage);
  assert.equal(storage.m.has('flowme:tu-busy-sent:v1:o1'), false, 'emptied key is removed');
  assert.deepEqual(readBusySent('o2', storage), ['op-x'], 'other owner untouched');
  storage.setItem('flowme:tu-busy-sent:v1:o3', '{bad');
  assert.deepEqual(readBusySent('o3', storage), []);
});

test('503 → reload → 400: the re-entered sheet shows the server date, held and the remembered ids are empty', async () => {
  const owner = 'owner-next14e-b';
  const clock = Date.parse('2026-12-01T03:00:00Z');
  const db = memoryDatabase({ durable: true });
  const backend = new TuMemoryBackend([owner], () => clock);
  const openVal = { exists: true as const, state: 'moved' as const, epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
  let online = true;
  let refuse = false;
  const transport = async (r: TuRequest) => {
    if (!online) throw new Error('503');
    if (refuse && r.kind === 'apply') return { ok: false, reason: 'invalid' as const };
    return backend.handle(owner, r);
  };
  const open = () => createTuStore({ owner, database: db, open: openVal, autoSync: false, tabs: {}, now: () => clock,
    online: () => online, transport, wait: async () => {} });
  const storage = memStorage();
  const id = newTaskId();
  const other = newTaskId();
  let movedOps: string[] = [];

  const store1 = await open();
  try {
    await store1.putTask(id, { title: '합성 어제 일정 하나', do_unit: 'day', do_date: YESTERDAY, do_time: '09:00:00', folder_id: null, sort_key: 'A' });
    await store1.putTask(other, { title: '다른 화면에서 옮긴 일', do_unit: 'day', do_date: YESTERDAY, folder_id: null, sort_key: 'B' });
    await store1.flush();
    // The sheet's [오늘로] (same ops and commit as BusyTodayOverdue.actMove), then the server is out (503) and the page closes.
    online = false;
    const row = store1.getTask(id)!;
    const ops = overdueMoveOps(row, { do_unit: 'day', do_date: TODAY, do_time: row.do_time }, TODAY, store1.getTimeBlocks?.());
    movedOps = ops.map(o => o.opId);
    await store1.commitOps(checkCommand(ops));
    rememberBusySent(owner, movedOps, storage);
    // A move made elsewhere (not by the sheet) is not remembered.
    const o = store1.getTask(other)!;
    await store1.commitOps(checkCommand(overdueMoveOps(o, { do_unit: 'day', do_date: TODAY, do_time: null }, TODAY)));
    await store1.flush().catch(() => {});
    assert.equal(store1.getTask(id)!.do_date, TODAY, 'shown on today while it waits');
  } finally {
    store1.close();
  }

  online = true;
  refuse = true;
  const store2 = await open();
  try {
    // Re-entered before the reply: still waiting, so nothing is dropped and the ids stay.
    assert.deepEqual(await settleBusySent(store2, new Set(), storage, clock), { dropped: 0, recheckIn: null });
    assert.deepEqual(readBusySent(owner, storage), movedOps);
    await store2.flush().catch(() => {});
    assert.equal(store2.getHeld().length, 2, 'both refused (400)');
    assert.equal(store2.getTask(id)!.do_date, YESTERDAY, 'the server date shows even before the grace period ends');
    assert.equal(store2.getTask(other)!.do_date, YESTERDAY, 'a move outside the sheet also rolls back immediately');
    // A sheet that is watching these ops itself leaves them to its own handler.
    assert.deepEqual(await settleBusySent(store2, new Set(movedOps), storage, clock + 60_000), { dropped: 0, recheckIn: null });
    assert.equal(store2.getHeld().length, 2);
    // A sheet in another tab may still be watching a fresh refusal: it gets BUSY_SETTLE_GRACE_MS first.
    assert.deepEqual(await settleBusySent(store2, new Set(), storage, clock + 500), { dropped: 0, recheckIn: BUSY_SETTLE_GRACE_MS - 500 });
    assert.equal(store2.getHeld().length, 2);
    // The re-entered sheet drops just its own card. Neither date changes again.
    assert.deepEqual(await settleBusySent(store2, new Set(), storage, clock + BUSY_SETTLE_GRACE_MS), { dropped: 1, recheckIn: null });
    assert.equal(store2.getTask(id)!.do_date, YESTERDAY);
    assert.equal(store2.getTask(id)!.do_time, '09:00:00');
    assert.deepEqual(readBusySent(owner, storage), []);
    const held = store2.getHeld();
    assert.equal(held.length, 1, 'the other screen\'s refused move keeps its card');
    assert.ok(!held[0].ops.some(op => movedOps.includes(op.opId)));
    assert.equal((await settleBusySent(store2, new Set(), storage, clock + 60_000)).dropped, 0, 'once only');
  } finally {
    store2.close();
  }
});

test('wiring: the sheet remembers its moves after commit, forgets them on a result, and settles on mount and on status changes', () => {
  const src = fs.readFileSync(path.join(__dirname, 'TodayV14Parts.tsx'), 'utf8').replace(/\r\n/g, '\n');
  const act = src.slice(src.indexOf('async function actMove('), src.indexOf('async function actDoneDue('));
  const bulk = src.slice(src.indexOf('async function actBulkToday('), src.indexOf('async function runSheetUndo('));
  for (const body of [act, bulk]) {
    assert.ok(body.indexOf('liveOpsRef.current.add(id)') < body.indexOf('await store.commitOps('));
    assert.ok(body.indexOf('await store.commitOps(') < body.indexOf('rememberBusySent(store.owner, opIds);'));
    assert.equal(body.split('forgetBusySent(store.owner, opIds);').length - 1, 2, 'on a failure and on success');
    assert.ok(body.includes('finally {\n      for (const id of opIds) liveOpsRef.current.delete(id);'));
  }
  assert.ok(src.includes('void settleBusySent(store, liveOpsRef.current)'));
  assert.ok(src.includes('settle(true);\n    const off = store.subscribeStatus(() => settle(false));'));
  assert.ok(src.includes('recheck = setTimeout(() => settle(false), recheckIn);'), 'a fresh refusal is looked at again after the grace');
  // Failure words reuse the sheet's existing ones.
  assert.ok(src.includes('if (sheetOpenRef.current) pushToast({ text: BUSY_SAVE_FAILED, error: true, duration: BUSY_TODAY_ROW_TOAST_MS });'));
});

test('a refused move cannot send its dependent block deletion after discard; a later edit to that same task still saves', async () => {
  const owner = 'next14e-refused-block';
  const now = Date.parse(TODAY + 'T03:00:00Z');
  const backend = new TuMemoryBackend([owner], () => now);
  const db = memoryDatabase({ durable: true });
  const storage = memStorage();
  const id = newTaskId(), block = newTimeBlockId();
  let refuse = false;
  const sent: string[][] = [];
  const open = () => createTuStore({ owner, autoSync: false, tabs: {}, database: db, timeBlocksWrite: true,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    now: () => now, storage, transport: async r => {
      if (r.kind === 'apply') {
        sent.push(r.batch.commands.flatMap(cmd => cmd.ops.map(op => op.kind)));
        if (refuse) return { ok: false, reason: 'invalid' };
      }
      return backend.handle(owner, r);
    } });
  let store = await open();
  try {
    await store.putTask(id, {title: '기존 제목', do_unit: 'day', do_date: YESTERDAY, do_time: '09:00', sort_key: 'A'});
    await store.flush();
    await store.commitOps([{kind: 'block.put', id: block, target: 'task', targetId: id, day: YESTERDAY, start: 720, minutes: 45, at: now, opId: newOpId()}]);
    await store.flush();
    const ops = overdueMoveOps(store.getTask(id)!, {do_unit: 'day', do_date: TODAY, do_time: '09:00'}, TODAY, store.getTimeBlocks?.());
    assert.deepEqual(ops.map(o => o.kind), ['task.move', 'block.delete']);
    await store.commitOps(checkCommand(ops));
    rememberBusySent(owner, ops.map(op => op.opId), storage);
    // This edit followed the same gesture on the same row, but does not depend on its date being accepted.
    await store.setTitle(id, '나중에 고친 제목');
    store.close();
    store = await open();
    refuse = true;
    await store.flush();
    assert.equal(store.getHeld().length, 1);
    const settled = await settleBusySent(store, new Set(), storage, now + BUSY_SETTLE_GRACE_MS);
    assert.equal(settled.dropped, 1);
    const firstRetry = sent.length;
    refuse = false;
    await store.retrySync();
    const server = backend.inspectMigration(owner).rows;
    const task = server.tasks.find(t => t.id === id)!;
    assert.equal(task.title, '나중에 고친 제목');
    assert.equal(task.do_date, YESTERDAY);
    assert.equal(server.timeBlocks?.find(b => b.id === block)?.deleted_at, null, JSON.stringify(sent));
    assert.equal(store.getTimeBlocks?.().find(b => b.id === block)?.deleted_at, null);
    assert.deepEqual(sent.slice(firstRetry).flat(), ['task.set']);
  } finally {
    store.close();
  }
});

test('a date saved by another device while this sheet was away must be visible after HTTP 400', async () => {
  const owner = 'next14e-remote-date', id = newTaskId();
  const now = Date.parse(TODAY + 'T03:00:00Z'), serverDay = '2026-12-09';
  const backend = new TuMemoryBackend([owner], () => now);
  const storage = memStorage(), db = memoryDatabase({durable:true});
  let refuse = false;
  const open = (database: ReturnType<typeof memoryDatabase>, remote = false) => createTuStore({
    owner, autoSync: false, tabs: {}, database, storage,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    now: () => now, transport: async r => refuse && !remote && r.kind === 'apply'
      ? {ok: false, reason:'invalid'} : backend.handle(owner, r)
  });
  let local = await open(db);
  const other = await open(memoryDatabase({durable:true}), true);
  try {
    await local.putTask(id, {title:'서버 날짜', do_unit:'day', do_date:YESTERDAY, sort_key:'A'});
    await local.flush();
    await other.flush();
    const ops = overdueMoveOps(local.getTask(id)!, {do_unit:'day', do_date:TODAY, do_time:null}, TODAY);
    await local.commitOps(checkCommand(ops));
    rememberBusySent(owner, ops.map(op => op.opId), storage);
    local.close();
    await other.moveTask(id, {do_unit:'day', do_date:serverDay, do_time:null}, 'A', TODAY);
    await other.setMemo(id, '다른 기기에 저장한 메모');
    await other.flush();
    local = await open(db);
    refuse = true;
    await local.flush();
    await settleBusySent(local, new Set(), storage, now + BUSY_SETTLE_GRACE_MS);
    const server = backend.inspectMigration(owner).rows.tasks.find(task => task.id === id)!;
    assert.equal(server.do_date, serverDay);
    assert.equal(server.memo, '다른 기기에 저장한 메모');
    assert.equal(local.getTask(id)?.do_date, serverDay);
    assert.equal(local.getTask(id)?.memo, server.memo);
  } finally {
    local.close();
    other.close();
  }
});

test('a committed batch with an error response is confirmed by lookup; a failed read keeps the original command', async () => {
  for (const committed of [true, false]) {
    const owner = 'next14e-move-receipt-' + committed, id = newTaskId();
    const now = Date.parse(TODAY + 'T03:00:00Z'), db = memoryDatabase({durable:true}), storage = memStorage();
    const backend = new TuMemoryBackend([owner], () => now);
    let testing = false, allowRead = false;
    const trace: string[] = [];
    const store = await createTuStore({owner, database:db, storage, now: () => now, autoSync:false, tabs:{},
      open:{exists:true, state:'moved', epoch:1, seq:0, purgeFloor:0, settings:{}, schemaVersion:1},
      transport: async r => {
        if (testing) {
          trace.push(r.kind);
          if (r.kind === 'apply') {
            if (committed) backend.handle(owner, r);
            return {ok:false, reason:'invalid'};
          }
          if (r.kind === 'pull' && !allowRead) throw Error('connection lost');
        }
        return backend.handle(owner, r);
      }});
    try {
      await store.putTask(id, {title:'재진입', do_unit:'day', do_date:YESTERDAY, sort_key:'A'});
      await store.flush();
      testing = true;
      const ops = overdueMoveOps(store.getTask(id)!, {do_unit:'day',do_date:TODAY,do_time:null}, TODAY);
      await store.commitOps(checkCommand(ops));
      rememberBusySent(owner, ops.map(op => op.opId), storage);
      await store.flush();
      assert.deepEqual(trace, ['apply', 'lookup', 'pull']);
      assert.equal(store.getHeld().length, 0);
      assert.equal((await db.read()).outbox.size, 1);
      assert.equal((await settleBusySent(store, new Set(), storage, now + 3000)).dropped, 0);
      assert.equal(readBusySent(owner, storage).length, 1);
      allowRead = true;
      await store.flush();
      const settled = await settleBusySent(store, new Set(), storage, now + 3000);
      assert.equal(settled.dropped, committed ? 0 : 1);
      assert.deepEqual(readBusySent(owner, storage), []);
      assert.equal(store.getTask(id)?.do_date, committed ? TODAY : YESTERDAY);
      assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)?.do_date, store.getTask(id)?.do_date);
      assert.equal(trace.filter(kind => kind === 'apply').length, committed ? 1 : 2);
    } finally { store.close(); }
  }
});

test('a stale tab cannot forget an ID still queued in the shared database', async () => {
  const owner = 'next14e-stale-tab', storage = memStorage();
  rememberBusySent(owner, ['pending', 'accepted'], storage);
  const store = {owner, readOnly:false, localOpState:() => null, readQueuedOpIds:async () => new Set(['pending']),
    getHeld:() => [], discardHeld:async () => { throw Error('no held commands'); }};
  assert.equal((await settleBusySent(store, new Set(), storage)).dropped, 0);
  assert.deepEqual(readBusySent(owner, storage), ['pending']);
});

test('a replay returning 400 with a partial receipt retains the full move and its dependent block command', async () => {
  const owner = 'next14e-partial-receipt', now = Date.parse(TODAY + 'T03:00:00Z');
  const backend = new TuMemoryBackend([owner], () => now), db = memoryDatabase({durable:true}), storage = memStorage();
  const first = newTaskId(), second = newTaskId(), block = newTimeBlockId();
  let active = false, complete = false;
  const attempts: string[] = [];
  const wire: string[][] = [];
  const store = await createTuStore({owner, database:db, storage, now:() => now, autoSync:false, tabs:{}, wait:async()=>{},
    timeBlocksWrite:true, open:{exists:true, state:'moved', epoch:1, seq:0, purgeFloor:0, settings:{}, schemaVersion:1},
    transport: async req => {
      if (active && req.kind === 'apply') {
        wire.push(req.batch.commands.flatMap(cmd => cmd.ops.map(op => op.kind)));
        if (wire.at(-1)?.includes('task.move')) {
          attempts.push(JSON.stringify(req.batch));
          if (attempts.length === 1) {
            backend.handle(owner, req);
            throw Error('lost accepted reply');
          }
          return {ok:false, reason:'invalid'};
        }
      }
      const result = backend.handle(owner, req);
      if (active && !complete && req.kind === 'lookup' && isTuLookupResult(result) && result.ok && result.value) {
        return {ok:true, value:{results:result.value.results.slice(0, 1)}};
      }
      return result;
    }});
  try {
    for (const id of [first, second]) await store.putTask(id, {title:id, do_unit:'day', do_date:YESTERDAY, sort_key:'A'});
    await store.flush();
    await store.commitOps([{kind:'block.put', id:block, target:'task', targetId:first, day:YESTERDAY, start:720, minutes:45, at:now, opId:newOpId()}]);
    await store.flush();
    const ops = [first,second].flatMap(id => overdueMoveOps(store.getTask(id)!, {do_unit:'day',do_date:TODAY,do_time:null}, TODAY, store.getTimeBlocks?.()));
    active = true;
    await store.commitOps(checkCommand(ops));
    rememberBusySent(owner, ops.map(op => op.opId), storage);
    await store.flush();
    assert.equal(attempts.length, 2);
    assert.equal(attempts[1], attempts[0]);
    assert.equal((await db.read()).outbox.size, 2, JSON.stringify(wire));
    assert.equal(store.getHeld().length, 0);
    assert.equal((await settleBusySent(store, new Set(), storage, now + 3000)).dropped, 0);
    assert.deepEqual(readBusySent(owner, storage), ops.map(op => op.opId));
    const before = backend.inspectMigration(owner).rows;
    assert(before.tasks.every(t => t.do_date === TODAY));
    assert.equal(before.timeBlocks?.find(b => b.id === block)?.deleted_at, null);
    complete = true;
    await store.flush();
    assert.equal((await db.read()).outbox.size, 0);
    assert.equal(store.getHeld().length, 0);
    assert.equal(attempts.length, 2);
    assert.deepEqual(wire.at(-1), ['block.delete']);
    assert(backend.inspectMigration(owner).rows.timeBlocks?.find(b => b.id === block)?.deleted_at);
  } finally { store.close(); }
});
