// 폰 시간표 좌우 손짓 (12/8 사용자: "모바일 시간표는 스와이프 가능해야지 않나" → 추천형 + "블록은 오래 눌러서 이동 가능한 상태가
// 되면 일자 변경할수있음되지 않나"). One rule: a gesture on the empty grid views another day; a lifted block's gesture moves
// the block. (1) the swipe's numbers (direction lock, turn distance, flick), (2) the lifted block's edge hold (0.6 s, a day per
// hold), (3) which blocks may go to another day and the saves they reuse (no new save rule): a task by the 다른 날로 옮기기
// builder (transferTasks, date + time), a time block by 이 칸만 다른 날로 (buildMoveTimeBlock), a repeat occurrence by 이번만
// 다른 날로 (detach) — each with one 되돌리기, on a real store; (4) the view's wiring.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import {
  edgeDaySide, edgeHold, pressMove, swipeAxis, swipeDayStep, swipeFollowPx, timetableDay, ttDayShort,
  TT_DAY_EDGE_PUSH_PX, TT_DAY_EDGE_PX, TT_DAY_HOLD_MS, TT_SWIPE_FLICK_PX, TT_SWIPE_FLICK_SPEED, TT_SWIPE_LOCK_PX, TT_SWIPE_RATIO, TT_SWIPE_TURN, type TtTimed,
} from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { ownDateOp } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { parseTimeMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import { newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const actions = req('./timetable-actions') as typeof import('./timetable-actions');

const DAY = '2026-12-08', LATER = '2026-12-09', EARLIER = '2026-12-07';
const hm = (time: string | null | undefined) => { const m = parseTimeMinutes(time); return m === null ? null : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

test('날 넘기기 numbers: the direction locks after 10px only when sideways is 1.5x the height; a fifth of the width or a flick turns the day', () => {
  assert.deepEqual([TT_SWIPE_LOCK_PX, TT_SWIPE_RATIO, TT_SWIPE_TURN, TT_SWIPE_FLICK_PX, TT_SWIPE_FLICK_SPEED], [10, 1.5, 0.2, 30, 0.5]);
  assert.equal(swipeAxis(6, 2), null, 'under 10px: not decided');
  assert.equal(swipeAxis(9, 0), null);
  assert.equal(swipeAxis(10, 0), 'x');
  assert.equal(swipeAxis(-15, 10), 'x', '1.5x exactly is sideways');
  assert.equal(swipeAxis(-14, 10), 'y', 'less than 1.5x: the page scrolls, the day stays');
  assert.equal(swipeAxis(3, 12), 'y');
  assert.equal(swipeAxis(12, -12), 'y', 'a diagonal is a scroll');
  // 390px phone: 78px turns the day; left (dx < 0) is the next day, right the day before (as › and ‹).
  assert.equal(swipeDayStep(-78, 0, 390), 1);
  assert.equal(swipeDayStep(78, 0, 390), -1);
  assert.equal(swipeDayStep(-77, 0.1, 390), 0, 'a slow short pull springs back');
  assert.equal(swipeDayStep(-40, -0.9, 390), 1, 'a flick of 40px at 0.9 px/ms');
  assert.equal(swipeDayStep(40, 0.6, 390), -1);
  assert.equal(swipeDayStep(-29, -2, 390), 0, 'a flick under 30px is not a turn');
  assert.equal(swipeDayStep(-40, 0.9, 390), 0, 'the hand went back the other way at the end');
  assert.equal(swipeDayStep(-40, -0.4, 390), 0, 'too slow for a flick');
  // The grid follows the finger a little (a third of the way, at most 48px).
  assert.equal(swipeFollowPx(0), 0);
  assert.equal(swipeFollowPx(-60), -21);
  assert.equal(swipeFollowPx(300), 48);
  assert.equal(swipeFollowPx(-300), -48);
});

test('끌던 블록을 옆 날로: 0.6 s at the left or right edge (44px, gone 12px toward it) turns a day, a day more for each further 0.6 s; leaving the edge starts over', () => {
  assert.deepEqual([TT_DAY_EDGE_PX, TT_DAY_EDGE_PUSH_PX, TT_DAY_HOLD_MS], [44, 12, 600]);
  // Picked up in the middle (x 200) of a 390px timetable.
  assert.equal(edgeDaySide(43, 0, 390, 200), -1);
  assert.equal(edgeDaySide(44, 0, 390, 200), 0);
  assert.equal(edgeDaySide(200, 0, 390, 200), 0);
  assert.equal(edgeDaySide(346, 0, 390, 200), 0);
  assert.equal(edgeDaySide(347, 0, 390, 200), 1);
  // 12/11: picked up near an edge and moved up or down, it stays on its day; pushed 12px further toward that edge, it goes.
  assert.equal(edgeDaySide(372, 0, 390, 365), 0);
  assert.equal(edgeDaySide(376, 0, 390, 365), 0);
  assert.equal(edgeDaySide(377, 0, 390, 365), 1);
  assert.equal(edgeDaySide(50, 0, 390, 60), 0, 'outside the edge');
  assert.equal(edgeDaySide(30, 0, 390, 365), -1, 'carried over to the other edge: back the other way');
  // The timetable's own box, not the screen's (it may not start at 0).
  assert.equal(edgeDaySide(20, 10, 400, 200), -1);
  assert.equal(edgeDaySide(380, 10, 400, 200), 1);
  let h = edgeHold(null, 1, 1000);
  assert.deepEqual(h, { hold: { side: 1, since: 1000 }, step: 0 }, 'the hold starts');
  h = edgeHold(h.hold, 1, 1599);
  assert.equal(h.step, 0, 'not yet');
  h = edgeHold(h.hold, 1, 1600);
  assert.deepEqual(h, { hold: { side: 1, since: 1600 }, step: 1 }, 'the next day; the clock starts again');
  h = edgeHold(h.hold, 1, 2200);
  assert.equal(h.step, 1, 'staying there: one more day');
  assert.deepEqual(edgeHold(h.hold, 0, 2300), { hold: null, step: 0 }, 'off the edge');
  assert.deepEqual(edgeHold({ side: 1, since: 0 }, -1, 5000), { hold: { side: -1, since: 5000 }, step: 0 }, 'the other edge starts its own hold');
  assert.equal(ttDayShort(LATER), '12/9 (수)');
  assert.equal(ttDayShort('2026-12-13'), '12/13 (일)');
  assert.equal(ttDayShort('2027-01-04'), '1/4 (월)');
});

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: '10:00:00', memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null,
  first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
} as TuTask);
const mkRepeat = (id: string, title: string): TuRepeat => ({
  id, title, memo: null, folder_id: null, time: '07:00', checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' },
  notify_off: false, stopped_on: null, prev_repeat_id: null, goal: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ext: {},
  delete_batch: null, origin: null, groups: {},
} as TuRepeat);

test('which lifted blocks may go to another day: the block sheet’s own day moves (task · 이 칸만 · 이번만), none for done, 하는 중 own time, a past repeat', () => {
  const t = mkTask('t', '세탁기 돌리기');
  const block = { id: 'b1', target_id: 't', day: DAY, start_min: 900, minutes: 60 } as unknown as NonNullable<Extract<TtTimed, { kind: 'task' }>['block']>;
  const item = (over: Partial<Extract<TtTimed, { kind: 'task' }>>, task: TuTask = t): TtTimed =>
    ({ kind: 'task', key: task.id, task, title: task.title, folderId: null, startMin: 600, durationInfo: { kind: 'none' }, done: false, slotKind: 'main', ...over }) as TtTimed;
  const kind = (it: TtTimed, day = DAY) => actions.ttDayMoveKind(it, day, DAY);
  assert.equal(kind(item({})), 'task', 'its own time: 다른 날로 옮기기');
  assert.equal(kind(item({ slotKind: 'block', block, key: 'blk|b1', slotTotal: 1 })), 'block', 'a lone time block: 이 칸만 다른 날로');
  assert.equal(kind(item({ slotKind: 'block', block, key: 'blk|b1', slotTotal: 2 })), 'block', 'one of several: only that block');
  const ongoing = { ...t, ext: { ongoing: { mode: 'active', started_on: DAY, active_since: DAY } } } as TuTask;
  assert.equal(kind(item({ slotKind: 'block', block, key: 'blk|b1' }, ongoing)), 'block', '하는 중: its blocks move one by one');
  assert.equal(kind(item({}, ongoing)), null, '하는 중 own time: not carried');
  assert.equal(kind(item({ done: true })), null, 'done');
  assert.equal(kind(item({ done: true, slotKind: 'block', block, key: 'blk|b1' }, { ...t, status: 'done' })), null);
  const rep = (done = false): TtTimed => ({ kind: 'repeat', key: 'rep|r|' + DAY, repeat: mkRepeat('r', '영양제'), day: DAY, title: '영양제', folderId: null,
    startMin: 420, durationInfo: { kind: 'none' }, done }) as unknown as TtTimed;
  assert.equal(kind(rep()), 'once', 'a repeat: 이번만 다른 날로');
  assert.equal(kind(rep(), EARLIER), null, 'a past day');
  assert.equal(kind(rep(true)), null);
});

// ---- the saves on a real store ----
const owner = 'tt-swipe-synthetic', now = Date.parse(DAY + 'T03:00:00Z');
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
async function realStore() {
  const database = memoryDatabase({ durable: true }), data = new Map<string, string>(), server = new TuMemoryBackend([owner], () => now);
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  return createTuStore({ owner, open, storage, database, autoSync: false, now: () => now, online: () => true, transport: async r => server.handle(owner, r) });
}
type Real = Awaited<ReturnType<typeof realStore>>;
const timed = (s: Real, day: string) => timetableDay({ tasks: s.getTasks(), repeats: s.getRepeats(), occurrences: s.getOccurrences(), paused: new Set(), day, today: DAY,
  timeBlocks: s.getTimeBlocks?.() }).timed;
async function apply(s: Real, res: import('./timetable-actions').TtResult) {
  assert.ok(res.ok, 'refused: ' + (!res.ok ? res.message : ''));
  if (!res.ok) throw new Error('refused');
  await s.commitOps(res.ops); await s.flush();
  assert.deepEqual(s.getHeld().map(h => h.reason), []);
  return res;
}
async function undo(s: Real, ops: TuOp[]) { await s.undo({ firstOpId: ops[0].opId }); await s.flush(); assert.deepEqual(s.getHeld().map(h => h.reason), []); }
const subjectOf = (e: TtTimed) => e.kind === 'task'
  ? { kind: 'task' as const, task: e.task, baseSeq: e.task.seq, block: e.block }
  : { kind: 'repeat' as const, repeat: e.repeat, day: e.day, occurrence: e.occurrence };

test('일반 할 일 to the next day at the dropped time: the 다른 날로 옮기기 builder (date + time), its notice; one 되돌리기 brings day and time back', async () => {
  const s = await realStore();
  try {
    const id = newTaskId();
    await s.putTask(id, { title: '세탁기 돌리기', do_unit: 'day', do_date: DAY, do_time: '10:00', sort_key: 'K1' }); await s.flush();
    const item = timed(s, DAY).find(t => t.key === id)!;
    assert.equal(actions.ttDayMoveKind(item, DAY, DAY), 'task');
    const res = actions.ttMoveDay(s, subjectOf(item), 'task', DAY, LATER, 15 * 60, DAY);
    assert.ok(res.ok);
    if (!res.ok) return;
    assert.equal(res.text, '12월 9일 15:00으로 옮겼어요');
    assert.equal(res.sub, '“세탁기 돌리기”');
    assert.ok(res.undo);
    assert.ok(res.ops.some(op => op.kind === 'task.move'), 'task.move as the list’s move');
    await apply(s, res);
    assert.deepEqual([s.getTask(id)!.do_date, hm(s.getTask(id)!.do_time)], [LATER, '15:00']);
    assert.ok(timed(s, LATER).some(t => t.key === id && t.startMin === 900), 'the block on the new day at the dropped time');
    assert.ok(!timed(s, DAY).some(t => t.key === id), 'gone from the old day');
    await undo(s, res.ops);
    assert.deepEqual([s.getTask(id)!.do_date, hm(s.getTask(id)!.do_time)], [DAY, '10:00']);
    // The version seen when the press began goes with the command (another device's change in between is not overwritten).
    const seen = s.getTask(id)!.seq - 1;
    const stale = actions.ttMoveDay(s, { kind: 'task', task: s.getTask(id)!, baseSeq: seen }, 'task', DAY, LATER, 900, DAY);
    assert.ok(stale.ok);
    if (stale.ok) assert.equal((stale.ops.find(op => op.kind === 'task.move') as { base?: number } | undefined)?.base, seen);
    assert.equal(actions.ttMoveDay(s, subjectOf(item), 'task', DAY, DAY, 900, DAY).ok, false, 'the same day is not this path');
  } finally { s.close(); }
});

test('시간 조각 to the day before: 이 칸만 다른 날로 (buildMoveTimeBlock) at the dropped time; the main time stays; 되돌리기', async () => {
  const s = await realStore();
  try {
    const id = newTaskId();
    await s.putTask(id, { title: '보고서 쓰기', do_unit: 'day', do_date: DAY, do_time: '10:00', sort_key: 'K1' }); await s.flush();
    await apply(s, actions.ttSetTime(s, { kind: 'task', task: s.getTask(id)! }, DAY, 15 * 60, DAY, 'place', { forceBlock: true }));
    const blk = timed(s, DAY).find(t => t.kind === 'task' && t.slotKind === 'block')!;
    assert.ok(blk && blk.startMin === 900);
    assert.equal(actions.ttDayMoveKind(blk, DAY, DAY), 'block');
    const res = actions.ttMoveDay(s, subjectOf(blk), 'block', DAY, EARLIER, 16 * 60 + 30, DAY);
    assert.ok(res.ok);
    if (!res.ok) return;
    assert.equal(res.text, '12월 7일 16:30으로 옮겼어요');
    await apply(s, res);
    assert.deepEqual(timed(s, EARLIER).filter(t => t.kind === 'task' && t.task.id === id).map(t => [t.kind === 'task' && t.slotKind, t.startMin]), [['block', 990]]);
    assert.deepEqual(timed(s, DAY).filter(t => t.kind === 'task' && t.task.id === id).map(t => [t.kind === 'task' && t.slotKind, t.startMin]), [['main', 600]], 'the task’s own time stays');
    await undo(s, res.ops);
    assert.deepEqual(timed(s, DAY).filter(t => t.kind === 'task' && t.task.id === id).map(t => t.startMin), [600, 900], 'the block is back');
    assert.deepEqual(timed(s, EARLIER).filter(t => t.kind === 'task' && t.task.id === id), []);
  } finally { s.close(); }
});

test('반복 회차 to the next day at the dropped time: 이번만 다른 날로 (an ordinary task of its own, the time it was dropped at); 되돌리기', async () => {
  const s = await realStore();
  try {
    const rid = newRepeatId();
    await s.commitOps([{ id: rid, opId: newOpId(), at: now, kind: 'repeat.put', row: { title: '영양제 먹기', folder_id: null, time: '07:00',
      rule: { freq: 'daily' }, start_date: DAY, ends: { kind: 'none' } } } as TuOp]);
    await s.flush();
    const block = timed(s, DAY).find(t => t.kind === 'repeat')!;
    assert.equal(actions.ttDayMoveKind(block, DAY, DAY), 'once');
    if (block.kind !== 'repeat') return;
    const res = actions.ttDetachOnce(s, { kind: 'repeat', repeat: block.repeat, day: DAY, occurrence: block.occurrence }, LATER, 8 * 60 + 30);
    assert.ok(res.ok);
    if (!res.ok) return;
    await apply(s, res);
    const made = s.getTasks().find(t => !t.deleted_at && t.title === '영양제 먹기');
    assert.deepEqual([made?.do_date, hm(made?.do_time)], [LATER, '08:30']);
    assert.ok(!timed(s, DAY).some(t => t.kind === 'repeat' && t.repeat.id === rid), 'this occurrence left the day');
    assert.ok(timed(s, LATER).some(t => t.kind === 'repeat' && t.repeat.id === rid && t.startMin === 420), 'the series keeps tomorrow’s own occurrence');
    await undo(s, res.ops);
    assert.ok(!s.getTasks().some(t => !t.deleted_at && t.title === '영양제 먹기'));
    assert.ok(timed(s, DAY).some(t => t.kind === 'repeat' && t.repeat.id === rid && t.startMin === 420), 'the occurrence is back at 07:00');
  } finally { s.close(); }
});

test('하위 할 일 with its own day and time: moves by its own day (따로 정하기), the task above stays; 되돌리기', async () => {
  const s = await realStore();
  try {
    const parent = newTaskId(), sub = newTaskId();
    await s.putTask(parent, { title: '발표 준비', do_unit: 'day', do_date: DAY, sort_key: 'K1' });
    await s.putTask(sub, { title: '자료 조사', do_unit: 'none', parent_id: parent, sort_key: 'K2' }); await s.flush();
    // Its own day and time, as '따로 정하기' gives it.
    await s.commitOps([ownDateOp(s.getTask(sub)!, { do_unit: 'day', do_date: DAY, do_time: '11:00' }, DAY)]); await s.flush();
    const item = timed(s, DAY).find(t => t.key === sub)!;
    assert.ok(item, 'the subtask’s own block');
    assert.equal(actions.ttDayMoveKind(item, DAY, DAY), 'task');
    const res = actions.ttMoveDay(s, subjectOf(item), 'task', DAY, LATER, 13 * 60, DAY);
    assert.ok(res.ok);
    if (!res.ok) return;
    await apply(s, res);
    assert.deepEqual([s.getTask(sub)!.do_date, hm(s.getTask(sub)!.do_time), s.getTask(sub)!.parent_id], [LATER, '13:00', parent]);
    assert.equal(s.getTask(parent)!.do_date, DAY);
    await undo(s, res.ops);
    assert.deepEqual([s.getTask(sub)!.do_date, hm(s.getTask(sub)!.do_time)], [DAY, '11:00']);
  } finally { s.close(); }
});

test('the view: 빈 칸 손짓 = 날 보기 (outside blocks, sideways only, pan-y), 들어 올린 블록 = 옮기기 (edge hold, the same element across days, the reused saves)', () => {
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'MobileTimetable.module.css'), 'utf8');
  // The swipe starts on the grid, 12/11 on a block too (its press goes first); not on a block being resized or lifted.
  assert.match(src, /function startSwipe\(e: ReactPointerEvent<HTMLDivElement>\) \{[\s\S]*?if \(resizeRef\.current \|\| pressRef\.current\?\.lifted\) return;/);
  assert.ok(!src.includes("closest('[data-v4-tt-block]')) return;"), 'a block no longer keeps the swipe out');
  assert.ok(src.includes('onPointerDown={startSwipe}'), 'on the scrolling body');
  assert.ok(src.includes('swipeAxis(dx, dy)') && src.includes('swipeDayStep('), 'the shared numbers');
  assert.ok(src.includes('suppressUntil.current = Date.now() + TT_SUPPRESS_CLICK_MS;'), 'a swipe is not a tap on the slot under it');
  // The page keeps vertical scrolling; sideways is the timetable's (Safari keeps pan-y when pinch-zoom is not known).
  assert.match(css, /\.body \{[^}]*touch-action: pan-y; touch-action: pan-y pinch-zoom;/);
  // The lifted block: the edge hold turns the day only for a block that may go there; the scroll stays under the finger.
  assert.ok(src.includes('edgeHold(p.hold, side, now)'));
  assert.ok(src.includes('const side = p.dayMove ? edgeDaySide(p.lastX, r.left, r.right, p.x) : 0;'));
  // A day turned under a lifted block keeps the time under the finger: 00:00 of the grid goes back to where it was on screen
  // (browser check 12/8: today's rows above the timetable are 58px taller, so 15:00 came out 15:45 without this).
  assert.ok(src.includes('p.anchor = grid ? grid.getBoundingClientRect().top + minuteY(0, live.current.startHour) : NaN;'));
  assert.match(src, /if \(held\?\.lifted\) \{\s*const grid = gridRef\.current;\s*if \(grid && Number\.isFinite\(held\.anchor\)\) body\.scrollTop \+= grid\.getBoundingClientRect\(\)\.top \+ minuteY\(0, startHour\) - held\.anchor;\s*return;/);
  // The dragged element stays the same node across days (its touch keeps going), shown on the day it is over.
  assert.ok(src.includes("data-v4-tt-dayto={day}") && src.includes('{ttDayShort(day)}로'));
  // The drop: back on its own day → the same-day move; another day → the reused saves.
  assert.match(src, /if \(p\.day === p\.origin\) \{\s*if \(p\.at === p\.from\) \{ end\(\); return; \}/);
  assert.ok(src.includes("p.dayMove === 'once'") && src.includes('ttMoveDay(st, p.subject, p.dayMove, p.origin, p.day, p.at, t)'));
  assert.ok(src.includes('detachOnce(p.subject, p.day, p.at)'));
});

// 12/11 사용자 폰 확인: "블록 위에서 밀면 안움직임, 블록 밖에선 움직임. 아직 모바일에선 블록은 같은 날에서만 이동하네?"
test('12/11 블록 위 가로 밀기: before the long press a finger that goes sideways on a block turns the day like the empty grid; a tap still opens it, a still 0.45 s still lifts it', () => {
  // The numbers: the press is off at 8px (no lift, no tap) before the swipe decides at 10px, so a sideways finger on a block
  // is the swipe; a finger that barely moved is still the press; a lifted block's finger is the block's, never a swipe.
  assert.equal(pressMove(false, 5, 1), 'wait');
  assert.equal(swipeAxis(5, 1), null, 'a tap is no swipe');
  assert.equal(pressMove(false, 9, 0), 'cancel', 'moved: no lift');
  assert.equal(swipeAxis(12, 3), 'x', 'and it is the day’s swipe');
  assert.equal(swipeDayStep(-120, 0.2, 390), 1, 'a fifth of the width: the next day, as on the empty grid');
  assert.equal(swipeAxis(3, 12), 'y', 'up or down: the page scrolls, the day stays');
  assert.equal(pressMove(true, 80, 0), 'drag', 'lifted: the block follows');

  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8').replace(/\r\n/g, '\n');
  const move = src.slice(src.indexOf('    const move = (e: PointerEvent) => {'), src.indexOf('    // Once lifted or resizing'));
  // The press is looked at before the swipe: moved before the lift, it ends (its long-press timer with it) and the swipe goes on.
  assert.ok(move.indexOf("if (p && pressMove(p.lifted, e.clientX - p.x, e.clientY - p.y) === 'cancel') end();") >= 0);
  assert.ok(move.indexOf("=== 'cancel') end();") < move.indexOf('if (swipeMove(e)) return;'), 'the press first, then the swipe');
  assert.match(move, /if \(swipeMove\(e\)\) return;\s*if \(!p\?\.lifted\) return;/);
  // Lifted: the swipe is over (a lifted block's sideways finger heads for the edge, it does not turn the day by itself).
  assert.match(src, /lifted: p => \{\s*p\.lifted = true;[^}]*?swipeRef\.current = null;/);
  // A finger that did not go sideways leaves the up to the press: a tap on a block opens it, a lifted block is let go.
  assert.match(src, /swipeRef\.current = null;\s*\/\/[^\n]*\n\s*if \(sw\.axis !== 'x'\) return false;/);
  // A sideways swipe is not a tap on the block it started on.
  assert.ok(src.includes("onClick={() => { if (Date.now() >= suppressUntil.current) setSheet({ kind: 'block', key: item.key }); }}"));
});

test('12/11 들고 옆 날로: a faint ‹ › at both edges while a block that may change days is lifted, it leans the finger’s way, and a lost finger puts the view back on its own day', () => {
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8').replace(/\r\n/g, '\n');
  const css = fs.readFileSync(path.join(__dirname, 'MobileTimetable.module.css'), 'utf8').replace(/\r\n/g, '\n');
  // The marks: only for a block that may go to another day, gone while the finger is at an edge (the filling mark shows then).
  assert.ok(src.includes("setLift({ key: p.key, at: p.from, origin: p.origin, item: p.item, turns: !!p.dayMove });"));
  assert.ok(src.includes('{lift?.turns && edge === 0 && ([-1, 1] as const).map(side =>'));
  assert.ok(src.includes("data-v4-tt-edge-idle={side < 0 ? 'prev' : 'next'}"));
  assert.match(css, /\.edgeIdle \{[^}]*pointer-events: none;/);
  // The edge's filling mark is as wide as the place that counts (44px).
  assert.match(css, /\.edgeHint \{[^}]*width: 44px;/);
  // The lean: at most 48px (swipeFollowPx), set on the block's own node, gone when it is let go.
  assert.deepEqual([swipeFollowPx(200), swipeFollowPx(-60)], [48, -21]);
  assert.ok(src.includes("if (p.dayMove) liftedEl(p.key)?.style.setProperty('--tt-dx', swipeFollowPx(e.clientX - p.x) + 'px');"));
  assert.ok(src.includes("if (p.lifted) liftedEl(p.key)?.style.removeProperty('--tt-dx');"));
  assert.match(css, /\.lifted \{[^}]*transform: translateX\(var\(--tt-dx, 0px\)\) scale\(1\.03\);/);
  // The system takes the finger (pointercancel, blur) over another day: nothing was saved, the view goes back to the block's day.
  assert.match(src, /const lost = \(\) => \{\s*const p = pressRef\.current;\s*if \(p\?\.lifted && p\.day !== p\.origin\) live\.current\.setDay\(p\.origin\);\s*cancel\(\);/);
  assert.ok(src.includes("window.addEventListener('pointercancel', lost);") && src.includes("window.addEventListener('blur', lost);"));
  // Let go on another day: the block sheet's own saves (one 되돌리기 each); a repeat round by 이번만 (tests above run them).
  assert.ok(src.includes("p.dayMove === 'once' && p.subject.kind === 'repeat' ? detachOnce(p.subject, p.day, p.at)"));
});
