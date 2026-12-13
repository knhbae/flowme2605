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
import { detachTo, nestTask } from '../../../../lib/flow/task-unit/actions/line-kind';
import { nestUnderOps, organizeStep, organizeUndoPlan } from '../../../../lib/flow/task-unit/actions/organize';
import {
  buildMoveTimeBlock, buildPlaceTaskSlot, buildRemoveTaskSlot, buildResizeTimeBlock, droppedBlocksNotice,
} from '../../../../lib/flow/task-unit/actions/time-block-commands';
import { buildTimeGridDrop } from '../../../../lib/flow/task-unit/actions/time-grid-commands';
import { continueOps } from '../../../../lib/flow/task-unit/compute/continue-day';
import { formatSlotStarts, formatTaskListTimeLabel } from '../../../../lib/flow/task-unit/compute/line-time';
import { layoutTimetable, nextBlockLength, timetableDay, TT_HOUR_PX } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { overdueMoveOps } from '../../../../lib/flow/task-unit/compute/overdue';
import {
  blockDisplayParts, blockShowsFolderName, canPlaceBlockOnDay, dragStartMinutesSnapped,
  folderDisplayLabels, folderOpenLabel, isOrphanBlock, openTaskProgressLabel,
  resizeDurationMinutesSnapped, slotFractionLabel, snapBlockMinutes,
} from '../../../../lib/flow/task-unit/compute/time-block-ui';
import { DEFAULT_HOUR_PX, layoutDayBlocks } from '../../../../lib/flow/task-unit/compute/time-grid';
import { newOpId, newRepeatId, newTaskId, newTimeBlockId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { readExtra } from '../../../../lib/flow/task-unit/model/task-extra';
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
  assert.equal(canPlaceBlockOnDay(dayTask, [], TOMORROW).ok, true, 'B 1단계 정할 것 1 가안: a one-day task takes time on another day');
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

  // Orphan block (a 하는 중 back to an ordinary 이번 주 task leaves a block outside its week: faint)
  const orphanBlk = mkBlock(weekTask.id, NEXT_WEEK, 600, 60);
  assert.equal(isOrphanBlock(weekTask, orphanBlk), true);
  assert.equal(isOrphanBlock(dayTask, mkBlock(dayTask.id, TOMORROW, 600, 60)), false, 'B 1단계: time of a one-day task on another day is not faint');
  assert.equal(isOrphanBlock(dayTask, b1), false);
  assert.equal(isOrphanBlock(ogActive, orphanBlk), false);
  // B 1단계 (NOTES B③): finished on one device, time added on another: a block after the finish day is faint.
  const finished = mkTask('t-fin', '끝낸 초안', { status: 'done', done_on: TODAY });
  assert.equal(isOrphanBlock(finished, mkBlock(finished.id, TOMORROW, 600)), true);
  assert.equal(isOrphanBlock(finished, mkBlock(finished.id, TODAY, 600)), false, 'time on the finish day is what was done');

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

    // 5. Remove representative time (`main`) -> promotes earliest block (15:00, 60m) to do_time + duration in ONE undoable command!
    const rmMain = buildRemoveTaskSlot(store, dayId, { kind: 'main', day: TODAY }, TODAY);
    assert.equal(rmMain.ok, true);
    if (!rmMain.ok) return;
    assert.deepEqual(rmMain.ops.map(o => o.kind), ['task.move', 'task.set', 'block.delete'], 'task.move + task.set(extra) + block.delete in one command');
    await store.commitOps(rmMain.ops);
    await store.flush();
    assert.equal(store.getTask(dayId)!.do_time, '15:00:00', 'earliest block promoted to representative time');
    assert.deepEqual(readExtra(store.getTask(dayId)!.own_values), { duration: '1시간' }, 'promoted block length carries over to 걸리는 시간');
    assert.equal(store.getTimeBlocks!().filter(b => !b.deleted_at && b.target_id === dayId).length, 1, 'promoted block deleted');
    await store.undo({ firstOpId: rmMain.ops[0].opId });
    await store.flush();
    assert.equal(store.getTask(dayId)!.do_time, '10:00:00', 'undo restores original do_time');
    assert.equal(store.getTask(dayId)!.own_values, null, 'undo restores original own_values');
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
  const tOrphan = mkTask('t-orph', '일반으로 돌린 일', { do_unit: 'week', do_date: '2026-11-23', folder_id: 'f-fit' });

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
  assert.ok(phoneBlock('t-45').includes('>50%</small>') && !phoneBlock('t-45').includes('>10:00'), '12/12: card body omits the start time shown on the axis');
  assert.ok(phoneBlock('blk|' + b45Second.id).includes('2/2') && phoneBlock('blk|' + b45Second.id).includes('50%') && phoneBlock('blk|' + b45Second.id).includes('벤처 투자'), 'Phone 60m 2nd block shows folder + 2/2 + 50% + time');
  assert.ok(phoneBlock('t-goal').includes('3/8잔') && phoneBlock('t-goal').includes('운동'), 'Phone 60m goal block shows 3/8잔 and folder');
  assert.ok(phoneBlock('blk|' + bOgToday.id).includes('벤처 투자') && phoneBlock('blk|' + bOgToday.id).includes('data-v4-tt-time'), 'next14c B: Phone 45m 하는 중 block shows folder + time');
  // next12 C: a time block carries its task's id, so a 다음 할 일 tail can find the task placed only by blocks.
  assert.ok(phoneBlock('blk|' + bOgToday.id).includes('data-v4-block-task="t-og"'), 'phone time block names its task');
  assert.ok(phoneBlock('t-45').includes('data-v4-block-task="t-45"'), 'phone own-time block names its task too');

  // Phone block sheet for block: '○○ 폴더 열기 ›' at top + 시간 더 잡기 + 이 칸 시간 해제 + 끝내기 multi-slot note (B 1단계)
  const sheetHtml = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, openFolder: () => {}, nowMinutes: 12 * 60,
    initialSheet: { kind: 'block', key: 'blk|' + b45Second.id },
  })).replace(/<!-- -->/g, '');
  assert.ok(sheetHtml.includes('data-v4-tt-sheet-folder="f-work"') && sheetHtml.includes('벤처 투자 폴더 열기'), 'block sheet top has 폴더 열기 button');
  assert.ok(sheetHtml.includes('할 일 하나라서 다른 칸도 함께 끝나요'), 'multi-slot finish warning');
  assert.ok(sheetHtml.includes('data-v4-tt-act="extra"') && sheetHtml.includes('시간 더 잡기'));
  assert.ok(sheetHtml.includes('이 칸 시간 해제'), 'multi-slot unplace says 이 칸 시간 해제');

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
  const pcBlockInner = (id: string) => {
    const raw = pcBlock(id);
    return raw.slice(raw.indexOf('>') + 1);
  };
  assert.ok(!pcBlockInner('t-short').includes('data-v4-block-folder'), 'PC <45m block hides folder name');
  assert.ok(!pcBlock('t-short').includes('title='), 'r2: PC block uses custom tooltip, not native title');
  assert.ok(pcBlockInner('t-45').includes('data-v4-block-folder=""') && pcBlockInner('t-45').includes('벤처 투자') && !pcBlockInner('t-45').includes('10:00') && !pcBlockInner('t-45').includes('10:00–10:45'), '12/12: card body omits the start time shown on the axis');
  assert.ok(pcBlockInner('blk|' + b45Second.id).includes('2/2') && pcBlockInner('blk|' + b45Second.id).includes('50%') && pcBlockInner('blk|' + b45Second.id).includes('벤처 투자'));
  assert.ok(pcBlockInner('blk|' + bOgToday.id).includes('벤처 투자'), 'PC 하는 중 45m time block shows folder');
  assert.ok(pcBlock('blk|' + bOrphanTom.id).includes('data-v4-block-faint="true"'), 'PC orphan block renders faint');
  assert.ok(pcBlock('blk|' + bOgToday.id).includes('data-v4-block-task="t-og"'), 'next12 C: PC time block names its task');
  assert.ok(pcHtml.includes('data-v4-allday-chip="t-due"'), 'Item #6: deadline-today 50% task shows in PC today all-day');
  assert.ok(!pcHtml.includes('data-v4-allday-chip="t-og"'), '하는 중 already placed via block today is not duplicated in all-day');

  // PC popover for block: '○○ 폴더 열기 ›' at top, 이 칸 시간 해제, ＋ 시간 더 잡기 (B 1단계)
  const pcPop = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 12 * 60,
    initialPref: { view: 'day', folded: false }, initialPopoverTaskId: 'blk|' + b45Second.id, onOpenFolder: () => {},
  })).replace(/<!-- -->/g, '');
  assert.ok(pcPop.includes('data-v4-pop-folder="f-work"') && pcPop.includes('벤처 투자 폴더 열기'));
  assert.ok(pcPop.includes('이 칸 시간 해제') && pcPop.includes('data-v4-block-extra=""') && pcPop.includes('＋ 시간 더 잡기'));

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

