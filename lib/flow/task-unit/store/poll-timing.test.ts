import test from 'node:test';
import assert from 'node:assert/strict';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, TU_ACTIVE_POLL_MS, TU_IDLE_AFTER_MS, TU_IDLE_POLL_MS } from './create-store';
import { memoryDatabase } from './idb';

// When does a visible page pull another device's change (QA P3, 11/22: about 18 s with a 20 s poll)?
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };

async function harness(t: import('node:test').TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { add: g.addEventListener, remove: g.removeEventListener, document: g.document };
  const win = new EventTarget(), doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as 'visible' | 'hidden' });
  g.addEventListener = win.addEventListener.bind(win); g.removeEventListener = win.removeEventListener.bind(win); g.document = doc;
  let clock = 1_800_000_000_000;
  const start = clock, owner = 'poll-' + Math.random().toString(36).slice(2), backend = new TuMemoryBackend([owner]);
  const pulls: number[] = [];
  const store = await createTuStore({ owner, database: memoryDatabase({ durable: true }), tabs: {}, now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, schemaVersion: 1, settings: {} },
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, wait: async () => {},
    transport: async req => { if (req.kind === 'pull') pulls.push((clock - start) / 1000); return backend.handle(owner, req); } });
  t.after(() => { store.close(); g.addEventListener = saved.add; g.removeEventListener = saved.remove; g.document = saved.document; });
  const at = () => (clock - start) / 1000;
  const step = async (ms: number) => { clock += ms; t.mock.timers.tick(ms); await settle(); };
  const run = async (ms: number) => { for (let left = ms; left > 0; left -= 1000) await step(Math.min(1000, left)); };
  const send = async (target: EventTarget, type: string) => { target.dispatchEvent(new Event(type)); await settle(); };
  await step(0);
  return { store, pulls, at, run, send, win, doc };
}
const after = (pulls: number[], from: number) => pulls.filter(p => p > from);

test('visible and in use: another device\'s change is pulled within 8 s', async t => {
  const h = await harness(t);
  assert.deepEqual(h.pulls, [0], 'one pull when the store opens');
  await h.run(7000);
  assert.deepEqual(h.pulls, [0]);
  await h.run(1000);
  assert.deepEqual(h.pulls, [0, 8], 'a change made at 0.5 s arrives at 8 s (was 20 s)');
  await h.run(4 * TU_ACTIVE_POLL_MS);
  assert.deepEqual(h.pulls, [0, 8, 16, 24, 32, 40]);
});

test('after 10 minutes without an edit a visible page keeps pulling about once a minute (it used to stop)', async t => {
  const h = await harness(t);
  await h.run(TU_IDLE_AFTER_MS + 5 * TU_IDLE_POLL_MS);
  const idle = after(h.pulls, TU_IDLE_AFTER_MS / 1000);
  assert.ok(idle.length >= 4, 'still pulling: ' + idle.join(', '));
  for (let i = 1; i < idle.length; i++) {
    const gap = idle[i] - idle[i - 1];
    assert.ok(gap >= TU_IDLE_POLL_MS / 1000 && gap <= (TU_IDLE_POLL_MS + TU_ACTIVE_POLL_MS) / 1000, 'gap ' + gap);
  }
  // Touching the screen makes it active again: the next 8 s tick pulls, then every 8 s.
  const touched = h.at();
  await h.send(h.win, 'pointerdown');
  await h.run(2 * TU_ACTIVE_POLL_MS);
  assert.equal(after(h.pulls, touched).length, 2, 'pulls after a tap: ' + after(h.pulls, touched).join(', '));
});

test('hidden pages never poll; coming back pulls at once', async t => {
  const h = await harness(t);
  h.doc.visibilityState = 'hidden';
  await h.send(h.doc, 'visibilitychange');
  const hidden = h.at(), before = h.pulls.length;
  await h.run(3 * TU_IDLE_POLL_MS);
  assert.equal(h.pulls.length, before, 'no pulls while hidden');
  h.doc.visibilityState = 'visible';
  await h.send(h.doc, 'visibilitychange');
  assert.deepEqual(after(h.pulls, hidden), [hidden + 180], 'pulled on return, without waiting for a tick');
});

test('focus and pageshow pull at once and make an idle page active again; close removes the listeners', async t => {
  const h = await harness(t);
  await h.run(TU_IDLE_AFTER_MS + 30_000);
  let mark = h.at();
  await h.send(h.win, 'focus');
  assert.deepEqual(after(h.pulls, mark - 0.5), [mark], 'focus pulls now');
  await h.run(TU_ACTIVE_POLL_MS);
  assert.equal(after(h.pulls, mark).length, 1, 'and the 8 s cadence is back');
  // visibilitychange and focus usually arrive together: one pull, not two.
  await h.run(3000); mark = h.at();
  await h.send(h.doc, 'visibilitychange'); await h.send(h.win, 'focus');
  assert.deepEqual(after(h.pulls, mark - 0.5), [mark]);
  await h.run(2000); mark = h.at();
  await h.send(h.win, 'pageshow');
  assert.deepEqual(after(h.pulls, mark - 0.5), [mark], 'pageshow (back from the page cache) pulls now');
  h.store.close();
  const count = h.pulls.length;
  await h.send(h.win, 'focus'); await h.send(h.win, 'pageshow'); await h.run(2 * TU_ACTIVE_POLL_MS);
  assert.equal(h.pulls.length, count, 'nothing after close');
});
