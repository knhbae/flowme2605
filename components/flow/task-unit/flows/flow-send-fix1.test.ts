// Codex next1 r1 FIX 2-4 and r2 B.2/B.4 (12/4), the screen side: pasted plan text reads back as it was copied (memo lines
// stay memo lines), a picked year is saved, the older editors never edit a v1.4 Flow. Synthetic rows only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { folderToFlowV14, planTextCheck, planTextOf, type FolderToFlowInput, type FolderToFlowOptions } from '../../../../lib/flow/task-unit/flow/folder-to-flow';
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
function sendDraft(options: FolderToFlowOptions = {}, packMemo = '큰 짐부터', child = '책 정리'): FlowDraftV14 {
  const input = {
    folder: { id: MOVE, title: '이사 준비', ext: { sections: [{ key: 'sec-before', label: '이사 전' }, { key: 'sec-after', label: '이사 후' }] } },
    tasks: [
      task('task-move', '이삿날', day('2026-12-20', { own_values: { milestone: true, section: 'sec-before' } })),
      task('task-pack', '짐 싸기', day('2026-12-06', { memo: packMemo, own_values: { base: base('task-move', 0, -14), section: 'sec-before' } })),
      task('task-books', child, { parent_id: 'task-pack', folder_id: null }),
      task('task-addr', '전입신고', day('2026-12-21', { due_date: '2027-01-03',
        own_values: { base: base('task-move', 0, 1), due_base: base('task-move', 0, 14), section: 'sec-after' } })),
      task('task-fee', '관리비 정산', day('2027-01-20', { own_values: { base: base('task-move', 1, 0), section: 'sec-after' } })),
      task('task-party', '송별회', day('2026-12-19')),
      task('task-net', '인터넷 이전 신청', day('2026-12-06')),
    ],
    repeats: [{ id: 'rep-plant', folder_id: MOVE, title: '화분 물 주기', memo: null, time: '07:30', checklist: [], rule: { freq: 'weekly', weekdays: [2, 4] },
      start_date: '2026-12-08', ends: { kind: 'until', date: '2026-12-19' }, stopped_on: null, deleted_at: null }],
  } as unknown as FolderToFlowInput;
  return folderToFlowV14(input, options).draft;
}

