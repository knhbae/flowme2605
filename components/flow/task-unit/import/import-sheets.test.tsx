import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FlowImportSheet } from './FlowImportSheet';
import { PasteImportSheet } from './PasteImportSheet';
import { ExtraLinesSheet } from './ExtraLinesSheet';
import { DropMilestoneSheet, SplitTwoSheet } from './LimitResolveSheet';
import { InlineCheckResolver, PostImportCheckSheet, PostImportToast } from './PostImportCheck';
import { evaluateLimits, refreshPreviewModel, type ImportPreviewModel } from './preview-model';

Object.assign(globalThis, { React });
const noop = () => {};
const render = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");

function sampleFlowModel(): ImportPreviewModel {
  const milestones = [
    { key: 'move', label: '이삿날', date: '2026-12-24', dependentCount: 12, pastCount: 2 },
    { key: 'balance', label: '잔금일', date: null, dependentCount: 6, pastCount: 0 },
  ];
  const sections = [
    { key: 'pack', label: '짐', lineCount: 7 },
    { key: 'doc', label: '서류', lineCount: 6 },
    { key: 'home', label: '새집', lineCount: 5 },
  ];
  const fixedDates = [
    { lineId: 'fx1', title: '종합소득세', rawDate: '5/31', year: 2027, month: 5, day: 31, date: '2027-05-31', yearFarReason: null },
    { lineId: 'fx2', title: '관리비 정산', rawDate: '12/12', year: 2026, month: 12, day: 12, date: '2026-12-12', yearFarReason: null },
  ];
  const lines = Array.from({ length: 18 }, (_, i) => ({
    id: `l-${i}`,
    title: `단계 ${i + 1}`,
    date: '2026-12-10',
    dueDate: null,
    linkTag: '이사 2주 전',
    anchorKey: i < 12 ? 'move' : 'balance',
    checks: [],
    memoCount: 0,
    checked: false,
    wasPast: i < 2,
  }));
  return refreshPreviewModel({
    mode: 'flow',
    sourceTitle: '이사',
    rawLineCount: 18,
    today: '2026-12-03',
    folder: { id: null, name: '이사', color: 'amber', isNew: true },
    milestones,
    sections,
    fixedDates,
    lines,
    skippedLines: [],
    memoLines: [],
    importCheckedAsDone: false,
    limit: evaluateLimits({ folder: { id: null, name: '이사', isNew: true }, sourceTitle: '이사', milestones, sections, lines }),
  });
}

test('M3 ① FlowImportSheet renders milestones, past fold note, 나중에 정하기, fixed year chips, section summary, and pinned footer', () => {
  const markup = render(
    React.createElement(FlowImportSheet, {
      model: sampleFlowModel(),
      onChange: noop,
      onSubmit: noop,
      close: noop,
    }),
  );

  for (const expected of [
    "'이사' 가져오기",
    '기준 날 2',
    '이삿날',
    '12/24 목',
    '지난 날짜 2개 · 오늘로 넣어요',
    '단계 1 지난 일 처리',
    '단계 2 지난 일 처리',
    '원래 날짜로',
    '오늘로',
    '끝낸 걸로',
    '빼고 넣기',
    '잔금일',
    '나중에 정하기',
    '따라오는 할 일 6개는 날짜를 기다려요',
    '날짜가 박힌 일 2',
    '5/31 종합소득세',
    '2027',
    '묶음 3',
    '짐 7 · 서류 6 · 새집 5',
    '할 일 18개',
    '폴더 바꾸기',
    '18개 넣기',
    'aria-label="닫기"',
    'data-imp14-foot=""',
  ]) {
    assert.ok(markup.includes(expected), `expected "${expected}" in FlowImportSheet`);
  }
  assert.doesNotMatch(markup, />닫기<\/button>/, 'PARTS-RULES v1.3: no text 닫기 button');
});

