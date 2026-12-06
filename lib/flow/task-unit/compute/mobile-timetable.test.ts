// 모바일 시간표 (mockup v8): the pure rules — rows of a day, layout, strip, snapping, ±30 chips, long-press decisions,
// the write sheet's folder default, and the [목록 | 시간표] choice kept on the device.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { TuOccurrence, TuRepeat } from '../model/stage3';
import type { TuFolder, TuTask } from '../model/types';
import {
  blockFolderPlace, canLiftBlock, clampStart, defaultWriteFolder, dragStartMinutes, edgeScrollStep, gridHeight, gridStartHour,
  hoursText, latestStart, layoutTimetable, minuteY, nextFreeSlot, nextLength, pressMove, shiftedStart, stripSummary, timetableDay,
  ttDayLabel, writeFolders, WRITE_FOLDER_RECENT_MS,
} from './mobile-timetable';
import { PHONE_TODAY_VIEW_KEY, readPhoneView, writePhoneView } from './phone-today-view';

const DAY = '2026-11-30';
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
} as TuTask);
const mkRepeat = (id: string, title: string, time: string | null, over: Partial<TuRepeat> = {}): TuRepeat => ({
  id, title, memo: null, folder_id: null, time, checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01',
  ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null, goal: null, seq: 1,
  created_at: '', updated_at: '', deleted_at: null, ext: {}, delete_batch: null, origin: null, groups: {}, ...over,
} as TuRepeat);
const unknown = { kind: 'unknown' as const, raw: null };
const dur = (minutes: number) => ({ kind: 'duration' as const, minutes, raw: minutes + '분' });

test('a day: timed tasks and repeat occurrences are blocks; open untimed tasks and repeats wait (↻), done/sub/other days do not', () => {
  const tasks = [
    mkTask('a', '심사역 미팅', { do_time: '11:00', own_values: { duration: '1시간' }, folder_id: 'f-work' }),
    mkTask('b', '투자 검토 메모 정리', { do_time: '09:00', status: 'done' }),
    mkTask('c', '세탁기 돌리기', { sort_key: 'B' }),
    mkTask('d', '인터넷 이전 예약', { sort_key: 'A' }),
    mkTask('e', '끝낸 일', { status: 'done' }),
    mkTask('f', '하위', { parent_id: 'c' }),
    mkTask('g', '내일 일', { do_date: '2026-12-01' }),
    mkTask('h', '이번 주', { do_unit: 'week', do_date: '2026-11-30' }),
    mkTask('i', '지운 일', { do_time: '10:00', deleted_at: 'x' }),
  ];
  const repeats = [mkRepeat('r1', '영양제 먹기', null), mkRepeat('r2', '스트레칭', '07:00', { folder_id: 'f-fit' })];
  const { timed, unplaced } = timetableDay({ tasks, repeats, occurrences: [], paused: new Set(), day: DAY, today: DAY });
  assert.deepEqual(timed.map(t => t.key).sort(), ['a', 'b', 'rep|r2|' + DAY]);
  assert.equal(timed.find(t => t.key === 'b')!.done, true);
  assert.deepEqual(unplaced.map(u => u.title), ['인터넷 이전 예약', '세탁기 돌리기', '영양제 먹기'], 'tasks in list order, then today’s repeats');
  assert.equal(unplaced[2].kind, 'repeat');
  // A paused folder's open repeat is left out (as on the PC grid).
  const paused = timetableDay({ tasks: [], repeats, occurrences: [], paused: new Set(['f-fit']), day: DAY, today: DAY });
  assert.deepEqual(paused.timed, []);
  // A done occurrence with a time is still a block; a done occurrence without one does not wait.
  const occ = { repeat_id: 'r1', day: DAY, status: 'done', percent: 100, time: null, done_on: DAY, title_snapshot: '영양제 먹기', done_item_ids: [],
    detached_task_id: null, memo: null, ext: {}, seq: 2, created_at: '', updated_at: '', deleted_at: null } as unknown as TuOccurrence;
  assert.deepEqual(timetableDay({ tasks: [], repeats: [repeats[0]], occurrences: [occ], paused: new Set(), day: DAY, today: DAY }).unplaced, []);
});

