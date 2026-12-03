import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlowPublic, FlowStep } from '../../../../lib/flow/task-unit/flow/types';
import { V14_UI } from '../v14-flag';
import {
  applyDropMilestone,
  applyFixedYearChange,
  buildPostImportNotice,
  buildSplitTwoPlan,
  buildTakeChoiceV14,
  canSubmitImport,
  CHECK_CODES,
  evaluateLimits,
  evaluateYearFar,
  formatDemotedSectionsNotice,
  fromFlowPublic,
  fromPastedText,
  IMPORT_LIMITS,
  promoteMemoLine,
  refreshPreviewModel,
  restoreSkippedLine,
  toggleLineRemoved,
  toggleSectionRemoved,
  updateMilestoneDate,
  type ImportPreviewModel,
  type PreviewLine,
  type PreviewMilestone,
  type PreviewSection,
} from './preview-model';

const TODAY = '2026-12-03';

function makeStep(id: string, title: string, offset: number, unit: FlowStep['when']['unit'] = 'day'): FlowStep {
  return {
    id,
    title,
    description: '',
    completion: '',
    sourceUrl: '',
    caution: '',
    when: { unit, offset },
    time: null,
    dueOffset: null,
    subchecks: [],
    repeat: null,
  };
}

function makeFlow(steps: FlowStep[], extra?: Record<string, unknown>): FlowPublic {
  return {
    flowId: 'flow-00000000-0000-4000-8000-000000000001',
    versionId: 'fver-00000000-0000-4000-8000-000000000002',
    number: 1,
    publishedAt: '2026-12-01T00:00:00Z',
    title: '이사',
    summary: '이삿날 준비',
    authorLabel: '합성 작성자',
    anchor: 'last',
    source: { kind: 'mine', label: '', url: '' },
    steps,
    ...extra,
  };
}

function makeBaseModel(overrides: Partial<ImportPreviewModel> = {}): ImportPreviewModel {
  const milestones: PreviewMilestone[] = overrides.milestones ?? [
    { key: 'm1', label: '이삿날', date: '2026-12-24', dependentCount: 6, pastCount: 2 },
  ];
  const sections: PreviewSection[] = overrides.sections ?? [];
  const lines: PreviewLine[] = overrides.lines ?? [
    { id: 'l1', title: '짐 싸기', date: '2026-12-10', dueDate: null, linkTag: '이사 2주 전', anchorKey: 'm1', checks: [], memoCount: 0, checked: false },
  ];
  const base: ImportPreviewModel = {
    mode: 'flow',
    sourceTitle: '이사',
    rawLineCount: lines.length,
    today: TODAY,
    folder: { id: null, name: '이사', color: 'amber', isNew: true },
    milestones,
    sections,
    fixedDates: [],
    lines,
    skippedLines: [],
    memoLines: [],
    importCheckedAsDone: false,
    limit: evaluateLimits({ folder: { id: null, name: '이사', isNew: true }, sourceTitle: '이사', milestones, sections, lines }),
    ...overrides,
  };
  return refreshPreviewModel(base, overrides.limit?.resolution);
}

test('V14_UI is on (v1.4 ON build, 12/3) and CHECK_CODES matches TECH-DESIGN §1-5', () => {
  assert.equal(V14_UI, true);
  assert.deepEqual([...CHECK_CODES], [
    'no-base',
    'near-name',
    'ampm',
    'unreadable',
    'multiple-dates',
    'duplicate',
    'checkmark',
    'year-far',
    'typo',
    'weekday-mismatch',
  ]);
});

