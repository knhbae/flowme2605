// 머리 3단계 v2 (12/5, mockup today-headers-v2): level 1 sections (하는 중 / 끝낸 일 / 다가오는 일), level 2 groups
// (folder · date), level 3 fold rows. SSR checks of each level's words and attributes, the folder fold toggle, the missing
// first-section head, and the folder words beside the time under 다가오는 일.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptyWriteRowsShown, groupEmptyBuckets, planV4Rows, todayFolderMoves } from '../../../../lib/flow/task-unit/compute/today-v4';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { BlockOptions, RenderBlock } from './DayBlock';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { V4Days } = req('./V4Days') as typeof import('./V4Days');
const { DayBlock } = req('./DayBlock') as typeof import('./DayBlock');
const { PreviewContext, loadV4Parts } = req('./preview-context') as typeof import('./preview-context');
const { readFoldedFolders, toggleFoldedFolder, FOLDED_FOLDERS_KEY } = req('./folder-fold') as typeof import('./folder-fold');
const { UNFILED_FOLD_KEY } = req('./TodayInlineBlock') as typeof import('./TodayInlineBlock');
const { listDropTarget, LIST_HEAD_DROP, TODAY_DROP } = req('./PcTimePanel') as typeof import('./PcTimePanel');
const { TopMenu } = req('./D4Parts') as typeof import('./D4Parts');

const TODAY = '2026-12-05'; // 토
const TOMORROW = '2026-12-06'; // 일
const MONDAY = '2026-12-07';

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: 'm' + id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: {},
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

const mkFolder = (id: string, title: string, sortKey: string): TuFolder => ({
  id, title, icon: null, color: null, end_date: null, parent_id: null, pinned: false, closed_on: null, source: null,
  sort_key: sortKey, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null, delete_batch: null, ext: {}, groups: {},
});

function makeStore(tasks: TuTask[], folders: TuFolder[] = []): TuStore {
  return {
    deviceId: 'dev-test',
    readOnly: false,
    subscribe: () => () => {},
    subscribeStatus: () => () => {},
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => folders,
    getFolder: (id: string) => folders.find(f => f.id === id),
    getRepeats: () => [],
    getOccurrences: () => [],
    getDayMemos: () => [],
    getDayRecords: () => [],
    getConflicts: () => [],
    getHeld: () => [],
    getSyncNotice: () => null,
    getStatus: () => ({ state: 'saved', pending: 0, held: 0, lastSavedAt: null }),
    peekUndo: () => null,
    commitOps: async () => {},
    undo: async () => {},
    setDone: async () => {},
  } as unknown as TuStore;
}

function memStorage(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

/** Renders with this storage as the page's localStorage (the folder fold reads it on mount). */
function withLocalStorage<T>(storage: Storage, fn: () => T): T {
  const g = globalThis as { localStorage?: unknown };
  const was = g.localStorage;
  g.localStorage = storage;
  try { return fn(); } finally { g.localStorage = was; }
}

/** The opening tag and body of the first button carrying this attribute. */
function buttonWith(html: string, attr: string): string {
  const at = html.indexOf(attr);
  assert.ok(at >= 0, 'missing ' + attr);
  const start = html.lastIndexOf('<button', at);
  const end = html.indexOf('</button>', at);
  return html.slice(start, end + '</button>'.length);
}

// ---------- V4Days: level 1 heads, no head on the first section, date heads, flat folders below today ----------

type Call = { key: string; options: BlockOptions };
// V4Days reads its store from a probe render's element props, as the real DayBlock element carries it.
const capture = (calls: Call[], store: TuStore): RenderBlock => (block, options = {}) => {
  const key = (block.unit ?? 'day') + '/' + (block.date ?? '');
  if (options.v4) calls.push({ key, options });
  return React.createElement('section', { 'data-test-block': key, store } as Record<string, unknown>,
    options.before,
    options.v4?.head && !options.v4.hideHead ? React.createElement('h2', null, options.v4.head) : null,
    block.unfiled.filter(l => !l.depth).map(l => React.createElement('div', { key: l.task.id }, l.task.title)),
    options.v4?.beforeDone ?? null,
  );
};

function renderDays(tasks: TuTask[], phone: boolean, extra: Partial<React.ComponentProps<typeof V4Days>> = {}) {
  const calls: Call[] = [];
  const html = renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY,
    start: TODAY,
    end: '2027-02-28',
    repeatEnd: '2027-01-02',
    blocks: buildTaskBlocks(tasks, [], TODAY),
    render: capture(calls, makeStore(tasks)),
    repeats: [],
    occurrences: [],
    paused: new Set<string>(),
    memoDays: new Set<string>(),
    remainingToday: tasks.filter(t => t.do_unit === 'day' && t.do_date === TODAY && t.status === 'open').length,
    dayOptions: () => ({}),
    phone,
    ongoing: {
      count: 2,
      body: React.createElement('div', { 'data-test-og': '' }, '하는 중 목록'),
      pc: React.createElement('div', { 'data-test-pc-og': '' }),
    },
    ...extra,
  }));
  return { html, calls };
}

