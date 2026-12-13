import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { SPLIT_AI_PROMPT, maskContacts, needsSplit, numberedText, readRanges, splitSentences } from '../flow/split-ai';
import cases from './__fixtures__/split-ai-ko.json';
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
// The response may legitimately match a numbered example. No example (or answer) belongs in the log.
const promptLines = SPLIT_AI_PROMPT.split('\n');
const sensitive = [key, '합성 예약', '010-1234-5678', 'qa+trip@example.invalid', '출발 12/20',
  ...promptLines.filter(line => !line.startsWith('[['))];

function checkPrivacy(t: TestContext) {
  const logs: string[] = [];
  for (const method of ['info', 'log', 'warn', 'error', 'debug'] as const)
    t.mock.method(console, method, (...args: unknown[]) => logs.push(...args.map(value => typeof value === 'string' ? value : JSON.stringify(value))));
  return async (response: Response, expected: unknown) => {
    const body = await response.text();
    const output = [body, ...response.headers.values(), ...logs].join('\n');
    assert.ok(!sensitive.some(value => output.includes(value)), 'no key or input in response, headers or console');
    assert.ok(![answer, ...promptLines].some(value => logs.join('').includes(value)), 'no model answer or prompt in logs');
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(body), expected);
    return logs;
  };
}

function checkFailure(t: TestContext) {
  const check = checkPrivacy(t);
  let attempts = 0;
  return async (reply: Response | Error, cause?: string, reason = 'unavailable') => {
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls++;
      if (reply instanceof Error) throw reply;
      return reply;
    };
    const on = createPasteSplitHandler(keyed, { open: true, fetcher, now: () => 0, counter: new SplitCounter() });
    const logs = await check(await on(post()), { ok: false, reason });
    assert.equal(calls, 1);
    assert.equal(logs.length, ++attempts);
    assert.deepEqual(JSON.parse(logs.at(-1)!), {
      event: 'paste-split', ok: false, reason, ...(cause ? { cause } : {}), sentences: 3, ms: 0, provider: 'anthropic',
    });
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
  assert.ok(logs.every(line => !('cause' in JSON.parse(line))));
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
    model: 'claude-haiku-5-5', thinking: { type: 'disabled' }, max_tokens: 200, system: SPLIT_AI_PROMPT,
    messages: [{ role: 'user', content: '1| 합성 예약 [전화번호]\n2| 접수 [이메일]\n3| 출발 12/20' }],
  });
});

test('Haiku budgets for 50 three-digit ranges at the 2,000-character limit and accepts JSON whitespace', async t => {
  const check = checkPrivacy(t);
  const lines = Array<string>(200).fill('가'.repeat(10));
  const ranges = Array.from({ length: 50 }, (_, i) => [151 + i, 151 + i]);
  const raw = JSON.stringify(ranges).replaceAll(',', ', ');
  assert.equal(raw.length, 600);
  let budget = 0;
  const fetcher: typeof fetch = async (url, init) => {
    budget = (await new Request(url, init).json()).max_tokens;
    return Response.json(message(' \t\r\n' + raw + '\n'));
  };
  const on = createPasteSplitHandler(keyed, { open: true, fetcher, counter: new SplitCounter() });
  await check(await on(post(lines)), { ok: true, ranges, draft: true });
  assert.equal(budget, 640);
});

test('Haiku logs only a known stop reason, rejecting even a valid-looking partial answer', async t => {
  const fail = checkFailure(t);
  for (const stop of ['max_tokens', 'stop_sequence', 'tool_use', 'pause_turn', 'refusal', 'model_context_window_exceeded'])
    await fail(Response.json({ ...message(answer), stop_reason: stop }), 'stop-' + stop);
  for (const stop of [key, sensitive.join(' '), 'private_text', 'max_tokens\n' + answer])
    await fail(Response.json({ ...message(answer), stop_reason: stop }), 'stop-unknown');
});

