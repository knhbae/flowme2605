import test from 'node:test';
import assert from 'node:assert/strict';
import { TuMemoryBackend } from './memory-backend';
import { createTuPushHandler, memoryPush, validPushRequest, validSubscription } from './push-handler';
import { alphaWorkspaceRoute } from '../alpha-routes';

const preview = '00000000-0000-4000-8000-0000000000a1', plain = '00000000-0000-4000-8000-0000000000a2';
const env = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development', FLOWME_ALPHA_PUSH_PUBLIC_KEY: 'BPublicKeyForTests_' + 'A'.repeat(68) };
const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc-123', p256dh: 'B' + 'x'.repeat(86), auth: 'y'.repeat(22) };
function backend() {
  const db = new TuMemoryBackend([preview, plain]);
  for (const owner of [preview, plain]) db.installMigration(owner, { tasks: [], folders: [], dayRecords: [] }, 0, 1);
  db.accounts.get(preview)!.s3.set('preferences:account', { id: 'account', settings: { ui_preview: 'today-v4' }, seq: 0, updated_at: new Date().toISOString() } as never);
  return db;
}
const post = (owner: string, body: unknown) => new Request('http://127.0.0.1:3110/api/alpha/tasks/push', { method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.' + owner, host: '127.0.0.1:3110', origin: 'http://127.0.0.1:3110' }, body: JSON.stringify(body) });

test('push requests and subscriptions are checked before anything is saved', () => {
  assert.ok(validSubscription(sub));
  assert.ok(!validSubscription({ ...sub, endpoint: 'http://insecure.example/x' }));
  assert.ok(!validSubscription({ ...sub, p256dh: 'short' }));
  assert.ok(!validSubscription({ ...sub, extra: 1 }));
  assert.ok(validPushRequest({ kind: 'state' }) && validPushRequest({ kind: 'remove', endpoint: sub.endpoint }) && validPushRequest({ kind: 'test' }));
  // r4 원칙 7: switching off names the whole subscription.
  assert.ok(validPushRequest({ kind: 'remove', subscription: sub }));
  assert.ok(!validPushRequest({ kind: 'remove', subscription: { ...sub, auth: 'x' } }) && !validPushRequest({ kind: 'remove', subscription: sub, endpoint: sub.endpoint }));
  assert.ok(!validPushRequest({ kind: 'test', endpoint: sub.endpoint }) && !validPushRequest({ kind: 'set' }) && !validPushRequest({ kind: 'other' }));
  // 시각 알림 1단계: the device test carries its request id; the consent names its device.
  assert.ok(validPushRequest({ kind: 'test', endpoint: sub.endpoint, requestId: '0f8c2a1e-5b7d-4c3e-9a10-123456789abc' }));
  for (const bad of ['short', 'has space here', 'x'.repeat(65), 'semi;colon1'])
    assert.ok(!validPushRequest({ kind: 'test', endpoint: sub.endpoint, requestId: bad }), bad);
  assert.ok(!validPushRequest({ kind: 'test', requestId: 'abcdefgh1' }));
  assert.ok(validPushRequest({ kind: 'enable-timed', endpoint: sub.endpoint }));
  assert.ok(!validPushRequest({ kind: 'enable-timed' }) && !validPushRequest({ kind: 'enable-timed', endpoint: 'http://x.example/1' }));
});

test('시각 알림 1단계: a device switched on takes 시각 알림 too; an older device says yes with enable-timed', async () => {
  memoryPush().subs.clear(); memoryPush().timed?.clear();
  const db = backend(), handle = createTuPushHandler(env, fetch, db);
  const value = async (body: unknown) => ((await (await handle(post(preview, body))).json()) as { value: { on: boolean; timedDevice?: boolean; live?: boolean } }).value;
  // r2 (Codex P1-1): an older screen's set (아침 요약 받기) registers the device only; only this screen's set says yes to 시각 알림.
  assert.ok(validPushRequest({ kind: 'set', subscription: sub, timed: true }) && !validPushRequest({ kind: 'set', subscription: sub, timed: false }));
  assert.deepEqual(await value({ kind: 'set', subscription: sub }), { on: true, publicKey: env.FLOWME_ALPHA_PUSH_PUBLIC_KEY, timedDevice: false, live: true });
  assert.deepEqual(await value({ kind: 'set', subscription: sub, timed: true }), { on: true, publicKey: env.FLOWME_ALPHA_PUSH_PUBLIC_KEY, timedDevice: true, live: true });
  // Saving the same device again from an older screen keeps the consent it has.
  assert.equal((await value({ kind: 'set', subscription: sub })).timedDevice, true);
  // A device registered before 20261207120000 (morning only).
  memoryPush().timed!.delete(sub.endpoint);
  assert.equal((await value({ kind: 'state', endpoint: sub.endpoint })).timedDevice, false);
  assert.equal((await value({ kind: 'enable-timed', endpoint: sub.endpoint })).timedDevice, true);
  assert.equal((await value({ kind: 'state', endpoint: sub.endpoint })).timedDevice, true);
  // Off: neither, and enable-timed cannot bring back a device that is not there.
  await value({ kind: 'remove', subscription: sub });
  assert.deepEqual(await value({ kind: 'enable-timed', endpoint: sub.endpoint }), { on: false, publicKey: env.FLOWME_ALPHA_PUSH_PUBLIC_KEY, timedDevice: false, live: true });
  assert.equal(memoryPush().timed!.has(sub.endpoint), false);
  // r2 (P1-8): the new schedule's switch reaches the screen (off: 준비 중).
  memoryPush().live = false;
  try { assert.equal((await value({ kind: 'state' })).live, false); } finally { delete memoryPush().live; }
});

test('r2: the real route asks for 시각 알림 consent only on this screen\'s set, passes live, and tests with device-test (Codex P1-1, P1-8, P1-12)', async () => {
  const realEnv = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_ENABLED: 'development-only', FLOWME_ALPHA_STAGE: 'test', FLOWME_ALPHA_PROJECT_REF: 'wkmzcxpnojobxrgebapw',
    FLOWME_ALPHA_SUPABASE_URL: 'https://wkmzcxpnojobxrgebapw.supabase.co', FLOWME_ALPHA_PUBLISHABLE_KEY: 'sb_publishable_flowme_synthetic_qa',
    FLOWME_ALPHA_REDIRECT_URL: 'http://localhost:3104/auth/callback', FLOWME_ALPHA_PUSH_PUBLIC_KEY: env.FLOWME_ALPHA_PUSH_PUBLIC_KEY };
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let edge: { status: number; body: unknown } = { status: 200, body: { ok: true, sent: 1 } };
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(realEnv.FLOWME_ALPHA_SUPABASE_URL, ''), body = JSON.parse(String(init?.body ?? '{}'));
    calls.push({ path, body });
    if (path === '/rest/v1/rpc/flowme_tu_open_v1') return Response.json({ ok: true, value: { settings: { ui_preview: 'today-v4' } } });
    if (path === '/rest/v1/rpc/flowme_tu_alarm_device_v1') return Response.json({ ok: true, on: body.action !== 'state' || !!(body.sub as { endpoint?: string }).endpoint, timedDevice: body.action === 'set-timed', live: false });
    if (path === '/functions/v1/morning-push') return Response.json(edge.body, { status: edge.status });
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  const handle = createTuPushHandler(realEnv, fetcher);
  const call = async (body: unknown) => {
    const res = await handle(new Request('http://localhost:3104/api/alpha/tasks/push', { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 'r'.repeat(40), origin: 'http://localhost:3104' }, body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() as { ok: boolean; reason?: string; value?: { timedDevice?: boolean; live?: boolean; on: boolean } } };
  };
  const device = () => calls.filter(c => c.path.endsWith('flowme_tu_alarm_device_v1')).at(-1)!.body;
  // An older screen's 아침 요약 받기 (no timed): the device is registered, 시각 알림 is not agreed to.
  assert.equal((await call({ kind: 'set', subscription: sub })).body.value?.timedDevice, false);
  assert.equal(device().action, 'set');
  assert.equal((await call({ kind: 'set', subscription: sub, timed: true })).body.value?.timedDevice, true);
  assert.equal(device().action, 'set-timed');
  // A browser with no subscription still learns whether the new schedule is on.
  const state = await call({ kind: 'state' });
  assert.deepEqual([state.body.value?.on, state.body.value?.live, device().action, device().sub], [false, false, 'state', {}]);
  const test = { kind: 'test', endpoint: sub.endpoint, requestId: 'req-0001-abcd' };
  assert.equal((await call(test)).body.ok, true);
  assert.deepEqual(calls.at(-1)!.body, { mode: 'device-test', endpoint: sub.endpoint, requestId: 'req-0001-abcd' });
  // The 11/23 function does not know device-test: refused as not ready, never an account-wide send.
  edge = { status: 400, body: { ok: false, reason: 'invalid' } };
  assert.deepEqual(await call(test), { status: 503, body: { ok: false, reason: 'not-ready' } });
});

test('the morning switch saves and removes this browser\'s subscription (preview accounts only)', async () => {
  memoryPush().subs.clear();
  const db = backend(), handle = createTuPushHandler(env, fetch, db);
  const json = async (r: Response) => ({ status: r.status, body: r.status === 404 ? null : await r.json() });
  assert.deepEqual(await json(await handle(post(preview, { kind: 'state' }))), { status: 200, body: { ok: true, value: { on: false, publicKey: env.FLOWME_ALPHA_PUSH_PUBLIC_KEY, timedDevice: false, live: true } } });
  const test = { kind: 'test', endpoint: sub.endpoint, requestId: 'req-0001-abcd' };
  assert.equal((await json(await handle(post(preview, test)))).body.reason, 'no-subscription');
  assert.equal((await json(await handle(post(preview, { kind: 'set', subscription: sub })))).body.value.on, true);
  assert.equal((await json(await handle(post(preview, { kind: 'state', endpoint: sub.endpoint })))).body.value.on, true);
  assert.equal((await json(await handle(post(preview, test)))).body.value.sent, 1);
  // 시각 알림 1단계: the test and switching off need this device (an old app's account-wide forms are refused, not run).
  assert.equal((await json(await handle(post(preview, { kind: 'test' })))).body.reason, 'device-required');
  assert.equal((await json(await handle(post(preview, { kind: 'remove' })))).body.reason, 'device-required');
  assert.equal(memoryPush().subs.get(preview)?.size, 1, 'the endpoint-less remove did not clear every device');
  assert.equal(memoryPush().tests.at(-1)?.requestId, 'req-0001-abcd');
  // r4 원칙 7: an endpoint-only remove (an older app) is refused, not run.
  assert.equal((await json(await handle(post(preview, { kind: 'remove', endpoint: sub.endpoint })))).body.reason, 'device-required');
  assert.equal((await json(await handle(post(preview, { kind: 'remove', subscription: sub })))).body.value.on, false);
  assert.equal(memoryPush().subs.get(preview)?.size, 0);
  // Without the preview flag the endpoint does not exist for that account.
  assert.equal((await handle(post(plain, { kind: 'set', subscription: sub }))).status, 404);
  assert.equal(memoryPush().subs.get(plain), undefined);
  // A real-backend token never reaches the synthetic store, and bad bodies are refused.
  assert.equal((await handle(new Request('http://127.0.0.1:3110/api/alpha/tasks/push', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 'x'.repeat(40), host: '127.0.0.1:3110' }, body: '{"kind":"state"}' }))).status, 401);
  assert.equal((await handle(post(preview, { kind: 'set', subscription: { ...sub, endpoint: 'http://x.example/1' } }))).status, 400);
});