const dayTasks = () => [
  mkTask('t1', '주간 회의'),
  mkTask('t2', '은행 들르기', { do_date: TOMORROW }),
  mkTask('t3', '가족 점심', { do_date: MONDAY }),
  mkTask('m1', '연말 정산 서류', { do_unit: 'month', do_date: '2026-12-01' }),
];

for (const phone of [true, false]) {
  const where = phone ? '폰' : 'PC';
  test(`머리 3단계 v2 (${where}): 첫 구역 머리 없음, 1단계 하는 중 · 다가오는 일, 3단계 기간 접기 줄, 날짜 머리는 날짜만`, () => {
    const { html, calls } = renderDays(dayTasks(), phone);

    // No head on the first section: today's block gets no head (and asks DayBlock to drop it); no '오늘 할 일 N'.
    const today = calls.find(c => c.key === 'day/' + TODAY);
    assert.ok(today, 'today block rendered');
    assert.equal(today.options.v4?.head, null, 'today has no head');
    assert.equal(today.options.v4?.hideHead, true);
    const write = buttonWith(html, 'data-v4-today-spacer=""');
    assert.match(write, /\+ 오늘 할 일 쓰기/);
    assert.ok(!html.replace(write, '').includes('오늘 할 일'), 'no 오늘 할 일 head outside the write target');
    assert.equal(today.options.v4?.flatFolders, false, 'today keeps its write groups');

    assert.doesNotMatch(html, /data-v4-section-head="ongoing"|지금 할 것/);
    assert.match(html, /<div data-v4-row="upcoming-head" data-v4-section-head="upcoming" role="heading" aria-level="2">다가오는 일<\/div>/);
    assert.ok(!html.includes('◐') && !html.includes('📁') && !html.includes('▾') && !html.includes('접기 ▴'), 'no head pictures, no ▾, no 접기 ▴');
    const todayAt = html.indexOf('data-test-block="day/' + TODAY + '"');
    const periodsAt = html.indexOf('data-v4-row="periods"');
    const ongoingAt = html.indexOf('data-test-og');
    const upcomingAt = html.indexOf('data-v4-section-head="upcoming"');
    const tomorrowAt = html.indexOf('data-test-block="day/' + TOMORROW + '"');
    assert.ok(todayAt >= 0 && todayAt < ongoingAt && ongoingAt < html.indexOf('주간 회의') && html.indexOf('주간 회의') < html.indexOf(write) && html.indexOf(write) < periodsAt && periodsAt < upcomingAt && upcomingAt < tomorrowAt,
      '하는 중 → 오늘 할 일 → 쓰기 → 이번 주 → 다가오는 일 → 내일');
    assert.ok(!html.includes('data-test-pc-og'), 'PC uses the same open 하는 중 section (no separate PC bar)');

    // Level 3: the period fold row is one line '12월 안에 · 1 ›' — the number its own span, no bold words, › at the end.
    const periods = buttonWith(html, 'data-v4-row="long-periods"');
    assert.match(periods, /aria-expanded="false"/);
    assert.match(periods, /<span data-v4-fold-only="">12월 안에 · <span>1<\/span><\/span>/);
    assert.match(periods, /<span aria-hidden="true">›<\/span><\/button>$/);
    assert.ok(!periods.includes('<b>'));

    // Level 2 date heads: '6일 (일) · 내일', '7일 (월)' — no count, no ›; the days below today have no folder heads.
    const headOf = (date: string) => {
      const call = calls.find(c => c.key === 'day/' + date);
      assert.ok(call, 'block for ' + date);
      assert.equal(call.options.v4?.flatFolders, true, date + ' rows carry their folder beside the time');
      return renderToStaticMarkup(React.createElement(React.Fragment, null, call.options.v4?.head));
    };
    assert.equal(headOf(TOMORROW), '<span>6일</span><span data-wd="7">(일)</span><span data-v4-tomorrow-word="">· 내일</span>');
    assert.equal(headOf(MONDAY), '<span>7일</span><span data-wd="1">(월)</span>');
  });
}

// ---------- Today's block: level 2 folder heads (fold toggle), level 1 끝낸 일 ----------

