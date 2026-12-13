import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCommand } from '../actions/commands';
import { overdueMoveOps, watchOverdueRejection } from '../compute/overdue';
import { sendPhase, startSendWatch } from '../compute/send-watch';
import { newFolderId, newOpId, newTaskId, newTimeBlockId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { journalKey } from './line-journal';

const owner = 'overdue-rejected-synthetic';
const yesterday = '2026-12-06';
const today = '2026-12-07';
const now = Date.parse(today + 'T01:00:00.000Z');

async function setup(intercept?: (req: TuRequest, fallback: () => unknown) => unknown) {
  const backend = new TuMemoryBackend([owner], () => now);
  const opened = backend.handle(owner, { kind: 'open' });
  assert(opened.ok);
  const local = new Map<string, string>();
  const database = memoryDatabase({ durable: true });
  const store = await createTuStore({
    owner,
    database,
    autoSync: false,
    tabs: {},
    open: opened.value as never,
    now: () => now,
    timeBlocksWrite: true,
    storage: {
      getItem: k => local.get(k) ?? null,
      setItem: (k, v) => { local.set(k, v); },
      removeItem: k => { local.delete(k); },
    },
    transport: async req => {
      const fallback = () => backend.handle(owner, req);
      return intercept ? intercept(req, fallback) : fallback();
    },
    wait: async () => {},
  });
  await store.flush();
  return { backend, store, local, database };
}

const atYesterday = { do_unit: 'day' as const, do_date: yesterday, do_time: null, folder_id: null, parent_id: null, sort_key: 'M' };
const toToday = { do_unit: 'day' as const, do_date: today, do_time: null };

function rejected(req: Extract<TuRequest, {kind: 'apply'}>, reason = 'today') {
  return { ok: true, value: {
    epoch: 1, seq: req.batch.cursor, pullNeeded: false, conflicts: [],
    changed: {tasks: [], folders: [], dayRecords: []},
    results: req.batch.commands.flatMap(c => c.ops.map(op => ({opId: op.opId, result: 'rejected', reason}))),
  }};
}

const extra = (id: string, own_values: Record<string,string>): TuOp =>
  ({kind: 'task.set', id, opId: newOpId(), at: now, base: 0, group: 'extra', value: {own_values}});

// A persisted command from an older client fails the current wire check.
function invalidateFirstMove(database: ReturnType<typeof memoryDatabase>) {
  return database.change('local', s => {
    const lead = [...s.outbox.values()].find(q => q.ops[0].kind === 'task.move')!;
    s.outbox.set(lead.key, {...lead, ops: lead.ops.map(op => op.kind === 'task.move' ? {...op, today: 'invalid'} : op)});
  });
}

test('a move refused before send cannot pass its side duration to the next edit or its undo', async () => {
  const id = newTaskId(), block = newTimeBlockId(), sent: TuOp[] = [];
  const {store, database, backend} = await setup((req, fallback) => {
    if (req.kind === 'apply') sent.push(...req.batch.commands.flatMap(c => c.ops));
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '이전 버전에서 이동'});
    await store.commitOps([extra(id, {duration: '10분'})]);
    await store.commitOps([{kind: 'block.put', opId: newOpId(), at: now, id: block,
      target: 'task', targetId: id, day: yesterday, start: 720, minutes: 35}]);
    await store.flush();
    sent.length = 0;
    const move = overdueMoveOps(store.getTask(id)!, toToday, today, store.getTimeBlocks!());
    await store.commitOps([...move, extra(id, {duration: '35분'})]);
    const edit = extra(id, {duration: '35분', place: '도서관'});
    await store.commitOps([edit]);
    await invalidateFirstMove(database);
    await store.flush();
    assert.equal(store.getHeld()[0].reason, 'shape');
    assert.deepEqual(sent, [{...edit, value: {own_values: {duration: '10분', place: '도서관'}}}]);
    assert.equal(store.getTask(id)?.do_date, yesterday);
    await store.undo({firstOpId: edit.opId});
    await store.flush();
    assert.deepEqual(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)?.own_values, {duration: '10분'});
  } finally { store.close(); }
});

for (const split of [false, true])
test('a local refusal keeps an earlier unsent place through save, reopen and undo, split=' + split, async () => {
  const id = newTaskId();
  const {store, database, backend} = await setup();
  try {
    await store.putTask(id, {...atYesterday, title: '이동 전에 쓴 장소'});
    await store.commitOps([extra(id, {duration: '10분', place: '집'})]);
    if (split) await store.commitOps([{kind: 'block.put', opId: newOpId(), at: now, id: newTimeBlockId(),
      target: 'task', targetId: id, day: yesterday, start: 720, minutes: 35}]);
    await store.flush();

    await store.commitOps([extra(id, {duration: '10분', place: '회사'})]);
    const move = overdueMoveOps(store.getTask(id)!, toToday, today, store.getTimeBlocks!());
    await store.commitOps([...move, extra(id, {duration: '35분', place: '회사'})]);
    const edit = extra(id, {duration: '50분', place: '회사'});
    await store.commitOps([edit]);
    await invalidateFirstMove(database);
    await store.flush();
    const saved = () => backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)?.own_values;
    assert.deepEqual(saved(), {duration: '50분', place: '회사'});
    store.close();
    const reopened = await createTuStore({owner, database, autoSync: false, tabs: {}, now: () => now,
      transport: async req => backend.handle(owner, req), wait: async () => {}});
    try {
      assert.deepEqual(reopened.getTask(id)?.own_values, saved());
      await reopened.undo({firstOpId: edit.opId});
      await reopened.flush();
      assert.deepEqual(saved(), {duration: '10분', place: '회사'});
    } finally { reopened.close(); }
  } finally { store.close(); }
});

