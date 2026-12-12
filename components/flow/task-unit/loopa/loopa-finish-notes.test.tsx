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
import { cleanNoteText, flowLineText, notesRpc, validNotesRequest } from '../../../../lib/flow/task-unit/server/flow-notes-wire';
import type { Snack } from '../today/preview-context';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { FinishBar, planFinishBar } = req('../today/FinishBar') as typeof import('../today/FinishBar');
const { FlowContext } = req('../flows/FlowContext') as typeof import('../flows/FlowContext');
const { FlowNotesContext, readMyLines } = req('./notes-client') as typeof import('./notes-client');
const { FlowLineRow, undoneWithPublicLine, MY_LINE_COPY } = req('./MyFlowLine') as typeof import('./MyFlowLine');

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
  // QA mvp-first #5: the box takes the whole 후기 (as 내 기록); only the copy others see is cut to 80, and the writer is told.
  assert.ok(Number(/maxLength="(\d+)"/.exec(onWrite)?.[1]) > 80, 'not cut at 80 while typing');
  const barSrc = (req('node:fs') as typeof import('node:fs')).readFileSync((req('node:path') as typeof import('node:path')).join(__dirname, '../today/FinishBar.tsx'), 'utf8');
  assert.match(barSrc, /maxLength=\{recordLimit\('note'\) \* 2\}/);
  assert.match(barSrc, /text: line\.cut \? FLOW_LINE_COPY\.shownCut : FLOW_LINE_COPY\.shown/);
  // QA mvp-first #6: written again on a 후기 the maker hid, the notice says so (the account's list, not the put reply).
  assert.match(barSrc, /reply\.public === true && \(await fresh\)\.some\(n => n\.id === id && n\.makerHidden\)\) notice\(\{ text: FLOW_LINE_COPY\.makerHidden \}\)/);
  assert.doesNotMatch(onWrite, /data-loopa-public/, 'write on, public off: no public switch');
  assert.doesNotMatch(bar({ write: true, public: true }), /data-loopa-public-row/, 'the switch shows while writing only');
  const pub = bar({ write: true, public: true }, true, 'write');
  assert.match(pub, /data-loopa-public-row=""/);
  assert.match(pub, /다른 사람에게도 보이기 \(이름 없이\)/);
  assert.match(pub, /aria-label="후기"/, '12/12 사용자: 후기, not 한 줄');
  assert.doesNotMatch(pub, /한 줄/, 'no 한 줄 on the Flow step bar');
  assert.match(pub, /type="checkbox"[^>]*data-loopa-public=""|data-loopa-public=""[^>]*type="checkbox"/);
  assert.doesNotMatch(pub, /data-loopa-public=""[^>]*checked|checked=""[^>]*data-loopa-public/, 'the public switch starts off');
  assert.match(pub, /data-loopa-what=""/);
  assert.match(pub, /data-loopa-public-wide="">이 계획 링크를 연 누구나 그 단계 아래에서 봐요\. 로그인 없이도요\./, 'how wide and where, always under the switch (v1.3 V3)');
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

test('Fable P2-1·P1-1: a put asks public while the public switch is off → sent private; follow is 404 behind its own switch', async () => {
  const seen: unknown[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => { seen.push(JSON.parse(String(init.body))); return Response.json({ ok: true, id: '00000000-0000-4000-8000-00000000a001', public: false }); }) as unknown as typeof fetch;
  const bearer = 'Bearer ' + 'd'.repeat(40);
  const writeOnly = createFlowNotesHandler(ENV, fetcher, undefined, { write: true, public: false });
  assert.equal((await writeOnly(post({ kind: 'put', task: 't1', body: '3일째 막힘', public: true }, bearer))).status, 200);
  assert.deepEqual(seen[0], { op: { action: 'put', task: 't1', body: '3일째 막힘', public: false } });
  assert.equal((await writeOnly(post({ kind: 'follow', flowId: FLOW, counted: true, finished: null }, bearer))).status, 404, 'the default: FLOW_FOLLOW_COUNT off');
  const counting = createFlowNotesHandler(ENV, fetcher, undefined, { write: true, public: false, follow: true });
  assert.equal((await counting(post({ kind: 'follow', flowId: FLOW, counted: true, finished: null }, bearer))).status, 200);
  assert.equal(seen.length, 2);
});

