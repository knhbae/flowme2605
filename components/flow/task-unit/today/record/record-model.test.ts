import test from 'node:test';
import assert from 'node:assert/strict';
import { isTuOp } from '../../../../../lib/flow/task-unit/model/wire';
import type { TuDayRecord, TuOccurrence, TuRepeat, TuTask } from '../../../../../lib/flow/task-unit/model/types';
import { chipText, hasTimer, setAmount, shapeOf } from '../../../../../lib/flow/task-unit/compute/record-kind';
import {
  checkOps, durationMinutes, legacyPercent, occurrenceNoteOp, occurrenceRecordOp, occurrenceView,
  planOccurrenceRecordSheetCommands, planTaskRecordSheetCommands, recordHistory, repeatDuration,
  runningTimer, taskGoalOp, taskNoteOp, taskPercentOps, taskRecordOp, taskView,
} from './record-model';

const task = (own: unknown, extra: Partial<TuTask> = {}) => ({ id: 'task-00000000-0000-4000-8000-000000000001', seq: 4, status: 'open', percent: 0,
  own_values: own, title: '물 마시기', ...extra }) as unknown as TuTask;
const record = (day: string, amount: number | null, started_at: string | null = null) => ({ task_id: 't', day, amount, started_at, deleted_at: null }) as unknown as TuDayRecord;
const repeat = { id: 'repeat-00000000-0000-4000-8000-000000000002', goal: { target: 3, unit: '회' } } as unknown as TuRepeat;

test('기록 종류: a task and an occurrence read as the record view', () => {
  assert.equal(taskView(task(null), [], '2026-11-24').mode, 'check');
  const water = taskView(task({ goal: { target: 8, unit: '잔' } }), [record('2026-11-23', 5), record('2026-11-24', 3)], '2026-11-24');
  assert.deepEqual([water.mode, water.amount, water.goal], ['goal', 3, { target: 8, unit: '잔' }]);
  const carried = taskView(task({ goal: { target: 300, unit: '쪽' } }), [record('2026-11-20', 120)], '2026-11-24');
  assert.equal(carried.amount, 120, 'a one-off task carries its number to its end');
  const report = taskView(task({ goal: { target: 100, unit: '%' } }, { percent: 40 }), [], '2026-11-24');
  assert.deepEqual([report.mode, report.amount], ['pct', 40]);
  const running = taskView(task({ goal: { target: 30, unit: '분' }, duration: '30분' }), [record('2026-11-24', 10, '2026-11-24T03:00:00.000Z')], '2026-11-24');
  assert.equal(running.timerStartedAt, Date.parse('2026-11-24T03:00:00.000Z'));
  assert.deepEqual([durationMinutes('30분'), durationMinutes('1시간 30분'), durationMinutes('45'), durationMinutes('오래')], [30, 90, 45, null]);
  const week = occurrenceView(repeat, { amount: 1, status: 'open', percent: 33 } as unknown as TuOccurrence, 'week');
  assert.deepEqual([week.period, week.amount, week.goal], ['week', 1, { target: 3, unit: '회' }]);
});

