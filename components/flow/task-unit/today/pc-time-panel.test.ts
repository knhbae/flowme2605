import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { dropChoicePosition, REPEAT_CROSS_DAY_TIP, shouldTogglePcPanelKey } from '../../../../lib/flow/task-unit/compute/time-grid';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { PcTimePanel } = req('./PcTimePanel') as typeof import('./PcTimePanel');
const { TuToday } = req('./TuToday') as typeof import('./TuToday');
const { TuLine } = req('../line/TuLine') as typeof import('../line/TuLine');
const { PreviewContext, loadV4Parts } = req('./preview-context') as typeof import('./preview-context');

const TODAY = '2026-11-25';

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

const mkRepeat = (id: string, title: string, time: string): TuRepeat => ({
  id, title, memo: null, folder_id: null, time, checklist: [],
  rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' }, notify_off: false,
  stopped_on: null, prev_repeat_id: null, goal: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ext: {}, delete_batch: null, origin: null, groups: {},
});

function makeStore(tasks: TuTask[], repeats: TuRepeat[] = []): TuStore {
  return {
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => [],
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: () => [],
    getRepeats: () => repeats,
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

test('PcTimePanel default is 3일 and expanded; renders mockup wording, blocks, all-day row, now line, and midnight band', () => {
  const tasks = [
    mkTask('t1', '주간 회의', { do_time: '09:00', own_values: { duration: '1시간' } }),
    mkTask('t2', '점심 약속', { do_time: '12:30' }),
    mkTask('t3', '장보기', { do_time: null }),
    mkTask('t4', '독서', { do_time: '20:00', own_values: { goal: { target: 40, unit: '분' } } }),
    mkTask('t5', '은행 들르기', { do_date: '2026-11-26', do_time: '10:00' }),
    mkTask('t6', '발표 자료 정리', { do_date: '2026-11-26', do_time: null }),
    mkTask('t7', '발표', { do_date: '2026-11-27', do_time: '15:00', own_values: { duration: '1시간' } }),
  ];
  const repeats = [mkRepeat('r1', '운동', '19:00')];
  const store = makeStore(tasks, repeats);

  const html = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store,
    tasks,
    repeats,
    occurrences: [],
    paused: new Set<string>(),
    today: TODAY,
    monthCalendar: React.createElement('div', { 'data-test-month-cal': 'true' }, '월 달력'),
    nowMinutes: 14 * 60 + 20,
    // 메뉴 나무 v2 ②a: 3일·주 are the 캘린더 board's (mode 'range'); 오늘 is '일' only (below).
    mode: 'range', rangeView: '3day',
  }));

  // The board: 3일 view, never folded, no view tabs or 접기 of its own (the 캘린더 head has [3일 · 주 · 달 · 년]).
  assert.ok(html.includes('data-v4-time-panel="3day"'));
  assert.ok(html.includes('data-v4-time-mode="range"'));
  assert.ok(html.includes('data-v4-side-folded="false"'));
  assert.ok(!html.includes('data-v4-time-view='));
  assert.ok(!html.includes('⟩ 접기<kbd>T</kbd>'));
  assert.ok(html.includes('11월 25일 수 ~ 27일 금'));

  // 오늘's right column: 그날 시간, the day only, with 접기 and no other views.
  const todayHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats, occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 14 * 60 + 20, initialPref: { view: 'day', folded: false },
  }));
  assert.ok(todayHtml.includes('data-v4-time-panel="day"'));
  assert.ok(todayHtml.includes('data-v4-time-mode="today"'));
  assert.ok(todayHtml.includes('>그날 시간<'));
  assert.ok(todayHtml.includes('⟩ 접기<kbd>T</kbd>'));
  for (const label of ['3일', '주', '달']) assert.ok(!todayHtml.includes('>' + label + '<'), label);

  // All-day row
  assert.ok(html.includes('종일'));
  assert.ok(html.includes('data-v4-allday="2026-11-25"'));
  assert.ok(html.includes('장보기'));
  assert.ok(html.includes('발표 자료 정리'));

  // Timed blocks: duration, unknown, time goal, repeat
  assert.ok(html.includes('09:00\u201310:00'));
  assert.ok(html.includes('점심 약속') && html.includes('길이 미정'));
  assert.ok(html.includes('독서') && html.includes('목표 40분'));
  assert.ok(html.includes('운동 ↻'));
  assert.ok(html.includes('data-v4-now-line=""'));
  assert.ok(html.includes('놓을 수 없음'));
});

test('PcTimePanel folded handle, month view, duration chips popover ("지금: 한참", goal), and repeat tip', () => {
  const tasks = [
    mkTask('t1', '점심 약속', { do_time: '12:30' }),
    mkTask('t2', '청소', { do_time: '14:00', own_values: { duration: '한참' } }),
    mkTask('t3', '독서', { do_time: '20:00', own_values: { goal: { target: 40, unit: '분' } } }),
  ];
  const store = makeStore(tasks);
  const baseProps = {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', { 'data-test-month-cal': 'true' }, '월 달력'),
    nowMinutes: 600,
  };

  // Folded state
  const foldedHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    ...baseProps,
    initialPref: { view: '3day', folded: true },
  }));
  assert.ok(foldedHtml.includes('data-v4-side-folded="true"'));
  assert.ok(foldedHtml.includes('<b>⟨</b>그날 시간 · T'));

  // Month view renders existing monthCalendar unchanged
  const monthHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    ...baseProps,
    initialPref: { view: 'month', folded: false },
  }));
  assert.ok(monthHtml.includes('data-v4-time-panel="month"'));
  assert.ok(monthHtml.includes('data-test-month-cal="true"'));

  // Duration popover: no duration -> "지금: 없음" + [30분][1시간][2시간]
  const popNone = renderToStaticMarkup(React.createElement(PcTimePanel, {
    ...baseProps,
    initialPopoverTaskId: 't1',
  }));
  assert.ok(popNone.includes('지금: 없음'));
  assert.ok(popNone.includes('data-v4-duration-chip="30분"'));
  assert.ok(popNone.includes('data-v4-duration-chip="1시간"'));
  assert.ok(popNone.includes('data-v4-duration-chip="2시간"'));

  // Duration popover: unparseable text "한참" -> "지금: 한참" + chips
  const popUnparseable = renderToStaticMarkup(React.createElement(PcTimePanel, {
    ...baseProps,
    initialPopoverTaskId: 't2',
  }));
  assert.ok(popUnparseable.includes('지금: 한참'));
  assert.ok(popUnparseable.includes('data-v4-duration-chip="1시간"'));

  // Duration popover: time goal -> shows "목표 40분" instead of chips
  const popGoal = renderToStaticMarkup(React.createElement(PcTimePanel, {
    ...baseProps,
    initialPopoverTaskId: 't3',
  }));
  assert.ok(popGoal.includes('data-v4-duration-goal=""'));
  assert.ok(popGoal.includes('목표 40분'));
  assert.ok(!popGoal.includes('data-v4-duration-chip='));

  // Repeat tip
  const repTip = renderToStaticMarkup(React.createElement(PcTimePanel, {
    ...baseProps,
    initialRepeatTipKey: 'rep|r1|2026-11-25',
  }));
  assert.ok(repTip.includes('↻ 끌면 이번 회차 시간만 바뀌어요'));
});

test('an open repeat without a time shows in the all-day strip as a draggable ↻ chip; a timed one stays a block', () => {
  const repeats = [mkRepeat('r1', '운동', '19:00'), { ...mkRepeat('r2', '물 마시기', '07:00'), time: null }];
  const store = makeStore([], repeats);
  const html = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks: [], repeats, occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 10 * 60,
  }));
  const allDay = html.slice(html.indexOf('data-v4-allday="2026-11-25"'), html.indexOf('data-v4-time-grid'));
  assert.ok(allDay.includes('data-v4-allday-chip="rep|r2|2026-11-25"'));
  assert.ok(allDay.includes('data-v4-allday-repeat=""'));
  assert.ok(allDay.includes('물 마시기 ↻'));
  assert.ok(!allDay.includes('운동'), 'timed repeat is not an all-day chip');
  assert.ok(html.includes('data-v4-repeat-block="rep|r1|2026-11-25"'));
});

test('repeat drags commit through buildRepeatTimeGridDrop (this occurrence only), never through the task drop path', () => {
  const src = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(src.includes('buildRepeatTimeGridDrop(repeat, day, occ, drop, baseSeq)'));
  assert.ok(src.includes('commitRepeatDrop(subject.repeat.id, subject.day, baseSeq, drop)'));
  assert.ok(src.includes("[data-tu-repeat][data-tu-occ-day]"), 'list repeat rows are drag sources');
  assert.ok(src.includes("row.dataset.tuOccStatus !== 'open'"), 'done/skipped repeat rows do not drag');
});

