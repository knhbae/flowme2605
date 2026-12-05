// 이어진 일 · 다음 할 일: the new task + its `after` in one command, the sheet's date choices, and 앞 할 일 고르기's list.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuFolder, TuTask } from '../model/types';
import { followersOf, readAfter } from '../model/task-after';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import {
  followerChain, hasAfterContent, nextSheetChoices, nextSheetChosen, nextSheetDefaultWhen, nextTaskDefaultWhen, nextTaskFolder, nextTaskOffered, nextTaskOps,
  nextTaskTime, recentDoneCandidates, roParticle,
} from './next-task';

const TODAY = '2026-12-02', CLOCK = Date.parse(TODAY + 'T03:00:00Z'), OWNER = 'next-task-fixture';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 3, created_at: '', updated_at: '', deleted_at: null, ...over });
const folder = (id: string, over: Partial<TuFolder> = {}) => ({ id, title: id, deleted_at: null, ...over }) as TuFolder;
const data = (tasks: TuTask[], folders: TuFolder[] = []) => ({ getTasks: () => tasks, getFolders: () => folders, deviceId: 'device-xy' });

test('nextTaskOps: one task.put (last in that folder and day) and one task.set extra naming the finished task', () => {
  const from = task('t-from', { folder_id: 'f1', status: 'done', done_on: TODAY, sort_key: 'B', seq: 9, title: '장보기' });
  const peer = task('t-peer', { folder_id: 'f1', do_date: '2026-12-03', sort_key: 'K' });
  const other = task('t-other', { folder_id: 'f2', do_date: '2026-12-03', sort_key: 'Z' });
  const ops = nextTaskOps(data([from, peer, other], [folder('f1'), folder('f2')]), from, '  요리\n하기 ', { kind: 'day', date: '2026-12-03' }, TODAY, true);
  assert.equal(ops.length, 2);
  const [put, set] = ops as [Extract<TuOp, { kind: 'task.put' }>, TuOp];
  assert.equal(put.kind, 'task.put');
  assert.deepEqual({ ...put.row, sort_key: undefined }, { title: '요리 하기', folder_id: 'f1', parent_id: null, do_unit: 'day', do_date: '2026-12-03',
    do_time: null, due_date: null, sort_key: undefined });
  assert.ok(put.row.sort_key > 'K', 'after the last line of that folder and day: ' + put.row.sort_key);
  assert.ok(set.kind === 'task.set' && set.group === 'extra' && set.id === put.id && set.base === 0);
  assert.deepEqual(set.kind === 'task.set' ? set.value : null, { own_values: { after: 't-from' } });
  assert.notEqual(put.opId, set.opId);
  // 날짜 없음: a line with no date.
  const none = nextTaskOps(data([from]), from, '정리', { kind: 'none' }, TODAY, true)[0];
  assert.ok(none.kind === 'task.put' && none.row.do_unit === 'none' && none.row.do_date === null);
});

test('nextTaskOps: nothing with the switch off, a blank title, or a deleted / missing task; a removed folder becomes 폴더 없음', () => {
  const from = task('t-from', { folder_id: 'gone', status: 'done' });
  const when = { kind: 'day', date: TODAY } as const;
  assert.deepEqual(nextTaskOps(data([from]), from, '다음', when, TODAY, false), []);
  assert.deepEqual(nextTaskOps(data([from]), from, '   \n ', when, TODAY, true), []);
  assert.deepEqual(nextTaskOps(data([from]), { ...from, deleted_at: 'x' }, '다음', when, TODAY, true), []);
  assert.deepEqual(nextTaskOps(data([from]), undefined, '다음', when, TODAY, true), []);
  assert.deepEqual(nextTaskOps(data([from]), from, '다음', { kind: 'day', date: '12/3' }, TODAY, true), []);
  assert.equal(nextTaskFolder({ getFolders: () => [folder('gone', { deleted_at: 'x' })] }, from), null);
  assert.equal(nextTaskFolder({ getFolders: () => [folder('gone')] }, from), 'gone');
  const put = nextTaskOps(data([from], [folder('gone', { deleted_at: 'x' })]), from, '다음', when, TODAY, true)[0];
  assert.ok(put.kind === 'task.put' && put.row.folder_id === null);
});

