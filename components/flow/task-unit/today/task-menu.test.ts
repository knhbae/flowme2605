// 묶음 5 (DETAIL-MOVE-v1 1번, mockup detail-move-v1.html ①): one task-menu skeleton for the four kinds — head (title, badge, ✕;
// the date · folder line + '자세히 ›') → 4 tiles → 옮기기 → 바꾸기 rows (폴더 바꾸기 first, then 다른 할 일 아래로) → a line → danger.
// No two-level '더 보기'; the words are 끝내기 · 기록하기 · 안 하기 · 잠시 멈추기 · 지우기; every action that was there stays.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { LineMenuV4 } = req('./LineMenu') as typeof import('./LineMenu');
const { OngoingSheet, rowsOf } = req('./OngoingSection') as typeof import('./OngoingSection');
const { RepeatRowV4 } = req('../repeat/RepeatRowV4') as typeof import('../repeat/RepeatRowV4');

const TODAY = '2026-12-01';
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: 'f', title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: '10:00:00', memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const folders = [{ id: 'f', title: '이사 준비', sort_key: 'f', parent_id: null, deleted_at: null, groups: {}, source: null, seq: 1 } as unknown as TuFolder];
function store(tasks: TuTask[], repeats: TuRepeat[] = [], occurrences: TuOccurrence[] = []): TuStore {
  return { deviceId: 'device-1', readOnly: false, getFolders: () => folders, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: () => [], getRecordNotes: () => [], getRepeats: () => repeats, getOccurrences: () => occurrences, getDayMemos: () => [],
    getConflicts: () => [], subscribe: () => () => {} } as unknown as TuStore;
}
const noop = () => {};
const base = { choose: noop, when: noop, close: noop, today: TODAY, nextWeek: '2026-12-07', dayLabel: '12월 1일 화요일' };
/** The order a group's items come in, by their data marker. */
const keys = (html: string, attr: string) => [...html.matchAll(new RegExp(attr + '="([^"]+)"', 'g'))].map(m => m[1]);
const group = (html: string, name: string) => {
  const at = html.indexOf('data-v4-menu-group="' + name + '"');
  if (at < 0) return '';
  const next = html.slice(at + 10).search(/data-v4-menu-group="/);
  return next < 0 ? html.slice(at) : html.slice(at, at + 10 + next);
};
/** Head → tiles → date → change → danger, in that order, each where present. */
function skeleton(html: string) {
  const at = ['data-v4-sheet-head', 'data-v4-menu-meta', 'data-v4-menu-group="tiles"', 'data-v4-menu-group="date"', 'data-v4-menu-group="change"', 'data-v4-menu-group="danger"']
    .map(m => html.indexOf(m)).filter(i => i >= 0);
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'head → tiles → 옮기기 → 바꾸기 → danger');
  assert.ok(!html.includes('더 보기') && !html.includes('data-tu-menu-level'), 'no second level');
  // 메뉴 정리 1차 (12/10): '안 함' on a task, '이번은 안 함' only on a repeat round (MENU-PLAN-v2 말 규칙).
  const words = html.replace(/data-[a-z0-9-]+="[^"]*"/g, '');
  assert.ok(!/끝냄|기록 바꾸기|잠시 멈춤<|진행률|안 하기/.test(words), 'one set of words');
  if (!html.includes('data-v4-menu-kind="repeat"')) assert.ok(!words.includes('이번은 안 함'), '이번은 안 함 is a repeat round\'s word');
}

