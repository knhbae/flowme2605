// Time Blocks UI (T3) comprehensive unit & integration tests:
// - Pure compute rules (5-min drag/resize snap, overlap lanes, 4/day limit, day rules, >=45m folder rule, orphan blocks, list labels)
// - Real store + undo integration (place, extra blocks, move, resize, promote on main clear, drop on day move, subscribeTask reactivity)
// - Rendered Phone (MobileTimetable) & PC (PcTimePanel) & OngoingSection UI checks (Items #1-#6 + Batch 6 accessibility + lazy chunk split)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import {
  buildMoveTimeBlock, buildPlaceTaskSlot, buildRemoveTaskSlot, buildResizeTimeBlock, droppedBlocksNotice,
} from '../../../../lib/flow/task-unit/actions/time-block-commands';
import { buildTimeGridDrop } from '../../../../lib/flow/task-unit/actions/time-grid-commands';
import { formatSlotStarts, formatTaskListTimeLabel } from '../../../../lib/flow/task-unit/compute/line-time';
import { layoutTimetable, nextBlockLength, timetableDay, TT_HOUR_PX } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import {
  blockShowsFolderName, canPlaceBlockOnDay, dragStartMinutesSnapped, isOrphanBlock, openTaskProgressLabel,
  resizeDurationMinutesSnapped, slotFractionLabel, snapBlockMinutes,
} from '../../../../lib/flow/task-unit/compute/time-block-ui';
import { DEFAULT_HOUR_PX, layoutDayBlocks } from '../../../../lib/flow/task-unit/compute/time-grid';
import { newOpId, newTaskId, newTimeBlockId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { TIME_BLOCKS_WRITE, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuDayRecord, TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore, type TuActiveStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { MobileTimetable } = req('./MobileTimetable') as typeof import('./MobileTimetable');
const { PcTimePanel } = req('./PcTimePanel') as typeof import('./PcTimePanel');
const { OngoingSection } = req('./OngoingSection') as typeof import('./OngoingSection');
const actions = req('./timetable-actions') as typeof import('./timetable-actions');
const v5 = req('./timetable-v5') as typeof import('./timetable-v5');

const TODAY = '2026-12-02'; // Wednesday (week: 2026-11-30..2026-12-06)
const TOMORROW = '2026-12-03';
const NEXT_WEEK = '2026-12-07';
const NEXT_MONTH = '2027-01-02';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'time-blocks-ui-20261202-synthetic';
const STAMP = TODAY + 'T10:00:00.000Z';

const ACTIVE_OG = { ongoing: { mode: 'active', started_on: '2026-11-28', active_since: '2026-11-28' } };
const PAUSED_OG = { ongoing: { mode: 'paused', started_on: '2026-11-28', active_since: '2026-11-28', paused_on: TODAY } };

const F_WORK = { id: 'f-work', title: '벤처 투자', sort_key: 'A', color: 'indigo', deleted_at: null } as unknown as TuFolder;
const F_FIT = { id: 'f-fit', title: '운동', sort_key: 'B', color: 'green', deleted_at: null } as unknown as TuFolder;
const F_GONE = { id: 'f-gone', title: '지운 폴더', sort_key: 'C', color: 'rose', deleted_at: STAMP } as unknown as TuFolder;

function mkTask(id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id, parent_id: null, folder_id: null, title, memo: null, status: 'open', percent: 0, done_on: null,
    do_unit: 'day', do_date: TODAY, do_time: null, due_date: null, wait_since: null, sort_key: id, first_date: TODAY,
    postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
    ext: {}, groups: {}, seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null, delete_batch: null, ...over,
  } as TuTask;
}

function mkBlock(taskId: string, day: string, startMin: number, minutes = 30, over: Partial<TuTimeBlock> = {}): TuTimeBlock {
  return {
    id: newTimeBlockId(), target_type: 'task', target_id: taskId, day, start_min: startMin, minutes,
    at_ms: CLOCK, device_id: 'device-1', seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null, ...over,
  };
}

function fakeStore(
  tasks: TuTask[],
  blocks: TuTimeBlock[] = [],
  folders: TuFolder[] = [F_WORK, F_FIT, F_GONE],
  records: Map<string, TuDayRecord[]> = new Map(),
): TuStore {
  return {
    owner: OWNER,
    deviceId: 'device-1',
    readOnly: false,
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => folders,
    getRepeats: () => [],
    getOccurrences: () => [],
    getDayRecords: (id: string) => records.get(id) ?? [],
    getRecordNotes: () => [],
    getTimeBlocks: () => blocks,
    subscribe: () => () => {},
    subscribeTask: () => () => {},
    subscribeStatus: () => () => {},
  } as unknown as TuStore;
}

async function withRealStore(work: (store: TuActiveStore) => Promise<void>) {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async req => backend.handle(OWNER, req),
    wait: async () => {},
  });
  try { await work(store); } finally { store.close(); }
}