const fm = mkFolder('f-fm', 'FM', 'a');
const home = mkFolder('f-home', '집', 'b');
const todayTasks = () => [
  mkTask('a1', 'FM 회의', { folder_id: 'f-fm', do_time: '10:00', sort_key: 'a' }),
  mkTask('a2', 'FM 메모 정리', { folder_id: 'f-fm', sort_key: 'b' }),
  mkTask('b1', '빨래 개기', { folder_id: 'f-home' }),
  mkTask('c1', '물 마시기'),
  mkTask('d1', '아침 산책', { status: 'done', percent: 100, done_on: TODAY }),
];

function renderToday(opts: { doneOpen?: boolean; beforeDone?: React.ReactNode; openFolder?: (id: string | null) => void; writeFolder?: string } = {}) {
  const tasks = todayTasks();
  const folders = [fm, home];
  const store = makeStore(tasks, folders);
  const noop = () => {};
  return renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(DayBlock, {
      block: getBlock(buildTaskBlocks(tasks, folders, TODAY), 'day', TODAY),
      today: TODAY,
      store,
      flowFolders: folders,
      todayRepeats: [],
      menu: noop,
      menuBlock: null,
      childOf: null,
      memoId: null,
      onMemoClose: noop,
      editing: noop,
      heldIds: new Set<string>(),
      conflicts: new Map(),
      showHeld: noop,
      choose: noop,
      moveGroup: noop,
      showGroupMove: true,
      // The folder menu callback is still handed down; the today screen no longer opens it from a folder head.
      folderMove: noop,
      openFolder: opts.openFolder,
      openTodayRecord: noop,
      showBlank: false,
      v4: {
        head: null, hideHead: true, headClass: '', onHead: noop, foldDone: true, hideDone: false, todayFoldDone: true,
        initialDoneOpen: opts.doneOpen ?? false, doneOpenStorage: memStorage(), foldClass: '', beforeDone: opts.beforeDone, writeFolder: opts.writeFolder,
      },
    })));
}

