// 반복 기록 보기 (12/5): the numbers, dots and fixes of the 기록 tab (compute/repeat-history.ts). The pull-up fixture is the
// mockup's (style-mockup/repeat-history-v1.html): 평일마다 · 목표 3회 from 11/2, today 12/5 (Sat).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuGoal } from '../model/goal';
import type { TuOccurrence, TuRepeat, TuRepeatRule } from '../model/types';
import {
  cleanFixAmount, doneButtonText, historyDayLabel, historyDays, historyFixNotice, historyFixOp, historyStateText, historyStats,
  historyValueText, markOf, repeatHistoryView, repeatLine,
} from './repeat-history';

const TODAY = '2026-12-05';
const GOAL: TuGoal = { target: 3, unit: '회' };

function rep(id: string, over: Partial<TuRepeat> = {}): TuRepeat {
  return { id, folder_id: null, title: '매달리기 + 풀업', memo: null, time: null, checklist: [], rule: { freq: 'weekdays' } as TuRepeatRule,
    start_date: '2026-11-02', ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null, ext: {}, delete_batch: null,
    origin: null, own_values: {}, groups: {}, goal: GOAL, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over } as TuRepeat;
}
let seq = 10;
function occ(repeat_id: string, day: string, status: TuOccurrence['status'], over: Partial<TuOccurrence> = {}): TuOccurrence {
  return { repeat_id, day, status, percent: status === 'done' ? 100 : 0, time: null, done_on: status === 'done' ? day : null, title_snapshot: '',
    done_item_ids: [], detached_task_id: null, memo: null, ext: {}, at_ms: 0, device_id: 'd', seq: seq++, created_at: '', updated_at: '',
    deleted_at: null, ...over } as TuOccurrence;
}
const full = (id: string, day: string, amount = 3) => occ(id, day, 'done', { amount, done_kind: 'full' });
const part = (id: string, day: string, amount = 2) => occ(id, day, 'done', { amount, done_kind: 'partial' });
const skip = (id: string, day: string) => occ(id, day, 'skipped');

/** November as the mockup draws it: 11/4 · 11/18 덜 함, 11/10 · 11/24–27 · 11/30 넘김, 11/23 놓침, the other weekdays 3회. December 1–4: 3 · 2 · 3 · 3. */
function pullups(id = 'r1', fixed23?: TuOccurrence) {
  const rows: TuOccurrence[] = [];
  for (const d of [2, 3, 5, 6, 9, 11, 12, 13, 16, 17, 19, 20]) rows.push(full(id, '2026-11-' + String(d).padStart(2, '0')));
  rows.push(part(id, '2026-11-04'), part(id, '2026-11-18'));
  for (const d of [10, 24, 25, 26, 27, 30]) rows.push(skip(id, '2026-11-' + String(d).padStart(2, '0')));
  if (fixed23) rows.push(fixed23);
  rows.push(full(id, '2026-12-01'), part(id, '2026-12-02'), full(id, '2026-12-03'), full(id, '2026-12-04'));
  return rows;
}
const values = (v: NonNullable<ReturnType<typeof repeatHistoryView>>) => v.cards.map(c => [c.label, c.value + (c.sub ? ' ' + c.sub : '')]);

test('this month with a goal: 4/4일 (덜 함 counts as a day done), 평균 2.8회 / 3회, 연속 4일; 12/5 is a rest day and today', () => {
  const v = repeatHistoryView({ repeats: [rep('r1')], occurrences: pullups(), repeatId: 'r1', today: TODAY, month: TODAY })!;
  assert.deepEqual(values(v), [['이번 달', '4/4일'], ['평균', '2.8회 / 3회'], ['연속', '4일']]);
  assert.equal(v.title, '2026년 12월');
  assert.deepEqual([v.prev?.label, v.next], ['‹ 11월', null], 'no future month');
  assert.equal(v.weeks, 5);
  const cell = (day: string) => v.cells.find(c => c?.day === day)!;
  assert.deepEqual(['2026-12-01', '2026-12-02', '2026-12-05', '2026-12-07', '2026-12-12'].map(d => cell(d).mark), ['full', 'half', 'rest', 'open', 'rest']);
  assert.equal(v.cells[0], null, '12/1 is a Tuesday: Monday is padding');
  assert.equal(cell(TODAY).today, true);
  assert.equal(cell(TODAY).editable, false, 'today never opens the fix line');
  assert.equal(cell('2026-12-02').editable, true);
  assert.deepEqual(v.recent.map(d => [historyDayLabel(d.day), historyValueText(d, GOAL)]), [['12/4 금', '3회'], ['12/3 목', '3회'], ['12/2 수', '2/3회']]);
});

