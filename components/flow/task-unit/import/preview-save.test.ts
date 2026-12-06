// Codex int-v14 r1 FIX 4 (12/3): the import preview shows the dates the import saves. Synthetic Flow only.
// One calculation path: a Flow without v1.4 keys is placed by the projection itself (the save path, resolveFlowSelection);
// a milestone date change reads the model again from the choice sent (rereadFlowPreview), and past lines go as done on their
// own day ('지난 일로 접어 둬요'), so the saved rows are the preview's rows.
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveFlowSelection } from '../../../../lib/flow/task-unit/flow/projection';
import type { FlowDraft, FlowPublic, FlowStep, TakeChoice } from '../../../../lib/flow/task-unit/flow/types';
import { activeLinesOf, buildTakeChoiceV14, fromFlowPublic, rereadFlowPreview, toggleLineRemoved, updateMilestoneDate, type ImportPreviewModel } from './preview-model';

const TODAY = '2026-12-03';
const step = (id: string, when: FlowStep['when'], dueOffset: FlowStep['dueOffset'] = null): FlowStep =>
  ({ id, title: id, description: '', completion: '', sourceUrl: '', caution: '', when, time: null, dueOffset, subchecks: [], repeat: null });
const flow = {
  title: 'QA Flow', summary: '', authorLabel: 'QA', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  steps: [step('past', { unit: 'day', offset: -2 }), step('current', { unit: 'day', offset: 0 }),
    step('legacy-undated-with-due', { unit: 'none', offset: 0 }, 10), step('week', { unit: 'week', offset: 1 }),
    step('last-month', { unit: 'month', offset: -1 }), step('due-before-day', { unit: 'day', offset: 5 }, 2)],
} as unknown as FlowPublic;

/** What the import saves for this choice, line by line, beside what the preview shows. */
function compare(model: ImportPreviewModel, choice: TakeChoice) {
  const saved = new Map(resolveFlowSelection(flow as unknown as FlowDraft, choice, TODAY).steps.map(s => [s.step.id, s]));
  return activeLinesOf(model).map(l => {
    const s = saved.get(l.id)!;
    return { id: l.id, shown: [l.date, l.dueDate, l.pastChoice?.action === 'done'], saved: [s.date, s.dueDate, s.done] };
  });
}

test('FIX 4: a Flow without v1.4 keys previews exactly what the import saves (past defaults to today/open; explicit done stays done)', () => {
  const choice: TakeChoice = { anchor: TODAY, selected: flow.steps.map(s => s.id), past: {} };
  const model = fromFlowPublic(flow, choice, TODAY);
  const byId = Object.fromEntries(model.lines.map(l => [l.id, l]));
  assert.deepEqual([byId.past.date, byId.past.wasPast], [TODAY, true]);
  assert.deepEqual([byId['legacy-undated-with-due'].date, byId['legacy-undated-with-due'].dueDate], [null, '2026-12-13'], 'as saved: no date, 마감 12/13');
  assert.deepEqual([byId['due-before-day'].date, byId['due-before-day'].dueDate], ['2026-12-08', '2026-12-05'], 'the 마감 is kept, as saved');
  assert.equal(model.milestones[0].pastCount, 2, '12/1 and last month');
  const sent = buildTakeChoiceV14(model, choice);
  assert.deepEqual(sent.past, {}, 'default past steps stay open on today (no auto-done)');
  for (const row of compare(model, sent)) assert.deepEqual(row.shown, row.saved, row.id);

  // Explicit 'done' pick is preserved and previews/saves on its own past day as done
  const explicitChoice: TakeChoice = { anchor: TODAY, selected: flow.steps.map(s => s.id), past: { past: { action: 'done' } } };
  const explicitModel = fromFlowPublic(flow, explicitChoice, TODAY);
  assert.equal(explicitModel.lines.find(l => l.id === 'past')!.date, '2026-12-01');
  assert.equal(explicitModel.lines.find(l => l.id === 'last-month')!.date, TODAY);
  const explicitSent = buildTakeChoiceV14(explicitModel, explicitChoice);
  assert.deepEqual(explicitSent.past, { past: { action: 'done' } });
  for (const row of compare(explicitModel, explicitSent)) assert.deepEqual(row.shown, row.saved, row.id);
});

