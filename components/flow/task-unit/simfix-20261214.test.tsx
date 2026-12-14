import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { draftBox, isDraft, type DraftStorage, type PlanDraft } from '../../../lib/flow/task-unit/authoring/drafts';
import { mergeMyFlows } from '../../../lib/flow/task-unit/compute/flow-hub';
import { buildSentList } from '../../../lib/flow/task-unit/compute/sent-list';
import type { FlowImport, FlowState, OwnedFlow } from '../../../lib/flow/task-unit/flow/api';
import { FLOW_LINE_COPY } from '../../../lib/flow/task-unit/flow/loopa';
import { pasteStepId } from '../../../lib/flow/task-unit/flow/link-update';
import { pastedV14Read } from '../../../lib/flow/task-unit/flow/paste-v14';
import { applyReview, keepReview, type ReviewLine } from '../../../lib/flow/task-unit/flow/review-state';
import type { FlowDraft, FlowPublic } from '../../../lib/flow/task-unit/flow/types';
import type { RecordNote } from '../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../lib/flow/task-unit/model/types';
import { occurrencesBetween } from '../../../lib/flow/task-unit/repeat/engine';
import { setLunarConverter } from '../../../lib/flow/task-unit/repeat/lunar';
import { loadLunar } from '../../../lib/flow/task-unit/repeat/lunar-loader';
import { datePreviewRows, evaluateLimits, refreshPreviewModel, toggleLineRemoved, updateMilestoneDate, type ImportPreviewModel } from './import/preview-model';
import { publishModel } from './authoring/publish-model';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => {
  m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) });
};
Object.assign(globalThis, { React });

const { importListEffectKey, runImportWrite, durableRequest } = req('./flow-public/ImportFolder') as typeof import('./flow-public/ImportFolder');
const { draftOpenAction, draftOpenTarget, FlowHubStart } = req('./authoring/PlanAuthoring') as typeof import('./authoring/PlanAuthoring');
const { FlowPreviewScreen } = req('./authoring/FlowPublishScreens') as typeof import('./authoring/FlowPublishScreens');
const { FirstCutContext } = req('./FirstCut') as typeof import('./FirstCut');
const { localCut } = req('../../../lib/flow/task-unit/flow/first-cut') as typeof import('../../../lib/flow/task-unit/flow/first-cut');
const { FlowNotesContext } = req('./loopa/notes-client') as typeof import('./loopa/notes-client');
const { FlowLineRow, confirmedReviewLine, mergeReadReviewLine, reviewHeadState, MY_LINE_COPY } = req('./loopa/MyFlowLine') as typeof import('./loopa/MyFlowLine');
const { toastDurationMs, TOAST_MS, TOAST_ACTION_MS } = req('./today/Toast') as typeof import('./today/Toast');
const { shouldDismissReview } = req('./actions/TaskActions') as typeof import('./actions/TaskActions');
const { RepeatRuleSheet, defaultRepeatUntilDate } = req('./repeat/RepeatRuleSheet') as typeof import('./repeat/RepeatRuleSheet');
const { DateSheet } = req('./line/DateSheet') as typeof import('./line/DateSheet');
const { FlowImportSheet } = req('./import/FlowImportSheet') as typeof import('./import/FlowImportSheet');
const { FlowSendNewFolder, newFolderModel, newPasteFolderModel } = req('./flows/FlowSendNewFolder') as typeof import('./flows/FlowSendNewFolder');

const TODAY = '2026-12-14';
const NOW = Date.parse('2026-12-14T12:00:00+09:00');

// ---------------------------------------------------------------------------
// 1. ImportFolder: stable effect key, unmount-only abort, write resolution
// ---------------------------------------------------------------------------
test('Item 1: ImportFolder list effect key ignores object identity and resolved/resent writes clear pending + sessionStorage', async () => {
  const baseFlow: FlowPublic = {
    flowId: 'flow-1',
    versionId: 'ver-1',
    number: 1,
    publishedAt: '2026-12-01T00:00:00Z',
    title: '테스트 흐름',
    summary: '',
    authorLabel: '',
    source: { kind: 'mine', label: '', url: '' },
    anchor: 'first',
    steps: [{
      id: 's1', title: '첫 일', description: '', completion: '', sourceUrl: '', caution: '',
      when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null,
    }],
  };
  const key = 'flowme:take:write:owner-1:flow-1:ver-1:imp-1';
  const prevA: FlowImport = {
    id: 'imp-1', folderId: 'folder-1', flowId: 'flow-1', versionId: 'ver-1', anchor: TODAY,
    pausedAt: null, pushChoice: null, seq: 1, undone: false, canRepeat: true, flow: baseFlow, items: [],
  };
  const prevB: FlowImport = { ...prevA, seq: 2, flow: { ...baseFlow } };

  // Re-rendering with new previous/flow object references of the same ids yields the exact same effect key.
  assert.equal(
    importListEffectKey(prevA.flow.flowId, prevA.flow.versionId, prevA.id, key, 0),
    importListEffectKey(prevB.flow.flowId, prevB.flow.versionId, prevB.id, key, 0),
  );
  // Changing ids or attempt changes the key.
  assert.notEqual(
    importListEffectKey(prevA.flow.flowId, prevA.flow.versionId, prevA.id, key, 0),
    importListEffectKey(prevA.flow.flowId, prevA.flow.versionId, prevA.id, key, 1),
  );
  assert.notEqual(
    importListEffectKey(prevA.flow.flowId, prevA.flow.versionId, prevA.id, key, 0),
    importListEffectKey(prevA.flow.flowId, prevA.flow.versionId, 'imp-2', key, 0),
  );

  // Source check: list effect cleanup does not abort job.current; abort happens only on unmount.
  const src = fs.readFileSync(path.join(__dirname, 'flow-public', 'ImportFolder.tsx'), 'utf8');
  assert.match(src, /useEffect\(\(\)=>\(\)=>\{job\.current\?\.abort\(\);\}, \[\]\)|useEffect\(\(\)=>\(\)=>\{job\.current\?\.abort\(\);\}, ?\[\]\)/);
  assert.doesNotMatch(src, /controller\.abort\(\);\s*job\.current\?\.abort\(\)/);

  // Durable request + resolved write clears sessionStorage and returns ok receipt (including resent pending request).
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
  };
  const intent = {
    kind: 'import.again' as const,
    importId: 'imp-1',
    base: 1,
    epoch: 3,
    choice: { anchor: TODAY, selected: ['s1'], past: {} },
    folderName: '테스트 흐름 (2)',
    today: TODAY,
  };
  const req1 = durableRequest(intent, key, storage);
  assert.equal(mem.has(key), true);
  // Re-calling durableRequest returns the exact same requestId.
  assert.equal(durableRequest(intent, key, storage).requestId, req1.requestId);

  const okState: FlowState = {
    epoch: 4, cursor: 10, flows: [],
    imports: [prevB, { ...prevB, id: 'imp-2', folderId: 'folder-2', seq: 1 }],
    folderNames: ['테스트 흐름', '테스트 흐름 (2)'], dayCounts: {},
    importId: 'imp-2', folderId: 'folder-2', affected: 4,
  };

  // Simulate a transient unavailable error first: key must remain in storage for retry.
  const ac1 = new AbortController();
  const retryOutcome = await runImportWrite({
    request: req1, key, flow: prevB.flow, signal: ac1.signal, storage,
    call: async () => ({ ok: false, reason: 'unavailable' }),
  });
  assert.equal(retryOutcome.kind, 'rejected');
  if (retryOutcome.kind === 'rejected') assert.equal(retryOutcome.clearPending, false);
  assert.equal(mem.has(key), true, 'durable key stays on transient failure');

  // Resending the same pending requestId that succeeds clears storage and returns the receipt.
  const ac2 = new AbortController();
  const okOutcome = await runImportWrite({
    request: req1, key, flow: prevB.flow, signal: ac2.signal, storage,
    call: async (body) => {
      assert.equal((body as { requestId?: string }).requestId, req1.requestId);
      return { ok: true, value: okState };
    },
  });
  assert.equal(okOutcome.kind, 'ok');
  if (okOutcome.kind === 'ok') {
    assert.equal(okOutcome.receipt.id, 'imp-2');
    assert.equal(okOutcome.receipt.folderId, 'folder-2');
    assert.equal(okOutcome.receipt.affected, 4);
  }
  assert.equal(mem.has(key), false, 'sessionStorage key cleared after confirmed ok');
});

