import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuAnchorSeries } from '../model/anchor-series';
import type { RecordNote, TuOccurrence, TuRepeat } from '../model/stage3';
import type { TuTimeBlock } from '../model/time-blocks';
import type { TuTask } from '../model/types';
import { rowVersion } from '../model/version';
import { projectRepeats } from './projection';
import {
  applyRepeatScopeSplitLocal,
  formatRepeatScopeEffect,
  formatRepeatScopeNotice,
  planRepeatScopeSplit,
  planRepeatWeekPreview,
  remainingCountForSplit,
  undoRepeatScopeSplitLocal,
  type RepeatScopeLocalState,
} from './scope-plan';
import {
  buildRepeatScopeSplitRequest,
  buildRepeatScopeUndoRequest,
  executeRepeatScopeSplit,
  executeRepeatScopeUndo,
  REPEAT_SCOPE_SCHEMA,
  REPEAT_SCOPE_UNDO_SCHEMA,
  type RepeatScopeSplitRequest,
  type RepeatScopeTransport,
  type RepeatScopeUndoRequest,
} from './scope-client';

const R1_ID = 'repeat-11111111-1111-4111-8111-111111111111';
const R2_ID = 'repeat-22222222-2222-4222-8222-222222222222';
const T1_ID = 'task-33333333-3333-4333-8333-333333333333';
const B1_ID = 'block-44444444-4444-4444-8444-444444444444';
const S1_ID = 'series-55555555-5555-4555-8555-555555555555';

const TS = '2026-12-07T00:00:00.000Z';

function makeRepeat(over: Partial<TuRepeat> = {}): TuRepeat {
  return {
    id: R1_ID,
    folder_id: 'folder-health',
    title: '산책',
    memo: null,
    time: '08:30',
    checklist: [],
    rule: { freq: 'daily' },
    start_date: '2026-12-07',
    ends: { kind: 'none' },
    stopped_on: null,
    prev_repeat_id: null,
    notify_off: false,
    origin: null,
    ext: {},
    groups: { change: { s: 10, t: 1000, d: 'dev-a' } },
    delete_batch: null,
    seq: 10,
    created_at: TS,
    updated_at: TS,
    deleted_at: null,
    ...over,
  };
}

function makeOcc(day: string, over: Partial<TuOccurrence> = {}): TuOccurrence {
  return {
    repeat_id: R1_ID,
    day,
    status: 'open',
    percent: 0,
    time: '08:30',
    title_snapshot: '산책',
    done_on: null,
    done_item_ids: [],
    detached_task_id: null,
    memo: null,
    ext: { recVer: 0 },
    at_ms: 1000,
    device_id: 'dev-a',
    seq: 11,
    created_at: TS,
    updated_at: TS,
    deleted_at: null,
    ...over,
  };
}

function makeTask(id: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id,
    parent_id: null,
    folder_id: 'folder-health',
    title: '산책',
    memo: null,
    status: 'open',
    percent: 0,
    done_on: null,
    do_unit: 'day',
    do_date: '2026-12-15',
    do_time: '08:30',
    due_date: null,
    wait_since: null,
    sort_key: 'A',
    first_date: '2026-12-15',
    postpone_count: 0,
    moved_by_hand: false,
    notify_off: false,
    repeat_from: { repeat_id: R1_ID, day: '2026-12-14' },
    origin: null,
    own_values: null,
    ext: {},
    groups: {},
    seq: 12,
    created_at: TS,
    updated_at: TS,
    deleted_at: null,
    delete_batch: null,
    ...over,
  };
}

function makeNote(targetId: string, day: string, text: string, seq = 15): RecordNote {
  return {
    target_type: 'repeat',
    target_id: targetId,
    day,
    fields: { note: text },
    version: 'v1',
    at_ms: 1000,
    device_id: 'dev-a',
    seq,
    created_at: TS,
    updated_at: TS,
    deleted_at: null,
  };
}

