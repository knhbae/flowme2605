// 첫 판 1·3 · 내 날짜로 따라 하기 on the receiving page: off is the page as before; on is one button, one sheet, the 6-3 screen;
// the route counts a calendar file only behind its switch; 'follow' with counted null keeps the choice. Synthetic names only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { initialFollow, pickUnknown } from '../../../../lib/flow/task-unit/flow/follow-sheet';
import { createFlowNotesHandler } from '../../../../lib/flow/task-unit/server/flow-notes-handler';
import { FlowNotesMemory } from '../../../../lib/flow/task-unit/server/flow-notes-memory';
import { notesRpc, validNotesRequest } from '../../../../lib/flow/task-unit/server/flow-notes-wire';
import { ALPHA_ENVIRONMENT_POLICY } from '../../../../lib/flow/integrated-poc/alpha-persistence/environment';
import { FLOW_ID, flow, loadPublicV14Page } from './ext-s1-fixture';

const { PublicV14Page } = loadPublicV14Page();
const req = createRequire(__filename);
const { FollowSheet, CalendarDoneSheet } = req('./FollowSheet') as typeof import('./FollowSheet');
const TODAY = '2026-12-12';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)';
const render = (props: Partial<Parameters<typeof PublicV14Page>[0]> = {}) =>
  renderToStaticMarkup(React.createElement(PublicV14Page, { flow, today: TODAY, userAgent: PHONE, ...props })).replace(/<!-- -->/g, '');
const html = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<!-- -->/g, '');

test('off (the default): the page is the same as with the switch passed off, with its three buttons', () => {
  const plain = render();
  assert.equal(plain, render({ follow: { on: false, count: true } }));
  assert.doesNotMatch(plain, /data-follow/);
  assert.match(plain, /data-v14-import-btn=""[^>]*>FlowMe로 가져오기</);
  assert.match(plain, /data-v14-ics-btn=""/);
  assert.match(plain, /data-v14-open-elsewhere=""/);
});

test('on: one button [내 날짜로 따라 하기]; 계획 글 복사 and 링크 복사 as text; no FlowMe로 가져오기 or calendar button', () => {
  const on = render({ follow: { on: true, storage: null } });
  assert.match(on, /data-follow-btn=""[^>]*>내 날짜로 따라 하기</);
  assert.doesNotMatch(on, /FlowMe로 가져오기|data-v14-ics-btn|data-v14-import-btn|data-v14-open-elsewhere/);
  assert.match(on, /data-v14-copy-btn=""[^>]*>계획 글 복사</);
  assert.match(on, /data-v14-copy-link=""[^>]*>링크 복사</);
  assert.doesNotMatch(on, /data-follow-took/, 'nothing taken on this device yet');
});

test('on, an ask link: the ask page keeps its own way (no follow button)', () => {
  const ask = { ...flow, anchors: [{ key: 'm1', label: '할 날' }], steps: [flow.steps[0]] };
  assert.doesNotMatch(render({ flow: ask, ask: true, follow: { on: true, storage: null } }), /data-follow-btn/);
});

const sheet = (over: Partial<Parameters<typeof FollowSheet>[0]> = {}) => html(React.createElement(FollowSheet, {
  title: '돌잔치 준비 8주', stepCount: 3, anchorLabel: '돌잔치 날', today: TODAY, state: initialFollow({ phone: true, returning: false, date: null }),
  lines: [], eventCount: 3, signedIn: false, countOn: true, onDate: () => {}, onUnknown: () => {}, onMethod: () => {}, onCounted: () => {},
  onGo: () => {}, close: () => {}, ...over,
}));

test('the sheet: the 기준 날 question, two ways, the count check only for the app, the button waiting for a day', () => {
  const cal = sheet();
  assert.match(cal, /돌잔치 날이 언제예요\?/);
  assert.match(cal, /data-follow-method="calendar"[^>]*aria-checked="true"|aria-checked="true"[^>]*data-follow-method="calendar"/);
  assert.match(cal, /로그인 없이 일정 3개가 들어가요/);
  assert.doesNotMatch(cal, /data-follow-count/, 'no count check for the calendar');
  assert.match(cal, /disabled=""[^>]*data-follow-go="calendar"[^>]*>캘린더에 넣기</);
  const switched = sheet({ state: pickUnknown(initialFollow({ phone: true, returning: false, date: null })) });
  assert.match(switched, /data-follow-switched=""[^>]*>날짜가 없으면 캘린더에 넣을 수 없어서/);
  assert.match(switched, /data-follow-count=""/);
  assert.match(switched, /type="checkbox" checked=""/, 'counted by default');
  assert.match(switched, /data-follow-go="app"[^>]*>로그인하고 넣기</);
  assert.doesNotMatch(sheet({ state: pickUnknown(initialFollow({ phone: true, returning: false, date: null })), countOn: false }), /data-follow-count/,
    'FLOW_FOLLOW_COUNT off: no check');
  assert.match(sheet({ anchorLabel: null }), /언제 시작해요\?[\s\S]*data-follow-chip="today"[\s\S]*data-follow-chip="monday"/);
});

