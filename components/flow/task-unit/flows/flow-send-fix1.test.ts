// Codex next1 r1 FIX 2-4 (12/4), the screen side: pasted plan text reads back as it was copied, a picked year is saved, the
// older editor never edits a v1.4 draft. Synthetic rows only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { folderToFlowV14, planTextOf, type FolderToFlowInput } from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import { pastedV14Draft } from '../../../../lib/flow/task-unit/flow/paste-v14';
import { V14_DRAFT_TEXT, type FlowDraft, type FlowDraftV14, type FlowStepV14 } from '../../../../lib/flow/task-unit/flow/types';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import { validDraftV14 } from '../../../../lib/flow/task-unit/server/flow-wire';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { applyFixedYearChange, rereadFlowPreview, updateMilestoneDate, type ImportPreviewModel } from '../import/preview-model';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { newFolderModel, newFolderOps, previewFlowOf, PUT_ERROR_TEXT } = req('./FlowSendNewFolder') as typeof import('./FlowSendNewFolder');
const { FlowManager, Owned } = req('./FlowManager') as typeof import('./FlowManager');

const TODAY = '2026-12-04';
const none = { getFolders: () => [], getTasks: () => [], getRepeats: () => [] };

// ───────── the F1 '이사 준비' folder (the same shape as the send sheet's tests) ─────────
const MOVE = 'folder-move-7f3a';
let order = 0;
const task = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id, folder_id: MOVE, parent_id: null, title, memo: null, sort_key: 'k' + String(++order).padStart(4, '0'),
  do_unit: 'none', do_date: null, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null, ...extra,
});
const day = (date: string, extra: Record<string, unknown> = {}) => ({ do_unit: 'day', do_date: date, ...extra });
const base = (id: string, months: number, days: number) => ({ id, gap: { months, days } });
function sendDraft(): FlowDraftV14 {
  const input = {
    folder: { id: MOVE, title: '이사 준비', ext: { sections: [{ key: 'sec-before', label: '이사 전' }, { key: 'sec-after', label: '이사 후' }] } },
    tasks: [
      task('task-move', '이삿날', day('2026-12-20', { own_values: { milestone: true, section: 'sec-before' } })),
      task('task-pack', '짐 싸기', day('2026-12-06', { memo: '큰 짐부터', own_values: { base: base('task-move', 0, -14), section: 'sec-before' } })),
      task('task-books', '책 정리', { parent_id: 'task-pack', folder_id: null }),
      task('task-addr', '전입신고', day('2026-12-21', { due_date: '2027-01-03',
        own_values: { base: base('task-move', 0, 1), due_base: base('task-move', 0, 14), section: 'sec-after' } })),
      task('task-fee', '관리비 정산', day('2027-01-20', { own_values: { base: base('task-move', 1, 0), section: 'sec-after' } })),
      task('task-party', '송별회', day('2026-12-19')),
      task('task-net', '인터넷 이전 신청', day('2026-12-06')),
    ],
    repeats: [{ id: 'rep-plant', folder_id: MOVE, title: '화분 물 주기', memo: null, time: '07:30', checklist: [], rule: { freq: 'weekly', weekdays: [2, 4] },
      start_date: '2026-12-08', ends: { kind: 'until', date: '2026-12-19' }, stopped_on: null, deleted_at: null }],
  } as unknown as FolderToFlowInput;
  return folderToFlowV14(input).draft;
}

/** What a take saves, keyed by title: the rows' dates, times, memo, done, and each repeat's rule and span. */
function saved(draft: FlowDraftV14, model: ImportPreviewModel) {
  const put = newFolderOps(none, draft, model, TODAY);
  const rows = new Map<string, Record<string, unknown>>();
  for (const op of put.ops as (TuOp & { row?: Record<string, unknown> })[]) {
    if (op.kind === 'task.put' && op.row) rows.set(String(op.row.title), { do_unit: op.row.do_unit, do_date: op.row.do_date, do_time: op.row.do_time, due_date: op.row.due_date, sub: op.row.parent_id !== null });
    if (op.kind === 'repeat.put' && op.row) rows.set(String(op.row.title), { rule: op.row.rule, start: op.row.start_date, ends: op.row.ends, time: op.row.time });
  }
  return { rows: Object.fromEntries([...rows].sort(([a], [b]) => a.localeCompare(b))), placed: put.placed, tasks: put.tasks, repeats: put.repeats, milestones: put.milestones };
}
/** The sheet as it opens, then the first 이정표 set to `date` (the sheet's own path: every change is read again from the draft). */
function sheet(draft: FlowDraftV14, date: string | null) {
  let model = newFolderModel(draft, [], TODAY);
  if (date) model = rereadFlowPreview(previewFlowOf(draft), updateMilestoneDate(model, model.milestones[0].key, date), TODAY).model;
  return model;
}
const shown = (model: ImportPreviewModel) => ({
  milestones: model.milestones.map(m => [m.label, m.date, m.dependentCount]),
  sections: model.sections.map(s => [s.label, s.lineCount]),
  lines: model.lines.map(l => [l.title, l.date, l.dueDate, model.sections.find(s => s.key === l.sectionKey)?.label ?? null,
    model.milestones.find(m => m.key === l.anchorKey)?.label ?? null]),
});

