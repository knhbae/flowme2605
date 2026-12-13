/**
 * next48a: '계획 만들기' entry for invited makers only, link-only publishing when listing is OFF,
 * and PasteImportSheet wiring for pasted v1.4 plan text.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { sentSource } from '../sent-list/sent-source';
import { isMilestone } from '../../../../lib/flow/task-unit/model/task-base';
import { linkPending, reviewSourceLine } from '../../../../lib/flow/task-unit/flow/link-update';
import { folderLinkIds, folderToFlowV14 } from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import { draftBox, type PlanDraft } from '../../../../lib/flow/task-unit/authoring/drafts';
import { formatPlanDraftTime, mergeMyFlows } from '../../../../lib/flow/task-unit/compute/flow-hub';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';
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
const { buildSendPayload, sentOrderKeys } = req('../flows/FlowSendSheet') as typeof import('../flows/FlowSendSheet');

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

const seeds = path.join(__dirname, 'fixtures', 'seed-flows');
const rawPlan = fs.readFileSync(path.join(seeds, '02-sqld-2w.txt'), 'utf8').replace(/\r\n/g, '\n');
const localDraft: PlanDraft = { id: 'sample', text: rawPlan, from: null, anchorDate: null, picks: {}, on: [], createdAt: 1, updatedAt: 2 };

function pastedFolder(text: string, dated = false, omitFirst = false) {
  const { draft, body } = pastedV14Read(text);
  assert.ok(draft && body);
  const store = stubStore();
  let preview = newPasteFolderModel(body, draft, [], TODAY);
  if (dated) preview = rereadPastePreview(body, updateMilestoneDate(preview, 'm1', '2028-09-10'), TODAY);
  if (omitFirst) preview = toggleLineRemoved(preview, draft.steps[0].id);
  const put = newFolderOps(store, draft, preview, TODAY);
  const owner = '00000000-0000-4000-8000-000000000001';
  const repo = new TuMemoryBackend([owner]);
  const reply = repo.handle(owner, { kind: 'apply', batch: {
    schema: 'flowme-tu-batch/1', batchId: newBatchId(), deviceId: newDeviceId(), epoch: 1, cursor: 0,
    commands: [{ cmdId: newCmdId(), ops: put.ops as never }],
  } });
  assert.ok(reply.ok);
  const { folders, tasks, repeats, anchorSeries } = repo.flowSnapshot(owner);
  const selected = selectedPasteDraft(draft, preview);
  const stable = selectedPasteDraft(draft, preview, put);
  const input = { store, folders, tasks, repeats, series: anchorSeries, imports: [] };
  const compare = (published = selected, rows = tasks) => {
    const owned: OwnedFlow = { folderId: put.folderId, id: 'link', seq: 1, link: true, archived: false, draft: null,
      published: { ...published as FlowDraft, number: 1, flowId: 'link', versionId: 'one', publishedAt: new Date().toISOString() } };
    const current = sentSource(owned, { ...input, tasks: rows })?.draft;
    assert.ok(current);
    return linkPending(published, current);
  };
  return { compare, selected, stable, input, put };
}

for (const file of fs.readdirSync(seeds).filter(f => f.endsWith('.txt'))) {
  test('next53: 보낸 직후 변경 없음, 제목과 하위 할 일 수정은 표시 ' + file, () => {
    for (const dated of [false, true]) {
      const { compare, stable, input } = pastedFolder(fs.readFileSync(path.join(seeds, file), 'utf8'), dated);
      assert.equal(compare(), null);
      assert.equal(compare(stable), null);
      const first = input.tasks.find(t => !t.parent_id && !isMilestone(t.own_values))!;
      const child = input.tasks.find(t => t.parent_id)!;
      for (const row of [first, child]) {
        const changed = input.tasks.map(t => t.id === row.id ? { ...t, title: '새 이름' } : t);
        assert.ok(compare(undefined, changed));
        assert.equal(compare(stable, changed)?.changed, 1);
      }
    }
  });
}

for (const text of [
  '● 시각\n이정표: 시험일\n시험일 1주 전 10:30 접수\n시험일 당일 시험',
  '● 마감만 지정\n이정표: 시험일\n시험일 전날까지 서류 접수',
  '● 달력\n12/26 개인 일정\n12/31 마감',
  '● 소요 시간\n이정표: 시험일\n시험일 전날 신청\n> 안내\n> 걸리는 시간: 15분',
]) {
  test('next53: 개인 일정으로 옮겨도 보낸 내용 유지 ' + text.split('\n')[0], () => {
    for (const dated of [false, true]) {
      const { compare, stable } = pastedFolder(text, dated);
      assert.equal(compare(stable), null);
      assert.equal(compare(), null);
    }
  });
}

test('next53: 날짜를 기다리는 반복도 원래 묶음과 순서에 남는다', () => {
  for (const dated of [false, true]) {
    const { compare, stable } = pastedFolder('● 공부\n이정표: 시험일\n묶음: 준비 · 이정표 시험일\n시험일 1주 전 계획\n시험일 3일 전부터 매일 준비\n시험일 전날 점검', dated);
    assert.equal(compare(stable), null);
  }
});

test('next53: 사본에 붙은 폴더 번호는 고침에서 빼고 나중에 바꾼 이름은 표시한다', () => {
  const { compare, stable, input } = pastedFolder(rawPlan);
  const folder = input.folders[0];
  folder.title = stable.title + ' 2';
  assert.equal(compare(stable), null);
  folder.title = '고쳐 쓴 계획';
  folder.updated_at = new Date(Date.parse(folder.created_at) + 60000).toISOString();
  assert.equal(compare(stable)?.changed, 1);
});

test('next53: 일부만 넣은 계획도 원래 단계와 대조한다', () => {
  const { compare, stable } = pastedFolder(rawPlan, false, true);
  assert.equal(compare(), null);
  assert.equal(compare(stable), null);
});

test('next53: 같은 제목의 교체, 순서 변경, 삭제, 추가, 메모 변경을 구분하고 개인 메모를 보내지 않는다', () => {
  const { input, stable, compare } = pastedFolder('● 신청\n이정표: 마감\n마감 전날 신청하기\n> 안내문\n마감 당일 확인하기');
  const [first, second] = input.tasks.filter(t => !isMilestone(t.own_values)).sort((a, b) => a.sort_key.localeCompare(b.sort_key));
  const change = (patch: Partial<typeof first>) => input.tasks.map(t => t === first ? { ...t, ...patch } : t);
  assert.equal(compare(stable), null);
  assert.ok(compare(stable, change({ id: 'replacement' }))?.stepsChanged);
  assert.ok(compare(stable, change({ sort_key: second.sort_key + 'V' }))?.stepsChanged);
  assert.ok(compare(stable, input.tasks.filter(t => t !== first))?.stepsChanged);
  assert.ok(compare(stable, [...input.tasks, { ...first, id: 'new' }])?.stepsChanged);
  const memo = compare(stable, change({ memo: '내 계좌번호' }));
  assert.equal(memo?.changed, 1);
  assert.doesNotMatch(JSON.stringify(memo), /내 계좌번호/);
});

test('next53: 성공한 버전만 넣음으로 표시하고, 아직 넣지 않은 글은 보존한다', () => {
  let raw = '';
  const box = draftBox({ getItem: () => raw, setItem: (_, next) => { raw = next; } }, 'device');
  assert.ok(box.save(localDraft));
  const other = { ...localDraft, id: 'other' };
  assert.ok(box.save(other));
  assert.ok(box.markInserted(localDraft, 'folder-1'));
  assert.equal(box.get(localDraft.id)?.insertedFolderId, 'folder-1');
  assert.equal(box.get(localDraft.id)?.text, rawPlan);
  assert.deepEqual(box.get(other.id), other);
  const newer = { ...localDraft, text: rawPlan + '\n추가한 일', updatedAt: 3 };
  assert.ok(box.save(newer));
  assert.equal(box.markInserted(localDraft, 'folder-2'), false);
  assert.deepEqual(box.get(localDraft.id), newer);
});

test('next53: 만드는 중 카드는 완성 화면과 같은 제목과 할 일 수를 보여 준다', () => {
  const { summarizePlanDraft } = req('./PlanAuthoring') as typeof import('./PlanAuthoring');
  const [card] = mergeMyFlows({ today: TODAY, planDrafts: [localDraft], summarizePlan: d => summarizePlanDraft(d, TODAY) });
  const { draft } = pastedV14Read(rawPlan);
  assert.equal(card.title, draft!.title);
  assert.equal(card.stepCount, draft!.steps.length);
});

test('next53b: 같은 자리에 같은 이름으로 새로 만든 일은 기존 순번 링크의 후기를 이어받지 않는다', () => {
  const { input, selected, compare } = pastedFolder('● 신청\n서류 접수\n확인하기');
  const [first, second] = input.tasks;
  const replacement = { ...first, id: 'new', created_at: new Date(Date.parse(first.created_at) + 1000).toISOString() };
  assert.ok(compare(selected, [replacement, second])?.stepsChanged);
  const newer = { ...replacement, memo: '개인 기록', title: '새로 접수' };
  assert.ok(compare(selected, [newer, second])?.stepsChanged);
  assert.equal(reviewSourceLine(input.folders[0].id, '#editStep=p1', input.tasks, true), null);
});

test('next53b: 예전 단계명 변경은 한 곳으로 표시하고 같은 주소로의 전송은 막는다', () => {
  const { input, selected, compare } = pastedFolder('● 신청\n서류 접수\n확인하기');
  const renamed = compare(selected, [{ ...input.tasks[0], title: '온라인 접수' }, input.tasks[1]]);
  assert.equal(renamed?.changed, 1);
  assert.ok(renamed?.old && renamed.stepsChanged);
  const direct = structuredClone(selected);
  direct.steps[0].title = '온라인 접수';
  assert.ok(linkPending(selected, direct)?.stepsChanged);
});

test('next53b: 기존 순번 링크의 반복은 날짜 결정 전후에도 같은 자리이며 교체는 감지한다', () => {
  for (const dated of [false, true]) {
    const { selected, input, compare } = pastedFolder('● 공부\n이정표: 시험일\n묶음: 준비 · 이정표 시험일\n시험일 1주 전 계획\n시험일 3일 전부터 매일 준비\n시험일 전날 점검', dated);
    assert.equal(compare(selected), null);
    assert.ok(input.series?.[0]);
    input.series[0].created_at = new Date(Date.parse(input.folders[0].created_at) + 1000).toISOString();
    assert.ok(compare(selected)?.stepsChanged);
  }
});

test('next53b: 기준 날과 무관한 매일 반복에 내가 넣은 날이 붙지 않는다', () => {
  const { selected, stable, compare } = pastedFolder('● 여행\n이정표: 출국일\n출국일 당일 출발\n매일 점검하기', true);
  assert.equal(compare(stable), null);
  assert.equal(compare(selected), null);
});

test('next53b: 폴더 보내기에서 네 번째 기준 날과 그날에 연결한 일도 실제 날짜·메모·완료 기록은 내보내지 않는다', () => {
  const { input } = pastedFolder('● 여행\n이정표: 출국일\n출국일 당일 출발\n> - 확인', true);
  const folder = input.folders[0];
  const [ms, start] = input.tasks;
  const more = [1, 2, 3].map(n => ({ ...ms, id: 'extra-' + n, title: '다른 기준 ' + n, do_date: '2029-09-0' + n }));
  const linked = { ...start, id: 'linked', title: '입국', do_date: more[2].do_date, memo: '개인 메모',
    status: 'done' as const, done_on: '2029-10-05', percent: 100, own_values: { base: { id: more[2].id, gap: { months: 0, days: 0 } } } };
  const built = folderToFlowV14({ folder, tasks: [...input.tasks, ...more, linked] }, { lineIds: folderLinkIds(null) });
  assert.ok(built.issues.some(i => i.why === 'milestone-limit'));
  const payload = buildSendPayload(built);
  assert.doesNotMatch(JSON.stringify(payload), /09-03|9\/3 |09-10|9\/10 |개인 메모|done_on|percent|2029-|extra-3/);
  assert.equal(payload.draft.steps.find(s => s.title === '입국')?.when.unit, 'none');
  assert.equal(payload.draft.steps.find(s => s.title === '출발')?.subchecks[0].title, '확인');
});

test('next53b: 새 링크의 순서 복원과 후기에서 같은 행을 찾는다', () => {
  const { input, stable } = pastedFolder('● 신청\n서류 접수\n확인하기');
  const [a, b] = input.tasks, folder = input.folders[0];
  const tasks = [{ ...a, sort_key: b.sort_key }, { ...b, sort_key: a.sort_key }];
  const live = { ...stable as FlowDraft, flowId: 'link', number: 1, versionId: 'one', publishedAt: folder.created_at };
  const draft = folderToFlowV14({ folder, tasks }, { lineIds: folderLinkIds(live) }).draft;
  assert.equal(reviewSourceLine(folder.id, '#editStep=' + live.steps[0].id, tasks, true), a.id);
  assert.equal(sentOrderKeys(live, draft, { folder, tasks })?.get(a.id), a.sort_key);
});

test('next53b: 다른 탭이 고친 초안은 늦은 자동 저장이나 같은 시각의 넣음 표시로 덮지 않는다', () => {
  let raw = '';
  const box = draftBox({ getItem: () => raw, setItem: (_, next) => { raw = next; } }, 'device');
  const other = { ...localDraft, anchorDate: '2027-01-02', picks: { test: 'first' } };
  assert.ok(box.save(other));
  assert.equal(box.markInserted(localDraft, 'folder-1'), false);
  const newer = { ...other, text: '아직 넣지 않은 글', updatedAt: 3 };
  assert.ok(box.save(newer));
  assert.equal(box.save(localDraft), false);
  assert.deepEqual(box.get(other.id), newer);
});

test('next53b: 넣기 전 확인에서 적용한 내용만 성공한 버전과 함께 저장한다', () => {
  let raw = '';
  const box = draftBox({ getItem: () => raw, setItem: (_, next) => { raw = next; } }, 'device');
  assert.ok(box.save(localDraft));
  const applied = { ...localDraft, text: '선택한 내용', anchorDate: '2027-01-02', updatedAt: 3 };
  assert.ok(box.markInserted(localDraft, 'folder-1', applied));
  assert.deepEqual(box.get(localDraft.id), { ...applied, insertedFolderId: 'folder-1' });
  assert.equal(box.markInserted(localDraft, 'folder-2', applied), false);
});

for (const dated of [false, true]) {
  test('next53c: 끝만 시험일에 연결한 반복은 고침 없이 다시 열고 하위 할 일만 고쳐 보낸다 · 날짜 ' + dated, () => {
    for (const start of ['', '1/12부터 ']) {
      const { selected, stable, input, compare } = pastedFolder(
        '● 계획\n이정표: 시험일\n시험일 전날 확인\n> - 신분증\n' + start + '매일 준비 (시험일 전날까지)', dated);
      assert.equal(selected.steps[1].anchorKey, 'm1');
      assert.deepEqual(selected.steps[1].repeat?.untilOffset, { months: 0, days: -1 });
      for (const published of [selected, stable]) {
        const payload = buildSendPayload(folderToFlowV14({ ...input, folder: input.folders[0] }, { lineIds: folderLinkIds(published) }));
        assert.doesNotMatch(JSON.stringify(payload), /12-13|12\/13부터|09-09|9\/9부터/);
        assert.equal(compare(published), null);
        const pending = compare(published, input.tasks.map(t => t.parent_id ? { ...t, title: '수험표' } : t));
        assert.equal(pending?.changed, 1);
        assert.ok(!pending?.stepsChanged && !pending?.unsupportedChange);
      }
      input.repeats[0].ends = { kind: 'count', count: 4 };
      assert.ok(compare(selected));
      assert.ok(compare(stable)?.unsupportedChange);
    }
  });
}

test('next53c: 이름을 바꾸거나 식별할 수 없는 예전 반복에 개인 시작일을 붙이지 않는다', () => {
  for (const duplicate of [false, true]) {
    const { selected, input, compare } = pastedFolder('● 여행\n이정표: 출국일\n출국일 당일 출발\n매일 점검' + (duplicate ? '\n매일 점검' : ''), true);
    if (!duplicate) input.repeats[0].title = '아침 점검';
    const payload = buildSendPayload(folderToFlowV14({ ...input, folder: input.folders[0] }, { lineIds: folderLinkIds(selected) }));
    assert.ok(compare(selected)?.stepsChanged);
    assert.ok(payload.draft.steps.filter(s => s.repeat).every(s => s.when.unit === 'none' && !s.id.startsWith('p')));
    assert.doesNotMatch(JSON.stringify(payload), /12-13|12\/13부터/);
  }
});

test('next53c: 가져온 폴더를 다시 보낼 때도 날짜 없는 반복의 개인 시작일과 기록은 제외한다', () => {
  const { selected, input } = pastedFolder('● 여행\n이정표: 출국일\n출국일 당일 출발\n매일 점검\n> - 여권', true);
  const folder = input.folders[0], repeat = input.repeats[0];
  const imports = [{ folderId: folder.id, undone: false, flow: selected as FlowDraft, items: [
    { id: repeat.id, kind: 'repeat' as const, stepId: selected.steps[1].id, createdSeq: 1 },
  ] }];
  const repeats = [{ ...repeat, memo: '개인 메모', checklist: repeat.checklist.map(c => ({ ...c, memo: '개인 기록' })) }];
  const payload = buildSendPayload(folderToFlowV14({ folder, tasks: input.tasks, repeats, imports }, { lineIds: folderLinkIds(null) }));
  assert.doesNotMatch(JSON.stringify(payload), /12-13|12\/13부터|개인 메모|개인 기록/);
  assert.equal(payload.draft.steps.find(s => s.repeat)?.subchecks[0].title, '여권');
});

test('next53c: 같은 시각에 저장된 다른 탭의 본문과 넣음 표시는 늦은 자동 저장이 지우지 않는다', () => {
  let raw = '';
  const storage = { getItem: () => raw, setItem: (_: string, next: string) => { raw = next; } };
  const a = draftBox(storage, 'device'), b = draftBox(storage, 'device');
  assert.ok(a.save(localDraft));
  const other = { ...localDraft, text: '다른 탭의 글', updatedAt: 3 };
  assert.ok(b.save(other));
  assert.equal(a.save({ ...localDraft, text: '늦은 저장', updatedAt: 3 }), false);
  assert.ok(b.markInserted(other, 'folder-1'));
  assert.equal(a.save(other), false);
  assert.deepEqual(a.get(other.id), { ...other, insertedFolderId: 'folder-1' });
});

test('next53c: 같은 탭의 이어 쓰기는 허용하고, 이전 판에서 예약한 저장은 시각이 더 늦어도 거절한다', () => {
  let raw = '';
  const storage = { getItem: () => raw, setItem: (_: string, next: string) => { raw = next; } };
  const a = draftBox(storage, 'device'), b = draftBox(storage, 'device');
  assert.ok(a.save(localDraft));
  const first = { ...localDraft, text: '첫 수정', updatedAt: 3 };
  assert.ok(a.save(first, localDraft));
  const second = { ...first, text: '이어 쓰기' };
  assert.ok(a.save(second, first));
  assert.equal(b.save({ ...first, text: '이전 판의 예약 저장', updatedAt: 4 }, first), false);
  assert.deepEqual(a.get(first.id), second);
});

test('next53: 폴더 고친 날은 현지 날짜를 쓴다', () => {
  const store = stubStore();
  const render = (iso: string) => renderToStaticMarkup(React.createElement(TaskActionsProvider, { store, children:
    React.createElement(FoldersView, {
      store, folders: [{ id: 'folder-1', title: '정리', ext: {}, updated_at: iso } as TuFolder],
      tasks: [], day: '2026-12-14', blocks: buildTaskBlocks([], []), selected: null, open() {}, render: () => null, wide: false, search() {},
    }) }));
  const tz = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Seoul';
    assert.match(render('2026-12-13T20:49:00Z'), /오늘 고침/);
    assert.match(render('2026-12-12T15:00:00Z'), /12월 13일 고침/);
    process.env.TZ = 'America/Los_Angeles';
    assert.match(render('2026-12-14T01:00:00Z'), /12월 13일 고침/);
    assert.equal(formatPlanDraftTime(Date.parse('2026-12-14T01:00:00Z'), '2026-12-14', Date.parse('2026-12-14T09:00:00Z')), '어제 고침');
    assert.equal(formatPlanDraftTime(NaN, '2026-12-14', Date.now()), '최근 고침');
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});