test('Round 2 pure rules: blockDisplayParts (height 60m/45m/<45m x width/lanes narrowing), folderDisplayLabels (nested paths), folderOpenLabel', () => {
  // Height rules at normal width (lanes=1, widthPx >= 160 or unspecified)
  assert.deepEqual(blockDisplayParts({ minutes: 60, hasFolder: true }), {
    showTitle: true, showFolder: true, showTime: true, narrow: false, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 90, hasFolder: true, lanes: 1, widthPx: 160 }), {
    showTitle: true, showFolder: true, showTime: true, narrow: false, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 60, hasFolder: false }), {
    showTitle: true, showFolder: false, showTime: true, narrow: false, veryNarrow: false,
  });
  // 45..59m: title + folder (time omitted when folder exists; time kept if no folder)
  assert.deepEqual(blockDisplayParts({ minutes: 45, hasFolder: true }), {
    showTitle: true, showFolder: true, showTime: false, narrow: false, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 59, hasFolder: true, widthPx: 220 }), {
    showTitle: true, showFolder: true, showTime: false, narrow: false, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 45, hasFolder: false }), {
    showTitle: true, showFolder: false, showTime: true, narrow: false, veryNarrow: false,
  });
  // <45m: colour bar only (no folder name), title + time
  assert.deepEqual(blockDisplayParts({ minutes: 44, hasFolder: true }), {
    showTitle: true, showFolder: false, showTime: true, narrow: false, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 30, hasFolder: true }), {
    showTitle: true, showFolder: false, showTime: true, narrow: false, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 5, hasFolder: true }), {
    showTitle: true, showFolder: false, showTime: true, narrow: false, veryNarrow: false,
  });

  // Width / overlap narrowing: hide time first (lanes >= 2 or widthPx < 160), then folder (lanes >= 3 or widthPx < 110)
  assert.deepEqual(blockDisplayParts({ minutes: 60, hasFolder: true, lanes: 2 }), {
    showTitle: true, showFolder: true, showTime: false, narrow: true, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 60, hasFolder: true, lanes: 1, widthPx: 159 }), {
    showTitle: true, showFolder: true, showTime: false, narrow: true, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 60, hasFolder: true, lanes: 1, widthPx: 110 }), {
    showTitle: true, showFolder: true, showTime: false, narrow: true, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 30, hasFolder: true, lanes: 2 }), {
    showTitle: true, showFolder: false, showTime: false, narrow: true, veryNarrow: false,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 60, hasFolder: true, lanes: 3 }), {
    showTitle: true, showFolder: false, showTime: false, narrow: true, veryNarrow: true,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 60, hasFolder: true, lanes: 1, widthPx: 109 }), {
    showTitle: true, showFolder: false, showTime: false, narrow: true, veryNarrow: true,
  });
  assert.deepEqual(blockDisplayParts({ minutes: 45, hasFolder: true, lanes: 2, widthPx: 85 }), {
    showTitle: true, showFolder: false, showTime: false, narrow: true, veryNarrow: true,
  });

  // Nested folder path resolution: leaf on block, full path on sheet/popover/tooltip; empty when none/deleted
  const nestedFolders: TuFolder[] = [
    { id: 'f-co', parent_id: null, title: '회사', sort_key: 'A', color: 'indigo', deleted_at: null } as unknown as TuFolder,
    { id: 'f-plan', parent_id: 'f-co', title: '기획', sort_key: 'B', color: 'teal', deleted_at: null } as unknown as TuFolder,
    { id: 'f-q4', parent_id: 'f-plan', title: 'Q4', sort_key: 'C', color: 'purple', deleted_at: null } as unknown as TuFolder,
    { id: 'f-del-p', parent_id: null, title: '삭제됨', sort_key: 'D', color: 'slate', deleted_at: STAMP } as unknown as TuFolder,
    { id: 'f-orphan', parent_id: 'f-del-p', title: '하위만 생존', sort_key: 'E', color: 'green', deleted_at: null } as unknown as TuFolder,
    { id: 'f-cyc-a', parent_id: 'f-cyc-b', title: 'A', sort_key: 'F', color: 'indigo', deleted_at: null } as unknown as TuFolder,
    { id: 'f-cyc-b', parent_id: 'f-cyc-a', title: 'B', sort_key: 'G', color: 'indigo', deleted_at: null } as unknown as TuFolder,
    { id: 'f-blank', parent_id: null, title: '   ', sort_key: 'H', color: 'slate', deleted_at: null } as unknown as TuFolder,
  ];
  assert.deepEqual(folderDisplayLabels('f-co', nestedFolders), { leaf: '회사', path: '회사' });
  assert.deepEqual(folderDisplayLabels('f-plan', nestedFolders), { leaf: '기획', path: '회사 › 기획' });
  assert.deepEqual(folderDisplayLabels('f-q4', nestedFolders), { leaf: 'Q4', path: '회사 › 기획 › Q4' });
  assert.deepEqual(folderDisplayLabels('f-orphan', nestedFolders), { leaf: '하위만 생존', path: '하위만 생존' });
  assert.deepEqual(folderDisplayLabels('f-cyc-a', nestedFolders), { leaf: 'A', path: 'B › A' });
  assert.equal(folderDisplayLabels('f-del-p', nestedFolders), null);
  assert.equal(folderDisplayLabels('f-blank', nestedFolders), null);
  assert.equal(folderDisplayLabels(null, nestedFolders), null);
  assert.equal(folderOpenLabel('회사'), '회사 폴더 열기');
  assert.equal(folderOpenLabel('회사 › 기획'), '회사 › 기획 폴더 열기');
});

