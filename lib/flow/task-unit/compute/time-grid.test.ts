import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gridFlipEdge, FLIP_EDGE_PX,
  blockedBandStartMinutes, blockDurationMinutes, blockHeightPx, classifyBlockPointerTarget, DEFAULT_HOUR_PX,
  DEFAULT_PC_PANEL_PREF, exceedsMidnight, FLOW_DRAG_TIP, formatDurationMinutes, formatLineTimeLabel,
  formatTimeMinutes, gridDays, gridRangeLabel, isBlockResizable, isDurationChipExceedingMidnight, isImportedFlowTask, layoutDayBlocks,
  MIN_DURATION_MINUTES, parseCustomDurationInput, parseDurationMinutes, parseTimeMinutes, pxDeltaToResizeMinutes,
  pxToSnappedMinutes, pxToTimeMinutes, readPcPanelPref, readRecentDurationHistory, readTaskDuration,
  recentDurationChips, recordRecentDuration, RESIZE_HANDLE_HEIGHT_PX, RESIZE_STEP_MINUTES, shiftGridAnchor,
  shouldTogglePcPanelKey, snapMinutes, snapResizeDurationMinutes, stepDurationMinutes, timeToPx, writePcPanelPref,
} from './time-grid';

test('time <-> pixel conversion and 30-min snap', () => {
  assert.equal(parseTimeMinutes('09:30'), 570);
  assert.equal(parseTimeMinutes('09:30:00'), 570);
  assert.equal(parseTimeMinutes('00:00'), 0);
  assert.equal(parseTimeMinutes('24:00'), 1440);
  assert.equal(parseTimeMinutes('25:00'), null);
  assert.equal(parseTimeMinutes(null), null);

  assert.equal(formatTimeMinutes(570), '09:30');
  assert.equal(formatTimeMinutes(0), '00:00');
  assert.equal(formatTimeMinutes(1440), '24:00');

  assert.equal(timeToPx(9 * 60, 60, 0), 540);
  assert.equal(timeToPx(9 * 60 + 30, 60, 0), 570);
  assert.equal(pxToTimeMinutes(570, 60, 0), 570);
  assert.equal(timeToPx(10 * 60, 48, 8), 96);
  assert.equal(pxToTimeMinutes(96, 48, 8), 10 * 60);

  assert.equal(snapMinutes(554), 540); // 09:14 -> 09:00
  assert.equal(snapMinutes(555), 570); // 09:15 -> 09:30
  assert.equal(snapMinutes(-20), 0);
  assert.equal(snapMinutes(1500), 1440);
  assert.equal(pxToSnappedMinutes(556, DEFAULT_HOUR_PX, 0), 570);
  assert.equal(pxToSnappedMinutes(902, DEFAULT_HOUR_PX, 0), 900); // 15:02 -> 15:00
});

test('end-past-24:00 check and dimmed blocked band start', () => {
  // Known 60-min block: 23:00 -> 24:00 allowed; 23:30 -> 24:30 blocked.
  assert.equal(exceedsMidnight(23 * 60, 60), false);
  assert.equal(exceedsMidnight(23 * 60 + 30, 60), true);
  assert.equal(blockedBandStartMinutes(60), 23 * 60 + 30);

  // Known 120-min block: 22:00 -> 24:00 allowed; 22:30 -> 24:30 blocked.
  assert.equal(exceedsMidnight(22 * 60, 120), false);
  assert.equal(exceedsMidnight(22 * 60 + 30, 120), true);
  assert.equal(blockedBandStartMinutes(120), 22 * 60 + 30);

  // Known 30-min block: 23:30 -> 24:00 allowed; 24:00 blocked.
  assert.equal(exceedsMidnight(23 * 60 + 30, 30), false);
  assert.equal(exceedsMidnight(24 * 60, 30), true);
  assert.equal(blockedBandStartMinutes(30), 24 * 60);

  // Known 40-min goal block: 23:00 -> 23:40 allowed; 23:30 -> 24:10 blocked.
  assert.equal(exceedsMidnight(23 * 60, 40), false);
  assert.equal(exceedsMidnight(23 * 60 + 30, 40), true);
  assert.equal(blockedBandStartMinutes(40), 23 * 60 + 30);

  // Unknown duration ("길이 미정"): 23:00 allowed, 23:30 and later blocked per v1.2 spec & mockup.
  assert.equal(exceedsMidnight(23 * 60, null), false);
  assert.equal(exceedsMidnight(23 * 60 + 30, null), true);
  assert.equal(blockedBandStartMinutes(null), 23 * 60 + 30);
});

