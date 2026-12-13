import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  bucketEmptyNavHint, collectLayoutStops, decideNavKey, emptyDayNavHint, FOLDED_ROW_HINT, isNavComposing,
  isNavHeadFocus, nextStopIndex, periodNavHint, sectionJumpIndex, TODAY_SPACER_HINT, type NavStop,
} from './keyboard-nav';
import { groupEmptyBuckets, planV4Rows } from './today-v4';
import { buildTaskBlocks } from './today-window';
import type { TuStore } from '../model/store-port';
import type { TuTask } from '../model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { V4Days } = req('../../../../components/flow/task-unit/today/V4Days') as typeof import('../../../../components/flow/task-unit/today/V4Days');
const { TuToday } = req('../../../../components/flow/task-unit/today/TuToday') as typeof import('../../../../components/flow/task-unit/today/TuToday');

const TODAY = '2026-11-26';

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

function makeStore(tasks: TuTask[]): TuStore {
  return {
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => [],
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: () => [],
    getRepeats: () => [],
    getOccurrences: () => [],
    getDayMemos: () => [],
    getConflicts: () => [],
    getHeld: () => [],
    getSyncNotice: () => null,
    getStatus: () => ({ state: 'saved', count: 0 }),
    getHasUnsent: () => false,
    getSettings: () => ({ displayName: '', notifications: { morning: false, morningTime: '08:00', timed: false, leadMinutes: 0, evening: false, eveningTime: '21:00', quiet: false, quietFrom: '22:00', quietTo: '07:00' } }),
    getDayMemoDrafts: () => [],
    subscribe: () => () => {},
    subscribeTask: () => () => {},
    subscribeStatus: () => () => {},
  } as unknown as TuStore;
}

test('A1. stop order over a sample list covers tasks, today spacer, single empty days, 이번 주/다음 주 안에, folded empty-day row, and month bucket rows', () => {
  // Sample list (today = 2026-11-26 Thu):
  // - Today (11/26): 2 tasks (t1, t2)
  // - "이번 주 안에" (week/2026-11-23): folded period row
  // - Today spacer (writes to today with no folder)
  // - Tomorrow (11/27): single empty day
  // - 11/28~11/29: folded empty-day run
  // - "다음 주 안에" (week/2026-11-30): period write row + task w2
  // - 11/30: dated task t3
  // - 12/01~12/03: folded empty-day run
  // - 12월 남은 날~2월: folded multi-month bucket group
  const dayTasksMap = new Map<string, string[]>([
    ['2026-11-26', ['t1', 't2']],
    ['2026-11-30', ['t3']],
  ]);
  const periodTasksMap = new Map<string, string[]>([
    ['week/2026-11-23', ['w1']],
    ['week/2026-11-30', ['w2']],
  ]);

  const rows = planV4Rows({
    start: TODAY,
    end: '2027-02-28',
    today: TODAY,
    dayHasContent: d => (dayTasksMap.get(d)?.length ?? 0) > 0,
    periodHasContent: (u, d) => (periodTasksMap.get(`${u}/${d}`)?.length ?? 0) > 0,
    buckets: true,
    foldEmpty: true,
  });
  const displayRows = groupEmptyBuckets(rows);

  const stops = collectLayoutStops({
    today: TODAY,
    phone: true,
    displayRows,
    hasFold: true,
    foldOpen: false,
    foldWeekTasks: ['w1'],
    dayTasks: d => dayTasksMap.get(d) ?? [],
    periodTasks: (u, d) => periodTasksMap.get(`${u}/${d}`) ?? [],
  });

  assert.deepEqual(
    stops.map(s => [s.kind, s.id]),
    [
      ['task', 'task/t1'],
      ['task', 'task/t2'],
      ['folded-period', 'periods'],
      ['today-spacer', 'today-spacer'],
      // 오늘 화면 정리 3 (12/5): folded empty-day runs and empty months are not shown, so they are no stops.
      // 머리 3단계 v2 r1: on a list with tasks a single empty day (11/27) is not shown either.
      ['period', 'period/week/2026-11-30'],
      ['task', 'task/w2'],
      ['task', 'task/t3'],
    ],
  );

  // Check exact hints
  assert.equal(stops.find(s => s.id === 'today-spacer')?.hint, TODAY_SPACER_HINT);
  assert.equal(TODAY_SPACER_HINT, '오늘(폴더 없이)');
  // An empty list keeps its empty day rows as the ways to write (tomorrow 11/27 first).
  const emptyRows = groupEmptyBuckets(planV4Rows({
    start: TODAY, end: '2027-02-28', today: TODAY, dayHasContent: () => false, periodHasContent: () => false, buckets: true, foldEmpty: true,
  }));
  const emptyStops = collectLayoutStops({ today: TODAY, phone: true, displayRows: emptyRows, hasFold: false, foldOpen: false, dayTasks: () => [], periodTasks: () => [] });
  assert.equal(emptyStops.find(s => s.id === 'empty/2026-11-27')?.hint, '입력해 27일에 쓰기');
  assert.equal(emptyDayNavHint('2026-11-27'), '입력해 27일에 쓰기');
  assert.equal(FOLDED_ROW_HINT, 'Enter로 펼치기');
  assert.equal(periodNavHint('이번 주 안에'), '입력해 이번 주 안에 쓰기');
  assert.equal(periodNavHint('다음 주 안에'), '입력해 다음 주 안에 쓰기');
  assert.equal(bucketEmptyNavHint('2027-01-01'), '입력해 1월 안에 쓰기');

  // Plain ↓ steps through every stop one by one in screen order; ↑ walks back in exact reverse.
  const walkedDown: string[] = [stops[0].id];
  let idx: number | null = 0;
  while ((idx = nextStopIndex(stops, idx, 1)) !== null) walkedDown.push(stops[idx].id);
  assert.deepEqual(walkedDown, stops.map(s => s.id));

  const walkedUp: string[] = [stops[stops.length - 1].id];
  idx = stops.length - 1;
  while ((idx = nextStopIndex(stops, idx, -1)) !== null) walkedUp.push(stops[idx].id);
  assert.deepEqual(walkedUp, [...stops.map(s => s.id)].reverse());
});

