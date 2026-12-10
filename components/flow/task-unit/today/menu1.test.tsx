// 메뉴 정리 1차 (MENU-PLAN-v2 '1차' + '바로 바꿀 말', approved 12/10 on menu-tapdemo-20261210): the line ⋯ keeps the everyday
// actions; the rare ones are one row of text buttons at the bottom of 자세히; 다른 날 이어 하기 · 여기까지 하고 끝내기 are in the
// 기록하기 window; a closable band says where they went, for a week from its first showing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { LineMenuV4, movedBandShown, MOVED_BAND_TEXT } = req('./LineMenu') as typeof import('./LineMenu');
const root = path.resolve(__dirname, '../../../..');
const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');

const TODAY = '2026-12-10';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: '이삿짐 업체 견적 받기', sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: '14:00:00', memo: null, status: 'open', percent: 40, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null,
  origin: { legacy: { doc_id: 'doc-1', line_index: 3 } }, own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
} as TuTask);
const base = { choose: () => {}, when: () => {}, close: () => {}, today: TODAY, nextWeek: '2026-12-14', dayLabel: '오늘' };

function withStorage<T>(run: (data: Map<string, string>) => T): T {
  const data = new Map<string, string>();
  const g = globalThis as { localStorage?: Storage };
  const before = g.localStorage;
  g.localStorage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, String(v)); }, removeItem: k => { data.delete(k); },
    clear: () => data.clear(), key: () => null, get length() { return data.size; } } as Storage;
  try { return run(data); } finally { if (before) g.localStorage = before; else delete g.localStorage; }
}

test('줄 ⋯: the seven rare rows and 예전 글에서 보기 · 이어 하기 are gone; 12 places + 아래에 할 일 추가 stay', () => {
  const html = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task: task('t'), folderName: '이사 준비' }));
  const rows = [...html.matchAll(/data-v4-menu-row="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(rows, ['child', 'folder-pick', 'below', 'delete']);
  for (const word of ['하는 중으로', '다른 할 일 아래로', '알리지 않기', '복사', '폴더로 만들기', 'Flow로 보내기', '끝난 뒤 할 일 잇기', '예전 글에서 보기', '다른 날 이어 하기', '여기까지'])
    assert.ok(!html.includes(word), word);
  const tiles = [...html.matchAll(/data-v4-menu-tile="([^"]+)"/g)].map(m => m[1]);
  const chips = (html.slice(html.indexOf('data-v4-menu-group="date"'), html.indexOf('data-v4-menu-group="change"')).match(/<button/g) ?? []).length;
  // 자세히 › + 4 tiles + 4 date chips + 하위 할 일 추가 + 폴더 바꾸기 + 지우기 = 12, + 아래에 할 일 추가 (waits for the phone check).
  assert.equal(tiles.length, 4);
  assert.equal(chips, 4);
  assert.equal(1 + tiles.length + chips + rows.length, 13);
  assert.ok(html.includes('>안 함<'), "the tile says '안 함'");
});

test('띠: shows a week from its first showing, ✕ closes it for good; only on a top-level task', () => {
  withStorage(data => {
    const day = 86_400_000, t0 = Date.UTC(2026, 11, 10);
    assert.equal(movedBandShown(t0), true, 'first time');
    assert.equal(movedBandShown(t0 + 6 * day), true, 'still that week');
    assert.equal(movedBandShown(t0 + 7 * day), false, 'a week later');
    data.set('flowme.menu1.band', JSON.stringify({ first: t0, closed: true }));
    assert.equal(movedBandShown(t0 + day), false, 'closed');
  });
  assert.equal(MOVED_BAND_TEXT, '드문 일은 자세히 맨 아래로 옮겼어요');
  const menu = src('components/flow/task-unit/today/LineMenu.tsx');
  assert.match(menu, /foot=\{root\?<MovedBand\/>:null\}/);
  assert.match(menu, /aria-label="안내 닫기"/);
});

