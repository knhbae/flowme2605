import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../compute/dates';
import { repeatOnDList } from '../compute/today-d4';
import { periodStart } from '../compute/workspace';
import { movedSeries } from '../flow/plan-ops';
import { newTaskId } from '../model/ids';
import type { TuRepeatRule } from '../model/stage3';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { createFromLine, draftFromLine, splitSeries, getDraft } from './commands';
import { periodOnlyStart, periodStartLabel } from './engine';
import { projectRepeats } from './projection';

// A "매주 안에" repeat made on a Wednesday used to start that Wednesday; its round is the week's Monday, so the first one
// was next Monday and the repeat was missing from this week. New period series now start with the week or month.
const owner = 'period-start-synthetic', clock = Date.parse('2026-11-23T03:00:00Z');
async function fixture(work: (s: TuActiveStore) => Promise<void>) {
  const backend = new TuMemoryBackend([owner], () => clock), storage = new Map<string, string>();
  const s = await createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(owner, req), wait: async () => {} });
  try { await work(s); } finally { s.close(); }
}
async function settle(s: TuActiveStore) { await s.flush(); assert.deepEqual(s.getHeld().map(r => r.reason), []); }
/** As the rule editor saves it: a line written on `today` turned into a repeat, the start the person picked. */
async function make(s: TuActiveStore, title: string, rule: TuRepeatRule, today: string, start = today) {
  const id = newTaskId();
  await s.putTask(id, { title, do_unit: 'day', do_date: today, do_time: null, sort_key: 'J', folder_id: null, parent_id: null });
  const place = { do_unit: 'day' as const, do_date: today, do_time: null, sort_key: 'J', folder_id: null, parent_id: null };
  await createFromLine(s, id, { ...draftFromLine(s, id, title, place, today), rule, start_date: start });
  await settle(s);
  return s.getRepeats().find(r => r.title === title && !r.deleted_at)!;
}
/** The rows the D4 today list keeps for the repeat (projected the way V4Days does). */
function listed(s: TuActiveStore, today: string, title: string) {
  const from = [addDays(today, -3), periodStart('week', today), periodStart('month', today)].sort()[0];
  return projectRepeats(s.getRepeats(), s.getOccurrences(), from, addDays(today, 14), today)
    .filter(r => r.repeat.title === title && repeatOnDList(r.day, today, r.unit)).map(r => r.unit + ' ' + r.day + ' ' + r.status);
}
const WEEK = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'];
const weekly: TuRepeatRule = { freq: 'weekly', period_only: true }, monthly: TuRepeatRule = { freq: 'monthly', period_only: true };

for (const today of WEEK) test('매주 안에 made on ' + today + ': it starts Monday 11/23 and shows once in 이번 주 안에 that day', async () => {
  await fixture(async s => {
    const r = await make(s, '합성 주 3회 걷기', weekly, today);
    assert.equal(r.start_date, '2026-11-23');
    assert.deepEqual(listed(s, today, r.title), ['week 2026-11-23 open']);
    assert.deepEqual(listed(s, '2026-11-30', r.title), ['week 2026-11-30 open'], 'next week: the next round');
    assert.equal(s.getTasks().filter(t => !t.deleted_at).length, 0, 'the line became the repeat');
  });
});

for (const today of ['2026-11-01', '2026-11-02', '2026-11-15', '2026-11-24', '2026-11-30']) test('매달 안에 made on ' + today + ': it starts 11/1 and shows once in 이번 달 안에', async () => {
  await fixture(async s => {
    const r = await make(s, '합성 매달 정리', monthly, today);
    assert.equal(r.start_date, '2026-11-01');
    assert.deepEqual(listed(s, today, r.title), ['month 2026-11-01 open']);
    assert.deepEqual(listed(s, '2026-12-01', r.title), ['month 2026-12-01 open']);
  });
});

