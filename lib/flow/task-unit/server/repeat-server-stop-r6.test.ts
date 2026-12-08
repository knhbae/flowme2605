// 반복 지울지 멈출지 r6 (12/8, Codex r5 closure): rule A, one who deletes deletes only the records they saw, on every delete
// path through one judgment (unseenRecord; SQL the one unseen statement). Whether they saw it is read from what changed after
// the read the delete was sent from, not from who wrote the row last: a later write of the same device (a timer start) that
// takes over the row does not make another device's minutes seen (the op receipts say who wrote what after the read).
// Flow 빼기 reads the same (a memo another device wrote on a task of the step after the 기준 날 choice opened), and
// 휴지통 비우기 brings back a task an older server sent to the trash so (its delete's receipt gives the read).
// Codex's repros (codex-closure-r5/writer.cjs, flow-mark.cjs, upgrade.cjs) as tests; synthetic rows only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { FlowStepV14 } from '../flow/types';
import { newBatchId, newCmdId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuRows, TuTask } from '../model/types';
import { memoryFlow } from './flow-handler';
import { planFlow } from './flow-plan';
import { TuMemoryBackend } from './memory-backend';

const TODAY = '2026-12-08', NOON = Date.parse('2026-12-08T12:00:00+09:00'), DAY = 86400000;
type Receipt = { payload: string; seq: number; device?: string; entity: string; answer: { opId: string; result: string }; undone?: boolean; undoneBy?: string;
  resolutionEffect?: { seq: number; copyId?: string } };
type Internals = { accounts: Map<string, { tasks: Map<string, TuTask>; folders: Map<string, { deleted_at: string | null; delete_batch: string | null; seq: number }>;
  seq: number; ops: Map<string, Receipt> }> };
type Answer = { result: string; conflictId?: string };

