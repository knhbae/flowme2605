// 첫 판 4 · 1분 만들기 AI 나누기: the rules (only a text the reader could not split, numbered sentences, contacts masked,
// 2,000 characters, ranges read strictly), the server route with the fake provider (off 404, sign-in, 5 a day, 10 s, a log
// without words), the phone's step, and the sheet. Local fake and synthetic text only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  PASTE_SPLIT_AI, SPLIT_AI_COPY, SPLIT_AI_DAY_CAP, SPLIT_AI_MAX_CHARS, maskContacts, needsSplit, numberedText, paragraphSteps, readRanges,
  splitPlanText, splitSentences, stepsFromRanges,
} from './split-ai';
import { pastedV14Read } from './paste-v14';
import { SplitCounter, createPasteSplitHandler, fakeSplitProvider, validSplitBody, type SplitProvider } from '../server/split-ai-handler';

Object.assign(globalThis, { React });
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
const { SplitOfferSheet, aiSplitText } = req('../../../../components/flow/task-unit/authoring/SplitOffer') as typeof import('../../../../components/flow/task-unit/authoring/SplitOffer');

const PROSE = '제주 한 달 살기를 준비하면서 제일 먼저 숙소를 알아봤어요. 출발 두 달 전에 연세 숙소를 계약했고 보증금을 보냈습니다. '
  + '그다음에는 렌터카를 한 달 단위로 빌릴 수 있는 곳을 찾아서 예약해 두었어요. 출발 일주일 전에는 짐을 박스 두 개에 나눠 택배로 먼저 보냈습니다. '
  + '궁금한 건 010-1234-5678 로 물어보세요.';
const owner = '00000000-0000-4000-8000-0000000000c3';
const ENV = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development' };
const post = (body: unknown, who: string | null = owner) => new Request('http://localhost:3104/api/alpha/paste-split', { method: 'POST',
  headers: { 'content-type': 'application/json', ...(who ? { authorization: 'Bearer tu-local-fixture.' + who } : {}) }, body: JSON.stringify({own: true, ...body as object}) });

test('off by default; only a text the reader could not split is offered', () => {
  assert.equal(PASTE_SPLIT_AI, false);
  assert.equal(needsSplit(PROSE, '2026-12-12'), true);
  assert.equal(needsSplit('- 접수\n- 기출 풀기\n- 오답 노트', '2026-12-12'), false, 'a list splits by rules');
  assert.equal(needsSplit('', '2026-12-12'), false);
});

test('what is sent: sentences in order, 2,000 characters at most, numbered, contacts masked (dates and pages stay)', () => {
  const { sentences, cut } = splitSentences(PROSE);
  assert.equal(sentences.length, 5);
  assert.equal(cut, false);
  assert.equal(splitSentences('가'.repeat(900) + '. ' + '나'.repeat(900) + '. ' + '다'.repeat(900) + '.').cut, true);
  assert.ok(splitSentences('가'.repeat(5000)).sentences.join('').length <= SPLIT_AI_MAX_CHARS);
  const numbered = numberedText(sentences);
  assert.match(numbered, /^1\| 제주/);
  assert.match(numbered, /^5\| 궁금한 건 \[전화번호\] 로/m);
  assert.ok(!numbered.includes('010-1234'));
  assert.equal(maskContacts('a.b@example.com, 3주차 12-14쪽, 12/20 07:30, +82 10-1234-5678'), '[이메일], 3주차 12-14쪽, 12/20 07:30, [전화번호]');
});

test('what comes back is read strictly: pairs in order, inside the count, not overlapping; anything else is not used', () => {
  assert.deepEqual(readRanges('[[1,2],[3,3],[5,5]]', 5), [[1, 2], [3, 3], [5, 5]], 'a gap leaves a sentence out');
  for (const bad of ['[[1,3],[3,4]]', '[[2,1]]', '[[1,6]]', '[[0,1]]', '[]', '단계: [[1,2]]', '[[1,2],[4]]', '{"a":1}', '[[1.5,2]]'])
    assert.equal(readRanges(bad, 5), null, bad);
  const steps = stepsFromRanges(splitSentences(PROSE).sentences, [[1, 2], [3, 3], [4, 5]]);
  assert.equal(steps[2][1], '궁금한 건 010-1234-5678 로 물어보세요.', 'the person keeps their own words (unmasked) in their own draft');
});

test('the plan text read by the same v1.4 reader: one step per range, the first sentence as its title', () => {
  const steps = stepsFromRanges(splitSentences(PROSE).sentences, [[1, 1], [2, 2], [3, 3], [4, 5]]);
  const draft = pastedV14Read(splitPlanText(steps)).draft!;
  assert.equal(draft.title, '붙여 넣은 계획');
  assert.deepEqual(draft.steps.map(s => s.title.slice(0, 8)), ['제주 한 달 살', '출발 두 달 전', '그다음에는 렌터', '출발 일주일 전']);
  // A sentence that looks like the plan text's own marks does not become one.
  assert.ok(!splitPlanText([['● 이정표: 시험']]).split('\n').slice(1).some(l => /^(●|이정표)/.test(l)));
  assert.equal(paragraphSteps('첫 문단이에요. 둘째 문장.\n\n둘째 문단이에요.').length, 2);
  assert.equal(paragraphSteps('한 줄\n두 줄\n세 줄').length, 3, 'no blank lines: a line each');
});