test('FIX 2: the copied plan text, pasted, is the same Flow: counts, 이정표, 묶음 and dates match the draft it was copied from', () => {
  const draft = sendDraft();
  assert.ok(draft.anchors?.length && draft.sections?.length && draft.steps.some(s => s.when.unit === 'fixed') && draft.steps.some(s => s.repeat));
  const text = planTextOf(draft);
  const back = pastedV14Draft(text);
  assert.ok(back, 'v1.4 plan text is read by the v1.4 reader');
  assert.equal(back.title, draft.title);
  assert.equal(back.steps.length, draft.steps.length);
  assert.deepEqual(back.steps.map(s => [s.title, s.time]), draft.steps.map(s => [s.title, s.time]), 'a time read off the line is not left in the title');
  assert.deepEqual(back.steps.map(s => [s.description, s.subchecks.map(c => c.title)]), draft.steps.map(s => [s.description, s.subchecks.map(c => c.title)]),
    '하위 할 일 come back as 하위 할 일, not as words');
  assert.equal(validDraftV14(back), true);
  assert.deepEqual(back.anchors?.map(a => a.label), draft.anchors.map(a => a.label));
  assert.deepEqual(back.sections?.map(s => s.label), draft.sections.map(s => s.label));
  for (const date of [null, '2026-12-20', '2027-02-14']) {
    assert.deepEqual(shown(sheet(back, date)), shown(sheet(draft, date)), `sheet, 이정표 ${date}`);
    assert.deepEqual(saved(back, sheet(back, date)), saved(draft, sheet(draft, date)), `saved, 이정표 ${date}`);
  }
  // with a name typed above it (계획 이름 first), the paste reads the same, under that name
  const named = pastedV14Draft('새 이사 계획\n' + text);
  assert.ok(named);
  assert.equal(named.title, '새 이사 계획');
  assert.deepEqual(saved(named, sheet(named, '2026-12-20')), saved(draft, sheet(draft, '2026-12-20')));
});

test('FIX 2: text in the older plan grammar keeps its path (not read as v1.4)', () => {
  for (const text of [
    ['해외 출장 준비', '기준 날: 출발 날', '2주 전 · 비자와 예약 챙기기', '  전날 짐 싸기'].join('\n'),
    ['운동 계획', '● 1주차', '  걷기 30분', '  스트레칭', '● 2주차', '  달리기'].join('\n'),
    ['장보기', '- 우유', '- 계란'].join('\n'),
    '',
  ]) assert.equal(pastedV14Draft(text), null, text);
});

// ───────── FIX 3: a picked year is the year saved ─────────
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
const yearDraft: FlowDraftV14 = {
  title: '연말', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  anchors: [{ key: 'm1', label: '이삿날' }],
  steps: [step('step-1', '송년회', { when: { unit: 'fixed', offset: 0, date: '12-19' } }), step('step-2', '짐 싸기', { when: { unit: 'day', offset: -3 }, anchorKey: 'm1' })],
};
const doDate = (draft: FlowDraftV14, model: ImportPreviewModel, title: string) =>
  (newFolderOps(none, draft, model, TODAY).ops.find(o => o.kind === 'task.put' && (o as { row: { title: string } }).row.title === title) as { row: { do_date: string } }).row.do_date;

