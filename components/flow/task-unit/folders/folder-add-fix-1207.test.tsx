// 폴더에서 할 일 추가 (12/7, 첫 사용자 "폴더에서 뭔가 할일을 추가하는 경험이 쉽지 않네?"; Codex 재현
// inbox/codex-folder-add-sim-20261207.md): ① PC 폴더 상단 '+ 할 일'은 열린 폴더에 쓴다 ② 행 ⋯ '아래에 할 일 추가'·
// '하위 할 일 추가'가 폴더 화면에서도 오늘 화면과 같은 결과를 낸다 ③ 날짜별 보기의 같은 날짜 안 순서가 새로고침 전후로 같다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { buildFolderDateGroups, folderBelowPlan, folderPeersAfter } from '../v14-view';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { addBelowTarget, insertLineBelow } = req('../line/TuLineList') as typeof import('../line/TuLineList');
const { TaskDetail } = req('../today/TaskDetail') as typeof import('../today/TaskDetail');
const { TaskActionsProvider } = req('../actions/TaskActions') as typeof import('../actions/TaskActions');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');

const TODAY = '2026-12-07'; // 월요일
const F = 'folder-00000000-0000-4000-8000-000000001207';
const folder: TuFolder = {
  id: F, parent_id: null, title: '이사 준비', sort_key: 'J', color: null, icon: null, end_date: null, pinned: false, closed_on: null,
  source: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, delete_batch: null, ext: {}, groups: {},
};
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: F, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, ...over,
});
const undated = (id: string, key: string, over: Partial<TuTask> = {}) => task(id, id, { do_unit: 'none', do_date: null, sort_key: key, ...over });
const store = (tasks: TuTask[]): TuStore => ({
  deviceId: 'device-ab', readOnly: false, getFolders: () => [folder], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
  getRecordNotes: () => [], getDayRecords: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [],
  getHeld: () => [], subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {}, commitOps: async () => {},
} as unknown as TuStore);
const src = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');

test('③ 날짜별 보기: 같은 날짜(날짜 없음) 안은 저장 순서 키 순이라 읽어 온 순서가 달라도 같다', () => {
  const rows = [undated('t-09', 'M'), undated('t-new', 'Mm'), undated('t-10', 'N'), undated('t-01', 'B'),
    task('t-wed-b', 'wb', { do_date: '2026-12-09', sort_key: 'Q' }), task('t-wed-a', 'wa', { do_date: '2026-12-09', sort_key: 'P' }),
    undated('t-same-2', 'Z'), undated('t-same-1', 'Z')];
  const read = (list: TuTask[]) => buildFolderDateGroups(list, [], [], TODAY).groups
    .map(g => g.key + ':' + g.items.map(i => (i.kind === 'task' ? i.task.id : 'repeat')).join(','));
  const asSaved = read(rows);
  assert.deepEqual(asSaved, ['1-this-week:t-wed-a,t-wed-b', 'z-undated:t-01,t-09,t-new,t-10,t-same-1,t-same-2']);
  assert.deepEqual(read([...rows].reverse()), asSaved, '새로고침으로 읽어 온 순서가 달라도 화면 순서는 같다');
  // 지난 일 (끝낸 날이 같은 줄들)도 같은 규칙.
  const done = (id: string, key: string) => task(id, id, { status: 'done', done_on: '2026-12-01', do_date: '2026-12-01', sort_key: key });
  const past = (list: TuTask[]) => buildFolderDateGroups(list, [], [], TODAY).pastFold.tasks.map(t => t.id);
  assert.deepEqual(past([done('d-b', 'B'), done('d-a', 'A')]), ['d-a', 'd-b']);
  assert.deepEqual(past([done('d-a', 'A'), done('d-b', 'B')]), ['d-a', 'd-b']);
});