test('r4 원칙 7 (Codex r3 새 위험 2, 추가 4): off deletes only that subscription, and is taken with the preview off', async () => {
  memoryPush().subs.clear(); memoryPush().timed?.clear();
  const db = backend(), handle = createTuPushHandler(env, fetch, db);
  const off = async (owner: string, body: unknown) => { const r = await handle(post(owner, body)); return { status: r.status, body: r.status === 404 ? null : await r.json() as { ok: boolean; reason?: string; value?: { on: boolean } } }; };
  await handle(post(preview, { kind: 'set', subscription: sub, timed: true }));
  // The same endpoint got new keys (switched on again) before a late off arrived: the late off deletes nothing.
  const renewed = { ...sub, p256dh: 'C' + 'z'.repeat(86), auth: 'w'.repeat(22) };
  await handle(post(preview, { kind: 'set', subscription: renewed, timed: true }));
  assert.deepEqual((await off(preview, { kind: 'remove', subscription: sub })).body?.value?.on, true);
  assert.deepEqual(memoryPush().subs.get(preview)?.get(sub.endpoint), renewed);
  assert.equal(memoryPush().timed!.has(sub.endpoint), true);
  // The preview is turned off, then this browser signs out: its own off is still taken.
  (db as unknown as { accounts: Map<string, { s3: Map<string, unknown> }> }).accounts.get(preview)!.s3
    .set('preferences:account', { id: 'account', settings: {}, seq: 1, updated_at: new Date().toISOString() });
  assert.equal((await handle(post(preview, { kind: 'state', endpoint: sub.endpoint }))).status, 404, 'other kinds still need the preview');
  assert.deepEqual(await off(preview, { kind: 'remove', subscription: renewed }), { status: 200, body: { ok: true, value: { on: false, publicKey: env.FLOWME_ALPHA_PUSH_PUBLIC_KEY, timedDevice: false, live: true } } });
  assert.equal(memoryPush().subs.get(preview)?.size, 0);
  assert.equal(memoryPush().timed!.has(sub.endpoint), false);

  // The real route: no preview read for remove, the keys go to the database, and no 11/23 fallback.
  const realEnv = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_ENABLED: 'development-only', FLOWME_ALPHA_STAGE: 'test', FLOWME_ALPHA_PROJECT_REF: 'wkmzcxpnojobxrgebapw',
    FLOWME_ALPHA_SUPABASE_URL: 'https://wkmzcxpnojobxrgebapw.supabase.co', FLOWME_ALPHA_PUBLISHABLE_KEY: 'sb_publishable_flowme_synthetic_qa',
    FLOWME_ALPHA_REDIRECT_URL: 'http://localhost:3104/auth/callback', FLOWME_ALPHA_PUSH_PUBLIC_KEY: env.FLOWME_ALPHA_PUSH_PUBLIC_KEY };
  const paths: string[] = [], bodies: unknown[] = [];
  let installed = true;
  const real = createTuPushHandler(realEnv, (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(realEnv.FLOWME_ALPHA_SUPABASE_URL, ''); paths.push(path); bodies.push(JSON.parse(String(init?.body ?? '{}')));
    if (path === '/rest/v1/rpc/flowme_tu_open_v1') return Response.json({ ok: true, value: { settings: {} } });
    if (path === '/rest/v1/rpc/flowme_tu_alarm_device_v1' && installed) return Response.json({ ok: true, on: false, timedDevice: false, live: true });
    return new Response(null, { status: 404 });
  }) as typeof fetch);
  const send = async (body: unknown) => {
    const res = await real(new Request('http://localhost:3104/api/alpha/tasks/push', { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 'r'.repeat(40), origin: 'http://localhost:3104' }, body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() as { ok: boolean; reason?: string } };
  };
  assert.equal((await send({ kind: 'remove', subscription: sub })).body.ok, true);
  assert.deepEqual([paths, bodies], [['/rest/v1/rpc/flowme_tu_alarm_device_v1'], [{ action: 'remove', sub }]]);
  assert.deepEqual(await send({ kind: 'remove', endpoint: sub.endpoint }), { status: 400, body: { ok: false, reason: 'device-required' } });
  installed = false; paths.length = 0;
  assert.deepEqual(await send({ kind: 'remove', subscription: sub }), { status: 503, body: { ok: false, reason: 'not-ready' } });
  assert.deepEqual(paths, ['/rest/v1/rpc/flowme_tu_alarm_device_v1'], 'never the 11/23 endpoint-only remove');
});