test('FIX 4: changing the start date recounts every line and the past note; the sent choice saves what is shown', () => {
  const choice: TakeChoice = { anchor: '2026-12-10', selected: flow.steps.map(s => s.id), past: {} };
  const first = rereadFlowPreview(flow, fromFlowPublic(flow, choice, TODAY), TODAY, {}, choice);
  assert.equal(first.model.milestones[0].pastCount, 1, 'only last month is over from 12/10');
  assert.deepEqual(first.choice.past, {});
  // The sheet's 기준일 ▾ → 12/3 (updateMilestoneDate changes only the milestone; the bridge reads the rest again).
  const edited = updateMilestoneDate(first.model, first.model.milestones[0].key, TODAY);
  const after = rereadFlowPreview(flow, edited, TODAY, {}, choice);
  assert.equal(after.choice.anchor, TODAY);
  assert.equal(after.model.milestones[0].pastCount, 2, 'the past note is counted again: 12/1 is over now');
  assert.equal(after.model.lines.find(l => l.id === 'past')!.date, TODAY);
  assert.deepEqual(after.choice.past, {});
  for (const row of compare(after.model, after.choice)) assert.deepEqual(row.shown, row.saved, row.id);
  // 나중에 정하기: no date anywhere, nothing past, and that is what is saved.
  const later = rereadFlowPreview(flow, updateMilestoneDate(after.model, after.model.milestones[0].key, null), TODAY, {}, choice);
  assert.equal(later.choice.anchor, null);
  assert.ok(later.model.lines.every(l => l.date === null && l.dueDate === null && !l.wasPast));
  assert.deepEqual(later.choice.past, {});
  for (const row of compare(later.model, later.choice)) assert.deepEqual(row.shown, row.saved, row.id);
});

test('공개 시트는 시작만 지난 줄의 직접 선택을 유지하고, 미래로 옮기면 그 선택을 해제한다', () => {
  const draft = { ...flow, steps: [step('chosen', { unit: 'day', offset: -2 }, 7), step('untouched', { unit: 'day', offset: -2 }, 7)] };
  const choice: TakeChoice = { anchor: TODAY, selected: ['chosen', 'untouched'], past: { chosen: { action: 'done' } } };
  const first = rereadFlowPreview(draft, fromFlowPublic(draft, choice, TODAY), TODAY, {}, choice);
  assert.deepEqual(first.choice.past, { chosen: { action: 'done' } });
  assert.equal(first.model.lines[0].date, '2026-12-01');
  assert.equal(first.model.lines[1].pastChoice, undefined);
  const later = updateMilestoneDate(first.model, first.model.milestones[0].key, '2026-12-15');
  const moved = rereadFlowPreview(draft, later, TODAY, {}, first.choice);
  assert.deepEqual(moved.choice.past, {});
  assert.equal(moved.model.lines[0].date, '2026-12-13');
});

test('FIX 4: what the choice does not carry survives the re-read (a line taken out, the folder name)', () => {
  const choice: TakeChoice = { anchor: TODAY, selected: flow.steps.map(s => s.id), past: {} };
  let model = fromFlowPublic(flow, choice, TODAY, { folderName: '이사' });
  model = toggleLineRemoved(model, 'current');
  model = { ...model, folder: { ...model.folder, name: '이사 준비' } };
  const read = rereadFlowPreview(flow, updateMilestoneDate(model, model.milestones[0].key, '2026-12-04'), TODAY, {}, choice);
  assert.equal(read.model.lines.find(l => l.id === 'current')!.removed, true);
  assert.equal(read.model.folder.name, '이사 준비');
  assert.ok(!read.choice.selected.includes('current'));
  assert.equal(read.model.lines.find(l => l.id === 'past')!.date, TODAY);
  assert.equal(read.model.lines.find(l => l.id === 'past')!.wasPast, true);
});