test('Round 2 UI, CSS & contrast: now-line above blocks, nested folder leaf vs full path, 폴더 열기 ›, PC custom tooltip (mouse+focus), dark 4.5:1', () => {
  const fCo = { id: 'f-co', parent_id: null, title: '회사', sort_key: 'A', color: 'indigo', deleted_at: null } as unknown as TuFolder;
  const fPlan = { id: 'f-plan', parent_id: 'f-co', title: '기획', sort_key: 'B', color: 'teal', deleted_at: null } as unknown as TuFolder;
  const folders = [fCo, fPlan];

  const t60 = mkTask('r2-60', '로드맵 회의', { do_time: '09:00', folder_id: 'f-plan', own_values: { duration: '1시간' } });
  const t45 = mkTask('r2-45', '초안 리뷰', { do_time: '11:00', folder_id: 'f-plan', own_values: { duration: '45분' } });
  const t30 = mkTask('r2-30', '짧은 체크', { do_time: '12:00', folder_id: 'f-plan', own_values: { duration: '30분' } });
  const tNone = mkTask('r2-none', '개인 메모', { do_time: '13:00', folder_id: null, own_values: { duration: '1시간' } });
  // 2 overlapping 60m blocks at 15:00 -> lanes = 2 -> time hidden, leaf folder kept
  const tOvA = mkTask('r2-ov-a', '겹침 A', { do_time: '15:00', folder_id: 'f-plan', own_values: { duration: '1시간' } });
  const tOvB = mkTask('r2-ov-b', '겹침 B', { do_time: '15:00', folder_id: 'f-co', own_values: { duration: '1시간' } });
  // 3 overlapping 60m blocks at 17:00 -> lanes = 3 -> both time and folder hidden
  const tTriA = mkTask('r2-tri-a', '삼중 A', { do_time: '17:00', folder_id: 'f-plan', own_values: { duration: '1시간' } });
  const tTriB = mkTask('r2-tri-b', '삼중 B', { do_time: '17:00', folder_id: 'f-plan', own_values: { duration: '1시간' } });
  const tTriC = mkTask('r2-tri-c', '삼중 C', { do_time: '17:00', folder_id: 'f-plan', own_values: { duration: '1시간' } });

  const tasks = [t60, t45, t30, tNone, tOvA, tOvB, tTriA, tTriB, tTriC];
  const store = fakeStore(tasks, [], folders);

  // Phone blocks
  const mobHtml = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, openFolder: () => {}, nowMinutes: 10 * 60,
  })).replace(/<!-- -->/g, '');
  const mobBlock = (id: string) => {
    const at = mobHtml.indexOf(`data-v4-tt-block="${id}"`);
    assert.ok(at >= 0, `missing phone block ${id}`);
    return mobHtml.slice(at, mobHtml.indexOf('</div>', at));
  };
  assert.ok(mobBlock('r2-60').includes('>기획</span>') && !mobBlock('r2-60').includes('회사 › 기획</span>') && !mobBlock('r2-60').includes('data-v4-tt-time'), '12/12: card body omits the start time shown on the axis');
  assert.ok(mobBlock('r2-45').includes('>기획</span>') && !mobBlock('r2-45').includes('data-v4-tt-time'), '12/12: card body omits the start time shown on the axis');
  assert.ok(!mobBlock('r2-30').includes('data-v4-tt-folder') && !mobBlock('r2-30').includes('data-v4-tt-time'), '12/12: card body omits the start time shown on the axis');
  assert.ok(!mobBlock('r2-none').includes('data-v4-tt-folder') && !mobBlock('r2-none').includes('폴더 없음'), 'Phone no folder: left empty');
  assert.ok(mobBlock('r2-ov-a').includes('>기획</span>') && !mobBlock('r2-ov-a').includes('data-v4-tt-time'), '12/12: card body omits the start time shown on the axis');
  assert.ok(!mobBlock('r2-tri-a').includes('data-v4-tt-folder') && !mobBlock('r2-tri-a').includes('data-v4-tt-time'), 'Phone 3-lane overlap: hides time and folder');
  assert.ok(mobBlock('r2-60').includes('09:00–10:00') && mobBlock('r2-45').includes('11:00–11:45') && mobBlock('r2-30').includes('12:00–12:30'), 'accessible names retain all three full intervals');
  // Phone block sheet: full nested path + '○○ 폴더 열기 ›', and empty when no folder
  const mobSheetNested = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, openFolder: () => {}, nowMinutes: 10 * 60,
    initialSheet: { kind: 'block', key: 'r2-30' },
  })).replace(/<!-- -->/g, '');
  assert.ok(mobSheetNested.includes('data-v4-tt-sheet-folder="f-plan"') && mobSheetNested.includes('<span>회사 › 기획 폴더 열기</span>'));
  const mobSheetNone = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, openFolder: () => {}, nowMinutes: 10 * 60,
    initialSheet: { kind: 'block', key: 'r2-none' },
  })).replace(/<!-- -->/g, '');
  assert.ok(!mobSheetNone.includes('data-v4-tt-sheet-folder') && !mobSheetNone.includes('폴더 없음'), 'no-folder block sheet leaves folder area empty');

  // PC blocks, popover, and custom tooltip
  const pcHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 10 * 60,
    initialPref: { view: 'day', folded: false }, initialHoverTipKey: 'r2-30', onOpenFolder: () => {},
  })).replace(/<!-- -->/g, '');
  const pcBlk = (id: string) => {
    const at = pcHtml.indexOf(`data-v4-time-block="${id}"`);
    assert.ok(at >= 0, `missing PC block ${id}`);
    return pcHtml.slice(at, pcHtml.indexOf('</button>', at));
  };
  const pcBlkInner = (id: string) => {
    const raw = pcBlk(id);
    return raw.slice(raw.indexOf('>') + 1);
  };
  assert.ok(pcBlkInner('r2-60').includes('<span class="blockFolderLine" data-v4-block-folder="">기획</span>') && !pcBlkInner('r2-60').includes('09:00') && !pcBlkInner('r2-60').includes('09:00–10:00'), '12/12: card body omits the start time shown on the axis');
  assert.ok(pcBlkInner('r2-45').includes('<span class="blockFolderLine" data-v4-block-folder="">기획</span>') && !pcBlkInner('r2-45').includes('11:00') && !pcBlkInner('r2-45').includes('11:00–11:45'), '12/12: card body omits the start time shown on the axis');
  assert.ok(!pcBlkInner('r2-30').includes('data-v4-block-folder') && !pcBlkInner('r2-30').includes('12:00') && !pcBlkInner('r2-30').includes('12:00–12:30'), '12/12: card body omits the start time shown on the axis');
  assert.ok(pcBlkInner('r2-ov-a').includes('data-v4-block-folder=""') && !pcBlkInner('r2-ov-a').includes('15:00') && !pcBlkInner('r2-ov-a').includes('15:00–16:00'), '12/12: card body omits the start time shown on the axis');
  assert.ok(!pcBlkInner('r2-tri-a').includes('data-v4-block-folder') && !pcBlkInner('r2-tri-a').includes('17:00') && !pcBlkInner('r2-tri-a').includes('17:00–18:00'), '12/12: card body omits the start time shown on the axis');
  assert.ok(!pcBlk('r2-30').includes('title='), 'PC block removes native title attribute');
  assert.ok(pcBlk('r2-30').includes('aria-describedby="v4-block-tip-r2-30"'), 'focused/hovered PC block links custom tooltip via aria-describedby');
  assert.ok(pcHtml.includes('id="v4-block-tip-r2-30" role="tooltip" data-v4-block-tooltip="r2-30"') && pcHtml.includes('<span>회사 › 기획</span>'), 'PC custom tooltip shows full nested path');

  // PC custom tooltip for no-folder block omits folder row
  const pcTipNone = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 10 * 60,
    initialPref: { view: 'day', folded: false }, initialHoverTipKey: 'r2-none', onOpenFolder: () => {},
  })).replace(/<!-- -->/g, '');
  assert.ok(pcTipNone.includes('data-v4-block-tooltip="r2-none"') && !pcTipNone.includes('data-v4-tooltip-folder'), 'PC tooltip omits folder row when no folder');

  // PC popover top button shows full nested path + '폴더 열기 ›'
  const pcPopNested = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 10 * 60,
    initialPref: { view: 'day', folded: false }, initialPopoverTaskId: 'r2-60', onOpenFolder: () => {},
  })).replace(/<!-- -->/g, '');
  assert.ok(pcPopNested.includes('data-v4-pop-folder="f-plan"') && pcPopNested.includes('<span>회사 › 기획 폴더 열기</span>'));

  // PC source wires both mouse hover and keyboard focus for custom tooltip
  const pcSrc = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(pcSrc.includes('onMouseEnter={() => setHoveredKey(item.id)}'));
  assert.ok(pcSrc.includes('onMouseLeave={() => setHoveredKey(k => (k === item.id ? null : k))}'));
  assert.ok(pcSrc.includes('onFocus={() => setHoveredKey(item.id)}'));
  assert.ok(pcSrc.includes('onBlur={() => setHoveredKey(k => (k === item.id ? null : k))}'));

  // CSS invariants: now-line above blocks, 1.5px, bg 1px box-shadow, dark desaturated red token, dot on grid line, container queries
  const mobCss = fs.readFileSync(path.join(__dirname, 'MobileTimetable.module.css'), 'utf8');
  const pcCss = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8');
  const v4Css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  assert.ok(v4Css.includes('--v4-now: #c0261a;') && v4Css.includes('--v4-now: #e06c65;'), 'light & dark desaturated red now-line tokens');
  assert.ok(mobCss.includes('.now { position: absolute; left: 0; right: 0; height: 1.5px; background: color-mix(in srgb, var(--tt-now) 55%, transparent); transform: translateY(-0.75px); z-index: 4; pointer-events: none; }'));
  assert.ok(mobCss.includes('.now::before { content: ""; position: absolute; left: -3.5px; top: 50%; transform: translateY(-50%); width: 7px; height: 7px; border-radius: 50%; background: var(--tt-now); box-shadow: 0 0 0 1px var(--v4-bg); }'));
  assert.ok(mobCss.includes('@container (max-width: 159px)') && mobCss.includes('@container (max-width: 109px)'));
  assert.ok(pcCss.includes('@container (max-width: 159px)') && pcCss.includes('@container (max-width: 109px)'));
  assert.ok(/\.nowl::before \{[^}]*left:\s*-3\.5px;[^}]*box-shadow:\s*0 0 0 1px var\(--v4-bg, #fff\);/.test(pcCss));

  // WCAG 2.1 contrast check (>= 4.5:1) for light & dark folder text and dark desaturated now-line
  const relLum = (hex: string) => {
    const ch = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const hslSat = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    return max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  };
  assert.ok(contrast('#b4b4be', '#1b1b21') >= 4.5, 'dark folder text contrast >= 4.5:1 on dark block surface');
  assert.ok(contrast('#5b5c66', '#f3f3f5') >= 4.5, 'light folder text contrast >= 4.5:1 on light block surface');
  assert.ok(contrast('#e06c65', '#1b1b21') >= 4.5, 'dark now-line contrast >= 4.5:1 on dark block surface');
  assert.ok(hslSat('#e06c65') < hslSat('#ff8a7a'), 'dark now-line red is desaturated relative to --v4-red');
});

