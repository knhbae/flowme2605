// Flow 링크로 보내기 1단계 (12/5; FLOW-WRITE-SEND-PLAN-v2 §5-4, mockup flow-write-send-v2 ⑤⑥): the send sheet with the
// FlowProvider links switch off (exactly as before: '곧 열려요') and on ([링크 만들기] works, the link-done sheet, a live link
// shown again with [링크 끄기]), for the folder send and the task send (F6). Synthetic rows only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FolderToFlowInput } from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import type { TaskSendTask } from '../../../../lib/flow/task-unit/flow/task-to-flow';

const req = createRequire(__filename);
const cssProxy: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssProxy : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => { m.exports = cssProxy; };
Object.assign(globalThis, { React });
const { FlowSendSheet, ChangeSummary, resendDraft } = req('./FlowSendSheet') as typeof import('./FlowSendSheet');
const { FlowContext } = req('./FlowContext') as typeof import('./FlowContext');
type Access = import('./FlowContext').FlowAccess;
type Link = import('./FlowContext').FlowLink;
type Sub = import('./FlowSendSheet').FlowSendSubSheet;

const HOME = 'folder-home-9c9c';
let order = 0;
function mk(id: string, title: string, extra: Partial<TaskSendTask> = {}): TaskSendTask {
  order += 1;
  return {
    id, folder_id: HOME, parent_id: null, title, memo: null, sort_key: `k${String(order).padStart(4, '0')}`,
    do_unit: 'none', do_date: null, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null, status: 'open',
    ...extra,
  };
}
const tasks = (): TaskSendTask[] => [
  mk('task-move', '이삿날', { do_unit: 'day', do_date: '2026-12-20', own_values: { milestone: true } }),
  mk('task-pack', '짐 싸기', { do_unit: 'day', do_date: '2026-12-06', memo: '현관 비밀번호 1234', own_values: { base: { id: 'task-move', gap: { months: 0, days: -14 } } } }),
  mk('sub-box', '상자 사기', { parent_id: 'task-pack' }),
  mk('task-addr', '전입신고', { do_unit: 'day', do_date: '2026-12-21' }),
];
const LINK: Link = { flowId: 'flow-00000000-0000-4000-8000-00000000c1c1', path: '/alpha/f/flow-00000000-0000-4000-8000-00000000c1c1', title: '이사 준비', steps: 3 };
function access(links?: { live: Link | null }, extra: Partial<Access> = {}): Access {
  return {
    base: '/alpha/f', state: null, imports: [], setFoldersVisible: () => {}, openLibrary: () => {}, startDraft: () => {}, openRun: () => {},
    limit: () => null, move: () => false, putPlan: async () => { throw Error('unused'); }, publishing: false,
    ...(links ? { links: { find: () => links.live, load: () => {}, create: async () => ({ ok: true as const, link: LINK }), withdraw: async () => ({ ok: true as const, clamped: 0 }) } } : {}),
    ...extra,
  };
}
function render(opts: { access?: Access | null; sub?: Sub; taskId?: string } = {}) {
  const sheet = React.createElement(FlowSendSheet, {
    folder: { id: HOME, title: '이사 준비', ext: {} } as FolderToFlowInput['folder'], tasks: tasks(), close: () => {},
    initialSubSheet: opts.sub, taskId: opts.taskId, onLegacyExport: () => {},
  });
  const el = opts.access === undefined ? sheet : React.createElement(FlowContext.Provider, { value: opts.access }, sheet);
  return renderToStaticMarkup(el).replace(/<!-- -->/g, '');
}
const tag = (html: string, attr: string) => html.match(new RegExp('<[^>]*' + attr + '[^>]*>'))?.[0] ?? '';

test('same address shows the actual before and after and retains this publication’s creator fields', () => {
  const { folderToFlowV14 } = req('../../../../lib/flow/task-unit/flow/folder-to-flow') as typeof import('../../../../lib/flow/task-unit/flow/folder-to-flow');
  const { linkPending } = req('../../../../lib/flow/task-unit/flow/link-update') as typeof import('../../../../lib/flow/task-unit/flow/link-update');
  const { draft } = folderToFlowV14({ folder: { id: HOME, title: '이사' }, tasks: tasks() }, { lineIds: { was: null } });
  const published = { ...draft, authorLabel: '소라', source: { kind: 'mine' as const, label: '', url: 'https://example.org/c' },
    page: { check: '', warn: '주의', where: '', left: '', cover: null, checkedOn: null } };
  assert.equal(linkPending(published, resendDraft(published, draft)), null);
  const next = resendDraft(published, { ...draft, title: '이사 준비' });
  const pending = linkPending(published, next)!;
  assert.equal(pending.changed, 1);
  const html = renderToStaticMarkup(React.createElement(ChangeSummary, { pending }));
  assert.match(html, /고친 곳 보기/);
  assert.match(html, /계획 이름[\s\S]*<del>이사<\/del>[\s\S]*<ins>이사 준비<\/ins>/);
  assert.doesNotMatch(html, /example.org|주의|소라/);
});

