// 따라 하기 고리 A (c): the finish bar of a received Flow step, off (as next26) and on; the day-off rule does not hold it back;
// and /api/alpha/flow-notes stays 404 while its switch is off, opens (d)·(e) only with the public switch, and keeps the
// anonymous kinds free of any Authorization. Synthetic names, ids and keys only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { freshFinishClock, type FinishStorage } from '../../../../lib/flow/task-unit/compute/finish-prompt';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { ALPHA_ENVIRONMENT_POLICY } from '../../../../lib/flow/integrated-poc/alpha-persistence/environment';
import { createFlowNotesHandler } from '../../../../lib/flow/task-unit/server/flow-notes-handler';
import { notesRpc, validNotesRequest } from '../../../../lib/flow/task-unit/server/flow-notes-wire';
import type { Snack } from '../today/preview-context';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { FinishBar, planFinishBar } = req('../today/FinishBar') as typeof import('../today/FinishBar');
const { FlowContext } = req('../flows/FlowContext') as typeof import('../flows/FlowContext');
const { FlowNotesContext } = req('./notes-client') as typeof import('./notes-client');

const DAY = '2026-12-12';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: 'f1', title: '기출 1회 풀기', sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'done', percent: 100, done_on: DAY, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 2, created_at: '', updated_at: '', deleted_at: null, ...over });
const store = (tasks: TuTask[]) => ({ owner: 'owner-1', deviceId: 'device-1', readOnly: false, durable: true, getTask: (id: string) => tasks.find(t => t.id === id),
  getTasks: () => tasks, getDayRecords: () => [], getRecordNotes: () => [], peekUndo: () => ({ ids: ['t1'], firstOpId: 'op-check' }), subscribe: () => () => {} }) as unknown as TuStore;
const memStorage = (): FinishStorage => { const m = new Map<string, string>(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; };
const snack: Snack = { text: '“기출 1회 풀기”를 끝냈어요', undo: 'last', redoDone: 't1', finish: { taskId: 't1', day: DAY } };
const imports = [{ folderId: 'f1', undone: false, flow: { flowId: 'flow-x', title: '컴활 2급 3주', steps: [{ id: 's1', title: '개념' }, { id: 's2', title: '기출 1회 풀기' }] },
  items: [{ id: 't1', stepId: 's2' }] }];

test('(c) planFinishBar: the day turned off keeps a plain check quiet, a Flow step still asks (only when flowStep says so)', () => {
  const dayOff = memStorage();
  dayOff.setItem('flowme:tu-finish-bar:v1:owner-1', JSON.stringify({ day: DAY, ignores: 3, off: true }));
  const s = store([task('t1')]);
  assert.equal(planFinishBar(s, snack, freshFinishClock(), { now: 1, storage: dayOff, writeNotes: true }).target, null, 'off (no flowStep): as next26');
  assert.equal(planFinishBar(s, snack, freshFinishClock(), { now: 1, storage: dayOff, writeNotes: true, flowStep: () => false }).target, null);
  assert.equal(planFinishBar(s, snack, freshFinishClock(), { now: 1, storage: dayOff, writeNotes: true, flowStep: id => id === 't1' }).target?.taskId, 't1');
  const askOff = memStorage();
  askOff.setItem('flowme:tu-finish-ask:v1:owner-1', 'off');
  assert.equal(planFinishBar(s, snack, freshFinishClock(), { now: 1, storage: askOff, writeNotes: true, flowStep: () => true }).target, null, '설정 끔 still wins');
  const quiet: Snack = { ...snack, finish: { quiet: true } };
  assert.equal(planFinishBar(s, quiet, freshFinishClock(), { now: 1, storage: memStorage(), writeNotes: true, flowStep: () => true }).target, null, 'a repeat round stays quiet');
});

const bar = (loopa?: { write: boolean; public: boolean }, wrapped = true, initialMode: 'chips' | 'write' = 'chips') => {
  const el = React.createElement(FinishBar, { store: store([task('t1')]), target: { taskId: 't1', day: DAY, title: '기출 1회 풀기', undo: { firstOpId: 'op-check' } },
    end: () => {}, engaged: () => {}, notice: () => {}, initialMode, ...(loopa ? { loopa } : {}) });
  if (!wrapped) return renderToStaticMarkup(el).replace(/<!-- -->/g, '');
  const call = async () => ({ ok: true });
  return renderToStaticMarkup(React.createElement(FlowContext.Provider, { value: { imports, state: { flows: [] } } as never },
    React.createElement(FlowNotesContext.Provider, { value: call as never }, el))).replace(/<!-- -->/g, '');
};

test('(c) the bar: off by default it is the next26 bar even on a Flow step; on, the step line, its own placeholder and the public row', () => {
  const plain = bar(undefined, false);
  assert.equal(bar(), plain, 'switches off (the default): a Flow step task gets the same bar as without any Flow');
  assert.equal(bar({ write: false, public: false }), plain);
  assert.doesNotMatch(plain, /data-loopa/);
  const on = bar({ write: true, public: false });
  assert.match(on, /data-loopa-bar-sub="">컴활 2급 3주 · 2단계/);
  assert.equal(bar(undefined, true, 'write'), bar(undefined, false, 'write'), 'writing, off: the same bar too');
  assert.doesNotMatch(bar(undefined, true, 'write'), /data-loopa|막힌 곳/);
  const onWrite = bar({ write: true, public: false }, true, 'write');
  assert.match(onWrite, /placeholder="막힌 곳이나 바꾼 점이 있나요\? \(선택\)"/);
  assert.match(onWrite, /maxLength="80"/);
  assert.doesNotMatch(onWrite, /data-loopa-public/, 'write on, public off: no public switch');
  assert.doesNotMatch(bar({ write: true, public: true }), /data-loopa-public-row/, 'the switch shows while writing only');
  const pub = bar({ write: true, public: true }, true, 'write');
  assert.match(pub, /data-loopa-public-row=""/);
  assert.match(pub, /이름 없이 Flow 페이지에 보이기/);
  assert.match(pub, /type="checkbox"[^>]*data-loopa-public=""|data-loopa-public=""[^>]*type="checkbox"/);
  assert.doesNotMatch(pub, /data-loopa-public=""[^>]*checked|checked=""[^>]*data-loopa-public/, 'the public switch starts off');
  assert.match(pub, /data-loopa-what=""/);
  assert.match(pub, /data-loopa-public-wide="">링크가 있으면 로그인 없이 누구나 봐요/, 'how wide, always under the switch (Gemini 12/12)');
  assert.match(pub, /data-v4-finish-save=""[^>]*>저장</, 'public off: plain 저장');
});

// ───────── the route ─────────
const ORIGIN = 'http://localhost:3104', PROJECT = ALPHA_ENVIRONMENT_POLICY.developmentProject;
const ENV = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved',
  FLOWME_ALPHA_STAGE: 'development', FLOWME_ALPHA_ENABLED: 'development-only', FLOWME_ALPHA_PROJECT_REF: PROJECT,
  FLOWME_ALPHA_SUPABASE_URL: 'https://' + PROJECT + '.supabase.co', FLOWME_ALPHA_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  FLOWME_ALPHA_REDIRECT_URL: ORIGIN + '/auth/callback' };