// ---------------------------------------------------------------------------
// 2. PlanAuthoring & flow-hub / sent-list: published status & draftOpenTarget
// ---------------------------------------------------------------------------
test('Item 2: mergeMyFlows/buildSentList mark plan drafts with live links as published (링크로 보냄), and draftOpenTarget routes inserted drafts', () => {
  const pastedText = '● 검진 준비\n이정표: 검진일\n검진일 전날 금식하기\n검진일 당일 병원 가기';
  const plainText = '단순 계획\n기준 없음\n\n  첫 단계';
  const draftLive: PlanDraft = {
    id: 'p-live', text: pastedText, anchorDate: null, on: [], picks: {}, from: null,
    insertedFolderId: 'f-live', createdAt: 1, updatedAt: NOW - 1000,
  };
  const draftArchived: PlanDraft = {
    id: 'p-arch', text: pastedText, anchorDate: null, on: [], picks: {}, from: null,
    insertedFolderId: 'f-arch', createdAt: 1, updatedAt: NOW - 2000,
  };
  const draftUninserted: PlanDraft = {
    id: 'p-new', text: pastedText, anchorDate: null, on: [], picks: {}, from: null,
    createdAt: 1, updatedAt: NOW - 3000,
  };
  const draftPlain: PlanDraft = {
    id: 'p-plain', text: plainText, anchorDate: null, on: [], picks: {}, from: null,
    insertedFolderId: 'f-live', createdAt: 1, updatedAt: NOW - 4000,
  };
  const folders: TuFolder[] = [
    { id: 'f-live', title: '검진 준비', deleted_at: null } as TuFolder,
    { id: 'f-arch', title: '지난 검진', deleted_at: null } as TuFolder,
    { id: 'f-del', title: '지운 폴더', deleted_at: '2026-12-13T00:00:00Z' } as TuFolder,
  ];
  const sampleFlow: FlowDraft = {
    title: '검진 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'last',
    steps: [{
      id: 's1', title: '병원 가기', description: '', completion: '', sourceUrl: '', caution: '',
      when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null,
    }],
  };
  const liveLink: OwnedFlow = {
    id: 'link-1', folderId: 'f-live', seq: 1, archived: false, link: true, draft: null,
    published: { ...sampleFlow, flowId: 'link-1', versionId: 'v1', number: 1, publishedAt: '2026-12-13T01:00:00Z' },
  };
  const archivedLink: OwnedFlow = {
    id: 'link-2', folderId: 'f-arch', seq: 2, archived: true, link: true, draft: null,
    published: { ...sampleFlow, flowId: 'link-2', versionId: 'v2', number: 1, publishedAt: '2026-12-12T01:00:00Z' },
  };

  // mergeMyFlows directly with owned
  const merged = mergeMyFlows({
    owned: [liveLink, archivedLink],
    planDrafts: [draftLive, draftArchived, draftUninserted],
    folders, today: TODAY, nowMs: NOW,
  });
  const byId = new Map(merged.map((m) => [m.id, m]));
  assert.equal(byId.get('p-live')?.published, true);
  assert.equal(byId.get('p-live')?.publishedByLink, true);
  assert.equal(byId.get('p-arch')?.published, false);
  assert.equal(byId.get('p-new')?.published, false);

  // buildSentList passes linkedFolderIds from live 'sent' rows
  const sentModel = buildSentList({
    owned: [liveLink, archivedLink],
    planDrafts: [draftLive, draftArchived, draftUninserted],
    folders, today: TODAY, nowMs: NOW,
  });
  const sentById = new Map(sentModel.drafts.map((m) => [m.id, m]));
  assert.equal(sentById.get('p-live')?.published, true);
  assert.equal(sentById.get('p-arch')?.published, false);
  assert.equal(sentById.get('p-new')?.published, false);

  // FlowHubStart renders '링크로 보냄' for a link-published plan draft and '비공개' for unpublished
  const hubHtml = renderToStaticMarkup(React.createElement(FlowHubStart, {
    tab: 'mine', onTab: () => {}, catalog: [], failed: false, myFlows: sentModel.drafts, today: TODAY,
    readOnly: false, canUseFlows: true, onClose: () => {}, onNewBlank: () => {}, onMakeFromFolder: () => {},
    onExample: () => {}, onEditMyFlow: () => {}, onReuseMyFlow: () => {},
  }));
  assert.match(hubHtml, /data-flow-status="published">링크로 보냄</);
  assert.match(hubHtml, /data-flow-status="private">비공개</);

  // draftOpenTarget routing decisions (insertedPlan required for publish; older inserted drafts route to folder)
  const insertedPlan = pastedV14Read(pastedText).draft!;
  const draftLiveWithPlan: PlanDraft = { ...draftLive, insertedPlan };
  assert.equal(draftOpenTarget(draftLiveWithPlan, folders, true, 'open'), 'publish');
  assert.equal(draftOpenTarget(draftLiveWithPlan, folders, false, 'open'), 'folder');
  assert.equal(draftOpenTarget(draftLive, folders, true, 'open'), 'folder');
  assert.equal(draftOpenTarget(draftLive, folders, false, 'open'), 'folder');
  assert.equal(draftOpenTarget(draftLiveWithPlan, folders, true, 'edit'), 'text');
  assert.equal(draftOpenTarget(draftLiveWithPlan, folders, false, 'edit'), 'text');
  assert.equal(draftOpenTarget(draftUninserted, folders, true, 'open'), 'import');
  assert.equal(draftOpenTarget(draftUninserted, folders, true, 'edit'), 'import');
  assert.equal(draftOpenTarget({ ...draftLiveWithPlan, insertedFolderId: 'f-del' }, folders, true, 'open'), 'import');
  assert.equal(draftOpenTarget(draftPlain, folders, true, 'open'), 'edit');
});

