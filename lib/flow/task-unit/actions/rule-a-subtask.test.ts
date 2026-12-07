// 12/4 rule A (mockup subtask-rule-a-v2 s4 · s5 · s9 · s11): a 하위 할 일 put on a day takes that day as its own and stays
// under its task; ending a task with open 하위 할 일 offers [같이 끝내기]; deleting one names its 하위 할 일.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { subMovedText } from '../compute/today-d4';
import { transferTasks } from './commands';
import { selectBar } from './move-v2-select';
import { deleteWithSubsText, liveSubCount, openSubIds, parentDoneText, subsDoneOps, subsDoneText } from './parent-done';
import type { OrganizeData } from './organize';

const DAY = '2026-12-04', NEXT = '2026-12-05', LATER = '2026-12-09';
const mk = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: 'f', title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const sub = (id: string, over: Partial<TuTask> = {}) => mk(id, { parent_id: 'p', folder_id: null, do_unit: 'none', do_date: null, ...over });
function data(tasks: TuTask[]) {
  return { deviceId: 'device-01', getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id), getFolders: () => [], getRepeats: () => [] } as unknown as OrganizeData;
}
const world = () => [
  mk('p', { title: '이사 준비', do_time: '09:00:00' }),
  sub('quote', { title: '견적 받기' }),
  sub('own', { title: '계약서', do_unit: 'day', do_date: LATER, do_time: '15:00:00' }),
  sub('done', { status: 'done' }),
  sub('skip', { status: 'skipped' }),
  sub('gone', { deleted_at: '2026-12-01T00:00:00Z' }),
  mk('other', { title: '장보기', do_date: NEXT }),
];
const moves = (ops: TuOp[]) => ops.map(op => op.kind === 'task.move' ? [op.id, op.to.do_unit, op.to.do_date, op.to.do_time, op.sort_key] : [op.kind, op.id]);

test('a 하위 할 일 dropped on a day: its own date (time kept), still under its task, its order kept; no error', () => {
  const d = data(world());
  assert.deepEqual(moves(transferTasks(d, ['quote'], { when: { do_unit: 'day', do_date: NEXT } }, 'move', DAY)), [['quote', 'day', NEXT, null, 'quote']]);
  assert.deepEqual(moves(transferTasks(d, ['own'], { when: { do_unit: 'day', do_date: NEXT } }, 'move', DAY)), [['own', 'day', NEXT, '15:00:00', 'own']], 'its time stays');
  assert.deepEqual(moves(transferTasks(d, ['own'], { when: { do_unit: 'day', do_date: NEXT, do_time: '10:30' } }, 'move', DAY)), [['own', 'day', NEXT, '10:30', 'own']], 'a picked time wins');
  assert.deepEqual(moves(transferTasks(d, ['own'], { when: { do_unit: 'week', do_date: '2026-12-07' } }, 'move', DAY)), [['own', 'week', '2026-12-07', null, 'own']]);
  // On a line of another day: that line's day.
  assert.deepEqual(moves(transferTasks(d, ['quote'], { rowId: 'other' }, 'move', DAY)), [['quote', 'day', NEXT, null, 'quote']]);
  // Its task's own day and time, or 날짜 없음: it follows its task again.
  assert.deepEqual(moves(transferTasks(d, ['own'], { when: { do_unit: 'day', do_date: DAY, do_time: '09:00' } }, 'move', DAY)), [['own', 'none', null, null, 'own']]);
  assert.deepEqual(moves(transferTasks(d, ['own'], { when: { do_unit: 'none', do_date: null } }, 'move', DAY)), [['own', 'none', null, null, 'own']]);
  assert.deepEqual(transferTasks(d, ['quote'], { when: { do_unit: 'day', do_date: DAY } }, 'move', DAY), [], 'already follows a task on that day');
  // No parent, folder or order change.
  const ops = transferTasks(d, ['quote'], { when: { do_unit: 'day', do_date: NEXT }, folderId: 'g' }, 'move', DAY);
  assert.ok(ops.every(op => op.kind === 'task.move'), 'membership follows its task');
});

test('inside its task (a parent group) it reorders as before; a copy to a day still says no', () => {
  const d = data(world());
  const ops = transferTasks(d, ['quote'], { rowId: 'own' }, 'move', DAY);
  assert.ok(ops.some(op => op.kind === 'task.set' && op.group === 'order' && op.id === 'quote'));
  assert.ok(!ops.some(op => op.kind === 'task.move'));
  assert.throws(() => transferTasks(d, ['quote'], { when: { do_unit: 'day', do_date: NEXT } }, 'copy', DAY), /같은 할 일/);
});

test('the task and its chosen 하위 할 일 to one day: the task moves; a following one stays following, an own-dated one gets the day', () => {
  const d = data(world());
  const ops = transferTasks(d, ['p', 'quote', 'own'], { when: { do_unit: 'day', do_date: NEXT } }, 'move', DAY);
  assert.deepEqual(ops.flatMap(op => op.kind === 'task.move' ? [[op.id, op.to.do_unit, op.to.do_date, op.to.do_time]] : []),
    [['p', 'day', NEXT, '09:00:00'], ['own', 'day', NEXT, '15:00:00']]);
  // The 고르기 bar's 날짜 is on with only 하위 할 일 chosen; the bar is 날짜 · 끝냄 · 지우기.
  const bar = selectBar(d, ['quote', 'own']);
  assert.deepEqual([bar.enabled.date, bar.enabled.done, bar.enabled.delete, bar.enabled.folder, bar.enabled.sub, bar.subsOnly], [true, true, true, false, false, true]);
});

test('the notices: moved, ended with open 하위, 같이 끝내기, deleted with 하위', () => {
  assert.equal(subMovedText('견적 받기', NEXT), '견적 받기를 12/5 토요일로 옮겼어요');
  assert.equal(subMovedText('짐 목록', '2026-12-07'), '짐 목록을 12/7 월요일로 옮겼어요');
  const all = world();
  assert.deepEqual(openSubIds(all, 'p'), ['own', 'quote'], 'not done, skipped or deleted');
  assert.equal(parentDoneText('이사 준비', 2), '“이사 준비”를 끝냈어요 · 안 끝낸 하위 2개가 남았어요');
  assert.equal(subsDoneText(2), '하위 2개도 끝냈어요');
  const done = subsDoneOps(data(all), ['quote', 'own', 'done', 'gone'], DAY);
  assert.deepEqual(done.map(op => op.kind === 'task.set' && op.group === 'done' ? [op.id, op.value.status] : [op.kind]), [['quote', 'done'], ['own', 'done']], 'one command, only the open ones');
  assert.deepEqual(subsDoneOps(data(all), ['done'], DAY), []);
  assert.equal(liveSubCount(all, 'p'), 4, '끝낸 일 and 안 하기 too; not a deleted one');
  assert.equal(liveSubCount(all, 'other'), 0);
  // next-batch E⑤: the task, its 하위 and their records go to the trash as one batch (one 되돌리기 brings them all back).
  assert.equal(deleteWithSubsText('이사 준비', 3), '이사 준비와 하위 3개를 휴지통으로 옮겼어요');
  assert.equal(deleteWithSubsText('집 계약', 1), '집 계약과 하위 1개를 휴지통으로 옮겼어요');
  assert.equal(deleteWithSubsText('장보기', 0), null, 'no 하위: the plain notice stays');
});
