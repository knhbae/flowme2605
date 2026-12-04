// S1 통합 반복 시트 · 엔진/와이어/쉬는 기간/지난 날 접기 테스트 (REPEAT-WIDE-PLAN-v2.md)
import assert from 'node:assert/strict';
import test from 'node:test';
import { foldPausedPastRepeats } from '../compute/past-days';
import { newOpId, newRepeatId, newTaskId } from '../model/ids';
import type { TuOccurrence, TuRepeat, TuRepeatRule } from '../model/stage3';
import { isTuOp, type TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import {
  createFromLine,
  formatDroppedDays,
  getDraft,
  pauseSeries,
  pauseSeriesOps,
  periodDeferredNotice,
  periodDroppedOccurrences,
  periodOnlyNextStart,
  periodOnlySplitDay,
  planPausePeriod,
  splitSeries,
} from './commands';
import {
  countEndLastDay,
  intervalRowMeta,
  intervalSchedule,
  makeIntervalRule,
  occurrencesBetween,
  pauseMaxEndDate,
  previewNextOccurrences,
  ruleLabel,
} from './engine';
import { LUNAR_WRITE } from './lunar';
import { projectRepeats } from './projection';

const TODAY = '2026-12-04';
const CLOCK = Date.parse('2026-12-04T03:00:00Z');
const OWNER = 'repeat-wide-s1';

const mkRepeat = (over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: 'repeat-00000000-0000-4000-8000-000000000099',
  title: '정산',
  memo: null,
  folder_id: null,
  time: null,
  checklist: [],
  rule: { freq: 'daily' },
  start_date: '2026-12-01',
  ends: { kind: 'none' },
  notify_off: false,
  stopped_on: null,
  prev_repeat_id: null,
  seq: 1,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  deleted_at: null,
  delete_batch: null,
  origin: null,
  ext: {},
  groups: {},
  ...over,
});

const mkOcc = (repeat: TuRepeat, day: string, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: repeat.id,
  day,
  status: 'open',
  percent: 0,
  time: repeat.time,
  done_on: null,
  title_snapshot: repeat.title,
  done_item_ids: [],
  detached_task_id: null,
  memo: null,
  ext: {},
  at_ms: CLOCK,
  device_id: 'device-1',
  seq: 2,
  created_at: day + 'T00:00:00Z',
  updated_at: day + 'T00:00:00Z',
  deleted_at: null,
  ...over,
});

function repeatPutOp(rule: TuRepeatRule, start_date: string, goal?: { target: number; unit: string }) {
  return {
    kind: 'repeat.put' as const,
    id: newRepeatId(),
    opId: newOpId(),
    at: CLOCK,
    row: {
      title: '규칙 확인',
      rule,
      start_date,
      ends: { kind: 'none' as const },
      ...(goal ? { goal } : {}),
    },
  };
}

test('말일 (month_day=31): 평년 2/28, 윤년 2/29, 30일 달 4/30 · ruleLabel 매달 말일', () => {
  const rule: TuRepeatRule = { freq: 'monthly', month_day: 31 };
  assert.equal(ruleLabel(rule), '매달 말일');
  assert.equal(isTuOp(repeatPutOp(rule, '2027-01-15')), true);
  assert.deepEqual(
    previewNextOccurrences({ rule, start_date: '2027-01-15', ends: { kind: 'none' } }, 4),
    ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'],
  );
  // 2028 is a leap year -> Feb 29
  assert.deepEqual(
    previewNextOccurrences({ rule, start_date: '2028-01-10', ends: { kind: 'none' } }, 3),
    ['2028-01-31', '2028-02-29', '2028-03-31'],
  );
});

test('매년 3·6·9·12월 말일 (D1): 2027년 4개 날짜와 와이어 검증', () => {
  const rule: TuRepeatRule = { freq: 'yearly', months: [3, 6, 9, 12], month_day: 31 };
  assert.equal(ruleLabel(rule), '매년 3·6·9·12월 말일');
  assert.equal(isTuOp(repeatPutOp(rule, '2027-01-01')), true);
  const days = occurrencesBetween(
    { rule, start_date: '2027-01-01', ends: { kind: 'none' }, stopped_on: null, deleted_at: null },
    '2027-01-01',
    '2027-12-31',
  );
  assert.deepEqual(days, ['2027-03-31', '2027-06-30', '2027-09-30', '2027-12-31']);
  assert.deepEqual(
    previewNextOccurrences({ rule, start_date: '2027-01-01', ends: { kind: 'none' } }, 3),
    ['2027-03-31', '2027-06-30', '2027-09-30'],
  );
});

