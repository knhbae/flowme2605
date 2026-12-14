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
import { calendarDoneCount, doneCountLabel } from '../../../../lib/flow/task-unit/compute/calendar-done';
import { calendarIndex } from '../../../../lib/flow/task-unit/compute/workspace';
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

const mkRepeat = (id: string, title: string, folderId: string | null = null): TuRepeat => ({
  id, title, memo: null, folder_id: folderId, time: null, checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' },
  notify_off: false, stopped_on: null, prev_repeat_id: null, goal: null, seq: 1, created_at: '', updated_at: '', deleted_at: null,
  ext: {}, delete_batch: null, origin: null, groups: {},
} as unknown as TuRepeat);
const mkOcc = (repeatId: string, day: string, doneOn: string): TuOccurrence => ({
  id: 'occ-' + repeatId + day, repeat_id: repeatId, day, status: 'done', percent: 100, time: null, done_on: doneOn, title_snapshot: '물 마시기',
  done_item_ids: [], detached_task_id: null, memo: null, ext: {}, at_ms: 0, device_id: 'd', seq: 1, created_at: '', updated_at: '', deleted_at: null,
} as unknown as TuOccurrence);

test('Codex ② r1 P1-4: a done count and the past-day list read the same day — the day the 캘린더 lists the item', () => {
  // Due 11/30, finished on 12/1: the list shows both on 11/30, so 11/30 counts them and December does not.
  const tasks = [
    mkTask('a', '서류 내기', { do_date: '2026-11-30', status: 'done', done_on: '2026-12-01' }),
    mkTask('b', '창문 닦기', { do_date: '2026-12-02', status: 'done', done_on: '2026-12-02', folder_id: 'folder-clean' }),
    mkTask('c', '날짜 없이 끝냄', { do_unit: 'none', do_date: null, status: 'done', done_on: '2026-12-02' }),
    mkTask('d', '남은 일', { do_date: '2026-12-02' }),
  ];
  const repeats = [mkRepeat('rep-water', '물 마시기')];
  const occurrences = [mkOcc('rep-water', '2026-11-30', '2026-12-01')];
  const count = (from: string, to: string, folder: string | null = null) =>
    calendarDoneCount(calendarIndex(tasks, '2026-12-14', folder, false).days, repeats, occurrences, from, to, folder, '2026-12-14');
  assert.equal(count('2026-11-30', '2026-11-30'), 2, 'task + repeat counted on 11/30, where they are listed');
  assert.equal(count('2026-12-01', '2026-12-01'), 0, '12/1 lists nothing, counts nothing');
  assert.equal(count('2026-12-01', '2026-12-31'), 1, 'December: only the 12/2 task (a dateless done task is on no day)');
  assert.equal(count('2026-12-01', '2026-12-31', 'folder-clean'), 1);
  assert.equal(count('2026-11-01', '2026-12-31', 'folder-clean'), 1, 'folder filter: the unfiled repeat is out');
  assert.equal(doneCountLabel(2), '2개 끝냄');
  assert.equal(doneCountLabel(0), '');
  // The 캘린더 itself: 12/1 shows no December count from the 11/30 rows; 11/30's week has them.
  const html = (d: string) => renderToStaticMarkup(React.createElement(CalendarV12, { ...calendarProps(d, tasks), repeats, occurrences }));
  assert.match(html('2026-12-01'), /data-v12-done-month="">12월 1개 끝냄</);
  assert.match(html('2026-11-30'), /data-v12-done-week="">11월 30일 주 3개 끝냄</);
  // One rule: the head counts come from the 캘린더's own index (the rows behind its marks and lists).
  const src = readFileSync(join(__dirname, 'CalendarV12.tsx'), 'utf8');
  assert.match(src, /calendarDoneCount\(index\.days, repeats, occurrences, from, to, scope, today\)/);
  assert.doesNotMatch(src, /completedHistoryItems/);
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
  const clean = render({ day: '2026-12-12', folder: { id: 'folder-clean', title: '주말 대청소' } });
  assert.ok(clean.includes('창문 닦기'));
  assert.ok(!clean.includes('자료 목차') && !clean.includes('점심 약속'), 'other folders\' blocks are not shown, so they cannot be dragged');
  // A page turned on the board picks the day it lands on; the empty slot's line goes into the picked folder.
  const src = readFileSync(join(__dirname, '../today/PcTimePanel.tsx'), 'utf8');
  assert.match(src, /if \(pickDay && pickedDay !== anchor\) pickDay\(anchor\);/);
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