// PC repeat grip (Codex repro 12/9): the list press decision and the refusal shown before an other-day drop.
/** A tiny element stand-in: tag, data-* attributes, a parent, and closest() for tag / [attr] selector lists. */
type FakeEl = { tagName: string; dataset: Record<string, string>; is: (part: string) => boolean; parent: FakeEl | null; closest: (sel: string) => FakeEl | null };
function fakeEl(tag: string, attrs: Record<string, string>, parent: FakeEl | null = null): FakeEl {
  const dataset: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())] = v;
  const el: FakeEl = {
    tagName: tag.toUpperCase(), dataset, parent,
    is: part => {
      const m = /^([a-z]*)((?:\[[^\]]+\])*)$/.exec(part.trim());
      return !!m && (!m[1] || m[1] === tag) && [...m[2].matchAll(/\[([^\]]+)\]/g)].every(a => a[1] in attrs);
    },
    closest: sel => {
      for (let n: FakeEl | null = el; n; n = n.parent) if (sel.split(',').some(p => n!.is(p))) return n;
      return null;
    },
  };
  return el;
}

test('PC repeat grip: a press on an open row’s ⋮⋮ grip starts a list handle drag; 끝냄, done rows and a title being written do not', () => {
  const { listRepeatPress } = req('./PcTimePanel') as typeof import('./PcTimePanel');
  const row = (status: string) => fakeEl('div', { 'data-tu-repeat': 'r1', 'data-tu-occ-day': TODAY, 'data-tu-occ-status': status });
  const open = row('open');
  const grip = fakeEl('span', { 'data-tu-grip': '' }, open);
  const markRow = fakeEl('div', {}, open);
  const mark = fakeEl('button', { 'aria-label': '끝냄' }, markRow);
  const title = fakeEl('textarea', { 'data-v4-repeat-title': '' }, markRow);
  const press = (t: FakeEl, active: FakeEl | null = null) => listRepeatPress(t as unknown as Element, active as unknown as Element | null);
  const fromGrip = press(grip);
  assert.ok(fromGrip && fromGrip.fromHandle && fromGrip.repeatId === 'r1' && fromGrip.day === TODAY && fromGrip.row === (open as unknown));
  assert.equal(press(mark), null, 'the 끝냄 button stays a button');
  assert.equal(press(title)?.fromHandle, false, 'the title body still drags (not as a handle)');
  assert.equal(press(title, title), null, 'a title being written does not drag');
  const done = row('done');
  assert.equal(press(fakeEl('span', { 'data-tu-grip': '' }, done)), null, 'a done row does not drag');
  const src = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(src.includes('const press = listRepeatPress(e.target, document.activeElement);') && src.includes('fromHandle: repFromHandle,'));
  assert.ok(src.includes("list?.setAttribute('data-v4-grid-drop', '');") && src.includes("list?.removeAttribute('data-v4-grid-drop');"),
    'the list shows repeat grips only while the panel takes drops');
});

test('PC repeat drag over another day’s column shows the refusal before the drop; today and task drags show none', () => {
  const { dragRefusal } = req('./PcTimePanel') as typeof import('./PcTimePanel');
  const rep = { taskId: 'rep|r1|' + TODAY, dayLocked: true, originDay: TODAY };
  assert.equal(dragRefusal({ ...rep, hover: { kind: 'grid', day: '2026-11-26', startMin: 840, blocked: false } }), REPEAT_CROSS_DAY_TIP);
  assert.equal(dragRefusal({ ...rep, hover: { kind: 'allday', day: '2026-11-26' } }), REPEAT_CROSS_DAY_TIP);
  assert.equal(dragRefusal({ ...rep, hover: { kind: 'grid', day: TODAY, startMin: 840, blocked: false } }), null);
  assert.equal(dragRefusal({ ...rep, hover: null }), null);
  assert.equal(dragRefusal({ taskId: 't1', dayLocked: false, originDay: TODAY, hover: { kind: 'grid', day: '2026-11-26', startMin: 840, blocked: false } }), null);
  assert.equal(dragRefusal(null), null);
  const src = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(src.includes('{refusal && <span className={s.dragRefusal}>{refusal}</span>}') && src.includes("data-v4-drag-refused={refusal ? '' : undefined}"));
});

test('T toggles panel when idle, but never while composing (IME) or typing in a line', () => {
  let folded = false;
  const dispatch = (e: Parameters<typeof shouldTogglePcPanelKey>[0]) => {
    if (shouldTogglePcPanelKey(e)) folded = !folded;
  };
  dispatch({ key: 't', isComposing: false, targetEditable: false });
  assert.equal(folded, true, 'plain T folds the panel');
  dispatch({ key: 'T', isComposing: true, targetEditable: false });
  assert.equal(folded, true, 'IME composing T does not toggle');
  dispatch({ key: 't', keyCode: 229, targetEditable: false });
  assert.equal(folded, true, 'IME keyCode 229 does not toggle');
  dispatch({ key: 't', isComposing: false, targetEditable: true });
  assert.equal(folded, true, 'typing in a line does not toggle');
  dispatch({ key: 'T', isComposing: false, targetEditable: false });
  assert.equal(folded, false, 'plain T unfolds the panel again');
});

test('TuLine time label is gated to preview only: "09:00–10:00" / "12:30" on preview, unchanged "09:00" on non-preview', async () => {
  // 핵심 줄 A (Codex FIX 8): the line's right end loads with the v4 parts; load them as the app does before reading it.
  await loadV4Parts();
  const tasks = [
    mkTask('t1', '주간 회의', { do_time: '09:00', own_values: { duration: '1시간' } }),
    mkTask('t2', '점심 약속', { do_time: '12:30' }),
    mkTask('t3', '독서', { do_time: '20:00', own_values: { goal: { target: 40, unit: '분' } } }),
  ];
  const store = makeStore(tasks);
  const actionsFor = (t: TuTask) => ({
    place: () => ({ do_unit: t.do_unit, do_date: t.do_date, do_time: t.do_time, due_date: t.due_date, folder_id: t.folder_id, parent_id: t.parent_id, sort_key: t.sort_key }),
    above: () => null,
    editing: () => {}, split: () => {}, back: () => {}, finish: () => {}, menu: () => {}, closeMemo: () => {},
  });

  const renderLine = (t: TuTask, preview: boolean) => renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: preview },
      React.createElement(TuLine, { id: t.id, store, actions: actionsFor(t) })),
  );

  // Preview account (\ud575\uc2ec \uc904 A: the label is the [\uc5b8\uc81c] pill at the right end)
  const pill = (html: string, label: string) => html.includes('data-tone="plain"') && html.includes('>' + label + '</');
  assert.ok(pill(renderLine(tasks[0], true), '09:00\u201310:00'));
  assert.ok(pill(renderLine(tasks[1], true), '12:30'));
  assert.ok(pill(renderLine(tasks[2], true), '20:00\u201320:40'));

  // Non-preview account: strictly unchanged "HH:MM"
  assert.ok(renderLine(tasks[0], false).includes('>09:00</button>'));
  assert.ok(!renderLine(tasks[0], false).includes('09:00\u201310:00'));
  assert.ok(renderLine(tasks[2], false).includes('>20:00</button>'));
});

test('gate & non-preview render unchanged: PcTimePanel is behind v4Part lazy helper and non-preview TuToday stays clean', (t) => {
  // The rows are dated TODAY (11/25) and TuToday reads the clock: pin it, so the 09:00 row is still today after 12/10.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(TODAY + 'T12:00:00+09:00') });
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(tuTodaySrc.includes("PcTimePanel = v4Part('PcTimePanel')"), 'PcTimePanel must load lazily via v4Part');
  assert.ok(!tuTodaySrc.includes("from './PcTimePanel'"), 'TuToday must not eagerly import PcTimePanel');

  const store = makeStore([mkTask('t1', '주간 회의', { do_time: '09:00', own_values: { duration: '1시간' } })]);
  const nonPreviewHtml = renderToStaticMarkup(React.createElement(TuToday, {
    store,
    owner: 'normal-user',
    preview: false,
    signOut: async () => {},
  }));
  assert.ok(!nonPreviewHtml.includes('data-tu-preview="today-v4"'));
  assert.ok(!nonPreviewHtml.includes('data-v4-time-panel'));
  assert.ok(!nonPreviewHtml.includes('data-v4-side-folded'));
  assert.ok(nonPreviewHtml.includes('>09:00</button>'));
  assert.ok(!nonPreviewHtml.includes('09:00\u201310:00'));
});

