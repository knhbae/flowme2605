import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BOARD_LABEL, boardKeys } from '../../../../lib/flow/task-unit/compute/line-input';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { LineBoard } = req('./LineBoard') as typeof import('./LineBoard');
const noop = () => {};
const board = (keys: string[]) => renderToStaticMarkup(React.createElement(LineBoard, {
  label: '이 줄에서 할 수 있는 것', done: noop,
  items: keys.map(key => ({ key, label: BOARD_LABEL[key as keyof typeof BOARD_LABEL] ?? key, value: key === 'date' ? '오늘' : undefined, onClick: noop })) }));
const cells = (html: string) => [...html.matchAll(/data-board-key="([^"]+)"/g)].map(m => m[1]);

test('줄 쓰기 v2.1 board: 완료 is always last; three choices or fewer make one row, more make two', () => {
  const after = board(boardKeys({ kind: 'task', above: true, folder: null }));
  assert.deepEqual(cells(after), ['sub', 'memo', 'folder', 'date', 'repeat', 'done']);
  assert.match(after, /data-rows="2"/);
  assert.match(after, /→ 하위로/);
  assert.match(after, /<small[^>]*>오늘<\/small>/, 'the value sits under its button');
  const sub = board(boardKeys({ kind: 'sub', above: true, folder: null }));
  assert.deepEqual(cells(sub), ['up', 'memo', 'date', 'done']);
  assert.match(sub, /data-rows="1"/);
  assert.match(sub, /grid-template-columns:repeat\(4, minmax\(0, 1fr\)\)/);
  const memo = board(boardKeys({ kind: 'memo', above: true, folder: null }));
  assert.deepEqual(cells(memo), ['task', 'done']);
  assert.match(memo, /할 일로/);
});