test('fromFlowPublic adapter: milestones, past count, undated milestone, fixed dates, and TakeChoiceV14', () => {
  const flow = makeFlow(
    [
      makeStep('s1', '이사 업체 알아보기', -35), // 2026-11-19 (past vs 2026-12-03)
      makeStep('s2', '포장 상자 주문', -28), // 2026-11-26 (past vs 2026-12-03)
      makeStep('s3', '버릴 짐 정리', -14), // 2026-12-10
      makeStep('s4', '이삿날', 0),
    ],
    {
      anchors: [
        { key: 'move', label: '이삿날' },
        { key: 'balance', label: '잔금일' },
      ],
      sections: [
        { key: 'pack', label: '짐' },
        { key: 'doc', label: '서류' },
      ],
    },
  );
  // Assign sectionKey/anchorKey and one fixed step
  (flow.steps[0] as unknown as Record<string, unknown>).anchorKey = 'move';
  (flow.steps[0] as unknown as Record<string, unknown>).sectionKey = 'pack';
  (flow.steps[1] as unknown as Record<string, unknown>).anchorKey = 'move';
  (flow.steps[1] as unknown as Record<string, unknown>).sectionKey = 'pack';
  (flow.steps[2] as unknown as Record<string, unknown>).anchorKey = 'balance';
  (flow.steps[2] as unknown as Record<string, unknown>).sectionKey = 'doc';
  // int-v14: a year-less 'MM-DD' is placed by rule '라' (flow/place-v14): no 묶음 → the first milestone (move, 12/24); the
  // nearest linked step above on it (s2, 28 days before) says 'before' → 2026-03-31, 268 days off → 'year-far'. A day written
  // with its year is kept as written and never gets 'year-far' (as the paste parser reads it).
  (flow.steps[3] as unknown as Record<string, unknown>).when = { unit: 'fixed', offset: 0, date: '03-31' };

  const model = fromFlowPublic(
    flow,
    {
      anchor: '2026-12-24',
      selected: flow.steps.map((s) => s.id),
      past: {},
      anchors: { move: '2026-12-24', balance: null },
    },
    TODAY,
    { folderName: '이사' },
  );

  assert.equal(model.mode, 'flow');
  assert.equal(model.milestones.length, 2);
  assert.equal(model.milestones[0].date, '2026-12-24');
  assert.equal(model.milestones[0].pastCount, 2);
  assert.equal(model.milestones[0].dependentCount, 2);
  assert.equal(model.milestones[1].date, null);
  assert.equal(model.milestones[1].dependentCount, 1);
  assert.equal(model.sections.length, 2);
  assert.equal(model.fixedDates.length, 1);
  assert.equal(model.fixedDates[0].date, '2026-03-31');
  assert.ok(model.fixedDates[0].yearFarReason, '2026-03-31 is >6 months from 2026-12-24');
  assert.deepEqual(model.lines[3].checks.map((c) => c.code), ['year-far']);
  assert.equal(model.lines[2].date, null, 'balance has no date yet: its step waits');
  assert.equal(model.lines[0].linkTag, '이사 5주 전');

  // Undated milestone ('나중에 정하기') still allows submitting!
  const submit = canSubmitImport(model);
  assert.equal(submit.enabled, true);
  assert.equal(submit.primaryLabel, '4개 넣기');

  const choiceOut = buildTakeChoiceV14(model);
  assert.deepEqual(choiceOut.anchors, { move: '2026-12-24', balance: null });
  assert.equal(choiceOut.selected.length, 4);
});

test('fromPastedText (parser): memos (※ and URL), trailing ※ after blank line skipped, ✔ checked lines', () => {
  const raw = [
    '첫만남이용권 신청',
    '※ 주민센터 방문 시 신분증 지참',
    'https://example.go.kr/apply',
    '✔ 준비물 챙기기',
    '03:20 신청 방법 설명',
    '05:10 서류 준비 순서',
    '구독·좋아요 부탁드려요',
    '#출산지원 #육아',
    '',
    '※ 문의: 129',
  ].join('\n');

  const model = fromPastedText(raw, {
    today: TODAY,
    folder: { id: 'f1', name: '아기 맞이', color: 'pink' },
  });

  assert.equal(model.mode, 'paste');
  assert.equal(model.lines.length, 2);
  assert.equal(model.lines[0].title, '첫만남이용권 신청');
  assert.equal(model.lines[0].memoCount, 2);
  assert.equal(model.lines[1].title, '준비물 챙기기');
  assert.equal(model.lines[1].checked, true);
  assert.deepEqual(model.lines[1].checks.map((c) => c.code), ['checkmark']);
  assert.equal(model.memoLines.length, 2);
  assert.equal(model.memoLines[1].isLink, true);
  // the parser drops clock lines only when two or more start with a clock (one '9:30 병원' is a time)
  assert.deepEqual(model.skippedLines.map((s) => s.reason), ['시간 표시', '시간 표시', '구독 안내', '해시태그', '끝의 ※ 안내']);
  assert.equal(model.skippedLines[4].raw, '※ 문의: 129');
});

