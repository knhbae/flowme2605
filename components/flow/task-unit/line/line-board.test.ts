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

test('줄 쓰기 v2.1 board: 완료 is always last; one row of buttons (it scrolls sideways, 총괄 11/25)', () => {
  const after = board(boardKeys({ kind: 'task', above: true, folder: null }));
  assert.deepEqual(cells(after), ['sub', 'memo', 'folder', 'date', 'repeat', 'more', 'done']);
  assert.match(after, /data-rows="1"/);
  assert.doesNotMatch(after, /grid-template-columns/, 'no grid of rows');
  assert.match(after, /더.보기/);
  assert.match(after, /→ 하위로/);
  assert.match(after, /<small[^>]*>오늘<\/small>/, 'the value sits under its button');
  const sub = board(boardKeys({ kind: 'sub', above: true, folder: null }));
  assert.deepEqual(cells(sub), ['up', 'memo', 'date', 'more', 'done']);
  assert.match(sub, /data-rows="1"/);
  const memo = board(boardKeys({ kind: 'memo', above: true, folder: null }));
  assert.deepEqual(cells(memo), ['task', 'done']);
  assert.match(memo, /할 일로/);
});

test('편집 도구는 일반 줄과 하위 줄의 메모 변환 동작을 메모로 전환으로 표시한다', () => {
  for (const kind of ['task', 'sub'] as const) {
    const html = board(boardKeys({ kind, above: true, folder: null }));
    assert.match(html, /data-board-key="memo"[^>]*><span[^>]*>메모로 전환<\/span>/);
  }
});