test('a retained duplicate folder memo cannot retire the repaired move undo, even on reopen', async () => {
  const id = newTaskId(), folder = newFolderId(), firstOpId = newOpId();
  const {store, database} = await setup((req, fallback) => req.kind === 'apply' &&
    req.batch.commands.some(c => c.ops.some(o => o.kind === 'folder.put')) ? rejected(req, 'folder-name') : fallback());
  try {
    await store.putTask(id, {...atYesterday, title: '폴더와 이동'});
    await store.flush();
    await store.commitOps([{kind: 'folder.put', id: folder, opId: firstOpId, at: now,
      row: {title: '중복', sort_key: 'K', memo: '남길 글'}}, ...overdueMoveOps(store.getTask(id)!, toToday, today)]);
    await store.flush();
    assert.equal(store.getTask(id)?.do_date, today);
    assert.equal(store.canUndoCommand({firstOpId}), true);
    store.close();
    const reopened = await createTuStore({owner, database, autoSync: false, online: () => false, tabs: {}, now: () => now});
    try {
      await reopened.undo({firstOpId});
      assert.equal(reopened.getTask(id)?.do_date, yesterday);
      const kept = reopened.getHeld()[0].ops[0];
      assert(kept.kind === 'folder.put' && kept.row.memo === '남길 글');
    } finally { reopened.close(); }
  } finally { store.close(); }
});

for (const mode of ['in flight', 'queued', 'refused locally'])
test('outside the panel, undo never displays the refused date: ' + mode, async () => {
  const id = newTaskId(), tomorrow = '2026-12-08';
  let first = mode !== 'refused locally';
  const {store, backend, database} = await setup(async (req, fallback) => {
    if (first && req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move'))) {
      first = false;
      if (mode === 'in flight') await store.moveTask(id, {...toToday, do_date: tomorrow}, 'M', today);
      return rejected(req);
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '연달아 이동'});
    await store.flush();
    await store.moveTask(id, toToday, 'M', today);
    if (mode !== 'in flight') await store.moveTask(id, {...toToday, do_date: tomorrow}, 'M', today);
    if (mode === 'refused locally') await invalidateFirstMove(database);
    await store.flush();
    assert.equal(store.getTask(id)?.do_date, tomorrow);
    await store.undo();
    assert.equal(store.getTask(id)?.do_date, yesterday);
    await store.flush();
    assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)?.do_date, yesterday);
  } finally { store.close(); }
});

