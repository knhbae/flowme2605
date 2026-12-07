// 다음 묶음 C · D · F (next-batch-v2.1 C②·C③·D②·D③·D④·F②): one record window on the task above. 하위 records stay under the
// 하위's own id and are gathered here one line per 하위 per day; closing writes only what changed, one notice undoes it all.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newTaskId } from '../../../../../lib/flow/task-unit/model/ids';
import type { RecordNote } from '../../../../../lib/flow/task-unit/model/stage3';
import type { TuOpenValue } from '../../../../../lib/flow/task-unit/model/wire';
import type { TuDayRecord, TuTask } from '../../../../../lib/flow/task-unit/model/types';
import { TuMemoryBackend } from '../../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../../lib/flow/task-unit/store/idb';
import {
  appendedText, dayWithWeekday, gatherRecords, kidLine, openStep, planWindow, windowNotice, windowStatus, windowSteps, windowTarget, windowView,
  type WindowData,
} from './record-window';

const TODAY = '2026-12-07';
const mk = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'none', do_date: null, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 3, created_at: '', updated_at: '', deleted_at: null, ...over });
const ongoing = { ongoing: { mode: 'active', started_on: '2026-12-05', active_since: '2026-12-05' } };
const rec = (task_id: string, day: string, percent: number, over: Partial<TuDayRecord> = {}) => ({ task_id, day, percent, amount: null, deleted_at: null, seq: 4, ext: {}, ...over }) as unknown as TuDayRecord;
const note = (id: string, day: string, fields: RecordNote['fields'], over: Partial<RecordNote> = {}) =>
  ({ target_type: 'task', target_id: id, day, fields, version: 'v-' + id + day, device_id: 'd', at_ms: 1, seq: 1, created_at: '', updated_at: day + 'T12:00:00.000Z', deleted_at: null, ...over }) as RecordNote;

function deck(): { data: WindowData; tasks: TuTask[] } {
  const tasks = [
    mk('p', { title: '발표 자료 만들기', ext: ongoing, memo: '최종본에 출처 표를 붙이기' }),
    mk('a', { parent_id: 'p', title: '자료 조사', status: 'done', percent: 100, done_on: '2026-12-07', sort_key: 'a' }),
    mk('b', { parent_id: 'p', title: '초안', percent: 40, sort_key: 'b' }),
    mk('c', { parent_id: 'p', title: '리허설', sort_key: 'c' }),
    mk('other', { title: '다른 일' }),
  ];
  const records: Record<string, TuDayRecord[]> = { p: [rec('p', '2026-12-06', 45)], a: [rec('a', '2026-12-06', 40)], b: [rec('b', '2026-12-07', 40)] };
  const notes = [note('p', '2026-12-06', { note: '서론 정리' }), note('a', '2026-12-07', { feel: 'easy', note: '출처 세 곳 대조' }),
    note('a', '2026-12-06', { note: '기사 다섯 개 읽음' }), note('b', '2026-12-07', { note: '서론과 목차까지' })];
  return { tasks, data: { getTask: id => tasks.find(t => t.id === id), getTasks: () => tasks, getDayRecords: id => records[id] ?? [], getRecordNotes: () => notes } };
}

test('C②: a 하위 opens the window of the task above with it chosen; a done one opens on its done day (F②)', () => {
  const { data } = deck();
  assert.deepEqual(windowTarget(data, 'b'), { rootId: 'p', step: 'b', retro: null });
  assert.deepEqual(windowTarget(data, 'p'), { rootId: 'p', step: 'p', retro: null });
  assert.deepEqual(windowTarget(data, 'a'), { rootId: 'p', step: 'p', retro: 'a' }, 'a finished 하위: the done day line of the task above\'s window');
  assert.deepEqual(windowTarget(data, 'other'), { rootId: 'other', step: 'other', retro: null });
  assert.equal(windowTarget(data, 'gone'), null);
});

