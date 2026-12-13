// 오늘 화면 정리 2 — D5 (TODAY2-PLAN-v3 §5 + §3 D5, mockup today2-v3 s5a–s5d, s5chip, s3menu, s3move): 폰 끌기 → 시간표.
// The pure gesture decisions are in lib/flow/task-unit/actions/drag-timetable.test.ts; here the commands on a real store
// (with 되돌리기), the free-slot values shared by the timetable row, the 시간 sheet and a subtask's '시간 정하기', the
// rendered parts, and the wiring (source) of the phone drag, the dwell band and the PC grid.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { repeatDragId, staysNote, timedSubsLeft } from '../../../../lib/flow/task-unit/actions/drag-timetable';
import { gridStartHour, hm, timetableDay } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { OWN_TIME_SUB, ownDatedOn, subCandidatesOn } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { parseTimeMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import { newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const actions = req('./timetable-actions') as typeof import('./timetable-actions');
const { freeSlotsOn } = req('./free-slots') as typeof import('./free-slots');
const { placeMenuTop } = req('./TimetablePlaceRow') as typeof import('./TimetablePlaceRow');
const { TimePanel } = req('../line/TimePanel') as typeof import('../line/TimePanel');
const { LineMenuV4 } = req('./LineMenu') as typeof import('./LineMenu');
const { MobileTimetable } = req('./MobileTimetable') as typeof import('./MobileTimetable');

const DAY = '2026-11-30', NEXT = '2026-12-01';
const clock = (time: string | null | undefined) => { const m = parseTimeMinutes(time); return m === null ? null : hm(m); };

// ---- the commands on a real store ----
const owner = 'today2-d5-synthetic', now = Date.parse(DAY + 'T03:00:00Z');
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
async function realStore() {
  const database = memoryDatabase({ durable: true }), data = new Map<string, string>(), server = new TuMemoryBackend([owner], () => now);
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  return createTuStore({ owner, open, storage, database, autoSync: false, now: () => now, online: () => true, transport: async r => server.handle(owner, r) });
}
type Real = Awaited<ReturnType<typeof realStore>>;
type Done = Extract<import('./timetable-actions').TtDropResult, { ok: true }>;
async function apply(s: Real, res: import('./timetable-actions').TtDropResult): Promise<Done> {
  if (!res.ok) throw new assert.AssertionError({ message: 'refused: ' + (res.message ?? '') });
  await s.commitOps(res.ops); await s.flush();
  assert.deepEqual(s.getHeld().map(h => h.reason), []);
  return res;
}
async function undo(s: Real, ops: TuOp[]) { await s.undo({ firstOpId: ops[0].opId }); await s.flush(); assert.deepEqual(s.getHeld().map(h => h.reason), []); }
const dayOf = (s: Real, day: string) => timetableDay({ tasks: s.getTasks(), repeats: s.getRepeats(), occurrences: s.getOccurrences(), paused: new Set(), day, today: DAY, timeBlocks: s.getTimeBlocks?.() });

test('완료 기준 2: a repeat dropped at 13:00 sets today’s occurrence only — tomorrow keeps 08:00 — with 되돌리기', async () => {
  const s = await realStore();
  try {
    const rid = newRepeatId();
    await s.commitOps([{ id: rid, opId: newOpId(), at: now, kind: 'repeat.put', row: { title: '영양제 먹기', folder_id: null, time: '08:00', rule: { freq: 'daily' }, start_date: DAY, ends: { kind: 'none' } } } as TuOp]);
    await s.flush();
    const res = await apply(s, actions.ttDrop(s, repeatDragId(rid, DAY), DAY, 13 * 60, DAY));
    assert.equal(res.text, "'영양제 먹기' 오늘 회차를 13:00에 놓았어요");
    assert.deepEqual(res.ops.map(o => o.kind), ['occ.put']);
    assert.equal(res.undo, true, 'the toast has 되돌리기');
    const occ = () => s.getOccurrences().find(o => o.repeat_id === rid && o.day === DAY);
    assert.equal(clock(occ()!.time), '13:00');
    assert.equal(clock(s.getRepeats().find(r => r.id === rid)!.time), '08:00', 'the series keeps its time');
    const next = dayOf(s, NEXT).timed.find(t => t.key === 'rep|' + rid + '|' + NEXT);
    assert.equal(next?.startMin, 8 * 60, 'tomorrow is still at 08:00');
    assert.equal(dayOf(s, DAY).timed.find(t => t.key === 'rep|' + rid + '|' + DAY)?.startMin, 13 * 60);
    await undo(s, res.ops);
    assert.equal(dayOf(s, DAY).timed.find(t => t.key === 'rep|' + rid + '|' + DAY)?.startMin, 8 * 60, '되돌리기: back to 08:00');
  } finally { s.close(); }
});

test('완료 기준 2: a one-off task gets its time (task.move); a week task gets a time block and stays a week task; 되돌리기', async () => {
  const s = await realStore();
  try {
    const one = newTaskId(), week = newTaskId(), later = newTaskId();
    await s.putTask(one, { title: '세탁기 돌리기', do_unit: 'day', do_date: DAY, sort_key: 'K1' });
    await s.putTask(week, { title: '주간 보고 쓰기', do_unit: 'week', do_date: DAY, sort_key: 'K2' });
    await s.putTask(later, { title: '은행 가기', do_unit: 'day', do_date: NEXT, do_time: '09:00', sort_key: 'K3' });
    await s.flush();
    const a = await apply(s, actions.ttDrop(s, one, DAY, 13 * 60, DAY));
    assert.deepEqual(a.ops.map(o => o.kind), ['task.move']);
    assert.deepEqual([s.getTask(one)!.do_date, clock(s.getTask(one)!.do_time)], [DAY, '13:00']);
    const b = await apply(s, actions.ttDrop(s, week, DAY, 14 * 60 + 30, DAY));
    assert.deepEqual(b.ops.map(o => o.kind), ['block.put']);
    assert.match(b.text, /^'주간 보고 쓰기' 오늘 /);
    assert.deepEqual([s.getTask(week)!.do_unit, s.getTask(week)!.do_date], ['week', DAY], 'the week task keeps its 하는 날');
    const block = (s.getTimeBlocks?.() ?? []).find(x => x.target_id === week && !x.deleted_at);
    assert.deepEqual([block?.day, block?.start_min], [DAY, 14 * 60 + 30]);
    // Another day's one-off dropped on today's 10:00: it comes to today at that time.
    const c = await apply(s, actions.ttDrop(s, later, DAY, 10 * 60, DAY));
    assert.deepEqual([s.getTask(later)!.do_date, clock(s.getTask(later)!.do_time)], [DAY, '10:00']);
    await undo(s, c.ops);
    assert.deepEqual([s.getTask(later)!.do_date, clock(s.getTask(later)!.do_time)], [NEXT, '09:00']);
    await undo(s, a.ops);
    assert.equal(s.getTask(one)!.do_time, null);
  } finally { s.close(); }
});

test('완료 기준 2 · 4 → B 1단계: a subtask dropped at 14:00 gets a time block like any task (it still follows its task); 되돌리기 → no block', async () => {
  const s = await realStore();
  try {
    const parent = newTaskId(), sub = newTaskId();
    await s.putTask(parent, { title: '이사 준비', do_unit: 'day', do_date: DAY, sort_key: 'K1' });
    await s.putTask(sub, { title: '관리실에 전화하기', parent_id: parent, do_unit: 'none', sort_key: 'K1' });
    await s.flush();
    assert.equal(s.getTask(sub)!.do_unit, 'none', 'a new subtask follows its task');
    const res = await apply(s, actions.ttDrop(s, sub, DAY, 14 * 60, DAY));
    assert.deepEqual(res.ops.map(o => o.kind), ['block.put'], 'NOTES B② 끌기: the same as a task without a date');
    assert.equal(res.text, "'관리실에 전화하기' 오늘 14:00에 놓았어요");
    assert.deepEqual([s.getTask(sub)!.do_unit, s.getTask(sub)!.do_date, s.getTask(sub)!.do_time], ['none', null, null], 'it still follows its task');
    assert.equal(s.getTask(sub)!.parent_id, parent, 'still under its task');
    assert.deepEqual([s.getTask(parent)!.do_date, s.getTask(parent)!.do_time], [DAY, null], 'the task above stays');
    const block = (s.getTimeBlocks?.() ?? []).find(b => b.target_id === sub && !b.deleted_at)!;
    assert.deepEqual([block.day, block.start_min], [DAY, 14 * 60]);
    const item = dayOf(s, DAY).timed.find(t => t.key === 'blk|' + block.id);
    assert.ok(item && item.kind === 'task' && item.subLabel === '↳ 이사 준비', 'its block on the timetable, ↳ the task above');
    // The timetable sheet's ±30 on that block (ttSetTime) moves the block.
    const shift = await apply(s, actions.ttSetTime(s, { kind: 'task', task: s.getTask(sub)!, block }, DAY, 14 * 60 + 30, DAY, 'shift'));
    assert.equal(shift.text, '');
    assert.equal((s.getTimeBlocks?.() ?? []).find(b => b.id === block.id)!.start_min, 14 * 60 + 30);
    await undo(s, shift.ops);
    await undo(s, res.ops);
    assert.equal((s.getTimeBlocks?.() ?? []).filter(b => b.target_id === sub && !b.deleted_at).length, 0, '되돌리기: no block');
    // An own-dated subtask's own time still moves through 따로 정하기 (task.move), as a one-off task's does.
    const own = await apply(s, actions.ttOwnTime(s, s.getTask(sub)!, DAY, '14:00', DAY));
    assert.equal(own.sub, OWN_TIME_SUB);
    const moved = await apply(s, actions.ttDrop(s, sub, DAY, 15 * 60, DAY));
    assert.deepEqual(moved.ops.map(o => o.kind), ['task.move']);
    assert.equal(clock(s.getTask(sub)!.do_time), '15:00');
    await undo(s, moved.ops);
    await undo(s, own.ops);
    assert.deepEqual([s.getTask(sub)!.do_unit, s.getTask(sub)!.do_date, s.getTask(sub)!.do_time], ['none', null, null], '되돌리기: follows again');
    // 내일 (the ⋯ chip): that day, no time.
    const tomorrow = await apply(s, actions.ttOwnTime(s, s.getTask(sub)!, NEXT, null, DAY));
    assert.equal(tomorrow.text, "'관리실에 전화하기' 내일로 정했어요");
    assert.deepEqual([s.getTask(sub)!.do_date, s.getTask(sub)!.do_time], [NEXT, null]);
    assert.equal(actions.ttOwnTime(s, s.getTask(sub)!, NEXT, null, DAY).ok, false, 'the same place again does nothing');
    assert.equal(actions.ttOwnTime(s, s.getTask(parent)!, DAY, '15:00', DAY).ok, false, 'not for a task that is not a subtask');
  } finally { s.close(); }
});

test('완료 기준 5: the task above moves to tomorrow; its subtask with its own time stays, and the toast says so', async () => {
  const s = await realStore();
  try {
    const parent = newTaskId(), timed = newTaskId(), follow = newTaskId();
    await s.putTask(parent, { title: '이사 준비', do_unit: 'day', do_date: DAY, do_time: '10:00', sort_key: 'K1' });
    await s.putTask(timed, { title: '관리실에 전화하기', parent_id: parent, do_unit: 'none', sort_key: 'K1' });
    await s.putTask(follow, { title: '상자 사기', parent_id: parent, do_unit: 'none', sort_key: 'K2' });
    await s.flush();
    await apply(s, actions.ttOwnTime(s, s.getTask(timed)!, DAY, '14:00', DAY));
    const stays = staysNote(timedSubsLeft(s.getTasks(), [parent], { do_unit: 'day', do_date: NEXT }));
    assert.equal(stays, '날짜를 따로 정한 하위 1개는 그대로예요');
    const moved = await apply(s, actions.ttDrop(s, parent, NEXT, 10 * 60, DAY));
    assert.equal(s.getTask(parent)!.do_date, NEXT);
    assert.deepEqual([s.getTask(timed)!.do_date, clock(s.getTask(timed)!.do_time)], [DAY, '14:00'], 'the timed subtask stays');
    assert.equal(s.getTask(follow)!.do_unit, 'none', 'a following subtask goes along (it follows)');
    assert.equal(staysNote(timedSubsLeft(s.getTasks(), [parent], { do_unit: 'day', do_date: DAY })), null, 'moving back to its day: nothing to say');
    await undo(s, moved.ops);
    assert.equal(s.getTask(parent)!.do_date, DAY);
  } finally { s.close(); }
});

// ---- free slots: one set of values for the timetable row, the 시간 sheet and '시간 정하기' ----
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: NEXT, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
} as TuTask);
function fakeStore(tasks: TuTask[], repeats: TuRepeat[] = []): TuStore {
  return { owner: 'owner-a', deviceId: 'device-1', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => [] as TuFolder[], getRepeats: () => repeats, getOccurrences: () => [], getDayRecords: () => [], getTimeBlocks: () => [],
    subscribe: () => () => {}, subscribeStatus: () => () => {} } as unknown as TuStore;
}
const at = (html: string, attr: string) => [...html.matchAll(new RegExp(attr + '="([^"]+)"', 'g'))].map(m => m[1]);
// Tomorrow (NEXT) so the clock does not matter: another day starts at 09:00.
const busy = () => [
  mkTask('m', '회의', { do_time: '09:00', own_values: { duration: '1시간' } }),
  mkTask('self', '보고서 쓰기', { do_time: '11:00' }),
];