test('② 아래에 할 일 추가 (폴더 화면): 같은 폴더·날짜의 형제 줄, 순서 키는 그 줄과 다음 줄 사이, 기존 할 일은 쓰지 않는다', () => {
  const t09 = undated('t-09', 'M'), t10 = undated('t-10', 'N'), t11 = undated('t-11', 'P');
  const all = [t11, undated('t-sub', 'Mz', { parent_id: 't-09' }), task('t-dated', 'd', { sort_key: 'Mz' }), t10,
    undated('t-other', 'Mz', { folder_id: 'folder-other' }), undated('t-gone', 'Mz', { deleted_at: '2026-12-02T00:00:00Z' }), t09];
  const plan = folderBelowPlan(t09, folderPeersAfter(t09, all), 'ab');
  assert.deepEqual(Object.keys(plan).sort(), ['after', 'before', 'seed'], '쓸 연산이 없다 (기존 할 일의 폴더·날짜·순서 키 그대로)');
  assert.equal(plan.after, 't-09');
  const p = plan.seed.place;
  assert.equal(p.folder_id, F); assert.equal(p.parent_id, null); assert.equal(p.do_unit, 'none'); assert.equal(p.do_date, null);
  assert.ok(!p.do_time && !p.due_date);
  assert.ok('M' < p.sort_key && p.sort_key < 'N', p.sort_key);
  assert.notEqual(plan.seed.id, t09.id);
  assert.deepEqual(plan.before, ['t-10', 't-11']);
  // 시간·마감이 있는 날짜 있는 줄: 같은 날 형제 줄 (시간·마감은 따라오지 않음, 오늘 화면 '아래에 할 일 추가'와 같은 규칙).
  const timed = task('t-timed', 't', { do_date: '2026-12-09', do_time: '19:00', due_date: '2026-12-10', sort_key: 'C' });
  const q = folderBelowPlan(timed, [], 'ab').seed.place;
  assert.equal(q.do_unit, 'day'); assert.equal(q.do_date, '2026-12-09'); assert.ok(!q.do_time && !q.due_date);
  // 같은 순서 키가 겹친 이웃이 있어도 이웃의 키는 바꾸지 않는다: 그 이웃 바로 뒤에 열리고, Enter 경계에도 남지 않는다.
  const twin = undated('t-twin', 'M');
  const r = folderBelowPlan(t09, [twin, t10], 'ab');
  assert.equal(r.after, 't-twin');
  assert.deepEqual(r.before, ['t-10']);
  assert.ok('M' < r.seed.place.sort_key && r.seed.place.sort_key < 'N');
});

test('② 아래에 할 일 추가: 편집줄 목록이 아닌 화면(폴더 상세)이 등록한 자리도 insertLineBelow가 찾는다', () => {
  const asked: string[] = [];
  const off = addBelowTarget({
    el: () => ({ getClientRects: () => [{}] }) as unknown as HTMLElement,
    insert: id => { asked.push(id); return id === 'shown-task'; },
  });
  try {
    assert.equal(insertLineBelow('shown-task'), true);
    assert.equal(insertLineBelow('other-task'), false);
  } finally { off(); }
  assert.equal(insertLineBelow('shown-task'), false, '등록을 풀면 찾지 않는다');
  assert.deepEqual(asked, ['shown-task', 'other-task']);
  const folderSrc = src('./FolderV2Detail.tsx');
  assert.match(folderSrc, /addBelowTarget\(\{/);
  assert.match(folderSrc, /<TuLineList[^>]*seed=\{below\.seed\}[^>]*before=\{below\.before\}/);
  const listSrc = src('../line/TuLineList.tsx');
  assert.match(listSrc, /if \(state\.props\.seed\?\.id === id\) return state\.props\.seed\.place;/);
});

test('② 하위 할 일 추가 (폴더 화면): 메뉴만 닫히지 않고 그 할 일 자세히의 하위 할 일 쓰는 줄이 열린다', () => {
  const parent = undated('t-pack', 'M', { title: '짐 싸기' });
  const s = store([parent]);
  const html = (ask?: number) => renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(TaskActionsProvider, { store: s, children: React.createElement(TaskDetail, { store: s, id: parent.id, today: TODAY, backLabel: '폴더', subAsk: ask }) })));
  assert.doesNotMatch(html(), /data-v4-dsec="subtasks"/, '묻지 않으면 하위 할 일이 없는 일은 칸이 닫혀 있다');
  const asked = html(1);
  assert.match(asked, /data-v4-dsec="subtasks"/);
  assert.match(asked, /data-tu-blank="true"/);
  // 폴더 행 ⋯는 어디서 열렸는지 알리고, '하위 할 일 추가'는 그때 자세히로 간다 (오늘 화면 줄은 지금처럼 그 줄 아래).
  assert.match(src('./FolderV2Detail.tsx'), /taskActions\?\.openMenu\(task\.id, 'folder-row'\)/);
  const actions = src('../actions/TaskActions.tsx');
  assert.match(actions, /if\(action==='child'\)\{if\(menuFrom\.current==='folder-row'\)\{openSubWrite\(id\);return;\}setChild\(id\);return;\}/);
  assert.equal((src('../today/TuToday.tsx').match(/subAsk=\{subAsk\}/g) ?? []).length, 2, '폰 화면과 PC 옆 칸의 자세히 둘 다');
});

test('① PC 폴더 상단 + 할 일: 열린 폴더를 기본 폴더로 오늘 줄을 연다 (날짜 기본값은 지금처럼 오늘)', () => {
  const today = src('../today/TuToday.tsx');
  const writeNew = today.slice(today.indexOf('function writeNew('), today.indexOf('const highlight='));
  assert.match(writeNew, /const inFolder=tab==='folders' && folderId && folders\.some\(f=>f\.id===folderId && !f\.deleted_at\)\?folderId:undefined;/);
  assert.match(writeNew, /v4Write\.current\?\.\(blockKey\('day',today\),inFolder\);\s*\}\s*$/);
  const days = src('../today/V4Days.tsx');
  assert.match(days, /control\.current = \(key, folder\) => folder \? writeInRef\.current\(key, folder\) : writeRef\.current\(key, null\);/);
});