test('P1 & P2 & P3: imported Flow block opens normal duration/goal popover (tap & Enter/Space) with quiet note; narrow blocks hide 길이 미정 and tall blocks wrap 2 lines', () => {
  const flowTask = mkTask('f1', '앞 단계', {
    do_time: '09:00',
    origin: { import_id: 'import-1', step_id: 's1', offset: 0 },
  });
  const flowGoalTask = mkTask('f2', '집중 단계', {
    do_time: '11:00',
    own_values: { goal: { target: 40, unit: '분' } },
    origin: { import_id: 'import-1', step_id: 's2', offset: 0 },
  });
  const tallTask = mkTask('t-tall', '긴 회의 제목이 두 줄로 자연스럽게 내려갑니다', {
    do_time: '10:00',
    own_values: { duration: '1시간' },
  });
  const shortUnknown = mkTask('t-unk', '은행 들르기', { do_time: '12:30' });
  const tasks = [flowTask, flowGoalTask, tallTask, shortUnknown];
  const store = makeStore(tasks);

  // P2: tapping an imported Flow block without a time goal opens the normal duration popover with 30분/1시간/2시간 chips + quiet note inside popover.
  const html = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store,
    tasks,
    repeats: [],
    occurrences: [],
    paused: new Set<string>(),
    today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    initialPopoverTaskId: 'f1',
    nowMinutes: 600,
  }));

  assert.ok(html.includes('data-v4-time-block="f1" data-v4-block-kind="unknown" data-v4-flow-block="true"'));
  assert.ok(html.includes('data-v4-duration-pop="f1"'));
  assert.ok(html.includes('data-v4-duration-chip="30분"'));
  assert.ok(html.includes('data-v4-duration-chip="1시간"'));
  assert.ok(html.includes('data-v4-duration-chip="2시간"'));
  assert.ok(html.includes('data-v4-flow-note=""'));
  assert.ok(html.includes('Flow 단계는 날짜별 목록에서 옮겨요'));
  assert.ok(!html.includes('data-v4-flow-tip='), 'Flow tap must open the duration popover instead of a standalone tip');

  // P2: tapping an imported Flow block WITH a time goal opens the normal goal popover with goal value + quiet note, and no duration chips.
  const goalHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store,
    tasks,
    repeats: [],
    occurrences: [],
    paused: new Set<string>(),
    today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    initialPopoverTaskId: 'f2',
    nowMinutes: 600,
  }));
  assert.ok(goalHtml.includes('data-v4-duration-pop="f2"'));
  assert.ok(goalHtml.includes('data-v4-duration-goal=""'));
  assert.ok(goalHtml.includes('목표 40분'));
  assert.ok(!goalHtml.includes('data-v4-duration-chip='));
  assert.ok(goalHtml.includes('data-v4-flow-note=""'));
  assert.ok(goalHtml.includes('Flow 단계는 날짜별 목록에서 옮겨요'));

  // P1 & P2 source invariants: PcTimePanel never invokes flows.move, both allday and list-head share clear-time with baseSeq,
  // and both tap and keyboard Enter/Space open the same popover handler without blocking imported Flow tasks.
  const panelSrc = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(!panelSrc.includes('flows.move'), 'PcTimePanel must not route cross-day drops through import.move');
  assert.ok(!panelSrc.includes('useFlows'), 'PcTimePanel does not depend on FlowContext');
  assert.ok(panelSrc.includes("if (finalHover.kind === 'allday' || finalHover.kind === 'list-head')"), 'both allday and list-head drops commit clear-time');
  assert.ok(panelSrc.includes("if (isImeComposing(e)) return;"), 'Enter and Space are ignored while the IME is composing');
  assert.ok(panelSrc.includes("if (item.done) openDonePopover(); else openOnTap();"), 'Enter and Space invoke the same openOnTap handler');
  assert.ok(!panelSrc.includes('if (isFlow) {\r\n                          setPopover(null)') && !panelSrc.includes('if (isFlow) {\n                          setPopover(null)'), 'openOnTap does not skip popover for imported Flow blocks');

  // P3: CSS hides "길이 미정" before title truncates on narrow blocks and clamps tall block titles to 2 lines
  const css = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8');
  // next14e #a: size (width and height) containers still answer the max-width queries below.
  assert.ok(css.includes('container-type: size;'));
  assert.ok(css.includes('@container (max-width: 148px)'));
  assert.ok(css.includes('.blockUnknown .blockMeta'));
  assert.ok(css.includes('-webkit-line-clamp: 2;'));
  assert.ok(css.includes('.pop .popNote'));
  assert.ok(html.includes('긴 회의 제목이 두 줄로 자연스럽게 내려갑니다'));
  assert.ok(html.includes('은행 들르기') && html.includes('>길이 미정'));
});

test('B. [직접…] custom duration stepper + text input, recent-use chip order, 8px hover resize handle, Flow/repeat non-resizable, goal display unchanged', () => {
  const normalTask = mkTask('t-norm', '설계 리뷰', { do_time: '09:00', own_values: { duration: '1시간 30분' } });
  const goalTask = mkTask('t-goal', '독서', { do_time: '20:00', own_values: { goal: { target: 40, unit: '분' } } });
  const flowTask = mkTask('f-step', 'Flow 단계', { do_time: '11:00', origin: { import_id: 'imp-1', step_id: 's1', offset: 0 } });
  const repeats = [mkRepeat('r1', '운동', '19:00')];
  const tasks = [normalTask, goalTask, flowTask];
  const store = makeStore(tasks, repeats);

  // 1. Popover with [직접…] open shows stepper ("1시간 30분"), text input, and recent-use ordered chips
  const customHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store,
    tasks,
    repeats,
    occurrences: [],
    paused: new Set<string>(),
    today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    initialPopoverTaskId: 't-norm',
    initialPopoverCustomOpen: true,
    initialRecentDurations: ['45분', '45분', '45분', '1시간 30분', '1시간 30분', '15분'],
    nowMinutes: 600,
  }));

  // Chips follow recent-use order: 45분, 1시간 30분, 15분, followed by [직접…]
  const c1 = customHtml.indexOf('data-v4-duration-chip="45분"');
  const c2 = customHtml.indexOf('data-v4-duration-chip="1시간 30분"');
  const c3 = customHtml.indexOf('data-v4-duration-chip="15분"');
  const customBtn = customHtml.indexOf('data-v4-duration-custom-toggle=""');
  assert.ok(c1 >= 0 && c2 > c1 && c3 > c2 && customBtn > c3, 'recent-use chips ordered before [직접…]');
  assert.ok(customHtml.includes('>직접…</button>'));
  assert.ok(customHtml.includes('data-v4-duration-custom=""'));
  assert.ok(customHtml.includes('data-v4-duration-step="-1"'));
  assert.ok(customHtml.includes('data-v4-duration-step="1"'));
  assert.ok(customHtml.includes('data-v4-duration-stepper-value="">1시간 30분</span>'));
  assert.ok(customHtml.includes('data-v4-duration-input=""'));
  assert.ok(customHtml.includes('data-v4-duration-apply=""'));

  // 2. Resize handles appear on regular tasks and open repeat occurrences (11/30); NEVER on time-goal tasks or imported Flow steps
  assert.ok(customHtml.includes('data-v4-resize-handle="t-norm"'));
  assert.ok(!customHtml.includes('data-v4-resize-handle="t-goal"'), 'time-goal task has no resize handle');
  assert.ok(!customHtml.includes('data-v4-resize-handle="f-step"'), 'imported Flow step is non-resizable');
  assert.ok(customHtml.includes('data-v4-resize-handle="rep|r1|' + TODAY + '"'), 'repeat occurrence resizes (this occurrence only, 11/30)');

  // 3. Time-goal task popover keeps goal display without chips or [직접…]
  const goalPopHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store,
    tasks,
    repeats,
    occurrences: [],
    paused: new Set<string>(),
    today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    initialPopoverTaskId: 't-goal',
    nowMinutes: 600,
  }));
  assert.ok(goalPopHtml.includes('data-v4-duration-goal=""'));
  assert.ok(goalPopHtml.includes('목표 40분'));
  assert.ok(!goalPopHtml.includes('data-v4-duration-chip='));
  assert.ok(!goalPopHtml.includes('data-v4-duration-custom-toggle'));

  // 4. CSS & source verify 8px hover-only resize handle and non-collision with move drag
  const css = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8');
  const handleIdx = css.indexOf('.resizeHandle {');
  assert.ok(handleIdx >= 0, 'resizeHandle CSS rule exists');
  const handleRule = css.slice(handleIdx, css.indexOf('}', handleIdx) + 1);
  assert.match(handleRule, /height:\s*8px/);
  assert.match(handleRule, /opacity:\s*0/);
  assert.ok(css.includes('.block:hover .resizeHandle'), 'resize handle becomes visible on hover');

  const src = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(src.includes("if (classifyBlockPointerTarget(e.target) === 'resize') return;"), 'block pointerdown skips move when starting on handle');
  assert.ok(src.includes('if (store.readOnly || isFlow) { openOnTap(); return; }'), 'imported Flow block stays non-draggable');
});