test('A2. fixed heights checked through CSS classes & rendered V4Days markup (no new line inserted on arrival)', () => {
  const tasks = [
    // The populated week opens automatically. The month still has a folded keyboard stop.
    mkTask('m1', '이달 일', { do_unit: 'month', do_date: '2026-11-01' }),
    mkTask('t1', '오늘 할 일', { do_date: TODAY }),
    mkTask('w1', '이번 주 일', { do_unit: 'week', do_date: '2026-11-23' }),
    mkTask('w2', '다음 주 일', { do_unit: 'week', do_date: '2026-11-30' }),
    mkTask('t3', '월요일 일', { do_date: '2026-11-30' }),
  ];
  const store = makeStore(tasks);
  const blocks = buildTaskBlocks(tasks, [], TODAY);
  const renderBlock = (block: Parameters<React.ComponentProps<typeof V4Days>['render']>[0], options: Parameters<React.ComponentProps<typeof V4Days>['render']>[1] = {}) => {
    const roots = block.unfiled.filter(l => !l.depth).map(l => l.task.title);
    return React.createElement('section', {
      'data-test-block': (block.unit ?? 'day') + '/' + (block.date ?? ''),
      className: options.v4?.sectionClass,
      store,
    } as Record<string, unknown>,
      options.v4?.head && !options.v4.hideHead
        ? React.createElement('h2', { className: options.v4.headClass }, React.createElement('button', {
            type: 'button',
            'data-v4-nav-stop': options.v4.nav?.stop,
            'data-v4-nav-id': options.v4.nav?.id,
            'data-v4-nav-target': options.v4.nav?.target,
            'data-v4-nav-collapsible': options.v4.nav?.collapsible,
            'data-v4-nav-section': options.v4.nav?.section ? 'true' : undefined,
          }, options.v4.head))
        : null,
      roots.map(t => React.createElement('textarea', { key: t, 'data-tu-title': t, defaultValue: t })),
      options.showBlank ? React.createElement('textarea', { 'data-tu-blank': 'true' }) : null,
      // 머리 3단계 v2: today's period fold row sits in today's block (beforeDone).
      options.v4?.beforeDone ?? null,
    );
  };

  const phoneHtml = renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY, start: TODAY, end: '2027-02-28', repeatEnd: '2026-12-23',
    blocks, render: renderBlock, repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(),
    remainingToday: 1, dayOptions: () => ({}), phone: true,
  }));

  // No blank textarea inserted on idle render
  assert.ok(!phoneHtml.includes('data-tu-blank="true"'), 'no write line inserted before Enter or typing');
  // Hints rendered inside fixed-height stops
  assert.ok(phoneHtml.includes('data-v4-nav-stop="today-spacer"') && phoneHtml.includes('오늘(폴더 없이)'));
  // 머리 3단계 v2 r1: a list with tasks shows no empty day rows (r2-2 checks the empty list's).
  assert.ok(!phoneHtml.includes('data-v4-nav-stop="empty-day"'));
  // 오늘 화면 정리 3 (12/5): no folded empty-day run, no empty month rows.
  assert.ok(!phoneHtml.includes('data-v4-nav-stop="folded-empty-days"') && phoneHtml.includes('Enter로 펼치기'));
  assert.ok(!phoneHtml.includes('data-v4-nav-stop="folded-months"'));
  assert.ok(phoneHtml.includes('data-v4-nav-stop="period"') && phoneHtml.includes('입력해 다음 주 안에 쓰기'));

  // PC/wide mode also marks today-spacer, empty days, folded periods, and month buckets
  const wideHtml = renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY, start: TODAY, end: '2027-02-28', repeatEnd: '2026-12-23',
    blocks, render: renderBlock, repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(),
    remainingToday: 1, dayOptions: () => ({}), phone: false,
  }));
  assert.ok(wideHtml.includes('data-v4-nav-stop="today-spacer"') && wideHtml.includes('오늘(폴더 없이)'));
  assert.ok(!wideHtml.includes('data-v4-nav-stop="empty-day"'));
  assert.ok(wideHtml.includes('data-v4-nav-stop="folded-period"') && wideHtml.includes('Enter로 펼치기'));
  assert.ok(!wideHtml.includes('data-v4-nav-stop="bucket-empty"'), 'an empty month row is not shown (12/5)');

  for (const html of [phoneHtml, wideHtml]) {
    assert.ok(html.includes('data-v4-nav-id="long-periods"'));
    assert.ok(html.includes('data-tu-title="이번 주 일"') && html.includes('입력해 이번 주 안에 쓰기'));
  }

  // CSS rules enforce fixed heights (height + min-height + max-height) for all nav stop row classes
  const cssPath = path.join(__dirname, '../../../../components/flow/task-unit/today/TuTodayV4.module.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  const rule = (marker: string) => {
    const idx = css.indexOf(marker);
    assert.ok(idx >= 0, 'missing CSS marker: ' + marker);
    return css.slice(idx, css.indexOf('}', idx) + 1);
  };
  const spacerRule = rule('.root .todaySpacer {');
  // 44px at 100% (the title line + 22px).
  assert.match(spacerRule, /height:\s*calc\(1\.375rem \+ 22px\)/);
  assert.match(spacerRule, /min-height:\s*calc\(1\.375rem \+ 22px\)/);
  assert.match(spacerRule, /max-height:\s*calc\(1\.375rem \+ 22px\)/);

  for (const html of [phoneHtml, wideHtml]) {
    assert.equal(html.match(/data-v4-today-spacer=/g)?.length, 1, 'one writing slot at either width');
  }
  const days = fs.readFileSync(path.join(path.dirname(cssPath), 'V4Days.tsx'), 'utf8');
  assert.match(days, /className=\{v4\.todaySpacer[^>]*data-v4-today-spacer=/);

  const fixed44Match = /\.root \.wkFold,[\r\n]+\.root \.empRow,[\s\S]*?\}/.exec(css);
  assert.ok(fixed44Match, 'missing fixed 44px rule');
  assert.match(fixed44Match[0], /height:\s*44px/);
  assert.match(fixed44Match[0], /min-height:\s*44px/);
  assert.match(fixed44Match[0], /max-height:\s*44px/);

  const perqRule = css.slice(css.lastIndexOf('.root .perq {'), css.indexOf('}', css.lastIndexOf('.root .perq {')) + 1);
  assert.match(perqRule, /height:\s*42px/);
  assert.match(perqRule, /max-height:\s*42px/);

  const bucketRule = css.slice(css.lastIndexOf('.root .bucketToggle {'), css.indexOf('}', css.lastIndexOf('.root .bucketToggle {')) + 1);
  assert.match(bucketRule, /height:\s*48px/);
  assert.match(bucketRule, /max-height:\s*48px/);
});

