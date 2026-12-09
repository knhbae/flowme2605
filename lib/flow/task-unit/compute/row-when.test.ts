// 핵심 줄 A (12/9): the [언제] pill's words (row-when.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rowDayWord, rowWhen } from './row-when';

const T = '2026-12-09';
const day = (over: Partial<Parameters<typeof rowWhen>[0]> = {}) =>
  ({ do_unit: 'day', do_date: T, do_time: null, due_date: null, status: 'open', ...over });

test("a row on its list's day shows only its time; a dated row without a time leaves the place empty; no date is 달력 +", () => {
  assert.deepEqual(rowWhen(day({ do_time: '20:10:00' }), { unit: 'day', date: T }, '20:10', T), { label: '20:10', tone: 'plain', aria: '언제 20:10' });
  // Codex FIX 5 (12/9 총괄 rule): 오늘에 배정된 '장보기' has a date the list already says, so no '달력 +'.
  assert.equal(rowWhen(day(), { unit: 'day', date: T }, null, T), null);
  assert.deepEqual(rowWhen(day({ do_unit: 'none', do_date: null }), { unit: 'day', date: T }, null, T), { label: '', tone: 'empty', aria: '언제 정하기' });
  // No list given: its own day is the list's (time only, as the label above the title was).
  assert.equal(rowWhen(day({ do_time: '09:00:00' }), null, '09:00', T)?.label, '09:00');
});

test('elsewhere the day word goes before the time (folder lists, a 하위 할 일 on another day)', () => {
  const folder = { unit: 'none', date: null };
  assert.equal(rowWhen(day({ do_date: '2026-12-10', do_time: '15:00:00' }), folder, null, T)?.label, '내일 15:00');
  assert.equal(rowWhen(day({ do_date: '2026-12-18' }), folder, null, T)?.label, '12/18');
  assert.equal(rowWhen(day({ do_date: '2026-12-20', do_time: '15:00:00' }), { unit: 'day', date: T }, null, T)?.label, '12/20 15:00');
  assert.equal(rowWhen(day({ do_unit: 'week', do_date: '2026-12-07' }), folder, null, T)?.label, '이번 주');
  assert.equal(rowWhen(day({ do_unit: 'week', do_date: '2026-12-07' }), { unit: 'week', date: '2026-12-07' }, null, T), null);
  assert.equal(rowWhen(day({ do_unit: 'week', do_date: '2026-12-07' }), { unit: 'day', date: T }, '오늘 20:00', T)?.label, '오늘 20:00');
  assert.equal(rowDayWord(T, T), '오늘');
});

test('마감 is red: the pill itself when nothing else shows; beside the time pill when near or past (12/9 총괄 rule)', () => {
  const list = { unit: 'day', date: T };
  assert.deepEqual(rowWhen(day({ do_unit: 'none', do_date: null, due_date: '2026-12-11' }), list, null, T),
    { label: '~12/11', tone: 'due', aria: '마감 12/11 · 2일 남음' });
  assert.equal(rowWhen(day({ due_date: '2026-12-07' }), list, null, T)?.aria, '마감 12/7 · 2일 지남');
  assert.deepEqual(rowWhen(day({ do_time: '15:30:00', due_date: '2026-12-11' }), list, '15:30', T),
    { label: '15:30', tone: 'plain', aria: '언제 15:30', due: { label: '~12/11', aria: '마감 12/11 · 2일 남음' } });
  // A folder row with only a date: the pill says the day, the due goes beside it.
  assert.equal(rowWhen(day({ due_date: '2026-12-10' }), { unit: 'none', date: null }, null, T)?.due?.label, '~12/10');
  // However far, the 마감 goes beside the time (Codex 2차 FIX 2).
  assert.equal(rowWhen(day({ do_time: '15:30:00', due_date: '2027-01-30' }), list, '15:30', T)?.due?.label, '~1/30');
});

test('a done or skipped row keeps its time but never shows the empty pill or a 마감', () => {
  assert.equal(rowWhen(day({ status: 'done', do_unit: 'none', do_date: null }), { unit: 'day', date: T }, null, T), null);
  assert.deepEqual(rowWhen(day({ status: 'done', do_time: '10:00:00', due_date: T }), { unit: 'day', date: T }, '10:00', T)?.tone, 'plain');
});
