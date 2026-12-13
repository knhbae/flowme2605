import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowDraft, FlowPublic } from '../../../../lib/flow/task-unit/flow/types';
import type { FlowLinks } from './FlowContext';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { folderToFlowV14 } from '../../../../lib/flow/task-unit/flow/folder-to-flow';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA = 'on';
const { LinkChangeActions, sendLinkUpdate, currentLinkDraft, sentOrderKeys, SentFolderNotice } = req('./FlowSendSheet') as typeof import('./FlowSendSheet');
const { LinkUpdateConfirm } = req('./LinkUpdateConfirm') as typeof import('./LinkUpdateConfirm');
const source: FlowDraft = {
  title: '여행 준비', anchor: 'first', summary: '', source: { kind: 'mine', label: '', url: '' }, authorLabel: '',
  steps: [{ id: 'step-9876543', title: '여권 확인', description: '', sourceUrl: '', completion: '', caution: '',
    subchecks: [], time: null, repeat: null, when: { unit: 'day', offset: 1 }, dueOffset: null }],
};
const published: FlowPublic = { ...source, number: 1, flowId: 'flow-test', versionId: 'v1', publishedAt: '2026-12-12' };
const edit = { ...source, steps: [{ ...source.steps[0], title: '여권 만료일 확인' }] };
const changedDay = { ...source, steps: [{ ...source.steps[0], when: { unit: 'day' as const, offset: 2 } }] };
const path = '/alpha/f/' + published.flowId;
const link = { flowId: published.flowId, path, title: source.title, steps: 1 };
const success = { ok: true as const, link: { ...link, published: { ...published, ...edit, number: 2, versionId: 'v2' } } };
const render = (draft: FlowDraft | null, was = published, page = true) => renderToStaticMarkup(React.createElement(
  LinkChangeActions, { published: was, draft, page, path, update: async () => success,
    editPath: draft && page ? '/alpha?folderId=folder-source' : undefined }));

test('보낸 순서로 되돌리기는 같은 줄의 순서만 다를 때 폴더 안내 안에서만 보인다', () => {
  const folder = { id: 'folder-source', title: source.title };
  const tasks = ['준비', '준비', '출발'].map((title, i) => ({
    id: 'task-' + i, folder_id: folder.id, parent_id: null, title, sort_key: 'ABC'[i], do_unit: 'none',
    do_date: null, do_time: null, due_date: null, deleted_at: null, status: 'open', own_values: null, memo: null, repeat_from: null,
  } as TuTask));
  const sent = { ...published, ...folderToFlowV14({ folder, tasks }, { lineIds: { was: null } }).draft } as FlowPublic;
  const moved = tasks.map((t, i) => i === 1 ? { ...t, sort_key: '!' } : t);
  const keys = (rows: TuTask[], was = sent) => {
    const input = { folder, tasks: rows };
    return sentOrderKeys(was, currentLinkDraft(was, input), input);
  };
  assert.deepEqual(keys(moved), new Map([['task-0', '!'], ['task-1', 'A']]), '같은 제목도 ID로만 찾는다');
  assert.equal(keys(tasks), null);
  assert.equal(keys(moved.slice(1)), null);
  assert.equal(keys([...moved, { ...tasks[0], id: 'added' }]), null);
  assert.equal(keys([{ ...moved[0], id: 'replacement' }, ...moved.slice(1)]), null);
  assert.equal(keys([{ ...moved[0], title: '수정' }, ...moved.slice(1)]), null);
  assert.equal(keys(moved.map((t, i) => i === 1 ? { ...t, do_unit: 'day', do_date: '2026-12-14' } : t)), null);
  assert.equal(keys(moved, { ...sent, steps: sent.steps.map((s, i) => ({ ...s, id: 'step-' + (i + 1) })) }), null);
  const notice = (rows: TuTask[], readOnly = false) => renderToStaticMarkup(React.createElement(SentFolderNotice, {
    link: { ...link, steps: 3, published: sent }, update: async () => success, folder, tasks: rows, sheetOpen: false,
    store: { readOnly, getTasks: () => rows, getFolders: () => [], getRepeats: () => [], commitOps: async () => {} },
  }));
  assert.match(notice(moved), /data-flow-send-link-pending="steps"[^>]*>[^<]*<button[^>]*>보낸 순서로 되돌리기/);
  assert.doesNotMatch(notice(moved, true), /보낸 순서로/);
  assert.doesNotMatch(notice(moved.slice(1)), /보낸 순서로/);
  assert.doesNotMatch(render(currentLinkDraft(sent, { folder, tasks: moved }) as FlowDraft, sent), /보낸 순서로/);
});

