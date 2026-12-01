// 이어진 일 UI: what 자세히's section, the 다음 할 일 sheet and the 끝낼 때 바's button show, and that they stay in lazy chunks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { AfterSection, afterShown } = req('./AfterSection') as typeof import('./AfterSection');
const { NextTaskSheet } = req('./NextTaskSheet') as typeof import('./NextTaskSheet');
const { FinishBar } = req('../FinishBar') as typeof import('../FinishBar');

const DAY = '2026-12-02';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 2, created_at: '', updated_at: '', deleted_at: null, ...over });
const makeStore = (tasks: TuTask[], over: Partial<TuStore> = {}) => ({
  owner: 'o', deviceId: 'device-xy', readOnly: false, durable: true, getTask: (id: string) => tasks.find(t => t.id === id), getTasks: () => tasks,
  getFolders: () => [{ id: 'f1', title: '집안일', deleted_at: null }], getDayRecords: () => [], getRecordNotes: () => [], peekUndo: () => null,
  subscribe: () => () => {}, subscribeStatus: () => () => {}, getCommandReceipt: () => undefined, ...over }) as unknown as TuStore;
const section = (store: TuStore, t: TuTask, tasks: TuTask[], over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(React.createElement(AfterSection, { store, task: t, tasks, today: DAY, readOnly: false, open: false, writeAfter: true, ...over }));

test('자세히 · 이어진 일: ← 앞 할 일 with 끊기, → 이어짐 rows, a deleted previous task, and the buttons', () => {
  const prev = task('p', { title: '자료 찾기', status: 'done' }), self = task('s', { title: '초안 쓰기', own_values: { after: 'p' }, status: 'done' });
  const next = task('n', { title: '책', own_values: { after: 's' } });
  const rows = [prev, self, next];
  const html = section(makeStore(rows), self, rows);
  assert.match(html, /data-v4-detail-group="after">이어진 일</);
  assert.match(html, /← 자료 찾기에서/);
  assert.match(html, /data-v4-after-cut="">끊기</);
  assert.match(html, /→ 책으로 이어짐/);
  assert.match(html, /data-v4-after-write-next="">다음 할 일 쓰기</, 'a done task offers the next one');
  assert.doesNotMatch(html, /앞 할 일 고르기/, 'it already has one');
  const gone = section(makeStore([self]), self, [self]);
  assert.match(gone, /← 지워진 할 일에서/);
  assert.match(gone, /끊기/);
  // Read only or switch off: rows stay, nothing to change.
  const ro = section(makeStore(rows), self, rows, { readOnly: true });
  assert.match(ro, /← 자료 찾기에서/);
  assert.doesNotMatch(ro, /끊기|다음 할 일 쓰기/);
  assert.doesNotMatch(section(makeStore(rows), self, rows, { writeAfter: false }), /끊기|다음 할 일 쓰기/);
});

test('자세히 · 이어진 일: nothing to show is null unless opened; opened shows 앞 할 일 고르기', () => {
  const t = task('t');
  assert.equal(section(makeStore([t]), t, [t]), '');
  assert.equal(afterShown(t, [t], true), false);
  assert.equal(afterShown(task('d', { status: 'done' }), [], true), true);
  assert.match(section(makeStore([t]), t, [t], { open: true }), /data-v4-after-pick="">앞 할 일 고르기</);
  assert.equal(section(makeStore([t]), t, [t], { open: true, writeAfter: false }), '');
});

test('다음 할 일 sheet: caption, title field, date chips (default = the finished task\'s later day), folder chip, 넣기', () => {
  const from = task('f', { title: '장보기', folder_id: 'f1', do_date: '2026-12-05', status: 'done' });
  const html = renderToStaticMarkup(React.createElement(NextTaskSheet, { store: makeStore([from]), fromId: 'f', close: () => {}, today: DAY }));
  assert.match(html, /role="dialog" aria-modal="true" aria-label="다음 할 일"/);
  assert.match(html, /← 장보기에서/);
  assert.match(html, /data-v4-next-title=""/);
  for (const label of ['오늘', '내일', '12/5', '날짜 없음']) assert.ok(html.includes('>' + label + '</button>'), label);
  assert.match(html, /aria-pressed="true" data-v4-next-when="own">12\/5</);
  assert.match(html, /data-v4-next-folder="">집안일</);
  assert.match(html, /data-v4-next-save="">넣기</);
  const today = renderToStaticMarkup(React.createElement(NextTaskSheet, { store: makeStore([{ ...from, do_date: '2026-11-30' }]), fromId: 'f', close: () => {}, today: DAY }));
  assert.match(today, /aria-pressed="true" data-v4-next-when="today">오늘</);
  assert.equal(renderToStaticMarkup(React.createElement(NextTaskSheet, { store: makeStore([]), fromId: 'f', close: () => {}, today: DAY })), '');
});

test('끝낼 때 바: + 다음 할 일 only with the switch on, a writable store and a top-level task', () => {
  const t = task('t1', { title: '장보기', status: 'done' });
  const bar = (store: TuStore, afterWrite: boolean) => renderToStaticMarkup(React.createElement(FinishBar, {
    store, target: { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op' } }, afterWrite, end: () => {}, engaged: () => {}, notice: () => {} }));
  assert.match(bar(makeStore([t]), true), /data-v4-finish-next="">\+ 다음 할 일</);
  assert.doesNotMatch(bar(makeStore([t]), false), /다음 할 일/);
  assert.doesNotMatch(bar(makeStore([t], { readOnly: true }), true), /다음 할 일/);
  assert.doesNotMatch(bar(makeStore([{ ...t, parent_id: 'x' }]), true), /다음 할 일/);
});

test('wiring: the sheet lives in D4Snackbar\'s lazy chunk; the event file has no imports', () => {
  const root = path.resolve(__dirname, '../../../../..');
  const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  const snackbar = src('components/flow/task-unit/today/D4Snackbar.tsx');
  assert.match(snackbar, /<NextTaskHost store=\{store\} \/>/);
  assert.match(snackbar, /openNextTask\(nextFrom\)/);
  assert.doesNotMatch(src('components/flow/task-unit/today/after/next-task-event.ts'), /^import /m);
  for (const f of ['components/flow/task-unit/today/TuToday.tsx', 'components/flow/task-unit/today/preview-context.ts', 'components/flow/task-unit/line/TuLine.tsx'])
    assert.doesNotMatch(src(f), /after\/(AfterSection|NextTaskSheet)|actions\/next-task/, f);
});