test('duration text <-> minutes parsing and formatting', () => {
  assert.equal(parseDurationMinutes('30분'), 30);
  assert.equal(parseDurationMinutes('1시간'), 60);
  assert.equal(parseDurationMinutes('2시간'), 120);
  assert.equal(parseDurationMinutes('1시간 30분'), 90);
  assert.equal(parseDurationMinutes('1.5시간'), 90);
  assert.equal(parseDurationMinutes('45'), 45);
  assert.equal(parseDurationMinutes('한참'), null);
  assert.equal(parseDurationMinutes('0분'), null);
  assert.equal(parseDurationMinutes('-30분'), null);
  assert.equal(parseDurationMinutes(''), null);
  assert.equal(parseDurationMinutes(undefined), null);

  assert.equal(formatDurationMinutes(30), '30분');
  assert.equal(formatDurationMinutes(60), '1시간');
  assert.equal(formatDurationMinutes(90), '1시간 30분');
  assert.equal(formatDurationMinutes(120), '2시간');
});

test('block height and DurationInfo for duration present, none/unknown, and time goal', () => {
  const dur = readTaskDuration({ duration: '1시간' });
  assert.deepEqual(dur, { kind: 'duration', minutes: 60, raw: '1시간' });
  assert.equal(blockDurationMinutes(dur), 60);
  assert.equal(blockHeightPx(dur, 60), 58);

  const none = readTaskDuration(null);
  assert.deepEqual(none, { kind: 'unknown', raw: null });
  assert.equal(blockDurationMinutes(none), 30);
  assert.equal(blockHeightPx(none, 60), 28);

  const unparseable = readTaskDuration({ duration: '한참' });
  assert.deepEqual(unparseable, { kind: 'unknown', raw: '한참' });
  assert.equal(blockDurationMinutes(unparseable), 30);
  assert.equal(blockHeightPx(unparseable, 60), 28);

  const minGoal = readTaskDuration({ goal: { target: 40, unit: '분' }, duration: '2시간' });
  assert.deepEqual(minGoal, { kind: 'goal', minutes: 40, label: '목표 40분' });
  assert.equal(blockDurationMinutes(minGoal), 40);
  assert.equal(blockHeightPx(minGoal, 60), 38);

  const hrGoal = readTaskDuration({ goal: { target: 1.5, unit: '시간' } });
  assert.deepEqual(hrGoal, { kind: 'goal', minutes: 90, label: '목표 1.5시간' });
  assert.equal(blockHeightPx(hrGoal, 60), 88);

  // Non-time goals (count / percent) do not act as a time goal.
  const countGoal = readTaskDuration({ goal: { target: 8, unit: '잔' }, duration: '30분' });
  assert.deepEqual(countGoal, { kind: 'duration', minutes: 30, raw: '30분' });
});

test('preview line time label: "09:00–10:00" with duration/goal vs "12:30" without', () => {
  assert.equal(formatLineTimeLabel('09:00', { duration: '1시간' }), '09:00\u201310:00');
  assert.equal(formatLineTimeLabel('11:00:00', { duration: '1시간 30분' }), '11:00\u201312:30');
  assert.equal(formatLineTimeLabel('20:00', { goal: { target: 40, unit: '분' } }), '20:00\u201320:40');
  assert.equal(formatLineTimeLabel('12:30', null), '12:30');
  assert.equal(formatLineTimeLabel('12:30', { duration: '한참' }), '12:30');
  assert.equal(formatLineTimeLabel('23:00', { duration: '1시간' }), '23:00\u201324:00');
  assert.equal(formatLineTimeLabel('23:30', { duration: '1시간' }), '23:30');
  assert.equal(formatLineTimeLabel(null, { duration: '1시간' }), null);
});