test('the route: 404 while off, unavailable without a key in production; sign-in; strict body', async () => {
  assert.equal((await createPasteSplitHandler(ENV)(post({ sentences: ['a', 'b'] }))).status, 404, 'switch off');
  const production = createPasteSplitHandler({ ...ENV, FLOWME_ALPHA_TU_BACKEND: undefined, FLOWME_ALPHA_STAGE: 'production' }, { open: true });
  assert.deepEqual(await (await production(post({ sentences: ['a'] }))).json(), { ok: false, reason: 'unavailable' });
  const on = createPasteSplitHandler(ENV, { open: true, counter: new SplitCounter(), log: () => {} });
  assert.equal((await on(post({ sentences: ['a', 'b'] }, null))).status, 401);
  assert.equal((await on(post({ sentences: [] }))).status, 400);
  assert.equal(validSplitBody({ sentences: ['가'.repeat(2001)] }), false);
  assert.equal(validSplitBody({ sentences: ['a'], text: 'x' }), false);
  assert.equal(validSplitBody({ sentences: ['a\u202eb'] }), false);
});

test('the route with the fake: ranges back, 5 a day per person, 10 s cut, wrong answers not used, the log keeps no words', async () => {
  const logs: unknown[] = [];
  const counter = new SplitCounter();
  let now = Date.UTC(2026, 11, 12, 3);
  const on = createPasteSplitHandler(ENV, { open: true, counter, now: () => now, log: e => logs.push(e) });
  const sentences = splitSentences(PROSE).sentences.map(maskContacts);
  const r = await (await on(post({ sentences }))).json() as { ok: boolean; ranges: [number, number][] };
  assert.equal(r.ok, true);
  assert.deepEqual(readRanges(r.ranges, sentences.length), r.ranges);
  for (let i = 1; i < SPLIT_AI_DAY_CAP; i++) assert.equal((await (await on(post({ sentences }))).json()).ok, true);
  assert.deepEqual(await (await on(post({ sentences }))).json(), { ok: false, reason: 'limited' });
  now += 86_400_000;
  assert.equal((await (await on(post({ sentences }))).json()).ok, true, 'the next Seoul day');
  const text = JSON.stringify(logs);
  assert.ok(!/제주|숙소|010|전화번호|\[\[/.test(text), 'no words and no answer in the log');
  assert.ok(logs.every(e => (e as { event: string; sentences: number }).event === 'paste-split'));

  const seen: string[] = [];
  const echo: SplitProvider = { name: 'spy', async split(input) { seen.push(input.numbered); return '[[1,2],[2,3]]'; } };
  const spy = createPasteSplitHandler(ENV, { open: true, provider: echo, counter: new SplitCounter(), log: () => {} });
  // A fake-less provider is allowed here because ENV is the local fixture; the phone already masked, the server masks again.
  assert.deepEqual(await (await spy(post({ sentences: ['연락은 010 1234 5678', '둘', '셋'] }))).json(), { ok: false, reason: 'unsplit' }, 'overlap: not used');
  assert.ok(!seen[0].includes('1234'), 'masked on the server too');
  const slow: SplitProvider = { name: 'slow', split: (_i, signal) => new Promise((_ok, no) => signal.addEventListener('abort', () => no(signal.reason))) };
  const timeout = createPasteSplitHandler(ENV, { open: true, provider: slow, counter: new SplitCounter(), log: () => {} });
  const t0 = Date.now();
  const late = await (await timeout(post({ sentences: ['a', 'b'] }))).json();
  assert.deepEqual(late, { ok: false, reason: 'timeout' });
  assert.ok(Date.now() - t0 < 12_000);
});

test('the fake: a sentence is a step unless a joining word goes on from the one before (three at most); greetings are left out', async () => {
  const numbered = numberedText(['안녕하세요.', '먼저 접수해요.', '그리고 사진을 찍어요.', '또 서류를 챙겨요.', '또 도장도 가져가요.', '다음 주에 시험이에요.']);
  assert.equal(await fakeSplitProvider.split({ prompt: '', numbered, count: 6 }, new AbortController().signal), '[[2,4],[5,5],[6,6]]');
  // QA mvp-first #8: the brief's four sentences are four steps (공항 is one of its own).
  const trip = numberedText(['먼저 여권을 확인해요.', '그다음에는 환전을 해요.', '출발 전날에는 짐을 싸요.', '공항에는 두 시간 전에 가요.']);
  assert.equal(await fakeSplitProvider.split({ prompt: '', numbered: trip, count: 4 }, new AbortController().signal), '[[1,1],[2,2],[3,3],[4,4]]');
});

test('QA mvp-first #7: one line of three sentences or more that reads as one step at most is offered the split', () => {
  assert.equal(needsSplit('먼저 여권을 확인해요. 그다음에는 환전을 해요. 출발 전날에는 짐을 싸요. 공항에는 두 시간 전에 가요.', '2026-12-12'), true);
  assert.equal(needsSplit('운동하기. 30분.', '2026-12-12'), false, 'two sentences: as before');
  assert.equal(needsSplit('1. 여권\n2. 환전\n3. 짐', '2026-12-12'), false, 'a list: as before');
  const authoring = fs.readFileSync(require.resolve('../../../../components/flow/task-unit/authoring/PlanAuthoring.tsx'), 'utf8');
  assert.match(authoring, /setSplitNotice\(note\)/, '#8: a split draft shows its notice and steps in the preview');
  assert.match(authoring, /splitNotice=\{splitNotice\}/);
  assert.doesNotMatch(authoring, /setToast\(\{ message: note \}\)/, 'no toast over the last step');
  // #13: the draft notice goes when the preview closes and when the offer opens again.
  assert.match(authoring, /close=\{\(\) => \{ if \(splitNotice\) setToast\(null\); setV14Take\(null\); setSplitNotice\(undefined\);/);
  assert.match(authoring, /\{ setToast\(null\); setSplitOffer\(text\); return; \}/);
});

test('the phone: [AI로 단계 나누기] sends masked sentences and makes plan text; limited and failed say so', async () => {
  let sent: string[] = [];
  const ok = await aiSplitText(async b => { sent = b.sentences; return { ok: true, ranges: [[1, 2], [3, 5]] }; }, PROSE);
  assert.ok('text' in ok && ok.text.startsWith('● 붙여 넣은 계획\n제주'));
  assert.ok(!sent.join(' ').includes('010-1234'));
  assert.deepEqual(await aiSplitText(async () => ({ ok: false, reason: 'limited' }), PROSE), { failed: SPLIT_AI_COPY.limited });
  assert.deepEqual(await aiSplitText(async () => ({ ok: false, reason: 'unsplit' }), PROSE), { failed: SPLIT_AI_COPY.failed });
  assert.deepEqual(await aiSplitText(async () => ({ ok: true, ranges: [[1, 9]] }), PROSE), { failed: SPLIT_AI_COPY.failed });
  assert.deepEqual(await aiSplitText(async () => { throw Error('offline'); }, PROSE), { failed: SPLIT_AI_COPY.failed });
});

test('the sheet: AI first with the one-line notice; no AI button without the call or for 다른 사람 글; the screen is wired only behind the switch', () => {
  const props = { text: PROSE, onPlanText: async () => true, close: () => {} };
  const pending = renderToStaticMarkup(React.createElement(SplitOfferSheet, { ...props, call: async () => ({ ok: true }) }));
  assert.ok(pending.includes('data-split-own') && !pending.includes('data-split-ai') && !pending.includes('checked='));
  const on = renderToStaticMarkup(React.createElement(SplitOfferSheet, { ...props, own: true, call: async () => ({ ok: true }) }));
  assert.ok(on.indexOf('data-split-ai') < on.indexOf('data-split-paragraph'));
  assert.ok(on.includes(SPLIT_AI_COPY.consent));
  assert.match(SPLIT_AI_COPY.consent, /단계.*글을 Anthropic의 AI에 보내요/);
  assert.match(SPLIT_AI_COPY.consent, /FlowMe는 로그에 원문을 남기지 않아요/);
  assert.doesNotMatch(SPLIT_AI_COPY.consent, /저장되지 않고|[\r\n]/);
  const noCall = renderToStaticMarkup(React.createElement(SplitOfferSheet, { ...props, call: null }));
  assert.ok(!noCall.includes('data-split-ai') && noCall.includes(SPLIT_AI_COPY.byParagraph));
  assert.ok(!renderToStaticMarkup(React.createElement(SplitOfferSheet, { ...props, call: async () => ({ ok: true }), own: false })).includes('data-split-ai'));
  const authoring = fs.readFileSync(require.resolve('../../../../components/flow/task-unit/authoring/PlanAuthoring.tsx'), 'utf8');
  assert.match(authoring, /if \(splitCall && needsSplit\(text, today\) && \(pasted\.draft\?\.steps\.length \?\? 0\) < 2\) \{ setToast\(null\); setSplitOffer\(text\)/);
  const app = fs.readFileSync(require.resolve('../../../../components/flow/task-unit/TuApp.tsx'), 'utf8');
  assert.match(app, /<PasteSplitContext\.Provider value=\{cut\.ai\?splitRequest:null\}/);
});