function account() {
  const owner = 'owner-r6', clock = { now: NOON };
  const db = new TuMemoryBackend([owner], () => clock.now);
  const send = (device: string, ops: object[]): Answer[] => {
    const r = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
      commands: [{ cmdId: newCmdId(), ops: ops.map(o => ({ at: clock.now, opId: newOpId(), ...o })) as TuOp[] }] } });
    assert.ok(r.ok, JSON.stringify(r));
    return (r.value as { results: Answer[] }).results;
  };
  const A = (...ops: object[]) => send('device-a', ops).map(x => x.result), B = (...ops: object[]) => send('device-b', ops).map(x => x.result);
  const rows = (): TuRows => { const r = db.handle(owner, { kind: 'pull', cursor: 0, max: 5000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const task = (id: string) => rows().tasks.find(t => t.id === id);
  const status = (tid: string, r = rows(), t = r.tasks.find(x => x.id === tid)) => ({
    row: t ? (t.deleted_at ? 'trash' : 'live') : 'gone',
    notes: (r.recordNotes ?? []).filter(n => !n.deleted_at && n.target_id === tid).length,
    blocks: (r.timeBlocks ?? []).filter(b => !b.deleted_at && b.target_id === tid).length,
  });
  const records = (tid: string) => assert.deepEqual(B(
    { kind: 'note.put', target: 'task', id: tid, day: TODAY, expected: null, values: { note: 'B의 기록 ' + tid } },
    { kind: 'block.put', target: 'task', targetId: tid, id: 'block-' + randomUUID(), day: TODAY, start: 540, minutes: 15 }), ['applied', 'applied']);
  const purge = (days: number) => { clock.now = NOON + days * DAY; return A({ kind: 'trash.purge', id: 'account' })[0]; };
  const internals = () => (db as unknown as Internals).accounts.get(owner)!;
  return { clock, send, A, B, rows, task, status, records, purge, internals };
}
const newTask = () => 'task-' + randomUUID();
const put = (id: string, row: object) => ({ kind: 'task.put', id, row: { title: '할 일 ' + id.slice(5, 9), sort_key: 'V', do_unit: 'none', ...row } });

test('writer: a timer started on the device that deletes does not make another device\'s 40 minutes seen; 31 days on they are there', () => {
  for (const timer of [false, true]) {
    const s = account(), id = newTask();
    assert.deepEqual(s.A(put(id, { do_unit: 'day', do_date: TODAY }), { kind: 'task.set', id, base: 1, group: 'extra', value: { own_values: { goal: { target: 100, unit: '분' } } } }),
      ['applied', 'applied']);
    const seen = s.task(id)!.seq;
    assert.deepEqual(s.B({ kind: 'record.put', id, base: seen, day: TODAY, percent: 40, add: 40 }), ['applied']);
    const remote = s.rows().dayRecords.find(r => r.task_id === id)!;
    assert.ok(remote.seq > seen && remote.device_id === 'device-b' && remote.amount === 40);
    const start = { kind: 'record.put', id, base: seen, day: TODAY, percent: 0, started: { from: null, to: new Date(NOON + 2000).toISOString() } };
    const answer = s.A(...(timer ? [start] : []), { kind: 'task.delete', id, base: seen, deleteBatch: newCmdId() });
    assert.deepEqual(answer, timer ? ['applied', 'kept-other'] : ['kept-other'], timer ? 'timer, then delete' : 'delete');
    if (timer) assert.equal(s.rows().dayRecords.find(r => r.task_id === id)!.device_id, 'device-a', 'the timer took the row over');
    s.purge(31);
    assert.deepEqual([s.status(id).row, s.rows().dayRecords.find(r => r.task_id === id)?.amount], ['live', 40], timer ? 'timer' : 'plain');
  }
});

test('writer: a delete sent after the device read the other device\'s minutes still goes, timer or not', () => {
  const s = account(), id = newTask();
  s.A(put(id, { do_unit: 'day', do_date: TODAY }));
  assert.deepEqual(s.B({ kind: 'record.put', id, base: 1, day: TODAY, percent: 0, add: 40 }), ['applied']);
  const read = s.rows().dayRecords.find(r => r.task_id === id)!.seq;
  const start = { kind: 'record.put', id, base: read, day: TODAY, percent: 0, started: { from: null, to: new Date(NOON + 2000).toISOString() } };
  assert.deepEqual(s.A(start, { kind: 'task.delete', id, base: read, deleteBatch: newCmdId() }), ['applied', 'applied']);
  assert.equal(s.status(id).row, 'trash');
});

// As codex-closure-r4/scope.cjs: one author publishes; `owner` imports with no 기준 날 yet; A opens the choice; B writes.
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}) => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
function flowScenario() {
  const author = 'owner-author', owner = 'owner-taker', clock = { now: NOON };
  const db = new TuMemoryBackend([author, owner], () => clock.now);
  const raw = (who: string, device: string, ops: object[]) => {
    const r = db.handle(who, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
      commands: [{ cmdId: newCmdId(), ops: ops.map(o => ({ at: clock.now, opId: newOpId(), ...o })) as TuOp[] }] } });
    assert.ok(r.ok, JSON.stringify(r));
    return (r.value as { results: { result: string }[] }).results.map(x => x.result);
  };
  const call = (who: string, body: object) => memoryFlow(db, who, { requestId: randomUUID(), epoch: 1, ...body }, clock.now);
  const rows = (): TuRows => { const r = db.handle(owner, { kind: 'pull', cursor: 0, max: 5000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const folderId = 'folder-' + randomUUID();
  raw(author, 'device-author', [{ kind: 'folder.put', id: folderId, row: { title: '원본', sort_key: 'V' } }]);
  const steps = [step('first', '원래 단계', { subchecks: [{ id: 'sub-one', title: '하위 할 일' }, { id: 'sub-two', title: '빈 하위' }] }), step('other', '다른 단계')];
  const draft = call(author, { kind: 'draft.create', folderId, draft: { title: '메모 확인', summary: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', authorLabel: '', steps } });
  call(author, { kind: 'flow.publish', flowId: draft.flowId, base: draft.flows[0].seq, confirmed: true });
  const item = call(owner, { kind: 'import.create', flowId: draft.flowId, versionId: draft.versionId, folderName: '가져온 폴더', today: TODAY,
    choice: { anchor: null, selected: steps.map(x => x.id), past: {} } }).imports[0];
  const status = (tid: string) => { const t = rows().tasks.find(x => x.id === tid); return t ? (t.deleted_at ? 'trash' : 'live') : 'gone'; };
  const purge = (days: number) => { clock.now = NOON + days * DAY; return raw(owner, 'device-a', [{ kind: 'trash.purge', id: 'account' }])[0]; };
  return { db, owner, clock, raw, rows, item, status, purge };
}

test('flow-mark: 빼기 leaves a task of the step another device wrote a memo on (or made, with one) after the 기준 날 choice opened; the rest goes; 31 days on too', () => {
  for (const mode of ['fresh-child', 'existing-memo'] as const) for (const planRead of [true, false]) {
    const s = flowScenario(), label = mode + (planRead ? '' : ' (plan without the marks)');
    const root = s.rows().tasks.find(t => t.title === '원래 단계')!, one = s.rows().tasks.find(t => t.title === '하위 할 일')!;
    const two = s.rows().tasks.find(t => t.title === '빈 하위')!;
    // A opens the 기준 날 choice: the request carries the import row's seq it read.
    const request = { kind: 'import.anchor', importId: s.item.id, base: s.db.flowSnapshot(s.owner).imports.find(i => i.id === s.item.id)!.seq,
      anchor: '2026-12-07', today: TODAY, past: { first: { action: 'omit' } } };
    const memo = '둘째 기기가 현장에서 적은 메모', fresh = newTask();
    const op = mode === 'fresh-child' ? put(fresh, { title: '현장 확인', parent_id: root.id, memo })
      : { kind: 'task.set', id: one.id, group: 'memo', base: one.seq, value: { memo } };
    assert.deepEqual(s.raw(s.owner, 'device-b', [op]), ['applied']);
    const written = mode === 'fresh-child' ? fresh : one.id;
    if (planRead) memoryFlow(s.db, s.owner, { requestId: randomUUID(), epoch: 1, ...request }, s.clock.now);
    else {
      // A plan that read no field marks (as a snapshot without them) sends the whole tree to the trash; the write keeps it.
      const snap = s.db.flowSnapshot(s.owner);
      snap.tasks = snap.tasks.map(t => ({ ...t, groups: {} }));
      const p = planFlow(snap, { ...request, requestId: randomUUID(), epoch: 1 } as never, null, s.clock.now);
      assert.ok(p.rows.tasks.some(t => t.id === written && t.deleted_at), 'this plan trashes it');
      s.db.commitFlow(s.owner, p, randomUUID(), 'c'.repeat(64), 'import.anchor');
    }
    const empty = mode === 'fresh-child' ? [one.id, two.id] : [two.id];
    assert.deepEqual([s.status(root.id), s.status(written), ...empty.map(s.status)], ['live', 'live', ...empty.map(() => 'trash')], label);
    assert.equal(s.purge(30), 'noop', label);
    assert.equal(s.purge(31), 'applied', label);
    assert.deepEqual([s.status(root.id), s.status(written), s.rows().tasks.find(t => t.id === written)?.memo], ['live', 'live', memo], label);
    assert.deepEqual(empty.map(s.status), empty.map(() => 'gone'), label);
  }
});

test('flow-mark: 빼기 with nothing written after the choice opened goes as before', () => {
  const s = flowScenario();
  const root = s.rows().tasks.find(t => t.title === '원래 단계')!;
  memoryFlow(s.db, s.owner, { requestId: randomUUID(), epoch: 1, kind: 'import.anchor', importId: s.item.id,
    base: s.db.flowSnapshot(s.owner).imports.find(i => i.id === s.item.id)!.seq, anchor: '2026-12-07', today: TODAY, past: { first: { action: 'omit' } } }, s.clock.now);
  assert.deepEqual(s.rows().tasks.filter(t => t.id === root.id || t.parent_id === root.id).map(t => !!t.deleted_at), [true, true, true]);
});

test('upgrade: 휴지통 비우기 brings back what an older server trashed past another device\'s records the delete had not read; the rest goes', () => {
  for (const mode of ['undo', 'folder', 'task'] as const) {
    const s = account();
    const folder = 'folder-' + randomUUID(), parent = newTask(), x = newTask(), y = newTask(), deleteBatch = newCmdId();
    let read: number, deleted: string[], doomed: string[];
    if (mode === 'undo') {
      assert.deepEqual(s.A(put(parent, {})), ['applied']);
      s.A({ kind: 'task.set', id: parent, base: 1, group: 'title', value: { title: '첫 기기' } });
      const c = s.send('device-b', [{ kind: 'task.set', id: parent, base: 1, group: 'title', value: { title: '둘째 기기' } }])[0];
      assert.equal(c.result, 'conflict');
      const resolve = { opId: newOpId(), kind: 'conflict.resolve', id: c.conflictId!, choose: 'both', copyId: x };
      assert.deepEqual(s.A(resolve), ['applied']);
      read = s.internals().ops.get(resolve.opId)!.resolutionEffect!.seq;
      s.records(x);
      // As next14d's tu_reopen_stage2 did (the copy's row unchanged since the resolve): the copy to the trash in the reopen's
      // batch, the resolve marked undone by it.
      const a = s.internals(), reopen = newOpId(), stamp = new Date(NOON).toISOString();
      a.tasks.set(x, { ...a.tasks.get(x)!, deleted_at: stamp, delete_batch: reopen, seq: ++a.seq });
      a.ops.set(resolve.opId, { ...a.ops.get(resolve.opId)!, undone: true, undoneBy: reopen });
      deleted = [x]; doomed = [];
    } else {
      assert.deepEqual(s.A({ kind: 'folder.put', id: folder, row: { title: '폴더', sort_key: 'V' } }, put(parent, { folder_id: folder }), put(x, { parent_id: parent }),
        put(y, { parent_id: parent })), ['applied', 'applied', 'applied', 'applied']);
      read = s.internals().seq;
      s.records(x);
      // As next14d's delete did (it read the fields only): the folder's tasks (or the task's tree) in the delete's batch, with
      // its receipt.
      const a = s.internals(), stamp = new Date(NOON).toISOString(), opId = newOpId();
      const sent = mode === 'folder' ? { at: NOON, base: read, deleteBatch, id: folder, kind: 'folder.delete', opId, withTasks: true }
        : { at: NOON, base: read, deleteBatch, id: parent, kind: 'task.delete', opId };
      for (const id of [parent, x, y]) a.tasks.set(id, { ...a.tasks.get(id)!, deleted_at: stamp, delete_batch: deleteBatch, seq: ++a.seq });
      if (mode === 'folder') a.folders.set(folder, { ...a.folders.get(folder)!, deleted_at: stamp, delete_batch: deleteBatch, seq: ++a.seq });
      a.ops.set(opId, { payload: JSON.stringify(sent), seq: a.seq, device: 'device-a', entity: sent.id, answer: { opId, result: 'applied' },
        batchId: 'batch-old', cmdId: 'cmd-old', epoch: 1, serverAt: stamp } as Receipt);
      deleted = [parent, x]; doomed = [y];
    }
    assert.deepEqual(s.status(x), { row: 'trash', notes: 1, blocks: 1 }, mode);
    assert.equal(s.purge(30), 'noop', mode);
    assert.equal(s.purge(31), 'applied', mode);
    assert.deepEqual(s.status(x), { row: 'live', notes: 1, blocks: 1 }, mode);
    assert.deepEqual(deleted.map(id => s.status(id).row), deleted.map(() => 'live'), mode + ': the tree down to the records');
    assert.deepEqual(doomed.map(id => s.status(id).row), doomed.map(() => 'gone'), mode + ': a task with nothing unseen goes');
    if (mode !== 'undo') assert.equal(s.task(parent)!.folder_id, mode === 'folder' ? null : folder, 'out of a folder in the trash, else in it');
    assert.equal(s.purge(31), 'noop', mode);
  }
});

test('upgrade: a trashed task whose delete had read everything goes as before', () => {
  const s = account(), parent = newTask(), x = newTask();
  s.A(put(parent, {}), put(x, { parent_id: parent }));
  s.records(x);
  const read = s.internals().seq;
  assert.deepEqual(s.A({ kind: 'task.delete', id: parent, base: read, deleteBatch: newCmdId() }), ['applied']);
  assert.equal(s.purge(31), 'applied');
  assert.deepEqual([s.status(parent).row, s.status(x)], ['gone', { row: 'gone', notes: 0, blocks: 0 }]);
});
