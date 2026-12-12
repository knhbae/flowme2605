import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuHeldCommand, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { OVERDUE_SAVE_FAILED } from '../../../../lib/flow/task-unit/compute/overdue';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
(globalThis as { React?: typeof React }).React = React;
const { SaveSheet } = req('./SaveSheet') as typeof import('./SaveSheet');
const { D4Snackbar, rejectedMoveNotice } = req('./D4Snackbar') as typeof import('./D4Snackbar');
const noop = () => () => {};
const store = {
  owner: 'synthetic', deviceId: 'd', subscribe: noop, subscribeStatus: noop, getDayMemoDrafts: () => [],
  getStatus: () => ({ state: 'failed', count: 1 }), getHeld: () => [], getOccurrences: () => [],
  getTask: () => undefined, getTasks: () => [], getDayRecords: () => [], getRecordNotes: () => [],
  getPendingIds: () => new Set(), getRejected: () => new Map(), canUndoCommand: () => true,
} as unknown as TuStore;

test('a rejection is visible without the panel or its original snack, and only replaces its own undo', () => {
  const shown = { text: '오늘로 옮겼어요', n: 1, undo: { firstOpId: 'a' } };
  const draw = (current: typeof shown | null, id: string) => renderToStaticMarkup(React.createElement(D4Snackbar, {
    store, view: noop, today: '2026-12-12', initialShown: rejectedMoveNotice(current, id, OVERDUE_SAVE_FAILED, 2),
  }));
  for (const current of [null, shown]) {
    const html = draw(current, 'a');
    assert(html.includes(OVERDUE_SAVE_FAILED));
    assert.doesNotMatch(html, /되돌리기|오늘로 옮겼어요/);
  }
  const late = draw(shown, 'earlier');
  assert(late.includes(OVERDUE_SAVE_FAILED));
  assert.match(late, /오늘로 옮겼어요/);
  assert.match(late, /되돌리기/);
  assert.deepEqual(rejectedMoveNotice(shown, 'earlier', OVERDUE_SAVE_FAILED, 2).undo, shown.undo);
});

test('consecutive rejected moves show one error line', () => {
  const first = rejectedMoveNotice(null, 'a', OVERDUE_SAVE_FAILED, 1);
  const next = rejectedMoveNotice(first, 'b', OVERDUE_SAVE_FAILED, 2);
  const html = renderToStaticMarkup(React.createElement(D4Snackbar, {
    store, view: noop, today: '2026-12-12', initialShown: next,
  }));
  assert.equal(html.split(OVERDUE_SAVE_FAILED).length - 1, 1);
  assert.equal(next.rejectedMoveId, 'b');
});

test('저장 상태 explains a held side edit and preserves its copyable place', () => {
  const held: TuHeldCommand = { cmdId: 'card', heldAt: 1, reason: 'move-rejected', ops: [
    { kind: 'task.set', group: 'extra', id: 't', opId: 'edit', at: 1, base: 1, value: {own_values: {place: '도서관'}} },
  ] };
  const html = renderToStaticMarkup(React.createElement(SaveSheet, {
    store: {...store, getHeld: () => [held]}, open: true, setOpen: noop,
  }));
  assert.match(html, /날짜를 옮기지 못해 함께 바꾼 내용을 이 기기에 보관했어요/);
  assert.match(html, /도서관/);
  assert.match(html, /글로 복사/);
  assert.doesNotMatch(html, /다시 시도/);
});
