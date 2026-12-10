// Codex int-v14 r2 FIX 3 (12/3): the 이어진 날짜 rule chunk cannot be fetched (a device offline before it loaded). One rule:
// only a command on a link's rows waits for the rule; if it cannot be loaded that command alone is refused, nothing changed,
// with '잠시 뒤 다시 해 주세요', and the next try loads it again. A command away from the links goes on at once.
// Synthetic rows only. Its own file: the rule's load state lives in the module (store/link-rule). The chunk failure is a
// resolve hook on store/link-rule's import of store/link-kit (the chunk holding compute/linked-dates) (no test seam in the shipped code, G-02).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOpenValue } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { LINK_RULE_RETRY_TEXT, linkRuleNow } from './link-rule';
import { setBaseFollowForTest } from '../model/event-read';
// 따라가기 is off in the app (BASE_FOLLOW, next20); these tests check it working, so they run with it on.
setBaseFollowForTest(true);

const owner = 'synthetic-link-rule-offline';
const now = Date.UTC(2026, 11, 3, 3);
const TODAY = '2026-12-03';
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

test('FIX 3: the rule cannot load: a title away from the links saves at once; a move of a base is refused whole and works on the next try', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const said: string[] = [];
  let fetches = 0, reachable = false;
  const hook = registerHooks({ resolve(specifier, context, next) {
    if (specifier === './link-kit' && (context.parentURL ?? '').endsWith('/store/link-rule.ts')) {
      fetches++;
      if (!reachable) throw new Error('ChunkLoadError (synthetic)');
    }
    return next(specifier, context);
  } });
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), storage, notify: s => { said.push(s.text); },
    transport: async r => server.handle(owner, r), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  try {
    const [base, follower, apart] = [newTaskId(), newTaskId(), newTaskId()];
    for (const [i, id] of [base, follower, apart].entries())
      await store.putTask(id, { do_unit: 'day', do_date: '2026-12-10', do_time: null, folder_id: null, parent_id: null, sort_key: 'K' + i, title: 'QA ' + i } as never);
    await store.commitOps([{ kind: 'task.set', group: 'extra', id: follower, base: store.getTask(follower)!.seq, opId: newOpId(), at: now,
      value: { own_values: { base: { id: base, gap: { months: 0, days: 1 } } } } } as unknown as TuOp]);
    await store.flush();
    assert.equal(linkRuleNow(), null, 'the chunk could not be fetched');
    const unsent = () => store.getStatus().count;
    const before = unsent();

    // A title on a row no link touches: saved on this device at once, one command waiting to be sent.
    await store.commitOps([{ kind: 'task.set', group: 'title', id: apart, base: store.getTask(apart)!.seq, opId: newOpId(), at: now,
      value: { title: 'QA 2 바뀜' } } as unknown as TuOp]);
    assert.equal(store.getTask(apart)!.title, 'QA 2 바뀜');
    assert.equal(unsent(), before + 1);
    assert.deepEqual(said, []);

    // A move of the base: it waits for the rule, which cannot be loaded: refused whole, nothing changed, said once.
    const move = () => ({ kind: 'task.move', id: base, opId: newOpId(), at: now, base: store.getTask(base)!.seq, today: TODAY,
      to: { do_unit: 'day', do_date: '2026-12-14', do_time: null }, sort_key: store.getTask(base)!.sort_key }) as TuOp;
    const tries = fetches;
    await assert.rejects(store.commitOps([move()]), (e: unknown) => e instanceof RangeError && e.message === 'link-rule-unavailable');
    assert.ok(fetches > tries, 'it tried to load the rule');
    assert.deepEqual(said, [LINK_RULE_RETRY_TEXT]);
    assert.deepEqual([store.getTask(base)!.do_date, store.getTask(follower)!.do_date], ['2026-12-10', '2026-12-10'], 'nothing moved');
    assert.equal(unsent(), before + 1, 'nothing queued');
    // A row the link counts from is a link's row too: a title on the follower waits as well (and is refused the same way).
    await assert.rejects(store.commitOps([{ kind: 'task.set', group: 'title', id: follower, base: store.getTask(follower)!.seq, opId: newOpId(), at: now,
      value: { title: 'QA 1 바뀜' } } as unknown as TuOp]), /link-rule-unavailable/);

    // Reachable again: the next try loads the rule and the follower moves in the same command.
    reachable = true;
    await store.commitOps([move()]);
    assert.ok(linkRuleNow());
    assert.deepEqual([store.getTask(base)!.do_date, store.getTask(follower)!.do_date], ['2026-12-14', '2026-12-15']);
    await store.flush();
    const rows = server.inspectMigration(owner).rows.tasks;
    assert.deepEqual([base, follower, apart].map(id => rows.find(t => t.id === id)!.do_date), ['2026-12-14', '2026-12-15', '2026-12-10']);
    assert.equal(rows.find(t => t.id === apart)!.title, 'QA 2 바뀜');
  } finally { store.close(); hook.deregister(); }
});