test('limit evaluation: 4+ milestones blocks until resolved; 9+ sections demotes without blocking', () => {
  const fourMs: PreviewMilestone[] = [
    { key: 'm1', label: '개학', date: '2027-03-02', dependentCount: 31 },
    { key: 'm2', label: '중간고사', date: '2027-04-26', dependentCount: 22 },
    { key: 'm3', label: '기말고사', date: '2027-06-28', dependentCount: 26 },
    { key: 'm4', label: '방학식', date: '2027-07-16', dependentCount: 7 },
  ];
  const nineSections: PreviewSection[] = [
    '국어', '영어', '수학', '과학', '사회', '역사', '도덕', '정보', '기말 대비',
  ].map((label, i) => ({ key: `sec-${i}`, label, lineCount: 10 }));

  // 3 milestones + 9 sections → NOT blocked; 9th section demoted to heading
  const okModel = makeBaseModel({
    milestones: fourMs.slice(0, 3),
    sections: nineSections,
    lines: [],
  });
  assert.equal(okModel.limit.milestoneExceeded, false);
  assert.equal(okModel.limit.sectionExceeded, true);
  assert.equal(okModel.limit.demotedSections.length, 1);
  assert.equal(okModel.limit.demotedSections[0].label, '기말 대비');
  assert.equal(okModel.limit.blocking, null);
  assert.equal(canSubmitImport(okModel).enabled, true);
  assert.equal(
    formatDemotedSectionsNotice(okModel.limit.demotedSections, okModel.limit.sectionCount),
    "묶음이 9개예요. '기말 대비'는 머리줄로 넣어요.",
  );

  // 4 milestones → blocked until user picks 하나 빼기 or 둘로 나누기
  const blockedModel = makeBaseModel({
    milestones: fourMs,
    sections: nineSections,
    lines: [
      { id: 'a', title: '국어 1', date: '2027-03-09', dueDate: null, linkTag: '개학 1주 뒤', anchorKey: 'm1', checks: [], memoCount: 0, checked: false },
      { id: 'b', title: '방학 계획', date: '2027-07-09', dueDate: null, linkTag: '방학식 1주 전', anchorKey: 'm4', checks: [], memoCount: 0, checked: false },
    ],
  });
  assert.equal(blockedModel.limit.milestoneExceeded, true);
  assert.equal(blockedModel.limit.blocking, 'milestones');
  const blockedSubmit = canSubmitImport(blockedModel);
  assert.equal(blockedSubmit.enabled, false);
  assert.equal(blockedSubmit.reason, '이정표 4개를 어떻게 할지 고르면 넣을 수 있어요.');

  // §12 하나 빼기: 방학식(날짜 있음) 빼면 기대던 줄 b는 지금 센 날짜(2027-07-09)로 박히고 linkTag/anchorKey 풀림
  const afterDrop = applyDropMilestone(blockedModel, 'm4');
  assert.equal(afterDrop.milestones.length, 3);
  assert.equal(afterDrop.limit.blocking, null);
  const bLine = afterDrop.lines.find((l) => l.id === 'b')!;
  assert.equal(bLine.date, '2027-07-09');
  assert.equal(bLine.anchorKey, null);
  assert.equal(bLine.linkTag, null);
  assert.equal(bLine.checks.length, 0);
  assert.equal(canSubmitImport(afterDrop).enabled, true);

  // §12 하나 빼기(날짜 없는 이정표): 기대던 줄은 날짜 없음 + 'no-base' 확인
  const undatedMsModel = makeBaseModel({
    milestones: [
      ...fourMs.slice(0, 3),
      { key: 'm4', label: '방학식', date: null, dependentCount: 1 },
    ],
    lines: [
      { id: 'b', title: '방학 계획', date: null, dueDate: null, linkTag: '방학식 1주 전', anchorKey: 'm4', checks: [], memoCount: 0, checked: false },
    ],
  });
  const afterDropUndated = applyDropMilestone(undatedMsModel, 'm4');
  assert.equal(afterDropUndated.lines[0].date, null);
  assert.equal(afterDropUndated.lines[0].checks[0]?.code, 'no-base');

  // §12 둘로 나누기(이정표 4개): 넷째 이정표부터 ②로, 서로 잇지 않음
  const split = buildSplitTwoPlan(blockedModel);
  assert.equal(split.reason, 'milestones');
  assert.equal(split.folders[0].milestones.length, 3);
  assert.equal(split.folders[1].milestones.length, 1);
  assert.equal(split.folders[1].milestones[0].label, '방학식');
  assert.equal(split.folders[0].linkedToFirst, false);
  assert.equal(split.folders[1].linkedToFirst, false);

  const resolvedSplit = refreshPreviewModel(blockedModel, { kind: 'split-two' });
  const splitSubmit = canSubmitImport(resolvedSplit);
  assert.equal(splitSubmit.enabled, true);
  assert.equal(splitSubmit.primaryLabel, '2개 넣기 · 폴더 2개');
});

