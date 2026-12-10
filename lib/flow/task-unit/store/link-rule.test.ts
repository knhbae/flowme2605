// Codex int-v14 r1 FIX 6 (12/3, G-02): the 이어진 날짜 rule (compute/linked-dates) is not in the first load. Rows without a
// date link never load it (the switch off reads as ad7c2f0a); the first command after a link shows waits for it and still
// moves the followers in the same command. Synthetic rows only; this file must not import compute/linked-dates itself.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOpenValue } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { linkRuleNow } from './link-rule';
import { setBaseFollowForTest } from '../model/event-read';
// 따라가기 is off in the app (BASE_FOLLOW, next20); these tests check it working, so they run with it on.
setBaseFollowForTest(true);

const owner = 'synthetic-link-rule';
const now = Date.UTC(2026, 11, 3, 3);
const TODAY = '2026-12-03';
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

test('FIX 6: rows without a date link never load the rule; the first linked command waits for it and moves the followers', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), storage,
    transport: async r => server.handle(owner, r), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  try {
    const [base, follower] = [newTaskId(), newTaskId()];
    for (const [i, id] of [base, follower].entries())
      await store.putTask(id, { do_unit: 'day', do_date: '2026-12-24', do_time: null, folder_id: null, parent_id: null, sort_key: 'K' + i, title: 't' + i } as never);
    const move = (id: string, date: string) => ({ kind: 'task.move', id, opId: newOpId(), at: now, base: store.getTask(id)!.seq, today: TODAY,
      to: { do_unit: 'day', do_date: date, do_time: null }, sort_key: store.getTask(id)!.sort_key }) as TuOp;
    await store.commitOps([move(follower, '2026-12-25')]);
    await store.flush();
    assert.equal(linkRuleNow(), null, 'no link anywhere: the v1.4 rule is not loaded');
    // 이어진 날짜: follower = base + 1 day.
    await store.commitOps([{ kind: 'task.set', group: 'extra', id: follower, base: store.getTask(follower)!.seq, opId: newOpId(), at: now,
      value: { own_values: { base: { id: base, gap: { months: 0, days: 1 } } } } } as unknown as TuOp]);
    await store.commitOps([move(base, '2026-12-30')]);
    assert.ok(linkRuleNow(), 'loaded once a link showed');
    assert.equal(store.getTask(follower)!.do_date, '2026-12-31', 'the follower moved in the same command');
    await store.flush();
    assert.equal(server.inspectMigration(owner).rows.tasks.find(t => t.id === follower)!.do_date, '2026-12-31');
  } finally { store.close(); }
});