test('the sheet\'s date (다음 할 일 v1 ③): 같은 날 · 내일 · 3일 뒤 · 7일 뒤 · 고르기 · 날짜 없음 and the first one', () => {
  assert.deepEqual(nextTaskDefaultWhen(task('a', { do_date: '2026-12-05' }), TODAY), { kind: 'day', date: '2026-12-05' });
  assert.deepEqual(nextTaskDefaultWhen(task('a', { do_date: '2026-11-30' }), TODAY), { kind: 'day', date: TODAY });
  const chips = (t: TuTask) => nextSheetChoices(t, TODAY).map(c => [c.label, c.when?.kind === 'day' ? c.when.date : c.pick ? 'pick' : 'none']);
  assert.deepEqual(chips(task('a', { do_date: '2026-12-06' })), [['같은 날', '2026-12-06'], ['내일', '2026-12-03'], ['3일 뒤', '2026-12-05'],
    ['7일 뒤', '2026-12-09'], ['고르기', 'pick'], ['날짜 없음', 'none']]);
  assert.deepEqual(chips(task('a', { do_unit: 'none', do_date: null })).map(c => c[0]), ['내일', '3일 뒤', '7일 뒤', '고르기', '날짜 없음'], 'no day: no 같은 날');
  assert.deepEqual(chips(task('a', { do_unit: 'week', do_date: '2026-11-30' })).map(c => c[0])[0], '내일', 'a week is not a day');
  // The first one: 같은 날 on today or with a time; 내일 without a day; else the earlier default.
  const first = (over: Partial<TuTask>) => nextSheetDefaultWhen(task('a', over), TODAY);
  assert.deepEqual(first({}), { kind: 'day', date: TODAY }, 'today: 같은 날');
  assert.deepEqual(first({ do_date: '2026-12-06', do_time: '08:00:00' }), { kind: 'day', date: '2026-12-06' }, 'a time: 같은 날');
  assert.deepEqual(first({ do_date: '2026-12-06' }), { kind: 'day', date: '2026-12-06' }, 'a later day: its own day (the earlier default)');
  assert.deepEqual(first({ do_unit: 'none', do_date: null }), { kind: 'day', date: '2026-12-03' }, 'no date: 내일');
  assert.deepEqual(first({ do_unit: 'month', do_date: '2026-12-01' }), { kind: 'day', date: '2026-12-03' }, 'a month: 내일');
  assert.deepEqual(first({ do_date: '2026-11-30', do_time: '08:00:00' }), { kind: 'day', date: TODAY }, 'a past day is never chosen for you');
});

// r1 FIX 8: on 12/5 a previous task on 12/8 pressed both [같은 날] and [3일 뒤] (the chips compared dates only).
test('the sheet\'s date chips: two chips on one date show once (the first), and exactly one chip is chosen', () => {
  const labels = (t: TuTask) => nextSheetChoices(t, TODAY).map(c => c.label);
  assert.deepEqual(labels(task('a', { do_date: '2026-12-05' })), ['같은 날', '내일', '7일 뒤', '고르기', '날짜 없음'], '12/5 = 3일 뒤: 같은 날 only');
  assert.deepEqual(labels(task('a', { do_date: '2026-12-03', do_time: '08:00:00' })), ['같은 날', '3일 뒤', '7일 뒤', '고르기', '날짜 없음'], '= 내일');
  assert.deepEqual(labels(task('a', { do_date: '2026-12-09' })), ['같은 날', '내일', '3일 뒤', '고르기', '날짜 없음'], '= 7일 뒤');
  for (const over of [{ do_date: '2026-12-05' }, { do_date: '2026-12-05', do_time: '08:00:00' }]) {
    const from = task('a', over), choices = nextSheetChoices(from, TODAY);
    const when = nextSheetDefaultWhen(from, TODAY);
    assert.equal(nextSheetChosen(choices, when), 'same');
  }
  const choices = nextSheetChoices(task('a', { do_date: '2026-12-05' }), TODAY);
  assert.equal(nextSheetChosen(choices, { kind: 'day', date: '2026-12-03' }), 'in-1d');
  assert.equal(nextSheetChosen(choices, { kind: 'day', date: '2026-12-20' }), 'pick', 'a date no chip names: 고르기');
  assert.equal(nextSheetChosen(choices, { kind: 'none' }), 'none');
});

