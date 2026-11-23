import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from './dates';
import { periodStart } from './workspace';
import { repeatOnDList } from './today-d4';
import { newTaskId } from '../model/ids';
import type { TuRepeatRule } from '../model/stage3';
import { createFromLine, draftFromLine, setOccurrence } from '../repeat/commands';
import { projectRepeats } from '../repeat/projection';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

// Codex int-20261124c P1: a "매주 안에" repeat (period_only weekly) has its occurrence on the week's Monday, and the D4
// today list kept only rows dated today, so it left "이번 주 안에" from Tuesday to Sunday. Same for "매달 안에".
const owner = 'd4-period-synthetic', clock = Date.parse('2026-11-23T03:00:00Z');
const place = { do_unit: 'day' as const, do_date: '2026-11-23', do_time: null, sort_key: 'J', folder_id: null, parent_id: null };
async function fixture(work: (s: TuActiveStore) => Promise<void>) {
  const backend = new TuMemoryBackend([owner], () => clock), storage = new Map<string, string>();
  const s = await createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(owner, req), wait: async () => {} });
  try { await work(s); } finally { s.close(); }
}
async function settle(s: TuActiveStore) { await s.flush(); assert.deepEqual(s.getHeld().map(r => r.reason), []); }
async function repeatWith(s: TuActiveStore, title: string, rule: TuRepeatRule, start: string) {
  const id = newTaskId();
  await createFromLine(s, id, { ...draftFromLine(s, id, title, place, '2026-11-23'), rule, start_date: start });
  await settle(s);
  return s.getRepeats().find(r => r.title === title)!;
}
/** The repeat rows the D4 today list keeps (V4Days: projected from this week's Monday / month's 1st, two weeks ahead). */
function listed(s: TuActiveStore, today: string, title: string) {
  const from = [addDays(today, -3), periodStart('week', today), periodStart('month', today)].sort()[0];
  return projectRepeats(s.getRepeats(), s.getOccurrences(), from, addDays(today, 14), today)
    .filter(r => r.repeat.title === title && repeatOnDList(r.day, today, r.unit)).map(r => r.unit + ' ' + r.day + ' ' + r.status);
}
const week = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'];

for (const done of [false, true]) {
  test('매주 안에 (' + (done ? 'done' : 'open') + '): one row in 이번 주 안에 on each day Monday to Sunday; next week the next one', async () => {
    await fixture(async s => {
      const r = await repeatWith(s, '합성 주 3회 걷기', { freq: 'weekly', period_only: true }, '2026-11-02');
      if (done) { await setOccurrence(s, r, '2026-11-23', { status: 'done' }); await settle(s); }
      for (const today of week) assert.deepEqual(listed(s, today, r.title), ['week 2026-11-23 ' + (done ? 'done' : 'open')], today);
      assert.deepEqual(listed(s, '2026-11-30', r.title), ['week 2026-11-30 open'], 'next Monday: the next week');
      assert.deepEqual(listed(s, '2026-12-06', r.title), ['week 2026-11-30 open'], 'next Sunday');
      assert.deepEqual(listed(s, '2026-11-22', r.title), ['week 2026-11-16 open'], 'the Sunday before: that week');
    });
  });
  test('매달 안에 (' + (done ? 'done' : 'open') + '): one row in 이번 달 안에 on every day of the month; next month the next one', async () => {
    await fixture(async s => {
      const r = await repeatWith(s, '합성 매달 정리', { freq: 'monthly', period_only: true }, '2026-10-01');
      if (done) { await setOccurrence(s, r, '2026-11-01', { status: 'done' }); await settle(s); }
      for (const today of ['2026-11-01', '2026-11-02', '2026-11-15', '2026-11-24', '2026-11-30'])
        assert.deepEqual(listed(s, today, r.title), ['month 2026-11-01 ' + (done ? 'done' : 'open')], today);
      assert.deepEqual(listed(s, '2026-12-01', r.title), ['month 2026-12-01 open'], 'next month');
    });
  });
}

test('a day repeat still shows on its own day only (later ones stay on the calendar)', async () => {
  await fixture(async s => {
    const r = await repeatWith(s, '합성 화목 운동', { freq: 'weekly', weekdays: [2, 4] }, '2026-11-02');
    assert.deepEqual(listed(s, '2026-11-24', r.title), ['day 2026-11-24 open']);
    assert.deepEqual(listed(s, '2026-11-25', r.title), [], 'Wednesday: Thursday is not listed yet');
    assert.deepEqual(listed(s, '2026-11-26', r.title), ['day 2026-11-26 open']);
  });
});