test('A3 & A4. typing on a folded row is ignored; Enter and → expand (days & months); ← collapses; typing/Enter on single-target starts write', () => {
  const foldedDays: NavStop = {
    id: 'empty-run/2026-11-28..2026-11-29', kind: 'folded-empty-days',
    folded: true, collapsible: false, singleTarget: false, sectionStart: false, collapseId: '2026-11-28..2026-11-29',
  };
  const foldedMonths: NavStop = {
    id: 'bucket-group/2026-12-01..2027-02-01', kind: 'folded-months',
    folded: true, collapsible: false, singleTarget: false, sectionStart: true, collapseId: '2026-12-01..2027-02-01',
  };
  const expandedDay: NavStop = {
    id: 'empty/2026-11-28', kind: 'empty-day',
    folded: false, collapsible: true, singleTarget: true, targetKey: 'day/2026-11-28', sectionStart: false, collapseId: '2026-11-28..2026-11-29',
  };
  const expandedMonth: NavStop = {
    id: 'bucket/2026-12-01', kind: 'bucket-empty',
    folded: false, collapsible: true, singleTarget: true, targetKey: 'month/2026-12-01', sectionStart: true, collapseId: 'bucket-group:2026-12-01',
  };
  const spacer: NavStop = {
    id: 'today-spacer', kind: 'today-spacer',
    folded: false, collapsible: false, singleTarget: true, targetKey: 'day/2026-11-26', sectionStart: false,
  };

  // Typing on folded rows is ignored
  for (const folded of [foldedDays, foldedMonths]) {
    for (const ch of ['a', '장', '1', ' ']) {
      assert.deepEqual(decideNavKey({ key: ch }, folded), { kind: 'none' }, `typing "${ch}" ignored on ${folded.kind}`);
    }
    // Enter and → expand
    assert.deepEqual(decideNavKey({ key: 'Enter' }, folded), { kind: 'expand' });
    assert.deepEqual(decideNavKey({ key: 'ArrowRight' }, folded), { kind: 'expand' });
    // ← does nothing while already folded
    assert.deepEqual(decideNavKey({ key: 'ArrowLeft' }, folded), { kind: 'none' });
  }

  // Expanded day & expanded month collapse on ←, and start writing on Enter or typing
  for (const single of [expandedDay, expandedMonth]) {
    assert.deepEqual(decideNavKey({ key: 'ArrowLeft' }, single), { kind: 'collapse' });
    assert.deepEqual(decideNavKey({ key: 'Enter' }, single), { kind: 'start-write' });
    assert.deepEqual(decideNavKey({ key: 'a' }, single), { kind: 'start-write', initialChar: 'a' });
    assert.deepEqual(decideNavKey({ key: ' ' }, single), { kind: 'start-write' });
  }

  // Today spacer starts writing on Enter or typing; readOnly blocks writing
  assert.deepEqual(decideNavKey({ key: 'Enter' }, spacer), { kind: 'start-write' });
  assert.deepEqual(decideNavKey({ key: '회의' }, spacer), { kind: 'none' }); // multi-char non-key
  assert.deepEqual(decideNavKey({ key: 'm' }, spacer), { kind: 'start-write', initialChar: 'm' });
  assert.deepEqual(decideNavKey({ key: 'm' }, spacer, { readOnly: true }), { kind: 'none' });

  // Verify expanding month group splits into individual months and day group splits into individual days in layout stops
  const rows = planV4Rows({
    start: TODAY, end: '2027-02-28', today: TODAY,
    dayHasContent: d => d === TODAY, periodHasContent: () => false,
    buckets: true, foldEmpty: true,
  });
  const expandedMonths = new Set(['2026-12-01', '2027-01-01', '2027-02-01']);
  const expandedEmpty = new Set(['2026-11-28', '2026-11-29', '2026-11-30']);
  const ungroupedRows = groupEmptyBuckets(rows, b => expandedMonths.has(b.month));
  // 머리 3단계 v2 r1: empty day rows are an empty list's write rows, so this list has nothing in it.
  const afterExpand = collectLayoutStops({
    today: TODAY, phone: true, displayRows: ungroupedRows,
    hasFold: false, foldOpen: false,
    dayTasks: () => [],
    periodTasks: () => [],
    expandedEmpty,
    expandedBucketMonths: expandedMonths,
  });
  assert.ok(afterExpand.some(s => s.id === 'empty/2026-11-28' && s.collapsible));
  assert.ok(afterExpand.some(s => s.id === 'empty/2026-11-29' && s.collapsible));
  assert.ok(afterExpand.some(s => s.id === 'empty/2026-11-30' && s.collapsible));
  // 오늘 화면 정리 3 (12/5): empty months are not shown, so even a month split out of a group is no stop.
  assert.ok(!afterExpand.some(s => s.id.startsWith('bucket/')));
});

