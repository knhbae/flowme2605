import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LINK_MARK_LABEL, linkMarkText, occurrenceHasLinks, taskHasLinks } from '../../../../../lib/flow/task-unit/compute/link-mark';
import { buildTaskBlocks } from '../../../../../lib/flow/task-unit/compute/today-window';
import { getBlock } from '../../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuTask } from '../../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { DayBlock } = req('../DayBlock') as typeof import('../DayBlock');
const { PreviewContext } = req('../preview-context') as typeof import('../preview-context');

const TODAY = '2026-12-02';
const LINKS = { links: [{ url: 'https://eclass.school.ac.kr/assign/2931', label: '기말 과제' }] };

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

const mkRec = (task_id: string, day: string, over: Partial<TuDayRecord> = {}): TuDayRecord => ({
  task_id, day, percent: null, amount: null, started_at: null, done_kind: null, moved_to: null,
  moved_unit: null, late_days: null, memo: null, do_time: null, done_subtask_ids: null, source: 'user',
  ext: {}, at_ms: null, device_id: null, deleted_at: null, seq: 1,
  created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z',
  ...over,
});

function makeStore(tasks: TuTask[], records: readonly TuDayRecord[] = []): TuStore {
  return {
    deviceId: 'device-1', readOnly: false,
    getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: (id: string) => records.filter(r => r.task_id === id),
    getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [],
    subscribe: () => () => {}, subscribeTask: () => () => {}, commitOps: async () => {},
  } as unknown as TuStore;
}

test('taskHasLinks / occurrenceHasLinks: valid links only; a round\'s own list (even empty) wins', () => {
  assert.equal(taskHasLinks(mkTask('a', 'x', { own_values: LINKS })), true);
  assert.equal(taskHasLinks(mkTask('a', 'x', { own_values: { links: [{ url: 'javascript:x' }] } })), false);
  assert.equal(taskHasLinks(mkTask('a', 'x')), false);
  assert.equal(taskHasLinks(undefined), false);
  assert.equal(occurrenceHasLinks({ own_values: LINKS }, undefined), true);
  assert.equal(occurrenceHasLinks({ own_values: LINKS }, { ext: { own_values: { links: [] } } }), false);
  assert.equal(occurrenceHasLinks({ own_values: null }, { ext: { own_values: LINKS } }), true);
  assert.equal(linkMarkText(true), '· 🔗');
  assert.equal(linkMarkText(false), '🔗');
});

test('today list: a task with links ends its preview meta line with 🔗 (label 링크 있음, not a button); non-preview unchanged', () => {
  const linked = mkTask('t-link', '과제 제출', { own_values: LINKS });
  const both = mkTask('t-both', '기획안', { percent: 35, own_values: { goal: { target: 100, unit: '%' }, ...LINKS } });
  const plain = mkTask('t-plain', '이메일 답장');
  const tasks = [linked, both, plain];
  const store = makeStore(tasks, [mkRec('t-both', '2026-11-30', { percent: 15 }), mkRec('t-both', '2026-12-01', { percent: 35 })]);
  const block = getBlock(buildTaskBlocks(tasks, [], TODAY), 'day', TODAY);
  const renderDay = (preview: boolean) => renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: preview },
      React.createElement(DayBlock, {
        block, today: TODAY, store, menu: () => {}, menuBlock: null, childOf: null, memoId: null, onMemoClose: () => {},
        editing: () => {}, heldIds: new Set<string>(), conflicts: new Map(), showHeld: () => {}, choose: () => {},
        moveGroup: () => {}, showBlank: false,
      })),
  );
  const html = renderDay(true);
  const marks = html.match(/<span role="img" aria-label="링크 있음" data-v4-link-mark="">[^<]*<\/span>/g) ?? [];
  assert.equal(marks.length, 2, html);
  assert.ok(marks.includes('<span role="img" aria-label="' + LINK_MARK_LABEL + '" data-v4-link-mark="">🔗</span>'), 'alone: no leading dot');
  assert.ok(marks.includes('<span role="img" aria-label="링크 있음" data-v4-link-mark="">· 🔗</span>'), 'after the record meta');
  assert.ok(html.includes('data-v4-record-meta="">35% · 3일째</span><span role="img" aria-label="링크 있음" data-v4-link-mark="">· 🔗</span></div>'),
    'the mark comes last on the meta line, after the record meta');
  assert.ok(!renderDay(false).includes('data-v4-link-mark'), 'non-preview accounts show no mark');
});