test('완료 기준 3: the 시간 sheet’s first row has the timetable’s own values (free-slots = placeMenuTop), its own block not counted', () => {
  const tasks = busy();
  const { timed } = timetableDay({ tasks, repeats: [], occurrences: [], paused: new Set(), day: NEXT, today: DAY });
  const free = freeSlotsOn({ tasks, repeats: [], occurrences: [], paused: new Set(), day: NEXT, today: DAY, nowMin: 13 * 60, minutes: 30, selfKey: 'self' });
  assert.equal(free.label, '12월 1일 빈 시간에 놓기:');
  assert.deepEqual(free.slots.map(hm), ['10:00', '11:00'], '09:00 is taken; 11:00 is the line’s own block');
  const withSelf = freeSlotsOn({ tasks, repeats: [], occurrences: [], paused: new Set(), day: NEXT, today: DAY, nowMin: 13 * 60, minutes: 30 });
  assert.deepEqual(withSelf.slots.map(hm), ['10:00', '12:00']);
  // The timetable's candidate menu row (placeMenuTop) shows the same chips for the same day.
  const store = fakeStore(tasks);
  const top = placeMenuTop({ task: mkTask('w', '장보기'), store, day: NEXT, today: DAY, nowMin: 13 * 60, startHour: gridStartHour(timed), timed, commit: () => {} });
  const row = renderToStaticMarkup(React.createElement(React.Fragment, null, top.render(() => {})));
  assert.deepEqual(at(row, 'data-v4-tt-place-at'), withSelf.slots.map(hm));
  // The sheet: '12월 1일 빈 시간에 놓기: 10:00 · 11:00 · 고르기' → 시각 직접 쓰기 → 시간 빼기.
  const html = renderToStaticMarkup(React.createElement(TimePanel, { value: '11:00:00', onToday: false, nowMinutes: 13 * 60, choose: () => {},
    free: { store, day: NEXT, today: DAY, minutes: 30, selfKey: 'self' } }));
  assert.deepEqual(at(html, 'data-v4-tt-place-at'), ['10:00', '11:00']);
  assert.ok(html.includes('12월 1일 빈 시간에 놓기:') && html.includes('data-v4-tt-place-pick'));
  const order = ['data-v4-tt-place-row', '시각 직접 쓰기', 'data-line-time-clear'].map(k => html.indexOf(k));
  assert.ok(order.every(i => i >= 0) && order[0] < order[1] && order[1] < order[2], 'free row → 시각 직접 쓰기 → 시간 빼기: ' + order);
  assert.ok(html.includes('시간 빼기 · 목록에만 두기'));
  assert.ok(!html.includes('aria-label="빠른 시간"'), 'the old 30-minute chips are gone with `free`');
  // A repeat's sheet says only this occurrence changes.
  const rep = renderToStaticMarkup(React.createElement(TimePanel, { value: null, onToday: false, nowMinutes: 0, choose: () => {},
    free: { store, day: NEXT, today: DAY, minutes: 30, selfKey: 'rep|r1|' + NEXT, note: '이번 회차만 바뀌어요. 다른 날은 08:00 그대로예요' } }));
  assert.ok(rep.indexOf('data-line-time-note') < rep.indexOf('data-v4-tt-place-row'));
  assert.ok(!rep.includes('data-line-time-clear'), 'no time yet: no 시간 빼기');
  // Without `free` (non-preview) the old panel stays.
  const old = renderToStaticMarkup(React.createElement(TimePanel, { value: null, onToday: false, nowMinutes: 0, choose: () => {} }));
  assert.ok(old.includes('aria-label="빠른 시간"') && !old.includes('data-v4-tt-place-row'));
});