test('간격 반복 (D2): makeIntervalRule 와이어 검증 · 끝낸 날부터 vs 원래 날짜부터 · 부제', () => {
  const doneWeekly = makeIntervalRule('weekly', 2, '2026-11-06', 'done');
  const planWeekly = makeIntervalRule('weekly', 2, '2026-11-06', 'plan');
  const doneDaily = makeIntervalRule('daily', 3, '2026-11-06', 'done');
  const planMonthly = makeIntervalRule('monthly', 3, '2026-11-06', 'plan');

  assert.equal(doneWeekly.from, undefined);
  assert.deepEqual(doneWeekly.weekdays, [5]);
  assert.equal(planWeekly.from, 'plan');
  assert.deepEqual(planWeekly.weekdays, [5]);
  assert.equal(planMonthly.month_day, 6);

  for (const r of [doneWeekly, planWeekly, doneDaily, planMonthly]) {
    assert.equal(isTuOp(repeatPutOp(r, '2026-11-06')), true, 'valid wire op: ' + JSON.stringify(r));
  }

  // 끝낸 날부터: done on 11/20 -> next is 12/04 (14 days after done_on, not 11/20's original plan)
  const repDone = mkRepeat({ id: 'rep-iv-done', rule: doneWeekly, start_date: '2026-11-06' });
  const occDone = mkOcc(repDone, '2026-11-06', { status: 'done', percent: 100, done_on: '2026-11-20' });
  const schedDone = intervalSchedule(repDone, [occDone]);
  assert.deepEqual(occurrencesBetween(schedDone, '2026-11-21', '2026-12-20'), ['2026-12-04', '2026-12-18']);
  assert.equal(intervalRowMeta(repDone, [occDone])?.full, '↻ 2주마다 · 마지막 11/20');

  // 원래 날짜부터 (from: 'plan'): done late on 11/23 -> stays on 11/06 + 2w grid (11/20, 12/04, 12/18)
  const repPlan = mkRepeat({ id: 'rep-iv-plan', rule: planWeekly, start_date: '2026-11-06' });
  const occPlan = mkOcc(repPlan, '2026-11-06', { status: 'done', percent: 100, done_on: '2026-11-23' });
  const schedPlan = intervalSchedule(repPlan, [occPlan]);
  assert.deepEqual(occurrencesBetween(schedPlan, '2026-11-06', '2026-12-20'), ['2026-11-06', '2026-11-20', '2026-12-04', '2026-12-18']);
  assert.equal(intervalRowMeta(repPlan, [occPlan])?.full, '↻ 2주마다 · 원래 날짜');
});

test('주 몇 번 (요일 자유): period_only + goal { target: 3, unit: "회" } 와이어 검증 및 횟수 종료 마지막 날', () => {
  const rule: TuRepeatRule = { freq: 'weekly', period_only: true };
  assert.equal(isTuOp(repeatPutOp(rule, '2026-12-04', { target: 3, unit: '회' })), true);
  assert.equal(LUNAR_WRITE, true, 'S3a: lunar write switch on after the KASI check (repeat/lunar.test.ts)');
  assert.equal(
    countEndLastDay({ rule: { freq: 'weekly', weekdays: [1, 3, 5] }, start_date: '2026-12-07', ends: { kind: 'count', count: 6 } }),
    '2026-12-18',
  );
});