test('Round 3 FIX 1: 5-min snap, resize handle, and ±5m chips apply ONLY to time blocks (not main or repeat) on phone & PC', () => {
  const mainTask = mkTask('r3-main', '대표 시각 할 일', { do_time: '09:00', own_values: { duration: '1시간' } });
  const blk = mkBlock('r3-main', TODAY, 14 * 60, 45);
  const rep: TuRepeat = {
    id: newRepeatId(), title: '매일 운동', memo: null, folder_id: null, time: '18:00', checklist: [],
    rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' }, notify_off: false,
    stopped_on: null, prev_repeat_id: null, goal: null, seq: 1, created_at: STAMP, updated_at: STAMP,
    deleted_at: null, ext: {}, delete_batch: null, origin: null, groups: {},
  };
  const repKey = `rep|${rep.id}|${TODAY}`;
  const blkKey = `blk|${blk.id}`;
  const store = fakeStore([mainTask], [blk]);

  // Phone grid: resize handle ONLY on time block (`blk|...`), never on main slot or repeat occurrence
  const gridHtml = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks: [mainTask], repeats: [rep], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 10 * 60,
  })).replace(/<!-- -->/g, '');
  assert.ok(gridHtml.includes(`data-v4-tt-resize="${blkKey}"`), 'phone time block has bottom resize handle');
  assert.ok(!gridHtml.includes('data-v4-tt-resize="r3-main"'), 'phone representative time block has NO resize handle');
  assert.ok(!gridHtml.includes(`data-v4-tt-resize="${repKey}"`), 'phone repeat occurrence has NO resize handle');

  // The menu has no length chips. The shared time picker keeps ±5분 ONLY on a time block.
  const menuBlock = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks: [mainTask], repeats: [rep], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 10 * 60, initialSheet: { kind: 'block', key: blkKey },
  })).replace(/<!-- -->/g, '');
  assert.doesNotMatch(menuBlock, /data-v4-tt-adj/);

  const menuMain = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks: [mainTask], repeats: [rep], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 10 * 60, initialSheet: { kind: 'block', key: 'r3-main' },
  })).replace(/<!-- -->/g, '');
  assert.doesNotMatch(menuMain, /data-v4-tt-adj/);

  // A repeat keeps the existing one-round time action.
  const menuRep = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks: [mainTask], repeats: [rep], occurrences: [], paused: new Set(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 10 * 60, initialSheet: { kind: 'block', key: repKey },
  })).replace(/<!-- -->/g, '');
  assert.doesNotMatch(menuRep, /data-v4-tt-adj/);
  const { BlockWhenSheet } = req('./BlockWhenSheet') as typeof import('./BlockWhenSheet');
  const when = (key: string) => renderToStaticMarkup(React.createElement(BlockWhenSheet, {
    store: { ...store, getFolders: () => [], getRepeats: () => [rep] }, target: { key, day: TODAY }, today: TODAY, close: () => {},
  }));
  const sheetBlock = when(blkKey), sheetMain = when(mainTask.id), sheetRep = when(repKey);
  assert.match(sheetBlock, /이 칸만 바뀌어요/);
  assert.match(sheetRep, /이번 회차만 바뀌어요/);
  assert.ok(sheetBlock.includes('data-v4-tt-adj="len:-5"') && sheetBlock.includes('data-v4-tt-adj="len:5"'), 'block sheet has ±5분 chips');
  assert.ok(sheetMain.includes('data-v4-tt-adj="len:-30"') && sheetMain.includes('data-v4-tt-adj="len:30"'), 'main sheet keeps ±30분 chips');
  assert.ok(!sheetMain.includes('data-v4-tt-adj="len:-5"') && !sheetMain.includes('data-v4-tt-adj="len:5"'), 'main sheet has NO ±5분 chips');
  assert.ok(sheetRep.includes('data-v4-tt-adj="len:-30"') && sheetRep.includes('data-v4-tt-adj="len:30"'), 'repeat sheet keeps ±30분 chips');
  assert.ok(!sheetRep.includes('data-v4-tt-adj="len:-5"') && !sheetRep.includes('data-v4-tt-adj="len:5"'), 'repeat sheet has NO ±5분 chips');

  // Phone & PC source invariants: 5-min snap gated to time blocks; 30-min dragStartMinutes / STEP_MINUTES for main & repeat
  const mobSrc = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(mobSrc.includes('const isBlockSlot = p.subject.kind === \'task\' && !!p.subject.block;'));
  assert.ok(mobSrc.includes(': dragStartMinutes(p.lastY, grid.getBoundingClientRect().top, p.grab, p.info, live.current.startHour);'));
  const pcSrc = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(pcSrc.includes('const snapStep = isBlock ? BLOCK_SNAP_MINUTES : STEP_MINUTES;'), 'PC drag uses 5-min snap for blocks, 30-min for main & repeat');
  assert.ok(pcSrc.includes('blockedBandStartMinutes(activeDragDur, drag?.isBlock ? BLOCK_SNAP_MINUTES : STEP_MINUTES)'));
});