test('r2-6. recent chips and default three chips ending past 24:00 are disabled at late start times', () => {
  const late23 = mkTask('t-23', '밤 회의', { do_time: '23:00', own_values: { duration: '1시간' } });
  const late2330 = mkTask('t-2330', '마감 점검', { do_time: '23:30' });
  const tasks = [late23, late2330];
  const store = makeStore(tasks);

  const chipTag = (html: string, chip: string) => {
    const marker = 'data-v4-duration-chip="' + chip + '"';
    const idx = html.indexOf(marker);
    assert.ok(idx >= 0, 'missing chip ' + chip);
    const start = html.lastIndexOf('<button', idx);
    const end = html.indexOf('>', idx);
    return html.slice(start, end + 1);
  };

  // 23:00 with recent chips [1시간 30분, 45분, 30분]: 1시간 30분 disabled (> 24:00), 45분 & 30분 enabled
  const recent23Html = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    initialPopoverTaskId: 't-23',
    initialRecentDurations: ['1시간 30분', '1시간 30분', '45분', '45분', '30분'],
    nowMinutes: 600,
  }));
  assert.ok(chipTag(recent23Html, '1시간 30분').includes('disabled=""'), 'recent 1시간 30분 disabled at 23:00');
  assert.ok(!chipTag(recent23Html, '45분').includes('disabled='), 'recent 45분 enabled at 23:00');
  assert.ok(!chipTag(recent23Html, '30분').includes('disabled='), 'recent 30분 enabled at 23:00');

  // 23:00 with default three chips [30분, 1시간, 2시간]: 2시간 disabled, 30분 & 1시간 enabled
  const default23Html = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    initialPopoverTaskId: 't-23',
    initialRecentDurations: [],
    nowMinutes: 600,
  }));
  assert.ok(!chipTag(default23Html, '30분').includes('disabled='), 'default 30분 enabled at 23:00');
  assert.ok(!chipTag(default23Html, '1시간').includes('disabled='), 'default 1시간 enabled at 23:00');
  assert.ok(chipTag(default23Html, '2시간').includes('disabled=""'), 'default 2시간 disabled at 23:00');

  // 23:30 with default three chips [30분, 1시간, 2시간]: 1시간 & 2시간 disabled, 30분 enabled
  const default2330Html = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    initialPopoverTaskId: 't-2330',
    initialRecentDurations: [],
    nowMinutes: 600,
  }));
  assert.ok(!chipTag(default2330Html, '30분').includes('disabled='), 'default 30분 enabled at 23:30');
  assert.ok(chipTag(default2330Html, '1시간').includes('disabled=""'), 'default 1시간 disabled at 23:30');
  assert.ok(chipTag(default2330Html, '2시간').includes('disabled=""'), 'default 2시간 disabled at 23:30');
});

test('r2 P2: grid 끝냄 취소 on a prior-day normal goal block writes to the block date, not today', async () => {
  const PRIOR_DAY = '2026-11-24';
  const APP_TODAY = '2026-11-25';
  const owner = 'pc-grid-prior-day-uncheck';
  const clock = Date.parse(APP_TODAY + 'T12:00:00Z');
  const server = new TuMemoryBackend([owner], () => clock);
  const mem = new Map<string, string>();
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    },
    transport: async reqArg => server.handle(owner, reqArg),
    wait: async () => {},
  });

  try {
    const taskId = newTaskId();
    await store.commitOps([
      {
        kind: 'task.put',
        id: taskId,
        opId: newOpId(),
        at: clock - 86_400_000,
        row: { title: '이전 날 목표 할 일', do_unit: 'day', do_date: PRIOR_DAY, do_time: '10:00', folder_id: null, parent_id: null, sort_key: 'A' },
      },
      {
        kind: 'task.set',
        group: 'extra',
        id: taskId,
        opId: newOpId(),
        at: clock - 86_400_000 + 1,
        base: 0,
        value: { own_values: { goal: { target: 100, unit: '%' } } },
      },
    ]);
    await store.flush();
    const created = store.getTask(taskId)!;
    await store.commitOps([{
      kind: 'record.put',
      id: taskId,
      opId: newOpId(),
      at: clock - 86_400_000 + 2,
      base: created.seq,
      day: PRIOR_DAY,
      percent: 40,
      amount: 40,
      end: 'partial',
    }]);
    await store.flush();

    const priorDoneTask = store.getTask(taskId)!;
    assert.equal(priorDoneTask.status, 'done');
    assert.equal(priorDoneTask.do_date, PRIOR_DAY);

    // Invoke PcTimePanel once with hook stubs to capture the exact 끝냄 취소 button handler for the prior-day block
    const internals = (React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
    }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevH = internals?.H;
    const dispatcher = {
      useId: () => 'test-id',
      useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
      useReducer: (_r: unknown, init: unknown) => [init, () => {}],
      useMemo: (fn: () => unknown) => fn(),
      useCallback: (fn: unknown) => fn,
      useRef: (init: unknown) => ({ current: init }),
      useEffect: () => {},
      useLayoutEffect: () => {},
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
    };
    let tree: React.ReactNode;
    if (internals) internals.H = dispatcher;
    try {
      tree = PcTimePanel({
        store,
        tasks: store.getTasks(),
        repeats: [],
        occurrences: [],
        paused: new Set<string>(),
        today: APP_TODAY,
        monthCalendar: React.createElement('div', null, '월 달력'),
        initialPref: { view: '3day', folded: false },
        initialDonePopoverKey: taskId,
        nowMinutes: 600,
      });
    } finally {
      if (internals) internals.H = prevH;
    }

    const findButtons = (node: React.ReactNode, out: React.ReactElement<Record<string, unknown>>[] = []): React.ReactElement<Record<string, unknown>>[] => {
      if (!node || typeof node !== 'object') return out;
      if (Array.isArray(node)) {
        for (const c of node) findButtons(c, out);
        return out;
      }
      const el = node as React.ReactElement<Record<string, unknown>>;
      if (el.type === 'button' && el.props['data-v4-done-uncheck'] === '') out.push(el);
      if (el.props && 'children' in el.props) findButtons(el.props.children as React.ReactNode, out);
      return out;
    };
    const uncheckBtn = findButtons(tree)[0];
    assert.ok(uncheckBtn, 'prior-day done popover exposes 끝냄 취소 button');

    await (uncheckBtn.props.onClick as () => Promise<void>)();
    await store.flush();

    const backup = server.inspectBackup(owner);
    const afterTask = backup.rows.tasks.find(t => t.id === taskId)!;
    const afterRecs: TuDayRecord[] = backup.rows.dayRecords.filter(r => r.task_id === taskId && !r.deleted_at);
    assert.equal(afterTask.status, 'open', 'prior-day task reopened');
    assert.deepEqual(afterRecs.map(r => r.day), [PRIOR_DAY], 'uncheck writes ONLY to the prior block date, never creating a record on app today');
    assert.equal(afterRecs[0].percent, 40);
    assert.equal(afterRecs[0].done_kind, null);
  } finally {
    store.close();
  }
});

// 시간표 블록 정리 (11/30): blocks name their folder, carry a check circle, and open 끝냄 · 시간 해제 · 원래 줄로 가기.
function statefulPanel(props: Parameters<typeof PcTimePanel>[0]) {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  return () => {
    let si = 0;
    let ri = 0;
    const prev = internals?.H;
    if (internals) {
      internals.H = {
        useState: (init: unknown) => {
          const i = si++;
          if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
          return [states[i], (v: unknown) => { states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[i]) : v; }];
        },
        useMemo: (fn: () => unknown) => fn(),
        useCallback: (fn: unknown) => fn,
        useRef: (init: unknown) => {
          const i = ri++;
          if (!(i in refs)) refs[i] = { current: init };
          return refs[i];
        },
        useEffect: () => {},
        useLayoutEffect: () => {},
        useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
        useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
      };
    }
    try {
      return PcTimePanel(props);
    } finally {
      if (internals) internals.H = prev;
    }
  };
}

function findEls(
  node: React.ReactNode,
  pred: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findEls(child, pred, out);
    return out;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) findEls(el.props.children as React.ReactNode, pred, out);
  return out;
}

const FOLDERS = [
  { id: 'f-work', title: '벤처 투자', deleted_at: null },
  { id: 'f-gone', title: '지운 폴더', deleted_at: '2026-11-20T00:00:00Z' },
];