test('M3 ② & v1.4 A ① PasteImportSheet renders 2-line rows, due date, memo count, link tag, dotted 확인, ✕, and 그 밖에', () => {
  const model = refreshPreviewModel({
    mode: 'paste',
    sourceTitle: '아기 맞이',
    rawLineCount: 11,
    today: '2026-12-03',
    folder: { id: 'baby', name: '아기 맞이', color: 'pink' },
    milestones: [],
    sections: [],
    fixedDates: [],
    lines: [
      {
        id: 'p1',
        title: '첫만남이용권 신청',
        date: '2027-01-02',
        dueDate: '2027-01-31',
        linkTag: null,
        checks: [],
        memoCount: 2,
        checked: false,
      },
      {
        id: 'p2',
        title: '아동수당 신청',
        date: '2026-12-03',
        dueDate: '2026-12-19',
        linkTag: null,
        checks: [],
        memoCount: 1,
        checked: true,
        pulledToTodayNote: '시작 11/20이 지나서 오늘로 넣어요',
      },
      {
        id: 'p3',
        title: '산후도우미 신청',
        date: '2027-01-29',
        dueDate: null,
        linkTag: '출산 예정일 40일 전',
        checks: [{ code: 'typo', reason: "'젼'을 '전'으로 읽음" }],
        memoCount: 0,
        checked: false,
      },
    ],
    skippedLines: [{ id: 's1', raw: '03:20 신청 방법 설명', reason: '시간 표시' }],
    memoLines: [{ id: 'm1', raw: 'https://example.go.kr/apply', targetLineId: 'p1', targetTitle: '첫만남이용권 신청', isLink: true }],
    importCheckedAsDone: false,
    limit: evaluateLimits({
      folder: { id: 'baby', name: '아기 맞이' },
      sourceTitle: '아기 맞이',
      milestones: [],
      sections: [],
      lines: [],
    }),
  });

  const markup = render(
    React.createElement(PasteImportSheet, {
      model,
      onChange: noop,
      onSubmit: noop,
      close: noop,
    }),
  );

  for (const expected of [
    '11줄을 붙였어요',
    '할 일 3개',
    '아기 맞이',
    '첫만남이용권 신청',
    '마감 1/31 일',
    '메모 2',
    '시작 11/20이 지나서 오늘로 넣어요',
    '출산 예정일 40일 전',
    '확인',
    '그 밖에',
    '메모로 붙인 줄 1',
    '안 넣은 줄 1',
    '보기',
    '✔ 표시 1줄',
    '끝낸 걸로 넣기',
    '3개 넣기',
  ]) {
    assert.ok(markup.includes(expected), `expected "${expected}" in PasteImportSheet`);
  }
});

test('v1.4 A ② ExtraLinesSheet renders [넣기] for skipped lines and [할 일로] for memo-attached lines', () => {
  const markup = render(
    React.createElement(ExtraLinesSheet, {
      skippedLines: [
        { id: 's1', raw: '03:20 신청 방법 설명', reason: '시간 표시' },
        { id: 's2', raw: '※ 문의: 129 (빈 줄 뒤 맨 끝)', reason: '끝의 ※ 문의' },
      ],
      memoLines: [
        { id: 'm1', raw: '※ 주민센터 방문 시 신분증 지참', targetLineId: 'p1', targetTitle: '첫만남이용권 신청' },
        { id: 'm2', raw: 'https://example.go.kr/apply', targetLineId: 'p1', targetTitle: '첫만남이용권 신청', isLink: true },
      ],
      onRestoreSkipped: noop,
      onPromoteMemo: noop,
      close: noop,
    }),
  );

  for (const expected of [
    '안 넣은 줄 2',
    '03:20 신청 방법 설명',
    '넣기',
    '메모로 붙인 줄 2',
    '→ 첫만남이용권 신청의 메모(링크)',
    '할 일로',
  ]) {
    assert.ok(markup.includes(expected), `expected "${expected}" in ExtraLinesSheet`);
  }
});