test('쉬는 기간: 오늘 시작 거절 · 내일부터 허용 · 최대 6개월 상한 · flush 후 원격 완료 제외 · percent 유지 · 단일 되돌리기', async () => {
  // 6-month limit clamped to month end (Aug 31 + 6m -> Feb 28)
  assert.equal(pauseMaxEndDate('2026-08-31'), '2027-02-28');
  assert.equal(pauseMaxEndDate('2026-12-24'), '2027-06-24');

  const rep = mkRepeat({ id: newRepeatId(), title: '영어 회화', rule: { freq: 'weekly', weekdays: [2, 4, 6] }, start_date: '2026-12-01' });

  // Today or earlier is rejected with the exact user guidance
  for (const badFrom of [TODAY, '2026-12-03']) {
    const rej = planPausePeriod(rep, [], badFrom, '2026-12-10', TODAY);
    assert.equal(rej.ok, false);
    if (!rej.ok) {
      assert.equal(rej.reason, 'today');
      assert.equal(rej.message, '오늘 회차는 [이번은 안 함]으로 건너뛸 수 있어요. 쉬는 기간은 내일부터 고를 수 있어요.');
    }
  }

  // Starting from tomorrow (2026-12-05) succeeds
  const fromTomorrow = planPausePeriod(rep, [], '2026-12-05', '2026-12-12', TODAY);
  assert.equal(fromTomorrow.ok, true);
  if (fromTomorrow.ok) {
    assert.deepEqual(fromTomorrow.days, ['2026-12-05', '2026-12-08', '2026-12-10', '2026-12-12']);
  }

  const tooLong = planPausePeriod(rep, [], '2026-12-24', '2027-06-25', TODAY);
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.equal(tooLong.reason, 'too-long');

  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const openStore = async () => {
    const storage = new Map<string, string>();
    return createTuStore({
      owner: OWNER,
      database: memoryDatabase({ durable: true }),
      autoSync: false,
      tabs: {},
      now: () => CLOCK,
      open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
      storage: {
        getItem: k => storage.get(k) ?? null,
        setItem: (k, v) => { storage.set(k, v); },
        removeItem: k => { storage.delete(k); },
      },
      transport: async req => backend.handle(OWNER, req),
      wait: async () => {},
    });
  };
  const store = await openStore();
  const peer = await openStore();
  try {
    await store.commitOps([{
      kind: 'repeat.put',
      id: rep.id,
      opId: newOpId(),
      at: CLOCK,
      row: { title: rep.title, rule: rep.rule, start_date: rep.start_date, ends: rep.ends },
    }]);
    await store.flush();
    await peer.flush();

    const liveRep = store.getRepeats().find(r => r.id === rep.id)!;

    // pauseSeries rejects starting on today before committing anything
    await assert.rejects(
      () => pauseSeries(store, liveRep, TODAY, '2026-12-10', TODAY),
      /오늘 회차는 \[이번은 안 함\]으로 건너뛸 수 있어요\. 쉬는 기간은 내일부터 고를 수 있어요\./,
    );

    // Partial progress (32%) on 2026-12-26 stays preserved when paused
    await store.commitOps([{
      kind: 'occ.put',
      id: liveRep.id,
      opId: newOpId(),
      at: CLOCK,
      day: '2026-12-26',
      base: 0,
      value: { status: 'open', percent: 32, memo: '예습' },
    }]);
    await store.flush();
    await peer.flush();

    // Peer completes 2026-12-24 on the server AFTER store opened; store has not pulled it yet!
    await peer.commitOps([{
      kind: 'occ.put',
      id: liveRep.id,
      opId: newOpId(),
      at: CLOCK,
      day: '2026-12-24',
      base: 0,
      value: { status: 'done', percent: 100, done_on: '2026-12-24' },
    }]);
    await peer.flush();
    assert.equal(store.getOccurrences().find(o => o.day === '2026-12-24'), undefined, 'store has not pulled peer completion yet');

    // pauseSeries flushes first, re-plans with fresh occurrences, excludes peer-completed 12/24, and skips the remaining 4 open rounds
    const res = await pauseSeries(store, liveRep, '2026-12-24', '2027-01-03', TODAY);
    assert.equal(res.count, 4);
    assert.deepEqual(res.days, ['2026-12-26', '2026-12-29', '2026-12-31', '2027-01-02']);
    assert.ok(res.firstOpId);
    await store.flush();
    assert.deepEqual(store.getHeld(), []);

    // Confirm 12/24 stays done, 12/26 keeps percent 32 and memo, and all 4 are skipped
    const afterPause = store.getOccurrences().filter(o => o.repeat_id === liveRep.id && !o.deleted_at);
    assert.equal(afterPause.find(o => o.day === '2026-12-24')?.status, 'done');
    assert.equal(afterPause.find(o => o.day === '2026-12-26')?.status, 'skipped');
    assert.equal(afterPause.find(o => o.day === '2026-12-26')?.percent, 32);
    assert.equal(afterPause.find(o => o.day === '2026-12-26')?.memo, '예습');
    for (const d of res.days) {
      assert.equal(afterPause.find(o => o.day === d)?.status, 'skipped', d + ' skipped');
    }

    // One undo restores all 4 skipped occurrences at once (including 12/26's 32%)
    await store.undo({ firstOpId: res.firstOpId! });
    await store.flush();
    const afterUndo = store.getOccurrences().filter(o => o.repeat_id === liveRep.id && !o.deleted_at);
    assert.equal(afterUndo.find(o => o.day === '2026-12-26')?.status, 'open');
    assert.equal(afterUndo.find(o => o.day === '2026-12-26')?.percent, 32);
    for (const d of ['2026-12-29', '2026-12-31', '2027-01-02']) {
      const occ = afterUndo.find(o => o.day === d);
      assert.ok(!occ || occ.status === 'open', d + ' restored after single undo');
    }
    assert.equal(afterUndo.find(o => o.day === '2026-12-24')?.status, 'done');

    // Verify pauseSeriesOps directly with explicit today too
    const directOps = pauseSeriesOps(store, liveRep, '2026-12-24', '2027-01-03', TODAY);
    assert.equal(directOps.length, 4);
    assert.ok(directOps.every(op => isTuOp(op)));
  } finally {
    store.close();
    peer.close();
  }
});