// ---------------------------------------------------------------------------
// 3. Review state & head: applyReview returns public:true; head updates at once
// ---------------------------------------------------------------------------
test('Item 3: applyReview confirms public:true and FlowLineRow head stays public when mine returns no row', async () => {
  const row: RecordNote = {
    target_type: 'task', target_id: 't1', day: TODAY, version: 'v1', seq: 1,
    created_at: TODAY, updated_at: TODAY, deleted_at: null, device_id: 'dev-1', at_ms: 1, fields: {},
  };
  const task: TuTask = {
    id: 't1', parent_id: null, folder_id: 'f1', title: '1단계', sort_key: 'A', groups: {}, ext: {}, delete_batch: null,
    do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'done', percent: 100, done_on: TODAY,
    due_date: null, wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false,
    repeat_from: null, origin: null, own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null,
  };
  const store = {
    owner: 'owner-1', deviceId: 'dev-1', readOnly: false, durable: true,
    getTask: (id: string) => (id === 't1' ? task : undefined),
    getDayRecords: () => [],
    getOccurrences: () => [],
    getRecordNotes: () => [row],
    commitOps: async (ops: { kind: string; values?: Record<string, unknown> }[]) => {
      if (ops[0]?.kind === 'note.put') row.fields = ops[0].values as RecordNote['fields'];
    },
  } as unknown as TuStore;
  const target = { target: 'task' as const, id: 't1', day: TODAY };

  // Confirmed public put -> result.public === true
  const pubRes = await applyReview(store, async (r) => {
    if (r.kind === 'mine') return { ok: true, notes: [] };
    return { ok: true, id: 'note-1', public: true };
  }, target, { action: 'save', text: '도움이 됐어요', before: '', publish: true, prior: null }, true);
  assert.equal(pubRes.ok, true);
  assert.equal(pubRes.id, 'note-1');
  assert.equal(pubRes.public, true);

  const confirmed = confirmedReviewLine(null, pubRes, { action: 'save', text: '도움이 됐어요' });
  assert.equal(confirmed?.public, true);
  assert.equal(
    reviewHeadState({ loaded: true, pending: null, line: confirmed, text: '도움이 됐어요' }),
    MY_LINE_COPY.shown,
  );
  // A later 'mine' read returning null must not flip back to private.
  const afterEmptyRead = mergeReadReviewLine(null, confirmed);
  assert.equal(afterEmptyRead?.public, true);
  assert.equal(
    reviewHeadState({ loaded: true, pending: null, line: afterEmptyRead, text: '도움이 됐어요' }),
    MY_LINE_COPY.shown,
  );
  // A later 'mine' read returning the same id is the truth.
  const serverPrivate: ReviewLine = { id: 'note-1', body: '도움이 됐어요', public: false, hidden: false };
  const afterTruthRead = mergeReadReviewLine(serverPrivate, confirmed);
  assert.equal(afterTruthRead?.public, false);
  assert.equal(
    reviewHeadState({ loaded: true, pending: null, line: afterTruthRead, text: '도움이 됐어요' }),
    MY_LINE_COPY.mine,
  );

  // First-cut closed/capped stays private with its message
  row.fields = {};
  const closedRes = await applyReview(store, async (r) => {
    if (r.kind === 'mine') return { ok: true, notes: [] };
    return { ok: true, id: 'note-2', public: false, closed: true };
  }, target, { action: 'save', text: '비공개로 남음', before: '', publish: true, prior: null }, true);
  assert.equal(closedRes.ok, true);
  assert.equal(closedRes.public, undefined);
  assert.equal(closedRes.message, FLOW_LINE_COPY.closed);
  const closedLine = confirmedReviewLine(null, closedRes, { action: 'save', text: '비공개로 남음' });
  assert.equal(
    reviewHeadState({ loaded: true, pending: null, line: closedLine, text: '비공개로 남음' }),
    MY_LINE_COPY.mine,
  );
});

// ---------------------------------------------------------------------------
// 4. Toast duration & review offer transient dismissal guard
// ---------------------------------------------------------------------------
test('Item 4: Toast stays 10s with action, 6s without, and review offer survives transient unloaded imports', () => {
  assert.equal(TOAST_ACTION_MS, 10000);
  assert.equal(TOAST_MS, 6000);
  assert.equal(toastDurationMs(true), 10000);
  assert.equal(toastDurationMs(false), 6000);

  const doneTask = { id: 't1', status: 'done', done_on: TODAY, deleted_at: null } as TuTask;
  const openTask = { id: 't1', status: 'open', done_on: null, deleted_at: null } as TuTask;
  const deletedTask = { id: 't1', status: 'done', done_on: TODAY, deleted_at: TODAY } as TuTask;
  const review = { target: 'task' as const, id: 't1', day: TODAY, open: false };

  // Transient: task is still done, imports not yet loaded -> do NOT dismiss
  assert.equal(shouldDismissReview({
    reviews: true, review, target: null, reviewed: doneTask, repeat: undefined, round: undefined, importsLoaded: false,
  }), false);
  // Real change: task unchecked or deleted -> dismiss
  assert.equal(shouldDismissReview({
    reviews: true, review, target: null, reviewed: openTask, repeat: undefined, round: undefined, importsLoaded: false,
  }), true);
  assert.equal(shouldDismissReview({
    reviews: true, review, target: null, reviewed: deletedTask, repeat: undefined, round: undefined, importsLoaded: false,
  }), true);
  // Imports loaded and still not eligible -> dismiss
  assert.equal(shouldDismissReview({
    reviews: true, review, target: null, reviewed: doneTask, repeat: undefined, round: undefined, importsLoaded: true,
  }), true);
});