test('nextTaskOps: the sheet\'s 시각 is saved as do_time (a day only), and 폴더 · 바꾸기 picks the folder', () => {
  const from = task('t-from', { folder_id: 'f1', own_values: { section: 's1' } });
  const put = (when: Parameters<typeof nextTaskOps>[3], place?: { folderId?: string | null }, folders = [folder('f1'), folder('f2')]) => {
    const op = nextTaskOps(data([from], folders), from, '데리고 오기', when, TODAY, true, place)[0];
    assert.ok(op.kind === 'task.put');
    return op.row;
  };
  assert.equal(put({ kind: 'day', date: TODAY, time: '12:00' }).do_time, '12:00');
  assert.equal(put({ kind: 'day', date: TODAY, time: '25:00' }).do_time, null, 'not a time');
  assert.equal(put({ kind: 'day', date: TODAY }).do_time, null, '시각 없음');
  assert.equal(put({ kind: 'none' }).do_time, null);
  assert.deepEqual([nextTaskTime('09:30'), nextTaskTime('09:30:00'), nextTaskTime('9:30'), nextTaskTime(null)], ['09:30', '09:30', null, null]);
  assert.equal(put({ kind: 'day', date: TODAY }).folder_id, 'f1', 'the previous task\'s folder by default');
  assert.equal(put({ kind: 'day', date: TODAY }, { folderId: 'f2' }).folder_id, 'f2');
  assert.equal(put({ kind: 'day', date: TODAY }, { folderId: null }).folder_id, null, '폴더 없음');
  assert.equal(put({ kind: 'day', date: TODAY }, { folderId: 'gone' }).folder_id, 'f1', 'a folder that went away: the previous one');
  const other = nextTaskOps(data([from], [folder('f1'), folder('f2')]), from, '다음', { kind: 'day', date: TODAY }, TODAY, true, { folderId: 'f2' })[1];
  assert.deepEqual(other.kind === 'task.set' ? other.value : null, { own_values: { after: 't-from' } }, 'another folder: no section');
});

test('nextTaskOps: inherits folder_id AND own_values.section when folder is live; drops section when folder is deleted', () => {
  const from = task('t-sec', { folder_id: 'f1', status: 'done', own_values: { section: 'sec-review' } });
  const liveOps = nextTaskOps(data([from], [folder('f1')]), from, '복습 1회차', { kind: 'day', date: '2026-12-05' }, TODAY, true);
  assert.equal(liveOps.length, 2);
  assert.deepEqual(liveOps[1].kind === 'task.set' ? liveOps[1].value : null, { own_values: { after: 't-sec', section: 'sec-review' } });

  const goneOps = nextTaskOps(data([from], [folder('f1', { deleted_at: 'x' })]), from, '복습 1회차', { kind: 'day', date: '2026-12-05' }, TODAY, true);
  assert.equal(goneOps.length, 2);
  assert.equal(goneOps[0].kind === 'task.put' ? goneOps[0].row.folder_id : 'bad', null);
  assert.deepEqual(goneOps[1].kind === 'task.set' ? goneOps[1].value : null, { own_values: { after: 't-sec' } });
});

test('+ 다음 할 일 is offered for a live top-level task on a writable store with the switch on', () => {
  const tasks = [task('top'), task('sub', { parent_id: 'top' }), task('del', { deleted_at: 'x' })];
  const store = (readOnly = false) => ({ readOnly, getTask: (id: string) => tasks.find(t => t.id === id) });
  assert.equal(nextTaskOffered(store(), 'top', true), true);
  assert.equal(nextTaskOffered(store(), 'top', false), false);
  assert.equal(nextTaskOffered(store(true), 'top', true), false);
  assert.equal(nextTaskOffered(store(), 'sub', true), false);
  assert.equal(nextTaskOffered(store(), 'del', true), false);
  assert.equal(nextTaskOffered(store(), 'missing', true), false);
  assert.equal(nextTaskOffered(store(), undefined, true), false);
});

