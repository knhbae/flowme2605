/**
 * next48a: '계획 만들기' entry for invited makers only, link-only publishing when listing is OFF,
 * and PasteImportSheet wiring for pasted v1.4 plan text.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { closedCut, type FirstCut } from '../../../../lib/flow/task-unit/flow/first-cut';
import { pastedV14Read } from '../../../../lib/flow/task-unit/flow/paste-v14';
import type { FlowDraft } from '../../../../lib/flow/task-unit/flow/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { newBatchId, newCmdId, newDeviceId } from '../../../../lib/flow/task-unit/model/ids';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createFlowHandler, linksOpen, listingOpen } from '../../../../lib/flow/task-unit/server/flow-handler';
import { publishBlock, publishModel, PUBLISH_CLOSED_LINE } from './publish-model';
import { rereadPastePreview, toggleLineRemoved, updateMilestoneDate } from '../import/preview-model';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
(globalThis as { React?: typeof React }).React = React;

const { FirstCutContext } = req('../FirstCut') as typeof import('../FirstCut');
const { FlowContext } = req('../flows/FlowContext') as typeof import('../flows/FlowContext');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
const { TaskActionsProvider } = req('../actions/TaskActions') as typeof import('../actions/TaskActions');
const { PlanEntry } = req('./PlanEntry') as typeof import('./PlanEntry');
const { FoldersView } = req('../folders/FoldersView') as typeof import('../folders/FoldersView');
const { FlowPreviewScreen, PublishConfirm } = req('./FlowPublishScreens') as typeof import('./FlowPublishScreens');
const { PlanScreen } = req('./PlanScreen') as typeof import('./PlanScreen');
const { PasteImportSheet } = req('../import/PasteImportSheet') as typeof import('../import/PasteImportSheet');
const { newFolderOps, newPasteFolderModel, selectedPasteDraft } = req('../flows/FlowSendNewFolder') as typeof import('../flows/FlowSendNewFolder');

const TODAY = '2026-12-13';

function stubStore(): TuStore {
  return {
    owner: 'owner-1',
    deviceId: 'dev-1',
    readOnly: false,
    subscribe: () => () => {},
    subscribeStatus: () => () => {},
    getFolders: () => [],
    getTasks: () => [],
    getTask: () => undefined,
    getRepeats: () => [],
    getOccurrences: () => [],
    getDayRecords: () => [],
    getDayMemos: () => [],
    getRecordNotes: () => [],
    getConflicts: () => [],
    getHeld: () => [],
    getSyncNotice: () => null,
    getHasUnsent: () => false,
    getAnchorSeries: () => [],
    commitOps: async () => {},
    undo: async () => {},
    canUndoCommand: () => false,
    flush: async () => {},
  } as unknown as TuStore;
}

function stubFlows(over: Partial<import('../flows/FlowContext').FlowAccess> = {}): import('../flows/FlowContext').FlowAccess {
  return {
    base: '/f',
    state: { epoch: 1, cursor: 0, flows: [], imports: [], folderNames: [], dayCounts: {} },
    imports: [],
    setFoldersVisible: () => {},
    openLibrary: () => {},
    startDraft: () => {},
    openRun: () => {},
    limit: () => null,
    move: () => false,
    putPlan: async () => ({ folderId: 'f1', firstOpId: 'op1', affected: 1, placed: 1, tasks: 1, repeats: 0, doneSkipped: 0 }),
    publishing: false,
    links: {
      find: () => null,
      load: () => {},
      create: async () => ({ ok: true, link: { flowId: 'flow-00000000-0000-4000-8000-000000000001', path: '/f/flow-00000000-0000-4000-8000-000000000001', title: '테스트', steps: 1 } }),
      withdraw: async () => ({ ok: true, clamped: 0 }),
    },
    ...over,
  };
}

const sampleDraft: FlowDraft = {
  title: 'SQLD — 2주 계획',
  summary: '시험일에서 거꾸로 2주 준비',
  authorLabel: '메이커',
  source: { kind: 'mine', label: '', url: '' },
  anchor: 'last',
  steps: [
    { id: 's1', title: '시험 구성 확인', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: -14 }, time: null, dueOffset: null, subchecks: [], repeat: null },
    { id: 's2', title: '시험 보기', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null },
  ],
};

test('PlanEntry: visible only when cut.creator is true, independent of listing env (publishing=false)', () => {
  const store = stubStore();
  const flows = stubFlows({ publishing: false });
  const renderEntry = (cut: FirstCut) =>
    renderToStaticMarkup(
      React.createElement(FirstCutContext.Provider, { value: cut },
        React.createElement(PlanEntry, { store, today: TODAY, flows })),
    );

  const nonMaker = renderEntry({ ...closedCut, creator: false });
  assert.equal(nonMaker, '', 'non-maker sees nothing');

  const maker = renderEntry({ ...closedCut, creator: true });
  assert.match(maker, /data-plan-entry=""[^>]*>계획 만들기</);
});

test('FoldersView (폴더 tab): shows one 계획 만들기 button above the folder list only for invited makers', () => {
  const store = stubStore();
  const flows = stubFlows({ publishing: false });
  const blocks = buildTaskBlocks([], []);
  const renderTab = (creator: boolean, preview: boolean) =>
    renderToStaticMarkup(
      React.createElement(FirstCutContext.Provider, { value: { ...closedCut, creator } },
        React.createElement(FlowContext.Provider, { value: flows },
          React.createElement(PreviewContext.Provider, { value: preview },
            React.createElement(TaskActionsProvider, { store, children:
              React.createElement(FoldersView, {
                store,
                folders: [],
                tasks: [],
                day: TODAY,
                blocks,
                selected: null,
                open: () => {},
                render: () => null,
                wide: false,
                search: () => {},
              }) })))),
    );

  // Non-maker sees nothing new (neither preview=false nor preview=true).
  assert.doesNotMatch(renderTab(false, false), /data-plan-entry=|계획 만들기/);
  assert.doesNotMatch(renderTab(false, true), /data-plan-entry=|계획 만들기/);

  // Invited maker sees exactly one '계획 만들기' button above the folder list, with listing OFF.
  const makerDefault = renderTab(true, false);
  assert.equal((makerDefault.match(/data-plan-entry=""/g) ?? []).length, 1);
  assert.ok(makerDefault.indexOf('계획 만들기') < makerDefault.indexOf('내 폴더'), 'placed above folder list');

  const makerPreview = renderTab(true, true);
  assert.equal((makerPreview.match(/data-plan-entry=""/g) ?? []).length, 1);
  // In preview mode FolderJourneyList renders inside Suspense right after PlanEntry.
  const listIdx = makerPreview.indexOf('data-journey-list=') >= 0 ? makerPreview.indexOf('data-journey-list=') : makerPreview.indexOf('aria-busy="true"');
  assert.ok(listIdx > makerPreview.indexOf('계획 만들기'), 'placed above preview folder list');
});

test('listing OFF (publishing=false) with links ON offers link publish path (링크 보내기), never disabled 공개는 아직 열려 있지 않아요', () => {
  // publishBlock allows link publishing when listing is OFF
  assert.equal(publishBlock({ hasDraft: true, publishing: false, canLink: true, readOnly: false, canUseFlows: true }), null);
  assert.equal(publishBlock({ hasDraft: true, publishing: false, canLink: false, readOnly: false, canUseFlows: true }), PUBLISH_CLOSED_LINE);

  const model = publishModel(sampleDraft, TODAY);

  // FlowPreviewScreen offers enabled '링크 보내기', not disabled '공개하기' / '공개는 아직 열려 있지 않아요'
  const previewHtml = renderToStaticMarkup(
    React.createElement(FlowPreviewScreen, {
      model,
      onBack: () => {},
      actions: {
        published: false,
        publishBlocked: null,
        linkOnly: true,
        closedLine: null,
        onPublish: () => {},
        onCopyLink: () => {},
        onEdit: () => {},
        editDisabled: false,
      },
    }),
  );
  assert.match(previewHtml, /data-flow-preview-link-send="">링크 보내기</);
  assert.doesNotMatch(previewHtml, /disabled=""[^>]*data-flow-preview-link-send/);
  assert.ok(!previewHtml.includes('공개는 아직 열려 있지 않아요'));
  assert.ok(!previewHtml.includes('data-flow-publish-closed'));

  // PublishConfirm in link-only mode offers '링크 보내기' (never listing/search)
  const confirmHtml = renderToStaticMarkup(
    React.createElement(PublishConfirm, {
      model,
      busy: false,
      blocked: null,
      linkOnly: true,
      onBack: () => {},
      onConfirm: () => {},
      onEditWords: () => {},
      onRenameAnchor: async () => null,
    }),
  );
  assert.ok(confirmHtml.includes('링크 보내기'));
  assert.ok(confirmHtml.includes('링크를 아는 사람만 (검색 비노출)'));
  assert.ok(confirmHtml.includes('링크를 아는 사람만 볼 수 있어요. 검색에는 안 나와요.'));
  assert.match(confirmHtml, /data-flow-publish-link-go="">링크 보내기</);
  assert.doesNotMatch(confirmHtml, /disabled=""[^>]*data-flow-publish-confirm-go/);
  assert.ok(!confirmHtml.includes('확인하고 공개하기'));
});

test('PlanScreen doneBox: offers 링크 보내기 for makers with sendLink, 폴더 보기 alone for non-makers', () => {
  const plan = { text: '테스트 계획\n기준 없음\n\n  첫 단계', anchorDate: null, on: [], picks: {} };
  const baseDone = { count: 1, undo: () => {}, folderTitle: '테스트 계획', openFolder: () => {} };

  const makerHtml = renderToStaticMarkup(
    React.createElement(PlanScreen, {
      mode: 'edit',
      plan,
      today: TODAY,
      onChange: () => {},
      onBack: () => {},
      toast: () => {},
      onCopy: () => {},
      onInsert: () => {},
      done: { ...baseDone, sendLink: () => {} },
    }),
  );
  assert.match(makerHtml, /data-plan-done-link-send="">링크 보내기</);
  assert.match(makerHtml, /data-plan-done-folder="">폴더 보기</);

  const nonMakerHtml = renderToStaticMarkup(
    React.createElement(PlanScreen, {
      mode: 'edit',
      plan,
      today: TODAY,
      onChange: () => {},
      onBack: () => {},
      toast: () => {},
      onCopy: () => {},
      onInsert: () => {},
      done: { ...baseDone, sendLink: null },
    }),
  );
  assert.ok(!nonMakerHtml.includes('data-plan-done-link-send'));
  assert.match(nonMakerHtml, /data-plan-done-folder="">폴더 보기</);
});

test('PasteImportSheet wiring: detects plan shape, asks milestone date once, resolves relative dates, and produces valid putV14Ops', () => {
  const raw = [
    '● 한국사 4주 계획',
    '이정표: 시험일',
    '',
    '묶음: 큰 흐름 · 이정표 시험일',
    '시험일 4주 전 목표 급수 정하기',
    '> 완료 기준: 목표 급수가 적혀 있다.',
    '※ 회차가 바뀌면 시험일만 바꾸면 됩니다.',
    '> 출처: https://www.historyexam.go.kr',
    '시험일 전날 준비물 챙기기',
    '> - 수험표',
    '> - 신분증',
    '시험일 당일 시험 보기',
  ].join('\n');

  const parsed = pastedV14Read(raw);
  assert.ok(parsed.draft && parsed.body);

  const model0 = newPasteFolderModel(parsed.body, parsed.draft, [], TODAY);
  assert.equal(model0.mode, 'paste');
  assert.equal(model0.flowShapeDetected, true);
  assert.equal(model0.milestones.length, 1);
  assert.equal(model0.milestones[0].label, '시험일');
  assert.equal(model0.milestones[0].date, null);

  const html = renderToStaticMarkup(
    React.createElement(PasteImportSheet, {
      model: model0,
      onChange: () => {},
      onSubmit: () => {},
      close: () => {},
      presentation: 'inline',
    }),
  );
  assert.ok(html.includes('Flow 모양이라 기준 날과 묶음으로 읽었어요.'));
  assert.ok(html.includes('기준 날 1'));
  assert.ok(html.includes('시험일'));
  assert.ok(html.includes('날짜 고르기'));
  assert.ok(html.includes('묶음 1'));

  // Choosing one milestone date resolves all relative dates via rereadPastePreview
  const withDate = rereadPastePreview(parsed.body, updateMilestoneDate(model0, 'm1', '2027-06-15'), TODAY);
  assert.equal(withDate.milestones[0].date, '2027-06-15');
  assert.deepEqual(withDate.lines.map((l) => l.date), ['2027-05-18', '2027-06-14', '2027-06-15']);

  const plan = selectedPasteDraft(parsed.draft, withDate);
  assert.deepEqual(plan, parsed.draft);
  assert.ok(!JSON.stringify(plan).includes('2027-06-15'));
  assert.equal(publishModel(plan, TODAY).anchorName, '시험일');
  const removed = selectedPasteDraft(plan, toggleLineRemoved(withDate, plan.steps[0].id));
  assert.deepEqual(removed.steps, plan.steps.slice(1));
  assert.doesNotMatch(JSON.stringify(removed), /historyexam|목표 급수/);

  // Submitting builds valid putV14Ops
  const put = newFolderOps(stubStore(), parsed.draft, withDate, TODAY);
  assert.equal(put.milestones, 1);
  assert.equal(put.placed, 3);
  assert.ok(put.ops.length > 0);
});

test('server link.create works when FLOWME_ALPHA_TU_PUBLIC_LISTING is OFF, while listingOpen stays false', async () => {
  const env = {
    FLOWME_ALPHA_TU: 'enabled',
    FLOWME_ALPHA_TU_PUBLIC: 'enabled',
    FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved',
    FLOWME_ALPHA_TU_PUBLIC_LISTING: 'disabled',
  };
  assert.equal(listingOpen(env), false, 'listing env stays OFF');
  assert.equal(linksOpen(env), true, 'links remain open when listing is OFF');

  const owner = '00000000-0000-4000-8000-000000000001';
  const repo = new TuMemoryBackend([owner]);

  const parsed = pastedV14Read([
    '● SQLD — 2주 계획',
    '이정표: 시험일',
    '접수 일정 확인하고 신청하기',
    '묶음: 준비 · 이정표 시험일',
    '시험일 2주 전 시험 구성 확인하기',
  ].join('\n'));
  assert.ok(parsed.draft && parsed.body);

  // Put the pasted plan into a new folder (undated milestone) and apply to the backend
  const model = newPasteFolderModel(parsed.body, parsed.draft, [], TODAY);
  const put = newFolderOps(stubStore(), parsed.draft, model, TODAY);
  const applied = repo.handle(owner, {
    kind: 'apply',
    batch: {
      schema: 'flowme-tu-batch/1',
      batchId: newBatchId(),
      deviceId: newDeviceId(),
      epoch: 1,
      cursor: 0,
      commands: [{ cmdId: newCmdId(), ops: put.ops as never }],
    },
  });
  assert.equal(applied.ok, true);

  const handler = createFlowHandler({ ...env, FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development',
    FLOWME_TU_DATES_WRITE: 'on', FLOWME_TU_MIN_READ: '3' }, async () => { throw Error('local only'); }, repo);
  const post = (body: unknown) => handler(new Request('http://localhost:3104/api/alpha/flows', {
    method: 'POST', headers: { authorization: 'Bearer tu-local-fixture.' + owner, 'content-type': 'application/json', 'x-flowme-tu-read': '4' },
    body: JSON.stringify(body),
  }));
  const create = {
    kind: 'link.create',
    requestId: 'req-link-1',
    epoch: 1,
    sourceId: put.folderId,
    draft: selectedPasteDraft(parsed.draft, model),
  };
  repo.firstCut.enabled = true;
  assert.equal((await post({ ...create, firstCut: true })).status, 404);
  assert.equal((await post(create)).status, 404, 'a pasted maker draft still needs an invitation without the client marker');
  assert.equal(repo.flowSnapshot(owner).heads.length, 0);
  repo.firstCut.makers.add(owner);
  const response = await post({ ...create, firstCut: true });
  assert.equal(response.status, 200);
  const { value } = await response.json();
  const saved = repo.flowSnapshot(owner).versions.find(v => v.flow_id === value.flowId);
  assert.equal(saved?.ext?.visibility, 'unlisted');
  assert.deepEqual(saved?.steps, parsed.draft.steps);
  assert.equal((await post({ kind: 'flow.publish', confirmed: true, epoch: 1, requestId: 'req-pub-1',
    flowId: value.flowId, base: value.flows[0].seq })).status, 404);
});
