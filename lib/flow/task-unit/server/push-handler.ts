import {consentRefusal} from './consent-handler';
// /api/alpha/tasks/push — the morning summary switch (step 1, approved 11/23). Preview accounts only (their own
// settings.ui_preview, read on the server). Real backend: the flowme_tu_push_* RPCs and the morning-push Edge Function.
// Synthetic backend (FLOWME_ALPHA_TU_BACKEND=memory, local only): an in-memory list, and a test send that is recorded.
// 시각 알림 1단계 (12/7): switching off and the test act on this device only. A request without this device's endpoint
// answers 'device-required' and never reaches the account-wide RPCs (an old app that lost its subscription used to remove
// every device of the account). set · state · remove · enable-timed go through flowme_tu_alarm_device_v1 (20261207120000),
// falling back to the 11/23 RPCs while that function is not there yet (PostgREST 404) — except remove (r4: keys checked).
import { readAlphaAuthConfig } from '../../integrated-poc/alpha-auth/config';
import { alphaRequestOrigin } from '../../integrated-poc/alpha-server/request-origin';
import { previewFromSettings } from '../compute/today-v4';
import type { TuJsonObject } from '../model/types';
import { localFixtureOrigin } from './tasks-handler';
import type { TuMemoryBackend } from './memory-backend';

type Env = Record<string, string | undefined>;
export type PushSubscriptionJson = { endpoint: string; p256dh: string; auth: string };
/** set.timed (r2, Codex P1-1): this screen's switch says yes to 시각 알림 too. An older screen's set (아침 요약 only) has no
 * timed and registers the device alone. */
/** remove.subscription (r4 원칙 7, Codex r3 새 위험 2): switching off names the subscription itself (endpoint and keys), so a
 * late off never deletes the same endpoint's renewed keys. An older app's remove (no subscription) is refused, not run. */
export type PushRequest = { kind: 'state'; endpoint?: string } | { kind: 'set'; subscription: PushSubscriptionJson; timed?: true } |
  { kind: 'remove'; endpoint?: string; subscription?: PushSubscriptionJson } | { kind: 'test'; endpoint?: string; requestId?: string } | { kind: 'enable-timed'; endpoint: string };
/** timedDevice: this device also takes 시각 있는 할 일 pushes (tu_push_v1.alarm_timed_enabled); absent before 20261207120000.
 * live (r2, Codex P1-8): the new schedule (N1 at the chosen time, N2) is switched on; absent before 20261207120000. */
export type PushReply = { ok: true; value: { on: boolean; publicKey: string | null; sent?: number; timedDevice?: boolean; live?: boolean } } | { ok: false; reason: string };

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (body: PushReply, status = 200) => Response.json(body, { status, headers });
const fail = (reason: string, status: number) => reply({ ok: false, reason }, status);
const localOwner = /^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[a-f0-9]{12})$/;
const key = /^[A-Za-z0-9_-]+$/;

/**
 * Known browser push services only (Chrome/Samsung/Edge-on-Android: FCM, Firefox: Mozilla, Safari: Apple, Edge on
 * Windows: WNS). The same list is in supabase/functions/_shared/morning/webpush.ts and the migration's set function.
 */
