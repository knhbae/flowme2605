// 폴더에서 할 일 추가 G (다음 묶음 ①, 12/8, mockup subtask-ongoing-mockup/next-batch-v2.html G①~⑤): 폴더 상세 맨 위 입력줄
// ('이사 준비에 할 일 쓰기', 빈 폴더는 '독서에 첫 할 일을 써 보세요' + 붙여 넣기 안내), 폰 오른쪽 아래 +도 그 줄, 새 할 일은 묶음 맨 앞.
// 폴더 고침 r2 P2-3: 틈 없는 키에서 둘째 줄이 지나친 행 뒤로 가면 쓰는 줄도 그 자리로 옮긴다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { splitPlan } from '../line/split-merge';
import { buildFolderDateGroups } from '../v14-view';
import { belowIds, belowPassed, folderWritePlan, type BelowLine } from './folder-write';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, {
  get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key),
});
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });
const { FolderV2Detail } = req('./FolderV2Detail') as typeof import('./FolderV2Detail');

const TODAY = '2026-12-08';
const F = 'folder-00000000-0000-4000-8000-000000001208';
const folderOf = (title: string, over: Partial<TuFolder> = {}): TuFolder => ({
  id: F, parent_id: null, title, sort_key: 'J', color: null, icon: null, end_date: null, pinned: false, closed_on: null,
  source: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, delete_batch: null, ext: {}, groups: {}, ...over,
});
const task = (id: string, key: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: F, title: id, sort_key: key, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'none', do_date: null, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, ...over,
});
const storeOf = (tasks: TuTask[], folder: TuFolder, readOnly = false): TuStore => ({
  deviceId: 'device-ab', readOnly, getFolders: () => [folder], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
  getRecordNotes: () => [], getDayRecords: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [],
  getHeld: () => [], subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {}, commitOps: async () => {},
} as unknown as TuStore);
const src = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
// The folder page's list: its live top-level tasks (FolderV2Detail folderTasks).
const undatedOrder = (rows: TuTask[]) => buildFolderDateGroups(rows.filter(t => t.folder_id === F && !t.parent_id && !t.deleted_at), [], [], TODAY).groups
  .find(g => g.key === 'z-undated')!.items.map(i => (i.kind === 'task' ? i.task.id : ''));

test('G① 새 할 일은 묶음 맨 앞: 맨 위 줄의 키는 폴더의 모든 할 일보다 앞, 기존 키는 그대로', () => {
  const rows = [task('t-b', 'M'), task('t-a', 'K'), task('t-dated', 'L', { do_unit: 'day', do_date: '2026-12-10' }),
    task('t-sub', 'A', { parent_id: 't-a' }), task('t-other', 'A', { folder_id: 'folder-other' }), task('t-gone', 'A', { deleted_at: '2026-12-02T00:00:00Z' })];
  const plan = folderWritePlan(rows, F, 'line-1', null, 'ab');
  const p = plan.seed.place;
  assert.equal(plan.seed.id, 'line-1');
  assert.deepEqual([p.folder_id, p.parent_id, p.do_unit, p.do_date], [F, null, 'none', null], '폴더는 열린 폴더, 날짜는 없음');
  assert.ok(!p.do_time && !p.due_date);
  assert.ok(p.sort_key < 'K', p.sort_key);
  assert.deepEqual(plan.before, ['t-a', 't-dated', 't-b'], '하위·다른 폴더·지운 할 일은 셈하지 않는다');
  // 저장되면 '날짜 없음' 맨 앞, 날짜를 고르면 그 날짜 묶음(같은 날) 맨 앞.
  assert.deepEqual(undatedOrder([...rows, task('line-1', p.sort_key)]), ['line-1', 't-a', 't-b']);
  // 줄 자신(이미 저장된 맨 위 줄)은 경계가 아니다.
  assert.deepEqual(folderWritePlan([...rows, task('line-1', 'B')], F, 'line-1', null, 'ab').before, ['t-a', 't-dated', 't-b']);
});

test('G② 한 번에 이어 쓰기: Enter로 쓴 다음 줄은 방금 쓴 할 일 바로 뒤 (쓴 순서대로 맨 앞에 모인다)', () => {
  const rows = [task('t-a', 'K'), task('t-b', 'M')];
  const first = folderWritePlan(rows, F, 'line-1', null, 'ab').seed.place.sort_key;
  const written = [...rows, task('line-1', first)];
  const second = folderWritePlan(written, F, 'line-2', 'line-1', 'ab');
  assert.ok(first < second.seed.place.sort_key && second.seed.place.sort_key < 'K', second.seed.place.sort_key);
  assert.deepEqual(second.before, ['t-a', 't-b']);
  assert.deepEqual(undatedOrder([...written, task('line-2', second.seed.place.sort_key)]), ['line-1', 'line-2', 't-a', 't-b']);
  // 방금 쓴 할 일이 그사이 지워졌으면 다시 맨 앞.
  assert.ok(folderWritePlan(rows, F, 'line-2', 'line-gone', 'ab').seed.place.sort_key < 'K');
  // 앞에 틈이 없으면 (같은 키) 그 이웃을 지나 바로 뒤에 — 이웃 키는 바꾸지 않는다.
  const tight = folderWritePlan([task('t-l', 'a'), task('t-x', 'a '), task('t-y', 'b')], F, 'line-3', 't-l', 'ab');
  assert.ok('a ' < tight.seed.place.sort_key && tight.seed.place.sort_key < 'b', tight.seed.place.sort_key);
  assert.deepEqual(tight.before, ['t-y']);
});