// ---------------------------------------------------------------------------
// 5. Repeat default end date helper
// ---------------------------------------------------------------------------
test('Item 5: defaultRepeatUntilDate uses 3rd occurrence and never yields fewer than 2 occurrences', () => {
  assert.equal(defaultRepeatUntilDate({ freq: 'monthly', month_day: 25 }, '2027-01-25'), '2027-03-25');
  assert.equal(defaultRepeatUntilDate({ freq: 'monthly', month_day: 31 }, '2027-01-15'), '2027-03-31');
  assert.equal(defaultRepeatUntilDate({ freq: 'daily' }, '2027-01-25'), '2027-01-27');
  assert.equal(defaultRepeatUntilDate({ freq: 'weekly', weekdays: [1, 3, 5] }, '2027-01-25'), '2027-01-29');
  assert.equal(defaultRepeatUntilDate({ freq: 'yearly', month: 1, month_day: 25 }, '2027-01-25'), '2029-01-25');
  assert.equal(defaultRepeatUntilDate({ freq: 'weekly', interval: 2, weekdays: [1] }, '2027-01-25'), '2027-02-22');
  assert.equal(defaultRepeatUntilDate({ freq: 'monthly', interval: 3, month_day: 25 }, '2027-01-25'), '2027-07-25');
  assert.equal(defaultRepeatUntilDate({ freq: 'daily', interval: 45 }, '2027-01-25'), '2027-04-25');

  // Verify occurrence count >= 2 for all rules including near-boundary range (only 2 in range)
  const cases: Array<[import('../../../lib/flow/task-unit/model/stage3').TuRepeatRule, string, number]> = [
    [{ freq: 'monthly', month_day: 25 }, '2027-01-25', 3],
    [{ freq: 'monthly', month_day: 31 }, '2027-01-15', 3],
    [{ freq: 'daily' }, '2027-01-25', 3],
    [{ freq: 'yearly', month: 6, month_day: 1 }, '9998-06-01', 2],
  ];
  for (const [rule, start_date, expectedCount] of cases) {
    const until = defaultRepeatUntilDate(rule, start_date);
    assert.ok(until);
    const count = occurrencesBetween({ rule, start_date, ends: { kind: 'until', date: until }, stopped_on: null, deleted_at: null }, start_date, until).length;
    assert.equal(count, expectedCount, `${JSON.stringify(rule)} from ${start_date} until ${until}`);
    assert.ok(count >= 2);
  }
});

// ---------------------------------------------------------------------------
// 6. DateSheet with startTomorrow renders [오늘] outside expanded calendar
// ---------------------------------------------------------------------------
test('Item 7: DateSheet with startTomorrow shows [오늘] in chip row outside calendar without duplicating inside', () => {
  const collapsed = renderToStaticMarkup(React.createElement(DateSheet, {
    startTomorrow: true,
    value: '2026-12-15',
    when: { do_unit: 'day', do_date: '2026-12-15', do_time: null },
  }));
  assert.match(collapsed, />오늘<\/button>.*>이번 주 안에<\/button>/);
  assert.equal((collapsed.match(/>오늘<\/button>/g) ?? []).length, 1);

  const expanded = renderToStaticMarkup(React.createElement(DateSheet, {
    startTomorrow: true,
    calendarOpen: true,
    value: '2026-12-15',
    when: { do_unit: 'day', do_date: '2026-12-15', do_time: null },
  }));
  assert.equal((expanded.match(/>오늘<\/button>/g) ?? []).length, 1, 'no duplicate 오늘 inside expanded calendar');

  // Respects maxDay and dayOnly
  const capped = renderToStaticMarkup(React.createElement(DateSheet, {
    startTomorrow: true,
    dayOnly: true,
    maxDay: '2000-01-01',
    value: '2000-01-01',
    when: { do_unit: 'day', do_date: '2000-01-01', do_time: null },
  }));
  assert.match(capped, /disabled=""[^>]*>오늘<\/button>/);
  assert.doesNotMatch(capped, /이번 주 안에/);
});

// ---------------------------------------------------------------------------
// 7. Import sheet: keep-all CSS, per-line date preview, anchorDate restored
// ---------------------------------------------------------------------------
test('Item 6: Import sheet CSS keeps milestone labels intact, renders per-line date preview (max 6 + 외 N개), and restores initialAnchorDate', () => {
  // (a) CSS check
  const css = fs.readFileSync(path.join(__dirname, 'import', 'import-v14.css'), 'utf8');
  assert.match(css, /\.tuImp14-ims\s*\{[^}]*flex-wrap:\s*wrap;/);
  assert.match(css, /\.tuImp14-ims-n\s*\{[^}]*word-break:\s*keep-all;/);
  assert.match(css, /\.tuImp14-ims-n\s*\{[^}]*min-width:\s*min-content;/);

  // (b) Per-line date preview in FlowImportSheet (8 lines -> 6 shown + 외 2개)
  const lines = Array.from({ length: 8 }, (_, i) => ({
    id: `l-${i + 1}`,
    title: `검진 단계 ${i + 1}`,
    date: `2027-01-0${i + 1}`,
    dueDate: null,
    linkTag: null,
    checks: [],
    memoCount: 0,
    checked: false,
  }));
  const milestones = [{ key: 'm1', label: '검진일', date: '2027-01-01', dependentCount: 8 }];
  const model: ImportPreviewModel = refreshPreviewModel({
    mode: 'flow', sourceTitle: '건강검진', rawLineCount: 8, today: TODAY,
    folder: { id: null, name: '건강검진', color: 'slate', isNew: true },
    milestones, sections: [], fixedDates: [], lines, skippedLines: [], memoLines: [], importCheckedAsDone: false,
    limit: evaluateLimits({ folder: { id: null, name: '건강검진', isNew: true }, sourceTitle: '건강검진', milestones, sections: [], lines }),
  });
  const preview = datePreviewRows(model, 6);
  assert.equal(preview.rows.length, 6);
  assert.equal(preview.moreCount, 2);
  assert.equal(preview.rows[0].dateLabel, '1/1 금');
  assert.equal(preview.rows[1].dateLabel, '1/2 토');

  const html = renderToStaticMarkup(React.createElement(FlowImportSheet, {
    model, onChange: () => {}, onSubmit: () => {}, close: () => {}, presentation: 'inline',
  }));
  assert.ok(html.includes('data-imp14-date-preview=""'));
  assert.ok(html.includes('1/1 금') && html.includes('검진 단계 1'));
  assert.ok(html.includes('1/6 수') && html.includes('검진 단계 6'));
  assert.ok(!html.includes('검진 단계 7'));
  assert.ok(html.includes('외 2개'));

  // (c) initialAnchorDates restores chosen milestone dates without altering saved text
  const rawPlan = '● 건강검진\n이정표: 검진일\n검진일 전날 금식하기\n검진일 당일 병원 가기';
  const parsed = pastedV14Read(rawPlan);
  assert.ok(parsed.draft && parsed.body);
  const restoredFlow = newFolderModel(parsed.draft, [], TODAY, { m1: '2027-01-01' });
  assert.equal(restoredFlow.milestones[0].date, '2027-01-01');
  assert.deepEqual(restoredFlow.lines.map((l) => l.date), ['2026-12-31', '2027-01-01']);

  const restoredPaste = newPasteFolderModel(parsed.body, parsed.draft, [], TODAY, { m1: '2027-01-01' });
  assert.equal(restoredPaste.milestones[0].date, '2027-01-01');
  assert.deepEqual(restoredPaste.lines.map((l) => l.date), ['2026-12-31', '2027-01-01']);
});