test('일반: head with the date · folder line and 자세히 ›, 끝내기 · 기록하기 · 안 함 · 메모, 2주 달력, 폴더 바꾸기 · 아래에 할 일 추가', () => {
  const t = task('t', '업체 견적 받기');
  const html = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task: t, folderName: '이사 준비' }));
  skeleton(html);
  assert.match(html, /data-v4-menu-kind="normal"/);
  assert.match(html, /<h2[^>]*>업체 견적 받기<\/h2>/);
  assert.match(html, /data-v4-menu-meta=""><span>12월 1일 화요일 10:00 · 이사 준비<\/span><button[^>]*data-v4-detail="">자세히 ›<\/button>/);
  assert.deepEqual(keys(group(html, 'tiles'), 'data-v4-menu-tile'), ['done', 'progress', 'skip', 'memo']);
  for (const w of ['끝내기', '기록하기', '안 함', '메모']) assert.ok(group(html, 'tiles').includes('>' + w + '<'), w);
  const date = group(html, 'date');
  assert.match(date, />날짜<.*>오늘<.*>내일<.*2주 달력.*달력에서 더 먼 날/);
  assert.equal(keys(date, 'data-when-day').length, 14);
  assert.ok(keys(date, 'data-when-day').includes('2026-12-09'));
  // 메뉴 정리 1차 (MENU-PLAN-v2, 12/10) changed this on purpose: the rare rows went to 자세히's text-button row (menu1.test.tsx).
  assert.deepEqual(keys(group(html, 'lead'), 'data-v4-menu-row'), ['child']);
  assert.deepEqual(keys(group(html, 'change'), 'data-v4-menu-row'), ['folder-pick', 'below']);
  assert.match(group(html, 'change'), /폴더 바꾸기<em[^>]*>이사 준비<\/em>/);
  assert.deepEqual(keys(group(html, 'danger'), 'data-v4-menu-row'), ['delete']);
  assert.ok(group(html, 'danger').includes('>지우기<'));
  // Done and skipped tasks say what the tile does now.
  const done = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task: { ...t, status: 'done' } }));
  assert.match(done, /data-v4-menu-tile="done" aria-pressed="true"[^>]*>.*?끝내기 취소/);
  const skipped = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task: { ...t, status: 'skipped' } }));
  assert.match(skipped, /data-v4-menu-tile="skip" aria-pressed="true"[^>]*>.*?다시 하기/);
});

// 오늘 화면 정리 2 — D5 changed this test on purpose: the line was "위: 보고서 초안 · 날짜는 위를 따라요"; it now says where the
// subtask shows (mockup s3menu '하위 할 일 · 이사 준비 · 오늘'), and with a store its date group is '시간 정하기' (today2-d5.test.tsx).
// 12/4 rule A changed it again: a 하위 할 일 has the same 옮기기 chips as a task (its own date through TaskActions' move).
// 메뉴 2차 (12/11): the group is '언제' (the day and time of this subtask alone); 다른 할 일 아래로 · 따로 떼어 내기 are in its 자세히.
test('하위: 하위 badge, "하위 할 일 · 위 제목", the 언제 day chips (rule A), no time line without a store; 아래에 할 일 추가; 지우기 under the line', () => {
  const sub = task('s', '1단계 범위 적기', { parent_id: 'p', folder_id: null, do_unit: 'none', do_date: null, do_time: null });
  const html = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task: sub, parentTitle: '보고서 초안' }));
  skeleton(html);
  assert.match(html, /data-v4-menu-kind="sub"/);
  assert.ok(html.includes('>하위</span>') && html.includes('하위 할 일 · 보고서 초안'));
  assert.ok(!html.includes('날짜는 위를 따라요'));
  const date = group(html, 'date');
  assert.match(date, />언제<.*>오늘<.*>내일<.*2주 달력.*달력에서 더 먼 날/);
  assert.equal(keys(date, 'data-when-day').length, 14);
  assert.ok(!date.includes('aria-pressed="true"'), 'a following one: no chip pressed');
  assert.ok(!html.includes('data-v4-sub-time-group'), 'without a store there is no 시간 정하기');
  assert.deepEqual(keys(group(html, 'tiles'), 'data-v4-menu-tile'), ['done', 'progress', 'skip', 'memo']);
  assert.deepEqual(keys(group(html, 'lead'), 'data-v4-menu-row'), ['child']);
  assert.deepEqual(keys(group(html, 'change'), 'data-v4-menu-row'), ['folder-pick', 'below']);
  assert.match(html, /<button[^>]*disabled=""[^>]*data-v4-menu-row="child"[^]*?하위 할 일 안에는 단계를 더 넣을 수 없어요/);
  assert.match(html, /<button[^>]*disabled=""[^>]*data-v4-menu-row="folder-pick"[^]*?위 할 일과 같은 폴더를 써요/);
  assert.deepEqual(keys(group(html, 'danger'), 'data-v4-menu-row'), ['delete']);
});