test('G①·G③ 화면: 맨 위 입력줄 문구, 빈 폴더 첫 줄과 붙여 넣기 안내, 읽기 전용·보관한 폴더는 줄 없음', () => {
  const html = (tasks: TuTask[], folder: TuFolder, readOnly = false) => renderToStaticMarkup(React.createElement(FolderV2Detail, {
    folder, store: storeOf(tasks, folder, readOnly), tasks, today: TODAY, viewMode: 'date', onChangeViewMode: () => {},
  }));
  const moving = folderOf('이사 준비');
  const full = html([task('t-a', 'K', { title: '견적 비교' })], moving);
  assert.match(full, /data-v14-folder-write=""/);
  assert.match(full, /placeholder="이사 준비에 할 일 쓰기"/);
  assert.doesNotMatch(full, /여러 줄을 붙여 넣으면/);
  // 끝이 있는 폴더 §5: the head above may name the next task ('다음 할 일 · 견적 비교'); the write line leads the list.
  assert.ok(full.indexOf('data-v14-folder-write') < full.indexOf('data-v14-task="t-a"'), '목록 맨 위');
  const reading = folderOf('독서');
  const empty = html([], reading);
  assert.match(empty, /placeholder="독서에 첫 할 일을 써 보세요"/);
  assert.match(empty, /여러 줄을 붙여 넣으면 줄마다 할 일 하나가 생겨요\./);
  assert.doesNotMatch(html([], reading, true), /data-v14-folder-write=/);
  assert.doesNotMatch(html([], folderOf('독서', { closed_on: '2026-12-01' })), /data-v14-folder-write=/);
});

test('G③ 빈 폴더 첫 줄 자동 포커스는 PC만: 폰·터치 화면에서는 키보드가 갑자기 올라오지 않게', () => {
  const { focusFirstLineOnOpen } = req('./FolderWriteLine') as typeof import('./FolderWriteLine');
  const win = (phone: boolean, coarse: boolean) => ({
    matchMedia: (q: string) => ({ matches: q.includes('max-width') ? phone : q.includes('pointer: coarse') ? coarse : false }),
  });
  assert.equal(focusFirstLineOnOpen(win(false, false)), true, 'PC');
  assert.equal(focusFirstLineOnOpen(win(true, true)), false, '폰');
  assert.equal(focusFirstLineOnOpen(win(false, true)), false, '태블릿(터치)');
  assert.equal(focusFirstLineOnOpen(win(true, false)), false, '폰 너비');
  assert.equal(focusFirstLineOnOpen({}), false, 'matchMedia 없음');
  assert.match(src('./FolderWriteLine.tsx'), /if \(!empty \|\| store\.readOnly \|\| !focusFirstLineOnOpen\(\)\) return;/);
});

test('P2-2 PC 빈 폴더: 포커스가 왼쪽 목록 버튼(폴더를 연 것)이나 페이지에 있으면 첫 줄로 옮기고, 폴더를 바꿀 때마다 다시 본다', () => {
  const { takesOpenFocus } = req('./FolderWriteLine') as typeof import('./FolderWriteLine');
  const body = { tagName: 'BODY' } as unknown as Element;
  const el = (tagName: string, match: boolean, sheet = false) => ({ tagName,
    matches: () => match, closest: () => (sheet ? {} : null) }) as unknown as Element;
  assert.equal(takesOpenFocus(null, body), true, '아무것도 포커스 없음');
  assert.equal(takesOpenFocus(body, body), true, '페이지(폴더 카드로 연 경우)');
  assert.equal(takesOpenFocus(el('BUTTON', true), body), true, '왼쪽 목록의 탐색 버튼 (QA reply72)');
  assert.equal(takesOpenFocus(el('A', true), body), true);
  assert.equal(takesOpenFocus(el('TEXTAREA', false), body), false, '다른 줄을 쓰는 중이면 그대로');
  assert.equal(takesOpenFocus(el('INPUT', false), body), false, '찾기 칸 등');
  assert.equal(takesOpenFocus(el('BUTTON', true, true), body), false, '시트 안(붙여 넣기 질문, ⋯ 메뉴)의 버튼은 빼앗지 않는다');
  const line = src('./FolderWriteLine.tsx');
  const effect = line.slice(line.indexOf('// G③ an empty folder opens'), line.indexOf("const words = folder.title"));
  assert.match(effect, /if \(!takesOpenFocus\(document\.activeElement, document\.body\)\) return;/);
  assert.match(effect, /\}, \[folder\.id\]\);/, '폴더가 바뀔 때마다');
});

