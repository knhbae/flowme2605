// 시각 알림 r3 규칙 5 (Codex r2 P1-6) and 규칙 3 (P0-2): the Edge dispatch loop against a simulated ledger on a virtual clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DAILY_LIMIT_MS, dailyLoop, DISPATCH_BATCH, DISPATCH_BUDGET_MS, dispatchLoop, ledgerSend, PushNotSent, type DispatchPort, type LedgerOutcome,
  type PushRequest } from '../../../../supabase/functions/_shared/morning/webpush';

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

test('r4 원칙 2: the Edge daily path loops through the ledger; no 11/23 claim fallback, no owner+endpoint delete', () => {
  const src = readFileSync(join(process.cwd(), 'supabase/functions/morning-push/index.ts'), 'utf8');
  assert.ok(src.includes("post('flowme_tu_alarm_legacy_enqueue_v1', { today: day }, service, service)"));
  assert.ok(src.includes("Date.parse(day + 'T08:05:00+09:00')") && src.includes('return json(result, result.ok ? 200 : 503);'));
  assert.ok(src.includes("if (enabled.status === 404) return json({ ok: false, reason: 'not-installed' }, 503);"));
  assert.ok(!src.includes('flowme_tu_morning_claim_v1') && !src.includes('legacy_claim') && !src.includes('flowme_tu_push_drop_v1'),
    'no 11/23 claim (it does not read the account settings), no owner+endpoint drop');
  assert.ok(src.includes("rpc('flowme_tu_alarm_sending_v1', { token: t }, service, service)"));
  assert.ok(src.includes("rpc('flowme_tu_alarm_take_v1', { batch_size: DISPATCH_BATCH, claim }"));
  // The tsc baseline counts the Edge file's Deno globals and .ts imports: still three each.
  assert.equal(src.match(/\bDeno\./g)?.length, 3);
  assert.equal(src.match(/from '[^']+\.ts';/g)?.length, 3);
});

// ---- r4 원칙 2: a model of the 03 ledger (take · prepare · sending · finish · sweep · legacy enqueue, as the SQL reads)
// driving the Edge's own ledgerSend / dispatchLoop / dailyLoop on the virtual clock. One 08:00 morning row per device.
type LRow = { device: string; state: string; token: string | null; claim: string | null; leaseUntil: number; attempts: number; nextTry: number; expiresAt: number };
type Faults = { loseTake?: number; vapid?: boolean; badKeys?: string; loseSending?: number; status?: number[];
  enqueueFails?: number };
function morning(devices: string[], c: ReturnType<typeof clock>, faults: Faults = {}) {
  const fire = 0, expires = 5 * 60_000, rows: LRow[] = [], lastSent = new Map<string, number>(), posted: string[] = [];
  let tokens = 0, takes = 0, sendings = 0, enqueues = 0;
  const statuses = [...(faults.status ?? [])];
  const now = c.now;
  const sweep = () => { for (const r of rows) if (['queued', 'leased', 'posting'].includes(r.state) && r.expiresAt <= now()) r.state = r.state === 'posting' ? 'unknown' : 'stale'; };
  const left = () => {
    const open = rows.filter(r => ['queued', 'leased', 'posting'].includes(r.state) && r.expiresAt > now());
    const next = Math.min(...open.map(r => r.state === 'queued' ? r.nextTry : r.state === 'leased' ? r.leaseUntil : r.expiresAt));
    return { added: 0, left: open.length, waitMs: open.length ? Math.max(0, next - now()) : 0 };
  };
  const ledger = {
    async enqueue() {
      await c.sleep(30);
      if (enqueues++ < (faults.enqueueFails ?? 0)) throw new Error('enqueue lost');
      if (now() >= expires) return left();
      sweep();
      for (const device of devices) {
        const r = rows.find(x => x.device === device);
        if ((lastSent.get(device) ?? -1) >= 0) continue;
        if (!r) rows.push({ device, state: 'queued', token: null, claim: null, leaseUntil: 0, attempts: 0, nextTry: fire, expiresAt: expires });
        else if (r.state === 'stale' && r.attempts === 0) Object.assign(r, { state: 'queued', token: null, claim: null, nextTry: fire });
      }
      return left();
    },
    async take(claim: string) {
      await c.sleep(20);
      const mine = rows.filter(r => r.claim === claim && r.state === 'leased' && r.leaseUntil > now());
      const out = mine.length ? mine : rows.filter(r => r.expiresAt > now() && ((r.state === 'queued' && r.nextTry <= now()) || (r.state === 'leased' && r.leaseUntil <= now())))
        .slice(0, DISPATCH_BATCH).map(r => Object.assign(r, { state: 'leased', token: 'tok-' + ++tokens, claim, leaseUntil: Math.min(r.expiresAt, now() + 20_000) }));
      if (takes++ < (faults.loseTake ?? 0)) throw new Error('take reply lost');
      return out.map(r => ({ token: r.token! }));
    },
    async prepare(token: string) {
      await c.sleep(20);
      const r = rows.find(x => x.token === token && x.state === 'leased');
      if (!r || r.leaseUntil <= now()) return null;
      if ((lastSent.get(r.device) ?? -1) >= 0) { r.state = 'stale'; return null; }
      return { kind: 'morning', item: '', day: '2026-12-08', startMin: -1, owner: 'o', expiresAt: new Date(r.expiresAt).toISOString(), content: {},
        sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/' + r.device, p256dh: r.device === faults.badKeys ? 'bad' : 'k', auth: 'a' } };
    },
    async sending(token: string) {
      await c.sleep(20);
      const r = rows.find(x => x.token === token && x.state === 'leased' && x.leaseUntil > now() && x.expiresAt > now());
      if (r) { r.state = 'posting'; r.attempts++; }
      if (sendings++ < (faults.loseSending ?? 0)) throw new Error('sending reply lost');
      return !!r;
    },
    async finish(token: string, outcome: LedgerOutcome) {
      await c.sleep(20);
      const r = rows.find(x => x.token === token && ['leased', 'posting', 'unknown'].includes(x.state));
      if (!r) return false;
      if (outcome === 'unsent') {
        Object.assign(r, { state: now() < r.expiresAt ? 'queued' : 'stale', attempts: r.state === 'leased' ? r.attempts : Math.max(r.attempts - 1, 0),
          nextTry: now(), token: null, claim: null });
        return true;
      }
      if (r.state === 'leased' && outcome !== 'failed') return false;
      const next = outcome === 'retry' && r.state === 'posting' && r.attempts < 2 && now() + 30_000 < r.expiresAt ? 'queued' : outcome === 'retry' ? 'failed' : outcome;
      Object.assign(r, { state: next, nextTry: now() + 30_000, token: null, claim: null });
      if (next === 'accepted') lastSent.set(r.device, 1);
      return true;
    },
  };
  const send = (token: string) => ledgerSend(token, {
    prepare: ledger.prepare, sending: ledger.sending, finish: ledger.finish, now,
    message: () => ({ kind: 'morning' }),
    async build(sub) {
      if (faults.vapid) throw new PushNotSent(false, 'vapid');
      if (sub.p256dh === 'bad') throw new PushNotSent(true, 'subscription keys');
      return { endpoint: sub.endpoint, url: sub.endpoint, headers: {}, body: new Uint8Array() } as PushRequest;
    },
    async post(request) { await c.sleep(300); posted.push(request.endpoint); const status = statuses.shift() ?? 201; return { endpoint: request.endpoint, status, gone: false, retryAfter: status === 429 ? '10' : null }; },
  });
  const dispatch = (budgetMs: number) => dispatchLoop({ take: ledger.take, sendOne: send, newClaim: () => 'claim-' + Math.random(), now }, budgetMs);
  const daily = () => dailyLoop({ enqueue: ledger.enqueue, dispatch, now, sleep: c.sleep }, expires);
  return { daily, rows, lastSent, posted, ledger };
}
const table2: { name: string; before: string; faults: Faults; devices?: string[]; setup?: (m: ReturnType<typeof morning>) => Promise<void>; check: (m: ReturnType<typeof morning>, r: Record<string, unknown>) => void }[] = [
  { name: 'P0-2: the take reply lost twice', before: '0 sent, 200 ok', faults: { loseTake: 2 },
    check: (m, r) => { assert.equal(m.posted.length, 1); assert.equal(r.ok, true); assert.equal(m.lastSent.size, 1); } },
  { name: 'P0-2: a 429 once', before: '200 ok, retry=1, never sent again', faults: { status: [429] },
    check: (m, r) => { assert.equal(m.posted.length, 2); assert.equal(r.ok, true); assert.equal(m.lastSent.size, 1); } },
  { name: '08시 미발송: our VAPID key is wrong', before: '0 calls, failed, day marked sent, 200', faults: { vapid: true },
    check: (m, r) => { assert.equal(m.posted.length, 0); assert.equal(m.lastSent.size, 0); assert.equal(r.ok, false); assert.ok((r.left as number) > 0);
      assert.equal(m.rows[0].state, 'queued'); } },
  { name: '08시 미발송: an Edge stopped right after prepare (the row stays leased, not posting)', before: 'posting → unknown, day marked sent, 0 sent', faults: {},
    setup: async m => { await m.ledger.enqueue(); const [row] = await m.ledger.take('dead'); assert.ok(await m.ledger.prepare(row.token)); assert.equal(m.rows[0].state, 'leased'); },
    check: (m, r) => { assert.equal(m.posted.length, 1, 'sent once its 20 s lease ended'); assert.equal(r.ok, true); assert.equal(m.lastSent.size, 1); } },
  { name: '08시 미발송: the sending mark\'s reply is lost', before: '(no mark in r3)', faults: { loseSending: 1 },
    check: (m, r) => { assert.equal(m.posted.length, 1); assert.equal(r.ok, true); assert.equal(m.rows[0].attempts, 1); } },
  { name: '08시 미발송: the first enqueue reply is lost', before: '503 before sending what was queued', faults: { enqueueFails: 1 },
    check: (m, r) => { assert.equal(m.posted.length, 1, 'the next enqueue queued it and the call sent it'); assert.equal(r.ok, true); } },
  { name: 'one subscription with broken keys: failed, never sent, the other device sent', before: 'failed, day marked sent', faults: { badKeys: 'b' }, devices: ['a', 'b'],
    check: (m, r) => { assert.deepEqual(m.posted, ['https://fcm.googleapis.com/fcm/send/a']); assert.deepEqual([...m.lastSent.keys()], ['a']); assert.equal(r.ok, true); } },
  { name: 'a 5xx: unknown, never sent again, not marked sent', before: 'unknown, day marked sent', faults: { status: [500] },
    check: (m, r) => { assert.equal(m.posted.length, 1); assert.equal(m.lastSent.size, 0); assert.equal(m.rows[0].state, 'unknown'); assert.equal(r.ok, true); } },
];
for (const row of table2) {
  test(`r4 원칙 2 표: ${row.name} — r3: ${row.before}`, async () => {
    const c = clock(), m = morning(row.devices ?? ['a'], c, row.faults);
    if (row.setup) await c.run(row.setup(m));
    const result = await c.run(m.daily());
    row.check(m, result);
    assert.ok(c.now() <= DAILY_LIMIT_MS + DISPATCH_BUDGET_MS + 10_000, 'the call ends before pg_net gives up (60 s): ' + c.now());
  });
}
test('r4 원칙 2: a round whose rows all went back to the queue ends the call (no tight loop)', async () => {
  const c = clock();
  const counts = await c.run(dispatchLoop({ take: async () => { await c.sleep(10); return []; }, sendOne: async () => 'unsent',
    newClaim: () => 'x', now: c.now }, DISPATCH_BUDGET_MS));
  assert.deepEqual(counts, {});
  let takes = 0;
  const busy = await c.run(dispatchLoop({ take: async () => { takes++; await c.sleep(10); return [{ token: 't' }]; }, sendOne: async () => 'unsent',
    newClaim: () => 'x', now: c.now }, DISPATCH_BUDGET_MS));
  assert.deepEqual([busy, takes], [{ unsent: 1 }, 1]);
});
