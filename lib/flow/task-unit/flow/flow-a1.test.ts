// flow-a1 (12/7): rules people already write travel inside a Flow link, with no DB or server change. Each test runs the
// evaluation seed as the author wrote it (Codex eval-r3 fixture-F*.json) through the whole path: plan text → draft →
// 내 달력에 넣기 → Flow 보내기 (link draft) → 가져오기 → the stored rule and dates.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlanView } from '../authoring/plan-view';
import { planOrigin, type PlanSource } from '../authoring/plan-source';
import { planToFlowDraft } from '../authoring/to-flow-draft';
import { newBatchId, newCmdId, newDeviceId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { occurrencesBetween } from '../repeat/engine';
import { createImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { validDraftV14 } from '../server/flow-wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { folderToFlowV14, type FolderToFlowOptions } from './folder-to-flow';
import type { FolderOrigin } from './tasks';
import { planPutOps } from './plan-ops';
import type { FlowDraftV14, FlowPublic, FlowPublicV14 } from './types';

const OWNER = '00000000-0000-4000-8000-0000000000a2';
const STAMP = Date.UTC(2026, 11, 1, 3);
const TODAY = '2026-12-01';

const F3 = '헬스 3분할 / 어학 매일\n기준 날: 시작하는 날\n헬스\n  주 4회 헬스 3분할\n    메모: 가슴·삼두 → 등·이두 → 하체·어깨 순환. 끝나는 날 없음.\n    메모: 매 회 무게·횟수 기록. 3회 연속 성공하면 무게 올리기.\n어학\n  매일 단어 20개\n    메모: 틀린 단어는 1일·3일·7일 뒤 다시.';

function backend() {
  const db = new TuMemoryBackend([OWNER], () => STAMP);
  const apply = (ops: TuOp[]) => {
    const reply = db.handle(OWNER, {
      kind: 'apply',
      batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] },
    });
    assert.ok(reply.ok && reply.value && 'results' in reply.value);
    assert.ok(reply.value.results.every((x) => x.result === 'applied'), JSON.stringify(reply.value.results));
  };
  return { db, apply };
}

/** The author: plan text → draft → put into a new folder, and the plan source this device keeps (PlanAuthoring put). */
function author(text: string, anchorDate: string | null, today = TODAY) {
  const view = buildPlanView(text, { today, anchorDate, on: [], picks: {} });
  const imp = planToFlowDraft(view);
  const { db, apply } = backend();
  const put = planPutOps({ folders: [], tasks: [], repeats: [] }, { ...imp, today }, STAMP);
  apply(put.ops);
  const source: PlanSource = {
    v: 1, folderId: put.folderId, text, anchorDate: imp.choice.anchor, on: [], picks: {}, from: null, cat: null, left: '',
    titles: imp.draft.steps.map((s) => s.title), at: STAMP, anchor: imp.draft.anchor,
    steps: imp.draft.steps.map((st) => ({
      when: { ...st.when }, description: st.description, completion: st.completion, sourceUrl: st.sourceUrl, caution: st.caution,
      dueOffset: st.dueOffset, repeat: st.repeat ? { untilOffset: st.repeat.untilOffset } : null,
    })),
  };
  const snap = db.flowSnapshot(OWNER);
  const folder = snap.folders.find((f) => f.id === put.folderId)!;
  return { view, imp, put, snap, folder, source };
}

/** Flow 보내기 of the author's folder (FlowSendSheet: the plan source of this device, when it has one). */
function send(a: ReturnType<typeof author>, origin: FolderOrigin | null, options: FolderToFlowOptions = {}) {
  const sent = folderToFlowV14({ folder: a.folder, tasks: a.snap.tasks, repeats: a.snap.repeats, origin }, options);
  assert.ok(validDraftV14(sent.draft), JSON.stringify(sent.draft));
  return sent;
}

/** The receiver takes the link (createImport, as import.create does) into a fresh account. */
function receive(draft: FlowDraftV14, anchor: string | null, today = TODAY) {
  const { db } = backend();
  const pub = { ...draft, flowId: 'flow-00000000-0000-4000-8000-0000000000a2', versionId: 'fver-00000000-0000-4000-8000-0000000000a2',
    number: 1, publishedAt: '2026-12-01T00:00:00Z' } as FlowPublicV14;
  const keys = (draft.anchors ?? []).map((x) => x.key);
  const choice = { anchor, ...(keys.length ? { anchors: Object.fromEntries(keys.map((k) => [k, anchor])) } : {}), selected: draft.steps.map((s) => s.id), past: {} };
  const s = db.flowSnapshot(OWNER);
  const p: Plan = { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null };
  createImport(s, p, pub as unknown as FlowPublic, { choice, folderName: '받은 Flow', today } as Parameters<typeof createImport>[3], new Date(STAMP).toISOString());
  return p.rows;
}