test('Fable P1-2: a Flow line loses refused characters and is cut to 80 characters (as the database counts) instead of not going', () => {
  assert.deepEqual(flowLineText('달리기 🏃\u200d♀️ 3km', 80), { body: '달리기 🏃♀️ 3km', cut: false }, 'the joiner goes, the rest stays');
  assert.deepEqual(flowLineText('가'.repeat(85), 80), { body: '가'.repeat(80), cut: true });
  assert.equal(flowLineText('😀'.repeat(80), 80)?.cut, false, '80 emoji are 80 characters, not 160');
  assert.equal(cleanNoteText('😀'.repeat(80), 80), '😀'.repeat(80));
  assert.equal(flowLineText('\u200b\u200d', 80), null);
  assert.equal(cleanNoteText('줄\u2028바꿈', 80), null, 'U+2028 refused like the database');
});

test('Fable P0-1: 할 일 자세히 shows my Flow line with 공개 끄기·지우기; nothing without the notes call or a line', () => {
  const line = { id: '00000000-0000-4000-8000-00000000a001', task: 't1', flowId: FLOW, body: '평일 저녁이 비어 있었어요', public: true, hidden: false };
  assert.equal(renderToStaticMarkup(<FlowLineRow taskId="t1" initial={line} />), '', 'switch off (no FlowNotesContext): nothing');
  const call = async () => ({ ok: true, notes: [] });
  const on = renderToStaticMarkup(<FlowNotesContext.Provider value={call}><FlowLineRow taskId="t1" initial={line} /></FlowNotesContext.Provider>);
  assert.ok(on.includes(MY_LINE_COPY.shown));
  assert.doesNotMatch(on, /한 줄/);
  assert.doesNotMatch(on, /data-loopa-my-line-show=""/, 'already public: no show button');
  // v1.3 V6: a 나만 보여요 line can be shown from here, only with the public switch on and not over an operator's hiding.
  const mineOnly = (canPublish: boolean, hidden = false) => renderToStaticMarkup(<FlowNotesContext.Provider value={call}>
    <FlowLineRow taskId="t1" canPublish={canPublish} initial={{ ...line, public: false, hidden }} /></FlowNotesContext.Provider>);
  assert.match(mineOnly(true), /data-loopa-my-line-show="">다른 사람에게도 보이기 \(이름 없이\)</);
  assert.match(mineOnly(true), /이 계획 링크를 연 누구나/);
  assert.doesNotMatch(mineOnly(false), /data-loopa-my-line-show/, 'public switch off: nothing new');
  assert.doesNotMatch(mineOnly(true, true), /data-loopa-my-line-show/, 'hidden by the operator: not from here');
  assert.match(on, /data-loopa-my-line-off=""/);
  assert.match(on, /data-loopa-my-line-delete=""/);
  const hidden = renderToStaticMarkup(<FlowNotesContext.Provider value={call}><FlowLineRow taskId="t1" initial={{ ...line, hidden: true }} /></FlowNotesContext.Provider>);
  assert.match(hidden, new RegExp(MY_LINE_COPY.hidden));
  assert.doesNotMatch(hidden, /data-loopa-my-line-off/, 'a hidden line has nothing to turn off; 지우기 stays');
  const ro = renderToStaticMarkup(<FlowNotesContext.Provider value={call}><FlowLineRow taskId="t1" readOnly initial={line} /></FlowNotesContext.Provider>);
  assert.doesNotMatch(ro, /data-loopa-my-line-off|data-loopa-my-line-delete/);
  // QA mvp-first #12: a deleted 후기 kept as a row (the maker had hidden it) shows no [다른 사람에게도 보이기]·[지우기].
  for (const pub of [false, true]) {
    const cleared = renderToStaticMarkup(<FlowNotesContext.Provider value={call}><FlowLineRow taskId="t1" canPublish initial={{ ...line, body: '(지운 글)', public: pub, makerHidden: true }} /></FlowNotesContext.Provider>);
    assert.match(cleared, new RegExp(MY_LINE_COPY.cleared));
    assert.doesNotMatch(cleared, /data-loopa-my-line-(show|off|delete)|지운 글/);
  }
  assert.deepEqual(readMyLines({ ok: true, notes: [{ id: line.id, task: 't1', flowId: FLOW, body: 'x', public: 1, hidden: false }, { id: 3 }] }),
    [{ id: line.id, task: 't1', flowId: FLOW, body: 'x', public: false, hidden: false }]);
  assert.deepEqual(readMyLines({ ok: false, notes: [] }), []);
});

