import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import type { PageLoopState } from '../loopa/PageLoop';

process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA = 'on';
process.env.NEXT_PUBLIC_FLOWME_CHANGED_STEP_QA = 'on';
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { PublicV14Page } = req('./PublicV14Page') as typeof import('./PublicV14Page');
const { StepNotes } = req('../loopa/PageLoop') as typeof import('../loopa/PageLoop');
const { readPublicNotes } = req('../../../../lib/flow/task-unit/flow/loopa') as typeof import('../../../../lib/flow/task-unit/flow/loopa');
const { lineStepIds, reviewSourceLine } = req('../../../../lib/flow/task-unit/flow/link-update') as typeof import('../../../../lib/flow/task-unit/flow/link-update');
const { buildPublicV14Calendar } = req('../../../../lib/flow/task-unit/flow/public-v14') as typeof import('../../../../lib/flow/task-unit/flow/public-v14');
const { readPublicFit } = req('../../../../lib/flow/task-unit/flow/public-fit') as typeof import('../../../../lib/flow/task-unit/flow/public-fit');

const flow: FlowPublicV14 = {
  flowId: 'flow-11111111-1111-4111-8111-111111111111', versionId: 'fver-11111111-1111-4111-8111-111111111112',
  number: 2, publishedAt: '2026-12-12T16:00:00Z', title: '여행', authorLabel: '소라', summary: '',
  source: { kind: 'mine', label: '', url: '' }, anchor: 'first', anchors: [{ key: 'm1', label: '출발' }],
  steps: ['여권', '예약', '환전'].map((title, offset) => ({
    id: 'step-' + (offset + 1), title, description: '', completion: '', caution: '', sourceUrl: '', subchecks: [],
    when: { unit: 'day', offset }, anchorKey: 'm1', time: null, dueOffset: null, repeat: null,
  })),
};
const note = { id: 'n1', month: '2026-11', body: '먼저 환전했어요.' };
const changedStep = { versionId: flow.versionId, stepId: 'step-3', note };
const raw = { ok: true, people: {}, changedStep, steps: [{ id: 'step-3', notes: [{ ...note, earlierVersion: true }] }] };

test('판은 서울 발행일로 표시하고 현재판과 같은 단계의 공개 후기만 한 곳 미리 본다', () => {
  const render = (data: unknown) => renderToStaticMarkup(
    <PublicV14Page flow={flow} today="2026-12-13" loopa={{ initialNotes: readPublicNotes(data) }} />);
  const html = render(raw);
  assert.match(html, /판 2 · 12월 13일/);
  assert.match(html, /이번 판에 달라진 단계.*환전.*먼저 환전했어요.*11월 · 앞 판 기록/);
  assert.doesNotMatch(html, /후기 반영/);
  for (const value of [undefined, { ...changedStep, versionId: 'old' }, { ...changedStep, stepId: 'absent' },
    { ...changedStep, note: { ...note, folded: true } }, { ...changedStep, note: { ...note, body: '' } }]) {
    assert.doesNotMatch(render({ ...raw, changedStep: value }), /data-changed-step/);
  }
  assert.doesNotMatch(render({ ...raw, steps: [] }), /data-changed-step/);
});

test('제작자만 후기에서 원본으로 이동한다. 순서나 같은 제목으로 줄을 추정하지 않는다', () => {
  const render = (maker: boolean, sourcePath?: string) => renderToStaticMarkup(<StepNotes
    loop={{ on: true, maker, sourcePath, data: readPublicNotes(raw), makerHidden: [] } as unknown as PageLoopState}
    stepId="step-3" onReport={() => {}} />);
  for (const path of ['/alpha?task=t', '/alpha?folderId=f']) {
    assert.doesNotMatch(render(false, path), /이 단계 고치기/);
    assert.ok(render(true, path).includes(path + '#editStep=step-3'));
  }
  assert.doesNotMatch(render(true), /이 단계 고치기/);
  const rows = ['a','b'].map(id => ({ id, key: id, title: '같은 제목' }));
  const hash = '#editStep=' + lineStepIds('f', rows)[1];
  assert.equal(reviewSourceLine('f', hash, rows.slice().reverse()), 'b');
  assert.equal(reviewSourceLine('f', hash, [rows[0]]), null);
  assert.equal(reviewSourceLine('f', hash, [rows[1], rows[1]]), null);
  assert.equal(reviewSourceLine('t', hash, rows), null);
  assert.equal(reviewSourceLine('f', '#editStep=step-1', rows), null);
});

test('캘린더에서 이벤트마다 발행 판과 단계로 돌아가고 날짜·제외·개수와 옛 해시를 보존한다', () => {
  const planUrl = 'https://example.org/f/' + flow.flowId;
  const off = { steps: new Set(['step-2']), sections: new Set<string>() };
  const calendar = buildPublicV14Calendar(flow, { m1: '2027-02-01' }, '2026-12-13', { planUrl, off });
  const events = calendar.text.replace(/\r?\n /g, '').split('BEGIN:VEVENT').slice(1);
  assert.equal(events.length, 2);
  events.forEach((event, i) => {
    const url = new URL(event.match(/https:[^\\\s]+/)![0]);
    assert.equal(url.searchParams.has('version'), false);
    assert.ok(event.includes('\r\nURL:' + url.href + '\r\n'));
    assert.deepEqual(readPublicFit(url.hash), { dates: ['2027-02-01'], off: [2], offSections: [], count: 2,
      resume: false, ver: '11111111', version: flow.versionId, step: i ? 'step-3' : 'step-1' });
  });
  assert.deepEqual(readPublicFit('#d=2027-02-01&c=2')?.dates, ['2027-02-01']);
  assert.equal(readPublicFit('#step=a&step=b'), null);
});
