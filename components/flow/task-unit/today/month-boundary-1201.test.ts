import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { RenderBlock } from './DayBlock';

// Codex 11/30 month-boundary check: on 12/1 the '12월 안에' tasks move up to '이번 달 안에';
// the 12월 bucket below must point up ("위에 N개 ↑") on PC too, not say "비어 있음".
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { V4Days } = req('./V4Days') as typeof import('./V4Days');

const DEC1 = '2026-12-01';

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DEC1, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

const makeStore = (tasks: TuTask[]): TuStore => ({
  deviceId: 'device-1', readOnly: false, getFolders: () => [], getTasks: () => tasks,
  getTask: (id: string) => tasks.find(t => t.id === id), getDayRecords: () => [], getRepeats: () => [],
  getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [], subscribe: () => () => {},
}) as unknown as TuStore;

const makeRender = (store: TuStore): RenderBlock => (block, options = {}) => React.createElement('section', {
  'data-test-block': (block.unit ?? 'day') + '/' + (block.date ?? ''), store,
} as Record<string, unknown>,
options.v4?.head && !options.v4.hideHead ? React.createElement('h2', null, options.v4.head) : null,
block.unfiled.filter(l => !l.depth).map(l => React.createElement('div', { key: l.task.id }, l.task.title)),
// 머리 3단계 v2: today's period fold row sits in today's block (beforeDone).
options.v4?.beforeDone ?? null);

function renderOn(today: string, tasks: TuTask[], phone: boolean) {
  const store = makeStore(tasks);
  return renderToStaticMarkup(React.createElement(V4Days, {
    today, start: today, end: '2027-02-28', repeatEnd: '2026-12-31',
    blocks: buildTaskBlocks(tasks, [], today), render: makeRender(store),
    repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(),
    remainingToday: 0, dayOptions: () => ({}), phone,
  }));
}

const decTasks = [
  mkTask('m1', '연말 자료 정리', { do_unit: 'month', do_date: '2026-12-01' }),
  mkTask('m2', '다음 분기 준비', { do_unit: 'month', do_date: '2026-12-01', folder_id: 'folder-work' }),
];

// 오늘 화면 정리 3 (12/5): the '12월 남은 날 · 위에 N개 ↑' row is noise; an empty month row is not shown on PC or phone.
test('12/1 PC and phone: the empty 12월 bucket below is not shown (no 위에 N개 ↑, no 비어 있음); the month tasks stay above', () => {
  for (const phone of [false, true]) {
    const html = renderOn(DEC1, decTasks, phone);
    assert.ok(!html.includes('data-v4-bucket="2026-12-01"'), 'no 12월 남은 날 row');
    assert.ok(!html.includes('data-v4-bucket-above'), 'no above marker');
    assert.ok(!/위에 (<!-- -->)?\d/.test(html));
    assert.ok(!html.includes('비어 있음'));
    assert.match(html, /data-v4-row="long-periods"/, 'the separate month fold still holds them');
  }
});

test('11/30 PC: before the month starts, the 12월 bucket still holds the two tasks (no above marker)', () => {
  const pc = renderOn('2026-11-30', decTasks, false);
  const bucket = pc.split('data-v4-bucket="').find(x => x.startsWith('2026-12-01')) ?? '';
  assert.ok(!bucket.includes('data-v4-bucket-above'));
});

test('midnight: the frozen layout follows a new day unless a text field is focused (a focused button no longer holds the old day)', () => {
  const src = fs.readFileSync(path.join(__dirname, 'V4Days.tsx'), 'utf8');
  assert.ok(src.includes('(frozen.current.today !== layoutNow.today && !typingNow)'));
  assert.ok(src.includes('document.activeElement instanceof HTMLTextAreaElement'));
});