// ---------------------------------------------------------------------------
// Minimal React hook harness for Round 2 interactive component tests
// ---------------------------------------------------------------------------
function makeHookHarness(contextLookup?: (ctx: unknown) => unknown) {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const effects: Array<() => void | (() => void)> = [];
  let mounted = false;
  let cleanups: Array<void | (() => void)> = [];
  const render = <T,>(fn: () => T): T => {
    const prevH = internals?.H;
    let si = 0;
    let ri = 0;
    if (internals) {
      internals.H = {
        useState: (init: unknown) => {
          const i = si++;
          if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
          return [states[i], (v: unknown) => { states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[i]) : v; }];
        },
        useMemo: (f: () => unknown) => f(),
        useCallback: (f: unknown) => f,
        useRef: (init: unknown) => {
          const i = ri++;
          if (!(i in refs)) refs[i] = { current: init };
          return refs[i];
        },
        useEffect: (ef: () => void | (() => void)) => { if (!mounted) effects.push(ef); },
        useLayoutEffect: () => {},
        useContext: (ctx: { _currentValue?: unknown }) => (contextLookup ? contextLookup(ctx) : ctx._currentValue),
        useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
      };
    }
    try {
      const out = fn();
      if (!mounted) {
        mounted = true;
        cleanups = effects.map((e) => e());
      }
      return out;
    } finally {
      if (internals) internals.H = prevH;
    }
  };
  const unmount = () => {
    for (const off of cleanups.splice(0)) off?.();
  };
  return { render, unmount };
}

function findElements(
  node: React.ReactNode,
  pred: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, pred, out);
    return out;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) findElements(el.props.children as React.ReactNode, pred, out);
  return out;
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

// ---------------------------------------------------------------------------
// Round 2 A: Base dates are memory-only (never write draft); two milestones restored
// ---------------------------------------------------------------------------
test('Round 2 A: picking 1 or 2 milestone dates never writes DraftBox and reopening restores all milestones', () => {
  // PlanAuthoring no longer has rememberAnchorDate and only stores dates in chosenAnchors ref.
  const authoringSrc = fs.readFileSync(path.join(__dirname, 'authoring', 'PlanAuthoring.tsx'), 'utf8');
  assert.doesNotMatch(authoringSrc, /rememberAnchorDate/);
  assert.match(authoringSrc, /onAnchorDatesChange=\{v14Take\.source \? \(dates\) => \{ chosenAnchors\.current\[v14Take\.source!\.id\] = dates; \} : undefined\}/);

  // Fake DraftStorage + DraftBox spy asserting ZERO writes when picking base dates.
  const backing = new Map<string, string>();
  let storageWrites = 0;
  const spyStorage: DraftStorage = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => { storageWrites++; backing.set(k, v); },
  };
  const box = draftBox(spyStorage, 'dev-r2');
  const twoMsText = [
    '● 종합 검진',
    '이정표: 검진일',
    '이정표: 발표일',
    '검진일 전날 금식하기',
    '검진일 당일 병원 가기',
    '발표일 당일 결과 보기',
  ].join('\n');
  const initialDraft: PlanDraft = {
    id: 'draft-two-ms',
    text: twoMsText,
    anchorDate: null,
    on: [],
    picks: {},
    from: null,
    insertedFolderId: 'f-existing',
    createdAt: 100,
    updatedAt: 200,
  };
  assert.equal(box.save(initialDraft), true);
  const snapshotBefore = backing.get('flowme-plan-drafts/1:dev-r2');
  const writesBefore = storageWrites;

  const parsed = pastedV14Read(twoMsText);
  assert.ok(parsed.draft && parsed.body);
  assert.equal(parsed.draft.anchors?.length, 2);

  // Memory-only map keyed by draft id, mirroring PlanAuthoring's chosenAnchors ref.
  const chosenAnchors: Record<string, Record<string, string | null>> = {};
  const stubNewFolderStore = {
    readOnly: false,
    getFolders: () => [],
    getTasks: () => [],
    getRepeats: () => [],
    getAnchorSeries: () => [],
    commitOps: async () => {},
  };

  // Mount FlowSendNewFolder in paste mode, pick 1st milestone then 2nd milestone.
  const h = makeHookHarness();
  try {
    const props = {
      draft: parsed.draft,
      pastedText: parsed.body,
      initialAnchorDates: chosenAnchors[initialDraft.id],
      onAnchorDatesChange: (dates: Record<string, string | null>) => { chosenAnchors[initialDraft.id] = dates; },
      store: stubNewFolderStore,
      today: TODAY,
      close: () => {},
      onCreated: () => {},
    };
    let el = h.render(() => FlowSendNewFolder(props)) as React.ReactElement<{ model: ImportPreviewModel; onChange: (m: ImportPreviewModel) => void }>;
    assert.equal(el.props.model.milestones.length, 2);
    const [m1Key, m2Key] = el.props.model.milestones.map((m) => m.key);

    // Pick 1st milestone date
    el.props.onChange(updateMilestoneDate(el.props.model, m1Key, '2027-01-22'));
    el = h.render(() => FlowSendNewFolder(props)) as React.ReactElement<{ model: ImportPreviewModel; onChange: (m: ImportPreviewModel) => void }>;
    assert.deepEqual(chosenAnchors[initialDraft.id], { [m1Key]: '2027-01-22', [m2Key]: null });

    // Pick 2nd milestone date
    el.props.onChange(updateMilestoneDate(el.props.model, m2Key, '2027-02-18'));
    el = h.render(() => FlowSendNewFolder(props)) as React.ReactElement<{ model: ImportPreviewModel; onChange: (m: ImportPreviewModel) => void }>;
    assert.deepEqual(chosenAnchors[initialDraft.id], { [m1Key]: '2027-01-22', [m2Key]: '2027-02-18' });
  } finally {
    h.unmount();
  }

  // Zero DraftBox / storage writes occurred; stored draft (including insertedFolderId & updatedAt) is completely unchanged.
  assert.equal(storageWrites, writesBefore, 'picking base dates must never write to DraftStorage');
  assert.equal(backing.get('flowme-plan-drafts/1:dev-r2'), snapshotBefore);
  assert.deepEqual(box.get(initialDraft.id), initialDraft);

  // Reopening restores BOTH milestone dates in both PasteImportSheet and FlowImportSheet models.
  const reopenedPaste = newPasteFolderModel(parsed.body, parsed.draft, [], TODAY, chosenAnchors[initialDraft.id]);
  assert.deepEqual(reopenedPaste.milestones.map((m) => [m.label, m.date]), [
    ['검진일', '2027-01-22'],
    ['발표일', '2027-02-18'],
  ]);
  assert.deepEqual(reopenedPaste.lines.map((l) => l.date), ['2027-01-21', '2027-01-22', '2027-02-18']);

  const reopenedFlow = newFolderModel(parsed.draft, [], TODAY, chosenAnchors[initialDraft.id]);
  assert.deepEqual(reopenedFlow.milestones.map((m) => [m.label, m.date]), [
    ['검진일', '2027-01-22'],
    ['발표일', '2027-02-18'],
  ]);
  assert.deepEqual(reopenedFlow.lines.map((l) => l.date), ['2027-01-21', '2027-01-22', '2027-02-18']);
});

