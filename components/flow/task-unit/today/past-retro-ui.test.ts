// 다음 묶음 F②·F③ (next-batch-v2.1): in 지난 날 a done task's line opens its record window (a 하위 opens the window of the task
// above with '✓ 하위 · 끝낸 날 한 줄'), and a line written on a later day stays on the done day with a small 'M/D에 덧붙임'.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecordNote } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { appendedOn, appendedText } from './record/record-window';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { PastDays } = req('./PastDays') as typeof import('./PastDays');

const TODAY = '2026-12-08';
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: '2026-12-07', do_time: null, memo: null, status: 'open', percent: 0, done_on: null,
  due_date: null, wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false,
  repeat_from: null, origin: null, own_values: null, seq: 1,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over,
});
const note = (id: string, day: string, fields: Record<string, string>, updated_at: string): RecordNote => ({
  target_type: 'task', target_id: id, day, fields, version: 'v1', device_id: 'd', at_ms: 0, seq: 1, created_at: updated_at, updated_at, deleted_at: null,
});

function fixture() {
  const tasks = [
    task('p', '발표 자료 만들기', { do_unit: 'none', do_date: null, ext: { ongoing: { mode: 'active', started_on: '2026-12-05', active_since: '2026-12-05' } } }),
    task('a', '자료 조사', { parent_id: 'p', do_unit: 'none', do_date: null, status: 'done', percent: 100, done_on: '2026-12-07' }),
    task('m', '회의록 공유', { status: 'done', percent: 100, done_on: '2026-12-07' }),
  ];
  // the sub's line was written the next morning; the other one on the day it ended
  const notes = [
    note('a', '2026-12-07', { feel: 'easy', note: '출처 세 곳 대조' }, '2026-12-08T05:00:00.000Z'),
    note('m', '2026-12-07', { note: '팀 채널에 올림' }, '2026-12-07T05:00:00.000Z'),
  ];
  const store = {
    owner: 'u', deviceId: 'd1', readOnly: false,
    getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: () => [], getRecordNotes: () => notes, getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [],
    getConflicts: () => [], getTimeBlocks: () => [], subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {},
    setDone: async () => {}, commitOps: async () => {}, endEdit: () => {},
  } as unknown as TuStore;
  return { store, tasks, notes };
}
const render = (mode: 'all' | 'done') => {
  const fx = fixture();
  return renderToStaticMarkup(React.createElement(PastDays, {
    store: fx.store, tasks: fx.tasks, today: TODAY, overdue: 0, openOverdue: () => {}, history: new Map(), memos: new Map(),
    percentOn: () => null, initialMode: mode,
  }));
};

test('F③ appendedOn: the later day a done day\'s line was written; same day or no line → nothing', () => {
  const { notes } = fixture();
  const data = { getRecordNotes: () => notes };
  assert.equal(appendedOn(data, 'a', '2026-12-07'), '2026-12-08');
  assert.equal(appendedOn(data, 'm', '2026-12-07'), null);
  assert.equal(appendedOn(data, 'x', '2026-12-07'), null);
  assert.equal(appendedOn(data, 'a', null), null);
  assert.equal(appendedText(appendedOn(data, 'a', '2026-12-07')), '12/8에 덧붙임');
});

test('F②·F③ [모두]: the done line is a button to the record window; a later line says 12/8에 덧붙임 before the task above', () => {
  const html = render('all');
  assert.match(html, /<button[^>]*data-v4-done-note="a"[^>]*>수월 · 출처 세 곳 대조</);
  assert.match(html, /<button[^>]*data-v4-done-note="m"[^>]*>팀 채널에 올림</);
  assert.match(html, /data-v4-past-sub-parent="p"[^>]*><span data-v4-done-added="">12\/8에 덧붙임<\/span> · <span>↳ 발표 자료 만들기<\/span>/);
  assert.equal(html.split('data-v4-done-added').length - 1, 1, 'only the line written later is marked');
});

test('F②·F③ [끝낸 것만]: the row shows 12/8에 덧붙임 and a task row opens the record window', () => {
  const html = render('done');
  assert.match(html, /data-v4-done-note="a">수월 · 출처 세 곳 대조</);
  assert.match(html, /data-v4-done-added="">12\/8에 덧붙임</);
  const src = fs.readFileSync(path.join(__dirname, 'PastDays.tsx'), 'utf8');
  assert.ok(src.includes("item.target.kind === 'task' ? setRetro(item.target.id) : openDoneDetail(item)"), 'task rows open the window, repeats keep 자세히');
  assert.ok(src.includes('<RecordSheetFor store={store} id={retro} close={() => setRetro(null)} />'));
});