test('완료 기준 4: a subtask’s ⋯ menu — "하위 할 일 · 위 · 내일" and one 언제 group (빈 시각 · 시간 고르기 · 시간 빼기 over the day chips), not "날짜는 위를 따라요"', () => {
  const parent = mkTask('p', '보고서 초안');
  const sub = mkTask('s', '1단계 범위 적기', { parent_id: 'p', do_unit: 'none', do_date: null });
  const store = fakeStore([...busy(), parent, sub]);
  const base = { choose: () => {}, when: () => {}, close: () => {}, today: DAY, nextWeek: '2026-12-07', dayLabel: '11월 30일 월요일' };
  const html = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task: sub, parentTitle: '보고서 초안', store, ownTime: () => {} }));
  assert.ok(html.includes('하위 할 일 · 보고서 초안 · 내일'), 'it says where it shows (its task’s day)');
  assert.ok(!html.includes('날짜는 위를 따라요'));
  // 메뉴 2차 (12/11): one '언제' group — the time line (빈 시각 전부 · 시간 고르기 · 시간 빼기) over the day line (오늘 · 내일 ·
  // 다음 주 · 날짜 고르기 · 위 할 일 날짜 따르기); '내일' is there once, and there is no separate 옮기기 group.
  assert.ok(html.includes('data-v4-sub-when') && html.includes('>언제<') && html.includes('이 하위만 따로 정해져요'));
  assert.ok(!html.includes('시간 정하기') && !html.includes('>옮기기<'));
  assert.equal(html.split('data-v4-menu-group="date"').length - 1, 1, 'one group');
  assert.deepEqual(at(html, 'data-v4-sub-time'), ['10:00', '12:00', 'pick'], 'the task’s day free hours (09:00 and 11:00 are taken), 시간 고르기');
  assert.deepEqual(at(html, 'data-when-chip'), ['today', 'tomorrow', 'pick']);
  assert.equal(at(html, 'data-when-day').length, 14);
  assert.equal(html.split('>내일<').length - 1, 1, "'내일' once");
  assert.ok(html.includes('>빈 10:00<') && html.includes('>시간 고르기<'));
  assert.ok(html.indexOf('data-v4-sub-time-group') < html.indexOf('data-v4-sub-day-group'), 'times first, then days');
  assert.ok(!html.includes('data-v4-sub-time="clear"'), 'no own time: no 시간 빼기');
  // Done or skipped: no time line (the day chips stay); no store (older callers): none either.
  const done = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task: { ...sub, status: 'done' }, parentTitle: '보고서 초안', store, ownTime: () => {} }));
  assert.ok(!done.includes('data-v4-sub-time-group') && done.includes('data-v4-sub-day-group'));
  // A subtask with its own day and time says that, and gets 시간 빼기 (its time goes, its own day stays).
  const own = { ...sub, do_unit: 'day' as const, do_date: DAY, do_time: '14:00:00' };
  const ownHtml = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task: own, parentTitle: '보고서 초안', store: fakeStore([parent, own]), ownTime: () => {} }));
  assert.ok(ownHtml.includes('하위 할 일 · 보고서 초안 · 오늘 14:00'));
  assert.ok(ownHtml.includes('data-v4-sub-time="clear"') && ownHtml.includes('>시간 빼기<'));
  assert.ok(ownHtml.includes('data-when-chip="today" aria-pressed="true"'), 'its own day is pressed');
  assert.ok(!html.includes('aria-pressed="true"'), 'a following one: no day pressed');
  const { clearSubTimeOps } = req('./LineMenu') as typeof import('./LineMenu');
  for (const day of [DAY, NEXT]) {
    const [op] = clearSubTimeOps(fakeStore([parent, { ...own, do_date: day }]), own.id, DAY);
    assert.ok(op.kind === 'task.move' && op.id === own.id);
    assert.deepEqual(op.to, { do_unit: 'day', do_date: day, do_time: null });
  }
  for (const changed of [sub, { ...own, do_time: null }, { ...own, parent_id: null }])
    assert.deepEqual(clearSubTimeOps(fakeStore([parent, changed]), own.id, DAY), []);
});

