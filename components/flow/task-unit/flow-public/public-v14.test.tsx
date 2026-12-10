// Flow 보내기 F4 (FLOW-WRITE-SEND-PLAN-v2 §5-5, §2): 받는 사람 화면 v1.4 테스트.
// Synthetic fixtures only: 2 milestones (root + chained), 2 sections, 1 fixed date, 1 repeat, subchecks,
// turned-off memo/place/cost/link, undated step, and stray private fields.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  folderToFlowV14,
  planTextOf,
  type FlowSendRepeat,
  type FlowSendTask,
  type FolderToFlowInput,
} from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import {
  allowlistedDraftV14,
  buildPublicV14Calendar,
  buildPublicV14PlanText,
  buildPublicV14View,
} from '../../../../lib/flow/task-unit/flow/public-v14';
import type { FlowDraftV14, FlowPublic, FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { validPublicV14 } from '../../../../lib/flow/task-unit/server/flow-wire';
import { canonicalPublic } from './canonical';

const req = createRequire(__filename);
const cssProxy: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssProxy : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => {
  m.exports = cssProxy;
};
Object.assign(globalThis, { React });

const { PublicFlowPage } = req('./PublicFlowPage') as typeof import('./PublicFlowPage');
const { PublicV14Page, buildV14ImportHandoff } = req('./PublicV14Page') as typeof import('./PublicV14Page');

const TODAY = '2026-12-04';
const FOLDER_ID = 'folder-move-f4-001';
const USER_ID = 'user-secret-9999';
const FLOW_ID = 'flow-00000000-0000-4000-8000-0000000000f4';
const VERSION_ID = 'fver-00000000-0000-4000-8000-0000000000f4';

let seq = 0;
function mkTask(id: string, title: string, extra: Partial<FlowSendTask> = {}): FlowSendTask {
  seq += 1;
  return {
    id,
    folder_id: FOLDER_ID,
    parent_id: null,
    title,
    memo: null,
    sort_key: `k${String(seq).padStart(4, '0')}`,
    do_unit: 'none',
    do_date: null,
    do_time: null,
    due_date: null,
    deleted_at: null,
    own_values: {},
    repeat_from: null,
    ...extra,
  };
}

const day = (date: string, extra: Partial<FlowSendTask> = {}): Partial<FlowSendTask> => ({
  do_unit: 'day',
  do_date: date,
  ...extra,
});
const base = (id: string, months: number, days: number) => ({ id, gap: { months, days } });

function mkRepeat(
  id: string,
  title: string,
  rule: FlowSendRepeat['rule'],
  start: string,
  extra: Partial<FlowSendRepeat> = {},
): FlowSendRepeat {
  return {
    id,
    folder_id: FOLDER_ID,
    title,
    memo: null,
    time: null,
    checklist: [],
    rule,
    start_date: start,
    ends: { kind: 'none' },
    stopped_on: null,
    deleted_at: null,
    own_values: {},
    ...extra,
  };
}

/**
 * F1 folderToFlowV14 synthetic fixture:
 * - 2 milestones: 이삿날 (2026-12-20, real date must never leak) + 입주 청소 (chained -1d = 2026-12-19)
 * - 2 sections: 이사 전, 이사 후
 * - 1 fixed date: 관리비 정산 (12/15 -> fixed '12-15')
 * - 1 repeat: 화분 물 주기 (linked via linkFixed to 이삿날, weekly Tue/Thu)
 * - subchecks under 짐 싸기: 책 정리, 주방 정리
 * - 1 turned-off memo: '현관 비밀번호 1234*' (on 짐 싸기) + 1 turned-on memo: '구청 앱에서 신청하면 바로 나와요' (on 폐기물 스티커)
 * - turned-off place/cost/link (extras: false)
 * - 1 undated step: 새집 인테리어 아이디어 (when.unit: 'none')
 */
function buildSyntheticV14() {
  const input: FolderToFlowInput = {
    folder: {
      id: FOLDER_ID,
      title: '이사 준비',
      ext: {
        sections: [
          { key: 'sec-before', label: '이사 전' },
          { key: 'sec-after', label: '이사 후' },
        ],
      },
    },
    tasks: [
      mkTask('task-move-day', '이삿날', day('2026-12-20', { own_values: { milestone: true, section: 'sec-before' } })),
      mkTask('task-clean-ms', '입주 청소', day('2026-12-19', {
        own_values: { milestone: true, base: base('task-move-day', 0, -1), section: 'sec-before' },
      })),
      mkTask('task-pack', '짐 싸기', day('2026-12-06', {
        memo: '현관 비밀번호 1234*',
        own_values: {
          base: base('task-move-day', 0, -14),
          section: 'sec-before',
          place: '서초구 반포대로 123 102동',
          cost: '380,000원',
          links: [{ url: 'https://example.invalid/secret?token=CLEAN-778', label: '견적 링크' }],
        },
      })),
      mkTask('task-sub-1', '책 정리', { parent_id: 'task-pack', folder_id: null }),
      mkTask('task-sub-2', '주방 정리', { parent_id: 'task-pack', folder_id: null }),
      mkTask('task-sticker', '폐기물 스티커', day('2026-12-13', {
        memo: '구청 앱에서 신청하면 바로 나와요',
        own_values: { base: base('task-move-day', 0, -7), section: 'sec-before' },
      })),
      mkTask('task-fee', '관리비 정산', day('2026-12-15', {
        do_time: '10:00',
        own_values: { section: 'sec-before' },
      })),
      mkTask('task-addr', '전입신고', day('2026-12-21', {
        own_values: { base: base('task-move-day', 0, 1), section: 'sec-after' },
      })),
      mkTask('task-idea', '새집 인테리어 아이디어', {
        own_values: { section: 'sec-after' },
      }),
    ],
    repeats: [
      mkRepeat('rep-plant', '화분 물 주기', { freq: 'weekly', weekdays: [2, 4] }, '2026-12-13', {
        time: '08:00',
        ends: { kind: 'until', date: '2026-12-19' },
        own_values: { section: 'sec-before' },
      }),
    ],
  };

  const sent = folderToFlowV14(input, {
    memo: true,
    valuesOff: ['task-pack#memo'],
    extras: false,
    linkFixed: ['rep-plant'],
  });
  const pub: FlowPublicV14 = {
    ...sent.draft,
    flowId: FLOW_ID,
    versionId: VERSION_ID,
    number: 1,
    publishedAt: '2026-12-04T03:00:00Z',
  };
  return { input, sent, draft: sent.draft, pub };
}

function renderV14(props: import('./PublicV14Page').PublicV14PageProps): string {
  return renderToStaticMarkup(React.createElement(PublicV14Page, props)).replace(/<!-- -->/g, '');
}

const unfoldIcs = (text: string) => text.replaceAll('\r\n ', '');
const veventCount = (text: string) => (unfoldIcs(text).match(/BEGIN:VEVENT\r\n/g) ?? []).length;

test('v1.4 draft 세로 타임라인: 이정표·묶음·박힌 날짜·반복·하위 할 일이 보이고 별도 내 날짜 넣어 보기 상자가 없다', () => {
  const { draft, pub } = buildSyntheticV14();

  // PublicFlowPage routes v1.4 Flow to PublicV14Page
  const viaPublic = renderToStaticMarkup(
    React.createElement(PublicFlowPage, { flow: pub, config: null, today: TODAY }),
  ).replace(/<!-- -->/g, '');
  assert.match(viaPublic, /data-public-v14=""/);
  assert.doesNotMatch(viaPublic, /내 날짜 넣어 보기/, '별도 내 날짜 넣어 보기 상자 제거');
  assert.doesNotMatch(viaPublic, /data-public-try/);

  // Direct v1.4 draft render
  const html = renderV14({ flow: draft, today: TODAY });
  for (const text of [
    '이사 준비',
    '기준 날 2 · 묶음 2 · 할 일 6개',
    '이삿날',
    '입주 청소',
    '날짜 넣기',
    '나중에 정하기',
    '이사 전',
    '이사 후',
    '짐 싸기',
    '책 정리',
    '주방 정리',
    '폐기물 스티커',
    '구청 앱에서 신청하면 바로 나와요',
    '관리비 정산',
    '날짜 고정',
    '화분 물 주기',
    '반복 · 매주 화 목',
    '전입신고',
    '새집 인테리어 아이디어',
    'FlowMe로 가져오기',
    '내 캘린더에 넣기',
    '계획 글 복사',
  ]) {
    assert.ok(html.includes(text), `missing expected text: ${text}`);
  }
  // 바깥 연결 v1.2 버튼 순서 (phone, first visit): 내 캘린더에 넣기 first, then FlowMe로 가져오기, then 계획 글 복사
  assert.ok(html.indexOf('data-v14-ics-btn') < html.indexOf('data-v14-import-btn'));
  assert.ok(html.indexOf('data-v14-import-btn') < html.indexOf('data-v14-copy-btn'));
});

test('이정표에 날짜를 넣으면 이어진 단계·사슬 이정표 날짜가 맞게 계산되고, 비우면 나중에 정하기가 나온다', () => {
  const { draft } = buildSyntheticV14();
  const rootKey = draft.anchors!.find(a => !a.base)!.key;
  const chainedKey = draft.anchors!.find(a => !!a.base)!.key;

  // 1. 날짜 넣기: 2027-01-24 (일)
  const datedView = buildPublicV14View(draft, { [rootKey]: '2027-01-24' }, TODAY);
  const rootMs = datedView.milestones.find(m => m.key === rootKey)!;
  const chainedMs = datedView.milestones.find(m => m.key === chainedKey)!;
  assert.equal(rootMs.label, '이삿날');
  assert.equal(rootMs.date, '2027-01-24');
  assert.equal(rootMs.dateButtonLabel, '1/24 일');
  assert.equal(rootMs.isLater, false);
  // Chained milestone: 입주 청소 (이삿날 전날 = 2027-01-23 토)
  assert.equal(chainedMs.label, '입주 청소');
  assert.equal(chainedMs.date, '2027-01-23');
  assert.equal(chainedMs.dateButtonLabel, '1/23 토');

  const stepsByTitle = new Map(datedView.groups.flatMap(g => g.steps).map(st => [st.step.title, st]));
  assert.equal(stepsByTitle.get('짐 싸기')!.date, '2027-01-10');
  assert.equal(stepsByTitle.get('짐 싸기')!.dateLabel, '1/10 일');
  assert.equal(stepsByTitle.get('폐기물 스티커')!.date, '2027-01-17');
  // 화분 물 주기: 매주 화·목, span 1/17(일)~1/23(토) -> 첫 화요일인 2027-01-19
  assert.equal(stepsByTitle.get('화분 물 주기')!.date, '2027-01-19');
  assert.equal(stepsByTitle.get('전입신고')!.date, '2027-01-25');
  assert.equal(stepsByTitle.get('전입신고')!.dateLabel, '1/25 월');
  assert.equal(stepsByTitle.get('관리비 정산')!.fixed, true);
  assert.equal(stepsByTitle.get('관리비 정산')!.date, '2026-12-15');
  assert.equal(stepsByTitle.get('새집 인테리어 아이디어')!.date, null);

  const datedHtml = renderV14({ flow: draft, today: TODAY, initialDates: { [rootKey]: '2027-01-24' } });
  assert.ok(datedHtml.includes('1/24 일'), '이정표 버튼에 1/24 일 표시');
  assert.ok(datedHtml.includes('1/23 토'), '사슬 이정표 날짜 1/23 토 표시');
  assert.ok(datedHtml.includes('1/10 일'), '이어진 단계 짐 싸기 1/10 일 표시');
  assert.ok(datedHtml.includes('1/25 월'), '이어진 단계 전입신고 1/25 월 표시');
  assert.ok(datedHtml.includes('넣은 날짜는 나만 보여요'), '기기 전용 안내');
  assert.ok(!datedHtml.includes(`data-v14-ms-later="${rootKey}"`), '날짜를 넣으면 나중에 정하기가 사라짐');

  // 2. 날짜 비우기 (null) -> 나중에 정하기 복귀
  const clearedView = buildPublicV14View(draft, { [rootKey]: null }, TODAY);
  assert.equal(clearedView.milestones.find(m => m.key === rootKey)!.date, null);
  assert.equal(clearedView.milestones.find(m => m.key === rootKey)!.isLater, true);
  assert.equal(clearedView.milestones.find(m => m.key === chainedKey)!.date, null);
  const clearedByTitle = new Map(clearedView.groups.flatMap(g => g.steps).map(st => [st.step.title, st]));
  assert.equal(clearedByTitle.get('짐 싸기')!.date, null);
  assert.equal(clearedByTitle.get('전입신고')!.date, null);
  assert.equal(clearedByTitle.get('관리비 정산')!.date, '2026-12-15', '박힌 날짜는 유지');

  const clearedHtml = renderV14({
    flow: draft,
    today: TODAY,
    initialDates: { [rootKey]: null },
    initialEditingAnchor: rootKey,
  });
  assert.ok(clearedHtml.includes(`data-v14-ms-later="${rootKey}"`));
  assert.ok(clearedHtml.includes('나중에 정하기'));
  assert.ok(clearedHtml.includes('날짜 넣기'));
  assert.ok(clearedHtml.includes(`data-v14-ms-input="${rootKey}"`));
  assert.ok(clearedHtml.includes(`data-v14-ms-clear="${rootKey}"`));

  // 3. 독립 이정표 2개 중 1개만 넣었을 때: 넣은 쪽만 계산되고 비운 쪽은 나중에 정하기 & .ics 제외
  const twoRoots: FlowDraftV14 = {
    title: '결혼과 신혼여행',
    summary: '',
    authorLabel: '',
    source: { kind: 'mine', label: '', url: '' },
    anchor: 'first',
    anchors: [
      { key: 'm1', label: '결혼식' },
      { key: 'm2', label: '신혼여행 출발' },
    ],
    steps: [
      {
        id: 'step-1', title: '청첩장 발송', description: '', completion: '', sourceUrl: '', caution: '',
        when: { unit: 'day', offset: -30 }, time: null, dueOffset: null, subchecks: [], repeat: null, anchorKey: 'm1',
      },
      {
        id: 'step-2', title: '환전하기', description: '', completion: '', sourceUrl: '', caution: '',
        when: { unit: 'day', offset: -3 }, time: null, dueOffset: null, subchecks: [], repeat: null, anchorKey: 'm2',
      },
    ],
  };
  const partialView = buildPublicV14View(twoRoots, { m1: '2027-05-01', m2: null }, TODAY);
  assert.equal(partialView.groups[0].steps[0].date, '2027-04-01');
  assert.equal(partialView.groups[0].steps[1].date, null);
  assert.equal(partialView.groups[0].steps[1].waiting, true);
  const partialCal = buildPublicV14Calendar(twoRoots, { m1: '2027-05-01', m2: null }, TODAY);
  assert.equal(veventCount(partialCal.text), 1);
  assert.equal(partialCal.omittedUndated, 1);
  assert.equal(partialCal.omittedNotice, '1개는 날짜가 없어 빠져요');
});

test('.ics: 날짜가 있는 단계 수만큼 VEVENT가 생기고, 날짜 없는 단계 수 안내와 끈 메모 제외가 동작한다', () => {
  const { draft } = buildSyntheticV14();
  const rootKey = draft.anchors!.find(a => !a.base)!.key;

  // 1. 이정표 날짜를 아직 안 넣었을 때: 박힌 날짜 1개(관리비 정산)만 VEVENT, 나머지 5개는 빠짐
  const beforeCal = buildPublicV14Calendar(draft, { [rootKey]: null }, TODAY);
  assert.equal(beforeCal.datedSteps, 1);
  assert.equal(beforeCal.eventCount, 1);
  assert.equal(veventCount(beforeCal.text), 1);
  assert.equal(beforeCal.omittedUndated, 5);
  assert.equal(beforeCal.omittedNotice, '5개는 날짜가 없어 빠져요');

  const beforeHtml = renderV14({ flow: draft, today: TODAY });
  assert.ok(beforeHtml.includes('5개는 날짜가 없어 빠져요'));

  // 2. 이정표 날짜 2027-01-24 넣었을 때: 5개(짐 싸기, 폐기물 스티커, 관리비 정산, 화분 물 주기 반복, 전입신고) VEVENT, 날짜 없는 1개(새집 인테리어 아이디어) 빠짐
  const afterCal = buildPublicV14Calendar(draft, { [rootKey]: '2027-01-24' }, TODAY);
  assert.equal(afterCal.datedSteps, 5);
  assert.equal(afterCal.eventCount, 5);
  assert.equal(veventCount(afterCal.text), 5);
  assert.equal(afterCal.omittedUndated, 1);
  assert.equal(afterCal.omittedNotice, '1개는 날짜가 없어 빠져요');

  const unfolded = unfoldIcs(afterCal.text);
  assert.ok(unfolded.includes('SUMMARY:짐 싸기'));
  assert.ok(unfolded.includes('SUMMARY:폐기물 스티커'));
  assert.ok(unfolded.includes('SUMMARY:관리비 정산'));
  assert.ok(unfolded.includes('SUMMARY:화분 물 주기'));
  assert.ok(unfolded.includes('RRULE:FREQ=WEEKLY;BYDAY=TU,TH'));
  assert.ok(unfolded.includes('SUMMARY:전입신고'));
  assert.ok(!unfolded.includes('새집 인테리어 아이디어'), '날짜 없는 단계는 VEVENT에 들어가지 않음');
  assert.ok(unfolded.includes('구청 앱에서 신청하면 바로 나와요'), '켠 메모는 포함');
  assert.ok(!unfolded.includes('현관 비밀번호 1234*'), '끈 메모는 .ics에 들어가지 않음');
  assert.ok(afterCal.text.endsWith('\r\n'));
  assert.ok(afterCal.text.split('\r\n').every(line => Buffer.byteLength(line) <= 75), 'RFC5545 75-byte line folding');

  const afterHtml = renderV14({ flow: draft, today: TODAY, initialDates: { [rootKey]: '2027-01-24' } });
  assert.ok(afterHtml.includes('1개는 날짜가 없어 빠져요'));
});

test('계획 글 복사: F1 planText를 그대로 쓰고 복사 실패 시 F2 대체 상자(PlanCopyFallback)가 열린다', () => {
  const { draft, sent } = buildSyntheticV14();
  const planText = buildPublicV14PlanText(draft);
  assert.equal(planText, sent.planText);
  assert.equal(planText, planTextOf(draft));
  assert.ok(planText.includes('● 이사 준비'));
  assert.ok(planText.includes('구청 앱에서 신청하면 바로 나와요'));
  assert.ok(!planText.includes('현관 비밀번호 1234*'));

  const fallbackHtml = renderV14({ flow: draft, today: TODAY, initialSheet: 'copy-fallback' });
  assert.match(fallbackHtml, /data-flow-send-copy-fallback=""/);
  assert.match(fallbackHtml, /data-v4-sheet="public-v14-copy-fallback"/);
  assert.match(fallbackHtml, /<textarea[^>]*readonly=""[^>]*>● 이사 준비/i);
  assert.ok(!fallbackHtml.includes('현관 비밀번호 1234*'));
});

test('[FlowMe로 가져오기]: FlowImportSheet로 넘기는 개수·묶음·이정표 날짜가 draft와 정확히 같다', () => {
  const { draft, pub } = buildSyntheticV14();
  const rootKey = draft.anchors!.find(a => !a.base)!.key;

  const handoff = buildV14ImportHandoff(pub, { [rootKey]: '2027-01-24' }, TODAY);
  assert.equal(handoff.model.lines.length, draft.steps.length);
  assert.equal(handoff.model.limit.activeLineCount, draft.steps.length);
  assert.deepEqual(
    handoff.choice.selected,
    draft.steps.map(s => s.id),
  );
  assert.deepEqual(
    handoff.model.sections.map(s => ({ key: s.key, label: s.label, lineCount: s.lineCount })),
    draft.sections!.map(sec => ({
      key: sec.key,
      label: sec.label,
      lineCount: draft.steps.filter(st => st.sectionKey === sec.key).length,
    })),
  );
  const chainedKey = draft.anchors!.find(a => !!a.base)!.key;
  assert.deepEqual(handoff.choice.anchors, { [rootKey]: '2027-01-24' });
  assert.equal(handoff.model.milestones.find(m => m.key === rootKey)!.date, '2027-01-24');
  assert.equal(handoff.model.milestones.find(m => m.key === chainedKey)!.date, '2027-01-23');

  // Rendered FlowImportSheet inside PublicV14Page
  const sheetHtml = renderV14({
    flow: draft,
    today: TODAY,
    initialDates: { [rootKey]: '2027-01-24' },
    initialSheet: 'import',
  });
  assert.match(sheetHtml, /data-v4-sheet="import-flow-v14"/);
  assert.ok(sheetHtml.includes('1/24 일'), '이정표에 넣은 날짜가 FlowImportSheet로 전달됨');
  assert.ok(sheetHtml.includes('이사 전 4 · 이사 후 2'), '묶음 개수 일치');
  assert.match(sheetHtml, /data-imp14-submit="">6개 넣기</);
});

test('개인정보: 끈 메모·장소·비용·링크, 보낸 사람 실제 날짜, 할 일/폴더/사용자 id, 주입된 비공개 키가 어디에도 없다', () => {
  const { draft, pub } = buildSyntheticV14();
  const rootKey = draft.anchors!.find(a => !a.base)!.key;

  // Inject stray private properties to verify allowlist drops them unconditionally
  const tainted = {
    ...pub,
    privateMemo: '주입된 비공개 메모',
    userId: USER_ID,
    ownerId: USER_ID,
    folderId: FOLDER_ID,
    anchors: pub.anchors!.map(a => ({ ...a, date: '2026-12-20', taskId: 'task-move-day' })),
    steps: pub.steps.map(st => ({ ...st, memo: '주입된 개인 메모', taskId: 'task-pack', owner_id: USER_ID })),
  } as unknown as FlowPublicV14;

  const clean = allowlistedDraftV14(tainted);
  const htmlBefore = renderV14({ flow: tainted, today: TODAY });
  const htmlAfter = renderV14({ flow: tainted, today: TODAY, initialDates: { [rootKey]: '2027-01-24' } });
  const htmlFallback = renderV14({ flow: tainted, today: TODAY, initialSheet: 'copy-fallback' });
  const htmlImport = renderV14({ flow: tainted, today: TODAY, initialDates: { [rootKey]: '2027-01-24' }, initialSheet: 'import' });
  const icsBefore = buildPublicV14Calendar(tainted, { [rootKey]: null }, TODAY).text;
  const icsAfter = buildPublicV14Calendar(tainted, { [rootKey]: '2027-01-24' }, TODAY).text;
  const copied = buildPublicV14PlanText(tainted);
  const handoffJson = JSON.stringify(buildV14ImportHandoff(tainted, { [rootKey]: '2027-01-24' }, TODAY));

  const forbidden = [
    // 끈 메모·장소·비용·링크
    '현관 비밀번호 1234*',
    '반포대로',
    '380,000원',
    'CLEAN-778',
    '견적 링크',
    // 보낸 사람의 실제 이정표 날짜 (12/20, 12/19)
    '2026-12-20',
    '12/20',
    '2026-12-19',
    '12/19',
    // 할 일·반복·폴더·사용자 id
    FOLDER_ID,
    USER_ID,
    'task-move-day',
    'task-clean-ms',
    'task-pack',
    'task-sub-1',
    'task-sub-2',
    'task-sticker',
    'task-fee',
    'task-addr',
    'task-idea',
    'rep-plant',
    // 주입된 비공개 키 값
    '주입된 비공개 메모',
    '주입된 개인 메모',
  ];

  const outputs: [string, string][] = [
    ['allowlistedDraft', JSON.stringify(clean)],
    ['htmlBefore', htmlBefore],
    ['htmlAfter', htmlAfter],
    ['htmlFallback', htmlFallback],
    ['htmlImport', htmlImport],
    ['icsBefore', icsBefore],
    ['icsAfter', icsAfter],
    ['planText', copied],
    ['importHandoff', handoffJson],
  ];

  for (const [label, text] of outputs) {
    for (const secret of forbidden) {
      assert.equal(text.includes(secret), false, `${label} leaked forbidden string: ${secret}`);
    }
  }
  assert.equal(draft.steps.length, 6);
});

test('예전 형식 Flow는 ClassicFlowPage를 유지하고, canonicalPublic은 v1.4를 허용하되 비공개 키와 닫힌 게이트를 막는다', async () => {
  const { pub } = buildSyntheticV14();
  assert.equal(validPublicV14(pub), true);

  // Legacy FlowPublic still renders ClassicFlowPage
  const legacy: FlowPublic = {
    flowId: FLOW_ID,
    versionId: VERSION_ID,
    number: 1,
    publishedAt: '2026-12-01T00:00:00Z',
    title: '예전 이사 준비',
    summary: '',
    authorLabel: '합성 작성자',
    anchor: 'last',
    source: { kind: 'mine', label: '', url: '' },
    steps: [{
      id: 'step-1', title: '짐 싸기', description: '', completion: '', sourceUrl: '', caution: '',
      when: { unit: 'day', offset: -7 }, time: null, dueOffset: null, subchecks: [], repeat: null,
    }],
  };
  const legacyHtml = renderToStaticMarkup(
    React.createElement(PublicFlowPage, { flow: legacy, config: null, today: TODAY }),
  ).replace(/<!-- -->/g, '');
  assert.doesNotMatch(legacyHtml, /data-public-v14/);
  assert.ok(legacyHtml.includes('예전 이사 준비'));
  assert.ok(legacyHtml.includes('가져가기'));

  // canonicalPublic: approved gate accepts v1.4, rejects privateMemo, stays closed when gate is off
  const active = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved' };
  const noIncoming = async () => assert.fail('must not read headers');
  assert.deepEqual(await canonicalPublic(FLOW_ID, {}, active, noIncoming, async () => pub), { kind: 'page', flow: pub });
  assert.equal(await canonicalPublic(FLOW_ID, {}, { ...active, FLOWME_ALPHA_TU_PUBLIC: '' }, noIncoming, async () => pub), null);
  assert.equal(await canonicalPublic(FLOW_ID, {}, active, noIncoming, async () => ({ ...pub, privateMemo: '비밀' } as unknown as FlowPublicV14)), null);
});

test('첫 로드(TuApp, v4-parts) 정적 import 그래프 불변 · 기기 전용 상태(저장/전송 없음) · CSS 화면 기준', () => {
  const root = path.resolve(__dirname, '../../../..');
  const walkStatic = (entry: string) => {
    const seen = new Set<string>();
    const resolve = (from: string, spec: string) => {
      const basePath = path.resolve(path.dirname(from), spec);
      for (const c of [basePath, basePath + '.ts', basePath + '.tsx', path.join(basePath, 'index.ts'), path.join(basePath, 'index.tsx')]) {
        if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
      }
      return null;
    };
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
        if (/\.css$/.test(m[1])) continue;
        const next = resolve(file, m[1]);
        if (next) walk(next);
      }
    };
    walk(entry);
    return [...seen].map(f => path.relative(root, f).split(path.sep).join('/'));
  };

  const bannedOnFirstLoad = [
    'components/flow/task-unit/flow-public/PublicFlowPage.tsx',
    'components/flow/task-unit/flow-public/PublicV14Page.tsx',
    'lib/flow/task-unit/flow/public-v14.ts',
    'components/flow/task-unit/flows/PlanCopyFallback.tsx',
    'lib/flow/task-unit/flow/folder-to-flow.ts',
  ];
  for (const entry of [
    path.join(root, 'components/flow/task-unit/TuApp.tsx'),
    path.join(root, 'components/flow/task-unit/today/v4-parts.ts'),
  ]) {
    const files = walkStatic(entry);
    for (const f of bannedOnFirstLoad) {
      assert.equal(files.includes(f), false, `${entry} must not statically reach ${f}`);
    }
  }

  // PublicV14Page does not persist entered dates to storage or send them via fetch
  const pageSrc = fs.readFileSync(path.join(__dirname, 'PublicV14Page.tsx'), 'utf8');
  assert.doesNotMatch(pageSrc, /localStorage|sessionStorage|fetch\(/);

  // CSS screen criteria: 44px+ targets, no horizontal scroll, bottom padding, light+dark tokens, PC centered column
  const css = fs.readFileSync(path.join(__dirname, 'public-v14.module.css'), 'utf8');
  assert.match(css, /overflow-x:\s*clip/);
  assert.match(css, /@media\s*\(prefers-color-scheme:\s*dark\)/);
  assert.match(css, /@media\s*\(min-width:\s*1280px\)/);
  assert.match(css, /\.main\s*\{[^}]*padding-bottom:\s*calc\(148px/);
  assert.match(css, /\.msDateBtn\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.msClearBtn\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.btn\s*\{[^}]*min-height:\s*44px/);
});

test('next14c #5: 받는 화면 달력 파일이 날짜 없는 반복만 있어 0개면 안내 문구를 보여 준다', () => {
  const undatedRepeatV14: FlowDraftV14 = {
    title: '매일 루틴',
    summary: '',
    authorLabel: '',
    source: { kind: 'mine', label: '', url: '' },
    anchor: 'first',
    anchors: [{ key: 'm1', label: '시작일' }],
    steps: [
      {
        id: 'rep-1',
        title: '아침 스트레칭',
        description: '',
        completion: '',
        sourceUrl: '',
        caution: '',
        when: { unit: 'day', offset: 0 },
        anchorKey: 'm1',
        time: null,
        dueOffset: null,
        subchecks: [],
        repeat: { rule: { freq: 'daily' }, untilOffset: null, count: null },
      },
    ],
  };
  const cal = buildPublicV14Calendar(undatedRepeatV14, { m1: null }, TODAY);
  assert.equal(cal.eventCount, 0);
  assert.equal(cal.omittedNotice, '날짜가 정해진 일이 없어서 달력에 넣을 일정이 없어요');
  const html = renderV14({ flow: undatedRepeatV14, today: TODAY });
  assert.ok(html.includes('날짜가 정해진 일이 없어서 달력에 넣을 일정이 없어요'));
  assert.match(html, /disabled=""[^>]*data-v14-ics-btn=""/);

  // Classic OutputPreview (undated repeat-only Flow) and PublicPlanPage ics sheet also explain 0 calendar events with the same copy.
  const { OutputPreview } = req('./PublicFlowPage') as typeof import('./PublicFlowPage');
  const classicFlow: FlowPublic = {
    flowId: FLOW_ID, versionId: VERSION_ID, number: 1, publishedAt: '2026-12-04T00:00:00Z',
    title: '매일 루틴', summary: '', authorLabel: '', anchor: 'first', source: { kind: 'mine', label: '', url: '' },
    steps: [{
      id: 'rep-1', title: '아침 스트레칭', description: '', completion: '', sourceUrl: '', caution: '',
      when: { unit: 'none', offset: 0 }, time: null, dueOffset: null, subchecks: [],
      repeat: { rule: { freq: 'daily' }, untilOffset: null, count: null },
    }],
  };
  const outHtml = renderToStaticMarkup(React.createElement(OutputPreview, {
    format: 'calendar', flow: classicFlow, choice: { anchor: TODAY, selected: ['rep-1'], past: {} }, today: TODAY, back: () => {},
  })).replace(/<!-- -->/g, '');
  assert.ok(outHtml.includes('일정 0개'));
  assert.ok(outHtml.includes('날짜가 정해진 일이 없어서 달력에 넣을 일정이 없어요'));

  const planPageSrc = fs.readFileSync(path.join(__dirname, 'PublicPlanPage.tsx'), 'utf8');
  assert.match(planPageSrc, /!model\.calendarCount && <p[^>]*data-public-ics-empty="">날짜가 정해진 일이 없어서 달력에 넣을 일정이 없어요<\/p>/);
});

test('ux-eval 12/9 C-T21: 연도를 자판으로 치는 중(0002 → 0020 → 0202)에는 날짜가 정해지지 않고, 온전한 날짜만 바로 들어간다', () => {
  const { committableMilestoneDate } = req('./PublicV14Page') as typeof import('./PublicV14Page');
  for (const partial of ['', '0002-12-10', '0020-12-10', '0202-12-10', '1899-12-31', '2026-02-30', '2026-13-01', '202-12-10'])
    assert.equal(committableMilestoneDate(partial), false, partial);
  for (const whole of ['2026-12-10', '1900-01-01', '2028-02-29']) assert.equal(committableMilestoneDate(whole), true, whole);

  const src = fs.readFileSync(path.join(__dirname, 'PublicV14Page.tsx'), 'utf8');
  // The change handler keeps a partial year in the field and commits (and closes the picker) only for a whole date.
  assert.match(src, /setDraft\(next\);\s*if \(committableMilestoneDate\(next\)\) commit\(next\);/);
  assert.match(src, /onBlur=\{\(\) => \{\s*if \(!committableMilestoneDate\(draft\)\) setDraft\(value \?\? ''\);/);

  const { draft } = buildSyntheticV14();
  const rootKey = draft.anchors!.find(a => !a.base)!.key;
  const html = renderV14({ flow: draft, today: TODAY, initialDates: { [rootKey]: '2026-12-10' }, initialEditingAnchor: rootKey });
  assert.match(html, new RegExp(`data-v14-ms-input="${rootKey}" value="2026-12-10"`));
});
