// 기록 한곳 (next batch 12/8 D): the record window saves every change of one opening as separate record commands (each its
// own undo entry, like the old sheet) and one notice undoes them all. undoGroup takes them back in one local transaction,
// newest first, or takes back nothing when one of them can no longer be undone.
import assert from 'node:assert/strict';
import test from 'node:test';
import { recordNoteOp, taskPercentOps } from '../../../../components/flow/task-unit/today/record/record-model';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOpenValue, TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';

const owner = 'synthetic-undo-group';
const TODAY = '2026-12-08';
const now = Date.UTC(2026, 11, 8, 3);
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

async function start() {
  const server = new TuMemoryBackend([owner], () => now);
  const data = new Map<string, string>(), requests: TuRequest[] = [];
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), tabs: {},
    storage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } },
    transport: async req => { requests.push(req); return server.handle(owner, req); }, autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  const id = newTaskId();
  await store.putTask(id, { do_unit: 'day', do_date: TODAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title: '발표 준비' });
  await store.flush();
  const serverNote = () => server.inspectBackup(owner).rows.recordNotes?.find(r => r.target_id === id && r.day === TODAY && !r.deleted_at)?.fields;
  const serverTask = () => server.inspectBackup(owner).rows.tasks.find(r => r.id === id)!;
  return { store, id, serverNote, serverTask, requests };
}
type Started = Awaited<ReturnType<typeof start>>;

/** 60% and a one-line note, saved as two record commands (the record window's 완료). */
async function saveWindow({ store, id }: Started) {
  const task = store.getTask(id)!;
  const view = { mode: 'pct' as const, goal: null, amount: 0, period: 'task' as const, done: false };
  const value = taskPercentOps(task, view, { amount: 60, done: false }, TODAY);
  const note = recordNoteOp('task', id, TODAY, store.getSavedNote('task', id, TODAY).expected, { note: '목차까지' })!;
  await store.commitRecordCommands([value, [note]]);
  return [{ firstOpId: value[0].opId }, { firstOpId: note.opId }];
}

test('undoGroup takes back every change of one record window opening, here and on the server', async () => {
  const w = await start();
  try {
    const targets = await saveWindow(w);
    await w.store.flush();
    assert.equal(w.store.getTask(w.id)!.percent, 60);
    assert.deepEqual(w.serverNote(), { note: '목차까지' });
    assert.ok(targets.every(t => w.store.canUndoCommand(t)));
    await w.store.undoGroup!(targets);
    assert.equal(w.store.getTask(w.id)!.percent, 0, 'the percent goes back at once');
    await w.store.flush(); await w.store.flush();
    // A line's undo is decided by the server (note.undo); this device reads it back with the reply.
    assert.equal(w.store.getSavedNote('task', w.id, TODAY).text, '');
    assert.equal(w.serverTask().percent, 0);
    assert.equal(w.serverNote(), undefined);
    assert.ok(targets.every(t => !w.store.canUndoCommand(t)), 'both entries left the undo history');
  } finally { w.store.close(); }
});

test('undoGroup takes back nothing when one change was overwritten since (a later record on the same task)', async () => {
  const w = await start();
  try {
    const targets = await saveWindow(w);
    await w.store.flush();
    const later: TuOp = { id: w.id, opId: newOpId(), at: now, kind: 'record.put', base: w.store.getTask(w.id)!.seq, day: TODAY, percent: 80 } as TuOp;
    await w.store.commitOps([later]);
    await assert.rejects(() => w.store.undoGroup!(targets));
    assert.equal(w.store.getTask(w.id)!.percent, 80, 'the later record stays');
    assert.equal(w.store.getSavedNote('task', w.id, TODAY).text, '목차까지', 'the line is not taken back alone');
    assert.ok(w.store.canUndoCommand(targets[1]), 'its undo entry is still there');
  } finally { w.store.close(); }
});