// ---------------------------------------------------------------------------
// Round 2 B: Reopened inserted draft previews/publishes exact inserted lines
// ---------------------------------------------------------------------------
test('Round 2 B: 4-line paste with 1 removed stores 3-step insertedPlan; reopen uses insertedPlan; missing insertedPlan routes to folder', async () => {
  const fourLineText = [
    '● 검진 준비',
    '이정표: 검진일',
    '검진일 7일 전 예약하기',
    '검진일 전날 금식하기',
    '검진일 당일 병원 가기',
    '검진일 다음 날 결과 확인',
  ].join('\n');
  const parsed = pastedV14Read(fourLineText);
  assert.ok(parsed.draft && parsed.body);
  assert.equal(parsed.draft.steps.length, 4);

  const backing = new Map<string, string>();
  const storage: DraftStorage = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => { backing.set(k, v); },
  };
  const box = draftBox(storage, 'dev-r2-b');
  const sourceDraft: PlanDraft & { futureField?: string } = {
    id: 'plan-4lines',
    text: fourLineText,
    anchorDate: null,
    on: [],
    picks: {},
    from: null,
    createdAt: 100,
    updatedAt: 200,
    futureField: 'keep-me',
  };
  assert.equal(box.save(sourceDraft), true);
  assert.equal(isDraft(box.get(sourceDraft.id)), true);

  // The paste sheet passes the kept steps to onCreated; the Flow sheet passes none (its reopened draft goes to the folder).
  for (const usePaste of [true, false]) {
    let createdResult = null as { folderId: string } | null;
    let capturedPlan: import('../../../lib/flow/task-unit/flow/types').FlowDraftV14 | undefined;
    const h = makeHookHarness();
    try {
      const storeStub = {
        readOnly: false,
        getFolders: () => [],
        getTasks: () => [],
        getRepeats: () => [],
        getAnchorSeries: () => [],
        commitOps: async () => {},
      };
      const props = {
        draft: parsed.draft,
        ...(usePaste ? { pastedText: parsed.body } : {}),
        store: storeStub,
        today: TODAY,
        close: () => {},
        onCreated: (created: { folderId: string }, selectedPlan?: import('../../../lib/flow/task-unit/flow/types').FlowDraftV14) => {
          createdResult = created;
          capturedPlan = selectedPlan;
        },
        say: () => {},
      };
      const el = h.render(() => FlowSendNewFolder(props)) as React.ReactElement<{
        model: ImportPreviewModel;
        onChange: (m: ImportPreviewModel) => void;
        onSubmit: (m: ImportPreviewModel) => void;
      }>;
      // Remove line 2 ('검진일 전날 금식하기') so 3 of 4 lines are inserted.
      const excludedId = parsed.draft.steps[1].id;
      const threeLineModel = toggleLineRemoved(el.props.model, excludedId);
      el.props.onChange(threeLineModel);
      el.props.onSubmit(threeLineModel);
      await settle();
    } finally {
      h.unmount();
    }

    if (!usePaste) { assert.ok(createdResult); assert.equal(capturedPlan, undefined); continue; }
    assert.ok(createdResult && capturedPlan, 'selectedPlan must be passed from the paste sheet');
    assert.equal(capturedPlan.steps.length, 3);
    assert.deepEqual(capturedPlan.steps.map((s) => s.title), ['예약하기', '병원 가기', '결과 확인']);
    assert.ok(capturedPlan.steps.every((s) => !/^p[1-4]$/.test(s.id)), 'step IDs are hashed pasteStepIds, not p1~p4');

    if (usePaste) {
      // Save insertedPlan in the same box.markInserted write as insertedFolderId.
      const ok = box.markInserted(sourceDraft, createdResult.folderId, { ...sourceDraft, insertedPlan: capturedPlan });
      assert.equal(ok, true);
      const stored = box.get(sourceDraft.id) as (PlanDraft & { futureField?: string }) | null;
      assert.ok(stored);
      assert.equal(stored.insertedFolderId, createdResult.folderId);
      assert.equal(stored.insertedPlan?.steps.length, 3);
      assert.equal(stored.futureField, 'keep-me', 'unknown fields survive markInserted');

      const folders = [{ id: createdResult.folderId, deleted_at: null }];
      // Reopen routes to pasted screen with the exact 3 steps (which confirmLink receives).
      const action = draftOpenAction(stored, folders, true, 'open');
      assert.equal(action.target, 'publish');
      if (action.target === 'publish') {
        assert.equal(action.folderId, createdResult.folderId);
        assert.deepEqual(action.plan, capturedPlan);
        assert.equal(action.plan.steps.length, 3);
        assert.equal(publishModel(action.plan, TODAY).rows.length, 3);
      }

      // Inserted draft without insertedPlan (older draft) routes to folder, never builds from d.text.
      const legacyInserted: PlanDraft = { ...stored, insertedPlan: undefined };
      const legacyAction = draftOpenAction(legacyInserted, folders, true, 'open');
      assert.equal(legacyAction.target, 'folder');
      if (legacyAction.target === 'folder') assert.equal(legacyAction.folderId, createdResult.folderId);

      // Editing clears both insertedFolderId and insertedPlan.
      const edited: PlanDraft = { ...stored, text: fourLineText + '\n추가', insertedFolderId: undefined, insertedPlan: undefined, updatedAt: 300 };
      assert.equal(box.save(edited, stored), true);
      assert.equal(box.get(sourceDraft.id)?.insertedFolderId, undefined);
      assert.equal(box.get(sourceDraft.id)?.insertedPlan, undefined);
      assert.equal(pasteStepId(createdResult.folderId, 'row-x').startsWith('p'), true);
    }
  }
});