test('grid dates, range labels, overlapping lanes, localStorage prefs, and T shortcut guard', () => {
  assert.deepEqual(gridDays('day', '2026-11-25'), ['2026-11-25']);
  assert.deepEqual(gridDays('3day', '2026-11-25'), ['2026-11-25', '2026-11-26', '2026-11-27']);
  assert.deepEqual(gridDays('week', '2026-11-25'), [
    '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29',
  ]);
  assert.equal(shiftGridAnchor('day', '2026-11-25', 1), '2026-11-26');
  assert.equal(shiftGridAnchor('3day', '2026-11-25', 1), '2026-11-28');
  assert.equal(shiftGridAnchor('week', '2026-11-25', -1), '2026-11-18');
  assert.equal(gridRangeLabel('3day', '2026-11-25', '2026-11-25'), '11월 25일 수 ~ 27일 금');
  assert.equal(gridRangeLabel('3day', '2026-11-30', '2026-11-25'), '11월 30일 월 ~ 12월 2일 수');
  assert.equal(gridRangeLabel('day', '2026-11-25', '2026-11-25'), '11월 25일 수');

  // Overlapping blocks get separate side-by-side lanes.
  const placed = layoutDayBlocks([
    { id: 'a', startMin: 540, durationInfo: { kind: 'duration', minutes: 60, raw: '1시간' } },
    { id: 'b', startMin: 570, durationInfo: { kind: 'duration', minutes: 60, raw: '1시간' } },
    { id: 'c', startMin: 720, durationInfo: { kind: 'unknown', raw: null } },
  ], 60);
  assert.equal(placed.find(x => x.id === 'a')?.lanes, 2);
  assert.equal(placed.find(x => x.id === 'b')?.lanes, 2);
  assert.notEqual(placed.find(x => x.id === 'a')?.lane, placed.find(x => x.id === 'b')?.lane);
  assert.equal(placed.find(x => x.id === 'c')?.lanes, 1);

  // localStorage defaults & error handling
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.deepEqual(readPcPanelPref(storage), DEFAULT_PC_PANEL_PREF);
  writePcPanelPref(storage, { view: 'week', folded: true });
  assert.deepEqual(readPcPanelPref(storage), { view: 'week', folded: true });
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  writePcPanelPref(broken, { view: 'day', folded: true });
  assert.deepEqual(readPcPanelPref(broken), DEFAULT_PC_PANEL_PREF);

  // T shortcut guard
  assert.equal(shouldTogglePcPanelKey({ key: 't' }), true);
  assert.equal(shouldTogglePcPanelKey({ key: 'T' }), true);
  assert.equal(shouldTogglePcPanelKey({ key: 'ㅅ', code: 'KeyT' }), true);
  assert.equal(shouldTogglePcPanelKey({ key: 't', isComposing: true }), false);
  assert.equal(shouldTogglePcPanelKey({ key: 't', keyCode: 229 }), false);
  assert.equal(shouldTogglePcPanelKey({ key: 't', targetEditable: true }), false);
  assert.equal(shouldTogglePcPanelKey({ key: 't', modalOpen: true }), false);
  assert.equal(shouldTogglePcPanelKey({ key: 't', ctrlKey: true }), false);
  assert.equal(shouldTogglePcPanelKey({ key: 't', metaKey: true }), false);
  assert.equal(shouldTogglePcPanelKey({ key: 'a' }), false);

  // Imported Flow step detection and tip wording
  assert.equal(FLOW_DRAG_TIP, 'Flow 단계는 날짜별 목록에서 옮겨요');
  assert.equal(isImportedFlowTask({ origin: { import_id: 'import-1', step_id: 's1', offset: 0 } }), true);
  assert.equal(isImportedFlowTask({ origin: null }), false);
  assert.equal(isImportedFlowTask({ origin: {} }), false);
  assert.equal(isImportedFlowTask({ origin: { import_id: '' } }), false);
  assert.equal(isImportedFlowTask(undefined), false);
});

