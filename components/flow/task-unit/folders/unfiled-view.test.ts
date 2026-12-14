// 오늘 폴더 머리 v2 (12/8, mockup today-folder-head-v2 ③ · ⑤): the '폴더 없음' page (tasks in no folder by 밀린 일 / 오늘 /
// 다가오는 일 / 날짜 없는 일), the folder list's '폴더 없음 N' row, and how the workspace opens them and comes back to 오늘.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { HEADER_BRIDGE_SELECTOR } from '../../../../lib/flow/task-unit/compute/keyboard-nav';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { BlockOptions, RenderBlock } from '../today/DayBlock';
import { planUnfiled, unfiledOpenCount, unfiledPartLabel } from './unfiled-plan';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });

const { UnfiledView } = req('./UnfiledView') as typeof import('./UnfiledView');
const { FolderJourneyList } = req('./FolderJourneyList') as typeof import('./FolderJourneyList');
const { useOverdue } = req('../daily/overdue-core') as typeof import('../daily/overdue-core');
const { V14_UI } = req('../v14-flag') as typeof import('../v14-flag');

const TODAY = '2026-12-08'; // 화

/** The today screen's 밀린 일 (TuToday: useOverdue(store,today,paused,V14_UI && preview), its chip and panel): task ids. */
function todayScreenLate(store: TuStore): string[] {
  let ids: string[] = [];
  function Probe() {
    const overdue = useOverdue(store, TODAY, new Set(), V14_UI && true);
    ids = [...overdue.items, ...overdue.older].filter(item => item.kind === 'task').map(item => item.id);
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  return ids;
}

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: 'm' + id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: {},
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});
const mkFolder = (id: string, title: string, over: Partial<TuFolder> = {}): TuFolder => ({
  id, title, icon: null, color: null, end_date: null, parent_id: null, pinned: false, closed_on: null, source: null,
  sort_key: id, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null, delete_batch: null, ext: {}, groups: {}, ...over,
});
function fakeStore(tasks: TuTask[], folders: TuFolder[] = []): TuStore {
  return {
    owner: 'test-unfiled', deviceId: 'dev1', readOnly: false,
    getTask: (id: string) => tasks.find(t => t.id === id), getTasks: () => tasks, getFolders: () => folders,
    getRepeats: () => [], getOccurrences: () => [], getDayRecords: () => [], getRecordNotes: () => [], getDayMemos: () => [],
    getConflicts: () => [], getTimeBlocks: () => [],
    subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {},
    commitOps: async () => {}, setDone: async () => {}, undo: async () => {},
  } as unknown as TuStore;
}

const work = mkFolder('f-work', '회사 일');
const gone = mkFolder('f-gone', '지운 폴더', { deleted_at: '2026-12-01T00:00:00Z' });
const folders = [work, gone];
const tasks = () => [
  mkTask('a-today', '세탁소에서 옷 찾기', { do_time: '12:00', sort_key: 'a' }),
  mkTask('a-sub', '영수증 챙기기', { parent_id: 'a-today', do_unit: 'none', do_date: null }),
  mkTask('b-done', '물 마시기', { status: 'done', percent: 100, done_on: TODAY, sort_key: 'b' }),
  mkTask('c-old-done', '지난주 끝낸 일', { do_date: '2026-12-01', status: 'done', percent: 100, done_on: '2026-12-01' }),
  mkTask('d-late', '은행 서류 내기', { do_date: '2026-12-05' }),
  mkTask('e-due', '보고서 마무리', { do_date: '2026-12-06', due_date: '2026-12-20' }),
  mkTask('f-next', '치과 예약 시간 확인하기', { do_date: '2026-12-11' }),
  mkTask('g-week', '책상 정리', { do_unit: 'week', do_date: '2026-12-07' }),
  mkTask('h-none', '우유 사기', { do_unit: 'none', do_date: null }),
  mkTask('i-gone', '지운 폴더에 있던 일', { folder_id: 'f-gone', do_unit: 'none', do_date: null }),
  mkTask('j-filed', '주간 회의 자료', { folder_id: 'f-work' }),
  mkTask('k-deleted', '지운 일', { deleted_at: '2026-12-07T00:00:00Z' }),
  mkTask('l-skip', '안 하기로 한 일', { status: 'skipped' }),
];

