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
  MERGE_BLOCK_TEXT, ORGANIZE_UNDO_KEPT_OTHER, canNestUnder, liftOps, mergeBlock, mergeCounts, mergeFoldersOps, mergeGroup, moveToFolderOps, nestSummary, nestUnderOps,
  organizeBar, organizeStep, organizeUndoOps, organizeUndoPlan, type OrganizeData, type OrganizeStep,
} from './organize';
import { continueOps } from '../compute/continue-day';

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
    // 다른 할 일 아래로: 자료 올리기 and its two 하위 go one level under 주간 보고 정리, no folder; 12/4 rule A: 자료 올리기
    // keeps its own 11/25 (its 하위 follow the new task).
    assert.equal(canNestUnder(s, [upload], upload), false);
    assert.equal(canNestUnder(s, [upload], k1), false, 'a sub-task is not a place (one level)');
    assert.deepEqual(nestSummary(s, [upload], report), { target: '주간 보고 정리', dated: [], ownKept: 1, when: day, folder: '회사', kids: 2 });
    const order = s.getTasks().filter(t => t.parent_id === upload && !t.deleted_at).sort(compareOrder).map(t => t.title);
    const nest = await step(s, nestUnderOps(s, [upload], report, day));
    const under = s.getTasks().filter(t => t.parent_id === report && !t.deleted_at).sort(compareOrder).map(t => t.title);
    assert.deepEqual(under, ['자료 올리기', ...order]);
    assert.deepEqual([s.getTask(upload)!.folder_id, s.getTask(upload)!.do_unit, s.getTask(upload)!.do_date], [null, 'day', '2026-11-25']);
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

test('A/B race (Codex int-i r2 P1-2): 위로 빼기 후 다른 기기가 날짜를 11/28로 바꾸면 동기화 후 되돌리기는 건너뛰고, 동기화 전 경합은 SQL 규칙(when 충돌 카드 · 11/28 유지 · parent 되돌리기 적용)을 따름', async () => {
  const f = fixture(), s = await f.start();
  try {
    const work = await folder(s, '회사', 'K');
    const parent = await task(s, '위 할 일', 'K', { folder_id: work, do_date: '2026-11-25' });
    const sub = await task(s, '하위 할 일', 'K', { parent_id: parent, do_unit: 'none', do_date: null });
    const beforeLiftSeq = s.getTask(sub)!.seq;
    // A pulls sub out to 2026-11-25
    const lift = await step(s, liftOps(s, sub, '2026-11-25'));
    assert.equal(s.getTask(sub)!.parent_id, null);
    assert.equal(s.getTask(sub)!.folder_id, work);
    assert.equal(s.getTask(sub)!.do_date, '2026-11-25');

    // Timing 2 (in-flight race): build revert ops BEFORE pulling B's 11/28 move
    const racePlan = organizeUndoPlan(s, lift, s.deviceId, '2026-11-25');
    assert.equal(racePlan.keptOther, false);
    assert.ok(racePlan.ops.length > 0);
    for (const op of racePlan.ops) {
      if ('base' in op) assert.equal(op.base, beforeLiftSeq, 'revert ops must carry pre-step base, not current seq');
    }

    // Device B moves the lifted task to 2026-11-28 on the server
    const peer = newDeviceId();
    const serverBeforeB = f.rows().tasks.find(t => t.id === sub)!;
    f.send([{
      ...head(sub), kind: 'task.move', base: serverBeforeB.seq, today: '2026-11-25',
      to: { do_unit: 'day', do_date: '2026-11-28', do_time: null }, sort_key: serverBeforeB.sort_key,
    }], peer);
    const serverAfterB = f.rows().tasks.find(t => t.id === sub)!;
    assert.equal(serverAfterB.do_date, '2026-11-28');
    assert.ok(serverAfterB.seq > serverBeforeB.seq);

    // Send the pre-built race revert command to the server: matches SQL tu_edit_internal_v1
    // (date undo becomes a 'when' conflict card, B's 11/28 stays on the row, and the parent/folder undo applies).
    await s.commitOps(racePlan.ops);
    await s.flush();
    assert.equal(s.getHeld().length, 0);
    const subConflicts = s.getConflicts().filter(c => c.entity_id === sub);
    assert.equal(subConflicts.length, 1);
    assert.equal(subConflicts[0].grp, 'when');
    assert.deepEqual(subConflicts[0].kept, { do_unit: 'day', do_date: '2026-11-28', do_time: null });
    assert.deepEqual(subConflicts[0].other.map(o => o.v), [{ do_unit: 'none', do_date: null, do_time: null }]);
    const afterRace = f.rows().tasks.find(t => t.id === sub)!;
    assert.deepEqual([afterRace.parent_id, afterRace.folder_id, afterRace.do_date], [parent, null, '2026-11-28']);

    // Timing 1 (synced before undo, as OrganizeMode does after flush): plan produces no ops and flags keptOther
    const syncedPlan = organizeUndoPlan(s, lift, s.deviceId, '2026-11-25');
    assert.deepEqual(syncedPlan, { ops: [], keptOther: true });
    assert.equal(ORGANIZE_UNDO_KEPT_OTHER, '다른 기기에서 바뀌어서 되돌리지 않았어요');
  } finally { s.close(); }
});

