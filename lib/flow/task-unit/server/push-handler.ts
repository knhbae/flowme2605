// /api/alpha/tasks/push — the morning summary switch (step 1, approved 11/23). Preview accounts only (their own
// settings.ui_preview, read on the server). Real backend: the flowme_tu_push_* RPCs and the morning-push Edge Function.
// Synthetic backend (FLOWME_ALPHA_TU_BACKEND=memory, local only): an in-memory list, and a test send that is recorded.
// 시각 알림 1단계 (12/7): switching off and the test act on this device only. A request without this device's endpoint
// answers 'device-required' and never reaches the account-wide RPCs (an old app that lost its subscription used to remove
// every device of the account). set · state · remove · enable-timed go through flowme_tu_alarm_device_v1 (20261207120000),
// falling back to the 11/23 RPCs while that function is not there yet (PostgREST 404).
import { readAlphaAuthConfig } from '../../integrated-poc/alpha-auth/config';
import { alphaRequestOrigin } from '../../integrated-poc/alpha-server/request-origin';
import { previewFromSettings } from '../compute/today-v4';
import type { TuJsonObject } from '../model/types';
import { localFixtureOrigin } from './tasks-handler';
import type { TuMemoryBackend } from './memory-backend';

type Env = Record<string, string | undefined>;
export type PushSubscriptionJson = { endpoint: string; p256dh: string; auth: string };
export type PushRequest = { kind: 'state'; endpoint?: string } | { kind: 'set'; subscription: PushSubscriptionJson } |
  { kind: 'remove'; endpoint?: string } | { kind: 'test'; endpoint?: string; requestId?: string } | { kind: 'enable-timed'; endpoint: string };
/** timedDevice: this device also takes 시각 있는 할 일 pushes (tu_push_v1.alarm_timed_enabled); absent before 20261207120000. */
export type PushReply = { ok: true; value: { on: boolean; publicKey: string | null; sent?: number; timedDevice?: boolean } } | { ok: false; reason: string };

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
    case 'state': case 'remove': return (keys === 'kind' || keys === 'endpoint,kind') && endpoint(r.endpoint);
    case 'set': return keys === 'kind,subscription' && validSubscription(r.subscription);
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
  timed?: Set<string> };
