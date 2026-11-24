// 정리 v1 (11/24): folder merging, 다른 폴더로 · 다른 할 일 아래로 · 위로 빼기, and their undo, on the local store and server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newRepeatId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { isTuApplyResult, isTuPullResult, type TuOpenValue, type TuRequest } from '../model/wire';
import { compareOrder } from '../model/sort-key';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import {
  MERGE_BLOCK_TEXT, canNestUnder, liftOps, mergeBlock, mergeCounts, mergeFoldersOps, mergeGroup, moveToFolderOps, nestSummary, nestUnderOps,
  organizeBar, organizeStep, organizeUndoOps, type OrganizeData, type OrganizeStep,
} from './organize';

const owner = 'organize-synthetic', day = '2026-11-24', now = Date.parse(day + 'T03:00:00Z');
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
const head = (id: string) => ({ id, at: now, opId: newOpId() });
const none = new Set<string>();
function fixture() {
  const database = memoryDatabase({ durable: true }), data = new Map<string, string>(), server = new TuMemoryBackend([owner], () => now);
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const start = () => createTuStore({ owner, open, storage, database, autoSync: false, now: () => now, online: () => true, transport: async r => server.handle(owner, r) });
  /** Another device of the same account, straight to the server. */
  function send(ops: TuOp[], device = newDeviceId()) {
    const req: TuRequest = { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device, commands: [{ cmdId: newCmdId(), ops }] } };
    const result = server.handle(owner, req);
    assert.ok(isTuApplyResult(result) && result.ok);
    return result.value;
  }
  function rows() {
    const result = server.handle(owner, { kind: 'pull', cursor: 0, max: 5000 });
    assert.ok(isTuPullResult(result) && result.ok);
    return result.value.rows;
  }
  return { start, send, rows };
}
type Store = Awaited<ReturnType<ReturnType<typeof fixture>['start']>>;
async function folder(s: Store, title: string, key: string) { const id = newFolderId(); await s.putFolder(id, title, key); await s.flush(); return id; }
async function task(s: Store, title: string, key: string, extra: Record<string, unknown> = {}) {
  const id = newTaskId();
  await s.putTask(id, { title, do_unit: 'day', do_date: day, sort_key: key, ...extra }); await s.flush(); return id;
}
async function commit(s: Store, ops: TuOp[]) { await s.commitOps(ops); await s.flush(); assert.deepEqual(s.getHeld().map(h => h.reason), []); return ops[0].opId; }
/** A 정리 change and its own undo (the mode's list), as the screen does: the server's latest is read first. */
async function step(s: Store, ops: TuOp[]) { const st = organizeStep(s, ops, 'x'); await commit(s, ops); return st; }
async function undoStep(s: Store, st: OrganizeStep) { await s.flush(); await commit(s, organizeUndoOps(s, st, s.deviceId, day)); }

test('폴더 합치기: the tasks (끝낸 일 included) move, the folder goes to the trash, the kept name is set; one undo brings it back as it was', async () => {
  const f = fixture(), s = await f.start();
  try {
    const work = await folder(s, '회사', 'K'), side = await folder(s, '회사 일', 'L');
    const a = await task(s, '주간 보고 정리', 'K', { folder_id: work });
    const b = await task(s, '자료 올리기', 'K', { folder_id: side }), c = await task(s, '출장비 정산', 'L', { folder_id: side });
    const kid = await task(s, '영수증', 'K', { parent_id: b });
    await commit(s, [{ ...head(c), kind: 'task.set', group: 'done', base: s.getTask(c)!.seq, value: { status: 'done', percent: 100, done_on: day } }]);
    assert.deepEqual(mergeCounts(s, [side]), { tasks: 2, done: 1 });
    // The kept name may be the name of the folder that goes: it is set after that folder went.
    const first = await step(s, mergeFoldersOps(s, [side], work, '회사 일'));
    assert.deepEqual([b, c, a].map(id => s.getTask(id)!.folder_id), [work, work, work]);
    assert.equal(s.getTask(kid)!.parent_id, b, 'a sub-task stays with its task');
    assert.ok(s.getFolders().find(x => x.id === side)!.deleted_at, 'the merged folder is in the trash');
    assert.equal(s.getFolders().find(x => x.id === work)!.title, '회사 일');
    assert.ok(f.rows().folders.find(x => x.id === side)!.deleted_at && f.rows().folders.find(x => x.id === work)!.title === '회사 일', 'the server agrees');
    // One undo: the same folder id again, its tasks back in it, the old name.
    await undoStep(s, first);
    assert.equal(s.getFolders().find(x => x.id === side)!.deleted_at, null);
    assert.deepEqual([b, c, a].map(id => s.getTask(id)!.folder_id), [side, side, work]);
    assert.equal(s.getFolders().find(x => x.id === work)!.title, '회사');
    const back = f.rows();
    assert.deepEqual([b, c].map(id => back.tasks.find(t => t.id === id)!.folder_id), [side, side]);
    assert.equal(back.folders.find(x => x.id === side)!.deleted_at, null);
  } finally { s.close(); }
});