test('layout: 06:00 start, 40px a half hour, 2px inset, overlapping blocks side by side; an earlier block pulls the start up', () => {
  const timed = timetableDay({ tasks: [
    mkTask('a', 'A', { do_time: '09:00', own_values: { duration: '1시간 30분' } }),
    mkTask('b', 'B', { do_time: '09:30' }),
    mkTask('c', 'C', { do_time: '14:00' }),
  ], repeats: [], occurrences: [], paused: new Set(), day: DAY, today: DAY }).timed;
  assert.equal(gridStartHour(timed), 6);
  const placed = layoutTimetable(timed, 6);
  const a = placed.find(p => p.key === 'a')!, b = placed.find(p => p.key === 'b')!, c = placed.find(p => p.key === 'c')!;
  assert.deepEqual([a.top, a.height, a.lanes, a.lane], [3 * 80 + 2, 120 - 4, 2, 0]);
  assert.deepEqual([b.top, b.height, b.lanes, b.lane], [3.5 * 80 + 2, 40 - 4, 2, 1]);
  assert.deepEqual([c.lanes, c.lane], [1, 0]);
  assert.equal(gridHeight(6), 18 * 80 + 20);
  const early = timetableDay({ tasks: [mkTask('z', '새벽', { do_time: '05:30' })], repeats: [], occurrences: [], paused: new Set(), day: DAY, today: DAY }).timed;
  assert.equal(gridStartHour(early), 5, 'a 05:30 block is not hidden above 06:00');
  assert.equal(minuteY(5 * 60 + 30, 5), 40);
});

test('folder name (v8): before the title under 1 hour, a second line from 1 hour, never for 폴더 없음', () => {
  assert.equal(blockFolderPlace(30, '벤처 투자'), 'inline');
  assert.equal(blockFolderPlace(60, '벤처 투자'), 'line');
  assert.equal(blockFolderPlace(90, null), null);
});

test('strip: placed blocks (done too) with their hours, and what waits for a time', () => {
  const { timed, unplaced } = timetableDay({ tasks: [
    mkTask('a', 'A', { do_time: '09:00', own_values: { duration: '1시간 30분' }, status: 'done' }),
    mkTask('b', 'B', { do_time: '11:00', own_values: { duration: '1시간' } }),
    mkTask('c', 'C', { do_time: '23:30', own_values: { duration: '2시간' } }),
    mkTask('d', 'D'),
  ], repeats: [], occurrences: [], paused: new Set(), day: DAY, today: DAY });
  assert.deepEqual(stripSummary(timed, unplaced), { placed: 3, hours: '3', unplaced: 1 }, 'a block past 24:00 counts to midnight');
  assert.equal(hoursText(150), '2.5');
  assert.equal(hoursText(120), '2');
});

test('long-press drag: 30-minute snapping under the finger, kept inside the day; a block never ends past 24:00', () => {
  // Grid top at 100px, grabbed 10px under the block top: a finger at 100 + 8*40 + 10 + 2 is 10:00.
  assert.equal(dragStartMinutes(100 + 8 * 40 + 12, 100, 12, dur(30), 6), 10 * 60);
  assert.equal(dragStartMinutes(100 + 8 * 40 + 12 + 19, 100, 12, dur(30), 6), 10 * 60, 'under half a slot stays');
  assert.equal(dragStartMinutes(100 + 8 * 40 + 12 + 21, 100, 12, dur(30), 6), 10 * 60 + 30, 'over half a slot snaps on');
  assert.equal(dragStartMinutes(-500, 100, 12, dur(30), 6), 6 * 60, 'not above the start hour');
  assert.equal(dragStartMinutes(99999, 100, 12, dur(60), 6), 23 * 60, 'a 1-hour block ends at 24:00 at the latest');
  assert.equal(latestStart(dur(30)), 23 * 60 + 30);
  assert.equal(latestStart(unknown), 23 * 60, 'without a length not at 23:30 (PC rule)');
  assert.equal(clampStart(5 * 60, dur(30), 5), 5 * 60);
});

