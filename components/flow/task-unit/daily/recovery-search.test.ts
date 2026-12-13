// 자세히·옮기기 v1 (9 폴더 고르기, 10 같은 일 다른 이름): the folder 칩 줄 in the band above the keyboard, 폴더 없음 as the same
// chip, the 찾기 창's 최근 rows, 설정 › 복구 with its three sections, and 찾기 results labelled with their memo kind.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SearchHit } from '../../../../lib/flow/task-unit/compute/search';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const noop = () => {};
const src = (file: string) => fs.readFileSync(path.join(__dirname, file), 'utf8');

const pf = (id: string, title: string, sort_key: string, more: Record<string, unknown> = {}) =>
  ({ id, title, sort_key, parent_id: null, pinned: false, closed_on: null, deleted_at: null, color: null, ...more });
const folders = [pf('a', '회사', 'B'), pf('b', '장보기', 'C'), pf('c', '운동', 'A')] as never[];
const used = [{ folder_id: 'b', updated_at: '2026-11-30T09:00:00Z', deleted_at: null }, { folder_id: 'a', updated_at: '2026-11-30T08:00:00Z', deleted_at: null }];
type El = React.ReactElement<Record<string, unknown>>;
function elements(node: unknown, keep: (el: El) => boolean, out: El[] = []): El[] {
  if (Array.isArray(node)) { for (const n of node) elements(n, keep, out); return out; }
  if (!node || typeof node !== 'object' || !('props' in node)) return out;
  const el = node as El;
  if (keep(el)) out.push(el);
  elements(el.props.children, keep, out);
  return out;
}

test('폴더 칩 줄 in the band: 32px band chips, 폴더 없음 the same chip with an empty-circle dot, one tap picks', () => {
  const { FolderChipRow, chipsFor } = req('../line/FolderPicker') as typeof import('../line/FolderPicker');
  const order = chipsFor(folders, used, 'c');
  const props = { folders, order, value: 'c', band: true, keepFocus: true, label: '폴더 고르기', choose: noop, find: noop };
  const html = renderToStaticMarkup(React.createElement(FolderChipRow, props));
  assert.match(html, /data-folder-band=""/);
  const chips = [...html.matchAll(/<button[^>]*data-folder-chip="([^"]*)"[^>]*>(.*?)<\/button>/g)];
  assert.deepEqual(chips.map(m => m[1]), ['c', 'b', 'a', '']);
  const none = chips[3][0], folder = chips[1][0];
  assert.match(none, /data-folder-dot="none"/, '폴더 없음: the empty-circle dot');
  assert.doesNotMatch(folder, /data-folder-dot/, 'a folder: its filled dot');
  // Same chip: a button that starts with its dot, then the name (only the dot differs).
  for (const chip of [none, folder]) assert.match(chip, /^<button type="button"[^>]*><span[^>]*aria-hidden="true"[^>]*><\/span>[^<]+<\/button>$/);
  // One tap: the chip's click chooses that folder straight away (no second step).
  const picked: (string | null)[] = [];
  const tree = FolderChipRow({ ...props, choose: id => picked.push(id) });
  const buttons = elements(tree, el => el.type === 'button' && 'data-folder-chip' in el.props);
  (buttons.find(b => b.props['data-folder-chip'] === 'b')!.props.onClick as () => void)();
  (buttons.find(b => b.props['data-folder-chip'] === '')!.props.onClick as () => void)();
  assert.deepEqual(picked, ['b', null]);
  // keepFocus: pressing a chip does not take the line's focus (keyboard and composition stay).
  const prevented: string[] = [];
  (buttons[0].props.onPointerDown as (e: { preventDefault: () => void }) => void)({ preventDefault: () => prevented.push('down') });
  assert.deepEqual(prevented, ['down']);
});