test('ux-eval 12/9 real phone: the cells scroll in their own strip; 완료 sits after it and covers no cell', () => {
  const html = board(['date', 'time', 'memo', 'detail']);
  const strip = html.indexOf('data-board-cells=""'), done = html.indexOf('data-board-key="done"');
  assert.ok(strip > html.indexOf('data-board-row=""') && strip < html.indexOf('data-board-key="date"'), 'the strip holds the cells');
  // 완료 is a sibling of the strip (the strip's </div> comes before it), not a cell inside it.
  assert.match(html.slice(html.indexOf('data-board-key="detail"'), done), /<\/button><\/div><button/);
  const fs = req('node:fs') as typeof import('node:fs');
  const css = fs.readFileSync(req.resolve('./LineBoard.module.css'), 'utf8');
  assert.match(css, /\.board:not\(\.inline\) \.cells \{ flex: 1 1 auto; min-width: 0; display: flex; gap: 8px; overflow-x: auto;/);
  assert.match(css, /\.board:not\(\.inline\) \.done \{ flex: none; min-width: 64px;/);
  assert.doesNotMatch(css, /position: sticky/, '완료 no longer floats over the cells');
  assert.match(css, /\.cells \{ display: contents; \}/, 'the inline board keeps its wrapping row');
  // QA 12/9 FIX 2: a small value ('위 할 일과 같이') never widens its cell, so 더 보기 stays inside a 360px strip.
  assert.match(css, /\.board:not\(\.inline\) \.cell \.value \{ width: 0; min-width: 100%; \}/);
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

// 폴더 고르기 v1 (12/1): the shared 칩 줄 and 찾기 창 (FolderPicker) replace the 11/24 FolderPick.
const pf = (id: string, title: string, sort_key: string, more: Record<string, unknown> = {}) =>
  ({ id, title, sort_key, parent_id: null, pinned: false, closed_on: null, deleted_at: null, color: null, ...more });
const pickerFolders = [pf('a', '회사', 'B'), pf('b', '장보기', 'C'), pf('c', '운동', 'A', { pinned: true }), pf('d', '개발', 'A', { parent_id: 'a' }),
  pf('e', '자격증', 'D', { closed_on: '2026-11-01' })] as never[];
const pickerTasks = [{ folder_id: 'b', updated_at: '2026-11-30T09:00:00Z', deleted_at: null }, { folder_id: 'a', updated_at: '2026-11-30T08:00:00Z', deleted_at: null }];
const texts = (html: string, attr: string) => [...html.matchAll(new RegExp('<button[^>]*' + attr + '[^>]*>(.*?)</button>', 'g'))].map(m => m[1].replace(/<[^>]+>/g, ''));

test('폴더 고르기 칩 줄: [기본값 ✓] [최근] [폴더 없음] [찾기…]; ✓ only on the line’s folder', () => {
  const { FolderChipRow, chipsFor } = req('./FolderPicker') as typeof import('./FolderPicker');
  const order = chipsFor(pickerFolders, pickerTasks, 'c');
  assert.deepEqual(order, ['c', 'b', 'a', null]);
  const html = renderToStaticMarkup(React.createElement(FolderChipRow, { folders: pickerFolders, order, value: 'c', choose: noop, find: noop }));
  assert.deepEqual(texts(html, 'data-folder-chip='), ['운동', '장보기', '회사', '폴더 없음']);
  assert.deepEqual(texts(html, 'data-folder-find'), ['찾기…']);
  assert.equal([...html.matchAll(/aria-pressed="true"/g)].length, 1);
  assert.match(html, /data-folder-chip="c"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-folder-chip="c"/);
  const none = renderToStaticMarkup(React.createElement(FolderChipRow, { folders: pickerFolders, order: chipsFor(pickerFolders, pickerTasks, null), value: null, choose: noop, find: noop }));
  assert.deepEqual(texts(none, 'data-folder-chip='), ['폴더 없음', '장보기', '회사'], 'a date head: 폴더 없음 first, then 최근');
});

test('폴더 고르기 찾기 창: one field (찾기 · 새 폴더 이름), 최근 then 모든 폴더 in 폴더 탭 order, sub-folders indented, 끝낸 폴더 folded', () => {
  const { FolderFind } = req('./FolderPicker') as typeof import('./FolderPicker');
  const html = renderToStaticMarkup(React.createElement(FolderFind, { folders: pickerFolders, tasks: pickerTasks, value: 'a', title: '어느 폴더에 쓸까요',
    mode: 'inline', pick: noop, close: noop }));
  assert.match(html, /placeholder="폴더 찾기 · 새 폴더 이름"/);
  assert.match(html, /최근.*모든 폴더/s);
  // 자세히·옮기기 v1 (9): 최근 are rows (current ✓), the folders written in last, then 폴더 없음.
  assert.deepEqual(texts(html, 'data-folder-recent='), ['장보기', '회사✓', '폴더 없음']);
  assert.deepEqual(texts(html, 'data-folder-row='), ['폴더 없음', '운동📌', '회사✓', '개발', '장보기'], '📌 first, then sort_key; 개발 under 회사');
  assert.deepEqual(texts(html, 'data-folder-closed-toggle'), ['끝낸 폴더 1 ▾']);
  assert.doesNotMatch(html, /autofocus/i, 'no focus on render (the phone keeps its keyboard down)');
  const sheet = renderToStaticMarkup(React.createElement(FolderFind, { folders: pickerFolders, tasks: pickerTasks, title: '2개를 폴더로 옮기기', sub: '날짜는 그대로예요.',
    allowNone: false, pick: noop, close: noop }));
  assert.match(sheet, /role="dialog" aria-modal="true" aria-label="2개를 폴더로 옮기기"/);
  assert.match(sheet, /날짜는 그대로예요\./);
  assert.ok(!texts(sheet, 'data-folder-row=').includes('폴더 없음'), '폴더 없음 left out when it is not allowed');
});

test('옮기기 시트 다른 폴더로 (폴더 고르기 v1): preview accounts get the 칩 줄 with the task’s folder ✓; others keep the folded list', () => {
  const { FolderChooser } = req('./FolderPicker') as typeof import('./FolderPicker');
  const store = { readOnly: false, deviceId: 'device-1', getFolders: () => pickerFolders, getTasks: () => pickerTasks } as never;
  const html = renderToStaticMarkup(React.createElement(FolderChooser, { store, folders: pickerFolders, tasks: pickerTasks, value: 'a', def: 'a',
    choose: noop, title: '어느 폴더로 옮길까요' }));
  assert.deepEqual(texts(html, 'data-folder-chip='), ['회사', '장보기', '폴더 없음'], 'the current folder first (✓), then 최근 without it');
  assert.match(html, /data-folder-chip="a"[^>]*aria-pressed="true"/);
  const { MoveSheet } = req('../today/MoveSheet') as typeof import('../today/MoveSheet');
  const when = { do_unit: 'day', do_date: '2026-12-01', do_time: null } as never;
  const base = { title: '보고서', when, mode: 'move' as const, folders: pickerFolders, direct: noop, choose: noop, chooseFolder: noop, close: noop };
  assert.match(renderToStaticMarkup(React.createElement(MoveSheet, base)), /<details><summary>다른 폴더로 옮기기<\/summary>/);
  const lazy = renderToStaticMarkup(React.createElement(MoveSheet, { ...base, preview: true, store, current: 'a' }));
  assert.match(lazy, /data-move-folder=""><h3>다른 폴더로 옮기기<\/h3>/);
  assert.doesNotMatch(lazy, /<details>/);
});
