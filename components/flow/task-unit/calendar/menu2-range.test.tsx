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
import { calendarBlockRows, calendarDoneCount, doneCountLabel, type CalendarListInput } from '../../../../lib/flow/task-unit/compute/calendar-done';
import { calendarListTasks } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { newFolderId, newOpId } from '../../../../lib/flow/task-unit/model/ids';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { CalendarV12 } = req('./CalendarV12') as typeof import('./CalendarV12');
type CalendarBoardAt = import('./CalendarV12').CalendarBoardAt;
const { PcTimePanel, saveSlotDraftOnLeave } = req('../today/PcTimePanel') as typeof import('../today/PcTimePanel');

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
  const inits: Record<string, string>[] = [{ [PC_PANEL_STORAGE_KEY]: JSON.stringify({ view: 'day', folded: false }) }, {}, { [PC_PANEL_STORAGE_KEY]: '{oops' }];
  for (const init of inits) {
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

const mkRepeat = (id: string, title: string, folderId: string | null = null, rule: Record<string, unknown> = { freq: 'daily' }): TuRepeat => ({
  id, title, memo: null, folder_id: folderId, time: null, checklist: [], rule, start_date: '2026-11-01', ends: { kind: 'none' },
  notify_off: false, stopped_on: null, prev_repeat_id: null, goal: null, seq: 1, created_at: '', updated_at: '', deleted_at: null,
  ext: {}, delete_batch: null, origin: null, groups: {},
} as unknown as TuRepeat);
const mkOcc = (repeatId: string, day: string, doneOn: string): TuOccurrence => ({
  id: 'occ-' + repeatId + day, repeat_id: repeatId, day, status: 'done', percent: 100, time: null, done_on: doneOn, title_snapshot: '반복',
  done_item_ids: [], detached_task_id: null, memo: null, ext: {}, at_ms: 0, device_id: 'd', seq: 1, created_at: '', updated_at: '', deleted_at: null,
} as unknown as TuOccurrence);

test('Codex ② r1 P1-4 + r2: every count is the number of done rows the 캘린더 lists, from one function', () => {
  const T = '2026-12-14';
  const ongoing = { ongoing: { mode: 'active', started_on: '2026-11-30', active_since: '2026-11-30' } };
  const tasks = [
    // Due 11/30, finished 12/1: listed (and counted) on 11/30.
    mkTask('a', '서류 내기', { do_date: '2026-11-30', status: 'done', done_on: '2026-12-01' }),
    mkTask('b', '창문 닦기', { do_date: '2026-12-02', status: 'done', done_on: '2026-12-02', folder_id: 'folder-clean' }),
    mkTask('c', '날짜 없이 끝냄', { do_unit: 'none', do_date: null, status: 'done', done_on: '2026-12-02' }),
    mkTask('d', '남은 일', { do_date: '2026-12-02' }),
    // A 하는 중 planned 11/30 and finished 12/14: it has no single day, so it is listed where it was finished.
    mkTask('e', '발표 준비', { do_date: '2026-11-30', status: 'done', done_on: T, ext: ongoing }),
    // An open 하는 중 is on no day.
    mkTask('f', '책 읽기', { do_date: '2026-12-02', ext: ongoing }),
  ];
  const repeats = [mkRepeat('rep-water', '물 마시기'), mkRepeat('rep-week', '주 2번 운동', null, { freq: 'weekly', period_only: true }),
    mkRepeat('rep-month', '달마다 정산', null, { freq: 'monthly', period_only: true })];
  const occurrences = [mkOcc('rep-water', '2026-11-30', '2026-12-01'), mkOcc('rep-week', '2026-12-14', T), mkOcc('rep-month', '2026-12-01', T)];
  const listed = calendarListTasks(tasks);
  const folders = [{ id: 'folder-clean', title: '주말 대청소', deleted_at: null, sort_key: 'F' }] as never[];
  const input = (folderId: string | null = null): CalendarListInput => ({ blocks: buildTaskBlocks(listed, folders), storeTasks: tasks, timeBlocks: [],
    repeats, occurrences, folderId, today: T });
  const rows = (unit: 'day' | 'week' | 'month', date: string, folderId: string | null = null) => calendarBlockRows(input(folderId), unit, date);
  const doneIds = (unit: 'day' | 'week' | 'month', date: string) => rows(unit, date).filter(r => r.done).map(r => r.id).sort();
  const count = (from: string, to: string, folderId: string | null = null) => calendarDoneCount(input(folderId), from, to);
  // Each case: the count equals the done rows the list holds in that span.
  assert.deepEqual(doneIds('day', '2026-11-30'), ['a', 'rep-water|2026-11-30']);
  assert.equal(count('2026-11-30', '2026-11-30'), 2);
  assert.deepEqual(doneIds('day', '2026-12-01'), []);
  assert.deepEqual(doneIds('day', T), ['e'], 'the finished 하는 중 is on 12/14');
  assert.ok(!rows('day', '2026-11-30').some(r => r.id === 'e'), '…and not on 11/30');
  assert.ok(!rows('day', '2026-12-02').some(r => r.id === 'f'), 'an open 하는 중 is on no day');
  assert.deepEqual(doneIds('week', T), ['rep-week|2026-12-14'], 'the weekly repeat is in its week row');
  assert.deepEqual(doneIds('month', '2026-12-01'), ['rep-month|2026-12-01'], 'the monthly repeat is in its month row');
  assert.equal(count(T, '2026-12-20'), 2, 'this week: the 하는 중 (12/14) + the weekly repeat (week row starts 12/14)');
  assert.equal(count('2026-12-01', '2026-12-31'), 4, 'December: 12/2 task, 하는 중, weekly and monthly repeats');
  assert.equal(count('2026-11-01', '2026-11-30'), 2, 'November: the two rows listed on 11/30, not the 하는 중');
  assert.equal(count('2026-12-01', '2026-12-31', 'folder-clean'), 1, 'folder filter: the same rows, that folder only');
  assert.equal(count(T, '2026-12-16'), 1, 'a 3일 span holds no whole week: only the 하는 중 day row');
  assert.equal(count('2026-11-30', '2026-12-06'), 3, 'the week of 11/30: its days only, the December row is not inside it');
  assert.equal(doneCountLabel(2), '2개 끝냄');
  assert.equal(doneCountLabel(0), '');
  // The 캘린더 itself reads the same function for its heads and its period rows.
  const html = (d: string) => renderToStaticMarkup(React.createElement(CalendarV12, { ...calendarProps(d, tasks), blocks: buildTaskBlocks(listed, folders), folders, repeats, occurrences }));
  assert.match(html('2026-12-01'), /data-v12-done-month="">12월 4개 끝냄</);
  assert.match(html('2026-11-30'), /data-v12-done-week="">11월 30일 주 3개 끝냄</, '11/30 two + 12/2 one');
  assert.match(html('2026-12-15'), /data-v12-done-week="">이번 주 2개 끝냄</);
  const src = readFileSync(join(__dirname, 'CalendarV12.tsx'), 'utf8');
  assert.match(src, /calendarDoneCount\(listInput, from, to\)/);
  assert.match(src, /calendarBlockRows\(listInput, 'week', periodStart\('week', day\)\)\.length/);
  assert.match(src, /calendarIndex\(calendarListTasks\(tasks\), today, scope, false\)/);
  assert.match(readFileSync(join(__dirname, '../today/TuToday.tsx'), 'utf8'), /const rows=calendarListTasks\(tasks\)/);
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
  assert.match(html, /data-tu-scroll="past" data-tu-day="2026-12-12" class="pastRows"/, 'its lines offer no ⋮⋮ (CSS .pastRows)');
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

test('②a + Codex ② r1: the PC 캘린더 head is one choice [3일 · 주 · 달 · 년]; the board gets the picked day and the folder', () => {
  const boards: CalendarBoardAt[] = [];
  const props = { ...calendarProps('2026-12-16', []), folders: [{ id: 'folder-clean', title: '주말 대청소', deleted_at: null, sort_key: 'F' }] as never[], board: (at: CalendarBoardAt) => { boards.push(at); return React.createElement('div', { 'data-test-board': at.view }); } };
  const html = renderToStaticMarkup(React.createElement(CalendarV12, props));
  for (const v of ['3day', 'week', 'month', 'year']) assert.ok(html.includes('data-v12-range-view="' + v + '"'), v);
  assert.equal((html.match(/data-v12-range-view="[^"]+" aria-pressed="true"/g) ?? []).length, 1, 'exactly one view pressed');
  assert.ok(html.includes('data-v12-range-view="week" aria-pressed="true"'), 'default 주 (no stored choice)');
  assert.equal(boards.length, 1);
  assert.equal(boards[0].view, 'week');
  assert.equal(boards[0].day, '2026-12-16', 'the board shows the picked day');
  assert.equal(boards[0].folder, null);
  assert.ok(html.includes('data-test-board="week"'));
  assert.ok(html.includes('data-v12-calendar="board"'));
  assert.ok(html.includes('aria-label="고른 날의 할 일" data-v12-dayrows="" data-v4-grid-drop=""'), 'a day from today on: its lines drag onto the board');
  assert.ok(html.includes('aria-label="폴더: 모든 폴더"'), 'the folder filter stays on the board head');
  const past = renderToStaticMarkup(React.createElement(CalendarV12, { ...props, ...calendarProps('2026-12-12', []), board: props.board }));
  assert.ok(!past.includes('data-v12-dayrows'), 'a past day: no drag onto the board');
  // Without a board (tablet, phone, old screen) the head is [달 · 년] as before.
  const phoneHtml = renderToStaticMarkup(React.createElement(CalendarV12, calendarProps('2026-12-14', [])));
  assert.ok(!phoneHtml.includes('data-v12-range-view'));
  assert.ok(phoneHtml.includes('data-v12-calendar="month"'));
  const src = readFileSync(join(__dirname, 'CalendarV12.tsx'), 'utf8');
  assert.match(src, /const \[view, setView\] = useState<CalendarRangeView>\(initial\);/);
  assert.doesNotMatch(src, /setGridView|useState\(initial === 'year'\)/, 'no second view state');
  assert.match(readFileSync(join(__dirname, 'CalendarV12.module.css'), 'utf8'), /\.pastRows :global\(\[data-tu-grip\]\) \{ display: none !important; \}/);
  // TuToday hands the board only to PC preview, as the same PcTimePanel in mode 'range' with the shared day and folder.
  const today = readFileSync(join(__dirname, '../today/TuToday.tsx'), 'utf8');
  assert.match(today, /board=\{preview && desktop\?at=><PcTimePanel mode="range" rangeView=\{at\.view\} onRange=\{at\.range\} day=\{at\.day\} select=\{at\.select\} folder=\{at\.folder\}/);
});

const panelStore = (tasks: TuTask[]) => ({
  deviceId: 'device-1', readOnly: false, getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
  getDayRecords: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [], getHeld: () => [],
  getSyncNotice: () => null, getStatus: () => ({ state: 'saved', count: 0 }), getHasUnsent: () => false, getTimeBlocks: () => [],
  subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {},
} as unknown as TuStore);

test('Codex ② r1 P1-2/P1-3: the board shows the picked day\'s page and only the picked folder\'s blocks', () => {
  const tasks = [
    mkTask('t-clean', '창문 닦기', { do_date: '2026-12-11', do_time: '10:00', folder_id: 'folder-clean' }),
    mkTask('t-talk', '자료 목차', { do_date: '2026-12-11', do_time: '14:00', folder_id: 'folder-talk' }),
    mkTask('t-none', '점심 약속', { do_date: '2026-12-12', do_time: '12:30' }),
  ];
  const render = (over: Record<string, unknown>) => renderToStaticMarkup(React.createElement(PcTimePanel, {
    store: panelStore(tasks), tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: '2026-12-14', monthCalendar: null,
    nowMinutes: 600, mode: 'range', rangeView: 'week', ...over,
  }));
  const week = render({ day: '2026-12-12' });
  assert.ok(week.includes('data-v4-col-head="2026-12-07"') && week.includes('data-v4-col-head="2026-12-13"'), 'the week of 12/12, not of today');
  assert.ok(!week.includes('data-v4-col-head="2026-12-14"'));
  assert.ok(week.includes('창문 닦기') && week.includes('자료 목차') && week.includes('점심 약속'), 'every folder without a filter');
  const three = render({ day: '2026-12-12', rangeView: '3day' });
  assert.ok(three.includes('data-v4-col-head="2026-12-12"'));
  // Codex ② r2: 주 → 3일 with 12/17 picked shows the 3 days from 12/17 (the page follows the view as well as the pick).
  const three17 = render({ day: '2026-12-17', rangeView: '3day' });
  assert.ok(three17.includes('data-v4-col-head="2026-12-17"') && !three17.includes('data-v4-col-head="2026-12-14"'));
  const clean = render({ day: '2026-12-12', folder: { id: 'folder-clean', title: '주말 대청소' } });
  assert.ok(clean.includes('창문 닦기'));
  assert.ok(!clean.includes('자료 목차') && !clean.includes('점심 약속'), 'other folders\' blocks are not shown, so they cannot be dragged');
  // A page turned on the board picks the day it lands on; the empty slot's line goes into the picked folder.
  const src = readFileSync(join(__dirname, '../today/PcTimePanel.tsx'), 'utf8');
  assert.match(src, /if \(pickDay && pickedDay !== anchor\) pickDay\(anchor\);/);
  assert.match(src, /\[range, pickedDay, gridView\]\);/, 'a view change also brings the picked day into the page');
  assert.match(src, /const res = slotWrite\(store, \{ \.\.\.at, text \}, mode === 'range' \? onlyFolder : null\);/);
});

async function realStore(owner: string) {
  const clock = Date.parse('2026-12-14T03:00:00Z');
  const server = new TuMemoryBackend([owner], () => clock);
  const mem = new Map<string, string>();
  const store = await createTuStore({
    owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } },
    transport: async reqArg => server.handle(owner, reqArg), wait: async () => {},
  });
  return { store, clock };
}

test('Codex ② r1 P1-1: an empty-slot line is saved when the panel goes away mid-typing — into the picked folder, same account only', async () => {
  const { store, clock } = await realStore('menu2-slot-draft');
  try {
    const folderId = newFolderId();
    await store.commitOps([{ kind: 'folder.put', id: folderId, opId: newOpId(), at: clock, row: { title: '주말 대청소', sort_key: 'F' } } as unknown as TuOp]);
    const folder = { id: folderId, title: '주말 대청소' };
    const me = () => 'account-a';
    const saved = await saveSlotDraftOnLeave(store, { day: '2026-12-16', startMin: 15 * 60, text: '욕실 줄눈 청소', owner: 'account-a' }, folder, me);
    assert.equal(saved.saved, true);
    const row = store.getTasks().find(t => t.title === '욕실 줄눈 청소');
    assert.ok(row, 'written');
    assert.equal(row!.do_date, '2026-12-16');
    assert.equal(row!.do_time?.slice(0, 5), '15:00');
    assert.equal(row!.folder_id, folderId, 'in the 캘린더\'s folder, not 폴더 없음');
    // Another account signed in on the way out: nothing written, the text comes back for the notice.
    const other = await saveSlotDraftOnLeave(store, { day: '2026-12-16', startMin: 600, text: '다른 계정 글', owner: 'account-a' }, null, () => 'account-b');
    assert.deepEqual(other, { saved: false, kept: '다른 계정 글' });
    assert.ok(!store.getTasks().some(t => t.title === '다른 계정 글'));
    // Nothing typed: nothing written.
    assert.deepEqual(await saveSlotDraftOnLeave(store, { day: '2026-12-16', startMin: 600, text: '  ', owner: null }, null, null), { saved: false, kept: '' });
  } finally { store.close(); }
  // Wiring: the panel's unmount saves the draft, touch back closes the slot line or a block menu first (back-layers).
  const src = readFileSync(join(__dirname, '../today/PcTimePanel.tsx'), 'utf8');
  assert.match(src, /void saveSlotDraftOnLeave\(at, draft, folder, owner\)/);
  assert.match(src, /onChange=\{e => \{ if \(inlineDraft\.current\) inlineDraft\.current\.text = e\.currentTarget\.value; \}\}/);
  assert.match(src, /useBackLayer\(panelRef, \(\) => \{\n?\r?\n?\s*if \(inline\) void endInline\('save'/);
});