test('normal split from today: ends R1 at day-1, starts R2 at day, preserves past done + past once-exception', () => {
  const r1 = makeRepeat();
  const occMon = makeOcc('2026-12-07', { status: 'done', percent: 100, done_on: '2026-12-07', seq: 11, ext: { recVer: 11 } });
  const occTue = makeOcc('2026-12-08', { status: 'open', time: '10:00', seq: 12, ext: { recVer: 0 } });
  const noteMon = makeNote(R1_ID, '2026-12-07', '공원 한 바퀴', 13);

  const plan = planRepeatScopeSplit({
    repeat: r1,
    allRepeats: [r1],
    occurrences: [occMon, occTue],
    recordNotes: [noteMon],
    day: '2026-12-09',
    newTime: '09:30',
    newRepeatId: R2_ID,
  });

  assert.equal(plan.status, 'split');
  assert.equal(plan.effectiveSplitDay, '2026-12-09');
  assert.equal(plan.dayWasDone, false);
  assert.deepEqual(plan.oldSeriesEnds, { kind: 'until', date: '2026-12-08' });
  assert.equal(plan.oldSeriesStoppedOn, '2026-12-09');
  assert.equal(plan.newSeriesStartDate, '2026-12-09');
  assert.deepEqual(plan.newSeriesEnds, { kind: 'none' });
  assert.equal(plan.keptPastCount, 2);
  assert.equal(plan.keptPastDoneCount, 1);
  assert.equal(plan.occurrenceActions.length, 0);
  assert.equal(plan.carryNotes.length, 0);

  const { nextState, receipt } = applyRepeatScopeSplitLocal(
    { seq: 20, repeats: [r1], occurrences: [occMon, occTue], tasks: [], recordNotes: [noteMon] },
    plan,
  );
  const projected = projectRepeats(nextState.repeats, nextState.occurrences, '2026-12-07', '2026-12-13', '2026-12-09');
  const byDay = new Map(projected.map(p => [p.day, p]));
  assert.equal(byDay.get('2026-12-07')?.status, 'done');
  assert.equal(byDay.get('2026-12-07')?.occurrence?.done_on, '2026-12-07');
  assert.equal(byDay.get('2026-12-07')?.time, '08:30');
  assert.equal(byDay.get('2026-12-08')?.time, '10:00');
  assert.equal(byDay.get('2026-12-09')?.time, '09:30');
  assert.equal(byDay.get('2026-12-09')?.repeat.id, R2_ID);
  assert.equal(byDay.get('2026-12-13')?.time, '09:30');

  // Undo restores R1 identically
  const undone = undoRepeatScopeSplitLocal(nextState, receipt);
  assert.equal(undone.result, 'applied');
  const afterUndo = projectRepeats(undone.nextState.repeats, undone.nextState.occurrences, '2026-12-07', '2026-12-13', '2026-12-09');
  assert.equal(afterUndo.find(p => p.day === '2026-12-09')?.time, '08:30');
  assert.equal(afterUndo.find(p => p.day === '2026-12-09')?.repeat.id, R1_ID);
});

test('done today (r7 case done): advances effectiveSplitDay to tomorrow, keeps today done_on/time/recordNote untouched', () => {
  const r1 = makeRepeat();
  const occDoneToday = makeOcc('2026-12-09', {
    status: 'done',
    percent: 100,
    time: '08:30',
    done_on: '2026-12-09',
    seq: 14,
    ext: { recVer: 14 },
  });
  const noteToday = makeNote(R1_ID, '2026-12-09', '6,200걸음', 15);

  const plan = planRepeatScopeSplit({
    repeat: r1,
    allRepeats: [r1],
    occurrences: [occDoneToday],
    recordNotes: [noteToday],
    day: '2026-12-09',
    newTime: '19:00',
    newRepeatId: R2_ID,
  });

  assert.equal(plan.status, 'split');
  assert.equal(plan.dayWasDone, true);
  assert.equal(plan.effectiveSplitDay, '2026-12-10');
  assert.deepEqual(plan.oldSeriesEnds, { kind: 'until', date: '2026-12-09' });
  assert.equal(plan.oldSeriesStoppedOn, '2026-12-10');
  assert.equal(plan.keptPastCount, 1);
  assert.equal(plan.keptPastDoneCount, 1);
  assert.equal(plan.occurrenceActions.length, 0);
  assert.equal(plan.carryNotes.length, 0);

  const { nextState } = applyRepeatScopeSplitLocal(
    { seq: 20, repeats: [r1], occurrences: [occDoneToday], tasks: [], recordNotes: [noteToday] },
    plan,
  );
  // Today's done row and note remain untouched on R1
  const todayRow = nextState.occurrences.find(o => o.repeat_id === R1_ID && o.day === '2026-12-09');
  assert.equal(todayRow?.deleted_at, null);
  assert.equal(todayRow?.status, 'done');
  assert.equal(todayRow?.done_on, '2026-12-09');
  assert.equal(todayRow?.time, '08:30');
  const todayNote = nextState.recordNotes.find(n => n.target_id === R1_ID && n.day === '2026-12-09');
  assert.equal(todayNote?.deleted_at, null);
  assert.deepEqual(todayNote?.fields, { note: '6,200걸음' });

  const projected = projectRepeats(nextState.repeats, nextState.occurrences, '2026-12-09', '2026-12-11', '2026-12-09');
  assert.equal(projected.find(p => p.day === '2026-12-09')?.time, '08:30');
  assert.equal(projected.find(p => p.day === '2026-12-09')?.status, 'done');
  assert.equal(projected.find(p => p.day === '2026-12-10')?.time, '19:00');
  assert.equal(projected.find(p => p.day === '2026-12-10')?.repeat.id, R2_ID);
});