export function memoryPush(): MemoryPush {
  const g = globalThis as typeof globalThis & { flowmeTuSyntheticPush?: MemoryPush };
  return g.flowmeTuSyntheticPush ??= { subs: new Map(), tests: [] };
}
export function memoryPushReply(owner: string, body: PushRequest, publicKey: string | null): PushReply {
  const store = memoryPush(), mine = store.subs.get(owner) ?? new Map<string, PushSubscriptionJson>(), timed = store.timed ??= new Set();
  const on = (endpoint?: string) => endpoint ? mine.has(endpoint) : mine.size > 0;
  const state = (endpoint?: string): PushReply => ({ ok: true, value: { on: on(endpoint), publicKey, ...(endpoint ? { timedDevice: mine.has(endpoint) && timed.has(endpoint) } : {}) } });
  if (body.kind === 'set') {
    // One owner per endpoint: a browser that another account used is now this account's.
    for (const [other, subs] of store.subs) if (other !== owner) subs.delete(body.subscription.endpoint);
    mine.delete(body.subscription.endpoint); mine.set(body.subscription.endpoint, body.subscription);
    while (mine.size > 5) { const first = mine.keys().next().value!; mine.delete(first); timed.delete(first); }
    store.subs.set(owner, mine); timed.add(body.subscription.endpoint);
    return state(body.subscription.endpoint);
  }
  if (body.kind === 'remove') {
    if (!body.endpoint) return { ok: false, reason: 'device-required' };
    if (mine.delete(body.endpoint)) timed.delete(body.endpoint);
    store.subs.set(owner, mine);
    return state(body.endpoint);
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
    const publicKey = env.FLOWME_ALPHA_PUSH_PUBLIC_KEY && key.test(env.FLOWME_ALPHA_PUSH_PUBLIC_KEY) ? env.FLOWME_ALPHA_PUSH_PUBLIC_KEY : null;
    try {
      if (memory && fixture) {
        const repo = local ?? (await import('./memory-backend')).localTuBackend;
        const opened = repo.handle(fixture[1], { kind: 'open' });
        const settings = opened.ok && opened.value && 'settings' in opened.value ? opened.value.settings : null;
        if (!previewFromSettings(settings as TuJsonObject | null)) return new Response(null, { status: 404, headers });
        const out = memoryPushReply(fixture[1], body, publicKey);
        return reply(out, out.ok ? 200 : 400);
      }
      const signal = AbortSignal.timeout(20_000);
      const call = async (path: string, payload: object) => {
        const res = await fetcher(config!.url + path, { method: 'POST', cache: 'no-store', redirect: 'error', signal,
          headers: { apikey: config!.publishableKey, Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (res.status === 401 || res.status === 403) throw Object.assign(new Error('unauthenticated'), { reason: 'unauthenticated' });
        const data: unknown = await res.json().catch(() => null);
        return { status: res.status, data: data as { ok?: boolean; reason?: string; on?: boolean; timedDevice?: boolean;
          value?: { on?: boolean; devices?: number }; sent?: number } | null };
      };
      // Switching off and the test need this device: never the account-wide forms (old apps send them without it).
      if ((body.kind === 'remove' || body.kind === 'test') && !body.endpoint) return fail('device-required', 400);
      const account = await call('/rest/v1/rpc/flowme_tu_open_v1', {});
      if (!(account.data?.ok === true && previewFromSettings((account.data.value as { settings?: TuJsonObject } | undefined)?.settings ?? null)))
        return new Response(null, { status: 404, headers });
      if (body.kind === 'test') {
        if (!publicKey) return fail('not-configured', 503);
        const sent = await call('/functions/v1/morning-push', { mode: 'test', endpoint: body.endpoint, requestId: body.requestId });
        return sent.data?.ok ? reply({ ok: true, value: { on: true, publicKey, sent: sent.data.sent ?? 0 } })
          : fail(sent.data?.reason ?? 'unavailable', sent.status >= 500 ? 503 : 400);
      }
      const endpoint = body.kind === 'set' ? body.subscription.endpoint : body.endpoint;
      // 20261207120000: this device's own row (and its 시각 알림 consent); before it is applied, the 11/23 RPCs.
      let rpc = endpoint ? await call('/rest/v1/rpc/flowme_tu_alarm_device_v1', { action: body.kind,
        sub: body.kind === 'set' ? body.subscription : { endpoint } }) : null;
      if (!rpc || rpc.status === 404) {
        if (body.kind === 'enable-timed') return fail('not-ready', 503);
        rpc = body.kind === 'set' ? await call('/rest/v1/rpc/flowme_tu_push_set_v1', { sub: body.subscription })
          : body.kind === 'remove' ? await call('/rest/v1/rpc/flowme_tu_push_remove_v1', { target: body.endpoint })
          : await call('/rest/v1/rpc/flowme_tu_push_state_v1', { target: body.endpoint ?? null });
      }
      if (rpc.status === 404) return fail('not-ready', 503);
      // The database checks the preview flag too; a flag turned off there answers like a missing endpoint.
      if (rpc.data?.reason === 'not-enabled') return new Response(null, { status: 404, headers });
      if (rpc.data?.reason === 'endpoint-required') return fail('device-required', 400);
      if (!rpc.data?.ok) return fail(rpc.data?.reason ?? 'unavailable', rpc.data?.reason === 'invalid' ? 400 : 503);
      const timedDevice = typeof rpc.data.timedDevice === 'boolean' ? { timedDevice: rpc.data.timedDevice } : {};
      return reply({ ok: true, value: { on: !!(rpc.data.on ?? rpc.data.value?.on), publicKey, ...timedDevice } });
    } catch (e) {
      return (e as { reason?: string }).reason === 'unauthenticated' ? fail('unauthenticated', 401) : fail('unavailable', 503);
    }
  };
}