test('write line: the 폴더 panel puts the 칩 줄 in the band row above the buttons (the 자동 완성 row’s place)', () => {
  const { LineBoard } = req('../line/LineBoard') as typeof import('../line/LineBoard');
  const { FolderChipRow } = req('../line/FolderPicker') as typeof import('../line/FolderPicker');
  const html = renderToStaticMarkup(React.createElement(LineBoard, { label: '폴더 고르기', done: noop,
    items: [{ key: 'back', label: '← 폴더', back: true, onClick: noop }],
    chips: React.createElement(FolderChipRow, { folders, order: ['a', 'b', null], value: 'a', band: true, keepFocus: true, choose: noop, find: noop }) }));
  const band = html.indexOf('data-board-chips'), row = html.indexOf('data-board-row');
  assert.ok(band >= 0 && band < html.indexOf('data-folder-band') && html.indexOf('data-folder-band') < row, 'chips sit in the band, above the buttons');
  assert.deepEqual([...html.matchAll(/data-board-key="([^"]+)"/g)].map(m => m[1]), ['back', 'done']);
  const v21 = src('../line/LineV21.tsx');
  assert.match(v21, /folderBand = <FolderChipRow[^>]*\bband\b[^>]*keepFocus/);
  assert.match(v21, /choose=\{pickFolder\}/);
  assert.match(v21, /const chips = folderBand \?\? \(physical \? chipButtons : panel \? null/);
  // The board's own 자동 완성 chip look stays off the folder chips.
  assert.match(src('../line/LineBoard.module.css'), /\.chips > button \{/);
});

test('찾기 창: 최근 are rows like 모든 폴더 (no chip layer), current ✓, then 폴더 없음 with its empty dot', () => {
  const { FolderFind } = req('../line/FolderPicker') as typeof import('../line/FolderPicker');
  const html = renderToStaticMarkup(React.createElement(FolderFind, { folders, tasks: used, value: 'a', title: '폴더 고르기', mode: 'inline', pick: noop, close: noop }));
  const recent = [...html.matchAll(/<button[^>]*data-folder-recent="([^"]*)"[^>]*>(.*?)<\/button>/g)];
  assert.deepEqual(recent.map(m => m[2].replace(/<[^>]+>/g, '')), ['장보기', '회사✓', '폴더 없음']);
  assert.match(recent[2][0], /data-folder-dot="none"/);
  assert.match(html, /최근.*모든 폴더/s);
  assert.doesNotMatch(html.slice(0, html.indexOf('role="listbox"')), /data-folder-chips/, 'no chip group inside the window');
  assert.match(html, /<button[^>]*data-folder-row=""[^>]*>.*?data-folder-dot="none"/, '폴더 없음 row: the same empty dot');
});

test('휴지통과 복구함 모두 만 31일이 지나야 복구 대신 정리를 표시한다', t => {
  const { TrashSheet } = req('./DailyScreens') as typeof import('./DailyScreens');
  const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
  const deleted_at='2026-11-01T23:59:00+09:00',start=Date.parse(deleted_at);
  let now=start;
  t.mock.method(Date,'now',()=>now);
  const store=trashStore({
    getTasks:()=>[{...deletedTask,deleted_at}],getDayMemos:()=>[{...deletedMemo,deleted_at}],
    getFolders:()=>[{id:'f',title:'폴더',deleted_at}],getRepeats:()=>[{id:'r',title:'반복',deleted_at,delete_batch:'b'}],
  });
  for(const preview of [true,false]){
    const render=()=>renderToStaticMarkup(React.createElement(PreviewContext.Provider,{value:preview},
      React.createElement(TrashSheet,{store,close:noop})));
    for(const age of [720*3600000,744*3600000-1,744*3600000]){
      now=start+age;
      const html=render();
      assert.equal(html.match(/ · 1일 남음/g)?.length,4);
      assert.equal(html.match(preview?/<button[^>]*>복구</g:/<button[^>]*>되살리기</g)?.length,4);
      assert.doesNotMatch(html,/0일 남음|항목 정리|30일/);
      if(preview)assert.match(html,/지운 시각부터 31일/);
    }
    now=start+744*3600000+1;
    const html=render();
    assert.doesNotMatch(html,/data-trash-item|일 남음/);
    assert.match(html,/만 31일이 지난 항목 정리/);
  }
});

const day = '2026-12-01';
const deletedTask = { id: 't1', title: '영수증 정리', parent_id: null, deleted_at: '2026-11-30T03:00:00Z', delete_batch: 'b1', ext: {} };
const deletedMemo = { id: 'm1', body: '비 오는 날', day: '2026-11-29', folder_id: null, deleted_at: '2026-11-30T02:00:00Z' };
function trashStore(more: Record<string, unknown> = {}) {
  return { readOnly: false, subscribe: () => noop, subscribeStatus: () => noop, getTasks: () => [deletedTask], getFolders: () => [], getRepeats: () => [],
    getDayMemos: () => [deletedMemo], getHeld: () => [{ cmdId: 'c1', ops: [] }], waitingNotes: () => [], getDayMemoDrafts: () => [], ...more } as never;
}

test('설정 › 복구: one entry opens one place with 휴지통 · 저장 안 된 글 · 가져오기 취소한 Flow; every restore stays reachable', t => {
  t.mock.method(Date,'now',()=>Date.parse(day+'T12:00:00Z'));
  const { TrashSheet } = req('./DailyScreens') as typeof import('./DailyScreens');
  const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
  const { FlowContext } = req('../flows/FlowContext') as typeof import('../flows/FlowContext');
  const flows = { imports: [{ id: 'i1', undone: true }, { id: 'i2', undone: false }], openLibrary: noop } as never;
  const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(FlowContext.Provider, { value: flows }, React.createElement(TrashSheet, { store: trashStore(), close: noop }))));
  assert.match(html, /aria-label="복구"/);
  assert.deepEqual([...html.matchAll(/data-recovery-section="([^"]+)"/g)].map(m => m[1]), ['trash', 'unsaved', 'imports']);
  assert.deepEqual([...html.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map(m => m[1]), ['휴지통', '저장 안 된 글', '가져오기 취소한 Flow']);
  // 휴지통: the list and its 복구 right here, under the new names.
  assert.deepEqual([...html.matchAll(/data-trash-item="([^"]+)"/g)].map(m => m[1]), ['task', 'memo']);
  assert.match(html, /하루 메모 · \d+일 남음/);
  assert.equal([...html.matchAll(/<button[^>]*>복구<\/button>/g)].length, 2);
  assert.doesNotMatch(html, /되살리기|그날의 메모|복구함/);
  // 저장 안 된 글 and 가져오기 취소한 Flow open the places where each is kept, saved again or restored.
  assert.match(html, /저장하지 못해 이 기기에만 있는 글 1개가 있어요/);
  assert.match(html, /data-recovery-open="unsaved"[^>]*>저장 안 된 글 보기/);
  assert.match(html, /가져오기를 취소한 Flow 1개가 있어요/);
  assert.match(html, /data-recovery-open="imports"[^>]*>가져오기 취소한 Flow 보기/);
  const empty = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(TrashSheet, { store: trashStore({ getTasks: () => [], getDayMemos: () => [], getHeld: () => [] }), close: noop })));
  assert.match(empty, /휴지통이 비어 있어요/);
  assert.match(empty, /저장 안 된 글이 없어요/);
  assert.match(empty, /가져오기를 취소한 Flow가 없어요/);
  assert.doesNotMatch(empty, /data-recovery-open/);
  // Other accounts keep the 복구함 sheet as it was.
  const old = renderToStaticMarkup(React.createElement(TrashSheet, { store: trashStore(), close: noop }));
  assert.match(old, /aria-label="복구함"/);
  assert.match(old, /그날의 메모/);
  assert.match(old, />되살리기</);
  assert.doesNotMatch(old, /data-recovery-section/);
  // The settings sheet has the one '복구' entry (복구함 for other accounts) and no separate recovery entries.
  const settings = (src('../today/TuToday.tsx').split('{settings && ')[1] ?? '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  assert.match(settings, /\{preview\?'복구':'복구함'\}/);
  assert.doesNotMatch(settings, /저장 안 된 글|가져오기 취소한 Flow|휴지통/);
});

test('찾기: the four memo kinds are found and each result carries its kind', () => {
  const { memoSearch, memoDetail, MEMO_KIND_LABEL } = req('./memo-search') as typeof import('./memo-search');
  const { searchRows } = req('../../../../lib/flow/task-unit/compute/search') as typeof import('../../../../lib/flow/task-unit/compute/search');
  const task = (id: string, title: string, more: Record<string, unknown> = {}) => ({ id, title, memo: null, parent_id: null, deleted_at: null, status: 'open',
    done_on: null, do_date: day, do_unit: 'day', folder_id: null, ...more });
  const tasks = [task('t1', '업체 견적 받기', { memo: '이사 견적 세 곳', status: 'done', done_on: '2026-11-30' }), task('t2', '책 읽기'), task('t3', '이사 준비')] as never[];
  const dayMemos = [{ id: 'm1', body: '이사 날 비 예보', day, folder_id: null, deleted_at: null }] as never[];
  const note = (id: string, target: string, d: string, fields: Record<string, string>) => ({ target_type: 'task', target_id: target, day: d, fields, deleted_at: null, id });
  const notes = [note('n1', 't2', '2026-11-30', { note: '이사 전에 3장까지' }), note('n2', 't1', '2026-11-30', { note: '이사 업체 B로', feel: 'ok' })] as never[];
  const base = searchRows(tasks, [], '이사') as SearchHit[];
  const hits = memoSearch(base, '이사', { tasks, repeats: [], dayMemos, notes });
  const shown = hits.map(h => [h.kind ?? 'task', h.detail]);
  assert.deepEqual(shown, [
    ['task', ''],
    ['memo', '메모 · 업체 견적 받기'],
    ['day-memo', '하루 메모 · 12월 1일'],
    ['record', '기록 · 책 읽기 · 11/30'],
    ['finish', '끝낼 때 한 줄 · 업체 견적 받기'],
  ]);
  assert.equal(hits.find(h => h.kind === 'memo')!.title, '이사 견적 세 곳');
  assert.equal(hits.find(h => h.kind === 'finish')!.title, '적당 · 이사 업체 B로');
  // next12: 그날 메모 · 이번만 메모 · 반복(회차에서만 바꾼 제목) joined the four.
  assert.deepEqual(Object.values(MEMO_KIND_LABEL), ['메모', '하루 메모', '기록', '끝낼 때 한 줄', '그날 메모', '이번만 메모', '반복']);
  assert.equal(memoDetail('record', '책 읽기', '2026-11-30'), '기록 · 책 읽기 · 11/30');
  assert.deepEqual(memoSearch(base, '', { tasks, repeats: [], dayMemos, notes }), base, 'nothing typed: nothing added');
  // The sheet shows the kind first on the result's second line and marks the result with it (every account since next12).
  const sheet = src('./DailyScreens.tsx');
  assert.match(sheet, /data-search-kind=\{hit\.kind\}/);
  assert.match(sheet, /<b className=\{styles\.kind\}>\{MEMO_KIND_LABEL\[hit\.kind\]\}<\/b>/);
  assert.match(sheet, /sheetSearch\(query,\{tasks,folders,repeats,occurrences,dayMemos,notes,today:localToday\(\)\},query\.trim\(\)\?memoIndex\(\):null\)/);
});
