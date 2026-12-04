// 12/4 rule A part R2b (mockup subtask-rule-a-v2 s7 · s11 가): 폴더로 만들기 says what changes first; a 하위 할 일 dated after its
// task's deadline gets a hint; the [고르기] bar's 끝냄 offers [같이 끝내기]; a 하위 line's 날짜 panel gives it a date of its own.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { lateSubNote } from '../compute/task-detail';
import { convertToFolder } from './commands';
import { folderConvertPreview, FOLDER_PREVIEW_LEAD } from './folder-preview';
import { subLineDateOps, subLineDateText } from './line-kind';
import { chosenDoneText, chosenOpenSubs } from './parent-done';

const DAY = '2026-12-04', WEEK = '2026-11-30', NEXT = '2026-12-05', LATER = '2026-12-09';
const mk = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: 'f', title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const sub = (id: string, parent: string, over: Partial<TuTask> = {}) => mk(id, { parent_id: parent, folder_id: null, do_unit: 'none', do_date: null, ...over });
const data = (tasks: TuTask[]) => ({ deviceId: 'device-01', getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id), getFolders: () => [] });
const move = (tasks: TuTask[]) => [
  mk('p', { title: '이사 준비', do_unit: 'week', do_date: WEEK, due_date: '2026-12-20' }),
  sub('list', 'p', { title: '짐 목록', sort_key: 'a' }),
  sub('quote', 'p', { title: '견적 받기', do_unit: 'day', do_date: NEXT, sort_key: 'b' }),
  sub('move-in', 'p', { title: '전입 신고', do_unit: 'day', do_date: '2026-12-25', do_time: '10:00:00', sort_key: 'c' }),
  ...tasks,
];

test('폴더로 만들기 preview (s7): 하위 → 폴더 안 할 일, 따로 정한 날짜는 그대로, 따르던 하위는 위 할 일 날짜(시각 없이), 마감 → 끝나는 날', () => {
  const tasks = move([]), d = data(tasks);
  const p = folderConvertPreview(d, tasks[0], DAY);
  assert.equal(p.title, '‘이사 준비’를 폴더로 만들까요?');
  assert.equal(p.lead, FOLDER_PREVIEW_LEAD);
  assert.equal(p.lead, '바뀌는 내용을 확인한 뒤 폴더로 만들어요.');
  assert.deepEqual(p.rows, [
    { key: 'subs', label: '하위 3개', value: '폴더 안 할 일' },
    { key: 'when', label: '날짜', value: '따로 정한 2개는 그대로', note: '‘짐 목록’은 이번 주(위 할 일 날짜, 시각 없이)' },
    { key: 'due', label: '마감', value: '12/20 → 폴더 끝나는 날' },
  ]);
  assert.equal(p.button, '폴더로 만들기');
  // The rows say what the command does: the follower takes the week (no time), the own-dated keep theirs, the due is the end.
  const ops = convertToFolder(d, tasks[0], DAY);
  assert.deepEqual(ops.flatMap(op => op.kind === 'task.move' ? [[op.id, op.to.do_unit, op.to.do_date, op.to.do_time]] : []), [['list', 'week', WEEK, null]]);
  assert.ok(ops.some(op => op.kind === 'folder.put' && op.row.end_date === '2026-12-20'));
});

test('폴더로 만들기 preview: several followers, none own-dated, an undated task, and a task with no 하위 할 일', () => {
  const many = [mk('p', { title: '보고서', do_date: LATER }), sub('a', 'p'), sub('b', 'p'), sub('c', 'p', { status: 'done' }), sub('x', 'p', { deleted_at: '2026-12-01T00:00:00Z' })];
  const p = folderConvertPreview(data(many), many[0], DAY);
  assert.equal(p.title, '‘보고서’를 폴더로 만들까요?');
  assert.deepEqual(p.rows, [
    { key: 'subs', label: '하위 3개', value: '폴더 안 할 일' },
    { key: 'when', label: '날짜', value: '날짜 없는 3개는 12/9(수)(위 할 일 날짜, 시각 없이)' },
  ], 'a deleted one is not counted; no 마감 row without a deadline');
  const undated = [mk('p', { title: '집 계약', do_unit: 'none', do_date: null }), sub('a', 'p', { title: '서류' }), sub('b', 'p', { do_unit: 'day', do_date: NEXT })];
  const u = folderConvertPreview(data(undated), undated[0], DAY);
  assert.equal(u.title, '‘집 계약’을 폴더로 만들까요?', '을 after a final consonant');
  assert.deepEqual(u.rows[1], { key: 'when', label: '날짜', value: '따로 정한 1개는 그대로', note: '‘서류’는 날짜 없이 그대로' });
  // No 하위 할 일: the title and the buttons only (a deadline still shows its one row).
  const lone = folderConvertPreview(data([mk('solo', { title: '운동' })]), mk('solo', { title: '운동' }), DAY);
  assert.deepEqual([lone.lead, lone.rows], [null, []]);
  const due = folderConvertPreview(data([]), mk('solo', { title: '운동', due_date: '2026-12-31' }), DAY);
  assert.deepEqual(due.rows, [{ key: 'due', label: '마감', value: '12/31 → 폴더 끝나는 날' }]);
});

