'use client';
// 끝이 있는 폴더 v1.2 §4 [다시 하기] (planning folder-finite/FOLDER-FINITE-v1.md): this folder sent to myself and taken again —
// the draft 계획 공유하기 would send (folder-to-flow; memos and records never go), with every dated task that can count from
// a 기준 날 sent as its gap from it, opened in the '이 Flow로 새 폴더 만들기' sheet (new name, new 기준 날 or 나중에 정하기).
// The new folder is one command; its 되돌리기 takes it away. The folder it came from is not written. Loaded lazily from
// FolderV2Detail (G-02: folder-to-flow is never on the first load).
import { useEffect, useMemo } from 'react';
import { folderToFlowV14, type FolderToFlowInput } from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import type { PutV14Result } from '../../../../lib/flow/task-unit/flow/put-v14';
import { FlowSendNewFolder, type NewFolderStore } from '../flows/FlowSendNewFolder';
import { snack } from '../today/preview-context';

export function againDraft(input: FolderToFlowInput) {
  const linkFixed = folderToFlowV14(input, {}).rows.filter(r => r.linkable).map(r => r.key);
  const sent = folderToFlowV14(input, { linkFixed });
  return sent.shape === 'empty' ? null : sent.draft;
}

export default function FolderAgain({ input, store, today, close, onCreated, afterUndo }: {
  input: FolderToFlowInput;
  store: NewFolderStore;
  today: string;
  close: () => void;
  onCreated: (result: PutV14Result & { folderName: string }) => void;
  /** 되돌리기 of the new folder: back to this folder's 끝난 화면. */
  afterUndo?: () => void;
}) {
  const draft = useMemo(() => { try { return againDraft(input); } catch { return null; } }, [input]);
  useEffect(() => { if (!draft) { snack({ text: '다시 할 일이 없어요.' }); close(); } }, [draft, close]);
  if (!draft) return null;
  return <FlowSendNewFolder draft={draft} store={store} today={today} close={close} onCreated={onCreated} afterUndo={afterUndo} />;
}
