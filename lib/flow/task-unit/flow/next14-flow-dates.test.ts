// next14 #2, #4 & r2: Flow 보내기·받기 날짜 규칙 (F1 대회 날 · F2 훈련 4단계 · 구버전 링크 & 요청 스키마 next14a 동일).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildPlanView } from '../authoring/plan-view';
import { planOrigin, planSourceBox, type PlanSource } from '../authoring/plan-source';
import { planToFlowDraft } from '../authoring/to-flow-draft';
import { linkedDateChanges, rowsById } from '../compute/linked-dates';
import { newBatchId, newCmdId, newDeviceId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { occurrencesBetween } from '../repeat/engine';
import { createImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { validDraftV14, validFlowRequest, validPublic, validTakeChoiceV14 } from '../server/flow-wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { folderToFlowV14, planTextCheck, type FlowSendRepeat } from './folder-to-flow';
import { placeDraftV14 } from './place-v14';
import { planPutOps } from './plan-ops';
import { buildPublicV14View, buildV14Choice } from './public-v14';
import { putV14Ops } from './put-v14';
import { readPlanText } from './read/plan';
import { planToFlowDraftV14 } from './read/to-draft';
import { takeV14 } from './take-v14';
import type { FlowDraftV14, FlowPublic, FlowPublicV14, TakeChoiceV14 } from './types';
import { buildTakeChoiceV14, fromFlowPublic, rereadFlowPreview } from '../../../../components/flow/task-unit/import/preview-model';

const req = createRequire(__filename);
const cssProxy: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssProxy : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => {
  m.exports = cssProxy;
};
Object.assign(globalThis, { React });

const { FlowImportSheet } = req('../../../../components/flow/task-unit/import/FlowImportSheet') as typeof import('../../../../components/flow/task-unit/import/FlowImportSheet');
const { firstChoice, newFolderModel, FlowSendNewFolder } = req('../../../../components/flow/task-unit/flows/FlowSendNewFolder') as typeof import('../../../../components/flow/task-unit/flows/FlowSendNewFolder');
const { PublicV14Page, buildV14ImportHandoff } = req('../../../../components/flow/task-unit/flow-public/PublicV14Page') as typeof import('../../../../components/flow/task-unit/flow-public/PublicV14Page');
const { FlowSendSheet } = req('../../../../components/flow/task-unit/flows/FlowSendSheet') as typeof import('../../../../components/flow/task-unit/flows/FlowSendSheet');

const TODAY = '2026-12-01';
const OWNER = '00000000-0000-4000-8000-000000000014';
const STAMP = Date.UTC(2026, 11, 1, 3);

function savedValues(task: TuTask) {
  const values = task.own_values ?? {};
  assert.ok(typeof values === 'object' && !Array.isArray(values));
  return values;
}

function memStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
}

function makeBackend() {
  const db = new TuMemoryBackend([OWNER], () => STAMP);
  const apply = (ops: TuOp[]) => {
    const reply = db.handle(OWNER, {
      kind: 'apply',
      batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] },
    });
    assert.ok(reply.ok && reply.value && 'results' in reply.value);
    assert.ok(reply.value.results.every(x => x.result === 'applied'), JSON.stringify(reply.value.results));
  };
  return { db, apply };
}

/** series: series writes open. r5 rule 7: closed, a Flow whose repeats count from an 이정표 is refused, dated or not. */
function importV14(db: TuMemoryBackend, draft: FlowDraftV14, choice: TakeChoiceV14, folderName: string, today = TODAY, series = false) {
  const pub: FlowPublicV14 = {
    ...draft,
    flowId: 'flow-00000000-0000-4000-8000-00000000014b',
    versionId: 'fver-00000000-0000-4000-8000-00000000014b',
    number: 1,
    publishedAt: '2026-12-01T00:00:00Z',
  };
  const s = db.flowSnapshot(OWNER);
  const p: Plan = { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null };
  createImport(s, p, pub as unknown as FlowPublic, { choice, folderName, today }, new Date(STAMP).toISOString(), undefined, series);
  return p;
}

