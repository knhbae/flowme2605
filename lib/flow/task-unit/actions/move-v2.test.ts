// 옮기기 v2 (11/27 결정, mockup move-v2-v1.html): long-press decisions, drop words, Shift/Ctrl picks, the [고르기] bar's
// actions on the local store and the server, the folder-on-folder sheet's 합치기, and each one's 5-second 되돌리기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newRepeatId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { isTuApplyResult, isTuPullResult, type TuOpenValue, type TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { transferTasks } from './commands';
import { LONG_PRESS_MS, canLiftLine, dragIds, pickWithModifiers, pressOutcome } from './move-v2';
import {
  DELETE_SUB, REPEAT_DRAG_NOTE, deleteChosenOps, dropLabel, folderChosenOps, folderDropChoice, folderDropMergeOps, folderMergeText, selectBar,
  selectSnackText, subChosenOps, FOLDER_ORDER_TEXT, folderReorderOps, folderZone, manualFolderOrder,
} from './move-v2-select';

const owner = 'move-v2-synthetic', day = '2026-11-27', now = Date.parse(day + 'T03:00:00Z');
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
const head = (id: string) => ({ id, at: now, opId: newOpId() });
const none = new Set<string>();
function fixture() {
  const database = memoryDatabase({ durable: true }), data = new Map<string, string>(), server = new TuMemoryBackend([owner], () => now);
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const start = () => createTuStore({ owner, open, storage, database, autoSync: false, now: () => now, online: () => true, transport: async r => server.handle(owner, r) });
  function send(ops: TuOp[], device = newDeviceId()) {
    const req: TuRequest = { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device, commands: [{ cmdId: newCmdId(), ops }] } };
    const result = server.handle(owner, req);
    assert.ok(isTuApplyResult(result) && result.ok);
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
/** What the bar does: one command, then the shared notice's 되돌리기 is store.undo({firstOpId}). */
async function commit(s: Store, ops: TuOp[]) { await s.commitOps(ops); await s.flush(); assert.deepEqual(s.getHeld().map(h => h.reason), []); return ops[0].opId; }
async function undo(s: Store, firstOpId: string) { await s.undo({ firstOpId }); await s.flush(); assert.deepEqual(s.getHeld().map(h => h.reason), []); }

test('long press: 0.45 s still lifts, 8px of movement first is a scroll; never while writing or composing Korean', () => {
  assert.equal(LONG_PRESS_MS, 450);
  assert.equal(pressOutcome(449, 0, 0), 'wait');
  assert.equal(pressOutcome(450, 3, 4), 'lift');
  assert.equal(pressOutcome(200, 0, 8), 'scroll');
  assert.equal(pressOutcome(900, 6, 6), 'scroll', 'moved first: the list scrolls, nothing lifts');
  const base = { editing: false, composing: false, blank: false, readOnly: false, modal: false };
  assert.equal(canLiftLine(base), true);
  for (const k of ['editing', 'composing', 'blank', 'readOnly', 'modal'] as const) assert.equal(canLiftLine({ ...base, [k]: true }), false, k);
});

test('drag takes every chosen line when a chosen one is dragged; Shift adds a range, Ctrl toggles one', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(dragIds('b', new Set()), ['b']);
  assert.deepEqual(dragIds('b', new Set(['b'])), ['b']);
  assert.deepEqual(dragIds('d', new Set(['d', 'b']), order), ['b', 'd'], 'list order, not choice order');
  assert.deepEqual(dragIds('a', new Set(['d', 'b']), order), ['a'], 'a line that is not chosen moves alone');
  let pick = pickWithModifiers(new Set(), null, order, 'b', { shift: false, toggle: true });
  assert.deepEqual([...pick.selected], ['b']); assert.equal(pick.anchor, 'b');
  pick = pickWithModifiers(pick.selected, pick.anchor, order, 'd', { shift: true, toggle: false });
  assert.deepEqual([...pick.selected].sort(), ['b', 'c', 'd']); assert.equal(pick.anchor, 'b', 'Shift keeps the anchor');
  pick = pickWithModifiers(pick.selected, pick.anchor, order, 'c', { shift: false, toggle: true });
  assert.deepEqual([...pick.selected].sort(), ['b', 'd']); assert.equal(pick.anchor, 'c');
  // Shift with no anchor yet (first click): just that line.
  assert.deepEqual([...pickWithModifiers(new Set(), null, order, 'e', { shift: true, toggle: false }).selected], ['e']);
});