test('two devices: a task another device writes meanwhile stays where it went when the merge is undone', async () => {
  const f = fixture(), s = await f.start();
  try {
    const work = await folder(s, '회사', 'K'), side = await folder(s, '회사 일', 'L');
    const b = await task(s, '자료 올리기', 'K', { folder_id: side });
    const first = await step(s, mergeFoldersOps(s, [side], work, '회사'));
    // Device B (in sync) writes into the folder that stayed, and moves A's moved task's title.
    const other = newTaskId(), peer = newDeviceId();
    f.send([{ ...head(other), kind: 'task.put', row: { title: 'B가 쓴 할 일', do_unit: 'day', do_date: day, sort_key: 'M', folder_id: work } }], peer);
    await undoStep(s, first);
    const rows = f.rows();
    const bs = rows.tasks.find(t => t.id === other)!;
    assert.equal(bs.deleted_at, null, "B's task is kept");
    assert.equal(bs.folder_id, work, "B's task stays in the folder B wrote it in");
    assert.equal(rows.tasks.find(t => t.id === b)!.folder_id, side, "A's own move is taken back");
    // Device B changed A's moved task's folder meanwhile: undo leaves B's newer choice.
    const second = await step(s, mergeFoldersOps(s, [side], work, '회사'));
    const home = await folder(s, '집', 'M');
    const now2 = f.rows().tasks.find(t => t.id === b)!;
    f.send([{ ...head(b), kind: 'task.set', group: 'folder', base: now2.seq, value: { folder_id: home } }], peer);
    await undoStep(s, second);
    assert.equal(f.rows().tasks.find(t => t.id === b)!.folder_id, home, "B's later folder change is not taken back");
  } finally { s.close(); }
});

test('what cannot merge: imported Flow and published folders; a folder with repeats or sub-folders cannot be the one that goes', async () => {
  const f = fixture(), s = await f.start();
  try {
    const work = await folder(s, '회사', 'K'), side = await folder(s, '회사 일', 'L'), home = await folder(s, '집', 'M');
    await commit(s, [{ ...head(newRepeatId()), kind: 'repeat.put', row: { title: '주간 회의', folder_id: side, rule: { freq: 'weekly', weekdays: [1] }, start_date: day, ends: { kind: 'none' } } }]);
    assert.equal(mergeBlock(s, side, none, 'source'), 'repeats');
    assert.equal(mergeBlock(s, side, none, 'target'), null, 'it may stay and take the others');
    assert.equal(MERGE_BLOCK_TEXT.repeats, '반복이 있는 폴더는 아직 합칠 수 없어요.');
    assert.equal(mergeBlock(s, work, new Set([work]), 'target'), 'published');
    assert.throws(() => mergeFoldersOps(s, [side], work, '회사'), /반복이 있는 폴더는 아직 합칠 수 없어요/);
    // Several chosen: the one with a repeat stays; two with repeats cannot be merged.
    assert.deepEqual(mergeGroup(s, [work, side], none), { target: side, sources: [work] });
    await commit(s, [{ ...head(newRepeatId()), kind: 'repeat.put', row: { title: '청소', folder_id: home, rule: { freq: 'daily' }, start_date: day, ends: { kind: 'none' } } }]);
    assert.deepEqual(mergeGroup(s, [work, side, home], none), { block: 'repeats' });
    // The bottom bar.
    const t = await task(s, '보고서', 'K', { folder_id: work }), sub = await task(s, '표 넣기', 'K', { parent_id: t });
    assert.deepEqual(organizeBar(s, [], none), { kind: 'empty' });
    assert.deepEqual(organizeBar(s, [{ kind: 'folder', id: work }, { kind: 'task', id: t }], none), { kind: 'mixed', count: 2 });
    assert.deepEqual(organizeBar(s, [{ kind: 'folder', id: side }], none), { kind: 'folders', ids: [side], block: 'repeats' });
    assert.deepEqual(organizeBar(s, [{ kind: 'task', id: sub }], none), { kind: 'tasks', ids: [sub], sub: true });
    // Flow and sub-folders on rows the store cannot make here.
    const fake = (folders: object[]): OrganizeData => ({ ...s, getFolders: () => folders as never, getRepeats: () => [], getTasks: () => [], getTask: () => undefined, deviceId: s.deviceId });
    assert.equal(mergeBlock(fake([{ id: 'x', deleted_at: null, source: { import_id: 'i' }, parent_id: null }]), 'x', none, 'target'), 'flow');
    assert.equal(mergeBlock(fake([{ id: 'x', deleted_at: null, source: null, parent_id: null }, { id: 'y', deleted_at: null, source: null, parent_id: 'x' }]), 'x', none, 'source'), 'children');
  } finally { s.close(); }
});