test('M3 ⑧ & v1.4 C ⑦·⑧·⑨·⑩ Limit sheets render warning, drop-milestone picker, split-two cards, and 500+ line trimming', () => {
  const fourMsModel = refreshPreviewModel({
    mode: 'paste',
    sourceTitle: '중1 1학기',
    rawLineCount: 102,
    flowShapeDetected: true,
    today: '2026-12-03',
    folder: { id: null, name: '중1 1학기', color: 'slate', isNew: true },
    milestones: [
      { key: 'm1', label: '개학', date: '2027-03-02', dependentCount: 31 },
      { key: 'm2', label: '중간고사', date: '2027-04-26', dependentCount: 22 },
      { key: 'm3', label: '기말고사', date: '2027-06-28', dependentCount: 26 },
      { key: 'm4', label: '방학식', date: '2027-07-16', dependentCount: 7 },
    ],
    sections: ['국어', '영어', '수학', '과학', '사회', '역사', '도덕', '정보', '기말 대비'].map((label, i) => ({
      key: `s${i}`,
      label,
      lineCount: 10,
    })),
    fixedDates: [
      { lineId: 'fx1', title: '동아리 신청', rawDate: '3/5', year: 2028, month: 3, day: 5, date: '2028-03-05', yearFarReason: '기말고사와 8개월 떨어져 있어요' },
    ],
    lines: [],
    skippedLines: [],
    memoLines: [],
    importCheckedAsDone: false,
    limit: evaluateLimits({ folder: { id: null, name: '중1 1학기' }, sourceTitle: '중1 1학기', milestones: [], sections: [], lines: [] }),
  });

  const warnHtml = render(
    React.createElement(PasteImportSheet, { model: fourMsModel, onChange: noop, onSubmit: noop, close: noop }),
  );
  for (const expected of [
    '기준 날이 4개예요',
    '하나 빼기',
    '둘로 나누기',
    "묶음이 9개예요. '기말 대비'는 머리줄로 넣어요.",
    '기말고사와 8개월 떨어져 있어요',
    'disabled=""',
  ]) {
    assert.ok(warnHtml.includes(expected), `expected "${expected}" in 4-milestone paste sheet`);
  }

  const dropHtml = render(
    React.createElement(DropMilestoneSheet, { model: fourMsModel, onConfirmDrop: noop, close: noop }),
  );
  for (const expected of ['뺄 기준 날 고르기', '기대는 줄 7', '지금 센 날짜로 박아 넣어요']) {
    assert.ok(dropHtml.includes(expected), `expected "${expected}" in DropMilestoneSheet`);
  }

  const splitHtml = render(
    React.createElement(SplitTwoSheet, { model: fourMsModel, onConfirmSplit: noop, close: noop }),
  );
  for (const expected of ['둘로 나눠 넣기', '새 폴더 ① 중1 1학기', '새 폴더 ② 중1 1학기 방학', '폴더 2개']) {
    assert.ok(splitHtml.includes(expected), `expected "${expected}" in SplitTwoSheet`);
  }

  const lines612Model = refreshPreviewModel({
    mode: 'paste',
    sourceTitle: '고3 수능 대비',
    rawLineCount: 612,
    flowShapeDetected: true,
    today: '2026-12-03',
    folder: { id: null, name: '고3 수능 대비', color: 'slate', isNew: true },
    milestones: [{ key: 'csat', label: '수능', date: '2027-11-18', dependentCount: 612 }],
    sections: [
      { key: 'kor', label: '국어', lineCount: 120 },
      { key: 'eng', label: '영어', lineCount: 110 },
      { key: 'math', label: '수학', lineCount: 140 },
      { key: 'sci', label: '과학', lineCount: 90 },
      { key: 'soc', label: '사회', lineCount: 80 },
      { key: 'past', label: '기출 모음', lineCount: 72 },
    ],
    lines: [],
    fixedDates: [],
    skippedLines: [],
    memoLines: [],
    importCheckedAsDone: false,
    limit: evaluateLimits({ folder: { id: null, name: '고3 수능 대비' }, sourceTitle: '고3 수능 대비', milestones: [], sections: [], lines: [] }),
  });

  const bigHtml = render(
    React.createElement(PasteImportSheet, { model: lines612Model, onChange: noop, onSubmit: noop, close: noop }),
  );
  for (const expected of ['612줄을 붙였어요', '612줄이에요', '✕를 누르면 빼요', '120줄', 'disabled=""']) {
    assert.ok(bigHtml.includes(expected), `expected "${expected}" in 612-line sheet`);
  }

  const bigSplitHtml = render(
    React.createElement(SplitTwoSheet, { model: lines612Model, onConfirmSplit: noop, close: noop }),
  );
  for (const expected of ['새 폴더 ① 고3 수능 대비', '새 폴더 ② 고3 수능 대비 2', '할 일 370개', '할 일 242개', '서로 잇지 않아']) {
    assert.ok(bigSplitHtml.includes(expected), `expected "${expected}" in 612-line SplitTwoSheet`);
  }
});