test('a past month: 11월 14/15일 (넘김 left out of M), 평균 2.7회, six weeks; before the start is outside the repeat', () => {
  const v = repeatHistoryView({ repeats: [rep('r1')], occurrences: pullups(), repeatId: 'r1', today: TODAY, month: '2026-11-15' })!;
  assert.deepEqual(values(v), [['11월', '14/15일'], ['평균', '2.7회 / 3회'], ['연속', '4일']]);
  assert.deepEqual([v.prev, v.next?.label, v.weeks], [null, '12월 ›', 6], 'no month before the start');
  const cell = (day: string) => v.cells.find(c => c?.day === day)!;
  assert.deepEqual(['2026-11-01', '2026-11-23', '2026-11-24', '2026-11-28'].map(d => cell(d).mark), ['none', 'miss', 'skip', 'rest']);
  assert.equal(cell('2026-11-01').editable, false);
  assert.deepEqual(v.recent.map(d => historyValueText(d, GOAL)), ['이번은 안 함', '이번은 안 함', '이번은 안 함'], 'the last three records of the month shown');
  // Asking past either end lands on the first or the current month.
  assert.equal(repeatHistoryView({ repeats: [rep('r1')], occurrences: pullups(), repeatId: 'r1', today: TODAY, month: '2026-08-01' })!.month, '2026-11-01');
  assert.equal(repeatHistoryView({ repeats: [rep('r1')], occurrences: pullups(), repeatId: 'r1', today: TODAY, month: '2027-02-01' })!.month, '2026-12-01');
});

test('연속 is not broken by 넘김 or rest days across the month: fixing 11/23 joins 11/2 … 12/4 into 19일, 11월 15/15일 · 2.9회', () => {
  const fixed = full('r1', '2026-11-23');
  const v = repeatHistoryView({ repeats: [rep('r1')], occurrences: pullups('r1', fixed), repeatId: 'r1', today: TODAY, month: '2026-11-01' })!;
  assert.deepEqual(values(v), [['11월', '15/15일'], ['평균', '2.9회 / 3회'], ['연속', '19일']]);
  assert.equal(v.stats.total, 19);
});

test('without a goal: 이번 달 · 연속 · 모두 N번; today done counts, today not done yet neither counts nor breaks 연속', () => {
  const daily = rep('s1', { title: '영양제 먹기', rule: { freq: 'daily' }, start_date: '2026-12-01', goal: null });
  const base = [occ('s1', '2026-12-01', 'done'), occ('s1', '2026-12-03', 'done'), skip('s1', '2026-12-04')];
  const doneToday = repeatHistoryView({ repeats: [daily], occurrences: [...base, occ('s1', TODAY, 'done')], repeatId: 's1', today: TODAY, month: TODAY })!;
  assert.deepEqual(values(doneToday), [['이번 달', '3/4일'], ['연속', '2일'], ['모두', '3번']]);
  assert.equal(doneToday.cells.find(c => c?.day === '2026-12-02')!.mark, 'miss');
  const notYet = repeatHistoryView({ repeats: [daily], occurrences: base, repeatId: 's1', today: TODAY, month: TODAY })!;
  assert.deepEqual(values(notYet), [['이번 달', '2/3일'], ['연속', '1일'], ['모두', '2번']]);
  assert.equal(notYet.cells.find(c => c?.day === TODAY)!.mark, 'open');
  assert.deepEqual(notYet.recent.map(d => historyValueText(d, null)), ['이번은 안 함', '끝낸 일', '놓침']);
  // Something done today already counts (규칙 1: 조금이라도 했으면 한 날).
  const goalDaily = { ...daily, goal: { target: 8, unit: '잔' } };
  const some = repeatHistoryView({ repeats: [goalDaily], occurrences: [...base, occ('s1', TODAY, 'open', { amount: 2 })], repeatId: 's1', today: TODAY, month: TODAY })!;
  assert.equal(some.cells.find(c => c?.day === TODAY)!.mark, 'half');
  assert.deepEqual([some.stats.did, some.stats.due, some.stats.streak], [3, 4, 2]);
});

test('marks: a done round under the goal is 덜 함, an open past round with some recorded is 덜 함, 진행률 partial is 덜 함', () => {
  assert.equal(markOf(GOAL, occ('r', '2026-12-01', 'done', { amount: 1 }), 'day', '2026-12-01', TODAY), 'half');
  assert.equal(markOf(GOAL, occ('r', '2026-12-01', 'done', { amount: null }), 'day', '2026-12-01', TODAY), 'full', 'done before goals: 했음');
  assert.equal(markOf(GOAL, occ('r', '2026-12-01', 'open', { amount: 1 }), 'day', '2026-12-01', TODAY), 'half');
  assert.equal(markOf(GOAL, undefined, 'day', '2026-12-01', TODAY), 'miss');
  assert.equal(markOf(GOAL, undefined, 'day', '2026-12-09', TODAY), 'open');
  assert.equal(markOf({ target: 100, unit: '%' }, occ('r', '2026-12-01', 'done', { done_kind: 'partial', amount: 40 }), 'day', '2026-12-01', TODAY), 'half');
  assert.equal(markOf(null, occ('r', '2026-12-01', 'open', { percent: 50 }), 'day', '2026-12-01', TODAY), 'miss', 'no goal: no half');
  // A week's round is missed only once its week is over.
  assert.equal(markOf(null, undefined, 'week', '2026-11-30', TODAY), 'open');
  assert.equal(markOf(null, undefined, 'week', '2026-11-23', TODAY), 'miss');
});