test('T3 pure compute: 5-minute drag/resize snap, midnight clamping, and nextBlockLength', () => {
  assert.equal(TIME_BLOCKS_WRITE, true, 'T3 enables TIME_BLOCKS_WRITE');
  assert.equal(snapBlockMinutes(602), 600);
  assert.equal(snapBlockMinutes(603), 605);
  assert.equal(snapBlockMinutes(-10), 0);
  assert.equal(snapBlockMinutes(1500), 1440);

  // Mobile grid: startHour = 6, TT_HOUR_PX = 80 (5 min = 80/12 px = 6.6667 px)
  assert.equal(dragStartMinutesSnapped(100 + 80 * 4 + 10, 100, 10, 30, 6, TT_HOUR_PX, 5), 10 * 60);
  assert.equal(dragStartMinutesSnapped(100 + 80 * 4 + 10 + 7, 100, 10, 30, 6, TT_HOUR_PX, 5), 10 * 60 + 5);
  assert.equal(dragStartMinutesSnapped(100 + 80 * 4 + 10 + 20, 100, 10, 30, 6, TT_HOUR_PX, 5), 10 * 60 + 15);
  assert.equal(dragStartMinutesSnapped(-200, 100, 10, 30, 6, TT_HOUR_PX, 5), 6 * 60, 'clamps to grid start hour');
  assert.equal(dragStartMinutesSnapped(99999, 100, 10, 45, 6, TT_HOUR_PX, 5), 24 * 60 - 45, 'clamps so end <= 24:00');

  // Resize: PC hourPx = 60 (1 px = 1 min), 5-min step, min 5 min, max 1440 - start
  assert.equal(resizeDurationMinutesSnapped(600, 30, 5, DEFAULT_HOUR_PX, 5), 35);
  assert.equal(resizeDurationMinutesSnapped(600, 30, 14, DEFAULT_HOUR_PX, 5), 45);
  assert.equal(resizeDurationMinutesSnapped(600, 30, -100, DEFAULT_HOUR_PX, 5), 5, 'minimum 5 minutes');
  assert.equal(resizeDurationMinutesSnapped(23 * 60 + 40, 15, 60, DEFAULT_HOUR_PX, 5), 20, 'capped at midnight');

  assert.equal(nextBlockLength(30, -5, 600), 25);
  assert.equal(nextBlockLength(5, -5, 600), null, 'cannot shrink below 5 min');
  assert.equal(nextBlockLength(30, 5, 23 * 60 + 30), null, 'cannot pass 24:00');
  assert.equal(nextBlockLength(40, 5, 600, true), null, 'time goal length stays fixed');
});