test('QA #3: a new device whose tasks have not arrived takes nothing off; only a check seen going back does', () => {
  // A fresh context: the account's public lines arrive first, the tasks after.
  const tasks: TuTask[] = [];
  const s = store(tasks), seen = new Set<string>(), lines = ['t1', 't2', 't3', 't4'];
  assert.deepEqual(undoneWithPublicLine(s, lines, seen), [], 'nothing known yet: nothing goes private');
  tasks.push(task('t1'), task('t2'), task('t3'));
  assert.deepEqual(undoneWithPublicLine(s, lines, seen), [], 'the tasks arrive done: still nothing');
  // A task that arrives already unchecked (never seen done here) is not this device's undo either.
  const fresh = store([task('t5', { status: 'todo', done_on: null })]);
  assert.deepEqual(undoneWithPublicLine(fresh, ['t5'], new Set()), []);
  // Now the person unchecks t2 and deletes t3 here; t4 is never known: it stays.
  tasks[1] = task('t2', { status: 'todo', done_on: null });
  tasks[2] = task('t3', { deleted_at: '2026-12-12T00:00:00Z' });
  assert.deepEqual(undoneWithPublicLine(s, lines, seen), ['t2', 't3']);
  assert.deepEqual(undoneWithPublicLine(s, lines, seen), [], 'once');
  // Checked again and unchecked again: once more.
  tasks[1] = task('t2');
  undoneWithPublicLine(s, lines, seen);
  tasks[1] = task('t2', { status: 'todo', done_on: null });
  assert.deepEqual(undoneWithPublicLine(s, lines, seen), ['t2']);
  const src = (req('node:fs') as typeof import('node:fs')).readFileSync((req('node:path') as typeof import('node:path')).join(__dirname, 'MyFlowLine.tsx'), 'utf8');
  assert.match(src, /undoneWithPublicLine\(store, publicTasks\.current, seenDone\.current\)/, 'the guard keeps what it saw across reads');
});

test('Fable P0-1 (v1.3): a line goes public only from an explicit [공개 저장]/Enter with the switch on and no open PII warning', () => {
  const { flowLinePublic } = req('../../../../lib/flow/task-unit/flow/loopa') as typeof import('../../../../lib/flow/task-unit/flow/loopa');
  assert.equal(flowLinePublic({ explicit: true, switchOn: true, piiOpen: false }), true);
  assert.equal(flowLinePublic({ explicit: false, switchOn: true, piiOpen: false }), false, '✕ · a tap outside · Esc: private');
  assert.equal(flowLinePublic({ explicit: false, switchOn: true, piiOpen: true }), false, '✕ with the PII warning open: private');
  assert.equal(flowLinePublic({ explicit: true, switchOn: true, piiOpen: true }), false, 'never past an open warning');
  assert.equal(flowLinePublic({ explicit: true, switchOn: false, piiOpen: false }), false);
});