test('A5. Ctrl/Cmd+↑↓ jumps between section heads and task sections', () => {
  const stops: NavStop[] = [
    { id: 'task/t1', kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: true },
    { id: 'task/t2', kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: false },
    { id: 'today-spacer', kind: 'today-spacer', folded: false, collapsible: false, singleTarget: true, targetKey: 'day/2026-11-26', sectionStart: false },
    { id: 'empty/2026-11-27', kind: 'empty-day', folded: false, collapsible: false, singleTarget: true, targetKey: 'day/2026-11-27', sectionStart: false },
    { id: 'empty-run/28..29', kind: 'folded-empty-days', folded: true, collapsible: false, singleTarget: false, sectionStart: false },
    { id: 'period/week/2026-11-30', kind: 'period', folded: false, collapsible: false, singleTarget: true, targetKey: 'week/2026-11-30', sectionStart: true },
    { id: 'task/w2', kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: false },
    { id: 'task/t3', kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: true },
    { id: 'bucket/2026-12-01', kind: 'bucket-folded', folded: true, collapsible: false, singleTarget: false, sectionStart: true },
  ];

  // Key dispatcher recognizes Ctrl+ArrowDown/Up and Cmd(meta)+ArrowDown/Up from both textareas and buttons
  assert.deepEqual(decideNavKey({ key: 'ArrowDown', ctrlKey: true }, stops[0], { inTextarea: true }), { kind: 'section-jump', dir: 1 });
  assert.deepEqual(decideNavKey({ key: 'ArrowUp', metaKey: true }, stops[7], { inTextarea: true }), { kind: 'section-jump', dir: -1 });
  assert.deepEqual(decideNavKey({ key: 'ArrowDown', ctrlKey: true }, stops[3]), { kind: 'section-jump', dir: 1 });

  // Jump forward across sections: 0 -> 5 -> 7 -> 8 -> null
  assert.equal(sectionJumpIndex(stops, 0, 1), 5);
  assert.equal(sectionJumpIndex(stops, 2, 1), 5);
  assert.equal(sectionJumpIndex(stops, 5, 1), 7);
  assert.equal(sectionJumpIndex(stops, 7, 1), 8);
  assert.equal(sectionJumpIndex(stops, 8, 1), null);

  // Jump backward across sections: 8 -> 7 -> 5 -> 0 -> null; from inside today (index 1) -> 0
  assert.equal(sectionJumpIndex(stops, 8, -1), 7);
  assert.equal(sectionJumpIndex(stops, 7, -1), 5);
  assert.equal(sectionJumpIndex(stops, 5, -1), 0);
  assert.equal(sectionJumpIndex(stops, 1, -1), 0);
  assert.equal(sectionJumpIndex(stops, 0, -1), null);
});