test('12/8 d5 해제 ("시간해제가 안되었음"): own day or time → 시간 정하기 has 위를 따르기; it follows its task again (↳ gone), 되돌리기', async () => {
  const { subFollowOps } = req('./LineMenu') as typeof import('./LineMenu');
  const parent = mkTask('p', '보고서 초안');
  const sub = mkTask('s', '1단계 범위 적기', { parent_id: 'p', do_unit: 'none', do_date: null });
  const base = { choose: () => {}, when: () => {}, close: () => {}, today: DAY, nextWeek: '2026-12-07', dayLabel: '11월 30일 월요일' };
  const menu = (task: TuTask) => renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, task, parentTitle: '보고서 초안', store: fakeStore([parent, task]), ownTime: () => {} }));
  assert.ok(!at(menu(sub), 'data-when-chip').includes('follow'), 'a following one has nothing to release');
  for (const own of [{ ...sub, do_unit: 'day' as const, do_date: NEXT }, { ...sub, do_unit: 'day' as const, do_date: DAY, do_time: '14:00:00' }]) {
    const html = menu(own);
    assert.equal(at(html, 'data-when-chip').at(-1), 'follow', 'the last chip under the calendar');
    assert.ok(html.includes('>위 할 일 날짜 따르기<'), '메뉴 정리 1차 바로 바꿀 말');
  }
  const s = await realStore();
  try {
    const p = newTaskId(), c = newTaskId();
    await s.putTask(p, { title: '이사 준비', do_unit: 'day', do_date: DAY, sort_key: 'K1' });
    await s.putTask(c, { title: '관리실에 전화하기', parent_id: p, do_unit: 'none', sort_key: 'K1' });
    await s.flush();
    const tomorrow = await apply(s, actions.ttOwnTime(s, s.getTask(c)!, NEXT, null, DAY));
    assert.equal(ownDatedOn(s.getTasks(), 'day', NEXT).map(o => o.task.id).join(), c, 'on tomorrow with ↳ 이사 준비');
    const ops = subFollowOps(s, c, DAY);
    assert.deepEqual(ops.map(o => o.kind), ['task.move']);
    await s.commitOps(ops); await s.flush();
    assert.deepEqual([s.getTask(c)!.do_unit, s.getTask(c)!.do_date, s.getTask(c)!.do_time, s.getTask(c)!.parent_id], ['none', null, null, p], 'follows its task, under it');
    assert.equal(ownDatedOn(s.getTasks(), 'day', NEXT).length, 0, 'no longer on tomorrow (its ↳ label gone)');
    assert.deepEqual([s.getTask(p)!.do_date, s.getTask(p)!.do_time], [DAY, null], 'the task above stays');
    assert.deepEqual(subFollowOps(s, c, DAY), [], 'twice: nothing more');
    assert.deepEqual(subFollowOps(s, p, DAY), [], 'not for a task that is not a subtask');
    await undo(s, ops);
    assert.equal(s.getTask(c)!.do_date, NEXT, '되돌리기: its own day again');
    // With its own time too (빈 14:00): the time goes with the day.
    await undo(s, tomorrow.ops);
    await apply(s, actions.ttOwnTime(s, s.getTask(c)!, DAY, '14:00', DAY));
    const timed = subFollowOps(s, c, DAY);
    await s.commitOps(timed); await s.flush();
    assert.deepEqual([s.getTask(c)!.do_unit, s.getTask(c)!.do_time], ['none', null]);
  } finally { s.close(); }
  const src = fs.readFileSync(path.join(__dirname, 'LineMenu.tsx'), 'utf8');
  assert.ok(src.includes("commit(()=>subFollowOps(store,task.id,today),{text:'위 할 일의 날짜를 따라요'"), 'the chip commits through TaskActions (one command, 되돌리기)');
  // On its own day the row (SubDayRows) had no ⋯; now it opens the same menu as any line, and shows on hover on PC.
  const day = fs.readFileSync(path.join(__dirname, 'SubDayRows.tsx'), 'utf8');
  assert.ok(day.includes('className={line.menu} data-tu-handle="" aria-label={taskActionLabel(task.title, \'메뉴\')} disabled={store.readOnly}'));
  assert.ok(day.includes('onClick={() => actions.openMenu(task.id)}>⋯</button>'));
  const css = fs.readFileSync(path.join(__dirname, 'TaskDetail.module.css'), 'utf8');
  assert.ok(css.includes('.subRow:hover > [data-tu-handle], .subRow:focus-within > [data-tu-handle] { opacity: 1; }'));
});

