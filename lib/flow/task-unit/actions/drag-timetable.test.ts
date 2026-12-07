// 오늘 화면 정리 2 — D5: the pure decisions behind dragging a phone line to the timetable (dwell 0.5 s, the 30-minute cell
// under the finger, the edge scroll, which rows lift, what a drop on a cell commits, the parent-move note). Synthetic rows.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuTask } from '../model/types';
import { edgeScrollStep, TT_EDGE_PX, TT_EDGE_STEP_PX, TT_SLOT_PX } from '../compute/mobile-timetable';
import {
  altDropAddsBlock, canLiftRepeat, cellMinute, DWELL_MS, dwellStep, gridDropKind, gridDropLabel, readDragId, repeatDragId, staysNote, timedSubsLeft,
  type Dwell,
} from './drag-timetable';

const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: '2026-12-04', do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
} as TuTask);

test('dwell: 0.5 s on the band or on [시간표] switches once; leaving or changing zone starts over', () => {
  assert.equal(DWELL_MS, 500);
  let d: Dwell = null;
  let r = dwellStep(d, 'band', 1000); d = r.dwell;
  assert.deepEqual([r.fire, d], [false, { zone: 'band', since: 1000, fired: false }]);
  r = dwellStep(d, 'band', 1499); assert.equal(r.fire, false);
  r = dwellStep(r.dwell, 'band', 1500); assert.equal(r.fire, true, 'fires at 500 ms');
  r = dwellStep(r.dwell, 'band', 2600); assert.equal(r.fire, false, 'only once');
  // Out and back in: the clock starts again.
  r = dwellStep(r.dwell, null, 2700); assert.equal(r.dwell, null);
  r = dwellStep(r.dwell, 'seg', 2800); r = dwellStep(r.dwell, 'seg', 3200); assert.equal(r.fire, false);
  r = dwellStep(r.dwell, 'band', 3300); assert.equal(r.dwell?.since, 3300, 'a new zone restarts the clock');
  r = dwellStep(r.dwell, 'band', 3800); assert.equal(r.fire, true);
});

test('cell under the finger: 30-minute cells from the grid top, clamped to the first cell and 23:30', () => {
  const top = 100, start = 6;
  assert.equal(cellMinute(top, top, start, TT_SLOT_PX), 6 * 60);
  assert.equal(cellMinute(top + TT_SLOT_PX - 1, top, start, TT_SLOT_PX), 6 * 60, 'still the first cell');
  assert.equal(cellMinute(top + TT_SLOT_PX, top, start, TT_SLOT_PX), 6 * 60 + 30);
  // 13:00 is 14 cells below 06:00.
  assert.equal(cellMinute(top + 14 * TT_SLOT_PX + 12, top, start, TT_SLOT_PX), 13 * 60);
  assert.equal(cellMinute(top - 300, top, start, TT_SLOT_PX), 6 * 60, 'above the grid: its first cell');
  assert.equal(cellMinute(top + 99 * TT_SLOT_PX, top, start, TT_SLOT_PX), 23 * 60 + 30, 'below: 23:30');
  assert.equal(cellMinute(top + 2 * TT_SLOT_PX, top, 5, TT_SLOT_PX), 6 * 60, 'an earlier start hour moves every cell');
});

test('edge scroll while dropping: the top and bottom 48px of the timetable body scroll it 8px a frame', () => {
  const top = 120, bottom = 700;
  assert.equal(edgeScrollStep(top + 10, top, bottom), -TT_EDGE_STEP_PX);
  assert.equal(edgeScrollStep(top + TT_EDGE_PX + 1, top, bottom), 0);
  assert.equal(edgeScrollStep(400, top, bottom), 0);
  assert.equal(edgeScrollStep(bottom - 10, top, bottom), TT_EDGE_STEP_PX);
});

test('repeat lift: an open occurrence lifts; not done or skipped, not while writing or composing, not on its buttons, not read-only', () => {
  const ok = { status: 'open', editing: false, composing: false, readOnly: false, onControl: false };
  assert.equal(canLiftRepeat(ok), true);
  assert.equal(canLiftRepeat({ ...ok, status: undefined }), true, 'a projected occurrence (no row yet) is open');
  for (const bad of [{ status: 'done' }, { status: 'skipped' }, { editing: true }, { composing: true }, { readOnly: true }, { onControl: true }])
    assert.equal(canLiftRepeat({ ...ok, ...bad }), false, JSON.stringify(bad));
});