test('returning to the original date after refusal leaves no phantom undo for a server noop', async () => {
  const id = newTaskId();
  let back: TuOp[] = [];
  const {store} = await setup(async (req, fallback) => {
    if (req.kind !== 'apply' || !req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move' && o.to.do_date === today))) return fallback();
    back = overdueMoveOps(store.getTask(id)!, {...toToday, do_date: yesterday}, today);
    await store.commitOps(back);
    return rejected(req);
  });
  try {
    await store.putTask(id, {...atYesterday, title: '원래 날짜로'});
    await store.flush();
    await store.moveTask(id, toToday, 'M', today);
    await store.flush();
    assert.equal(store.getTask(id)?.do_date, yesterday);
    assert.equal(store.canUndoCommand({firstOpId: back[0].opId}), false);
  } finally { store.close(); }
});

for (const queued of [false, true])
test('undo while the return move awaits a noop never shows the refused day, queued=' + queued, async () => {
  const id = newTaskId();
  let back: TuOp[] = [], during: string | null | undefined;
  const {store} = await setup(async (req, fallback) => {
    if (req.kind !== 'apply' || !req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move'))) return fallback();
    if (!back.length) {
      back = overdueMoveOps(store.getTask(id)!, {...toToday, do_date: yesterday}, today);
      await store.commitOps(back);
      if (queued) await store.undo({firstOpId: back[0].opId});
      return rejected(req);
    }
    if (req.batch.commands.some(c => c.ops.some(o => o.opId === back[0].opId))) {
      if (!queued) await store.undo({firstOpId: back[0].opId});
      during = store.getTask(id)?.do_date;
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '원래 날짜로 다시 이동'});
    await store.flush();
    await store.moveTask(id, toToday, 'M', today);
    await store.flush();
    assert.equal(during, yesterday);
    assert.equal(store.getTask(id)?.do_date, yesterday);
    assert.equal(store.getHeld().length, 1);
    assert.equal(store.canUndoCommand({firstOpId: back[0].opId}), false);
  } finally { store.close(); }
});

test('the late notice follows a folder replacement receipt and leaves the newer move undo alone', async () => {
  const id = newTaskId(), other = newTaskId(), folder = newFolderId();
  let attempt = 0;
  let newer: TuOp[] = [];
  const {store} = await setup(async (req, fallback) => {
    if (req.kind !== 'apply' || !req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move' && o.id === id))) return fallback();
    if (++attempt === 1) return rejected(req, 'folder-name');
    newer = overdueMoveOps(store.getTask(other)!, toToday, today);
    await store.commitOps(newer);
    return rejected(req);
  });
  try {
    await store.putTask(id, {...atYesterday, title: '먼저 이동'});
    await store.putTask(other, {...atYesterday, title: '다음 이동'});
    await store.flush();
    const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
    await store.commitOps([...ops, {kind: 'folder.put', id: folder, opId: newOpId(), at: now, row: {title: '중복', sort_key: 'K'}}]);
    const watching = watchOverdueRejection(store, [ops[0].opId], [id]);
    await store.flush();
    assert.equal(attempt, 2);
    assert.equal(await watching, 'rejected');
    await store.undo({firstOpId: newer[0].opId});
    assert.equal(store.getTask(other)?.do_date, yesterday);
  } finally { store.close(); }
});

test('a late refusal on the same row must not turn the next saved move notice into a failure', async () => {
  const id = newTaskId();
  let newer: ReturnType<typeof startSendWatch> = null;
  const {store} = await setup(async (req, fallback) => {
    if (req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move' && o.to.do_date === today))) {
      await store.moveTask(id, {...toToday, do_date: '2026-12-08'}, 'M', today);
      newer = startSendWatch(store, [id], store.peekUndo?.()?.firstOpId);
      return rejected(req);
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '같은 일 두 번 이동'});
    await store.flush();
    await store.moveTask(id, toToday, 'M', today);
    const older = startSendWatch(store, [id], store.peekUndo?.()?.firstOpId);
    await store.flush();
    assert(newer);
    assert.equal(sendPhase(store, older), 'failed');
    assert.equal(sendPhase(store, newer), 'sent');
    assert.equal(store.getTask(id)?.do_date, '2026-12-08');
  } finally { store.close(); }
});

test('an overdue watch started before commit keeps the second move notice when an earlier drag fails', async () => {
  const id = newTaskId();
  let refuse = true;
  const {store, backend} = await setup((req, fallback) => {
    if (refuse && req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move'))) {
      refuse = false;
      return rejected(req);
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '밀린 일의 새 이동'});
    await store.flush();
    await store.moveTask(id, {...toToday, do_date: '2026-12-05'}, 'K', today);
    const prior = startSendWatch(store, [id], store.peekUndo?.()?.firstOpId);
    const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
    const watch = startSendWatch(store, [id], ops[0].opId);
    await store.commitOps(checkCommand(ops));
    const result = watchOverdueRejection(store, ops.map(o => o.opId), [id]);
    await store.flush();
    assert.equal(await result, 'settled');
    assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)?.do_date, today);
    assert.equal(store.canUndoCommand({firstOpId: ops[0].opId}), true);
    assert.equal(sendPhase(store, prior), 'failed');
    assert.equal(sendPhase(store, watch), 'sent');
  } finally { store.close(); }
});

test('a malformed move cannot borrow the pending memo undo to claim success', async () => {
  const id = newTaskId();
  const {store} = await setup();
  try {
    await store.putTask(id, {...atYesterday, title: '저장 전'});
    await store.flush();
    await store.setMemo(id, '유지할 메모');
    await store.moveTask(id, {do_unit: 'day', do_date: today} as never, 'K', today);
    const watch = startSendWatch(store, store.commandIds?.('last'), store.peekUndo?.()?.firstOpId);
    await store.flush();
    assert.equal(store.getHeld()[0].reason, 'shape');
    assert.equal(store.getTask(id)?.do_date, yesterday);
    assert.equal(store.getTask(id)?.memo, '유지할 메모');
    assert.equal(sendPhase(store, watch), 'failed');
  } finally { store.close(); }
});

test('a copy-only move-rejected card remains visible in save status after a newer extra is saved', async () => {
  const id = newTaskId();
  const {store, database} = await setup();
  try {
    await store.putTask(id, {...atYesterday, title: '기기에 보관'});
    await store.flush();
    await database.change('local', s => {
      s.held.set('draft', {cmdId: 'draft', key: ++s.meta.serial, heldAt: now, reason: 'move-rejected',
        ops: [extra(id, {place: '남길 장소'})]});
    });
    await store.commitOps([extra(id, {duration: '10분'})]);
    await store.flush();
    assert.equal(store.getHeld()[0].reason, 'move-rejected');
    assert.deepEqual(store.getStatus(), {state: 'failed', count: 1});
    assert.equal(store.getHasUnsent(), true);
    await store.discardHeld('draft');
    assert.equal(store.getStatus().state, 'saved');
  } finally { store.close(); }
});

test('a legacy edit merged into a refused move side remains copyable but cannot be sent on its own', async () => {
  const id = newTaskId(), block = newTimeBlockId(), sent: TuOp[] = [];
  const {store, database} = await setup((req, fallback) => {
    if (req.kind === 'apply') {
      const ops = req.batch.commands.flatMap(c => c.ops);
      sent.push(...ops);
      if (ops.some(o => o.kind === 'task.move')) return rejected(req);
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '예전 큐'});
    await store.commitOps([{kind: 'block.put', opId: newOpId(), at: now, id: block,
      target: 'task', targetId: id, day: yesterday, start: 720, minutes: 35}]);
    await store.flush();
    sent.length = 0;
    const move = overdueMoveOps(store.getTask(id)!, toToday, today, store.getTimeBlocks!());
    const duration = extra(id, {duration: '35분'});
    const later = extra(id, {duration: '35분', place: '도서관'});
    await store.commitOps([...move, duration]);
    await database.change('local', s => {
      const side = [...s.outbox.values()].find(q => q.after)!;
      s.outbox.set(side.key, {...side, absorbed: [duration.opId], ops: side.ops.map(o => o.opId === duration.opId ? later : o)});
    });
    await store.flush();
    const card = store.getHeld().find(h => h.reason === 'move-rejected')!;
    assert(card.ops.some(o => o.opId === later.opId));
    await assert.rejects(store.retryHeld(card.cmdId), /move-rejected/);
    await store.retrySync();
    assert.deepEqual(sent.map(o => o.kind), ['task.move']);
    assert(store.getHeld().some(h => h.cmdId === card.cmdId));
  } finally {store.close();}
});

for (const tried of [false, true]) test('retry a move with the submitted duration and place, original already tried=' + tried, async () => {
  const id = newTaskId(), sent: TuOp[][] = [];
  const {store, database, backend} = await setup((req, fallback) => {
    if (req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move'))) {
      sent.push(req.batch.commands.flatMap(c => c.ops));
      if (sent.length <= (tried ? 1 : 2)) return rejected(req);
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '옮기며 길이 고치기'});
    await store.commitOps([extra(id, {duration: '10분', place: '집'})]);
    await store.flush();
    const own = {duration: '40분', place: '도서관'};
    const ops = [...overdueMoveOps(store.getTask(id)!, toToday, today), extra(id, own)];
    await store.commitOps(ops);
    await store.flush();
    const card = store.getHeld()[0];
    assert.deepEqual(store.getTask(id)?.own_values, {duration: '10분', place: '집'});
    if (tried) await database.change('meta', s => {s.held.get(card.cmdId)!.originalTried = true;});
    await store.retryHeld(card.cmdId);
    await store.flush();
    if (!tried) assert.deepEqual(sent[1], sent[0]);
    assert.notEqual(sent.at(-1)![0].opId, ops[0].opId);
    assert.deepEqual(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)?.own_values, own);
    assert.equal(store.getHeld().length, 0);
  } finally {store.close();}
});

