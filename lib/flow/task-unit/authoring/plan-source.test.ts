/**
 * plan-source.ts (총괄 11/24 (나)): the folder a plan went into → the plan text that went in, for a later 공개 of that
 * folder through flows/Author.tsx. The titles kept at put time are the step titles folderDraft builds from the folder.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { planPutOps } from '../flow/plan-ops';
import { folderDraft } from '../flow/tasks';
import { newBatchId, newCmdId, newDeviceId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { TuMemoryBackend } from '../server/memory-backend';
import catalog from './catalog-v62.json';
import { defaultPage, isPlanSource, leftNote, planSourceBox, planSourceKey, planTextLength, publishPlanFields, type PlanSource } from './plan-source';
import { NO_CHOICES, applyPutChoices, putPreview } from './put-choices';

const TODAY = '2026-11-24';
const owner = '00000000-0000-4000-8000-000000000001';
const items = catalog as unknown as { id: string; cat: string; check: string; text: string }[];
const item = (id: string) => items.find((x) => x.id === id)!;

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
}
const source = (folderId: string, over: Partial<PlanSource> = {}): PlanSource => ({
  v: 1, folderId, text: '걷기\n기준 날: 시작하는 날\n\n  주 3회 걷기', anchorDate: '2026-11-30', on: [], picks: {}, from: null, cat: null, left: '',
  titles: ['걷기'], at: 1, ...over,
});

test('the box keeps one source per folder, newest last, at most 50; a list it cannot read is never written over', () => {
  const st = memory();
  const box = planSourceBox(st, 'dev-1');
  assert.equal(box.get('f1'), null);
  assert.ok(box.keep(source('f1')));
  assert.ok(box.keep(source('f1', { text: '바뀐 글' })));
  assert.equal(box.get('f1')!.text, '바뀐 글');
  assert.equal(JSON.parse(st.m.get(planSourceKey('dev-1'))!).length, 1);
  for (let i = 0; i < 60; i++) box.keep(source('g' + i));
  const rows = JSON.parse(st.m.get(planSourceKey('dev-1'))!);
  assert.equal(rows.length, 50);
  assert.ok(rows.every(isPlanSource));
  assert.equal(box.get('g59')!.folderId, 'g59');
  assert.ok(box.drop('g59'));
  assert.equal(box.get('g59'), null);
  // Another account on this browser has its own key.
  assert.equal(planSourceBox(st, 'dev-2').get('g58'), null);
  st.setItem(planSourceKey('dev-3'), '{not json');
  const broken = planSourceBox(st, 'dev-3');
  assert.equal(broken.keep(source('x')), false);
  assert.equal(st.m.get(planSourceKey('dev-3')), '{not json');
});

test('default page words: exactly FlowPage\'s keys; the example\'s 남은 확인 (not its review notes); a cover from the title', () => {
  assert.equal(leftNote(item('C-01').check), '남은 확인: 배정 학교별 예비소집 날짜와 건강 관련 요구 서류, 지역·학교별 입학준비금 지원액·접수일 및 돌봄 서류');
  assert.equal(leftNote(item('C-21').check), '', 'a review note alone stays out');
  const school = defaultPage({ text: item('C-01').text, left: leftNote(item('C-01').check) });
  assert.deepEqual(Object.keys(school), ['check', 'warn', 'where', 'left', 'checkedOn', 'cover']);
  assert.equal(school.check, '확인 필요');
  assert.deepEqual(school.cover, { kind: 'bag', label: '책가방과 실내화' });
  assert.deepEqual(['v6-walk3', 'C-21', 'v6-move'].map((id) => defaultPage({ text: item(id).text, left: '' }).cover?.kind), ['walk', 'car', 'box']);
  const plain = defaultPage({ text: '기말고사 준비\n기준 날: 시험 날', left: '' });
  assert.deepEqual(plain, { check: '', warn: '', where: '', left: '', checkedOn: null, cover: null });
  for (const x of items) {
    const p = defaultPage({ text: x.text, left: leftNote(x.check) });
    assert.ok(p.check.length <= 40 && p.left.length <= 1000 && (!p.cover || p.cover.label.length <= 60), x.id);
  }
});

test('put 입학 준비 (12/2부터 1주) → the folder\'s steps, as Author builds them, match the titles kept; the text is the copy that went in', () => {
  const plan = { text: item('C-01').text, anchorDate: '2027-03-02', on: [] as string[], picks: {} };
  const base = putPreview(plan, NO_CHOICES, TODAY);
  const choices = { ...NO_CHOICES, span: { [base.base.phases[0].lineIndex]: 1 } };
  const pv = putPreview(plan, choices, TODAY);
  const applied = applyPutChoices(plan, choices, TODAY);
  const res = planPutOps({ tasks: [], folders: [], repeats: [] }, { ...pv.request, today: TODAY });
  const db = new TuMemoryBackend([owner], () => Date.parse(TODAY + 'T03:00:00Z'));
  const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops: res.ops as TuOp[] }] } });
  assert.ok(reply.ok);
  const snap = db.flowSnapshot(owner);
  const draft = folderDraft({ tasks: snap.tasks, folders: snap.folders, dayRecords: [], repeats: snap.repeats }, res.folderId, 'last');

  // What PlanAuthoring keeps after the put.
  const st = memory();
  const kept: PlanSource = { v: 1, folderId: res.folderId, text: applied.text, anchorDate: pv.request.choice.anchor, on: [...applied.on], picks: { ...applied.picks },
    from: 'C-01', cat: item('C-01').cat, left: leftNote(item('C-01').check), titles: pv.request.draft.steps.map((s) => s.title), at: 1 };
  planSourceBox(st, 'dev').keep(kept);
  const fields = publishPlanFields(st, 'dev', res.folderId, draft.steps.map((s) => s.title))!;
  assert.equal(fields.same, true, 'the folder holds what went in');
  assert.match(fields.planText, /^3개월 전부터 1주 · 취학통지서/m);
  assert.equal(fields.page.cover?.kind, 'bag');
  // A task renamed (or added) in the folder: the text no longer matches it.
  const renamed = draft.steps.map((s, i) => (i === 0 ? s.title + ' (고침)' : s.title));
  assert.equal(publishPlanFields(st, 'dev', res.folderId, renamed)!.same, false);
  assert.equal(publishPlanFields(st, 'dev', 'other-folder', draft.steps.map((s) => s.title)), null);
  // A text too long for a Flow is not offered.
  planSourceBox(st, 'dev').keep({ ...kept, folderId: 'long', text: 'x\n'.repeat(10001) });
  assert.equal(publishPlanFields(st, 'dev', 'long', null), null);
  // Counted in code points: 20,000 emoji (40,000 UTF-16 units) still fit; one more does not.
  planSourceBox(st, 'dev').keep({ ...kept, folderId: 'emoji', text: '🏃'.repeat(20000) });
  assert.notEqual(publishPlanFields(st, 'dev', 'emoji', null), null);
  planSourceBox(st, 'dev').keep({ ...kept, folderId: 'emoji2', text: '🏃'.repeat(20001) });
  assert.equal(publishPlanFields(st, 'dev', 'emoji2', null), null);
  assert.equal(planTextLength('가🏃'), 2);
});