test('drag ids: a repeat row is this occurrence; a task line keeps its id', () => {
  const id = repeatDragId('r-1', '2026-12-04');
  assert.deepEqual(readDragId(id), { kind: 'repeat', repeatId: 'r-1', day: '2026-12-04' });
  assert.deepEqual(readDragId('t-1'), { kind: 'task', id: 't-1' });
  assert.deepEqual(readDragId('rep|odd'), { kind: 'task', id: 'rep|odd' }, 'no day: not a repeat id');
});

test('drop on a cell: repeat → this occurrence, subtask → its own time, week/month/year/undated/하는 중 → a block, one-off → its time', () => {
  assert.equal(gridDropKind({ repeat: true }), 'occurrence');
  // B 1단계 (NOTES B② 끌기): a subtask drops like any task — one that follows its task gets a time block, an own-dated one its time.
  assert.equal(gridDropKind({ parent: true, unit: 'none' }), 'block');
  assert.equal(gridDropKind({ parent: true, unit: 'day' }), 'time', 'an own-dated subtask moves its own time');
  for (const unit of ['week', 'month', 'year', 'none'] as const) assert.equal(gridDropKind({ unit }), 'block', unit);
  assert.equal(gridDropKind({ unit: 'day', ongoing: true }), 'block');
  assert.equal(gridDropKind({ unit: 'day' }), 'time');
  assert.equal(gridDropKind({ unit: 'day', done: true }), 'refuse');
  assert.equal(gridDropKind({ parent: true, unit: 'none', deleted: true }), 'refuse');
  assert.equal(gridDropLabel('13:00', 'occurrence'), '13:00에 놓기 · 이번 회차만');
  assert.equal(gridDropLabel('15:30', 'block'), '15:30에 놓기');
});

test('parent moved to another day: the own-dated subtasks that stay are counted for the toast (rule A: with or without a time)', () => {
  const parent = task('p', { do_date: '2026-12-04' });
  const timed = task('s1', { parent_id: 'p', do_unit: 'day', do_date: '2026-12-04', do_time: '14:00:00' });
  const follows = task('s2', { parent_id: 'p', do_unit: 'none', do_date: null });
  const dated = task('s3', { parent_id: 'p', do_unit: 'day', do_date: '2026-12-05', do_time: null });
  const deep = task('s4', { parent_id: 's2', do_unit: 'day', do_date: '2026-12-06', do_time: '09:00:00' });
  const done = task('s5', { parent_id: 'p', do_unit: 'day', do_date: '2026-12-04', do_time: '16:00:00', status: 'done' });
  const other = task('x1', { parent_id: 'q', do_unit: 'day', do_date: '2026-12-04', do_time: '10:00:00' });
  const all = [parent, timed, follows, dated, deep, done, other, task('q')];
  assert.equal(timedSubsLeft(all, ['p'], { do_unit: 'week', do_date: '2026-12-07' }), 3, 'the 14:00 one, the dated 12/5 one and the deeper 09:00 one');
  assert.equal(timedSubsLeft(all, ['p'], { do_unit: 'day', do_date: '2026-12-04' }), 2, 'the one on that same day is with it');
  assert.equal(timedSubsLeft(all, ['p'], { do_unit: 'day', do_date: '2026-12-05' }), 2, 'an undated-time one on that day too');
  assert.equal(timedSubsLeft(all, ['p'], undefined), 0, 'a folder move is not a date move');
  assert.equal(timedSubsLeft(all, ['p', 's1'], { do_unit: 'day', do_date: '2026-12-08' }), 2, 'a moved subtask is not left');
  assert.equal(staysNote(2), '날짜를 따로 정한 하위 2개는 그대로예요');
  assert.equal(staysNote(0), null);
});

test('B 1단계 PC Alt+끌기 (mockup B ⑥): an open task block dropped on another time cell with Alt adds one more block there', () => {
  const base = { origin: 'block' as const, subject: 'task' as const, altKey: true, hover: 'grid' as const, done: false };
  assert.equal(altDropAddsBlock(base), true);
  assert.equal(altDropAddsBlock({ ...base, altKey: false }), false, 'a plain drag moves that block, as now');
  assert.equal(altDropAddsBlock({ ...base, origin: 'list' }), false, 'from the list: the usual drop');
  assert.equal(altDropAddsBlock({ ...base, subject: 'repeat' }), false, 'a repeat occurrence is not copied');
  assert.equal(altDropAddsBlock({ ...base, hover: 'allday' }), false, 'on the all-day row or a day head: as now');
  assert.equal(altDropAddsBlock({ ...base, done: true }), false);
});