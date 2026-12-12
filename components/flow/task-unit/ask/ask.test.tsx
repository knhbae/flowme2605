// 부탁 링크 (ASK-LINK v1.1; 총괄 12/10): the draft and link.create with `ask` on the memory backend, the words copied and the
// preview card (never the memo), the 보낸 부탁 list (보냄 / 꺼짐), the receiving page without sign-in, and [했어요] kept off
// behind ASK_DONE_WRITE. Every name, task, shop and link here is made up.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ASK_DONE_WRITE, ASK_MEMO_MAX, askCardWords, askCopyText, askDraft, askLive, askMemo, askOfFlow, askPath, askUntil, seoulDay,
} from '../../../../lib/flow/task-unit/flow/ask';
import { askIntoTaskOps, askTaskOps } from '../../../../lib/flow/task-unit/actions/ask-task';
import { askPaste } from '../../../../lib/flow/task-unit/actions/paste-list';
import { readIncoming } from '../../../../lib/flow/task-unit/flow/incoming';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { askProjected, type Version } from '../../../../lib/flow/task-unit/server/flow-state';
import { publicReturnPlace } from '../../../../lib/flow/task-unit/flow/public-fit';
import type { FlowState } from '../../../../lib/flow/task-unit/flow/api';
import type { FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { createFlowHandler } from '../../../../lib/flow/task-unit/server/flow-handler';
import { createPublicFlowReader } from '../../../../lib/flow/task-unit/server/flow-public';
import { lenientPublicV14, validDraftV14, validPublicV14 } from '../../../../lib/flow/task-unit/server/flow-wire';
import { localTuBackend, type TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { askPageState } from '../flow-public/ask-page';
import { publicFlowMetadata } from '../flow-public/og-metadata';

// CSS modules load as their class names (the ext-s1 fixture's way).
const req = createRequire(__filename);
const cssProxy: Record<string, unknown> = new Proxy({}, { get: (_t, key) => (key === 'default' ? cssProxy : key === '__esModule' || typeof key !== 'string' ? undefined : key) });
req.extensions['.css'] = m => { m.exports = cssProxy; };
Object.assign(globalThis, { React });
const { PublicV14Page } = req('../flow-public/PublicV14Page') as typeof import('../flow-public/PublicV14Page');
const { sentAsks, turnOnBlock } = req('./SentAsks') as typeof import('./SentAsks');
const { ASK_PASTE_STRIP, AskPasteStrip, askPasteWords } = req('./AskPasteOffer') as typeof import('./AskPasteOffer');

const TODAY = '2026-12-10';
const owner = '00000000-0000-4000-8000-000000000001';
const origin = 'http://localhost:3104';
const noNetwork: typeof fetch = async () => { throw new Error('Unexpected external request'); };
const ON = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development', FLOWME_ALPHA_TU_PUBLIC: 'enabled',
  FLOWME_TU_MIN_READ: '3', FLOWME_TU_DATES_WRITE: 'on' };
const PASTED = '아빠 토요일까지 장보기 좀 해줘 (우유, 계란, 두부)';

function taskIn(backend: TuMemoryBackend, title: string) {
  const id = newTaskId();
  const op = { kind: 'task.put', id, opId: newOpId(), at: Date.now(), row: { title, folder_id: null, do_unit: 'none', sort_key: 'A', memo: '우유, 계란, 두부' } } as TuOp;
  const reply = backend.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(),
    commands: [{ cmdId: newCmdId(), ops: [op] }] } } as never);
  assert.ok(reply.ok, JSON.stringify(reply));
  return id;
}
function client(backend: TuMemoryBackend) {
  const handler = createFlowHandler(ON, noNetwork, backend);
  return async (body: Record<string, unknown>) => {
    const r = await handler(new Request(origin + '/api/alpha/flows', { method: 'POST', body: JSON.stringify({ requestId: randomUUID(), epoch: 1, ...body }),
      headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.' + owner, 'x-flowme-tu-read': '3' } }));
    const reply = r.status === 404 ? null : await r.json() as { ok: boolean; value: FlowState; reason?: string };
    return { status: r.status, reply, value: reply?.value as FlowState };
  };
}
const read = (flowId: string) => createPublicFlowReader(ON, noNetwork)(flowId, new Request(origin + '/alpha/f/' + flowId));

test('붙여 넣은 부탁 → 초안: 한 단계, 할 날 이정표, 마감은 박힌 날, 메모는 설명, 이름은 작성자', () => {
  const t = readIncoming({ text: PASTED, from: 'paste' }, TODAY).task;
  const d = askDraft({ ...t, name: '민지' });
  assert.equal(validDraftV14(d), true);
  assert.equal(d.steps.length, 1);
  assert.deepEqual({ title: d.title, author: d.authorLabel, anchors: d.anchors, step: { title: d.steps[0].title, memo: d.steps[0].description, due: d.steps[0].dueDate, anchorKey: d.steps[0].anchorKey } },
    { title: '장보기', author: '민지', anchors: [{ key: 'm1', label: '할 날' }], step: { title: '장보기', memo: '우유, 계란, 두부', due: '2026-12-12', anchorKey: 'm1' } });
  assert.equal(askDraft({ ...t, name: '' }).authorLabel, '', '이름을 끄면 작성자 없음');
  assert.equal(askUntil('2026-12-12', TODAY), '2026-12-19');
  assert.equal(askUntil(null, TODAY), '2027-01-09');
});

test('복사되는 글은 이득부터, 메모 링크는 복사 글에만, 미리 보기 카드에는 메모가 없다', () => {
  const f = { title: '장보기', due: '2026-12-12', memo: '우유, 계란, 두부', name: '민지' };
  assert.equal(askCopyText(f, 'https://alpha.example/f/x?ask=1', TODAY), '민지님의 부탁: 장보기 (토요일까지) — 눌러서 캘린더에 바로 넣기 ▸ https://alpha.example/f/x?ask=1');
  assert.equal(askCopyText({ ...f, name: '' }, 'L', TODAY), '부탁: 장보기 (토요일까지) — 눌러서 캘린더에 바로 넣기 ▸ L');
  const map = { title: '해오름식당 6명 예약', due: '2026-12-26', memo: '토요일 12시 https://map.example/abc', name: '민지' };
  assert.equal(askCopyText(map, 'L', TODAY), '민지님의 부탁: 해오름식당 6명 예약 (12/26 (토)까지) — 눌러서 캘린더에 바로 넣기 ▸ L\nhttps://map.example/abc');
  const card = askCardWords(map);
  assert.deepEqual(card, { title: '민지님의 부탁 · 해오름식당 6명 예약 · 12/26 (토)까지', description: '한 번 눌러 내 캘린더에 넣어요' });
  assert.ok(!JSON.stringify(card).includes('map.example') && !JSON.stringify(card).includes('12시'));
  assert.equal(askCardWords({ ...map, name: '' }).title, '부탁받은 일 · 해오름식당 6명 예약 · 12/26 (토)까지');
  assert.deepEqual(askCardWords(null), { title: '끈 부탁이에요 · FlowMe', description: '보낸 사람이 끈 링크예요.' });
});

test('link.create(ask): 할 일 하나에서 링크, ext.ask.until은 마감+7일, 보낸 부탁 목록 보냄 → 끄기 → 꺼짐, 받는 사람은 로그인 없이 읽음', async () => {
  // The public reader reads the shared local fixture backend.
  const backend = localTuBackend;
  const send = client(backend);
  // Dates from the real Seoul day: the local public read hides an ask past its last day, as the database does (20261210130000).
  const NOW = seoulDay(new Date().toISOString()), DUE = addDays(NOW, 2), UNTIL = addDays(NOW, 9), AFTER = addDays(NOW, 10);
  const fields = { title: '장보기', due: DUE, memo: '우유, 계란, 두부', name: '민지' };
  const taskId = taskIn(backend, fields.title);
  // Two steps are not an ask.
  const two = askDraft(fields);
  const bad = await send({ kind: 'link.create', sourceId: taskId, draft: { ...two, steps: [two.steps[0], { ...two.steps[0], id: 'step-2' }] }, ask: true });
  assert.equal(bad.status, 400);
  const made = await send({ kind: 'link.create', sourceId: taskId, draft: askDraft(fields), ask: true });
  assert.equal(made.status, 200, JSON.stringify(made.reply));
  const flowId = made.value.flowId!;
  const owned = made.value.flows.find(f => f.id === flowId)!;
  assert.deepEqual(owned.ask, { until: UNTIL });
  assert.equal(owned.link, true);
  const version = backend.flowSnapshot(owner).versions.find(v => v.flow_id === flowId)!;
  assert.deepEqual(version.ext, { anchors: [{ key: 'm1', label: '할 날' }], visibility: 'unlisted', ask: { until: UNTIL } });
  // ASK-LINK 완료 기준 3: what is stored is the title, the 마감, the memo, the name and the last day; nothing of the receiver.
  assert.deepEqual({ title: version.title, author: version.author_label, steps: version.steps.map(s => ({ t: s.title, d: s.description, due: (s as { dueDate?: string }).dueDate })) },
    { title: '장보기', author: '민지', steps: [{ t: '장보기', d: '우유, 계란, 두부', due: DUE }] });

  assert.deepEqual(sentAsks(made.value.flows, NOW).map(a => [a.title, a.status, a.until]), [['장보기', 'sent', UNTIL]]);
  assert.equal(sentAsks(made.value.flows, AFTER)[0].status, 'off', '지난 부탁은 꺼짐');

  const opened = await read(flowId);
  assert.ok(opened);
  assert.deepEqual((opened as FlowPublicV14).ask, { until: UNTIL }, 'the public read names the last day (20261210130000)');
  const ask = askOfFlow(opened as FlowPublicV14)!;
  assert.deepEqual({ ...ask, made: undefined }, { title: '장보기', due: DUE, memo: '우유, 계란, 두부', name: '민지', made: undefined });
  assert.equal(askPageState({ ask: '1' }, opened, NOW), 'live');
  assert.equal(askPageState({ ask: '1' }, opened, AFTER), 'off');
  // Codex 2차 FIX 1: the answer's ask decides, the address mark does not.
  assert.equal(askPageState({}, opened, NOW), 'live');
  assert.equal(askPageState({}, opened, AFTER), 'off', 'an ended ask without ?ask=1 is still off');
  assert.equal(askPageState({}, null, NOW), 'none', 'no answer and no mark: the usual not-found');

  // A link with no 마감 stays open 30 days from the day it was made (Seoul).
  const t2 = taskIn(backend, '우산 챙기기');
  const plain = await send({ kind: 'link.create', sourceId: t2, draft: askDraft({ title: '우산 챙기기', due: null, memo: '', name: '' }), ask: true });
  assert.deepEqual(plain.value.flows.find(f => f.id === plain.value.flowId)!.ask, { until: askUntil(null, seoulDay(new Date().toISOString())) });

  // Off: the sent list says 꺼짐, the page and the card say "끈 부탁이에요" and nothing else.
  const off = await send({ kind: 'flow.withdraw', flowId, base: owned.seq });
  assert.equal(off.status, 200, JSON.stringify(off.reply));
  assert.deepEqual(sentAsks(off.value.flows, NOW).find(a => a.flowId === flowId)?.status, 'off');
  assert.equal(await read(flowId), null);
  assert.equal(askPageState({ ask: '1' }, null, NOW), 'off');
  const meta = await publicFlowMetadata(flowId, { ask: '1' }, { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved' },
    async () => null);
  assert.equal(meta.title, '끈 부탁이에요 · FlowMe');
  assert.ok(!JSON.stringify(meta).includes('장보기'));

  // Codex 2차 FIX 4: [다시 켜기] sends the same ask from the same task as a new link (a link once off never reopens at its
  // address); the 꺼짐 row gives its place to the new one.
  const before = sentAsks(off.value.flows, NOW).find(a => a.flowId === flowId)!;
  assert.deepEqual([before.source, before.archived, turnOnBlock(before, NOW)], [taskId, true, null]);
  const again = await send({ kind: 'link.create', sourceId: before.source, draft: askDraft(before), ask: true });
  assert.equal(again.status, 200, JSON.stringify(again.reply));
  const rows = sentAsks(again.value.flows, NOW).filter(a => a.source === taskId);
  assert.deepEqual(rows.map(a => [a.flowId === again.value.flowId, a.status, a.title, a.memo, a.due]), [[true, 'sent', '장보기', '우유, 계란, 두부', DUE]]);
  assert.ok(await read(again.value.flowId!), 'the new address opens');
  assert.equal(await read(flowId), null, 'the old one stays off');
  // An ask whose 마감 is long past cannot come back as it was.
  assert.match(turnOnBlock({ ...before, due: addDays(NOW, -8) }, NOW)!, /마감이 지나서/);
  assert.equal(turnOnBlock({ ...before, due: null }, NOW), null);
});

test('메모 (Codex 2차 FIX 2): 링크는 통째로, 100자 제한은 링크를 뺀 글에만; 받는 쪽 초안과 내 할 일 메모가 같다', () => {
  const url = 'https://shop.example/' + 'p'.repeat(129);
  const words = '가'.repeat(130);
  const kept = askMemo(words + ' ' + url);
  assert.ok(kept.endsWith(url), kept);
  assert.equal(kept.replace(url, '').trim().length, ASK_MEMO_MAX);
  assert.equal(askDraft({ title: '장보기', due: null, memo: '우유 ' + url, name: '' }).steps[0].description, '우유 ' + url);
  assert.equal(askMemo('a\n\n  b  ' + url), 'a b ' + url);
  assert.equal(askMemo('a\n b', true), 'a\n b', 'typing keeps what is typed');
  assert.equal(askMemo('x'.repeat(150), true).length, ASK_MEMO_MAX);
  assert.equal(askMemo('https://a.example/' + 'q'.repeat(2100)), '', 'a link past 2000 characters is left out, never cut');
  const ops = askTaskOps([], newDeviceId(), { title: '장보기', due: null, memo: '우유 ' + url })!.ops;
  assert.equal((ops[0] as { row: { memo: string } }).row.memo, '우유 ' + url);
});

test('할 일 칸 붙여 넣기 (Codex 2차 FIX 3, 3차 FIX): 글은 먼저 줄에 남고, 포커스를 뺏지 않는 띠를 눌렀을 때만 그 할 일이 부탁 초안이 된다', () => {
  const kakao = '아빠 토요일까지 장보기 좀 해줘 (우유, 계란, 두부)';
  assert.deepEqual(askPaste(kakao), { items: [kakao], blank: 0, cut: 0, line: kakao, ask: true });
  for (const plain of ['장보기', '우유 사기\n계란 사기', '', '  ', 'x'.repeat(301) + '부탁']) assert.equal(askPaste(plain), null, plain);
  assert.ok(askPaste('내일까지 보고서 보내 주세요 부탁해요'));
  // The strip: what the one reading (readIncoming) made of it, no focus taken (no autoFocus, presses keep the focus).
  assert.deepEqual(askPasteWords(kakao, TODAY), ['장보기', '12/12 (토)까지', '우유, 계란, 두부']);
  const html = renderToStaticMarkup(<AskPasteStrip text={kakao} today={TODAY} open={() => {}} close={() => {}} />);
  assert.match(html, new RegExp('^<div[^>]*role="status"[^>]*>' + ASK_PASTE_STRIP + ' · 장보기 · 12/12 \\(토\\)까지'));
  assert.match(html, /data-ask-paste-make="">부탁 초안으로</);
  assert.ok(!/autofocus|dialog/i.test(html));
  const offer = fs.readFileSync(path.join(__dirname, 'AskPasteOffer.tsx'), 'utf8');
  assert.ok(!/\.focus\(|autoFocus|data-sheet-start/.test(offer), 'the strip never takes the focus');
  // The words go into the line first, always; the strip only shows after they are in.
  const keys = fs.readFileSync(path.join(__dirname, '../line/use-line-keys.ts'), 'utf8');
  assert.match(keys, /pasteList\(raw\) \?\? askPaste\(raw\)/);
  const line = fs.readFileSync(path.join(__dirname, '../line/LineV21.tsx'), 'utf8');
  assert.match(line, /if \(put\(list\.line\)\) setOffer\(\{ text: list\.line \}\);/);
  assert.match(line, /field\.current\?\.blur\(\);\s+openAskPasteSheet\(\{ text, store, flows, today: localToday\(\), intoTask: id \}\);/);
  assert.match(line, /import\('\.\.\/ask\/AskPasteOffer'\)/, 'loaded on first use, not in the first screen');
  // [링크 만들기] turns the line's own task into the ask: no second task, its place kept; gone → a new task as before.
  const lineTask = { id: newTaskId(), seq: 4, title: kakao, memo: null, due_date: null, deleted_at: null, do_unit: 'day', do_date: TODAY } as never;
  const ops = askIntoTaskOps(lineTask, { title: '장보기', due: '2026-12-12', memo: '우유, 계란, 두부' })!;
  assert.deepEqual(ops.map(o => [o.kind, (o as { group: string }).group, (o as { value: unknown }).value, (o as { base: number }).base]), [
    ['task.set', 'title', { title: '장보기' }, 4], ['task.set', 'memo', { memo: '우유, 계란, 두부' }, 4], ['task.set', 'due', { due_date: '2026-12-12' }, 4]]);
  assert.deepEqual(askIntoTaskOps({ ...(lineTask as object), title: '장보기', memo: '우유, 계란, 두부', due_date: '2026-12-12' } as never,
    { title: '장보기', due: '2026-12-12', memo: '우유, 계란, 두부' }), []);
  assert.equal(askIntoTaskOps(undefined, { title: '장보기', due: null, memo: '' }), null);
  assert.equal(askIntoTaskOps({ ...(lineTask as object), deleted_at: '2026-12-11T00:00:00Z' } as never, { title: '장보기', due: null, memo: '' }), null);
});

test('미리 보기 카드: 이름·제목·마감·눌러야 할 이유만 (메모 없음)', async () => {
  const flow = { ...askDraft({ title: '장보기', due: '2026-12-12', memo: '우유 https://shop.example/p/1', name: '민지' }),
    flowId: 'flow-' + randomUUID(), versionId: 'fver-' + randomUUID(), number: 1, publishedAt: '2026-12-10T01:00:00.000Z',
    ask: { until: '2026-12-19' } } as FlowPublicV14;
  const approved ={ FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved', FLOWME_ALPHA_SITE_ORIGIN: 'https://alpha.example' };
  const meta = await publicFlowMetadata(flow.flowId, { ask: '1' }, approved, async () => flow);
  assert.equal(meta.title, '민지님의 부탁 · 장보기 · 12/12 (토)까지');
  assert.equal(meta.description, '한 번 눌러 내 캘린더에 넣어요');
  assert.ok(!JSON.stringify(meta).includes('shop.example') && !JSON.stringify(meta).includes('우유'));
  assert.equal(askLive(flow, '2026-12-19') !== null, true);
  assert.equal(askLive(flow, '2026-12-20'), null);
});

test('받는 화면: 로그인 없이 부탁 카드, 기본 날은 마감일, 캘린더 버튼이 앞 (일정 1개), 단계 목록·고쳐 쓰기 없음, [했어요] 없음', () => {
  const flow = { ...askDraft({ title: '장보기', due: '2026-12-12', memo: '우유, 계란, 두부 https://shop.example/p/1', name: '민지' }),
    flowId: 'flow-' + randomUUID(), versionId: 'fver-' + randomUUID(), number: 1, publishedAt: '2026-12-10T01:00:00.000Z' } as FlowPublicV14;
  const html = renderToStaticMarkup(<PublicV14Page flow={flow} today={TODAY} ask initialHash="" userAgent="Mozilla/5.0 (Linux; Android 14) KAKAOTALK 10.0" />);
  assert.match(html, /data-ask-who="">민지님이 부탁한 일</);
  assert.match(html, /<h1[^>]*>장보기<\/h1>/);
  assert.match(html, /data-ask-due="">12\/12 \(토\)까지</);
  assert.match(html, /href="https:\/\/shop\.example\/p\/1"/);
  assert.match(html, /aria-pressed="true" data-ask-day="due"/);
  assert.match(html, /12\/12 \(토\)에 일정 하나로 넣어요/);
  assert.match(html, /data-ask-inapp=""/, '앱 안 브라우저 안내가 맨 위에 펼쳐져 있다');
  assert.match(html, /내 캘린더에 넣기 · 1개/);
  assert.ok(html.indexOf('data-v14-ics-btn') < html.indexOf('data-v14-import-btn'), '캘린더가 첫 버튼');
  assert.match(html, /data-ask-google=""/);
  assert.doesNotMatch(html, /data-v14-timeline|data-v14-write-row|data-v14-milestones/);
  // next22: ASK_DONE_WRITE is on, so the page carries [했어요] (ask-done.test.tsx covers the press).
  assert.equal(ASK_DONE_WRITE, true);
  assert.match(html, /data-ask-done="">했어요</, '[했어요] 버튼은 ASK_DONE_WRITE 뒤에서 켜져 있다');
  const nameless = renderToStaticMarkup(<PublicV14Page flow={{ ...flow, authorLabel: '' }} today={TODAY} ask initialHash="" />);
  assert.match(nameless, /data-ask-who="">부탁받은 일</);
  // '#d=' keeps a changed day; a day past the 마감 opens on today.
  const moved = renderToStaticMarkup(<PublicV14Page flow={flow} today={TODAY} ask initialHash="#d=2026-12-11" />);
  assert.match(moved, /aria-pressed="true" data-ask-day="tomorrow"/);
  const late = renderToStaticMarkup(<PublicV14Page flow={flow} today="2026-12-14" ask initialHash="" />);
  assert.match(late, /12\/12 \(토\)까지 · 지났어요/);
  assert.match(late, /12\/14 \(월\)에 일정 하나로 넣어요/);
  // Without the mark it is the ordinary one-step Flow page.
  assert.match(renderToStaticMarkup(<PublicV14Page flow={flow} today={TODAY} initialHash="" />), /data-v14-timeline/);
});

test('주소와 로그인 뒤 돌아오기: ?ask=1이 남고, [했어요]는 스위치(ASK_DONE_WRITE) 뒤에서 켜져 있다 (next22)', () => {
  assert.equal(askPath('/f/flow-x'), '/f/flow-x?ask=1');
  assert.equal(publicReturnPlace('/f/flow-abc?ask=1#d=2026-12-12'), true);
  assert.equal(publicReturnPlace('/f/flow-abc?other=1'), false);
  // 누른 수 세기 (12/10): the box, the counts and the route — on since next22, the DB applied in production (ask-done.test.tsx).
  assert.match(fs.readFileSync(path.join(__dirname, '../../../../lib/flow/task-unit/flow/ask.ts'), 'utf8'), /export const ASK_DONE_WRITE = true;/);
  const code = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  assert.match(code('SentAsks.tsx'), /doneOn = ASK_DONE_WRITE/);
  assert.match(code('../flow-public/PublicV14Page.tsx'), /askDone = ASK_DONE_WRITE,/);
  assert.match(fs.readFileSync(path.join(__dirname, '../../../../lib/flow/task-unit/server/ask-done-handler.ts'), 'utf8'), /open=ASK_DONE_WRITE\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '../../../../lib/flow/task-unit/server/flow-handler.ts'), 'utf8'), /askDoneOn=ASK_DONE_WRITE[,)]/);
});

test('공개 읽기 A (20261210130000): 부탁은 ask.until을 싣고, 지나면 없음; 부탁 아닌 판은 그대로; 앱은 ask 키를 받는다', () => {
  const draft = askDraft({ title: '장보기', due: '2026-12-12', memo: '우유', name: '민지' });
  const version = (ext: Record<string, unknown>) => ({ owner_id: owner, flow_id: 'flow-11111111-1111-4111-8111-111111111111', id: 'fver-11111111-1111-4111-8111-111111111111',
    number: 1, status: 'published', title: draft.title, summary: draft.summary, anchor: draft.anchor, steps: draft.steps, source: draft.source, author_label: draft.authorLabel,
    ext: { anchors: draft.anchors, ...ext }, seq: 1, created_at: '2026-12-10T01:00:00.000Z', published_at: '2026-12-10T01:00:00.000Z' }) as unknown as Version;
  const on = (ext: Record<string, unknown>, today: string) => askProjected(version(ext), today) as FlowPublicV14 | null;
  assert.deepEqual(on({ visibility: 'unlisted', ask: { until: '2026-12-19' } }, '2026-12-19')?.ask, { until: '2026-12-19' }, '마지막 날까지 보임');
  assert.equal(on({ visibility: 'unlisted', ask: { until: '2026-12-19' } }, '2026-12-20'), null, '지나면 없음');
  assert.deepEqual(on({ visibility: 'unlisted', ask: {} }, '2030-01-01')?.ask, { until: null }, 'until 없음 = 열림');
  assert.equal(on({ visibility: 'unlisted', ask: { until: 'soon' } }, TODAY), null, '이상한 until = 없음');
  assert.deepEqual(on({ visibility: 'unlisted', ask: { until: '2027-02-30', extra: 1 } }, TODAY)?.ask, { until: '2027-02-30' }, '글자로 비교, 다른 키는 안 나감');
  // Not an ask (no ext.ask, or ext.ask not an object): exactly as before, with no ask key.
  const plain = on({ visibility: 'unlisted' }, TODAY), notObj = on({ visibility: 'unlisted', ask: true }, TODAY);
  assert.ok(plain && !('ask' in plain) && notObj && !('ask' in notObj));
  // The app takes what the database now sends: ask:{until} with a 'YYYY-MM-DD' text or null; anything else costs the key only.
  const pub = { ...draft, flowId: 'flow-11111111-1111-4111-8111-111111111111', versionId: 'fver-11111111-1111-4111-8111-111111111111', number: 1, publishedAt: '2026-12-10T01:00:00.000Z' };
  assert.equal(validPublicV14({ ...pub, ask: { until: '2026-12-19' } }), true);
  assert.equal(validPublicV14({ ...pub, ask: { until: null } }), true);
  assert.equal(validPublicV14({ ...pub, ask: { until: 'soon' } }), false);
  assert.equal(validPublicV14({ ...pub, ask: { until: '2026-12-19', extra: 1 } }), false);
  assert.deepEqual(lenientPublicV14({ ...pub, ask: { until: 7 } })?.ask, undefined, '이상한 ask 키는 키만 버림');
  // One decision (askLive): only a read that carries ask is an ask; its until decides (next20 FIX: no key = not an ask).
  const withUntil = { ...pub, ask: { until: '2026-12-15' } } as FlowPublicV14;
  assert.ok(askLive(withUntil, '2026-12-15') && !askLive(withUntil, '2026-12-16'));
  assert.ok(askLive({ ...pub, ask: { until: null } } as FlowPublicV14, '2031-01-01'));
  assert.equal(askLive(pub as FlowPublicV14, '2026-12-11'), null);
});

test('next20 FIX (12/11): 부탁 화면은 공개 응답에 ask가 있을 때만; 없으면 언제나 일반 Flow (일반/부탁 Flow × ask 있음/없음)', async () => {
  const head = (n: string) => ({ flowId: 'flow-' + n.repeat(8) + '-' + n.repeat(4) + '-4' + n.repeat(3) + '-8' + n.repeat(3) + '-' + n.repeat(12),
    versionId: 'fver-' + randomUUID(), number: 1, publishedAt: '2026-12-10T01:00:00.000Z' });
  const askFlow = { ...askDraft({ title: '장보기', due: '2026-12-12', memo: '우유', name: '민지' }), ...head('a') };
  // An ordinary one-step Flow (the next20 case) and an ordinary Flow of two steps.
  const one = { ...askDraft({ title: '대청소 하기', due: null, memo: '', name: '합성 작성자' }), ...head('b'), title: '우리집 대청소' };
  const two = { ...one, ...head('c'), steps: [one.steps[0], { ...one.steps[0], id: 'step-2', title: '창문 닦기' }] };
  const approved = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved', FLOWME_ALPHA_SITE_ORIGIN: 'https://alpha.example' };
  const meta = (f: FlowPublicV14, q: Record<string, string>) => publicFlowMetadata(f.flowId, q, approved, async () => f);
  for (const q of [{}, { ask: '1' }]) {
    // No ask in the answer: always the ordinary Flow, its public title kept (an ask link before DB 130000 too).
    for (const f of [one, two, askFlow] as FlowPublicV14[]) {
      assert.equal(askPageState(q, f, TODAY), 'none', f.title + JSON.stringify(q));
      assert.equal(askLive(f, TODAY), null);
      const m = await meta(f, q);
      assert.ok(String(m.title).includes(f.title), String(m.title));
      assert.ok(!String(m.title).includes('부탁'), String(m.title));
    }
    // ask in the answer: the ask screen while open, '끈 부탁이에요' past its last day.
    const live = { ...askFlow, ask: { until: '2026-12-19' } } as FlowPublicV14;
    assert.equal(askPageState(q, live, TODAY), 'live');
    assert.equal(askPageState(q, live, '2026-12-20'), 'off');
    assert.equal(askPageState(q, { ...askFlow, ask: { until: null } } as FlowPublicV14, '2031-01-01'), 'live');
    assert.equal((await meta(live, q)).title, '민지님의 부탁 · 장보기 · 12/12 (토)까지');
    // An ordinary Flow of several steps never becomes an ask, even with the key.
    assert.equal(askPageState(q, { ...two, ask: { until: '2026-12-19' } } as FlowPublicV14, TODAY), 'none');
  }
  // The page passes the ask screen only for 'live' (app/alpha/f and app/f use askPageState the same way).
  for (const page of ['../../../../app/alpha/f/[flowId]/page.tsx', '../../../../app/f/[slug]/page.tsx']) {
    assert.match(fs.readFileSync(path.join(__dirname, page), 'utf8'), /ask=\{ask==='live'\}/);
  }
});
