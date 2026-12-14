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
const { FirstCutContext } = req('../FirstCut') as typeof import('../FirstCut');
const { localCut } = req('../../../../lib/flow/task-unit/flow/first-cut') as typeof import('../../../../lib/flow/task-unit/flow/first-cut');
const { FlowNotesContext, readMyLines } = req('./notes-client') as typeof import('./notes-client');
const { FlowLineRow, undoneWithPublicLine, undoneWithPublicOccurrence, MY_LINE_COPY } = req('./MyFlowLine') as typeof import('./MyFlowLine');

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

test('no received copies: skip only mine, and do not reuse the empty list after importing', async () => {
  const { notesForCopies, myFlowLines } = req('./notes-client') as typeof import('./notes-client');
  const calls: string[] = [];
  const send: import('./notes-client').FlowNotesCall = async body => {
    calls.push(body.kind);
    return body.kind === 'mine' ? { ok: true, notes: [{ id: 'n1', flowId: 'flow-x', body: '후기' }] } : { ok: true };
  };
  const creator = notesForCopies(send, false);
  for (let i = 0; i < 5; i++) assert.deepEqual(await creator({ kind: 'mine' }), { ok: true, notes: [] });
  assert.deepEqual(await myFlowLines(creator), []);
  await creator({ kind: 'stats', flowId: 'flow-x' });
  await creator({ kind: 'delete', id: 'n1' });
  assert.deepEqual(calls, ['stats', 'delete']);
  const received = notesForCopies(send, true);
  assert.equal((await myFlowLines(received))[0].id, 'n1');
  assert.deepEqual(await myFlowLines(notesForCopies(send, false)), []);
  assert.deepEqual(calls, ['stats', 'delete', 'mine']);
});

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

