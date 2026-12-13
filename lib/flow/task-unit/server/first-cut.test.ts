import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { ALPHA_ENVIRONMENT_POLICY } from '../../integrated-poc/alpha-persistence/environment';
import { canReview, closedCut } from '../flow/first-cut';
import { createFirstCutHandler, firstCut } from './first-cut';
import { createFlowNotesHandler } from './flow-notes-handler';
import { createPasteSplitHandler, validSplitBody, type SplitProvider } from './split-ai-handler';

const project = ALPHA_ENVIRONMENT_POLICY.developmentProject;
const origin = 'http://localhost:3104';
const env = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved',
  FLOWME_ALPHA_ENABLED: 'development-only', FLOWME_ALPHA_STAGE: 'development', FLOWME_ALPHA_PROJECT_REF: project,
  FLOWME_ALPHA_SUPABASE_URL: 'https://' + project + '.supabase.co', FLOWME_ALPHA_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  FLOWME_ALPHA_REDIRECT_URL: origin + '/auth/callback' };
const bearer = 'Bearer ' + randomUUID();
const flow = 'flow-' + randomUUID();
const request = (body: object, token = bearer) => new Request(origin + '/api/alpha/first-cut', {
  method: 'POST', headers: { origin, 'Content-Type': 'application/json', ...(token && { Authorization: token }) },
  body: JSON.stringify(body),
});

test('account, visitor and operator are separate. No switch response cache or owner chosen by request', async () => {
  let enabled = false, operator = false, calls = 0;
  const fetcher: typeof fetch = async (url, init) => {
    assert.ok(String(url).endsWith('/flowme_tu_firstcut_v1'));
    assert.equal(init?.cache, 'no-store');
    const { scope, target } = JSON.parse(String(init!.body));
    const auth = new Headers(init?.headers).get('authorization');
    calls++;
    if (scope === 'status') return Response.json(operator ? { enabled, ai: false, invited: 1, hidden: true } : null);
    if (scope === 'flow') {
      assert.equal(auth, null);
      return Response.json({ ...closedCut, visitor: enabled && target === flow });
    }
    assert.equal(auth, bearer);
    assert.equal(target, null);
    return Response.json({ ...closedCut, received: enabled ? [flow] : [] });
  };
  const handler = createFirstCutHandler(env, fetcher);
  const account = async () => (await handler(request({ kind: 'account', owner: randomUUID(), creator: true }))).json();
  assert.equal((await account()).creator, false);
  enabled = true;
  const got = await account();
  assert.equal(got.creator, false);
  assert.ok(canReview(got, flow));
  assert.ok(!canReview(got, 'flow-' + randomUUID()));
  assert.equal((await (await handler(request({ kind: 'flow', flowId: flow }, ''))).json()).visitor, true);
  assert.equal((await handler(request({ kind: 'status' }))).status, 404);
  operator = true;
  assert.deepEqual(await (await handler(request({ kind: 'status' }))).json(), { enabled, ai: false, invited: 1 });
  enabled = false;
  assert.equal((await account()).received.length, 0);
  assert.equal(calls, 6);
  assert.deepEqual(await firstCut({ ...env, VERCEL_ENV: 'preview' }, fetcher, bearer), closedCut);
  assert.deepEqual(await firstCut(env, async () => { throw Error('offline'); }, bearer), closedCut);
  assert.deepEqual(await firstCut(env, async () => Response.json({ creator: true }), bearer), closedCut);
});