test('고침 3: 금 12/4 매일→주 3회는 단일 repeat.split(12/7) · 이번 주 매일 유지 · 월 11/30은 11/30부터 · 매달 안에 12/4→1/1 · 새로 만들기는 이번 주 0/3', async () => {
  // Pure rule checks
  assert.equal(periodOnlyNextStart({ freq: 'weekly', period_only: true }, '2026-12-04'), '2026-12-07');
  assert.equal(periodOnlyNextStart({ freq: 'weekly', period_only: true }, '2026-11-30'), '2026-11-30');
  assert.equal(periodOnlyNextStart({ freq: 'monthly', period_only: true }, '2026-12-04'), '2027-01-01');
  assert.equal(periodOnlyNextStart({ freq: 'monthly', period_only: true }, '2026-12-01'), '2026-12-01');
  assert.equal(periodOnlyNextStart({ freq: 'daily' }, '2026-12-04'), '2026-12-04');
  assert.equal(
    periodDeferredNotice({ freq: 'weekly', period_only: true }, '2026-12-07', { goal: { target: 3, unit: '회' } }),
    '다음 주(12/7 월)부터 주 3회로 바뀌어요',
  );
  assert.equal(
    periodDeferredNotice({ freq: 'weekly', period_only: true }, '2026-12-07'),
    '다음 주(12/7 월)부터 매주 안에로 바뀌어요',
  );
  assert.equal(
    periodDeferredNotice({ freq: 'monthly', period_only: true }, '2027-01-01'),
    '다음 달(1/1)부터 매달 안에로 바뀌어요',
  );
  assert.equal(ruleLabel({ freq: 'monthly', period_only: true }), '매달 안에');
  assert.equal(isTuOp(repeatPutOp({ freq: 'monthly', period_only: true }, '2027-01-01')), true);

  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async req => {
      requests.push(req);
      return backend.handle(OWNER, req);
    },
    wait: async () => {},
  });
  const appliedOps = () =>
    requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops));

  try {
    // 1. Fri 12/4 daily repeat -> weekly 3x: single repeat.split with start_date 12/7, this week's daily rounds stay intact
    const dailyId = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put',
      id: dailyId,
      opId: newOpId(),
      at: CLOCK,
      row: { title: '러닝', rule: { freq: 'daily' }, start_date: '2026-11-30', ends: { kind: 'none' } },
    }]);
    await store.commitOps([
      { kind: 'occ.put', id: dailyId, opId: newOpId(), at: CLOCK, day: '2026-12-01', base: 0, value: { status: 'done', percent: 100, done_on: '2026-12-01' } },
      { kind: 'occ.put', id: dailyId, opId: newOpId(), at: CLOCK, day: '2026-12-03', base: 0, value: { status: 'done', percent: 100, done_on: '2026-12-03' } },
    ]);
    await store.flush();
    requests.length = 0;

    const daily = store.getRepeats().find(r => r.id === dailyId)!;
    await splitSeries(store, daily, TODAY, {
      ...getDraft(daily),
      rule: { freq: 'weekly', period_only: true },
      goal: { target: 3, unit: '회' },
      start_date: TODAY,
    });
    await store.flush();
    assert.deepEqual(store.getHeld(), []);

    const sent1 = appliedOps();
    assert.equal(sent1.length, 1, 'sends exactly one op');
    assert.equal(sent1[0].kind, 'repeat.split', 'always uses single repeat.split');
    assert.equal(sent1[0].kind === 'repeat.split' ? sent1[0].row.start_date : '', '2026-12-07');
    assert.equal(sent1[0].kind === 'repeat.split' ? sent1[0].day : '', '2026-12-07');

    const weeklyNext = store.getRepeats().find(r => r.prev_repeat_id === dailyId)!;
    assert.ok(weeklyNext, 'new series preserves prev_repeat_id lineage');
    assert.equal(weeklyNext.start_date, '2026-12-07');
    assert.deepEqual(weeklyNext.goal, { target: 3, unit: '회' });

    // This week (11/30..12/06): all 7 daily rounds stay intact; no overlapping weekly 0/3 round
    const thisWeek = projectRepeats(store.getRepeats(), store.getOccurrences(), '2026-11-30', '2026-12-06', TODAY);
    assert.deepEqual(
      thisWeek.filter(r => r.unit === 'day').map(r => r.day),
      ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'],
      'this week daily occurrences remain completely intact',
    );
    assert.equal(thisWeek.filter(r => r.unit === 'week').length, 0, 'no overlapping weekly row in current week');

    // Next week (12/07..12/13): daily stops, weekly 3x starts on 12/07
    const nextWeek = projectRepeats(store.getRepeats(), store.getOccurrences(), '2026-12-07', '2026-12-13', TODAY);
    assert.equal(nextWeek.filter(r => r.unit === 'day').length, 0);
    assert.equal(nextWeek.length, 1);
    assert.equal(nextWeek[0].repeat.id, weeklyNext.id);
    assert.equal(nextWeek[0].day, '2026-12-07');
    assert.deepEqual(nextWeek[0].repeat.goal, { target: 3, unit: '회' });

    // Single undo restores the daily series and soft-deletes the split successor
    await store.undo({ firstOpId: sent1[0].opId });
    await store.flush();
    assert.equal(store.getRepeats().find(r => r.id === dailyId)?.stopped_on, null);
    assert.ok(store.getRepeats().find(r => r.id === weeklyNext.id)?.deleted_at);

    // 2. Picking Monday 11/30 applies immediately from 11/30
    requests.length = 0;
    const dailyLive = store.getRepeats().find(r => r.id === dailyId)!;
    await splitSeries(store, dailyLive, '2026-11-30', {
      ...getDraft(dailyLive),
      rule: { freq: 'weekly', period_only: true },
      goal: { target: 3, unit: '회' },
      start_date: '2026-11-30',
    });
    await store.flush();
    assert.deepEqual(store.getHeld(), []);
    const sentMon = appliedOps();
    assert.equal(sentMon.length, 1);
    assert.equal(sentMon[0].kind, 'repeat.split');
    assert.equal(sentMon[0].kind === 'repeat.split' ? sentMon[0].day : '', '2026-11-30');
    assert.equal(sentMon[0].kind === 'repeat.split' ? sentMon[0].row.start_date : '', '2026-11-30');

    // 3. Monthly period_only ('매달 안에'): Fri 12/4 -> 2027-01-01, keeping December daily intact
    const monthlyBaseId = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put',
      id: monthlyBaseId,
      opId: newOpId(),
      at: CLOCK,
      row: { title: '공과금 확인', rule: { freq: 'daily' }, start_date: '2026-12-01', ends: { kind: 'none' } },
    }]);
    await store.flush();
    requests.length = 0;
    const monthlyBase = store.getRepeats().find(r => r.id === monthlyBaseId)!;
    await splitSeries(store, monthlyBase, TODAY, {
      ...getDraft(monthlyBase),
      rule: { freq: 'monthly', period_only: true },
      start_date: TODAY,
    });
    await store.flush();
    assert.deepEqual(store.getHeld(), []);
    const sentMonth = appliedOps();
    assert.equal(sentMonth.length, 1);
    assert.equal(sentMonth[0].kind, 'repeat.split');
    assert.equal(sentMonth[0].kind === 'repeat.split' ? sentMonth[0].row.start_date : '', '2027-01-01');
    const janRows = projectRepeats(store.getRepeats(), store.getOccurrences(), '2027-01-01', '2027-01-31', TODAY)
      .filter(r => r.unit === 'month');
    assert.equal(janRows.length, 1);
    assert.equal(janRows[0].day, '2027-01-01');
    assert.equal(janRows[0].repeat.prev_repeat_id, monthlyBaseId);
    assert.equal(ruleLabel(janRows[0].repeat.rule), '매달 안에');
    const decDaily = projectRepeats(store.getRepeats(), store.getOccurrences(), '2026-12-04', '2026-12-31', TODAY)
      .filter(r => r.repeat.id === monthlyBaseId);
    assert.equal(decDaily.length, 28, 'remaining December daily occurrences stay intact');

    // 4. Non-Monday existing series (Tue/Thu) split on Thu 12/3 -> weekly 3x still lands cleanly via repeat.split(day=12/3, start=12/7)
    const tueThuId = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put',
      id: tueThuId,
      opId: newOpId(),
      at: CLOCK,
      row: { title: '필라테스', rule: { freq: 'weekly', weekdays: [2, 4] }, start_date: '2026-12-01', ends: { kind: 'none' } },
    }]);
    await store.flush();
    requests.length = 0;
    const tueThu = store.getRepeats().find(r => r.id === tueThuId)!;
    await splitSeries(store, tueThu, '2026-12-03', {
      ...getDraft(tueThu),
      rule: { freq: 'weekly', period_only: true },
      goal: { target: 3, unit: '회' },
      start_date: '2026-12-03',
    });
    await store.flush();
    assert.deepEqual(store.getHeld(), []);
    const sentTueThu = appliedOps();
    assert.equal(sentTueThu.length, 1);
    assert.equal(sentTueThu[0].kind, 'repeat.split');
    assert.equal(sentTueThu[0].kind === 'repeat.split' ? sentTueThu[0].day : '', '2026-12-03');
    assert.equal(sentTueThu[0].kind === 'repeat.split' ? sentTueThu[0].row.start_date : '', '2026-12-07');

    // 5. Creating a brand-new weekly 3x repeat on Fri 12/4 via createFromLine still starts this week (11/30)
    const newTask = newTaskId();
    await createFromLine(store, newTask, {
      title: '새 주 3회 운동',
      rule: { freq: 'weekly', period_only: true },
      goal: { target: 3, unit: '회' },
      start_date: TODAY,
      ends: { kind: 'none' },
    });
    await store.flush();
    assert.deepEqual(store.getHeld(), []);
    const createdWeekly = store.getRepeats().find(r => r.title === '새 주 3회 운동')!;
    assert.equal(createdWeekly.start_date, '2026-11-30', 'createFromLine still aligns to Monday of this week');
    const createdThisWeek = projectRepeats([createdWeekly], [], '2026-11-30', '2026-12-06', TODAY);
    assert.equal(createdThisWeek.length, 1);
    assert.equal(createdThisWeek[0].day, '2026-11-30');
  } finally {
    store.close();
  }
});