test('a pending later extra edit cannot be overwritten by retrying an older move', async () => {
  const id = newTaskId();
  let refuse = true;
  const {store, backend} = await setup((req, fallback) => {
    if (refuse && req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move'))) {
      refuse = false;
      return rejected(req);
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '재시도 전에 편집'});
    await store.flush();
    await store.commitOps([...overdueMoveOps(store.getTask(id)!, toToday, today), extra(id, {place: '집'})]);
    await store.flush();
    const card = store.getHeld()[0];
    await store.commitOps([extra(id, {place: '도서관'})]);
    await assert.rejects(store.retryHeld(card.cmdId), /superseded/);
    await store.flush();
    assert.deepEqual(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)?.own_values, {place: '도서관'});
    assert(store.getHeld()[0].superseded?.length);
  } finally {store.close();}
});

for (const mode of ['invalid', 'rejected', 'accepted', 'edited'] as const)
test(mode + ': a later place edit and its undo must not save a refused slot duration', async () => {
  const id = newTaskId(), block = newTimeBlockId();
  const sent: TuOp[] = [];
  const {store, backend} = await setup((req, fallback) => {
    if (req.kind === 'apply') {
      const ops = req.batch.commands.flatMap(c => c.ops);
      sent.push(...ops);
      if (mode !== 'accepted' && ops.some(op => op.kind === 'task.move'))
        return mode === 'invalid' ? {ok: false, reason: 'invalid'} : rejected(req);
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '시간 옮기기'});
    await store.commitOps([extra(id, {duration: '10분', place: '집'})]);
    await store.commitOps([{kind: 'block.put', opId: newOpId(), at: now, id: block,
      target: 'task', targetId: id, day: yesterday, start: 720, minutes: 35}]);
    await store.flush();
    sent.length = 0;
    const move = overdueMoveOps(store.getTask(id)!, toToday, today, store.getTimeBlocks!());
    await store.commitOps([...move, extra(id, {duration: '35분', place: '집'})]);
    const watch = watchOverdueRejection(store, move.map(o => o.opId), [id, block]);
    const edit = extra(id, {duration: mode === 'edited' ? '50분' : '35분', place: '도서관'});
    await store.commitOps([edit]);
    await store.flush();
    assert.equal(await watch, mode === 'accepted' ? 'settled' : 'rejected');
    await store.flush();
    const previous = mode === 'accepted' ? '35분' : '10분';
    const expected = {duration: mode === 'edited' ? '50분' : previous, place: '도서관'};
    const wire = sent.find(op => op.opId === edit.opId);
    assert(wire?.kind === 'task.set' && wire.group === 'extra');
    assert.deepEqual(wire.value.own_values, expected);
    const saved = () => backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!;
    assert.deepEqual(saved().own_values, expected);
    await store.undo({firstOpId: edit.opId});
    await store.flush();
    assert.deepEqual(saved().own_values, {duration: previous, place: '집'});
  } finally { store.close(); }
});

for (const create of [true, false]) for (const folderFirst of [true, false])
test('refused folder repair cannot undo a task ' + (create ? 'creation' : 'assignment') + ', folder first=' + folderFirst, async () => {
  const id = newTaskId(), folder = newFolderId(), sent: TuOp[][] = [];
  let armed = false;
  const {store, database} = await setup((req, fallback) => {
    if (armed && req.kind === 'apply') {
      sent.push(req.batch.commands.flatMap(c => c.ops));
      if (sent.length <= 2) return rejected(req, sent.length === 1 ? 'folder-name' : 'missing');
    }
    return fallback();
  });
  try {
    if (!create) {
      const prior = newFolderId();
      await store.putFolder(prior, '기존', 'E');
      await store.putTask(id, {...atYesterday, folder_id: prior, title: '다른 기기에서 삭제'});
      await store.flush();
      await database.change('meta', s => {s.meta.undo = [];});
    }
    const head = {id, opId: newOpId(), at: now}, folder_id = folderFirst ? folder : null;
    const change: TuOp = create ? {...head, kind: 'task.put', row: {...atYesterday, title: '새 일', folder_id}}
      : {...head, kind: 'task.set', group: 'folder', base: store.getTask(id)!.seq, value: {folder_id}};
    const put: TuOp = {kind: 'folder.put', id: folder, opId: newOpId(), at: now, row: {title: '중복', sort_key: 'K'}};
    const ops = folderFirst ? [put, change] : [change, put];
    const firstOpId = ops[0].opId;
    await store.commitOps(ops);
    assert(store.canUndoCommand({firstOpId}));
    armed = true;
    await store.flush();
    assert.equal(sent.length, 2);
    assert.notEqual(sent[1][0].opId, firstOpId);
    assert.equal(store.getHeld()[0].reason, 'missing');
    assert.equal(store.canUndoCommand({firstOpId}), false);
    assert.equal(store.peekUndo?.(), null);
    assert.equal(store.isRejected?.([firstOpId]), true);
    await assert.rejects(store.undo({firstOpId}), /되돌릴 수 없습니다/);
    await store.undo();
    await store.flush();
    assert.equal(sent.length, 2);
  } finally {store.close();}
});