const F1_TEXT = `10km 대회 8주 준비
기준 날: 대회 날
8~7주 전 · 러닝화와 기본 훈련
  주 3회 30분 달리기
  러닝화 점검
6~4주 전 · 긴 달리기와 접수
  주 3회 달리기
  대회 참가 신청
전날 · 짐과 휴식
  짐 싸기
당일 · 대회
  2시간 전 아침 먹기
  1시간 전 도착
다음 날 · 회복
  가볍게 걷기 20분
  기록 남기기`;

const F2_TEXT = `6주 달리기 입문
기준 날: 시작하는 날
1~2주차 · 달리기와 걷기
  주 3회 1분 달리기 + 2분 걷기 × 8
3~4주차 · 달리기 늘리기
  주 3회 3분 달리기 + 1분 걷기 × 6
5주차 · 10분씩 달리기
  주 3회 10분 달리기 × 2
6주차 · 20분 달리기
  주 3회 20분 쉬지 않고 달리기`;

const F8_V14_TEXT = `● 연말 이사 · 시험 준비
이정표: 이삿날
이정표: 여행일
이정표: 시험일

이삿날 2주 뒤까지 전입신고
여행일 1주 전 환전하기
시험일 2주 전부터 매일 이론 정리 (7번)
시험일 1주 전부터 매일 기출 풀이 (7번)`;

// ───────── #2: F1 대회 날 기준 유지 (56일 밀림 방지) ─────────
test('next14 #2: F1 keeps 대회 날 (0일) from PlanSource; receiver on 1/24 gets 1/23 pre-race, 1/24 race day, 1/25 recovery, D-56 first training', () => {
  const view = buildPlanView(F1_TEXT, { today: TODAY, anchorDate: null, on: [], picks: {} });
  assert.equal(view.anchorDate, '2027-01-26');
  const planImp = planToFlowDraft(view);
  const { db, apply } = makeBackend();
  const put = planPutOps({ folders: [], tasks: [], repeats: [] }, { ...planImp, today: TODAY }, STAMP);
  apply(put.ops);

  const storage = memStorage();
  const box = planSourceBox(storage, 'dev-1');
  const src: PlanSource = {
    v: 1,
    folderId: put.folderId,
    text: F1_TEXT,
    anchorDate: planImp.choice.anchor,
    on: [],
    picks: {},
    from: null,
    cat: null,
    left: '',
    titles: planImp.draft.steps.map(s => s.title),
    at: STAMP,
    anchor: planImp.draft.anchor,
    steps: planImp.draft.steps.map(st => ({
      when: { ...st.when },
      description: st.description,
      completion: st.completion,
      sourceUrl: st.sourceUrl,
      caution: st.caution,
      dueOffset: st.dueOffset,
      repeat: st.repeat ? { untilOffset: st.repeat.untilOffset } : null,
    })),
  };
  box.keep(src);
  const origin = planOrigin(box.get(put.folderId));
  assert.ok(origin);
  assert.equal(origin.anchor, 'last');
  assert.equal(origin.date, '2027-01-26');
  assert.equal(origin.label, '대회 날');

  const snap = db.flowSnapshot(OWNER);
  const folder = snap.folders.find(f => f.id === put.folderId)!;
  const sent = folderToFlowV14({ folder, tasks: snap.tasks, repeats: snap.repeats, origin });
  assert.equal(sent.shape, 'dates');
  assert.equal(sent.basis, 'last');
  assert.deepEqual(sent.draft.anchors, [{ key: 'm1', label: '대회 날' }]);
  assert.ok(validDraftV14(sent.draft));
  assert.deepEqual(planTextCheck(sent.draft, sent.planText), { same: true, differs: [] });
  assert.equal(sent.planText.includes('2027-01-26'), false, 'real anchor date must never leave the device');

  const byTitle = (t: string) => sent.draft.steps.find(s => s.title === t)!;
  assert.deepEqual(byTitle('러닝화 점검').when, { unit: 'day', offset: -56 });
  assert.deepEqual(byTitle('짐 싸기').when, { unit: 'day', offset: -1 });
  assert.deepEqual(byTitle('2시간 전 아침 먹기').when, { unit: 'day', offset: 0 });
  assert.deepEqual(byTitle('1시간 전 도착').when, { unit: 'day', offset: 0 });
  assert.deepEqual(byTitle('가볍게 걷기 20분').when, { unit: 'day', offset: 1 });
  assert.deepEqual(byTitle('기록 남기기').when, { unit: 'day', offset: 1 });

  // Receiver public view + saved import with 대회 날 = 2027-01-24
  const recvView = buildPublicV14View(sent.draft, { m1: '2027-01-24' }, TODAY);
  const viewDate = (t: string) => recvView.groups.flatMap(g => g.steps).find(x => x.step.title === t)!.date;
  assert.equal(viewDate('러닝화 점검'), '2026-11-29');
  assert.equal(viewDate('짐 싸기'), '2027-01-23');
  assert.equal(viewDate('2시간 전 아침 먹기'), '2027-01-24');
  assert.equal(viewDate('1시간 전 도착'), '2027-01-24');
  assert.equal(viewDate('가볍게 걷기 20분'), '2027-01-25');
  assert.equal(viewDate('기록 남기기'), '2027-01-25');

  const recvChoice: TakeChoiceV14 = { anchor: '2027-01-24', anchors: { m1: '2027-01-24' }, selected: sent.draft.steps.map(s => s.id), past: {} };
  const imported = importV14(db, sent.draft, recvChoice, '수신 F1', '2026-11-20', true);
  const savedDate = (t: string) => imported.rows.tasks.find(x => x.title === t)!.do_date;
  assert.equal(savedDate('러닝화 점검'), '2026-11-29');
  assert.equal(savedDate('짐 싸기'), '2027-01-23');
  assert.equal(savedDate('2시간 전 아침 먹기'), '2027-01-24');
  assert.equal(savedDate('1시간 전 도착'), '2027-01-24');
  assert.equal(savedDate('가볍게 걷기 20분'), '2027-01-25');
  assert.equal(savedDate('기록 남기기'), '2027-01-25');

  // Sender moved a row ('짐 싸기' -> 2027-01-23) -> recalculates from moved date (-3)
  const movedTasks = snap.tasks.map(t => (t.title === '짐 싸기' ? { ...t, do_date: '2027-01-23' } : t));
  const sentMoved = folderToFlowV14({ folder, tasks: movedTasks, repeats: snap.repeats, origin });
  assert.deepEqual(sentMoved.draft.steps.find(s => s.title === '짐 싸기')!.when, { unit: 'day', offset: -3 });

  // Without origin (device swap): sender specifies basisLabel + local basisDate -> same offsets, no date leak
  const manual = folderToFlowV14(
    { folder, tasks: snap.tasks, repeats: snap.repeats },
    { basis: 'last', basisLabel: '대회 날', basisDate: '2027-01-26' },
  );
  assert.deepEqual(manual.draft.anchors, [{ key: 'm1', label: '대회 날' }]);
  assert.deepEqual(manual.draft.steps.find(s => s.title === '2시간 전 아침 먹기')!.when, { unit: 'day', offset: 0 });
  assert.deepEqual(manual.draft.steps.find(s => s.title === '가볍게 걷기 20분')!.when, { unit: 'day', offset: 1 });
  assert.equal(JSON.stringify(manual.draft).includes('2027-01-26'), false);
  assert.equal(manual.planText.includes('2027-01-26'), false);
});

