/** 기록 종류 v3 interface (11/24): the goal, the numbers, and the op shapes every device must agree on. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { addAmount, goalKind, goalPercent, isAmount, isGoal, meetsGoal, timerAmount } from './goal';
import { isExtraValues, nextExtra, nextGoal, readGoal } from './task-extra';
import { isTuOp } from './wire';
import { validDraft } from '../server/flow-wire';

const head = { opId: 'op-1', id: 'task-1', at: 1 };

test('goal: a number over 0 and a unit of 1-10 characters; % only with 100; the unit picks the kind', () => {
  for (const g of [{ target: 8, unit: '잔' }, { target: 100, unit: '%' }, { target: 0.5, unit: '시간' }, { target: 300, unit: '쪽' }, { target: 1_000_000, unit: '원' }])
    assert.ok(isGoal(g), JSON.stringify(g));
  for (const g of [{ target: 50, unit: '%' }, { target: 0, unit: '잔' }, { target: -1, unit: '잔' }, { target: 8, unit: '' }, { target: 8, unit: '열한글자단위이름입니다' },
    { target: 8, unit: '잔\n' }, { target: 8, unit: ' 잔' }, { target: 8.123, unit: '잔' }, { target: 8, unit: '잔', per: 'day' }, { target: '8', unit: '잔' }, null])
    assert.equal(isGoal(g), false, JSON.stringify(g));
  assert.deepEqual(['%', '분', '시간', '잔', '세트', '쪽', 'km'].map((unit) => goalKind({ target: unit === '%' ? 100 : 1, unit })), ['percent', 'time', 'time', 'count', 'count', 'amount', 'amount']);
  assert.equal(goalKind(null), 'check');
});

test('numbers: percent for the older screens stops at 100; a goal is met at its target (진행률 asks first); sums keep two decimals', () => {
  assert.equal(goalPercent(3, { target: 8, unit: '잔' }), 37);
  assert.equal(goalPercent(10, { target: 8, unit: '잔' }), 100, '10/8잔 is 100');
  assert.equal(goalPercent(null, { target: 8, unit: '잔' }), null);
  assert.ok(meetsGoal(8, { target: 8, unit: '잔' }) && !meetsGoal(7, { target: 8, unit: '잔' }) && !meetsGoal(100, { target: 100, unit: '%' }));
  assert.equal(addAmount(0.1, 0.2), 0.3);
  assert.equal(addAmount(3, -5), 0, 'never below 0');
  assert.equal(timerAmount('2026-11-24T23:50:00Z', '2026-11-25T00:20:00Z', '분'), 30);
  assert.equal(timerAmount('2026-11-24T00:00:00Z', '2026-11-26T00:00:00Z', '분'), 720, 'capped at 12 hours');
  assert.equal(timerAmount('2026-11-24T10:00:00Z', '2026-11-24T11:30:00Z', '시간'), 1.5);
  assert.ok(isAmount(0) && isAmount(1.25) && !isAmount(1.234) && !isAmount(-1) && !isAmount(1_000_001));
});

test('a task goal lives in own_values next to the texts; changing one keeps the other', () => {
  const own = nextGoal({ place: '공원' }, { target: 30, unit: '분' });
  assert.deepEqual(own, { place: '공원', goal: { target: 30, unit: '분' } });
  assert.ok(isExtraValues(own));
  assert.deepEqual(readGoal(nextExtra(own, 'cost', '무료')), { target: 30, unit: '분' }, 'a text change keeps the goal');
  assert.deepEqual(nextGoal(own, null), { place: '공원' });
  assert.equal(isExtraValues({ goal: { target: 50, unit: '%' } }), false);
  assert.ok(isTuOp({ ...head, kind: 'task.set', base: 1, group: 'extra', value: { own_values: own } }));
});

test('record.put: older shape as before; amount (set) or add (+); a timer starts or stops; end; never amount with add', () => {
  const put = { ...head, kind: 'record.put', base: 3, day: '2026-11-24', percent: 37 };
  assert.ok(isTuOp(put), 'older devices');
  assert.ok(isTuOp({ ...put, amount: 3 }));
  assert.ok(isTuOp({ ...put, add: 1 }));
  assert.ok(isTuOp({ ...put, add: -1 }));
  assert.ok(isTuOp({ ...put, started: { from: null, to: '2026-11-24T10:00:00.000Z' } }), 'start');
  assert.ok(isTuOp({ ...put, add: 30, started: { from: '2026-11-24T10:00:00.000Z', to: null } }), 'stop with the minutes');
  assert.ok(isTuOp({ ...put, amount: 3, end: 'partial' }));
  for (const bad of [{ amount: 3, add: 1 }, { add: 0 }, { amount: -1 }, { started: { from: null, to: null } }, { started: { from: 'x', to: null } },
    { end: 'done' }, { undoOf: 'op-0', amount: 3 }, { extra: 1 }])
    assert.equal(isTuOp({ ...put, ...bad }), false, JSON.stringify(bad));
});

test('occ.put: the same fields on an occurrence; add may come with an empty value', () => {
  const occ = { ...head, id: 'repeat-1', kind: 'occ.put', base: 0, day: '2026-11-24' };
  assert.ok(isTuOp({ ...occ, value: { status: 'done', percent: 100 } }), 'older devices');
  assert.ok(isTuOp({ ...occ, value: {}, add: 1 }), '+1');
  assert.ok(isTuOp({ ...occ, value: { amount: 30, done_kind: 'full', status: 'done', percent: 100 } }));
  assert.ok(isTuOp({ ...occ, value: { started_at: null }, startedFrom: '2026-11-24T10:00:00.000Z', add: 25 }), 'stop');
  for (const bad of [{ value: {} }, { value: { amount: 3 }, add: 1 }, { value: {}, add: 1, startedFrom: null }, { value: { done_kind: 'half' } }, { value: { amount: 1.234 } }])
    assert.equal(isTuOp({ ...occ, ...bad }), false, JSON.stringify(bad));
});

test('repeat and Flow step goals; a Flow step never carries recorded numbers', () => {
  const row = { title: '물 마시기', rule: { freq: 'daily' }, start_date: '2026-11-24', ends: { kind: 'none' } };
  assert.ok(isTuOp({ ...head, id: 'repeat-1', kind: 'repeat.put', row }));
  assert.ok(isTuOp({ ...head, id: 'repeat-1', kind: 'repeat.put', row: { ...row, goal: { target: 8, unit: '잔' } } }));
  assert.ok(isTuOp({ ...head, id: 'repeat-1', kind: 'repeat.put', row: { ...row, goal: null } }));
  assert.equal(isTuOp({ ...head, id: 'repeat-1', kind: 'repeat.put', row: { ...row, goal: { target: 8 } } }), false);
  const step = { id: 's1', title: '물 마시기', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null };
  const draft = { title: '물', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', steps: [step] };
  assert.ok(validDraft(draft), 'steps published before');
  assert.ok(validDraft({ ...draft, steps: [{ ...step, goal: { target: 8, unit: '잔' } }] }));
  assert.equal(validDraft({ ...draft, steps: [{ ...step, goal: { target: 8, unit: '잔' }, amount: 3 }] }), false);
});