test('an undo requested while folder repair is in flight waits for the replacement receipt', async () => {
  const id = newTaskId(), folder = newFolderId(), sent: string[][] = [];
  const {store} = await setup(async (req, fallback) => {
    if (req.kind !== 'apply') return fallback();
    sent.push(req.batch.commands.flatMap(c => c.ops.map(o => o.kind)));
    if (sent.length === 1) {
      await store.undo();
      return rejected(req, 'folder-name');
    }
    return rejected(req, 'missing');
  });
  try {
    await store.commitOps([{kind: 'folder.put', id: folder, opId: newOpId(), at: now, row: {title: '중복', sort_key: 'K'}},
      {kind: 'task.put', id, opId: newOpId(), at: now, row: {...atYesterday, title: '새 일', folder_id: folder}}]);
    await store.flush();
    assert.deepEqual(sent, [['folder.put', 'task.put'], ['task.put']]);
  } finally {store.close();}
});

for (const twice of [false, true]) test('folder repair keeps the move, dependent and undo together, retry refused=' + twice, async () => {
  const id = newTaskId(), block = newTimeBlockId(), folder = newFolderId();
  const sent: TuOp[][] = [];
  const {store} = await setup((req, fallback) => {
    if (req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move' || o.kind === 'block.delete'))) {
      sent.push(req.batch.commands.flatMap(c => c.ops));
      if (sent.length === 1) return rejected(req, 'folder-name');
      if (twice && sent.length === 2) return rejected(req);
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '폴더와 함께 이동'});
    await store.commitOps([{kind: 'block.put', opId: newOpId(), at: now, id: block,
      target: 'task', targetId: id, day: yesterday, start: 720, minutes: 35}]);
    await store.flush();
    const move = overdueMoveOps(store.getTask(id)!, toToday, today, store.getTimeBlocks!());
    const firstOpId = move[0].opId;
    await store.commitOps([...move, {kind: 'folder.put', id: folder, opId: newOpId(), at: now, row: {title: '중복', sort_key: 'K'}}]);
    if (twice) await store.undo({firstOpId});
    await store.flush();
    assert.deepEqual(sent.map(ops => ops.map(o => o.kind)), [
      ['task.move', 'folder.put'], ['task.move'], ...(twice ? [] : [['block.delete']]),
    ]);
    assert.notEqual(sent[1][0].opId, firstOpId);
    if (!twice) {
      assert.equal(store.getTask(id)?.do_date, today);
      assert(store.canUndoCommand({firstOpId}));
      await store.undo({firstOpId});
      await store.flush();
      const back = sent.at(-1)!.find(op => op.kind === 'task.move');
      assert.equal(back?.undoOf, sent[1][0].opId);
    }
    assert.equal(store.getTask(id)?.do_date, yesterday);
    assert.equal(store.getTimeBlocks!().find(b => b.id === block)?.deleted_at, null);
    assert.equal(store.getHeld().length, twice ? 1 : 0);
  } finally { store.close(); }
});