// ───────── #4: F2 훈련 4단계 단계별 시작 주 유지 ─────────
test('next14 #4: F2 all-repeat folder keeps 4 staggered start weeks (12/7, 12/21, 1/4, 1/11 and mid-week 12/1), goal 주 3회, and excludes stopped repeats', () => {
  for (const authorAnchor of ['2026-12-07', '2026-12-01'] as const) {
    const view = buildPlanView(F2_TEXT, { today: TODAY, anchorDate: authorAnchor, on: [], picks: {} });
    const planImp = planToFlowDraft(view);
    const { db, apply } = makeBackend();
    const put = planPutOps({ folders: [], tasks: [], repeats: [] }, { ...planImp, today: TODAY }, STAMP);
    apply(put.ops);

    const origin = planOrigin({
      v: 1, folderId: put.folderId, text: F2_TEXT, anchorDate: authorAnchor, on: [], picks: {},
      from: null, cat: null, left: '', titles: planImp.draft.steps.map(s => s.title), at: STAMP,
      anchor: planImp.draft.anchor,
      steps: planImp.draft.steps.map(st => ({
        when: { ...st.when }, description: st.description, completion: st.completion, sourceUrl: st.sourceUrl, caution: st.caution,
        dueOffset: st.dueOffset, repeat: st.repeat ? { untilOffset: st.repeat.untilOffset } : null,
      })),
    });
    const snap = db.flowSnapshot(OWNER);
    const folder = snap.folders.find(f => f.id === put.folderId)!;
    // Add a stopped repeat to verify it does not reappear
    const withStopped: FlowSendRepeat[] = [
      ...snap.repeats,
      {
        id: 'rep-stopped-x', folder_id: put.folderId, title: '멈춘 훈련', memo: null, time: null, checklist: [],
        rule: { freq: 'weekly', period_only: true }, start_date: '2026-12-07', ends: { kind: 'count', count: 2 },
        stopped_on: '2026-12-01', deleted_at: null,
      },
    ];
    const sent = folderToFlowV14({ folder, tasks: snap.tasks, repeats: withStopped, origin });
    assert.equal(sent.shape, 'dates', authorAnchor);
    assert.equal(sent.basis, 'first', authorAnchor);
    assert.deepEqual(sent.draft.anchors, [{ key: 'm1', label: '시작하는 날' }], authorAnchor);
    assert.equal(sent.draft.steps.length, 4, 'stopped repeat excluded');
    assert.deepEqual(sent.draft.steps.map(s => s.when.offset), [0, 14, 28, 35], authorAnchor);
    assert.ok(validDraftV14(sent.draft));
    assert.deepEqual(planTextCheck(sent.draft, sent.planText), { same: true, differs: [] }, authorAnchor);

    // Receiver takes on Monday 2026-12-07
    const monChoice: TakeChoiceV14 = { anchor: '2026-12-07', anchors: { m1: '2026-12-07' }, selected: sent.draft.steps.map(s => s.id), past: {} };
    const monImp = importV14(db, sent.draft, monChoice, 'F2 월요일 ' + authorAnchor, TODAY, true);
    assert.deepEqual(
      monImp.rows.repeats.map(r => [r.start_date, r.ends, r.goal]),
      [
        ['2026-12-07', { kind: 'count', count: 2 }, { target: 3, unit: '회' }],
        ['2026-12-21', { kind: 'count', count: 2 }, { target: 3, unit: '회' }],
        ['2027-01-04', { kind: 'count', count: 1 }, { target: 3, unit: '회' }],
        ['2027-01-11', { kind: 'count', count: 1 }, { target: 3, unit: '회' }],
      ],
      authorAnchor,
    );
    const monWeeks = monImp.rows.repeats.flatMap(r =>
      occurrencesBetween({ rule: r.rule, start_date: r.start_date, ends: r.ends, stopped_on: null, deleted_at: null }, r.start_date, '2027-03-01'),
    );
    assert.equal(new Set(monWeeks).size, 6, '6 distinct non-overlapping weeks');

    // Receiver takes on mid-week Tuesday 2026-12-01: first week 11/30 stays current week (not pushed to next week)
    const tueChoice: TakeChoiceV14 = { anchor: '2026-12-01', anchors: { m1: '2026-12-01' }, selected: sent.draft.steps.map(s => s.id), past: {} };
    const tueView = buildPublicV14View(sent.draft, { m1: '2026-12-01' }, TODAY);
    assert.deepEqual(tueView.groups.flatMap(group => group.steps.map(item => item.repeatLabel)), [
      '주 3회 (12/13 일까지)', '주 3회 (12/27 일까지)', '주 3회 (1/3 일까지)', '주 3회 (1/10 일까지)',
    ]);
    const tuePlaced = placeDraftV14(sent.draft, tueChoice, TODAY);
    assert.ok(tuePlaced.every(p => !p.past), 'first week already started on 11/30 is not past on 12/01');
    const tueImp = importV14(db, sent.draft, tueChoice, 'F2 화요일 ' + authorAnchor, TODAY, true);
    assert.deepEqual(
      tueImp.rows.repeats.map(r => [r.start_date, r.ends]),
      [
        ['2026-11-30', { kind: 'count', count: 2 }],
        ['2026-12-14', { kind: 'count', count: 2 }],
        ['2026-12-28', { kind: 'count', count: 1 }],
        ['2027-01-04', { kind: 'count', count: 1 }],
      ],
      authorAnchor,
    );

    // Without origin, plain repeat-only folder stays undated ('순서만'); with origin, explicit basis:'none' still works
    const noOrigin = folderToFlowV14({ folder, tasks: snap.tasks, repeats: snap.repeats });
    assert.equal(noOrigin.shape, 'undated');
    assert.equal(noOrigin.basis, 'none');
    const explicitNone = folderToFlowV14({ folder, tasks: snap.tasks, repeats: snap.repeats, origin }, { basis: 'none' });
    assert.equal(explicitNone.basis, 'none');
    assert.ok(explicitNone.draft.steps.every(s => s.when.unit === 'none'));
  }
});