test('what the person does becomes record.put / occ.put / task.set extra the wire accepts', () => {
  const water = task({ goal: { target: 8, unit: '잔' } });
  const view = taskView(water, [record('2026-11-24', 3)], '2026-11-24');
  const plus = taskRecordOp(water, 4, '2026-11-24', view, { kind: 'add', add: 1 }) as Record<string, unknown>;
  assert.deepEqual([plus.kind, plus.add, plus.amount, plus.percent], ['record.put', 1, undefined, 50]);
  const part = taskRecordOp(water, 4, '2026-11-24', view, { kind: 'set', result: { amount: 3, done: true } }) as Record<string, unknown>;
  assert.deepEqual([part.amount, part.end], [3, 'partial']);
  const full = taskRecordOp(water, 4, '2026-11-24', view, { kind: 'set', result: { amount: 8, done: true } }) as Record<string, unknown>;
  assert.deepEqual([full.amount, full.end, full.percent], [8, 'full', 100]);
  const reopen = taskRecordOp(water, 4, '2026-11-24', { ...view, amount: 8, done: true }, { kind: 'set', result: { amount: 5, done: false } }) as Record<string, unknown>;
  assert.equal(reopen.end, 'open');
  const start = taskRecordOp(water, 4, '2026-11-24', view, { kind: 'timer-start', at: '2026-11-24T03:00:00.000Z' }) as Record<string, unknown>;
  assert.deepEqual(start.started, { from: null, to: '2026-11-24T03:00:00.000Z' });
  // Codex r5b: a timer start sends the timer and the percent the task already has, never a percent of its own.
  const doneWater = task({ goal: { target: 8, unit: '잔' } }, { status: 'done', percent: 100 });
  const doneStart = taskRecordOp(doneWater, 4, '2026-11-24', taskView(doneWater, [], '2026-11-24'), { kind: 'timer-start', at: '2026-11-24T03:00:00.000Z' }) as Record<string, unknown>;
  assert.deepEqual([doneStart.percent, doneStart.end, doneStart.amount, doneStart.add], [100, undefined, undefined, undefined]);
  const roundStart = occurrenceRecordOp(repeat, { seq: 2, amount: null, status: 'done', percent: 100 } as unknown as TuOccurrence, '2026-11-24',
    occurrenceView(repeat, { amount: null, status: 'done', percent: 100 } as unknown as TuOccurrence, 'day'), { kind: 'timer-start', at: '2026-11-24T03:00:00.000Z' }) as Record<string, unknown>;
  assert.deepEqual(roundStart.value, { started_at: '2026-11-24T03:00:00.000Z' }, 'a round\'s timer start sends the timer alone (no percent, no ending)');
  // Codex r6d P1-5: a round's start always says which start it saw, so it never lands over one another device saved meanwhile.
  assert.ok(Object.hasOwn(roundStart, 'startedFrom') && roundStart.startedFrom === null, 'a start over no timer sends startedFrom null');
  const firstStart = occurrenceRecordOp(repeat, undefined, '2026-11-24', occurrenceView(repeat, undefined, 'day'),
    { kind: 'timer-start', at: '2026-11-24T03:00:00.000Z' }) as Record<string, unknown>;
  assert.ok(Object.hasOwn(firstStart, 'startedFrom') && firstStart.startedFrom === null, 'a round not made yet: startedFrom null');
  assert.ok(isTuOp(doneStart as never) && isTuOp(roundStart as never) && isTuOp(firstStart as never));
  const walkTask = task({ goal: { target: 30, unit: '분' } });
  const walk = taskView(walkTask, [record('2026-11-24', 10, '2026-11-24T03:00:00.000Z')], '2026-11-24');
  const stop = taskRecordOp(walkTask, 4, '2026-11-24', walk, { kind: 'timer-stop', from: '2026-11-24T03:00:00.000Z', at: '2026-11-24T03:25:00.000Z' }) as Record<string, unknown>;
  assert.deepEqual([stop.started, stop.add], [{ from: '2026-11-24T03:00:00.000Z', to: null }, 25]);
  const occ = occurrenceRecordOp(repeat, { seq: 2, amount: 2, status: 'open', percent: 67 } as unknown as TuOccurrence, '2026-11-23',
    occurrenceView(repeat, { amount: 2, status: 'open', percent: 67 } as unknown as TuOccurrence, 'week'), { kind: 'add', add: 1 }) as Record<string, unknown>;
  assert.deepEqual([occ.kind, occ.add, (occ.value as Record<string, unknown>).status, (occ.value as Record<string, unknown>).done_kind], ['occ.put', 1, undefined, undefined],
    'Codex int-g P1: the +1 that reaches 3/3회 carries no end (the server ends it), so a second device\'s +1 is not lost');
  const goal = taskGoalOp(task({ duration: '30분' }), { target: 8, unit: '잔' }) as Record<string, unknown>;
  assert.deepEqual(goal.value, { own_values: { duration: '30분', goal: { target: 8, unit: '잔' } } });
  for (const op of [plus, part, full, reopen, start, stop, occ, goal]) assert.ok(isTuOp(op!), JSON.stringify(op));
});