test('planUnfiled: 폴더에 안 넣은 최상위 할 일을 밀린 일 · 오늘 · 다가오는 일 · 날짜 없는 일로 (오늘 화면의 밀린 일 그대로)', () => {
  const rows = tasks();
  const plan = planUnfiled(buildTaskBlocks(rows, folders), TODAY, new Set(todayScreenLate(fakeStore(rows, folders))));
  const keys = (s: typeof plan.late) => s.parts.map(p => p.key);
  const ids = (s: typeof plan.late) => s.parts.flatMap(p => p.block.unfiled.map(l => l.task.id));
  // 밀린 일: the today screen's own set; a past day kept off it (due date still ahead) is under 오늘, marked carried.
  assert.deepEqual(keys(plan.late), ['day/2026-12-05']);
  assert.deepEqual(ids(plan.late), ['d-late']);
  // The carried one first (the today screen asks about 지난 일 at the top of today), then today's own lines, whose
  // '끝낸 일' fold ends the section.
  assert.deepEqual(keys(plan.today), ['day/2026-12-06', 'day/' + TODAY]);
  assert.deepEqual(plan.today.parts.map(p => !!p.carried), [true, false]);
  // QA P2 (12/8): top-level lines only — the line under '세탁소에서 옷 찾기' is not a row of its own here.
  assert.deepEqual(ids(plan.today), ['e-due', 'a-today', 'b-done'], "the carried one, then today's own lines (one done today, folded by the view)");
  for (const s of [plan.late, plan.today, plan.upcoming, plan.none]) for (const p of s.parts) assert.ok(p.block.unfiled.every(l => !l.depth), p.key + ': no 하위 rows');
  // 다가오는 일: this week's period (it runs now) before a later day.
  assert.deepEqual(keys(plan.upcoming), ['week/2026-12-07', 'day/2026-12-11']);
  assert.deepEqual(ids(plan.none), ['h-none', 'i-gone'], "a deleted folder's task is in no folder");
  assert.deepEqual([plan.late.open, plan.today.open, plan.upcoming.open, plan.none.open], [1, 2, 2, 2]);
  // Counted: open top-level tasks only (no subtask, no done, no filed, deleted or skipped one); the same as the list's row.
  assert.equal(plan.count, 7);
  assert.equal(unfiledOpenCount(rows, folders), 7);
  const all = [plan.late, plan.today, plan.upcoming, plan.none].flatMap(ids);
  for (const id of ['c-old-done', 'j-filed', 'k-deleted', 'l-skip']) assert.ok(!all.includes(id), id + ' is not listed');
  // Nothing in no folder: an empty plan.
  const none = planUnfiled(buildTaskBlocks([mkTask('x', '회의', { folder_id: 'f-work' })], folders), TODAY, new Set());
  assert.equal(none.count, 0);
  assert.equal(none.late.parts.length + none.today.parts.length + none.upcoming.parts.length + none.none.parts.length, 0);
});

test('unfiledPartLabel: 날짜 머리는 "11일 (금)", 다른 달은 "1월 5일 (화)", 기간은 "이번 주 안에", 오늘 · 날짜 없음은 머리 없음', () => {
  const day = (date: string) => ({ unit: 'day' as const, date, unfiled: [], folders: [] });
  assert.equal(unfiledPartLabel(day('2026-12-11'), TODAY), '11일 (금)');
  assert.equal(unfiledPartLabel(day('2026-12-05'), TODAY), '5일 (토)');
  assert.equal(unfiledPartLabel(day('2027-01-05'), TODAY), '1월 5일 (화)');
  assert.equal(unfiledPartLabel(day(TODAY), TODAY), null);
  assert.equal(unfiledPartLabel(day(TODAY), TODAY, true), '8일 (화)', "today's own lines under carried days get their date");
  assert.equal(unfiledPartLabel({ unit: 'week', date: '2026-12-07', unfiled: [], folders: [] }, TODAY), '이번 주 안에');
  assert.equal(unfiledPartLabel({ unit: 'month', date: '2026-12-01', unfiled: [], folders: [] }, TODAY), '이번 달 안에');
  assert.equal(unfiledPartLabel({ unit: 'none', date: null, unfiled: [], folders: [] }, TODAY), null);
});