test('A/B race across all organize undo paths: 다른 할 일 아래로 · 다른 폴더로 · 폴더 합치기 · 다른 날 이어 하기', async () => {
  const f = fixture(), s = await f.start();
  try {
    const work = await folder(s, '회사', 'K'), home = await folder(s, '집', 'L'), extra = await folder(s, '기타', 'M');
    const peer = newDeviceId();

    // 1. 다른 할 일 아래로 (nestUnderOps): A nests t1 under target, then B lifts t1 out to 11/28
    // SQL result: when undo makes a 'when' conflict card (B's 11/28 stays), parent/folder undos are kept-other.
    const target = await task(s, '위 할 일', 'K', { folder_id: work, do_date: '2026-11-25' });
    const t1 = await task(s, '넣을 일', 'L', { folder_id: work, do_date: '2026-11-25' });
    const nest = await step(s, nestUnderOps(s, [t1], target, '2026-11-25'));
    const nestRace = organizeUndoPlan(s, nest, s.deviceId, '2026-11-25');
    const cur1 = f.rows().tasks.find(t => t.id === t1)!;
    f.send([
      { ...head(t1), kind: 'task.set', group: 'parent', base: cur1.seq, value: { parent_id: null, sort_key: 'Z' } },
      { ...head(t1), kind: 'task.set', group: 'folder', base: cur1.seq, value: { folder_id: home } },
      { ...head(t1), kind: 'task.move', base: cur1.seq, today: '2026-11-25', to: { do_unit: 'day', do_date: '2026-11-28', do_time: null }, sort_key: 'Z' },
    ], peer);
    await s.commitOps(nestRace.ops);
    await s.flush();
    const t1Conflicts = s.getConflicts().filter(c => c.entity_id === t1);
    assert.equal(t1Conflicts.length, 1);
    assert.equal(t1Conflicts[0].grp, 'when');
    assert.deepEqual(t1Conflicts[0].kept, { do_unit: 'day', do_date: '2026-11-28', do_time: null });
    const afterT1 = f.rows().tasks.find(t => t.id === t1)!;
    assert.deepEqual([afterT1.parent_id, afterT1.folder_id, afterT1.do_date], [null, home, '2026-11-28']);
    assert.deepEqual(organizeUndoPlan(s, nest, s.deviceId, '2026-11-25'), { ops: [], keptOther: true });

    // 2. 다른 폴더로 (moveToFolderOps on subtask): A moves subtask to home, then B moves its date to 11/28
    // SQL result: when undo makes a 'when' conflict card (B's 11/28 stays), parent/folder undo applies; synced plan skips.
    const sub2 = await task(s, '하위 이동', 'K', { parent_id: target, do_unit: 'none', do_date: null });
    const moveSub = await step(s, moveToFolderOps(s, [sub2], home, '2026-11-25'));
    const moveSubRace = organizeUndoPlan(s, moveSub, s.deviceId, '2026-11-25');
    const cur2 = f.rows().tasks.find(t => t.id === sub2)!;
    f.send([{
      ...head(sub2), kind: 'task.move', base: cur2.seq, today: '2026-11-25',
      to: { do_unit: 'day', do_date: '2026-11-28', do_time: null }, sort_key: cur2.sort_key,
    }], peer);
    await s.commitOps(moveSubRace.ops);
    await s.flush();
    const sub2Conflicts = s.getConflicts().filter(c => c.entity_id === sub2);
    assert.equal(sub2Conflicts.length, 1);
    assert.equal(sub2Conflicts[0].grp, 'when');
    assert.deepEqual(sub2Conflicts[0].kept, { do_unit: 'day', do_date: '2026-11-28', do_time: null });
    const afterSub2 = f.rows().tasks.find(t => t.id === sub2)!;
    assert.deepEqual([afterSub2.parent_id, afterSub2.folder_id, afterSub2.do_date], [target, null, '2026-11-28']);
    assert.deepEqual(organizeUndoPlan(s, moveSub, s.deviceId, '2026-11-25'), { ops: [], keptOther: true });

    // 3. 다른 폴더로 (top-level): A moves t3 work -> home, B moves t3 home -> extra -> undo keeps extra (both race and synced)
    const t3 = await task(s, '폴더 이동', 'M', { folder_id: work, do_date: '2026-11-25' });
    const moveTop = await step(s, moveToFolderOps(s, [t3], home, '2026-11-25'));
    const moveTopRace = organizeUndoPlan(s, moveTop, s.deviceId, '2026-11-25');
    const cur3 = f.rows().tasks.find(t => t.id === t3)!;
    f.send([{ ...head(t3), kind: 'task.set', group: 'folder', base: cur3.seq, value: { folder_id: extra } }], peer);
    await s.commitOps(moveTopRace.ops);
    await s.flush();
    assert.equal(s.getConflicts().filter(c => c.entity_id === t3).length, 0);
    assert.equal(s.getTask(t3)!.folder_id, extra);
    assert.deepEqual(organizeUndoPlan(s, moveTop, s.deviceId, '2026-11-25'), { ops: [], keptOther: true });

    // 4. 폴더 합치기 (mergeFoldersOps): A merges side -> work with rename '회사 일', B renames work -> '새 회사' and moves task -> undo keeps B's changes
    const side = await folder(s, '회사 일', 'N');
    const t4 = await task(s, '합칠 일', 'K', { folder_id: side, do_date: '2026-11-25' });
    const merge = await step(s, mergeFoldersOps(s, [side], work, '회사 일'));
    const mergeRace = organizeUndoPlan(s, merge, s.deviceId, '2026-11-25');
    const curWork = f.rows().folders.find(x => x.id === work)!;
    const cur4 = f.rows().tasks.find(t => t.id === t4)!;
    f.send([
      { ...head(work), kind: 'folder.set', base: curWork.seq, value: { title: '새 회사' } },
      { ...head(t4), kind: 'task.set', group: 'folder', base: cur4.seq, value: { folder_id: extra } },
    ], peer);
    await s.commitOps(mergeRace.ops);
    await s.flush();
    assert.equal(s.getFolders().find(x => x.id === work)!.title, '새 회사');
    assert.equal(s.getTask(t4)!.folder_id, extra);

    // 5. 다른 날 이어 하기 (continueOps + store.undo): A continues t5 11/25 -> 11/26, B moves t5 to 11/28
    // SQL result on in-flight race: 'when' conflict card, B's 11/28 stays on the row, dayRecord keeps moved_to.
    const t5 = await task(s, '이어 할 일', 'P', { folder_id: work, do_date: '2026-11-25' });
    await commit(s, [{ ...head(t5), kind: 'record.put', base: s.getTask(t5)!.seq, day: '2026-11-25', percent: 40 }]);
    const contOps = continueOps(s.getTask(t5)!, { do_unit: 'day', do_date: '2026-11-26', do_time: null }, '2026-11-25', 40, now);
    const firstOpId = await commit(s, contOps);
    assert.equal(s.getTask(t5)!.do_date, '2026-11-26');
    const cur5 = f.rows().tasks.find(t => t.id === t5)!;
    f.send([{
      ...head(t5), kind: 'task.move', base: cur5.seq, today: '2026-11-25',
      to: { do_unit: 'day', do_date: '2026-11-28', do_time: null }, sort_key: cur5.sort_key,
    }], peer);
    assert.equal(s.canUndoCommand({ firstOpId }), true);
    await s.undo({ firstOpId });
    await s.flush();
    const t5Conflicts = s.getConflicts().filter(c => c.entity_id === t5);
    assert.equal(t5Conflicts.length, 1);
    assert.equal(t5Conflicts[0].grp, 'when');
    assert.deepEqual(t5Conflicts[0].kept, { do_unit: 'day', do_date: '2026-11-28', do_time: null });
    assert.equal(f.rows().tasks.find(t => t.id === t5)!.do_date, '2026-11-28');
    assert.equal(f.rows().dayRecords.find(r => r.task_id === t5 && r.day === '2026-11-25')?.moved_to, '2026-11-26');
  } finally { s.close(); }
});