/** What a take saves, keyed by title: the rows' dates, times, memo, done, and each repeat's rule and span. */
function saved(draft: FlowDraftV14, model: ImportPreviewModel) {
  const put = newFolderOps(none, draft, model, TODAY);
  const rows = new Map<string, Record<string, unknown>>();
  for (const op of put.ops as (TuOp & { row?: Record<string, unknown> })[]) {
    if (op.kind === 'task.put' && op.row) rows.set(String(op.row.title), { do_unit: op.row.do_unit, do_date: op.row.do_date, do_time: op.row.do_time, due_date: op.row.due_date,
      memo: op.row.memo, sub: op.row.parent_id !== null });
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

// ───────── Codex next1 r2 B.2: a memo line that starts like a 하위 할 일 stays a memo line ─────────
test('r2 B.2: memo "- 종이 상자 크기 확인" and 하위 할 일 "책 담기" copy and paste back as 1 하위 할 일 and the memo as it was; memo off unchanged', () => {
  const memo = ['- 종이 상자 크기 확인', '메모: 관리실에 미리 알리기', '큰 짐부터'].join('\n');
  const draft = sendDraft({ memo: true }, memo, '책 담기');
  const pack = draft.steps.find(s => s.title === '짐 싸기')!;
  assert.equal(pack.description, memo, 'fixture: the memo goes with the step');
  assert.deepEqual(pack.subchecks.map(c => c.title), ['책 담기']);
  const text = planTextOf(draft);
  assert.ok(text.includes('\n> 메모: - 종이 상자 크기 확인\n'), text);
  assert.ok(text.includes('\n> 메모: 메모: 관리실에 미리 알리기\n'), text);
  assert.ok(text.includes('\n> 큰 짐부터\n') && text.includes('\n> - 책 담기'), text);
  assert.deepEqual(planTextCheck(draft, text), { same: true, differs: [] });
  const back = pastedV14Draft(text)!;
  const packBack = back.steps.find(s => s.title === '짐 싸기')!;
  assert.deepEqual(packBack.subchecks.map(c => c.title), ['책 담기'], '1 하위 할 일 stays 1');
  assert.equal(packBack.description, memo, 'the memo comes back as it was');
  assert.equal(validDraftV14(back), true);
  assert.deepEqual(saved(back, sheet(back, '2026-12-20')), saved(draft, sheet(draft, '2026-12-20')));
  // memo off: no memo goes, no line is marked, and the round trip is as before
  const off = sendDraft({}, memo, '책 담기');
  const offText = planTextOf(off);
  assert.ok(!offText.includes('메모') && !offText.includes('종이 상자'), offText);
  assert.ok(offText.includes('\n> - 책 담기'));
  const offBack = pastedV14Draft(offText)!;
  assert.deepEqual(offBack.steps.map(s => [s.title, s.description, s.subchecks.map(c => c.title)]),
    off.steps.map(s => [s.title, s.description, s.subchecks.map(c => c.title)]));
});

// ───────── Codex next1 r2 B.4: the folder's older Flow sheet only shows a v1.4 Flow ─────────
const { FolderJourneyFlowSheet } = req('../folders/FolderJourneyParts') as typeof import('../folders/FolderJourneyParts');
const sheetFolder = { id: MOVE, parent_id: null, title: '이사 준비', sort_key: 'a', groups: {}, ext: {}, delete_batch: null, color: null, icon: null, end_date: null,
  pinned: false, closed_on: null, source: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null };
const sheetStore = { deviceId: 'device-1', readOnly: false, getFolders: () => [sheetFolder], getTasks: () => [], getTask: () => undefined, getRecordNotes: () => [],
  getDayRecords: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [], subscribe: () => () => {} };
const sheetFlows = { base: '/alpha/f', state: null, imports: [], setFoldersVisible: () => {}, openLibrary: () => {}, startDraft: () => {}, openRun: () => {},
  limit: () => null, move: () => false, putPlan: async () => null, saveDraft: async () => null };
const folderSheet = (flow: OwnedFlow) => renderToStaticMarkup(React.createElement(FolderJourneyFlowSheet, {
  folder: sheetFolder, owned: flow, store: sheetStore, flows: sheetFlows, tasks: [], repeats: [], occurrences: [], today: TODAY, openFolder: () => {}, close: () => {},
} as unknown as Parameters<typeof FolderJourneyFlowSheet>[0]));

test('r2 B.4: the folder\'s Flow sheet shows a v1.4 Flow read-only: no step editor to open, no refill, no add, no save; a plain draft keeps them', () => {
  const v14 = sendDraft();
  for (const [why, flow] of [['v1.4 draft', owned(v14)], ['published v1.4, no draft', owned(null, v14)]] as const) {
    const html = folderSheet(flow);
    assert.ok(html.includes(V14_DRAFT_TEXT), why);
    for (const step of v14.steps.slice(0, 5)) assert.ok(html.includes(step.title), `${why}: ${step.title} is shown`); // 5 open, the rest behind 더 보기
    assert.ok(!html.includes('aria-expanded'), `${why}: no step opens an editor`);
    assert.ok(!html.includes('<input') && !html.includes('<select'), `${why}: no field`);
    assert.ok(!html.includes('data-journey-flow-refill') && !html.includes('폴더 할 일로 다시 채우기'), `${why}: no refill`);
    assert.ok(!html.includes('단계 추가'), `${why}: no add`);
    assert.ok(!html.includes('data-journey-flow-save') && !html.includes('>저장<'), `${why}: no save button`);
    assert.ok(!html.includes('data-journey-flow-reuse'), `${why}: no older 새 폴더 만들기 (it would drop the 이정표)`);
    assert.ok(!html.includes('저장하면 이 Flow 하나가 바뀌어요'), why);
  }
  const html = folderSheet(owned(plain));
  assert.ok(!html.includes(V14_DRAFT_TEXT));
  assert.ok(html.includes('aria-expanded') && html.includes('data-journey-flow-refill') && html.includes('단계 추가') && html.includes('data-journey-flow-save'));
});

test('r2 B.4: what the Flow tab\'s 내 폴더에서 만들기 sheet would save over a v1.4 Flow (a renamed step) is refused and storage keeps the Flow', () => {
  const { TuMemoryBackend } = req('../../../../lib/flow/task-unit/server/memory-backend') as typeof import('../../../../lib/flow/task-unit/server/memory-backend');
  const { memoryFlow } = req('../../../../lib/flow/task-unit/server/flow-handler') as typeof import('../../../../lib/flow/task-unit/server/flow-handler');
  const { FlowError } = req('../../../../lib/flow/task-unit/server/flow-state') as typeof import('../../../../lib/flow/task-unit/server/flow-state');
  const { newFolderId, newOpId } = req('../../../../lib/flow/task-unit/model/ids') as typeof import('../../../../lib/flow/task-unit/model/ids');
  const { authorCommand, savedDraft } = req('./Author') as typeof import('./Author');
  const { pickDraft } = req('./FlowManager') as typeof import('./FlowManager');
  const me = '00000000-0000-4000-8000-000000000b04', CLOCK = Date.parse('2026-12-04T01:00:00Z');
  const backend = new TuMemoryBackend([me], () => CLOCK);
  const folderId = newFolderId();
  backend.handle(me, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, batchId: 'batch-' + crypto.randomUUID(), deviceId: 'device-' + crypto.randomUUID(),
    cursor: 0, commands: [{ cmdId: 'cmd-' + crypto.randomUUID(), ops: [{ kind: 'folder.put', id: folderId, opId: newOpId(), at: CLOCK, row: { title: '이사 준비', sort_key: 'A' } }] }] } } as never);
  const flow = (request: Record<string, unknown>) =>
    memoryFlow(backend, me, request.kind === 'list' ? request : { requestId: crypto.randomUUID(), epoch: 1, ...request }, CLOCK, true) as import('../../../../lib/flow/task-unit/flow/api').FlowState;
  const v14 = sendDraft();
  const created = flow({ kind: 'draft.create', folderId, draft: JSON.parse(JSON.stringify(v14)) });
  const mine = () => flow({ kind: 'list' }).flows.find(f => f.id === created.flowId)!;
  // the sheet's save: its opened draft (pickDraft), one step renamed, sent by authorCommand as the sheet sends it
  const rename = (from: OwnedFlow) => {
    const opened = pickDraft((from.draft ?? from.published)! as unknown as FlowDraft);
    const edited = { ...opened, steps: opened.steps.map((st, i) => (i === 0 ? { ...st, title: '바뀐 이름' } : st)) };
    return authorCommand(folderId, savedDraft(opened, edited), from) as unknown as Record<string, unknown>;
  };
  const refusedHere = (e: unknown) => e instanceof FlowError && ['v14-draft', 'invalid'].includes(e.message);
  assert.throws(() => flow(rename(mine())), refusedHere, 'over a v1.4 draft');
  const kept = mine().draft! as unknown as FlowDraftV14;
  assert.deepEqual([kept.steps.map(st => st.title), kept.anchors, kept.sections], [v14.steps.map(st => st.title), v14.anchors, v14.sections]);
  // published, no draft: a new 판 from the sheet is refused the same way
  flow({ kind: 'flow.publish', flowId: mine().id, base: mine().seq, confirmed: true });
  assert.equal(mine().draft, null);
  // (steps that lean on an 이정표 the older draft no longer has are 'invalid' first; steps that name neither are 'v14-draft')
  assert.throws(() => flow(rename(mine())), refusedHere, 'over a published v1.4 판');
  assert.equal(mine().draft, null);
  assert.deepEqual((mine().published! as unknown as FlowDraftV14).steps.map(st => st.title), v14.steps.map(st => st.title));
});