test('매주 안에 (a week round): the current week is not missed; 이번 달 counts in 번 and 연속 in 주', () => {
  const weekly = rep('w1', { rule: { freq: 'weekly', period_only: true }, start_date: '2026-11-02', goal: null });
  const v = repeatHistoryView({ repeats: [weekly], occurrences: [occ('w1', '2026-11-02', 'done'), occ('w1', '2026-11-16', 'done'), occ('w1', '2026-11-23', 'done')],
    repeatId: 'w1', today: TODAY, month: TODAY })!;
  assert.equal(v.cells.find(c => c?.day === '2026-11-30'), undefined, 'not in December');
  const nov = repeatHistoryView({ repeats: [weekly], occurrences: [occ('w1', '2026-11-02', 'done'), occ('w1', '2026-11-16', 'done'), occ('w1', '2026-11-23', 'done')],
    repeatId: 'w1', today: TODAY, month: '2026-11-01' })!;
  assert.deepEqual(['2026-11-09', '2026-11-30'].map(d => nov.cells.find(c => c?.day === d)!.mark), ['miss', 'open']);
  assert.deepEqual(values(nov), [['11월', '3/4번'], ['연속', '2주'], ['모두', '3번']]);
});

test('a split repeat is one line: the earlier series\' days show under the new one, each fix goes to the day\'s owner', () => {
  const a = rep('ra', { stopped_on: '2026-12-01' });
  const b = rep('rb', { start_date: '2026-12-01', prev_repeat_id: 'ra', title: '풀업 4회', goal: { target: 4, unit: '회' } });
  assert.deepEqual(repeatLine([b, a], 'rb').map(r => r.id), ['ra', 'rb']);
  assert.deepEqual(repeatLine([b, a], 'ra').map(r => r.id), ['ra', 'rb']);
  const occs = [full('ra', '2026-11-27'), full('rb', '2026-12-01', 4), full('rb', '2026-12-02', 4)];
  const v = repeatHistoryView({ repeats: [a, b], occurrences: occs, repeatId: 'ra', today: TODAY, month: '2026-11-01' })!;
  assert.equal(v.series.id, 'rb', 'named and measured by the running series');
  const c30 = v.cells.find(c => c?.day === '2026-11-30')!;
  assert.deepEqual([c30.mark, c30.owner?.id], ['miss', 'ra']);
  const op = historyFixOp(c30.owner!, c30.day, c30.occurrence, { kind: 'done' }, TODAY, 1)!;
  assert.deepEqual([op.id, op.day, op.value], ['ra', '2026-11-30', { status: 'done', percent: 100, done_on: '2026-11-30', done_kind: 'full', amount: 3 }], 'the owner\'s own goal');
  const dec = historyDays([a, b], occs, '2026-12-01', '2026-12-02', TODAY);
  assert.deepEqual([...dec.values()].map(d => [d.day, d.owner?.id, d.mark]), [['2026-12-01', 'rb', 'full'], ['2026-12-02', 'rb', 'full']]);
  assert.equal(repeatHistoryView({ repeats: [{ ...a, deleted_at: 'x' }, { ...b, deleted_at: 'x' }], occurrences: occs, repeatId: 'rb', today: TODAY, month: TODAY }), null);
});

test('a stopped repeat: days after its stop are outside it (no dot), and stats stop there', () => {
  const stopped = rep('st', { rule: { freq: 'daily' }, start_date: '2026-12-01', stopped_on: '2026-12-03', goal: null });
  const v = repeatHistoryView({ repeats: [stopped], occurrences: [occ('st', '2026-12-01', 'done')], repeatId: 'st', today: TODAY, month: TODAY })!;
  assert.deepEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map(d => v.cells.find(c => c?.day === d)!.mark), ['full', 'miss', 'none', 'none']);
  assert.deepEqual([v.stats.did, v.stats.due], [1, 2]);
});

