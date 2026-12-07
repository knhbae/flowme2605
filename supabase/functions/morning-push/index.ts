// FlowMe morning summary push (step 1, approved 11/23) and 시각 알림 1단계 (12/7). Deno, Supabase Edge runtime. Written, not deployed.
// Deploy with --no-verify-jwt: the daily call carries its own bearer token, and the test call is checked by the RPC.
//
// POST {"mode":"daily"} with "Authorization: Bearer <MORNING_PUSH_CRON_TOKEN>": called by pg_cron at 23:00 UTC (08:00 KST).
//   flowme_tu_morning_claim_v1(day) atomically marks each subscription sent for that Korean day and returns only the ones
//   not yet marked, so a second call on the same day sends nothing again. Accounts without the preview flag, or with
//   nothing today (overdue-only days included), are left out. No scheduled send 22:00–07:00 KST. Subscriptions the push
//   service answers 404/410 are deleted for that owner only.
//   12/7: once 20261207120000 is applied, the new schedule's switch being on makes daily send nothing (and claim nothing);
//   while it is off, flowme_tu_alarm_legacy_claim_v1 checks and marks each device in one statement (morning on, 08:00
//   chosen, outside quiet time; r2 Codex P0-2: no per-device call can fail after the day is marked), its 404/410 deletes
//   that device row only at the same subscription version (P1-7), and the 30-day ledger prune runs once a day. Before it
//   is applied the state call answers 404 and daily works as on 11/23.
// POST {"mode":"dispatch"} with the same cron token: called by flowme_private.tu_alarm_tick_v1 (pg_net) when ledger rows
//   are due. take → prepare → send → finish, at most 50 rows and about 15 s per call; prepare re-reads everything right
//   before each send and hands out one device's keys only. 2xx accepted, 404/410 gone (that device row only, same
//   subscription version), 429 with Retry-After ≤ 30 s retry once, other refusals failed, 5xx/timeout unknown (never resent).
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
import { pushOutcome, sendPush, type PushSubscriptionKeys, type VapidKeys } from '../_shared/morning/webpush.ts';
import { loadPushConfig } from '../_shared/morning/config.ts';

/** device/version: set by flowme_tu_alarm_legacy_claim_v1 (a 404/410 deletes that device row at that version only). */
type Sub = PushSubscriptionKeys & { device?: string; version?: string };
type Row = MorningDay & { owner: string; subs: Sub[] };
type Gone = { owner: string; endpoint: string; device?: string; version?: string };
type Tally = { sent: number; failed: number; skipped: number; gone: Gone[] };
type Prepared = { kind: string; item: string; day: string; startMin: number; owner: string; expiresAt: string; content: unknown; sub: PushSubscriptionKeys };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const env = (name: string) => { const v = Deno.env.get(name); if (!v) throw new Error('missing ' + name); return v; };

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
async function deliver(rows: Row[], keys: VapidKeys, test: boolean): Promise<Tally> {
  const tally: Tally = { sent: 0, failed: 0, skipped: 0, gone: [] };
  for (const row of rows) {
    const text = morningText(row) ?? (test ? { title: '시험 알림', body: '오늘 알릴 할 일이 없어요. 아침 요약은 오전 8시에 옵니다.' } : null);
    if (!text) { tally.skipped++; continue; }
    for (const sub of row.subs) {
      try {
        const keysOnly: PushSubscriptionKeys = { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth };
        const result = await sendPush(keysOnly, { title: text.title, body: text.body, url: '/alpha?from=morning', tag: test ? 'morning-test' : 'morning' }, keys);
        if (result.gone) tally.gone.push({ owner: row.owner, endpoint: sub.endpoint, device: sub.device, version: sub.version });
        else if (result.status >= 200 && result.status < 300) tally.sent++;
        else tally.failed++;
      } catch { tally.failed++; /* one bad subscription does not stop the others */ }
    }
  }
  return tally;
}
const outcome = (t: Tally) => ({ sent: t.sent, failed: t.failed, skipped: t.skipped, dropped: t.gone.length });

/** Drops what the push service said is gone: by subscription version when known (03), else the 11/23 owner+endpoint. */
async function dropGone(gone: Gone[], service: string) {
  const versioned = gone.filter(g => g.device && g.version), plain = gone.filter(g => !(g.device && g.version));
  for (const g of versioned) await rpc('flowme_tu_alarm_test_gone_v1', { actor: g.owner, device: g.device, version: g.version }, service, service);
  if (plain.length) await rpc('flowme_tu_push_drop_v1', { gone: plain.map(g => ({ owner: g.owner, endpoint: g.endpoint })) }, service, service);
}

