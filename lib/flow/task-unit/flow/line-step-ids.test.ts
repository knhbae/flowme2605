// 첫 판 2 고침 (Fable P1-1, 12/12): a step's id is its own line's, not its place. With the switch on, a folder or task send
// gives each step 'step-' + a number made from the folder (task) id and the line's key, so "the same ids in the same order"
// (the database's rule for link.update) means the same steps: Fable's scenarios (one out and one in, one swapped for
// another, a reorder) now count as changed. Old place numbers can only be edited on the linked version itself.
// Switch off: step-1, step-2, … as before. Synthetic rows only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { validDraftV14 } from '../server/flow-wire';
import { folderLinkIds, folderToFlowV14, type FlowSendTask } from './folder-to-flow';
import {
  LINK_SAME_ADDRESS, LINK_UPDATE_COPY, lineStepId, lineStepIds, linkPending, linkStepsChanged, placeNumbered, sameStepIds,
} from './link-update';
import { taskToFlowV14, type TaskSendTask } from './task-to-flow';

const F = 'folder-line-ids-1a1a';
type Row = FlowSendTask & TaskSendTask & Record<string, unknown>;
let order = 0;
function task(id: string, title: string, extra: Partial<Row> = {}): Row {
  order += 1;
  return {
    id, folder_id: F, parent_id: null, title, memo: null, sort_key: `k${String(order).padStart(4, '0')}`,
    do_unit: 'none', do_date: null, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null,
    status: 'open', percent: 0, done_on: null, postpone_count: 0, notify_off: false, ext: {}, origin: null, owner_id: 'owner-secret-u1', seq: 1,
    ...extra,
  } as Row;
}
const prep = task('task-prep-0001', '준비'), run = task('task-run-0002', '달리기'), stretch = task('task-stretch-0003', '스트레칭');
const tidy = task('task-tidy-0004', '정리'), swim = task('task-swim-0005', '수영');
const send = (tasks: Row[], lineIds?: { was: readonly { id: string; title: string }[] | null }) =>
  folderToFlowV14({ folder: { id: F, title: '운동' }, tasks }, lineIds ? { lineIds } : {});

test('off: the switch is off and a send without lineIds numbers by place, as before', () => {
  assert.equal(LINK_SAME_ADDRESS, false);
  assert.deepEqual(send([prep, run, stretch]).draft.steps.map(s => s.id), ['step-1', 'step-2', 'step-3']);
  const sheet = fs.readFileSync(path.join(__dirname, '../../../../components/flow/task-unit/flows/FlowSendSheet.tsx'), 'utf8');
  assert.match(sheet, /const editable = useFirstCut\(\)\.creator/);
  assert.match(sheet, /folderToFlowV14\(input, editable \? \{ \.\.\.options, lineIds: folderLinkIds\(published\) \} : options\)/);
  const live = send([prep, run, stretch], { was: null }).draft;
  assert.deepEqual(folderLinkIds(live), { was: live.steps, pasted: undefined });
  assert.match(sheet, /taskToFlowV14\(\{ task, tasks, imports \}, editable \? \{ \.\.\.options, lineIds: \{ was: liveSteps \} \} : options\)/);
});

test('on: each step carries its own line id (never a place number, never the row id), the same on every build', () => {
  const sent = send([prep, run, stretch], { was: null });
  const ids = sent.draft.steps.map(s => s.id);
  assert.deepEqual(ids, [lineStepId(F, prep.id), lineStepId(F, run.id), lineStepId(F, stretch.id)]);
  assert.ok(ids.every(id => /^step-\d{7,16}$/.test(id) && Number(id.slice(5)) >= 1_000_000));
  assert.ok(!placeNumbered(sent.draft.steps));
  assert.ok(validDraftV14(sent.draft));
  const json = JSON.stringify(sent.draft);
  for (const secret of ['task-prep-0001', 'task-run-0002', F, 'owner-secret-u1']) assert.ok(!json.includes(secret), secret);
  assert.deepEqual(send([prep, run, stretch], { was: null }).draft.steps.map(s => s.id), ids, 'the same on another build');
  assert.deepEqual(sent.rows.filter(r => r.on).map(r => r.stepId), ids, 'the rows carry the same ids');
  assert.notEqual(lineStepId('folder-other-2b2b', prep.id), ids[0], 'another folder, another id');
});

