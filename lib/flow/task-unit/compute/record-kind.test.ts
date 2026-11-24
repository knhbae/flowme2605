import test from 'node:test';
import assert from 'node:assert/strict';
import { amountText, canEndHere, chipTap, endedPart, chipText, cleanGoal, hasTimer, periodNote, quickOf, ringResult, ringTap, setAmount, shapeOf,
  stepOf, timerAdds, timerText, unitKind, type RecordView } from './record-kind';

const water: RecordView = { mode: 'goal', goal: { target: 8, unit: '잔' }, amount: 3, period: 'day', done: false };
const walk: RecordView = { mode: 'goal', goal: { target: 30, unit: '분' }, amount: 10, period: 'day', done: false };
const study: RecordView = { mode: 'goal', goal: { target: 2, unit: '시간' }, amount: 0.5, period: 'day', done: false };
const book: RecordView = { mode: 'goal', goal: { target: 300, unit: '쪽' }, amount: 120, period: 'task', done: false };
const report: RecordView = { mode: 'pct', goal: null, amount: 40, period: 'task', done: false };
const run: RecordView = { mode: 'goal', goal: { target: 3, unit: '회' }, amount: 1, period: 'week', done: false, durationMin: 30 };

// The suggestion chip's rules (the mockup's 12 cases and more) are 개발-C's authoring/goal-suggest.ts, tested there.
test('units decide the step, the quick values and the timer (시간 adds +30분 as 0.5)', () => {
  assert.deepEqual([unitKind('goal', '잔'), unitKind('goal', '분'), unitKind('goal', '시간'), unitKind('pct', '%'), unitKind('goal', '쪽')],
    ['count', 'min', 'hour', 'pct', 'amount']);
  assert.deepEqual([stepOf(water), stepOf(walk), stepOf(study), stepOf(report), stepOf(book)], [1, 10, 0.5, 10, 5]);
  assert.deepEqual(quickOf(study).map(q => [q.add, q.label]), [[0.5, '+30분'], [1, '+1시간'], [2, '+2시간']]);
  assert.deepEqual(quickOf(walk).map(q => q.label), ['+10분', '+30분', '+1시간']);
  assert.deepEqual(quickOf(water).map(q => q.label), ['+1잔', '+2잔', '+3잔']);
  assert.deepEqual(quickOf(book).map(q => q.label), ['+5쪽', '+10쪽', '+20쪽']);
  assert.deepEqual([hasTimer(walk), hasTimer(study), hasTimer(run), hasTimer(water), hasTimer(report)], [true, true, true, false, false]);
  assert.equal(timerAdds(walk, 0, 25 * 60000), 25);
  assert.equal(timerAdds(study, 0, 90 * 60000), 1.5);
  assert.equal(timerAdds(run, 0, 31 * 60000), 1, 'a count task\'s helper timer adds one; its time is not counted');
  assert.equal(timerText(0, 65_000), '1:05');
});

test('the five looks come from done, not from the amount', () => {
  assert.equal(shapeOf({ ...water, amount: 0 }), 'none');
  assert.equal(shapeOf(water), 'prog');
  assert.equal(shapeOf({ ...book, done: true }), 'partdone');
  assert.equal(shapeOf({ ...water, amount: 8, done: true }), 'reach');
  assert.equal(shapeOf({ ...walk, amount: 40, done: true }), 'over');
  assert.equal(shapeOf({ ...water, amount: 8, done: false }), 'prog', 'a full amount reopened is not ended');
  assert.equal(amountText(water), '3/8잔');
  assert.equal(amountText(report), '40%');
  assert.equal(amountText({ mode: 'goal', goal: { target: 240, unit: '분' }, amount: 90, period: 'week', done: false }), '1시간 30분/4시간');
  assert.equal(chipText({ ...book, done: true }), '120/300쪽 · 여기까지');
});