test('오늘 폴더 머리 v2 (12/8): 이름은 그 폴더 화면으로 가기, 오른쪽 ⌄ / › 는 접기 · 펴기 (닫힘 "FM 2 ›"), 폴더 없음도 같고, 접힘은 이 기기에 남는다', async () => {
  await loadV4Parts();
  const storage = memStorage();
  const opened: (string | null)[] = [];
  const openFolder = (id: string | null) => { opened.push(id); };

  const open = withLocalStorage(storage, () => renderToday({ openFolder }));
  assert.doesNotMatch(open, /폴더 도구|data-v4-inline-folders/);
  assert.equal(open.match(/data-v4-folder-tag=""><button[^>]*aria-label="FM 폴더로 가기"/g)?.length, 2);
  assert.ok(open.indexOf('data-tu-title="a1"') < open.indexOf('data-v4-folder-tag='));
  const fmGo = buttonWith(open, 'data-v4-folder-go="f-fm"');
  assert.match(fmGo, /aria-label="FM 폴더로 가기"/);
  assert.match(fmGo, /><span>FM<\/span><\/button>$/, 'open: the name only (no count, no icon)');
  const fmOpen = buttonWith(open, 'data-v4-folder-fold="f-fm"');
  assert.match(fmOpen, /aria-expanded="true"/);
  assert.match(fmOpen, /aria-label="FM 접기"/);
  assert.match(fmOpen, /data-v4-folder-fold="f-fm"[^>]*><span aria-hidden="true">⌄<\/span><\/button>$/, 'the fold button holds the ⌄ alone');
  assert.ok(open.indexOf('data-v4-folder-go="f-fm"') < open.indexOf('data-v4-folder-fold="f-fm"'), 'name first, ⌄ at the right end');
  assert.ok(open.includes('FM 회의') && open.includes('FM 메모 정리'));
  assert.ok(!open.includes('data-v4-folder-head') && !open.includes('폴더 메뉴'), 'no folder menu path on the today screen');
  assert.ok(!/<h3><button[^>]*aria-haspopup/.test(open), 'a folder head opens no menu');
  assert.ok(!fmGo.includes('<svg') && !fmOpen.includes('<svg'), 'no folder picture');
  // 폴더 없음 is a head like the others (beside named folders): its name opens the '폴더 없음' page, its own fold key.
  const unfiledGo = buttonWith(open, 'data-v4-folder-go="' + UNFILED_FOLD_KEY + '"');
  assert.match(unfiledGo, /aria-label="폴더 없음 화면으로 가기"/);
  assert.match(unfiledGo, /><span>폴더 없음<\/span><\/button>$/);
  assert.match(buttonWith(open, 'data-v4-folder-fold="' + UNFILED_FOLD_KEY + '"'), /aria-label="폴더 없음 접기"[^>]*><span aria-hidden="true">⌄<\/span><\/button>$/);
  assert.ok(!open.includes('오늘 할 일'), 'no 오늘 할 일 head in the first section');
  // The name buttons call openFolder (a folder's id; null for 폴더 없음), as 다른 날 화면's 폴더 열기 does.
  const src = fs.readFileSync(path.join(__dirname, 'TodayInlineBlock.tsx'), 'utf8');
  assert.ok(src.includes('onClick={() => openFolder(unfiled ? null : key)}'));
  assert.deepEqual(opened, [], 'rendering opens nothing');

  // Without openFolder (not today's own list) the name is words only.
  const plain = withLocalStorage(storage, () => renderToday());
  assert.ok(!plain.includes('data-v4-folder-go') && plain.includes('data-v4-folder-fold="f-fm"'));

  // Tapping 'FM ⌄' folds it: stored in the existing fold key, the next render shows 'FM 2 ›' and hides its rows.
  toggleFoldedFolder(readFoldedFolders(storage), 'f-fm', storage);
  assert.equal(storage.getItem(FOLDED_FOLDERS_KEY), '["f-fm"]');
  const closed = withLocalStorage(storage, () => renderToday({ openFolder }));
  const fmClosed = buttonWith(closed, 'data-v4-folder-fold="f-fm"');
  assert.match(fmClosed, /aria-expanded="false"/);
  assert.match(fmClosed, /aria-label="FM 펼치기"/);
  assert.match(fmClosed, /><span aria-hidden="true">›<\/span><\/button>$/);
  assert.match(buttonWith(closed, 'data-v4-folder-go="f-fm"'), /><span>FM<\/span><span data-v4-group-count="">2<\/span><\/button>$/, "closed: 'FM 2' beside the name");
  assert.match(closed, /data-tu-folder="f-fm" data-v4-group="" data-v4-folder-folded=""/);
  assert.ok(!closed.includes('FM 회의') && !closed.includes('FM 메모 정리'), 'a folded folder hides its rows');
  assert.ok(closed.includes('빨래 개기'), 'other folders stay open');

  const writing = withLocalStorage(storage, () => renderToday({ openFolder, writeFolder: 'f-fm' }));
  assert.match(buttonWith(writing, 'data-v4-folder-fold="f-fm"'), /aria-expanded="true"/);
  assert.equal(writing.match(/data-tu-title="a1"/g)?.length, 1, 'the timed row is visible once while writing');
  assert.equal(writing.match(/data-tu-title="a2"/g)?.length, 1, 'the untimed row is visible once while writing');
  assert.equal(writing.match(/data-tu-blank="true"/g)?.length, 1, 'one input in the folder');
  assert.ok(readFoldedFolders(storage).has('f-fm'), 'writing does not erase the stored fold');

  // Tapping 'FM 2 ›' opens it again.
  toggleFoldedFolder(readFoldedFolders(storage), 'f-fm', storage);
  const reopened = withLocalStorage(storage, () => renderToday({ openFolder }));
  assert.match(buttonWith(reopened, 'data-v4-folder-fold="f-fm"'), /aria-expanded="true"/);
  assert.ok(reopened.includes('FM 회의'));

  // 폴더 없음 folds the same way.
  toggleFoldedFolder(readFoldedFolders(storage), UNFILED_FOLD_KEY, storage);
  const unfiledClosed = withLocalStorage(storage, () => renderToday({ openFolder }));
  assert.match(buttonWith(unfiledClosed, 'data-v4-folder-fold="' + UNFILED_FOLD_KEY + '"'), /aria-expanded="false"[\s\S]*><span aria-hidden="true">›<\/span><\/button>$/);
  assert.match(buttonWith(unfiledClosed, 'data-v4-folder-go="' + UNFILED_FOLD_KEY + '"'), /><span>폴더 없음<\/span><span data-v4-group-count="">1<\/span><\/button>$/);
  assert.ok(!unfiledClosed.includes('물 마시기'));
});

test('머리 3단계 v2: 끝낸 일은 1단계 구역 머리 "끝낸 일 1 ›" / "⌄" (✓ 표 · 접기 ▴ 없음), 그 앞에 기간 줄 · 하는 중 자리', async () => {
  await loadV4Parts();
  const marker = React.createElement('div', { 'data-test-before-done': '' });
  const closed = withLocalStorage(memStorage(), () => renderToday({ beforeDone: marker }));
  const head = buttonWith(closed, 'data-v4-section-head="done"');
  assert.match(head, /aria-expanded="false"/);
  assert.match(head, /aria-label="오늘 끝낸 일 1 펼치기"/);
  assert.match(head, /><span>오늘 끝낸 일<\/span><span>1<\/span><span aria-hidden="true">›<\/span><\/button>$/);
  assert.ok(!head.includes('✓'), 'no ✓ badge in the head');
  // Order inside today's block: today's rows → (기간 할 일 · 하는 중) → 끝낸 일.
  const lastRow = closed.indexOf('물 마시기');
  const before = closed.indexOf('data-test-before-done');
  const done = closed.indexOf('data-v4-section-head="done"');
  assert.ok(lastRow >= 0 && lastRow < before && before < done);

  const open = withLocalStorage(memStorage(), () => renderToday({ doneOpen: true }));
  const openHead = buttonWith(open, 'data-v4-section-head="done"');
  assert.match(openHead, /aria-label="오늘 끝낸 일 1 접기"/);
  assert.match(openHead, /<span aria-hidden="true">⌄<\/span><\/button>$/);
  assert.ok(!open.includes('▴') && !open.includes('접기 ▴'));
  assert.ok(open.includes('아침 산책'));
  assert.ok(!closed.includes('오늘의 기록 보기'));
  assert.ok(open.indexOf('오늘의 기록 보기') > open.indexOf('아침 산책'));
});

