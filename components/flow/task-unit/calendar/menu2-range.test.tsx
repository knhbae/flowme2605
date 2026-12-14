// 메뉴 나무 v2 ② (12/14): 오늘's right column is '일' only and a stored 3일·주·달 moves to the 캘린더 board (②a); the 캘린더
// shows a past day's done items unfolded and 'N개 끝냄' on the week · month · board heads (②b). Synthetic data only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CALENDAR_RANGE_STORAGE_KEY, migratePcPanelPref, PC_PANEL_STORAGE_KEY, readCalendarRange, readPcPanelPref, writeCalendarRange,
} from '../../../../lib/flow/task-unit/compute/time-grid';
import { doneCountBetween, doneCountLabel } from '../../../../lib/flow/task-unit/compute/calendar-done';
import { completedHistoryItems } from '../../../../lib/flow/task-unit/compute/past-days';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { CalendarV12 } = req('./CalendarV12') as typeof import('./CalendarV12');

function memoryStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  const writes: [string, string][] = [];
  return { map, writes, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { writes.push([k, v]); map.set(k, v); } };
}
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null, do_unit: 'day', do_date: '2026-12-12',
  do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null,
  ...over,
} as TuTask);

test('②a: a stored 달 (or 3일·주) on 오늘 opens 일, keeps 접기, and moves once to the 캘린더 board', () => {
  for (const view of ['month', 'week', '3day'] as const) {
    const storage = memoryStorage({ [PC_PANEL_STORAGE_KEY]: JSON.stringify({ view, folded: true }) });
    assert.deepEqual(migratePcPanelPref(storage), { view: 'day', folded: true }, view);
    assert.deepEqual(JSON.parse(storage.map.get(PC_PANEL_STORAGE_KEY)!), { view: 'day', folded: true }, 'stored back as 일');
    assert.equal(readCalendarRange(storage), view, 'the 캘린더 board starts where 오늘 was');
    assert.deepEqual(migratePcPanelPref(storage), { view: 'day', folded: true }, 'second read: nothing more to move');
    assert.equal(storage.writes.length, 2);
  }
  // The board already has its own choice: it is not overwritten.
  const chosen = memoryStorage({ [PC_PANEL_STORAGE_KEY]: JSON.stringify({ view: 'month', folded: false }), [CALENDAR_RANGE_STORAGE_KEY]: JSON.stringify({ view: '3day' }) });
  assert.equal(migratePcPanelPref(chosen).view, 'day');
  assert.equal(readCalendarRange(chosen), '3day');
  // 일 already, nothing stored, or broken: 일 and no writes.
  for (const init of [{ [PC_PANEL_STORAGE_KEY]: JSON.stringify({ view: 'day', folded: false }) }, {}, { [PC_PANEL_STORAGE_KEY]: '{oops' }]) {
    const storage = memoryStorage(init);
    assert.equal(migratePcPanelPref(storage).view, 'day');
    assert.deepEqual(storage.writes, []);
  }
  assert.equal(migratePcPanelPref(undefined).view, 'day', 'no storage (private mode)');
  // A storage that throws on write still opens 일.
  const full = { getItem: (k: string) => k === PC_PANEL_STORAGE_KEY ? JSON.stringify({ view: 'week', folded: false }) : null, setItem: () => { throw new Error('full'); } };
  assert.equal(migratePcPanelPref(full).view, 'day');
  // readPcPanelPref still reads what is stored (the migration is the only path that changes it).
  assert.equal(readPcPanelPref(memoryStorage({ [PC_PANEL_STORAGE_KEY]: JSON.stringify({ view: 'week', folded: false }) })).view, 'week');
  // The board's own value: default 주, unknown → 주, saved as written.
  assert.equal(readCalendarRange(memoryStorage()), 'week');
  assert.equal(readCalendarRange(memoryStorage({ [CALENDAR_RANGE_STORAGE_KEY]: JSON.stringify({ view: 'day' }) })), 'week');
  const board = memoryStorage(); writeCalendarRange(board, 'year'); assert.equal(readCalendarRange(board), 'year');
  // PcTimePanel loads through the migration.
  const panel = readFileSync(join(__dirname, '../today/PcTimePanel.tsx'), 'utf8');
  assert.match(panel, /const pref = migratePcPanelPref\(localStorage\);/);
  assert.doesNotMatch(panel, /VIEW_TABS/);
});

