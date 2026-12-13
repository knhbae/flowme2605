import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuTask } from '../model/types';
import type { TuRepeat } from '../model/stage3';
import {
  calendarDayAria,
  clashBusyText,
  clashRowText,
  clashToastText,
  DIRECT_HOURS,
  DIRECT_MINUTES,
  findClashes,
  findTaskTimeClashes,
  frequentTimes,
  isCalendarDayDisabled,
  monthGridDays,
  parseDirectTimeInput,
  shiftMonthStart,
  timedSpansOnDay,
  twoWeekDays,
  twoWeekRangeLabel,
  withWho,
} from './when-direct';

const TODAY = '2026-12-09';

function makeTask(over: Partial<TuTask> & { id: string; title: string }): TuTask {
  return {
    parent_id: null,
    folder_id: null,
    sort_key: 'A',
    status: 'open',
    percent: 0,
    memo: null,
    do_unit: 'day',
    do_date: TODAY,
    do_time: null,
    due_date: null,
    done_on: null,
    deleted_at: null,
    delete_batch: null,
    ext: {},
    own_values: {},
    repeat_from: null,
    origin: null,
    seq: 1,
    groups: {},
    first_date: null,
    wait_since: null,
    moved_by_hand: false,
    notify_off: false,
    postpone_count: 0,
    created_at: TODAY + 'T00:00:00Z',
    updated_at: TODAY + 'T00:00:00Z',
    ...over,
  };
}

test('r1 frequentTimes: last 30 days top 4 (chronological) + next free slot, excluding older and deleted items', () => {
  const tasks = [
    // Within last 30 days: 09:00 (3x), 15:00 (2x), 19:00 (2x), 21:00 (2x), 07:30 (1x)
    makeTask({ id: 'a1', title: 't', do_date: '2026-12-01', do_time: '09:00:00' }),
    makeTask({ id: 'a2', title: 't', do_date: '2026-12-03', do_time: '09:00:00' }),
    makeTask({ id: 'a3', title: 't', do_date: '2026-12-05', do_time: '09:00:00' }),
    makeTask({ id: 'b1', title: 't', do_date: '2026-12-02', do_time: '15:00:00' }),
    makeTask({ id: 'b2', title: 't', do_date: '2026-12-08', do_time: '15:00:00' }),
    makeTask({ id: 'c1', title: 't', do_date: '2026-12-04', do_time: '19:00:00' }),
    makeTask({ id: 'c2', title: 't', do_date: '2026-12-07', do_time: '19:00:00' }),
    makeTask({ id: 'd1', title: 't', do_date: '2026-11-20', do_time: '21:00:00' }),
    makeTask({ id: 'd2', title: 't', do_date: '2026-12-06', do_time: '21:00:00' }),
    makeTask({ id: 'e1', title: 't', do_date: '2026-11-25', do_time: '07:30:00' }),
    // Older than 30 days (> 2026-11-09) — must be ignored even with high count
    makeTask({ id: 'old1', title: 't', do_date: '2026-10-15', do_time: '08:00:00', updated_at: '2026-10-15T00:00:00Z' }),
    makeTask({ id: 'old2', title: 't', do_date: '2026-10-16', do_time: '08:00:00', updated_at: '2026-10-16T00:00:00Z' }),
    makeTask({ id: 'old3', title: 't', do_date: '2026-10-17', do_time: '08:00:00', updated_at: '2026-10-17T00:00:00Z' }),
    makeTask({ id: 'old4', title: 't', do_date: '2026-10-18', do_time: '08:00:00', updated_at: '2026-10-18T00:00:00Z' }),
    // Deleted task — ignored
    makeTask({ id: 'del1', title: 't', do_date: TODAY, do_time: '12:00:00', deleted_at: TODAY + 'T01:00:00Z' }),
  ];

  // Next free slot 14:00 is not in top 4 -> appended as 5th slot
  const withFree = frequentTimes({ tasks, today: TODAY, nextFreeMin: 840 });
  assert.deepEqual(
    withFree,
    [
      { min: 540, time: '09:00', source: 'frequent' },
      { min: 900, time: '15:00', source: 'frequent' },
      { min: 1140, time: '19:00', source: 'frequent' },
      { min: 1260, time: '21:00', source: 'frequent' },
      { min: 840, time: '14:00', source: 'free' },
    ],
  );

  // Next free slot already in top 4 -> no duplicate
  const dupFree = frequentTimes({ tasks, today: TODAY, nextFreeMin: 900 });
  assert.deepEqual(dupFree.map(s => s.time), ['09:00', '15:00', '19:00', '21:00']);

  // Empty history -> still offers the next free slot
  const empty = frequentTimes({ tasks: [], today: TODAY, nextFreeMin: 840 });
  assert.deepEqual(empty, [{ min: 840, time: '14:00', source: 'free' }]);
});