test('완료 기준 4: an empty timetable cell’s pick sheet lists subtasks of that day (following, or own day without a time)', () => {
  const parent = mkTask('p', '이사 준비', { do_date: DAY });
  const follow = mkTask('s1', '상자 사기', { parent_id: 'p', do_unit: 'none', do_date: null });
  const deeper = mkTask('s2', '테이프 사기', { parent_id: 's1', do_unit: 'none', do_date: null });
  const ownDay = mkTask('s3', '관리실에 전화하기', { parent_id: 'p', do_date: DAY });
  const ownTimed = mkTask('s4', '짐 싸기', { parent_id: 'p', do_date: DAY, do_time: '16:00' });
  const done = mkTask('s5', '견적 받기', { parent_id: 'p', do_unit: 'none', do_date: null, status: 'done' });
  const elsewhere = mkTask('s6', '은행 가기', { parent_id: 'q', do_unit: 'none', do_date: null });
  const other = mkTask('q', '다른 일', { do_date: NEXT });
  const tasks = [parent, follow, deeper, ownDay, ownTimed, done, elsewhere, other];
  assert.deepEqual(subCandidatesOn(tasks, DAY).map(c => [c.task.id, c.subLabel]),
    [['s1', '↳ 이사 준비'], ['s2', '↳ 상자 사기'], ['s3', '↳ 이사 준비']]);
  assert.deepEqual(subCandidatesOn(tasks, NEXT).map(c => c.task.id), ['s6']);
  const html = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store: fakeStore(tasks), tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: DAY, day: DAY, setDay: () => {}, showLine: () => {},
    nowMinutes: 9 * 60, initialSheet: { kind: 'pick', at: 15 * 60 } }));
  assert.ok(html.includes('data-v4-tt-group="sub"') && html.includes('>하위 할 일<'));
  assert.deepEqual(at(html, 'data-v4-tt-place').filter(id => id.startsWith('s')), ['s1', 's2', 's3']);
  assert.ok(html.includes('↳ 이사 준비'));
});