test('고침 4b: 빠지는 회차 계산 · 최대 3개+N개 더 · 완료 회차 제외 · 금·토/매일/매달 안에 split 및 안내', async () => {
  const weekly3Goal = { target: 3, unit: '회' } as const;
  const weeklyRule: TuRepeatRule = { freq: 'weekly', period_only: true };
  const monthlyRule: TuRepeatRule = { freq: 'monthly', period_only: true };

  // 1. 금·토 반복을 12/4에 주 3회로 바꾸는 경우: split day=12/4, start=12/7, 금 12/4 · 토 12/5 빠짐
  const friSat = mkRepeat({
    id: 'repeat-00000000-0000-4000-8000-000000000401',
    title: '주말 운동',
    rule: { freq: 'weekly', weekdays: [5, 6] },
    start_date: '2026-11-27',
  });
  const nextWeekStart = periodOnlyNextStart(weeklyRule, TODAY);
  assert.equal(nextWeekStart, '2026-12-07');
  assert.equal(periodOnlySplitDay(friSat, [], TODAY, TODAY, nextWeekStart), '2026-12-04');
  const friSatDropped = periodDroppedOccurrences(friSat, [], TODAY, TODAY, nextWeekStart);
  assert.deepEqual(friSatDropped, ['2026-12-04', '2026-12-05']);
  assert.equal(
    periodDeferredNotice(weeklyRule, nextWeekStart, { goal: weekly3Goal, droppedDays: friSatDropped }),
    '이번 주 남은 금 12/4 · 토 12/5는 빠지고, 다음 주(12/7 월)부터 주 3회로 바뀌어요',
  );

  // 2. 이미 끝낸 회차는 빠짐 목록에서 제외된다 (split은 여전히 12/4부터 적용)
  const doneFri = mkOcc(friSat, '2026-12-04', { status: 'done', percent: 100, done_on: '2026-12-04' });
  assert.equal(periodOnlySplitDay(friSat, [doneFri], TODAY, TODAY, nextWeekStart), '2026-12-04');
  const afterDoneFri = periodDroppedOccurrences(friSat, [doneFri], TODAY, TODAY, nextWeekStart);
  assert.deepEqual(afterDoneFri, ['2026-12-05']);
  assert.equal(
    periodDeferredNotice(weeklyRule, nextWeekStart, { goal: weekly3Goal, droppedDays: afterDoneFri }),
    '이번 주 남은 토 12/5는 빠지고, 다음 주(12/7 월)부터 주 3회로 바뀌어요',
  );

  // 금·토 모두 이미 끝낸 경우 -> 남는 회차 없음
  const doneSat = mkOcc(friSat, '2026-12-05', { status: 'done', percent: 100, done_on: '2026-12-05' });
  const afterDoneBoth = periodDroppedOccurrences(friSat, [doneFri, doneSat], TODAY, TODAY, nextWeekStart);
  assert.deepEqual(afterDoneBoth, []);
  assert.equal(
    periodDeferredNotice(weeklyRule, nextWeekStart, { goal: weekly3Goal, droppedDays: afterDoneBoth }),
    '다음 주(12/7 월)부터 주 3회로 바뀌어요',
  );

  // 3. 매일 반복을 12/4에 주 3회로 바꾸는 경우: 12/7이 회차 날이므로 12/7에 나누고 빠짐 없음
  const dailyRep = mkRepeat({
    id: 'repeat-00000000-0000-4000-8000-000000000402',
    title: '매일 러닝',
    rule: { freq: 'daily' },
    start_date: '2026-11-30',
  });
  assert.equal(periodOnlySplitDay(dailyRep, [], TODAY, TODAY, nextWeekStart), '2026-12-07');
  assert.deepEqual(periodDroppedOccurrences(dailyRep, [], TODAY, TODAY, nextWeekStart), []);
  const dailyNotice = periodDeferredNotice(weeklyRule, nextWeekStart, { goal: weekly3Goal, droppedDays: [] });
  assert.equal(dailyNotice, '다음 주(12/7 월)부터 주 3회로 바뀌어요');
  assert.ok(!dailyNotice.includes('빠지고'));

  // 4. 매달 안에: 화·목 반복을 목 12/3에 바꾸면 1/1(금)은 회차 날이 아니므로 12/3에 나누고 최대 3개 + 'N개 더'
  const tueThu = mkRepeat({
    id: 'repeat-00000000-0000-4000-8000-000000000403',
    title: '필라테스',
    rule: { freq: 'weekly', weekdays: [2, 4] },
    start_date: '2026-12-01',
  });
  const nextMonthStart = periodOnlyNextStart(monthlyRule, '2026-12-03');
  assert.equal(nextMonthStart, '2027-01-01');
  assert.equal(periodOnlySplitDay(tueThu, [], '2026-12-03', '2026-12-03', nextMonthStart), '2026-12-03');
  const tueThuMonthDropped = periodDroppedOccurrences(tueThu, [], '2026-12-03', '2026-12-03', nextMonthStart);
  assert.deepEqual(tueThuMonthDropped, [
    '2026-12-03', '2026-12-08', '2026-12-10', '2026-12-15', '2026-12-17',
    '2026-12-22', '2026-12-24', '2026-12-29', '2026-12-31',
  ]);
  assert.equal(formatDroppedDays(tueThuMonthDropped), '목 12/3 · 화 12/8 · 목 12/10 외 6개 더');
  assert.equal(
    periodDeferredNotice(monthlyRule, nextMonthStart, { droppedDays: tueThuMonthDropped }),
    '이번 달 남은 목 12/3 · 화 12/8 · 목 12/10 외 6개 더는 빠지고, 다음 달(1/1)부터 매달 안에로 바뀌어요',
  );
  // 12/3을 이미 끝냈으면 12/3은 빠짐에서 제외된다 (8개 남음 -> 3개 + 5개 더)
  const doneThu3 = mkOcc(tueThu, '2026-12-03', { status: 'done', percent: 100, done_on: '2026-12-03' });
  const tueThuAfterDone = periodDroppedOccurrences(tueThu, [doneThu3], '2026-12-03', '2026-12-03', nextMonthStart);
  assert.equal(tueThuAfterDone.length, 8);
  assert.equal(tueThuAfterDone[0], '2026-12-08');
  assert.equal(
    periodDeferredNotice(monthlyRule, nextMonthStart, { droppedDays: tueThuAfterDone }),
    '이번 달 남은 화 12/8 · 목 12/10 · 화 12/15 외 5개 더는 빠지고, 다음 달(1/1)부터 매달 안에로 바뀌어요',
  );
  // 딱 3개 남으면 'N개 더' 없이 모두 보여 준다
  const exactThree = periodDroppedOccurrences(tueThu, [], '2026-12-24', '2026-12-24', nextMonthStart);
  assert.deepEqual(exactThree, ['2026-12-24', '2026-12-29', '2026-12-31']);
  assert.equal(
    periodDeferredNotice(monthlyRule, nextMonthStart, { droppedDays: exactThree }),
    '이번 달 남은 목 12/24 · 화 12/29 · 목 12/31은 빠지고, 다음 달(1/1)부터 매달 안에로 바뀌어요',
  );
  // 매일 반복을 매달 안에로 바꾸면 1/1이 회차 날이므로 1/1에 나누고 빠짐 없음
  assert.equal(periodOnlySplitDay(dailyRep, [], TODAY, TODAY, nextMonthStart), '2027-01-01');
  assert.deepEqual(periodDroppedOccurrences(dailyRep, [], TODAY, TODAY, nextMonthStart), []);
  const dailyMonthNotice = periodDeferredNotice(monthlyRule, nextMonthStart, { droppedDays: [] });
  assert.equal(dailyMonthNotice, '다음 달(1/1)부터 매달 안에로 바뀌어요');
  assert.ok(!dailyMonthNotice.includes('빠지고'));

  // 5. Store + memory backend 통합 확인: 금·토 반복(12/4 완료 상태) split 시 12/4 완료는 남고 12/5만 사라진다
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async req => {
      requests.push(req);
      return backend.handle(OWNER, req);
    },
    wait: async () => {},
  });
  try {
    const id = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put',
      id,
      opId: newOpId(),
      at: CLOCK,
      row: { title: '금토 운동', rule: { freq: 'weekly', weekdays: [5, 6] }, start_date: '2026-11-27', ends: { kind: 'none' } },
    }]);
    await store.commitOps([{
      kind: 'occ.put',
      id,
      opId: newOpId(),
      at: CLOCK,
      day: TODAY,
      base: 0,
      value: { status: 'done', percent: 100, done_on: TODAY },
    }]);
    await store.flush();
    requests.length = 0;

    const live = store.getRepeats().find(r => r.id === id)!;
    assert.deepEqual(periodDroppedOccurrences(live, store.getOccurrences(), TODAY, TODAY, '2026-12-07'), ['2026-12-05']);
    await splitSeries(store, live, TODAY, {
      ...getDraft(live),
      rule: weeklyRule,
      goal: weekly3Goal,
      start_date: TODAY,
    });
    await store.flush();
    assert.deepEqual(store.getHeld(), []);

    const sent = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].kind, 'repeat.split');
    assert.equal(sent[0].kind === 'repeat.split' ? sent[0].day : '', '2026-12-04');
    assert.equal(sent[0].kind === 'repeat.split' ? sent[0].row.start_date : '', '2026-12-07');

    // Completed 12/4 stays in projection as done; open 12/5 is dropped; 12/7 starts weekly 3x with prev_repeat_id intact
    const thisWeek = projectRepeats(store.getRepeats(), store.getOccurrences(), '2026-12-04', '2026-12-06', TODAY);
    assert.deepEqual(thisWeek.map(r => [r.day, r.status]), [['2026-12-04', 'done']]);
    const nextWeek = projectRepeats(store.getRepeats(), store.getOccurrences(), '2026-12-07', '2026-12-13', TODAY);
    assert.equal(nextWeek.length, 1);
    assert.equal(nextWeek[0].day, '2026-12-07');
    assert.equal(nextWeek[0].repeat.prev_repeat_id, id);

    // Codex next1 r2: an open 12/4 round with saved progress stays on today's list, so the notice must not call it dropped.
    const id2 = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put',
      id: id2,
      opId: newOpId(),
      at: CLOCK,
      row: { title: '금토 산책', rule: { freq: 'weekly', weekdays: [5, 6] }, start_date: '2026-11-27', ends: { kind: 'none' } },
    }]);
    await store.commitOps([{
      kind: 'occ.put',
      id: id2,
      opId: newOpId(),
      at: CLOCK,
      day: TODAY,
      base: 0,
      value: { status: 'open', percent: 40 },
    }]);
    await store.flush();
    const live2 = store.getRepeats().find(r => r.id === id2)!;
    const dropped2 = periodDroppedOccurrences(live2, store.getOccurrences(), TODAY, TODAY, '2026-12-07', TODAY);
    assert.deepEqual(dropped2, ['2026-12-05']);
    assert.equal(
      periodDeferredNotice(weeklyRule, '2026-12-07', { goal: weekly3Goal, droppedDays: dropped2 }),
      '이번 주 남은 토 12/5는 빠지고, 다음 주(12/7 월)부터 주 3회로 바뀌어요',
    );
    await splitSeries(store, live2, TODAY, { ...getDraft(live2), rule: weeklyRule, goal: weekly3Goal, start_date: TODAY });
    await store.flush();
    const thisWeek2 = projectRepeats(store.getRepeats(), store.getOccurrences(), '2026-12-04', '2026-12-06', TODAY)
      .filter(r => r.repeat.id === id2 || r.repeat.prev_repeat_id === id2);
    // What the notice says is exactly what the list shows: 12/4 (with its progress) stays, 12/5 is gone.
    assert.deepEqual(thisWeek2.map(r => r.day), ['2026-12-04']);
    // A future open round with a saved row is still dropped (projection hides it after the stop).
    const futureSat = mkOcc(friSat, '2026-12-05', { status: 'open', percent: 20 });
    assert.deepEqual(periodDroppedOccurrences(friSat, [futureSat], TODAY, TODAY, '2026-12-07', TODAY), ['2026-12-04', '2026-12-05']);
  } finally {
    store.close();
  }
});