test('next42 §4 fix: detached future occurrence is carried to R2, repeat_from relinked, never reappears on original day, undo restores', () => {
  const r1 = makeRepeat({ start_date: '2026-12-10' });
  const detachedOcc = makeOcc('2026-12-14', {
    status: 'detached',
    detached_task_id: T1_ID,
    seq: 16,
    ext: { recVer: 16 },
  });
  const detachedTask = makeTask(T1_ID, {
    do_date: '2026-12-15',
    repeat_from: { repeat_id: R1_ID, day: '2026-12-14' },
  });

  const plan = planRepeatScopeSplit({
    repeat: r1,
    allRepeats: [r1],
    occurrences: [detachedOcc],
    tasks: [detachedTask],
    day: '2026-12-13',
    newTime: '09:30',
    newRepeatId: R2_ID,
  });

  assert.equal(plan.status, 'split');
  assert.equal(plan.carriedDetachedCount, 1);
  assert.equal(plan.occurrenceActions.length, 1);
  assert.equal(plan.occurrenceActions[0].kind, 'carry');
  assert.deepEqual(plan.relinkTasks, [
    { taskId: T1_ID, fromRepeatId: R1_ID, toRepeatId: R2_ID, day: '2026-12-14' },
  ]);

  const initial: RepeatScopeLocalState = {
    seq: 20,
    repeats: [r1],
    occurrences: [detachedOcc],
    tasks: [detachedTask],
    recordNotes: [],
  };
  const { nextState, receipt } = applyRepeatScopeSplitLocal(initial, plan);

  // Task repeat_from now points to R2
  assert.deepEqual(nextState.tasks[0].repeat_from, { repeat_id: R2_ID, day: '2026-12-14' });

  // Verify 2026-12-14 NEVER reappears at today < 12/14, today = 12/14, or today > 12/14!
  for (const checkToday of ['2026-12-13', '2026-12-14', '2026-12-15']) {
    const projected = projectRepeats(nextState.repeats, nextState.occurrences, '2026-12-13', '2026-12-16', checkToday);
    const days = projected.map(p => p.day);
    assert.ok(!days.includes('2026-12-14'), `detached day must not reappear when today=${checkToday}, got ${days}`);
    assert.ok(days.includes('2026-12-13'));
    assert.ok(days.includes('2026-12-15'));
  }

  // Undo restores R1, tombstoned occ (preserving exact prior rowVersion!), and task.repeat_from
  const undone = undoRepeatScopeSplitLocal(nextState, receipt);
  assert.equal(undone.result, 'applied');
  assert.deepEqual(undone.nextState.tasks[0].repeat_from, { repeat_id: R1_ID, day: '2026-12-14' });
  const restoredOcc = undone.nextState.occurrences.find(o => o.repeat_id === R1_ID && o.day === '2026-12-14');
  assert.equal(restoredOcc?.deleted_at, null);
  assert.equal(restoredOcc?.status, 'detached');
  assert.equal(rowVersion(restoredOcc!), 16);
  const projectedAfterUndo = projectRepeats(undone.nextState.repeats, undone.nextState.occurrences, '2026-12-13', '2026-12-16', '2026-12-13');
  assert.ok(!projectedAfterUndo.some(p => p.day === '2026-12-14'));
});

test('split day exceptions: time-only dropped (virtual on R2); time+memo/progress carried with newTime', () => {
  const r1 = makeRepeat();
  const timeOnlyOnSplit = makeOcc('2026-12-09', { time: '10:00', seq: 12, ext: { recVer: 0 } });
  const planDrop = planRepeatScopeSplit({
    repeat: r1,
    allRepeats: [r1],
    occurrences: [timeOnlyOnSplit],
    day: '2026-12-09',
    newTime: '09:30',
    newRepeatId: R2_ID,
  });
  assert.equal(planDrop.status, 'split');
  assert.equal(planDrop.occurrenceActions.length, 1);
  assert.equal(planDrop.occurrenceActions[0].kind, 'drop-time-only');

  const withMemoOnSplit = makeOcc('2026-12-09', { time: '10:00', memo: '물 챙기기', seq: 13, ext: { recVer: 0 } });
  const planCarry = planRepeatScopeSplit({
    repeat: r1,
    allRepeats: [r1],
    occurrences: [withMemoOnSplit],
    day: '2026-12-09',
    newTime: '09:30',
    newRepeatId: R2_ID,
  });
  assert.equal(planCarry.status, 'split');
  assert.equal(planCarry.occurrenceActions.length, 1);
  assert.equal(planCarry.occurrenceActions[0].kind, 'carry');
  if (planCarry.occurrenceActions[0].kind === 'carry') {
    assert.equal(planCarry.occurrenceActions[0].carriedTime, '09:30');
    assert.equal(planCarry.occurrenceActions[0].preservedOnceTime, false);
  }
});

