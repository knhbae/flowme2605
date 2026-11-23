// FlowMe morning summary push (step 1, approved 11/23). Deno, Supabase Edge runtime. Written, not deployed.
//
// POST {"mode":"daily"} with "Authorization: Bearer <MORNING_PUSH_CRON_TOKEN>": called by pg_cron at 23:00 UTC (08:00 KST).
//   Reads every account that turned the morning summary on (flowme_tu_morning_v1, service role), sends the 2-line text,
//   skips accounts with nothing today (overdue-only days included), never sends 22:00–07:00 KST, and deletes
//   subscriptions the push service answers 404/410.
// POST {"mode":"test"} with the signed-in user's access token: the "지금 시험 보내기" button. Sends to that user's own
//   subscriptions only (flowme_tu_push_test_v1 runs as the user). Allowed at any hour: the user asked for it now.
//
// Secrets (Edge Function secrets, set by the operator): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT,
// MORNING_PUSH_CRON_TOKEN. SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by the runtime.
import { koreaDay, morningText, quietHour, type MorningDay } from '../_shared/morning/summary.ts';
import { sendPush, type PushSubscriptionKeys, type VapidKeys } from '../_shared/morning/webpush.ts';

type Row = MorningDay & { owner: string; subs: PushSubscriptionKeys[] };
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
async function deliver(rows: Row[], keys: VapidKeys, test: boolean) {
  let sent = 0, skipped = 0;
  const gone: string[] = [];
  for (const row of rows) {
    const text = morningText(row) ?? (test ? { title: '시험 알림', body: '오늘 알릴 할 일이 없어요. 아침 요약은 오전 8시에 옵니다.' } : null);
    if (!text) { skipped++; continue; }
    for (const sub of row.subs) {
      try {
        const result = await sendPush(sub, { title: text.title, body: text.body, url: '/alpha?from=morning', tag: test ? 'morning-test' : 'morning' }, keys);
        if (result.gone) gone.push(sub.endpoint); else if (result.status < 300) sent++;
      } catch { /* one bad subscription does not stop the others */ }
    }
  }
  return { sent, skipped, gone };
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ ok: false, reason: 'method' }, 405);
  let body: { mode?: unknown };
  try { body = await request.json(); } catch { return json({ ok: false, reason: 'invalid' }, 400); }
  const keys: VapidKeys = { publicKey: env('VAPID_PUBLIC_KEY'), privateKey: env('VAPID_PRIVATE_KEY'), subject: env('VAPID_SUBJECT') };
  const bearer = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const now = new Date(), day = koreaDay(now);
  try {
    if (body.mode === 'daily') {
      if (!bearer || !equal(bearer, env('MORNING_PUSH_CRON_TOKEN'))) return json({ ok: false, reason: 'unauthenticated' }, 401);
      if (quietHour(now)) return json({ ok: true, sent: 0, skipped: 0, reason: 'quiet' });
      const service = env('SUPABASE_SERVICE_ROLE_KEY');
      const rows = await rpc('flowme_tu_morning_v1', { day }, service, service) as Row[];
      const result = await deliver(Array.isArray(rows) ? rows : [], keys, false);
      if (result.gone.length) await rpc('flowme_tu_push_drop_v1', { endpoints: result.gone }, service, service);
      return json({ ok: true, sent: result.sent, skipped: result.skipped, dropped: result.gone.length });
    }
    if (body.mode === 'test') {
      if (!bearer) return json({ ok: false, reason: 'unauthenticated' }, 401);
      const reply = await rpc('flowme_tu_push_test_v1', { day }, bearer, env('SUPABASE_ANON_KEY')) as { ok: boolean; reason?: string; row?: Row };
      if (!reply?.ok || !reply.row) return json({ ok: false, reason: reply?.reason ?? 'unavailable' }, reply?.reason === 'unauthenticated' ? 401 : 400);
      if (!reply.row.subs.length) return json({ ok: false, reason: 'no-subscription' }, 400);
      const result = await deliver([reply.row], keys, true);
      if (result.gone.length) { const service = env('SUPABASE_SERVICE_ROLE_KEY'); await rpc('flowme_tu_push_drop_v1', { endpoints: result.gone }, service, service); }
      return json({ ok: result.sent > 0, sent: result.sent, dropped: result.gone.length, reason: result.sent ? undefined : 'not-delivered' });
    }
    return json({ ok: false, reason: 'invalid' }, 400);
  } catch {
    return json({ ok: false, reason: 'unavailable' }, 503);
  }
});