test("Fable's scenarios now count as changed; a title or a day change does not", () => {
  const was = send([prep, run, stretch], { was: null }).draft;
  // Before (place numbers): one out and one in kept the count, so the steps looked the same — the bug.
  assert.equal(linkStepsChanged(send([prep, run, stretch]).draft.steps, send([prep, stretch, tidy]).draft.steps), false);
  // Now:
  const outIn = send([prep, stretch, tidy], { was: was.steps }).draft;
  assert.equal(sameStepIds(was.steps, outIn.steps), false, 'scenario 1: 달리기 out, 정리 in');
  assert.equal(linkPending(was, outIn)?.stepsChanged, true);
  const swapped = send([prep, swim, stretch], { was: was.steps }).draft;
  assert.equal(sameStepIds(was.steps, swapped.steps), false, 'scenario 2: another step in the same place');
  const reordered = send([prep, { ...stretch, sort_key: 'k0000a' }, run], { was: was.steps }).draft;
  assert.equal(sameStepIds(was.steps, reordered.steps), false, 'a reorder');
  const renamed = send([prep, { ...run, title: '달리기 30분' }, { ...stretch, memo: '천천히' }], { was: was.steps }).draft;
  assert.equal(sameStepIds(was.steps, renamed.steps), true, 'the same lines, words changed');
  assert.deepEqual(linkPending(was, renamed), { changed: 1, stepsChanged: false, unsupportedChange: false,
    details: [{ label: '2단계 이름', before: '달리기', after: '달리기 30분' }] });
});

test('a folder date edit keeps line IDs, but a date that reorders the published steps still blocks sending', () => {
  const first = { ...prep, do_unit: 'day' as const, do_date: '2027-01-02' };
  const second = { ...run, do_unit: 'day' as const, do_date: '2027-01-04' };
  const was = send([first, second], { was: null }).draft;
  const change = (do_date: string) => send([first, { ...second, do_date }], { was: was.steps }).draft;
  const earlier = change('2027-01-03');
  assert.equal(sameStepIds(was.steps, earlier.steps), true);
  assert.deepEqual(linkPending(was, earlier), { changed: 1, stepsChanged: false, unsupportedChange: false,
    details: [{ label: '2단계 날짜', before: '기준 날 2일 후', after: '기준 날 1일 후' }] });
  assert.equal(linkPending(was, change('2027-01-01'))?.stepsChanged, true);
});

test('old place numbers are never reassigned to live folder rows, even replacements with exactly the same name', () => {
  const old = send([prep, run, stretch]).draft;
  assert.ok(placeNumbered(old.steps));
  const untouched = send([prep, run, stretch], { was: old.steps }).draft;
  assert.equal(placeNumbered(untouched.steps), false);
  assert.equal(linkPending(old, untouched), null, 'merely opening an unchanged folder does not prompt to publish');
  const same = send([prep, run, { ...stretch, own_values: { supplies: '매트' } }], { was: old.steps }).draft;
  assert.equal(linkPending(old, same)?.old, true);
  const replacement = send([prep, {...swim, title:run.title,sort_key:run.sort_key}, stretch], {was:old.steps}).draft;
  assert.notEqual(replacement.steps[1].id,untouched.steps[1].id);
  assert.notEqual(replacement.steps[1].id,old.steps[1].id);
  const titled = send([prep, { ...run, title: '달리기 30분' }, stretch], { was: old.steps }).draft;
  assert.equal(placeNumbered(titled.steps), false);
  assert.deepEqual(linkPending(old, titled), { changed: 1, stepsChanged: true, unsupportedChange: false, old: true,
    details: [{ label: '2단계 이름', before: '달리기', after: '달리기 30분' }] });
  assert.match(LINK_UPDATE_COPY.stepsChangedOld, /전에 만든 링크/);
  // Once a link carries line ids, a later change of words keeps them.
  assert.deepEqual(lineStepIds(F, [{ key: prep.id, title: '다른 제목' }], [{ id: lineStepId(F, prep.id), title: '준비' }]), [lineStepId(F, prep.id)]);
  // The same key twice (never in a real folder) still gets two ids.
  const twice = lineStepIds(F, [{ key: 'k', title: 'a' }, { key: 'k', title: 'b' }], null);
  assert.notEqual(twice[0], twice[1]);
});

test('a task send: each 하위 할 일 its own id under the task; subchecks follow the step number', () => {
  const top = task('task-move-0100', '이사 준비', { do_unit: 'week', do_date: '2026-11-30' });
  const kids = [task('sub-a-0101', '짐 보기', { parent_id: top.id }), task('sub-b-0102', '견적 받기', { parent_id: top.id })];
  const leaf = task('sub-b-leaf-0103', '두 곳 비교', { parent_id: 'sub-b-0102' });
  const r = taskToFlowV14({ task: top, tasks: [top, ...kids, leaf] }, { lineIds: { was: null } });
  assert.deepEqual(r.draft.steps.map(s => s.id), [lineStepId(top.id, kids[0].id), lineStepId(top.id, kids[1].id)]);
  assert.equal(r.draft.steps[1].subchecks[0].id, 'check-' + r.draft.steps[1].id.slice(5) + '-1');
  assert.ok(validDraftV14(r.draft));
  assert.deepEqual(taskToFlowV14({ task: top, tasks: [top, ...kids, leaf] }).draft.steps.map(s => s.id), ['step-1', 'step-2'], 'off: as before');
});