test('M3 ④·⑤·⑥·⑦·⑩ PostImportToast, PostImportCheckSheet, and InlineCheckResolver render exact copy and controls', () => {
  const toastHtml = render(
    React.createElement(PostImportToast, {
      summary: { insertedCount: 9, checkCount: 2, undatedCount: 4 },
      onOpenCheck: noop,
      onUndo: noop,
    }),
  );
  for (const expected of ['9개를 넣었어요 · 확인할 것 2', '날짜 없는 4개', '확인하기', '되돌리기']) {
    assert.ok(toastHtml.includes(expected), `expected "${expected}" in PostImportToast`);
  }

  const checkSheetHtml = render(
    React.createElement(PostImportCheckSheet, {
      insertedCount: 9,
      folderName: '이사',
      today: '2026-12-03',
      checks: [
        { taskId: 't1', title: '관리사무소 방문', date: '2026-12-05', check: { code: 'ampm', reason: '오전/오후 확인', hour: 3 } },
        { taskId: 't2', title: '이사 업체 견적 받기', date: '2026-12-03', check: { code: 'duplicate', reason: '비슷한 일', existingTitle: '이사 업체 견적 받기', existingMeta: '12/3 목 · 이사 3주 전' } },
      ],
      undated: [
        { taskId: 'u1', title: '커튼 치수 재기' },
        { taskId: 'u2', title: '화분 옮길 상자 구하기' },
      ],
      onMoveAllUndatedToday: noop,
      close: noop,
    }),
  );
  for (const expected of [
    '넣은 것 확인',
    '확인할 것 2',
    '오전 3시',
    '오후 3시',
    '방금 넣은 것 지우기',
    '둘 다 두기',
    '날짜 없는 2개',
    '모두 오늘로',
    '날짜 정하기',
  ]) {
    assert.ok(checkSheetHtml.includes(expected), `expected "${expected}" in PostImportCheckSheet`);
  }

  const ampmInline = render(
    React.createElement(InlineCheckResolver, {
      taskId: 't1',
      today: '2026-12-03',
      defaultOpen: true,
      check: { code: 'ampm', reason: '오전/오후 확인', hour: 3 },
    }),
  );
  assert.ok(ampmInline.includes('3시 · 오전/오후 확인'));
  assert.ok(ampmInline.includes('오전 3시') && ampmInline.includes('오후 3시'));

  const dupInline = render(
    React.createElement(InlineCheckResolver, {
      taskId: 't2',
      today: '2026-12-03',
      defaultOpen: true,
      check: { code: 'duplicate', reason: '비슷한 일', existingTitle: '이사 업체 견적 받기', existingMeta: '12/3 목 · 이사 3주 전' },
    }),
  );
  assert.ok(dupInline.includes('비슷한 일 확인'));
  assert.ok(dupInline.includes('방금 넣은 것 지우기') && dupInline.includes('둘 다 두기'));

  const noBaseInline = render(
    React.createElement(InlineCheckResolver, {
      taskId: 't3',
      today: '2026-12-03',
      defaultOpen: true,
      check: { code: 'no-base', reason: '기준을 못 찾았어요', rawExpr: '전날' },
    }),
  );
  assert.ok(noBaseInline.includes('기준을 못 찾았어요'));
  assert.ok(noBaseInline.includes('날짜 정하기') && noBaseInline.includes('날짜 없이 두기'));
});

test('import-v14.css follows PARTS-RULES v1.3: scrollable sbody, pinned sfoot, 44px targets, and no invented colors', () => {
  const css = fs.readFileSync(path.join(__dirname, 'import-v14.css'), 'utf8');
  assert.match(css, /\.tuImp14-sbody\s*\{[^}]*overflow-y:\s*auto;/);
  assert.match(css, /\.tuImp14-sfoot\s*\{[^}]*flex:\s*none;/);
  assert.match(css, /\.tuImp14-btn\s*\{[^}]*height:\s*44px;/);
  assert.match(css, /\.tuImp14-x\s*\{[^}]*width:\s*44px;\s*height:\s*44px;/);
  assert.match(css, /@media\s*\(prefers-color-scheme:\s*dark\)/);
  assert.match(css, /var\(--v4-bg/);
  assert.match(css, /var\(--v4-acc/);
});

test('next14c #3: inline FlowImportSheet renders body only (no nested dialog/close) while modal keeps one shell, and omitted past line updates counts', () => {
  const model = sampleFlowModel();
  const inlineHtml = render(
    React.createElement(FlowImportSheet, {
      model,
      onChange: noop,
      onSubmit: noop,
      close: noop,
      presentation: 'inline',
    }),
  );
  assert.doesNotMatch(inlineHtml, /role="dialog"/, 'inline form has no nested dialog');
  assert.doesNotMatch(inlineHtml, /aria-label="닫기"/, 'inline form has no second close button');
  assert.doesNotMatch(inlineHtml, /tuImp14-handle/, 'inline form has no second handle');
  assert.match(inlineHtml, /data-v4-sheet-inline="import-flow-v14"/);
  assert.match(inlineHtml, /data-imp14-submit="">18개 넣기</);

  const modalHtml = render(
    React.createElement(FlowImportSheet, {
      model,
      onChange: noop,
      onSubmit: noop,
      close: noop,
      presentation: 'modal',
    }),
  );
  assert.equal((modalHtml.match(/role="dialog"/g) ?? []).length, 1);
  assert.equal((modalHtml.match(/aria-label="닫기"/g) ?? []).length, 1);

  const omittedModel = refreshPreviewModel({
    ...model,
    lines: model.lines.map((l, i) => (i === 0 ? { ...l, pastChoice: { action: 'omit' } } : l)),
  });
  assert.equal(omittedModel.limit.activeLineCount, 17);
  const omitHtml = render(
    React.createElement(FlowImportSheet, {
      model: omittedModel,
      onChange: noop,
      onSubmit: noop,
      close: noop,
      presentation: 'inline',
    }),
  );
  assert.ok(omitHtml.includes('할 일 17개'), 'footer reflects omitted past line');
  assert.ok(omitHtml.includes('17개 넣기'), 'submit button reflects omitted past line');
  assert.ok(omitHtml.includes('단계 1 지난 일 처리'), 'omitted past line stays selectable to change mind');
});