test('v5 r2 + T3 blocks: folder bar · title · folder (>=45m) · time · hover title; done = ✓ and struck', () => {
  const tasks = [
    mkTask('t-short', '추가 작업 확인하기', { do_time: '09:00', folder_id: 'f-work', own_values: { duration: '30분' } }),
    mkTask('t-tall', '투자 메모 정리', { do_time: '13:00', folder_id: 'f-work', own_values: { duration: '1시간' } }),
    mkTask('t-none', '점심 약속', { do_time: '12:00', own_values: { duration: '30분' } }),
    mkTask('t-gone', '옛 폴더 일', { do_time: '15:00', folder_id: 'f-gone', own_values: { duration: '30분' } }),
  ];
  const store = { ...makeStore(tasks), getFolders: () => FOLDERS } as unknown as TuStore;
  const props = {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 600,
  };
  const day = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialPref: { view: 'day', folded: false } }));
  const blockOf = (html: string, id: string) => {
    const at = html.indexOf('data-v4-time-block="' + id + '"');
    return html.slice(at, html.indexOf('</button>', at));
  };
  // r2: >=60m block shows folder + time; <45m block shows folder bar only; PC uses custom tooltip instead of native title.
  assert.ok(!blockOf(day, 't-short').includes('data-v4-block-folder'), '<45m block has no folder name line');
  assert.ok(blockOf(day, 't-tall').includes('<span data-v4-block-folder="">벤처 투자</span>'), '>=60m block shows small folder name below title');
  assert.ok(!day.includes('폴더 없음'), '폴더 없음 is never written on blocks');
  assert.ok(!blockOf(day, 't-short').includes('title='), 'PC block does not use native browser title');
  const tipHtml = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialPref: { view: 'day', folded: false }, initialHoverTipKey: 't-short' }));
  assert.ok(tipHtml.includes('role="tooltip"') && tipHtml.includes('data-v4-block-tooltip="t-short"') && tipHtml.includes('벤처 투자'), 'PC custom tooltip shows full folder info');
  // The axis supplies the start time. A tall card keeps its folder.
  assert.match(blockOf(day, 't-short'), /><span data-v4-fit=""><span><span>추가 작업 확인하기<\/span><\/span><\/span>/);
  assert.match(blockOf(day, 't-tall'), /<span[^>]*><span>투자 메모 정리<\/span><\/span><span data-v4-fit=""><span data-v4-block-folder="">벤처 투자<\/span><\/span>/);
  assert.ok(/style="[^"]*--fc:var\(--fc-slate, #5f6470\)"[^>]*data-v4-time-block="t-gone"/.test(day), 'a deleted folder: the grey bar');
  assert.ok(!/style="[^"]*--fc:var\(--fc-slate[^"]*"[^>]*data-v4-time-block="t-short"/.test(day), 'a folder: its colour');
  const done = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, tasks: [...tasks, mkTask('t-done', '끝낸 회의', { do_time: '16:00', status: 'done', own_values: { duration: '1시간' } })],
    initialPref: { view: 'day', folded: false } }));
  assert.match(blockOf(done, 't-done'), /data-v4-done-block="true"[^>]*><span data-v4-block-done="" aria-hidden="true">✓<\/span>/);
  assert.ok(!done.includes('data-v4-block-check="t-done"'), 'a done block has no circle');
  const css = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8');
  assert.ok(css.includes('padding: 2px 6px 2px 7px;'), '3px bar + 7px: the title 10px in');
  assert.ok(css.includes('.blockDone .blockTitleText {\n  text-decoration: line-through;') || css.includes('.blockDone .blockTitleText {\r\n  text-decoration: line-through;'));
  assert.ok(/\.nowl \{[^}]*height:\s*1\.5px;[^}]*background:\s*color-mix\(in srgb, var\(--tg-now\) 55%, transparent\);[^}]*pointer-events:\s*none;[^}]*z-index:\s*3;/.test(css), 'r2: the now line sits above blocks (z-index 3), 1.5px translucent over text');
});

test('v5 r2: a circle at the block’s right on mouse hover finishes it (일 · 3일), none in 주; block menu has 끝냄 · 시간 해제 · 원래 줄로 가기 and no 지우기', async () => {
  const tasks = [mkTask('t1', '주간 회의', { do_time: '09:00', own_values: { duration: '1시간' } })];
  const repeats = [{ ...mkRepeat('r1', '운동', '19:00'), folder_id: 'f-work' }];
  const committed: unknown[] = [];
  const shown: string[] = [];
  const store = {
    ...makeStore(tasks, repeats),
    getFolders: () => FOLDERS,
    commitOps: async (ops: unknown[]) => { committed.push(...ops); },
  } as unknown as TuStore;
  const props = {
    store, tasks, repeats, occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 600, onShowDay: (d: string) => { shown.push(d); },
  };
  const day = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialPref: { view: 'day', folded: false } }));
  assert.match(day, /data-v4-block-check="t1" aria-label="주간 회의 끝냄" title="끝내기"/);
  assert.match(day, /data-v4-block-check="rep\|r1\|2026-11-25" aria-label="운동 끝냄"/);
  const css = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8');
  assert.ok(/\.blockCheck \{[^}]*opacity: 0;/.test(css) && css.includes('.block:hover + .blockCheck,') && css.includes('.blockCheck:focus-visible {'),
    'hidden until the mouse is on the block (or the circle has keyboard focus)');
  const checks = findEls(statefulPanel({ ...props, initialPref: { view: 'day', folded: false } })(), el => el.type === 'button' && el.props['data-v4-block-check'] === 't1');
  (checks[0].props.onClick as () => void)();
  await new Promise(r => setTimeout(r, 0));
  assert.equal((committed.at(-1) as { kind: string; value?: { status?: string } }).value?.status, 'done', 'one click finishes');
  const week = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialPref: { view: 'week', folded: false } }));
  assert.ok(!week.includes('data-v4-block-check='), 'the narrow 주 view keeps 끝냄 in the menu only');

  // Task block menu
  const pop = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialPref: { view: 'day', folded: false }, initialPopoverTaskId: 't1' }));
  const acts = [...pop.matchAll(/data-v4-block-act="([^"]+)"[^>]*>([^<]+)</g)].map(m => [m[1], m[2]]);
  assert.deepEqual(acts, [['done', '끝냄'], ['unplace', '시간 해제'], ['line', '원래 줄로 가기']]);
  assert.ok(!pop.includes('지우기'), 'no delete on the time grid');
  assert.ok(pop.includes('data-v4-duration-chip='), '걸리는 시간 chips stay under the actions');
  const opened: { key: string; day: string }[] = [];
  const withWhen = statefulPanel({ ...props, initialPref: { view: 'day', folded: false }, initialPopoverTaskId: 't1',
    onBlockWhen: target => opened.push(target) });
  const picker = findEls(withWhen(), el => el.props['data-v4-block-act'] === 'retime');
  assert.equal(picker.length, 1);
  (picker[0].props.onClick as () => void)();
  assert.deepEqual(opened, [{ key: 't1', day: TODAY }]);
  assert.equal(findEls(withWhen(), el => el.props['data-v4-duration-pop'] === 't1').length, 0);

  // Repeat block menu (this occurrence): same three actions with the drag tip under them
  const repPop = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialPref: { view: 'day', folded: false }, initialRepeatTipKey: 'rep|r1|2026-11-25' }));
  assert.ok(repPop.includes('data-v4-repeat-pop="rep|r1|2026-11-25"'));
  assert.ok(repPop.includes('운동</b> ↻ · 19:00'));
  assert.ok(repPop.includes('벤처 투자'));
  assert.deepEqual([...repPop.matchAll(/data-v4-block-act="([^"]+)"/g)].map(m => m[1]), ['done', 'unplace', 'line']);
  assert.match(repPop, /data-v4-repeat-tip="">↻ 끌면 이번 회차 시간만 바뀌어요/);

  // Taps: 시간 해제 clears only the time (task.move, base kept); 끝냄 marks done; 원래 줄로 가기 shows the day in the list.
  const render = statefulPanel({ ...props, initialPref: { view: 'day', folded: false }, initialPopoverTaskId: 't1' });
  let tree = render();
  const act = (name: string) => findEls(tree, el => el.type === 'button' && el.props['data-v4-block-act'] === name)[0];
  (act('unplace').props.onClick as () => void)();
  await new Promise(r => setTimeout(r, 0));
  const cleared = committed.at(-1) as { kind: string; value?: { do_time?: unknown } } | undefined;
  assert.ok(cleared && JSON.stringify(cleared).includes('"do_time":null'), '시간 해제 sends the line without a time');
  tree = render();
  assert.equal(findEls(tree, el => el.props?.['data-v4-duration-pop'] !== undefined && el.props?.['data-v4-duration-pop'] !== null).length, 0, 'menu closes');

  const render2 = statefulPanel({ ...props, initialPref: { view: 'day', folded: false }, initialPopoverTaskId: 't1' });
  tree = render2();
  (act('done').props.onClick as () => Promise<void>)();
  await new Promise(r => setTimeout(r, 0));
  const done = committed.at(-1) as { kind: string; group?: string; value?: { status?: string } };
  assert.equal(done.kind, 'task.set');
  assert.equal(done.value?.status, 'done');

  const render3 = statefulPanel({ ...props, initialPref: { view: 'day', folded: false }, initialPopoverTaskId: 't1' });
  tree = render3();
  (act('line').props.onClick as () => void)();
  assert.deepEqual(shown, ['2026-11-25']);
});

test('시간표 블록 정리: 끝냄 from a block sends what the list sends (check → task.set done, 진행률 → record.put full, repeat → occ.put)', () => {
  const { taskFinishOps, occurrenceFinishOps } = req('./record/record-model') as typeof import('./record/record-model');
  const check = taskFinishOps(mkTask('c1', '장보기', { do_time: '09:00', seq: 3 }), [], TODAY);
  assert.equal(check.check, true);
  assert.equal(check.ops[0].kind, 'task.set');
  assert.equal((check.ops[0] as { base?: number }).base, 3);
  const pct = taskFinishOps(mkTask('p1', '보고서', { do_time: '09:00', own_values: { goal: { target: 100, unit: '%' } }, percent: 40, seq: 2 }), [], TODAY);
  assert.equal(pct.check, false);
  assert.equal(pct.ops.at(-1)!.kind, 'record.put');
  assert.equal((pct.ops.at(-1) as { end?: string }).end, 'full');
  const occ = occurrenceFinishOps(mkRepeat('r9', '물 마시기', '08:00'), undefined, TODAY, TODAY);
  assert.equal(occ.ops[0].kind, 'occ.put');
  assert.ok(JSON.stringify(occ.ops[0]).includes('"done"'));
});