test('6-3: [파일 다시 받기]; in an in-app browser the way out comes first ([Safari에서 열기] on an iPhone)', () => {
  const props = { eventCount: 7, hint: '오른쪽 위 ⋯', status: null, onAgain: () => {}, onElsewhere: () => {}, close: () => {} };
  const plain = html(React.createElement(CalendarDoneSheet, { ...props, inApp: false, iphone: true }));
  assert.match(plain, /&#x27;추가&#x27;를 누르면 일정 7개가 들어가요/);
  assert.match(plain, /data-follow-again=""[^>]*>파일 다시 받기</);
  assert.doesNotMatch(plain, /data-follow-safari/);
  const inApp = html(React.createElement(CalendarDoneSheet, { ...props, inApp: true, iphone: true }));
  assert.ok(inApp.indexOf('data-follow-safari') < inApp.indexOf('data-follow-again'), 'Safari first');
  assert.match(inApp, /data-follow-safari=""[^>]*>Safari에서 열기</);
  assert.match(html(React.createElement(CalendarDoneSheet, { ...props, inApp: true, iphone: false })), /data-follow-safari=""[^>]*>다른 브라우저로 열기</);
});

const ORIGIN = 'http://localhost:3104', PROJECT = ALPHA_ENVIRONMENT_POLICY.developmentProject;
const ENV = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved',
  FLOWME_ALPHA_STAGE: 'development', FLOWME_ALPHA_ENABLED: 'development-only', FLOWME_ALPHA_PROJECT_REF: PROJECT,
  FLOWME_ALPHA_SUPABASE_URL: 'https://' + PROJECT + '.supabase.co', FLOWME_ALPHA_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  FLOWME_ALPHA_REDIRECT_URL: ORIGIN + '/auth/callback' };
const post = (body: unknown, auth?: string) => new Request(ORIGIN + '/api/alpha/flow-notes', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) });

test('the route: a calendar file is counted only behind FOLLOW_MY_DATE, anonymously, through calendar_take', async () => {
  const seen: { url: string; auth: string | null; body: unknown }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    seen.push({ url, auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)) });
    return Response.json({ ok: true });
  }) as unknown as typeof fetch;
  assert.equal((await createFlowNotesHandler(ENV, fetcher, undefined, { write: true, public: true })(post({ kind: 'calendar', flowId: FLOW_ID }))).status, 404,
    'the default: FOLLOW_MY_DATE off');
  const on = createFlowNotesHandler(ENV, fetcher, undefined, { write: true, public: false, calendar: true });
  const r = await on(post({ kind: 'calendar', flowId: FLOW_ID }, 'Bearer ' + 'e'.repeat(40)));
  assert.equal(r.status, 200, 'no public switch needed: nothing is shown');
  assert.deepEqual(seen, [{ url: 'https://' + PROJECT + '.supabase.co/rest/v1/rpc/flowme_tu_flow_calendar_take_v1', auth: null, body: { flow_id: FLOW_ID } }]);
  assert.equal(validNotesRequest({ kind: 'calendar', flowId: FLOW_ID, extra: 1 }), false);
  assert.deepEqual(notesRpc({ kind: 'follow', flowId: FLOW_ID, counted: null, finished: true }),
    { fn: 'flowme_tu_flow_follow_v1', args: { flow_id: FLOW_ID, counted: null, finished: true } });
  assert.equal(validNotesRequest({ kind: 'follow', flowId: FLOW_ID, counted: null, finished: null }), true, '첫 판 3: keep the choice');
  assert.equal(validNotesRequest({ kind: 'follow', flowId: FLOW_ID, counted: 'no', finished: null }), false);
});

test('the memory fixture: counted null keeps the choice (a new row counts); the calendar count shows in the owner stats', () => {
  const owner = '00000000-0000-4000-8000-000000000001', author = '00000000-0000-4000-8000-000000000009';
  const repo = { publishedFlow: () => ({ steps: [] }), flowAuthor: () => author } as unknown as Parameters<FlowNotesMemory['handle']>[0];
  const m = new FlowNotesMemory(() => 0);
  assert.deepEqual(m.handle(repo, owner, { kind: 'follow', flowId: FLOW_ID, counted: null, finished: null }), { ok: true, counted: true, finished: false });
  assert.deepEqual(m.handle(repo, owner, { kind: 'follow', flowId: FLOW_ID, counted: false, finished: null }), { ok: true, counted: false, finished: false });
  assert.deepEqual(m.handle(repo, owner, { kind: 'follow', flowId: FLOW_ID, counted: null, finished: true }), { ok: true, counted: false, finished: true },
    'finishing a step keeps the 세지 않기 choice');
  assert.deepEqual(m.handle(repo, null, { kind: 'calendar', flowId: FLOW_ID }), { ok: true });
  assert.equal(m.handle(repo, author, { kind: 'stats', flowId: FLOW_ID }).calendar, 1);
});