// ---------- 다가오는 일: no folder heads, '10:00 · FM' beside the time ----------

test('머리 3단계 v2: 다가오는 일의 날은 폴더 머리 없이 줄마다 "시간 · 폴더 이름"을 단다', async () => {
  await loadV4Parts();
  const tasks = [
    mkTask('u1', 'FM 발표', { folder_id: 'f-fm', do_date: MONDAY, do_time: '10:00', sort_key: 'a' }),
    mkTask('u2', 'FM 자료 모으기', { folder_id: 'f-fm', do_date: MONDAY, sort_key: 'b' }),
    mkTask('u3', '장보기', { do_date: MONDAY }),
  ];
  const folders = [fm];
  const store = makeStore(tasks, folders);
  const noop = () => {};
  const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(DayBlock, {
      block: getBlock(buildTaskBlocks(tasks, folders, TODAY), 'day', MONDAY),
      today: TODAY, store, flowFolders: folders, menu: noop, menuBlock: null, childOf: null, memoId: null,
      onMemoClose: noop, editing: noop, heldIds: new Set<string>(), conflicts: new Map(), showHeld: noop, choose: noop,
      moveGroup: noop, showGroupMove: true, folderMove: noop, showBlank: false,
      v4: { head: '7일 (월)', headClass: '', onHead: noop, foldDone: true, hideDone: false, foldClass: '', flatFolders: true },
    })));

  assert.ok(!html.includes('data-tu-folder="f-fm"') && !html.includes('<h3'), 'no folder head under 다가오는 일');
  assert.ok(html.includes('data-v4-folder-flat="f-fm"'));
  const tags = html.match(/<span data-v4-folder-tag="">[^]*?<\/span>/g) ?? [];
  assert.equal(tags.length, 2, 'both FM rows name their folder; the unfiled row has none');
  // 핵심 줄 A: the time moved to the [언제] pill at the right end, so every row's folder tag reads 'FM' alone.
  assert.ok(tags.every(t => /^<span data-v4-folder-tag="">(<!-- -->)?FM<\/span>$/.test(t)), "each row reads 'FM' alone");
  assert.match(html, /data-tone="plain"[^>]*>10:00</, 'the time is in the pill');
  assert.ok(html.includes('FM 발표') && html.includes('FM 자료 모으기') && html.includes('장보기'));
});

// ---------- Sources and styles ----------

test('머리 3단계 v2: 폴더 메뉴는 폴더 탭에 남고, 머리 크기 · 붙는 머리는 시안 규칙대로', () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  assert.ok(read('TuToday.tsx').includes('data-v4-folder-menu-open'), 'the folder tab keeps its folder menu');
  const inline = read('TodayInlineBlock.tsx');
  assert.ok(!inline.includes('folderMove('), 'the today screen does not open the folder menu');
  assert.ok(!inline.includes('FolderIcon'), 'no folder picture in today heads');

  const css = read('TuTodayV4.module.css');
  const block = css.slice(css.indexOf('/* ---------- 머리 3단계 v2'));
  const rule = (selector: string) => {
    const at = block.indexOf(selector + ' {');
    assert.ok(at >= 0, 'rule ' + selector);
    return block.slice(at, block.indexOf('}', at));
  };
  // Sizes in px at 100%; the CSS has them in rem (16px = 1rem) so they follow the phone's text size (폰 글자 크기 1단계).
  // Level 1: 15/22 700, sticks to the top of the days list (the only head that sticks).
  assert.match(rule('.root .s1'), /font-size: \.9375rem; line-height: 1\.375rem; font-weight: 700;/);
  assert.match(rule('.root :global([data-tu-scroll="days"]) .s1'), /position: sticky; top: 0;/);
  assert.equal(block.match(/position: sticky/g)?.length, 1, 'only level 1 sticks');
  // Level 2: folder 13/18 600 ink2; date 14/20 700 ink, 16px above, not sticky, no weekend colour.
  assert.match(rule('.root .section :global(section[data-v4-group]) .s2'), /font-size: \.8125rem; line-height: 1\.125rem; font-weight: 600; color: var\(--v4-ink2\);/);
  assert.match(rule('.root :global([data-tu-scroll="days"]) .section > h2.dh'), /position: static;/);
  assert.match(rule('.root :global([data-tu-scroll="days"]) .section > h2.dh > button'), /padding: 16px 16px 0;[\s\S]*font-size: \.875rem; line-height: 1\.25rem; font-weight: 700; color: var\(--v4-ink\);/);
  assert.match(rule('.root :global([data-tu-scroll="days"]) .dh :is(.dn, .wd, .dm)'), /color: inherit;/);
  // Level 3: no background, 1px line under it, 36px tall, 13/18 500.
  const f3 = rule('.root .f3');
  assert.match(f3, /min-height: 36px;/);
  assert.match(f3, /border-block-end: 1px solid var\(--v4-line\);/);
  assert.match(f3, /background: none;/);
  assert.match(f3, /font-size: \.8125rem; line-height: 1\.125rem; font-weight: 500;/);
  // Under the 어제 못 한 일 box: one 1px line.
  assert.match(rule('.askSep'), /height: 1px;/);
});

