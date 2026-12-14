// Flow 보내기 F2 (FLOW-WRITE-SEND-PLAN-v2 §5-1, §5-3, §5-4, §5-6): FlowSendSheet render, privacy, lazy boundary & CSS tokens.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { pastedV14Read } from '../../../../lib/flow/task-unit/flow/paste-v14';
import { newBatchId, newCmdId, newDeviceId } from '../../../../lib/flow/task-unit/model/ids';
import { createTuTasksHandler } from '../../../../lib/flow/task-unit/server/tasks-handler';
import { readTuReadGate, seriesWriteOpen } from '../../../../lib/flow/task-unit/server/read-gate';
import { TU_READ_LEVEL, isTuApplyResult } from '../../../../lib/flow/task-unit/model/wire';
import {
  folderToFlowV14,
  type FlowSendOrigin,
  type FlowSendRepeat,
  type FlowSendTask,
  type FolderToFlowInput,
  type FolderToFlowOptions,
} from '../../../../lib/flow/task-unit/flow/folder-to-flow';

const req = createRequire(__filename);
const cssProxy: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssProxy : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => {
  m.exports = cssProxy;
};
Object.assign(globalThis, { React });

const sendMod = req('./FlowSendSheet') as typeof import('./FlowSendSheet');
const { FlowSendSheet, buildSendPayload, copyPlanText, toggleKey } = sendMod;

// ───────── synthetic fixtures ─────────
const MOVE = 'folder-move-7f3a';
const OTHER = 'folder-other-91bc';