test('only from=morning opens the new screen; any other "from" keeps the old route (QA P3)', () => {
  assert.deepEqual(alphaWorkspaceRoute('/alpha', new URLSearchParams('from=morning'), true), { kind: 'rewrite', pathname: '/alpha/tu' });
  assert.deepEqual(alphaWorkspaceRoute('/alpha', new URLSearchParams('from=morning&task=t1'), true), { kind: 'rewrite', pathname: '/alpha/tu' });
  for (const q of ['from=campaign', 'from=', 'from=morning&from=morning', 'nope=1'])
    assert.deepEqual(alphaWorkspaceRoute('/alpha', new URLSearchParams(q), true), { kind: 'redirect', pathname: '/alpha/old', status: 307 }, q);
});

test('subscriptions only to known push services, and one account per browser endpoint (QA P1-3, P2)', async () => {
  memoryPush().subs.clear();
  const other = '00000000-0000-4000-8000-0000000000a3';
  const db = new TuMemoryBackend([preview, other]);
  for (const owner of [preview, other]) {
    db.installMigration(owner, { tasks: [], folders: [], dayRecords: [] }, 0, 1);
    db.accounts.get(owner)!.s3.set('preferences:account', { id: 'account', settings: { ui_preview: 'today-v4' }, seq: 0, updated_at: new Date().toISOString() } as never);
  }
  const handle = createTuPushHandler(env, fetch, db);
  assert.equal((await handle(post(preview, { kind: 'set', subscription: { ...sub, endpoint: 'https://push.example.org/send/1' } }))).status, 400);
  assert.equal((await handle(post(preview, { kind: 'set', subscription: sub }))).status, 200);
  // Another account turns the switch on in the same browser: the endpoint is now only theirs.
  assert.equal((await handle(post(other, { kind: 'set', subscription: sub }))).status, 200);
  assert.equal(memoryPush().subs.get(preview)?.has(sub.endpoint), false);
  assert.equal(memoryPush().subs.get(other)?.has(sub.endpoint), true);
  assert.equal(((await (await handle(post(preview, { kind: 'state', endpoint: sub.endpoint }))).json()) as { value: { on: boolean } }).value.on, false);
});