test('C②·C③: head, the 하위 line and the step chips (finished ones drop out)', () => {
  const { data, tasks } = deck();
  assert.equal(windowStatus(tasks[0], TODAY), '하는 중 · 12/5 시작 · 3일째');
  assert.equal(windowStatus(mk('x', { status: 'done', done_on: '2026-12-07' }), TODAY), '끝냄 · 12/7');
  assert.equal(windowStatus(mk('x', { due_date: '2026-12-11' }), TODAY), '마감 12/11');
  assert.equal(kidLine(data, 'p'), '하위 1/3 · ✓ 자료 조사 · 초안 40% · 리허설');
  assert.equal(kidLine(data, 'other'), null);
  assert.deepEqual(windowSteps(data, 'p').map(s => s.label), ['전체', '초안', '리허설']);
  assert.equal(dayWithWeekday(TODAY), '12/7 (월)');
  const many = [mk('q', { title: '행사 준비' }), ...['장소', '초대장', '다과', '좌석', '사진', '안내문'].map((t, i) => mk('s' + i, { parent_id: 'q', title: t, sort_key: 'k' + i, status: i < 2 ? 'done' : 'open' }))];
  const d2: WindowData = { getTask: id => many.find(t => t.id === id), getTasks: () => many, getDayRecords: () => [], getRecordNotes: () => [] };
  assert.equal(kidLine(d2, 'q'), '하위 2/6 · 다과 · 좌석 · 사진 · …', 'many: the open ones, then …');
});

test('C②·D②: records gathered from the task and its 하위, newest first, with the step name on each line', () => {
  const { data } = deck();
  const lines = gatherRecords(data, 'p', TODAY);
  assert.deepEqual(lines.map(l => [l.day, l.tag, l.text]), [
    ['2026-12-07', '자료 조사', '끝냄 · 수월 · 출처 세 곳 대조'],
    ['2026-12-07', '초안', '40% · 서론과 목차까지'],
    ['2026-12-06', '전체', '45% · 서론 정리'],
    ['2026-12-06', '자료 조사', '40% · 기사 다섯 개 읽음'],
  ]);
  assert.equal(lines[0].done, true);
  assert.ok(gatherRecords(data, 'other', TODAY).length === 0);
});

test('C: a check task is written as a percent in the window; an older percent opens prefilled (coordinator 12/7)', () => {
  const view = windowView(mk('x'), [], TODAY);
  assert.deepEqual([view.mode, view.amount], ['pct', 0]);
  const legacy = windowView(mk('x', { percent: 40 }), [], TODAY);
  assert.deepEqual([legacy.mode, legacy.amount], ['pct', 40], 'the 21 open tasks keep their percent in the window');
  const { data } = deck();
  assert.equal(openStep(data, 'b', TODAY)?.amount, 40);
  assert.equal(openStep(data, 'b', TODAY)?.fields.note, '서론과 목차까지');
});