test('fix1 P1-1 (reply56): an offline 되돌리기 is one command; a line another device changed meanwhile keeps the 60% too, held whole', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  let online = true;
  const mk = async (offlineable: boolean) => {
    const data = new Map<string, string>();
    return createTuStore({ owner, open, database: memoryDatabase({ durable: true }), tabs: {},
      storage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } },
      transport: async req => { if (offlineable && !online) throw new Error('offline'); return server.handle(owner, req); },
      autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  };
  const pc = await mk(true), other = await mk(false);
  try {
    const id = newTaskId();
    await pc.putTask(id, { do_unit: 'day', do_date: TODAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title: '발표 준비' });
    await pc.flush();
    const targets = await saveWindow({ store: pc, id } as Started);
    await pc.flush(); await other.flush(); await other.flush();
    // The PC goes offline; the other device rewrites the line; the PC takes the window back (one notice).
    online = false;
    const v = other.getSavedNote('task', id, TODAY);
    await other.commitRecordCommands([[recordNoteOp('task', id, TODAY, v.expected, { note: '다른 기기가 고친 줄' })!]]);
    await other.flush();
    await pc.undoGroup!(targets);
    await pc.flush().catch(() => {});
    // Back online: the one command reaches the server and lands whole or not at all.
    online = true;
    await pc.flush(); await pc.flush();
    const backup = server.inspectBackup(owner).rows;
    assert.equal(backup.tasks.find(r => r.id === id)!.percent, 60, 'the 60% stays: the undo did not land in part');
    assert.deepEqual(backup.recordNotes?.find(r => r.target_id === id && r.day === TODAY && !r.deleted_at)?.fields, { note: '다른 기기가 고친 줄' });
    const held = pc.getHeld();
    assert.equal(held.length, 1, 'one held item for the whole 되돌리기');
    assert.deepEqual(new Set(held[0].ops.map(op => op.kind)), new Set(['record.put', 'note.undo']), 'both inverses in one command');
  } finally { pc.close(); other.close(); }
});

test('fix2 (reply71): a memo and a line saved twice in one window (pagehide, then 완료) go back to their first values in one 되돌리기', async () => {
  const w = await start();
  try {
    const memo = (text: string): TuOp[] => [{ kind: 'task.set', group: 'memo', id: w.id, opId: newOpId(), at: now, base: w.store.getTask(w.id)!.seq, value: { memo: text } } as TuOp];
    const line = (text: string): TuOp[] => [recordNoteOp('task', w.id, TODAY, w.store.getSavedNote('task', w.id, TODAY).expected, { note: text })!];
    // pagehide: the memo and the line go; 완료: both again, changed.
    const first = [memo('중간 메모'), line('중간 줄')];
    await w.store.commitRecordCommands(first);
    await w.store.flush();
    const second = [memo('마지막 메모'), line('마지막 줄')];
    await w.store.commitRecordCommands(second);
    await w.store.flush();
    assert.deepEqual([w.serverTask().memo, w.serverNote()], ['마지막 메모', { note: '마지막 줄' }]);
    const targets = [...first, ...second].map(ops => ({ firstOpId: ops[0].opId }));
    const from = w.requests.length;
    await w.store.undoGroup!(targets);
    assert.equal(w.store.getTask(w.id)!.memo, null, 'the memo is back to its first value at once');
    await w.store.flush(); await w.store.flush();
    const undo = w.requests.slice(from).flatMap(r => r.kind === 'apply' ? r.batch.commands : []);
    assert.equal(undo.length, 1, 'one command');
    assert.deepEqual(undo[0].ops.map(op => op.kind + (op.kind === 'task.set' ? ':' + JSON.stringify(op.value) : '')),
      ['note.undo', 'note.undo', 'task.set:{"memo":null}'], 'the line newest first; the memo once, to its first value');
    assert.equal(w.serverTask().memo, null);
    assert.equal(w.serverNote(), undefined, 'the line walks back to before the window (newest first, one command)');
    assert.deepEqual(w.store.getHeld(), []);
    assert.ok(targets.every(t => !w.store.canUndoCommand(t)));
  } finally { w.store.close(); }
});

test('undoGroup with no targets changes nothing', async () => {
  const w = await start();
  try {
    await w.store.undoGroup!([]);
    assert.equal(w.store.getTask(w.id)!.percent, 0);
  } finally { w.store.close(); }
});