// ---------- r1: PC drop on today, 'N건 옮기기' in the menu, empty write rows only on an empty list ----------

test('머리 3단계 v2 r1: 시간 칸에서 끌어 온 블록은 오늘 윗줄 · 오늘 구역에 놓인다 (머리와 같은 빛)', async () => {
  type Fake = { dataset: Record<string, string> };
  const at = (hits: Record<string, Fake | object>) => ({ closest: (sel: string) => hits[sel] ?? null }) as unknown as Element;
  const todaySection: Fake = { dataset: { v4DropDay: TODAY } };
  const topLine: Fake = { dataset: { v4DropDay: TODAY } };
  // Today's section (a row, the 하는 중 or 끝낸 일 area) and the top date line both drop on today; the element lights up.
  assert.deepEqual(listDropTarget(at({ [TODAY_DROP]: todaySection })), { day: TODAY, el: todaySection });
  assert.deepEqual(listDropTarget(at({ [TODAY_DROP]: topLine })), { day: TODAY, el: topLine });
  // A later day's head still takes it for that day.
  const monday: Fake = { dataset: { tuDate: MONDAY, tuUnit: 'day' } };
  assert.deepEqual(listDropTarget(at({ [LIST_HEAD_DROP]: monday, [TODAY_DROP]: todaySection })), { day: MONDAY, el: monday });
  // The period fold row inside today's section (and a period head) is not today.
  assert.equal(listDropTarget(at({ [TODAY_DROP]: todaySection, '[data-v4-row="periods"]': {} })), null);
  assert.equal(listDropTarget(at({ [LIST_HEAD_DROP]: { dataset: { tuDate: '2026-11-30', tuUnit: 'week' } }, [TODAY_DROP]: todaySection })), null);
  assert.equal(listDropTarget(at({})), null);

  // The marks: today's section (it has no head) and the PC top line '오늘 · 12월 5일 (토)'.
  await loadV4Parts();
  const html = withLocalStorage(memStorage(), () => renderToday());
  assert.match(html, /<section[^>]*data-tu-day="2026-12-05"[^>]*data-v4-drop-day="2026-12-05"/);
  const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const top = read('TuToday.tsx');
  assert.ok(top.includes('<span className={v4.todayTop} data-v4-today-top="" data-v4-drop-day={today}>'), 'the top date line takes the drop');
  const panel = read('PcTimePanel.tsx');
  assert.ok(panel.includes('const target = listDropTarget(el);'), 'the drag hit test uses it');
  assert.ok(panel.includes("nextHead.dataset.v4DropTarget = 'true';"), 'the same highlight as the old head');
  assert.ok(panel.includes("} else if (finalHover.kind === 'allday' || finalHover.kind === 'list-head') {"), 'a drop there clears the time on that day');
  assert.ok(read('TuTodayV4.module.css').includes('.root :global([data-v4-drop-target="true"]) { background: var(--v4-accbg) !important; outline: 2px dashed var(--v4-acc);'));
});

