import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowDraft, FlowPublic } from '../../../../lib/flow/task-unit/flow/types';
import type { FlowLinks } from './FlowContext';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA = 'on';
const { LinkChangeActions, sendLinkUpdate } = req('./FlowSendSheet') as typeof import('./FlowSendSheet');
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

test('revisit compares without opening a sheet. Only text can be sent and the current link stays copyable', () => {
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
    assert.match(date, /글만 고쳐/);
    assert.doesNotMatch(date, /data-flow-link-send/);
    assert.match(date, /링크 복사/);
  }
  const legacy = render(edit, { ...published, steps: [{ ...source.steps[0], id: 'step-1' }] });
  assert.match(legacy, /순서로만 단계를 구분[\s\S]*후기가 다른 단계/);
  assert.doesNotMatch(legacy, /data-flow-link-send|링크 끄기/);
  assert.match(render(null), /원본을 찾지 못했어요[\s\S]*링크 복사/);
  assert.doesNotMatch(render(null), /계획 고치기|고친 내용 보내기/);
});

test('G2 confirms once, sends no cancellation or date change, toasts only for the expected new version', async () => {
  let accepted = false;
  const asked: string[] = [], sent: string[] = [], toast: string[] = [];
  const update: NonNullable<FlowLinks['update']> = async (id, draft) => {
    sent.push(id);
    assert.deepEqual(draft, edit);
    return success;
  };
  const send = (run = update, draft = edit) => sendLinkUpdate(published, draft, run, text => toast.push(text));
  Object.assign(globalThis, { window: { confirm(text: string) { asked.push(text); return accepted; } } });
  try {
    assert.equal(await send(update, changedDay), null);
    assert.equal(asked.length, 0);
    assert.equal(await send(), null);
    assert.deepEqual(asked, ['고친 곳 1개를 같은 주소에 반영할까요?']);
    assert.equal(sent.length, 0);
    accepted = true;
    assert.equal((await send(async () => ({ ok: false, message: 'stale' })))?.ok, false);
    assert.equal((await send(async () => { throw Error('offline'); }))?.ok, false);
    assert.equal((await send(async () => ({ ok: true, link: { ...link, published } })))?.ok, false);
    assert.equal(toast.length, 0);
    assert.equal((await send())?.ok, true);
    assert.deepEqual(sent, [published.flowId]);
    assert.deepEqual(toast, ['같은 주소로 보냈어요']);
  } finally { Reflect.deleteProperty(globalThis, 'window'); }
});
