'use client';
/**
 * Flow 보내기 F3 (12/4): [다른 방법] → '이 Flow로 새 폴더 만들기' (mockup flow-write-send-v2.html ⑤). The draft the send sheet
 * would send (F1 folderToFlowV14 `draft`, nothing else) goes through the import preview (FlowImportSheet, the same sheet and
 * the same one calculation path as a Flow import: rereadFlowPreview → place-v14), then into one new folder of my own
 * (flow/put-v14: the rows createImport writes, as ordinary store operations). 되돌리기 undoes that one command.
 * Rendered by FlowSendSheet (React.lazy from FolderV2Detail) and, lazily, by the Flow screen (authoring/PlanAuthoring: pasted
 * v1.4 plan text, a v1.4 draft taken again; Codex next1 r1 FIX 2): nothing here is on the first load.
 */
import { useState } from 'react';
import '../import/import-v14.css';
import { FlowImportSheet } from '../import/FlowImportSheet';
import { PasteImportSheet } from '../import/PasteImportSheet';
import { activeLinesOf, fromFlowPublic, fromPastedText, rereadFlowPreview, rereadPastePreview, updateMilestoneDate, type ImportPreviewModel } from '../import/preview-model';
import { uniqueFolderName } from '../../../../lib/flow/task-unit/compute/folder-journey-open';
import { pasteStepId } from '../../../../lib/flow/task-unit/flow/link-update';
import { FLOW_FIRST_ANCHOR } from '../../../../lib/flow/task-unit/flow/place-v14';
import { putV14Ops, type PutV14Result } from '../../../../lib/flow/task-unit/flow/put-v14';
import { ANCHOR_SERIES_WRITE } from '../../../../lib/flow/task-unit/model/anchor-series';
import type { FlowDraftV14, FlowPublicV14, TakeChoiceV14 } from '../../../../lib/flow/task-unit/flow/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack } from '../today/preview-context';

export type NewFolderStore = Pick<TuStore, 'readOnly' | 'getFolders' | 'getTasks' | 'getRepeats' | 'commitOps' | 'getAnchorSeries' | 'seriesWrite'> & { deviceId?: string };

export const PUT_ERROR_TEXT: Record<string, string> = {
  'folder-name': '같은 이름의 폴더가 이미 있어요. 폴더 이름을 바꿔 주세요.',
  empty: '넣을 할 일이 없어요.',
  limit: '할 일이나 폴더가 너무 많아 만들지 못했어요.',
  // Codex next1 r1 FIX 1: a new folder goes in as one command or not at all (nothing was written).
  'too-big': '할 일이 너무 많아 한 번에 만들 수 없어요. 줄을 덜고 다시 넣어 주세요.',
  invalid: '날짜와 할 일을 확인한 뒤 다시 해 주세요.',
  'read-only': '이 탭에서는 읽을 수만 있어 새 폴더를 만들지 못했어요.',
  // r3 rule 5: a repeat waiting for its 이정표's date cannot be kept as a rule right now; nothing was written.
  'series-off': '지금은 날짜를 정하고 넣어 주세요.',
};

export type AnchorDateMap = Record<string, string | null>;

export function milestoneDateMap(milestones: readonly { key: string; date: string | null; base?: unknown }[]): AnchorDateMap {
  const out: AnchorDateMap = {};
  for (const ms of milestones) if (!ms.base) out[ms.key] = ms.date;
  return out;
}

function sameAnchorDates(a: AnchorDateMap, b: AnchorDateMap): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every(k => Object.hasOwn(b, k) && a[k] === b[k]);
}