test('limit evaluation: 500+ lines blocks; removing sections under 500 or splitting two unblocks (§12 independent milestones)', () => {
  const sections: PreviewSection[] = [
    { key: 'kor', label: '국어', lineCount: 120 },
    { key: 'eng', label: '영어', lineCount: 110 },
    { key: 'math', label: '수학', lineCount: 140 },
    { key: 'sci', label: '과학', lineCount: 90 },
    { key: 'soc', label: '사회', lineCount: 80 },
    { key: 'past', label: '기출 모음', lineCount: 72 },
  ];
  const model = makeBaseModel({
    sourceTitle: '고3 수능 대비',
    folder: { id: null, name: '고3 수능 대비', color: 'slate', isNew: true },
    milestones: [{ key: 'csat', label: '수능', date: '2027-11-18', dependentCount: 612 }],
    sections,
    lines: [],
  });

  assert.equal(model.limit.activeLineCount, 612);
  assert.equal(model.limit.lineLimitExceeded, true);
  assert.equal(model.limit.blocking, 'lines');
  assert.equal(canSubmitImport(model).enabled, false);
  assert.equal(canSubmitImport(model).reason, '500줄 아래로 줄이거나 둘로 나누면 넣을 수 있어요.');

  // Removing 수학(140줄) brings total to 472 <= 500 → unblocks!
  const trimmed = toggleSectionRemoved(model, 'math');
  assert.equal(trimmed.limit.activeLineCount, 472);
  assert.equal(trimmed.limit.lineLimitExceeded, false);
  assert.equal(trimmed.limit.blocking, null);
  assert.equal(canSubmitImport(trimmed).enabled, true);
  assert.equal(canSubmitImport(trimmed).primaryLabel, '472개 넣기');

  // Splitting 612 lines into two folders between sections: 370 / 242, ② copies 수능 milestone without linking
  const split = buildSplitTwoPlan(model);
  assert.equal(split.reason, 'lines');
  assert.equal(split.folders[0].lineCount, 370);
  assert.equal(split.folders[1].lineCount, 242);
  assert.ok(split.folders[0].lineCount <= IMPORT_LIMITS.MAX_LINES);
  assert.ok(split.folders[1].lineCount <= IMPORT_LIMITS.MAX_LINES);
  assert.equal(split.folders[1].milestones[0]?.label, '수능');
  assert.equal(split.folders[1].milestones[0]?.date, '2027-11-18');
  assert.equal(split.folders[1].milestones[0]?.base, null);
  assert.equal(split.folders[1].linkedToFirst, false);

  const resolved = refreshPreviewModel(model, { kind: 'split-two' });
  assert.equal(canSubmitImport(resolved).enabled, true);
  assert.equal(canSubmitImport(resolved).primaryLabel, '612개 넣기 · 폴더 2개');
});