test('진행률 is one record.put; 체크 clears the percent a goal left; older percents read as 진행률', () => {
  const report = task(null, { percent: 40 });
  const view = taskView(report, [], '2026-11-24');
  assert.deepEqual([view.mode, view.amount], ['pct', 40], 'an older task with 40% and no goal is 진행률');
  assert.equal(legacyPercent({ percent: 100, status: 'done' } as TuTask), false, 'a plain done task (100) stays a check');
  const set = taskPercentOps(report, view, { amount: 60, done: false }, '2026-11-24') as Record<string, unknown>[];
  assert.deepEqual(set.map(o => [o.kind, o.percent]), [['record.put', 60]]);
  const fill = taskPercentOps(report, view, { amount: 100, done: true }, '2026-11-24') as Record<string, unknown>[];
  assert.deepEqual(fill.map(o => [o.kind, o.percent, o.end]), [['record.put', 100, 'full']]);
  const no = taskPercentOps(report, view, { amount: 100, done: false }, '2026-11-24') as Record<string, unknown>[];
  assert.deepEqual(no.map(o => [o.kind, o.percent, o.end]), [['record.put', 100, 'open']], 'Codex int-g P1: 아니요 at 100 stays open');
  const part = taskPercentOps(report, view, { amount: 40, done: true }, '2026-11-24') as Record<string, unknown>[];
  assert.deepEqual(part.map(o => [o.kind, o.end, o.amount, (o.value as { own_values?: unknown } | undefined)?.own_values]),
    [['task.set', undefined, undefined, { goal: { target: 100, unit: '%' } }], ['record.put', 'partial', 40, undefined]], 'Codex int-g P1: 여기까지 40% ends partial with its number');
  const reopen = taskPercentOps(task(null, { percent: 100, status: 'done' }), { ...view, amount: 100, done: true }, { amount: 100, done: false }, '2026-11-24') as Record<string, unknown>[];
  assert.deepEqual(reopen.map(o => [o.kind, o.percent, o.end]), [['record.put', 100, 'open']], '완료 풀기 keeps the number');
  const water = task({ goal: { target: 8, unit: '잔' } }, { percent: 37 });
  assert.deepEqual(checkOps(water, 'check').map(o => (o as { value: unknown }).value), [{ status: 'open', percent: 0, done_on: null }]);
  assert.deepEqual(checkOps(water, 'goal'), []);
  assert.equal(recordHistory([record('2026-11-22', 5), record('2026-11-23', 6), record('2026-11-24', 2)], '2026-11-24', '잔'), '11/23 6잔 · 11/22 5잔');
  for (const op of [...set, ...fill, ...no, ...part, ...reopen, ...checkOps(water, 'check')]) assert.ok(isTuOp(op), JSON.stringify(op));
});

test('a running timer stops on the day it started, with the start exactly as saved', () => {
  const saved = '2026-11-23T14:50:00.000+00:00';
  assert.deepEqual(runningTimer([record('2026-11-23', 10, saved), record('2026-11-24', null)], '2026-11-24'), { day: '2026-11-23', startedAt: saved });
  assert.equal(runningTimer([record('2026-11-24', 3)], '2026-11-24'), null);
  const walk = task({ goal: { target: 30, unit: '분' } });
  const view = taskView(walk, [record('2026-11-23', 10, saved)], '2026-11-24');
  assert.equal(view.timerStartedAt, Date.parse(saved));
  const stop = taskRecordOp(walk, 4, '2026-11-23', view, { kind: 'timer-stop', from: saved, at: '2026-11-23T15:10:00.000Z' }) as Record<string, unknown>;
  assert.deepEqual([stop.day, stop.started, stop.add], ['2026-11-23', { from: saved, to: null }, 20]);
});

