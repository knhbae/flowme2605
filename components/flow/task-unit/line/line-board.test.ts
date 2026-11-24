import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BOARD_LABEL, boardKeys } from '../../../../lib/flow/task-unit/compute/line-input';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { LineBoard, nextCell } = req('./LineBoard') as typeof import('./LineBoard');
const noop = () => {};
const board = (keys: string[]) => renderToStaticMarkup(React.createElement(LineBoard, {
  label: '이 줄에서 할 수 있는 것', done: noop,
  items: keys.map(key => ({ key, label: BOARD_LABEL[key as keyof typeof BOARD_LABEL] ?? key, value: key === 'date' ? '오늘' : undefined, onClick: noop })) }));
const cells = (html: string) => [...html.matchAll(/data-board-key="([^"]+)"/g)].map(m => m[1]);

test('줄 쓰기 v2.1 board: 완료 is always last; three choices or fewer make one row, more make two', () => {
  const after = board(boardKeys({ kind: 'task', above: true, folder: null }));
  assert.deepEqual(cells(after), ['sub', 'memo', 'folder', 'date', 'repeat', 'more', 'done']);
  assert.match(after, /data-rows="2"/);
  assert.match(after, /grid-template-columns:repeat\(4, minmax\(0, 1fr\)\)/, 'seven cells: two rows of four (never a third row)');
  assert.match(after, /더.보기/);
  assert.match(after, /→ 하위로/);
  assert.match(after, /<small[^>]*>오늘<\/small>/, 'the value sits under its button');
  const sub = board(boardKeys({ kind: 'sub', above: true, folder: null }));
  assert.deepEqual(cells(sub), ['up', 'memo', 'date', 'more', 'done']);
  assert.match(sub, /data-rows="2"/);
  const memo = board(boardKeys({ kind: 'memo', above: true, folder: null }));
  assert.deepEqual(cells(memo), ['task', 'done']);
  assert.match(memo, /할 일로/);
});

test('physical keyboard (11/24 19:3x): the board under the line is one row with its keys; arrows move between cells', () => {
  const html = renderToStaticMarkup(React.createElement(LineBoard, { label: '이 줄에서 할 수 있는 것', done: noop, inline: true, doneHint: 'Esc',
    items: [{ key: 'sub', label: '→ 하위로', hint: 'Tab', onClick: noop }, { key: 'memo', label: '메모', hint: 'Ctrl+M', onClick: noop },
      { key: 'date', label: '날짜', value: '오늘', onClick: noop }] }));
  assert.match(html, /data-board-inline=""/); assert.match(html, /data-rows="1"/);
  assert.deepEqual([...html.matchAll(/<kbd[^>]*>([^<]+)<\/kbd>/g)].map(m => m[1]), ['Tab', 'Ctrl+M', 'Esc']);
  assert.match(html, /aria-keyshortcuts="Control\+M"/);
  assert.doesNotMatch(board(['sub', 'memo']), /<kbd/, 'the on-screen keyboard board shows no keys');
  // Seven cells in two rows of four: → moves on, ↓ goes four on, nothing past either end.
  assert.deepEqual([nextCell(0, 'ArrowRight', 7, 4), nextCell(1, 'ArrowDown', 7, 4), nextCell(5, 'ArrowUp', 7, 4), nextCell(6, 'ArrowRight', 7, 4),
    nextCell(0, 'ArrowLeft', 7, 4), nextCell(3, 'ArrowDown', 7, 4), nextCell(2, 'Enter', 7, 4)], [1, 5, 1, 6, 0, 6, null]);
});

test('자동 완성 (11/24): up to three earlier titles sit in their own row above the buttons', () => {
  const html = renderToStaticMarkup(React.createElement(LineBoard, { label: '이 줄에서 할 수 있는 것', done: noop,
    items: [{ key: 'date', label: '날짜', onClick: noop }],
    chips: ['장보기', '장보기 목록 정리'].map(title => React.createElement('button', { key: title, type: 'button', 'data-line-suggest': '' }, title)) }));
  assert.match(html, /data-board-chips=""/);
  assert.ok(html.indexOf('data-board-chips') < html.indexOf('data-board-key="date"'), 'above the buttons');
  assert.equal([...html.matchAll(/data-line-suggest=""/g)].length, 2);
  assert.doesNotMatch(board(['date']), /data-board-chips/, 'no row without suggestions');
});

test('폴더 판 다른 폴더 (11/24): one field finds folders by the engine (초성 too) or names a new one', () => {
  const { FolderPick } = req('./FolderPick') as typeof import('./FolderPick');
  const folders = [{ id: 'a', title: '회사', deleted_at: null }, { id: 'b', title: '장보기', deleted_at: null }, { id: 'c', title: '운동', deleted_at: null }] as never[];
  const html = renderToStaticMarkup(React.createElement(FolderPick, { folders, lastUsed: new Map(), value: null, choose: noop, create: noop }));
  assert.match(html, /폴더 찾기 · 새 폴더 이름/); assert.match(html, /폴더 없음/);
  assert.deepEqual([...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(m => m[1]), ['폴더 없음', '회사', '장보기', '운동']);
});