test('repeat permission follows the current account only and is not implied by AI or supplied by the client', async () => {
  let allowed = true, checks = 0;
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url).endsWith('/flowme_tu_firstcut_v1')) {
      return Response.json({ ...closedCut, creator: true, ai: true });
    }
    checks++;
    assert.ok(String(url).endsWith('/flowme_tu_repeat_scope_enabled_v1'));
    assert.equal(new Headers(init?.headers).get('authorization'), bearer);
    assert.equal(init?.body, '{}');
    return Response.json(allowed);
  };
  const account = () => request({kind:'account', repeatScope:true, owner:randomUUID()});
  const on = createFirstCutHandler({...env, NEXT_PUBLIC_REPEAT_SCOPE:'on'}, fetcher);
  assert.equal((await (await createFirstCutHandler(env,fetcher)(account())).json()).repeatScope, undefined);
  assert.equal((await (await on(request({kind:'flow',flowId:flow},''))).json()).repeatScope, undefined);
  assert.equal(checks, 0);
  assert.equal((await (await on(account())).json()).repeatScope, true);
  allowed = false;
  const after = await (await on(account())).json();
  assert.equal(after.repeatScope, undefined);
  assert.equal(after.ai, true);
  assert.equal(checks, 2);
});

test('public and maker operations reject closed addresses and stale tabs before the notes RPC', async () => {
  let enabled = true, creator = false;
  const writes: string[] = [];
  const handler = createFlowNotesHandler(env, async (url, init) => {
    const fn = String(url).split('/').pop()!;
    if (fn === 'flowme_tu_firstcut_v1') return Response.json({ ...closedCut, creator: enabled && creator,
      visitor: enabled && JSON.parse(String(init?.body)).target === flow });
    writes.push(fn);
    return Response.json({ ok: true });
  });
  const pub = { kind: 'public', flowId: flow };
  const maker = { kind: 'maker.hidden', flowId: flow };
  assert.equal((await handler(request(pub, ''))).status, 200);
  assert.equal((await handler(request({ ...pub, flowId: 'flow-' + randomUUID() }))).status, 404);
  assert.equal((await handler(request(maker))).status, 404);
  creator = true;
  assert.equal((await handler(request(maker))).status, 200);
  enabled = false;
  for (const x of [pub, maker, { kind: 'follow', flowId: flow, counted: true, finished: null }]) {
    assert.equal((await handler(request(x))).status, 404);
  }
  assert.deepEqual(writes, ['flowme_tu_flow_notes_public_v1', 'flowme_tu_flow_maker_hidden_v1']);
});

test('two instances share five reservations. No ownership, disabled AI or unavailable quota never calls the model', async () => {
  const id = randomUUID(), sentences = ['합성 첫 문장', '합성 다음 문장'];
  let ai = false, creator = true, quota = 0, calls = 0, available = true;
  const provider: SplitProvider = { name: 'mock', async split() { calls++; return '[[1,1],[2,2]]'; } };
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(new Headers(init?.headers).get('authorization'), bearer);
    if (String(url).endsWith('/user')) return Response.json({ id, is_anonymous: false });
    if (String(url).endsWith('/flowme_tu_firstcut_v1')) return Response.json({ ...closedCut, creator, ai });
    assert.ok(String(url).endsWith('/flowme_tu_firstcut_ai_take_v1'));
    assert.equal(init?.body, '{}');
    return available ? Response.json(++quota <= 5) : new Response(null, { status: 503 });
  };
  const instances = [0, 1].map(() => createPasteSplitHandler(env, { provider, fetcher, log: () => {} }));
  const post = (index = 0) => instances[index](request({ own: true, sentences }));
  assert.equal((await post()).status, 404);
  ai = true;
  creator = false;
  assert.equal((await post()).status, 404);
  creator = true;
  for (const body of [{ sentences }, { own: false, sentences }, { own: 'mine', sentences }, { own: true, sentences, owner: id }]) {
    assert.equal(validSplitBody(body), false);
    assert.equal((await instances[0](request(body))).status, 400);
  }
  available = false;
  assert.equal((await post()).status, 404);
  assert.equal(quota, 0);
  assert.equal(calls, 0);
  available = true;
  for (let i = 0; i < 5; i++) assert.equal((await (await post(i % 2)).json()).ok, true);
  assert.equal((await (await post(1)).json()).reason, 'limited');
  assert.equal(calls, 5);
});