test('r1 counts 30 local dates by placement stamp, including future appointments set recently', () => {
  const placed = (id: string, do_time: string, t: number) => makeTask({
    id, title: '일', do_time, groups: { when: { t, s: 1, d: 'local' } },
  });
  const times = frequentTimes({
    today: TODAY, tasks: [
      placed('old', '08:00', new Date(2026, 10, 9, 23, 59).getTime()),
      placed('first', '09:00', new Date(2026, 10, 10).getTime()),
      placed('future', '10:00', new Date(2026, 11, 10).getTime()),
      { ...placed('plan', '15:00', new Date(2026, 11, 9).getTime()), do_date: '2027-01-01' },
    ], timeBlocks: [
      { day: TODAY, start_min: 300, at_ms: new Date(2026, 10, 9).getTime(), deleted_at: null },
      { day: '2027-01-01', start_min: 600, at_ms: new Date(2026, 11, 8).getTime(), deleted_at: null },
    ],
  });
  assert.deepEqual(times.map(slot => slot.time), ['09:00', '10:00', '15:00']);
});

test('r1 hours/minutes layout and direct numeric time parser', () => {
  assert.deepEqual(DIRECT_HOURS.slice(0, 6), [6, 7, 8, 9, 10, 11]);
  assert.deepEqual(DIRECT_HOURS.slice(-6), [0, 1, 2, 3, 4, 5]);
  assert.equal(DIRECT_HOURS.length, 24);
  assert.deepEqual(DIRECT_MINUTES, [0, 15, 30, 45]);

  assert.equal(parseDirectTimeInput('15:00'), 900);
  assert.equal(parseDirectTimeInput('1500'), 900);
  assert.equal(parseDirectTimeInput('9:05'), 545);
  assert.equal(parseDirectTimeInput('00:00'), 0);
  assert.equal(parseDirectTimeInput('23:59'), 1439);
  assert.equal(parseDirectTimeInput('24:00'), null);
  assert.equal(parseDirectTimeInput('15:60'), null);
  assert.equal(parseDirectTimeInput('abc'), null);
  assert.equal(parseDirectTimeInput(''), null);
});

test('r1 live overlap calculation, digit josa (자료 16과), multi-clash wording, and clearing on move', () => {
  const prep = makeTask({ id: 'prep', title: '회의 준비', do_time: '15:00:00' });
  const data = makeTask({ id: 'data', title: '자료 16', do_time: '15:00:00' });
  const shop = makeTask({ id: 'shop', title: '장보기', do_time: '15:15:00' });
  const done = makeTask({ id: 'done', title: '끝난 일', do_time: '15:00:00', status: 'done' });

  const two = timedSpansOnDay({ tasks: [prep, data, done], day: TODAY, today: TODAY });
  const forData = findClashes(two, 900, 30, 'data');
  const forPrep = findClashes(two, 900, 30, 'prep');
  assert.equal(withWho(forData), '회의 준비와');
  assert.equal(clashBusyText(forData), '회의 준비와 겹쳐요');
  assert.equal(clashRowText(forData), '회의 준비와 같은 시간');
  assert.equal(clashToastText(forData), '회의 준비와 같은 시간이에요.');
  // Digit final sound: 16 -> 십육 (batchim -> 과)
  assert.equal(clashRowText(forPrep), '자료 16과 같은 시간');

  // Three overlapping items -> '외 N건과'
  const three = timedSpansOnDay({ tasks: [prep, data, shop], day: TODAY, today: TODAY });
  const multi = findClashes(three, 900, 30, 'data');
  assert.equal(clashRowText(multi), '회의 준비 외 1건과 같은 시간');

  // Moving one away clears both
  const moved = timedSpansOnDay({ tasks: [prep, { ...data, do_time: '17:00:00' }], day: TODAY, today: TODAY });
  assert.equal(clashRowText(findClashes(moved, 900, 30, 'prep')), '');
  assert.equal(clashBusyText(findClashes(moved, 1020, 30, 'data')), '비어 있어요');
});