test('D③: only changed fields become commands; past days are line-only; F keeps the feel with the line', () => {
  const { data } = deck();
  const lines = gatherRecords(data, 'p', TODAY);
  const opened = { p: openStep(data, 'p', TODAY)!, b: openStep(data, 'b', TODAY)! };
  const none = planWindow(data, { rootId: 'p', today: TODAY, opened, lines, edit: { steps: { p: { amount: opened.p.amount, note: '' }, b: { amount: 40, note: '서론과 목차까지' } },
    memo: { opened: '최종본에 출처 표를 붙이기', text: '최종본에 출처 표를 붙이기' } } });
  assert.deepEqual(none.commands, [], 'opened and closed: nothing is written');
  const plan = planWindow(data, { rootId: 'p', today: TODAY, opened, lines, edit: {
    steps: { p: { amount: 60, note: '표 두 개 완성' }, b: { amount: 40, note: '서론과 목차까지' } },
    memo: { opened: '최종본에 출처 표를 붙이기', text: '최종본에 출처 표를 붙이기 · 발표 10분' },
    past: { 'p:2026-12-06': { note: '서론 정리, 그림 두 장' }, 'a:2026-12-06': { note: '', remove: true } },
  } });
  assert.deepEqual(plan.commands.map(c => c.map(op => op.kind + ':' + op.id)), [
    ['record.put:p'], ['note.put:p'], ['note.put:p'], ['note.delete:a'], ['task.set:p'],
  ]);
  const value = plan.commands[0][0] as { day: string; percent: number };
  assert.deepEqual([value.day, value.percent], [TODAY, 60], 'the number goes on today only');
  const past = plan.commands[2][0] as { day: string; expected: string; values: Record<string, string> };
  assert.deepEqual([past.day, past.expected, past.values], ['2026-12-06', 'v-p2026-12-06', { note: '서론 정리, 그림 두 장' }]);
  assert.equal(windowNotice(data, plan.kinds), '오늘 기록을 저장했어요 · 60%');
  const step = planWindow(data, { rootId: 'p', today: TODAY, opened, lines, edit: { steps: { b: { amount: 50, note: '서론과 목차까지' } } } });
  assert.equal(windowNotice(data, step.kinds), '초안 50%를 저장했어요');
  assert.equal((step.commands[0][0] as { id: string }).id, 'b', 'a step\'s number is stored under the 하위\'s own id');
  // F②: the done day's line keeps the feel already chosen.
  const retro = planWindow(data, { rootId: 'p', today: '2026-12-08', opened: {}, lines, edit: { steps: {}, retro: { id: 'a', day: '2026-12-07', feel: 'easy', note: '출처 세 곳 대조. 다음엔 공식 통계부터' } } });
  const op = retro.commands[0][0] as { kind: string; day: string; expected: string; values: Record<string, string> };
  assert.deepEqual([op.kind, op.day, op.expected, op.values], ['note.put', '2026-12-07', 'v-a2026-12-07', { feel: 'easy', note: '출처 세 곳 대조. 다음엔 공식 통계부터' }]);
  assert.equal(windowNotice(data, retro.kinds), '12/7 기록에 덧붙였어요');
  assert.equal(appendedText('2026-12-08'), '12/8에 덧붙임');
});

test('C: 100 typed for a step without a goal keeps it open (the circle ends it, not the number)', () => {
  const { data } = deck();
  const opened = { b: openStep(data, 'b', TODAY)! };
  const plan = planWindow(data, { rootId: 'p', today: TODAY, opened, lines: [], edit: { steps: { b: { amount: 100, note: '서론과 목차까지' } } } });
  assert.equal((plan.commands[0][0] as { end?: string }).end, 'open');
});

test('D③ on the real store: the window\'s commands and one undoGroup take everything back, 하위 records under their own id', async () => {
  const owner = 'synthetic-record-window', now = Date.UTC(2026, 11, 7, 3);
  const server = new TuMemoryBackend([owner], () => now), local = new Map<string, string>();
  const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), tabs: {},
    storage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => { local.set(k, v); }, removeItem: k => { local.delete(k); } },
    transport: async req => server.handle(owner, req), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  try {
    const p = newTaskId(), b = newTaskId();
    await store.putTask(p, { do_unit: 'day', do_date: TODAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title: '발표 자료 만들기' });
    await store.putTask(b, { do_unit: 'none', do_date: null, do_time: null, folder_id: null, parent_id: p, sort_key: 'K', title: '초안' });
    await store.flush();
    const opened = { [p]: openStep(store, p, TODAY)!, [b]: openStep(store, b, TODAY)! };
    const plan = planWindow(store, { rootId: p, today: TODAY, opened, lines: [], edit: {
      steps: { [b]: { amount: 40, note: '표 두 개 완성' } }, memo: { opened: '', text: '출처 표' } } });
    const ids = await store.commitRecordCommands(plan.commands);
    assert.equal(ids.length, 3);
    await store.flush();
    assert.equal(store.getTask(b)!.percent, 40, 'the 하위 keeps its own percent');
    assert.equal(store.getTask(b)!.status, 'open');
    assert.equal(store.getTask(p)!.percent, 0, 'the task above is not touched by a step');
    assert.deepEqual(gatherRecords(store, p, TODAY).map(l => [l.tag, l.text]), [['초안', '40% · 표 두 개 완성']]);
    await store.undoGroup!(plan.commands.map(c => ({ firstOpId: c[0].opId })));
    await store.flush(); await store.flush();
    assert.equal(store.getTask(b)!.percent, 0);
    assert.equal(store.getTask(p)!.memo, null);
    assert.equal(store.getSavedNote('task', b, TODAY).text, '');
  } finally { store.close(); }
});