test('T3 pure compute: day eligibility rules, 4/day limit, orphan detection, >=45m folder rule, and slot labels', () => {
  const dayTask = mkTask('t-day', '하루 일', { do_unit: 'day', do_date: TODAY, do_time: '10:00' });
  const weekTask = mkTask('t-week', '주간 일', { do_unit: 'week', do_date: '2026-11-30' });
  const monthTask = mkTask('t-month', '월간 일', { do_unit: 'month', do_date: '2026-12-01' });
  const ogActive = mkTask('t-og', '하는 중', { do_unit: 'none', do_date: null, ext: ACTIVE_OG } as Partial<TuTask>);
  const ogPaused = mkTask('t-paused', '멈춤', { do_unit: 'none', do_date: null, ext: PAUSED_OG } as Partial<TuTask>);
  const doneTask = mkTask('t-done', '끝낸 일', { status: 'done' });

  // Day eligibility
  assert.equal(canPlaceBlockOnDay(dayTask, [], TODAY).ok, true);
  assert.equal(canPlaceBlockOnDay(dayTask, [], TOMORROW).ok, false);
  assert.equal(canPlaceBlockOnDay(weekTask, [], TODAY).ok, true);
  assert.equal(canPlaceBlockOnDay(weekTask, [], TOMORROW).ok, true);
  const badWeek = canPlaceBlockOnDay(weekTask, [], NEXT_WEEK);
  assert.equal(badWeek.ok, false);
  if (!badWeek.ok) assert.match(badWeek.message, /이번 주 안의 날에만/);

  assert.equal(canPlaceBlockOnDay(monthTask, [], '2026-12-31').ok, true);
  const badMonth = canPlaceBlockOnDay(monthTask, [], NEXT_MONTH);
  assert.equal(badMonth.ok, false);
  if (!badMonth.ok) assert.match(badMonth.message, /이번 달 안의 날에만/);

  assert.equal(canPlaceBlockOnDay(ogActive, [], TODAY).ok, true);
  assert.equal(canPlaceBlockOnDay(ogActive, [], NEXT_MONTH).ok, true, '하는 중 can go on any day');
  const pausedRes = canPlaceBlockOnDay(ogPaused, [], TODAY);
  assert.equal(pausedRes.ok, false);
  if (!pausedRes.ok) assert.match(pausedRes.message, /잠시 멈춘 일/);
  assert.equal(canPlaceBlockOnDay(doneTask, [], TODAY).ok, false);

  // 4 slots/day limit (main + 3 blocks = 4 slots -> 5th refused)
  const b1 = mkBlock(dayTask.id, TODAY, 720, 30);
  const b2 = mkBlock(dayTask.id, TODAY, 840, 30);
  const b3 = mkBlock(dayTask.id, TODAY, 960, 30);
  assert.equal(canPlaceBlockOnDay(dayTask, [b1, b2], TODAY).ok, true, '3rd extra (4th slot) allowed');
  const full = canPlaceBlockOnDay(dayTask, [b1, b2, b3], TODAY);
  assert.equal(full.ok, false, '5th slot on same day refused');
  if (!full.ok) assert.equal(full.reason, 'limit');
  // Moving an existing block within a full day is allowed via ignoreBlockId
  assert.equal(canPlaceBlockOnDay(dayTask, [b1, b2, b3], TODAY, { ignoreBlockId: b2.id }).ok, true);

  // Orphan block (when 하는 중 returns to ordinary day task, block on another day becomes faint)
  const orphanBlk = mkBlock(dayTask.id, TOMORROW, 600, 60);
  assert.equal(isOrphanBlock(dayTask, orphanBlk), true);
  assert.equal(isOrphanBlock(dayTask, b1), false);
  assert.equal(isOrphanBlock(ogActive, orphanBlk), false);

  // Item #5 folder visibility threshold: >= 45 minutes
  assert.equal(blockShowsFolderName(5, '벤처 투자'), false);
  assert.equal(blockShowsFolderName(30, '벤처 투자'), false);
  assert.equal(blockShowsFolderName(44, '벤처 투자'), false);
  assert.equal(blockShowsFolderName(45, '벤처 투자'), true);
  assert.equal(blockShowsFolderName(60, '벤처 투자'), true);
  assert.equal(blockShowsFolderName(90, null), false);
  assert.equal(blockShowsFolderName(90, '   '), false);

  // Slot fraction label
  assert.equal(slotFractionLabel(1, 1), null);
  assert.equal(slotFractionLabel(1, 2), '1/2');
  assert.equal(slotFractionLabel(2, 2), '2/2');

  // List time label formatting
  assert.equal(formatSlotStarts([600]), '10:00');
  assert.equal(formatSlotStarts([600, 900]), '10:00 · 15:00');
  assert.equal(formatSlotStarts([600, 900, 1200]), '10:00 외 2');
  assert.equal(formatTaskListTimeLabel(dayTask, [], TODAY), '10:00', 'single main preserves formatLineTimeLabel');
  assert.equal(formatTaskListTimeLabel({ ...dayTask, own_values: { duration: '1시간' } }, [], TODAY), '10:00–11:00');
  assert.equal(formatTaskListTimeLabel(dayTask, [mkBlock(dayTask.id, TODAY, 900, 30)], TODAY), '10:00 · 15:00');
  assert.equal(formatTaskListTimeLabel(dayTask, [mkBlock(dayTask.id, TODAY, 900, 30), mkBlock(dayTask.id, TODAY, 1200, 30)], TODAY), '10:00 외 2');
  assert.equal(formatTaskListTimeLabel(weekTask, [mkBlock(weekTask.id, TODAY, 1200, 60)], TODAY), '오늘 20:00');
  assert.equal(formatTaskListTimeLabel(weekTask, [mkBlock(weekTask.id, TODAY, 600, 30), mkBlock(weekTask.id, TODAY, 900, 30)], TODAY), '오늘 10:00 · 15:00');
  assert.equal(formatTaskListTimeLabel(weekTask, [mkBlock(weekTask.id, TOMORROW, 1200, 60)], TODAY), null, 'other day block not shown as 오늘');
});