test('자세히 맨 아래: one wrapping row of text buttons in the plan\'s order, each through the path the menu used', () => {
  const detail = src('components/flow/task-unit/today/TaskDetail.tsx');
  const row = detail.slice(detail.indexOf('data-v4-detail-more=""'), detail.indexOf('data-v4-detail-delete=""'));
  const order = ['data-v4-detail-ongoing', 'data-v4-detail-under', 'data-v4-detail-folder', 'data-v4-detail-copy', 'data-v4-detail-flow-send',
    'data-v4-detail-detach', 'data-v4-detail-original'].map(k => row.indexOf(k));
  assert.ok(order.every(i => i > 0), order.join());
  assert.deepEqual([...order].sort((a, b) => a - b), order, '하는 중으로 · 다른 할 일 아래로 · 폴더로 만들기 · 복사 · Flow로 보내기 (· 따로 떼어 내기 · 예전 글)');
  assert.match(row, /actions\?\.toOngoing && ongoingMenuNote\(taskRow, today\) !== null/, '하는 중으로: the menu\'s own gate');
  assert.match(row, /!taskRow\.origin && !taskFolder\?\.source && actions\?\.folderConvert/, '폴더로 만들기: not for a Flow or old-app task');
  assert.match(row, /actions\.folderConvert\?\.\(taskId\)/);
  assert.match(row, /actions\?\.moveUnder\(taskId\)/);
  assert.match(row, /actions\?\.transfer\(taskId, 'copy'\)/);
  assert.match(row, /actions\.sendFlow\?\.\(taskId\)/);
  assert.match(detail, /className=\{dd\.endRow\} role="group" aria-label="이 할 일로 더 하기"/);
  assert.match(src('components/flow/task-unit/today/TaskDetail.module.css'), /\.endRow \{ display: flex; flex-wrap: wrap;/);
  // '알리지 않기' is the 알림 switch, '잇기' is '+ 이어진 일' (its section offers the same sheet).
  assert.match(detail, /alarmRow\(taskAlarm, 'notify', '이 할 일 알림'/);
  assert.match(src('components/flow/task-unit/today/after/AfterSection.tsx'), /onClick=\{\(\) => openNextTask\(task\.id\)\}>→ 끝난 뒤 할 일 잇기/);
  const actions = src('components/flow/task-unit/actions/TaskActions.tsx');
  assert.match(actions, /\.\.\.\(ONGOING_WRITE\?\{toOngoing\}:\{\}\)/);
  assert.match(actions, /function toOngoing\(id:string\)\{/);
});

test('기록하기 창: 여기까지 하고 끝내기 (chosen step, after the window saves) and 다른 날 이어 하기 (the task) at the bottom', () => {
  const win = src('components/flow/task-unit/today/record/RecordWindow.tsx');
  assert.match(win, /continueNote\(root, store\.getDayRecords\(rootId\), today\)/);
  assert.match(win, /canEndHere\(stepView, draft\?\.amount \?\? stepView\.amount\)/);
  assert.match(win, /finish\(\(\) => \{ void import\('\.\/RecordSlots'\)\.then\(m => m\.endHere\(store, step\)\); \}\)/);
  assert.match(win, /finish\(\(\) => actions\?\.continueTask\?\.\(rootId\)\)/);
  assert.match(src('components/flow/task-unit/today/record/RecordSlots.tsx'), /export function endHere\(store: TuStore, id: string\): Promise<void>/);
  assert.match(src('components/flow/task-unit/actions/TaskActions.tsx'), /continueTask:\(id:string\)=>\{if\(store\.getTask\(id\) && !store\.readOnly\)\{setMenu\(null\);setContinuing\(id\);\}\}/);
});

test('바로 바꿀 말', () => {
  assert.match(src('components/flow/task-unit/today/D4Parts.tsx'), /<D4Sheet title="보기·되돌리기"/);
  const folder = src('components/flow/task-unit/folders/FolderV2Detail.tsx');
  assert.ok(folder.includes('<b>이름·색·고정</b>') && !folder.includes('색도 여기서 바꿔요'));
  assert.ok(folder.includes('<b>계획 공유하기</b>') && !folder.includes('<b>Flow로 내기</b>')); // 12/10 결정: 폴더 ⋯ 이름은 '계획 공유하기'
  assert.ok(folder.includes('<span>할 일을 남길지 같이 지울지 골라요</span>'));
  assert.match(src('components/flow/task-unit/line/WhenSheet.tsx'), /sub \? '위 할 일 날짜 따르기'/);
  assert.match(src('components/flow/task-unit/today/TaskDetail.tsx'), />위 할 일 날짜 따르기<\/button>/);
  assert.match(src('components/flow/task-unit/repeat/RepeatRowV4.tsx'), /'다시 하기' : '이번은 안 함', glyph: menuIcons\.skip/);
});

test('Codex 3차 FIX: with notifications off the task own 알리지 않기 switch still shows and saves; 설정 › sits beside it', () => {
  const { alarmLine } = req('../../../../lib/flow/task-unit/compute/alarm-plan') as typeof import('../../../../lib/flow/task-unit/compute/alarm-plan');
  const { notificationDefaults } = req('../../../../lib/flow/task-unit/compute/notification-plan') as typeof import('../../../../lib/flow/task-unit/compute/notification-plan');
  const prefs = { ...notificationDefaults };
  const base = { day: TODAY, time: '14:00', itemOff: false, prefs, device: 'on' as const };
  for (const x of [{ device: 'off' as const }, { device: 'timed-off' as const }, { prefs: { ...prefs, timed: false } }]) {
    const line = alarmLine({ ...base, ...x })!;
    assert.equal(line.toggle, 'on', 'a working switch, not a bare 설정 link');
    assert.equal(line.link, 'settings');
  }
  // Muted ahead of time: the switch reads off and flips back on.
  assert.equal(alarmLine({ ...base, device: 'off', itemOff: true })!.toggle, 'off');
  const detail = src('components/flow/task-unit/today/TaskDetail.tsx');
  assert.match(detail, /\{line\.toggle !== 'none' && \(/);
  assert.match(detail, /setNotify\(taskAlarm\.toggle === 'on'\)/);
  assert.match(src('components/flow/task-unit/today/TaskDetail.module.css'), /\.alarmLink \{[^}]*font-size: \.8125rem;/);
});