test('drop words: 여기에 놓기 on a line, "업무로 옮기기" on a folder head, "내일로 옮기기" on a day', () => {
  const data = { getFolders: () => [{ id: 'f1', title: '업무', deleted_at: null }, { id: 'f2', title: '생활', deleted_at: null }] } as never;
  assert.equal(dropLabel({ rowId: 't1' }, data, day), '여기에 놓기');
  assert.equal(dropLabel({ folderId: 'f1' }, data, day), '업무로 옮기기');
  assert.equal(dropLabel({ folderId: 'f2' }, data, day), '생활로 옮기기');
  assert.equal(dropLabel({ folderId: null }, data, day), '폴더 없음으로 옮기기');
  assert.equal(dropLabel({ when: { do_unit: 'day', do_date: '2026-11-28' } }, data, day), '내일로 옮기기');
  assert.equal(dropLabel({ when: { do_unit: 'day', do_date: day } }, data, day), '오늘로 옮기기');
  assert.equal(dropLabel({ when: { do_unit: 'day', do_date: '2026-12-03' }, folderId: 'f1' }, data, day), '12월 3일로 옮기기');
  assert.equal(dropLabel({ when: { do_unit: 'week', do_date: '2026-11-30' } }, data, day), '여기로 옮기기');
  assert.equal(REPEAT_DRAG_NOTE, '↻ 반복은 날짜별 목록에서 옮겨요');
});

test('고르기 bar: 날짜 takes a lone 하위 할 일 too (rule A); only 하위 할 일 chosen: 날짜 · 끝냄 · 지우기; notices name one task or count several', async () => {
  const f = fixture(), s = await f.start();
  try {
    const a = await task(s, '보고서 초안', 'K'), b = await task(s, '장보기', 'L'), kid = await task(s, '영수증', 'K', { parent_id: a });
    assert.deepEqual(selectBar(s, []).enabled, { date: false, folder: false, sub: false, done: false, delete: false });
    assert.deepEqual(selectBar(s, [a, b]).enabled, { date: true, folder: true, sub: true, done: false, delete: true });
    assert.equal(selectBar(s, [a, kid]).enabled.date, true, 'the sub-task goes with its chosen task');
    const lone = selectBar(s, [b, kid]);
    assert.equal(lone.enabled.date, true); assert.equal(lone.why, null); assert.equal(lone.subsOnly, false);
    assert.equal(lone.count, 2);
    const subs = selectBar(s, [kid]);
    assert.deepEqual(subs.enabled, { date: true, folder: false, sub: false, done: true, delete: true }); assert.equal(subs.subsOnly, true);
    assert.equal(selectSnackText('done', ['영수증']), '“영수증”을 끝냈어요');
    assert.equal(selectSnackText('delete', ['장보기', '세탁소']), '2개를 지웠어요');
    assert.equal(selectSnackText('delete', ['장보기']), '“장보기”를 지웠어요');
    assert.equal(selectSnackText('folder', ['장보기', '세탁소'], '업무'), '2개를 업무로 옮겼어요');
    assert.equal(selectSnackText('folder', ['보고서'], '생활'), '“보고서”를 생활로 옮겼어요');
    assert.equal(selectSnackText('sub', ['장보기', '세탁소'], '주말 준비'), '2개를 “주말 준비” 하위 할 일로 넣었어요');
  } finally { s.close(); }
});

test('지우기 several: no question, all go to 복구함 in one command; 되돌리기 brings them all back (server too)', async () => {
  const f = fixture(), s = await f.start();
  try {
    const a = await task(s, '보고서 초안', 'K'), b = await task(s, '장보기', 'L'), c = await task(s, '세탁소 들르기', 'M');
    const ops = deleteChosenOps(s, [a, c]);
    assert.deepEqual(ops.map(o => o.kind), ['task.delete', 'task.delete']);
    assert.equal(new Set(ops.map(o => (o as { deleteBatch: string }).deleteBatch)).size, 1, 'one 복구함 batch');
    const first = await commit(s, ops);
    assert.ok(s.getTask(a)!.deleted_at && s.getTask(c)!.deleted_at); assert.equal(s.getTask(b)!.deleted_at, null);
    assert.ok(f.rows().tasks.find(t => t.id === a)!.deleted_at, 'the server has them in the trash');
    assert.equal(DELETE_SUB, '복구함에서도 되살릴 수 있어요');
    await undo(s, first);
    assert.equal(s.getTask(a)!.deleted_at, null); assert.equal(s.getTask(c)!.deleted_at, null);
    assert.deepEqual([a, c].map(id => f.rows().tasks.find(t => t.id === id)!.deleted_at), [null, null]);
    assert.deepEqual(deleteChosenOps(s, ['missing']), [], 'a task gone meanwhile is skipped');
  } finally { s.close(); }
});