test('future exceptions D > S: preserves once-time override, updates memo-only open row to newTime, preserves skipped & early done', () => {
  const r1 = makeRepeat();
  const futureOnceTime = makeOcc('2026-12-10', { time: '11:00', seq: 12, ext: { recVer: 0 } });
  const futureMemoOnly = makeOcc('2026-12-11', { time: '08:30', memo: '운동화', seq: 13, ext: { recVer: 0 } });
  const futureSkipped = makeOcc('2026-12-12', { status: 'skipped', time: '08:30', seq: 14, ext: { recVer: 14 } });
  const futureEarlyDone = makeOcc('2026-12-13', { status: 'done', percent: 100, time: '08:30', done_on: '2026-12-09', seq: 15, ext: { recVer: 15 } });
  const futureNote = makeNote(R1_ID, '2026-12-13', '미리 완료', 16);

  const plan = planRepeatScopeSplit({
    repeat: r1,
    allRepeats: [r1],
    occurrences: [futureOnceTime, futureMemoOnly, futureSkipped, futureEarlyDone],
    recordNotes: [futureNote],
    day: '2026-12-09',
    newTime: '09:30',
    newRepeatId: R2_ID,
  });

  assert.equal(plan.status, 'split');
  assert.equal(plan.preservedOnceFutureCount, 1);
  assert.equal(plan.carriedSkippedCount, 1);
  assert.equal(plan.carriedDoneCount, 1);
  assert.equal(plan.carryNotes.length, 1);

  const byDay = new Map(plan.occurrenceActions.map(a => [a.day, a]));
  const a10 = byDay.get('2026-12-10');
  const a11 = byDay.get('2026-12-11');
  const a12 = byDay.get('2026-12-12');
  const a13 = byDay.get('2026-12-13');
  assert.equal(a10?.kind === 'carry' ? a10.carriedTime : null, '11:00');
  assert.equal(a11?.kind === 'carry' ? a11.carriedTime : null, '09:30');
  assert.equal(a12?.kind === 'carry' ? a12.carriedTime : null, '08:30');
  assert.equal(a13?.kind === 'carry' ? a13.carriedTime : null, '08:30');

  const { nextState, receipt } = applyRepeatScopeSplitLocal(
    {
      seq: 20,
      repeats: [r1],
      occurrences: [futureOnceTime, futureMemoOnly, futureSkipped, futureEarlyDone],
      tasks: [],
      recordNotes: [futureNote],
    },
    plan,
  );
  // Source tombstoned note respects wire invariant: deleted_at !== null => fields = {}
  const srcNote = nextState.recordNotes.find(n => n.target_id === R1_ID && n.day === '2026-12-13');
  assert.ok(srcNote?.deleted_at);
  assert.deepEqual(srcNote?.fields, {});
  assert.equal(srcNote?.version, null);
  const dstNote = nextState.recordNotes.find(n => n.target_id === R2_ID && n.day === '2026-12-13');
  assert.equal(dstNote?.deleted_at, null);
  assert.deepEqual(dstNote?.fields, { note: '미리 완료' });

  // Undo restores note back to R1 and tombstones R2's note keeping wire invariant
  const undone = undoRepeatScopeSplitLocal(nextState, receipt);
  assert.equal(undone.result, 'applied');
  const restoredNote = undone.nextState.recordNotes.find(n => n.target_id === R1_ID && n.day === '2026-12-13');
  assert.equal(restoredNote?.deleted_at, null);
  assert.deepEqual(restoredNote?.fields, { note: '미리 완료' });
  const r2Note = undone.nextState.recordNotes.find(n => n.target_id === R2_ID && n.day === '2026-12-13');
  assert.ok(r2Note?.deleted_at);
  assert.deepEqual(r2Note?.fields, {});
});