test('지난 날 쉬는 기간 접기: 연속 2회 이상 건너뜀은 한 줄로, 단일 건너뜀은 그대로 유지', () => {
  const rep = mkRepeat({ id: 'rep-fold', title: '수영', rule: { freq: 'weekly', weekdays: [2, 4, 6] }, start_date: '2026-12-01' });
  const occs = [
    mkOcc(rep, '2026-12-19', { status: 'skipped' }), // isolated single skip -> NOT folded
    mkOcc(rep, '2026-12-22', { status: 'done', percent: 100, done_on: '2026-12-22' }),
    mkOcc(rep, '2026-12-24', { status: 'skipped' }),
    mkOcc(rep, '2026-12-26', { status: 'skipped' }),
    mkOcc(rep, '2026-12-29', { status: 'skipped' }),
    mkOcc(rep, '2026-12-31', { status: 'skipped' }),
  ];
  const projected = projectRepeats([rep], occs, '2026-12-19', '2026-12-31', '2027-01-05');
  const map = new Map<string, { row: typeof projected[number]; late: boolean }[]>();
  for (const row of projected) {
    const list = map.get(row.day) ?? [];
    list.push({ row, late: false });
    map.set(row.day, list);
  }
  const folded = foldPausedPastRepeats(map);
  // 12/19 single skip stays visible
  assert.equal(folded.visibleDays.get('2026-12-19')?.length, 1);
  // 12/22 done stays visible
  assert.equal(folded.visibleDays.get('2026-12-22')?.length, 1);
  // 12/24..12/31 (4 consecutive skips) folded away from visibleDays and anchored at 12/31
  for (const d of ['2026-12-24', '2026-12-26', '2026-12-29', '2026-12-31']) {
    assert.equal(folded.visibleDays.get(d), undefined, d + ' folded');
  }
  const runs = folded.runsByDay.get('2026-12-31') ?? [];
  assert.equal(runs.length, 1);
  assert.equal(runs[0].count, 4);
  assert.equal(runs[0].label, '쉬는 기간 4번 건너뜀 · 12/24~12/31');
});
