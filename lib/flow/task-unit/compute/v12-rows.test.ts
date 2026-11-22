import test from 'node:test';
import assert from 'node:assert/strict';
import { planV4Rows } from './today-v4';
import { addDays } from './dates';
import { periodStart } from './workspace';

const keys = (rows: ReturnType<typeof planV4Rows>) => rows.map(r => r.kind === 'empty' ? 'empty:' + r.dates.join(',') : r.key);
const plan = (today: string, filled: string[], split?: string[], end = addDays(today, 20)) => planV4Rows({
  start: today, end, today, dayHasContent: d => filled.includes(d), periodHasContent: () => false,
  emptyUntil: addDays(periodStart('week', today), 6), split: split ? new Set(split) : undefined,
});

test('V12-1: empty days after tomorrow inside this week are thin rows; consecutive ones share a row', () => {
  // Tuesday 11/17 (as in the mockup): tomorrow 18 always shows; 19·20 empty, 21 has a task, 22 (Sunday) empty.
  assert.deepEqual(keys(plan('2026-11-17', ['2026-11-21', '2026-11-25'])),
    ['day/2026-11-17', 'day/2026-11-18', 'empty:2026-11-19,2026-11-20', 'day/2026-11-21', 'empty:2026-11-22', 'day/2026-11-25']);
});

test('V12-1: after the week ends, empty days are left out as before; today and tomorrow are never thin', () => {
  const rows = keys(plan('2026-11-21', []));
  assert.deepEqual(rows, ['day/2026-11-21', 'day/2026-11-22'], 'Saturday: only Sunday (tomorrow) is left in the week; next week shows nothing empty');
  assert.ok(!keys(plan('2026-11-17', [])).some(k => /empty:.*2026-11-2[3-9]/.test(k)), 'next week has no thin rows');
});

test('V12-1: a split run shows one thin row per day (and stays split)', () => {
  assert.deepEqual(keys(plan('2026-11-17', ['2026-11-21'], ['2026-11-19', '2026-11-20'])).slice(2, 5),
    ['empty:2026-11-19', 'empty:2026-11-20', 'day/2026-11-21']);
});

test('V12-1: a run does not cross a month; the month divider sits between', () => {
  // Tuesday 12/29: the week runs to Sunday 1/3. Tomorrow 12/30; 12/31 alone, then 1월, then 1/1~1/3 together.
  assert.deepEqual(keys(plan('2026-12-29', [], undefined, '2027-01-03')),
    ['day/2026-12-29', 'day/2026-12-30', 'empty:2026-12-31', 'month/2027-01', 'empty:2027-01-01,2027-01-02,2027-01-03']);
});

test('without emptyUntil nothing changes (the earlier rows)', () => {
  const rows = planV4Rows({ start: '2026-11-17', end: '2026-11-30', today: '2026-11-17', dayHasContent: d => d === '2026-11-21', periodHasContent: () => false });
  assert.deepEqual(rows.map(r => r.key), ['day/2026-11-17', 'day/2026-11-18', 'day/2026-11-21']);
});