test('occ.put sync marks alone do not keep a time exception alive, but user data does', () => {
  const day = '2026-12-09';
  const textMarks = { pin: { s: 0 }, time: { s: 12, d: 'dev-a' }, record: { s: 12, d: 'dev-a' } };
  const once = makeOcc(day, { time: '11:00', seq: 12, ext: { recVer: 0, textMarks } });
  const base = { repeat: makeRepeat(), day, newTime: '09:30', newRepeatId: R2_ID };
  for (const [occ, notes, kind] of [
    [once, [], 'drop-time-only'],
    [once, [makeNote(R1_ID, day, '내 기록', 13)], 'carry'],
    [{ ...once, ext: { ...once.ext, notify_off: true } }, [], 'carry'],
    [{ ...once, amount: 0 }, [], 'carry'],
  ] as const) {
    const plan = planRepeatScopeSplit({ ...base, occurrences: [occ], recordNotes: notes });
    assert.equal(plan.status, 'split');
    assert.equal(plan.occurrenceActions[0].kind, kind);
  }
});

test('moving an early completion across a completion-anchored split would change the calendar', () => {
  const repeat = makeRepeat({ start_date: '2026-12-03', rule: { freq: 'daily', interval: 3 }, ends: { kind: 'count', count: 6 } });
  const early = makeOcc('2026-12-15', { status: 'done', percent: 100, done_on: '2026-12-06' });
  const params = { repeat, occurrences: [early], day: '2026-12-12', newTime: '09:30', newRepeatId: R2_ID };
  assert.deepEqual(planRepeatScopeSplit(params), { status: 'rejected', reason: 'completion-anchor' });
  const planned = planRepeatScopeSplit({ ...params, repeat: { ...repeat, rule: { ...repeat.rule, from: 'plan' } } });
  assert.equal(planned.status, 'split');
  assert.equal(planned.carriedDoneCount, 1);
  const first = planRepeatScopeSplit({ ...params, day: repeat.start_date, occurrences: [{ ...early, done_on: '2026-11-30' }] });
  assert.equal(first.status, 'split');
  assert.deepEqual(first.newSeriesEnds, repeat.ends);
});

test('count & until series, completion-anchored interval count, start_date split, period_only rejection, noop, and newTime=null', () => {
  // count series: 5 daily occurrences starting 12/07, split on 12/09 -> 2 elapsed, 3 remaining
  const rCount = makeRepeat({ ends: { kind: 'count', count: 5 } });
  assert.equal(remainingCountForSplit(rCount, [], '2026-12-09'), 3);
  const planCount = planRepeatScopeSplit({ repeat: rCount, occurrences: [], day: '2026-12-09', newTime: '09:30', newRepeatId: R2_ID });
  assert.equal(planCount.status, 'split');
  assert.deepEqual(planCount.newSeriesEnds, { kind: 'count', count: 3 });

  // count = 1, done today -> no future
  const rExhausted = makeRepeat({ start_date: '2026-12-09', ends: { kind: 'count', count: 1 } });
  const doneOnly = makeOcc('2026-12-09', { status: 'done', percent: 100, done_on: '2026-12-09' });
  const planExhausted = planRepeatScopeSplit({ repeat: rExhausted, occurrences: [doneOnly], day: '2026-12-09', newTime: '19:00', newRepeatId: R2_ID });
  assert.deepEqual(planExhausted, { status: 'rejected', reason: 'no-future' });

  // completion-anchored interval every 3 days, count 4: done 12/07 (on 12/08) -> next 12/11 -> split at 12/11 leaves 3
  const rInterval = makeRepeat({
    start_date: '2026-12-07',
    rule: { freq: 'daily', interval: 3 },
    ends: { kind: 'count', count: 4 },
  });
  const doneInt = makeOcc('2026-12-07', { status: 'done', percent: 100, done_on: '2026-12-08' });
  assert.equal(remainingCountForSplit(rInterval, [doneInt], '2026-12-11'), 3);
  const planInt = planRepeatScopeSplit({ repeat: rInterval, occurrences: [doneInt], day: '2026-12-11', newTime: '10:00', newRepeatId: R2_ID });
  assert.equal(planInt.status, 'split');
  assert.deepEqual(planInt.newSeriesEnds, { kind: 'count', count: 3 });

  // until series
  const rUntil = makeRepeat({ ends: { kind: 'until', date: '2026-12-20' } });
  const planUntil = planRepeatScopeSplit({ repeat: rUntil, occurrences: [], day: '2026-12-09', newTime: null, newRepeatId: R2_ID });
  assert.equal(planUntil.status, 'split');
  assert.equal(planUntil.newTime, null);
  assert.deepEqual(planUntil.newSeriesEnds, { kind: 'until', date: '2026-12-20' });

  // split on start_date
  const planStart = planRepeatScopeSplit({ repeat: r1Start(), occurrences: [], day: '2026-12-07', newTime: '09:00', newRepeatId: R2_ID });
  assert.equal(planStart.status, 'split');
  assert.deepEqual(planStart.oldSeriesEnds, { kind: 'until', date: '2026-12-06' });
  assert.equal(planStart.oldSeriesStoppedOn, '2026-12-07');

  // period_only rejected
  const rPeriod = makeRepeat({ rule: { freq: 'weekly', period_only: true }, time: null });
  assert.deepEqual(
    planRepeatScopeSplit({ repeat: rPeriod, occurrences: [], day: '2026-12-07', newTime: '09:00' }),
    { status: 'rejected', reason: 'period-only' },
  );

  // noop when newTime equals R1.time and no differing open row on split day
  const planNoop = planRepeatScopeSplit({ repeat: makeRepeat({ time: '08:30:00' }), occurrences: [], day: '2026-12-09', newTime: '08:30' });
  assert.equal(planNoop.status, 'noop');

  // NOT a noop if split day had a different '이번만' time override and user applies R1's own time from split day!
  const occOverride = makeOcc('2026-12-09', { time: '10:00', seq: 12, ext: { recVer: 0 } });
  const planReset = planRepeatScopeSplit({ repeat: makeRepeat({ time: '08:30' }), occurrences: [occOverride], day: '2026-12-09', newTime: '08:30', newRepeatId: R2_ID });
  assert.equal(planReset.status, 'split');

  function r1Start() { return makeRepeat({ start_date: '2026-12-07' }); }
});