test('T3 overlap lane layout: multiple blocks of the same task and overlapping neighbours lay out side-by-side', () => {
  const t1 = mkTask('t1', '이사 짐 싸기', { do_time: '10:00', own_values: { duration: '1시간' } });
  const t2 = mkTask('t2', '택배 받기', { do_time: '10:30', own_values: { duration: '30분' } });
  const b1 = mkBlock('t1', TODAY, 15 * 60, 60);
  const b2 = mkBlock('t1', TODAY, 15 * 60 + 30, 30);
  const { timed } = timetableDay({ tasks: [t1, t2], repeats: [], occurrences: [], paused: new Set(), day: TODAY, today: TODAY, timeBlocks: [b1, b2] });
  const t1Slots = timed.filter(e => e.kind === 'task' && e.task.id === 't1');
  assert.equal(t1Slots.length, 3);
  assert.deepEqual(t1Slots.map(e => e.kind === 'task' ? `${e.slotIndex}/${e.slotTotal}` : '').sort(), ['1/3', '2/3', '3/3']);

  const placedMob = layoutTimetable(timed, 6);
  const pMain = placedMob.find(p => p.key === 't1')!;
  const pNeigh = placedMob.find(p => p.key === 't2')!;
  assert.equal(pMain.lanes, 2);
  assert.equal(pNeigh.lanes, 2);
  assert.notEqual(pMain.lane, pNeigh.lane);
  const pB1 = placedMob.find(p => p.key === 'blk|' + b1.id)!;
  const pB2 = placedMob.find(p => p.key === 'blk|' + b2.id)!;
  assert.equal(pB1.lanes, 2);
  assert.equal(pB2.lanes, 2);
  assert.notEqual(pB1.lane, pB2.lane);

  const placedPc = layoutDayBlocks(timed.map(t => ({ ...t, id: t.key })), DEFAULT_HOUR_PX);
  assert.equal(placedPc.find(p => p.id === 'blk|' + b1.id)!.lanes, 2);
});

