// S1 통합 반복 시트 · 엔진/와이어/쉬는 기간/지난 날 접기 테스트 (REPEAT-WIDE-PLAN-v2.md)
import assert from 'node:assert/strict';
import test from 'node:test';
import { foldPausedPastRepeats } from '../compute/past-days';
import { newOpId, newRepeatId } from '../model/ids';
import type { TuOccurrence, TuRepeat, TuRepeatRule } from '../model/stage3';
import { isTuOp } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { pauseSeries, pauseSeriesOps, planPausePeriod } from './commands';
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
  assert.equal(LUNAR_WRITE, false, 'S3 lunar write switch remains off');
  assert.equal(
    countEndLastDay({ rule: { freq: 'weekly', weekdays: [1, 3, 5] }, start_date: '2026-12-07', ends: { kind: 'count', count: 6 } }),
    '2026-12-18',
  );
});

test('쉬는 기간: 최대 6개월 상한 · 이미 끝낸 회차 보호 · 한 명령 저장 및 단일 되돌리기 복원', async () => {
  // 6-month limit clamped to month end (Aug 31 + 6m -> Feb 28)
  assert.equal(pauseMaxEndDate('2026-08-31'), '2027-02-28');
  assert.equal(pauseMaxEndDate('2026-12-24'), '2027-06-24');

  const rep = mkRepeat({ id: newRepeatId(), title: '영어 회화', rule: { freq: 'weekly', weekdays: [2, 4, 6] }, start_date: '2026-12-01' });
  const tooLong = planPausePeriod(rep, [], '2026-12-24', '2027-06-25');
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.equal(tooLong.reason, 'too-long');

  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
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
    transport: async req => backend.handle(OWNER, req),
    wait: async () => {},
  });
  try {
    await store.commitOps([{
      kind: 'repeat.put',
      id: rep.id,
      opId: newOpId(),
      at: CLOCK,
      row: { title: rep.title, rule: rep.rule, start_date: rep.start_date, ends: rep.ends },
    }]);
    await store.flush();

    // Mark 2026-12-24 already done so pause must skip it and only pause the other 4 open occurrences in 12/24..1/03
    const liveRep = store.getRepeats().find(r => r.id === rep.id)!;
    await store.commitOps([{
      kind: 'occ.put',
      id: liveRep.id,
      opId: newOpId(),
      at: CLOCK,
      day: '2026-12-24',
      base: 0,
      value: { status: 'done', percent: 100, done_on: '2026-12-24' },
    }]);

    const plan = planPausePeriod(liveRep, store.getOccurrences(), '2026-12-24', '2027-01-03');
    assert.equal(plan.ok, true);
    if (!plan.ok) throw new Error('expected ok');
    // Tue/Thu/Sat in 2026-12-24..2027-01-03 are 12/24(Thu, done), 12/26(Sat), 12/29(Tue), 12/31(Thu), 1/02(Sat) -> 4 open!
    assert.deepEqual(plan.days, ['2026-12-26', '2026-12-29', '2026-12-31', '2027-01-02']);
    assert.equal(plan.resumeDay, '2027-01-05');

    const ops = pauseSeriesOps(store, liveRep, '2026-12-24', '2027-01-03');
    assert.equal(ops.length, 4);
    assert.ok(ops.every(op => isTuOp(op)));

    const res = await pauseSeries(store, liveRep, '2026-12-24', '2027-01-03');
    assert.equal(res.count, 4);
    assert.ok(res.firstOpId);

    // Confirm all 4 are skipped and 12/24 stays done
    const afterPause = store.getOccurrences().filter(o => o.repeat_id === liveRep.id && !o.deleted_at);
    assert.equal(afterPause.find(o => o.day === '2026-12-24')?.status, 'done');
    for (const d of plan.days) {
      assert.equal(afterPause.find(o => o.day === d)?.status, 'skipped', d + ' skipped');
    }

    // One undo restores all 4 skipped occurrences at once!
    await store.undo({ firstOpId: res.firstOpId! });
    const afterUndo = store.getOccurrences().filter(o => o.repeat_id === liveRep.id && !o.deleted_at);
    for (const d of plan.days) {
      const occ = afterUndo.find(o => o.day === d);
      assert.ok(!occ || occ.status === 'open', d + ' restored after single undo');
    }
    assert.equal(afterUndo.find(o => o.day === '2026-12-24')?.status, 'done');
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