// ───────── r2: #6 완전 제거 — F8이 실서버 next14a(7d3559a7)와 동일 ─────────
test('next14 r2: #6 removed — F8 matches production next14a (no startFromAnchor, no start-basis chips, no waiting-repeat storage)', () => {
  const parsed = planToFlowDraftV14(readPlanText(F8_V14_TEXT), { title: '연말 이사 · 시험 준비' });
  assert.ok(parsed.draft);
  const draft = parsed.draft;
  const regStep = draft.steps.find(s => s.title === '전입신고')!;
  assert.equal(regStep.when.unit, 'none');
  assert.equal(regStep.dueOffset, 14);

  // 1. firstChoice & buildV14Choice emit no startFromAnchor; flow-wire rejects startFromAnchor
  const initChoice = firstChoice(draft);
  assert.deepEqual(Object.keys(initChoice).sort(), ['anchor', 'past', 'selected']);
  assert.ok(validTakeChoiceV14(initChoice));
  assert.equal(
    validTakeChoiceV14({ ...initChoice, startFromAnchor: [regStep.id] }),
    false,
    'flow-wire must reject startFromAnchor',
  );
  const v14Choice = buildV14Choice(draft, { m1: '2026-12-24', m2: '2026-12-11', m3: null });
  assert.deepEqual(Object.keys(v14Choice).sort(), ['anchor', 'anchors', 'past', 'selected']);

  // 2. Preview & UI surfaces render no start-basis chips and no waiting-repeat storage notice
  const pubFlow: FlowPublicV14 = {
    ...draft,
    flowId: 'flow-00000000-0000-4000-8000-0000000000f8',
    versionId: 'fver-00000000-0000-4000-8000-0000000000f8',
    number: 1,
    publishedAt: '2026-12-01T00:00:00Z',
  };
  const handoff = buildV14ImportHandoff(pubFlow, { m1: null, m2: null, m3: null }, TODAY);
  assert.deepEqual(Object.keys(handoff.choice).sort(), ['anchor', 'anchors', 'past', 'selected']);

  const sheetHtml = renderToStaticMarkup(
    React.createElement(FlowImportSheet, { model: handoff.model, onChange: () => {}, onSubmit: () => {}, close: () => {} }),
  );
  const pubHtml = renderToStaticMarkup(React.createElement(PublicV14Page, { flow: pubFlow, today: TODAY }));
  const newFolderHtml = renderToStaticMarkup(
    React.createElement(FlowSendNewFolder, {
      draft,
      store: { readOnly: false, getTasks: () => [], getFolders: () => [], getRepeats: () => [], commitOps: async () => {} },
      today: TODAY,
      close: () => {},
      onCreated: () => {},
    }),
  );
  for (const html of [sheetHtml, pubHtml, newFolderHtml]) {
    assert.equal(html.includes('이삿날부터'), false);
    assert.equal(html.includes('가져온 날부터'), false);
    assert.equal(html.includes('기간 시작 기준'), false);
    assert.equal(html.includes('날짜를 기다리는 반복'), false);
    assert.equal(html.includes('이 브라우저에만 저장'), false);
  }

  // 3. F8 import with 이삿날=12/24, 여행일=12/11, 시험일=null matches 7d3559a7 exactly
  const { db, apply } = makeBackend();
  const putModel = newFolderModel(draft, [], TODAY);
  const putReq = { draft, choice: buildTakeChoiceV14(putModel), folderName: draft.title, today: TODAY };
  // r3 rule 5 (Codex r2 #11): series writes closed, a new folder whose repeats would wait for 시험일 is refused as the
  // import is (never dateless tasks); open, they wait as series.
  assert.throws(() => putV14Ops({ folders: [], tasks: [], repeats: [] }, putReq, STAMP), (e: unknown) => (e as { reason?: string }).reason === 'series-off');
  const put = putV14Ops({ folders: [], tasks: [], repeats: [] }, putReq, STAMP, undefined, { series: true });
  assert.equal('waitingRepeats' in put, false);
  apply(put.ops);

  // 날짜 미정 일정 보관 (Codex item6 r1 FIX 5): series writes closed, the repeats counted from the unset 시험일 are refused,
  // not stored as dateless one-off tasks as 7d3559a7 did; open, they wait as series and every other step lands as before.
  assert.throws(() => importV14(db, draft, v14Choice, 'F8 시험미정', TODAY), /series-off/);
  const impUnsetExam = importV14(db, draft, v14Choice, 'F8 시험미정', TODAY, true);
  const regTask = impUnsetExam.rows.tasks.find(t => t.title === '전입신고')!;
  const moveMs = impUnsetExam.rows.tasks.find(t => t.title === '이삿날')!;
  const tripTask = impUnsetExam.rows.tasks.find(t => t.title === '환전하기')!;
  assert.deepEqual([regTask.do_unit, regTask.do_date, regTask.due_date], ['day', TODAY, '2027-01-07']);
  assert.equal(savedValues(regTask).base ?? null, null);
  assert.deepEqual(savedValues(regTask).due_base, { id: moveMs.id, gap: { months: 0, days: 14 } });
  assert.equal(tripTask.do_date, '2026-12-04');
  // Unset exam milestone -> no repeat yet; 이론 정리 and 기출 풀이 wait as series on the dateless 시험일 (not as tasks).
  assert.equal(impUnsetExam.rows.repeats.length, 0);
  assert.deepEqual(impUnsetExam.rows.tasks.filter(t => t.title === '이론 정리' || t.title === '기출 풀이'), []);
  const examMs = impUnsetExam.rows.tasks.find(t => t.title === '시험일')!;
  assert.deepEqual([examMs.do_unit, examMs.do_date], ['none', null]);
  assert.deepEqual((impUnsetExam.rows.anchorSeries ?? []).map(x => [x.definition.title, x.anchor_task_id, x.projection_id]).sort(),
    [['기출 풀이', examMs.id, null], ['이론 정리', examMs.id, null]]);

  // Moving 이삿날 shifts 전입신고's due_date only (do_date stays on import day)
  const changes = linkedDateChanges(rowsById(impUnsetExam.rows.tasks), new Map([[moveMs.id, '2026-12-31']]));
  assert.deepEqual(
    changes.filter(c => c.id === regTask.id),
    [{ id: regTask.id, field: 'due', date: '2027-01-14' }],
  );

  // FlowSendSheet renders without start-basis section
  const snap = db.flowSnapshot(OWNER);
  const folder = snap.folders.find(f => f.id === put.folderId)!;
  const sendHtml = renderToStaticMarkup(
    React.createElement(FlowSendSheet, { folder, tasks: snap.tasks, repeats: snap.repeats, close: () => {} }),
  );
  assert.equal(sendHtml.includes('기간 시작 기준'), false);
  assert.equal(sendHtml.includes('가져온 날부터'), false);
});