test('T3 real store + undo: place, extra blocks, move, 5-min resize, promote on main clear, drop on day move, and subscribeTask reactivity', async () => {
  await withRealStore(async store => {
    const dayId = newTaskId();
    const weekId = newTaskId();
    await store.putTask(dayId, { title: '이사 짐 싸기', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'A', folder_id: null, parent_id: null });
    await store.putTask(weekId, { title: '블로그 연재', do_unit: 'week', do_date: '2026-11-30', do_time: null, sort_key: 'B', folder_id: null, parent_id: null });
    await store.flush();

    let notified = 0;
    const unsub = store.subscribeTask(dayId, () => { notified++; });

    // 1. First slot on one-day task -> sets do_time (main)
    const p1 = buildPlaceTaskSlot(store, dayId, TODAY, 10 * 60, TODAY);
    assert.equal(p1.ok, true);
    if (!p1.ok) return;
    assert.equal(p1.slotKind, 'main');
    await store.commitOps(p1.ops);
    await store.flush();
    assert.equal(store.getTask(dayId)!.do_time, '10:00:00');

    // 2. Second & third slots -> block.put in tu_time_blocks_v1, triggers subscribeTask(dayId)
    const beforeNotify = notified;
    const p2 = buildPlaceTaskSlot(store, dayId, TODAY, 15 * 60, TODAY, { forceBlock: true, minutes: 60 });
    assert.equal(p2.ok, true);
    if (!p2.ok) return;
    assert.equal(p2.slotKind, 'block');
    await store.commitOps(p2.ops);
    await store.flush();
    assert.ok(notified > beforeNotify, 'subscribeTask fires when a timeBlock for that task changes');

    const p3 = buildPlaceTaskSlot(store, dayId, TODAY, 19 * 60, TODAY, { forceBlock: true, minutes: 45 });
    assert.equal(p3.ok, true);
    if (!p3.ok) return;
    await store.commitOps(p3.ops);
    await store.flush();
    assert.equal(formatTaskListTimeLabel(store.getTask(dayId)!, store.getTimeBlocks?.(), TODAY), '10:00 외 2');

    // 3. Resize block to 5-minute increment (50분) and undo
    const b2 = store.getTimeBlocks!().find(b => b.id === p2.blockId)!;
    const rz = buildResizeTimeBlock(store, b2, 50);
    assert.equal(rz.ok, true);
    if (!rz.ok) return;
    await store.commitOps(rz.ops);
    await store.flush();
    assert.equal(store.getTimeBlocks!().find(b => b.id === b2.id)!.minutes, 50);
    await store.undo({ firstOpId: rz.ops[0].opId });
    await store.flush();
    assert.equal(store.getTimeBlocks!().find(b => b.id === b2.id)!.minutes, 60);

    // 4. Move block to 14:05 (5-minute step) and undo
    const mv = buildMoveTimeBlock(store, store.getTimeBlocks!().find(b => b.id === b2.id)!, TODAY, 14 * 60 + 5);
    assert.equal(mv.ok, true);
    if (!mv.ok) return;
    await store.commitOps(mv.ops);
    await store.flush();
    assert.equal(store.getTimeBlocks!().find(b => b.id === b2.id)!.start_min, 14 * 60 + 5);
    await store.undo({ firstOpId: mv.ops[0].opId });
    await store.flush();
    assert.equal(store.getTimeBlocks!().find(b => b.id === b2.id)!.start_min, 15 * 60);

    // 5. Remove representative time (`main`) -> promotes earliest block (15:00) to do_time in ONE undoable command!
    const rmMain = buildRemoveTaskSlot(store, dayId, { kind: 'main', day: TODAY }, TODAY);
    assert.equal(rmMain.ok, true);
    if (!rmMain.ok) return;
    assert.equal(rmMain.ops.length, 2, 'task.move + block.delete in one command');
    await store.commitOps(rmMain.ops);
    await store.flush();
    assert.equal(store.getTask(dayId)!.do_time, '15:00:00', 'earliest block promoted to representative time');
    assert.equal(store.getTimeBlocks!().filter(b => !b.deleted_at && b.target_id === dayId).length, 1, 'promoted block deleted');
    await store.undo({ firstOpId: rmMain.ops[0].opId });
    await store.flush();
    assert.equal(store.getTask(dayId)!.do_time, '10:00:00', 'undo restores original do_time');
    assert.equal(store.getTimeBlocks!().filter(b => !b.deleted_at && b.target_id === dayId).length, 2, 'undo restores promoted block');

    // 6. Moving a one-day task to TOMORROW via transferTasks drops its TODAY blocks in ONE undoable command!
    const moveOps = transferTasks(store, [dayId], { when: { do_unit: 'day', do_date: TOMORROW } }, 'move', TODAY);
    assert.equal(droppedBlocksNotice(moveOps), '나눠 둔 시간 2개는 뺐어요');
    await store.commitOps(moveOps);
    await store.flush();
    assert.equal(store.getTask(dayId)!.do_date, TOMORROW);
    assert.equal(store.getTimeBlocks!().filter(b => !b.deleted_at && b.target_id === dayId).length, 0, 'stale TODAY blocks deleted');
    await store.undo({ firstOpId: moveOps[0].opId });
    await store.flush();
    assert.equal(store.getTask(dayId)!.do_date, TODAY);
    assert.equal(store.getTimeBlocks!().filter(b => !b.deleted_at && b.target_id === dayId).length, 2, 'undo brings back dropped blocks');

    // Also verify buildTimeGridDrop cross-day move includes dropped blocks notice
    const gridMove = buildTimeGridDrop(store, { kind: 'task', id: dayId }, { kind: 'set-time', day: TOMORROW, time: '11:00' }, TODAY);
    assert.equal(gridMove.ok, true);
    if (gridMove.ok) assert.match(gridMove.sub ?? '', /나눠 둔 시간 2개는 뺐어요/);

    // 7. Week task placed on TODAY keeps do_unit='week' and can be placed on TOMORROW too (outside week refused)
    const wk1 = buildPlaceTaskSlot(store, weekId, TODAY, 20 * 60, TODAY);
    assert.equal(wk1.ok, true);
    if (!wk1.ok) return;
    await store.commitOps(wk1.ops);
    await store.flush();
    assert.deepEqual([store.getTask(weekId)!.do_unit, store.getTask(weekId)!.do_date, store.getTask(weekId)!.do_time], ['week', '2026-11-30', null]);
    assert.equal(formatTaskListTimeLabel(store.getTask(weekId)!, store.getTimeBlocks?.(), TODAY), '오늘 20:00');
    const wkBad = buildPlaceTaskSlot(store, weekId, NEXT_WEEK, 10 * 60, TODAY);
    assert.equal(wkBad.ok, false);
    if (!wkBad.ok) assert.equal(wkBad.reason, 'day');

    unsub();
  });
});