test('반복 시간 목표 블록: 길이 손잡이가 없으니 안내에서 "아래 끝을 끌면 길이"를 뺀다', () => {
  const { REPEAT_DRAG_TIP, REPEAT_DRAG_TIP_NO_RESIZE } = req('../../../../lib/flow/task-unit/compute/time-grid') as typeof import('../../../../lib/flow/task-unit/compute/time-grid');
  assert.ok(REPEAT_DRAG_TIP.startsWith(REPEAT_DRAG_TIP_NO_RESIZE) && !REPEAT_DRAG_TIP_NO_RESIZE.includes('길이'));
  const goalRep = { ...mkRepeat('rg', '독서', '20:00'), goal: { target: 40, unit: '분' } };
  const plainRep = mkRepeat('rp', '운동', '19:00');
  const store = makeStore([], [goalRep, plainRep]);
  const props = {
    store, tasks: [], repeats: [goalRep, plainRep], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 600, initialPref: { view: 'day' as const, folded: false },
  };
  const goalHtml = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialRepeatTipKey: 'rep|rg|2026-11-25' }));
  assert.ok(!goalHtml.includes('data-v4-resize-handle="rep|rg|2026-11-25"'), 'a time-goal repeat has no length handle');
  assert.ok(goalHtml.includes('data-v4-repeat-tip="">' + REPEAT_DRAG_TIP_NO_RESIZE + '<'));
  const plainHtml = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialRepeatTipKey: 'rep|rp|2026-11-25' }));
  assert.ok(plainHtml.includes('data-v4-resize-handle="rep|rp|2026-11-25"'));
  assert.ok(plainHtml.includes('data-v4-repeat-tip="">' + REPEAT_DRAG_TIP + '<'));
});

test('keyboard audit P2: time grid — Enter on an all-day chip goes to its line, ↑↓ walk the blocks, a keyboard-opened menu takes focus and Esc returns it; the record sheet keeps Tab inside', () => {
  const tasks = [mkTask('a1', '장보기', { do_time: null })];
  const shown: string[] = [];
  const store = makeStore(tasks);
  const render = statefulPanel({
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 600, initialPref: { view: 'day', folded: false },
    onShowDay: (d: string) => { shown.push(d); },
  });
  const tree = render();
  const chip = findEls(tree, el => el.type === 'button' && el.props['data-v4-allday-chip'] === 'a1')[0];
  let prevented = false;
  (chip.props.onKeyDown as (e: unknown) => void)({ key: 'Enter', keyCode: 13, isComposing: false, nativeEvent: { isComposing: false }, preventDefault: () => { prevented = true; } });
  assert.ok(prevented);
  assert.deepEqual(shown, [TODAY], 'Enter on an all-day chip shows its day in the list (원래 줄로 가기)');

  const src = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(src.includes('keyOpenRef.current = true;') && src.includes("[data-v4-duration-pop] button:not(:disabled), [data-v4-repeat-pop] button:not(:disabled)"),
    'a menu opened from the keyboard focuses its first action');
  assert.ok(src.includes("document.activeElement.closest<HTMLElement>('[data-v4-duration-pop], [data-v4-repeat-pop], [data-v4-done-pop]')"), 'Esc gives focus back to the block');
  assert.ok((src.match(/else blockArrow\(e\);/g) ?? []).length === 2, '↑↓ move between task and repeat blocks');

  const recSrc = fs.readFileSync(path.join(__dirname, 'record', 'RecordShell.tsx'), 'utf8'); // 다음 묶음 C: the Overlay moved here
  // 부품 규칙 시트 (12/3): the shell's bundle (sheet-focus holdSheet, tested there) wraps Tab and gives focus back.
  assert.ok(recSrc.includes('useSheetClose(close, panelRef, { escape: false });'), 'the record sheet is held by the shell bundle');
  const { focusablesIn } = req('./sheet-focus') as typeof import('./sheet-focus');
  const mk = (disabled: boolean, tabIndex = 0) => ({ disabled, tabIndex, getClientRects: () => [1] });
  const items = [mk(false), mk(true), mk(false, -1), mk(false)];
  const root = { querySelectorAll: () => items } as unknown as Element;
  assert.equal(focusablesIn(root).length, 2, 'disabled and tabIndex -1 controls are skipped');
});

test('future repeat block: the menu offers 반복 자세히 (no line in the today list to go to); today keeps 원래 줄로 가기 (Codex r2 11/30)', () => {
  const repeats = [mkRepeat('r1', '운동', '14:00')];
  const store = makeStore([], repeats);
  const shown: string[] = [];
  const props = {
    store, tasks: [], repeats, occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 600, initialPref: { view: '3day' as const, folded: false },
    onShowDay: (d: string) => { shown.push(d); },
  };
  const acts = (key: string) => {
    const html = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialRepeatTipKey: key }));
    return [...html.matchAll(/data-v4-block-act="([^"]+)"[^>]*>([^<]+)</g)].map(m => [m[1], m[2]]);
  };
  assert.deepEqual(acts('rep|r1|2026-11-25'), [['done', '끝냄'], ['unplace', '시간 해제'], ['line', '원래 줄로 가기']]);
  assert.deepEqual(acts('rep|r1|2026-11-26'), [['done', '끝냄'], ['unplace', '시간 해제'], ['detail', '반복 자세히']]);

  // Tapping it opens this occurrence's 반복 자세히 (the done menu's path), not the list.
  const opened: unknown[] = [];
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevCE = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  (globalThis as { CustomEvent?: unknown }).CustomEvent = class { constructor(public type: string, public init?: { detail?: unknown }) {} };
  (globalThis as { window?: unknown }).window = { dispatchEvent: (e: { type: string; init?: { detail?: unknown } }) => { opened.push([e.type, e.init?.detail]); } };
  try {
    const render = statefulPanel({ ...props, initialRepeatTipKey: 'rep|r1|2026-11-26' });
    const tree = render();
    const btn = findEls(tree, el => el.type === 'button' && el.props['data-v4-block-act'] === 'detail')[0];
    (btn.props.onClick as () => void)();
  } finally {
    (globalThis as { window?: unknown }).window = prevWin;
    (globalThis as { CustomEvent?: unknown }).CustomEvent = prevCE;
  }
  assert.deepEqual(opened, [['flowme:v4-open-repeat-detail', { repeatId: 'r1', day: '2026-11-26' }]]);
  assert.deepEqual(shown, [], 'the list is not moved');
});

// ---- 시간표 v5 (today-v5 item 5, 12/1) ----
const v5Props = (tasks: TuTask[], committed: unknown[] = [], over: Partial<Parameters<typeof PcTimePanel>[0]> = {}) => ({
  store: { ...makeStore(tasks), commitOps: async (ops: unknown[]) => { committed.push(...ops); } } as unknown as TuStore,
  tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
  monthCalendar: React.createElement('div', null), nowMinutes: 600, initialPref: { view: 'day' as const, folded: false }, ...over,
});
const ONGOING_EXT = { ongoing: { mode: 'active', started_on: '2026-11-20', active_since: '2026-11-20' } };

test('a resize tap opens the menu without clicking through to 끝냄 or 이 칸 시간 해제', () => {
  const tasks = [mkTask('t', '공지 초안', { do_time: '13:30', own_values: { duration: '1시간' } })];
  const repeats = [mkRepeat('r', '아침 독서', '13:30')];
  const props = v5Props(tasks, [], { repeats });
  props.store.getTimeBlocks = () => [{
    id: 'b', target_type: 'task', target_id: 't', day: TODAY, start_min: 600, minutes: 60,
    at_ms: 1, device_id: 'device-1', seq: 1, created_at: '', updated_at: '', deleted_at: null,
  }];
  const original = globalThis.window;
  try {
    for (const key of ['t', 'blk|b', 'rep|r|' + TODAY]) {
      for (const pointerType of ['touch', 'mouse']) {
        // Chromium retargets click to a newly mounted command. WebKit can omit click entirely.
        for (const hasClick of [true, false]) {
          const events = new EventTarget();
          Object.assign(globalThis, { window: events });
          const render = statefulPanel(props);
          const handle = findEls(render(), el => el.props['data-v4-resize-handle'] === key)[0];
          const point = { pointerId: 2, pointerType, clientY: 605, button: 0 };
          (handle.props.onPointerDown as (e: unknown) => void)({ ...point, preventDefault() {}, stopPropagation() {} });
          events.dispatchEvent(Object.assign(new Event('pointerup'), point));
          const command = key === 'blk|b' ? 'unplace' : 'done';
          assert.ok(findEls(render(), el => el.props['data-v4-block-act'] === command).length, key);
          const click = (detail: number) => events.dispatchEvent(Object.assign(new Event('click', { cancelable: true }), point, { detail }));
          assert.equal(click(0), true, 'keyboard activation');
          if (hasClick) assert.equal(click(1), false, key + ': the opening tap must not activate ' + command);
          events.dispatchEvent(Object.assign(new Event('pointerdown'), point));
          assert.equal(click(1), true, 'the next deliberate tap works immediately, even with a reused pointer id');
        }
      }
    }
  } finally {
    if (original === undefined) Reflect.deleteProperty(globalThis, 'window');
    else globalThis.window = original;
  }
});

