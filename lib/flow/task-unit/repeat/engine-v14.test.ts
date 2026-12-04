import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays } from '../compute/dates';
import { buildCalendar } from '../export/calendar';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId } from '../model/ids';
import type { TuOccurrence, TuRepeat, TuRepeatRule } from '../model/types';
import { isTuPullResult } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { intervalSchedule, lastOccurrence, nextOccurrence, occurrenceCountThrough, occurrencesBetween, ruleLabel } from './engine';
import { LUNAR_WRITE, lunarAvailable, lunarDayIn, lunarToSolar, setLunarConverter, type LunarRule } from './lunar';

// 묶음 v1.4 반복 넓히기: D1 매년 여러 달, D2 정해진 날부터, D6 음력 (behind a stub until the library is approved).
const START = '2026-12-03';
function repeat(rule: TuRepeatRule, extra: Partial<TuRepeat> = {}): TuRepeat {
  return { id: 'rep-v14', title: '반복', rule, start_date: START, ends: { kind: 'none' }, stopped_on: null, deleted_at: null, folder_id: null,
    memo: null, time: null, checklist: [], notify_off: false, seq: 1, created_at: '', updated_at: '', ext: {}, delete_batch: null, origin: null,
    groups: {}, prev_repeat_id: null, ...extra } as TuRepeat;
}
/** Counting and listing agree day by day (the engine's two paths). */
function agree(r: TuRepeat, from: string, to: string) {
  const listed = new Set(occurrencesBetween(r, from, to));
  let count = occurrenceCountThrough(r, addDays(from, -1));
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const next = occurrenceCountThrough(r, day);
    assert.equal(next - count, listed.has(day) ? 1 : 0, day);
    count = next;
  }
}

test('D1 매년 여러 달: every chosen month, 31 = the month\'s last day; count, list, next and last agree', () => {
  const quarter = repeat({ freq: 'yearly', months: [3, 6, 9, 12], month_day: 1 });
  assert.deepEqual(occurrencesBetween(quarter, START, '2027-12-31'), ['2027-03-01', '2027-06-01', '2027-09-01', '2027-12-01']);
  assert.equal(occurrenceCountThrough(quarter, '2027-12-31'), 4);
  assert.equal(nextOccurrence(quarter, '2027-03-02'), '2027-06-01');
  assert.equal(lastOccurrence(quarter, '2027-07-01'), '2027-06-01');
  assert.equal(ruleLabel(quarter.rule), '매년 3·6·9·12월 1일');
  const half = repeat({ freq: 'yearly', months: [5, 11], month_day: 31 });
  assert.deepEqual(occurrencesBetween(half, START, '2028-12-31'), ['2027-05-31', '2027-11-30', '2028-05-31', '2028-11-30']);
  const feb = repeat({ freq: 'yearly', months: [2, 8], month_day: 30 });
  assert.deepEqual(occurrencesBetween(feb, START, '2028-12-31'), ['2027-02-28', '2027-08-30', '2028-02-29', '2028-08-30']);
  // A start inside the first chosen month: that month's day before the start is not a round.
  const inside = repeat({ freq: 'yearly', months: [12, 1], month_day: 1 } as never);
  assert.equal(occurrencesBetween(inside, START, '2027-01-31').join(), '2027-01-01');
  for (const r of [quarter, half, feb, repeat({ freq: 'yearly', months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], month_day: 15 })]) agree(r, START, '2029-03-31');
  const counted = repeat({ freq: 'yearly', months: [3, 9], month_day: 10 }, { ends: { kind: 'count', count: 3 } });
  assert.deepEqual(occurrencesBetween(counted, START, '2030-12-31'), ['2027-03-10', '2027-09-10', '2028-03-10']);
  // The single-month yearly rule uses 말일 for day 31 (기획 §3-1 #2) and keeps ≤30 as N일.
  const single = repeat({ freq: 'yearly', month: 5, month_day: 31 });
  assert.deepEqual(occurrencesBetween(single, START, '2028-12-31'), ['2027-05-31', '2028-05-31']);
  agree(single, START, '2028-12-31');
  assert.equal(ruleLabel(single.rule), '매년 5월 말일');
  assert.equal(ruleLabel({ freq: 'yearly', month: 5, month_day: 30 }), '매년 5월 30일');
  assert.equal(ruleLabel({ freq: 'yearly', months: [2, 8], month_day: 30 }), '매년 2·8월 30일');
  assert.equal(ruleLabel({ freq: 'monthly', month_day: 30 }), '매달 30일');
});

test('D2 세는 기준: from:\'plan\' keeps the planned grid; without it the next round counts from the day it was finished', () => {
  const occ = (day: string, done_on: string) => ({ repeat_id: 'rep-v14', day, status: 'done', done_on, deleted_at: null } as TuOccurrence);
  const late = [occ('2026-12-03', '2026-12-06')];
  const plan = repeat({ freq: 'daily', interval: 14, from: 'plan' });
  assert.equal(intervalSchedule(plan, late), plan, 'the plan grid stays');
  assert.equal(nextOccurrence(intervalSchedule(plan, late), '2026-12-04'), '2026-12-17');
  const done = repeat({ freq: 'daily', interval: 14 });
  assert.equal(nextOccurrence(intervalSchedule(done, late), '2026-12-04'), '2026-12-20', '끝낸 날부터 (default, as before)');
  const weekly = repeat({ freq: 'weekly', interval: 2, weekdays: [4], from: 'plan' });
  assert.deepEqual(occurrencesBetween(intervalSchedule(weekly, late), START, '2027-01-01'), ['2026-12-03', '2026-12-17', '2026-12-31']);
  assert.equal(ruleLabel(plan.rule), '14일마다');
});