// Run the real component handlers with persistent hooks, as in finish-bar-ui.test.ts.
// Only the first mount's effects are needed (the outside listener must see later switch changes).
type Put = Extract<import('../../../../lib/flow/task-unit/server/flow-notes-wire').FlowNotesRequest, { kind: 'put' }>;
type Props = Record<string, unknown> & {
  onClick(): void; onChange(event: unknown): void; onKeyDown(event: unknown): void;
  onCompositionStart(): void; onCompositionEnd(): void;
};
function interactive(render: () => React.ReactElement, call: import('./notes-client').FlowNotesCall) {
  const react = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const values: unknown[] = [];
  const effects: Array<() => void | (() => void)> = [];
  let tree: React.ReactElement;
  function redraw() {
    const previous = react.H;
    let i = 0;
    function slot(initial: unknown) {
      const index = i++;
      if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial;
      return [values[index], (v: unknown) => { values[index] = typeof v === 'function' ? v(values[index]) : v; }];
    }
    react.H = {
      useState: slot, useRef: (current: unknown) => slot({ current })[0],
      useContext: (context: unknown) => context === FlowNotesContext ? call : context === FlowContext ? { imports } : context === FirstCutContext ? localCut : null,
      useCallback: (fn: unknown) => fn, useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
      useEffect: (effect: () => void | (() => void)) => { if (!tree) effects.push(effect); }, useLayoutEffect() {},
    };
    try { tree = render(); } finally { react.H = previous; }
  }
  function find(name: string, node: unknown): Props | undefined {
    if (Array.isArray(node)) {
      for (const item of node) { const found = find(name, item); if (found) return found; }
    }
    if (!React.isValidElement<Props>(node)) return;
    return name in node.props ? node.props : find(name, node.props.children);
  }
  function get(name: string) {
    redraw();
    const props = find(name, tree);
    assert.ok(props, name);
    return props;
  }
  redraw();
  const listeners = new EventTarget();
  const globals = globalThis as Record<string, unknown>;
  const oldDocument = globals.document;
  globals.document = listeners;
  let cleanup: ReturnType<typeof effects[number]>[];
  try {
    const ref = (tree!.props as { ref?: React.RefObject<unknown> }).ref;
    if (ref) ref.current = { contains: () => false };
    cleanup = effects.map(run => run());
  } finally {
    if (oldDocument === undefined) delete globals.document; else globals.document = oldDocument;
  }
  function unmount() {
    globals.document = listeners;
    try { for (const off of cleanup.splice(0)) off?.(); }
    finally { if (oldDocument === undefined) delete globals.document; else globals.document = oldDocument; }
  }
  return { get, unmount, outside: () => listeners.dispatchEvent(new Event('pointerdown')),
    html: () => { redraw(); return renderToStaticMarkup(tree); } };
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
function writing(t: import('node:test').TestContext, { reject = false, offline = false } = {}) {
  const puts: Put[] = [], notices: Snack[] = [], records: string[] = [], ends: string[] = [];
  const s = store([task('t1')]);
  s.commitOps = async ops => {
    for (const op of ops) if (op.kind === 'note.put') records.push(op.values.note ?? '');
    if (reject) { reject = false; throw new Error('synthetic write failure'); }
  };
  const view = interactive(() => FinishBar({
    store: s, target: { taskId: 't1', day: DAY, title: '기출 1회 풀기', undo: { firstOpId: 'op-check' } },
    end: how => ends.push(how), engaged() {}, notice: n => notices.push(n), initialMode: 'write',
    loopa: { write: true, public: true },
  }), async r => {
    if (r.kind !== 'put') return { ok: true, notes: [] };
    puts.push(r);
    if (offline) return { ok: false, reason: 'unavailable' };
    return { ok: true, id: 'n1', public: r.public };
  });
  t.after(view.unmount);
  const input = () => view.get('data-v4-finish-input');
  const key = (key: string, nativeEvent = {}) => {
    let prevented = false;
    input().onKeyDown({ key, nativeEvent, preventDefault() { prevented = true; } });
    return prevented;
  };
  return { ...view, puts, records, notices, ends, input, key,
    type: (value: string) => input().onChange({ currentTarget: { value } }),
    toggle: (checked: boolean) => view.get('data-loopa-public').onChange({ currentTarget: { checked } }),
    save: () => view.get('data-v4-finish-save'), retry: () => view.get('data-v4-finish-retry'),
    close: () => view.get('data-v4-finish-close').onClick() };
}

test('V3: composing Enter commits only the syllable, ordinary Enter saves privately only with the switch off', async t => {
  const b = writing(t);
  b.type('막혔어요');
  b.input().onCompositionStart();
  assert.equal(b.key('Enter'), false);
  assert.equal(b.key('Escape'), false);
  b.input().onCompositionEnd();
  assert.equal(b.key('Enter', { isComposing: true }), false);
  assert.equal(b.key('Enter', { keyCode: 229 }), false);
  assert.deepEqual(b.records, []);
  b.toggle(true);
  assert.equal(b.key('Enter'), true);
  await settle();
  assert.deepEqual([b.records, b.puts, b.ends], [[], [], []]);
  b.toggle(false);
  b.type('카카오 아이디 abc123');
  assert.equal(b.key('Enter'), true);
  await settle();
  assert.deepEqual(b.puts, [{ kind: 'put', task: 't1', body: '카카오 아이디 abc123', public: false }]);
  assert.deepEqual(b.ends, ['closed']);
});

test('D2: lock the public button through partial edits and recheck on click, then publish only by button', async t => {
  const b = writing(t);
  b.toggle(true);
  b.type('쉬었어요 010-1234-5678 qa@example.org');
  assert.equal(b.save().disabled, true);
  assert.match(b.html(), /<mark>010-1234-5678<\/mark>.*<mark>qa@example.org<\/mark>/);
  assert.doesNotMatch(b.html(), /그대로 공개|data-loopa-pii-keep/);
  b.type('쉬었어요 qa@example.org');
  assert.equal(b.save().disabled, true);
  b.save().onClick(); // even a direct invocation of the disabled handler must do nothing
  b.key('Enter');
  await settle();
  assert.deepEqual([b.records, b.puts], [[], []]);
  b.get('data-loopa-pii-strip').onClick();
  assert.equal(b.input().value, '쉬었어요');
  assert.equal(b.save().disabled, false);
  assert.equal(b.save().children, '공개로 저장');
  b.save().onClick();
  await settle();
  assert.deepEqual(b.puts, [{ kind: 'put', task: 't1', body: '쉬었어요', public: true }]);
  assert.equal(writing(t).get('data-loopa-public').checked, false);
});

test('D2: a match exposed by filtering or truncation also locks the public copy', t => {
  const b = writing(t);
  b.toggle(true);
  for (const value of ['qa@exam\u200bple.org', '가'.repeat(69) + '0101234567899', '가'.repeat(81) + ' 카톡: test1']) {
    b.type(value);
    assert.equal(b.save().disabled, true);
    b.save().onClick();
    assert.deepEqual(b.records, []);
  }
  b.type('가'.repeat(85) + ' 카톡: test1');
  b.get('data-loopa-pii-strip').onClick();
  assert.equal(b.input().value, '가'.repeat(85), 'removal does not cut the record to 80');
  assert.equal(b.save().disabled, false);
});

for (const close of ['✕', 'Escape', 'outside', 'unmount', 'outside + unmount']) {
  test('V3: ' + close + ' keeps the original line private even with the switch and warning on', async t => {
    const b = writing(t);
    const value = '길이 막혔어요 카톡: qa_123';
    b.type(value); b.toggle(true);
    assert.equal(b.save().disabled, true);
    if (close === '✕') b.close();
    else if (close === 'Escape') b.key('Escape');
    else if (close === 'outside') b.outside();
    else { if (close === 'outside + unmount') b.outside(); b.unmount(); }
    await settle();
    assert.deepEqual(b.records, [value]);
    assert.deepEqual(b.puts, [{ kind: 'put', task: 't1', body: value, public: false }]);
    assert.match(b.notices.at(-1)!.text, /나만 보이게/);
  });
}

test('D2: local failure rechecks edited text, allows private retry, and never upgrades a failed close', async t => {
  const b = writing(t, { reject: true });
  b.toggle(true); b.type('첫 시도'); b.save().onClick();
  await settle();
  assert.equal(b.retry().children, '공개로 저장');
  b.type('카카오:qa777');
  assert.equal(b.retry().disabled, true);
  b.retry().onClick(); b.key('Enter');
  await settle();
  assert.deepEqual(b.records, ['첫 시도']);
  assert.deepEqual(b.puts, []);
  b.toggle(false); b.retry().onClick();
  await settle();
  assert.deepEqual(b.puts, [{ kind: 'put', task: 't1', body: '카카오:qa777', public: false }]);

  const closed = writing(t, { reject: true });
  closed.toggle(true); closed.type('나만 볼 글'); closed.close();
  await settle();
  assert.equal(closed.get('data-loopa-public').checked, false);
  closed.retry().onClick();
  await settle();
  assert.deepEqual(closed.puts.map(p => p.public), [false]);
});

test('D2: one network retry keeps the same task, body and consent, including a private contact', async t => {
  for (const publish of [true, false]) {
    const b = writing(t, { offline: true });
    const body = publish ? '3주차 12-14쪽' : '전화 02-123-4567';
    b.toggle(true); b.type(body);
    if (publish) b.save().onClick(); else b.outside();
    await settle();
    assert.equal(b.notices.at(-1)?.action?.label, '다시 보내기');
    b.notices.at(-1)!.action!.run();
    await settle();
    assert.deepEqual(b.puts, Array(2).fill({ kind: 'put', task: 't1', body, public: publish }));
    assert.equal(b.notices.at(-1)?.action, undefined);
  }
});

test('D2: re-publication checks the saved line and its preview, without overriding a hide or blocking withdrawal', async t => {
  const line = { id: 'n1', task: 't1', flowId: FLOW, body: '막힌 곳 카톡:abc123', hidden: false, public: false };
  const puts: Put[] = [];
  const call: import('./notes-client').FlowNotesCall = async r => {
    if (r.kind === 'put') { puts.push(r); return { ok: true, public: true }; }
    return { ok: true, notes: [line] };
  };
  const { showFlowLine, showFlowLineWhy } = req('./MyFlowLine') as typeof import('./MyFlowLine');
  assert.equal(await showFlowLine(call, line), false);
  assert.match(String(await showFlowLineWhy(call, line)), /연락처/);
  assert.equal(await showFlowLine(call, { ...line, body: '글', makerHidden: true }), false);
  const view = interactive(() => FlowLineRow({ taskId: 't1', canPublish: true, initial: line })!, call);
  t.after(view.unmount);
  await settle();
  assert.match(view.html(), /<mark>카톡:abc123<\/mark>/);
  assert.doesNotMatch(view.html(), /그대로 공개|show-anyway/);
  assert.equal(view.get('data-loopa-my-line-show').disabled, true);
  view.get('data-loopa-my-line-show').onClick();
  view.get('data-loopa-my-line-strip').onClick();
  assert.deepEqual(puts, [], 'removing a match is not consent');
  assert.equal(view.get('data-loopa-my-line-show').disabled, false);
  view.get('data-loopa-my-line-show').onClick();
  await settle();
  assert.deepEqual(puts, [{ kind: 'put', task: 't1', body: '막힌 곳', public: true }]);
  const row = (over: Partial<import('./notes-client').MyFlowLine>) => renderToStaticMarkup(
    <FlowNotesContext.Provider value={call}><FlowLineRow taskId="t1" canPublish initial={{ ...line, ...over }} /></FlowNotesContext.Provider>);
  assert.match(row({ public: true }), /data-loopa-my-line-off/);
  assert.doesNotMatch(row({ makerHidden: true }), /data-loopa-my-line-show|data-loopa-my-line-strip/);
});

test('D2: both authenticated API backends reject a contact before writing and allow unchanged private text', async () => {
  const seen: unknown[] = [];
  const rpc: typeof fetch = async (_url, init) => {
    seen.push(JSON.parse(String(init?.body)).op);
    return Response.json({ ok: true });
  };
  const local = { repo: {}, notes: { handle: (_repo: unknown, _owner: string, body: unknown) => {
    seen.push(body); return { ok: true };
  } } } as unknown as Parameters<typeof createFlowNotesHandler>[2];
  const switches = { write: true, public: true };
  for (const memory of [false, true]) {
    const token = memory ? 'Bearer tu-local-fixture.00000000-0000-4000-8000-000000000001' : 'Bearer ' + 'a'.repeat(40);
    const handle = createFlowNotesHandler(memory ? { ...ENV, FLOWME_ALPHA_TU_BACKEND: 'memory' } : ENV, rpc, local, switches);
    const put = { kind: 'put', task: 't1', public: true, body: '카카오: abc123' };
    assert.equal((await handle(post(put))).status, 401);
    const count = seen.length;
    for (const body of ['010-1234-5678', 'qa@example.org', '카톡 ID: qa123', '카카오: abc123']) {
      const res = await handle(post({ ...put, body }, token));
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { ok: false, reason: 'contact' });
    }
    assert.equal((await handle(post({ ...put, anyway: true }, token))).status, 400);
    assert.equal(seen.length, count);
    for (const allowed of [{ ...put, public: false }, { ...put, body: '테헤란로 12, 3주차 12-14쪽 @qa123' }]) {
      assert.equal((await handle(post(allowed, token))).status, 200);
      const { kind, ...rest } = allowed;
      assert.deepEqual(seen.at(-1), memory ? allowed : { action: kind, ...rest });
    }
    assert.equal((await handle(post({ kind: 'unpublish', id: '00000000-0000-4000-8000-00000000a001' }, token))).status, 200);
  }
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

const { applyReview, keepReview, pendingReview, readReview, previousReview, REVIEW_STALE, REVIEW_UNDO_MS } =
  req('../../../../lib/flow/task-unit/flow/review-state') as typeof import('../../../../lib/flow/task-unit/flow/review-state');
type Review = import('./notes-client').MyFlowLine;
type Change = import('../../../../lib/flow/task-unit/flow/review-state').ReviewChange;
type Row = import('../../../../lib/flow/task-unit/model/stage3').RecordNote;
const target = { target: 'task', id: 't1', day: DAY } as const;
const original: Review = { id: 'review-id', task: 't1', flowId: FLOW, body: '처음', public: true, hidden: false };

function detailFixture(t: import('node:test').TestContext, initial: Review | null = null, record = initial?.body ?? '') {
  const s = store([task('t1')]);
  const server = { line: initial, fail: 0, reject: 0, puts: [] as Put[], deletes: 0, recordWrites: 0 };
  const row: Row = { target_type: 'task', target_id: 't1', day: DAY, version: 'v1', seq: 1,
    created_at: DAY, updated_at: DAY, deleted_at: null, device_id: 'device-1', at_ms: 1,
    fields: record ? { feel: 'hard', note: record } : { feel: 'hard' } };
  s.getRecordNotes = () => [row];
  s.commitOps = async ops => {
    server.recordWrites++;
    if (server.reject > 0) { server.reject--; throw Error('synthetic record failure'); }
    const op = ops[0];
    assert.ok(op.kind === 'note.put' || op.kind === 'note.delete');
    assert.deepEqual([op.target, op.id, op.day, op.expected], ['task', 't1', DAY, row.version]);
    row.fields = op.kind === 'note.put' ? op.values : {};
    row.version += '+';
  };
  const call: import('./notes-client').FlowNotesCall = async r => {
    if (r.kind === 'mine') return { ok: true, notes: server.line ? [server.line] : [] };
    if (r.kind === 'put') {
      server.puts.push(r);
      if (server.fail > 0) { server.fail--; return { ok: false, reason: 'unavailable' }; }
      const key = 'task' in r ? { task: r.task } : { task: null, repeat: r.repeat, day: r.day };
      server.line = { ...(server.line ?? original), ...key, body: r.body, public: r.public };
      return { ok: true, id: server.line.id, public: r.public };
    }
    if (r.kind === 'delete') { server.deletes++; server.line = null; }
    if (r.kind === 'unpublish' && server.line) server.line = { ...server.line, public: false };
    return { ok: true };
  };
  const mount = (readOnly = false) => {
    const view = interactive(() => FlowLineRow({ taskId: target.id, store: s, target, canPublish: true, readOnly })!, call);
    t.after(view.unmount);
    return view;
  };
  keepReview(s.owner, target, null);
  t.after(() => keepReview(s.owner, target, null));
  return { s, server, row, call, mount };
}

type DetailView = ReturnType<typeof interactive>;
const typeReview = (v: DetailView, value: string) => v.get('data-review-input').onChange({ currentTarget: { value } });
async function ready(v: DetailView) {
  await settle();
  for (let i = 0; i < 200 && v.html().includes('aria-busy="true"'); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.doesNotMatch(v.html(), /aria-busy="true"/);
}

test('F0.5.4 first review: IME Enter is composition, ordinary Enter saves only private, no actions read-only', async t => {
  const { mount, server, row } = detailFixture(t);
  const v = mount(); await ready(v);
  assert.match(v.html(), /후기 남기기/);
  v.get('data-review-edit').onClick();
  typeReview(v, '한글 후기');
  const input = () => v.get('data-review-input');
  const enter = (nativeEvent = {}) => input().onKeyDown({ key: 'Enter', nativeEvent, stopPropagation() {}, preventDefault() {} });
  assert.equal(v.get('data-review-public').checked, false);
  input().onCompositionStart(); enter(); input().onCompositionEnd();
  enter({ keyCode: 229 }); enter({ isComposing: true });
  v.get('data-review-public').onChange({ currentTarget: { checked: true } }); enter();
  await ready(v); assert.equal(server.recordWrites, 0); assert.equal(server.puts.length, 0);
  v.get('data-review-public').onChange({ currentTarget: { checked: false } });
  enter(); await ready(v);
  assert.deepEqual(row.fields, { feel: 'hard', note: '한글 후기' });
  assert.deepEqual(server.puts, [{ kind: 'put', task: 't1', public: false, body: '한글 후기' }]);
  const ro = mount(true); await ready(ro);
  assert.match(ro.html(), /나만 보여요/); assert.doesNotMatch(ro.html(), /<button|<input/);
});

test('F0.5.7/9 a fresh detail sees withdrawal and the maker hide survives withdrawal and private edits', async t => {
  const { mount, server } = detailFixture(t, { ...original, makerHidden: true });
  const v = mount(); await ready(v);
  assert.match(v.html(), /만든 사람이 숨겼어요/);
  assert.doesNotMatch(v.html(), /data-loopa-my-line-show|data-public=/);
  v.get('data-loopa-my-line-off').onClick(); await ready(v);
  assert.equal(server.line?.public, false);
  const second = mount(); await ready(second);
  assert.doesNotMatch(second.html(), /data-loopa-my-line-show|data-loopa-my-line-off/);
  second.get('data-review-edit').onClick(); typeReview(second, '고친 후기');
  assert.doesNotMatch(second.html(), /data-review-public/);
  second.get('data-review-save').onClick(); await ready(second);
  assert.equal(server.line?.makerHidden, true); assert.equal(server.line?.public, false);
  assert.match(second.html(), /만든 사람이 숨겼어요/);
});

test('F0.5.8 public edit rechecks D2 before either write, full record and 80-character copy keep a single id', async t => {
  const { mount, server, row } = detailFixture(t, original);
  const v = mount(); await ready(v);
  v.get('data-review-edit').onClick();
  for (const text of ['내용 010-1234-5678', 'qa@exam\u200bple.org', '가'.repeat(82) + ' 카톡: qa123']) {
    typeReview(v, text);
    assert.equal(v.get('data-review-save').disabled, true);
    v.get('data-review-save').onClick(); await ready(v);
    assert.deepEqual([server.recordWrites, server.puts.length], [0, 0]);
  }
  v.get('data-loopa-my-line-strip').onClick();
  v.get('data-review-save').onClick(); await ready(v);
  assert.deepEqual(row.fields, { note: '가'.repeat(82), feel: 'hard' });
  assert.equal(server.line?.id, original.id);
  assert.equal(server.line?.body, '가'.repeat(80)); assert.equal(server.line?.public, true);
  v.get('data-loopa-my-line-off').onClick(); await ready(v);
  const second = mount(); await ready(second);
  assert.match(second.html(), /나만 보여요/); assert.equal(row.fields.note.length, 82);
});

test('F0.5.10 delete confirms, clears only matching text, undo restores full record privately', async t => {
  const text = '한'.repeat(90);
  const { mount, row, server } = detailFixture(t, { ...original, body: text.slice(0, 80) }, text);
  const v = mount(); await ready(v);
  v.get('data-loopa-my-line-delete').onClick();
  assert.equal(server.deletes, 0); assert.match(v.html(), /내 기록에서도/);
  v.get('data-loopa-my-line-delete-yes').onClick(); await ready(v);
  assert.deepEqual(row.fields, { feel: 'hard' }); assert.equal(server.line, null);
  v.get('data-review-undo').onClick(); await ready(v);
  assert.deepEqual(row.fields, { feel: 'hard', note: text }); assert.equal(server.puts.length, 0);
  assert.match(v.html(), /나만 보여요/);
});

test('F0.5.10 undo expires at 5 s and never clears unrelated text', async t => {
  const { mount, row, server } = detailFixture(t, original);
  const v = mount(); await ready(v);
  const clock = t.mock.method(Date, 'now', () => 1000);
  v.get('data-loopa-my-line-delete').onClick(); v.get('data-loopa-my-line-delete-yes').onClick(); await ready(v);
  assert.equal(REVIEW_UNDO_MS, 5000);
  clock.mock.mockImplementation(() => 6000);
  v.get('data-review-undo').onClick(); await ready(v);
  assert.deepEqual(row.fields, { feel: 'hard' }); assert.equal(server.line, null);
  const other = detailFixture(t, original, '별개의 내 기록');
  const d = other.mount(); await ready(d);
  d.get('data-loopa-my-line-delete').onClick(); d.get('data-loopa-my-line-delete-yes').onClick(); await ready(d);
  assert.equal(other.server.line, null); assert.equal(other.row.fields.note, '별개의 내 기록');
});

test('F0.5.11 second failure persists through reopen, retry only the missing side, no duplicate put after lost reply', async t => {
  const { mount, row, server, s, call } = detailFixture(t);
  server.fail = 2;
  const v = mount(); await ready(v);
  v.get('data-review-edit').onClick(); typeReview(v, '다시 시도할 후기');
  v.get('data-review-public').onChange({ currentTarget: { checked: true } });
  v.get('data-review-save').onClick(); await ready(v);
  v.get('data-review-retry').onClick(); await ready(v); v.unmount();
  assert.equal(server.puts.length, 2); assert.equal(row.fields.note, '다시 시도할 후기');
  const job = pendingReview(s.owner, target)!;
  assert.equal(job.publish, true);
  assert.equal(pendingReview('other', target), null);
  const second = mount(); await ready(second);
  assert.match(second.html(), /못 보냄/);
  second.get('data-review-retry').onClick(); await ready(second);
  assert.equal(server.recordWrites, 1); assert.equal(server.puts.length, 3);
  assert.equal(pendingReview(s.owner, target), null);
  assert.equal((await applyReview(s, call, target, job, true)).ok, true);
  assert.equal(server.puts.length, 3);
  assert.equal(server.line?.public, true);
});

test('F0.5.11 remote deletion succeeds first, rejected record command retries without a second deletion', async t => {
  const { mount, row, server } = detailFixture(t, original);
  const v = mount(); await ready(v);
  server.reject = 1;
  v.get('data-loopa-my-line-delete').onClick(); v.get('data-loopa-my-line-delete-yes').onClick(); await ready(v);
  assert.equal(server.line, null); assert.equal(row.fields.note, original.body);
  v.get('data-review-retry').onClick(); await ready(v);
  assert.equal(server.deletes, 1); assert.deepEqual(row.fields, { feel: 'hard' });
  assert.match(v.html(), /되돌리기/);
});

test('F0.5.11 a retry cannot republish after withdrawal, overwrite a newer day note, or bypass contact checks', async t => {
  const { s, call, row, server } = detailFixture(t, original);
  const job: Change = { action: 'save', text: '두 번째', before: '처음', publish: true, prior: previousReview(original) };
  server.line = { ...original, public: false };
  assert.equal((await applyReview(s, call, target, job, true)).message, REVIEW_STALE);
  server.line = original;
  row.fields.note = '다른 기기';
  assert.equal((await applyReview(s, call, target, job, true)).message, REVIEW_STALE);
  assert.match((await applyReview(s, call, target, { ...job, text: 'qa@example.org' }, true)).message!, /연락처/);
  assert.deepEqual([server.puts.length, server.recordWrites], [0, 0]);
});

test('F0.5.7 repeat: key by occurrence day and series even when completed late, never send its id as a task', async t => {
  const { s, call, server } = detailFixture(t);
  const k = { target: 'repeat', id: 'rep-1', day: DAY } as const;
  s.getOccurrences = () => [{ repeat_id: k.id, day: DAY, status: 'done', done_on: '2026-12-13' } as never];
  const row: Row = { target_type: 'repeat', target_id: k.id, day: DAY, version: 'v1', seq: 1,
    created_at: DAY, updated_at: DAY, deleted_at: null, device_id: 'device-1', at_ms: 1, fields: {} };
  s.getRecordNotes = () => [row];
  s.commitOps = async ([op]) => {
    assert.ok(op.kind === 'note.put');
    assert.deepEqual([op.id, op.day, op.target], ['rep-1', DAY, 'repeat']);
    row.fields = op.values;
  };
  const v = interactive(() => FlowLineRow({ taskId: k.id, store: s, target: k, canPublish: true })!, call);
  t.after(v.unmount); await ready(v);
  v.get('data-review-edit').onClick(); typeReview(v, '토요일에 한 것');
  v.get('data-review-save').onClick(); await ready(v);
  assert.equal(row.fields.note, '토요일에 한 것'); assert.equal(server.puts.length, 0);
  v.get('data-loopa-my-line-show').onClick(); await ready(v);
  const put = { kind: 'put', repeat: k.id, day: DAY, public: true, body: '토요일에 한 것' };
  assert.deepEqual(server.puts, [put]);
  v.get('data-review-edit').onClick(); typeReview(v, 'qa@example.org');
  assert.equal(v.get('data-review-save').disabled, true);
  const long = '회'.repeat(85);
  typeReview(v, long);
  v.get('data-review-save').onClick(); await ready(v);
  assert.equal(row.fields.note, long);
  assert.deepEqual(server.puts, [put, { ...put, body: long.slice(0, 80) }]);
  v.get('data-loopa-my-line-off').onClick(); await ready(v);
  assert.equal(server.line?.public, false);
  const raw = { ...original, task: null, repeat: k.id, day: DAY };
  const selected = await readReview(async () => ({ ok: true, notes: [
    { ...raw, day: '2026-12-13', id: 'later' }, { ...raw, repeat: 'rep-2', id: 'different' }, raw,
  ] }), k);
  assert.equal(selected?.id, raw.id);
  const seen = new Set<string>();
  const lines = readMyLines({ ok: true, notes: [raw, { ...raw, id: 'later', day: '2026-12-13' }] });
  assert.deepEqual(undoneWithPublicOccurrence(s, lines, seen), []);
  s.getOccurrences = () => [{ repeat_id: k.id, day: DAY, status: 'open' } as never];
  assert.deepEqual(undoneWithPublicOccurrence(s, lines, seen), [raw.id]);
  assert.deepEqual(undoneWithPublicOccurrence(s, lines, seen), []);
});

test('default menu offers the same review as the completion bar only for a finished received step', () => {
  const { LineMenu } = req('../today/LineMenu') as typeof import('../today/LineMenu');
  const { taskReviewTarget } = req('./MyFlowLine') as typeof import('./MyFlowLine');
  const cut = { ...localCut, received: ['flow-x'] };
  const row = task('t1');
  const menu = (review?: () => void) => renderToStaticMarkup(<LineMenu task={row} choose={() => {}} close={() => {}} review={review} />);
  assert.doesNotMatch(menu(), /후기 쓰기/);
  assert.match(menu(() => {}), /후기 쓰기/);
  assert.deepEqual(taskReviewTarget(row, imports, cut), { target: 'task', id: 't1', day: DAY });
  for (const other of [task('private'), task('t1', { status: 'open' }), task('t1', { parent_id: 'p' }), task('t1', { deleted_at: DAY })])
    assert.equal(taskReviewTarget(other, imports, cut), null);
  assert.equal(taskReviewTarget(row, [{ ...imports[0], undone: true }], cut), null);
  assert.equal(taskReviewTarget(row, imports, { ...cut, received: [] }), null);
});

test('a repeated Flow step uses the finished occurrence’s scheduled day, even when checked later', () => {
  const { repeatReviewTarget } = req('./MyFlowLine') as typeof import('./MyFlowLine');
  const cut = { ...localCut, received: ['flow-x'] };
  const repeat = { id: 't1', folder_id: 'f1', deleted_at: null } as import('../../../../lib/flow/task-unit/model/stage3').TuRepeat;
  const occurrence = { repeat_id: 't1', day: DAY, done_on: '2026-12-13', status: 'done', deleted_at: null } as import('../../../../lib/flow/task-unit/model/stage3').TuOccurrence;
  assert.deepEqual(repeatReviewTarget(repeat, occurrence, imports, cut), { target: 'repeat', id: 't1', day: DAY });
  assert.equal(repeatReviewTarget(repeat, { ...occurrence, status: 'open' }, imports, cut), null);
  assert.equal(repeatReviewTarget(repeat, { ...occurrence, repeat_id: 'other' }, imports, cut), null);
  assert.equal(repeatReviewTarget(repeat, { ...occurrence, deleted_at: DAY }, imports, cut), null);
  assert.equal(repeatReviewTarget(repeat, occurrence, [], cut), null);
});

// Use the same entry point as a check in the default task and repeat rows.
function completionBar(s: TuStore, entry: import('./notes-client').ReviewEntry, copies = imports) {
  const { TaskActionsProvider } = req('../actions/TaskActions') as typeof import('../actions/TaskActions');
  const { ReviewEntryContext } = req('./notes-client') as typeof import('./notes-client');
  const calls: import('../../../../lib/flow/task-unit/server/flow-notes-wire').FlowNotesRequest[] = [];
  let checked = false;
  function Check() {
    const view = TaskActionsProvider({ store: s, children: null });
    if (!checked) {
      const provider = view.props.children.props.children.find((child: React.ReactElement) => child?.type === ReviewEntryContext.Provider);
      checked = true;
      provider.props.value(entry);
    }
    return view;
  }
  const html = renderToStaticMarkup(
    <FirstCutContext.Provider value={{ ...localCut, received: ['flow-x'] }}>
      <FlowContext.Provider value={{ imports: copies } as never}>
        <FlowNotesContext.Provider value={async r => { calls.push(r); return { ok: true }; }}>
          <Check />
        </FlowNotesContext.Provider>
      </FlowContext.Provider>
    </FirstCutContext.Provider>);
  return { html, calls };
}

test('a deleted round before the live round does not suppress the completion bar', () => {
  const s = store([]);
  s.getFolders = () => [];
  s.getRepeats = () => [{ id: 't1', folder_id: 'f1' } as never];
  const round = { repeat_id: 't1', day: DAY, status: 'done', deleted_at: null };
  const deleted = { ...round, deleted_at: DAY };
  const entry = { target: 'repeat' as const, id: 't1', day: DAY, open: false };
  s.getOccurrences = () => [deleted, round] as never;
  assert.match(completionBar(s, entry).html, /후기 쓰기/);
  s.getOccurrences = () => [deleted] as never;
  assert.doesNotMatch(completionBar(s, entry).html, /후기 쓰기/);
});

test('the default completion bar reports the last checkable step of this copy, preserving consent', () => {
  const copy = { ...imports[0], items: [...imports[0].items, { id: 't2', stepId: 's1' }, { id: 'base', stepId: '#anchor' }] };
  const other = { ...imports[0], folderId: 'f2', items: [{ id: 'other', stepId: 's2' }] };
  const rows = [task('t1'), task('t2', { status: 'open' }), task('other', { folder_id: 'f2', status: 'open' }),
    task('base', { status: 'open', own_values: { milestone: true } }), task('personal')];
  const s = store(rows);
  s.getFolders = () => [];
  const report = (id: string, open = false) => completionBar(s, { target: 'task', id, day: DAY, open }, [other, copy]).calls;
  assert.equal(report('t1').some(r => r.kind === 'follow' && r.finished), false);
  rows[1] = task('t2');
  assert.deepEqual(report('t2'), [{ kind: 'follow', flowId: 'flow-x', counted: null, finished: true }]);
  assert.deepEqual(report('personal'), []);
  assert.deepEqual(report('t2', true), []);
});