test('revisit previews text and step dates and keeps the current link copyable', () => {
  assert.equal(render(source, published, false), '');
  assert.match(render(source), /href="\/alpha\?folderId=folder-source"[^>]*>계획 고치기/);
  assert.doesNotMatch(render(source), /data-flow-link-send/);
  for (const page of [false, true]) {
    const notice = render(edit, published, page);
    assert.match(notice, /고친 곳 1개를 아직 링크로 안 보냈어요/);
    assert.match(notice, /고친 곳 보기[\s\S]*여권 확인[\s\S]*여권 만료일 확인/);
    assert.match(notice, /고친 내용 보내기/);
    assert.match(notice, /링크 복사/);
    const date = render(changedDay, published, page);
    assert.match(date, /1단계 날짜/);
    assert.match(date, /기준 날 1일 후[\s\S]*기준 날 2일 후/);
    assert.match(date, /data-flow-link-send/);
    const blocked = render({ ...changedDay, steps: [{ ...changedDay.steps[0], time: '14:00' }] }, published, page);
    assert.match(blocked, /글과 단계 날짜만/);
    assert.doesNotMatch(blocked, /data-flow-link-send/);
    assert.match(date, /링크 복사/);
  }
  const legacy = render(edit, { ...published, steps: [{ ...source.steps[0], id: 'step-1' }] });
  assert.match(legacy, /순서로만 단계를 구분[\s\S]*후기가 다른 단계/);
  assert.doesNotMatch(legacy, /data-flow-link-send|링크 끄기/);
  assert.match(render(null), /원본을 찾지 못했어요[\s\S]*링크 복사/);
  assert.doesNotMatch(render(null), /계획 고치기|고친 내용 보내기/);
});

test('G2 uses a named modal with a safe keyboard start and rejects invalid change counts', () => {
  const dialog = (changed: number) => renderToStaticMarkup(React.createElement(LinkUpdateConfirm, {
    changed, send: assert.fail, close: assert.fail,
  }));
  const html = dialog(2);
  assert.match(html, /role="dialog" aria-modal="true" aria-label="고친 곳 2개를 같은 주소에 반영할까요\?"/);
  assert.match(html, /data-flow-link-confirm="">보내기<\/button>/);
  assert.match(html, /data-flow-link-cancel="" data-sheet-start="">취소<\/button>/);
  for (const n of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.equal(dialog(n), '');
});

test('G2 waits for a decision, cancel and close never send, double taps send once', async () => {
  let sends = 0, closes = 0;
  const pending: ReturnType<typeof sendLinkUpdate>[] = [];
  const update: NonNullable<FlowLinks['update']> = async () => { ++sends; return success; };
  // Capture the actual handlers on the server-rendered Sheet and buttons without a browser or React internals.
  const tap = { detail: 1, clientX: 90, clientY: 802, timeStamp: 100 };
  function open(openedBy?: typeof tap) {
    const actions = new Map<string, (event: typeof tap) => void>();
    function visit(node: React.ReactNode) {
      React.Children.forEach(node, child => {
        if (!React.isValidElement<Record<string, unknown>>(child)) return;
        const p = child.props;
        if (typeof p.onClose === 'function') actions.set('close', p.onClose as () => void);
        for (const key of ['confirm', 'cancel']) if ('data-flow-link-' + key in p) actions.set(key, p.onClick as (event: typeof tap) => void);
        visit(p.children as React.ReactNode);
      });
    }
    function Capture() {
      const view = LinkUpdateConfirm({ changed: 1, openedBy, send: () => pending.push(sendLinkUpdate(published, edit, update, () => {})),
        close: () => { ++closes; } });
      visit(view);
      return view;
    }
    assert.match(renderToStaticMarkup(React.createElement(Capture)), /고친 곳 1개를 같은 주소에 반영할까요\?/);
    return (action: string, event = tap) => actions.get(action)!(event);
  }
  for (const action of ['cancel', 'close']) {
    const click = open();
    click(action);
    click('confirm');
  }
  const click = open(tap);
  click('confirm', { ...tap, timeStamp: 240, clientX: 94 });
  assert.equal(sends, 0);
  assert.equal(closes, 2);
  click('confirm', { ...tap, timeStamp: 650 });
  click('confirm', { ...tap, timeStamp: 710 });
  assert.equal(sends, 1);
  assert.equal(closes, 3);
  assert.equal(pending.length, 1);
  assert.equal((await pending[0])?.ok, true);
  open(tap)('confirm', { ...tap, detail: 0, timeStamp: 150 });
  open(tap)('confirm', { ...tap, clientY: 700, timeStamp: 180 });
  assert.equal(sends, 3);
  await Promise.all(pending);
});

test('G2 rechecks allowed changes and toasts only for the expected new version', async () => {
  const sent: string[] = [], toast: string[] = [];
  const update: NonNullable<FlowLinks['update']> = async (id, draft) => {
    sent.push(id);
    assert.deepEqual(draft, edit);
    return success;
  };
  const send = (run = update, draft = edit) => sendLinkUpdate(published, draft, run, text => toast.push(text));
  assert.equal(await send(update, { ...changedDay, steps: [{ ...changedDay.steps[0], time: '14:00' }] }), null);
  assert.equal(await send(update, source), null);
  assert.equal(sent.length, 0);
  assert.equal((await send(async () => ({ ok: false, message: 'stale' })))?.ok, false);
  assert.equal((await send(async () => { throw Error('offline'); }))?.ok, false);
  assert.equal((await send(async () => ({ ok: true, link: { ...link, published } })))?.ok, false);
  assert.equal(toast.length, 0);
  assert.equal((await send())?.ok, true);
  assert.deepEqual(sent, [published.flowId]);
  assert.deepEqual(toast, ['같은 주소로 보냈어요']);
  assert.equal((await send(async () => success, changedDay))?.ok, false, 'the reply must include the date edit');
  const dateResult = await send(async (_, draft) => {
    assert.deepEqual(draft, changedDay);
    return { ok: true, link: { ...link, published: { ...published, ...changedDay, number: 2, versionId: 'v2' } } };
  }, changedDay);
  assert.equal(dateResult?.ok, true);
  assert.equal(toast.length, 2);
});