// ---------------------------------------------------------------------------
// Round 2 C: Review delete after public save when 'mine' keeps returning []
// ---------------------------------------------------------------------------
test('Round 2 C: public save + empty mine + delete sends 1 delete with saved id; failed delete keeps line; success text only after ok', async (t) => {
  const recRow: RecordNote = {
    target_type: 'task', target_id: 't-r2c', day: TODAY, version: 'v1', seq: 1,
    created_at: TODAY, updated_at: TODAY, deleted_at: null, device_id: 'dev-1', at_ms: 1, fields: {},
  };
  const doneTask: TuTask = {
    id: 't-r2c', parent_id: null, folder_id: 'f1', title: '1단계', sort_key: 'A', groups: {}, ext: {}, delete_batch: null,
    do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'done', percent: 100, done_on: TODAY,
    due_date: null, wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false,
    repeat_from: null, origin: null, own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null,
  };
  const storeStub = {
    owner: 'owner-r2c', deviceId: 'dev-1', readOnly: false, durable: true,
    getTask: (id: string) => (id === 't-r2c' ? doneTask : undefined),
    getDayRecords: () => [],
    getOccurrences: () => [],
    getRecordNotes: () => [recRow],
    commitOps: async (ops: { kind: string; values?: Record<string, unknown> }[]) => {
      const op = ops[0];
      if (op?.kind === 'note.put') recRow.fields = op.values as RecordNote['fields'];
      else if (op?.kind === 'note.delete') recRow.fields = {};
    },
  } as unknown as TuStore;
  const target = { target: 'task' as const, id: 't-r2c', day: TODAY };
  keepReview(storeStub.owner, target, null);
  t.after(() => keepReview(storeStub.owner, target, null));

  // Verify mergeReadReviewLine keeps both public AND private confirmed lines on empty 'mine', while a real read wins.
  const privLine: ReviewLine = { id: 'n-priv', body: '나만 보는 글', public: false, hidden: false };
  const pubLine: ReviewLine = { id: 'n-pub', body: '공개 글', public: true, hidden: false };
  assert.deepEqual(mergeReadReviewLine(null, privLine), privLine);
  assert.deepEqual(mergeReadReviewLine(null, pubLine), pubLine);
  assert.deepEqual(mergeReadReviewLine(privLine, pubLine), privLine);

  const deleteRequests: string[] = [];
  let deleteMode: 'fail' | 'defer' = 'fail';
  let resolveDeferredDelete = null as ((v: Record<string, unknown>) => void) | null;

  const call = async (r: import('../../../lib/flow/task-unit/server/flow-notes-wire').FlowNotesRequest): Promise<Record<string, unknown>> => {
    // 'mine' ALWAYS returns an empty list throughout this test.
    if (r.kind === 'mine') return { ok: true, notes: [] };
    if (r.kind === 'put') return { ok: true, id: 'saved-pub-id', public: r.public };
    if (r.kind === 'delete') {
      deleteRequests.push(r.id);
      if (deleteMode === 'fail') return { ok: false, reason: 'unavailable' };
      return await new Promise<Record<string, unknown>>((resolve) => { resolveDeferredDelete = resolve; });
    }
    return { ok: true };
  };

  const h = makeHookHarness((ctx) => {
    if (ctx === FlowNotesContext) return call;
    if (ctx === FirstCutContext) return localCut;
    return null;
  });
  t.after(h.unmount);

  const renderRow = () => h.render(() => FlowLineRow({ taskId: target.id, store: storeStub, target, canPublish: true })!);
  const html = () => renderToStaticMarkup(renderRow());
  const byAttr = (attr: string) => {
    const found = findElements(renderRow(), (el) => attr in el.props)[0];
    assert.ok(found, `expected element with ${attr}`);
    return found.props as Record<string, (...args: unknown[]) => unknown>;
  };

  renderRow();
  await settle();

  // 1. Public save -> head stays public even though 'mine' answered []
  byAttr('data-review-edit').onClick();
  byAttr('data-review-input').onChange({ currentTarget: { value: '도움이 됐어요' } });
  byAttr('data-review-public').onChange({ currentTarget: { checked: true } });
  byAttr('data-review-save').onClick();
  await settle();
  assert.ok(html().includes(MY_LINE_COPY.shown), 'public save shows public head');

  // 2. Failed delete -> sends delete with saved id, keeps line, shows failure text, NO '후기를 지웠어요'
  byAttr('data-loopa-my-line-delete').onClick();
  byAttr('data-loopa-my-line-delete-yes').onClick();
  await settle();
  assert.deepEqual(deleteRequests, ['saved-pub-id']);
  const afterFail = html();
  assert.ok(!afterFail.includes('후기를 지웠어요'), 'no success text on failed delete');
  assert.ok(afterFail.includes('도움이 됐어요'), 'failed delete keeps the line');
  assert.ok(afterFail.includes('삭제를 마치지 못했어요.'), 'failed delete shows failure text');

  // 3. Retry delete with deferred resolution -> success text appears ONLY AFTER server answers ok
  deleteRequests.length = 0;
  deleteMode = 'defer';
  byAttr('data-review-retry').onClick();
  await settle();
  assert.deepEqual(deleteRequests, ['saved-pub-id'], 'exactly one delete request with saved id');
  assert.ok(resolveDeferredDelete, 'delete request is in flight');
  assert.ok(!html().includes('후기를 지웠어요'), 'no success text before server resolves ok');

  resolveDeferredDelete!({ ok: true });
  await settle();
  const afterOk = html();
  assert.equal(deleteRequests.length, 1);
  assert.ok(afterOk.includes('후기를 지웠어요.'), 'success text appears after ok');
  assert.ok(afterOk.includes('되돌리기'), 'undo row appears after ok');
});