test('Codex int-g: the record sheet sends only its change; the timer adds at most 720 minutes', () => {
  const water = task({ goal: { target: 8, unit: '잔' } });
  const view = taskView(water, [record('2026-11-24', 4)], '2026-11-24');
  const sheet = taskRecordOp(water, 9, '2026-11-24', view, { kind: 'set', result: { amount: 5, done: false }, from: 3, base: 4 }) as Record<string, unknown>;
  assert.deepEqual([sheet.add, sheet.amount, sheet.base, sheet.end], [2, undefined, 4, undefined], 'opened at 3, saved 5: +2 over what the store holds now');
  assert.equal(taskRecordOp(water, 9, '2026-11-24', view, { kind: 'set', result: { amount: 3, done: false }, from: 3, base: 4 }), null, 'nothing changed: nothing sent');
  const end = taskRecordOp(water, 9, '2026-11-24', view, { kind: 'set', result: { amount: 4, done: true }, from: 4, base: 4 }) as Record<string, unknown>;
  assert.deepEqual([end.add, end.amount, end.end, end.base], [undefined, undefined, 'partial', 4], '여기까지 alone: only the end, over the version seen');
  const occ = occurrenceRecordOp(repeat, { seq: 7, amount: 2, status: 'open', percent: 67 } as unknown as TuOccurrence, '2026-11-23',
    occurrenceView(repeat, { amount: 2, status: 'open', percent: 67 } as unknown as TuOccurrence, 'week'), { kind: 'set', result: { amount: 1, done: false }, from: 2, base: 5 }) as Record<string, unknown>;
  assert.deepEqual([occ.add, (occ.value as Record<string, unknown>).amount, occ.base], [-1, undefined, 5]);
  for (const op of [sheet, end, occ]) assert.ok(isTuOp(op as never), JSON.stringify(op));
  const walkTask = task({ goal: { target: 30, unit: '분' } });
  const walk = taskView(walkTask, [record('2026-11-23', 0, '2026-11-23T00:00:00.000Z')], '2026-11-24');
  const long = taskRecordOp(walkTask, 4, '2026-11-23', walk, { kind: 'timer-stop', from: '2026-11-23T00:00:00.000Z', at: '2026-11-24T05:00:00.000Z' }) as Record<string, unknown>;
  assert.equal(long.add, 720, 'a timer left running for 29 hours adds 720 minutes');
});

test('개발-C 460349eb: a repeat\'s 걸리는 시간 comes from its memo line, so 주 3회 걷기 · 30분 gets the 30분 helper timer', () => {
  assert.equal(repeatDuration('공원 한 바퀴\n걸리는 시간: 30분'), 30);
  assert.equal(repeatDuration('걸리는 시간:  1시간 30분  \n다른 줄'), 90);
  assert.deepEqual([repeatDuration(null), repeatDuration('시간 날 때'), repeatDuration('걸리는 시간: 오래')], [null, null, null]);
  const walk = { ...repeat, memo: '걸리는 시간: 30분' } as unknown as TuRepeat;
  const view = occurrenceView(walk, { amount: 1, status: 'open', percent: 33 } as unknown as TuOccurrence, 'week');
  assert.deepEqual([view.durationMin, hasTimer(view)], [30, true]);
  assert.equal(occurrenceView(repeat, undefined, 'week').durationMin, null);
});