test('G① 폰 오른쪽 아래 +와 PC + 할 일: 폴더 상세에서는 그 폴더의 맨 위 입력줄을 연다', () => {
  const today = src('../today/TuToday.tsx');
  const writeNew = today.slice(today.indexOf('function writeNew('), today.indexOf('const highlight='));
  assert.match(writeNew, /if\(tab==='folders' && folderId\)\{\s*const top=app\.current\?\.querySelector<HTMLTextAreaElement>\('\[data-v14-folder-write\] textarea\[data-tu-title\]'\);\s*if\(top\)\{top\.focus\(\{preventScroll:true\}\);revealLine\(top\);return;\}/);
  assert.match(today, /\{preview && !wide && tab==='folders' && !!folderId && !noDate && !fabHidden && <button type="button" className=\{v4\.fab5\}[^>]*aria-label=\{\(folders\.find\(f=>f\.id===folderId\)\?\.title\?\?'폴더'\)\+'에 할 일 쓰기'\}[^>]*onClick=\{writeNew\}>/);
  const detail = src('./FolderV2Detail.tsx');
  assert.match(detail, /if \(task\.id === write\.id \|\| below\?\.box\.includes\(task\.id\)\) return null;/, '쓰는 중인 줄은 행으로 두 번 보이지 않는다');
  assert.match(detail, /<FolderWriteLine /);
});

const below = (over: Partial<BelowLine> = {}): BelowLine => ({
  after: 'r', seed: { id: 's', place: { folder_id: F, parent_id: null, do_unit: 'none', do_date: null, sort_key: 'a!' } },
  before: ['n1', 'n2'], box: ['s'], section: null, ...over,
});

test('P2-3 틈 없는 키: 둘째 줄이 지나친 행 뒤로 가면 쓰는 줄도 거기로 옮겨, 쓰는 동안 보인 자리 = 저장 뒤 자리', () => {
  // 'a'와 'a ' 사이에는 키가 없다: Enter로 만든 빈 줄은 이웃 n1('a ')을 지나 그 뒤에 저장된다.
  const n1 = task('n1', 'a '), n2 = task('n2', 'b');
  const place = { folder_id: F, parent_id: null, do_unit: 'none' as const, do_date: null, sort_key: 'a' };
  const plan = splitPlan('s', undefined, ['첫 줄', ''], place, [n1, n2], 'ab', 0, place, true);
  assert.equal(plan.passed, 1);
  assert.ok(plan.blank && 'a ' < plan.blank.place.sort_key && plan.blank.place.sort_key < 'b');
  const moved = belowPassed(below(), { after: 'n1', ids: [plan.blank!.id], seed: { id: plan.blank!.id, place: plan.blank!.place }, before: ['n2'] });
  assert.equal(moved.after, 'n1');
  assert.deepEqual(moved.before, ['n2']);
  assert.deepEqual(moved.box, [plan.blank!.id], '첫 줄은 행으로 제자리(r 아래)에 남는다');
  assert.equal(moved.seed.id, plan.blank!.id);
  // 빈 줄 없이 붙여 넣은 둘째·셋째 줄만 지나쳤으면 쓰는 줄의 처음 줄은 그대로 둔다.
  assert.equal(belowPassed(below(), { after: 'n1', ids: ['p2', 'p3'], seed: null, before: ['n2'] }).seed.id, 's');
  const list = src('../line/TuLineList.tsx');
  assert.match(list, /const passed = !restart && over > 0 && state\.props\.onPassed \? fixedRows\[over - 1\] : null;/);
  assert.match(src('./FolderV2Detail.tsx'), /onPassed=\{m => setBelow\(b => \(b \? belowPassed\(b, m\) : b\)\)\}/);
});

test('P2-1·P2-3 쓰는 줄 목록: 상자에 든 줄을 키 순서로, 저장 전 첫 줄은 그 자리 키로', () => {
  const rows = new Map([['p2', task('p2', 'a#')], ['p3', task('p3', 'a$')], ['gone', task('gone', 'a%', { deleted_at: '2026-12-08T00:00:00Z' })]]);
  assert.deepEqual(belowIds(below({ box: ['p3', 's', 'p2', 'gone'] }), id => rows.get(id)), ['s', 'p2', 'p3']);
  // 첫 줄이 저장된 뒤에는 저장된 키로.
  rows.set('s', task('s', 'a%'));
  assert.deepEqual(belowIds(below({ box: ['p3', 's', 'p2'] }), id => rows.get(id)), ['p2', 'p3', 's']);
  // 지나쳐 옮긴 상자: 저장 전 빈 줄(seed)이 마지막.
  const blank = { id: 'b', place: { folder_id: F, parent_id: null, do_unit: 'none' as const, do_date: null, sort_key: 'a&' } };
  assert.deepEqual(belowIds(below({ box: ['p2', 'p3', 'b'], seed: blank }), id => rows.get(id)), ['p2', 'p3', 'b']);
});