test('Fable P0-1 (v1.3): in FinishBar only the 저장 button and Enter save explicitly; ✕/outside/Esc and the Flow send take the rule', () => {
  const fs = req('node:fs') as typeof import('node:fs');
  const path = req('node:path') as typeof import('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'today', 'FinishBar.tsx'), 'utf8');
  const dismiss = src.slice(src.indexOf('function dismiss()'), src.indexOf('function pickFeel('));
  assert.match(dismiss, /void saveLine\(\); return;/, '✕ / Esc / swipe: an implicit save');
  assert.doesNotMatch(dismiss, /saveLine\([^)]/);
  assert.match(src, /!root\.current\.contains\(e\.target as Node\)\) void saveLine\(true\);/, 'a tap outside: implicit');
  assert.equal((src.match(/saveLine\(false, true\)/g) ?? []).length, 2, 'the 저장 button and Enter only');
  assert.match(src, /data-v4-finish-save="" disabled=\{!canSaveLine\} onClick=\{\(\) => void saveLine\(false, true\)\}/);
  assert.match(src, /if \(!piiHold\) void saveLine\(false, true\)/);
  assert.match(src, /const makePublic = flowLinePublic\(\{ explicit, switchOn: pubOn && pub, piiOpen: !piiKept && hasPii\(text\) \}\);/);
  assert.match(src, /void sendFlowLine\(notesCall, text, makePublic, false, /);
  assert.doesNotMatch(src, /sendFlowLine\(notesCall, text, pubOn && pub\)/, 'the old path (public whenever the switch was on) is gone');
});
test('v1.3 V6: showFlowLine puts the same body public for that task and reads the list again; no task, no call', async () => {
  const { showFlowLine } = await import('./MyFlowLine');
  const sent: unknown[] = [];
  const call = async (r: unknown) => { sent.push(r); return (r as { kind: string }).kind === 'put' ? { ok: true, public: true } : { ok: true, notes: [] }; };
  assert.equal(await showFlowLine(call as never, { task: 't9', body: '주말에 몰아서 했어요' }), true);
  assert.deepEqual(sent[0], { kind: 'put', task: 't9', body: '주말에 몰아서 했어요', public: true });
  assert.equal(await showFlowLine(call as never, { task: null, body: 'x' }), false);
  const refused = async () => ({ ok: false, reason: 'not-done' });
  assert.equal(await showFlowLine(refused as never, { task: 't9', body: 'x' }), false);
});

test('QA mvp-first #9·#10·#11: no sideways scroll, 44×44 buttons, 후기 on a Flow step (한 줄 elsewhere)', () => {
  const fs = req('node:fs') as typeof import('node:fs'), path = req('node:path') as typeof import('node:path');
  const read = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
  const authoring = read('../authoring/authoring.module.css');
  assert.match(authoring, /\.chips \{ display: flex; flex-wrap: wrap;/);
  assert.match(authoring, /\.textArea \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere; overflow-x: hidden;/);
  assert.match(read('../today/TuTodayV4.module.css'), /\.root \.fmenu \{[^}]*min-width: 44px;/);
  assert.match(read('../today/TuTodayV4.module.css'), /\.root \.rt > \.fmenu \{[^}]*min-width: 44px;/);
  assert.match(read('../flow-public/public-v14.module.css'), /\.textBtn \{\s*min-height: 44px;\s*min-width: 44px;/);
  assert.match(read('../today/FinishBar.module.css'), /\.go \{ min-height: 44px;/);
  assert.match(read('./loopa.module.css'), /\.link \{ min-height: 44px; min-width: 44px;/);
  const bar = read('../today/FinishBar.tsx');
  assert.match(bar, /if \(origin\) notice\(\{ text: '후기를 남겼어요\.', pending: '후기 보내는 중이에요'/);
  assert.match(bar, /hasNote \? \(origin \? '후기 있음' : '한 줄 있음'\)/);
});