const partRecord = (day: string, amount: number) => ({ task_id: 't', day, amount, started_at: null, done_kind: 'partial', deleted_at: null }) as unknown as TuDayRecord;
test('Codex int-g r2 P2: 여기까지 keeps its look after the goal is lowered or the kind changes; 진행률 at most 100', () => {
  const lowered = taskView(task({ goal: { target: 3, unit: '잔' } }, { status: 'done', percent: 100 }), [partRecord('2026-11-24', 4)], '2026-11-24');
  assert.deepEqual([lowered.part, shapeOf(lowered), chipText(lowered)], [true, 'partdone', '4/3잔 · 여기까지'], 'not 넘김');
  const toPct = taskView(task({ goal: { target: 100, unit: '%' } }, { status: 'done', percent: 100 }), [partRecord('2026-11-24', 120)], '2026-11-24');
  assert.deepEqual([toPct.mode, toPct.amount, shapeOf(toPct)], ['pct', 100, 'partdone'], '300쪽 ended at 120, now 진행률: not 120%');
  const toCheck = taskView(task(null, { status: 'done', percent: 100 }), [partRecord('2026-11-24', 120)], '2026-11-24');
  assert.equal(toCheck.mode, 'check', 'turned into 체크: a check, not 120%');
  const occ = occurrenceView(repeat, { amount: 2, status: 'done', percent: 100, done_kind: 'partial' } as unknown as TuOccurrence, 'week');
  assert.deepEqual([occ.part, shapeOf(occ)], [true, 'partdone']);
  assert.deepEqual(setAmount({ ...lowered, done: true }, 2), { amount: 2, done: true }, 'lowered further, an early end stays ended');
  assert.equal(setAmount(toPct, 42.5).amount, 43, '진행률 is a whole percent (Codex P3: 42.5 was refused)');
});

test('Codex int-g r2: a weekly occurrence ended on Wednesday has Wednesday as its 완료일; an ending sheet sends the number, not an add', () => {
  const week = occurrenceView(repeat, { seq: 3, amount: 2, status: 'open', percent: 67 } as unknown as TuOccurrence, 'week');
  const ring = occurrenceRecordOp(repeat, { seq: 3, amount: 2, status: 'open', percent: 67 } as unknown as TuOccurrence, '2026-11-23', week,
    { kind: 'set', result: { amount: 3, done: true } }, '2026-11-25') as Record<string, unknown>;
  assert.deepEqual([(ring.value as Record<string, unknown>).done_on, (ring.value as Record<string, unknown>).amount], ['2026-11-25', 3]);
  const part = occurrenceRecordOp(repeat, { seq: 3, amount: 0, status: 'open', percent: 0 } as unknown as TuOccurrence, '2026-11-23',
    occurrenceView(repeat, { seq: 3, amount: 0, status: 'open', percent: 0 } as unknown as TuOccurrence, 'week'),
    { kind: 'set', result: { amount: 2, done: true }, from: 0, base: 3 }, '2026-11-25') as Record<string, unknown>;
  assert.deepEqual([part.add, (part.value as Record<string, unknown>).amount, (part.value as Record<string, unknown>).done_kind, part.base], [undefined, 2, 'partial', 3],
    'Codex P1: 0 → 2 and 여기까지 in one save: the number and the end, no add (the server dropped the end of an add)');
  const water = task({ goal: { target: 8, unit: '잔' } });
  const end = taskRecordOp(water, 9, '2026-11-24', taskView(water, [record('2026-11-24', 3)], '2026-11-24'),
    { kind: 'set', result: { amount: 5, done: true }, from: 3, base: 4 }) as Record<string, unknown>;
  assert.deepEqual([end.add, end.amount, end.end, end.base], [undefined, 5, 'partial', 4]);
  for (const op of [ring, part, end]) assert.ok(isTuOp(op as never), JSON.stringify(op));
});

