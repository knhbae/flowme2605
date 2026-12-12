import test from 'node:test';
import assert from 'node:assert/strict';
import { newOpId, newTaskId } from '../model/ids';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { nestedPlace, subLineDateOps, subLineNotice, subTimeDay } from './line-kind';

const owner = 'sub-time-midnight-synthetic';
const yesterday = '2026-12-08';
const today = '2026-12-09';
// 2026-12-09 00:02 KST (right after midnight)
const clock = Date.parse('2026-12-08T15:02:00.000Z');

async function fixture(work: (s: TuActiveStore) => Promise<void>) {
  const backend = new TuMemoryBackend([owner], () => clock);
  const storage = new Map<string, string>();
  const s = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async req => backend.handle(owner, req),
    wait: async () => {},
  });
  try {
    await work(s);
  } finally {
    s.close();
  }
}

async function setupOwnTimedChild(s: TuActiveStore, parentDate: string, childDate: string, childTime: string) {
  const parentId = newTaskId();
  await s.putTask(parentId, {
    title: '상위 할 일',
    do_unit: 'day',
    do_date: parentDate,
    do_time: null,
    due_date: null,
    folder_id: null,
    parent_id: null,
    sort_key: 'J',
  });
  await s.flush();
  const childId = newTaskId();
  await s.putTask(childId, { ...nestedPlace(s, parentId)!, title: '하위 할 일' });
  await s.flush();
  const child = s.getTask(childId)!;
  await s.commitOps([{
    kind: 'task.move',
    id: childId,
    opId: newOpId(),
    at: clock,
    base: child.seq,
    today,
    to: { do_unit: 'day', do_date: childDate, do_time: childTime },
    sort_key: child.sort_key,
  }]);
  await s.flush();
  assert.equal(s.getHeld().length, 0);
  return { parentId, childId };
}

test('midnight sub-time clear: clearing a child time right after midnight keeps its own date when parent is on today', async () => {
  await fixture(async s => {
    const { parentId, childId } = await setupOwnTimedChild(s, today, yesterday, '23:30');
    const row = s.getTask(childId)!;
    assert.deepEqual([row.do_unit, row.do_date, row.do_time], ['day', yesterday, '23:30:00']);

    // Mirrors LineV21.tsx pickTime(null) right after midnight (today = 2026-12-09).
    const day = subTimeDay(s, row, parentId, today, null);
    assert.equal(day, yesterday, 'clearing time keeps the child own day instead of clamping to today');

    const when = { do_unit: 'day' as const, do_date: day, do_time: null };
    const ops = subLineDateOps(s, row, when, today);
    assert.equal(ops.length, 1);
    await s.commitOps(ops);
    await s.flush();
    assert.equal(s.getHeld().length, 0);

    const after = s.getTask(childId)!;
    assert.deepEqual([after.do_unit, after.do_date, after.do_time], ['day', yesterday, null], 'only time is cleared; date stays');
    assert.equal(subLineNotice(row.title, row, when, today), '시간을 뺐어요 · 12월 8일 목록에 있어요');
  });
});

test('midnight sub-time clear: clearing a child time right after midnight keeps yesterday even when parent is also on yesterday', async () => {
  await fixture(async s => {
    const { parentId, childId } = await setupOwnTimedChild(s, yesterday, yesterday, '23:30');
    const row = s.getTask(childId)!;
    const day = subTimeDay(s, row, parentId, today, null);
    assert.equal(day, yesterday);

    const ops = subLineDateOps(s, row, { do_unit: 'day', do_date: day, do_time: null }, today);
    await s.commitOps(ops);
    await s.flush();

    const after = s.getTask(childId)!;
    assert.deepEqual([after.do_unit, after.do_date, after.do_time], ['day', yesterday, null]);
  });
});

test('setting a new time on a past-day child still clamps to today', async () => {
  await fixture(async s => {
    const { parentId, childId } = await setupOwnTimedChild(s, yesterday, yesterday, '23:30');
    const row = s.getTask(childId)!;
    assert.equal(subTimeDay(s, row, parentId, today), today);
    assert.equal(subTimeDay(s, row, parentId, today, '09:00'), today);
  });
});