test('chip and ring: +1 only for a count goal running; a timer shows on the chip and a tap opens the sheet (Gemini 3rd)', () => {
  assert.equal(chipTap(water), 'plus');
  assert.equal(chipTap({ ...water, amount: 8, done: true }), 'sheet', 'a reached goal: the number only, the sheet');
  assert.equal(chipTap(walk), 'sheet');
  assert.equal(chipTap(report), 'sheet');
  assert.equal(chipTap({ ...run, timerStartedAt: 1000 }), 'sheet');
  assert.equal(chipText({ ...run, timerStartedAt: 0 }, 125_000), '▶ 2:05');
  assert.equal(ringTap({ mode: 'check', goal: null, amount: 0, period: 'task', done: false }), 'toggle');
  assert.deepEqual(ringResult(walk), { amount: 30, done: true, notice: '30/30분 끝냈어요' });
  assert.deepEqual(ringResult({ ...walk, amount: 30, done: true }), { amount: 30, done: false, notice: '완료를 풀었어요' });
  assert.deepEqual(ringResult(report), { amount: 100, done: true, notice: '100% 끝냈어요' });
});

test('setting the amount: reaching ends, lowering below the goal reopens (Gemini 3rd), 여기까지 only below the goal', () => {
  assert.deepEqual(setAmount(water, 8), { amount: 8, done: true, notice: '오늘 8잔 다 채웠어요 · 끝냄' });
  assert.deepEqual(setAmount({ ...water, amount: 8, done: true }, 10), { amount: 10, done: true, notice: undefined }, 'going over keeps it ended');
  assert.deepEqual(setAmount({ ...water, amount: 8, done: true }, 5), { amount: 5, done: false }, '8 → 5 reopens');
  assert.deepEqual(setAmount({ ...book, done: true }, 150), { amount: 150, done: true }, 'an early end stays ended');
  assert.deepEqual(setAmount(book, 120, { part: true }), { amount: 120, done: true, notice: '120/300쪽에서 여기까지로 끝냈어요' });
  assert.equal(canEndHere(book), true);
  assert.equal(canEndHere(book, 300), false, '여기까지 is not offered at the goal');
  assert.equal(canEndHere({ ...book, done: true }), false);
  assert.deepEqual(setAmount(report, 100), { amount: 100, done: false, ask: 'end-100' }, '진행률 100 asks first');
  assert.deepEqual(setAmount({ ...report, amount: 100, done: true }, 70), { amount: 70, done: false });
  assert.deepEqual(setAmount(report, 130), { amount: 100, done: false, ask: 'end-100' });
});

test('the edit sheet: the goal written, and the note on which count resets', () => {
  assert.deepEqual(cleanGoal(8, ' 잔 '), { target: 8, unit: '잔' });
  assert.equal(cleanGoal(0, '잔'), null);
  assert.equal(cleanGoal(8, ''), null);
  assert.deepEqual(cleanGoal(8, '열글자단위입니다요요'), { target: 8, unit: '열글자단위입니다요요' }, 'ten characters fit');
  assert.equal(cleanGoal(8, '열한 글자 넘는 단위'), null);
  assert.match(periodNote('day', '잔', '매일'), /^매일 반복이라 날마다 0부터 세요\. 칩을 한 번 누를 때마다 \+1/);
  assert.match(periodNote('week', '회'), /한 주마다 0부터/);
  assert.match(periodNote('task', '쪽'), /끝날 때까지 쌓여요.*칩을 누르면 기록 창/);
});

test('endedPart: one answer for the chip, the title and 자세히 (Codex int-g r3 P2)', () => {
  assert.equal(endedPart({ ...water, amount: 4, done: true, part: true, goal: { target: 3, unit: '잔' } }), true, '여기까지, then the goal lowered under it');
  assert.equal(shapeOf({ ...water, amount: 4, done: true, part: true, goal: { target: 3, unit: '잔' } }), 'partdone');
  assert.equal(endedPart({ ...water, mode: 'pct', goal: { target: 100, unit: '%' }, amount: 100, done: true, part: true }), true, '여기까지, then 진행률');
  assert.equal(endedPart({ ...water, amount: 5, done: true }), true, 'ended under the goal');
  assert.equal(endedPart({ ...water, amount: 8, done: true }), false, 'reached');
  assert.equal(endedPart({ ...water, amount: 5, done: false, part: true }), false, 'not ended');
  assert.equal(endedPart({ ...water, mode: 'check', goal: null, amount: 0, done: true, part: true }), false, '체크 has no 여기까지');
});