test('A6. IME composing (isComposing, keyCode 229, tracked composing) blocks ↑↓, ←, → and Ctrl jumps', () => {
  const folded: NavStop = {
    id: 'empty-run/28..29', kind: 'folded-empty-days', folded: true, collapsible: false, singleTarget: false, sectionStart: false,
  };
  const openBucket: NavStop = {
    id: 'bucket/2026-12-01', kind: 'bucket-open', folded: false, collapsible: true, singleTarget: false, sectionStart: true, collapseId: 'bucket:2026-12-01',
  };
  const task: NavStop = {
    id: 'task/t1', kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: true,
  };

  assert.equal(isNavComposing({ isComposing: true }), true);
  assert.equal(isNavComposing({ keyCode: 229 }), true);
  assert.equal(isNavComposing({ composing: true }), true);
  assert.equal(isNavComposing({ isComposing: false, keyCode: 40 }), false);

  for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
    for (const stop of [folded, openBucket, task]) {
      assert.deepEqual(decideNavKey({ key, isComposing: true }, stop, { inTextarea: stop.kind === 'task' }), { kind: 'none' });
      assert.deepEqual(decideNavKey({ key, keyCode: 229 }, stop, { inTextarea: stop.kind === 'task' }), { kind: 'none' });
      assert.deepEqual(decideNavKey({ key, composing: true }, stop, { inTextarea: stop.kind === 'task' }), { kind: 'none' });
    }
    // Even with Ctrl/Cmd during composition
    assert.deepEqual(decideNavKey({ key, ctrlKey: true, isComposing: true }, task, { inTextarea: true }), { kind: 'none' });
    assert.deepEqual(decideNavKey({ key, metaKey: true, keyCode: 229 }, task, { inTextarea: true }), { kind: 'none' });
  }
});

test('A7. non-preview path is completely unchanged (no nav stops, no hints, no preview wrapper)', () => {
  const store = makeStore([mkTask('t1', '일반 할 일', { do_date: TODAY })]);
  const html = renderToStaticMarkup(React.createElement(TuToday, {
    store,
    owner: 'normal-user',
    preview: false,
    signOut: async () => {},
  }));
  assert.ok(!html.includes('data-tu-preview="today-v4"'));
  assert.ok(!html.includes('data-v4-nav-stop'));
  assert.ok(!html.includes('data-v4-nav-hint'));
  assert.ok(!html.includes('오늘(폴더 없이)'));
  assert.ok(!html.includes('Enter로 펼치기'));
});

