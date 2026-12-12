// 첫 판 5·6 (REQ 3-1, 총괄 12/12): 후기 only on invited makers' Flows, at most 5 turned public a day, one open report per
// target, and the maker's 내 페이지에서 숨기기 with '만든 사람이 숨긴 후기 N개'. The memory fixture (the local copy of the DB
// delta reviews-first-cut), the API switch, and the page pieces with the switch off and on. Synthetic rows only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FLOW_LINE_COPY, FLOW_MAKER_HIDE, MAKER_HIDE_COPY, PUBLIC_NOTES_DAY_CAP, makerHiddenLine, readMakerHidden, readPublicNotes, type PublicNotes,
} from '../../../../lib/flow/task-unit/flow/loopa';
import { createFlowNotesHandler } from '../../../../lib/flow/task-unit/server/flow-notes-handler';
import { FlowNotesMemory } from '../../../../lib/flow/task-unit/server/flow-notes-memory';
import { validNotesRequest, notesRpc } from '../../../../lib/flow/task-unit/server/flow-notes-wire';
import type { PageLoopState } from './PageLoop';
// The components use the classic JSX runtime under tsx.
Object.assign(globalThis, { React });
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
const { showFlowLineWhy } = req('./MyFlowLine') as typeof import('./MyFlowLine');
const { ReportSheet, StepNotes } = req('./PageLoop') as typeof import('./PageLoop');

const FLOW = 'flow-11111111-2222-4333-8444-555555555555';
const maker = '00000000-0000-4000-8000-0000000000a1', other = '00000000-0000-4000-8000-0000000000b2';
const writer = (n: number) => '00000000-0000-4000-8000-0000000001' + String(n).padStart(2, '0');
const repo = { publishedFlow: () => ({ steps: [{ id: 'step-1' }, { id: 'step-2' }] }), flowAuthor: () => maker } as unknown as Parameters<FlowNotesMemory['handle']>[0];
const DAY = 86400_000;

/** Every task done and from step-1 of FLOW (the import rules have their own tests). */
function memory(clock: { now: number }) {
  const m = new FlowNotesMemory(() => clock.now);
  const inner = m as unknown as { task: () => unknown; origin: (r: unknown, o: string, t: string) => unknown };
  inner.task = () => ({ status: 'done', parent_id: null });
  inner.origin = (_r, _o, task) => ({ flowId: FLOW, stepId: task.startsWith('s2') ? 'step-2' : 'step-1' });
  return m;
}
const put = (m: FlowNotesMemory, who: string, task: string, body = '주말에 몰아서 했어요', pub = true) =>
  m.handle(repo, who, { kind: 'put', task, body, public: pub }) as { ok: boolean; id: string; public: boolean; closed?: true; capped?: true };
const read = (m: FlowNotesMemory) => readPublicNotes(m.handle(repo, null, { kind: 'public', flowId: FLOW }))!;