// ---- the wiring (source): phone drag, dwell band, menus, PC grid ----
const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, rel), 'utf8');

test('완료 기준 1: holding a repeat row lifts it (no 끌기 잠금 path); the band and [시간표] take a 0.5 s dwell', () => {
  const gestures = read('../actions/gestures.ts');
  assert.ok(!/locked|actions.locked/.test(gestures), 'the 끌기 잠금 path is gone');
  assert.ok(gestures.includes('canLiftRepeat(') && gestures.includes('repeatDragId('), 'a repeat row lifts as this occurrence');
  assert.ok(gestures.includes('actions.view?.drop?.(') && gestures.includes('actions.view?.over?.('), 'the timetable takes the drop before the list');
  const kit = read('../actions/move-v2-drag.ts');
  assert.ok(kit.includes('dwellStep(') && kit.includes('TT_SWITCH_EVENT') && kit.includes('[data-tu-dwell]'));
  assert.ok(kit.includes('ttDrop(') && kit.includes('edgeScrollStep(') && kit.includes('cellMinute('), 'drop on a 30-minute cell, edge scroll');
  assert.ok(!/locked/.test(kit));
  const today = read('./TuToday.tsx');
  assert.ok(today.includes('data-tu-dwell="band"') && today.includes('DWELL_BAND_TEXT'), 'the bottom thumb band');
  assert.ok(today.includes("data-tu-dwell={key==='grid' && dragToGrid?'seg':undefined}"), 'the top [시간표] takes a dwell too');
  assert.ok(today.includes('window.addEventListener(TT_SWITCH_EVENT'), 'a dwell switches to the timetable');
  const css = read('./TuTodayV4.module.css');
  assert.ok(css.includes(':global([data-tu-repeat] textarea:not(:focus)) { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }'),
    'no text cursor on a held repeat row');
  const grid = read('./MobileTimetable.tsx');
  assert.ok(grid.includes('data-v4-tt-grid=""') && grid.includes('data-v4-tt-start={startHour}'));
});