test('D6 음력: no table yet — the stub throws, the engine shows no day and never throws', () => {
  setLunarConverter(null);
  assert.equal(LUNAR_WRITE, true, 'S3a: on after the KASI check (repeat/lunar.test.ts); the table still loads apart');
  assert.equal(lunarAvailable(), false);
  assert.throws(() => lunarToSolar(2027, 3, 5, false), /lunar-unavailable/);
  const birthday = repeat({ freq: 'yearly', calendar: 'lunar', month: 3, month_day: 5 });
  assert.deepEqual(occurrencesBetween(birthday, START, '2030-12-31'), []);
  assert.equal(occurrenceCountThrough(birthday, '2030-12-31'), 0);
  assert.equal(nextOccurrence(birthday, START), null);
  assert.equal(ruleLabel(birthday.rule), '매년 음력 3월 5일');
  assert.equal(ruleLabel({ freq: 'yearly', calendar: 'lunar', month: 6, month_day: 30, leap: true }), '매년 음력 윤6월 30일');
});

test('D6 engine branch with a stand-in table: 29-day months, 윤달 fallback, a lunar year reaching into the next solar year', () => {
  // A fake table (NOT real lunar data): lunar m/d of year y = solar y-(m+1)-d; month 12 lands in January of y+1.
  // Even months have 29 days; 2028 has a leap 5th month 30 days after the ordinary one.
  const fake = (y: number, m: number, d: number, leap: boolean): string | null => {
    if (d > (m % 2 ? 30 : 29) || leap && !(y === 2028 && m === 5)) return null;
    const year = m === 12 ? y + 1 : y, month = m === 12 ? 1 : m + 1;
    const day = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(Math.min(d, 28)).padStart(2, '0');
    return leap ? addDays(day, 30) : day;
  };
  setLunarConverter(fake);
  try {
    const birthday = repeat({ freq: 'yearly', calendar: 'lunar', month: 3, month_day: 5 });
    assert.deepEqual(occurrencesBetween(birthday, START, '2029-12-31'), ['2027-04-05', '2028-04-05', '2029-04-05']);
    assert.equal(nextOccurrence(birthday, '2027-04-06'), '2028-04-05');
    agree(birthday, START, '2029-12-31');
    const thirtieth = { freq: 'yearly', calendar: 'lunar', month: 6, month_day: 30 } as LunarRule;
    assert.equal(lunarDayIn(thirtieth, 2027), '2027-07-28', 'a 29-day month shows its 29th');
    const leap = { freq: 'yearly', calendar: 'lunar', month: 5, month_day: 3, leap: true } as LunarRule;
    assert.equal(lunarDayIn(leap, 2028), addDays('2028-06-03', 30), 'the 윤달 when the year has one');
    assert.equal(lunarDayIn(leap, 2027), '2027-06-03', 'otherwise the ordinary month');
    const winter = repeat({ freq: 'yearly', calendar: 'lunar', month: 12, month_day: 20 });
    assert.deepEqual(occurrencesBetween(winter, START, '2028-02-01'), ['2027-01-20', '2028-01-20'], 'lunar 2026/12 falls in January 2027');
    // S3a: the real table ends at lunar 2050-11-18, so lunar 2050's 12월 is 'unsupported' (no day), and so is 2051.
    assert.deepEqual(occurrencesBetween(repeat(winter.rule, { start_date: '2050-01-01' }), '2050-01-01', '2052-12-31'), ['2050-01-20'],
      'nothing past the table\'s last lunar day');
  } finally {
    setLunarConverter(null);
  }
});

test('calendar export: several months in one RRULE; the wire and the memory server accept the v1.4 rules', () => {
  const OWNER = 'engine-v14-synthetic';
  const backend = new TuMemoryBackend([OWNER], () => Date.parse(START + 'T09:00:00Z'));
  const put = (rule: TuRepeatRule, title: string) => ({ kind: 'repeat.put', id: newRepeatId(), opId: newOpId(), at: Date.parse(START), row: { title, rule,
    start_date: START, ends: { kind: 'none' } } });
  const reply = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(),
    commands: [{ cmdId: newCmdId(), ops: [put({ freq: 'yearly', months: [3, 6, 9, 12], month_day: 1 }, '분기 정산'),
      put({ freq: 'daily', interval: 14, from: 'plan' }, '물 갈기'), put({ freq: 'yearly', calendar: 'lunar', month: 3, month_day: 5 }, '어머니 생신')] as never }] } });
  assert.ok(reply.ok && !!reply.value && 'results' in reply.value && reply.value.results.every(r => r.result === 'applied'), JSON.stringify(reply));
  const pulled = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
  assert.ok(isTuPullResult(pulled) && pulled.ok, 'the pull page with v1.4 rules reads');
  const ics = buildCalendar({ rows: pulled.ok ? pulled.value.rows : null, today: START, scope: { kind: 'all' } } as never).text.replace(/\r\n /g, '');
  assert.match(ics, /RRULE:FREQ=YEARLY;BYMONTH=3,6,9,12;BYMONTHDAY=1/);
  assert.match(ics, /RRULE:FREQ=DAILY;INTERVAL=14/);
  assert.ok(!/어머니 생신/.test(ics), 'a lunar series without a table exports nothing rather than a wrong day');
});
