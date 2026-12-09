import test from 'node:test';
import assert from 'node:assert/strict';
import { dayChip, dayMark, periodLabels, weekOf } from './calendar-v12';
import { yearMonthLabel, yearMonths } from './calendar-year';
import type { TuTask } from '../model/types';

const today = '2026-11-17';
let n = 0;
const task = (o: Partial<TuTask>): TuTask => ({ id: 't' + (++n), title: '할 일', status: 'open', folder_id: null, parent_id: null, deleted_at: null,
  do_unit: 'day', do_date: today, do_time: null, done_on: null, due_date: null, percent: 0, ...o } as TuTask);

test('calendar-v1 day marks: teal dots up to three, orange when any is late, ✓ when all finished, a due corner', () => {
  assert.deepEqual(dayMark([], false), { kind: null, count: 0, late: false, due: false, faint: false });
  assert.deepEqual(dayMark([], true), { kind: null, count: 0, late: false, due: true, faint: false });
  assert.deepEqual(dayMark([{ status: 'open', late: false }, { status: 'done', late: false }], false), { kind: 'open', count: 1, late: false, due: false, faint: false });
  assert.deepEqual(dayMark(Array.from({ length: 5 }, () => ({ status: 'open', late: false })), false).count, 3);
  assert.equal(dayMark([{ status: 'open', late: true }, { status: 'open', late: false }], false).late, true);
  assert.deepEqual(dayMark([{ status: 'done', late: false }, { status: 'skipped', late: false }], true), { kind: 'done', count: 0, late: false, due: true, faint: false });
});

test('calendar-v1 day marks: a single unfinished past repeat (missed) is left and late, not ✓ (Codex QA 3489f442 P3)', () => {
  assert.deepEqual(dayMark([{ status: 'missed', late: false }], false), { kind: 'open', count: 1, late: true, due: false, faint: false });
  assert.deepEqual(dayMark([{ status: 'missed', late: false }, { status: 'done', late: false }], false).kind, 'open');
  assert.equal(dayMark([{ status: 'skipped', late: false }], false).kind, 'done');
});

test('calendar-v1 year view: done for past months, left and late for the rest, one bar per day, Monday-first lead', () => {
  const months = yearMonths('2026', [
    task({ do_date: '2026-10-05', status: 'done', done_on: '2026-10-05' }), task({ do_date: '2026-10-23' }),
    task({ do_date: '2026-11-15' }), task({ do_date: '2026-11-17' }), task({ do_date: '2026-11-20' }), task({ do_date: '2026-11-02', status: 'done' }),
    task({ do_unit: 'month', do_date: '2026-12-01' }), task({ do_unit: 'year', do_date: '2026-01-01' }),
    task({ do_date: '2026-11-18', deleted_at: '2026-11-17T00:00:00Z' }), task({ do_date: '2026-11-19', parent_id: 'p' }),
  ], null, today);
  const oct = months[9], nov = months[10], dec = months[11];
  assert.deepEqual([oct.past, oct.done, oct.open, oct.late], [true, 1, 1, 1]);
  assert.equal(yearMonthLabel(oct), '끝냄 1');
  assert.deepEqual([nov.current, nov.open, nov.late, nov.done], [true, 3, 1, 1]);
  assert.equal(yearMonthLabel(nov), '남은 일 3');
  assert.deepEqual([dec.open, dec.days.filter(Boolean).length], [1, 0], 'a month-unit task counts without a day bar');
  assert.equal(months[0].open, 0, 'year-unit tasks sit in the 2026년 안에 group, not in January');
  assert.equal(nov.lead, 6, '2026-11-01 is a Sunday: six blanks before it');
  assert.equal(nov.days.length, 30);
  assert.deepEqual([nov.days[1], nov.days[14], nov.days[16], nov.days[19], nov.days[17]], ['done', 'late', 'today', 'open', null]);
  assert.equal(months[1].days.length, 28);
});

test('calendar-v1 year view: a folder filter and missed repeats', () => {
  const months = yearMonths('2026', [task({ do_date: '2026-11-20', folder_id: 'a' }), task({ do_date: '2026-11-21', folder_id: 'b' })], 'a', today,
    [{ day: '2026-11-10', folderId: 'a' }, { day: '2026-11-11', folderId: 'b' }]);
  assert.deepEqual([months[10].open, months[10].late], [2, 1]);
  assert.equal(months[10].days[9], 'late');
  assert.equal(months[10].days[10], null);
});

test('calendar-v1: the folded period row says 안에 once (QA 11/22: "이번 주 안에 안에 1")', () => {
  assert.deepEqual(periodLabels('2026-11-19', today), { week: '이번 주 안에', month: '11월 안에' });
  assert.equal(periodLabels('2026-11-26', today).week, '다음 주 안에');
  assert.equal(periodLabels('2026-12-09', today).week, '12월 7일 ~ 13일 안에');
  for (const d of ['2026-11-19', '2026-11-26', '2026-12-02', '2027-01-04']) {
    const { week, month } = periodLabels(d, today);
    assert.equal(week.split('안에').length, 2, week); assert.equal(month.split('안에').length, 2, month);
  }
});

test('calendar-v1: the picked week (Monday first) and the date chip', () => {
  assert.deepEqual(weekOf('2026-11-19'), ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22']);
  assert.equal(dayChip('2026-11-19'), '11월 19일 목');
});

test('today-v4 D: an open repeat (not late) is one faint dot; tasks keep their teal dots; a missed repeat stays late', () => {
  assert.deepEqual(dayMark([{ status: 'open', late: false, repeat: true }], false), { kind: 'open', count: 0, late: false, due: false, faint: true });
  assert.deepEqual(dayMark([{ status: 'open', late: false }, { status: 'open', late: false, repeat: true }], false), { kind: 'open', count: 1, late: false, due: false, faint: true });
  assert.deepEqual(dayMark([{ status: 'missed', late: false, repeat: true }], false), { kind: 'open', count: 1, late: true, due: false, faint: false });
  assert.deepEqual(dayMark([{ status: 'done', late: false, repeat: true }], false).kind, 'done');
});