test('완료 기준 4 · 5: menus commit a subtask’s own time with 되돌리기; PC drag takes subtasks; a parent move says what stays', () => {
  const ta = read('../actions/TaskActions.tsx');
  assert.ok(ta.includes('store={store} ownTime={(make,notice)=>void run(make,notice.text,target=>({...notice,undo:target}))}'));
  assert.ok(ta.includes('staysNote(ownSubsLeft(') && ta.includes("[onDay?null:sub,snap?snap.words:null,droppedNote,stays]"));
  assert.ok(ta.includes('openRepeatDetail('), 'a held-still repeat opens its detail');
  const pc = read('./PcTimePanel.tsx');
  assert.ok(pc.includes('const commitOwnTime = useCallback(') && pc.includes('ttOwnTime(store, row, day, time, today)'));
  // B 1단계 (끌기 일반과 같게): a subtask with its own day takes its own time; one that follows its task gets a time block.
  assert.ok(pc.includes("if (subject.task.parent_id && !block && (drop.kind === 'clear-time' || subject.task.do_unit === 'day')) {")
    && pc.includes('return commitOwnTime(subject.task.id, drop.day'), 'a subtask with its own day on the grid: its own time');
  assert.ok(!pc.includes("task.deleted_at || task.parent_id || task.status === 'done' || isImportedFlowTask(task)"), 'list drag takes subtasks');
  assert.ok(pc.includes('staysNote(timedSubsLeft(store.getTasks(), [taskId]'));
  const rr = read('../repeat/RepeatRowV4.tsx');
  assert.ok(rr.includes("'이번 회차만 바뀌어요. 다른 날은 '"));
  const line = read('../line/LineV21.tsx');
  assert.ok(line.includes('free={{') && line.includes('selfKey: saved ? id : null'));
});