test('FIX 3: 2027 picked on 12/19 in the sheet is saved as 2027-12-19, and stays picked when the 이정표 moves', () => {
  const change = (model: ImportPreviewModel) => rereadFlowPreview(previewFlowOf(yearDraft), model, TODAY).model; // the sheet's onChange
  let model = newFolderModel(yearDraft, [], TODAY);
  assert.equal(model.fixedDates[0].date, '2026-12-19');
  assert.equal(doDate(yearDraft, model, '송년회'), '2026-12-19', 'not picked: rule 라, as shown');
  model = change(applyFixedYearChange(model, 'step-1', 2027));
  assert.equal(model.fixedDates[0].date, '2027-12-19');
  assert.equal(model.lines.find(l => l.id === 'step-1')!.date, '2027-12-19');
  assert.equal(doDate(yearDraft, model, '송년회'), '2027-12-19');
  model = change(updateMilestoneDate(model, 'm1', '2026-12-24'));
  assert.equal(model.fixedDates[0].date, '2027-12-19');
  assert.equal(doDate(yearDraft, model, '송년회'), '2027-12-19');
  assert.equal(doDate(yearDraft, model, '짐 싸기'), '2026-12-21');
  // taken out, the picked year goes nowhere
  const out = change({ ...model, lines: model.lines.map(l => (l.id === 'step-1' ? { ...l, removed: true } : l)) });
  assert.equal(newFolderOps(none, yearDraft, out, TODAY).ops.some(o => o.kind === 'task.put' && (o as { row: { title: string } }).row.title === '송년회'), false);
});

test('FIX 1: the new-folder sheet says why a folder too big for one command was not made', () => {
  assert.match(PUT_ERROR_TEXT['too-big'], /너무 많아 한 번에 만들 수 없어요/);
});

// ───────── FIX 4: the older editor never edits a v1.4 draft ─────────
const plain: FlowDraft = { title: '이사 준비', summary: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'last', authorLabel: '',
  steps: [{ id: 'step-m7', title: '견적 받기', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: -7 }, time: null, dueOffset: null, subchecks: [], repeat: null }] };
const owned = (draft: FlowDraft | FlowDraftV14 | null, published: FlowDraft | FlowDraftV14 | null = null): OwnedFlow => ({
  id: 'flow-00000000-0000-4000-8000-000000000001', folderId: 'folder-1', seq: 3, archived: false,
  published: published ? { ...published, versionId: 'fver-00000000-0000-4000-8000-000000000002', number: 1, publishedAt: '2026-12-01T00:00:00Z' } : null,
  draft: draft ? { ...draft, versionId: 'fver-00000000-0000-4000-8000-000000000001', number: published ? 2 : 1 } : null,
} as unknown as OwnedFlow);
type P = Parameters<typeof Owned>[0];
const render = (screen: P['screen'], flow: OwnedFlow) => {
  const props = { base: '/alpha/f', screen, owner: 'o', call: async () => ({ ok: false, reason: 'x' }), store: {} as P['store'],
    state: { flows: [flow], imports: [] } as unknown as P['state'], today: TODAY, show: () => {}, send: async () => null, close: () => {}, busy: false, say: () => {},
    publishing: false, flow } as unknown as P;
  return renderToStaticMarkup(screen.kind === 'owned' ? React.createElement(Owned, props) : React.createElement(FlowManager, props));
};

test('FIX 4: a v1.4 draft opens read-only in the older Flow manager (no 초안 고치기, no editor, no save); a plain draft is unchanged', () => {
  const v14 = sendDraft();
  const html = render({ kind: 'owned', id: owned(v14).id }, owned(v14));
  assert.ok(html.includes(V14_DRAFT_TEXT));
  assert.ok(!html.includes('초안 고치기'));
  assert.match(html, />초안 버리기</, 'it can still be thrown away');
  const edit = render({ kind: 'edit', id: owned(v14).id, folderId: 'folder-1', draft: v14 as unknown as FlowDraft }, owned(v14));
  assert.ok(edit.includes(V14_DRAFT_TEXT));
  assert.ok(!edit.includes('초안 저장') && !edit.includes('단계 추가'));
  // a published v1.4 Flow with no draft: no '새 판으로 다시 내기' in the older editor
  const pub = render({ kind: 'owned', id: owned(null, v14).id }, owned(null, v14));
  assert.ok(pub.includes(V14_DRAFT_TEXT));
  assert.ok(!pub.includes('새 판으로 다시 내기'));
  // a plain draft keeps both
  assert.match(render({ kind: 'owned', id: owned(plain).id }, owned(plain)), />초안 고치기</);
  assert.match(render({ kind: 'owned', id: owned(null, plain).id }, owned(null, plain)), />새 판으로 다시 내기</);
  assert.ok(render({ kind: 'edit', id: owned(plain).id, folderId: 'folder-1', draft: plain }, owned(plain)).includes('초안 저장'));
});
