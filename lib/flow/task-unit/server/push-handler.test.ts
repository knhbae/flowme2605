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
  assert.ok(!validPushRequest({ kind: 'test', endpoint: sub.endpoint }) && !validPushRequest({ kind: 'set' }) && !validPushRequest({ kind: 'other' }));
});

test('the morning switch saves and removes this browser\'s subscription (preview accounts only)', async () => {
  memoryPush().subs.clear();
  const db = backend(), handle = createTuPushHandler(env, fetch, db);
  const json = async (r: Response) => ({ status: r.status, body: r.status === 404 ? null : await r.json() });
  assert.deepEqual(await json(await handle(post(preview, { kind: 'state' }))), { status: 200, body: { ok: true, value: { on: false, publicKey: env.FLOWME_ALPHA_PUSH_PUBLIC_KEY } } });
  assert.equal((await json(await handle(post(preview, { kind: 'test' })))).body.reason, 'no-subscription');
  assert.equal((await json(await handle(post(preview, { kind: 'set', subscription: sub })))).body.value.on, true);
  assert.equal((await json(await handle(post(preview, { kind: 'state', endpoint: sub.endpoint })))).body.value.on, true);
  assert.equal((await json(await handle(post(preview, { kind: 'test' })))).body.value.sent, 1);
  assert.equal((await json(await handle(post(preview, { kind: 'remove', endpoint: sub.endpoint })))).body.value.on, false);
  assert.equal(memoryPush().subs.get(preview)?.size, 0);
  // Without the preview flag the endpoint does not exist for that account.
  assert.equal((await handle(post(plain, { kind: 'set', subscription: sub }))).status, 404);
  assert.equal(memoryPush().subs.get(plain), undefined);
  // A real-backend token never reaches the synthetic store, and bad bodies are refused.
  assert.equal((await handle(new Request('http://127.0.0.1:3110/api/alpha/tasks/push', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 'x'.repeat(40), host: '127.0.0.1:3110' }, body: '{"kind":"state"}' }))).status, 401);
  assert.equal((await handle(post(preview, { kind: 'set', subscription: { ...sub, endpoint: 'http://x.example/1' } }))).status, 400);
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