test('a later start picked in the editor starts with that week or month (not this one)', async () => {
  await fixture(async s => {
    const w = await make(s, '합성 다음 주부터', weekly, '2026-11-24', '2026-12-02');
    assert.equal(w.start_date, '2026-11-30');
    assert.deepEqual(listed(s, '2026-11-24', w.title), [], 'not this week');
    assert.deepEqual(listed(s, '2026-12-02', w.title), ['week 2026-11-30 open']);
    const m = await make(s, '합성 다음 달부터', monthly, '2026-11-24', '2026-12-15');
    assert.equal(m.start_date, '2026-12-01');
    assert.deepEqual(listed(s, '2026-11-24', m.title), []);
    assert.deepEqual(listed(s, '2026-12-15', m.title), ['month 2026-12-01 open']);
  });
});

test('other rules keep the picked day; a 횟수 end counts this week as the first round', async () => {
  await fixture(async s => {
    assert.equal((await make(s, '합성 화목', { freq: 'weekly', weekdays: [2, 4] }, '2026-11-25')).start_date, '2026-11-25');
    assert.equal((await make(s, '합성 매일', { freq: 'daily' }, '2026-11-25')).start_date, '2026-11-25');
    assert.equal((await make(s, '합성 매달 15일', { freq: 'monthly', month_day: 15 }, '2026-11-25')).start_date, '2026-11-25');
    const id = newTaskId();
    const place = { do_unit: 'day' as const, do_date: '2026-11-25', do_time: null, sort_key: 'J', folder_id: null, parent_id: null };
    await createFromLine(s, id, { ...draftFromLine(s, id, '합성 두 번만', place, '2026-11-25'), rule: weekly, start_date: '2026-11-25', ends: { kind: 'count', count: 2 } });
    await settle(s);
    const r = s.getRepeats().find(x => x.title === '합성 두 번만')!;
    assert.deepEqual(projectRepeats(s.getRepeats(), s.getOccurrences(), '2026-11-23', '2026-12-31', '2026-11-25').filter(x => x.repeat.id === r.id).map(x => x.day),
      ['2026-11-23', '2026-11-30']);
  });
});

// 12/4 총괄 (Codex repeat-s1 r1 P2): an existing series changed to 매주 안에 from a mid-week day takes effect from the next
// week's Monday with one repeat.split; this week keeps the old rule, and the sheet says so.
test('an existing series changed to 매주 안에 mid-week takes effect from the next Monday', async () => {
  await fixture(async s => {
    const r = await make(s, '합성 기존', { freq: 'weekly', weekdays: [3] }, '2026-11-25');
    await splitSeries(s, r, '2026-12-02', { ...getDraft(r), rule: weekly, start_date: '2026-12-02' });
    await settle(s);
    assert.ok(s.getRepeats().some(x => !x.deleted_at && x.title === '합성 기존' && x.start_date === '2026-12-07'), 'next Monday');
  });
});

test('the same rule as plan-ops movedSeries, and the editor line under 시작하는 날', () => {
  for (const rule of [weekly, monthly, { freq: 'weekly', weekdays: [1, 3] } as TuRepeatRule, { freq: 'daily' } as TuRepeatRule])
    for (const day of [...WEEK, '2026-11-01', '2026-11-30', '2026-12-31', '2027-01-01'])
      assert.equal(periodOnlyStart(rule, day), movedSeries(rule, day, null, day, null).start, JSON.stringify(rule) + ' ' + day);
  assert.equal(periodStartLabel(weekly, '2026-11-25'), '11/23(월) 주부터');
  assert.equal(periodStartLabel(weekly, '2026-11-23'), '11/23(월) 주부터');
  assert.equal(periodStartLabel(weekly, '2027-01-01'), '12/28(월) 주부터');
  assert.equal(periodStartLabel(monthly, '2026-11-24', '2026-11-24'), '11월부터');
  assert.equal(periodStartLabel(monthly, '2027-01-15', '2026-11-24'), '2027년 1월부터');
  assert.equal(periodStartLabel({ freq: 'weekly', weekdays: [2] }, '2026-11-25'), null);
  assert.equal(periodStartLabel(weekly, ''), null);
});