// ---------------------------------------------------------------------------
// Round 2 D: Unknown link state renders neither '비공개' nor '링크로 보냄'
// ---------------------------------------------------------------------------
test('Round 2 D: list failed hides 공개/비공개 badge on plan card and pasted preview; answered list shows exact state', () => {
  const pastedText = '● 검진 준비\n이정표: 검진일\n검진일 전날 금식하기\n검진일 당일 병원 가기';
  const plan = pastedV14Read(pastedText).draft!;
  const draft: PlanDraft = {
    id: 'p-unk', text: pastedText, anchorDate: null, on: [], picks: {}, from: null,
    insertedFolderId: 'f-unk', insertedPlan: plan, createdAt: 1, updatedAt: NOW - 1000,
  };
  const folders: TuFolder[] = [{ id: 'f-unk', title: '검진 준비', deleted_at: null } as TuFolder];
  const liveLink: OwnedFlow = {
    id: 'link-unk', folderId: 'f-unk', seq: 1, archived: false, link: true, draft: null,
    published: { ...plan as FlowDraft, flowId: 'link-unk', versionId: 'v1', number: 1, publishedAt: '2026-12-13T01:00:00Z' },
  };

  // List failed / not answered -> linksKnown: false -> published: null -> no badge at all
  const unknownMerged = mergeMyFlows({ planDrafts: [draft], folders, today: TODAY, nowMs: NOW, linksKnown: false });
  assert.equal(unknownMerged[0].published, null);
  const unknownSent = buildSentList({ planDrafts: [draft], folders, today: TODAY, nowMs: NOW, linksKnown: false });
  assert.equal(unknownSent.drafts[0].published, null);

  const hubFailed = renderToStaticMarkup(React.createElement(FlowHubStart, {
    tab: 'mine', onTab: () => {}, catalog: [], failed: false, myFlows: unknownSent.drafts, today: TODAY,
    readOnly: false, canUseFlows: true, onClose: () => {}, onNewBlank: () => {}, onMakeFromFolder: () => {},
    onExample: () => {}, onEditMyFlow: () => {}, onReuseMyFlow: () => {},
  }));
  assert.ok(!hubFailed.includes('비공개'), 'no 비공개 when list failed');
  assert.ok(!hubFailed.includes('링크로 보냄'), 'no 링크로 보냄 when list failed');
  assert.ok(!hubFailed.includes('data-flow-status='), 'no status badge when list failed');

  // Pasted preview screen with unknown published (null) -> neither 비공개 nor 링크 공유 중 / 링크로 보냄
  const previewUnknown = renderToStaticMarkup(React.createElement(FlowPreviewScreen, {
    model: publishModel(plan, TODAY), onBack: () => {},
    actions: {
      published: null, linkOnly: true, publishBlocked: null, editDisabled: false,
      editLabel: '폴더 보기', onEdit: () => {}, onPublish: () => {}, onCopyLink: () => {},
    },
  }));
  assert.ok(!previewUnknown.includes('비공개'));
  assert.ok(!previewUnknown.includes('링크 공유 중'));
  assert.ok(!previewUnknown.includes('링크로 보냄'));
  assert.ok(!previewUnknown.includes('data-flow-status='));

  // List answered WITH live link -> '링크로 보냄'
  const withLink = buildSentList({ owned: [liveLink], planDrafts: [draft], folders, today: TODAY, nowMs: NOW, linksKnown: true });
  assert.equal(withLink.drafts[0].published, true);
  const hubWithLink = renderToStaticMarkup(React.createElement(FlowHubStart, {
    tab: 'mine', onTab: () => {}, catalog: [], failed: false, myFlows: withLink.drafts, today: TODAY,
    readOnly: false, canUseFlows: true, onClose: () => {}, onNewBlank: () => {}, onMakeFromFolder: () => {},
    onExample: () => {}, onEditMyFlow: () => {}, onReuseMyFlow: () => {},
  }));
  assert.match(hubWithLink, /data-flow-status="published">링크로 보냄</);

  // List answered WITHOUT live link -> '비공개'
  const withoutLink = buildSentList({ owned: [], planDrafts: [draft], folders, today: TODAY, nowMs: NOW, linksKnown: true });
  assert.equal(withoutLink.drafts[0].published, false);
  const hubWithoutLink = renderToStaticMarkup(React.createElement(FlowHubStart, {
    tab: 'mine', onTab: () => {}, catalog: [], failed: false, myFlows: withoutLink.drafts, today: TODAY,
    readOnly: false, canUseFlows: true, onClose: () => {}, onNewBlank: () => {}, onMakeFromFolder: () => {},
    onExample: () => {}, onEditMyFlow: () => {}, onReuseMyFlow: () => {},
  }));
  assert.match(hubWithoutLink, /data-flow-status="private">비공개</);
});

// ---------------------------------------------------------------------------
// Round 2 E: Lunar [날짜까지] waits for lunar table; 3rd occurrence after load
// ---------------------------------------------------------------------------
test('Round 2 E: lunar [날짜까지] is disabled before lunar table loads and uses 3rd occurrence (2029-12-04) after load', async () => {
  const lunarRule = { freq: 'yearly' as const, calendar: 'lunar' as const, month: 10, month_day: 29 };
  const startDay = '2026-12-14';
  const props = {
    draft: { title: '음력 일정', rule: lunarRule, start_date: startDay, ends: { kind: 'none' as const } },
    minDay: startDay,
    save: async () => {},
    close: () => {},
  };

  try {
    // Before load: never fall back to +730d (2028-12-13); button is disabled and clicking sets no until date.
    setLunarConverter(null);
    assert.equal(defaultRepeatUntilDate(lunarRule, startDay), null);
    const unloadedHtml = renderToStaticMarkup(React.createElement(RepeatRuleSheet, props));
    assert.match(unloadedHtml, /disabled=""[^>]*data-v4-lunar-until=""|data-v4-lunar-until=""[^>]*disabled=""/);
    assert.ok(!unloadedHtml.includes('2028-12-13'));

    const hBefore = makeHookHarness();
    try {
      let tree = hBefore.render(() => RepeatRuleSheet(props));
      const untilBtn = findElements(tree, (el) => el.type === 'button' && 'data-v4-lunar-until' in el.props)[0];
      assert.ok(untilBtn);
      assert.equal(untilBtn.props.disabled, true);
      (untilBtn.props.onClick as () => void)();
      tree = hBefore.render(() => RepeatRuleSheet(props));
      const endsGroup = findElements(tree, (el) => 'data-v4-repeat-ends' in el.props)[0];
      assert.equal(endsGroup?.props['data-v4-repeat-ends'], 'none');
    } finally {
      hBefore.unmount();
    }

    // After load: default is 3rd occurrence (2029-12-04), button is enabled, clicking selects 2029-12-04.
    await loadLunar();
    assert.equal(defaultRepeatUntilDate(lunarRule, startDay), '2029-12-04');
    const loadedHtml = renderToStaticMarkup(React.createElement(RepeatRuleSheet, props));
    assert.doesNotMatch(loadedHtml, /disabled=""[^>]*data-v4-lunar-until=""|data-v4-lunar-until=""[^>]*disabled=""/);

    const hAfter = makeHookHarness();
    try {
      let tree = hAfter.render(() => RepeatRuleSheet(props));
      const untilBtn = findElements(tree, (el) => el.type === 'button' && 'data-v4-lunar-until' in el.props)[0];
      assert.ok(untilBtn);
      assert.equal(untilBtn.props.disabled, false);
      (untilBtn.props.onClick as () => void)();
      tree = hAfter.render(() => RepeatRuleSheet(props));
      const dateInput = findElements(tree, (el) => el.type === 'input' && el.props.type === 'date')[0];
      assert.equal(dateInput?.props.value, '2029-12-04');
    } finally {
      hAfter.unmount();
    }
  } finally {
    setLunarConverter(null);
  }
});
