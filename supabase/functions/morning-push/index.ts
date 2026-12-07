// FlowMe morning summary push (step 1, approved 11/23) and 시각 알림 1단계 (12/7). Deno, Supabase Edge runtime. Written, not deployed.
// Deploy with --no-verify-jwt: the daily call carries its own bearer token, and the test call is checked by the RPC.
//
// POST {"mode":"daily"} with "Authorization: Bearer <MORNING_PUSH_CRON_TOKEN>": called by pg_cron at 23:00 UTC (08:00 KST).
//   No scheduled send 22:00–07:00 KST.
//   12/7 r3 (규칙 3, Codex r2 P0-2): once 20261207120000 is applied and its new schedule is off, today's 08:00 devices go
//   into the ledger (flowme_tu_alarm_legacy_enqueue_v1: 08:00–08:05 only, once; it also prunes the 30-day ledger) and are
//   sent by the same loop as dispatch. A device is marked done for the day only after its send was tried (finish), so a
//   reply lost anywhere can be sent by a second daily call before 08:05. With the new schedule on, daily sends nothing.
//   Before 20261207120000 is applied the state call answers 404 and daily works as on 11/23 (flowme_tu_morning_claim_v1),
//   except that a 404/410 deletes nothing (r3 규칙 6: an owner+endpoint delete could remove the same endpoint's renewed keys).
// POST {"mode":"dispatch"} with the same cron token: called by flowme_private.tu_alarm_tick_v1 (pg_net) when ledger rows
//   are due. r3 규칙 5: take 16 → prepare → send → finish, all 16 at once, again while under 12 s (two rounds at 7.6 s a
//   send). prepare re-reads everything right before each send and hands out one device's keys only. 2xx accepted, 404/410
//   gone (that device row only, same subscription version), 429 with Retry-After ≤ 30 s retry once, other refusals failed,
//   5xx/timeout unknown (never resent). No usable answer from prepare: 'unsent' (nothing was sent; the row goes back).
// POST {"mode":"device-test","endpoint":…,"requestId":…} with the signed-in user's access token: the 시험 알림 button.
//   Sends to that one device only (flowme_tu_alarm_device_v1 runs as the user, checks the preview flag and that the
//   endpoint is theirs). Without an endpoint: 'device-required' (never every device). Allowed at any hour. r2 (Codex
//   P1-12): the route asks for "device-test", a mode the 11/23 function does not know (400 invalid), so a new route on an
//   old function never sends to every device; deploy this function before the app. "test" with an endpoint is the same.
//
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, MORNING_PUSH_CRON_TOKEN. An Edge Function secret wins when
// set; otherwise the value comes from the Vault through flowme_tu_push_config_v1 (service_role only, one call per
// request, 20261123120000). Any value missing in both: 500, without saying which. SUPABASE_URL, SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY are provided by the runtime.
import { koreaDay, ledgerMessage, morningText, quietHour, testMessage, type MorningDay } from '../_shared/morning/summary.ts';
import { DISPATCH_BATCH, dispatchLoop, pushOutcome, sendPush, type PushSubscriptionKeys, type VapidKeys } from '../_shared/morning/webpush.ts';
import { loadPushConfig } from '../_shared/morning/config.ts';

type Row = MorningDay & { owner: string; subs: PushSubscriptionKeys[] };
type Tally = { sent: number; failed: number; skipped: number; gone: number };
type Prepared = { kind: string; item: string; day: string; startMin: number; owner: string; expiresAt: string; content: unknown; sub: PushSubscriptionKeys };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const env = (name: string) => { const v = Deno.env.get(name); if (!v) throw new Error('missing ' + name); return v; };
/** The daily call's own budget: one call, nothing calls again on its own (pg_net still gives up at 30 s). */
const DAILY_BUDGET_MS = 20_000;