test('폴더 and 하위로 from the bar: dates kept, one command each, undone by the notice', async () => {
  const f = fixture(), s = await f.start();
  try {
    const work = await folder(s, '업무', 'K');
    const a = await task(s, '보고서 초안', 'K'), b = await task(s, '장보기', 'L', { do_date: '2026-11-28' }), top = await task(s, '주말 준비', 'M');
    const moved = folderChosenOps(s, [a, b], work, day);
    const first = await commit(s, moved);
    assert.deepEqual([a, b].map(id => [s.getTask(id)!.folder_id, s.getTask(id)!.do_date]), [[work, day], [work, '2026-11-28']]);
    assert.deepEqual([a, b].map(id => f.rows().tasks.find(t => t.id === id)!.folder_id), [work, work]);
    await undo(s, first);
    assert.deepEqual([a, b].map(id => s.getTask(id)!.folder_id), [null, null]);

    assert.equal(subChosenOps(s, [a, b], a, day), null, 'not under one of the chosen');
    const nest = subChosenOps(s, [a, b], top, day)!;
    const second = await commit(s, nest);
    assert.deepEqual([a, b].map(id => s.getTask(id)!.parent_id), [top, top]);
    // 12/4 rule A: 장보기 (11/28) keeps its own day under 주말 준비; 보고서 초안 on 주말 준비's own day follows it.
    assert.equal(s.getTask(b)!.do_date, '2026-11-28', 'its own day stays');
    assert.deepEqual([s.getTask(a)!.do_unit, s.getTask(a)!.do_date], ['none', null], 'the same day as its task: it follows');
    await undo(s, second);
    assert.deepEqual([a, b].map(id => [s.getTask(id)!.parent_id, s.getTask(id)!.do_date]), [[null, day], [null, '2026-11-28']]);
  } finally { s.close(); }
});

test('a drag to another day keeps the base version: an earlier move from another device becomes a conflict to pick, not an overwrite', async () => {
  const f = fixture(), s = await f.start();
  try {
    const a = await task(s, '장보기', 'K');
    // This device drags it to the 29th; meanwhile device B (PC) moved it to the 28th, straight to the server.
    const ops = transferTasks(s, [a], { when: { do_unit: 'day', do_date: '2026-11-29' } }, 'move', day);
    assert.deepEqual(ops.map(o => o.kind), ['task.move']);
    assert.equal((ops[0] as { base: number }).base, s.getTask(a)!.seq, 'the command carries the version it was made from');
    const seq = f.rows().tasks.find(t => t.id === a)!.seq;
    f.send([{ ...head(a), kind: 'task.move', base: seq, today: day, to: { do_unit: 'day', do_date: '2026-11-28', do_time: null }, sort_key: 'K' }]);
    await s.commitOps(ops); await s.flush();
    // The existing guard (mockup ④ '다른 기기에서 먼저 바꿨어요'): both dates are kept as a conflict the user picks.
    const open = s.getConflicts().filter(c => c.entity_id === a && !c.resolved_at);
    assert.equal(open.length, 1);
    assert.equal(open[0].grp, 'when');
  } finally { s.close(); }
});