export const PUSH_HOSTS = /^(fcm\.googleapis\.com|[a-z0-9-]+\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
export function allowedPushEndpoint(endpoint: string): boolean {
  try { const url = new URL(endpoint); return url.protocol === 'https:' && !url.port && !url.username && !url.password && PUSH_HOSTS.test(url.hostname); }
  catch { return false; }
}
export function validSubscription(x: unknown): x is PushSubscriptionJson {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const s = x as Record<string, unknown>;
  if (Object.keys(s).sort().join() !== 'auth,endpoint,p256dh') return false;
  if (typeof s.endpoint !== 'string' || s.endpoint.length > 1000 || !/^https:\/\/\S{6,990}$/.test(s.endpoint)) return false;
  if (!allowedPushEndpoint(s.endpoint)) return false;
  return typeof s.p256dh === 'string' && key.test(s.p256dh) && s.p256dh.length >= 80 && s.p256dh.length <= 100 &&
    typeof s.auth === 'string' && key.test(s.auth) && s.auth.length >= 16 && s.auth.length <= 30;
}
export function validPushRequest(x: unknown): x is PushRequest {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const r = x as Record<string, unknown>, keys = Object.keys(r).sort().join();
  const endpoint = (v: unknown) => v === undefined || (typeof v === 'string' && v.length <= 1000 && v.startsWith('https://'));
  switch (r.kind) {
    case 'state': return (keys === 'kind' || keys === 'endpoint,kind') && endpoint(r.endpoint);
    case 'remove': return keys === 'kind,subscription' ? validSubscription(r.subscription) : (keys === 'kind' || keys === 'endpoint,kind') && endpoint(r.endpoint);
    case 'set': return (keys === 'kind,subscription' || (keys === 'kind,subscription,timed' && r.timed === true)) && validSubscription(r.subscription);
    // An old app's test has no endpoint: still a valid request, answered 'device-required'.
    case 'test': return keys === 'kind' || (keys === 'endpoint,kind,requestId' && endpoint(r.endpoint) && typeof r.requestId === 'string' && requestId.test(r.requestId));
    case 'enable-timed': return keys === 'endpoint,kind' && typeof r.endpoint === 'string' && endpoint(r.endpoint);
    default: return false;
  }
}
const requestId = /^[A-Za-z0-9-]{8,64}$/;

/** Synthetic store: owner -> endpoint -> subscription. Shared by the route module and the QA preload. */
type MemoryPush = { subs: Map<string, Map<string, PushSubscriptionJson>>; tests: { owner: string; at: number; endpoint?: string; requestId?: string }[];
  /** 시각 알림 1단계: endpoints that also take 시각 있는 할 일 pushes (tu_push_v1.alarm_timed_enabled). */
  timed?: Set<string>;
  /** The new schedule's switch (tu_alarm_enabled_v1); QA sets false to see the 준비 중 screens. Default on. */
  live?: boolean };
export function memoryPush(): MemoryPush {
  const g = globalThis as typeof globalThis & { flowmeTuSyntheticPush?: MemoryPush };
  return g.flowmeTuSyntheticPush ??= { subs: new Map(), tests: [] };
}
export function memoryPushReply(owner: string, body: PushRequest, publicKey: string | null): PushReply {
  const store = memoryPush(), mine = store.subs.get(owner) ?? new Map<string, PushSubscriptionJson>(), timed = store.timed ??= new Set();
  const on = (endpoint?: string) => endpoint ? mine.has(endpoint) : mine.size > 0;
  const state = (endpoint?: string): PushReply => ({ ok: true, value: { on: endpoint ? on(endpoint) : false, publicKey,
    timedDevice: !!endpoint && mine.has(endpoint) && timed.has(endpoint), live: store.live ?? true } });
  if (body.kind === 'set') {
    // One owner per endpoint: a browser that another account used is now this account's (and its consent goes with it).
    for (const [other, subs] of store.subs) if (other !== owner && subs.delete(body.subscription.endpoint)) timed.delete(body.subscription.endpoint);
    mine.delete(body.subscription.endpoint); mine.set(body.subscription.endpoint, body.subscription);
    while (mine.size > 5) { const first = mine.keys().next().value!; mine.delete(first); timed.delete(first); }
    store.subs.set(owner, mine);
    if (body.timed) timed.add(body.subscription.endpoint);
    return state(body.subscription.endpoint);
  }
  if (body.kind === 'remove') {
    if (!body.subscription) return { ok: false, reason: 'device-required' };
    const { endpoint, p256dh, auth } = body.subscription, had = mine.get(endpoint);
    if (had?.p256dh === p256dh && had.auth === auth) { mine.delete(endpoint); timed.delete(endpoint); }
    store.subs.set(owner, mine);
    return state(endpoint);
  }
  if (body.kind === 'enable-timed') { if (mine.has(body.endpoint)) timed.add(body.endpoint); return state(body.endpoint); }
  if (body.kind === 'test') {
    if (!body.endpoint) return { ok: false, reason: 'device-required' };
    if (!mine.has(body.endpoint)) return { ok: false, reason: 'no-subscription' };
    store.tests.push({ owner, at: Date.now(), endpoint: body.endpoint, requestId: body.requestId });
    return { ok: true, value: { on: true, publicKey, sent: 1 } };
  }
  return state(body.endpoint);
}

export function createTuPushHandler(env: Env, fetcher: typeof fetch = fetch, local?: TuMemoryBackend) {
  return async (request: Request): Promise<Response> => {
    if (env.FLOWME_ALPHA_TU !== 'enabled') return new Response(null, { status: 404, headers });
    const url = new URL(request.url), memory = env.FLOWME_ALPHA_TU_BACKEND === 'memory';
    const config = memory ? null : readAlphaAuthConfig(env);
    if (!memory && !config) return fail('unavailable', 503);
    if (request.method !== 'POST' || url.search ||
        request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return fail('invalid', 400);
    if (!(memory ? localFixtureOrigin(env, url, request) : alphaRequestOrigin(config!, request))) return fail('origin-denied', 400);
    const authorization = request.headers.get('authorization') ?? '';
    if (!/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(authorization)) return fail('unauthenticated', 401);
    const fixture = localOwner.exec(authorization);
    if (memory ? !fixture : authorization.startsWith('Bearer tu-local-fixture.')) return fail('unauthenticated', 401);
    let body: unknown;
    try { const text = await request.text(); if (text.length > 4096) return fail('invalid', 400); body = JSON.parse(text); } catch { return fail('invalid', 400); }
    if (!validPushRequest(body)) return fail('invalid', 400);
    if(body.kind!=='state'){
      const refused=await consentRefusal(env,request,fetcher);
      if(refused)return refused;
    }
    const publicKey = env.FLOWME_ALPHA_PUSH_PUBLIC_KEY && key.test(env.FLOWME_ALPHA_PUSH_PUBLIC_KEY) ? env.FLOWME_ALPHA_PUSH_PUBLIC_KEY : null;
    try {
      if (memory && fixture) {
        const repo = local ?? (await import('./memory-backend')).localTuBackend;
        const opened = repo.handle(fixture[1], { kind: 'open' });
        const settings = opened.ok && opened.value && 'settings' in opened.value ? opened.value.settings : null;
        if (body.kind !== 'remove' && !previewFromSettings(settings as TuJsonObject | null)) return new Response(null, { status: 404, headers });
        const out = memoryPushReply(fixture[1], body, publicKey);
        return reply(out, out.ok ? 200 : 400);
      }
      const signal = AbortSignal.timeout(20_000);
      const call = async (path: string, payload: object) => {
        const res = await fetcher(config!.url + path, { method: 'POST', cache: 'no-store', redirect: 'error', signal,
          headers: { apikey: config!.publishableKey, Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (res.status === 401 || res.status === 403) throw Object.assign(new Error('unauthenticated'), { reason: 'unauthenticated' });
        const data: unknown = await res.json().catch(() => null);
        return { status: res.status, data: data as { ok?: boolean; reason?: string; on?: boolean; timedDevice?: boolean; live?: boolean;
          value?: { on?: boolean; devices?: number }; sent?: number } | null };
      };
      // Switching off and the test need this device: never the account-wide forms (old apps send them without it). r4 원칙 7:
      // switching off names the subscription with its keys.
      if (body.kind === 'remove' ? !body.subscription : body.kind === 'test' && !body.endpoint) return fail('device-required', 400);
      // r4 원칙 7 (Codex r3 추가 4): this device's own remove is taken with the preview off too (signing out after the preview
      // was turned off still cleans up). The database does not check the preview for it either.
      if (body.kind !== 'remove') {
        const account = await call('/rest/v1/rpc/flowme_tu_open_v1', {});
        if (!(account.data?.ok === true && previewFromSettings((account.data.value as { settings?: TuJsonObject } | undefined)?.settings ?? null)))
          return new Response(null, { status: 404, headers });
      }
      if (body.kind === 'test') {
        if (!publicKey) return fail('not-configured', 503);
        // r2 (Codex P1-12): "device-test" is a mode the 11/23 function does not know (it answers invalid), so this route on
        // an old function never reaches its account-wide test. r5 원칙 7: the app goes in before the new function now; until
        // then the test answers not-ready and nothing is sent.
        const sent = await call('/functions/v1/morning-push', { mode: 'device-test', endpoint: body.endpoint, requestId: body.requestId });
        if (sent.data?.ok) return reply({ ok: true, value: { on: true, publicKey, sent: sent.data.sent ?? 0 } });
        return sent.data?.reason === 'invalid' ? fail('not-ready', 503) : fail(sent.data?.reason ?? 'unavailable', sent.status >= 500 ? 503 : 400);
      }
      const subscription = body.kind === 'set' || body.kind === 'remove' ? body.subscription : undefined;
      const endpoint = subscription ? subscription.endpoint : 'endpoint' in body ? body.endpoint : undefined;
      // 20261207120000: this device's own row (and its 시각 알림 consent); before it is applied, the 11/23 RPCs. An older
      // screen's set registers the device only; this screen's set (timed) says yes to 시각 알림 too (Codex r2 P1-1).
      const action = body.kind === 'set' && body.timed ? 'set-timed' : body.kind;
      let rpc = endpoint || body.kind === 'state' ? await call('/rest/v1/rpc/flowme_tu_alarm_device_v1', { action,
        sub: subscription ?? (endpoint ? { endpoint } : {}) }) : null;
      if (!rpc || rpc.status === 404) {
        // r4 원칙 7: no 11/23 remove (it cannot check the keys). r5 원칙 7: the app goes in before 03 (app → every device
        // opens it once → 03, Edge, switch); until 03 switching off and 시각 알림 consent answer not-ready (끄지 못했어요).
        if (body.kind === 'enable-timed' || body.kind === 'remove') return fail('not-ready', 503);
        rpc = body.kind === 'set' ? await call('/rest/v1/rpc/flowme_tu_push_set_v1', { sub: body.subscription })
          : await call('/rest/v1/rpc/flowme_tu_push_state_v1', { target: body.endpoint ?? null });
      }
      if (rpc.status === 404) return fail('not-ready', 503);
      // The database checks the preview flag too; a flag turned off there answers like a missing endpoint.
      if (rpc.data?.reason === 'not-enabled') return new Response(null, { status: 404, headers });
      if (rpc.data?.reason === 'endpoint-required') return fail('device-required', 400);
      if (!rpc.data?.ok) return fail(rpc.data?.reason ?? 'unavailable', rpc.data?.reason === 'invalid' ? 400 : 503);
      const timedDevice = typeof rpc.data.timedDevice === 'boolean' ? { timedDevice: rpc.data.timedDevice } : {};
      const live = typeof rpc.data.live === 'boolean' ? { live: rpc.data.live } : {};
      return reply({ ok: true, value: { on: !!(rpc.data.on ?? rpc.data.value?.on), publicKey, ...timedDevice, ...live } });
    } catch (e) {
      return (e as { reason?: string }).reason === 'unauthenticated' ? fail('unauthenticated', 401) : fail('unavailable', 503);
    }
  };
}