test('fixed date year change, year-far detection (>183 days), line removal, skipped restore, memo promote', () => {
  const ms: PreviewMilestone[] = [{ key: 'fin', label: '기말고사', date: '2027-06-28', dependentCount: 5 }];
  assert.ok(evaluateYearFar('2028-03-05', ms)?.far);
  assert.equal(evaluateYearFar('2027-03-05', ms), null);

  let model = makeBaseModel({
    milestones: ms,
    fixedDates: [
      {
        lineId: 'f1',
        title: '동아리 신청',
        rawDate: '3/5',
        year: 2028,
        month: 3,
        day: 5,
        date: '2028-03-05',
        yearFarReason: '기말고사와 8개월 떨어져 있어요',
      },
    ],
    lines: [
      { id: 'f1', title: '동아리 신청', date: '2028-03-05', dueDate: null, linkTag: null, checks: [{ code: 'year-far', reason: '기말고사와 8개월 떨어져 있어요' }], memoCount: 1, checked: false },
    ],
    skippedLines: [{ id: 'sk1', raw: '03:20 신청 방법 설명', reason: '시간 표시' }],
    memoLines: [{ id: 'mm1', raw: '※ 주민센터 방문 시 신분증 지참', targetLineId: 'f1', targetTitle: '동아리 신청' }],
  });

  // Changing year 2028 → 2027 clears year-far warning
  model = applyFixedYearChange(model, 'f1', 2027);
  assert.equal(model.fixedDates[0].date, '2027-03-05');
  assert.equal(model.fixedDates[0].yearFarReason, null);
  assert.equal(model.lines[0].checks.length, 0);

  // Restore skipped line & promote memo line
  model = restoreSkippedLine(model, 'sk1');
  assert.equal(model.limit.activeLineCount, 2);
  assert.equal(model.skippedLines[0].restored, true);

  model = promoteMemoLine(model, 'mm1');
  assert.equal(model.limit.activeLineCount, 3);
  assert.equal(model.lines[0].memoCount, 0);
  assert.equal(model.memoLines[0].promoted, true);

  // Removing all lines disables submit button
  for (const line of model.lines) {
    model = toggleLineRemoved(model, line.id);
  }
  assert.equal(model.limit.activeLineCount, 0);
  assert.equal(canSubmitImport(model).enabled, false);

  // Updating milestone date to null ('나중에 정하기') updates milestone
  const updatedMs = updateMilestoneDate(model, 'fin', null);
  assert.equal(updatedMs.milestones[0].date, null);
});

test('applyFixedYearChange clamps Feb 29 on non-leap years and keeps Feb 29 on leap years', () => {
  const model = makeBaseModel({
    milestones: [{ key: 'm1', label: '기준', date: '2028-03-01', dependentCount: 1 }],
    fixedDates: [
      { lineId: 'leap', title: '윤달 체크', rawDate: '2/29', year: 2028, month: 2, day: 29, date: '2028-02-29', yearFarReason: null },
    ],
    lines: [
      { id: 'leap', title: '윤달 체크', date: '2028-02-29', dueDate: null, linkTag: null, checks: [], memoCount: 0, checked: false },
    ],
  });
  const to2027 = applyFixedYearChange(model, 'leap', 2027);
  assert.equal(to2027.fixedDates[0].date, '2027-02-28');
  assert.equal(to2027.lines[0].date, '2027-02-28');
  const back2028 = applyFixedYearChange(to2027, 'leap', 2028);
  assert.equal(back2028.fixedDates[0].date, '2028-02-29');
});

test('canSubmitImport disables when folder name is blank', () => {
  const model = makeBaseModel({ folder: { id: null, name: '   ', isNew: true } });
  const res = canSubmitImport(model);
  assert.equal(res.enabled, false);
  assert.equal(res.reason, '넣을 폴더 이름을 정해 주세요.');
});

test('buildPostImportNotice builds exact two-line notice copy and actions (M3 ④)', () => {
  assert.deepEqual(
    buildPostImportNotice({ insertedCount: 9, checkCount: 2, undatedCount: 4 }),
    {
      primary: '9개를 넣었어요 · 확인할 것 2',
      secondary: '날짜 없는 4개',
      showCheckAction: true,
      showUndoAction: true,
    },
  );
  assert.deepEqual(
    buildPostImportNotice({ insertedCount: 5, checkCount: 1, undatedCount: 0 }),
    {
      primary: '5개를 넣었어요 · 확인할 것 1',
      secondary: null,
      showCheckAction: true,
      showUndoAction: true,
    },
  );
  assert.deepEqual(
    buildPostImportNotice({ insertedCount: 5, checkCount: 0, undatedCount: 3 }),
    {
      primary: '5개를 넣었어요',
      secondary: '날짜 없는 3개',
      showCheckAction: true,
      showUndoAction: true,
    },
  );
  assert.deepEqual(
    buildPostImportNotice({ insertedCount: 18, checkCount: 0, undatedCount: 0 }),
    {
      primary: '18개를 넣었어요',
      secondary: null,
      showCheckAction: false,
      showUndoAction: true,
    },
  );
});