test('folder on folder (step 1, 합치기 only): 합치기 moves the tasks, sends the folder to 복구함, 되돌리기 restores', async () => {
  const f = fixture(), s = await f.start();
  try {
    const work = await folder(s, '업무', 'K'), study = await folder(s, '공부', 'L'), health = await folder(s, '건강', 'M');
    const a = await task(s, '영어 단어', 'K', { folder_id: study }), b = await task(s, '보고서', 'L', { folder_id: work });
    assert.equal(folderDropChoice(s, work, work, none), null, 'not on itself');
    const choice = folderDropChoice(s, study, work, none)!;
    assert.deepEqual(choice.merge, { ok: true, why: null });
    assert.deepEqual(choice.names, ['업무', '공부'], 'the folder dropped on comes first (its name stays by default)');
    // A folder with a repeat cannot be the one that goes; a published folder takes no part.
    await commit(s, [{ ...head(newRepeatId()), kind: 'repeat.put', row: { title: '스트레칭', folder_id: health, rule: { freq: 'weekly', weekdays: [1] }, start_date: day, ends: { kind: 'none' } } } as TuOp]);
    assert.deepEqual(folderDropChoice(s, health, work, none)!.merge, { ok: false, why: '반복이 있는 폴더는 아직 합칠 수 없어요.' });
    assert.equal(folderDropChoice(s, study, work, new Set([work]))!.merge.ok, false);

    const first = await commit(s, folderDropMergeOps(s, study, work, '업무', none));
    assert.equal(s.getTask(a)!.folder_id, work);
    assert.ok(s.getFolders().find(x => x.id === study)!.deleted_at, '공부 is in 복구함');
    assert.equal(folderMergeText('공부', '업무'), '“공부”를 업무로 합쳤어요');
    assert.equal(f.rows().tasks.find(t => t.id === a)!.folder_id, work);
    await undo(s, first);
    assert.equal(s.getFolders().find(x => x.id === study)!.deleted_at, null);
    assert.deepEqual([a, b].map(id => s.getTask(id)!.folder_id), [study, work]);
    assert.equal(f.rows().tasks.find(t => t.id === a)!.folder_id, study);

    // Keeping the other name: the folder that stays takes it after the dropped one went.
    const second = await commit(s, folderDropMergeOps(s, study, work, '공부', none));
    assert.equal(s.getFolders().find(x => x.id === work)!.title, '공부');
    await undo(s, second);
    assert.equal(s.getFolders().find(x => x.id === work)!.title, '업무');
  } finally { s.close(); }
});

test('folder order is the user\'s (11/30): 📌 on top as they come, the rest by sort_key; card edges are order lines', () => {
  const card = (id: string, sort_key: string, pinned = false) => ({ pinned, folder: { id, sort_key } });
  const order = manualFolderOrder([card('p2', 'Z', true), card('c', 'C'), card('p1', 'A', true), card('a', 'A'), card('b', 'B')]);
  assert.deepEqual(order.map(c => c.folder.id), ['p2', 'p1', 'a', 'b', 'c'], 'pinned keep the automatic order they came in');
  assert.equal(folderZone(5, 60), 'before');
  assert.equal(folderZone(14.9, 60), 'before');
  assert.equal(folderZone(30, 60), 'inside');
  assert.equal(folderZone(46, 60), 'after');
  assert.equal(folderZone(10, 0), 'inside');
});

test('순서 바꾸기: one existing folder.set of sort_key with its base; the list order follows; 되돌리기 puts it back', async () => {
  const f = fixture(), s = await f.start();
  try {
    const a = await folder(s, '업무', 'K'), b = await folder(s, '생활', 'L'), c = await folder(s, '건강', 'M');
    const names = () => s.getFolders().filter(x => !x.deleted_at).sort((x, y) => (x.sort_key < y.sort_key ? -1 : x.sort_key > y.sort_key ? 1 : 0)).map(x => x.title);
    const ops = folderReorderOps(s, c, a, 'before');
    assert.equal(ops.length, 1);
    assert.equal(ops[0].kind, 'folder.set');
    assert.equal((ops[0] as { base: number }).base, s.getFolders().find(x => x.id === c)!.seq);
    assert.deepEqual(Object.keys((ops[0] as { value: object }).value), ['sort_key'], 'only the order changes');
    const first = await commit(s, ops);
    assert.deepEqual(names(), ['건강', '업무', '생활']);
    assert.equal(f.rows().folders.find(x => x.id === c)!.sort_key, s.getFolders().find(x => x.id === c)!.sort_key, 'the server has it');
    assert.equal(FOLDER_ORDER_TEXT, '폴더 순서를 바꿨어요');
    await undo(s, first);
    assert.deepEqual(names(), ['업무', '생활', '건강']);
    const second = await commit(s, folderReorderOps(s, a, b, 'after'));
    assert.deepEqual(names(), ['생활', '업무', '건강']);
    await undo(s, second);
    assert.deepEqual(folderReorderOps(s, a, b, 'before'), [], 'already there: nothing sent');
    assert.throws(() => folderReorderOps(s, a, 'missing', 'after'), RangeError);
  } finally { s.close(); }
});
