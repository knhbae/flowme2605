import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlanDraft } from '../../../lib/flow/task-unit/authoring/drafts';
import { mergeMyFlows } from '../../../lib/flow/task-unit/compute/flow-hub';
import { buildSentList } from '../../../lib/flow/task-unit/compute/sent-list';
import type { FlowImport, FlowState, OwnedFlow } from '../../../lib/flow/task-unit/flow/api';
import { FLOW_LINE_COPY } from '../../../lib/flow/task-unit/flow/loopa';
import { pastedV14Read } from '../../../lib/flow/task-unit/flow/paste-v14';
import { applyReview, type ReviewLine } from '../../../lib/flow/task-unit/flow/review-state';
import type { FlowDraft, FlowPublic } from '../../../lib/flow/task-unit/flow/types';
import type { RecordNote } from '../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../lib/flow/task-unit/model/types';
import { occurrencesBetween } from '../../../lib/flow/task-unit/repeat/engine';
import { datePreviewRows, evaluateLimits, refreshPreviewModel, type ImportPreviewModel } from './import/preview-model';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => {
  m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) });
};
Object.assign(globalThis, { React });

const { importListEffectKey, runImportWrite, durableRequest } = req('./flow-public/ImportFolder') as typeof import('./flow-public/ImportFolder');
const { draftOpenTarget, FlowHubStart } = req('./authoring/PlanAuthoring') as typeof import('./authoring/PlanAuthoring');
const { confirmedReviewLine, mergeReadReviewLine, reviewHeadState, MY_LINE_COPY } = req('./loopa/MyFlowLine') as typeof import('./loopa/MyFlowLine');
const { toastDurationMs, TOAST_MS, TOAST_ACTION_MS } = req('./today/Toast') as typeof import('./today/Toast');
const { shouldDismissReview } = req('./actions/TaskActions') as typeof import('./actions/TaskActions');
const { defaultRepeatUntilDate } = req('./repeat/RepeatRuleSheet') as typeof import('./repeat/RepeatRuleSheet');
const { DateSheet } = req('./line/DateSheet') as typeof import('./line/DateSheet');
const { FlowImportSheet } = req('./import/FlowImportSheet') as typeof import('./import/FlowImportSheet');
const { newFolderModel, newPasteFolderModel } = req('./flows/FlowSendNewFolder') as typeof import('./flows/FlowSendNewFolder');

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

  // draftOpenTarget routing decisions
  assert.equal(draftOpenTarget(draftLive, folders, true, 'open'), 'publish');
  assert.equal(draftOpenTarget(draftLive, folders, false, 'open'), 'folder');
  assert.equal(draftOpenTarget(draftLive, folders, true, 'edit'), 'text');
  assert.equal(draftOpenTarget(draftLive, folders, false, 'edit'), 'text');
  assert.equal(draftOpenTarget(draftUninserted, folders, true, 'open'), 'import');
  assert.equal(draftOpenTarget(draftUninserted, folders, true, 'edit'), 'import');
  assert.equal(draftOpenTarget({ ...draftLive, insertedFolderId: 'f-del' }, folders, true, 'open'), 'import');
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

  // (c) initialAnchorDate restores chosen milestone date without altering saved text
  const rawPlan = '● 건강검진\n이정표: 검진일\n검진일 전날 금식하기\n검진일 당일 병원 가기';
  const parsed = pastedV14Read(rawPlan);
  assert.ok(parsed.draft && parsed.body);
  const restoredFlow = newFolderModel(parsed.draft, [], TODAY, '2027-01-01');
  assert.equal(restoredFlow.milestones[0].date, '2027-01-01');
  assert.deepEqual(restoredFlow.lines.map((l) => l.date), ['2026-12-31', '2027-01-01']);

  const restoredPaste = newPasteFolderModel(parsed.body, parsed.draft, [], TODAY, '2027-01-01');
  assert.equal(restoredPaste.milestones[0].date, '2027-01-01');
  assert.deepEqual(restoredPaste.lines.map((l) => l.date), ['2026-12-31', '2027-01-01']);
});
