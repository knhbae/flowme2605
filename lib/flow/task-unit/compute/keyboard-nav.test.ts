import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  bucketEmptyNavHint, collectLayoutStops, decideNavKey, emptyDayNavHint, FOLDED_ROW_HINT, isNavComposing,
  nextStopIndex, periodNavHint, sectionJumpIndex, TODAY_SPACER_HINT, type NavStop,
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
      ['empty-day', 'empty/2026-11-27'],
      ['folded-empty-days', 'empty-run/2026-11-28..2026-11-29'],
      ['period', 'period/week/2026-11-30'],
      ['task', 'task/w2'],
      ['task', 'task/t3'],
      ['folded-empty-days', 'empty-run/2026-12-01..2026-12-03'],
      ['folded-months', 'bucket-group/2026-12-01..2027-02-01'],
    ],
  );

  // Check exact hints
  assert.equal(stops.find(s => s.id === 'today-spacer')?.hint, TODAY_SPACER_HINT);
  assert.equal(TODAY_SPACER_HINT, '오늘(폴더 없이)');
  assert.equal(stops.find(s => s.id === 'empty/2026-11-27')?.hint, '입력해 27일에 쓰기');
  assert.equal(emptyDayNavHint('2026-11-27'), '입력해 27일에 쓰기');
  assert.equal(stops.find(s => s.id === 'empty-run/2026-11-28..2026-11-29')?.hint, FOLDED_ROW_HINT);
  assert.equal(FOLDED_ROW_HINT, 'Enter로 펼치기');
  assert.equal(stops.find(s => s.id === 'bucket-group/2026-12-01..2027-02-01')?.hint, FOLDED_ROW_HINT);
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
    );
  };

  const phoneHtml = renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY, start: TODAY, end: '2027-02-28', repeatEnd: '2026-12-23',
    blocks, render: renderBlock, repeats: [], occurrences: [], paused: new Set(), memoDays: new Set(),
    remainingToday: 1, dayOptions: () => ({}), phone: true,
  }));

  // No blank textarea inserted on idle render
  assert.ok(!phoneHtml.includes('data-tu-blank="true"'), 'no write line inserted before Enter or typing');
  // Hints rendered inside fixed-height stops
  assert.ok(phoneHtml.includes('data-v4-nav-stop="today-spacer"') && phoneHtml.includes('오늘(폴더 없이)'));
  assert.ok(phoneHtml.includes('data-v4-nav-stop="empty-day"') && phoneHtml.includes('입력해 27일에 쓰기'));
  assert.ok(phoneHtml.includes('data-v4-nav-stop="folded-empty-days"') && phoneHtml.includes('Enter로 펼치기'));
  assert.ok(phoneHtml.includes('data-v4-nav-stop="folded-months"'));
  assert.ok(phoneHtml.includes('data-v4-nav-stop="period"') && phoneHtml.includes('입력해 다음 주 안에 쓰기'));

  // PC/wide mode also marks today-spacer, empty days, folded periods, and month buckets
  const wideHtml = renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY, start: TODAY, end: '2027-02-28', repeatEnd: '2026-12-23',
    blocks, render: renderBlock, repeats: [], occurrences: [], paused: new Set(), memoDays: new Set(),
    remainingToday: 1, dayOptions: () => ({}), phone: false,
  }));
  assert.ok(wideHtml.includes('data-v4-nav-stop="today-spacer"') && wideHtml.includes('오늘(폴더 없이)'));
  assert.ok(wideHtml.includes('data-v4-nav-stop="empty-day"') && wideHtml.includes('입력해 27일에 쓰기'));
  assert.ok(wideHtml.includes('data-v4-nav-stop="folded-period"') && wideHtml.includes('Enter로 펼치기'));
  assert.ok(wideHtml.includes('data-v4-nav-stop="bucket-empty"') && wideHtml.includes('입력해 1월 안에 쓰기'));

  // CSS rules enforce fixed heights (height + min-height + max-height) for all nav stop row classes
  const cssPath = path.join(__dirname, '../../../../components/flow/task-unit/today/TuTodayV4.module.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  const rule = (marker: string) => {
    const idx = css.indexOf(marker);
    assert.ok(idx >= 0, 'missing CSS marker: ' + marker);
    return css.slice(idx, css.indexOf('}', idx) + 1);
  };
  const spacerRule = rule('.root .todaySpacer {');
  assert.match(spacerRule, /height:\s*32px/);
  assert.match(spacerRule, /min-height:\s*32px/);
  assert.match(spacerRule, /max-height:\s*32px/);

  const wideSpacerRule = rule('.root .todayWriteSpacer {');
  assert.match(wideSpacerRule, /height:\s*32px/);
  assert.match(wideSpacerRule, /min-height:\s*32px/);
  assert.match(wideSpacerRule, /max-height:\s*32px/);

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
  const afterExpand = collectLayoutStops({
    today: TODAY, phone: true, displayRows: ungroupedRows,
    hasFold: false, foldOpen: false,
    dayTasks: d => d === TODAY ? ['t1'] : [],
    periodTasks: () => [],
    expandedEmpty,
    expandedBucketMonths: expandedMonths,
  });
  assert.ok(afterExpand.some(s => s.id === 'empty/2026-11-28' && s.collapsible));
  assert.ok(afterExpand.some(s => s.id === 'empty/2026-11-29' && s.collapsible));
  assert.ok(afterExpand.some(s => s.id === 'empty/2026-11-30' && s.collapsible));
  assert.ok(afterExpand.some(s => s.id === 'bucket/2026-12-01' && s.collapsible && s.singleTarget));
  assert.ok(afterExpand.some(s => s.id === 'bucket/2027-01-01' && s.collapsible && s.singleTarget));
  assert.ok(afterExpand.some(s => s.id === 'bucket/2027-02-01' && s.collapsible && s.singleTarget));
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