test('next14c #3: past choices (original, today, done, omit) keep wire shape, align preview counts with saved steps, and survive milestone edits', async () => {
  const { validTakeChoiceV14 } = await import('../../../../lib/flow/task-unit/server/flow-wire');
  const { takeV14 } = await import('../../../../lib/flow/task-unit/flow/take-v14');
  const choice: TakeChoice = { anchor: TODAY, selected: flow.steps.map(s => s.id), past: {} };
  const initial = fromFlowPublic(flow, choice, TODAY);
  const pastLine = initial.lines.find(l => l.id === 'past')!;
  assert.equal(pastLine.originalDate, '2026-12-01');

  // 1) '원래 날짜로' on a fully past step uses existing { action: 'date', day: origDate } wire shape
  const keepOrigModel = {
    ...initial,
    lines: initial.lines.map(l => (l.id === 'past' ? { ...l, date: l.originalDate!, pastChoice: { action: 'date' as const, day: l.originalDate! } } : l)),
  };
  const keepOrig = rereadFlowPreview(flow, keepOrigModel, TODAY, {}, choice);
  assert.equal(validTakeChoiceV14(keepOrig.choice), true, 'wire shape unchanged');
  assert.deepEqual(keepOrig.choice.past.past, { action: 'date', day: '2026-12-01' });
  assert.equal(keepOrig.model.lines.find(l => l.id === 'past')!.date, '2026-12-01');
  const resolvedOrig = resolveFlowSelection(flow as unknown as FlowDraft, keepOrig.choice, TODAY);
  const savedOrig = resolvedOrig.steps.find(s => s.step.id === 'past')!;
  assert.deepEqual([savedOrig.date, savedOrig.done], ['2026-12-01', false]);
  const v14Orig = takeV14(flow as unknown as import('../../../../lib/flow/task-unit/flow/types').FlowDraftV14, keepOrig.choice, TODAY);
  const v14Row = v14Orig.rows.find(r => r.kind === 'task' && r.stepId === 'past') as import('../../../../lib/flow/task-unit/flow/take-v14').TakeV14Task;
  assert.deepEqual([v14Row.do_date, v14Row.done], ['2026-12-01', false]);

  // Moving milestone by +1 day while '원래 날짜로' is chosen updates the original date cleanly (12/1 -> 12/2)
  const shifted = rereadFlowPreview(flow, updateMilestoneDate(keepOrig.model, keepOrig.model.milestones[0].key, '2026-12-04'), TODAY, {}, choice);
  assert.deepEqual(shifted.choice.past.past, { action: 'date', day: '2026-12-02' });
  assert.equal(shifted.model.lines.find(l => l.id === 'past')!.date, '2026-12-02');

  // 2) '빼고 넣기' decrements activeLineCount and matches resolved/imported step count
  const omitModel = {
    ...initial,
    lines: initial.lines.map(l => (l.id === 'past' ? { ...l, pastChoice: { action: 'omit' as const } } : l)),
  };
  const omitted = rereadFlowPreview(flow, omitModel, TODAY, {}, choice);
  assert.equal(validTakeChoiceV14(omitted.choice), true);
  assert.deepEqual(omitted.choice.past.past, { action: 'omit' });
  assert.equal(omitted.model.limit.activeLineCount, flow.steps.length - 1);
  assert.equal(resolveFlowSelection(flow as unknown as FlowDraft, omitted.choice, TODAY).steps.length, omitted.model.limit.activeLineCount);
  assert.equal(takeV14(flow as unknown as import('../../../../lib/flow/task-unit/flow/types').FlowDraftV14, omitted.choice, TODAY).steps, omitted.model.limit.activeLineCount);
});