/** The draft as the preview reads a Flow. It has no Flow id: it never leaves this device. */
export function previewFlowOf(draft: FlowDraftV14): FlowPublicV14 {
  return { ...draft, flowId: '', versionId: '', number: 1, publishedAt: '' };
}
/** Every step taken; every 이정표 '나중에 정하기' until a date is chosen in the sheet (or restored from initialAnchorDates). */
export function firstChoice(draft: FlowDraftV14, initialAnchorDates?: Readonly<AnchorDateMap> | null): TakeChoiceV14 {
  const roots = draft.anchors ?? [];
  if (!roots.length) {
    const anchor = initialAnchorDates && Object.hasOwn(initialAnchorDates, FLOW_FIRST_ANCHOR)
      ? initialAnchorDates[FLOW_FIRST_ANCHOR] ?? null
      : null;
    return { anchor, selected: draft.steps.map(s => s.id), past: {} };
  }
  const anchors: AnchorDateMap = {};
  if (initialAnchorDates) {
    for (const a of roots) {
      if (!a.base && Object.hasOwn(initialAnchorDates, a.key)) anchors[a.key] = initialAnchorDates[a.key] ?? null;
    }
  }
  const firstKey = roots[0].key;
  const anchor = Object.hasOwn(anchors, firstKey) ? anchors[firstKey] : null;
  return { anchor, selected: draft.steps.map(s => s.id), past: {}, ...(Object.keys(anchors).length ? { anchors } : {}) };
}
/** The preview model the sheet opens with (folder name: the Flow's title, made unique among my folders). */
export function newFolderModel(draft: FlowDraftV14, folders: Parameters<typeof uniqueFolderName>[1], today: string, initialAnchorDates?: Readonly<AnchorDateMap> | null): ImportPreviewModel {
  const flow = previewFlowOf(draft);
  const opened = fromFlowPublic(flow, firstChoice(draft, initialAnchorDates), today, { folderName: uniqueFolderName(draft.title, folders), followDates: false });
  return rereadFlowPreview(flow, opened, today, { followDates: false }).model;
}
/** The preview model the paste sheet opens with (plan-shape detection + milestone date ask). */
export function newPasteFolderModel(text: string, draft: FlowDraftV14, folders: Parameters<typeof uniqueFolderName>[1], today: string, initialAnchorDates?: Readonly<AnchorDateMap> | null): ImportPreviewModel {
  const folder = { id: null, name: uniqueFolderName(draft.title, folders), color: 'slate' as const, isNew: true };
  let model = fromPastedText(text, { today, folder, folderOptions: [folder] });
  if (!initialAnchorDates || !model.milestones.length) return model;
  let changed = false;
  for (const ms of model.milestones) {
    if (!ms.base && Object.hasOwn(initialAnchorDates, ms.key) && initialAnchorDates[ms.key] !== ms.date) {
      model = updateMilestoneDate(model, ms.key, initialAnchorDates[ms.key] ?? null);
      changed = true;
    }
  }
  return changed ? rereadPastePreview(text, model, today) : model;
}
/** Only the steps the maker kept. Never send the dated placement or the folder's other data. */
export function selectedPasteDraft(draft: FlowDraftV14, model: ImportPreviewModel,
  put?: Pick<ReturnType<typeof putV14Ops>, 'folderId' | 'stepRows'>): FlowDraftV14 {
  const ids = new Set(activeLinesOf(model).map(line => line.id));
  const steps = draft.steps.filter(st => ids.has(st.id)).map(st => {
    if (!put) return st;
    const row = put.stepRows.get(st.id);
    if (!row) throw { reason: 'invalid' };
    return { ...st, id: pasteStepId(put.folderId, row) };
  });
  if (steps.length !== ids.size) throw { reason: 'invalid' };
  if (!put && steps.length === draft.steps.length) return draft;
  const used = new Set(steps.map(st => st.sectionKey));
  return { ...draft, steps, ...(draft.sections ? { sections: draft.sections.filter(section => used.has(section.key)) } : {}) };
}
/** What the sheet's [N개 넣기] saves: the operations for the model as shown (its choice is read again from the Flow). */
export function newFolderOps(store: Pick<NewFolderStore, 'getFolders' | 'getTasks' | 'getRepeats' | 'getAnchorSeries' | 'seriesWrite'>, draft: FlowDraftV14, model: ImportPreviewModel, today: string) {
  const read = rereadFlowPreview(previewFlowOf(draft), model, today, { followDates: false });
  return putV14Ops({ folders: store.getFolders(), tasks: store.getTasks(), repeats: store.getRepeats(), series: store.getAnchorSeries?.() ?? [] },
    { draft, choice: read.choice, folderName: read.model.folder.name, today }, undefined, undefined,
    { series: ANCHOR_SERIES_WRITE && store.seriesWrite !== false });
}