for (const mode of ['invalid', 'rejected'] as const)
test(mode + ': outside OverduePanel, keep the draft and show the confirmed date with unrelated edits', async () => {
  const id = newTaskId();
  const {store} = await setup((req, fallback) => {
    if (req.kind !== 'apply' || !req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move'))) return fallback();
    return mode === 'invalid' ? {ok: false, reason: 'invalid'} : rejected(req);
  });
  try {
    await store.putTask(id, {...atYesterday, title: '날짜 변경'});
    await store.flush();
    const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
    await store.commitOps([...ops, {kind: 'task.set', id, opId: newOpId(), at: now, base: 0, group: 'memo', value: {memo: '초안'}}]);
    await store.flush();
    assert.equal(store.getHeld().length, 1);
    assert.equal(store.getHeld()[0].ops.length, 2);
    assert.equal(store.getTask(id)?.memo, '초안');
    assert.equal(store.getTask(id)?.do_date, yesterday);
    assert.equal(store.canUndoCommand({firstOpId: ops[0].opId}), false);
  } finally { store.close(); }
});

test('a refusal with changed rows restores the server date even when row listeners fire before status listeners', async () => {
  const id = newTaskId(), other = newTaskId();
  let reject = false;
  const { store } = await setup((req, fallback) => {
    if (!reject || req.kind !== 'apply') return fallback();
    const latest = { ...store.getConfirmedTask!(id)!, do_date: '2026-12-04', seq: 3 };
    const updated = { ...store.getConfirmedTask!(other)!, title: '다른 기기에서 변경', seq: 4 };
    return { ok: true, value: {
      epoch: 1, seq: 4, pullNeeded: false, conflicts: [],
      results: [{ opId: req.batch.commands[0].ops[0].opId, result: 'rejected', reason: 'today' }],
      changed: { tasks: [latest, updated], folders: [], dayRecords: [] },
    } };
  });
  try {
    await store.putTask(id, { ...atYesterday, title: '이동' });
    await store.putTask(other, { ...atYesterday, title: '다른 행' });
    await store.flush();
    reject = true;
    const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
    await store.commitOps(ops);
    const watching = watchOverdueRejection(store, [ops[0].opId], [id]);
    await store.flush();
    assert.equal(await watching, 'rejected');
    assert.equal(store.getConfirmedTask!(id)?.do_date, '2026-12-04');
    assert.equal(store.getTask(id)?.do_date, '2026-12-04');
    assert.equal(store.getTask(other)?.title, '다른 기기에서 변경');
    assert.equal(store.getHeld().length, 0);
  } finally { store.close(); }
});

for (const mode of ['invalid', 'rejected'] as const) test(mode + ' finish drops both queued inverses and preserves a later memo', async () => {
  const id = newTaskId(), block = newTimeBlockId(), sent: string[][] = [];
  let inFlight: (() => Promise<void>) | undefined;
  const {store, database, backend} = await setup(async (req, fallback) => {
    if (req.kind === 'apply') {
      sent.push(req.batch.commands.flatMap(c => c.ops.map(o => o.kind === 'task.set' ? o.group : o.kind)));
      if (inFlight) {
        await inFlight();
        inFlight = undefined;
        return mode === 'invalid' ? {ok: false, reason: 'invalid'} : rejected(req);
      }
    }
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '끝내기 취소'});
    await store.commitOps([{kind: 'block.put', opId: newOpId(), at: now, id: block,
      target: 'task', targetId: id, day: today, start: 1100, minutes: 35}]);
    await store.flush();
    sent.length = 0;
    await store.setDone(id, true, today);
    assert.equal((await database.read()).outbox.size, 2);
    let inverses: string[] = [];
    inFlight = async () => {
      await store.undo();
      inverses = [...(await database.read()).outbox.values()].filter(q => q.takesBack).flatMap(q => q.ops.map(o => o.kind));
      await store.setMemo(id, '이후 편집');
    };
    await store.flush();
    assert.deepEqual(inverses.sort(), ['block.put', 'task.set']);
    await store.discardHeld(store.getHeld()[0].cmdId);
    await store.flush();
    assert.deepEqual(sent, [['done'], ['memo']]);
    const saved = backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!;
    assert.deepEqual([saved.status, saved.memo], ['open', '이후 편집']);
    assert.equal(store.getTimeBlocks!().find(b => b.id === block)?.deleted_at, null);
  } finally {store.close();}
});

for (const mode of ['invalid', 'rejected'] as const) test(mode + ' move skips its queued inverse and block restore, preserving later edits and IME', async () => {
  const id = newTaskId(), other = newTaskId(), block = newTimeBlockId();
  const sent: string[][] = [];
  let reject = false;
  const { store, backend, local } = await setup((req, fallback) => {
    if (req.kind === 'apply') {
      sent.push(req.batch.commands.flatMap(c => c.ops.map(op => op.kind === 'task.set' ? op.group : op.kind)));
      if (reject) {
        reject = false;
        if (mode === 'invalid') return { ok: false, reason: 'invalid' };
        return { ok: true, value: {
          epoch: 1, seq: req.batch.cursor, pullNeeded: false, conflicts: [],
          changed: { tasks: [], folders: [], dayRecords: [] },
          results: [{ opId: req.batch.commands[0].ops[0].opId, result: 'rejected', reason: 'today' }],
        } };
      }
    }
    return fallback();
  });
  try {
    await store.putTask(id, { ...atYesterday, title: '이동' });
    await store.putTask(other, { ...atYesterday, title: '다른 행' });
    await store.commitOps([{ kind: 'block.put', opId: newOpId(), at: now, id: block,
      target: 'task', targetId: id, day: yesterday, start: 720, minutes: 60 }]);
    await store.flush();
    sent.length = 0;
    reject = true;
    const ops = overdueMoveOps(store.getTask(id)!, toToday, today, store.getTimeBlocks!());
    assert.equal(ops.length, 2);
    await store.commitOps(ops);
    const watching = watchOverdueRejection(store, ops.map(o => o.opId), [id, block]);
    await store.undo({ firstOpId: ops[0].opId });
    await store.setTitle(id, '나중 제목');
    await store.setMemo(other, '다른 메모');
    store.beginEdit(other);
    store.noteInput(other, { text: '조합 중', base: store.getTask(other)!.seq, at: now, caret: 4, place: atYesterday }, true);
    await store.flush();
    assert.equal(await watching, 'rejected');
    await store.flush();
    assert.deepEqual(sent, [['task.move'], ['title', 'memo']]);
    assert.equal(store.getHeld().length, 0);
    assert.equal(store.getTask(id)?.do_date, yesterday);
    assert.equal(store.getTimeBlocks!().find(b => b.id === block)?.deleted_at, null);
    assert.equal(JSON.parse(local.get(journalKey(owner))!)[other].text, '조합 중');
    const rows = backend.inspectMigration(owner).rows.tasks;
    assert.equal(rows.find(t => t.id === id)?.title, '나중 제목');
    assert.equal(rows.find(t => t.id === other)?.memo, '다른 메모');
  } finally { store.close(); }
});