test('sheet ±30: start moves inside the day; length stays 30분–4시간 and inside 24:00; a time goal has no length chips', () => {
  assert.equal(shiftedStart(9 * 60, -30, dur(30), 6), 8 * 60 + 30);
  assert.equal(shiftedStart(6 * 60, -30, dur(30), 6), null);
  assert.equal(shiftedStart(23 * 60, 30, dur(60), 6), null);
  assert.equal(nextLength(dur(30), -30, 9 * 60), null);
  assert.equal(nextLength(dur(30), 30, 9 * 60), 60);
  assert.equal(nextLength(unknown, 30, 9 * 60), 60, 'a block without a length counts as 30 minutes');
  assert.equal(nextLength(dur(240), 30, 9 * 60), null);
  assert.equal(nextLength(dur(45), 30, 9 * 60), 90, 'an odd length goes to the 30-minute step');
  assert.equal(nextLength(dur(30), 30, 23 * 60 + 30), null, 'not past 24:00');
  assert.equal(nextLength({ kind: 'goal', minutes: 40, label: '목표 40분' }, 30, 9 * 60), null);
});

test('strip pick goes to the next free half hour: today from now, another day from 09:00', () => {
  const blocks = [{ startMin: 13 * 60 + 30, durationInfo: dur(60) }];
  assert.equal(nextFreeSlot(blocks, true, 13 * 60 + 20), 14 * 60 + 30, '13:30 and 14:00 are taken');
  assert.equal(nextFreeSlot([], true, 13 * 60 + 20), 13 * 60 + 30);
  assert.equal(nextFreeSlot([], false, 13 * 60 + 20), 9 * 60);
});

test('press decisions: before the lift 8px is a scroll; check circle, done blocks, read-only and an open sheet never lift', () => {
  assert.equal(pressMove(false, 3, 4), 'wait');
  assert.equal(pressMove(false, 0, 8), 'cancel');
  assert.equal(pressMove(true, 0, 200), 'drag');
  assert.equal(canLiftBlock({ done: false, onCheck: false, readOnly: false, sheetOpen: false }), true);
  assert.equal(canLiftBlock({ done: true, onCheck: false, readOnly: false, sheetOpen: false }), false);
  assert.equal(canLiftBlock({ done: false, onCheck: true, readOnly: false, sheetOpen: false }), false);
  assert.equal(canLiftBlock({ done: false, onCheck: false, readOnly: true, sheetOpen: false }), false);
  assert.equal(canLiftBlock({ done: false, onCheck: false, readOnly: false, sheetOpen: true }), false);
  assert.equal(edgeScrollStep(110, 100, 700), -8);
  assert.equal(edgeScrollStep(400, 100, 700), 0);
  assert.equal(edgeScrollStep(690, 100, 700), 8);
});

test('write sheet folder: 폴더 없음 by default; the previous folder only within 10 minutes and while it exists', () => {
  const folders = [{ id: 'f1', deleted_at: null }, { id: 'f2', deleted_at: 'x' }] as Pick<TuFolder, 'id' | 'deleted_at'>[];
  const at = 1_000_000;
  assert.equal(defaultWriteFolder(null, at, folders), null);
  assert.equal(defaultWriteFolder({ folderId: 'f1', at }, at + 60_000, folders), 'f1');
  assert.equal(defaultWriteFolder({ folderId: 'f1', at }, at + WRITE_FOLDER_RECENT_MS, folders), null, '10 minutes later: 폴더 없음');
  assert.equal(defaultWriteFolder({ folderId: 'f2', at }, at + 1000, folders), null, 'a deleted folder');
  assert.equal(defaultWriteFolder({ folderId: null, at }, at + 1000, folders), null);
  const order = writeFolders([
    { id: 'b', title: '운동', sort_key: 'B', deleted_at: null }, { id: 'a', title: '벤처 투자', sort_key: 'A', deleted_at: null },
    { id: 'x', title: '지움', sort_key: '0', deleted_at: 'y' },
  ]);
  assert.deepEqual(order.map(f => f.id), ['a', 'b']);
});

test('day label and the [목록 | 시간표] choice kept on this device', () => {
  assert.equal(ttDayLabel('2026-11-30'), '11월 30일 (월)');
  assert.equal(ttDayLabel('2026-12-01'), '12월 1일 (화)');
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
  assert.equal(readPhoneView(storage), 'list');
  writePhoneView(storage, 'grid');
  assert.equal(mem.get(PHONE_TODAY_VIEW_KEY), 'grid');
  assert.equal(readPhoneView(storage), 'grid');
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(readPhoneView(blocked), 'list');
  assert.doesNotThrow(() => writePhoneView(blocked, 'grid'));
  assert.equal(readPhoneView(undefined), 'list');
});