test('r3: note-only edits emit ONLY rec_values with no percent/amount/add/end/status/done_kind', () => {
  const pctTask = task({ goal: { target: 100, unit: '%' } }, { percent: 20, seq: 2 });
  const pctView = taskView(pctTask, [], '2026-11-26');
  const pctNoteOps = taskPercentOps(pctTask, pctView, { amount: 20, done: false }, '2026-11-26', 2, { note: '메모만' }, true) as Record<string, unknown>[];
  assert.equal(pctNoteOps.length, 1);
  assert.deepEqual(Object.keys(pctNoteOps[0]).sort(), ['at', 'base', 'day', 'id', 'kind', 'opId', 'rec_values']);
  assert.equal(pctNoteOps[0].percent, undefined);
  assert.equal(pctNoteOps[0].amount, undefined);
  assert.equal(pctNoteOps[0].add, undefined);
  assert.equal(pctNoteOps[0].end, undefined);
  assert.deepEqual(pctNoteOps[0].rec_values, { note: '메모만' });
  assert.ok(isTuOp(pctNoteOps[0]));

  const water = task({ goal: { target: 8, unit: '잔' } }, { seq: 4 });
  const goalView = taskView(water, [record('2026-11-26', 3)], '2026-11-26');
  const goalNoteOp = taskRecordOp(water, 4, '2026-11-26', goalView, {
    kind: 'set', result: { amount: 3, done: false }, from: 3, base: 4, recValues: { note: '물 메모' },
  }, true) as Record<string, unknown>;
  assert.deepEqual(Object.keys(goalNoteOp).sort(), ['at', 'base', 'day', 'id', 'kind', 'opId', 'rec_values']);
  assert.equal(goalNoteOp.percent, undefined);
  assert.equal(goalNoteOp.amount, undefined);
  assert.equal(goalNoteOp.add, undefined);
  assert.equal(goalNoteOp.end, undefined);
  assert.ok(isTuOp(goalNoteOp));

  const occ = { seq: 5, amount: 2, status: 'open', percent: 67 } as unknown as TuOccurrence;
  const occNoteOp = occurrenceRecordOp(repeat, occ, '2026-11-26', occurrenceView(repeat, occ, 'day'), {
    kind: 'set', result: { amount: 2, done: false }, from: 2, base: 5, recValues: { note: '회차 메모' },
  }, '2026-11-26', true) as Record<string, unknown>;
  assert.deepEqual(occNoteOp.value, { rec_values: { note: '회차 메모' } });
  assert.equal(occNoteOp.add, undefined);
  assert.ok(isTuOp(occNoteOp));
});