test('late hint (s11 가): only an own date after the task above’s deadline; never blocks', () => {
  const parent = { due_date: '2026-12-20' };
  assert.equal(lateSubNote({ parent_id: 'p', do_unit: 'day', do_date: '2026-12-25' }, parent), '위 할 일 마감(12/20)보다 늦어요');
  assert.equal(lateSubNote({ parent_id: 'p', do_unit: 'day', do_date: '2026-12-20' }, parent), null, 'the deadline day itself is fine');
  assert.equal(lateSubNote({ parent_id: 'p', do_unit: 'day', do_date: '2026-12-10' }, parent), null);
  assert.equal(lateSubNote({ parent_id: 'p', do_unit: 'week', do_date: '2026-12-21' }, parent), '위 할 일 마감(12/20)보다 늦어요', 'a week starting after it');
  assert.equal(lateSubNote({ parent_id: 'p', do_unit: 'none', do_date: null }, parent), null, 'following its task');
  assert.equal(lateSubNote({ parent_id: 'p', do_unit: 'day', do_date: '2026-12-25' }, { due_date: null }), null, 'no deadline above');
  assert.equal(lateSubNote({ parent_id: null, do_unit: 'day', do_date: '2026-12-25' }, parent), null, 'not a 하위 할 일');
  assert.equal(lateSubNote({ parent_id: 'p', do_unit: 'day', do_date: '2027-01-02' }, { due_date: '2026-01-05' }), '위 할 일 마감(1/5)보다 늦어요');
});

test('고르기 막대 끝냄: open 하위 할 일 under the ended tasks, the chosen ones left out; one notice', () => {
  const tasks = [mk('p'), sub('a', 'p', { sort_key: 'a' }), sub('b', 'p', { sort_key: 'b' }), sub('c', 'p', { status: 'done' }),
    mk('q'), sub('d', 'q'), mk('r')];
  assert.deepEqual(chosenOpenSubs(tasks, ['p', 'q', 'r'], ['p', 'q', 'r', 'b']), ['a', 'd'], 'b was chosen itself; c is done');
  assert.deepEqual(chosenOpenSubs(tasks, ['r'], ['r']), []);
  assert.equal(chosenDoneText(['이사 준비', '보고서'], 2), '할 일 2개를 끝냈어요 · 안 끝낸 하위 2개가 남았어요');
  assert.equal(chosenDoneText(['이사 준비'], 1), '“이사 준비”를 끝냈어요 · 안 끝낸 하위 1개가 남았어요');
});

test('하위 line 날짜 panel (rule A): another day = its own date under its task (one command, time kept); 위 할 일과 같이 follows again', () => {
  const tasks = [mk('p', { title: '이사 준비' }), sub('list', 'p', { title: '짐 목록' }), sub('own', 'p', { title: '견적 받기', do_unit: 'day', do_date: LATER, do_time: '15:00:00' })];
  const d = data(tasks);
  const moves = (ops: TuOp[]) => ops.map(op => op.kind === 'task.move' ? [op.id, op.to.do_unit, op.to.do_date, op.to.do_time] : [op.kind, op.id]);
  assert.deepEqual(moves(subLineDateOps(d, tasks[1], { do_unit: 'day', do_date: NEXT }, DAY)), [['list', 'day', NEXT, null]], 'stays a 하위 할 일 (no parent change)');
  assert.deepEqual(moves(subLineDateOps(d, tasks[2], { do_unit: 'week', do_date: '2026-12-07' }, DAY)), [['own', 'week', '2026-12-07', null]]);
  assert.deepEqual(moves(subLineDateOps(d, tasks[2], { do_unit: 'day', do_date: NEXT }, DAY)), [['own', 'day', NEXT, '15:00:00']], 'its time stays');
  assert.deepEqual(moves(subLineDateOps(d, tasks[2], null, DAY)), [['own', 'none', null, null]], '위 할 일과 같이');
  assert.deepEqual(subLineDateOps(d, tasks[1], null, DAY), [], 'already following');
  assert.deepEqual(subLineDateOps(d, tasks[1], { do_unit: 'day', do_date: DAY }, DAY), [], 'its task’s own day: it follows');
  assert.deepEqual(subLineDateOps(d, tasks[0], { do_unit: 'day', do_date: NEXT }, DAY), [], 'not a 하위 할 일');
  assert.equal(subLineDateText('견적 받기', { do_unit: 'day', do_date: NEXT }, DAY), '견적 받기를 12/5 토요일로 옮겼어요');
  assert.equal(subLineDateText('짐 목록', { do_unit: 'week', do_date: '2026-12-07' }, DAY), '짐 목록을 다음 주로 옮겼어요');
  assert.equal(subLineDateText('짐 목록', null, DAY), '짐 목록은 위 할 일 날짜를 따라가요');
});