test('switches off; the API answers maker.* only with FLOW_MAKER_HIDE, and the wire is strict', async () => {
  assert.equal(FLOW_MAKER_HIDE, false);
  assert.equal(PUBLIC_NOTES_DAY_CAP, 5);
  assert.equal(validNotesRequest({ kind: 'maker.hide', note: '9b2c1f0e-1111-4222-8333-444455556666', hide: true }), true);
  assert.equal(validNotesRequest({ kind: 'maker.hide', note: 'x', hide: true }), false);
  assert.equal(validNotesRequest({ kind: 'maker.hidden', flowId: FLOW }), true);
  assert.deepEqual(notesRpc({ kind: 'maker.hide', note: 'n', hide: false }), { fn: 'flowme_tu_flow_maker_hide_v1', args: { note_id: 'n', hide: false } });
  const env = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development', FLOWME_ALPHA_TU_PUBLIC: 'enabled' };
  const post = (h: ReturnType<typeof createFlowNotesHandler>) => h(new Request('http://localhost:3104/api/alpha/flow-notes', { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.' + maker }, body: JSON.stringify({ kind: 'maker.hidden', flowId: FLOW }) }));
  assert.equal((await post(createFlowNotesHandler(env, undefined, undefined, { write: true, public: true }))).status, 404, 'maker switch off');
  const on = await post(createFlowNotesHandler(env, undefined, { repo, notes: new FlowNotesMemory() }, { write: true, public: true, maker: true }));
  assert.equal(on.status, 200);
  assert.deepEqual(await on.json(), { ok: true, notes: [] });
});

test('5: [공개로 저장] on a Flow whose maker is not invited saves 나만 보여요; the page shows none', () => {
  const clock = { now: Date.UTC(2026, 11, 12, 3) };
  const m = memory(clock);
  const r = put(m, writer(1), 't1');
  assert.equal(r.ok, true);
  assert.equal(r.public, false);
  assert.equal(r.closed, true);
  m.publicMakers.add(maker);
  assert.equal(put(m, writer(1), 't1').public, true, 'once invited, the same 후기 goes public');
  assert.equal(read(m).notes, 1);
  m.publicMakers.delete(maker);
  assert.equal(read(m).notes, 0, 'taken off the list: nothing shows');
});

test('5: five public 후기 a day per account (Asia/Seoul); re-saving one already public costs nothing; the next day opens again', () => {
  const clock = { now: Date.UTC(2026, 11, 12, 3) }; // 12:00 in Seoul
  const m = memory(clock);
  m.publicMakers.add(maker);
  for (let i = 1; i <= PUBLIC_NOTES_DAY_CAP; i++) assert.equal(put(m, writer(1), 't' + i).public, true);
  const sixth = put(m, writer(1), 't6');
  assert.deepEqual([sixth.ok, sixth.public, sixth.capped], [true, false, true]);
  assert.equal(put(m, writer(1), 't1', '고쳐 쓴 후기').public, true, 'editing a public one is not a new one');
  assert.equal(put(m, writer(2), 't6').public, true, 'another account has its own five');
  // Off and on again the same day is the same 후기: still allowed.
  m.handle(repo, writer(1), { kind: 'unpublish', id: put(m, writer(1), 't2').id });
  assert.equal(put(m, writer(1), 't2').public, true);
  const id = put(m, writer(1), 't1').id;
  assert.deepEqual(m.handle(repo, writer(1), { kind: 'delete', id }), { ok: true, deleted: true });
  assert.equal(put(m, writer(1), 't6').capped, true, 'deleting never refunds the slot');
  assert.equal(put(m, writer(1), 't1').capped, true, 'writing again after deletion is a new note');
  clock.now = Date.UTC(2026, 11, 12, 15, 1); // 00:01 on 12/13 in Seoul
  assert.equal(put(m, writer(1), 't6').public, true);
});

test('5: reports on the same target merge into one, whatever the reason; 개인정보 joining 광고 still folds', () => {
  const clock = { now: Date.UTC(2026, 11, 12, 3) };
  const m = memory(clock);
  m.publicMakers.add(maker);
  m.operators.add(other);
  const id = put(m, writer(1), 't1').id;
  for (const reason of ['spam', 'other', 'privacy'] as const) assert.deepEqual(m.handle(repo, null, { kind: 'report', flowId: FLOW, noteId: id, reason, body: null }), { ok: true });
  m.handle(repo, null, { kind: 'report', flowId: FLOW, noteId: null, reason: 'spam', body: null });
  m.handle(repo, null, { kind: 'report', flowId: FLOW, noteId: null, reason: 'copied', body: null });
  const list = (m.handle(repo, other, { kind: 'op.reports', before: null }) as { reports: { reason: string; hits: number; kind: string }[] }).reports;
  assert.deepEqual(list.map(r => [r.kind, r.reason, r.hits]).sort(), [['flow', 'spam', 2], ['note', 'privacy', 3]]);
  assert.equal(read(m).steps[0].notes[0].folded, true);
});

test('6: the maker hides and brings back; the count leaves out withdrawn and operator-hidden 후기; nobody else can hide', () => {
  const clock = { now: Date.UTC(2026, 11, 12, 3) };
  const m = memory(clock);
  m.publicMakers.add(maker);
  m.operators.add(other);
  const a = put(m, writer(1), 't1').id, b = put(m, writer(2), 't1').id, c = put(m, writer(3), 's2-x').id;
  assert.deepEqual(m.handle(repo, other, { kind: 'maker.hide', note: a, hide: true }), { ok: false, reason: 'not-found' }, 'not the maker (even the operator)');
  assert.deepEqual(m.handle(repo, maker, { kind: 'maker.hide', note: a, hide: true }), { ok: true, changed: true });
  let page = read(m);
  assert.deepEqual(page.steps.map(s => [s.id, s.total, s.makerHidden ?? 0]), [['step-1', 1, 1], ['step-2', 1, 0]]);
  assert.ok(!page.steps[0].notes.some(n => n.id === a));
  assert.deepEqual(readMakerHidden(m.handle(repo, maker, { kind: 'maker.hidden', flowId: FLOW }))!.map(n => n.id), [a]);
  assert.equal(readMakerHidden(m.handle(repo, writer(1), { kind: 'maker.hidden', flowId: FLOW })), null, 'only the maker reads the list');
  const mine = (m.handle(repo, writer(1), { kind: 'mine' }) as { notes: { makerHidden: boolean }[] }).notes[0];
  assert.equal(mine.makerHidden, true, "the writer's 자세히 says 만든 사람이 숨겼어요");
  assert.equal((m.handle(repo, maker, { kind: 'stats', flowId: FLOW }) as { notes: number }).notes, 2);
  assert.deepEqual(m.handle(repo, null, { kind: 'report', flowId: FLOW, noteId: a, reason: 'spam', body: null }), { ok: false, reason: 'not-found' });
  // The writer withdraws it: it leaves the count. Shown again, it is still the maker's hidden one.
  m.handle(repo, writer(1), { kind: 'unpublish', id: a });
  assert.equal(read(m).steps[0].makerHidden ?? 0, 0);
  put(m, writer(1), 't1');
  assert.equal(read(m).steps[0].makerHidden, 1);
  // The operator hides b: the maker cannot hide it (it is not shown) and it is not in the count.
  m.handle(repo, other, { kind: 'op.act', action: 'hide', note: b });
  assert.deepEqual(m.handle(repo, maker, { kind: 'maker.hide', note: b, hide: true }), { ok: false, reason: 'not-found' });
  // 되살리기: back on the page, the count goes.
  assert.deepEqual(m.handle(repo, maker, { kind: 'maker.hide', note: a, hide: false }), { ok: true, changed: true });
  page = read(m);
  assert.deepEqual(page.steps.map(s => [s.id, s.total, s.makerHidden ?? 0]), [['step-1', 1, 0], ['step-2', 1, 0]]);
  assert.ok(page.steps[0].notes.some(n => n.id === a));
  assert.ok(c);
  // A step with only a hidden 후기 still comes back, with its count.
  m.handle(repo, maker, { kind: 'maker.hide', note: c, hide: true });
  assert.deepEqual(read(m).steps.find(s => s.id === 'step-2'), { id: 'step-2', total: 0, notes: [], makerHidden: 1 });
  clock.now += DAY;
});

test('DB rehearsal P1-2·P1-3 (as reviews-first-cut): a hidden 후기 deleted and written again stays hidden; a folded one is not in the maker\'s list', () => {
  const clock = { now: Date.UTC(2026, 11, 12, 3) };
  const m = memory(clock);
  m.publicMakers.add(maker);
  const a = put(m, writer(1), 't1').id;
  m.handle(repo, maker, { kind: 'maker.hide', note: a, hide: true });
  // P1-2: the writer deletes it: the row stays with its words gone, so writing again keeps the maker's hide.
  assert.deepEqual(m.handle(repo, writer(1), { kind: 'delete', id: a }), { ok: true, deleted: true, cleared: true });
  const again = put(m, writer(1), 't1', '다시 쓴 후기');
  assert.equal(again.id, a, 'the same row');
  assert.equal(again.public, true);
  assert.ok(!read(m).steps[0]?.notes.some(n => n.id === a), 'still off the page');
  assert.equal(read(m).steps[0].makerHidden, 1);
  // One not hidden is deleted for good, as before.
  const b = put(m, writer(2), 't1').id;
  assert.deepEqual(m.handle(repo, writer(2), { kind: 'delete', id: b }), { ok: true, deleted: true });
  // P1-3: a 개인정보 report folds the hidden one: it leaves the maker's list (its words are the operator's to read) and the count.
  const c = put(m, writer(3), 't1').id;
  m.handle(repo, null, { kind: 'report', flowId: FLOW, noteId: c, reason: 'privacy', body: null });
  // The report reached c while it showed; hidden afterwards, it stays out of the list.
  assert.deepEqual(m.handle(repo, maker, { kind: 'maker.hide', note: c, hide: true }), { ok: true, changed: true });
  assert.deepEqual(readMakerHidden(m.handle(repo, maker, { kind: 'maker.hidden', flowId: FLOW }))!.map(n => n.id), [a]);
  assert.equal(read(m).steps[0].makerHidden, 1, 'the count leaves it out too');
});

test('5: 할 일 자세히 [다른 사람에게도 보이기] says why it stayed 나만 보여요', async () => {
  const call = (reply: Record<string, unknown>) => async () => reply;
  assert.equal(await showFlowLineWhy(call({ ok: true, public: true }) as never, { task: 't', body: 'x' }), true);
  assert.equal(await showFlowLineWhy(call({ ok: true, public: false, closed: true }) as never, { task: 't', body: 'x' }), FLOW_LINE_COPY.closed);
  assert.equal(await showFlowLineWhy(call({ ok: true, public: false, capped: true }) as never, { task: 't', body: 'x' }), FLOW_LINE_COPY.capped);
});

// ───────── the page ─────────
const data: PublicNotes = { notes: 1, steps: [{ id: 'step-1', total: 1, notes: [{ id: 'n1', month: '2026-12', body: '첫 주가 제일 힘들어요' }] }],
  people: { any: false, count: null, finished: null } };
const loop = (over: Partial<PageLoopState> = {}): PageLoopState => ({ on: true, data, stats: null, operator: false, fold: () => {}, hide: async () => true,
  anon: async () => ({ ok: true }), signed: null, maker: false, makerHidden: [], makerHide: async () => true, ...over });

test('6 off: the step and the report sheet are as before (no maker parts)', () => {
  const html = renderToStaticMarkup(React.createElement(StepNotes, { loop: loop(), stepId: 'step-1', onReport: () => {} }));
  assert.ok(html.includes('따라 한 사람 후기 1'));
  assert.ok(!/data-loopa-maker|숨긴 후기/.test(html));
  const sheet = renderToStaticMarkup(React.createElement(ReportSheet, { loop: loop(), flowId: FLOW, noteId: 'n1', close: () => {}, storage: null }));
  assert.ok(!sheet.includes(MAKER_HIDE_COPY.hide));
});

test('6 on: everyone sees the count; the maker sees the hidden 후기 dimmed with [되살리기] and [내 페이지에서 숨기기] above 신고', () => {
  const hidden: PublicNotes = { ...data, steps: [{ ...data.steps[0], makerHidden: 2 }, { id: 'step-2', total: 0, notes: [], makerHidden: 1 }] };
  const visitor = renderToStaticMarkup(React.createElement(StepNotes, { loop: loop({ data: hidden }), stepId: 'step-1', onReport: () => {} }));
  assert.ok(visitor.includes(makerHiddenLine(2)));
  assert.ok(!visitor.includes(MAKER_HIDE_COPY.restore));
  const onlyHidden = renderToStaticMarkup(React.createElement(StepNotes, { loop: loop({ data: hidden }), stepId: 'step-2', onReport: () => {} }));
  assert.ok(onlyHidden.includes(makerHiddenLine(1)) && !onlyHidden.includes('따라 한 사람 후기'));
  const owner = loop({ data: hidden, maker: true, makerHidden: [{ id: 'n9', stepId: 'step-1', month: '2026-12', body: '광고 글' }] });
  const mine = renderToStaticMarkup(React.createElement(StepNotes, { loop: owner, stepId: 'step-1', onReport: () => {} }));
  assert.ok(mine.includes('data-loopa-maker-restore="n9"') && mine.includes('광고 글'));
  const sheet = renderToStaticMarkup(React.createElement(ReportSheet, { loop: owner, flowId: FLOW, noteId: 'n1', close: () => {}, storage: null }));
  assert.ok(sheet.indexOf(MAKER_HIDE_COPY.hide) >= 0 && sheet.indexOf(MAKER_HIDE_COPY.hide) < sheet.indexOf('신고 보내기'));
  assert.ok(sheet.includes(MAKER_HIDE_COPY.hideWhat.replace(/'/g, '&#x27;')));
  const flowSheet = renderToStaticMarkup(React.createElement(ReportSheet, { loop: owner, flowId: FLOW, noteId: null, close: () => {}, storage: null }));
  assert.ok(!flowSheet.includes(MAKER_HIDE_COPY.hide), 'not on 이 Flow 신고');
});