test('fix commands: one occ.put on that day only, done_on the day itself; today and future refused', () => {
  const r = rep('r1');
  const miss = undefined;
  const done = historyFixOp(r, '2026-11-23', miss, { kind: 'done' }, TODAY, 1)!;
  assert.deepEqual([done.kind, done.id, done.day, done.base, done.value],
    ['occ.put', 'r1', '2026-11-23', 0, { status: 'done', percent: 100, done_on: '2026-11-23', done_kind: 'full', amount: 3 }]);
  const halfRow = part('r1', '2026-12-02');
  assert.deepEqual(historyFixOp(r, '2026-12-02', halfRow, { kind: 'done' }, TODAY, 1)!.value,
    { status: 'done', percent: 100, done_on: '2026-12-02', done_kind: 'full', amount: 3 }, '덜 함 filled to the goal');
  assert.equal(historyFixOp(r, '2026-12-02', halfRow, { kind: 'done' }, TODAY, 1)!.base, halfRow.seq, 'over the round as it is');
  assert.deepEqual(historyFixOp(r, '2026-11-23', miss, { kind: 'skip' }, TODAY, 1)!.value, { status: 'skipped', percent: 0 });
  assert.deepEqual(historyFixOp(r, '2026-11-23', miss, { kind: 'amount', amount: 2 }, TODAY, 1)!.value,
    { status: 'done', percent: 66, done_on: '2026-11-23', done_kind: 'partial', amount: 2 });
  assert.deepEqual(historyFixOp(r, '2026-11-23', miss, { kind: 'amount', amount: 5 }, TODAY, 1)!.value,
    { status: 'done', percent: 100, done_on: '2026-11-23', done_kind: 'full', amount: 5 });
  assert.deepEqual(historyFixOp(r, '2026-11-23', full('r1', '2026-11-23'), { kind: 'amount', amount: 0 }, TODAY, 1)!.value,
    { status: 'open', percent: 0, done_on: null, done_kind: null, amount: 0 }, '0 makes it 놓침 again');
  const plain = rep('p', { goal: null });
  assert.deepEqual(historyFixOp(plain, '2026-11-23', miss, { kind: 'done' }, TODAY, 1)!.value, { status: 'done', percent: 100, done_on: '2026-11-23' });
  assert.equal(historyFixOp(plain, '2026-11-23', miss, { kind: 'amount', amount: 1 }, TODAY, 1), null, 'no 양 without a goal');
  const pct = rep('q', { goal: { target: 100, unit: '%' } });
  assert.deepEqual(historyFixOp(pct, '2026-11-23', miss, { kind: 'amount', amount: 40 }, TODAY, 1)!.value,
    { status: 'done', percent: 40, done_on: '2026-11-23', done_kind: 'partial', amount: 40 });
  assert.equal(historyFixOp(r, TODAY, miss, { kind: 'done' }, TODAY, 1), null, 'today stays with 오늘 화면');
  assert.equal(historyFixOp(r, '2026-12-08', miss, { kind: 'done' }, TODAY, 1), null);
});

test('words: buttons, fix line, notice', () => {
  assert.equal(doneButtonText(GOAL), '끝낸 일 3회');
  assert.equal(doneButtonText({ target: 100, unit: '%' }), '끝낸 일');
  assert.equal(doneButtonText(null), '끝낸 일');
  assert.equal(historyStateText({ mark: 'miss', amount: 0 }, GOAL), '놓침');
  assert.equal(historyStateText({ mark: 'half', amount: 2 }, GOAL), '덜 함 · 2/3회');
  assert.equal(historyStateText({ mark: 'full', amount: 3 }, GOAL), '끝낸 일 · 3회');
  assert.equal(historyStateText({ mark: 'full', amount: null }, null), '끝낸 일');
  assert.equal(historyFixNotice('2026-11-23', { kind: 'done' }, GOAL), '11/23을 끝낸 일로 바꿨어요');
  assert.equal(historyFixNotice('2026-11-23', { kind: 'skip' }, GOAL), '11/23을 이번은 안 함으로 바꿨어요');
  assert.equal(historyFixNotice('2026-11-22', { kind: 'amount', amount: 2 }, GOAL), '11/22를 2회로 바꿨어요');
  assert.deepEqual(['2', '2.5', '0', ' 3 ', 'x', '-1', '1.234'].map(s => cleanFixAmount(s, GOAL)), [2, 2.5, 0, 3, null, null, null]);
  assert.deepEqual(['40', '101', '40.5'].map(s => cleanFixAmount(s, { target: 100, unit: '%' })), [40, null, null]);
});

test('historyStats alone: M leaves out 넘김 and an empty today, the average counts 놓침 as 0', () => {
  const days = historyDays([rep('r1')], pullups(), '2026-11-02', '2026-12-31', TODAY);
  assert.deepEqual(historyStats(days, '2026-11-01', TODAY, GOAL), { did: 14, due: 15, average: 2.7, streak: 4, total: 18 });
  assert.deepEqual(historyStats(days, '2026-12-01', TODAY, null), { did: 4, due: 4, average: null, streak: 4, total: 18 });
});