test('스위치 꺼짐: 공급자 없음 · links 없는 공급자(미리 보기 계정 · 공개 켬 승인 없음) 모두 지금과 글자 하나 다르지 않다', () => {
  for (const taskId of [undefined, 'task-pack']) {
    for (const sub of ['none', 'more'] as Sub[]) {
      const before = render({ sub, taskId });
      for (const off of [null, access(), access(undefined, { publishing: true })]) {
        assert.equal(render({ access: off, sub, taskId }), before, `${taskId ?? 'folder'} ${sub}`);
      }
      if (sub === 'none') {
        assert.ok(tag(before, 'data-flow-send-link-btn').includes('disabled'));
        assert.match(before, /링크 보내기는 곧 열려요 · 지금은 계획 글 복사로 보낼 수 있어요/);
      } else {
        assert.ok(tag(before, 'data-flow-send-method="link"').includes('disabled'));
        assert.match(before, />곧 열려요</);
      }
      assert.doesNotMatch(before, /data-flow-send-link-done|보낸 링크|추천/);
    }
  }
  // the link-done sheet never opens without links (an old initial value falls back to the main sheet)
  assert.doesNotMatch(render({ sub: 'link-done' }), /data-flow-send-link-done/);
});

test('스위치 켜짐, 링크 없음: [링크 만들기 (할 일 N개)]가 눌리고 곧 열려요가 없다 · 다른 방법의 링크로 보내기는 추천 · 공개 Flow 올리기는 숨김', () => {
  const on = access({ live: null });
  const main = render({ access: on });
  const btn = tag(main, 'data-flow-send-link-btn');
  assert.ok(!btn.includes('disabled'), btn);
  assert.match(main, /링크 만들기 \(할 일 \d+개 · 검색 비노출\)/);
  assert.doesNotMatch(main, /곧 열려요/);
  assert.doesNotMatch(main, /공개 Flow|공개로 올리기/);
  const more = render({ access: on, sub: 'more' });
  assert.ok(!tag(more, 'data-flow-send-method="link"').includes('disabled'));
  assert.match(more, /링크로 보내기<span[^>]*>추천<\/span>/);
  assert.doesNotMatch(more, /곧 열려요|공개 Flow|공개로 올리기/);
  // the task send (F6) the same way
  const task = render({ access: on, taskId: 'task-pack' });
  assert.ok(!tag(task, 'data-flow-send-link-btn').includes('disabled'));
  assert.match(task, /링크 만들기 \(단계 \d+개 · 검색 비노출\)/);
  assert.doesNotMatch(task, /곧 열려요/);
});

test('스위치 켜짐, 이미 보낸 링크: 그 링크와 [링크 끄기]가 보인다 (폴더 · 할 일)', () => {
  const live = access({ live: LINK });
  const main = render({ access: live });
  assert.match(main, /data-flow-send-link-live=""/);
  assert.match(main, /보낸 링크 보기/);
  const done = render({ access: live, sub: 'link-done' });
  assert.match(done, /data-flow-send-link-done=""/);
  assert.match(done, /보낸 링크가 있어요/);
  assert.match(done, new RegExp('data-flow-send-link-url="">' + LINK.path + '<'));
  assert.match(done, /data-flow-send-link-copy=""[^>]*>.*링크 복사<\/button>/);
  for (const line of ['검색에는 안 나와요', '링크를 아는 사람만 열어 볼 수 있어요.', '로그인 없이 볼 수 있어요', '받는 사람은 FlowMe로 가져가거나 달력 파일(.ics)로 받아요.',
    '내 폴더를 고쳐도 이 링크는 그대로예요', '링크를 껐다가 다시 켜면 새 주소로 만들어요.']) assert.ok(done.includes(line), line);
  assert.match(done, /할 일 3개를 이 링크로 보냈어요\./);
  const open = tag(done, 'data-flow-send-link-open');
  assert.match(open, new RegExp('href="' + LINK.path + '"'));
  assert.match(open, /target="_blank"/);
  assert.match(open, /rel="noopener noreferrer"/);
  assert.match(done, /data-flow-send-link-off=""[^>]*>링크 끄기</);
  // the confirm step is inside the sheet, not shown until [링크 끄기]
  assert.doesNotMatch(done, /data-flow-send-link-off-confirm/);
  // task send: '내 할 일을 고쳐도'
  const task = render({ access: live, taskId: 'task-pack', sub: 'link-done' });
  assert.match(task, /내 할 일을 고쳐도 이 링크는 그대로예요/);
  assert.match(task, /단계 3개를 이 링크로 보냈어요\./);
});

