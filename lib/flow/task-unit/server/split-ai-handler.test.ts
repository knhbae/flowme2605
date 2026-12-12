import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { SPLIT_AI_PROMPT } from '../flow/split-ai';
import { createPasteSplitHandler, SplitCounter } from './split-ai-handler';

const key = randomUUID();
const local = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development' };
const keyed = { ...local, ANTHROPIC_API_KEY: key };
const sentences = ['합성 예약 010-1234-5678', '접수 qa+trip@example.invalid', '출발 12/20'];
const post = (lines = sentences) => new Request('http://localhost:3104/api/alpha/paste-split', {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.00000000-0000-4000-8000-0000000000c4' },
  body: JSON.stringify({ own: true, sentences: lines }),
});
const message = (text: string) => ({ type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] });
const ok = { ok: true, ranges: [[1, 2], [3, 3]], draft: true };
const answer = JSON.stringify(ok.ranges);
const sensitive = [key, '합성 예약', '010-1234-5678', 'qa+trip@example.invalid', '출발 12/20'];

function checkPrivacy(t: TestContext) {
  const logs: string[] = [];
  for (const method of ['info', 'log', 'warn', 'error', 'debug'] as const)
    t.mock.method(console, method, (...args: unknown[]) => logs.push(JSON.stringify(args)));
  return async (response: Response, expected: unknown) => {
    const body = await response.text();
    const output = [body, ...response.headers.values(), ...logs].join('\n');
    assert.ok(!sensitive.some(value => output.includes(value)), 'no key or input in response, headers or console');
    assert.ok(!logs.join('').includes(answer), 'no model answer in logs');
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(body), expected);
    return logs;
  };
}

test('off, missing key, or rejected request: no provider fetch; only local QA can use the fake', async t => {
  const check = checkPrivacy(t);
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; throw new Error('unexpected fetch'); };
  const opts = { open: true, fetcher, counter: new SplitCounter() };
  const off = await createPasteSplitHandler(keyed, { fetcher })(post());
  assert.equal(off.status, 404);
  assert.equal(await off.text(), '');
  for (const env of [local, { ...local, ANTHROPIC_API_KEY: '   ' }]) {
    await check(await createPasteSplitHandler(env, opts)(post()), { ok: true, ranges: [[1, 1], [2, 2], [3, 3]], draft: true });
  }
  for (const env of [{ ...local, VERCEL_ENV: 'production' }, { ...local, FLOWME_ALPHA_STAGE: 'production' }]) {
    await check(await createPasteSplitHandler(env, opts)(post()), { ok: false, reason: 'unavailable' });
  }
  const on = createPasteSplitHandler(keyed, opts);
  const anonymous = post();
  anonymous.headers.delete('authorization');
  assert.equal((await on(anonymous)).status, 401);
  assert.equal((await on(post(['가'.repeat(2001)]))).status, 400);
  assert.equal(calls, 0);
});

test('Haiku receives only the prompt and masked numbered sentences; the sixth attempt makes no request', async t => {
  const check = checkPrivacy(t);
  const requests: Request[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    requests.push(new Request(url, init));
    return Response.json({ ...message(answer), id: key });
  };
  const on = createPasteSplitHandler(keyed, { open: true, fetcher, counter: new SplitCounter() });
  for (let i = 0; i < 5; i++) await check(await on(post()), ok);
  const logs = await check(await on(post()), { ok: false, reason: 'limited' });
  assert.equal(logs.length, 6);
  assert.equal(requests.length, 5);
  const [request] = requests;
  assert.equal(request.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  assert.equal(request.cache, 'no-store');
  assert.deepEqual([...request.headers.keys()], ['anthropic-version', 'content-type', 'x-api-key']);
  assert.ok(request.headers.get('x-api-key') === key);
  assert.equal(request.headers.get('anthropic-version'), '2023-06-01');
  assert.equal(request.headers.get('content-type'), 'application/json');
  assert.deepEqual(await request.json(), {
    model: 'claude-haiku-5-5', max_tokens: 200, system: SPLIT_AI_PROMPT,
    messages: [{ role: 'user', content: '1| 합성 예약 [전화번호]\n2| 접수 [이메일]\n3| 출발 12/20' }],
  });
});

test('Haiku rejects malformed JSON, partial messages, extra blocks and invalid ranges without retrying', async t => {
  const check = checkPrivacy(t);
  const good = message(answer);
  const bad = [
    new Response('{'), Response.json(null), Response.json({ ...good, stop_reason: 'max_tokens' }),
    Response.json({ ...good, content: [...good.content, ...good.content] }),
    Response.json({ ...good, content: [{ type: 'tool_use', text: answer }] }),
    Response.json({ ...good, content: [{ type: 'text', text: ok.ranges }] }),
  ];
  for (const response of bad) {
    const on = createPasteSplitHandler(keyed, { open: true, fetcher: async () => response, counter: new SplitCounter() });
    await check(await on(post()), { ok: false, reason: 'unavailable' });
  }
  for (const raw of ['[[1,2],]', '[[1,2],[2,3]]', '[[1,4]]', '\u00a0[[1,2]]', answer + key, '설명 ' + answer]) {
    const on = createPasteSplitHandler(keyed, { open: true, fetcher: async () => Response.json(message(raw)), counter: new SplitCounter() });
    await check(await on(post()), { ok: false, reason: 'unsplit' });
  }
});

test('Haiku 429, 500 and network errors expose no upstream details and never retry or substitute the fake', async t => {
  const check = checkPrivacy(t);
  const detail = sensitive.join(' ');
  for (const status of [429, 500, 0]) {
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls++;
      if (!status) throw new Error(detail);
      return Response.json({ ...message(answer), error: detail }, { status });
    };
    const on = createPasteSplitHandler(keyed, { open: true, fetcher, counter: new SplitCounter() });
    await check(await on(post()), { ok: false, reason: 'unavailable' });
    assert.equal(calls, 1);
  }
});

test('the 10 s deadline reaches the Haiku fetch; abort details stay private', async t => {
  const check = checkPrivacy(t);
  const clock = new AbortController();
  let deadline = 0;
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { deadline = ms; return clock.signal; });
  const fetcher: typeof fetch = async (_url, init) => {
    clock.abort(new DOMException(sensitive.join(' '), 'TimeoutError'));
    init?.signal?.throwIfAborted();
    return Response.json(message(answer));
  };
  const on = createPasteSplitHandler(keyed, { open: true, fetcher, counter: new SplitCounter() });
  await check(await on(post()), { ok: false, reason: 'timeout' });
  assert.equal(deadline, 10_000);
});