/** One ledger row: prepare (re-checks everything), send with the time it has left, close it. */
async function dispatchOne(token: string, keys: VapidKeys, service: string): Promise<string> {
  const prepared = await rpc('flowme_tu_alarm_prepare_v1', { token }, service, service) as Prepared | null;
  if (!prepared || !prepared.sub) return 'skipped';
  const finish = (result: string) => rpc('flowme_tu_alarm_finish_v1', { token, outcome: result }, service, service).then(() => result);
  const message = ledgerMessage(prepared);
  const expires = Date.parse(prepared.expiresAt), left = Math.floor((expires - Date.now()) / 1000);
  if (!message || !(left >= 1)) return finish('failed');
  let result: Awaited<ReturnType<typeof sendPush>>;
  try {
    result = await sendPush(prepared.sub, message, keys, fetch, { ttl: left, urgency: message.kind === 'morning' ? 'normal' : 'high', timeoutMs: 8000 });
  } catch (e) {
    // Refused before anything was sent (an unknown host, broken keys): failed. Lost on the way: unknown, never resent.
    return finish(e instanceof RangeError ? 'failed' : 'unknown');
  }
  return finish(pushOutcome(result.status, result.retryAfter, Date.now(), expires));
}
async function dispatch(keys: VapidKeys): Promise<Record<string, number>> {
  const service = env('SUPABASE_SERVICE_ROLE_KEY'), started = Date.now(), counts: Record<string, number> = {};
  let handled = 0;
  // pg_net gives up after 30 s: stop taking new rows after 15 s (a send has 8 s at most).
  while (handled < 50 && Date.now() - started < 15_000) {
    const taken = await rpc('flowme_tu_alarm_take_v1', { batch_size: 8 }, service, service) as { token: string }[] | null;
    if (!Array.isArray(taken) || !taken.length) break;
    // Four sends at a time; one device failing does not stop the others.
    for (let i = 0; i < taken.length; i += 4) {
      const results = await Promise.allSettled(taken.slice(i, i + 4).map(row => dispatchOne(row.token, keys, service)));
      for (const r of results) { const key = r.status === 'fulfilled' ? r.value : 'error'; counts[key] = (counts[key] ?? 0) + 1; }
    }
    handled += taken.length;
  }
  return counts;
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
      if (quietHour(now)) return json({ ok: true, sent: 0, failed: 0, skipped: 0, dropped: 0, reason: 'quiet' });
      const service = env('SUPABASE_SERVICE_ROLE_KEY');
      // 404: 20261207120000 is not applied (11/23 behaviour). Any other failure claims nothing (a claim marks the day sent).
      const enabled = await post('flowme_tu_alarm_enabled_v1', {}, service, service);
      if (enabled.status !== 200 && enabled.status !== 404) throw new Error('alarm state ' + enabled.status);
      const managed = enabled.status === 200;
      if (managed && enabled.data === true) return json({ ok: true, sent: 0, failed: 0, skipped: 0, dropped: 0, reason: 'scheduled' });
      if (managed) await post('flowme_tu_alarm_prune_v1', {}, service, service).catch(() => null);
      // Managed (03 applied, new schedule off): each device's check and its "sent today" mark are one statement; a failed
      // call marks nothing, so a second call the same day still sends. 11/23: the original claim.
      const rows = await rpc(managed ? 'flowme_tu_alarm_legacy_claim_v1' : 'flowme_tu_morning_claim_v1',
        managed ? { today: day } : { day }, service, service) as Row[];
      const tally = await deliver(Array.isArray(rows) ? rows : [], keys, false);
      if (tally.gone.length) await dropGone(tally.gone, service);
      // All attempts failing is not a success.
      return json({ ok: !(tally.failed > 0 && tally.sent === 0), ...outcome(tally) }, tally.failed > 0 && tally.sent === 0 ? 502 : 200);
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
        // Before 20261207120000: the 11/23 test RPC, filtered to this one device.
        const reply = await rpc('flowme_tu_push_test_v1', { day }, bearer, anon) as { ok: boolean; reason?: string; row?: Row };
        if (!reply?.ok || !reply.row) return json({ ok: false, reason: reply?.reason ?? 'unavailable' }, reply?.reason === 'unauthenticated' ? 401 : 400);
        const subs = reply.row.subs.filter(sub => sub.endpoint === endpoint);
        if (!subs.length) return json({ ok: false, reason: 'no-subscription' }, 400);
        const result = await sendPush(subs[0], testMessage(requestId), keys, fetch, { ttl: 60, urgency: 'high', timeoutMs: 8000 });
        if (result.gone) await rpc('flowme_tu_push_drop_v1', { gone: [{ owner: reply.row.owner, endpoint }] }, service, service);
        const sent = result.status >= 200 && result.status < 300 ? 1 : 0;
        return json({ ok: sent > 0, sent, failed: 1 - sent, skipped: 0, dropped: result.gone ? 1 : 0, reason: sent ? undefined : 'not-delivered' });
      }
      const reply = device.data as { ok?: boolean; reason?: string; owner?: string; device?: string; version?: string; sub?: PushSubscriptionKeys } | null;
      if (device.status !== 200 || !reply?.ok || !reply.sub) return json({ ok: false, reason: reply?.reason ?? 'unavailable' }, reply?.reason === 'unauthenticated' ? 401 : 400);
      const result = await sendPush(reply.sub, testMessage(requestId), keys, fetch, { ttl: 60, urgency: 'high', timeoutMs: 8000 });
      if (result.gone) await rpc('flowme_tu_alarm_test_gone_v1', { actor: reply.owner, device: reply.device, version: reply.version }, service, service);
      const sent = result.status >= 200 && result.status < 300 ? 1 : 0;
      return json({ ok: sent > 0, sent, failed: 1 - sent, skipped: 0, dropped: result.gone ? 1 : 0, reason: sent ? undefined : 'not-delivered' });
    }
    return json({ ok: false, reason: 'invalid' }, 400);
  } catch {
    return json({ ok: false, reason: 'unavailable' }, 503);
  }
});