test('time blocks & anchor series handoff + undo staleness returns kept-other touching zero rows', () => {
  const r1 = makeRepeat();
  const block: TuTimeBlock = {
    id: B1_ID,
    target_type: 'repeat',
    target_id: R1_ID,
    day: '2026-12-10',
    start_min: 510,
    minutes: 30,
    seq: 17,
    at_ms: 1000,
    device_id: 'dev-a',
    created_at: TS,
    updated_at: TS,
    deleted_at: null,
  };
  const anchor: TuAnchorSeries = {
    id: S1_ID,
    folder_id: 'folder-health',
    anchor_task_id: null,
    anchor_title: '건강',
    start_unit: 'day',
    start_offset: 0,
    end_count: null,
    until_offset: null,
    definition: { title: '산책', rule: { freq: 'daily' }, time: '08:30' },
    projection_id: R1_ID,
    origin: null,
    ext: { past: [] },
    seq: 18,
    at_ms: 1000,
    device_id: 'dev-a',
    created_at: TS,
    updated_at: TS,
    deleted_at: null,
    delete_batch: null,
  };

  const plan = planRepeatScopeSplit({
    repeat: r1,
    allRepeats: [r1],
    occurrences: [],
    timeBlocks: [block],
    anchorSeries: [anchor],
    day: '2026-12-09',
    newTime: '09:30',
    newRepeatId: R2_ID,
  });
  assert.equal(plan.status, 'split');
  assert.equal(plan.moveBlocks.length, 1);
  assert.equal(plan.updateAnchors.length, 1);

  const { nextState, receipt } = applyRepeatScopeSplitLocal(
    { seq: 20, repeats: [r1], occurrences: [], tasks: [], recordNotes: [], timeBlocks: [block], anchorSeries: [anchor] },
    plan,
  );
  assert.equal(nextState.timeBlocks?.[0].target_id, R2_ID);
  assert.equal(nextState.anchorSeries?.[0].projection_id, R2_ID);
  assert.equal(nextState.anchorSeries?.[0].definition.time, '09:30');
  assert.deepEqual(nextState.anchorSeries?.[0].ext.past, [R1_ID]);

  // Simulate another device editing R2 -> undo MUST return kept-other without modifying state
  const mutatedState: RepeatScopeLocalState = {
    ...nextState,
    repeats: nextState.repeats.map(r => (r.id === R2_ID ? { ...r, seq: r.seq + 1 } : r)),
  };
  const staleUndo = undoRepeatScopeSplitLocal(mutatedState, receipt);
  assert.equal(staleUndo.result, 'kept-other');
  assert.equal(staleUndo.nextState, mutatedState);

  // Clean undo restores block and anchor series
  const cleanUndo = undoRepeatScopeSplitLocal(nextState, receipt);
  assert.equal(cleanUndo.result, 'applied');
  assert.equal(cleanUndo.nextState.timeBlocks?.[0].target_id, R1_ID);
  assert.equal(cleanUndo.nextState.anchorSeries?.[0].projection_id, R1_ID);
  assert.equal(cleanUndo.nextState.anchorSeries?.[0].definition.time, '08:30');
});

