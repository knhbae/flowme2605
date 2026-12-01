// V12-3/7: the past view — edits in place, dates only in 밀린 일, a past day's new task is created done on that day.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { isLate } from '../../../../lib/flow/task-unit/compute/workspace';
import { pastDated } from '../../../../lib/flow/task-unit/compute/task-detail';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { newTaskPlace } from '../../../../lib/flow/task-unit/actions/placement';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { createdTaskIds } = req('../line/split-merge') as typeof import('../line/split-merge');
const { LineMenuV4 } = req('./LineMenu') as typeof import('./LineMenu');

const today = '2026-11-22', past = '2026-11-19';
async function open() {
  const owner = 'v12-past', backend = new TuMemoryBackend([owner]);
  return createTuStore({owner, database: memoryDatabase({durable: true}), autoSync: false, tabs: {},
    open: {exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, schemaVersion: 1, settings: {}},
    storage: {getItem: () => null, setItem: () => {}, removeItem: () => {}}, transport: async r => backend.handle(owner, r), wait: async () => {}});
}

test('past-dated: a day before today (day unit only) is changed only in 밀린 일', () => {
  assert.equal(pastDated({do_unit: 'day', do_date: past}, today), true);
  assert.equal(pastDated({do_unit: 'day', do_date: today}, today), false);
  assert.equal(pastDated({do_unit: 'week', do_date: '2026-11-16'}, today), false);
  assert.equal(pastDated({do_unit: 'none', do_date: null}, today), false);
});

test('created tasks of a commit: only task.put ops', () => {
  const id = newTaskId();
  assert.deepEqual(createdTaskIds([{kind: 'task.put', id, opId: newOpId(), at: 1, row: {title: 'x', do_unit: 'day', sort_key: 'A', do_date: past}},
    {kind: 'task.set', id: 'other', group: 'title', value: {title: 'y'}, base: 1, at: 1, opId: newOpId()}]), [id]);
});

test('a task written on a past day is done on that day (not in 밀린 일); unticking sends it to 밀린 일', async () => {
  const s = await open();
  try {
    // TuLineList with createDone: the put, then done on that day.
    const id = newTaskId(), ops = [{kind: 'task.put' as const, id, opId: newOpId(), at: Date.now(),
      row: {...newTaskPlace({do_unit: 'day', do_date: past, folder_id: null, parent_id: null, sort_key: 'M'}), title: '약국 들르기'}}];
    await s.commitOps(ops);
    for (const made of createdTaskIds(ops)) await s.setDone(made, true, past);
    const row = s.getTask(id)! as TuTask;
    assert.deepEqual([row.status, row.done_on, row.do_date], ['done', past, past]);
    assert.equal(isLate(row, today), false, 'not 밀린 일');
    await s.setDone(id, false, today);
    assert.equal(isLate(s.getTask(id)! as TuTask, today), true, 'unticked: 밀린 일');
  } finally { s.close(); }
});

test('⋯ opened from the past view: a note with a link to 밀린 일 instead of the date row; elsewhere unchanged', () => {
  const task = {id: 't', title: '실내화 빨기', parent_id: null, status: 'open', percent: 0, do_unit: 'day', do_date: past, do_time: null, memo: null, origin: null} as unknown as TuTask;
  const props = {task, choose: () => {}, when: () => {}, close: () => {}, today, nextWeek: '2026-11-23', dayLabel: '11월 19일'};
  const pastHtml = renderToStaticMarkup(React.createElement(LineMenuV4, {...props, pastNote: () => {}}));
  assert.match(pastHtml, /날짜는 밀린 일에서 바꿉니다\. <button type="button">밀린 일 열기 ›<\/button>/);
  assert.ok(!pastHtml.includes('data-v4-menu-group="date"'), 'no date row');
  const plain = renderToStaticMarkup(React.createElement(LineMenuV4, props));
  assert.ok(plain.includes('data-v4-menu-group="date"') && !plain.includes('밀린 일 열기'));
  // 묶음 5: 자세히 › sits in the head (the date · folder line), above the tiles and the 옮기기 row.
  assert.ok(plain.indexOf('자세히 ›') < plain.indexOf('data-v4-menu-group="date"'), '자세히 first (V12-6)');
});

test('if marking done fails, the task written on a past day stays open there, in 밀린 일, never lost', async () => {
  const { markCreatedDone } = req('../line/split-merge') as typeof import('../line/split-merge');
  const s = await open();
  try {
    const id = newTaskId(), ops = [{kind: 'task.put' as const, id, opId: newOpId(), at: Date.now(),
      row: {...newTaskPlace({do_unit: 'day', do_date: past, folder_id: null, parent_id: null, sort_key: 'M'}), title: '빠뜨린 일'}}];
    await s.commitOps(ops);
    const failing = {getTask: s.getTask, setDone: async () => { throw Error('offline or refused'); }};
    await markCreatedDone(failing, createdTaskIds(ops), past);
    const row = s.getTask(id)! as TuTask;
    assert.equal(row.deleted_at, null, 'kept');
    assert.deepEqual([row.status, row.do_date], ['open', past]);
    assert.equal(isLate(row, today), true, 'shown in 밀린 일');
    // Offline (no sync, autoSync off): the local store still marks it done on that day.
    await markCreatedDone(s, [id], past);
    assert.deepEqual([s.getTask(id)!.status, s.getTask(id)!.done_on], ['done', past]);
  } finally { s.close(); }
});
