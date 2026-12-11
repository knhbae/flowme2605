// 부탁 링크 [했어요] 누른 수 세기 (12/10 사용자 "숫자만 세기 추가"; DB 20261210120000, applied in production 12/11). One rule: every ask
// link counts presses; the sender sees "했어요 ✓ · 날짜" or "했어요 N명 · 마지막 날짜"; only the time and an undo token's hash
// are kept; [되돌리기] takes back this browser's one press. All behind ASK_DONE_WRITE (on since next22). Synthetic names and links only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ALPHA_ENVIRONMENT_POLICY } from '../../../../lib/flow/integrated-poc/alpha-persistence/environment';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { ASK_DONE_WRITE, askDraft, seoulDay } from '../../../../lib/flow/task-unit/flow/ask';
import {
  ASK_DONE_COUNT_NOTE, ASK_DONE_MARK_KEY, askDoneLabel, askPressMessage, readAskMark, readDoneCounts, readPressReply,
  validPressRequest, writeAskMark,
} from '../../../../lib/flow/task-unit/flow/ask-done';
import type { FlowState } from '../../../../lib/flow/task-unit/flow/api';
import type { FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { createAskDoneHandler, withAskDone } from '../../../../lib/flow/task-unit/server/ask-done-handler';
import { createFlowHandler } from '../../../../lib/flow/task-unit/server/flow-handler';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';

const req = createRequire(__filename);
const cssProxy: Record<string, unknown> = new Proxy({}, { get: (_t, key) => (key === 'default' ? cssProxy : key === '__esModule' || typeof key !== 'string' ? undefined : key) });
req.extensions['.css'] = m => { m.exports = cssProxy; };
Object.assign(globalThis, { React });
const { PublicV14Page } = req('../flow-public/PublicV14Page') as typeof import('../flow-public/PublicV14Page');
const { AskReceive } = req('../flow-public/AskReceive') as typeof import('../flow-public/AskReceive');
const { sentAsks, SentAsksList } = req('./SentAsks') as typeof import('./SentAsks');

const owner = '00000000-0000-4000-8000-000000000001';
const origin = 'http://localhost:3104';
const noNetwork: typeof fetch = async () => { throw new Error('Unexpected external request'); };
const ON = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development', FLOWME_ALPHA_TU_PUBLIC: 'enabled',
  FLOWME_TU_MIN_READ: '3', FLOWME_TU_DATES_WRITE: 'on' };
const T = (c: string) => c.repeat(64);
const FLOW = 'flow-11111111-1111-4111-8111-111111111111';

function memoryStore(refuse = false) {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { if (refuse) throw new Error('quota'); data.set(k, v); } };
}

test('보낸 부탁 글자: 1명은 "했어요 ✓ · 날짜", 2명부터 "했어요 N명 · 마지막 날짜" (서울 날짜), 없으면 없음', () => {
  assert.equal(askDoneLabel({ count: 1, last: '2026-12-13T03:00:00.000Z' }), '했어요 ✓ · 12/13');
  assert.equal(askDoneLabel({ count: 3, last: '2026-12-13T16:00:00.000Z' }), '했어요 3명 · 12/14', 'Seoul day of the last press');
  assert.equal(askDoneLabel({ count: 0, last: '2026-12-13T03:00:00.000Z' }), null);
  assert.equal(askDoneLabel(null), null);
  assert.equal(ASK_DONE_COUNT_NOTE, '같은 사람이 다른 폰으로 누르면 두 번 셀 수 있어요.');
  assert.equal(askPressMessage('limited'), '잠시 뒤 다시 눌러 주세요.');
  assert.equal(askPressMessage('full'), '오늘은 이 부탁에 더 누를 수 없어요.');
  assert.match(askPressMessage('not-found'), /끈 부탁이에요/);
});