test('Item #5 & #6 rendered UI (Phone & PC & OngoingSection): folder >=45m, sheet folder link, 50% / deadline-today / 하는 중 visibility, multi-slot 1/2 2/2', () => {
  const pct = { goal: { target: 100, unit: '%' } };
  const cups = { goal: { target: 8, unit: '잔' } };
  const tShort = mkTask('t-short', '짧은 통화', { do_time: '09:00', folder_id: 'f-work', own_values: { duration: '30분' } });
  const t45 = mkTask('t-45', '투자 검토', { do_time: '10:00', folder_id: 'f-work', own_values: { duration: '45분' }, percent: 50, own_values_extra: undefined } as Partial<TuTask>);
  const tGoal = mkTask('t-goal', '물 마시기', { do_time: '13:00', folder_id: 'f-fit', own_values: { ...cups, duration: '1시간' } });
  const tDueToday = mkTask('t-due', '오늘 마감 50%', { do_unit: 'none', do_date: null, due_date: TODAY, percent: 50, own_values: pct });
  const tWeek = mkTask('t-week', '블로그 초안', { do_unit: 'week', do_date: '2026-11-30', folder_id: 'f-work' });
  const tMonth = mkTask('t-month', '세금 정리', { do_unit: 'month', do_date: '2026-12-01' });
  const tOg = mkTask('t-og', '온라인 강의', { do_unit: 'none', do_date: null, folder_id: 'f-work', ext: ACTIVE_OG } as Partial<TuTask>);
  const tOrphan = mkTask('t-orph', '일반으로 돌린 일', { do_unit: 'day', do_date: TODAY, folder_id: 'f-fit' });

  const b45Second = mkBlock('t-45', TODAY, 15 * 60, 60); // 2nd slot for t-45 (60m >= 45m -> folder shown, 1/2 & 2/2)
  const bOgToday = mkBlock('t-og', TODAY, 20 * 60, 45); // 하는 중 block today (45m >= 45m -> folder shown)
  const bOrphanTom = mkBlock('t-orph', TOMORROW, 11 * 60, 30); // orphan block on tomorrow

  const tasks = [tShort, t45, tGoal, tDueToday, tWeek, tMonth, tOg, tOrphan];
  const blocks = [b45Second, bOgToday, bOrphanTom];
  const recs = new Map<string, TuDayRecord[]>([
    ['t-goal', [{ task_id: 't-goal', day: TODAY, percent: 38, amount: 3, memo: null, ext: {}, seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null } as unknown as TuDayRecord]],
  ]);
  const store = fakeStore(tasks, blocks, [F_WORK, F_FIT, F_GONE], recs);

  assert.equal(openTaskProgressLabel(t45, [], TODAY), '50%');
  assert.equal(openTaskProgressLabel(tGoal, recs.get('t-goal')!, TODAY), '3/8잔');

  // Phone Timetable rendered today
  const phoneHtml = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, openFolder: () => {}, nowMinutes: 12 * 60,
  })).replace(/<!-- -->/g, '');
  const phoneBlock = (id: string) => {
    const at = phoneHtml.indexOf(`data-v4-tt-block="${id}"`);
    assert.ok(at >= 0, `phone block ${id} should exist`);
    return phoneHtml.slice(at, phoneHtml.indexOf('</div>', at));
  };
  assert.ok(!phoneBlock('t-short').includes('data-v4-tt-folder'), 'Phone <45m block hides folder name');
  assert.ok(phoneBlock('t-45').includes('<span class="fld" data-v4-tt-folder="">벤처 투자</span>'), 'Phone 45m ordinary block shows folder name');
  assert.ok(phoneBlock('t-45').includes('1/2') && phoneBlock('t-45').includes('50%'), 'Phone 45m block shows 1/2 and 50% progress');
  assert.ok(phoneBlock('blk|' + b45Second.id).includes('2/2') && phoneBlock('blk|' + b45Second.id).includes('벤처 투자'), 'Phone 2nd block shows 2/2 and folder');
  assert.ok(phoneBlock('t-goal').includes('3/8잔') && phoneBlock('t-goal').includes('운동'), 'Phone goal block shows 3/8잔 and folder');
  assert.ok(phoneBlock('blk|' + bOgToday.id).includes('하는 중') && phoneBlock('blk|' + bOgToday.id).includes('벤처 투자'), 'Phone 하는 중 time block shows on grid');

  // Phone block sheet for short block: folder button at top + 한 칸 더 놓기 + 이 칸 시간 빼기 + 끝내기 multi-slot note
  const sheetHtml = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, openFolder: () => {}, nowMinutes: 12 * 60,
    initialSheet: { kind: 'block', key: 'blk|' + b45Second.id },
  })).replace(/<!-- -->/g, '');
  assert.ok(sheetHtml.includes('data-v4-tt-sheet-folder="f-work"') && sheetHtml.includes('벤처 투자'), 'block sheet top has folder button');
  assert.ok(sheetHtml.includes('할 일 하나라서 다른 칸도 함께 끝나요'), 'multi-slot finish warning');
  assert.ok(sheetHtml.includes('data-v4-tt-act="extra"') && sheetHtml.includes('한 칸 더 놓기'));
  assert.ok(sheetHtml.includes('이 칸 시간 빼기'), 'multi-slot unplace says 이 칸 시간 빼기');

  // Phone empty-slot picker (at = 16:00): Item #6 — includes deadline-today 50%, 하는 중, 이번 주 안에, 12월 안에, AND 이미 놓인 일!
  const pickHtml = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 12 * 60,
    initialSheet: { kind: 'pick', at: 16 * 60 },
  })).replace(/<!-- -->/g, '');
  assert.ok(pickHtml.includes('오늘 마감 50%') && pickHtml.includes('50%'), 'Item #6: deadline-today 50% task appears in 시간 없음 picker');
  assert.ok(pickHtml.includes('data-v4-tt-group="ongoing"') && pickHtml.includes('온라인 강의'), 'Item #6: 하는 중 appears in empty-slot picker');
  assert.ok(pickHtml.includes('data-v4-tt-group="week"') && pickHtml.includes('블로그 초안'), 'Item #6: 이번 주 안에 appears in empty-slot picker');
  assert.ok(pickHtml.includes('data-v4-tt-group="month"') && pickHtml.includes('세금 정리'), 'Item #6: N월 안에 appears in empty-slot picker');
  assert.ok(pickHtml.includes('data-v4-tt-group="placed"'), 'already-placed tasks offered for 한 칸 더');

  // Phone pickingExtra banner
  const extraBarHtml = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 12 * 60, initialPickingExtraTaskId: 't-45',
  })).replace(/<!-- -->/g, '');
  assert.ok(extraBarHtml.includes('data-v4-tt-pickbar=""') && extraBarHtml.includes('투자 검토') && extraBarHtml.includes('취소'));

  // Phone tomorrow: orphan block is faint, and 하는 중 candidate without tomorrow block waits in adr
  const phoneTom = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY, day: TOMORROW,
    setDay: () => {}, showLine: () => {}, nowMinutes: 12 * 60,
  })).replace(/<!-- -->/g, '');
  assert.ok(phoneTom.includes(`data-v4-tt-block="blk|${bOrphanTom.id}"`) && phoneTom.includes('data-v4-tt-faint="true"'), 'orphan block renders faint');
  assert.ok(v5.ongoingCandidates(tasks, TOMORROW, TODAY, blocks).some(t => t.id === 't-og'), '하는 중 available on tomorrow');

  // PC Time Panel rendered
  const pcHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 12 * 60,
    initialPref: { view: '3day', folded: false }, onOpenFolder: () => {},
  })).replace(/<!-- -->/g, '');
  const pcBlock = (id: string) => {
    const at = pcHtml.indexOf(`data-v4-time-block="${id}"`);
    assert.ok(at >= 0, `PC block ${id} should exist`);
    return pcHtml.slice(at, pcHtml.indexOf('</button>', at));
  };
  assert.ok(!pcBlock('t-short').includes('data-v4-block-folder'), 'PC <45m block hides folder name');
  assert.ok(pcHtml.includes('title="짧은 통화 · 벤처 투자"'), 'PC short block carries folder name on hover title');
  assert.ok(pcBlock('t-45').includes('data-v4-block-folder=""') && pcBlock('t-45').includes('1/2') && pcBlock('t-45').includes('50%'));
  assert.ok(pcBlock('blk|' + b45Second.id).includes('2/2') && pcBlock('blk|' + b45Second.id).includes('벤처 투자'));
  assert.ok(pcBlock('blk|' + bOgToday.id).includes('벤처 투자'), 'PC 하는 중 45m time block shows folder');
  assert.ok(pcBlock('blk|' + bOrphanTom.id).includes('data-v4-block-faint="true"'), 'PC orphan block renders faint');
  assert.ok(pcHtml.includes('data-v4-allday-chip="t-due"'), 'Item #6: deadline-today 50% task shows in PC today all-day');
  assert.ok(!pcHtml.includes('data-v4-allday-chip="t-og"'), '하는 중 already placed via block today is not duplicated in all-day');

  // PC popover for block: folder link at top, 이 칸 시간 빼기, + 한 칸 더 놓기
  const pcPop = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 12 * 60,
    initialPref: { view: 'day', folded: false }, initialPopoverTaskId: 'blk|' + b45Second.id, onOpenFolder: () => {},
  })).replace(/<!-- -->/g, '');
  assert.ok(pcPop.includes('data-v4-pop-folder="f-work"') && pcPop.includes('벤처 투자'));
  assert.ok(pcPop.includes('이 칸 시간 빼기') && pcPop.includes('data-v4-block-extra=""'));

  // OngoingSection shows 오늘 20:00 when 하는 중 has a block today
  const ogHtml = renderToStaticMarkup(React.createElement(OngoingSection, {
    store, tasks: [tOg], folders: [F_WORK], today: TODAY,
  })).replace(/<!-- -->/g, '');
  assert.ok(ogHtml.includes('오늘 20:00'), 'OngoingSection displays today time-block slot');
});