test('G4 classic subtask menu allows copy, date and a timed alarm, without a separate folder destination', () => {
  const { LineMenu } = req('./LineMenu') as typeof import('./LineMenu');
  const { MoveSheet } = req('./MoveSheet') as typeof import('./MoveSheet');
  const t = task('s', '첫 단계', { parent_id: 'p', folder_id: null });
  const menu = renderToStaticMarkup(React.createElement(LineMenu, { task: t, choose: noop, close: noop }));
  for (const label of ['복사', '옮기기', '이 일은 알리지 않기']) assert.ok(menu.includes('>' + label + '</button>'));
  assert.match(menu, /disabled="">하위 할 일 추가 <small>/);
  const untimed = renderToStaticMarkup(React.createElement(LineMenu, { task: { ...t, do_time: null }, choose: noop, close: noop }));
  assert.match(untimed, /disabled="">알림 <small>시간을 정하면 알려 드려요/);
  const move = renderToStaticMarkup(React.createElement(MoveSheet, { title: t.title, mode: 'move', when: t, folders,
    direct: noop, choose: noop, chooseFolder: noop, close: noop }));
  assert.match(move, /하는 날 고르기/);
  assert.match(move, /disabled="">폴더 바꾸기 <small>위 할 일과 같은 폴더를 써요/);
  assert.doesNotMatch(move, /다른 폴더로 옮기기/);
});

test('하는 중: 하는 중 badge, 하위 목록 + 쓰기 줄, 끝내기 · 기록하기 · 잠시 멈추기 · 메모, 큰 자세히 보기 줄, 옮기기, 폴더 바꾸기 · 일반 할 일로 바꾸기, 지우기', () => {
  const a = task('a', '책 읽기', { do_time: '20:00:00', ext: { ongoing: { mode: 'active', started_on: '2026-11-28', active_since: '2026-11-28' } } });
  const c1 = task('c1', '1장 읽기', { parent_id: 'a', folder_id: null, do_unit: 'none', do_date: null, do_time: null, status: 'done' });
  const c2 = task('c2', '2장 읽기', { parent_id: 'a', folder_id: null, do_unit: 'day', do_date: TODAY, do_time: '14:00:00' });
  const s = store([a, c1, c2]);
  const row = rowsOf(s, [a], folders, TODAY)[0];
  const actions = { moveWhen: noop, pickFolder: noop, remove: noop };
  const html = renderToStaticMarkup(React.createElement(OngoingSheet, { store: s, row, today: TODAY, writable: true, close: noop, record: noop, detail: noop, actions }));
  skeleton(html);
  assert.match(html, /data-v4-menu-kind="ongoing"/);
  assert.ok(html.includes('>하는 중</span>') && html.includes('이사 준비 · 시작 11/28'));
  assert.doesNotMatch(html, /data-v4-menu-meta="">[^]*?자세히 ›/, 'head no longer carries small 자세히 ›');
  assert.ok(html.indexOf('data-v4-ongoing-sheet-subs=""') < html.indexOf('data-v4-menu-group="tiles"'), 'subtasks sit above tiles');
  assert.match(html, /data-v4-ongoing-sub-count="">1\/2</);
  assert.match(html, /placeholder="\+ 하위 할 일"/);
  assert.match(html, /data-v4-ongoing-sub-when="">오늘 14:00</);
  assert.deepEqual(keys(group(html, 'tiles'), 'data-v4-menu-tile'), ['done', 'progress', 'pause', 'memo']);
  assert.ok(group(html, 'tiles').includes('>잠시 멈추기<'));
  assert.ok(html.indexOf('data-v4-menu-group="tiles"') < html.indexOf('data-v4-menu-group="detail"'), 'big 자세히 보기 sits below tiles');
  assert.ok(html.indexOf('data-v4-menu-group="detail"') < html.indexOf('data-v4-menu-group="date"'), 'big 자세히 보기 sits above 옮기기');
  assert.ok(group(html, 'detail').includes('자세히 보기') && group(html, 'detail').includes('날짜 · 폴더 · 기록 · 링크'));
  assert.ok(group(html, 'date').includes('옮기기') && group(html, 'date').includes('옮겨도 하는 중 표시는 남아요'));
  assert.deepEqual(keys(group(html, 'change'), 'data-v4-menu-row'), ['folder-pick', 'return']);
  assert.ok(group(html, 'change').includes('일반 할 일로 바꾸기') && !html.includes('하위 할 일 추가 —') && !html.includes('자세히의 하위 할 일 칸에서 써요'));
  assert.deepEqual(keys(group(html, 'danger'), 'data-v4-menu-row'), ['delete']);
  // Paused: the tile says 다시 시작. Outside TaskActions: only what the sheet does on its own.
  const paused = rowsOf(store([{ ...a, ext: { ongoing: { mode: 'paused', started_on: '2026-11-28', active_since: '2026-11-28' } } }]),
    [{ ...a, ext: { ongoing: { mode: 'paused', started_on: '2026-11-28', active_since: '2026-11-28' } } }], folders, TODAY)[0];
  assert.ok(renderToStaticMarkup(React.createElement(OngoingSheet, { store: s, row: paused, today: TODAY, writable: true, close: noop, record: noop })).includes('>다시 시작<'));
  const bare = renderToStaticMarkup(React.createElement(OngoingSheet, { store: s, row, today: TODAY, writable: true, close: noop, record: noop }));
  assert.equal(group(bare, 'detail'), '');
  assert.equal(group(bare, 'date'), '');
  assert.deepEqual(keys(group(bare, 'change'), 'data-v4-menu-row'), ['return']);
  assert.equal(group(bare, 'danger'), '');
});