let seq = 0;
function mkTask(id: string, title: string, extra: Partial<FlowSendTask> = {}, folder = MOVE): FlowSendTask {
  seq += 1;
  return {
    id,
    folder_id: folder,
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
  folder = MOVE,
): FlowSendRepeat {
  return {
    id,
    folder_id: folder,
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

function moveFolder(): FolderToFlowInput {
  const tasks: FlowSendTask[] = [
    mkTask('task-move-day', '이삿날', day('2026-12-20', { own_values: { milestone: true, section: 'sec-before' } })),
    mkTask('task-contract', '계약일', day('2026-11-20', { own_values: { milestone: true, base: base('task-move-day', -1, 0) } })),
    mkTask('task-pack', '짐 싸기', day('2026-12-06', {
      memo: '현관 비밀번호 1234*',
      own_values: { base: base('task-move-day', 0, -14), section: 'sec-before', supplies: '박스 20개', duration: '이틀' },
    })),
    mkTask('task-tip', '폐기물 스티커', day('2026-12-13', {
      memo: '구청 앱에서 신청하면 바로 나와요',
      own_values: { base: base('task-move-day', 0, -7), section: 'sec-before' },
    })),
    mkTask('task-net', '인터넷 이전 신청', day('2026-12-06', {
      do_time: '10:00',
      own_values: { section: 'sec-before', place: '서울 서초구 반포대로 123 101동', cost: '33,000원' },
    })),
    mkTask('task-clean', '입주 청소', day('2026-12-19', {
      memo: '청소 업체 010-1234-5678 김사장',
      own_values: { section: 'sec-before', links: [{ url: 'https://example.com/quote?code=CLEAN-778', label: '청소 견적' }] },
    })),
    mkTask('task-addr', '전입신고 — 서초구 반포동 주민센터', day('2026-12-21', {
      own_values: { base: base('task-move-day', 0, 1), section: 'sec-after' },
    })),
    mkTask('task-agent', '강남 부동산 박실장 전화', day('2026-12-10', {
      own_values: { base: base('task-move-day', 0, -10), section: 'sec-before' },
    })),
    // Other folder rows: must never leak anywhere
    mkTask('task-other-ms', '수술일 서울병원', day('2026-12-13', { own_values: { milestone: true }, memo: '다른 폴더 비밀 메모' }), OTHER),
    mkTask('task-other', '다른 폴더 비밀 일정', day('2026-12-14'), OTHER),
  ];

  const repeats: FlowSendRepeat[] = [
    mkRepeat('rep-plant', '화분 물 주기', { freq: 'weekly', weekdays: [2, 4] }, '2026-12-01', {
      own_values: { section: 'sec-before' },
    }),
    mkRepeat('rep-other', '다른 폴더 반복 비밀', { freq: 'daily' }, '2026-12-01', {}, OTHER),
  ];

  const origin: FlowSendOrigin = {
    folderId: MOVE,
    undone: false,
    flow: {
      title: '이사 체크리스트',
      steps: [
        { id: 's1', title: '짐 싸기', description: '', completion: '', sourceUrl: '', caution: '', subchecks: [] },
        { id: 's2', title: '폐기물 스티커', description: '', completion: '', sourceUrl: '', caution: '', subchecks: [] },
        { id: 's3', title: '인터넷 이전 신청', description: '', completion: '', sourceUrl: '', caution: '', subchecks: [] },
        { id: 's4', title: '입주 청소', description: '', completion: '', sourceUrl: '', caution: '', subchecks: [] },
        { id: 's5', title: '전입신고', description: '', completion: '', sourceUrl: '', caution: '', subchecks: [] },
        { id: 's6', title: '이삿날', description: '', completion: '', sourceUrl: '', caution: '', subchecks: [] },
        { id: 's7', title: '화분 물 주기', description: '', completion: '', sourceUrl: '', caution: '', subchecks: [] },
      ],
    },
    items: [
      { id: 'task-move-day', kind: 'task', stepId: 's6', createdSeq: 1 },
      { id: 'task-pack', kind: 'task', stepId: 's1', createdSeq: 2 },
      { id: 'task-tip', kind: 'task', stepId: 's2', createdSeq: 3 },
      { id: 'task-net', kind: 'task', stepId: 's3', createdSeq: 4 },
      { id: 'task-clean', kind: 'task', stepId: 's4', createdSeq: 5 },
      { id: 'task-addr', kind: 'task', stepId: 's5', createdSeq: 6 },
      { id: 'rep-plant', kind: 'repeat', stepId: 's7', createdSeq: 7 },
    ],
  };

  return {
    folder: {
      id: MOVE,
      title: '이사 준비',
      ext: {
        sections: [
          { key: 'sec-before', label: '이사 전' },
          { key: 'sec-after', label: '이사 후' },
        ],
      },
    },
    tasks,
    repeats,
    imports: [origin],
  };
}

function jejuFolder(): FolderToFlowInput {
  const F = 'folder-jeju-22aa';
  return {
    folder: { id: F, title: '제주 3박 4일', ext: {} },
    tasks: [
      mkTask('j1', '공항 수속', day('2026-12-12'), F),
      mkTask('j2', '우도 배편', day('2026-12-13'), F),
      mkTask('j3', '렌터카 반납', day('2026-12-15'), F),
    ],
  };
}

function undatedFolder(): FolderToFlowInput {
  const F = 'folder-books-33bb';
  return {
    folder: { id: F, title: '읽고 싶은 책', ext: {} },
    tasks: [
      mkTask('b1', '코스모스 읽기', {}, F),
      mkTask('b2', '사피엔스 읽기', {}, F),
    ],
  };
}

function emptyFolder(): FolderToFlowInput {
  return {
    folder: { id: 'folder-empty-44cc', title: '빈 폴더', ext: {} },
    tasks: [],
  };
}

function renderSheet(
  input: FolderToFlowInput,
  opts: {
    initialOptions?: FolderToFlowOptions;
    initialSubSheet?: import('./FlowSendSheet').FlowSendSubSheet;
    onLegacyExport?: () => void;
    store?: import('./FlowSendNewFolder').NewFolderStore;
    today?: string;
  } = {},
) {
  return renderToStaticMarkup(
    React.createElement(FlowSendSheet, {
      folder: input.folder,
      tasks: input.tasks,
      repeats: input.repeats,
      imports: input.imports,
      sections: input.sections,
      origin: input.origin,
      onLegacyExport: opts.onLegacyExport,
      close: () => {},
      initialOptions: opts.initialOptions,
      initialSubSheet: opts.initialSubSheet,
      store: opts.store,
      today: opts.today,
    }),
  ).replace(/<!-- -->/g, '');
}

const tag = (html: string, attr: string) => html.match(new RegExp('<[^>]*' + attr + '[^>]*>'))?.[0] ?? '';

test('보내기 미리 보기에서 준비물과 원본의 주의가 보이고 개인 메모는 빠진다', () => {
  const task = mkTask('birth', '출생신고', { memo: '개인 메모', own_values: { supplies: '출생증명서' } });
  const input: FolderToFlowInput = {
    folder: { id: MOVE, title: '행정 절차' },
    tasks: [task],
    origin: { anchor: 'first', date: null, byTitle: new Map([[task.title, [{
      description: '', completion: '', sourceUrl: '', caution: '늦으면 과태료', when: { unit: 'none', offset: 0 },
    }]]]) },
  };
  const html = renderSheet(input);
  const preview = html.slice(html.indexOf('data-flow-send-receiver-preview'));
  assert.match(preview, /출생증명서/);
  assert.match(preview, /늦으면 과태료/);
  assert.doesNotMatch(preview, /개인 메모/);
  assert.doesNotMatch(renderSheet({ ...input, origin: null }), /늦으면 과태료/);
});

test('세 폴더 모양(이정표, 날짜만, 날짜 없음)과 빈 폴더에서 보내기 버튼 꺼짐', () => {
  // 1. 이정표 폴더
  const msHtml = renderSheet(moveFolder());
  assert.match(msHtml, /data-flow-send-shape="milestones"/);
  assert.match(msHtml, /기준 날 2/);
  assert.match(msHtml, /묶음 2/);
  assert.match(msHtml, /내가 쓰거나 고친 일 2/);
  assert.match(msHtml, /제목 고침/);
  assert.match(msHtml, /더한 일/);
  assert.doesNotMatch(msHtml, /data-flow-send-basis-section/);
  assert.ok(tag(msHtml, 'data-flow-send-link-btn').includes('disabled'), '링크 만들기 버튼은 F2에서 막혀 있음');
  assert.match(msHtml, /링크 보내기는 곧 열려요 · 지금은 계획 글 복사로 보낼 수 있어요/);
  assert.ok(!tag(msHtml, 'data-flow-send-copy-btn').includes('disabled'), '이정표 폴더에서는 계획 글 복사 활성화');

  // 2. 날짜만 있는 폴더 (이정표 없음 -> 날짜 기준 칩 3개)
  const datesHtml = renderSheet(jejuFolder());
  assert.match(datesHtml, /data-flow-send-shape="dates"/);
  assert.ok(tag(datesHtml, 'data-flow-send-basis="first"').includes('aria-pressed="true"'));
  assert.match(datesHtml, /첫날 기준/);
  assert.match(datesHtml, /마지막 날 기준/);
  assert.match(datesHtml, /날짜 없이 순서만/);
  assert.match(datesHtml, /data-flow-send-basis-label=""/);
  assert.ok(!tag(datesHtml, 'data-flow-send-copy-btn').includes('disabled'));

  // 3. 날짜 없는 폴더
  const undatedHtml = renderSheet(undatedFolder());
  assert.match(undatedHtml, /data-flow-send-shape="undated"/);
  assert.doesNotMatch(undatedHtml, /data-flow-send-basis-section/);
  assert.match(undatedHtml, /날짜 없는 일 2개/);
  assert.ok(!tag(undatedHtml, 'data-flow-send-copy-btn').includes('disabled'));

  // 4. 빈 폴더 -> 보내기 버튼 모두 꺼짐 + 안내 한 줄
  const emptyHtml = renderSheet(emptyFolder());
  assert.match(emptyHtml, /data-flow-send-shape="empty"/);
  assert.match(emptyHtml, /보낼 할 일이 아직 없어요\. 폴더에 할 일을 적고 다시 열어 주세요\./);
  assert.ok(tag(emptyHtml, 'data-flow-send-link-btn').includes('disabled'));
  assert.ok(tag(emptyHtml, 'data-flow-send-copy-btn').includes('disabled'));
  assert.ok(tag(emptyHtml, 'data-flow-send-more-btn').includes('disabled'));
});

test('내가 쓰거나 고친 일을 끄면 미리 보기와 개수가 즉시 바뀐다', () => {
  const input = moveFolder();
  const before = renderSheet(input);
  assert.match(before, /보낼 할 일 <b data-flow-send-total="">7개<\/b>/);
  assert.match(before, /받는 사람에게 이렇게 보여요/);
  const previewBefore = before.slice(before.indexOf('data-flow-send-receiver-preview'));
  assert.ok(previewBefore.includes('전입신고 — 서초구 반포동 주민센터'));
  assert.ok(previewBefore.includes('강남 부동산 박실장 전화'));

  const rowsOff = toggleKey(toggleKey([], 'task-addr'), 'task-agent');
  const after = renderSheet(input, { initialOptions: { rowsOff } });
  assert.match(after, /보낼 할 일 <b data-flow-send-total="">5개<\/b>/);
  assert.ok(tag(after, 'data-flow-send-row="task-addr"').includes('aria-checked="false"'));
  assert.ok(tag(after, 'data-flow-send-row="task-agent"').includes('aria-checked="false"'));
  const previewAfter = after.slice(after.indexOf('data-flow-send-receiver-preview'));
  assert.ok(!previewAfter.includes('반포동 주민센터'), '끈 줄은 받는 사람 미리 보기에서 빠짐');
  assert.ok(!previewAfter.includes('박실장'), '끈 줄은 받는 사람 미리 보기에서 빠짐');
});

test('메모·장소·비용·링크 스위치를 켜면 값이 든 줄이 펼쳐지고, 한 줄을 끄면 planText와 미리 보기에서 빠진다', async () => {
  const input = moveFolder();

  // 기본 꺼짐: 메모·장소 목록이 펼쳐지지 않음
  const closedHtml = renderSheet(input);
  assert.doesNotMatch(closedHtml, /data-flow-send-memo-list/);
  assert.doesNotMatch(closedHtml, /data-flow-send-extras-list/);

  // 메모 켜기 + 비밀번호 줄 1개만 끄기
  const memoOpts: FolderToFlowOptions = { memo: true, valuesOff: ['task-pack#memo'] };
  const openMemoHtml = renderSheet(input, { initialOptions: memoOpts });
  assert.match(openMemoHtml, /data-flow-send-memo-list=""/);
  assert.match(openMemoHtml, /data-flow-send-value="task-pack#memo"/);
  assert.match(openMemoHtml, /data-flow-send-value="task-tip#memo"/);

  const previewSection = openMemoHtml.slice(openMemoHtml.indexOf('data-flow-send-receiver-preview'));
  assert.ok(previewSection.includes('구청 앱에서 신청하면 바로 나와요'), '켠 메모는 미리 보기에 보임');
  assert.ok(!previewSection.includes('현관 비밀번호 1234*'), '끈 메모는 미리 보기에 없음');

  const res = folderToFlowV14(input, memoOpts);
  const copied: string[] = [];
  await copyPlanText(res, async t => {
    copied.push(t);
    return true;
  });
  assert.equal(copied.length, 1);
  assert.ok(copied[0].includes('구청 앱에서 신청하면 바로 나와요'));
  assert.ok(!copied[0].includes('현관 비밀번호 1234*'), '끈 메모는 planText에서 빠짐');

  // 장소·비용·링크 켜기 + 주소·링크 줄만 끄기
  const extraOpts: FolderToFlowOptions = {
    extras: true,
    valuesOff: ['task-net#place', 'task-clean#links'],
  };
  const openExtrasHtml = renderSheet(input, { initialOptions: extraOpts });
  assert.match(openExtrasHtml, /data-flow-send-extras-list=""/);
  assert.match(openExtrasHtml, /data-flow-send-value="task-net#place"/);
  assert.match(openExtrasHtml, /data-flow-send-value="task-net#cost"/);
  assert.match(openExtrasHtml, /data-flow-send-value="task-clean#links"/);
  const resExtras = folderToFlowV14(input, extraOpts);
  assert.ok(resExtras.planText.includes('33,000원'));
  assert.ok(!resExtras.planText.includes('반포대로'));
  assert.ok(!resExtras.planText.includes('CLEAN-778'));
});

test('±30일 안 박힌 날짜 경고와 [이정표에 잇기] 동작', () => {
  const input = moveFolder();
  const mainHtml = renderSheet(input);
  assert.match(mainHtml, /data-flow-send-pinwarn=""/);
  assert.match(mainHtml, /고정한 날짜 3개가 기준 날 앞뒤 30일 안에 있어요/);
  assert.match(mainHtml, /data-flow-send-open-link=""[^>]*>기준 날에 잇기</);

  // 잇기 시트 열었을 때: 잇기 추천 배지 + 이삿날에 잇기 버튼
  const linkSheetBefore = renderSheet(input, { initialSubSheet: 'link' });
  assert.match(linkSheetBefore, /data-flow-send-link-sheet=""/);
  assert.match(linkSheetBefore, /잇기 추천/);
  assert.match(linkSheetBefore, /data-flow-send-link-toggle="task-net"[^>]*>이삿날에 잇기</);

  // task-net(12/6)을 이삿날(12/20)에 이었을 때: linked +1, fixed -1, '이삿날 2주 전'으로 변환
  const linkedOpts: FolderToFlowOptions = { linkFixed: ['task-net'] };
  const linkSheetAfter = renderSheet(input, { initialOptions: linkedOpts, initialSubSheet: 'link' });
  assert.match(linkSheetAfter, /data-flow-send-link-toggle="task-net"[^>]*>잇기 취소</);
  assert.match(linkSheetAfter, /이삿날 2주 전/);

  const resBefore = folderToFlowV14(input, {});
  const resAfter = folderToFlowV14(input, linkedOpts);
  assert.equal(resAfter.counts.linked, resBefore.counts.linked + 1);
  assert.equal(resAfter.counts.fixed, resBefore.counts.fixed - 1);
  assert.equal(resAfter.counts.steps, resBefore.counts.steps);
  assert.ok(resAfter.planText.includes('이삿날 2주 전 10:00 인터넷 이전 신청'));
});

test('묶음 통째로 끄기: 묶음을 꺼도 스위치가 남아 다시 켤 수 있고, 미리 보기와 개수가 줄어든다', () => {
  const input = moveFolder();
  const offHtml = renderSheet(input, { initialOptions: { sectionsOff: ['sec-after'] } });
  assert.ok(tag(offHtml, 'data-flow-send-section="sec-after"').includes('aria-checked="false"'));
  assert.match(offHtml, /보낼 할 일 <b data-flow-send-total="">6개<\/b>/);
  const preview = offHtml.slice(offHtml.indexOf('data-flow-send-receiver-preview'));
  assert.ok(!preview.includes('이사 후'));
  assert.ok(!preview.includes('전입신고'));
});

test('공개 Flow는 보이지 않고, [다른 방법]에는 3개 선택지만 있다 (메뉴 3차 O2: 예전 방식으로 만들기 없음)', () => {
  const input = moveFolder();
  const mainHtml = renderSheet(input, { onLegacyExport: () => {} });
  assert.doesNotMatch(mainHtml, /공개 Flow/);
  assert.doesNotMatch(mainHtml, /공개로 올리기/);

  const moreHtml = renderSheet(input, { initialSubSheet: 'more', onLegacyExport: () => {} });
  assert.match(moreHtml, /data-flow-send-more-sheet=""/);
  assert.doesNotMatch(moreHtml, /공개 Flow/);
  assert.doesNotMatch(moreHtml, /공개로 올리기/);
  const methods = [...moreHtml.matchAll(/data-flow-send-method="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(methods, ['link', 'copy', 'new-folder']);
  assert.ok(tag(moreHtml, 'data-flow-send-method="link"').includes('disabled'), '링크로 보내기는 곧 열려요로 막힘');
  assert.ok(!tag(moreHtml, 'data-flow-send-method="copy"').includes('disabled'), '계획 글 복사는 지금 동작');
  assert.ok(tag(moreHtml, 'data-flow-send-method="new-folder"').includes('disabled'), '저장소(store)와 오늘 날짜 없이는 새 폴더 만들기가 막힘');
  assert.ok(!moreHtml.includes('data-flow-send-legacy') && !moreHtml.includes('예전 방식으로 만들기'));

  // F3: 내 저장소가 있으면 '이 Flow로 새 폴더 만들기'가 열린다. 링크는 계속 막힘, 비공개 초안 저장 버튼은 없음.
  const store = syntheticStore();
  const openHtml = renderSheet(input, { initialSubSheet: 'more', onLegacyExport: () => {}, store, today: '2026-12-04' });
  assert.ok(!tag(openHtml, 'data-flow-send-method="new-folder"').includes('disabled'), '새 폴더 만들기 열림');
  assert.ok(tag(openHtml, 'data-flow-send-method="link"').includes('disabled'), '링크 만들기는 계속 막힘');
  const newFolderButton = openHtml.slice(openHtml.indexOf('data-flow-send-method="new-folder"'));
  assert.match(newFolderButton.slice(0, newFolderButton.indexOf('</button>')), /이 Flow로 새 폴더 만들기/);
  assert.doesNotMatch(newFolderButton.slice(0, newFolderButton.indexOf('</button>')), /곧 열려요/);
  assert.doesNotMatch(openHtml, /비공개 초안|초안 저장/);
  const readOnlyHtml = renderSheet(input, { initialSubSheet: 'more', store: { ...store, readOnly: true }, today: '2026-12-04' });
  assert.ok(tag(readOnlyHtml, 'data-flow-send-method="new-folder"').includes('disabled'), '읽기 전용 탭에서는 막힘');
  // 그 시트: 가져오기 미리 보기(FlowImportSheet)가 F1 draft로 열린다
  const sheetHtml = renderSheet(input, { initialSubSheet: 'new-folder', store, today: '2026-12-04' });
  assert.match(sheetHtml, /data-v4-sheet="import-flow-v14"/);
  assert.match(sheetHtml, /data-imp14-milestone="[^"]+"/);
  assert.match(sheetHtml, /새 폴더 &#x27;이사 준비&#x27;에/);
  assert.match(sheetHtml, /data-imp14-submit="">\d+개 넣기</);
  assert.doesNotMatch(sheetHtml, /data-flow-send-more-sheet=""/);
});

function syntheticStore(folders: { id: string; title: string; parent_id: null; deleted_at: null }[] = []) {
  return {
    readOnly: false,
    getFolders: () => folders,
    getTasks: () => [],
    getRepeats: () => [],
    commitOps: async () => {},
  } as unknown as import('./FlowSendNewFolder').NewFolderStore;
}

test('next59: dated weekly paste respects the server series gate, without losing any step',async()=>{
  const {newPasteFolderModel,newFolderOps}=req('./FlowSendNewFolder') as typeof import('./FlowSendNewFolder');
  const text=`● QA1214 달리기 연습
이정표: 시작일
시작일 당일 출발 기록 확인
시작일 당일부터 매주 월 수 금 모의 달리기 (시작일 27일 뒤까지)
시작일 27일 뒤 모의 기록 비교`;
  const today='2026-12-14',draft=pastedV14Read(text).draft!;
  const model=newPasteFolderModel(text,draft,[],today);
  const dated={...model,milestones:model.milestones.map(m=>({...m,date:today}))};
  const store={getFolders:()=>[],getTasks:()=>[],getRepeats:()=>[]};
  const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_STAGE:'development',
    FLOWME_ALPHA_OLD_SCREEN:'closed',FLOWME_TU_MIN_READ:'4',FLOWME_TU_DATES_WRITE:'on',FLOWME_TU_FIELDS_WRITE:'on'};
  const enabled={...env,FLOWME_TU_SERIES_READ:'on',FLOWME_TU_SERIES_WRITE:'on'};
  const send=async(settings:typeof env,body:unknown)=>createTuTasksHandler(settings,async()=>{throw Error('external fetch');})(
    new Request('http://localhost:3104/api/alpha/tasks',{method:'POST',headers:{'Content-Type':'application/json',
      'x-flowme-tu-read':String(TU_READ_LEVEL),Authorization:'Bearer tu-local-fixture.00000000-0000-4000-8000-0000000000'+(settings===env?'59':'60')},body:JSON.stringify(body)}));
  for(const settings of [enabled,env]){
    assert.ok((await (await send(settings,{kind:'start'})).json()).ok);
    const seriesWrite=seriesWriteOpen(readTuReadGate(settings),TU_READ_LEVEL);
    if(!seriesWrite)assert.throws(()=>newFolderOps({...store,seriesWrite},draft,model,today),{reason:'series-off'});
    const {ops,stepRows}=newFolderOps({...store,seriesWrite},draft,dated,today);
    assert.equal(stepRows.size,3);
    const repeat=ops.find(o=>o.kind==='repeat.put')!;
    assert.deepEqual(repeat.row.rule,{freq:'weekly',weekdays:[1,3,5]});
    assert.equal(repeat.row.start_date,today);
    assert.deepEqual(repeat.row.ends,{kind:'until',date:'2027-01-10'});
    assert.equal(ops.some(o=>o.kind==='series.put'),seriesWrite);
    const body={kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,batchId:newBatchId(),deviceId:newDeviceId(),
      cursor:0,commands:[{cmdId:newCmdId(),ops}]}};
    if(seriesWrite){
      const refusal=await send(env,body);
      assert.equal(refusal.status,503);
      assert.equal(refusal.headers.get('X-FlowMe-TU-Gate'),'series-off');
    }
    const response=await send(settings,body);
    assert.equal(response.status,200);
    const reply=await response.json();
    assert.ok(isTuApplyResult(reply)&&reply.ok);
    assert.deepEqual(reply.value.results.map(r=>r.result),ops.map(()=>'applied'),JSON.stringify(reply.value.results));
  }
});

test('F3 새 폴더 만들기: 미리 보기 모델과 저장 연산이 같은 draft에서 나온다 (이름 겹침 피하기, 한 명령, 이정표는 나중에 정하기)', () => {
  const { newFolderModel, newFolderOps, previewFlowOf } = req('./FlowSendNewFolder') as typeof import('./FlowSendNewFolder');
  const { rereadFlowPreview } = req('../import/preview-model') as typeof import('../import/preview-model');
  const draft = buildSendPayload(folderToFlowV14(moveFolder(), {})).draft;
  const store = syntheticStore([{ id: 'folder-x', title: '이사 준비', parent_id: null, deleted_at: null }]);
  const model = newFolderModel(draft, store.getFolders(), '2026-12-04');
  assert.notEqual(model.folder.name.trim(), '이사 준비', '같은 이름이면 다른 이름을 제안');
  const result = newFolderOps(store, draft, model, '2026-12-04');
  assert.equal(result.firstOpId, result.ops[0].opId);
  assert.equal(result.ops[0].kind, 'folder.put');
  const puts = result.ops.filter(op => op.kind === 'task.put') as Extract<(typeof result.ops)[number], { kind: 'task.put' }>[];
  const milestones = draft.anchors?.length ?? 0;
  assert.equal(result.milestones, milestones);
  // 이정표 날짜를 아직 안 골랐으면(나중에 정하기) 이정표에도, 이정표에 이은 일에도 날짜가 없다
  for (const a of draft.anchors ?? []) assert.equal(puts.find(op => op.row.title === a.label)?.row.do_date, null, a.label);
  const json = JSON.stringify(result.ops);
  for (const banned of ['수술일 서울병원', '다른 폴더 비밀', '현관 비밀번호', 'folder-move-7f3a']) assert.ok(!json.includes(banned), banned);

  // 이정표 날짜를 고르면: 미리 보기가 보여 준 날짜 그대로 저장된다 (한 계산 길)
  const dated = { ...model, milestones: model.milestones.map(m => (m.base ? m : { ...m, date: '2027-03-10' })) };
  const shown = rereadFlowPreview(previewFlowOf(draft), dated, '2026-12-04').model;
  const saved = newFolderOps(store, draft, dated, '2026-12-04');
  const savedPuts = saved.ops.filter(op => op.kind === 'task.put') as typeof puts;
  for (const m of shown.milestones) assert.equal(savedPuts.find(op => op.row.title === m.label)?.row.do_date, m.date, m.label);
  for (const line of shown.lines.filter(l => !l.removed && l.date)) {
    const put = savedPuts.find(op => op.row.title === line.title && !op.row.parent_id);
    if (put) assert.equal(put.row.do_date, line.date, line.title);
  }
  assert.ok(savedPuts.some(op => op.row.do_date === '2027-03-10'));
});

test('planTextCheck 경고와 복사 실패 시 선택된 textarea 폴백', async () => {
  const F = 'folder-warn-55dd';
  const warnInput: FolderToFlowInput = {
    folder: { id: F, title: '반복 모음', ext: {} },
    tasks: [mkTask('w1', '12/24 파티 준비', day('2026-12-20'), F)],
    repeats: [mkRepeat('rw1', '필터 교체', { freq: 'weekly', interval: 2 }, '2026-12-01', {}, F)],
  };
  const warnHtml = renderSheet(warnInput);
  assert.match(warnHtml, /data-flow-send-check-warn=""/);

  // 복사 실패 시 폴백 시트는 result.planText만 노출
  const fallbackHtml = renderSheet(moveFolder(), { initialSubSheet: 'copy-fallback' });
  assert.match(fallbackHtml, /data-flow-send-copy-fallback=""/);
  assert.match(fallbackHtml, /<textarea[^>]*readonly=""[^>]*>● 이사 준비/i);
  assert.ok(!fallbackHtml.includes('현관 비밀번호 1234*'));

  // copyPlanText returns ok: false when clipboard fails
  const res = folderToFlowV14(moveFolder(), {});
  const out = await copyPlanText(res, async () => false);
  assert.equal(out.ok, false);
  assert.equal(out.text, res.planText);
});

test('개인정보 시험: 복사 동작이 넘기는 글에 실제 이정표 날짜, 끈 메모, 다른 폴더 제목, 할 일 id가 0건이다', async () => {
  const input = moveFolder();
  const opts: FolderToFlowOptions = {
    rowsOff: ['task-addr', 'task-agent'],
    memo: true,
    valuesOff: ['task-pack#memo', 'task-clean#memo'],
    extras: false,
  };
  const res = folderToFlowV14(input, opts);
  const payload = buildSendPayload(res);
  assert.deepEqual(Object.keys(payload).sort(), ['draft', 'planText']);

  let copied = '';
  const { ok } = await copyPlanText(res, async text => {
    copied = text;
    return true;
  });
  assert.equal(ok, true);
  assert.equal(copied, res.planText);

  const forbidden = [
    // 실제 이정표 날짜
    '2026-12-20',
    '12/20',
    '12월 20일',
    '2026-11-20',
    '11/20',
    '2026',
    // 끈 메모 및 기본 꺼짐 추가 정보
    '현관 비밀번호 1234*',
    '010-1234-5678',
    '김사장',
    '반포대로',
    'CLEAN-778',
    '33,000원',
    // 끈 내가 쓰거나 고친 일
    '반포동 주민센터',
    '박실장',
    // 다른 폴더 제목·일정·메모
    '수술일 서울병원',
    '다른 폴더 비밀 일정',
    '다른 폴더 비밀 메모',
    '다른 폴더 반복 비밀',
    // 할 일·반복·폴더 id
    MOVE,
    OTHER,
    'task-move-day',
    'task-contract',
    'task-pack',
    'task-tip',
    'task-net',
    'task-clean',
    'task-addr',
    'task-agent',
    'rep-plant',
  ];
  for (const token of forbidden) {
    assert.equal(copied.includes(token), false, `planText leaked forbidden token: ${token}`);
    assert.equal(JSON.stringify(payload.draft).includes(token), false, `draft leaked forbidden token: ${token}`);
  }
  // 켠 메모는 포함되어야 함
  assert.ok(copied.includes('구청 앱에서 신청하면 바로 나와요'));

  // 받는 사람 미리 보기에도 실제 이정표 날짜와 끈 메모가 노출되지 않아야 함
  const html = renderSheet(input, { initialOptions: opts });
  const previewOnly = html.slice(html.indexOf('data-flow-send-receiver-preview'));
  for (const token of ['12/20', '2026-12-20', '11/20', '현관 비밀번호 1234*', '010-1234-5678', '수술일 서울병원', 'task-pack']) {
    assert.equal(previewOnly.includes(token), false, `receiver preview leaked: ${token}`);
  }
});

test('첫 로드(G-02): TuApp과 v4-parts에서 FlowSendSheet와 folder-to-flow가 정적으로 닿지 않는다', () => {
  const root = path.resolve(__dirname, '../../../..');
  const walkStatic = (entry: string) => {
    const seen = new Set<string>();
    const resolve = (from: string, spec: string) => {
      const base = path.resolve(path.dirname(from), spec);
      for (const c of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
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

  for (const entry of [
    path.join(root, 'components/flow/task-unit/TuApp.tsx'),
    path.join(root, 'components/flow/task-unit/today/v4-parts.ts'),
  ]) {
    const files = walkStatic(entry);
    assert.equal(files.includes('components/flow/task-unit/flows/FlowSendSheet.tsx'), false, `${entry} must not statically reach FlowSendSheet`);
    assert.equal(files.includes('lib/flow/task-unit/flow/folder-to-flow.ts'), false, `${entry} must not statically reach folder-to-flow`);
    // F3: 새 폴더 만들기도 첫 로드에 없다
    // Codex next1 r1 FIX 2: v1.4 붙여 넣기 읽기도 첫 로드에 없다
    for (const f of ['components/flow/task-unit/flows/FlowSendNewFolder.tsx', 'lib/flow/task-unit/flow/put-v14.ts', 'lib/flow/task-unit/flow/take-v14.ts',
      'lib/flow/task-unit/flow/paste-v14.ts']) {
      assert.equal(files.includes(f), false, `${entry} must not statically reach ${f}`);
    }
  }

  // FolderV2Detail loads FlowSendSheet via React.lazy only and never imports folder-to-flow
  const folderDetailSrc = fs.readFileSync(path.join(root, 'components/flow/task-unit/folders/FolderV2Detail.tsx'), 'utf8');
  assert.match(folderDetailSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\.\/flows\/FlowSendSheet['"]\)\)/);
  assert.doesNotMatch(folderDetailSrc, /from\s+['"][^'"]*folder-to-flow['"]|import\(['"][^'"]*folder-to-flow['"]\)/);

  // 옛 폴더 메뉴(FolderMenuSheet)와 Flow 탭 '+ 새로 쓰기'는 유지됨
  const foldersViewSrc = fs.readFileSync(path.join(root, 'components/flow/task-unit/folders/FoldersView.tsx'), 'utf8');
  assert.match(foldersViewSrc, /export function FolderMenuSheet/);
  assert.match(foldersViewSrc, /onLegacyExportFlow=\{flows \? \(\) => flows\.startDraft\(folder\.id\) : undefined\}/);
});

test('CSS 규칙: 기존 --v4-* 토큰만 사용(새 색 없음), overflow-y: auto, 44px 이상 터치 영역', () => {
  const css = fs.readFileSync(path.join(__dirname, 'FlowSend.module.css'), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'no hex color literals');
  assert.doesNotMatch(css, /\brgba?\(/, 'no rgb/rgba color literals');
  assert.doesNotMatch(css, /\bhsla?\(/, 'no hsl/hsla color literals');
  assert.match(css, /\.sbody\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(css, /\.previewCard\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(css, /\.btn\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.chip\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.lnAct\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.legacyBtn\s*\{[^}]*min-height:\s*44px/);
});

test('QA mvp-first #8: a split draft lists its step titles in the preview; other new folders do not', () => {
  const { FlowSendNewFolder } = req('./FlowSendNewFolder') as typeof import('./FlowSendNewFolder');
  const { pastedV14Read } = req('../../../../lib/flow/task-unit/flow/paste-v14') as typeof import('../../../../lib/flow/task-unit/flow/paste-v14');
  const { splitPlanText } = req('../../../../lib/flow/task-unit/flow/split-ai') as typeof import('../../../../lib/flow/task-unit/flow/split-ai');
  const draft = pastedV14Read(splitPlanText([['먼저 여권을 확인해요.'], ['그다음에는 환전을 해요.'], ['출발 전날에는 짐을 싸요.'], ['공항에는 두 시간 전에 가요.']])).draft;
  assert.ok(draft && draft.steps.length === 4);
  const sheet = (splitNotice?: string) => renderToStaticMarkup(React.createElement(FlowSendNewFolder, { draft: draft!, store: syntheticStore(), today: '2026-12-12',
    close: () => {}, onCreated: () => {}, splitNotice }));
  const notice = 'AI가 나눈 초안이에요. 확인하고 고쳐 주세요.';
  const listed = sheet(notice);
  assert.ok(listed.includes(notice) && listed.indexOf(notice) < listed.indexOf('data-imp14-step-titles'));
  assert.match(listed, /data-imp14-step-titles=""/);
  for (const t of draft!.steps.map(s => s.title)) assert.ok(listed.includes(t), t);
  assert.doesNotMatch(sheet(), /data-imp14-step-titles|AI가 나눈 초안/);
});