test('Fable P2-2: the import and the finish bar both send the kept choice and forget it only on ok', () => {
  const fs = req('node:fs') as typeof import('node:fs'), path = req('node:path') as typeof import('node:path');
  const page = fs.readFileSync(path.join(__dirname, 'PublicV14Page.tsx'), 'utf8');
  const bar = fs.readFileSync(path.join(__dirname, '../today/FinishBar.tsx'), 'utf8');
  assert.match(page, /const counted = pendingFollowCount\(followStore\(\), previewFlow\.flowId\);/);
  assert.match(page, /if \(r\.ok === true\) settleFollowCount\(followStore\(\), previewFlow\.flowId, counted\)/);
  assert.doesNotMatch(page, /takeFollowCount\(/);
  assert.match(bar, /const pending = pendingFollowCount\(followDeviceStore\(\), origin\.flowId\);/);
  assert.match(bar, /kind: 'follow', flowId: origin\.flowId, counted: pending,/);
  assert.match(bar, /if \(r\.ok === true\) settleFollowCount\(followDeviceStore\(\), origin\.flowId, pending\)/);
});

test('QA #1: a plain numbered Flow (no 묶음, no 기준 날) opens on the one-button page with the switch on', () => {
  const { plainFlowOnFollowPage } = req('../../../../lib/flow/task-unit/flow/follow-sheet') as typeof import('../../../../lib/flow/task-unit/flow/follow-sheet');
  const plain = { flowId: FLOW_ID, versionId: flow.versionId, number: 1, publishedAt: '2026-12-01T00:00:00Z', title: '여행 준비', summary: '',
    authorLabel: '', anchor: 'first' as const, source: { kind: 'mine' as const, label: '', url: '' },
    steps: ['여권 확인', '환전', '짐 싸기'].map((title, i) => ({ id: 'step-' + (i + 1), title, description: '', completion: '', sourceUrl: '', caution: '',
      when: { unit: 'none' as const, offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null })) };
  assert.equal(plainFlowOnFollowPage(plain, false, true), true);
  assert.equal(plainFlowOnFollowPage(plain, false, false), false, 'switch off: the classic page, as before');
  assert.equal(plainFlowOnFollowPage(plain, true, true), false, 'an ask keeps its own page');
  assert.equal(plainFlowOnFollowPage({ ...plain, anchor: 'last' }, false, true), false, 'counted back from the last day: classic');
  assert.equal(plainFlowOnFollowPage({ ...plain, planText: '1. 여권 확인' }, false, true), false, 'a plan-text Flow: its own page');
  assert.equal(plainFlowOnFollowPage({ ...plain, steps: [] }, false, true), false);
  const page = html(React.createElement(PublicV14Page, { flow: plain as never, today: TODAY, userAgent: PHONE, initialHash: '', follow: { on: true } }));
  assert.match(page, /data-follow-btn/);
  assert.match(page, /내 날짜로 따라 하기/);
  const router = (req('node:fs') as typeof import('node:fs')).readFileSync((req('node:path') as typeof import('node:path')).join(__dirname, 'PublicFlowPage.tsx'), 'utf8');
  assert.match(router, /if\(isV14Draft\(flow\)\|\|plainFlowOnFollowPage\(flow as FlowPublic,props\.ask===true\)\)return <PublicV14Page/);
});

test('QA #4: importing with the count on is not following yet; the first finished step counts (people.any too)', () => {
  const owner = '00000000-0000-4000-8000-000000000001', author = '00000000-0000-4000-8000-000000000009';
  const tasks: { id: string; parent_id: string | null; deleted_at: string | null; status: string; origin: { import_id: string } | null }[] = [
    { id: 't1', parent_id: null, deleted_at: null, status: 'todo', origin: { import_id: 'imp-1' } },
    { id: 't1-sub', parent_id: 't1', deleted_at: null, status: 'done', origin: { import_id: 'imp-1' } },
  ];
  const snapshot = { imports: [{ id: 'imp-1', flow_ref: { flow: { flowId: FLOW_ID }, undone: false } }], tasks, repeats: [], occurrences: [] };
  const repo = { publishedFlow: () => ({ steps: [] }), flowAuthor: () => author, flowSnapshot: (o: string) => (o === owner ? snapshot : { imports: [], tasks: [], repeats: [], occurrences: [] }) } as unknown as Parameters<FlowNotesMemory['handle']>[0];
  const m = new FlowNotesMemory(() => 0);
  const people = () => (m.handle(repo, author, { kind: 'stats', flowId: FLOW_ID }) as { people: number }).people;
  const any = () => (m.handle(repo, null, { kind: 'public', flowId: FLOW_ID }) as { people: { any: boolean } }).people.any;
  m.handle(repo, owner, { kind: 'follow', flowId: FLOW_ID, counted: true, finished: null });
  assert.equal(people(), 0, 'just imported');
  assert.equal(any(), false);
  assert.equal(people(), 0, 'a 하위 할 일 done is not a step');
  tasks[0].status = 'done';
  assert.equal(people(), 1, 'the first step done');
  assert.equal(any(), true);
  snapshot.imports[0].flow_ref.undone = true;
  assert.equal(people(), 0, 'the import undone');
});