test('doing subtask: its title takes the user back to the list without adding an eighth command', () => {
  const tasks = [
    mkTask('p', '발표 준비', { ext: ONGOING_EXT } as Partial<TuTask>),
    mkTask('c', '자료 검토', { parent_id: 'p', do_time: '13:30' }),
  ];
  const shown: string[] = [];
  const render = statefulPanel(v5Props(tasks, [], {
    initialPopoverTaskId: 'c', onOpenTaskDetail() {}, onBlockWhen() {}, onShowDay: day => shown.push(day),
  }));
  const menu = findEls(render(), el => el.props['data-v4-duration-pop'] === 'c')[0];
  const commands = findEls(menu, el => !!el.props['data-v4-block-act'] || 'data-v4-block-extra' in el.props || el.type === 'summary');
  assert.deepEqual(commands.map(el => el.props['data-v4-block-act'] ?? el.type),
    ['record', 'done', 'unplace', 'detail', 'retime', 'button', 'summary']);
  const title = findEls(menu, el => el.props['data-v4-pop-line'] === 'c')[0];
  assert.ok(title);
  assert.match(renderToStaticMarkup(title), /자료 검토.*원래 줄로 가기/);
  (title.props.onClick as () => void)();
  assert.deepEqual(shown, [TODAY]);
  assert.equal(findEls(render(), el => el.props['data-v4-duration-pop'] === 'c').length, 0);
});

test('v5 PC empty slot: a click opens a one-line write there; Enter saves a task at that day and time, Esc cancels, Enter while composing only confirms', async () => {
  const committed: unknown[] = [];
  const render = statefulPanel(v5Props([], committed));
  const col = { getBoundingClientRect: () => ({ top: 100 }) };
  const open = () => {
    const c = findEls(render(), el => el.type === 'div' && el.props['data-v4-grid-day'] === TODAY)[0];
    (c.props.onPointerDown as (e: unknown) => void)({ button: 0, target: col, currentTarget: col });
    (c.props.onClick as (e: unknown) => void)({ target: col, currentTarget: col, clientY: 100 + 15.5 * 60 + 12 });
  };
  const box = () => findEls(render(), el => el.props?.['data-v4-inline-write'] !== undefined)[0];
  const input = () => findEls(render(), el => el.type === 'input' && el.props['data-v4-inline-input'] === '')[0];
  const key = (k: string, value: string, composing = false) => {
    let prevented = false;
    (input().props.onKeyDown as (e: unknown) => void)({ key: k, keyCode: composing ? 229 : 13, nativeEvent: { isComposing: composing },
      currentTarget: { value }, preventDefault: () => { prevented = true; }, stopPropagation: () => {} });
    return prevented;
  };
  assert.equal(input(), undefined);
  open();
  assert.equal(box().props['data-v4-inline-write'], '15:30', 'the half hour under the pointer');
  assert.equal(input().props.autoFocus, true);
  // Korean composition: Enter (isComposing / 229, or after compositionstart) neither saves nor cancels.
  assert.equal(key('Enter', '우체국 들르', true), false);
  (input().props.onCompositionStart as () => void)();
  assert.equal(key('Enter', '우체국 들르기'), false, 'a tracked composition holds Enter too');
  assert.equal(key('Escape', '우체국 들르기'), false, 'and Esc');
  (input().props.onCompositionEnd as () => void)();
  assert.equal(committed.length, 0);
  assert.ok(input(), 'still writing');
  // Enter saves: one task.put on that day at 15:30, 폴더 없음; the line closes.
  assert.equal(key('Enter', '우체국 들르기'), true);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(committed.length, 1);
  const put = committed[0] as { kind: string; row: { title: string; do_unit: string; do_date: string; do_time: string; folder_id: string | null } };
  assert.equal(put.kind, 'task.put');
  assert.deepEqual([put.row.title, put.row.do_unit, put.row.do_date, put.row.do_time, put.row.folder_id], ['우체국 들르기', 'day', TODAY, '15:30', null]);
  assert.equal(input(), undefined);
  // Esc cancels: nothing saved, and the blur of the closing field does not save either.
  open();
  const field = input();
  assert.equal(key('Escape', '안 쓸 일'), true);
  (field.props.onBlur as (e: unknown) => void)({ currentTarget: { value: '안 쓸 일' } });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(committed.length, 1);
  assert.equal(input(), undefined);
  // An empty Enter just closes; a blur with text keeps it (saved), so nothing typed is lost.
  open(); key('Enter', '   ');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(committed.length, 1);
  open(); (input().props.onBlur as (e: unknown) => void)({ currentTarget: { value: '잊지 말 일' } });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(committed.length, 2);
  // A press while a block menu is open only closes it (no write opens).
  const busy = statefulPanel(v5Props([mkTask('t1', '회의', { do_time: '09:00' })], [], { initialPopoverTaskId: 't1' }));
  const c2 = findEls(busy(), el => el.type === 'div' && el.props['data-v4-grid-day'] === TODAY)[0];
  (c2.props.onPointerDown as (e: unknown) => void)({ button: 0, target: col, currentTarget: col });
  (c2.props.onClick as (e: unknown) => void)({ target: col, currentTarget: col, clientY: 400 });
  assert.equal(findEls(busy(), el => el.props?.['data-v4-inline-write'] !== undefined).length, 0);
  const css = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8');
  assert.ok(css.includes('.inl {') && css.includes('.inlIn {'));
});

test('v5 PC all-day: at most 2 rows a day, then +N that opens all (접기 folds back); a task in a time slot is not repeated there', () => {
  const tasks = [
    mkTask('a1', '장보기 3차'), mkTask('a2', '택배 보내기'), mkTask('a3', '냉장고 정리'), mkTask('a4', '책상 정리'), mkTask('a5', '읽을 책 고르기'),
    mkTask('t1', '시간 칸 일', { do_time: '10:00' }),
    mkTask('b1', '내일 일', { do_date: '2026-11-26' }), mkTask('b2', '내일 일 2', { do_date: '2026-11-26' }),
  ];
  const render = statefulPanel(v5Props(tasks, [], { initialPref: { view: '3day', folded: false } }));
  const cell = (d: string) => findEls(render(), el => el.type === 'div' && el.props['data-v4-allday'] === d)[0];
  const chips = (d: string) => findEls(cell(d), el => el.type === 'button' && el.props['data-v4-allday-chip'] !== undefined).map(el => el.props['data-v4-allday-chip']);
  const more = (d: string) => findEls(cell(d), el => el.type === 'button' && el.props['data-v4-allday-more'] === d)[0];
  assert.deepEqual(chips(TODAY), ['a1', 'a2']);
  assert.deepEqual(more(TODAY).props.children, ['+', 3]);
  assert.deepEqual(chips('2026-11-26'), ['b1', 'b2'], 'two fit: no +N');
  assert.equal(more('2026-11-26'), undefined);
  assert.ok(!chips(TODAY).includes('t1'), 'placed in a time slot: not in the all-day row');
  (more(TODAY).props.onClick as () => void)();
  assert.deepEqual(chips(TODAY), ['a1', 'a2', 'a3', 'a4', 'a5']);
  const fold = findEls(render(), el => el.type === 'button' && el.props['data-v4-allday-fold'] === '')[0];
  assert.ok(fold, '접기 under 종일');
  (fold.props.onClick as () => void)();
  assert.deepEqual(chips(TODAY), ['a1', 'a2']);
  const { allDayShown } = req('./timetable-v5') as typeof import('./timetable-v5');
  assert.deepEqual(allDayShown([1, 2, 3], false), { shown: [1, 2], more: 1 });
  assert.deepEqual(allDayShown([1, 2], false), { shown: [1, 2], more: 0 });
  assert.deepEqual(allDayShown([1, 2, 3], true), { shown: [1, 2, 3], more: 0 });
});

