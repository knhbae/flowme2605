// FLOW-A2-SPEC 2-2 시작 날 묻기: a step with only a 마감 after its 기준 날 is asked once ('오늘' picked, as before a2); the
// 기준 날 chip starts it there (and makes it follow the 기준 날); a new link sends it from the 기준 날 and is not asked; one
// taken from an open start goes open again. Synthetic Flows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FlowImportSheet } from './FlowImportSheet';
import { buildTakeChoiceV14, fromFlowPublic, rereadFlowPreview } from './preview-model';
import { placeDraftV14, startUnclearSteps } from '../../../../lib/flow/task-unit/flow/place-v14';
import { takeV14 } from '../../../../lib/flow/task-unit/flow/take-v14';
import { folderToFlowV14 } from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import { validTakeChoiceV14 } from '../../../../lib/flow/task-unit/server/flow-wire';
import type { FlowDraftV14, FlowPublicV14, FlowStepV14, TakeChoiceV14 } from '../../../../lib/flow/task-unit/flow/types';

Object.assign(globalThis, { React });
const TODAY = '2026-12-06';
const render = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'none', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
const draft: FlowDraftV14 = {
  title: '이사 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  anchors: [{ key: 'm1', label: '이삿날' }],
  steps: [
    step('step-1', '버릴 짐 정리', { anchorKey: 'm1', dueOffset: 14 }),
    step('step-2', '전입신고', { anchorKey: 'm1', dueOffset: 14 }),
    step('step-3', '짐 싸기', { anchorKey: 'm1', dueOffset: -1 }),
    step('step-4', '청소', { anchorKey: 'm1', when: { unit: 'day', offset: -2 } }),
  ],
};
const flow = { ...draft, flowId: 'flow-synthetic', versionId: 'fver-synthetic', number: 1, publishedAt: '2026-12-01T00:00:00Z' } as unknown as FlowPublicV14;
const choice = (date: string | null, early?: TakeChoiceV14['early']): TakeChoiceV14 =>
  ({ anchor: date, anchors: { m1: date }, selected: draft.steps.map(s => s.id), past: {}, ...(early ? { early } : {}) });

test('which steps are asked: only a 마감 after the 기준 날, no start, no repeat', () => {
  assert.deepEqual(startUnclearSteps(draft).map(s => s.id), ['step-1', 'step-2']);
  assert.deepEqual(startUnclearSteps({ steps: draft.steps }), [], 'a Flow with no 이정표 is not asked');
});

test('placing and taking: no pick (old apps) is as before; 기준 날 starts there and follows it; undecided waits', () => {
  const at = (c: TakeChoiceV14) => placeDraftV14(draft, c, TODAY).slice(0, 2).map(p => [p.date, p.dueDate]);
  assert.deepEqual(at(choice('2026-12-24')), [[TODAY, '2027-01-07'], [TODAY, '2027-01-07']], "'오늘 (12/6)': 12/6 ~ 1/7");
  assert.deepEqual(at(choice('2026-12-24', 'today')), at(choice('2026-12-24')));
  assert.deepEqual(at(choice('2026-12-24', 'anchor')), [['2026-12-24', '2027-01-07'], ['2026-12-24', '2027-01-07']], "'이삿날 (12/24)': 12/24 ~ 1/7");
  const old = takeV14(draft, choice('2026-12-24'), TODAY), same = takeV14(draft, choice('2026-12-24', 'today'), TODAY);
  assert.deepEqual(same.rows, old.rows, 'a choice of today saves what a choice without it saves');
  const task = (c: TakeChoiceV14) => takeV14(draft, c, TODAY).rows.find(r => r.kind === 'task' && r.title === '버릴 짐 정리');
  const picked = task(choice('2026-12-24', 'anchor'));
  assert.ok(picked && picked.kind === 'task');
  assert.equal(picked.do_date, '2026-12-24');
  assert.ok(picked.base, 'its start follows 이삿날');
  const waiting = task(choice(null, 'anchor'));
  assert.ok(waiting && waiting.kind === 'task' && waiting.do_unit === 'none' && waiting.base, "'이삿날 (미정)': waits for 이삿날");
  assert.ok(validTakeChoiceV14(choice('2026-12-24', 'anchor')) && validTakeChoiceV14(choice('2026-12-24', 'today')));
  assert.ok(!validTakeChoiceV14({ ...choice('2026-12-24'), early: 'tomorrow' }));
});

