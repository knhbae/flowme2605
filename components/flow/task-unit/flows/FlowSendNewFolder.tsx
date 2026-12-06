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
import { fromFlowPublic, rereadFlowPreview, type ImportPreviewModel } from '../import/preview-model';
import { uniqueFolderName } from '../../../../lib/flow/task-unit/compute/folder-journey-open';
import { isPostMilestoneDueOnly } from '../../../../lib/flow/task-unit/flow/place-v14';
import { putV14Ops, type PutV14Result } from '../../../../lib/flow/task-unit/flow/put-v14';
import type { FlowDraftV14, FlowPublicV14, TakeChoiceV14 } from '../../../../lib/flow/task-unit/flow/types';
import { deviceWaitingRepeatBox, type WaitingRepeatBox } from '../../../../lib/flow/task-unit/flow/waiting-repeats';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack } from '../today/preview-context';

export type NewFolderStore = Pick<TuStore, 'readOnly' | 'getFolders' | 'getTasks' | 'getRepeats' | 'commitOps'> & { deviceId?: string };

export const PUT_ERROR_TEXT: Record<string, string> = {
  'folder-name': '같은 이름의 폴더가 이미 있어요. 폴더 이름을 바꿔 주세요.',
  empty: '넣을 할 일이 없어요.',
  limit: '할 일이나 폴더가 너무 많아 만들지 못했어요.',
  // Codex next1 r1 FIX 1: a new folder goes in as one command or not at all (nothing was written).
  'too-big': '할 일이 너무 많아 한 번에 만들 수 없어요. 줄을 덜고 다시 넣어 주세요.',
  invalid: '날짜와 할 일을 확인한 뒤 다시 해 주세요.',
  'read-only': '이 탭에서는 읽을 수만 있어 새 폴더를 만들지 못했어요.',
  'waiting-storage': '이 브라우저에 반복 규칙을 저장할 수 없어요. 이정표 날짜를 정한 뒤 다시 넣어 주세요.',
};

/** The draft as the preview reads a Flow. It has no Flow id: it never leaves this device. */
export function previewFlowOf(draft: FlowDraftV14): FlowPublicV14 {
  return { ...draft, flowId: '', versionId: '', number: 1, publishedAt: '' };
}
/** Every step taken; every 이정표 '나중에 정하기' until a date is chosen in the sheet. */
export function firstChoice(draft: FlowDraftV14): TakeChoiceV14 {
  const startFromAnchor = draft.anchors?.length
    ? draft.steps.filter(s => isPostMilestoneDueOnly(s)).map(s => s.id)
    : [];
  return {
    anchor: null,
    selected: draft.steps.map(s => s.id),
    past: {},
    ...(startFromAnchor.length ? { startFromAnchor } : {}),
  };
}
/** The preview model the sheet opens with (folder name: the Flow's title, made unique among my folders). */
export function newFolderModel(draft: FlowDraftV14, folders: Parameters<typeof uniqueFolderName>[1], today: string): ImportPreviewModel {
  const flow = previewFlowOf(draft);
  const opened = fromFlowPublic(flow, firstChoice(draft), today, { folderName: uniqueFolderName(draft.title, folders) });
  return rereadFlowPreview(flow, opened, today).model;
}
/** What the sheet's [N개 넣기] saves: the operations for the model as shown (its choice is read again from the Flow). */
export function newFolderOps(store: Pick<NewFolderStore, 'getFolders' | 'getTasks' | 'getRepeats'>, draft: FlowDraftV14, model: ImportPreviewModel, today: string) {
  const read = rereadFlowPreview(previewFlowOf(draft), model, today);
  return putV14Ops({ folders: store.getFolders(), tasks: store.getTasks(), repeats: store.getRepeats() },
    { draft, choice: read.choice, folderName: read.model.folder.name, today });
}

export async function saveNewFolder(store: Pick<NewFolderStore, 'commitOps'>, put: ReturnType<typeof newFolderOps>, box: WaitingRepeatBox) {
  const { ops, ...result } = put;
  const pending = result.waitingRepeats;
  if (pending?.length && !box.keep(result.folderId, pending)) throw new Error('waiting-storage');
  try {
    await store.commitOps(ops);
  } catch (error) {
    if (pending?.length) box.drop(result.folderId);
    throw error;
  }
  return result;
}

export function FlowSendNewFolder({ draft, store, today, close, onCreated, say = text => snack({ text }) }: {
  draft: FlowDraftV14;
  store: NewFolderStore;
  today: string;
  /** Back to the send sheet. */
  close: () => void;
  /** After the folder is in: the send sheet closes and opens it. */
  onCreated: (result: PutV14Result & { folderName: string }) => void;
  /** Where a refusal is said (the app's snack; the Flow screen, over which it would not show, passes its own toast). */
  say?: (text: string) => void;
}) {
  const [model, setModel] = useState<ImportPreviewModel>(() => newFolderModel(draft, store.getFolders(), today));
  const [busy, setBusy] = useState(false);
  async function submit(final: ImportPreviewModel) {
    if (busy) return;
    if (store.readOnly) { say(PUT_ERROR_TEXT['read-only']); return; }
    setBusy(true);
    try {
      const put = newFolderOps(store, draft, final, today);
      const result = await saveNewFolder(store, put, deviceWaitingRepeatBox(store.deviceId));
      const folderName = final.folder.name.trim();
      onCreated({ ...result, folderName });
      snack({ text: `‘${folderName}’ 폴더를 만들었어요`, sub: `할 일 ${result.placed}개를 넣었어요`, undo: { firstOpId: result.firstOpId } });
    } catch (e) {
      const reason = e && typeof e === 'object' && 'reason' in e ? String((e as { reason: unknown }).reason) : e instanceof Error ? e.message : '';
      say(PUT_ERROR_TEXT[reason] ?? '새 폴더를 만들지 못했어요. 다시 해 주세요.');
      setBusy(false);
    }
  }
  return (
    <FlowImportSheet
      model={model}
      onChange={next => setModel(rereadFlowPreview(previewFlowOf(draft), next, today).model)}
      onSubmit={final => void submit(final)}
      close={() => { if (!busy) close(); }}
      busy={busy}
      presentation="modal"
      deviceOnlyWaitingRepeats
    />
  );
}