test('이 브라우저 표시: 토큰과 시각만, 링크마다 하나, 최근 50개, 깨진 값은 버림, 저장이 막히면 false', () => {
  const store = memoryStore();
  assert.equal(readAskMark(store, FLOW), null);
  assert.equal(writeAskMark(store, FLOW, { undo: T('a'), at: '2026-12-10T01:00:00.000Z' }), true);
  assert.deepEqual(readAskMark(store, FLOW), { undo: T('a'), at: '2026-12-10T01:00:00.000Z' });
  assert.deepEqual(Object.keys(JSON.parse(store.data.get(ASK_DONE_MARK_KEY)!)[FLOW]).sort(), ['at', 'undo'], 'nothing else is kept');
  writeAskMark(store, FLOW, null);
  assert.equal(readAskMark(store, FLOW), null);
  for (let i = 0; i < 55; i++) writeAskMark(store, `flow-${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`, { undo: T('b'), at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() });
  const kept = Object.keys(JSON.parse(store.data.get(ASK_DONE_MARK_KEY)!));
  assert.equal(kept.length, 50);
  assert.ok(!kept.includes('flow-00000000-1111-4111-8111-111111111111') && kept.includes('flow-00000054-1111-4111-8111-111111111111'), 'oldest dropped');
  store.data.set(ASK_DONE_MARK_KEY, JSON.stringify({ [FLOW]: { undo: 'short', at: 'x' }, junk: { undo: T('c'), at: '2026-12-10T00:00:00Z' } }));
  assert.equal(readAskMark(store, FLOW), null);
  store.data.set(ASK_DONE_MARK_KEY, '{not json');
  assert.equal(readAskMark(store, FLOW), null);
  assert.equal(writeAskMark(memoryStore(true), FLOW, { undo: T('a'), at: '2026-12-10T01:00:00.000Z' }), false);
  assert.equal(readAskMark(null, FLOW), null);
});

test('요청과 답: done은 토큰 없이, undo는 64자리 토큰과; 그 밖의 키·값은 받지 않는다', () => {
  assert.ok(validPressRequest({ flowId: FLOW, action: 'done' }));
  assert.ok(validPressRequest({ flowId: FLOW, action: 'undo', undo: T('a') }));
  for (const bad of [null, [], { flowId: FLOW, action: 'read' }, { flowId: FLOW, action: 'done', undo: T('a') }, { flowId: FLOW, action: 'undo' },
    { flowId: FLOW, action: 'undo', undo: T('A') }, { flowId: 'flow-x', action: 'done' }, { flowId: FLOW, action: 'done', name: '민지' }, { flowId: FLOW, action: 'done', client: T('a') }])
    assert.equal(validPressRequest(bad), false, JSON.stringify(bad));
  assert.deepEqual(readPressReply({ ok: true, undo: T('d'), at: '2026-12-10T01:00:00Z' }), { ok: true, undo: T('d'), at: '2026-12-10T01:00:00Z' });
  assert.deepEqual(readPressReply({ ok: true, undone: false }), { ok: true, undone: false });
  assert.deepEqual(readPressReply({ ok: false, reason: 'full' }), { ok: false, reason: 'full' });
  for (const odd of [null, { ok: true }, { ok: true, undo: 'x', at: 'y' }, { ok: false, reason: 'boom' }]) assert.deepEqual(readPressReply(odd), { ok: false, reason: 'unavailable' });
  const counts = readDoneCounts({ ok: true, done: [{ flowId: FLOW, count: 2, last: '2026-12-10T01:00:00Z' }, { flowId: 'x', count: 1, last: 'y' }, { flowId: FLOW.replace('1111-4', '2222-4'), count: 0, last: '2026-12-10T01:00:00Z' }] });
  assert.deepEqual([...counts!], [[FLOW, { count: 2, last: '2026-12-10T01:00:00Z' }]]);
  assert.equal(readDoneCounts({ ok: false, reason: 'unauthenticated' }), null);
});

function taskIn(backend: TuMemoryBackend, title: string) {
  const id = newTaskId();
  const op = { kind: 'task.put', id, opId: newOpId(), at: Date.now(), row: { title, folder_id: null, do_unit: 'none', sort_key: 'A' } } as TuOp;
  const reply = backend.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(),
    commands: [{ cmdId: newCmdId(), ops: [op] }] } } as never);
  assert.ok(reply.ok, JSON.stringify(reply));
  return id;
}