test('week preview & Korean copy match r7-repeat-scope.html scenarios (after, tomorrow-once, done)', () => {
  const r1 = makeRepeat();
  const occMon = makeOcc('2026-12-07', { status: 'done', percent: 100, done_on: '2026-12-07' });
  const occTue = makeOcc('2026-12-08', { status: 'done', percent: 100, done_on: '2026-12-08' });
  const occThuOnce = makeOcc('2026-12-10', { status: 'open', time: '11:00' });

  // Scope 'one' on today (2026-12-09)
  const previewOne = planRepeatWeekPreview({
    series: r1,
    allRepeats: [r1],
    occurrences: [occMon, occTue, occThuOnce],
    day: '2026-12-09',
    scope: 'one',
    today: '2026-12-09',
  });
  assert.deepEqual(previewOne.items.filter(x => x.affected).map(x => x.day), ['2026-12-09']);
  assert.equal(
    formatRepeatScopeEffect({ day: '2026-12-09', today: '2026-12-09', scope: 'one', preview: previewOne }),
    '오늘만 바뀌어요. 내일은 11:00 그대로예요.',
  );

  // Scope 'future' on today with tomorrow separately changed -> tomorrow stays untouched, Wed+Fri+Sat+Sun highlighted
  const previewFuture = planRepeatWeekPreview({
    series: r1,
    allRepeats: [r1],
    occurrences: [occMon, occTue, occThuOnce],
    day: '2026-12-09',
    scope: 'future',
    today: '2026-12-09',
  });
  assert.deepEqual(
    previewFuture.items.filter(x => x.affected).map(x => x.day),
    ['2026-12-09', '2026-12-11', '2026-12-12', '2026-12-13'],
  );
  assert.equal(previewFuture.preservedOnceInWeek, 1);
  assert.equal(
    formatRepeatScopeEffect({ day: '2026-12-09', today: '2026-12-09', scope: 'future', preview: previewFuture }),
    '오늘부터 바뀌어요. 끝낸 날은 그대로예요. 따로 바꾼 1일도 그대로예요.',
  );

  // Done today case -> Wed not affected, Thu..Sun affected
  const occWedDone = makeOcc('2026-12-09', { status: 'done', percent: 100, done_on: '2026-12-09' });
  const previewDone = planRepeatWeekPreview({
    series: r1,
    allRepeats: [r1],
    occurrences: [occMon, occTue, occWedDone],
    day: '2026-12-09',
    scope: 'future',
    today: '2026-12-09',
  });
  assert.deepEqual(
    previewDone.items.filter(x => x.affected).map(x => x.day),
    ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'],
  );
  assert.equal(
    formatRepeatScopeEffect({ day: '2026-12-09', today: '2026-12-09', scope: 'future', preview: previewDone }),
    '오늘은 이미 끝내서 08:30 그대로예요. 내일부터 바뀌어요.',
  );

  const notice = formatRepeatScopeNotice({
    day: '2026-12-09',
    today: '2026-12-09',
    newTime: '19:00',
    effectiveSplitDay: '2026-12-10',
    dayWasDone: true,
    doneCount: 3,
    preservedOnceCount: 0,
  });
  assert.deepEqual(notice, {
    text: '내일부터 19:00에 해요.',
    sub: '끝낸 날 3일은 그대로예요.',
  });
});

test('scope-client builds canonical split & undo requests with idempotent requestId', async () => {
  const seenSplit: RepeatScopeSplitRequest[] = [];
  const seenUndo: RepeatScopeUndoRequest[] = [];
  const transport: RepeatScopeTransport = {
    async split(req) {
      seenSplit.push(req);
      return {
        ok: true,
        value: {
          result: 'applied',
          replay: seenSplit.length > 1,
          epoch: req.epoch,
          seq: 42,
          oldRepeatId: req.repeatId,
          newRepeatId: req.newRepeatId,
          effectiveSplitDay: req.day,
          dayWasDone: false,
          carriedCount: 1,
          relinkedTasksCount: 1,
          carriedNotesCount: 0,
        },
      };
    },
    async undo(req) {
      seenUndo.push(req);
      return {
        ok: true,
        value: {
          result: 'applied',
          replay: false,
          epoch: req.epoch,
          seq: 46,
          restoredRepeatId: R1_ID,
          removedRepeatId: R2_ID,
        },
      };
    },
  };

  const splitReq = buildRepeatScopeSplitRequest({
    epoch: 1,
    deviceId: 'dev-a',
    requestId: 'req-fixed-1',
    repeatId: R1_ID,
    newRepeatId: R2_ID,
    baseSeq: 10,
    occBaseSeq: 0,
    day: '2026-12-09',
    newTime: '09:30:00',
    clientAt: 1797200000000,
  });
  assert.equal(splitReq.schema, REPEAT_SCOPE_SCHEMA);
  assert.equal(splitReq.newTime, '09:30');

  const res1 = await executeRepeatScopeSplit(splitReq, transport);
  const res2 = await executeRepeatScopeSplit(splitReq, transport);
  assert.equal(res1.ok, true);
  assert.equal(res2.ok, true);
  if (res1.ok && res2.ok) {
    assert.equal(res1.value.replay, false);
    assert.equal(res2.value.replay, true);
  }

  const undoReq = buildRepeatScopeUndoRequest({
    epoch: 1,
    deviceId: 'dev-a',
    requestId: 'undo-fixed-1',
    undoRequestId: splitReq.requestId,
    clientAt: 1797200005000,
  });
  assert.equal(undoReq.schema, REPEAT_SCOPE_UNDO_SCHEMA);
  const undoRes = await executeRepeatScopeUndo(undoReq, transport);
  assert.equal(undoRes.ok, true);
  assert.equal(seenUndo[0].undoRequestId, 'req-fixed-1');
});