export function FlowSendNewFolder({ draft, pastedText, initialAnchorDates = null, onAnchorDatesChange, confirmInsert, store, today, close, onCreated, afterUndo, say = text => snack({ text }), splitNotice }: {
  draft: FlowDraftV14;
  /** Pasted plan text from PlanAuthoring: opens PasteImportSheet (plan-shape detection + milestone date ask). */
  pastedText?: string;
  initialAnchorDates?: Readonly<AnchorDateMap> | null;
  onAnchorDatesChange?: (dates: AnchorDateMap) => void;
  confirmInsert?: () => boolean;
  /** QA mvp-first #8: a split draft lists its step titles in the preview. */
  splitNotice?: string;
  store: NewFolderStore;
  today: string;
  /** Back to the send sheet. */
  close: () => void;
  /** After the folder is in: the send sheet closes and opens it. */
  onCreated: (result: PutV14Result & { folderName: string }, selectedPlan?: FlowDraftV14) => void;
  /** After its 되돌리기 took the new folder away (끝이 있는 폴더 [다시 하기]: back to the folder it came from). */
  afterUndo?: () => void;
  /** Where a refusal is said (the app's snack; the Flow screen, over which it would not show, passes its own toast). */
  say?: (text: string) => void;
}) {
  const usePasteSheet = !!pastedText && !splitNotice;
  const [model, setModel] = useState<ImportPreviewModel>(() =>
    usePasteSheet
      ? newPasteFolderModel(pastedText!, draft, store.getFolders(), today, initialAnchorDates)
      : newFolderModel(draft, store.getFolders(), today, initialAnchorDates),
  );
  const [busy, setBusy] = useState(false);
  const updateModel = (next: ImportPreviewModel) => {
    const updated = usePasteSheet
      ? rereadPastePreview(pastedText!, next, today)
      : rereadFlowPreview(previewFlowOf(draft), next, today, { followDates: false }).model;
    const prevDates = milestoneDateMap(model.milestones);
    const nextDates = milestoneDateMap(updated.milestones);
    setModel(updated);
    if (!sameAnchorDates(prevDates, nextDates)) onAnchorDatesChange?.(nextDates);
  };
  async function submit(final: ImportPreviewModel) {
    if (busy) return;
    if (store.readOnly) { say(PUT_ERROR_TEXT['read-only']); return; }
    if (confirmInsert && !confirmInsert()) return;
    setBusy(true);
    try {
      const { ops, stepRows, ...result } = newFolderOps(store, draft, final, today);
      // Paste sheet only: the steps kept, for the link preview and the draft's insertedPlan. The Flow sheet (a v1.4
      // draft taken again) opens the folder as before; its reopened draft goes to the folder path.
      const selectedPlan = usePasteSheet ? selectedPasteDraft(draft, final, { ...result, stepRows }) : undefined;
      await store.commitOps(ops);
      const folderName = final.folder.name.trim();
      onCreated({ ...result, folderName }, selectedPlan);
      const fixed = store.seriesWrite === false && result.repeats && result.milestones;
      snack({ text: `‘${folderName}’ 폴더를 만들었어요`, sub: fixed ? '기준 날을 바꿔도 반복 날짜는 그대로예요' : `할 일 ${result.placed}개를 넣었어요`, undo: { firstOpId: result.firstOpId },
        ...(afterUndo ? { afterUndo } : {}) });
    } catch (e) {
      const reason = e && typeof e === 'object' && 'reason' in e ? String((e as { reason: unknown }).reason) : '';
      say(PUT_ERROR_TEXT[reason] ?? '새 폴더를 만들지 못했어요. 다시 해 주세요.');
      setBusy(false);
    }
  }
  if (usePasteSheet) {
    return (
      <PasteImportSheet
        planDraft={draft}
        model={model}
        onChange={updateModel}
        onSubmit={final => void submit(final)}
        close={() => { if (!busy) close(); }}
        busy={busy}
        presentation="modal"
      />
    );
  }
  return (
    <FlowImportSheet
      model={model}
      onChange={updateModel}
      onSubmit={final => void submit(final)}
      close={() => { if (!busy) close(); }}
      busy={busy}
      presentation="modal"
      splitNotice={splitNotice}
      stepTitles={splitNotice ? draft.steps.map(s => s.title) : undefined}
    />
  );
}