type Call = { key: string; options: BlockOptions; ids: string[]; depths: number[] };
const capture = (calls: Call[]): RenderBlock => (block, options = {}) => {
  const key = (block.unit ?? 'day') + '/' + (block.date ?? '');
  calls.push({ key, options, ids: block.unfiled.map(l => l.task.id), depths: block.unfiled.map(l => l.depth) });
  return React.createElement('div', { 'data-test-block': key }, block.unfiled.map(l => React.createElement('p', { key: l.task.id, 'data-test-line': l.task.id }, l.task.title)));
};
/** Line ids the page lists in one section (from the capture's data-test-line marks). */
const sectionIds = (html: string, key: string) => {
  const from = html.indexOf('data-v4-unfiled-group="' + key + '"');
  if (from < 0) return [];
  const to = html.indexOf('data-v4-unfiled-group=', from + 1);
  return [...html.slice(from, to < 0 ? undefined : to).matchAll(/data-test-line="([^"]+)"/g)].map(m => m[1]);
};

test("UnfiledView SSR: 제목 '폴더 없음', 부제 '폴더에 넣지 않은 일 N개', 구역 순서, 줄은 기존 줄(render) 그대로", () => {
  const rows = tasks();
  const calls: Call[] = [];
  const html = renderToStaticMarkup(React.createElement(UnfiledView, {
    store: fakeStore(rows, folders), blocks: buildTaskBlocks(rows, folders), today: TODAY, render: capture(calls),
  }));
  assert.match(html, /data-v4-unfiled-page=""/);
  assert.match(html, /<h1 class="ufTitle"[^>]*>폴더 없음<\/h1>/);
  assert.match(html, /<p class="ufSub"[^>]*>폴더에 넣지 않은 일 7개<\/p>/);
  const at = (s: string) => html.indexOf('data-v4-unfiled-section="' + s + '"');
  assert.ok(at('late') >= 0 && at('late') < at('today') && at('today') < at('upcoming') && at('upcoming') < at('none'), '밀린 일 → 오늘 → 다가오는 일 → 날짜 없는 일');
  assert.match(html, /data-v4-unfiled-section="late"[^>]*>밀린 일 <span class="n">1<\/span>/);
  assert.match(html, /data-v4-unfiled-section="today"[^>]*>오늘 <span class="n">2<\/span>/);
  assert.match(html, /data-v4-unfiled-section="upcoming"[^>]*>다가오는 일 <span class="n">2<\/span>/);
  assert.match(html, /data-v4-unfiled-section="none"[^>]*>날짜 없는 일 <span class="n">2<\/span>/);
  // Date heads: past and later days, the week; today's own lines get theirs only under a carried day; 날짜 없는 일 none.
  const heads = [...html.matchAll(/data-v4-unfiled-date="[^"]*">([^<]*)</g)].map(m => m[1]);
  assert.deepEqual(heads, ['5일 (토)', '6일 (일)', '8일 (화)', '이번 주 안에', '11일 (금)']);
  assert.ok(html.indexOf('보고서 마무리') < html.indexOf('세탁소에서 옷 찾기'), "a carried one before today's own lines (and their 끝낸 일)");
  // Each block goes through the workspace's own render: no write line, no folder, no 하위 day rows, the head hidden.
  assert.deepEqual(calls.map(c => c.key), ['day/2026-12-05', 'day/2026-12-06', 'day/' + TODAY, 'week/2026-12-07', 'day/2026-12-11', 'none/']);
  for (const { key, options, depths } of calls) {
    assert.equal(options.folderId, null, key);
    assert.equal(options.showBlank, false, key);
    assert.equal(options.subRows, false, key);
    assert.equal(options.v4?.hideHead, true, key);
    assert.ok(depths.every(d => !d), key + ': top-level rows only');
    // QA P2 (12/8): 끝낸 일 as the today screen — today's own lines fold into its '끝낸 일 N' (todayFoldDone, the same kept
    // open/closed state); elsewhere a line done today stays a moment (자리 정리), then hides (끝낸 일 보기 shows it).
    assert.equal(options.v4?.foldDone, true, key + ': a line just done stays in place a moment');
    const own = key === 'day/' + TODAY;
    assert.equal(!!options.v4?.todayFoldDone, own, key);
    assert.equal(!!options.v4?.hideDone, !own, key);
  }
  // A past day's line kept off 밀린 일 sits under 오늘 without the row's '밀림' (the wrapper's CSS); today's own lines do not.
  assert.match(html, /data-v4-unfiled-part="day\/2026-12-06" class="carried" data-v4-unfiled-carried=""/);
  assert.equal((html.match(/data-v4-unfiled-carried=""/g) ?? []).length, 1);

  const empty = renderToStaticMarkup(React.createElement(UnfiledView, {
    store: fakeStore([], folders), blocks: buildTaskBlocks([], folders), today: TODAY, render: capture([]),
  }));
  assert.match(empty, /data-v4-unfiled-empty=""[^>]*>폴더에 넣지 않은 일이 없습니다.<\/p>/);
  assert.ok(!empty.includes('ufSub') && !empty.includes('data-v4-unfiled-section'));
});

test("QA P2 (12/8) 대조: 같은 데이터에서 '폴더 없음'의 밀린 일 = 오늘 화면의 밀린 일, 하위 · 끝낸 일은 줄로 안 나오고 개수 = 보이는 미완료 줄", () => {
  // The QA run's shape: one quiet late task, yesterday's leftover (어제 못 한 일), a passed due date, a due date still ahead
  // and one due soon, a 하위 할 일 (plain and own-dated late), done today on today and with no date, a filed late task.
  const rows = [
    mkTask('u-bank', '은행 서류 내기', { do_date: '2026-12-05', sort_key: 'a' }),
    mkTask('u-ask', '어제 남긴 할 일', { do_date: '2026-12-07' }),
    mkTask('u-due-late', '마감이 지난 신청', { do_date: '2026-12-04', due_date: '2026-12-06' }),
    mkTask('u-carry', '마감이 남은 보고서', { do_date: '2026-12-06', due_date: '2026-12-20', sort_key: 'b' }),
    mkTask('u-soon', '곧 마감인 일', { do_date: '2026-12-06', due_date: '2026-12-10', sort_key: 'c' }),
    mkTask('u-plant', '화분 물 주기', { sort_key: 'd' }),
    mkTask('u-child', '영수증 챙기기', { parent_id: 'u-plant', do_unit: 'none', do_date: null }),
    mkTask('u-sub-late', '서류 복사', { parent_id: 'u-plant', do_date: '2026-12-05' }),
    mkTask('u-done', '오늘 끝낸 일', { status: 'done', percent: 100, done_on: TODAY, sort_key: 'e' }),
    mkTask('u-done-none', '오늘 끝낸 날짜 없는 일', { do_unit: 'none', do_date: null, status: 'done', percent: 100, done_on: TODAY }),
    mkTask('u-milk', '우유 사기', { do_unit: 'none', do_date: null }),
    mkTask('u-due-none', '날짜 없이 마감만 지난 일', { do_unit: 'none', do_date: null, due_date: '2026-12-06' }),
    mkTask('f-late', '폴더 안 밀린 일', { folder_id: 'f-work', do_date: '2026-12-05' }),
  ];
  const store = fakeStore(rows, folders);
  const roots = new Set(rows.filter(t => !t.parent_id && !t.folder_id).map(t => t.id));
  const todayLate = todayScreenLate(store);
  assert.ok(todayLate.includes('u-bank') && todayLate.includes('f-late'), "the today screen's 밀린 일 (all folders)");
  const calls: Call[] = [];
  const html = renderToStaticMarkup(React.createElement(UnfiledView, { store, blocks: buildTaskBlocks(rows, folders), today: TODAY, render: capture(calls) }));
  // The same set, for the tasks this page is about (top-level, in no folder).
  assert.deepEqual(sectionIds(html, 'late').sort(), todayLate.filter(id => roots.has(id)).sort());
  assert.deepEqual(sectionIds(html, 'late'), ['u-bank']);
  // Kept off 밀린 일 by that rule: under 오늘 by their day, the wrapper drops the row's '밀림'.
  assert.deepEqual(sectionIds(html, 'today'), ['u-due-late', 'u-carry', 'u-soon', 'u-ask', 'u-plant', 'u-done']);
  assert.deepEqual([...html.matchAll(/data-v4-unfiled-part="([^"]+)" class="carried"/g)].map(m => m[1]), ['day/2026-12-04', 'day/2026-12-06', 'day/2026-12-07']);
  assert.deepEqual(sectionIds(html, 'none').sort(), ['u-done-none', 'u-due-none', 'u-milk']);
  // No 하위 row anywhere; done today only where 끝낸 일 folds (today) or hides after a moment (elsewhere).
  const listed = calls.flatMap(c => c.ids);
  assert.ok(!listed.includes('u-child') && !listed.includes('u-sub-late'));
  const doneCall = (id: string) => calls.find(c => c.ids.includes(id))!;
  assert.equal(doneCall('u-done').options.v4?.todayFoldDone, true);
  assert.equal(doneCall('u-done-none').options.v4?.hideDone, true);
  // '폴더에 넣지 않은 일 N개' = the open rows the page shows = the folder list's '폴더 없음 N'.
  const openShown = listed.filter(id => rows.find(t => t.id === id)!.status === 'open').length;
  assert.equal(openShown, 8);
  assert.match(html, new RegExp('폴더에 넣지 않은 일 ' + openShown + '개'));
  assert.equal(unfiledOpenCount(rows, folders), openShown);
});

test("FolderJourneyList: '내 폴더' 끝에 '폴더 없음 N' 줄 (⋯ · 색 없음), 0개면 없음", () => {
  const rows = tasks();
  const props = {
    store: fakeStore(rows, folders), folders, tasks: rows, today: TODAY, selected: null, sort: '순서',
    completed: false, setCompleted: () => {}, open: () => {},
  };
  const html = renderToStaticMarkup(React.createElement(FolderJourneyList, { ...props, onOpenUnfiled: () => {} }));
  const at = html.indexOf('data-journey-unfiled="7"');
  assert.ok(at >= 0, 'the row with its count');
  const row = html.slice(html.lastIndexOf('<button', at), html.indexOf('</button>', at));
  assert.match(row, /aria-label="폴더 없음 7개"/);
  assert.match(row, /<b>폴더 없음<\/b><span[^>]*>7<\/span>$/);
  assert.ok(!row.includes('⋯') && !row.includes('<svg'), 'no menu, no colour dot or picture');
  assert.ok(html.indexOf('data-v4-folder-card="f-work"') < at && at < html.indexOf('data-journey-flow-section'), "after 내 폴더's cards, before 따라 하는 Flow");
  const selected = renderToStaticMarkup(React.createElement(FolderJourneyList, { ...props, onOpenUnfiled: () => {}, unfiledSelected: true }));
  assert.match(selected, /aria-current="true"[^>]*data-journey-unfiled="7"/);

  const filed = [mkTask('x', '회의', { folder_id: 'f-work' })];
  const none = renderToStaticMarkup(React.createElement(FolderJourneyList, { ...props, tasks: filed, store: fakeStore(filed, folders), onOpenUnfiled: () => {} }));
  assert.ok(!none.includes('data-journey-unfiled'), 'no row when nothing is in no folder');
  assert.ok(!renderToStaticMarkup(React.createElement(FolderJourneyList, props)).includes('data-journey-unfiled'), 'no row without a way to open it');
});

test('작업 화면 연결: 오늘 머리 이름 → 폴더 화면 / 폴더 없음 화면, ‹ 오늘 · 뒤로 → 오늘 보던 자리, 고르기 → 기존 옮기기', () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const top = read('../today/TuToday.tsx');
  // Only today's own block on the today tab gets the head's name link; it uses the same openFolder as 다른 날's 폴더 열기.
  assert.ok(top.includes('openFolder={isPreviewToday?openFromToday:undefined}'));
  assert.ok(top.includes('open={()=>{const id=folderMove.folder.id;setFolderMove(null);openFolder(id);}}'), "다른 날 화면's 폴더 열기 is unchanged");
  const from = top.slice(top.indexOf('const openFromToday='), top.indexOf('const closeNoDate='));
  assert.ok(from.includes('const top=view.current?.scrollTop??0;'), 'keeps where the list was');
  assert.ok(from.includes('if(id===null)openUnfiled();else openFolder(id);') && from.includes('setFolderBack(top);'));
  // Back: the folder page and the '폴더 없음' page opened from 오늘 go back to 오늘 at the same place (not the folder list).
  const back = top.slice(top.indexOf('const backStep=()=>{'), top.indexOf('return true;\n  };', top.indexOf('const backStep=()=>{')));
  assert.ok(back.includes("else if(tab==='folders'&&(folderId||noDate||unfiled)){if(folderBack!==null)backToToday();else"));
  const toToday = top.slice(top.indexOf('const backToToday='), top.indexOf('const backToToday=') + 260);
  assert.ok(toToday.includes('restoreTop.current=folderBack;') && toToday.includes("setTab('today');"));
  // 3114 phone capture (12/8): on the way back the phone date head first sits atop the list (48px) until its host in
  // the header is set; restoring before that left the list 48px short. The restore waits for the host, then sets it.
  const lf = top.replace(/\r\n/g, '\n'), restore = lf.slice(lf.indexOf('const restoreTop='), lf.indexOf('function pickDay('));
  assert.ok(restore.includes("if(preview && restoreTop.current!==null){/* restored below, once the phone date head has left the list */}"),
    'the opening scroll leaves a pending restore alone');
  assert.ok(restore.includes('const top=restoreTop.current;'));
  assert.ok(restore.includes("if(top===null || tab!=='today' || (view.current && !wide && !phoneHeadHost))return;"),
    'waits for the phone head host');
  assert.ok(restore.includes('restoreTop.current=null;\n    if(view.current){markJump(view.current);view.current.scrollTop=top;}'), 'the list comes back where it was');
  assert.ok(restore.includes('},[tab,phoneHeadHost]);'));
  // Header: '‹ 오늘' from 오늘, '‹ 폴더' from the list; the '폴더 없음' page has 고르기 (phone/tablet) while it lists an open task.
  assert.ok(top.includes("{folderBack!==null && !wide?'‹ 오늘':'‹ 폴더'}")); // 폴더 화면 1차: tablet/PC always '‹ 폴더'
  assert.ok(top.includes('data-v4-unfiled-select="" onClick={actions.beginSelect}>고르기</button>'));
  assert.ok(top.includes("tab==='folders'&&unfiled?'폴더 없음'"), "자세히's back reads 폴더 없음");
  // FoldersView: the page and the row.
  const view = read('FoldersView.tsx');
  assert.ok(view.includes("const UnfiledView = v4Part('UnfiledView'"));
  assert.ok(view.includes('<UnfiledView store={store} blocks={props.blocks} today={day} render={props.render}/>'));
  assert.ok(view.includes('onOpenUnfiled={props.openUnfiled} unfiledSelected={!!props.unfiled && !folder}'));
  assert.ok(read('../today/v4-parts.ts').includes("export { UnfiledView } from '../folders/UnfiledView';"));
  // The day screen's memos stay off the '폴더 없음' page; its blocks show no 하위 day rows.
  assert.ok(top.includes('options.folderId!==null && (block.unit===\'day\'||block.unit===\'none\')'));
  assert.ok(read('../today/DayBlock.tsx').includes('const hasSubRows=dayRows!==false && !flat && unit!==\'none\''));
  // ↑↓ bridge over the head's name too.
  assert.ok(HEADER_BRIDGE_SELECTOR.includes('[data-v4-folder-go]'));
  // QA P2 (12/8): one 밀린 일 for both screens — the page calls the today screen's own useOverdue (no rule of its own).
  assert.ok(top.includes('const overdue=useOverdue(store,today,paused,V14_UI && preview);'));
  const page = read('UnfiledView.tsx'), plan = read('unfiled-plan.ts');
  assert.ok(page.includes('const overdue = useOverdue(store, today, undefined, V14_UI);'));
  assert.ok(page.includes("[...overdue.items, ...overdue.older].filter(item => item.kind === 'task')"));
  assert.ok(!plan.includes('overdueList(') && !plan.includes('splitOverdue('), 'the plan only sorts by the set it is given');
  const css = read('UnfiledView.module.css');
  assert.match(css, /\.carried :global\(\[data-v4-late\]\) \{ display: none; \}/);
});

test('CSS: 머리는 이름(가기)과 오른쪽 ⌄(접기 60px)로 나뉘고, 폴더 없음은 ink3, 새 화면 · 줄 규칙은 새로 더한 것만', () => {
  const css = fs.readFileSync(path.join(__dirname, '../today/TuTodayV4.module.css'), 'utf8');
  const block = css.slice(css.indexOf('/* ---------- 오늘 폴더 머리 v2'));
  assert.ok(block.length > 0 && css.indexOf('/* ---------- 오늘 폴더 머리 v2') > css.indexOf('/* ---------- 머리 3단계 v2'), 'added after the 12/5 rules');
  const rule = (selector: string) => {
    const at = block.indexOf(selector + ' {');
    assert.ok(at >= 0, 'rule ' + selector);
    return block.slice(at, block.indexOf('}', at));
  };
  assert.match(rule('.root .section :global(section[data-v4-group]) h3.gh'), /display: flex;/);
  assert.match(rule('.root .section :global(section[data-v4-group]) .gh > .ghFold'), /width: 60px;[\s\S]*margin-inline-start: auto;/);
  assert.match(rule('.root .section :global(section[data-v4-group]) .gh > .ghGo'), /width: auto;[\s\S]*min-width: 56px;/);
  assert.match(rule('.root .section :global(section[data-v4-group]) .gh > .ghNone'), /color: var\(--v4-ink3\);/);
  assert.match(rule('.ufTitle'), /font-weight: 800;[\s\S]*color: var\(--v4-ink2\);/);
  assert.match(rule('.ufSub'), /color: var\(--v4-ink3\);/);
  // The 12/5 folder head size is untouched (the other worktree changes units there).
  assert.match(css, /\.root \.section :global\(section\[data-v4-group\]\) \.s2 \{ position: relative; display: flex; align-items: center; gap: 6px; width: 100%; min-height: 32px;/);
  const journey = fs.readFileSync(path.join(__dirname, 'FolderJourney.module.css'), 'utf8');
  assert.match(journey, /\.unfiledRow \{[^}]*border-block-start: 1px solid var\(--v4-line\);/);
  assert.doesNotMatch(block + journey, /#[0-9a-fA-F]{3,8}\b/, 'no hard-coded colours');
});