async function post(name: string, args: unknown, token: string, apikey: string): Promise<{ status: number; data: unknown }> {
  const res = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/' + name, { method: 'POST', redirect: 'error',
    headers: { apikey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  // A void function answers 204 with no body.
  const text = await res.text().catch(() => '');
  let data: unknown = null;
  if (res.ok && text) { try { data = JSON.parse(text); } catch { data = null; } }
  return { status: res.status, data };
}
async function rpc(name: string, args: unknown, token: string, apikey: string): Promise<unknown> {
  const res = await post(name, args, token, apikey);
  if (res.status < 200 || res.status >= 300) throw new Error('rpc ' + name + ' ' + res.status);
  return res.data;
}
function equal(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
/** 11/23 path only (20261207120000 not applied). A 404/410 is counted, never deleted (r3 규칙 6). */
async function deliver(rows: Row[], keys: VapidKeys): Promise<Tally> {
  const tally: Tally = { sent: 0, failed: 0, skipped: 0, gone: 0 };
  for (const row of rows) {
    const text = morningText(row);
    if (!text) { tally.skipped++; continue; }
    for (const sub of row.subs) {
      try {
        const keysOnly: PushSubscriptionKeys = { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth };
        const result = await sendPush(keysOnly, { title: text.title, body: text.body, url: '/alpha?from=morning', tag: 'morning' }, keys);
        if (result.gone) tally.gone++;
        else if (result.status >= 200 && result.status < 300) tally.sent++;
        else tally.failed++;
      } catch { tally.failed++; /* one bad subscription does not stop the others */ }
    }
  }
  return tally;
}

/** One ledger row: prepare (re-checks everything), send with the time it has left, close it. */
async function dispatchOne(token: string, keys: VapidKeys, service: string): Promise<string> {
  const finish = (result: string) => rpc('flowme_tu_alarm_finish_v1', { token, outcome: result }, service, service).then(() => result);
  // r3 규칙 3: no usable answer (null, an error, a lost body) means nothing was sent. 'unsent' puts a row prepare already
  // moved to posting back in the queue (its attempt undone); any other row is left as it is.
  const prepared = await rpc('flowme_tu_alarm_prepare_v1', { token }, service, service).catch(() => null) as Prepared | null;
  if (!prepared || !prepared.sub) return finish('unsent').then(() => 'skipped', () => 'skipped');
  const message = ledgerMessage(prepared);
  const expires = Date.parse(prepared.expiresAt), left = Math.floor((expires - Date.now()) / 1000);
  if (!(left >= 1)) return finish('unsent');
  if (!message) return finish('failed');
  let result: Awaited<ReturnType<typeof sendPush>>;
  try {
    result = await sendPush(prepared.sub, message, keys, fetch, { ttl: left, urgency: message.kind === 'morning' ? 'normal' : 'high', timeoutMs: 8000 });
  } catch (e) {
    // Refused before anything was sent (an unknown host, broken keys): failed. Lost on the way: unknown, never resent.
    return finish(e instanceof RangeError ? 'failed' : 'unknown');
  }
  return finish(pushOutcome(result.status, result.retryAfter, Date.now(), expires));
}
function dispatch(keys: VapidKeys, budgetMs?: number): Promise<Record<string, number>> {
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  return dispatchLoop({
    take: claim => rpc('flowme_tu_alarm_take_v1', { batch_size: DISPATCH_BATCH, claim }, service, service)
      .then(data => Array.isArray(data) ? data as { token: string }[] : null),
    sendOne: token => dispatchOne(token, keys, service),
    newClaim: () => crypto.randomUUID(),
    now: () => Date.now(),
  }, budgetMs);
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ ok: false, reason: 'method' }, 405);
  let body: { mode?: unknown; endpoint?: unknown; requestId?: unknown };
  try { body = await request.json(); } catch { return json({ ok: false, reason: 'invalid' }, 400); }
  const config = await loadPushConfig(name => Deno.env.get(name),
    () => { const service = env('SUPABASE_SERVICE_ROLE_KEY'); return rpc('flowme_tu_push_config_v1', {}, service, service); });
  if (!config) return json({ ok: false, reason: 'unavailable' }, 500);
  const keys: VapidKeys = config.keys;
  const bearer = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const now = new Date(), day = koreaDay(now);
  try {
    if (body.mode === 'dispatch') {
      if (!bearer || !equal(bearer, config.cronToken)) return json({ ok: false, reason: 'unauthenticated' }, 401);
      return json({ ok: true, ...(await dispatch(keys)) });
    }
    if (body.mode === 'daily') {
      if (!bearer || !equal(bearer, config.cronToken)) return json({ ok: false, reason: 'unauthenticated' }, 401);
      if (quietHour(now)) return json({ ok: true, sent: 0, failed: 0, skipped: 0, gone: 0, reason: 'quiet' });
      const service = env('SUPABASE_SERVICE_ROLE_KEY');
      // 404: 20261207120000 is not applied (11/23 behaviour). Any other failure sends nothing.
      const enabled = await post('flowme_tu_alarm_enabled_v1', {}, service, service);
      if (enabled.status !== 200 && enabled.status !== 404) throw new Error('alarm state ' + enabled.status);
      if (enabled.status === 200) {
        if (enabled.data === true) return json({ ok: true, sent: 0, failed: 0, skipped: 0, gone: 0, reason: 'scheduled' });
        // Rows already queued this morning are sent even when this enqueue fails; the failure is still reported.
        const queued = await post('flowme_tu_alarm_legacy_enqueue_v1', { today: day }, service, service);
        const counts = await dispatch(keys, DAILY_BUDGET_MS);
        const ok = queued.status >= 200 && queued.status < 300;
        return json({ ok, ...counts }, ok ? 200 : 503);
      }
      const rows = await rpc('flowme_tu_morning_claim_v1', { day }, service, service) as Row[];
      const tally = await deliver(Array.isArray(rows) ? rows : [], keys);
      // All attempts failing is not a success.
      const failedAll = tally.failed > 0 && tally.sent === 0;
      return json({ ok: !failedAll, ...tally }, failedAll ? 502 : 200);
    }
    if (body.mode === 'device-test' || body.mode === 'test') {
      if (!bearer) return json({ ok: false, reason: 'unauthenticated' }, 401);
      const endpoint = typeof body.endpoint === 'string' && body.endpoint.length <= 1000 ? body.endpoint : null;
      const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(body.requestId) ? body.requestId : null;
      if (!endpoint || !requestId) return json({ ok: false, reason: 'device-required' }, 400);
      const anon = env('SUPABASE_ANON_KEY'), service = env('SUPABASE_SERVICE_ROLE_KEY');
      const device = await post('flowme_tu_alarm_device_v1', { action: 'test', sub: { endpoint } }, bearer, anon);
      if (device.status === 401 || device.status === 403) return json({ ok: false, reason: 'unauthenticated' }, 401);
      if (device.status === 404) {
        // Before 20261207120000: the 11/23 test RPC, filtered to this one device. A 404/410 deletes nothing (r3 규칙 6).
        const reply = await rpc('flowme_tu_push_test_v1', { day }, bearer, anon) as { ok: boolean; reason?: string; row?: Row };
        if (!reply?.ok || !reply.row) return json({ ok: false, reason: reply?.reason ?? 'unavailable' }, reply?.reason === 'unauthenticated' ? 401 : 400);
        const subs = reply.row.subs.filter(sub => sub.endpoint === endpoint);
        if (!subs.length) return json({ ok: false, reason: 'no-subscription' }, 400);
        const result = await sendPush(subs[0], testMessage(requestId), keys, fetch, { ttl: 60, urgency: 'high', timeoutMs: 8000 });
        const sent = result.status >= 200 && result.status < 300 ? 1 : 0;
        return json({ ok: sent > 0, sent, failed: 1 - sent, skipped: 0, gone: result.gone ? 1 : 0, reason: sent ? undefined : 'not-delivered' });
      }
      const reply = device.data as { ok?: boolean; reason?: string; owner?: string; device?: string; version?: string; sub?: PushSubscriptionKeys } | null;
      if (device.status !== 200 || !reply?.ok || !reply.sub) return json({ ok: false, reason: reply?.reason ?? 'unavailable' }, reply?.reason === 'unauthenticated' ? 401 : 400);
      const result = await sendPush(reply.sub, testMessage(requestId), keys, fetch, { ttl: 60, urgency: 'high', timeoutMs: 8000 });
      // That device row at that subscription version only (a renewed subscription stays).
      if (result.gone) await rpc('flowme_tu_alarm_test_gone_v1', { actor: reply.owner, device: reply.device, version: reply.version }, service, service);
      const sent = result.status >= 200 && result.status < 300 ? 1 : 0;
      return json({ ok: sent > 0, sent, failed: 1 - sent, skipped: 0, gone: result.gone ? 1 : 0, reason: sent ? undefined : 'not-delivered' });
    }
    return json({ ok: false, reason: 'invalid' }, 400);
  } catch {
    return json({ ok: false, reason: 'unavailable' }, 503);
  }
});