test('앞 할 일 고르기: done top-level tasks, newest first, not itself or what follows it (loops), 20 at most, 찾기 by title', () => {
  const self = task('self', { status: 'open' });
  const rows = [
    self,
    task('old', { status: 'done', done_on: '2026-11-20', title: '자료 찾기' }),
    task('new', { status: 'done', done_on: '2026-12-01', title: '초안 쓰기' }),
    task('open', { status: 'open', title: '열린 일' }),
    task('sub', { status: 'done', done_on: '2026-12-01', parent_id: 'old' }),
    task('gone', { status: 'done', done_on: '2026-12-01', deleted_at: 'x' }),
    task('f1', { status: 'done', done_on: '2026-12-02', own_values: { after: 'self' } }),
    task('f2', { status: 'done', done_on: '2026-12-02', own_values: { after: 'f1' } }),
  ];
  assert.deepEqual(recentDoneCandidates(rows, self, '').map(t => t.id), ['new', 'old']);
  assert.deepEqual(recentDoneCandidates(rows, self, ' 초안 ').map(t => t.id), ['new']);
  assert.deepEqual(recentDoneCandidates(rows, self, '없는 말').map(t => t.id), []);
  assert.deepEqual([...followerChain(rows, 'self')].sort(), ['f1', 'f2']);
  const many = Array.from({ length: 30 }, (_, i) => task('d' + i, { status: 'done', done_on: '2026-11-' + String(i % 28 + 1).padStart(2, '0') }));
  const list = recentDoneCandidates([self, ...many], self, '');
  assert.equal(list.length, 20);
  assert.ok(list.every((t, i) => i === 0 || (list[i - 1].done_on ?? '') >= (t.done_on ?? '')));
});

test('이어진 일 has something to show: after, a follower, or a done task (switch on); 로 / 으로', () => {
  const rows = [task('a', { status: 'done' }), task('b', { own_values: { after: 'a' } }), task('c')];
  assert.equal(hasAfterContent(rows[1], rows, false), true, 'after');
  assert.equal(hasAfterContent(rows[0], rows, false), true, 'a follower');
  assert.equal(hasAfterContent(task('d', { status: 'done' }), rows, true), true, 'done, switch on');
  assert.equal(hasAfterContent(task('d', { status: 'done' }), rows, false), false, 'done, switch off');
  assert.equal(hasAfterContent(rows[2], rows, true), false);
  assert.deepEqual(['초안 쓰기', '책', '서울', 'TXT', ''].map(roParticle), ['로', '으로', '로', '로', '로']);
});

test('round trip: the new task and its after go out as one command and come back from the server', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(OWNER, req),
    wait: async () => {},
  });
  try {
    const first = newTaskId();
    await store.putTask(first, { title: '자료 찾기', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'J', folder_id: null, parent_id: null });
    await store.flush();
    const ops = nextTaskOps(store, store.getTask(first), '초안 쓰기', { kind: 'day', date: TODAY }, TODAY, true);
    await store.commitOps(ops);
    const id = ops[0].id;
    assert.equal(store.getTask(id)?.title, '초안 쓰기');
    assert.equal(readAfter(store.getTask(id)?.own_values), first);
    assert.deepEqual(followersOf(store.getTasks(), first).map(t => t.id), [id]);
    await store.flush();
    const pulled = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
    assert.ok(pulled.ok && pulled.value && 'rows' in pulled.value);
    const row = (pulled.value as { rows: { tasks: TuTask[] } }).rows.tasks.find(t => t.id === id);
    assert.deepEqual(row?.own_values, { after: first });
    // One 되돌리기 takes both away.
    await store.undo({ firstOpId: ops[0].opId });
    const back = store.getTask(id);
    assert.ok(!back || back.deleted_at, 'the new task is gone after 되돌리기');
  } finally {
    store.close();
  }
});