test("머리 3단계 v2 r1: 'FM 2건 옮기기'는 오늘 ⋯ / 보기 메뉴에 있다 (열린 할 일 2개 이상인 폴더)", () => {
  const blocks = buildTaskBlocks(todayTasks(), [fm, home], TODAY);
  const moves = todayFolderMoves(getBlock(blocks, 'day', TODAY).folders);
  assert.deepEqual(moves, [{ folder: { id: 'f-fm', title: 'FM' }, ids: ['a1', 'a2'] }], '집 has one open task: no row');

  const src = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  const rows = src.slice(src.indexOf("rows={tab==='today'?["), src.indexOf(']:undefined}/>}'));
  assert.ok(rows.includes("todayFolderMoves(getBlock(projected,'day',today).folders)"));
  assert.ok(rows.includes("label:m.folder.title+' '+m.ids.length+'건 옮기기',onClick:()=>setFolderMove({folder:m.folder,ids:m.ids,day:today,step:'move'})"),
    'opens the same N건 옮기기 sheet');
  const html = renderToStaticMarkup(React.createElement(TopMenu, {
    store: { readOnly: false } as unknown as TuStore, close: () => {}, pc: true, titleOf: () => null,
    rows: moves.map(m => ({ key: 'move/' + m.folder.id, label: m.folder.title + ' ' + m.ids.length + '건 옮기기', onClick: () => {} })),
  }));
  assert.match(html, /data-v4-top-row="move\/f-fm"[^>]*><span>FM 2건 옮기기<\/span>/);
});

test('머리 3단계 v2 r1 FIX (Codex 1): 접기 줄은 제목 세로선(왼쪽 46px)에서 시작한다', () => {
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  const rule = (selector: string) => {
    const at = css.indexOf(selector + ' {');
    assert.ok(at >= 0, 'rule ' + selector);
    return css.slice(at, css.indexOf('}', at));
  };
  // Level-3 rows (기간 할 일, months, next week, 'N개 더', 마감 남은 일) and a later day's '끝낸 일' row: 46px from the left,
  // 16px from the right.
  for (const sel of ['.root .f3', '.donef > button']) {
    assert.match(rule(sel), /width: calc\(100% - 62px\);/, sel);
    assert.match(rule(sel), /margin: 0 16px 0 46px;/, sel);
  }
  assert.ok(!/margin: 0 16px 0 48px/.test(css), 'no fold row left at 48px');
});

test('머리 3단계 v2 r1 FIX (Codex 7): 폰 기간 줄을 펼쳐도 할 일이 있으면 빈 "다음 주 안에" 쓰기 줄이 없다', () => {
  const thisWeek = '2026-11-30';
  // A phone list with a task on today and no period task: the quiet line names only 이번 주 안에, and opened it has
  // that write row alone.
  const tasks = [mkTask('t1', '주간 회의')];
  const quiet = renderDays(tasks, true, { ongoing: null }).html;
  assert.match(quiet, /data-v4-empty-periods=""[^>]*><span data-v4-fold-only="">이번 주 안에 · <span>0<\/span><\/span>/);
  assert.ok(!quiet.includes('이번 주 안에 · 다음 주 안에'));
  const opened = renderDays(tasks, true, { ongoing: null, initialFoldOpen: true }).html;
  assert.ok(opened.includes('data-v4-week-write="' + thisWeek + '"'), '이번 주 안에 write row');
  assert.ok(!opened.includes('data-v4-week-write="' + MONDAY + '"') && !opened.includes('다음 주 안에'), 'no empty 다음 주 안에 row');
  // 12/12: an empty list offers today's write row only.
  const emptyQuiet = renderDays([], true, { ongoing: null }).html;
  assert.ok(emptyQuiet.includes('data-wa-start') && !emptyQuiet.includes('data-v4-empty-periods'));
  const emptyOpened = renderDays([], true, { ongoing: null, initialFoldOpen: true }).html;
  assert.ok(emptyOpened.includes('data-v4-week-write="' + thisWeek + '"') && emptyOpened.includes('data-v4-week-write="' + MONDAY + '"'));
});

test('빈 PC 목록은 오늘 쓰기 한 줄로 시작한다', () => {
  const thisWeek = '2026-11-30';
  const quiet = renderDays([], false, { ongoing: null }).html;
  assert.ok(!quiet.includes('data-v4-empty-periods'));
  assert.ok(!quiet.includes('data-v4-periods-phone'), 'not marked as the phone row');
  assert.ok(!quiet.includes('data-v4-week-write="' + thisWeek + '"'), 'no 이번 주 안에 write row under 오늘 할 일을 써 보세요');
  assert.ok(quiet.includes('오늘 할 일을 써 보세요'));
  assert.ok(!quiet.includes('data-v4-week-write='));
  const opened = renderDays([], false, { ongoing: null, initialFoldOpen: true }).html;
  assert.ok(opened.includes('data-v4-week-write="' + thisWeek + '"') && !opened.includes('data-v4-empty-periods'), 'opened, the row writes into the week');
  const one = renderDays([mkTask('t1', '주간 회의')], false, { ongoing: null }).html;
  assert.ok(!one.includes('data-v4-week-write=') && one.includes('data-v4-empty-periods'));
});