test('로컬 픽스처 끝까지: 세 사람이 누르면 3, 한 사람 되돌리기는 그 1건만, 보낸 부탁 목록 "했어요 2명", 링크를 끄면 누르기도 막힘', async () => {
  const backend = new TuMemoryBackend();
  const flows = createFlowHandler(ON, noNetwork, backend, true);
  const send = async (body: Record<string, unknown>) => {
    const r = await flows(new Request(origin + '/api/alpha/flows', { method: 'POST', body: JSON.stringify(body.kind === 'list' ? body : { requestId: randomUUID(), epoch: 1, ...body }),
      headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.' + owner, 'x-flowme-tu-read': '3' } }));
    return (await r.json() as { value: FlowState }).value;
  };
  const press = createAskDoneHandler(ON, noNetwork, backend, true);
  const call = async (body: unknown, init: RequestInit = {}) => {
    const r = await press(new Request(origin + '/api/alpha/ask-done', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, ...init }));
    return { status: r.status, body: r.status === 404 ? null : await r.json() };
  };
  const NOW = seoulDay(new Date().toISOString());
  const made = await send({ kind: 'link.create', sourceId: taskIn(backend, '회비 내기'), draft: askDraft({ title: '회비 내기', due: addDays(NOW, 2), memo: '', name: '총무' }), ask: true });
  const flowId = made.flowId!;
  assert.equal(made.flows.find(f => f.id === flowId)!.ask!.done, undefined, 'nobody pressed yet');

  const tokens: string[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await call({ flowId, action: 'done' });
    assert.equal(r.status, 200);
    assert.match(r.body.undo, /^[0-9a-f]{64}$/);
    tokens.push(r.body.undo);
  }
  assert.equal(new Set(tokens).size, 3);
  let list = await send({ kind: 'list' });
  assert.equal(list.flows.find(f => f.id === flowId)!.ask!.done!.count, 3);
  assert.deepEqual((await call({ flowId, action: 'undo', undo: tokens[1] })).body, { ok: true, undone: true });
  assert.deepEqual((await call({ flowId, action: 'undo', undo: tokens[1] })).body, { ok: true, undone: false }, 'only once');
  assert.deepEqual((await call({ flowId, action: 'undo', undo: T('e') })).body, { ok: true, undone: false }, 'a token nobody got');
  list = await send({ kind: 'list' });
  const item = sentAsks(list.flows, NOW).find(a => a.flowId === flowId)!;
  assert.equal(item.done!.count, 2);
  assert.match(askDoneLabel(item.done)!, /^했어요 2명 · \d+\/\d+$/);

  // Bad requests never reach the store.
  assert.equal((await call({ flowId, action: 'done', name: '민지' })).status, 400);
  assert.equal((await call({ flowId, action: 'read' })).status, 400);
  assert.equal((await call({ flowId: 'flow-' + randomUUID(), action: 'done' })).body.reason, 'not-found');

  // The sender turns the link off: pressing and undoing stop; the count stays on the sender's side.
  const seq = list.flows.find(f => f.id === flowId)!.seq;
  const off = await send({ kind: 'flow.withdraw', flowId, base: seq });
  assert.deepEqual((await call({ flowId, action: 'done' })).body, { ok: false, reason: 'not-found' });
  assert.deepEqual((await call({ flowId, action: 'undo', undo: tokens[0] })).body, { ok: false, reason: 'not-found' });
  assert.equal(off.flows.find(f => f.id === flowId)!.archived, true);
  assert.equal((await send({ kind: 'list' })).flows.find(f => f.id === flowId)!.ask!.done!.count, 2);

  // The switch off (ASK_DONE_WRITE false; on since next22, so passed here): the route is 404 and the list carries no counts.
  assert.equal((await createAskDoneHandler(ON, noNetwork, backend, false)(new Request(origin + '/api/alpha/ask-done', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }))).status, 404);
  const plain = await (await createFlowHandler(ON, noNetwork, backend, false)(new Request(origin + '/api/alpha/flows', { method: 'POST',
    body: JSON.stringify({ kind: 'list' }),
    headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.' + owner, 'x-flowme-tu-read': '3' } }))).json() as { value: FlowState };
  assert.equal(plain.value.flows.find(f => f.id === flowId)!.ask!.done, undefined);
});

test('하루 300번 (로컬도 같음): 301번째는 full', async () => {
  const backend = new TuMemoryBackend();
  const flows = createFlowHandler(ON, noNetwork, backend, true);
  const r = await flows(new Request(origin + '/api/alpha/flows', { method: 'POST',
    body: JSON.stringify({ requestId: randomUUID(), epoch: 1, kind: 'link.create', sourceId: taskIn(backend, '출석'), draft: askDraft({ title: '출석', due: null, memo: '', name: '' }), ask: true }),
    headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.' + owner, 'x-flowme-tu-read': '3' } }));
  const flowId = (await r.json() as { value: FlowState }).value.flowId!;
  for (let i = 0; i < 300; i++) assert.equal(backend.askPress(flowId, 'done', null).ok, true);
  assert.deepEqual(backend.askPress(flowId, 'done', null), { ok: false, reason: 'full' });
});

test('운영 길: 링크 id·동작·토큰만 간다 (접속 주소나 그 해시 없음, Codex 2차 FIX 5), 승인이 없으면 404, DB 실패는 503', async () => {
  const project = ALPHA_ENVIRONMENT_POLICY.developmentProject;
  const env = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved', FLOWME_ALPHA_STAGE: 'development',
    FLOWME_ALPHA_ENABLED: 'development-only', FLOWME_ALPHA_PROJECT_REF: project, FLOWME_ALPHA_SUPABASE_URL: 'https://' + project + '.supabase.co',
    FLOWME_ALPHA_PUBLISHABLE_KEY: 'sb_publishable_fixture', FLOWME_ALPHA_REDIRECT_URL: origin + '/auth/callback' };
  const sent: { path: string; body: Record<string, unknown>; auth: string | null }[] = [];
  let answer: unknown = { ok: true, undo: T('9'), at: '2026-12-10T01:00:00.000Z' };
  const fetcher: typeof fetch = async (input, init) => {
    sent.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)), auth: new Headers(init?.headers).get('authorization') });
    return answer === 'down' ? new Response('', { status: 500 }) : Response.json(answer);
  };
  const request = (body: unknown, extra: Record<string, string> = {}) => new Request(origin + '/api/alpha/ask-done', { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', origin, 'x-forwarded-for': '203.0.113.7, 10.0.0.1', ...extra } });
  const handler = createAskDoneHandler(env, fetcher, undefined, true);
  const r = await handler(request({ flowId: FLOW, action: 'done' }));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), answer);
  assert.equal(sent[0].path, '/rest/v1/rpc/flowme_tu_ask_done_v1');
  assert.deepEqual(sent[0].body, { flow_id: FLOW, action: 'done', undo: null });
  assert.ok(!JSON.stringify(sent).includes('203.0.113.7'), 'the address never leaves the server');
  assert.equal(sent[0].auth, null, 'anon, no user token');
  await handler(request({ flowId: FLOW, action: 'undo', undo: T('9') }, { 'x-forwarded-for': '' }));
  assert.deepEqual(sent[1].body, { flow_id: FLOW, action: 'undo', undo: T('9') });
  answer = 'down';
  assert.equal((await handler(request({ flowId: FLOW, action: 'done' }))).status, 503);
  answer = { ok: false, reason: 'limited' };
  assert.deepEqual(await (await handler(request({ flowId: FLOW, action: 'done' }))).json(), { ok: false, reason: 'limited' });
  // Another site cannot press for the reader.
  assert.equal((await handler(request({ flowId: FLOW, action: 'done' }, { origin: 'https://evil.example' }))).status, 404);
  const before = sent.length;
  for (const off of [{ ...env, FLOWME_ALPHA_TU_PUBLIC_APPROVAL: '' }, { ...env, FLOWME_ALPHA_PUBLISHABLE_KEY: '' }, { ...env, FLOWME_ALPHA_TU_PUBLIC: '' }])
    assert.equal((await createAskDoneHandler(off, fetcher, undefined, true)(request({ flowId: FLOW, action: 'done' }))).status, 404);
  assert.equal(sent.length, before);
});

test('화면: 받는 쪽 [했어요] → "했어요 ✓ · 날짜에 눌렀어요" + [되돌리기]; 보낸 부탁 목록은 숫자와 작은 안내; 스위치가 꺼지면 둘 다 없음', () => {
  const ask = { title: '회비 내기', due: '2026-12-12', memo: '', name: '총무' };
  const base = { busy: false, message: null, press: () => {}, undo: () => {} };
  const idle = renderToStaticMarkup(<AskReceive ask={ask} today="2026-12-10" day="2026-12-12" onDay={() => {}} inApp={false} onCopyAddress={() => {}} done={{ ...base, mark: null }} />);
  assert.match(idle, /data-ask-done="">했어요</);
  assert.match(idle, /누른 수만 가고, 이름은 가지 않아요/);
  const pressed = renderToStaticMarkup(<AskReceive ask={ask} today="2026-12-10" day="2026-12-12" onDay={() => {}} inApp={false} onCopyAddress={() => {}}
    done={{ ...base, mark: { undo: T('a'), at: '2026-12-10T02:00:00.000Z' }, message: '되돌렸어요.' }} />);
  assert.match(pressed, /data-ask-done-on="">했어요 ✓ · 12\/10에 눌렀어요</);
  assert.match(pressed, /data-ask-undo="">되돌리기</);
  assert.match(pressed, /role="status"[^>]*>되돌렸어요\.</);
  assert.ok(!pressed.includes(T('a')), 'the token is never on the page');
  assert.doesNotMatch(renderToStaticMarkup(<AskReceive ask={ask} today="2026-12-10" day={null} onDay={() => {}} inApp={false} onCopyAddress={() => {}} />), /했어요/);

  // The page: only a published ask with the switch on shows the box (the mark is read after mount).
  const flow = { ...askDraft(ask), flowId: 'flow-' + randomUUID(), versionId: 'fver-' + randomUUID(), number: 1, publishedAt: '2026-12-10T01:00:00.000Z' } as FlowPublicV14;
  // next22: the switch is on, so an ask page shows the box by default; askDone={false} is the switch off.
  assert.equal(ASK_DONE_WRITE, true);
  assert.match(renderToStaticMarkup(<PublicV14Page flow={flow} today="2026-12-10" ask initialHash="" />), /data-ask-done="">했어요</);
  assert.doesNotMatch(renderToStaticMarkup(<PublicV14Page flow={flow} today="2026-12-10" ask askDone={false} initialHash="" />), /했어요/);
  assert.match(renderToStaticMarkup(<PublicV14Page flow={flow} today="2026-12-10" ask askDone initialHash="" />), /data-ask-done="">했어요</);
  assert.doesNotMatch(renderToStaticMarkup(<PublicV14Page flow={flow} today="2026-12-10" askDone initialHash="" />), /data-ask-done/, 'not an ask page');

  // The sent list.
  const owned = (id: string, done?: { count: number; last: string }) => ({ id, folderId: 'f', seq: 1, archived: false, link: true as const,
    published: { ...flow, flowId: id } as never, draft: null, ask: { until: '2026-12-19', ...(done ? { done } : {}) } });
  const state = { flows: [owned(FLOW, { count: 1, last: '2026-12-13T03:00:00.000Z' }), owned(FLOW.replace('1111-4', '3333-4'), { count: 4, last: '2026-12-14T03:00:00.000Z' }),
    owned(FLOW.replace('1111-4', '4444-4'))] };
  const access = { base: 'alpha', state, links: {} } as never;
  const on = renderToStaticMarkup(<SentAsksList flows={access} today="2026-12-10" readOnly={false} doneOn />);
  assert.match(on, /data-ask-badge="">했어요 ✓ · 12\/13</);
  assert.match(on, /data-ask-badge="">했어요 4명 · 12\/14</);
  assert.match(on, /data-ask-badge="">보냄</);
  assert.match(on, /data-ask-done-note="">같은 사람이 다른 폰으로 누르면 두 번 셀 수 있어요\.</);
  const off = renderToStaticMarkup(<SentAsksList flows={access} today="2026-12-10" readOnly={false} doneOn={false} />);
  assert.doesNotMatch(off, /했어요|data-ask-done-note/);
  assert.equal(withAskDone({ flows: [owned(FLOW)] } as never, new Map([[FLOW, { count: 2, last: '2026-12-13T03:00:00.000Z' }]])).flows[0].ask!.done!.count, 2);
  assert.equal(withAskDone({ flows: [owned(FLOW)] } as never, null).flows[0].ask!.done, undefined);
});