test('빈 목록은 오늘 쓰기로 시작하고 기간을 펼치면 주간 키보드 입력도 지원한다', () => {
  const emptyTasks: TuTask[] = [];
  const store = makeStore(emptyTasks);
  const blocks = buildTaskBlocks(emptyTasks, [], TODAY);
  const renderBlock = (block: Parameters<React.ComponentProps<typeof V4Days>['render']>[0], options: Parameters<React.ComponentProps<typeof V4Days>['render']>[1] = {}) =>
    // 머리 3단계 v2: today's period rows sit in today's block (beforeDone).
    React.createElement('section', { 'data-test-block': (block.unit ?? 'day') + '/' + (block.date ?? ''), className: options.v4?.sectionClass, store } as Record<string, unknown>,
      options.before, options.v4?.beforeDone ?? null);

  // Pure layout stop model includes both empty week stops on wide & phone
  for (const phone of [false, true]) {
    const rows = planV4Rows({
      start: TODAY, end: '2027-02-28', today: TODAY,
      dayHasContent: () => false, periodHasContent: () => false,
      buckets: true, foldEmpty: phone,
    });
    const displayRows = phone ? groupEmptyBuckets(rows) : rows;
    const stops = collectLayoutStops({
      today: TODAY, phone, displayRows, hasFold: false, foldOpen: false,
      dayTasks: () => [], periodTasks: () => [],
    });
    const thisWeekStop = stops.find(s => s.targetKey === 'week/2026-11-23');
    const nextWeekStop = stops.find(s => s.targetKey === 'week/2026-11-30');
    assert.ok(thisWeekStop && thisWeekStop.kind === 'period' && thisWeekStop.singleTarget, `this-week stop present (phone=${phone})`);
    assert.ok(nextWeekStop && nextWeekStop.kind === 'period' && nextWeekStop.singleTarget, `next-week stop present (phone=${phone})`);

    const renderPeriods = (initialFoldOpen: boolean) => renderToStaticMarkup(React.createElement(V4Days, {
      today: TODAY, start: TODAY, end: '2027-02-28', repeatEnd: '2026-12-23',
      blocks, render: renderBlock, repeats: [], occurrences: [],
      paused: new Set<string>(), memoDays: new Set<string>(),
      remainingToday: 0, dayOptions: () => ({}), phone, initialFoldOpen,
    }));
    const closed = renderPeriods(false);
    const head = closed.match(/<button\b[^>]*data-v4-row="periods"[^>]*>/)?.[0];
    assert.ok(!head && closed.includes('data-wa-start'), 'only the start row before expanding');
    assert.ok(!closed.includes('data-v4-nav-target="week/2026-11-23"'), `this week opens on request (phone=${phone})`);
    // Expanding the quiet row exposes both week-scoped writes on an empty list.
    const html = renderPeriods(true);
    assert.ok(html.includes('data-v4-nav-stop="period" data-v4-nav-id="period/week/2026-11-23" data-v4-nav-target="week/2026-11-23"'), `rendered 이번 주 안에 stop (phone=${phone})`);
    assert.ok(html.includes('입력해 이번 주 안에 쓰기'), `이번 주 안에 hint (phone=${phone})`);
    assert.ok(html.includes('data-v4-nav-stop="period" data-v4-nav-id="period/week/2026-11-30" data-v4-nav-target="week/2026-11-30"'), `rendered 다음 주 안에 stop (phone=${phone})`);
    assert.ok(html.includes('입력해 다음 주 안에 쓰기'), `다음 주 안에 hint (phone=${phone})`);
    assert.doesNotMatch(html, /data-v4-nav-stop="empty-day"|입력해 27일에 쓰기/, '주간 입력을 펼쳐도 빈 날짜는 추가하지 않는다');
  }
});

test('r2-3. ← collapses an expanded week group from its head; focused head is not treated as being written', () => {
  const expandedWeekHead: NavStop = {
    id: 'period/week/2026-11-23',
    kind: 'period',
    folded: false,
    collapsible: true,
    singleTarget: true,
    targetKey: 'week/2026-11-23',
    sectionStart: true,
    collapseId: 'periods',
  };
  assert.deepEqual(decideNavKey({ key: 'ArrowLeft' }, expandedWeekHead), { kind: 'collapse' });

  // Head button matches isNavHeadFocus; textareas/inputs inside blocks do not.
  const headButton = { closest: (sel: string) => (sel.includes('[data-v4-nav-stop]') ? {} : null) };
  const startButton = { closest: (sel: string) => (sel.includes('[data-wa-start]') ? {} : null) };
  const textarea = { closest: () => null };
  assert.equal(isNavHeadFocus(startButton), true, '빈 오늘의 쓰기 버튼에 포커스가 가도 입력을 시작한 것으로 보지 않는다');
  assert.equal(isNavHeadFocus(headButton), true, 'focused period head is recognized as nav head');
  assert.equal(isNavHeadFocus(textarea), false, 'textarea is not a nav head');

  // V4Days excludes focused nav heads from useLiveBlock and foldRow busy guard.
  const v4Src = fs.readFileSync(path.join(__dirname, '../../../../components/flow/task-unit/today/V4Days.tsx'), 'utf8');
  assert.ok(v4Src.includes('!(el instanceof Element) || isNavHeadFocus(el) ? null'), 'useLiveBlock ignores focused nav head buttons');
  assert.ok(v4Src.includes('const onHead = typeof document !== \'undefined\' && isNavHeadFocus(document.activeElement);'), 'foldRow checks onHead');
  assert.ok(v4Src.includes('const busy = !onHead && !!liveMark'), 'focused head does not block collapsing expanded week group');
});

