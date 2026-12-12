// 반복 지울지 멈출지 r5 (12/8, Codex r4 closure): two rules close the record losses older than this work.
// A. One who deletes deletes only the records they saw: every delete a user sends (할 일 지우기, 폴더의 '할 일도 같이
//    지우기', 충돌 사본 되돌리기) is kept whole (kept-other) when, anywhere it reaches (its tasks and every task under them now,
//    at any depth, through a task already in the trash too), a record came after the read it was sent from, from another
//    device: a record note, time block, day record or task (a sub-task made or changed). One judgment: unseenRecord.
// B. 휴지통 비우기 never takes a live task: one under a task it takes comes off it (into the folder it was in) and stays;
//    a new task put under a task in the trash goes in at the top of that folder; a move under one is refused.
// Codex's repros (codex-closure-r4/paths.txt reopen · folder-vs-task · late-child) as tests; synthetic rows only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { newBatchId, newCmdId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuRows, TuTask } from '../model/types';
import { TuMemoryBackend } from './memory-backend';

const TODAY = '2026-12-08', NOON = Date.parse('2026-12-08T12:00:00+09:00'), DAY = 86400000;
type Internals = { accounts: Map<string, { tasks: Map<string, TuTask>; seq: number }> };
type Answer = { result: string; reason?: string; conflictId?: string };

function account() {
  const owner = 'owner-r5', clock = { now: NOON };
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
  return { send, A, B, rows, task, status, records, purge, internals };
}
const newTask = () => 'task-' + randomUUID();
const put = (id: string, row: object) => ({ kind: 'task.put', id, row: { title: '할 일 ' + id.slice(5, 9), sort_key: 'V', do_unit: 'none', ...row } });

test('A: 충돌 사본 되돌리기 leaves the copy when another device wrote a record on it after the resolve; 31 days on it is there', () => {
  for (const withRecords of [true, false]) {
    const s = account();
    const root = newTask(), copy = newTask();
    assert.deepEqual(s.A(put(root, {})), ['applied']);
    assert.deepEqual(s.A({ kind: 'task.set', id: root, base: 1, group: 'title', value: { title: 'A가 고친 이름' } }), ['applied']);
    const conflict = s.send('device-b', [{ kind: 'task.set', id: root, base: 1, group: 'title', value: { title: 'B가 고친 이름' } }])[0];
    assert.equal(conflict.result, 'conflict');
    const resolve = { opId: newOpId(), kind: 'conflict.resolve', id: conflict.conflictId!, choose: 'both', copyId: copy };
    assert.deepEqual(s.A(resolve), ['applied']);
    if (withRecords) s.records(copy);
    const reopened = s.A({ kind: 'conflict.reopen', id: conflict.conflictId!, undoOf: resolve.opId });
    if (!withRecords) { assert.deepEqual(reopened, ['applied'], 'a copy nobody wrote on goes as before'); assert.equal(s.status(copy).row, 'trash'); continue; }
    assert.deepEqual(reopened, ['kept-other']);
    assert.deepEqual(s.status(copy), { row: 'live', notes: 1, blocks: 1 });
    s.purge(32);
    assert.deepEqual(s.status(copy), { row: 'live', notes: 1, blocks: 1 });
  }
});

test('A: 폴더의 \'할 일도 같이 지우기\' is kept whole when another device wrote a record under one of its tasks after the delete\'s read, as 할 일 지우기', () => {
  for (const mode of ['withTasks', 'detach', 'task'] as const) {
    const s = account();
    const folder = 'folder-' + randomUUID(), parent = newTask(), child = newTask();
    assert.deepEqual(s.A({ kind: 'folder.put', id: folder, row: { title: '폴더', sort_key: 'V' } }, put(parent, { folder_id: folder }), put(child, { parent_id: parent })),
      ['applied', 'applied', 'applied']);
    s.records(child);
    const answer = mode === 'task' ? s.A({ kind: 'task.delete', id: parent, base: 3, deleteBatch: newCmdId() })
      : s.A({ kind: 'folder.delete', id: folder, base: 3, withTasks: mode === 'withTasks', deleteBatch: newCmdId() });
    assert.deepEqual(answer, [mode === 'detach' ? 'applied' : 'kept-other'], mode);
    s.purge(32);
    assert.deepEqual(s.status(child), { row: 'live', notes: 1, blocks: 1 }, mode);
  }
});

test('A: a task already in the trash in between hides no record below it (할 일 지우기 and the folder\'s, as far as 휴지통 비우기 reaches)', () => {
  for (const mode of ['task', 'withTasks'] as const) {
    const s = account();
    const folder = 'folder-' + randomUUID(), root = newTask(), mid = newTask(), low = newTask();
    s.A({ kind: 'folder.put', id: folder, row: { title: '폴더', sort_key: 'V' } }, put(root, { folder_id: folder }), put(mid, { parent_id: root }), put(low, { parent_id: mid }));
    // An older server left it so: the middle one in the trash, the one under it live.
    const a = s.internals(), stamp = new Date(NOON).toISOString();
    a.tasks.set(mid, { ...a.tasks.get(mid)!, deleted_at: stamp, delete_batch: 'batch-old', seq: ++a.seq });
    const read = a.seq;
    s.records(low);
    const answer = mode === 'task' ? s.A({ kind: 'task.delete', id: root, base: s.task(root)!.seq, deleteBatch: newCmdId() })
      : s.A({ kind: 'folder.delete', id: folder, base: read, withTasks: true, deleteBatch: newCmdId() });
    assert.deepEqual(answer, ['kept-other'], mode);
    s.purge(32);
    assert.deepEqual(s.status(low), { row: 'live', notes: 1, blocks: 1 }, mode);
  }
});