test('r1 row and toast use repeat duration and refresh on pause or a repeat-only update', () => {
  const tasks = [makeTask({ id: 't', title: '자료 16', do_time: '15:00' })];
  const repeat: TuRepeat = {
    id: 'r', title: '회의', start_date: TODAY, time: '14:00', rule: { freq: 'daily' }, ends: { kind: 'none' },
    memo: null, folder_id: 'f', checklist: [], notify_off: false, own_values: { duration: '1시간 30분' },
    created_at: '', updated_at: '', deleted_at: null, delete_batch: null, origin: null, groups: {}, ext: {},
    stopped_on: null, prev_repeat_id: null, seq: 1,
  };
  let repeats = [repeat];
  const store = { getTasks: () => tasks, getRepeats: () => repeats };
  const clashes = (paused?: Set<string>) => findTaskTimeClashes(store, 't', TODAY, '15:00', null, TODAY, paused);
  assert.equal(clashRowText(clashes()), '회의와 같은 시간');
  assert.deepEqual(clashes(new Set(['f'])), []);
  assert.equal(clashToastText(clashes()), '회의와 같은 시간이에요.');
  repeats = [{ ...repeat, own_values: { duration: '1시간' } }];
  assert.deepEqual(clashes(), []);
});

test('r4 2-week calendar strip, month grid paging, and past-date rule (tappable only for undone tasks)', () => {
  // Wed 2026-12-09 -> week starts Mon 2026-12-07 through Sun 2026-12-20
  const days = twoWeekDays(TODAY);
  assert.equal(days.length, 14);
  assert.equal(days[0], '2026-12-07');
  assert.equal(days[13], '2026-12-20');
  assert.equal(twoWeekRangeLabel(TODAY), '12월 7일 ~ 20일');
  assert.equal(twoWeekRangeLabel('2026-12-30'), '12월 28일 ~ 1월 10일');
  assert.equal(calendarDayAria('2026-12-16'), '12월 16일 (수)');

  const dec = monthGridDays('2026-12-01');
  assert.equal(dec.label, '2026년 12월');
  assert.equal(dec.leadingBlanks, 1); // 2026-12-01 is Tuesday
  assert.equal(dec.days.length, 31);

  const jan = monthGridDays(shiftMonthStart('2026-12-01', 1));
  assert.equal(jan.label, '2027년 1월');
  assert.equal(jan.leadingBlanks, 4); // 2027-01-01 is Friday
  assert.equal(jan.days.length, 31);
  assert.equal(shiftMonthStart('2027-01-01', -1), '2026-12-01');

  // Undone task (allowPast=true): past dates remain tappable; done task (allowPast=false): past dates disabled
  assert.equal(isCalendarDayDisabled('2026-12-07', TODAY, { allowPast: true }), false);
  assert.equal(isCalendarDayDisabled('2026-12-07', TODAY, { allowPast: false }), true);
  assert.equal(isCalendarDayDisabled('2026-12-09', TODAY, { allowPast: false }), false);
  assert.equal(isCalendarDayDisabled('2026-12-20', TODAY, { allowPast: true, maxDay: '2026-12-15' }), true);
});
