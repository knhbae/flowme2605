import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { continueOps, continuedCommand } from '../../../../lib/flow/task-unit/compute/continue-day';
import { continueNote } from '../../../../lib/flow/task-unit/compute/task-detail';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { ContinueSheet, ContinuedTrace, FolderViewSheet } = req('./ContinueParts') as typeof import('./ContinueParts');

const today = '2026-11-25';
function openStore() {
  return createTuStore({
    owner: 'continue-parts-test',
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    now: () => Date.parse(today + 'T12:00:00Z'),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    tabs: {},
  });
}

test('ContinueSheet renders title, note, and quick day choices', async () => {
  const store = await openStore();
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '책 읽기', sort_key: 'A', do_unit: 'day', do_date: today });
    await store.commitOps([{ kind: 'task.set', id, base: store.getTask(id)!.seq, opId: 'p1', at: Date.now(), group: 'done', value: { status: 'open', percent: 40, done_on: null } }]);
    const note = continueNote(store.getTask(id)!, store.getDayRecords(id), today);
    assert.equal(note, '40%까지');
    const html = renderToStaticMarkup(React.createElement(ContinueSheet, { store, id, note, close: () => {}, run: () => {} }));
    assert.ok(html.includes('data-v4-continue-sheet=""'));
    assert.ok(html.includes('책 읽기 · 40%까지 했어요. 이어 할 날을 고르세요.'));
    assert.ok(html.includes('data-v4-continue-day="tomorrow"'));
    assert.ok(html.includes('data-v4-continue-day="after"'));
    assert.ok(html.includes('data-v4-continue-day="monday"'));
    assert.ok(html.includes('data-v4-continue-day="pick"'));
  } finally { store.close(); }
});

test('ContinuedTrace renders undo button while undoable and 보기 otherwise', async () => {
  const store = await openStore();
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '보고서 쓰기', sort_key: 'A', do_unit: 'day', do_date: today });
    await store.commitOps([{ kind: 'task.set', id, base: store.getTask(id)!.seq, opId: 'p2', at: Date.now(), group: 'done', value: { status: 'open', percent: 60, done_on: null } }]);
    const row = store.getTask(id)!;
    const ops = checkCommand(continueOps(row, { do_unit: 'day', do_date: addDays(today, 1), do_time: null }, today, null));
    await store.commitOps(ops);
    const rec = store.getDayRecords(id).find(r => r.day === today && !r.deleted_at)!;
    continuedCommand.set(id, ops[0].opId);
    const withUndo = renderToStaticMarkup(React.createElement(ContinuedTrace, { store, entries: [{ title: row.title, record: rec }], go: () => {}, today }));
    assert.ok(withUndo.includes('data-v4-continued="' + id + '"'));
    assert.ok(withUndo.includes('보고서 쓰기 · 11/26(목)에 이어서'));
    assert.ok(withUndo.includes('60%까지'));
    assert.ok(withUndo.includes('data-v4-continued-undo=""'));
    continuedCommand.drop(id);
    const withoutUndo = renderToStaticMarkup(React.createElement(ContinuedTrace, { store, entries: [{ title: row.title, record: rec }], go: () => {}, today }));
    assert.ok(!withoutUndo.includes('data-v4-continued-undo=""'));
    assert.ok(withoutUndo.includes('보기 ›'));
  } finally { store.close(); }
});

test('FolderViewSheet renders 정리하기, sort options, and 끝난 폴더 보기', () => {
  const html = renderToStaticMarkup(React.createElement(FolderViewSheet, {
    readOnly: false, sort: '순서', completed: false, hasCompleted: true,
    onOrganize: () => {}, onSort: () => {}, onToggleCompleted: () => {}, close: () => {},
  }));
  assert.ok(html.includes('data-v4-folder-view=""'));
  assert.ok(html.includes('data-v4-organize=""'));
  assert.ok(html.includes('정렬: 순서'));
  assert.ok(html.includes('끝난 폴더 보기'));
});