test('②b: done count by done day, within the span, by folder; items without a done day are not counted', () => {
  const tasks = [
    mkTask('a', '창문 닦기', { status: 'done', done_on: '2026-12-12', folder_id: 'folder-clean' }),
    mkTask('b', '보험 서류 내기', { status: 'done', done_on: '2026-12-14' }),
    mkTask('c', '지난달 일', { status: 'done', done_on: '2026-11-30' }),
    mkTask('d', '날짜 모름', { status: 'done', done_on: null }),
    mkTask('e', '아직 남은 일', { status: 'open' }),
    mkTask('f', '지운 일', { status: 'done', done_on: '2026-12-13', deleted_at: '2026-12-13T00:00:00Z' }),
  ];
  const items = completedHistoryItems(tasks, [], []);
  assert.equal(doneCountBetween(items, '2026-12-07', '2026-12-13'), 1);
  assert.equal(doneCountBetween(items, '2026-12-01', '2026-12-31'), 2);
  assert.equal(doneCountBetween(items, '2026-12-01', '2026-12-31', 'folder-clean'), 1);
  assert.equal(doneCountBetween(items, '2026-11-01', '2026-12-31'), 3);
  assert.equal(doneCountLabel(2), '2개 끝냄');
  assert.equal(doneCountLabel(0), '');
});

const calendarProps = (day: string, tasks: TuTask[], calls: { foldDone?: boolean }[] = []) => ({
  day, today: '2026-12-14', select: () => {}, tasks, folders: [], blocks: buildTaskBlocks(tasks, []), repeats: [], occurrences: [],
  store: { getTask: () => undefined } as unknown as TuStore,
  render: (_block: unknown, options: { v4?: { head?: React.ReactNode; foldDone?: boolean } } = {}) => {
    calls.push({ foldDone: options.v4?.foldDone });
    return React.createElement('div', { 'data-test-block': '' }, options.v4?.head);
  },
});

test('②b: a past day on the 캘린더 shows its done items unfolded; the month and week heads say how many were finished', () => {
  const tasks = [
    mkTask('a', '창문 닦기', { status: 'done', done_on: '2026-12-12', do_date: '2026-12-12' }),
    mkTask('b', '보험 서류 내기', { status: 'done', done_on: '2026-12-08', do_date: '2026-12-08' }),
    mkTask('c', '오늘 할 일', { status: 'done', done_on: '2026-12-14', do_date: '2026-12-14' }),
  ];
  const past: { foldDone?: boolean }[] = [];
  const html = renderToStaticMarkup(React.createElement(CalendarV12, calendarProps('2026-12-12', tasks, past)));
  assert.ok(html.includes('data-v12-past-hint=""'), 'still the past-day hint');
  assert.equal(past.at(-1)?.foldDone, false, 'past day: done items unfolded');
  assert.match(html, /data-v12-done-week="">12월 7일 주 2개 끝냄</);
  assert.match(html, /data-v12-done-month="">12월 3개 끝냄</);
  // Today keeps its done items folded as before; this week's head says 이번 주.
  const now: { foldDone?: boolean }[] = [];
  const todayHtml = renderToStaticMarkup(React.createElement(CalendarV12, calendarProps('2026-12-14', tasks, now)));
  assert.equal(now[0]?.foldDone, true);
  assert.match(todayHtml, /data-v12-done-week="">이번 주 1개 끝냄</);
  // Nothing finished in the span: no count line.
  const empty = renderToStaticMarkup(React.createElement(CalendarV12, calendarProps('2027-02-10', [])));
  assert.ok(!empty.includes('data-v12-done-count'));
});

test('②a: on PC the 캘린더 head is [3일 · 주 · 달 · 년] and the board is drawn by the time grid it is given', () => {
  const boards: string[] = [];
  const props = { ...calendarProps('2026-12-14', []), board: (view: '3day' | 'week') => { boards.push(view); return React.createElement('div', { 'data-test-board': view }); } };
  const html = renderToStaticMarkup(React.createElement(CalendarV12, props));
  for (const v of ['3day', 'week', 'month', 'year']) assert.ok(html.includes('data-v12-range-view="' + v + '"'), v);
  assert.ok(html.includes('data-v12-range-view="week" aria-pressed="true"'), 'default 주 (no stored choice)');
  assert.deepEqual(boards, ['week']);
  assert.ok(html.includes('data-test-board="week"'));
  assert.ok(html.includes('data-v12-calendar="board"'));
  assert.ok(html.includes('aria-label="고른 날의 할 일"'), 'the picked day stays on the right');
  // Without a board (phone, tablet, old screen) the head is [달 · 년] as before.
  const phoneHtml = renderToStaticMarkup(React.createElement(CalendarV12, calendarProps('2026-12-14', [])));
  assert.ok(!phoneHtml.includes('data-v12-range-view'));
  assert.ok(phoneHtml.includes('data-v12-calendar="month"'));
  // TuToday hands the board only to PC preview, as the same PcTimePanel in mode 'range'.
  const today = readFileSync(join(__dirname, '../today/TuToday.tsx'), 'utf8');
  assert.match(today, /board=\{preview && desktop\?\(view,show,range\)=><PcTimePanel mode="range" rangeView=\{view\} onRange=\{range\}/);
});