test('receive screen: one question, two chips, 오늘 picked; the 기준 날 chip goes with the choice', () => {
  const model = fromFlowPublic(flow, choice('2026-12-24'), TODAY);
  assert.deepEqual([model.startUnclear, model.early], [['step-1', 'step-2'], 'today']);
  assert.equal('early' in buildTakeChoiceV14(model), false, 'nothing new is sent unless 이삿날 is picked');
  const html = render(<FlowImportSheet model={model} onChange={() => {}} onSubmit={() => {}} close={() => {}} />);
  assert.ok(html.includes("'버릴 짐 정리' 외 1개는 언제부터 시작할까요?"), html.slice(0, 200));
  assert.ok(html.includes('이삿날 (12/24)') && html.includes('오늘 (12/6)'));
  assert.match(html, /aria-pressed="true"[^>]*data-imp14-start="today"/);
  const one = fromFlowPublic(flow, { ...choice('2026-12-24'), selected: ['step-1', 'step-3', 'step-4'] }, TODAY);
  assert.ok(render(<FlowImportSheet model={one} onChange={() => {}} onSubmit={() => {}} close={() => {}} />).includes("'버릴 짐 정리'는 언제부터 시작할까요?"));
  const later = fromFlowPublic(flow, choice(null), TODAY);
  assert.ok(render(<FlowImportSheet model={later} onChange={() => {}} onSubmit={() => {}} close={() => {}} />).includes('이삿날 (미정)'));
  const read = rereadFlowPreview(flow, { ...model, early: 'anchor' }, TODAY, {}, choice('2026-12-24'));
  assert.equal(read.choice.early, 'anchor');
  assert.equal(read.model.lines.find(l => l.id === 'step-1')!.date, '2026-12-24', 'the line shows 12/24 ~ 1/7');
  const none = fromFlowPublic(flow, { ...choice('2026-12-24'), selected: ['step-3', 'step-4'] }, TODAY);
  assert.ok(!render(<FlowImportSheet model={none} onChange={() => {}} onSubmit={() => {}} close={() => {}} />).includes('언제부터'), 'none taken: no question');
});

test('sending: a 마감-only step after its 이정표 goes from the 이정표 (not asked); taken from an open start it goes open again', () => {
  const ms = { id: 'task-ms', folder_id: 'f1', parent_id: null, title: '이삿날', memo: null, sort_key: 'a0', do_unit: 'day', do_date: '2026-12-24', do_time: null,
    due_date: null, deleted_at: null, own_values: { milestone: true }, repeat_from: null };
  const due = { id: 'task-1', folder_id: 'f1', parent_id: null, title: '전입신고', memo: null, sort_key: 'a1', do_unit: 'none', do_date: null, do_time: null,
    due_date: '2027-01-07', deleted_at: null, own_values: { due_base: { id: 'task-ms', gap: { months: 0, days: 14 } } }, repeat_from: null };
  const input = { folder: { id: 'f1', title: '이사' }, tasks: [ms, due] } as unknown as Parameters<typeof folderToFlowV14>[0];
  const sent = folderToFlowV14(input).draft.steps.find(s => s.title === '전입신고')!;
  assert.deepEqual([sent.when, sent.dueOffset, sent.anchorKey], [{ unit: 'day', offset: 0 }, 14, 'm1']);
  assert.deepEqual(startUnclearSteps(folderToFlowV14(input).draft), [], 'a new link asks nothing');
  // received from an old link (when none) with 오늘: its start is that day; sent again it goes open
  const taken = { ...due, do_unit: 'day', do_date: TODAY };
  const imports = [{ id: 'imp-1', folderId: 'f1', undone: false, items: [{ id: 'task-1', kind: 'task', stepId: 'step-2', createdSeq: 1 }],
    flow: { title: '이사 준비', steps: draft.steps } }];
  const again = folderToFlowV14({ ...input, tasks: [ms, taken], imports } as unknown as Parameters<typeof folderToFlowV14>[0]).draft.steps.find(s => s.title === '전입신고')!;
  assert.deepEqual([again.when, again.dueOffset], [{ unit: 'none', offset: 0 }, 14]);
});