test('r2-4. inline write keeps list scrollHeight and row heights unchanged before, during, and after (today spacer and empty day both 44px)', () => {
  const tasks = [
    mkTask('t1', '주간 회의', { do_date: TODAY }),
    mkTask('t2', '보고서 초안', { do_date: TODAY }),
    mkTask('t3', '가족 점심', { do_date: '2026-11-28' }),
  ];
  const makeRender = (targetStore: TuStore) => (block: Parameters<React.ComponentProps<typeof V4Days>['render']>[0], options: Parameters<React.ComponentProps<typeof V4Days>['render']>[1] = {}) => {
    const roots = block.unfiled.filter(l => !l.depth).map(l => l.task.title);
    return React.createElement('section', {
      'data-test-block': (block.unit ?? 'day') + '/' + (block.date ?? ''),
      className: options.v4?.sectionClass,
      store: targetStore,
    } as Record<string, unknown>,
      options.v4?.head && !options.v4.hideHead ? React.createElement('h2', null, options.v4.head) : null,
      roots.map(t => React.createElement('div', { key: t, 'data-tu-line': t }, React.createElement('textarea', { 'data-tu-title': t, defaultValue: t }))),
      options.showBlank ? React.createElement('div', { 'data-tu-line': 'blank' }, React.createElement('textarea', { 'data-tu-blank': 'true' })) : null,
      options.v4?.beforeDone,
    );
  };

  const cssPath = path.join(__dirname, '../../../../components/flow/task-unit/today/TuTodayV4.module.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  // Verify CSS enforces exact 44px today-spacer inline write, inside the today section on both layouts,
  // 44px single-line ellipsis on empty day inline write, and floating inline LineBoard overlay.
  // 폰 글자 크기 1단계: 44px = the title line (1.375rem) + 22px at 100%.
  assert.doesNotMatch(css, /--v4-today-fill/, 'PC no longer inserts a screen of empty space before upcoming dates');
  assert.match(css, /\.root \.todayInlineWriteSection[\s\S]*?height:\s*calc\(1\.375rem \+ 22px\)\s*!important/);
  assert.match(css, /\.root \.inlineWriteWrap\s*\{[\s\S]*?height:\s*calc\(1\.375rem \+ 22px\);[\s\S]*?min-height:\s*calc\(1\.375rem \+ 22px\);[\s\S]*?max-height:\s*calc\(1\.375rem \+ 22px\)/);
  const inlineTextAreaIdx = css.indexOf('.root .inlineWriteSection :global([data-tu-line] textarea)');
  assert.ok(inlineTextAreaIdx >= 0);
  const inlineTextAreaRule = css.slice(inlineTextAreaIdx, css.indexOf('}', inlineTextAreaIdx) + 1);
  assert.match(inlineTextAreaRule, /field-sizing:\s*fixed/);
  assert.match(inlineTextAreaRule, /height:\s*calc\(1\.375rem \+ 22px\)\s*!important/);
  assert.match(inlineTextAreaRule, /white-space:\s*nowrap/);
  assert.match(inlineTextAreaRule, /text-overflow:\s*ellipsis/);
  assert.match(css, /\[data-tu-line-board\]\[data-board-inline\][\s\S]*?position:\s*absolute/);

  // 1. Today spacer inline write (wide & phone): compare layout scrollHeight before vs during vs after
  const renderList = (phone: boolean, inlineKey: string | null, listTasks = tasks, initialExpandedEmpty?: string[]) => {
    const s = makeStore(listTasks);
    const b = buildTaskBlocks(listTasks, [], TODAY);
    return renderToStaticMarkup(React.createElement(V4Days, {
      today: TODAY, start: TODAY, end: '2027-02-28', repeatEnd: '2026-12-23',
      blocks: b, render: makeRender(s), repeats: [], occurrences: [],
      paused: new Set<string>(), memoDays: new Set<string>(),
      remainingToday: listTasks.filter(t => t.do_date === TODAY).length,
      dayOptions: () => ({}), phone, initialInlineWriteKey: inlineKey, initialExpandedEmpty,
    }));
  };

  // The invitation and its textarea share a single slot inside the section, including on wide screens.
  const measureTodaySpacerHeight = (html: string, phone: boolean) => {
    const hasSpacer = phone ? html.includes('data-v4-today-spacer=""') : html.includes('data-v4-row="today-write-spacer"');
    const hasBlank = html.includes('data-tu-blank="true"');
    assert.notEqual(hasSpacer, hasBlank, 'one writing position, never both or neither');
    return (hasSpacer ? 44 : 0) + (hasBlank ? (html.includes('data-v4-today-inline-write="true"') ? 44 : 46) : 0);
  };

  for (const phone of [false, true]) {
    const label = phone ? 'phone' : 'wide';
    const beforeHtml = renderList(phone, null);
    const duringHtml = renderList(phone, 'day/' + TODAY);
    const afterHtml = renderList(phone, null);
    assert.ok(duringHtml.includes('data-v4-today-inline-write="true"'), `${label}: inline write active`);
    assert.ok(duringHtml.includes('data-tu-blank="true"'), `${label}: blank write line mounted`);
    const beforeH = measureTodaySpacerHeight(beforeHtml, phone);
    const duringH = measureTodaySpacerHeight(duringHtml, phone);
    const afterH = measureTodaySpacerHeight(afterHtml, phone);
    assert.equal(duringH, beforeH, `${label}: scrollHeight during today-spacer inline write matches before`);
    assert.equal(afterH, beforeH, `${label}: scrollHeight after closing matches before`);
  }

  // 2. Empty day (11/27) inline write: stays 44px with no .blockWrap+.blockWrap +11px shift while typing; wraps after save.
  // An expanded empty list still has one row per date (wide: one row per
  // empty day, 11/28 an empty 44px row too).
  const expandedDates = ['2026-11-27', '2026-11-28'];
  const emptyBefore = renderList(false, null, [], expandedDates);
  const emptyDuring = renderList(false, 'day/2026-11-27', [], expandedDates);
  const savedTasks = [mkTask('t-long', '매우 긴 할 일 제목이라서 저장한 뒤에는 여러 줄로 자연스럽게 줄바꿈되어야 합니다', { do_date: '2026-11-27' })];
  const emptyDuringAutosave = renderList(false, 'day/2026-11-27', savedTasks, expandedDates);
  const emptyAfterSave = renderList(false, null, savedTasks);

  // Measure the 11/27 + 11/28 slice: 11/27 idle is <button data-v4-empty="2026-11-27"> (44px, no .blockWrap);
  // during inline write it uses .inlineWriteWrap (44px, NOT .blockWrap) so 11/28 does NOT gain +11px divider.
  const sliceHeight = (html: string, typedTextLines: number) => {
    const hasEmptyBtn = html.includes('data-v4-empty="2026-11-27"');
    const isInline = html.includes('data-tu-v4-block="day/2026-11-27"') && html.includes('data-v4-inline-write="true"');
    const row27H = hasEmptyBtn ? 44 : isInline ? 44 : 52 + (typedTextLines > 1 ? 68 : 46);
    // 11/28 stays an empty row (44px, no .blockWrap) while 11/27 is written in, so no divider joins it.
    const row28H = html.includes('data-v4-empty="2026-11-28"') ? 44 : 0;
    return { row27H, totalH: row27H + row28H };
  };

  assert.ok(emptyBefore.includes('data-v4-empty="2026-11-27"'));
  assert.ok(emptyDuring.includes('data-v4-inline-write="true"'));
  const sec27Start = emptyDuring.indexOf('data-test-block="day/2026-11-27"');
  const sec27End = emptyDuring.indexOf('</section>', sec27Start);
  assert.ok(sec27Start >= 0 && sec27End > sec27Start, 'inline 11/27 section rendered');
  assert.ok(!emptyDuring.slice(sec27Start, sec27End).includes('<h2>'), 'no heading inserted on inline empty day');
  assert.ok(emptyDuringAutosave.includes('data-v4-inline-write="true"'), 'stays inline single-line 44px even if autosave lands while still typing');
  assert.ok(!emptyAfterSave.includes('data-v4-inline-write="true"'), 'exits inline single-line mode after save so text wraps');

  const hBefore = sliceHeight(emptyBefore, 1);
  const hDuringLong = sliceHeight(emptyDuring, 3);
  const hDuringAutosaveLong = sliceHeight(emptyDuringAutosave, 3);
  const hAfterSaveLong = sliceHeight(emptyAfterSave, 3);
  assert.equal(hDuringLong.row27H, 44, 'empty day stays 44px while typing long text');
  assert.equal(hDuringLong.totalH, hBefore.totalH, 'list height unchanged while typing on empty day');
  // Static render has no writing lock: once 11/27 holds a saved line the list is no longer empty and 11/28's empty row
  // goes. In the app the lock keeps the layout until writing ends; here the written row itself keeps 44px.
  assert.equal(hDuringAutosaveLong.row27H, 44, 'empty day row stays 44px while still typing after autosave');
  assert.ok(hAfterSaveLong.row27H > 44, 'wrapping and full day block happen only after save');
});