test('B1. custom duration stepper (15-min steps) and text parse ("45분", "1시간 30분", "90분")', () => {
  assert.equal(RESIZE_STEP_MINUTES, 15);
  assert.equal(MIN_DURATION_MINUTES, 15);

  // Stepper in 15-min increments with 15-min minimum and 24:00 cap
  assert.equal(stepDurationMinutes(30, 1, 9 * 60), 45);
  assert.equal(stepDurationMinutes(75, 1, 9 * 60), 90);
  assert.equal(formatDurationMinutes(stepDurationMinutes(75, 1, 9 * 60)), '1시간 30분');
  assert.equal(stepDurationMinutes(30, -1, 9 * 60), 15);
  assert.equal(stepDurationMinutes(15, -1, 9 * 60), 15, 'stepper never goes below 15 min');
  assert.equal(stepDurationMinutes(40, 1, 9 * 60), 45, 'non-multiple snaps up to next 15-min step');
  assert.equal(stepDurationMinutes(40, -1, 9 * 60), 30, 'non-multiple snaps down to previous 15-min step');
  assert.equal(stepDurationMinutes(60, 1, 23 * 60), 60, 'stepper respects 24:00 boundary');

  // Text input parsing via existing duration parser
  assert.deepEqual(parseCustomDurationInput('45분', 9 * 60), { ok: true, minutes: 45, label: '45분' });
  assert.deepEqual(parseCustomDurationInput('1시간 30분', 9 * 60), { ok: true, minutes: 90, label: '1시간 30분' });
  assert.deepEqual(parseCustomDurationInput('90분', 9 * 60), { ok: true, minutes: 90, label: '1시간 30분' });
  assert.deepEqual(parseCustomDurationInput('1.5시간', 9 * 60), { ok: true, minutes: 90, label: '1시간 30분' });
  assert.deepEqual(parseCustomDurationInput('한참', 9 * 60), { ok: false, reason: 'invalid' });
  assert.deepEqual(parseCustomDurationInput('2시간', 23 * 60), { ok: false, reason: 'midnight' });
});

test('B2. recent duration chips: top 3 most-used from last 20 picks, defaults 30분/1시간/2시간, throwing storage fallback', () => {
  assert.deepEqual(recentDurationChips([]), ['30분', '1시간', '2시간']);
  assert.deepEqual(recentDurationChips(['45분']), ['45분', '30분', '1시간']);

  // Frequency ordering + recency tie-break across last 20 picks only
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
  };
  let hist: string[] = [];
  // 5 old picks of "3시간" will be evicted once 20 newer picks arrive
  for (let i = 0; i < 5; i++) hist = recordRecentDuration(storage, '3시간', hist);
  for (let i = 0; i < 8; i++) hist = recordRecentDuration(storage, '45분', hist);
  for (let i = 0; i < 7; i++) hist = recordRecentDuration(storage, '90분', hist); // normalizes to "1시간 30분"
  for (let i = 0; i < 5; i++) hist = recordRecentDuration(storage, '15분', hist);
  assert.equal(hist.length, 20, 'capped to last 20 picks');
  assert.deepEqual(readRecentDurationHistory(storage), hist);
  assert.deepEqual(recentDurationChips(hist), ['45분', '1시간 30분', '15분']);

  // Throwing localStorage falls back cleanly to defaults without throwing
  const broken = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('quota'); },
  };
  assert.deepEqual(readRecentDurationHistory(broken), []);
  assert.deepEqual(recentDurationChips(readRecentDurationHistory(broken)), ['30분', '1시간', '2시간']);
  const inMem = recordRecentDuration(broken, '45분', []);
  assert.deepEqual(inMem, ['45분']);
});