// ───────── r2: 구버전 공개 링크 (F1, F2, F4, F8) = next14a(7d3559a7) & 요청 스키마 호환 ─────────
test('next14 r2: legacy F1, F2, F4, F8 published links match next14a(7d3559a7) rows, dates, links, repeats and request shape', () => {
  const { db } = makeBackend();
  const basePub = {
    summary: '',
    authorLabel: '',
    source: { kind: 'mine' as const, label: '', url: '' },
    flowId: 'flow-00000000-0000-4000-8000-0000000014a1',
    versionId: 'fver-00000000-0000-4000-8000-0000000014a1',
    number: 1,
    publishedAt: '2026-11-20T00:00:00Z',
  };
  const runPreviewAndImport = (flow: FlowPublic | FlowPublicV14, initial: TakeChoiceV14, folderName: string, today = TODAY) => {
    const opened = fromFlowPublic(flow, initial, today, { folderName });
    const reread = rereadFlowPreview(flow, opened, today, {}, initial);
    const reqPayload = {
      kind: 'import.create' as const,
      epoch: 1,
      requestId: '00000000-0000-4000-8000-0000000014aa',
      flowId: flow.flowId,
      versionId: flow.versionId,
      choice: reread.choice,
      folderName,
      today,
    };
    assert.ok(validFlowRequest(reqPayload, true), `${folderName}: validFlowRequest(v14)`);
    assert.equal('startFromAnchor' in reread.choice, false, `${folderName}: no startFromAnchor key`);
    const s = db.flowSnapshot(OWNER);
    const p: Plan = { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null };
    createImport(s, p, flow as FlowPublic, { choice: reread.choice, folderName, today }, new Date(STAMP).toISOString(), undefined, true);
    return { choice: reread.choice, plan: p };
  };

  // 1) Old-shape F1 (no anchors/sections/planText, anchor:'first', offsets 0/55/56/57)
  const oldF1: FlowPublic = {
    ...basePub,
    title: '구버전 F1',
    anchor: 'first',
    steps: [
      { id: 's1', title: '러닝화 점검', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null },
      { id: 's2', title: '짐 싸기', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 55 }, time: null, dueOffset: null, subchecks: [], repeat: null },
      { id: 's3', title: '2시간 전 아침 먹기', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 56 }, time: null, dueOffset: null, subchecks: [], repeat: null },
      { id: 's4', title: '가볍게 걷기 20분', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 57 }, time: null, dueOffset: null, subchecks: [], repeat: null },
    ],
  };
  assert.ok(validPublic(oldF1));
  const f1 = runPreviewAndImport(oldF1, { anchor: '2026-12-01', selected: oldF1.steps.map(s => s.id), past: {} }, '구F1');
  assert.deepEqual(Object.keys(f1.choice).sort(), ['anchor', 'past', 'selected'], 'legacy F1 sends next14a TakeChoice keys only');
  assert.ok(validFlowRequest({
    kind: 'import.create', epoch: 1, requestId: '00000000-0000-4000-8000-0000000014ab',
    flowId: oldF1.flowId, versionId: oldF1.versionId, choice: f1.choice, folderName: '구F1', today: TODAY,
  }), 'legacy F1 request accepted even without v14 flag');
  assert.deepEqual(
    f1.plan.rows.tasks.map(t => [t.title, t.do_date, t.due_date, t.status]),
    [
      ['러닝화 점검', '2026-12-01', null, 'open'],
      ['짐 싸기', '2027-01-25', null, 'open'],
      ['2시간 전 아침 먹기', '2027-01-26', null, 'open'],
      ['가볍게 걷기 20분', '2027-01-27', null, 'open'],
    ],
  );

  // 2) Old-shape F2 (repeat-only published without origin -> when.unit:'none', starts on import day as in 7d3559a7)
  const oldF2: FlowPublicV14 = {
    ...basePub,
    title: '구버전 F2',
    anchor: 'first',
    steps: [
      { id: 's1', title: '1~2주차 훈련', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'none', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: { rule: { freq: 'weekly', period_only: true }, untilOffset: null, count: 2 }, goal: { target: 3, unit: '회' } },
      { id: 's2', title: '3~4주차 훈련', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'none', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: { rule: { freq: 'weekly', period_only: true }, untilOffset: null, count: 2 }, goal: { target: 3, unit: '회' } },
      { id: 's3', title: '5주차 훈련', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'none', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: { rule: { freq: 'weekly', period_only: true }, untilOffset: null, count: 1 }, goal: { target: 3, unit: '회' } },
      { id: 's4', title: '6주차 훈련', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'none', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: { rule: { freq: 'weekly', period_only: true }, untilOffset: null, count: 1 }, goal: { target: 3, unit: '회' } },
    ],
  };
  const f2 = runPreviewAndImport(oldF2, { anchor: null, selected: oldF2.steps.map(s => s.id), past: {} }, '구F2');
  assert.deepEqual(Object.keys(f2.choice).sort(), ['anchor', 'past', 'selected']);
  assert.deepEqual(
    f2.plan.rows.repeats.map(r => [r.title, r.start_date, r.ends, r.goal]),
    [
      ['1~2주차 훈련', TODAY, { kind: 'count', count: 2 }, { target: 3, unit: '회' }],
      ['3~4주차 훈련', TODAY, { kind: 'count', count: 2 }, { target: 3, unit: '회' }],
      ['5주차 훈련', TODAY, { kind: 'count', count: 1 }, { target: 3, unit: '회' }],
      ['6주차 훈련', TODAY, { kind: 'count', count: 1 }, { target: 3, unit: '회' }],
    ],
  );

  // 3) Old-shape F4 (출산 예정일 11/27, dueOffset +31 = 12/28, imported on 12/01 -> open/0/null with both base & due_base)
  const oldF4: FlowPublicV14 = {
    ...basePub,
    title: '구버전 F4',
    anchor: 'first',
    anchors: [{ key: 'm1', label: '출산 예정일' }],
    steps: [
      { id: 's1', title: '출생신고', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 0 }, time: null, dueOffset: 31, anchorKey: 'm1', subchecks: [], repeat: null },
    ],
  };
  const f4 = runPreviewAndImport(
    oldF4,
    { anchor: '2026-11-27', anchors: { m1: '2026-11-27' }, selected: ['s1'], past: {} },
    '구F4',
  );
  assert.deepEqual(Object.keys(f4.choice).sort(), ['anchor', 'anchors', 'past', 'selected']);
  const f4Ms = f4.plan.rows.tasks.find(t => t.title === '출산 예정일')!;
  const f4Birth = f4.plan.rows.tasks.find(t => t.title === '출생신고')!;
  assert.deepEqual([f4Birth.status, f4Birth.percent, f4Birth.done_on], ['open', 0, null]);
  assert.deepEqual([f4Birth.do_date, f4Birth.due_date], ['2026-11-27', '2026-12-28']);
  assert.deepEqual(savedValues(f4Birth).base, { id: f4Ms.id, gap: { months: 0, days: 0 } });
  assert.deepEqual(savedValues(f4Birth).due_base, { id: f4Ms.id, gap: { months: 0, days: 31 } });

  // 4) Old-shape F8 (published v1.4 draft with 3 milestones; both exam=12/15 and exam=null match 7d3559a7)
  const parsedF8 = planToFlowDraftV14(readPlanText(F8_V14_TEXT), { title: '구버전 F8' });
  assert.ok(parsedF8.draft);
  const oldF8: FlowPublicV14 = { ...basePub, ...parsedF8.draft };
  const f8Dated = runPreviewAndImport(
    oldF8,
    { anchor: '2026-12-24', anchors: { m1: '2026-12-24', m2: '2026-12-11', m3: '2026-12-15' }, selected: oldF8.steps.map(s => s.id), past: {} },
    '구F8 날짜있음',
  );
  assert.deepEqual(Object.keys(f8Dated.choice).sort(), ['anchor', 'anchors', 'past', 'selected']);
  const f8Reg = f8Dated.plan.rows.tasks.find(t => t.title === '전입신고')!;
  const f8Move = f8Dated.plan.rows.tasks.find(t => t.title === '이삿날')!;
  assert.deepEqual([f8Reg.do_date, f8Reg.due_date, savedValues(f8Reg).base ?? null], [TODAY, '2027-01-07', null]);
  assert.deepEqual(savedValues(f8Reg).due_base, { id: f8Move.id, gap: { months: 0, days: 14 } });
  assert.deepEqual(
    f8Dated.plan.rows.repeats.map(r => [r.title, r.start_date, r.ends]),
    [
      ['이론 정리', '2026-12-01', { kind: 'count', count: 7 }],
      ['기출 풀이', '2026-12-08', { kind: 'count', count: 7 }],
    ],
  );
  const f8UndatedTake = takeV14(
    oldF8,
    { anchor: '2026-12-24', anchors: { m1: '2026-12-24', m2: '2026-12-11', m3: null }, selected: oldF8.steps.map(s => s.id), past: {} },
    TODAY,
  );
  assert.equal(f8UndatedTake.rows.filter(r => r.kind === 'repeat').length, 0);
  const f8Theory = f8UndatedTake.rows.find(r => r.kind === 'task' && r.title === '이론 정리') as Extract<typeof f8UndatedTake.rows[number], { kind: 'task' }>;
  assert.deepEqual([f8Theory.do_unit, f8Theory.do_date, f8Theory.base], ['none', null, null]);
});