test('Batch 6 accessibility (phone timetable >= 44px touch targets & 150% text clamping) and lazy-chunk boundary', () => {
  const ttCss = fs.readFileSync(path.join(__dirname, 'MobileTimetable.module.css'), 'utf8');
  assert.ok(ttCss.includes('.nav > button { flex: none; min-width: 44px; min-height: 44px;'), 'nav buttons >= 44x44');
  assert.ok(ttCss.includes('.back { min-width: 44px; min-height: 44px;'), 'back button >= 44x44');
  assert.ok(ttCss.includes('.chip { min-height: 44px;'), 'adjust chips >= 44px');
  assert.ok(ttCss.includes('.placeChip { min-height: 44px; min-width: 44px;'), 'place chips >= 44x44');
  assert.ok(ttCss.includes('.wgo { flex: none; min-width: 44px; min-height: 44px;'), 'write save button >= 44x44');
  assert.ok(ttCss.includes('.sheetFolder {') && ttCss.includes('min-height: 44px;'), 'sheet folder button >= 44px');
  assert.ok(ttCss.includes('.pickbarBtn { flex: none; min-width: 44px; min-height: 44px;'), 'pickbar cancel >= 44x44');
  assert.ok(ttCss.includes('.tClamp {') && ttCss.includes('-webkit-line-clamp: 2;'), 'tall block 2-line clamp for 150% text');
  assert.ok(ttCss.includes('.sheet h3 {') && ttCss.includes('overflow-wrap: anywhere;'), 'sheet shows full title');

  const v4Css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  assert.ok(v4Css.includes('.root .ttSeg > button { min-height: 44px; min-width: 44px;'), '목록/시간표 segment buttons >= 44x44');
  assert.ok(v4Css.includes('.root .dayNav > button { min-width: 44px; width: 44px; height: 44px;'), 'day nav buttons >= 44x44');

  // Lazy-chunk boundary: TuApp must not statically import time-block-ui.ts or time-block-commands.ts
  const root = path.resolve(__dirname, '../../../..');
  const seen = new Set<string>();
  const resolve = (from: string, spec: string) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')])
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    return null;
  };
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
      if (/\.css$/.test(m[1])) continue;
      const next = resolve(file, m[1]);
      if (next) walk(next);
    }
  };
  walk(path.join(root, 'components/flow/task-unit/TuApp.tsx'));
  const files = [...seen].map(f => path.relative(root, f).split(path.sep).join('/'));
  assert.equal(files.includes('lib/flow/task-unit/compute/time-block-ui.ts'), false, 'time-block-ui stays in lazy chunk');
  assert.equal(files.includes('lib/flow/task-unit/actions/time-block-commands.ts'), false, 'time-block-commands stays in lazy chunk');
});
