// 시각 알림 r3 규칙 5 (Codex r2 P1-6) and 규칙 3 (P0-2): the Edge dispatch loop against a simulated ledger on a virtual clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DISPATCH_BATCH, DISPATCH_BUDGET_MS, dispatchLoop, type DispatchPort } from '../../../../supabase/functions/_shared/morning/webpush';

/** A virtual clock: sleep() waits for it; run() moves it to the next wake-up whenever every loop is waiting. */
function clock() {
  let now = 0;
  const timers: { at: number; wake: () => void }[] = [];
  const sleep = (ms: number) => new Promise<void>(wake => { timers.push({ at: now + ms, wake }); });
  async function run<T>(work: Promise<T>): Promise<T> {
    let done = false;
    const out = work.finally(() => { done = true; });
    while (!done) {
      for (let i = 0; i < 5 && !done; i++) await new Promise(r => setImmediate(r));
      if (done) break;
      assert.ok(timers.length, 'every loop is waiting on the clock');
      timers.sort((a, b) => a.at - b.at);
      const next = timers.shift()!;
      now = next.at; next.wake();
    }
    return out;
  }
  return { now: () => now, sleep, run };
}

/** The ledger as tu_alarm_take_v1 sees it: skip locked (a row goes to one call), claims, expiry. */
function ledger(count: number, expiresAt: number, c: ReturnType<typeof clock>, sendMs: number) {
  const queue = Array.from({ length: count }, (_, i) => 'row-' + i);
  const claims = new Map<string, string[]>(), sentAt: number[] = [];
  let expired = 0;
  const port = (losing = new Set<number>()): DispatchPort => {
    let takes = 0;
    return {
      newClaim: () => 'claim-' + Math.random().toString(36).slice(2),
      now: c.now,
      async take(claim) {
        await c.sleep(50);
        const again = claims.get(claim);
        const rows = again ?? queue.splice(0, DISPATCH_BATCH);
        claims.set(claim, rows);
        return losing.has(takes++) ? null : rows.map(token => ({ token }));
      },
      async sendOne() {
        await c.sleep(50); // prepare
        if (c.now() >= expiresAt) { expired++; return 'stale'; }
        await c.sleep(sendMs);
        sentAt.push(c.now());
        await c.sleep(50); // finish
        return 'accepted';
      },
    };
  };
  return { port, sentAt, left: () => queue.length, expired: () => expired };
}
const callsFor = (ready: number) => Math.min(8, Math.floor((Math.min(ready, 320) + 31) / 32)); // tu_alarm_tick_v1

test('r3 규칙 5: 120 due at once at 7.6 s a send all go out before they expire (4 calls, about 16 s)', async () => {
  const c = clock(), l = ledger(120, 60_000, c, 7_600);
  const calls = callsFor(120);
  assert.equal(calls, 4);
  const results = await c.run(Promise.all(Array.from({ length: calls }, () => dispatchLoop(l.port(), DISPATCH_BUDGET_MS))));
  assert.equal(l.sentAt.length, 120);
  assert.equal(l.expired(), 0);
  assert.ok(Math.max(...l.sentAt) < 20_000, 'all sent within about 16 s: ' + Math.max(...l.sentAt));
  assert.ok(c.now() < 30_000, 'each call ends before pg_net gives up (30 s)');
  assert.equal(results.reduce((n, r) => n + (r.accepted ?? 0), 0), 120);
});

test('r3 규칙 5: the number stated in the report — 256 a minute at 7.6 s a send (8 calls × 2 rounds × 16)', async () => {
  const c = clock(), l = ledger(300, 120_000, c, 7_600);
  const calls = callsFor(300);
  assert.equal(calls, 8);
  await c.run(Promise.all(Array.from({ length: calls }, () => dispatchLoop(l.port(), DISPATCH_BUDGET_MS))));
  assert.equal(l.sentAt.length, 256);
  assert.equal(l.left(), 44, 'the rest waits for the next minute\'s tick');
  // A fast push service: the same 12 s budget sends far more per call.
  const f = clock(), fast = ledger(300, 120_000, f, 300);
  await f.run(dispatchLoop(fast.port(), DISPATCH_BUDGET_MS));
  assert.equal(fast.sentAt.length, 300);
});

test('r3 규칙 3: a take whose reply was lost is asked again with the same claim and gets its rows back at once', async () => {
  const c = clock(), l = ledger(20, 60_000, c, 1_000);
  await c.run(dispatchLoop(l.port(new Set([0])), DISPATCH_BUDGET_MS));
  assert.equal(l.sentAt.length, 20, 'the 16 leased under the lost reply were sent, not left for 20 s');
  assert.ok(l.sentAt[0] < 2_000);
  // Lost twice in a row: the call ends without sending; the rows stay leased until their lease ends (then any call takes them).
  const d = clock(), m = ledger(5, 60_000, d, 1_000);
  await d.run(dispatchLoop(m.port(new Set([0, 1])), DISPATCH_BUDGET_MS));
  assert.equal(m.sentAt.length, 0);
});

test('r3: the Edge daily path enqueues then sends through the ledger; no path deletes by owner+endpoint (규칙 6)', () => {
  const src = readFileSync(join(process.cwd(), 'supabase/functions/morning-push/index.ts'), 'utf8');
  assert.ok(src.includes("post('flowme_tu_alarm_legacy_enqueue_v1', { today: day }, service, service)"));
  assert.ok(src.includes('await dispatch(keys, DAILY_BUDGET_MS)'));
  assert.ok(!src.includes('legacy_claim') && !src.includes('flowme_tu_push_drop_v1'), 'no claim-first, no owner+endpoint drop');
  assert.ok(src.includes("if (!prepared || !prepared.sub) return finish('unsent')"), 'no answer from prepare puts the row back');
  assert.ok(src.includes("rpc('flowme_tu_alarm_take_v1', { batch_size: DISPATCH_BATCH, claim }"));
  // The tsc baseline counts the Edge file's Deno globals and .ts imports: still three each.
  assert.equal(src.match(/\bDeno\./g)?.length, 3);
  assert.equal(src.match(/from '[^']+\.ts';/g)?.length, 3);
});