test('Round 3 P3(a,c,d,e): subtask clear and place like any task (B 1단계), 5-min default rounding, paused ongoing move/delete allowed, promotion carries over duration + undo', async () => {
  await withRealStore(async store => {
    const parentId = newTaskId();
    const subId = newTaskId();
    await store.putTask(parentId, { title: '상위 일', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'A', folder_id: null, parent_id: null });
    await store.putTask(subId, { title: '하위 일', do_unit: 'none', do_date: null, do_time: null, sort_key: 'A1', folder_id: null, parent_id: parentId });
    await store.flush();
    // Give subtask its own date & time (own-dated subtask block)
    await store.commitOps([{
      kind: 'task.move', id: subId, opId: newOpId(), at: CLOCK, base: store.getTask(subId)!.seq, today: TODAY,
      to: { do_unit: 'day', do_date: TODAY, do_time: '11:00' }, sort_key: 'A1',
    }]);
    await store.flush();

    // P3(a) → B 1단계: a subtask clears its time and takes time blocks like any task (built here, not committed)
    const subClear = buildRemoveTaskSlot(store, subId, { kind: 'main', day: TODAY }, TODAY);
    assert.ok(subClear.ok && subClear.ops.length === 1 && subClear.ops[0].kind === 'task.move' && subClear.ops[0].to.do_time === null, 'clears its own time, keeps its day');
    const subPlace = buildPlaceTaskSlot(store, subId, TODAY, 12 * 60, TODAY);
    assert.ok(subPlace.ok && subPlace.slotKind === 'block', 'one more slot is a time block');
    const subOther = buildPlaceTaskSlot(store, subId, TOMORROW, 19 * 60, TODAY, { minutes: 60 });
    assert.ok(subOther.ok && subOther.ops[0].kind === 'block.put' && subOther.ops[0].day === TOMORROW, 'on another day too');
    assert.equal(actions.ttClearTime(store, { kind: 'task', task: store.getTask(subId)! }, TODAY, TODAY).ok, true);
    assert.equal(store.getTask(subId)!.do_time, '11:00:00', 'subtask time unchanged');

    // P3(c): default block minutes rounded to 5-min increments (17분 -> 15분, 18분 -> 20분, 2분 -> 5분)
    const odd17 = newTaskId(), odd18 = newTaskId(), odd2 = newTaskId();
    await store.putTask(odd17, { title: '17분 일', do_unit: 'week', do_date: '2026-11-30', do_time: null, sort_key: 'B1', folder_id: null, parent_id: null });
    await store.putTask(odd18, { title: '18분 일', do_unit: 'week', do_date: '2026-11-30', do_time: null, sort_key: 'B2', folder_id: null, parent_id: null });
    await store.putTask(odd2, { title: '2분 일', do_unit: 'week', do_date: '2026-11-30', do_time: null, sort_key: 'B3', folder_id: null, parent_id: null });
    await store.flush();
    await store.commitOps([
      { kind: 'task.set', group: 'extra', id: odd17, opId: newOpId(), at: CLOCK, base: store.getTask(odd17)!.seq, value: { own_values: { duration: '17분' } } },
      { kind: 'task.set', group: 'extra', id: odd18, opId: newOpId(), at: CLOCK, base: store.getTask(odd18)!.seq, value: { own_values: { duration: '18분' } } },
      { kind: 'task.set', group: 'extra', id: odd2, opId: newOpId(), at: CLOCK, base: store.getTask(odd2)!.seq, value: { own_values: { duration: '2분' } } },
    ]);
    await store.flush();
    const r17 = buildPlaceTaskSlot(store, odd17, TODAY, 9 * 60, TODAY);
    const r18 = buildPlaceTaskSlot(store, odd18, TODAY, 10 * 60, TODAY);
    const r2 = buildPlaceTaskSlot(store, odd2, TODAY, 11 * 60, TODAY);
    assert.ok(r17.ok && r17.ops[0].kind === 'block.put' && r17.ops[0].minutes === 15, '17분 rounds to 15분');
    assert.ok(r18.ok && r18.ops[0].kind === 'block.put' && r18.ops[0].minutes === 20, '18분 rounds to 20분');
    assert.ok(r2.ok && r2.ops[0].kind === 'block.put' && r2.ops[0].minutes === 5, '2분 clamps to 5분');

    // P3(d): paused 하는 중 — new block refused, existing block CAN move and delete (+ undo)
    const ogId = newTaskId();
    await store.putTask(ogId, { title: '멈춘 강의', do_unit: 'none', do_date: null, do_time: null, sort_key: 'C1', folder_id: null, parent_id: null });
    await store.flush();
    const ogBlkId = newTimeBlockId();
    await store.commitOps([{ kind: 'block.put', id: ogBlkId, opId: newOpId(), at: CLOCK, target: 'task', targetId: ogId, day: TODAY, start: 10 * 60, minutes: 45 }]);
    await store.flush();
    // Simulate paused 하는 중 state via fake store view AND direct command test
    const pausedTask = { ...store.getTask(ogId)!, ext: PAUSED_OG } as TuTask;
    const ogBlk = store.getTimeBlocks!().find(b => b.id === ogBlkId)!;
    const pausedStore = { ...store, getTask: (id: string) => (id === ogId ? pausedTask : store.getTask(id)), getTasks: () => store.getTasks().map(t => (t.id === ogId ? pausedTask : t)) };
    assert.equal(isOrphanBlock(pausedTask, ogBlk), false, 'paused 하는 중 existing block is not an orphan');
    const newOnPaused = buildPlaceTaskSlot(pausedStore, ogId, TODAY, 14 * 60, TODAY);
    assert.equal(newOnPaused.ok, false);
    if (!newOnPaused.ok) assert.equal(newOnPaused.reason, 'paused', 'new block on paused 하는 중 is refused');
    const moveOnPaused = buildMoveTimeBlock(pausedStore, ogBlk, TOMORROW, 13 * 60 + 5);
    assert.equal(moveOnPaused.ok, true, 'existing block on paused 하는 중 can move');
    if (moveOnPaused.ok) {
      await store.commitOps(moveOnPaused.ops);
      await store.flush();
      const movedBlk = store.getTimeBlocks!().find(b => b.id === ogBlkId)!;
      assert.deepEqual([movedBlk.day, movedBlk.start_min], [TOMORROW, 13 * 60 + 5]);
      const rmOnPaused = buildRemoveTaskSlot(pausedStore, ogId, { kind: 'block', block: movedBlk }, TODAY);
      assert.equal(rmOnPaused.ok, true, 'existing block on paused 하는 중 can be removed');
      if (rmOnPaused.ok) {
        await store.commitOps(rmOnPaused.ops);
        await store.flush();
        assert.ok(store.getTimeBlocks!().find(b => b.id === ogBlkId)!.deleted_at);
        await store.undo({ firstOpId: rmOnPaused.ops[0].opId });
        await store.flush();
        assert.equal(store.getTimeBlocks!().find(b => b.id === ogBlkId)!.deleted_at, null);
      }
    }

    // P3(e): promotion carries over block duration to own_values.duration (preserving other extras like place) + single undo
    const promoId = newTaskId();
    await store.putTask(promoId, { title: '발표 준비', do_unit: 'day', do_date: TODAY, do_time: '09:00', sort_key: 'D1', folder_id: null, parent_id: null });
    await store.flush();
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id: promoId, opId: newOpId(), at: CLOCK, base: store.getTask(promoId)!.seq,
      value: { own_values: { place: '강남역', duration: '30분' } },
    }]);
    await store.flush();
    const pBlk = buildPlaceTaskSlot(store, promoId, TODAY, 15 * 60, TODAY, { forceBlock: true, minutes: 90 });
    assert.equal(pBlk.ok, true);
    if (!pBlk.ok) return;
    await store.commitOps(pBlk.ops);
    await store.flush();
    const rmPromo = buildRemoveTaskSlot(store, promoId, { kind: 'main', day: TODAY }, TODAY);
    assert.equal(rmPromo.ok, true);
    if (!rmPromo.ok) return;
    assert.deepEqual(rmPromo.ops.map(o => o.kind), ['task.move', 'task.set', 'block.delete']);
    await store.commitOps(rmPromo.ops);
    await store.flush();
    assert.equal(store.getTask(promoId)!.do_time, '15:00:00');
    assert.deepEqual(readExtra(store.getTask(promoId)!.own_values), { place: '강남역', duration: '1시간 30분' }, 'carries over 90m and preserves place');
    await store.undo({ firstOpId: rmPromo.ops[0].opId });
    await store.flush();
    assert.equal(store.getTask(promoId)!.do_time, '09:00:00');
    assert.deepEqual(readExtra(store.getTask(promoId)!.own_values), { place: '강남역', duration: '30분' }, 'one undo restores original duration & place');
    assert.equal(store.getTimeBlocks!().find(b => b.id === pBlk.blockId)!.deleted_at, null, 'one undo restores promoted block');

    // Time-goal task does not emit task.set(extra) on promotion
    const goalId = newTaskId();
    await store.putTask(goalId, { title: '집중 독서', do_unit: 'day', do_date: TODAY, do_time: '08:00', sort_key: 'D2', folder_id: null, parent_id: null });
    await store.flush();
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id: goalId, opId: newOpId(), at: CLOCK, base: store.getTask(goalId)!.seq,
      value: { own_values: { goal: { target: 40, unit: '분' } } },
    }]);
    await store.flush();
    const gBlk = buildPlaceTaskSlot(store, goalId, TODAY, 16 * 60, TODAY, { forceBlock: true, minutes: 60 });
    assert.equal(gBlk.ok, true);
    if (gBlk.ok) { await store.commitOps(gBlk.ops); await store.flush(); }
    const rmGoal = buildRemoveTaskSlot(store, goalId, { kind: 'main', day: TODAY }, TODAY);
    assert.equal(rmGoal.ok, true);
    if (rmGoal.ok) assert.deepEqual(rmGoal.ops.map(o => o.kind), ['task.move', 'block.delete'], 'time-goal task keeps goal untouched');

    // Round 4 FIX 1: unparseable free-text duration ("1~2시간 정도") is preserved on promotion; empty duration is filled
    const freeId = newTaskId();
    await store.putTask(freeId, { title: '자료 조사', do_unit: 'day', do_date: TODAY, do_time: '09:00', sort_key: 'D3', folder_id: null, parent_id: null });
    await store.flush();
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id: freeId, opId: newOpId(), at: CLOCK, base: store.getTask(freeId)!.seq,
      value: { own_values: { place: '도서관', duration: '1~2시간 정도' } },
    }]);
    await store.flush();
    const fBlk = buildPlaceTaskSlot(store, freeId, TODAY, 14 * 60, TODAY, { forceBlock: true, minutes: 35 });
    assert.equal(fBlk.ok, true);
    if (fBlk.ok) { await store.commitOps(fBlk.ops); await store.flush(); }
    const rmFree = buildRemoveTaskSlot(store, freeId, { kind: 'main', day: TODAY }, TODAY);
    assert.equal(rmFree.ok, true);
    if (rmFree.ok) {
      assert.deepEqual(rmFree.ops.map(o => o.kind), ['task.move', 'block.delete'], 'free-text duration emits no task.set');
      await store.commitOps(rmFree.ops);
      await store.flush();
      assert.equal(store.getTask(freeId)!.do_time, '14:00:00');
      assert.deepEqual(readExtra(store.getTask(freeId)!.own_values), { place: '도서관', duration: '1~2시간 정도' }, 'free-text duration stays intact');
      await store.undo({ firstOpId: rmFree.ops[0].opId });
      await store.flush();
      assert.equal(store.getTask(freeId)!.do_time, '09:00:00');
      assert.deepEqual(readExtra(store.getTask(freeId)!.own_values), { place: '도서관', duration: '1~2시간 정도' });
    }

    const emptyDurId = newTaskId();
    await store.putTask(emptyDurId, { title: '짧은 회의', do_unit: 'day', do_date: TODAY, do_time: '10:00', sort_key: 'D4', folder_id: null, parent_id: null });
    await store.flush();
    const eBlk = buildPlaceTaskSlot(store, emptyDurId, TODAY, 15 * 60, TODAY, { forceBlock: true, minutes: 45 });
    assert.equal(eBlk.ok, true);
    if (eBlk.ok) { await store.commitOps(eBlk.ops); await store.flush(); }
    const rmEmpty = buildRemoveTaskSlot(store, emptyDurId, { kind: 'main', day: TODAY }, TODAY);
    assert.equal(rmEmpty.ok, true);
    if (rmEmpty.ok) {
      assert.deepEqual(rmEmpty.ops.map(o => o.kind), ['task.move', 'task.set', 'block.delete'], 'empty duration fills promoted block length');
      await store.commitOps(rmEmpty.ops);
      await store.flush();
      assert.deepEqual(readExtra(store.getTask(emptyDurId)!.own_values), { duration: '45분' });
      await store.undo({ firstOpId: rmEmpty.ops[0].opId });
      await store.flush();
      assert.equal(store.getTask(emptyDurId)!.own_values, null);
    }
  });
});