test('the watcher cannot discard an unrelated held edit or a partially matched compound command', async () => {
  for (const mixed of [false, true]) {
    let refuse = false;
    const { store } = await setup((req, fallback) =>
      refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : fallback());
    try {
      const id = newTaskId(), other = newTaskId();
      await store.putTask(id, { ...atYesterday, title: '이동' });
      await store.putTask(other, { ...atYesterday, title: '다른 행' });
      await store.flush();
      const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
      const memo = { kind: 'task.set' as const, group: 'memo' as const, id: other, at: now, opId: newOpId(),
        base: store.getTask(other)!.seq, value: { memo: '남겨 둘 원문' } };
      refuse = true;
      await store.commitOps(mixed ? [...ops, memo] : ops);
      if (!mixed) await store.commitOps([memo]);
      const watching = watchOverdueRejection(store, [ops[0].opId], [id]);
      await store.flush();
      assert.equal(await watching, 'rejected');
      assert.deepEqual(store.getHeld().map(h => h.ops), [mixed ? [...ops, memo] : [memo]]);
      assert.equal(store.getTask(other)?.memo, '남겨 둘 원문');
      assert.equal(store.getStatus().stopped, 'invalid');
      if (!mixed) assert.equal(store.getTask(id)?.do_date, yesterday);
    } finally { store.close(); }
  }
});

test('rejecting a linked move also rolls back the link removal generated by the store', async () => {
  let refuse = false;
  const { store } = await setup((req, fallback) =>
    refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : fallback());
  try {
    const id = newTaskId(), baseId = newTaskId();
    await store.putTask(id, { ...atYesterday, title: '연결된 할 일' });
    await store.putTask(baseId, { ...atYesterday, title: '기준' });
    const own_values = { base: { id: baseId, gap: { months: 0, days: 0 } }, place: '회의실' };
    await store.commitOps([{ kind: 'task.set', group: 'extra', id, opId: newOpId(), at: now, base: 0, value: { own_values } }]);
    await store.flush();
    assert.equal(store.getHeld().length, 0);
    const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
    await store.commitOps(ops);
    assert.deepEqual(store.getTask(id)?.own_values, { place: '회의실' });
    const watching = watchOverdueRejection(store, [ops[0].opId], [id]);
    refuse = true;
    await store.flush();
    assert.equal(await watching, 'rejected');
    assert.equal(store.getHeld().length, 0);
    assert.equal(store.getTask(id)?.do_date, yesterday);
    assert.deepEqual(store.getTask(id)?.own_values, own_values);
  } finally { store.close(); }
});

test('a later place edit keeps the original date link when the move would have removed it', async () => {
  const id = newTaskId(), baseId = newTaskId();
  const {store, backend} = await setup((req, fallback) => {
    if (req.kind === 'apply' && req.batch.commands.some(c => c.ops.some(o => o.kind === 'task.move'))) return rejected(req);
    return fallback();
  });
  try {
    await store.putTask(id, {...atYesterday, title: '짐 싸기'});
    await store.putTask(baseId, {...atYesterday, title: '기준'});
    const base = {id: baseId, gap: {months: 0, days: 0}};
    await store.commitOps([{kind: 'task.set', group: 'extra', id, opId: newOpId(), at: now, base: 0,
      value: {own_values: {base, place: '집'}}}]);
    await store.flush();
    const move = overdueMoveOps(store.getTask(id)!, toToday, today);
    await store.commitOps(move);
    const watch = watchOverdueRejection(store, [move[0].opId], [id]);
    assert.deepEqual(store.getTask(id)?.own_values, {place: '집'});
    await store.commitOps([extra(id, {place: '도서관'})]);
    await store.flush();
    assert.equal(await watch, 'rejected');
    await store.flush();
    const saved = backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!;
    assert.deepEqual(saved.own_values, {base, place: '도서관'});
    assert.deepEqual(store.getTask(id)?.own_values, saved.own_values);
  } finally { store.close(); }
});

test('both overdue subscriptions are released on success, rejection and closing offline', async () => {
  for (const mode of ['success', 'rejected', 'close'] as const) {
    let refuse = false;
    const { store } = await setup((req, fallback) =>
      refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : fallback());
    try {
      const id = newTaskId();
      await store.putTask(id, { ...atYesterday, title: '이동' });
      await store.flush();
      const ops = overdueMoveOps(store.getTask(id)!, toToday, today);
      await store.commitOps(ops);
      let active = 0;
      const count = (subscribe: typeof store.subscribe) => (fn: () => void) => {
        const off = subscribe(fn);
        active++;
        return () => { off(); active--; };
      };
      const watching = watchOverdueRejection({ ...store, subscribe: count(store.subscribe),
        subscribeStatus: count(store.subscribeStatus) }, [ops[0].opId], [id]);
      assert.equal(active, 2);
      refuse = mode === 'rejected';
      if (mode === 'close') store.close(); else await store.flush();
      assert.equal(active, 0);
      assert.equal(await watching, refuse ? 'rejected' : 'settled');
    } finally { store.close(); }
  }
});

test('overdue move rejected with HTTP 400 invalid: discarding held rolls back date AND clears stale invalid stop error', async () => {
  let rejectMove = false;
  const { backend, store } = await setup((req, fallback) => {
    if (rejectMove && req.kind === 'apply') return { ok: false, reason: 'invalid' };
    return fallback();
  });
  try {
    const id = newTaskId();
    await store.putTask(id, {
      title: '밀린 보고서',
      do_unit: 'day',
      do_date: yesterday,
      do_time: '10:00',
      folder_id: null,
      parent_id: null,
      sort_key: 'M',
    });
    await store.flush();

    rejectMove = true;
    const ops = overdueMoveOps(store.getTask(id)!, { do_unit: 'day', do_date: today, do_time: '10:00' }, today);
    await store.commitOps(checkCommand(ops));
    assert.equal(store.getTask(id)!.do_date, today, 'optimistic date applied locally');
    await store.flush();

    // Server rejected the batch with invalid; command is held.
    assert.equal(store.getHeld().length, 1);
    const heldId = store.getHeld()[0].cmdId;

    // Rollback discards the rejected held command.
    await store.discardHeld(heldId);

    // Date matches the server AND no stale invalid error remains!
    const serverDate = backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date;
    assert.equal(serverDate, yesterday);
    assert.equal(store.getTask(id)!.do_date, yesterday, 'row date agrees with server after rollback');
    assert.equal(store.getHeld().length, 0);
    assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 }, 'no stale invalid error left after discarding rejected command');

    // Subsequent valid overdue move syncs normally without being blocked by stale stop='invalid'.
    rejectMove = false;
    const retryOps = overdueMoveOps(store.getTask(id)!, { do_unit: 'day', do_date: today, do_time: '10:00' }, today);
    await store.commitOps(checkCommand(retryOps));
    await store.flush();
    assert.equal(store.getTask(id)!.do_date, today);
    assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date, today);
    assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 });
  } finally {
    store.close();
  }
});

