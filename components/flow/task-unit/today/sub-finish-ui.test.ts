// 다음 묶음 C① · C④ (next-batch-v2.1, record-one-place-v1): a 하위 할 일 gets the same 끝내기 막대 as any task, saying its feel and
// line go to the task above's record; its last one asks whether to end the task above (never by itself). The circle always ends
// a task without a goal, and an older percent stays visible small ('· 40%', coordinator 12/7: 21 open tasks).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { freshFinishClock, type FinishStorage } from '../../../../lib/flow/task-unit/compute/finish-prompt';
import { allSubsDoneText, lastSubParent } from '../../../../lib/flow/task-unit/actions/parent-done';
import { smallPercent } from '../../../../lib/flow/task-unit/model/record-extra';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { Snack } from './preview-context';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { FinishBar, planFinishBar } = req('./FinishBar') as typeof import('./FinishBar');
const { subDoneSnack, finishParent } = req('./sub-finish') as typeof import('./sub-finish');
const { recordTask } = req('../line/TuLine') as typeof import('../line/TuLine');

const DAY = '2026-12-08';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 2, created_at: '', updated_at: '', deleted_at: null, ...over });
const parent = task('p', { title: '발표 자료 만들기' });
const sub = (id: string, status: TuTask['status'], over: Partial<TuTask> = {}) => task(id, { parent_id: 'p', do_unit: 'none', do_date: null, status, ...(status === 'done' ? { percent: 100, done_on: DAY } : {}), ...over });
function makeStore(tasks: TuTask[], over: Partial<TuStore> = {}): TuStore {
  return { owner: 'owner-1', deviceId: 'device-1', readOnly: false, durable: true, getTask: (id: string) => tasks.find(t => t.id === id),
    getTasks: () => tasks, getDayRecords: () => [], getRecordNotes: () => [], peekUndo: () => ({ ids: ['a'], firstOpId: 'op-check' }), subscribe: () => () => {}, ...over } as unknown as TuStore;
}
const memStorage = (): FinishStorage => { const m = new Map<string, string>(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; };
const checkSnack = (id: string): Snack => ({ text: '“자료 조사”를 끝냈어요', undo: 'last', redoDone: id, finish: { taskId: id, day: DAY } });

test('C: the circle ends any task without a goal; an older percent shows small and never makes it a record ring', () => {
  assert.equal(recordTask(task('a', { percent: 40 })), false, 'percent without a goal: the circle is 끝내기');
  assert.equal(recordTask(task('a', { own_values: { goal: { target: 100, unit: '%' } } })), true);
  assert.equal(recordTask(task('a', { own_values: { goal: { target: 8, unit: '잔' } }, status: 'skipped' })), false);
  assert.equal(smallPercent(task('a', { percent: 40 })), 40);
  assert.equal(smallPercent(task('a', { percent: 100 })), 100, 'kept open at 100 (아니요 on the old 100% question)');
  assert.equal(smallPercent(task('a', { percent: 40, status: 'done' })), null);
  assert.equal(smallPercent(task('a', { percent: 40, own_values: { goal: { target: 100, unit: '%' } } })), null, 'a goal shows its own ring');
  assert.equal(smallPercent(task('a')), null);
});

test('C①: a 하위 할 일 gets the bar like any task, with the task above named (its feel goes to that record)', () => {
  const tasks = [parent, sub('a', 'done'), sub('b', 'open')];
  const p = planFinishBar(makeStore(tasks), checkSnack('a'), freshFinishClock(), { now: 10_000, storage: memStorage() });
  assert.deepEqual(p.target?.parent, { id: 'p', title: '발표 자료 만들기', last: false });
  assert.equal(p.target?.taskId, 'a');
  const gone = [task('p', { deleted_at: 'x' }), sub('a', 'done')];
  assert.equal(planFinishBar(makeStore(gone), checkSnack('a'), freshFinishClock(), { now: 10_000, storage: memStorage() }).target, null, 'no live task above: no bar');
  const html = renderToStaticMarkup(React.createElement(FinishBar, { store: makeStore(tasks), feelWrite: true,
    target: { taskId: 'a', day: DAY, title: '자료 조사', undo: { firstOpId: 'op-check' }, parent: { id: 'p', title: '발표 자료 만들기', last: false } },
    end: () => {}, engaged: () => {}, notice: () => {} }));
  assert.ok(html.includes('data-v4-finish-feel="easy"'));
  assert.ok(html.includes('발표 자료 만들기 기록에 남아요'), 'C①: where the feel and the line go');
  assert.equal(html.includes('data-v4-finish-parent'), false);
});

test('C④: the last 하위 할 일 asks to end the task above — [끝내기] ends it and hands over to its own bar; nothing ends by itself', async () => {
  const tasks = [parent, sub('a', 'done'), sub('b', 'done'), sub('c', 'skipped')];
  assert.equal(lastSubParent(tasks, 'b')?.id, 'p');
  assert.equal(lastSubParent([parent, sub('a', 'done'), sub('b', 'open')], 'a'), null, 'one still open');
  assert.equal(lastSubParent([task('p', { status: 'done' }), sub('a', 'done')], 'a'), null, 'the task above already ended');
  assert.equal(allSubsDoneText('발표 자료 만들기'), '하위를 모두 끝냈어요. 발표 자료 만들기도 끝낼까요?');
  const p = planFinishBar(makeStore(tasks), { ...checkSnack('b'), undo: { firstOpId: 'op-b' } }, freshFinishClock(), { now: 10_000, storage: memStorage() });
  assert.deepEqual(p.target?.parent, { id: 'p', title: '발표 자료 만들기', last: true });
  const html = renderToStaticMarkup(React.createElement(FinishBar, { store: makeStore(tasks), feelWrite: true,
    target: { taskId: 'b', day: DAY, title: '리허설', undo: { firstOpId: 'op-check' }, parent: { id: 'p', title: '발표 자료 만들기', last: true } },
    end: () => {}, engaged: () => {}, notice: () => {} }));
  assert.ok(html.includes('하위를 모두 끝냈어요. 발표 자료 만들기도 끝낼까요?'));
  assert.match(html, /data-v4-finish-parent=""[^>]*>끝내기<\/button>/);
  assert.equal(html.includes('기록에 남아요'), false, 'the question takes that line\'s place');
  // With the bar off the same words come as the notice, with [끝내기].
  const plain = subDoneSnack(makeStore(tasks), 'b', true, checkSnack('b'));
  assert.equal(plain.text, '하위를 모두 끝냈어요. 발표 자료 만들기도 끝낼까요?');
  assert.equal(plain.action?.label, '끝내기');
  assert.deepEqual(plain.finish, { taskId: 'b', day: DAY }, 'the bar still gets the first say');
  assert.equal(subDoneSnack(makeStore([parent, sub('a', 'done'), sub('b', 'open')]), 'a', true, checkSnack('a')).text, '“자료 조사”를 끝냈어요');
  // [끝내기]: a check task above is set done, then its own notice with finish (its bar).
  const sent: Snack[] = [], calls: string[] = [];
  const store = makeStore(tasks, { setDone: async (id: string, done: boolean) => { calls.push(id + ':' + done); } } as Partial<TuStore>);
  await finishParent(store, 'p', DAY, s => sent.push(s));
  assert.deepEqual(calls, ['p:true']);
  assert.deepEqual(sent[0].finish, { taskId: 'p', day: DAY });
  assert.equal(sent[0].undo, 'last');
});

test('wiring: every 하위 check sends finish with its id (the bar), with the last-one question', () => {
  const root = path.resolve(__dirname, '../../../..');
  const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  const line = src('components/flow/task-unit/line/TuLine.tsx');
  assert.match(line, /subDoneSnack\(store, id, done, parentDoneSnack\(/);
  // 다음 묶음 통합 (12/8): the one quiet left is ③ B 1단계's freed time (the notice keeps '남은 시간 …은 비웠어요'), for any
  // task; a 하위 check as such is never quiet.
  assert.equal(line.match(/quiet: true/g)?.length, 1);
  // fix1 P1-6: the freed time keeps only a task's own check quiet; a 하위 할 일 always gets the bar.
  assert.match(line, /const quiet = !!freed && !props\.parent_id;/);
  assert.match(line, /finish: quiet \? \{ quiet: true \} as const : \{ taskId: id, day \}/);
  assert.doesNotMatch(line, /parent_id[^;\n]*\{ quiet: true \}/, 'no quiet 하위 check on the line');
  assert.match(src('components/flow/task-unit/actions/TaskActions.tsx'), /subDoneSnack\(store,id,done,/);
  assert.match(src('components/flow/task-unit/today/OngoingSection.tsx'), /subDoneSnack\(store, now\.id, nextDone,/);
});