test('오늘 쓰기 중에는 빈 날짜를 숨기고 이번 주의 남은 건수를 0부터 표시한다', () => {
  for (const phone of [true, false]) {
    const writing = { ongoing: null, initialInlineWriteKey: 'day/' + TODAY };
    const empty = renderDays([], phone, writing).html;
    assert.doesNotMatch(empty, /data-v4-empty=|· 내일/);
    assert.match(empty, /이번 주 안에 · <span>0<\/span>[^]*다가오는 일[^]*다음 주 안에/);
    const filled = renderDays([mkTask('t', '은행 들르기', { do_date: TOMORROW }),
      mkTask('w', '주간 정리', { do_unit: 'week', do_date: '2026-11-30' })], phone, writing).html;
    assert.match(filled, /이번 주 안에 · <span>1<\/span>[^]*다가오는 일[^]*· 내일[^]*은행 들르기/);
  }
});

test('빈 날과 빈 주간 입력은 명시적으로 쓰는 중에만 남긴다', () => {
  // The rule.
  const emptyRows = groupEmptyBuckets(planV4Rows({ start: TODAY, end: '2027-02-28', today: TODAY, dayHasContent: () => false, periodHasContent: () => false, buckets: true, foldEmpty: true }));
  assert.equal(emptyWriteRowsShown(emptyRows, TODAY, false, false), true);
  assert.equal(emptyWriteRowsShown(emptyRows, TODAY, true, false), false, 'a task on today');
  assert.equal(emptyWriteRowsShown(emptyRows, TODAY, false, true), false, 'a period task');
  const later = planV4Rows({ start: TODAY, end: '2027-02-28', today: TODAY, dayHasContent: d => d === MONDAY, periodHasContent: () => false, buckets: true, foldEmpty: true });
  assert.equal(emptyWriteRowsShown(later, TODAY, false, false), false, 'a task on a later day');

  for (const phone of [true, false]) {
    const where = phone ? 'phone' : 'PC';
    // While idle there is a single start row.
    const empty = renderDays([], phone, { ongoing: null }).html;
    assert.ok(empty.includes('data-wa-start') && !empty.includes('data-v4-empty='), where);
    assert.ok(!empty.includes('data-v4-week-write='), where);
    // Writing on an empty day keeps the other write rows where they were (the row being written holds nothing yet).
    const writing = renderDays([], phone, { ongoing: null, initialInlineWriteKey: 'day/' + TOMORROW }).html;
    assert.ok(writing.includes('data-v4-inline-write="true"') && writing.includes('data-v4-week-write="' + MONDAY + '"'), where + ': rows stay while writing');
    // Any task: empty days and the empty '다음 주 안에' row are not shown (next9 rule), and no '다가오는 일' over nothing.
    const one = renderDays([mkTask('t1', '주간 회의')], phone, { ongoing: null }).html;
    assert.ok(!one.includes('data-v4-empty=') && !one.includes('data-v4-week-write="' + MONDAY + '"'), where + ': hidden beside tasks');
    assert.ok(!one.includes('data-v4-section-head="upcoming"'), where + ': nothing comes after today');
  }
});

test('오늘 목록은 날짜 다음에 다음 주와 이달 남은 날을 접고 월 단위 일을 별도로 센다', () => {
  for (const phone of [true, false]) {
    const tasks = [...dayTasks(), mkTask('w', '이번 주 일', {do_unit: 'week', do_date: '2026-11-30'}),
      mkTask('n', '다음 주 일', {do_unit: 'week', do_date: MONDAY}),
      mkTask('far', '전시장 정리', {do_date: '2026-12-27'})];
    const {html} = renderDays(tasks, phone);
    const positions = ['data-test-og', '주간 회의', 'data-v4-today-spacer', '이번 주 안에', '다가오는 일',
      '가족 점심', '다음 주 안에', '12월 안에', '이달 남은 날'].map(t => html.indexOf(t));
    assert.ok(positions.every((at, i) => at >= 0 && (!i || at > positions[i-1])), positions.join(','));
    assert.match(html, /이번 주 일/);
    assert.doesNotMatch(html, /다음 주 일|전시장 정리/);
    assert.doesNotMatch(renderDays(tasks, phone, {initialFoldOpen:false}).html, /이번 주 일/);
    assert.match(buttonWith(html, 'data-v4-bucket-toggle="2026-12-01"'), /이달 남은 날[^]*<span>1<\/span>/);
    const opened = renderDays(tasks, phone, {initialOpenBuckets:['2026-12-01']}).html;
    assert.equal(opened.split('전시장 정리').length, 2);
    assert.ok(!opened.includes('연말 정산 서류'));
  }
});