test('A: one judgment for a sub-task another device made after the read (할 일 지우기, the folder\'s, 사본 되돌리기 alike)', () => {
  const s = account();
  const folder = 'folder-' + randomUUID(), root = newTask(), mid = newTask();
  s.A({ kind: 'folder.put', id: folder, row: { title: '폴더', sort_key: 'V' } }, put(root, { folder_id: folder }), put(mid, { parent_id: root }));
  const a = s.internals();
  a.tasks.set(mid, { ...a.tasks.get(mid)!, deleted_at: new Date(NOON).toISOString(), delete_batch: 'batch-old', seq: ++a.seq });
  const read = a.seq, late = newTask();
  assert.deepEqual(s.B(put(late, { parent_id: root })), ['applied']);
  const b = s.internals();
  b.tasks.set(late, { ...b.tasks.get(late)!, parent_id: mid });
  assert.deepEqual(s.A({ kind: 'folder.delete', id: folder, base: read, withTasks: true, deleteBatch: newCmdId() }), ['kept-other']);
  assert.deepEqual(s.A({ kind: 'task.delete', id: root, base: s.task(root)!.seq, deleteBatch: newCmdId() }), ['kept-other']);
});

test('B: a sub-task put after its parent went to the trash goes in at the top, in that folder; 31 days on it is there with its records', () => {
  const s = account();
  const folder = 'folder-' + randomUUID(), parent = newTask(), child = newTask();
  s.A({ kind: 'folder.put', id: folder, row: { title: '폴더', sort_key: 'V' } }, put(parent, { folder_id: folder }));
  assert.deepEqual(s.A({ kind: 'task.delete', id: parent, base: 2, deleteBatch: newCmdId() }), ['applied']);
  assert.deepEqual(s.B(put(child, { parent_id: parent })), ['applied']);
  const placed = s.task(child)!;
  assert.deepEqual([placed.parent_id, placed.folder_id, placed.deleted_at], [null, folder, null]);
  s.records(child);
  assert.equal(s.purge(30), 'noop');
  assert.equal(s.purge(32), 'applied');
  assert.deepEqual([s.status(parent).row, s.status(child)], ['gone', { row: 'live', notes: 1, blocks: 1 }]);
});

test('B: a move under a task in the trash is refused; a put under one whose folder is gone goes in at the top with no folder', () => {
  const s = account();
  const folder = 'folder-' + randomUUID(), parent = newTask(), other = newTask(), child = newTask();
  s.A({ kind: 'folder.put', id: folder, row: { title: '폴더', sort_key: 'V' } }, put(parent, { folder_id: folder }), put(other, {}));
  s.A({ kind: 'folder.delete', id: folder, base: 3, withTasks: true, deleteBatch: newCmdId() });
  assert.equal(s.status(parent).row, 'trash');
  const refused = s.send('device-b', [{ kind: 'task.set', id: other, base: s.task(other)!.seq, group: 'parent', value: { parent_id: parent, sort_key: 'V' } }])[0];
  assert.deepEqual([refused.result, refused.reason], ['rejected', 'parent-missing']);
  assert.deepEqual(s.B(put(child, { parent_id: parent })), ['applied']);
  assert.deepEqual([s.task(child)!.parent_id, s.task(child)!.folder_id], [null, null]);
});

test('B: 휴지통 비우기 never takes a live task: one an older server left under a task it takes comes off it, into the folder, with its records', () => {
  const s = account();
  const folder = 'folder-' + randomUUID(), root = newTask(), mid = newTask(), low = newTask(), late = newTask();
  s.A({ kind: 'folder.put', id: folder, row: { title: '폴더', sort_key: 'V' } }, put(root, { folder_id: folder }), put(mid, { parent_id: root }),
    put(low, { parent_id: mid }), put(late, { parent_id: root }));
  s.records(low); s.records(late);
  // As the old rules could leave it: root and mid in the trash (mid later), low and late live under them.
  const a = s.internals(), old = new Date(NOON).toISOString(), recent = new Date(NOON + 20 * DAY).toISOString();
  a.tasks.set(root, { ...a.tasks.get(root)!, deleted_at: old, delete_batch: 'batch-a', seq: ++a.seq });
  a.tasks.set(mid, { ...a.tasks.get(mid)!, deleted_at: recent, delete_batch: 'batch-b', seq: ++a.seq });
  assert.equal(s.purge(30), 'noop');
  assert.equal(s.purge(32), 'applied');
  assert.deepEqual([s.status(root).row, s.status(mid).row], ['gone', 'trash'], 'the younger deletion has its own 744 hours');
  assert.deepEqual([s.task(mid)!.parent_id, s.task(mid)!.folder_id, s.task(mid)!.deleted_at], [null, folder, recent]);
  for (const id of [low, late]) {
    assert.deepEqual(s.status(id), { row: 'live', notes: 1, blocks: 1 });
    assert.deepEqual([s.task(id)!.parent_id, s.task(id)!.folder_id], [null, folder]);
  }
  assert.equal(s.purge(32), 'noop');
  assert.equal(s.purge(51), 'noop');
  assert.equal(s.purge(52), 'applied');
  assert.equal(s.status(mid).row, 'gone');
});