const FLOW = 'flow-00000000-0000-4000-8000-0000000e5101';
const post = (body: unknown, auth?: string, origin = ORIGIN) => new Request(ORIGIN + '/api/alpha/flow-notes', {
  method: 'POST', headers: { 'content-type': 'application/json', origin, ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) });

test('the route is 404 while the write switch is off, and (d)·(e) are 404 while the public switch is off', async () => {
  const never = (async () => { throw new Error('no call while off'); }) as unknown as typeof fetch;
  assert.equal((await createFlowNotesHandler(ENV, never)(post({ kind: 'public', flowId: FLOW }))).status, 404, 'default switches');
  assert.equal((await createFlowNotesHandler(ENV, never, undefined, { write: false, public: false })(post({ kind: 'put', task: 't1', body: 'x', public: false }, 'Bearer ' + 'a'.repeat(40)))).status, 404);
  const half = createFlowNotesHandler(ENV, never, undefined, { write: true, public: false });
  for (const body of [{ kind: 'public', flowId: FLOW }, { kind: 'report', flowId: FLOW, noteId: null, reason: 'spam', body: null }, { kind: 'operator' }])
    assert.equal((await half(post(body, 'Bearer ' + 'a'.repeat(40)))).status, 404, String(body.kind));
});

test('with both on: anonymous kinds carry no Authorization, signed kinds pass the bearer, the fixture token never reaches the database', async () => {
  const seen: { url: string; auth: string | null; body: unknown }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const h = new Headers(init.headers);
    seen.push({ url, auth: h.get('authorization'), body: JSON.parse(String(init.body)) });
    return Response.json({ ok: true, flowId: FLOW, notes: 0, steps: [], people: { any: false, count: null, finished: null } });
  }) as unknown as typeof fetch;
  const open = createFlowNotesHandler(ENV, fetcher, undefined, { write: true, public: true });
  const anon = await open(post({ kind: 'public', flowId: FLOW }, 'Bearer ' + 'b'.repeat(40)));
  assert.equal(anon.status, 200);
  assert.equal(seen[0].url, 'https://' + PROJECT + '.supabase.co/rest/v1/rpc/flowme_tu_flow_notes_public_v1');
  assert.equal((await open(post({ kind: 'public', flowId: FLOW }, undefined, 'https://example.invalid'))).status, 404, 'another origin');
  assert.equal(seen[0].auth, null, 'anonymous: no Authorization even when the browser sent one');
  const bearer = 'Bearer ' + 'c'.repeat(40);
  await open(post({ kind: 'put', task: 't1', body: '3일째 막힘', public: true }, bearer));
  assert.equal(seen[1].auth, bearer);
  assert.equal((await open(post({ kind: 'mine' }))).status, 401, 'a signed kind without sign-in');
  assert.equal((await open(post({ kind: 'mine' }, 'Bearer tu-local-fixture.00000000-0000-4000-8000-000000000001'))).status, 401);
  assert.equal(seen.length, 2);
});

test('the wire: exact keys only, reasons from the list, the RPC names and arguments', () => {
  assert.equal(validNotesRequest({ kind: 'public', flowId: FLOW }), true);
  assert.equal(validNotesRequest({ kind: 'public', flowId: FLOW, extra: 1 }), false);
  assert.equal(validNotesRequest({ kind: 'report', flowId: FLOW, noteId: null, reason: 'spam', body: null }), true);
  assert.equal(validNotesRequest({ kind: 'report', flowId: FLOW, noteId: null, reason: 'nope', body: null }), false);
  assert.equal(validNotesRequest({ kind: 'put', task: 't1', body: 'x'.repeat(81), public: false }), false, 'over 80');
  assert.equal(validNotesRequest({ kind: 'op.act', action: 'delete', note: '00000000-0000-4000-8000-00000000a001' }), false, 'only hide/unhide/keep');
  assert.deepEqual(notesRpc({ kind: 'public', flowId: FLOW }), { fn: 'flowme_tu_flow_notes_public_v1', args: { flow_id: FLOW } });
  assert.equal(notesRpc({ kind: 'operator' }).fn, 'flowme_tu_am_operator_v1');
});