test('overdue move with time block rejected by server: rollback restores both server date and time block cleanly', async () => {
  let rejectMove = false;
  const { backend, store } = await setup((req, fallback) => {
    if (rejectMove && req.kind === 'apply') return { ok: false, reason: 'invalid' };
    return fallback();
  });
  try {
    const id = newTaskId();
    const blockId = newTimeBlockId();
    await store.putTask(id, {
      title: '밀린 일정',
      do_unit: 'day',
      do_date: yesterday,
      do_time: '10:00',
      folder_id: null,
      parent_id: null,
      sort_key: 'M',
    });
    await store.flush();
    await store.commitOps([{
      kind: 'block.put',
      id: blockId,
      opId: newOpId(),
      at: now,
      target: 'task',
      targetId: id,
      day: yesterday,
      start: 720,
      minutes: 60,
    }]);
    await store.flush();

    rejectMove = true;
    const ops = overdueMoveOps(
      store.getTask(id)!,
      { do_unit: 'day', do_date: today, do_time: '10:00' },
      today,
      store.getTimeBlocks?.(),
    );
    assert.deepEqual(ops.map(o => o.kind), ['task.move', 'block.delete']);
    await store.commitOps(checkCommand(ops));
    await store.flush();

    assert.equal(store.getHeld().length, 1);
    await store.discardHeld(store.getHeld()[0].cmdId);

    assert.equal(store.getTask(id)!.do_date, yesterday);
    assert.equal(store.getTimeBlocks?.().find(b => b.id === blockId)?.deleted_at, null);
    assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 });
    assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date, yesterday);
  } finally {
    store.close();
  }
});

test('watchOverdueRejection rolls back rejected overdue move (invalid & per-op rejected) so date matches server with no stale error', async () => {
  for (const mode of ['invalid', 'op-rejected'] as const) {
    let rejectMove = false;
    const { backend, store } = await setup((req, fallback) => {
      if (rejectMove && req.kind === 'apply') {
        if (mode === 'invalid') return { ok: false, reason: 'invalid' };
        const opIds = req.batch.commands.flatMap(c => c.ops.map(o => o.opId));
        return {
          ok: true,
          value: {
            epoch: 1,
            seq: 1,
            results: opIds.map(opId => ({ opId, result: 'rejected', reason: 'today' })),
            changed: { tasks: [], folders: [], dayRecords: [] },
            pullNeeded: false,
            conflicts: [],
          },
        };
      }
      return fallback();
    });
    try {
      const id = newTaskId();
      await store.putTask(id, {
        title: '밀린 일 ' + mode,
        do_unit: 'day',
        do_date: yesterday,
        do_time: null,
        folder_id: null,
        parent_id: null,
        sort_key: 'M',
      });
      await store.flush();

      rejectMove = true;
      const ops = overdueMoveOps(store.getTask(id)!, { do_unit: 'day', do_date: today, do_time: null }, today);
      await store.commitOps(checkCommand(ops));
      const watching = watchOverdueRejection(store, ops.map(o => o.opId), [...new Set(ops.map(o => o.id))]);
      await store.flush();

      const outcome = await watching;
      assert.equal(outcome, 'rejected');
      assert.equal(store.getTask(id)!.do_date, yesterday, 'row reverts to server date');
      assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date, yesterday);
      assert.equal(store.getHeld().length, 0);
      assert.deepEqual(store.getStatus(), { state: 'saved', count: 0 });
    } finally {
      store.close();
    }
  }
});

test('watchOverdueRejection does not roll back when server is temporarily unavailable (503/offline) and settles once synced', async () => {
  let unavailable = false;
  const { backend, store } = await setup((req, fallback) => {
    if (unavailable && req.kind === 'apply') return { ok: false, reason: 'unavailable' };
    return fallback();
  });
  try {
    const id = newTaskId();
    await store.putTask(id, {
      title: '오프라인 밀린 일',
      do_unit: 'day',
      do_date: yesterday,
      do_time: null,
      folder_id: null,
      parent_id: null,
      sort_key: 'M',
    });
    await store.flush();

    unavailable = true;
    const ops = overdueMoveOps(store.getTask(id)!, { do_unit: 'day', do_date: today, do_time: null }, today);
    await store.commitOps(checkCommand(ops));
    const watching = watchOverdueRejection(store, ops.map(o => o.opId), [id]);
    await store.flush();

    assert.equal(store.getTask(id)!.do_date, today, 'queued move stays intact while offline');
    assert.equal(store.getHeld().length, 0);

    unavailable = false;
    await store.flush();
    assert.equal(await watching, 'settled');
    assert.equal(store.getTask(id)!.do_date, today);
    assert.equal(backend.inspectMigration(owner).rows.tasks.find(t => t.id === id)!.do_date, today);
  } finally {
    store.close();
  }
});