test('Round 3 P3(b): overdue, continue-day and detach moves drop the time blocks of the day they leave in the same command (+ undo); nesting keeps them (B 1단계)', async () => {
  await withRealStore(async store => {
    const yesterday = '2026-12-01';

    // 1. overdueMoveOps: moving yesterday task to today drops yesterday's time block + undo restores both
    const ovId = newTaskId(), ovBlkId = newTimeBlockId();
    await store.putTask(ovId, { title: '밀린 일', do_unit: 'day', do_date: yesterday, do_time: '09:00', sort_key: 'A1', folder_id: null, parent_id: null });
    await store.flush();
    await store.commitOps([{ kind: 'block.put', id: ovBlkId, opId: newOpId(), at: CLOCK, target: 'task', targetId: ovId, day: yesterday, start: 15 * 60, minutes: 30 }]);
    await store.flush();
    const ovOps = overdueMoveOps(store.getTask(ovId)!, { do_unit: 'day', do_date: TODAY, do_time: '09:00' }, TODAY, store.getTimeBlocks!());
    assert.deepEqual(ovOps.map(o => o.kind), ['task.move', 'block.delete']);
    await store.commitOps(ovOps);
    await store.flush();
    assert.equal(store.getTask(ovId)!.do_date, TODAY);
    assert.ok(store.getTimeBlocks!().find(b => b.id === ovBlkId)!.deleted_at, 'overdue move drops old-day block');
    await store.undo({ firstOpId: ovOps[0].opId });
    await store.flush();
    assert.equal(store.getTask(ovId)!.do_date, yesterday);
    assert.equal(store.getTimeBlocks!().find(b => b.id === ovBlkId)!.deleted_at, null, 'overdue undo restores block');

    // 2. continueOps: continuing today task to tomorrow drops today's time block + undo restores both
    const contId = newTaskId(), contBlkId = newTimeBlockId();
    await store.putTask(contId, { title: '이어 할 일', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'A2', folder_id: null, parent_id: null });
    await store.flush();
    await store.commitOps([
      { kind: 'task.set', group: 'done', id: contId, opId: newOpId(), at: CLOCK, base: store.getTask(contId)!.seq, value: { status: 'open', percent: 40, done_on: null } },
      { kind: 'block.put', id: contBlkId, opId: newOpId(), at: CLOCK, target: 'task', targetId: contId, day: TODAY, start: 14 * 60, minutes: 60 },
    ]);
    await store.flush();
    const contOps = continueOps(store.getTask(contId)!, { do_unit: 'day', do_date: TOMORROW, do_time: null }, TODAY, null, CLOCK, store.getTimeBlocks!());
    assert.deepEqual(contOps.map(o => o.kind), ['task.move', 'record.put', 'block.delete']);
    await store.commitOps(contOps);
    await store.flush();
    assert.equal(store.getTask(contId)!.do_date, TOMORROW);
    const trace = store.getDayRecords(contId).find(r => r.day === TODAY && !r.deleted_at)!;
    assert.equal(trace.percent, 40);
    assert.equal(trace.moved_to, TOMORROW);
    assert.ok(store.getTimeBlocks!().find(b => b.id === contBlkId)!.deleted_at, 'continue move drops old-day block');
    await store.undo({ firstOpId: contOps[0].opId });
    await store.flush();
    assert.deepEqual(store.getHeld(), [], 'the server accepted the whole undo');
    assert.equal(store.getTask(contId)!.percent, 40);
    assert.ok(!store.getDayRecords(contId).some(r => r.day === TODAY && !r.deleted_at));
    assert.equal(store.getTask(contId)!.do_date, TODAY);
    assert.equal(store.getTimeBlocks!().find(b => b.id === contBlkId)!.deleted_at, null, 'continue undo restores block');

    // 3. line-kind.ts nestTask & detachTo: B 1단계 — a subtask keeps its time blocks, so nesting keeps them; detaching to another day drops that day's
    const pId = newTaskId(), childCandidate = newTaskId(), nestBlkId = newTimeBlockId();
    await store.putTask(pId, { title: '위 할 일', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'B1', folder_id: null, parent_id: null });
    await store.putTask(childCandidate, { title: '아래로 갈 일', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'B2', folder_id: null, parent_id: null });
    await store.flush();
    await store.commitOps([{ kind: 'block.put', id: nestBlkId, opId: newOpId(), at: CLOCK, target: 'task', targetId: childCandidate, day: TODAY, start: 16 * 60, minutes: 30 }]);
    await store.flush();
    const nestOps = nestTask(store, store.getTask(childCandidate)!, pId, TODAY);
    assert.ok(!nestOps.some(o => o.kind === 'block.delete'), 'nestTask keeps blocks when becoming a subtask (B 1단계)');
    await store.commitOps(nestOps);
    await store.flush();
    assert.equal(store.getTask(childCandidate)!.parent_id, pId);
    assert.equal(store.getTimeBlocks!().find(b => b.id === nestBlkId)!.deleted_at, null);
    await store.undo({ firstOpId: nestOps[0].opId });
    await store.flush();
    assert.equal(store.getTask(childCandidate)!.parent_id, null);
    assert.equal(store.getTimeBlocks!().find(b => b.id === nestBlkId)!.deleted_at, null, 'the block is still there after undo');
    // detachTo also drops blocks not allowed on destination day
    const detachOps = detachTo(store, store.getTask(childCandidate)!, { do_unit: 'day', do_date: TOMORROW, do_time: null }, TODAY);
    assert.ok(detachOps.some(o => o.kind === 'block.delete' && o.id === nestBlkId), 'detachTo drops stale day block');

    // 4. organize.ts nestUnderOps + organizeStep + organizeUndoPlan: B 1단계 — nesting keeps the time blocks; organize undo leaves them
    const orgTarget = newTaskId(), orgItem = newTaskId(), orgBlkId = newTimeBlockId();
    await store.putTask(orgTarget, { title: '정리 부모', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'C1', folder_id: null, parent_id: null });
    await store.putTask(orgItem, { title: '정리 하위 후보', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'C2', folder_id: null, parent_id: null });
    await store.flush();
    await store.commitOps([{ kind: 'block.put', id: orgBlkId, opId: newOpId(), at: CLOCK, target: 'task', targetId: orgItem, day: TODAY, start: 17 * 60, minutes: 45 }]);
    await store.flush();
    const orgOps = nestUnderOps(store, [orgItem], orgTarget, TODAY);
    assert.ok(!orgOps.some(o => o.kind === 'block.delete'), 'nestUnderOps keeps blocks when nesting (B 1단계)');
    const step = organizeStep(store, orgOps, '정리 부모 아래에 넣었어요');
    await store.commitOps(orgOps);
    await store.flush();
    assert.equal(store.getTask(orgItem)!.parent_id, orgTarget);
    assert.equal(store.getTimeBlocks!().find(b => b.id === orgBlkId)!.deleted_at, null);
    const undoPlan = organizeUndoPlan(store, step, store.deviceId, TODAY);
    assert.ok(!undoPlan.ops.some(o => o.kind === 'block.put' || o.kind === 'block.delete'), 'nothing to put back on the block side');
    await store.commitOps(undoPlan.ops);
    await store.flush();
    assert.equal(store.getTask(orgItem)!.parent_id, null);
    assert.equal(store.getTimeBlocks!().find(b => b.id === orgBlkId)!.deleted_at, null, 'the block stays through organize and its undo');
    assert.equal(store.getTimeBlocks!().find(b => b.id === orgBlkId)!.minutes, 45);
  });
});