test('Flow 탭의 링크 상세: 링크로 보냄 · [받는 사람 화면 열기] · [링크 끄기] (확인 한 번), 공개 Flow는 지금 그대로 (Codex next8 r1 P2)', () => {
  const { FlowManager } = req('./FlowManager') as typeof import('./FlowManager');
  type Owned = import('../../../../lib/flow/task-unit/flow/api').OwnedFlow;
  const pub = (id: string, extra: Partial<Owned> = {}): Owned => ({ id, folderId: HOME, seq: 4, archived: false, draft: null,
    published: { title: '이사 준비', summary: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', authorLabel: '', steps: [],
      flowId: id, versionId: 'fver-' + id.slice(5), number: 1, publishedAt: '2026-12-05T00:00:00Z' }, ...extra });
  const link = pub(LINK.flowId, { link: true }), off = pub('flow-00000000-0000-4000-8000-00000000c2c2', { link: true, archived: true });
  const open = pub('flow-00000000-0000-4000-8000-00000000c3c3');
  const state = { epoch: 1, cursor: 4, flows: [link, off, open], imports: [], folderNames: [], dayCounts: {} };
  const view = (screen: import('./FlowManager').FlowScreen) => renderToStaticMarkup(React.createElement(FlowManager, {
    base: '/alpha/f', screen, owner: 'o', call: (async () => { throw Error('unused'); }) as never, store: {} as never, state, today: '2026-12-05',
    show: () => {}, send: (async () => null) as never, close: () => {}, busy: false, say: () => {}, publishing: false })).replace(/<!-- -->/g, '');
  const live = view({ kind: 'owned', id: link.id });
  assert.match(live, /data-flow-link-state="">링크로 보냄</);
  assert.match(live, new RegExp('<a href="' + LINK.path + '" target="_blank" rel="noopener noreferrer">받는 사람 화면 열기</a>'));
  assert.match(live, /<button>링크 끄기<\/button>/);
  assert.doesNotMatch(live, /공개 중|공개 페이지 보기|공개 내리기|새 판으로 다시 내기|공개하기/);
  const ask = view({ kind: 'withdraw', id: link.id });
  assert.match(ask, /링크를 끌까요\?/);
  assert.match(ask, /data-flow-link-off-confirm="">이 주소는 다시 열리지 않아요\. 이미 가져간 사람의 할 일은 그대로 남아요\.</);
  assert.match(ask, /<button>링크 끄기<\/button><button>취소<\/button>/);
  assert.doesNotMatch(ask, /공개를 내릴까요|공개 내리기/);
  const gone = view({ kind: 'owned', id: off.id });
  assert.match(gone, /data-flow-link-state="">링크 꺼짐</);
  assert.doesNotMatch(gone, /받는 사람 화면 열기|링크 끄기<\/button>/);
  // a public Flow: as before
  const pubView = view({ kind: 'owned', id: open.id });
  for (const words of ['1판 공개 중', '공개 페이지 보기', '공개 내리기', '새 판으로 다시 내기']) assert.ok(pubView.includes(words), words);
  // the list
  const list = view({ kind: 'library' });
  for (const words of ['이사 준비 · 링크로 보냄', '이사 준비 · 링크 꺼짐', '이사 준비 · 공개 중']) assert.ok(list.includes(words), words);
});

test('링크로 나가는 것은 시트의 draft뿐 (buildSendPayload), 첫 로드 경계와 CSS 규칙 유지', () => {
  const src = fs.readFileSync(path.join(__dirname, 'FlowSendSheet.tsx'), 'utf8');
  assert.match(src, /links\.create\(sourceId, buildSendPayload\(core\)\.draft\)/);
  assert.equal((src.match(/links\.create\(/g) ?? []).length, 1);
  // FlowContext (on the first load) never reaches the send sheet
  const ctx = fs.readFileSync(path.join(__dirname, 'FlowContext.tsx'), 'utf8');
  assert.doesNotMatch(ctx, /FlowSendSheet|folder-to-flow/);
  const css = fs.readFileSync(path.join(__dirname, 'FlowSend.module.css'), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
  assert.match(css, /\.btnDanger\s*\{[^}]*var\(--v4-red\)/);
  // page.tsx: links only where a link opens without signing in
  const page = fs.readFileSync(path.join(__dirname, '../../../../app/alpha/tu/page.tsx'), 'utf8');
  assert.match(page, /flowLinks=\{approvedPublicRoute\(process\.env\)\|\|allowsPublicFixture\(process\.env\)\}/);
});
