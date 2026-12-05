// 12/4 rule A (mockup subtask-rule-a-v2 s5): ending a task with open 하위 할 일 — no question; the notice offers [같이 끝내기]
// beside 되돌리기, and that ends just those in one command with its own 되돌리기.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { Snack } from '../today/preview-context';
import { parentDoneSnack, plainSwipeDoneSnack, SWIPE_DONE_DURATION_MS, SWIPE_DONE_TEXT, swipeDoneSnack } from './parent-done-snack';

const mk = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: '2026-12-04', do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});

test('a task with open 하위 할 일: the count, [같이 끝내기], no 미니바; one command for those; others unchanged', async () => {
  const tasks = [mk('p', { title: '이사 준비', status: 'done' }), mk('a', { parent_id: 'p', do_unit: 'none', do_date: null, sort_key: 'A' }),
    mk('b', { parent_id: 'p', do_unit: 'day', do_date: '2026-12-09', sort_key: 'B' }), mk('c', { parent_id: 'p', status: 'done' }), mk('solo')];
  const committed: TuOp[][] = [], said: Snack[] = [];
  const store = { deviceId: 'device-01', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id), getFolders: () => [],
    commitOps: async (ops: TuOp[]) => { committed.push(ops); } } as unknown as TuStore;
  const base: Snack = { text: '“이사 준비”를 끝냈어요', undo: 'last', redoDone: 'p', finish: { taskId: 'p', day: '2026-12-04' } };
  const s = parentDoneSnack(store, 'p', '이사 준비', true, base, x => said.push(x));
  assert.equal(s.text, '“이사 준비”를 끝냈어요 · 안 끝낸 하위 2개가 남았어요');
  assert.equal(s.action?.label, '같이 끝내기');
  assert.equal(s.undo, 'last', '되돌리기 stays');
  assert.equal(s.finish, undefined, 'the notice is not traded for the 미니바');
  s.action!.run();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(committed.length, 1);
  assert.deepEqual(committed[0].map(op => op.kind === 'task.set' && op.group === 'done' ? op.id : op.kind), ['a', 'b']);
  assert.deepEqual(said, [{ text: '하위 2개도 끝냈어요', undo: { firstOpId: committed[0][0].opId } }]);
  // Nothing open below, or a reopen: the notice as it was.
  assert.equal(parentDoneSnack(store, 'solo', 'solo', true, base), base);
  assert.equal(parentDoneSnack(store, 'p', '이사 준비', false, base), base);
});

test('next14 #12: swipeDoneSnack routes plain single-task phone swipe with reward on to D4Snackbar, keeps parent/wide/reward-off distinct', () => {
  const tasks = [
    mk('p', { title: '이사 준비', status: 'done' }),
    mk('child', { parent_id: 'p', status: 'open' }),
    mk('solo', { title: '장보기', status: 'done' }),
  ];
  const store = {
    deviceId: 'device-01', readOnly: false,
    getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id), getFolders: () => [],
    commitOps: async () => {},
  } as unknown as TuStore;
  const target = { firstOpId: 'op-swipe-1' };

  // Plain single task on phone with preview + reward -> D4Snackbar with exact firstOpId, 6s duration, quiet finish.
  const plain = swipeDoneSnack(store, 'solo', '장보기', target, { preview: true, phone: true, reward: true });
  assert.deepEqual(plain, plainSwipeDoneSnack(target));
  assert.deepEqual(plain, {
    text: SWIPE_DONE_TEXT,
    undo: { firstOpId: 'op-swipe-1' },
    duration: SWIPE_DONE_DURATION_MS,
    finish: { quiet: true },
  });

  // Parent with open subtasks still gets [같이 끝내기] (regardless of reward flag or phone/wide).
  const parentPhone = swipeDoneSnack(store, 'p', '이사 준비', target, { preview: true, phone: true, reward: true });
  assert.equal(parentPhone?.action?.label, '같이 끝내기');
  assert.deepEqual(parentPhone?.undo, target);
  assert.equal(parentPhone?.finish, undefined);
  const parentWideOff = swipeDoneSnack(store, 'p', '이사 준비', target, { preview: true, phone: false, reward: false });
  assert.equal(parentWideOff?.action?.label, '같이 끝내기');

  // Non-preview, wide screen (plain), or reward off (plain) -> null (classic TaskActionToast).
  assert.equal(swipeDoneSnack(store, 'solo', '장보기', target, { preview: false, phone: true, reward: true }), null);
  assert.equal(swipeDoneSnack(store, 'solo', '장보기', target, { preview: true, phone: false, reward: true }), null);
  assert.equal(swipeDoneSnack(store, 'solo', '장보기', target, { preview: true, phone: true, reward: false }), null);
});