test('next14c 2차 B: narrow timetable block priority (제목 > 회차 > 시작 시각 > 앞 일 연결), <30m proportional height + hit expansion, 150% early drop & PC 2-overlap 4px padding', () => {
  const { blockPriorityParts, isLargeTextScale } = req('../../../../lib/flow/task-unit/compute/time-block-ui') as typeof import('../../../../lib/flow/task-unit/compute/time-block-ui');
  assert.equal(isLargeTextScale(16), false);
  assert.equal(isLargeTextScale(24), true);

  // Pure priority matrix verification (mockup B table)
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 1, device: 'phone', hasPart: true, hasTail: true }),
    { showTitle: true, showPart: true, showTime: true, showTail: true, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 45, lanes: 1, device: 'phone', hasPart: true, hasTail: true }),
    { showTitle: true, showPart: true, showTime: true, showTail: false, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 20, lanes: 1, device: 'phone', hasPart: true, hasTail: true }),
    { showTitle: true, showPart: true, showTime: false, showTail: false, inlineTime: false, expandHit: true });
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 2, device: 'phone', hasPart: true, hasTail: true }),
    { showTitle: true, showPart: true, showTime: true, showTail: false, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 3, device: 'phone', hasPart: true, hasTail: true }),
    { showTitle: true, showPart: true, showTime: false, showTail: false, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 20, lanes: 3, device: 'phone', hasPart: true, hasTail: true }),
    { showTitle: true, showPart: false, showTime: false, showTail: false, inlineTime: false, expandHit: true });

  // Phone 150%
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 1, device: 'phone', hasPart: true, hasTail: true, largeText: true }),
    { showTitle: true, showPart: true, showTime: true, showTail: false, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 45, lanes: 1, device: 'phone', hasPart: true, hasTail: true, largeText: true }),
    { showTitle: true, showPart: true, showTime: false, showTail: false, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 2, device: 'phone', hasPart: true, hasTail: true, largeText: true }),
    { showTitle: true, showPart: true, showTime: false, showTail: false, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 3, device: 'phone', hasPart: true, hasTail: true, largeText: true }),
    { showTitle: true, showPart: false, showTime: false, showTail: false, inlineTime: false, expandHit: false });

  // PC 100% & 150%
  assert.deepEqual(blockPriorityParts({ minutes: 20, lanes: 1, device: 'pc', hasPart: true, hasTail: true }),
    { showTitle: true, showPart: true, showTime: true, showTail: false, inlineTime: true, expandHit: true });
  assert.deepEqual(blockPriorityParts({ minutes: 20, lanes: 1, device: 'pc', hasPart: true, hasTail: true, largeText: true }),
    { showTitle: true, showPart: true, showTime: false, showTail: false, inlineTime: true, expandHit: true });
  assert.deepEqual(blockPriorityParts({ minutes: 45, lanes: 1, device: 'pc', hasPart: true, hasTail: true, largeText: true }),
    { showTitle: true, showPart: true, showTime: true, showTail: false, inlineTime: true, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 2, device: 'pc', hasPart: true, hasTail: true }),
    { showTitle: true, showPart: true, showTime: true, showTail: true, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 2, device: 'pc', hasPart: true, hasTail: true, largeText: true }),
    { showTitle: true, showPart: true, showTime: true, showTail: false, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 3, device: 'pc', hasPart: true, hasTail: true }),
    { showTitle: true, showPart: true, showTime: true, showTail: false, inlineTime: false, expandHit: false });
  assert.deepEqual(blockPriorityParts({ minutes: 60, lanes: 3, device: 'pc', hasPart: true, hasTail: true, largeText: true }),
    { showTitle: true, showPart: true, showTime: false, showTail: false, inlineTime: false, expandHit: false });

  // <30m visual height stays proportional to duration (not inflated to 26px)
  const t15 = mkTask('b-15', '약국 들르기', { do_time: '10:00', own_values: { duration: '15분' } });
  const tPrev = mkTask('b-prev', '냉장고 확인', { do_time: '08:00', own_values: { duration: '30분' } });
  const t60 = mkTask('b-60', '주간 장보기 정리', { do_time: '09:00', own_values: { duration: '1시간', after: 'b-prev' } });
  const b60Second = mkBlock('b-60', TODAY, 15 * 60, 60);
  const tOvA = mkTask('b-ova', '집안일 정리', { do_time: '12:00', own_values: { duration: '1시간', after: 'b-prev' } });
  const bOvASecond = mkBlock('b-ova', TODAY, 16 * 60, 20);
  const tOvB = mkTask('b-ovb', '세탁기 돌리기', { do_time: '12:00', own_values: { duration: '1시간' } });
  const tasks = [tPrev, t60, t15, tOvA, tOvB];
  const blocks = [b60Second, bOvASecond];
  const store = fakeStore(tasks, blocks, []);

  const { timed } = timetableDay({ tasks, repeats: [], occurrences: [], paused: new Set(), day: TODAY, today: TODAY, timeBlocks: blocks });
  const mobPlaced = layoutTimetable(timed, 6);
  const p15 = mobPlaced.find(p => p.key === 'b-15')!;
  assert.equal(p15.height, 16, 'phone 15m block height stays proportional (20-4=16px, not inflated)');
  const pcPlaced = layoutDayBlocks(timed.map(t => ({ ...t, id: t.key })), DEFAULT_HOUR_PX);
  assert.equal(pcPlaced.find(p => p.id === 'b-15')!.height, 14, 'PC 15m block height stays proportional');

  // Rendered Phone 100% vs 150%
  const phone100 = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 10 * 60, largeText: false,
  })).replace(/<!-- -->/g, '');
  const phone150 = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 10 * 60, largeText: true,
  })).replace(/<!-- -->/g, '');
  const pBlock = (html: string, id: string) => {
    const at = html.indexOf(`data-v4-tt-block="${id}"`);
    assert.ok(at >= 0, `missing phone block ${id}`);
    return html.slice(at, html.indexOf('</div>', at));
  };
  assert.ok(pBlock(phone100, 'b-15').includes('data-v4-short-hit="true"') && !pBlock(phone100, 'b-15').includes('data-v4-tt-time'), 'Phone <30m expands hit area and hides time');
  assert.ok(pBlock(phone100, 'blk|' + bOvASecond.id).includes('data-v4-tt-part="">2/2</span>') && !pBlock(phone100, 'blk|' + bOvASecond.id).includes('data-v4-tt-time'), 'Phone 20m keeps 2/2 part while hiding time');
  assert.ok(pBlock(phone100, 'b-60').includes('data-v4-tt-part="">1/2</span>') && pBlock(phone100, 'b-60').includes('data-v4-after-tail'), 'Phone 60m standalone 100% keeps part + time + tail');
  assert.ok(pBlock(phone150, 'b-60').includes('data-v4-tt-part="">1/2</span>') && !pBlock(phone150, 'b-60').includes('data-v4-tt-time') && !pBlock(phone150, 'b-60').includes('data-v4-after-tail'), '12/12: card body omits the start time shown on the axis');
  assert.ok(pBlock(phone150, 'b-ova').includes('data-v4-tt-part="">1/2</span>') && !pBlock(phone150, 'b-ova').includes('data-v4-tt-time'), 'Phone 60m 2-lane 150% drops time, keeps 1/2');

  // Rendered PC 100% vs 150%
  const pc100 = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 10 * 60, initialPref: { view: 'day', folded: false }, largeText: false,
  })).replace(/<!-- -->/g, '');
  const pc150 = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 10 * 60, initialPref: { view: 'day', folded: false }, largeText: true,
  })).replace(/<!-- -->/g, '');
  const cBlock = (html: string, id: string) => {
    const at = html.indexOf(`data-v4-time-block="${id}"`);
    assert.ok(at >= 0, `missing PC block ${id}`);
    return html.slice(at, html.indexOf('</button>', at));
  };
  const cBlockInner = (html: string, id: string) => {
    const raw = cBlock(html, id);
    return raw.slice(raw.indexOf('>') + 1);
  };
  assert.ok(cBlock(pc100, 'b-15').includes('data-v4-short-hit="true"') && !cBlockInner(pc100, 'b-15').includes('10:00') && !cBlockInner(pc100, 'b-15').includes('10:00–10:15'), '12/12: card body omits the start time shown on the axis');
  assert.ok(!cBlockInner(pc150, 'b-15').includes('10:00'), 'PC 15m 150% hides time');
  assert.ok(cBlock(pc100, 'b-ova').includes('data-v4-block-lanes="2"') && !cBlock(pc100, 'b-ova').includes('data-v4-large-text="true"') && cBlockInner(pc100, 'b-ova').includes('data-v4-after-tail'), 'PC 60m 2-lane 100% keeps tail and does not set large-text padding');
  assert.ok(cBlock(pc150, 'b-ova').includes('data-v4-block-lanes="2"') && cBlock(pc150, 'b-ova').includes('data-v4-large-text="true"'), 'PC 60m 2-lane 150% enables 4px vertical padding');
  assert.ok(cBlockInner(pc150, 'b-ova').includes('data-v4-block-part="">1/2</span>') && !cBlockInner(pc150, 'b-ova').includes('12:00') && !cBlockInner(pc150, 'b-ova').includes('12:00–13:00') && !cBlockInner(pc150, 'b-ova').includes('data-v4-after-tail'), '12/12: card body omits the start time shown on the axis');

  // r2 #6B: Phone 150% 3-overlap title uses 1-line ellipsis (no tClamp 2-line wrap)
  const triTasks = [
    mkTask('tri-1', '점심 도시락 싸기', { do_time: '13:00', own_values: { duration: '1시간' } }),
    mkTask('tri-2', '택배 문앞 확인', { do_time: '13:00', own_values: { duration: '1시간' } }),
    mkTask('tri-3', '가스 검침 확인', { do_time: '13:00', own_values: { duration: '1시간' } }),
  ];
  const triStore = fakeStore(triTasks, [], []);
  const phoneTri150 = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store: triStore, tasks: triTasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY, day: TODAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 10 * 60, largeText: true,
  })).replace(/<!-- -->/g, '');
  assert.ok(!pBlock(phoneTri150, 'tri-1').includes('tClamp'), 'Phone 150% 3-overlap title must stay 1-line ellipsis (no tClamp)');

  // CSS invariants: <30m hit expansion (44px phone / 36px PC), phone 2-overlap start time not hidden by @container, & PC 2-overlap 4px vertical padding 150%-only
  const mobCss = fs.readFileSync(path.join(__dirname, 'MobileTimetable.module.css'), 'utf8');
  const pcCss = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8');
  assert.ok(mobCss.includes('.shortHit::before') && mobCss.includes('min-height: 44px;'), 'phone <30m expands tap target to 44px');
  assert.ok(mobCss.includes('.tm:not([data-v4-keep-time="true"]) { display: none; }'), 'phone 60m 2-overlap start time stays visible under @container <=159px');
  assert.ok(pcCss.includes('.blockShortHit::before') && pcCss.includes('min-height: 36px;'), 'PC <30m expands tap target to 36px');
  assert.ok(pcCss.includes('.block[data-v4-block-lanes="2"][data-v4-large-text="true"]') && pcCss.includes('padding-block: 4px;'), 'PC 2-overlap vertical inner padding 4px applies ONLY at 150%');
});
