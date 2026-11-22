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

const headsPlan = (today: string, days: string[], periods: string[], end: string) => planV4Rows({
  start: today, end, today, dayHasContent: d => days.includes(d), periodHasContent: (u, d) => periods.includes(u + '/' + d),
  emptyUntil: addDays(periodStart('week', today), 6), heads: true,
});
test('V12-2 (the mockup): week/month headers only where there is something; a one-week month drops its week header', () => {
  assert.deepEqual(keys(headsPlan('2026-11-17', ['2026-11-21', '2026-11-28', '2026-12-12'], ['week/2026-11-23', 'month/2026-12-01', 'month/2027-02-01'], '2027-02-28')), [
    'day/2026-11-17', 'day/2026-11-18', 'empty:2026-11-19,2026-11-20', 'day/2026-11-21', 'empty:2026-11-22',
    'whead/2026-11-23', 'week/2026-11-23', 'day/2026-11-28',
    'mhead/2026-12', 'month/2026-12-01', 'day/2026-12-12',
    'mhead/2027-02', 'month/2027-02-01',
  ]);
});
test('V12-2: a later month with dated tasks in two weeks keeps both week headers; the week from 11/30 comes before 12월 (dates order)', () => {
  assert.deepEqual(keys(headsPlan('2026-11-17', ['2026-12-03', '2026-12-12'], ['month/2026-12-01'], '2026-12-31')).slice(3), [
    'whead/2026-11-30', 'mhead/2026-12', 'month/2026-12-01', 'day/2026-12-03', 'whead/2026-12-07', 'day/2026-12-12',
  ]);
});
test('V12-2: on a Sunday tomorrow is next week: its header comes first, and tomorrow still shows when empty', () => {
  assert.deepEqual(keys(headsPlan('2026-11-22', [], [], '2026-12-31')), ['day/2026-11-22', 'whead/2026-11-23', 'day/2026-11-23']);
});
test('V12-2: an empty week or month has no header; without heads the old rows stay', () => {
  assert.deepEqual(keys(headsPlan('2026-11-17', ['2027-01-20'], [], '2027-01-31')), ['day/2026-11-17', 'day/2026-11-18', 'empty:2026-11-19,2026-11-20,2026-11-21,2026-11-22', 'mhead/2027-01', 'day/2027-01-20']);
  const old = planV4Rows({ start: '2026-11-17', end: '2026-12-31', today: '2026-11-17', dayHasContent: d => d === '2026-12-12', periodHasContent: (u, d) => u + '/' + d === 'month/2026-12-01' });
  assert.deepEqual(old.map(r => r.key), ['day/2026-11-17', 'day/2026-11-18', 'month/2026-12', 'month/2026-12-01', 'day/2026-12-12']);
});

test('V12-2 (QA, repeat gap): next week starting in November with its first task in December: the week header comes first', () => {
  // Monday 11/23: next week is 11/30~12/6 and its first task is on 12/1.
  assert.deepEqual(keys(headsPlan('2026-11-23', ['2026-12-01', '2026-12-03', '2026-12-08'], [], '2026-12-31')).filter(k => !k.startsWith('day/2026-11') && !k.startsWith('empty')), [
    'whead/2026-11-30', 'mhead/2026-12', 'day/2026-12-01', 'day/2026-12-03', 'whead/2026-12-07', 'day/2026-12-08',
  ]);
});

test('repeats on the today list: up to the end of this week only (later ones stay on the calendar)', () => {
  const { repeatOnTodayList } = require('./today-v4') as typeof import('./today-v4');
  assert.equal(repeatOnTodayList('2026-11-26', '2026-11-23'), true, 'this week');
  assert.equal(repeatOnTodayList('2026-11-29', '2026-11-23'), true, 'Sunday, the end of this week');
  assert.equal(repeatOnTodayList('2026-11-30', '2026-11-23'), false, 'next week');
  assert.equal(repeatOnTodayList('2026-11-23', '2026-11-22'), true, 'on a Sunday tomorrow (next week) still shows, with its repeats');
  assert.equal(repeatOnTodayList('2026-11-24', '2026-11-22'), false, 'the day after tomorrow next week does not');
});