test('B3. resize 15-min snap, 15-min minimum, 24:00 limit, handle classification, and repeat/Flow non-resizable', () => {
  assert.equal(RESIZE_HANDLE_HEIGHT_PX, 8);
  // 15-min snap
  assert.equal(snapResizeDurationMinutes(9 * 60, 50), 45);
  assert.equal(snapResizeDurationMinutes(9 * 60, 53), 60);
  // 15-min minimum
  assert.equal(snapResizeDurationMinutes(9 * 60, 5), 15);
  assert.equal(snapResizeDurationMinutes(9 * 60, -30), 15);
  // 24:00 limit (23:00 -> max 60 min; 23:30 -> max 30 min; 23:45 -> max 15 min)
  assert.equal(snapResizeDurationMinutes(23 * 60, 120), 60);
  assert.equal(snapResizeDurationMinutes(23 * 60 + 30, 90), 30);
  assert.equal(snapResizeDurationMinutes(23 * 60 + 45, 60), 15);
  assert.equal(snapResizeDurationMinutes(23 * 60 + 50, 30), null, 'cannot fit minimum 15 min before 24:00');

  // Pixel delta -> snapped duration (60px = 60 min -> +15px = +15 min)
  assert.equal(pxDeltaToResizeMinutes(10 * 60, 60, 15, 60), 75);
  assert.equal(pxDeltaToResizeMinutes(10 * 60, 30, -40, 60), 15);
  assert.equal(pxDeltaToResizeMinutes(23 * 60, 30, 120, 60), 60);

  // Handle vs block body classification: resize starts ONLY from handle, never from body
  const handleTarget = { closest: (sel: string) => (sel === '[data-v4-resize-handle]' ? {} : null) };
  const bodyTarget = { closest: () => null };
  assert.equal(classifyBlockPointerTarget(handleTarget), 'resize');
  assert.equal(classifyBlockPointerTarget(bodyTarget), 'move');

  // Repeat occurrences, imported Flow steps, and time-goal tasks are non-resizable (count goals remain resizable)
  // 11/30: an open repeat occurrence resizes (this occurrence only); done or time-goal repeats do not.
  assert.equal(isBlockResizable({ kind: 'repeat' }), true);
  assert.equal(isBlockResizable({ kind: 'repeat', done: true }), false);
  assert.equal(isBlockResizable({ kind: 'repeat', durationInfo: { kind: 'goal', minutes: 40, label: '목표 40분' } }), false);
  assert.equal(isBlockResizable({ kind: 'task', task: { origin: { import_id: 'imp-1' } } }), false);
  assert.equal(isBlockResizable({ kind: 'task', task: { origin: null } }, true), false, 'readOnly is non-resizable');
  assert.equal(isBlockResizable({ kind: 'task', task: { origin: null } }, false), true);
  assert.equal(
    isBlockResizable({ kind: 'task', durationInfo: { kind: 'goal', minutes: 60, label: '목표 1시간' }, task: { origin: null, own_values: { goal: { target: 1, unit: '시간' } } } }),
    false,
    'time-goal task has no resize handle',
  );
  assert.equal(
    isBlockResizable({ kind: 'task', task: { origin: null, own_values: { goal: { target: 40, unit: '분' } } } }),
    false,
    'time-goal task detected even without precomputed durationInfo',
  );
  assert.equal(
    isBlockResizable({ kind: 'task', task: { origin: null, own_values: { goal: { target: 8, unit: '잔' } } } }),
    true,
    'non-time count goal remains resizable',
  );

  // Recent & default duration chips respect 24:00 midnight boundary
  assert.equal(isDurationChipExceedingMidnight(23 * 60, '30분'), false);
  assert.equal(isDurationChipExceedingMidnight(23 * 60, '1시간'), false);
  assert.equal(isDurationChipExceedingMidnight(23 * 60, '1시간 30분'), true, '23:00 + 1시간 30분 > 24:00');
  assert.equal(isDurationChipExceedingMidnight(23 * 60, '2시간'), true, '23:00 + 2시간 > 24:00');
  assert.equal(isDurationChipExceedingMidnight(23 * 60 + 30, '30분'), false);
  assert.equal(isDurationChipExceedingMidnight(23 * 60 + 30, '45분'), true, '23:30 + 45분 > 24:00');
  assert.equal(isDurationChipExceedingMidnight(23 * 60 + 30, '1시간'), true, '23:30 + 1시간 > 24:00');
  assert.equal(isDurationChipExceedingMidnight(23 * 60 + 45, '15분'), false);
  assert.equal(isDurationChipExceedingMidnight(23 * 60 + 45, '30분'), true, '23:45 + 30분 > 24:00');
  assert.equal(isDurationChipExceedingMidnight(9 * 60, '2시간'), false);
});

test('12/4: a drag resting on the grid\'s left or right edge turns it back or forward a page', () => {
  const r = { left: 100, right: 800, top: 50, bottom: 650 };
  assert.equal(gridFlipEdge(r, 100 + FLIP_EDGE_PX, 300), -1, 'the hour labels side');
  assert.equal(gridFlipEdge(r, 90, 300), -1, 'just outside on the left');
  assert.equal(gridFlipEdge(r, 800 - FLIP_EDGE_PX, 300), 1);
  assert.equal(gridFlipEdge(r, 450, 300), 0, 'the middle drops as before');
  assert.equal(gridFlipEdge(r, 810, 40), 0, 'above the grid');
  assert.equal(gridFlipEdge(r, 900, 300), 0, 'far outside');
});