test('r4 P1-2: record sheet planner sends note-only alone when only note changed, and separate value + note commands when value changed too', () => {
  const partPctTask = task({ goal: { target: 100, unit: '%' } }, { status: 'done', percent: 100, seq: 6 });
  const partPctView = taskView(partPctTask, [partRecord('2026-11-26', 40)], '2026-11-26');
  const noteOnlyCmds = planTaskRecordSheetCommands({
    task: partPctTask, view: partPctView, day: '2026-11-26', recordBase: 6,
    opened: { amount: 40, base: 6 }, result: { amount: 40, done: true }, noteOnly: true,
    recValues: { note: '부분 완료 메모' }, writeNotes: true,
  });
  assert.equal(noteOnlyCmds.length, 1);
  assert.equal(noteOnlyCmds[0].length, 1);
  assert.deepEqual(Object.keys(noteOnlyCmds[0][0]).sort(), ['at', 'base', 'day', 'id', 'kind', 'opId', 'rec_values']);
  assert.ok(isTuOp(noteOnlyCmds[0][0]));

  const pctTask = task({ goal: { target: 100, unit: '%' } }, { percent: 20, seq: 2 });
  const pctView = taskView(pctTask, [], '2026-11-26');
  const bothPctCmds = planTaskRecordSheetCommands({
    task: pctTask, view: pctView, day: '2026-11-26', recordBase: 2,
    opened: { amount: 20, base: 2 }, result: { amount: 60, done: false }, noteOnly: false,
    recValues: { note: '60% 메모' }, writeNotes: true,
  });
  assert.equal(bothPctCmds.length, 2);
  assert.equal(Object.hasOwn(bothPctCmds[0][0], 'rec_values'), false);
  assert.equal((bothPctCmds[0][0] as { percent?: number }).percent, 60);
  assert.deepEqual(Object.keys(bothPctCmds[1][0]).sort(), ['at', 'base', 'day', 'id', 'kind', 'opId', 'rec_values']);
  for (const op of bothPctCmds.flat()) assert.ok(isTuOp(op));

  const bothGoalCmds = planTaskRecordSheetCommands({
    task: task({ goal: { target: 20, unit: '회' } }, { seq: 4 }),
    view: taskView(task({ goal: { target: 20, unit: '회' } }, { seq: 4 }), [record('2026-11-26', 3)], '2026-11-26'),
    day: '2026-11-26', recordBase: 4,
    opened: { amount: 3, base: 4 }, result: { amount: 8, done: false }, noteOnly: false,
    recValues: { note: '5회 더함' }, writeNotes: true,
  });
  assert.equal(bothGoalCmds.length, 2);
  assert.equal(Object.hasOwn(bothGoalCmds[0][0], 'rec_values'), false);
  assert.equal((bothGoalCmds[0][0] as { add?: number }).add, 5);
  assert.deepEqual(Object.keys(bothGoalCmds[1][0]).sort(), ['at', 'base', 'day', 'id', 'kind', 'opId', 'rec_values']);

  const occ = { seq: 5, amount: 40, status: 'done', percent: 100, done_kind: 'partial' } as unknown as TuOccurrence;
  const pctRep = { ...repeat, goal: { target: 100, unit: '%' } } as unknown as TuRepeat;
  const occNoteOnlyCmds = planOccurrenceRecordSheetCommands({
    repeat: pctRep, occurrence: occ, day: '2026-11-26', pressedOn: '2026-11-26',
    view: occurrenceView(pctRep, occ, 'day'), opened: { amount: 40, base: 5 },
    result: { amount: 40, done: true }, noteOnly: true, recValues: { note: '회차 메모' }, writeNotes: true,
  });
  assert.equal(occNoteOnlyCmds.length, 1);
  assert.deepEqual((occNoteOnlyCmds[0][0] as { value: Record<string, unknown> }).value, { rec_values: { note: '회차 메모' } });

  const occBothCmds = planOccurrenceRecordSheetCommands({
    repeat, occurrence: { seq: 5, amount: 1, status: 'open', percent: 33 } as unknown as TuOccurrence,
    day: '2026-11-26', pressedOn: '2026-11-26',
    view: occurrenceView(repeat, { seq: 5, amount: 1, status: 'open', percent: 33 } as unknown as TuOccurrence, 'day'),
    opened: { amount: 1, base: 5 }, result: { amount: 2, done: false }, noteOnly: false,
    recValues: { note: '1회 더함' }, writeNotes: true,
  });
  assert.equal(occBothCmds.length, 2);
  assert.equal(Object.hasOwn((occBothCmds[0][0] as { value: Record<string, unknown> }).value, 'rec_values'), false);
  assert.equal((occBothCmds[0][0] as { add?: number }).add, 1);
  assert.deepEqual((occBothCmds[1][0] as { value: Record<string, unknown> }).value, { rec_values: { note: '1회 더함' } });

  // Gate OFF omits note-only commands completely
  assert.equal(taskNoteOp(pctTask, 2, '2026-11-26', { note: 'x' }, false), null);
  assert.equal(occurrenceNoteOp(repeat, 5, '2026-11-26', { note: 'x' }, false), null);
  assert.deepEqual(planTaskRecordSheetCommands({
    task: partPctTask, view: partPctView, day: '2026-11-26', recordBase: 6,
    opened: { amount: 40, base: 6 }, result: { amount: 40, done: true }, noteOnly: true,
    recValues: { note: 'x' }, writeNotes: false,
  }), []);
});