test('first load: the drag decisions and dwell words are in; free slots, the drop commands and the timetable stay lazy', () => {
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
      if (/.css$/.test(m[1])) continue;
      const next = resolve(file, m[1]);
      if (next) walk(next);
    }
  };
  walk(path.join(root, 'components/flow/task-unit/TuApp.tsx'));
  const files = [...seen].map(f => path.relative(root, f).split(path.sep).join('/'));
  // G-02 (today2 r1): the first-load half is drag-ids.ts; the rest timer, the cell under the finger and the drop kinds
  // (drag-timetable.ts) load with the drag view and the timetables.
  assert.ok(files.includes('lib/flow/task-unit/actions/drag-ids.ts'), 'gestures need the pure decisions at first load');
  for (const lazy of ['lib/flow/task-unit/actions/drag-timetable.ts', 'components/flow/task-unit/today/free-slots.ts', 'components/flow/task-unit/today/timetable-actions.ts',
    'components/flow/task-unit/actions/move-v2-drag.ts', 'components/flow/task-unit/today/MobileTimetable.tsx',
    'components/flow/task-unit/today/LineMenu.tsx', 'components/flow/task-unit/line/TimePanel.tsx'])
    assert.equal(files.includes(lazy), false, lazy);
  assert.equal(/^import\s/m.test(read('../../../../lib/flow/task-unit/actions/move-v2.ts')), false, 'move-v2.ts imports nothing');
});

// PC repeat grip (Codex repro 12/9): an open repeat row carries the same ⋮⋮ grip as a task line, clear of 끝냄.
test('PC repeat grip: an open repeat row renders the ⋮⋮ grip; a done row and a read-only store do not', async () => {
  const { RepeatRowV4 } = req('../repeat/RepeatRowV4') as typeof import('../repeat/RepeatRowV4');
  const { buildOccurrenceEditOp } = await import('../../../../lib/flow/task-unit/repeat/edit-model');
  const s = await realStore();
  try {
    const rid = newRepeatId();
    await s.commitOps([{ id: rid, opId: newOpId(), at: now, kind: 'repeat.put', row: { title: '영양제 먹기', folder_id: null, time: '08:00', rule: { freq: 'daily' }, start_date: DAY, ends: { kind: 'none' } } } as TuOp]);
    await s.flush();
    const repeat = () => s.getRepeats().find(r => r.id === rid)!;
    const html = (store: TuStore) => renderToStaticMarkup(React.createElement(RepeatRowV4, { store, repeat: repeat(), day: DAY, today: DAY }));
    const grip = '<span data-tu-grip="" aria-hidden="true">⋮⋮</span>';
    const open = html(s);
    assert.ok(open.includes('data-tu-occ-status="open"') && open.includes('</button></div>' + grip), 'the grip follows the row');
    assert.ok(!open.includes('data-v4-repeat-row="">' + grip), 'the row stays first: write-anywhere reads the circle there');
    assert.equal(open.split(grip).length, 2, 'one grip');
    const readOnly = new Proxy(s, { get: (t, k) => (k === 'readOnly' ? true : Reflect.get(t, k)) }) as TuStore;
    assert.ok(!html(readOnly).includes('data-tu-grip'), 'read-only: no grip');
    await s.commitOps([buildOccurrenceEditOp(repeat(), DAY, { status: 'done', percent: 100, done_on: DAY }, undefined)]);
    await s.flush();
    const done = html(s);
    assert.ok(done.includes('data-tu-occ-status="done"') && !done.includes('data-tu-grip'), 'a done row has no grip');
    const css = read('../actions/TaskActions.module.css');
    assert.ok(css.includes(':global([data-tu-repeat] > [data-tu-grip]){display:none}')
      && css.includes(':global([data-v4-grid-drop] [data-tu-repeat] > [data-tu-grip]){display:flex;inset-inline-start:-14px}')
      && css.includes(':global([data-v4-grid-drop] [data-tu-repeat]:has(> [data-tu-grip])){position:relative;margin-inline-start:14px}'),
      'shown only while the time panel takes drops, in the 14px strip a task line’s grip uses');
  } finally { s.close(); }
});