test('multi-split lineage heals legacy orphaned future detached occurrence from ancestor R0 onto R2', () => {
  const R0_ID = 'repeat-00000000-0000-4000-8000-000000000000';
  const r0 = makeRepeat({
    id: R0_ID,
    start_date: '2026-12-01',
    ends: { kind: 'until', date: '2026-12-06' },
    stopped_on: '2026-12-07',
    seq: 5,
  });
  const r1 = makeRepeat({
    id: R1_ID,
    prev_repeat_id: R0_ID,
    start_date: '2026-12-07',
    seq: 10,
  });
  // Legacy orphaned detached occurrence still attached to R0 on 2026-12-14
  const legacyDetached = makeOcc('2026-12-14', {
    repeat_id: R0_ID,
    status: 'detached',
    detached_task_id: T1_ID,
    seq: 8,
    ext: { recVer: 8 },
  });
  const legacyTask = makeTask(T1_ID, {
    repeat_from: { repeat_id: R0_ID, day: '2026-12-14' },
  });

  const plan = planRepeatScopeSplit({
    repeat: r1,
    allRepeats: [r0, r1],
    occurrences: [legacyDetached],
    tasks: [legacyTask],
    day: '2026-12-09',
    newTime: '09:30',
    newRepeatId: R2_ID,
  });
  assert.equal(plan.status, 'split');
  assert.equal(plan.carriedDetachedCount, 1);
  assert.deepEqual(plan.relinkTasks, [
    { taskId: T1_ID, fromRepeatId: R0_ID, toRepeatId: R2_ID, day: '2026-12-14' },
  ]);

  const { nextState } = applyRepeatScopeSplitLocal(
    { seq: 20, repeats: [r0, r1], occurrences: [legacyDetached], tasks: [legacyTask], recordNotes: [] },
    plan,
  );
  assert.deepEqual(nextState.tasks[0].repeat_from, { repeat_id: R2_ID, day: '2026-12-14' });
  const projected = projectRepeats(nextState.repeats, nextState.occurrences, '2026-12-09', '2026-12-15', '2026-12-09');
  assert.ok(!projected.some(p => p.day === '2026-12-14'));
});

test('a completed tap never overwrites the following day’s explicit override', () => {
  const repeat=makeRepeat(), occurrences=[
    makeOcc('2026-12-09',{status:'done',percent:100,done_on:'2026-12-09'}),
    makeOcc('2026-12-10',{time:'10:30'}),
  ];
  const plan=planRepeatScopeSplit({repeat,occurrences,day:'2026-12-09',newTime:'19:00'});
  assert.equal(plan.status,'split');
  const action=plan.occurrenceActions[0];
  assert.equal(action.kind,'carry');
  assert.equal(action.carriedTime,'10:30');
  const preview=planRepeatWeekPreview({series:repeat,allRepeats:[repeat],occurrences,day:'2026-12-09',today:'2026-12-09',scope:'future'});
  assert.equal(preview.items.find(x=>x.day==='2026-12-10')?.affected,false);
});

test('ambiguous live lineage rows are never discarded', () => {
  const old=makeRepeat({id:R2_ID,stopped_on:'2026-12-09'});
  const repeat=makeRepeat({prev_repeat_id:R2_ID});
  const occurrences=[makeOcc('2026-12-11',{repeat_id:R2_ID,memo:'기존 기록'}),makeOcc('2026-12-11',{memo:'새 기록'})];
  assert.deepEqual(planRepeatScopeSplit({repeat,allRepeats:[old,repeat],occurrences,day:'2026-12-09',newTime:'09:30'}),
    {status:'rejected',reason:'ambiguous'});
});