test('다른 폴더로 · 다른 할 일 아래로 (with its own 하위, one level) · 위로 빼기, each one command and one undo', async () => {
  const f = fixture(), s = await f.start();
  try {
    const work = await folder(s, '회사', 'K'), home = await folder(s, '집', 'L');
    const report = await task(s, '주간 보고 정리', 'K', { folder_id: work });
    const upload = await task(s, '자료 올리기', 'L', { folder_id: work, do_date: '2026-11-25' });
    const k1 = await task(s, '표', 'K', { parent_id: upload }), k2 = await task(s, '그림', 'L', { parent_id: upload });
    const milk = await task(s, '우유 사기', 'K', { folder_id: home });
    // 다른 폴더로: a task keeps its date; a chosen 하위 할 일 comes out on its task's date.
    const move = await step(s, moveToFolderOps(s, [milk, k2], work, day));
    assert.deepEqual([s.getTask(milk)!.folder_id, s.getTask(milk)!.do_date], [work, day]);
    assert.deepEqual([s.getTask(k2)!.parent_id, s.getTask(k2)!.folder_id, s.getTask(k2)!.do_date], [null, work, '2026-11-25']);
    await undoStep(s, move);
    assert.deepEqual([s.getTask(milk)!.folder_id, s.getTask(k2)!.parent_id], [home, upload]);
    // 다른 할 일 아래로: 자료 올리기 and its two 하위 go one level under 주간 보고 정리, no date, no folder.
    assert.equal(canNestUnder(s, [upload], upload), false);
    assert.equal(canNestUnder(s, [upload], k1), false, 'a sub-task is not a place (one level)');
    assert.deepEqual(nestSummary(s, [upload], report), { target: '주간 보고 정리', dated: ['2026-11-25'], when: day, folder: '회사', kids: 2 });
    const order = s.getTasks().filter(t => t.parent_id === upload && !t.deleted_at).sort(compareOrder).map(t => t.title);
    const nest = await step(s, nestUnderOps(s, [upload], report, day));
    const under = s.getTasks().filter(t => t.parent_id === report && !t.deleted_at).sort(compareOrder).map(t => t.title);
    assert.deepEqual(under, ['자료 올리기', ...order]);
    assert.deepEqual([s.getTask(upload)!.folder_id, s.getTask(upload)!.do_unit, s.getTask(upload)!.do_date], [null, 'none', null]);
    assert.ok(f.rows().tasks.filter(t => t.parent_id === report).length === 3, 'the server agrees');
    // 위로 빼기: back next to its task, on its date and in its folder.
    const lift = await step(s, liftOps(s, k1, day));
    assert.deepEqual([s.getTask(k1)!.parent_id, s.getTask(k1)!.folder_id, s.getTask(k1)!.do_date], [null, work, day]);
    // Two steps back, the latest first (정리 mode keeps its own list).
    await undoStep(s, lift);
    assert.equal(s.getTask(k1)!.parent_id, report);
    await undoStep(s, nest);
    assert.deepEqual([s.getTask(upload)!.parent_id, s.getTask(upload)!.folder_id, s.getTask(upload)!.do_date, s.getTask(k1)!.parent_id], [null, work, '2026-11-25', upload]);
  } finally { s.close(); }
});
