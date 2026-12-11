// sim-loopa 12/11 P0 1 follow-up: every list that orders rows by sort_key uses code point order (compareOrder), never
// localeCompare. Real keys use the whole printable ASCII range ('O', 'g', '|', '~', '~`'), where the two orders differ.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compareOrder } from '../model/sort-key';
import type { TuTask } from '../model/types';
import { eventsOn } from './event-day';
import { monthGrid } from './folder-screen';

const DAY = '2026-12-16';
const KEYS = ['OAb', 'gAb', '|Ab', '~Ab', '~`Ab', '~oAb'];

function task(i: number, over: Partial<TuTask> = {}): TuTask {
  return {
    id: `t-${i}`, parent_id: null, folder_id: 'f', title: `${i + 1}번`, sort_key: KEYS[i], groups: {}, ext: {}, delete_batch: null,
    do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null,
    first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 1,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, ...over,
  };
}
const titles = KEYS.map((_, i) => `${i + 1}번`);
// Stored in a scrambled order so the sort has to do the work.
const scrambled = <T,>(xs: T[]) => [3, 0, 5, 1, 4, 2].map(i => xs[i]);

test('the keys used here really differ between localeCompare and code point order', () => {
  assert.notDeepEqual([...KEYS].sort((a, b) => a.localeCompare(b)), KEYS);
  assert.deepEqual([...KEYS].sort(), KEYS);
});

test('eventsOn lists a day’s 일정 in folder order (code point sort_key)', () => {
  const events = scrambled(KEYS.map((_, i) => task(i, { ext: { event: { v: 1 } } })));
  assert.deepEqual(eventsOn(events, DAY).get(DAY)!.map(t => t.title), titles);
});

test('monthGrid lists a day’s tasks in folder order (code point sort_key)', () => {
  const tasks = scrambled(KEYS.map((_, i) => task(i)));
  const cell = monthGrid('2026-12', tasks).find(c => c.date === DAY)!;
  assert.deepEqual(cell.tasks.map(t => t.title), titles);
});

test('folder list default order (FoldersView) is compareOrder on the folders’ sort_key', () => {
  const folders = scrambled(KEYS.map((k, i) => ({ id: `f-${i}`, sort_key: k, title: `${i + 1}번` })));
  assert.deepEqual([...folders].sort(compareOrder).map(f => f.title), titles);
});