const runsThrough = (r: { rule: Parameters<typeof occurrencesBetween>[0]['rule']; start_date: string; ends: Parameters<typeof occurrencesBetween>[0]['ends'] }, from: string, to: string) =>
  occurrencesBetween({ rule: r.rule, start_date: r.start_date, ends: r.ends, stopped_on: null, deleted_at: null }, from, to);

// ───────── 1. 기한 없이 계속하는 반복 (F3-1, F3-2) ─────────
test('flow-a1 #1 F3: a series with no length written goes in, out and back with no end (no silent 4 weeks)', () => {
  const a = author(F3, '2026-12-01');
  const steps = a.imp.draft.steps;
  assert.deepEqual(steps.map((s) => [s.title, s.repeat]), [
    ['헬스 3분할', { rule: { freq: 'weekly', period_only: true }, untilOffset: null, count: null }],
    ['단어 20개', { rule: { freq: 'daily' }, untilOffset: null, count: null }],
  ]);
  assert.deepEqual(steps[0].goal, { target: 4, unit: '회' });
  // The preview says it goes on; its dates are only the first 4 weeks it shows.
  assert.ok(a.view.phases.every((p) => p.tasks.every((t) => (t.when.kind === 'repeat' || t.when.kind === 'weekly') && t.when.open)));
  // 내 달력에 넣기: both series with no end.
  assert.deepEqual(a.snap.repeats.map((r) => [r.title, r.start_date, r.ends]).sort(), [
    ['단어 20개', '2026-12-01', { kind: 'none' }],
    ['헬스 3분할', '2026-12-01', { kind: 'none' }],
  ]);

  // Flow 보내기 from this device (plan source: 시작하는 날) and from another device (no source: 날짜 없이).
  const here = send(a, planOrigin(a.source));
  assert.deepEqual(here.draft.anchors, [{ key: 'm1', label: '시작하는 날' }]);
  for (const st of here.draft.steps) assert.deepEqual([st.when, st.repeat?.untilOffset, st.repeat?.count], [{ unit: 'day', offset: 0 }, null, null], st.title);
  const elsewhere = send(a, null);
  assert.equal(elsewhere.basis, 'none');
  for (const st of elsewhere.draft.steps) assert.deepEqual([st.when.unit, st.repeat?.untilOffset, st.repeat?.count], ['none', null, null], st.title);

  // 가져오기: from the receiver's start day (or the import day), still going a year later.
  const got = receive(here.draft, '2026-12-14');
  assert.deepEqual(got.repeats.map((r) => [r.title, r.start_date, r.ends]).sort(), [
    ['단어 20개', '2026-12-14', { kind: 'none' }],
    ['헬스 3분할', '2026-12-14', { kind: 'none' }],
  ]);
  for (const r of got.repeats) assert.ok(runsThrough(r, '2027-12-01', '2027-12-31').length > 0, r.title + ' still runs in a year');
  const undated = receive(elsewhere.draft, null);
  assert.deepEqual(undated.repeats.map((r) => [r.title, r.start_date, r.ends]).sort(), [
    ['단어 20개', TODAY, { kind: 'none' }],
    ['헬스 3분할', TODAY, { kind: 'none' }],
  ]);
});

test('flow-a1 #1: a length written anywhere still ends the series there (반복 "· 6주", the plan name, a phase span)', () => {
  const six = author('어학 매일\n기준 날: 시작하는 날\n어학\n  단어 20개\n    반복: 매일 · 6주', '2026-12-01');
  assert.deepEqual(six.imp.draft.steps[0].repeat, { rule: { freq: 'daily' }, untilOffset: { months: 0, days: 41 }, count: null });
  assert.deepEqual(six.snap.repeats[0].ends, { kind: 'until', date: '2027-01-11' });
  const named = author('어학 매일 4주\n기준 날: 시작하는 날\n어학\n  매일 단어 20개', '2026-12-01');
  assert.deepEqual(named.imp.draft.steps[0].repeat?.untilOffset, { months: 0, days: 27 });
  const phased = author('달리기\n기준 날: 시작하는 날\n1~2주차 · 시작\n  매일 걷기', '2026-12-01');
  assert.deepEqual(phased.imp.draft.steps[0].repeat?.untilOffset, { months: 0, days: 13 });
});
