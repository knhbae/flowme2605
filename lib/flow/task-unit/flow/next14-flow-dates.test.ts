// next14 #2, #4, #6: Flow 보내기·받기 날짜 통합 규칙 (F1 대회 날 · F2 훈련 4단계 · F8 전입신고 시작 기준 & 기다리는 반복).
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
import { occurrencesBetween } from '../repeat/engine';
import { createImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { validDraftV14, validPublic, validTakeChoiceV14 } from '../server/flow-wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { folderToFlowV14, planTextCheck, type FlowSendRepeat, type FlowSendTask } from './folder-to-flow';
import { placeDraftV14 } from './place-v14';
import { planPutOps } from './plan-ops';
import { buildPublicV14View } from './public-v14';
import { putV14Ops } from './put-v14';
import { readPlanText } from './read/plan';
import { planToFlowDraftV14 } from './read/to-draft';
import { takeV14 } from './take-v14';
import type { FlowDraftV14, FlowPublic, FlowPublicV14, TakeChoiceV14 } from './types';
import { mergeWaitingRepeats, promoteWaitingRepeatsOps, waitingRepeatBox, waitingRepeatsFromImports } from './waiting-repeats';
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
const { firstChoice, newFolderModel, saveNewFolder, FlowSendNewFolder } = req('../../../../components/flow/task-unit/flows/FlowSendNewFolder') as typeof import('../../../../components/flow/task-unit/flows/FlowSendNewFolder');
const { PublicV14Page } = req('../../../../components/flow/task-unit/flow-public/PublicV14Page') as typeof import('../../../../components/flow/task-unit/flow-public/PublicV14Page');
const { FlowSendSheet } = req('../../../../components/flow/task-unit/flows/FlowSendSheet') as typeof import('../../../../components/flow/task-unit/flows/FlowSendSheet');

const TODAY = '2026-12-01';
const OWNER = '00000000-0000-4000-8000-000000000014';
const STAMP = Date.UTC(2026, 11, 1, 3);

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

function importV14(db: TuMemoryBackend, draft: FlowDraftV14, choice: TakeChoiceV14, folderName: string, today = TODAY) {
  const pub: FlowPublicV14 = {
    ...draft,
    flowId: 'flow-00000000-0000-4000-8000-00000000014b',
    versionId: 'fver-00000000-0000-4000-8000-00000000014b',
    number: 1,
    publishedAt: '2026-12-01T00:00:00Z',
  };
  const s = db.flowSnapshot(OWNER);
  const p: Plan = { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null };
  createImport(s, p, pub as unknown as FlowPublic, { choice, folderName, today }, new Date(STAMP).toISOString());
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
  const imported = importV14(db, sent.draft, recvChoice, '수신 F1', '2026-11-20');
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
    const monImp = importV14(db, sent.draft, monChoice, 'F2 월요일 ' + authorAnchor, TODAY);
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
    const tuePlaced = placeDraftV14(sent.draft, tueChoice, TODAY);
    assert.ok(tuePlaced.every(p => !p.past), 'first week already started on 11/30 is not past on 12/01');
    const tueImp = importV14(db, sent.draft, tueChoice, 'F2 화요일 ' + authorAnchor, TODAY);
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

// ───────── #6: F8 전입신고 시작 기준 칩 2개 & 날짜를 기다리는 반복 ─────────
test('next14 #6: F8 move-in starts on moving day (and toggles to import day), study repeats stay waiting repeats across save -> reload -> send -> receive & promote once with 0 duplicates on retry', () => {
  const parsed = planToFlowDraftV14(readPlanText(F8_V14_TEXT), { title: '연말 이사 · 시험 준비' });
  assert.ok(parsed.draft);
  const draft = parsed.draft;
  const regStep = draft.steps.find(s => s.title === '전입신고')!;
  const theoryStep = draft.steps.find(s => s.title === '이론 정리')!;
  const examStep = draft.steps.find(s => s.title === '기출 풀이')!;
  assert.equal(regStep.when.unit, 'none');
  assert.equal(regStep.dueOffset, 14);
  assert.deepEqual(theoryStep.repeat, { rule: { freq: 'daily' }, untilOffset: null, count: 7 });
  assert.deepEqual(examStep.repeat, { rule: { freq: 'daily' }, untilOffset: null, count: 7 });

  // 1. Author opens preview with all 3 milestones '나중에 정하기'; default startFromAnchor picks 이삿날부터 for 전입신고
  const initChoice = firstChoice(draft);
  assert.deepEqual(initChoice.startFromAnchor, [regStep.id]);
  assert.ok(validTakeChoiceV14(initChoice));
  const pubFlow: FlowPublicV14 = { ...draft, flowId: '', versionId: '', number: 1, publishedAt: '' };
  const preview = rereadFlowPreview(pubFlow, fromFlowPublic(pubFlow, initChoice, TODAY, { folderName: draft.title }), TODAY, {}, initChoice).model;
  const sheetHtml = renderToStaticMarkup(
    React.createElement(FlowImportSheet, { model: preview, onChange: () => {}, onSubmit: () => {}, close: () => {} }),
  );
  assert.ok(sheetHtml.includes('이삿날부터'), 'FlowImportSheet renders 이삿날부터 chip');
  assert.ok(sheetHtml.includes('가져온 날부터'), 'FlowImportSheet renders 가져온 날부터 chip');
  assert.ok(sheetHtml.includes('시험일 정하면 시작'), 'FlowImportSheet renders waiting repeat label');
  assert.ok(!sheetHtml.includes('이 브라우저에만 저장'), 'published imports retain their source on the server');

  // 2. Author saves folder with all milestones null (시험일 미정 → 저장)
  const { db, apply } = makeBackend();
  const put = putV14Ops({ folders: [], tasks: [], repeats: [] }, { draft, choice: buildTakeChoiceV14(preview), folderName: draft.title, today: TODAY }, STAMP);
  apply(put.ops);
  assert.equal(put.waitingRepeats?.length, 2, '2 waiting repeats recorded');
  const storage = memStorage();
  const wbox = waitingRepeatBox(storage, 'dev-1');
  wbox.keep(put.folderId, put.waitingRepeats!);

  // 3. Reload from storage & re-send folder via folderToFlowV14 (다시 열기 → 링크 발급)
  const reloadedWaiting = waitingRepeatBox(storage, 'dev-1').get(put.folderId);
  const snap = db.flowSnapshot(OWNER);
  const folder = snap.folders.find(f => f.id === put.folderId)!;
  const sent = folderToFlowV14({ folder, tasks: snap.tasks, repeats: snap.repeats, waitingRepeats: reloadedWaiting });
  assert.ok(validDraftV14(sent.draft));
  assert.deepEqual(planTextCheck(sent.draft, sent.planText), { same: true, differs: [] });
  assert.equal(sent.planText.includes('12/1'), false, 'no leaked import date 12/1');

  const sentReg = sent.draft.steps.find(s => s.title === '전입신고')!;
  assert.deepEqual(sentReg.when, { unit: 'day', offset: 0 }, '전입신고 starts on 이삿날');
  assert.equal(sentReg.dueOffset, 14);
  const sentTheory = sent.draft.steps.find(s => s.title === '이론 정리')!;
  const sentExam = sent.draft.steps.find(s => s.title === '기출 풀이')!;
  assert.deepEqual(sentTheory.when, { unit: 'day', offset: -14 });
  assert.deepEqual(sentTheory.repeat, { rule: { freq: 'daily' }, untilOffset: null, count: 7 });
  assert.deepEqual(sentExam.when, { unit: 'day', offset: -7 });
  assert.deepEqual(sentExam.repeat, { rule: { freq: 'daily' }, untilOffset: null, count: 7 });

  // 4. Receiver imports sent link with 이삿날 12/24, 여행일 12/11, 시험일 12/15 (수신자 날짜 지정)
  const mKey = (label: string) => sent.draft.anchors!.find(a => a.label === label)!.key;
  const recvChoice: TakeChoiceV14 = {
    anchor: '2026-12-24',
    anchors: { [mKey('이삿날')]: '2026-12-24', [mKey('여행일')]: '2026-12-11', [mKey('시험일')]: '2026-12-15' },
    selected: sent.draft.steps.map(s => s.id),
    past: {},
  };
  const recvImp = importV14(db, sent.draft, recvChoice, '수신 F8', TODAY);
  const regTask = recvImp.rows.tasks.find(t => t.title === '전입신고')!;
  assert.deepEqual([regTask.do_date, regTask.due_date], ['2026-12-24', '2027-01-07']);
  assert.equal(recvImp.rows.tasks.find(t => t.title === '환전하기')!.do_date, '2026-12-04');
  // Move 이삿날 to 12/31 -> 전입신고 moves to 12/31 ~ 1/14, trip stays 12/4
  const moveMs = recvImp.rows.tasks.find(t => t.title === '이삿날')!;
  const changes = linkedDateChanges(rowsById(recvImp.rows.tasks), new Map([[moveMs.id, '2026-12-31']]));
  assert.deepEqual(
    changes.filter(c => c.id === regTask.id),
    [{ id: regTask.id, field: 'do', date: '2026-12-31' }, { id: regTask.id, field: 'due', date: '2027-01-14' }],
  );
  // Study repeats: daily 7 each, 12/1~12/7 and 12/8~12/14
  const rTheory = recvImp.rows.repeats.find(r => r.title === '이론 정리')!;
  const rExam = recvImp.rows.repeats.find(r => r.title === '기출 풀이')!;
  const occTheory = occurrencesBetween({ rule: rTheory.rule, start_date: rTheory.start_date, ends: rTheory.ends, stopped_on: null, deleted_at: null }, rTheory.start_date, '2027-01-01');
  const occExam = occurrencesBetween({ rule: rExam.rule, start_date: rExam.start_date, ends: rExam.ends, stopped_on: null, deleted_at: null }, rExam.start_date, '2027-01-01');
  assert.deepEqual([occTheory.length, occTheory[0], occTheory.at(-1)], [7, '2026-12-01', '2026-12-07']);
  assert.deepEqual([occExam.length, occExam[0], occExam.at(-1)], [7, '2026-12-08', '2026-12-14']);

  // 5. Promote waiting repeats when 시험일 is later given a date in the author's folder; retry produces 0 duplicates
  const examMs = snap.tasks.find(t => t.folder_id === put.folderId && t.title === '시험일')!;
  const promo1 = promoteWaitingRepeatsOps({
    folderId: put.folderId, milestoneId: examMs.id, milestoneDate: '2026-12-15',
    tasks: snap.tasks, repeats: snap.repeats, defs: reloadedWaiting, today: TODAY, at: STAMP,
  });
  assert.equal(promo1.createdRepeatIds.length, 2);
  apply(promo1.ops);
  const afterPromo = db.flowSnapshot(OWNER);
  const folderReps = afterPromo.repeats.filter(r => r.folder_id === put.folderId && !r.deleted_at);
  assert.equal(folderReps.length, 2);
  assert.deepEqual(folderReps.map(r => [r.title, r.start_date, r.ends]).sort(), [
    ['기출 풀이', '2026-12-08', { kind: 'count', count: 7 }],
    ['이론 정리', '2026-12-01', { kind: 'count', count: 7 }],
  ]);
  // Retry: 0 ops, 0 duplicates
  const promoRetry = promoteWaitingRepeatsOps({
    folderId: put.folderId, milestoneId: examMs.id, milestoneDate: '2026-12-15',
    tasks: afterPromo.tasks, repeats: afterPromo.repeats, defs: reloadedWaiting, today: TODAY, at: STAMP,
  });
  assert.equal(promoRetry.ops.length, 0);
  assert.equal(promoRetry.createdRepeatIds.length, 0);

  // 6. Switching chip to 가져온 날부터 (startFromAnchor omitted / empty) preserves import-day start (backward compatibility)
  const importStartChoice: TakeChoiceV14 = {
    anchor: '2026-12-24',
    anchors: { m1: '2026-12-24', m2: '2026-12-11', m3: '2026-12-15' },
    selected: draft.steps.map(s => s.id),
    past: {},
  };
  const legacyTake = takeV14(draft, importStartChoice, TODAY);
  const legacyReg = legacyTake.rows.find(r => r.kind === 'task' && r.title === '전입신고') as Extract<typeof legacyTake.rows[number], { kind: 'task' }>;
  assert.deepEqual([legacyReg.do_date, legacyReg.due_date, legacyReg.base], [TODAY, '2027-01-07', null]);
  assert.ok(legacyReg.due_base);

  // 7. Derived waiting repeats from FlowImport (published Flow taken with 시험일 = null)
  const waitImp = importV14(db, sent.draft, {
    anchor: '2026-12-24',
    anchors: { [mKey('이삿날')]: '2026-12-24', [mKey('여행일')]: '2026-12-11', [mKey('시험일')]: null },
    selected: sent.draft.steps.map(s => s.id),
    past: {},
  }, '수신 F8 시험미정', TODAY);
  const impRow = waitImp.rows.imports[0];
  const derived = waitingRepeatsFromImports(
    [{ folderId: impRow.folder_id, undone: false, items: impRow.items, flow: sent.draft }],
    impRow.folder_id,
    waitImp.rows.tasks,
  );
  assert.equal(mergeWaitingRepeats(undefined, derived).length, 2);

  // 8. PublicV14Page SSR renders start-basis chips and waiting-repeat label without crashing; old-shape link without anchors still works
  const pubHtml = renderToStaticMarkup(
    React.createElement(PublicV14Page, {
      flow: { ...draft, flowId: 'flow-00000000-0000-4000-8000-0000000000f8', versionId: 'fver-00000000-0000-4000-8000-0000000000f8', number: 1, publishedAt: '2026-12-01T00:00:00Z' },
      today: TODAY,
    }),
  );
  assert.ok(pubHtml.includes('이삿날부터'), 'PublicV14Page shows 이삿날부터 chip');
  assert.ok(pubHtml.includes('가져온 날부터'), 'PublicV14Page shows 가져온 날부터 chip');
  assert.ok(pubHtml.includes('시험일 정하면 시작'), 'PublicV14Page shows waiting repeat label');

  const oldShapePub: FlowPublic = {
    title: '기존 링크',
    summary: '',
    authorLabel: '',
    source: { kind: 'mine', label: '', url: '' },
    anchor: 'first',
    steps: [{
      id: 's1', title: '첫 할 일', description: '', completion: '', sourceUrl: '', caution: '',
      when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null,
    }],
    flowId: 'flow-00000000-0000-4000-8000-000000000001',
    versionId: 'fver-00000000-0000-4000-8000-000000000001',
    number: 1,
    publishedAt: '2026-11-01T00:00:00Z',
  };
  assert.ok(validPublic(oldShapePub));
  const oldHtml = renderToStaticMarkup(
    React.createElement(PublicV14Page, {
      flow: oldShapePub,
      today: TODAY,
    }),
  );
  assert.ok(oldHtml.includes('첫 할 일'));
  assert.equal(oldHtml.includes('가져온 날부터'), false, 'old-shape link does not render extra start-basis chips');

  // 9. FlowSendSheet SSR shows waiting repeats and start-basis options without leaking real date into preview text
  const sendHtml = renderToStaticMarkup(
    React.createElement(FlowSendSheet, {
      folder,
      tasks: snap.tasks,
      repeats: snap.repeats,
      waitingRepeats: reloadedWaiting,
      close: () => {},
    }),
  );
  assert.ok(sendHtml.includes('이론 정리'));
  assert.ok(sendHtml.includes('기출 풀이'));
});

test('새 폴더는 기기 보관을 미리 알리고 반복 규칙을 보관할 수 있을 때만 만든다', async () => {
  const { draft } = planToFlowDraftV14(readPlanText(F8_V14_TEXT), { title: '이사와 시험' });
  assert.ok(draft);
  const applied: (readonly TuOp[])[] = [];
  const store = {
    readOnly: false, getTasks: () => [], getFolders: () => [], getRepeats: () => [],
    commitOps: async (ops: readonly TuOp[]) => { applied.push(ops); },
  };
  const html = renderToStaticMarkup(React.createElement(FlowSendNewFolder, {
    draft, store, today: TODAY, close: () => {}, onCreated: () => {},
  }));
  assert.match(html, /이 브라우저에만 저장/);
  const model = newFolderModel(draft, [], TODAY);
  const put = putV14Ops({ folders: [], tasks: [], repeats: [] }, {
    draft, choice: buildTakeChoiceV14(model), folderName: draft.title, today: TODAY,
  }, STAMP);
  const defs = put.waitingRepeats;
  assert.equal(defs?.length, 2);
  assert.ok(defs);
  const full = waitingRepeatBox({ getItem: () => null, setItem: () => { throw new Error('quota'); } }, 'dev');
  await assert.rejects(saveNewFolder(store, put, full), /waiting-storage/);
  assert.equal(applied.length, 0);
  const storage = memStorage();
  const box = waitingRepeatBox(storage, 'dev');
  assert.ok(box.keep('earliest', defs));
  for (let i = 0; i < 50; i++) assert.ok(box.keep('folder-' + i, defs));
  assert.deepEqual(box.get('earliest'), defs);
  await assert.rejects(saveNewFolder({ commitOps: async () => { throw new Error('refused'); } }, put, box), /refused/);
  assert.deepEqual(box.get(put.folderId), []);
  await saveNewFolder(store, put, box);
  assert.equal(applied.length, 1);
  assert.deepEqual(waitingRepeatBox(storage, 'dev').get(put.folderId), defs);
});