test('Haiku logs block count or shape without accepting other blocks or malformed messages', async t => {
  const fail = checkFailure(t);
  const good = message(answer);
  await fail(Response.json({ ...good, content: [] }), 'shape-blocks-0');
  await fail(Response.json({ ...good, content: [...good.content, ...good.content] }), 'shape-blocks-2');
  await fail(Response.json({ ...good, content: [{ type: 'thinking', thinking: key }, ...good.content] }), 'shape-blocks-2');
  for (const body of [
    null, { ...good, type: 'error' }, { ...good, role: 'user' }, { ...good, stop_reason: [key] },
    { ...good, content: null }, { ...good, content: [{ type: 'tool_use', text: answer }] },
    { ...good, content: [{ type: 'text', text: ok.ranges }] },
  ]) await fail(Response.json(body), 'shape-type');
});

test('Haiku parse failures keep unavailable for invalid envelopes and unsplit for rejected ranges', async t => {
  const fail = checkFailure(t);
  await fail(new Response('{' + key), 'parse');
  for (const raw of ['[[1,2],]', '[[1,2],[2,3]]', '[[1,4]]', '\u00a0[[1,2]]', answer + key, '설명 ' + answer])
    await fail(Response.json(message(raw)), 'parse', 'unsplit');
});

test('one range covering 3+ sentences is unsplit without a retry, distinct from malformed JSON', async t => {
  const fail = checkFailure(t);
  await fail(Response.json(message(' \n[[1, 3]]\t')), 'single-range', 'unsplit');
});

test('synthetic Korean reference ranges round-trip through the masked request and response policy (no model)', async () => {
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length);
  for (const { id, text, expected, fallback } of cases) {
    const { sentences: lines, cut } = splitSentences(text);
    assert.ok(needsSplit(text, '2026-12-13') && !cut, id);
    assert.deepEqual(readRanges(expected, lines.length), expected, id);
    const requests: Request[] = [];
    const on = createPasteSplitHandler(keyed, {
      open: true, counter: new SplitCounter(), log: () => {},
      fetcher: async (url, init) => {
        requests.push(new Request(url, init));
        return Response.json(message(JSON.stringify(expected)));
      },
    });
    const reply = await (await on(post(lines.map(maskContacts)))).json();
    assert.equal(requests.length, 1, id);
    const { system, messages } = await requests[0].json();
    assert.equal(system, SPLIT_AI_PROMPT);
    assert.deepEqual(messages, [{ role: 'user', content: numberedText(lines) }], id);
    assert.deepEqual(reply, fallback ? { ok: false, reason: 'unsplit' } : { ok: true, ranges: expected, draft: true }, id);
  }
});

test('only a full single range of at least three sentences falls back, even at the input limit', async () => {
  let raw = '', calls = 0;
  const on = createPasteSplitHandler(local, {
    open: true, counter: new SplitCounter(), log: () => {},
    provider: { name: 'stub', async split() { calls++; return raw; } },
  });
  const send = async (n: number, ranges: readonly (readonly number[])[]) => {
    raw = JSON.stringify(ranges);
    return (await on(post(Array<string>(n).fill('문장.')))).json();
  };
  for (const [n, ranges] of [[2, [[1, 2]]], [4, [[1, 3]]], [4, [[2, 4]]], [4, [[1, 3], [4, 4]]]] as const)
    assert.deepEqual(await send(n, ranges), { ok: true, ranges, draft: true });
  assert.deepEqual(await send(200, [[1, 200]]), { ok: false, reason: 'unsplit' });
  assert.deepEqual(await send(3, [[1, 3]]), { ok: false, reason: 'limited' });
  assert.equal(calls, 5);
});

test('Haiku logs HTTP status and only recognized error types, never messages, arbitrary values or network details', async t => {
  const fail = checkFailure(t);
  const detail = sensitive.join(' ');
  for (const [status, type] of [
    [400, 'invalid_request_error'], [401, 'authentication_error'], [402, 'billing_error'], [403, 'permission_error'],
    [404, 'not_found_error'], [409, 'conflict_error'], [413, 'request_too_large'], [429, 'rate_limit_error'],
    [500, 'api_error'], [504, 'timeout_error'], [529, 'overloaded_error'],
  ] as const)
    await fail(Response.json({ error: { type, message: detail }, request_id: key }, { status }), `http-${status}-${type}`);
  for (const type of [undefined, null, ['api_error'], { type: key }, key, detail, 'private_text_error', 'api_error\n' + answer])
    await fail(Response.json({ error: { type, message: detail } }, { status: 500 }), 'http-500');
  await fail(new Response(detail, { status: 502 }), 'http-502');
  await fail(new Error(detail, { cause: detail }));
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
