// S3a (G-02): the store loads the lunar table only for an account with a live lunar repeat, and publishes its repeats again
// once the table is in, so views reading getRepeats draw the lunar days. Synthetic rows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newOpId, newRepeatId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOpenValue } from '../model/wire';
import { occurrencesBetween } from '../repeat/engine';
import { lunarAvailable } from '../repeat/lunar';
import { onLunarLoaded } from '../repeat/lunar-loader';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';

const owner = 'synthetic-lunar-boot';
const now = Date.UTC(2026, 11, 4, 3);
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

test('no lunar repeat: the table is not loaded; the first lunar repeat loads it and the repeats are published again', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  // Registered before the store's own listener, so it sees the repeats as they were just before the store re-published them.
  let atLoad: unknown;
  const offFirst = onLunarLoaded(() => { atLoad = store.getRepeats(); });
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), storage,
    transport: async r => server.handle(owner, r), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  try {
    const put = (rule: unknown, title: string) => ({ kind: 'repeat.put', id: newRepeatId(), opId: newOpId(), at: now,
      row: { title, rule, start_date: '2026-12-04', ends: { kind: 'none' } } }) as unknown as TuOp;
    await store.commitOps([put({ freq: 'yearly', month: 3, month_day: 5 }, '양력 생일')]);
    await store.flush();
    await new Promise(r => setTimeout(r, 50));
    assert.equal(lunarAvailable(), false, 'a solar-only account never loads the lunar table');
    const loaded = new Promise<void>(resolve => { const off = onLunarLoaded(() => { off(); resolve(); }); });
    let published = 0;
    const off = store.subscribe(() => { published++; });
    await store.commitOps([put({ freq: 'yearly', calendar: 'lunar', month: 8, month_day: 15 }, '추석 성묘')]);
    await loaded;
    await new Promise(r => setTimeout(r, 0));
    off();
    assert.equal(lunarAvailable(), true);
    offFirst();
    assert.ok(atLoad && store.getRepeats() !== atLoad, 'repeats published again after the table loaded');
    assert.ok(published >= 2, `subscribers told (${published})`);
    const lunar = store.getRepeats().find(r => r.title === '추석 성묘')!;
    assert.deepEqual(occurrencesBetween(lunar, '2026-12-04', '2028-12-31'), ['2027-09-15', '2028-10-03']);
  } finally { store.close(); }
});