test('v5 PC: who is on the grid — a 50% task with a time is a block, without one an all-day chip; 하는 중 with no block today waits in today’s all-day', () => {
  const pct = { goal: { target: 100, unit: '%' } };
  const tasks = [
    mkTask('p-time', '보고서 50%', { do_time: '11:00', percent: 50, own_values: pct }),
    mkTask('p-none', '자료 정리 50%', { percent: 50, own_values: pct }),
    mkTask('o-time', '책 읽기', { do_time: '20:00', ext: ONGOING_EXT } as Partial<TuTask>),
    mkTask('o-today', '영어 듣기', { ext: ONGOING_EXT } as Partial<TuTask>),
    mkTask('o-none', '온라인 강의', { do_unit: 'none', do_date: null, ext: ONGOING_EXT } as Partial<TuTask>),
    mkTask('o-past', '운동 일지', { do_date: '2026-11-22', do_time: '07:00', ext: ONGOING_EXT } as Partial<TuTask>),
    mkTask('o-paused', '멈춘 일', { do_unit: 'none', do_date: null, ext: { ongoing: { mode: 'paused', started_on: '2026-11-20', active_since: '2026-11-20' } } } as Partial<TuTask>),
  ];
  const html = renderToStaticMarkup(React.createElement(PcTimePanel, v5Props(tasks)));
  assert.ok(html.includes('data-v4-time-block="p-time"') && html.includes('data-v4-time-block="o-time"'));
  const chips = [...html.matchAll(/data-v4-allday-chip="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(chips.slice(0, 2), ['p-none', 'o-today'], 'the day’s untimed tasks first');
  const open = renderToStaticMarkup(React.createElement(PcTimePanel, v5Props(tasks)));
  assert.ok(open.includes('data-v4-allday-more="2026-11-25"'), 'four chips: 2 + "+2"');
  const render = statefulPanel(v5Props(tasks));
  const more = findEls(render(), el => el.type === 'button' && el.props['data-v4-allday-more'] === TODAY)[0];
  (more.props.onClick as () => void)();
  const all = findEls(render(), el => el.type === 'button' && el.props['data-v4-allday-chip'] !== undefined).map(el => el.props['data-v4-allday-chip']);
  assert.deepEqual([...all].sort(), ['o-none', 'o-past', 'o-today', 'p-none'], 'no date / another day: today’s all-day; paused: not on the today screen');
  assert.ok(renderToStaticMarkup(React.createElement(React.Fragment, null, render())).includes('온라인 강의<span> · 하는 중</span>'));
  // The circle is not offered on a 하는 중 block; its menu records instead of ending it.
  assert.ok(!html.includes('data-v4-block-check="o-time"') && html.includes('data-v4-block-check="p-time"'));
  const pop = renderToStaticMarkup(React.createElement(PcTimePanel, v5Props(tasks, [], { initialPopoverTaskId: 'o-time' })));
  assert.deepEqual([...pop.matchAll(/data-v4-block-act="([^"]+)"[^>]*>([^<]+)</g)].map(m => m[1] + ':' + m[2]), ['record:기록하기', 'unplace:시간 해제', 'line:원래 줄로 가기']);
  // 12/4 피드백: with a detail opener the open block's menu also offers 자세히 (title·memo·place edits).
  const popDetail = renderToStaticMarkup(React.createElement(PcTimePanel, v5Props(tasks, [], { initialPopoverTaskId: 'o-time', onOpenTaskDetail: () => {} })));
  assert.deepEqual([...popDetail.matchAll(/data-v4-block-act="([^"]+)"[^>]*>([^<]+)</g)].map(m => m[1] + ':' + m[2]), ['record:기록하기', 'unplace:시간 해제', 'line:원래 줄로 가기', 'detail:자세히']);
  // Another day's grid: the dated 하는 중 has its block there.
  const past = renderToStaticMarkup(React.createElement(PcTimePanel, v5Props(tasks, [], { today: '2026-11-22' })));
  assert.ok(past.includes('data-v4-time-block="o-past"'));
});

test('v5 PC done block menu: 목록에서 보기 shows the day in the list (and opens today’s 끝낸 일 fold there)', () => {
  const tasks = [mkTask('d1', '끝낸 회의', { do_time: '09:00', status: 'done', own_values: { duration: '1시간' } })];
  const shown: string[] = [];
  const render = statefulPanel(v5Props(tasks, [], { initialDonePopoverKey: 'd1', onShowDay: (d: string) => { shown.push(d); }, onOpenTaskDetail: () => {} }));
  const btn = findEls(render(), el => el.type === 'button' && el.props['data-v4-done-line'] === '')[0];
  assert.ok(btn, '목록에서 보기 in the done menu');
  (btn.props.onClick as () => void)();
  assert.deepEqual(shown, [TODAY]);
  const src = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(src.includes("if (typeof document !== 'undefined') revealDoneRow(target, day === today, undefined, undefined, undefined, { store });"), 'the same fold-opening reveal as the phone');
});
test("today2 r1 P2: a 30-minute sub-task cell keeps '↳ 이사 준비' in its accessible name and its tooltip", () => {
  const parent = mkTask('move', '이사 준비', { do_unit: 'week', do_date: '2026-11-23' });
  const sub = mkTask('call', '관리실에 전화하기', { parent_id: 'move', do_time: '14:00', own_values: { duration: '30분' } });
  const tasks = [parent, sub];
  const props = { store: makeStore(tasks), tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 600, initialPref: { view: 'day' as const, folded: false } };
  const html = renderToStaticMarkup(React.createElement(PcTimePanel, props));
  const at = html.indexOf('data-v4-time-block="call"');
  assert.ok(at > 0, 'the sub-task is a cell on its own day');
  const open = html.lastIndexOf('<button', at), cell = html.slice(open, html.indexOf('</button>', at));
  assert.match(cell, /aria-label="관리실에 전화하기 · ↳ 이사 준비 14:00–14:30"/);
  const tip = renderToStaticMarkup(React.createElement(PcTimePanel, { ...props, initialHoverTipKey: 'call' }));
  const box = tip.slice(tip.indexOf('data-v4-block-tooltip="call"'));
  assert.ok(box.includes('14:00–14:30 · ↳ 이사 준비'), box.slice(0, 400));
});

test("12/5 next5 QA P3: the '여기로 옮기기 / 한 칸 더 놓기' choice opens at the dropped cell's column and row", () => {
  const W = 600, H = 24 * 60, POP = 276;
  const view = { viewTop: 480, viewHeight: 500, canvasHeight: H };
  const colBox = (i: number, n: number) => { const w = (W - 44) / n; return { l: 44 + i * w, r: 44 + (i + 1) * w }; };
  const at = (colIndex: number, colsCount: number, startMin = 11 * 60) =>
    dropChoicePosition({ colIndex, colsCount, canvasWidth: W, startMin, ...view });

  // 주: every column gets its own spot, and the box always covers the dropped column (QA: Fri was drawn left of Fri).
  const weekLefts = [0, 1, 2, 3, 4, 5, 6].map(i => at(i, 7).left);
  assert.deepEqual(weekLefts.slice(0, 4), [0, 1, 2, 3].map(i => Math.round(colBox(i, 7).l)), 'left edge on the column while it fits');
  for (const i of [0, 1, 2, 3, 4, 5, 6]) {
    const { l, r } = colBox(i, 7), left = weekLefts[i];
    assert.ok(left <= l + 1 && left + POP >= Math.min(r, W - 8) - 1, `week col ${i}: box ${left}..${left + POP} covers ${l}..${r}`);
    assert.ok(left >= 8 && left + POP <= W - 8, `week col ${i} stays inside the grid`);
  }
  assert.equal(weekLefts[4], Math.round(colBox(4, 7).r - POP), 'near the right side it flips: right edge on the column');
  assert.notEqual(weekLefts[4], 48, 'not the old fixed spot');
  // 3일 · 일
  assert.equal(at(1, 3).left, Math.round(colBox(1, 3).l));
  assert.equal(at(2, 3).left, W - 8 - POP);
  assert.equal(at(0, 1).left, 44);

  // Row: just under the dropped time, flipped above it near the bottom of the visible grid, inside it either way.
  assert.equal(at(4, 7, 11 * 60).top, 11 * 60 + 8);
  const low = at(4, 7, 15 * 60).top;
  assert.ok(low + 110 <= 15 * 60 && low >= 480 + 8, `flips up near the visible bottom (${low})`);
  const lastRow = dropChoicePosition({ colIndex: 6, colsCount: 7, canvasWidth: W, startMin: 23 * 60 + 30, viewTop: H - 500, viewHeight: 500, canvasHeight: H });
  assert.ok(lastRow.top + 110 <= H - 8 && lastRow.top < 23 * 60 + 30, 'the last row of the day flips up');

  // The panel places the choice from this (drawn columns, so a week turned mid-drag counts), not a fixed left: 48.
  const src = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(src.includes('const pos = dropChoicePosition({'), 'the drop computes the cell position');
  assert.ok(src.includes('style={{ top: dropChoice.top, left: dropChoice.left }}'), 'the choice box uses it');
});

test('next14c #7 (Gemini 3a): PC 시간표 최초 스크롤 위치는 08:00 눈금 글자 위쪽 여백을 확보한다', async () => {
  const { DEFAULT_HOUR_PX, DEFAULT_SCROLL_HOUR, INITIAL_SCROLL_TOP_MARGIN_PX, initialGridScrollTop, timeToPx } =
    await import('../../../../lib/flow/task-unit/compute/time-grid');
  const eightY = timeToPx(DEFAULT_SCROLL_HOUR * 60, DEFAULT_HOUR_PX);
  assert.equal(eightY, 480);
  const top = initialGridScrollTop(DEFAULT_HOUR_PX, DEFAULT_SCROLL_HOUR);
  assert.equal(top, eightY - INITIAL_SCROLL_TOP_MARGIN_PX);
  assert.ok(top <= eightY - 12, 'leaves >= 12px clearance above 08:00 line so top: -8px label is never clipped');
  assert.equal(initialGridScrollTop(DEFAULT_HOUR_PX, 0, 20), 0, 'clamps at 0');
  const src = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.match(src, /data-v4-hour-label=\{h\}/);
  assert.match(src, /el\.scrollTop = initialGridScrollTop\(DEFAULT_HOUR_PX, DEFAULT_SCROLL_HOUR,/);
  const html = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store: makeStore([]), tasks: [], repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 600,
  }));
  assert.ok(html.includes('data-v4-hour-label="8">08:00<'), 'renders data-v4-hour-label="8" for 08:00');
});
