// FlowMe morning summary push (step 1, approved 11/23). Deno, Supabase Edge runtime. Written, not deployed.
// Deploy with --no-verify-jwt: the daily call carries its own bearer token, and the test call is checked by the RPC.
//
// POST {"mode":"daily"} with "Authorization: Bearer <MORNING_PUSH_CRON_TOKEN>": called by pg_cron at 23:00 UTC (08:00 KST).
//   flowme_tu_morning_claim_v1(day) atomically marks each subscription sent for that Korean day and returns only the ones
//   not yet marked, so a second call on the same day sends nothing again. Accounts without the preview flag, or with
//   nothing today (overdue-only days included), are left out. No scheduled send 22:00–07:00 KST. Subscriptions the push
//   service answers 404/410 are deleted for that owner only.
// POST {"mode":"test"} with the signed-in user's access token: the "지금 시험 보내기" button. Sends to that user's own
//   subscriptions only (flowme_tu_push_test_v1 runs as the user and checks the preview flag). Allowed at any hour.
//
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, MORNING_PUSH_CRON_TOKEN. An Edge Function secret wins when
// set; otherwise the value comes from the Vault through flowme_tu_push_config_v1 (service_role only, one call per
// request, 20261123120000). Any value missing in both: 500, without saying which. SUPABASE_URL, SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY are provided by the runtime.
import { koreaDay, morningText, quietHour, type MorningDay } from '../_shared/morning/summary.ts';
import { sendPush, type PushSubscriptionKeys, type VapidKeys } from '../_shared/morning/webpush.ts';
import { loadPushConfig } from '../_shared/morning/config.ts';

type Row = MorningDay & { owner: string; subs: PushSubscriptionKeys[] };
type Tally = { sent: number; failed: number; skipped: number; gone: { owner: string; endpoint: string }[] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const env = (name: string) => { const v = Deno.env.get(name); if (!v) throw new Error('missing ' + name); return v; };

async function rpc(name: string, args: unknown, token: string, apikey: string): Promise<unknown> {
  const res = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/' + name, { method: 'POST', redirect: 'error',
    headers: { apikey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  if (!res.ok) throw new Error('rpc ' + name + ' ' + res.status);
  return res.json();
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
        const result = await sendPush(sub, { title: text.title, body: text.body, url: '/alpha?from=morning', tag: test ? 'morning-test' : 'morning' }, keys);
        if (result.gone) tally.gone.push({ owner: row.owner, endpoint: sub.endpoint });
        else if (result.status >= 200 && result.status < 300) tally.sent++;
        else tally.failed++;
      } catch { tally.failed++; /* one bad subscription does not stop the others */ }
    }
  }
  return tally;
}
const outcome = (t: Tally) => ({ sent: t.sent, failed: t.failed, skipped: t.skipped, dropped: t.gone.length });

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ ok: false, reason: 'method' }, 405);
  let body: { mode?: unknown };
  try { body = await request.json(); } catch { return json({ ok: false, reason: 'invalid' }, 400); }
  const config = await loadPushConfig(name => Deno.env.get(name),
    () => { const service = env('SUPABASE_SERVICE_ROLE_KEY'); return rpc('flowme_tu_push_config_v1', {}, service, service); });
  if (!config) return json({ ok: false, reason: 'unavailable' }, 500);
  const keys: VapidKeys = config.keys;
  const bearer = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const now = new Date(), day = koreaDay(now);
  try {
    if (body.mode === 'daily') {
      if (!bearer || !equal(bearer, config.cronToken)) return json({ ok: false, reason: 'unauthenticated' }, 401);
      if (quietHour(now)) return json({ ok: true, sent: 0, failed: 0, skipped: 0, dropped: 0, reason: 'quiet' });
      const service = env('SUPABASE_SERVICE_ROLE_KEY');
      const rows = await rpc('flowme_tu_morning_claim_v1', { day }, service, service) as Row[];
      const tally = await deliver(Array.isArray(rows) ? rows : [], keys, false);
      if (tally.gone.length) await rpc('flowme_tu_push_drop_v1', { gone: tally.gone }, service, service);
      // All attempts failing is not a success.
      return json({ ok: !(tally.failed > 0 && tally.sent === 0), ...outcome(tally) }, tally.failed > 0 && tally.sent === 0 ? 502 : 200);
    }
    if (body.mode === 'test') {
      if (!bearer) return json({ ok: false, reason: 'unauthenticated' }, 401);
      const reply = await rpc('flowme_tu_push_test_v1', { day }, bearer, env('SUPABASE_ANON_KEY')) as { ok: boolean; reason?: string; row?: Row };
      if (!reply?.ok || !reply.row) return json({ ok: false, reason: reply?.reason ?? 'unavailable' }, reply?.reason === 'unauthenticated' ? 401 : 400);
      if (!reply.row.subs.length) return json({ ok: false, reason: 'no-subscription' }, 400);
      const tally = await deliver([reply.row], keys, true);
      if (tally.gone.length) { const service = env('SUPABASE_SERVICE_ROLE_KEY'); await rpc('flowme_tu_push_drop_v1', { gone: tally.gone }, service, service); }
      return json({ ok: tally.sent > 0, ...outcome(tally), reason: tally.sent ? undefined : 'not-delivered' });
    }
    return json({ ok: false, reason: 'invalid' }, 400);
  } catch {
    return json({ ok: false, reason: 'unavailable' }, 503);
  }
});