test('반복 회차: rule badge, 끝내기 · 기록하기 · 이번은 안 함 · 메모, 이번만 옮기기, 반복 고치기, 반복 그만두기 · 반복 지우기 under the line', () => {
  const repeat = { id: 'r', title: '물 마시기', memo: null, folder_id: 'f', time: null, checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01',
    ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null, seq: 1, created_at: '', updated_at: '', deleted_at: null,
    delete_batch: null, origin: null, ext: {}, groups: {} } as unknown as TuRepeat;
  const html = renderToStaticMarkup(React.createElement(RepeatRowV4, { store: store([], [repeat]), repeat, day: TODAY, today: TODAY, initialModal: 'menu' }));
  const menu = html.slice(html.indexOf('data-v4-menu-kind="repeat"') - 200);
  skeleton(menu);
  assert.ok(menu.includes('>매일</span>') && menu.includes('12월 1일 화요일 · 이사 준비') && menu.includes('자세히 ›'));
  assert.deepEqual(keys(group(menu, 'tiles'), 'data-v4-menu-tile'), ['done', 'progress', 'skip', 'memo']);
  // 메뉴 정리 1차 (12/10) changed this on purpose: a repeat round's word is '이번은 안 함' (an ordinary task's is '안 함').
  assert.ok(group(menu, 'tiles').includes('>이번은 안 함<'));
  assert.ok(group(menu, 'date').includes('이번만 옮기기') && group(menu, 'date').includes('이번만 일반 할 일이 돼요'));
  assert.match(group(menu, 'date'), /aria-pressed="true" disabled=""[^>]*>오늘</);
  assert.deepEqual(keys(group(menu, 'change'), 'data-v4-menu-row'), ['rule']);
  assert.deepEqual(keys(group(menu, 'danger'), 'data-v4-menu-row'), ['stop', 'delete']);
  assert.ok(group(menu, 'danger').includes('오늘부터 안 나와요. 지난 기록은 남아요') && group(menu, 'danger').includes('반복을 휴지통으로 보내요'));
});

test('PC: 240px popover beside the row keeps the same order and exposes both weeks', () => {
  const t = task('t', '업체 견적 받기');
  const html = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task: t, folderName: '이사 준비', anchor: {} as Element }));
  skeleton(html);
  assert.match(html, /data-v4-pop="below"/);
  assert.equal(keys(group(html, 'date'), 'data-when-day').length, 14);
  assert.match(html, /data-when-day="2026-12-09" aria-label="12월 9일 \(수\)"/);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, 'LineMenu.tsx'), 'utf8') as string;
  assert.ok(src.includes('placePopover(r,col,window.innerHeight,el.scrollHeight,{maxWidth:240})'));
});
