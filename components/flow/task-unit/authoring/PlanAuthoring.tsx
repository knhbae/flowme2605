'use client';
/**
 * Flow 한곳 정리 1단계 (FLOW-HUB-v1.md) & 계획 만들기 v6.2 (preview accounts only).
 * Full screen over the app: Flow Hub ([예시 | 내 Flow N]), an example view, and the plan being written
 * (finished view ↔ 글로 쓰기). Reuses the existing catalog (99), local plan drafts ("쓰던 계획"),
 * server Flow drafts (FlowProvider list), FolderJourneyFlowSheet, and FolderJourneyReuseSheet.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  CATEGORIES,
  OFFICIAL_FILTER,
  indexCatalog,
  loadCatalog,
  type CatalogItem,
} from '../../../../lib/flow/task-unit/authoring/catalog';
import { draftBox, isBlankPlanText, newDraftId, type PlanDraft } from '../../../../lib/flow/task-unit/authoring/drafts';
import { leftNote, originSteps, planSourceBox } from '../../../../lib/flow/task-unit/authoring/plan-source';
import { anchorLineFor } from '../../../../lib/flow/task-unit/authoring/plan-doc';
import { buildPlanView } from '../../../../lib/flow/task-unit/authoring/plan-view';
import { buildPreviewModel, cardLine } from '../../../../lib/flow/task-unit/authoring/preview/model';
import { planToFlowDraft, type PlanImport } from '../../../../lib/flow/task-unit/authoring/to-flow-draft';
import { cutNotice, pastedV14Read } from '../../../../lib/flow/task-unit/flow/paste-v14';
import { mergeMyFlows, selectCatalogView, type MyFlowItem } from '../../../../lib/flow/task-unit/compute/flow-hub';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import { planAnchorName } from '../../../../lib/flow/task-unit/flow/plan-anchor-name';
import { planPutOps } from '../../../../lib/flow/task-unit/flow/plan-ops';
import { isV14Draft, V14_DRAFT_TEXT, type FlowDraft, type FlowDraftV14 } from '../../../../lib/flow/task-unit/flow/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { publicFlowPath, type FlowAccess } from '../flows/FlowContext';
import { pickDraft } from '../flows/FlowManager';
import { FolderJourneyFlowSheet, FolderJourneyReuseSheet } from '../folders/FolderJourneyParts';
import { FlowPreviewScreen, PublishConfirm } from './FlowPublishScreens';
import { useCompositionGuard } from './ime';
import { PlanScreen, type DoneInfo, type SaveState, type WorkingPlan } from './PlanScreen';
import { PUBLISH_CLOSED_LINE, publishBlock, publishModel, renamedAnchorText } from './publish-model';
import { MenuSheet, Sheet } from './Sheets';
import { TextScreen } from './TextScreen';
import { needsSplit, SPLIT_AI_COPY } from '../../../../lib/flow/task-unit/flow/split-ai';
import { SplitOfferSheet, usePasteSplitCall } from './SplitOffer';
import s from './authoring.module.css';
import { AskSheet } from '../ask/AskSheet';
import { SentAsksList } from '../ask/SentAsks';
import { useFirstCut } from '../FirstCut';
import { buildSentList } from '../../../../lib/flow/task-unit/compute/sent-list';
import { sentSource } from '../sent-list/sent-source';
import { SentListPanel } from '../sent-list/SentListPanel';
import { useSentDay } from '../sent-list/use-sent-day';
import { useSheet } from '../today/sheet-focus';
import { closeTopLayer } from '../today/back-layers';
import { snack } from '../today/preview-context';

export type FlowHubTab = 'examples' | 'mine';
const noSeries = () => undefined;

// Load the v1.4 import sheet only when a plan is ready to preview.
const NewFolderV14 = lazy(() => import('../flows/FlowSendNewFolder').then(m => ({ default: m.FlowSendNewFolder })));
const LazyFlowSendSheet = lazy(() => import('../flows/FlowSendSheet'));

type Screen = { kind: 'start' } | { kind: 'example'; id: string } | { kind: 'edit' } | { kind: 'text'; paste: boolean }
  | { kind: 'pasted'; folderId: string; plan: FlowDraftV14; confirm?: boolean }
  | { kind: 'preview'; flowId: string } | { kind: 'publish'; flowId: string };
type Toast = { message: string; undo?: () => void; action?: { label: string; run: () => void } };

const PLAN_KIND_LABEL: Record<string, string> = {
  date: '기준 날',
  repeat: '반복',
  calendar: '매년',
  none: '순서만',
};

export type DraftOpenTarget = 'publish' | 'folder' | 'import' | 'text' | 'edit';
export type DraftOpenAction =
  | { target: 'publish'; folderId: string; plan: FlowDraftV14 }
  | { target: 'folder'; folderId: string }
  | { target: 'text' | 'import' | 'edit' };
export function draftOpenAction(
  draft: PlanDraft,
  folders: readonly Pick<TuFolder, 'id' | 'deleted_at'>[],
  linkOnly: boolean,
  mode: 'open' | 'edit' = 'open',
): DraftOpenAction {
  const pasted = pastedV14Read(draft.text);
  const isPasted = !!(pasted.draft || pasted.notice);
  if (!isPasted) return { target: 'edit' };
  const hasLiveFolder = !!draft.insertedFolderId && folders.some((f) => f.id === draft.insertedFolderId && !f.deleted_at);
  if (mode === 'edit') return { target: hasLiveFolder ? 'text' : 'import' };
  if (hasLiveFolder && draft.insertedFolderId) {
    if (linkOnly && draft.insertedPlan) return { target: 'publish', folderId: draft.insertedFolderId, plan: draft.insertedPlan };
    return { target: 'folder', folderId: draft.insertedFolderId };
  }
  return { target: 'import' };
}
export function draftOpenTarget(
  draft: PlanDraft,
  folders: readonly Pick<TuFolder, 'id' | 'deleted_at'>[],
  linkOnly: boolean,
  mode: 'open' | 'edit' = 'open',
): DraftOpenTarget {
  return draftOpenAction(draft, folders, linkOnly, mode).target;
}

/** Only the maker screen loads both readers. The folder list only needs a count of drafts. */
export function summarizePlanDraft(d: PlanDraft, today: string) {
  try {
    const pasted = pastedV14Read(d.text).draft;
    if (pasted) return { title: pasted.title, kindLabel: pasted.anchors?.length ? '기준 날' : '순서만', stepCount: pasted.steps.length };
    const view = buildPlanView(d.text, { today, anchorDate: d.anchorDate, on: d.on, picks: d.picks });
    return { kindLabel: PLAN_KIND_LABEL[view.kind] ?? '순서만', stepCount: view.includedCount };
  } catch {
    return { kindLabel: '순서만', stepCount: 0 };
  }
}

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/** "1/18 일요일" for the line under 할 일 N개 넣었어요. */
export function startDayLabel(day: string): string {
  const d = new Date(day + 'T12:00:00Z');
  return Number(day.slice(5, 7)) + '/' + Number(day.slice(8)) + ' ' + '일월화수목금토'[d.getUTCDay()] + '요일';
}

/** The first day anything put in a folder lands on (its tasks' days and its repeats' first days); null when none has one. */
export function folderStartDay(folderId: string, tasks: readonly TuTask[], repeats: readonly { folder_id: string | null; start_date: string | null; deleted_at: string | null }[]): string | null {
  let first: string | null = null;
  for (const t of tasks) if (t.folder_id === folderId && !t.deleted_at && !t.parent_id && t.do_date && (!first || t.do_date < first)) first = t.do_date;
  for (const r of repeats) if (r.folder_id === folderId && !r.deleted_at && r.start_date && (!first || r.start_date < first)) first = r.start_date;
  return first;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

const PUT_FAILED: Record<string, string> = {
  'supplies-too-long': '한 할 일의 준비물은 500자까지 넣을 수 있어요. 준비물 목록을 줄이거나 두 할 일로 나눠 주세요.',
  'folder-name': '같은 이름의 폴더가 이미 있어요. 계획 이름을 바꾼 뒤 다시 넣어 주세요.',
  empty: '넣을 할 일이 없어요.',
  limit: '할 일이나 폴더가 너무 많아 넣지 못했어요.',
  invalid: '계획을 넣지 못했어요. 글로 쓰기에서 내용을 확인해 주세요.',
};

/** After a put the screen shows "할 일 N개 넣었어요 · 되돌리기" in place of the button, one per example or draft. */
export type PutDone = { key: string; count: number; firstOpId: string; folderId: string };

/** Read the put error without loading the writer into the editor. */
function putReason(e: unknown): string | null {
  const reason = e && typeof e === 'object' && 'reason' in e ? (e as { reason: unknown }).reason : null;
  return typeof reason === 'string' && reason in PUT_FAILED ? reason : null;
}

export type PlanAuthoringProps = {
  store: TuStore;
  today: string;
  flows: FlowAccess | null;
  folders?: readonly TuFolder[];
  tasks?: readonly TuTask[];
  initialTab?: FlowHubTab | 'auto';
  onOpenTask?: (id: string) => void;
  onOpenFolder?: (id: string) => void;
  onDraftsChange?: () => void;
  /** 공유 입구 (SHARE-ENTRY v1.1 2절 ④ Flow): shared list words, opened as if pasted. */
  initialText?: string;
  /** Invited maker entry ('계획 만들기'): publish by link (link.create) only, never listing/search. */
  linkPublishOnly?: boolean;
  onClose: () => void;
};

export default function PlanAuthoring({
  store,
  today,
  flows,
  folders,
  tasks,
  initialTab = 'examples',
  onOpenTask,
  onOpenFolder,
  onDraftsChange,
  initialText,
  linkPublishOnly = false,
  onClose,
}: PlanAuthoringProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const composing = useCompositionGuard(rootRef);
  // 부품 규칙 시트 (today/sheet-focus): focus as it opens, Tab inside; a full screen whose lines keep their own place over
  // the keyboard (PlanLines), so no lift.
  useSheet(rootRef, true, true);
  const deviceId = store.deviceId;
  const box = useMemo(() => draftBox(safeStorage(), deviceId), [deviceId]);
  const sources = useMemo(() => planSourceBox(safeStorage(), deviceId), [deviceId]);
  const [hubTab, setHubTab] = useState(initialTab);
  const [stack, setStack] = useState<Screen[]>([{ kind: 'start' }]);
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [examples, setExamples] = useState<Record<string, WorkingPlan>>({});
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('new');
  const [toast, setToast] = useState<Toast | null>(null);
  const [putting, setPutting] = useState(false);
  const puttingRef = useRef(false);
  const [done, setDone] = useState<PutDone[]>([]);
  const doneRef = useRef<PutDone[]>([]);
  /** A message to show once the browser's back step lands (one set before it would be cleared by the pop). */
  const afterPop = useRef<Toast | null>(null);
  const [drafts, setDrafts] = useState<PlanDraft[]>(() => box.list());
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  // 부탁 링크 (ASK-LINK v1.1): the make sheet, from + 만들기 or the 보낸 부탁 list.
  const [askOpen, setAskOpen] = useState(false);
  const [editingServerFlow, setEditingServerFlow] = useState<{
    folder: Pick<TuFolder, 'id' | 'title'>;
    flowId?: string;
    folderDeleted?: boolean;
  } | null>(null);
  const [reusingDraft, setReusingDraft] = useState<FlowDraft | null>(null);
  /** A v1.4 Flow on its way into a new folder (pasted v1.4 plan text, or a v1.4 draft taken again). */
  const [v14Take, setV14Take] = useState<{ draft: FlowDraftV14; pastedText?: string; source?: PlanDraft } | null>(null);
  const chosenAnchors = useRef<Record<string, Record<string, string | null>>>({});
  /** Invited makers with link publishing: send a link directly for a folder just created from a plan. */
  const [sendingFolderId, setSendingFolderId] = useState<string | null>(null);
  // 첫 판 4: a pasted text the reader could not split waits here for [AI로 단계 나누기] or [문단마다 한 단계로].
  const [splitOffer, setSplitOffer] = useState<string | null>(null);
  /** QA mvp-first #8: the preview after a split lists the step titles. */
  const [splitNotice, setSplitNotice] = useState<string>();
  const splitCall = usePasteSplitCall();
  const [publishBusy, setPublishBusy] = useState(false);
  const screen = stack[stack.length - 1];

  const storeFolders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const storeTasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const liveFolders = folders ?? storeFolders;
  const liveTasks = tasks ?? storeTasks;

  const notifyDraftsChange = useRef(onDraftsChange);
  notifyDraftsChange.current = onDraftsChange;

  // Browser back walks the screens; the overlay owns one history entry per screen.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const stackRef = useRef(stack);
  stackRef.current = stack;
  useEffect(() => {
    // A second mount (development re-run) reuses the entry instead of stacking another one.
    if ((window.history.state as { flowmePlan?: number } | null)?.flowmePlan) window.history.replaceState({ ...window.history.state, flowmePlan: 1 }, '');
    else window.history.pushState({ ...(window.history.state ?? {}), flowmePlan: 1 }, '');
    const pop = (event: PopStateEvent) => {
      const depth = (event.state as { flowmePlan?: number } | null)?.flowmePlan;
      const root = rootRef.current;
      if (event.state?.flowmeBack && (depth ?? 0) < stackRef.current.length && root &&
          (composing.current || closeTopLayer(root))) {
        window.history.pushState({ ...event.state, flowmePlan: stackRef.current.length }, '');
        return;
      }
      if (!depth) closeRef.current();
      else setStack((prev) => (depth < prev.length ? prev.slice(0, depth) : prev));
      setToast(afterPop.current);
      afterPop.current = null;
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  const push = useCallback((next: Screen) => {
    const out = [...stackRef.current, next];
    stackRef.current = out;
    window.history.pushState({ ...(window.history.state ?? {}), flowmePlan: out.length }, '');
    setStack(out);
    setToast(null);
  }, []);
  const back = useCallback(() => window.history.back(), []);

  useEffect(() => {
    let alive = true;
    loadCatalog().then((items) => { if (alive) setCatalog(items); }, () => { if (alive) setCatalogFailed(true); });
    return () => { alive = false; };
  }, []);

  // Autosave: shortly after each change, and at once when the page is hidden or the screen closes.
  const pending = useRef<PlanDraft | null>(null);
  const lastSaved = useRef<PlanDraft | null>(null);
  const flush = useCallback(() => {
    const d = pending.current;
    if (!d) return;
    pending.current = null;
    if (isBlankPlanText(d.text)) return;
    const ok = box.save(d, lastSaved.current?.id === d.id ? lastSaved.current : null);
    setSaveState(ok ? 'saved' : 'failed');
    if (ok) {
      lastSaved.current = d;
      setDrafts(box.list());
      notifyDraftsChange.current?.();
    }
  }, [box]);
  useEffect(() => {
    // Merely reopening a draft must not write it back over changes made in a second tab.
    if (!draft || draft === lastSaved.current || draft.insertedFolderId) return;
    pending.current = draft;
    const timer = setTimeout(flush, 250);
    return () => clearTimeout(timer);
  }, [draft, flush]);
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', hide); flush(); };
  }, [flush]);

  // Only tag the version submitted to the store. Saving the flag must not replay a stale autosave.
  const markInserted = (source: PlanDraft, folderId: string, applied = source) => {
    if (pending.current === source) pending.current = null;
    const saved = box.markInserted(source, folderId, applied);
    const inserted = { ...applied, insertedFolderId: folderId };
    if (saved && lastSaved.current === source) lastSaved.current = inserted;
    setDraft(current => current === source ? inserted : current);
    if (saved) { setDrafts(box.list()); notifyDraftsChange.current?.(); }
    else setSaveState('failed');
  };
  const confirmCopy = (source: PlanDraft) => {
    const stored = box.get(source.id);
    const folderId = source.insertedFolderId ?? (stored?.text === source.text ? stored.insertedFolderId : undefined);
    const inserted = folderId && store.getFolders().find(f => f.id === folderId && !f.deleted_at);
    return !inserted || window.confirm('이미 ‘' + inserted.title + '’ 폴더에 넣었어요. 새 폴더에 한 번 더 넣을까요?');
  };
  const updateDraft = useCallback((next: WorkingPlan) => {
    setDraft((d) => (d ? { ...d, ...next, insertedFolderId: undefined, insertedPlan: undefined, updatedAt: Date.now() } : d));
  }, []);

  const startNew = () => {
    flush();
    const now = Date.now();
    setDraft({ id: newDraftId(), text: '\n' + anchorLineFor('none'), anchorDate: null, on: [], picks: {}, from: null, createdAt: now, updatedAt: now });
    setSaveState('new');
    push({ kind: 'edit' });
  };
  const openDraft = (id: string, mode: 'open' | 'edit' = 'open') => {
    flush();
    const d = box.get(id);
    if (!d) { setDrafts(box.list()); notifyDraftsChange.current?.(); return; }
    lastSaved.current = d;
    setDraft(d);
    setSaveState('saved');
    const action = draftOpenAction(d, liveFolders, linkOnly, mode);
    if (action.target === 'publish') {
      push({ kind: 'pasted', folderId: action.folderId, plan: action.plan });
    } else if (action.target === 'folder') {
      // The maker screen closes here, so the hint goes to the app's notice, not this screen's toast.
      snack({ text: '폴더 ⋯ › 계획 공유하기에서 보낼 수 있어요.' });
      openCreatedFolder(action.folderId);
    } else if (action.target === 'text') {
      push({ kind: 'text', paste: false });
    } else if (action.target === 'import') {
      push({ kind: 'text', paste: true });
      showPaste(pastedV14Read(d.text), d);
    } else push({ kind: 'edit' });
  };
  const openExample = (id: string) => {
    const item = catalog?.find((x) => x.id === id);
    if (!item) return;
    setExamples((prev) => (prev[id] ? prev : { ...prev, [id]: { text: item.text, anchorDate: null, on: [], picks: {} } }));
    push({ kind: 'example', id });
  };
  const editExample = (id: string) => {
    const work = examples[id];
    if (!work) return;
    flush();
    const now = Date.now();
    setDraft({ id: newDraftId(), ...work, on: [...work.on], picks: { ...work.picks }, from: id, createdAt: now, updatedAt: now });
    setSaveState('new');
    push({ kind: 'edit' });
  };
  const removeDraft = () => {
    if (!draft) return;
    const gone = draft;
    pending.current = null;
    box.remove(gone.id);
    setDrafts(box.list());
    notifyDraftsChange.current?.();
    afterPop.current = {
      message: '쓰던 계획을 지웠어요.',
      undo: () => {
        box.save(gone);
        setDrafts(box.list());
        notifyDraftsChange.current?.();
        setToast(null);
      },
    };
    back();
  };
  const copy = async (text: string) => {
    const ok = await copyText(text);
    setToast({ message: ok ? '계획 글을 복사했어요.' : '복사하지 못했어요. 글로 쓰기에서 직접 골라 복사해 주세요.' });
  };
  const showToast = useCallback((t: Toast | null) => setToast(t), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  // "내 달력에 넣기": one new folder with the plan's tasks and repeats, through the store like any edit. The draft stays.
  const setDoneList = (next: PutDone[]) => { doneRef.current = next; setDone(next); };
  const undoPut = async (entry: PutDone) => {
    setToast(null);
    if (!store.canUndoCommand({ firstOpId: entry.firstOpId })) {
      setToast({ message: '그사이 넣은 할 일을 고쳐서 한 번에 되돌릴 수 없어요. 폴더에서 직접 지워 주세요.' });
      return;
    }
    try {
      await store.undo({ firstOpId: entry.firstOpId });
      setDoneList(doneRef.current.filter((d) => d !== entry));
      sources.drop(entry.folderId);
      setToast({ message: '넣은 할 일을 모두 뺐어요.' });
    } catch {
      setToast({ message: '되돌리지 못했어요. 폴더에서 직접 지워 주세요.' });
    }
  };
  // One put per example or draft until it is undone: a second tap cannot run another put whose refusal would hide 되돌리기.
  /** commit: writes the plan as it went in (the choices of 넣기 전 확인, 계획 시작을 이번 주로) — called only once the put succeeded. */
  const put = async (key: string, request: PlanImport, source: WorkingPlan, example: CatalogItem | null, commit: (next: WorkingPlan, folderId: string) => void) => {
    if (puttingRef.current || doneRef.current.some((d) => d.key === key)) return;
    if (!flows || store.readOnly) {
      setToast({ message: store.readOnly ? '지금은 읽기 전용이라 넣을 수 없어요.' : '지금은 넣을 수 없어요. 앱을 다시 열어 주세요.' });
      return;
    }
    puttingRef.current = true;
    setPutting(true);
    try {
      const result = await flows.putPlan({ draft: request.draft, choice: request.choice, folderName: request.folderName, today, editingPlan: true, ...(request.keep ? { keep: request.keep } : {}) }, planPutOps);
      commit(source, result.folderId);
      // "N개 넣었어요" counts what went in and shows up (each top task, each repeat with a day), not what was picked.
      setDoneList([...doneRef.current.filter((d) => d.key !== key), { key, count: result.placed, firstOpId: result.firstOpId, folderId: result.folderId }]);
      // The text that went in, under the new folder: a later 공개 of that folder can send it as planText (plan-source.ts).
      const omitted = new Set(Object.entries(request.choice.past).filter(([, c]) => c.action === 'omit').map(([id]) => id));
      const went = request.draft.steps.filter((st) => request.choice.selected.includes(st.id) && !omitted.has(st.id));
      // 12/1 flow-dates: how the plan counts its dates and each step's timing and words, for a later 'Flow로 만들기'.
      const anchorLabel = planAnchorName(source.text);
      sources.keep({ v: 1, folderId: result.folderId, text: source.text, anchorDate: request.choice.anchor, on: [...source.on], picks: { ...source.picks },
        from: example?.id ?? null, cat: example?.cat ?? null, left: example ? leftNote(example.check) : '',
        titles: went.map((st) => st.title), at: Date.now(), anchor: request.draft.anchor,
        ...(anchorLabel ? { anchorLabel } : {}),
        // flow-a1 #5: with the words each step shares by default ("7~8월에만"), for a later Flow 보내기.
        steps: originSteps(went, request.shared) });
      setToast(null);
    } catch (e) {
      const reason = putReason(e);
      setToast({ message: reason ? PUT_FAILED[reason] : '넣지 못했어요. 잠시 뒤 다시 해 주세요.' });
    } finally {
      puttingRef.current = false;
      setPutting(false);
    }
  };

  // Text entry and a reopened draft use exactly the same preview, including the original notes.
  const showPaste = ({ draft: read, notice, body, cut }: ReturnType<typeof pastedV14Read>, source?: PlanDraft) => {
    if (source && notice) { setToast({ message: notice }); return true; }
    if (!read) return false;
    if (store.readOnly) setToast({ message: '지금은 읽기 전용이라 넣을 수 없어요.' });
    else {
      flush();
      setV14Take({ draft: read, source, pastedText: linkPublishOnly && creatorOn ? body : undefined });
      if (cut) setToast({ message: cutNotice(cut) });
    }
    return true;
  };

  // 공유 입구: the shared words open once, the v1.4 import preview when they read as a plan (the same reading as a paste,
  // SHARE-ENTRY 수락 기준 5), otherwise a new draft holding them.
  const sharedText = useRef(initialText);
  useEffect(() => {
    const text = sharedText.current;
    sharedText.current = undefined;
    if (!text || !text.trim()) return;
    if (showPaste(pastedV14Read(text))) return;
    const now = Date.now();
    setDraft({ id: newDraftId(), text, anchorDate: null, on: [], picks: {}, from: null, createdAt: now, updatedAt: now });
    setSaveState('new');
    push({ kind: 'edit' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doneFor = (key: string): DoneInfo | null => {
    const d = done.find((x) => x.key === key);
    if (!d) return null;
    // 할 일 넣은 뒤 (Flow 흐름 v1 2번): the folder and its first day, [폴더 보기] (main) and [공개 초안으로]; 되돌리기 on the same line.
    const folder = liveFolders.find((f) => f.id === d.folderId && !f.deleted_at) ?? storeFolders.find((f) => f.id === d.folderId && !f.deleted_at);
    const start = folderStartDay(d.folderId, storeTasks, repeats);
    return {
      count: d.count,
      undo: () => { void undoPut(d); },
      folderTitle: folder?.title ?? null,
      start: start ? startDayLabel(start) : null,
      openFolder: () => openCreatedFolder(d.folderId),
      toDraft: flows && !store.readOnly ? () => setEditingServerFlow({ folder: folder ?? { id: d.folderId, title: '' } }) : null,
      sendLink: linkOnly && !store.readOnly ? () => setSendingFolderId(d.folderId) : null,
    };
  };

  const summarizePlan = useCallback((d: PlanDraft) => summarizePlanDraft(d, today), [today]);

  const creatorOn = useFirstCut().creator;
  const sentDay = useSentDay();
  const series = useSyncExternalStore(store.subscribe, creatorOn && store.getAnchorSeries || noSeries, noSeries);
  const owned = flows?.state?.flows;
  const linksKnown = !!flows?.state;
  const sentSources = useMemo(() => {
    if (!creatorOn || !flows?.links) return null;
    const input = { store, tasks: liveTasks, folders: liveFolders, repeats, imports: flows.imports, series };
    return new Map((owned ?? []).filter(f => f.link && !f.ask && f.published).map(f => [f.id, sentSource(f, input)]));
  }, [creatorOn, owned, flows?.links, flows?.imports, store, liveTasks, liveFolders, repeats, series]);
  const sentList = useMemo(() => {
    if (!sentSources) return null;
    const currentBySource = new Map((owned ?? []).filter(f => f.link && !f.archived && !f.ask)
      .map(f => [f.folderId, sentSources.get(f.id)?.draft ?? null]));
    return buildSentList({ owned, planDrafts: drafts, folders: liveFolders, today, nowMs: Date.now(), summarizePlan, currentBySource, linksKnown });
  }, [sentSources, owned, drafts, liveFolders, today, summarizePlan, sentDay, linksKnown]);
  const myFlows = useMemo(() => sentList?.drafts ?? mergeMyFlows({
    owned: owned?.filter(f => !f.ask), planDrafts: drafts, folders: liveFolders, today, summarizePlan, linksKnown,
  }), [sentList, owned, drafts, liveFolders, today, summarizePlan, linksKnown]);
  const resolvedTab = sentList?.initialTab ?? (myFlows.length ? 'mine' : 'examples');
  useEffect(() => {
    // A tap can beat the first owner read. Resolve once without overriding an explicit tab choice.
    if (hubTab === 'auto' && (owned || !flows?.links)) setHubTab(resolvedTab);
  }, [hubTab, owned, flows?.links, resolvedTab]);

  const openSource = (id: string, task = false) => {
    flush();
    if (typeof window !== 'undefined' && (window.history.state as { flowmePlan?: number } | null)?.flowmePlan) {
      window.history.replaceState({ ...window.history.state, flowmePlan: undefined }, '');
    }
    (task ? onOpenTask : onOpenFolder)?.(id);
    closeRef.current();
  };

  const openCreatedFolder = (id: string) => openSource(id);
  const editMyFlow = (item: MyFlowItem) => {
    if (item.kind === 'plan') {
      openDraft(item.id, 'edit');
      return;
    }
    if (store.readOnly || !flows) return;
    const found = liveFolders.find((f) => f.id === item.folderId && !f.deleted_at);
    setEditingServerFlow({
      folder: found ?? { id: item.folderId, title: item.title },
      flowId: item.owned.id,
      folderDeleted: !found,
    });
  };

  const reuseMyFlow = (item: MyFlowItem) => {
    if (store.readOnly || !flows) return;
    if (item.kind === 'server') {
      // A v1.4 draft keeps its 이정표 and 묶음 only through the v1.4 preview (the older sheet's pickDraft drops them).
      if (isV14Draft(item.draftData)) setV14Take({ draft: item.draftData as unknown as FlowDraftV14 });
      else setReusingDraft(item.draftData);
      return;
    }
    try {
      const view = buildPlanView(item.draft.text, { today, anchorDate: item.draft.anchorDate, on: item.draft.on, picks: item.draft.picks });
      const planImport = planToFlowDraft(view);
      if (planImport.draft.steps.length === 0) {
        setToast({ message: '넣을 할 일이 없어요.' });
        return;
      }
      setReusingDraft(planImport.draft);
    } catch {
      setToast({ message: '계획을 열지 못했어요. 고치기에서 내용을 확인해 주세요.' });
    }
  };

  const pickFolderForDraft = (folder: TuFolder) => {
    setFolderPickerOpen(false);
    if (store.readOnly || !flows) return;
    const existing = flows.state?.flows.find((f) => f.folderId === folder.id && !f.archived && !!f.draft);
    setEditingServerFlow({ folder, flowId: existing?.id });
  };

  const editingOwned: OwnedFlow | undefined = editingServerFlow
    ? flows?.state?.flows.find((f) =>
      editingServerFlow.flowId
        ? f.id === editingServerFlow.flowId
        : (f.folderId === editingServerFlow.folder.id && !f.archived && !!f.draft))
    : undefined;

  const undoneImportsCount = flows?.imports.filter((i) => i.undone).length ?? 0;

  // --- 내 Flow 카드, 미리보기, 공개 전 확인 (Flow 흐름 v1 1·3번) ------------------------------------------------------
  const linkOnly = linkPublishOnly && creatorOn && !!flows?.links;
  const listing = !linkPublishOnly && flows?.publishing !== false;
  const serverItem = (flowId: string) => myFlows.find((m): m is Extract<MyFlowItem, { kind: 'server' }> => m.kind === 'server' && m.id === flowId) ?? null;
  const blockedFor = (item: MyFlowItem) => publishBlock({ hasDraft: item.hasDraft, publishing: listing, canLink: linkOnly, readOnly: store.readOnly, canUseFlows: !!flows });
  const copyLink = async (flowId: string) => {
    if (!flows) return;
    const url = (typeof window !== 'undefined' ? window.location.origin : '') + publicFlowPath(flows.base, flowId);
    const ok = await copyText(url);
    setToast({ message: ok ? '링크를 복사했어요.' : '링크를 복사하지 못했어요. 미리보기에서 다시 해 주세요.' });
  };
  const openMyFlow = (item: MyFlowItem) => {
    if (item.kind === 'plan') { openDraft(item.id, 'open'); return; }
    push({ kind: 'preview', flowId: item.id });
  };
  const publishMyFlow = (item: MyFlowItem) => {
    if (item.kind === 'plan') {
      const target = draftOpenTarget(item.draft, liveFolders, linkOnly, 'open');
      openDraft(item.id, 'open');
      if (target === 'import' || target === 'edit') {
        // A plan on this device has no folder yet: it goes public from the folder its tasks were put in.
        setToast({ message: '할 일을 넣은 뒤 ‘공개 초안으로’를 누르면 공개할 수 있어요.' });
      }
      return;
    }
    const blocked = blockedFor(item);
    if (blocked) { setToast({ message: blocked }); return; }
    push({ kind: 'publish', flowId: item.id });
  };
  const confirmLink = async (folderId: string, plan: FlowDraftV14) => {
    if (publishBusy || store.readOnly || !linkOnly || !flows?.links) return;
    setPublishBusy(true);
    try {
      const result = await flows.links.create(folderId, plan);
      if (!result.ok) { setToast({ message: result.message }); return; }
      afterPop.current = { message: '링크를 만들었어요. 링크를 아는 사람만 볼 수 있어요.' };
      back();
    } finally {
      setPublishBusy(false);
    }
  };
  const confirmPublish = async (flowId: string) => {
    if (publishBusy) return;
    if (linkPublishOnly) {
      const item = serverItem(flowId);
      if (!item?.owned.draft || blockedFor(item)) return;
      const { versionId: _v, number: _n, savedAt: _s, ...plan } = item.owned.draft;
      return confirmLink(item.folderId, plan);
    }
    if (!listing || !flows?.publish) return;
    setPublishBusy(true);
    try {
      const result = await flows.publish(flowId);
      if (!result.ok) { setToast({ message: result.message }); return; }
      afterPop.current = { message: '공개했어요. 링크가 있는 누구나 볼 수 있어요.', action: { label: '링크 복사', run: () => { void copyLink(flowId); } } };
      back();
    } finally {
      setPublishBusy(false);
    }
  };
  const renameAnchor = async (flowId: string, name: string): Promise<string | null> => {
    const item = serverItem(flowId);
    const draft = item?.owned.draft;
    if (!item || !draft || !flows?.saveDraft || store.readOnly) return '지금은 고칠 수 없어요.';
    // Codex next1 r1 FIX 4: pickDraft would drop a v1.4 draft's 이정표 and 묶음 (the server refuses it as 'v14-draft').
    if (isV14Draft(draft)) return V14_DRAFT_TEXT;
    const text = typeof draft.planText === 'string' ? renamedAnchorText(draft.planText, name) : null;
    if (!text) return '이 이름으로는 바꿀 수 없어요. ‘시작’이 들어가지 않은 다른 이름을 써 주세요.';
    let failed = '';
    const saved = await flows.saveDraft(item.folderId, { ...pickDraft(draft), planText: text }, item.owned, (reason) => { failed = reason; });
    if (saved) return null;
    return /stale|conflict|base|epoch/.test(failed) ? '다른 기기에서 고친 초안이 있어요. 다시 열어 확인해 주세요.' : '저장하지 못했어요. 잠시 뒤 다시 해 주세요.';
  };
  const editDisabledFor = (item: MyFlowItem) => item.kind === 'server' && (store.readOnly || !flows);

  const renderScreen = (current: Screen): ReactNode => {
  let content: ReactNode;
  const screen = current;
  if (screen.kind === 'start') {
    content = <FlowHubStart
      tab={hubTab === 'auto' ? resolvedTab : hubTab}
      mineCount={sentList?.counts.mine}
      hasPublished={!!sentList && owned?.some(f => !f.link && !!f.published)}
      onTab={setHubTab}
      catalog={catalog}
      failed={catalogFailed}
      myFlows={myFlows}
      today={today}
      readOnly={store.readOnly}
      canUseFlows={!!flows}
      undoneImportsCount={undoneImportsCount}
      onOpenLibrary={flows ? () => { back(); flows.openLibrary(); } : undefined}
      onClose={back}
      onNewBlank={startNew}
      onMakeFromFolder={() => setFolderPickerOpen(true)}
      onExample={openExample}
      onEditMyFlow={editMyFlow}
      onReuseMyFlow={reuseMyFlow}
      publishing={listing}
      onOpenMyFlow={openMyFlow}
      onPublish={publishMyFlow}
      onCopyLink={(item) => { void copyLink(item.id); }}
      onMakeAsk={flows?.links && !store.readOnly ? () => setAskOpen(true) : undefined}
      sentAsks={flows?.links && sentList && sentSources ? <SentListPanel key={store.owner} model={sentList} sources={sentSources}
        flows={flows} store={store} today={today} openSource={openSource} toast={message => showToast(message ? { message } : null)} />
        : flows?.links ? <SentAsksList flows={flows} today={today} readOnly={store.readOnly} onMake={() => setAskOpen(true)} /> : null}
    />;
  } else if (screen.kind === 'pasted') {
    // Keep the selected draft. Rebuilding it from a personal folder would lose its notes and relative dates.
    const { folderId, plan } = screen;
    const live = flows?.links?.find(folderId);
    const pastedPublished: boolean | null = !flows?.state || live === undefined ? null : !!live;
    const model = publishModel(plan, today);
    const blocked = publishBlock({ hasDraft: true, publishing: false, canLink: linkOnly, readOnly: store.readOnly, canUseFlows: !!flows });
    content = <>
      <FlowPreviewScreen model={model} onBack={back} actions={{
        published: pastedPublished, linkOnly: true, publishBlocked: blocked, editDisabled: false,
        editLabel: '폴더 보기', onEdit: () => openCreatedFolder(folderId),
        onPublish: () => push({ ...screen, confirm: true }),
        onCopyLink: () => { if (live) void copyLink(live.flowId); },
      }} />
      {screen.confirm && <PublishConfirm model={model} busy={publishBusy} blocked={blocked} linkOnly pastedPlan
        onBack={back} onConfirm={() => { void confirmLink(folderId, plan); }}
        onEditWords={null} onRenameAnchor={async () => null} />}
    </>;
  } else if (screen.kind === 'preview' || screen.kind === 'publish') {
    const item = serverItem(screen.flowId);
    const liveLink = linkOnly && item ? flows?.links?.find(item.folderId) ?? null : null;
    content = item ? <FlowPreviewScreen key={'pv-' + item.id} model={publishModel(item.draftData, today)} onBack={back} actions={{
      published: item.published || !!liveLink, publishBlocked: blockedFor(item), editDisabled: editDisabledFor(item),
      linkOnly,
      closedLine: !listing && !linkOnly ? PUBLISH_CLOSED_LINE : null,
      onPublish: () => publishMyFlow(item), onCopyLink: () => { void copyLink(liveLink?.flowId ?? item.id); }, onEdit: () => editMyFlow(item),
    }} /> : <>
      <header className={s.top + ' ' + s.hubTop}><button type="button" className={s.hubBack} onClick={back}>‹ Flow</button></header>
      <main className={s.main}><p className={s.empty}>이 Flow를 찾지 못했어요. 목록으로 돌아가 다시 열어 주세요.</p></main></>;
  } else if (screen.kind === 'example') {
    const item = catalog?.find((x) => x.id === screen.id);
    const work = examples[screen.id];
    content = item && work ? <PlanScreen key={'ex-' + screen.id} mode="example" example={item} plan={work} today={today}
      onChange={(next) => setExamples((prev) => ({ ...prev, [screen.id]: next }))} onBack={back} toast={showToast}
      onEditExample={() => editExample(screen.id)} onCopy={() => copy(work.text)} inserting={putting}
      done={doneFor('ex:' + screen.id)} onInsert={(request, source) => { void put('ex:' + screen.id, request, source, item, (next) => {
        if (next.text !== work.text || next.anchorDate !== work.anchorDate) setExamples((prev) => ({ ...prev, [screen.id]: next }));
      }); }} /> : null;
  } else if (screen.kind === 'edit' && draft) {
    content = <PlanScreen key={'ed-' + draft.id} mode="edit" plan={draft} today={today} saveState={saveState} onChange={updateDraft}
      onBack={back} toast={showToast} onText={(paste) => push({ kind: 'text', paste })} onCopy={() => copy(draft.text)}
      onRemove={removeDraft} inserting={putting} done={doneFor('ed:' + draft.id)} onInsert={(request, source) => {
        flush();
        // v1.4 plan text never goes in by the older grammar (Codex next1 r1 FIX 2: 4 lines became 7 tasks)
        if (showPaste(pastedV14Read(source.text), draft)) return;
        if (!confirmCopy(draft)) return;
        void put('ed:' + draft.id, request, source, catalog?.find((x) => x.id === draft.from) ?? null, (next, folderId) => {
          // The preview may have changed the date or choices. Commit them only to the submitted version.
          markInserted(draft, folderId, next === draft ? draft : { ...draft, ...next, updatedAt: Date.now() });
        });
      }} />;
  } else if (screen.kind === 'text' && draft) {
    // [완성 화면] after 붙여 넣기: v1.4 plan text opens the import preview over this screen; other text goes back as before.
    content = <TextScreen key={'tx-' + draft.id} text={draft.text} paste={screen.paste} saveState={saveState}
      onChange={(text) => { if (text !== draft.text) updateDraft({ text, anchorDate: draft.anchorDate, on: draft.on, picks: draft.picks }); }}
      onDone={(text) => {
        const unchangedInserted = !screen.paste && !!draft.insertedFolderId &&
          liveFolders.some((f) => f.id === draft.insertedFolderId && !f.deleted_at) && text === draft.text;
        if (unchangedInserted) { back(); return; }
        if ((screen.paste || linkPublishOnly) && text !== undefined) {
          const pasted = pastedV14Read(text);
          // QA mvp-first #7: a text neither reader splits (the v1.4 one would make it one title and no step) is offered the split.
          // QA mvp-first #13: the last split's notice does not stay over the offer's buttons.
          if (splitCall && needsSplit(text, today) && (pasted.draft?.steps.length ?? 0) < 2) { setToast(null); setSplitOffer(text); return; }
          if (!showPaste(pasted, draft)) back();
        } else back();
      }} />;
  } else {
    content = null;
  }
  return content;
  };

  // 공개 전 확인 lies over the screen it was opened from (on a wide screen that one shows around the box).
  let content: ReactNode;
  if (screen.kind === 'publish') {
    const item = serverItem(screen.flowId);
    const under = stack.length > 1 ? stack[stack.length - 2] : { kind: 'start' as const };
    content = <>{renderScreen(under.kind === 'publish' ? { kind: 'start' } : under)}
      {item && <PublishConfirm key={'pub-' + item.id} model={publishModel(item.draftData, today)} busy={publishBusy} blocked={blockedFor(item)}
        linkOnly={linkOnly}
        onBack={back} onConfirm={() => { void confirmPublish(item.id); }} onEditWords={editDisabledFor(item) ? null : () => editMyFlow(item)}
        onRenameAnchor={(name) => renameAnchor(item.id, name)} />}</>;
  } else content = renderScreen(screen);

  return createPortal(<div ref={rootRef} className={s.root} role="dialog" aria-modal="true" aria-label="Flow" data-plan-authoring="" data-flow-hub="">
    {content}
    {askOpen && flows && <AskSheet store={store} flows={flows} today={today} onClose={() => setAskOpen(false)} />}
    {folderPickerOpen && (
      <FlowFolderPickerSheet
        folders={liveFolders}
        ownedFlows={flows?.state?.flows ?? []}
        onSelect={pickFolderForDraft}
        onClose={() => setFolderPickerOpen(false)}
      />
    )}
    {flows && editingServerFlow && (
      <div className={s.flowSheetHost}>
        <FolderJourneyFlowSheet
          folder={editingServerFlow.folder}
          owned={editingOwned}
          store={store}
          flows={flows}
          tasks={liveTasks}
          repeats={repeats}
          occurrences={occurrences}
          today={today}
          openFolder={openCreatedFolder}
          backLabel="Flow"
          folderDeleted={editingServerFlow.folderDeleted}
          close={() => setEditingServerFlow(null)}
        />
      </div>
    )}
    {flows && reusingDraft && (
      <div className={s.flowSheetHost}>
        <FolderJourneyReuseSheet
          draft={reusingDraft}
          store={store}
          flows={flows}
          today={today}
          openFolder={openCreatedFolder}
          close={() => setReusingDraft(null)}
        />
      </div>
    )}
    {splitOffer !== null && !v14Take && (
      <Sheet title={SPLIT_AI_COPY.head} onClose={() => { setSplitOffer(null); back(); }}>
        <SplitOfferSheet key={splitOffer} text={splitOffer} own={draft?.from ? false : undefined} call={splitCall} close={() => { setSplitOffer(null); back(); }}
          onPlanText={async (planText, note) => {
            if (!showPaste(pastedV14Read(planText))) return false;
            setSplitNotice(note);
            setSplitOffer(null);
            return true;
          }} />
      </Sheet>
    )}
    {v14Take && (
      <div className={s.flowSheetHost}>
        <Suspense fallback={null}>
          <NewFolderV14
            draft={v14Take.draft}
            pastedText={v14Take.pastedText}
            initialAnchorDates={v14Take.source ? chosenAnchors.current[v14Take.source.id] : undefined}
            onAnchorDatesChange={v14Take.source ? (dates) => { chosenAnchors.current[v14Take.source!.id] = dates; } : undefined}
            confirmInsert={() => !v14Take.source || confirmCopy(v14Take.source)}
            store={store}
            today={today}
            splitNotice={splitNotice}
            close={() => { if (splitNotice) setToast(null); setV14Take(null); setSplitNotice(undefined); }}
            onCreated={(created, selectedPlan) => {
              if (v14Take.source) {
                const applied = selectedPlan ? { ...v14Take.source, insertedPlan: selectedPlan } : v14Take.source;
                markInserted(v14Take.source, created.folderId, applied);
              }
              setV14Take(null);
              setSplitNotice(undefined);
              if (linkOnly && selectedPlan) push({ kind: 'pasted', folderId: created.folderId, plan: selectedPlan });
              else openCreatedFolder(created.folderId);
            }}
            say={(message) => setToast({ message })}
          />
        </Suspense>
      </div>
    )}
    {flows && sendingFolderId && (() => {
      const target = liveFolders.find((f) => f.id === sendingFolderId && !f.deleted_at) ?? storeFolders.find((f) => f.id === sendingFolderId && !f.deleted_at);
      return target ? (
        <div className={s.flowSheetHost}>
          <Suspense fallback={null}>
            <LazyFlowSendSheet
              folder={target}
              tasks={liveTasks}
              repeats={repeats}
              imports={flows.imports}
              series={series}
              store={store}
              today={today}
              onOpenFolder={openCreatedFolder}
              close={() => setSendingFolderId(null)}
              onLinkSent={(message) => { setSendingFolderId(null); setToast({ message }); }}
            />
          </Suspense>
        </div>
      ) : null;
    })()}
    {toast && <div className={s.toast} role="status" aria-live="polite"><span>{toast.message}</span>
      {toast.undo && <button type="button" onClick={toast.undo}>되돌리기</button>}
      {toast.action && <button type="button" onClick={toast.action.run}>{toast.action.label}</button>}</div>}
  </div>, document.body);
}

/** "3개월 · 할 일 9개" under an example card, worked out once per example. */
const cardLines = new Map<string, string>();
function cardLineOf(x: CatalogItem, today: string): string {
  const key = x.id + '@' + today;
  let line = cardLines.get(key);
  if (line === undefined) {
    try {
      const view = buildPlanView(x.text, { today, anchorDate: null, on: [], picks: {} });
      line = cardLine(view, buildPreviewModel(view, today));
    } catch {
      line = '';
    }
    cardLines.set(key, line);
  }
  return line;
}

function exampleMetaLine(x: CatalogItem, today: string): string {
  const sub = cardLineOf(x, today);
  return [x.kind, sub].filter(Boolean).join(' · ');
}

export type FlowHubStartProps = {
  mineCount?: number;
  hasPublished?: boolean;
  tab: FlowHubTab;
  onTab: (next: FlowHubTab) => void;
  catalog: CatalogItem[] | null;
  failed: boolean;
  myFlows: readonly MyFlowItem[];
  today: string;
  readOnly: boolean;
  canUseFlows: boolean;
  undoneImportsCount?: number;
  onOpenLibrary?: () => void;
  onClose: () => void;
  onNewBlank: () => void;
  onMakeFromFolder: () => void;
  onExample: (id: string) => void;
  onEditMyFlow: (item: MyFlowItem) => void;
  onReuseMyFlow: (item: MyFlowItem) => void;
  initialFilter?: string | null;
  /** false: public pages are closed for this account ([공개하기] says so). */
  publishing?: boolean;
  /** The card's ›: a preview of a server Flow, the plan itself for one on this device (default: onEditMyFlow). */
  onOpenMyFlow?: (item: MyFlowItem) => void;
  onPublish?: (item: MyFlowItem) => void;
  onCopyLink?: (item: MyFlowItem) => void;
  /** Tests: the '+ 만들기' sheet starts open. */
  initialMakeOpen?: boolean;
  /** Tests: the ⋯ menu of this card key starts open. */
  initialMenuFor?: string | null;
  /** 부탁 링크: + 만들기 → [부탁 링크 만들기], and the 보낸 부탁 list under 내 Flow. */
  onMakeAsk?: () => void;
  sentAsks?: ReactNode;
};

/**
 * Top screen of the Flow Hub: segment [예시 | 내 Flow N].
 * Exported as a pure presentational view so unit/UI tests can verify both tabs, official filter hiding at N = 0,
 * official badge/filter display when official items exist, merged draft ordering, and action wiring.
 */
export function FlowHubStart({
  mineCount,
  hasPublished,
  tab,
  onTab,
  catalog,
  failed,
  myFlows,
  today,
  readOnly,
  canUseFlows,
  undoneImportsCount = 0,
  onOpenLibrary,
  onClose,
  onNewBlank,
  onExample,
  onEditMyFlow,
  onReuseMyFlow,
  initialFilter = null,
  publishing = true,
  onOpenMyFlow,
  onPublish,
  initialMakeOpen = false,
  onMakeAsk,
  sentAsks,
  initialMenuFor = null,
}: FlowHubStartProps) {
  const [making, setMaking] = useState(initialMakeOpen);
  const [menuFor, setMenuFor] = useState<string | null>(initialMenuFor);
  // ⋯ on a card: 새 폴더로 쓰기, and 고친 내용 공개하기 when a published Flow has newer edits.
  const menuItems = (item: MyFlowItem) => [
    ...(readOnly || !canUseFlows || item.stepCount === 0 ? [] : [{ label: '새 폴더로 쓰기', run: () => onReuseMyFlow(item) }]),
    ...(item.published && item.hasDraft && onPublish && publishing ? [{ label: '고친 내용 공개하기', run: () => onPublish(item) }] : []),
  ];
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<string | null>(initialFilter);
  const [limit, setLimit] = useState(24);
  const index = useMemo(() => (catalog ? indexCatalog(catalog) : null), [catalog]);
  const q = query.trim();

  const view = useMemo(
    () => (catalog && index ? selectCatalogView(catalog, index, q, filter) : null),
    [catalog, index, q, filter],
  );

  const regularShown = view ? (q ? view.regularItems : view.regularItems.slice(0, limit)) : [];
  const officialOnly = filter === OFFICIAL_FILTER && !!view?.showOfficialFilter;

  function renderExampleCard(x: CatalogItem) {
    return (
      <button
        type="button"
        key={x.id}
        className={s.excard}
        onClick={() => onExample(x.id)}
        data-plan-example={x.id}
        data-flow-official={x.official ? 'true' : undefined}
      >
        <div className={s.exTop}>
          <b>{x.title}</b>
          {x.official
            ? <span className={s.offbadge} data-flow-official-badge="">공식</span>
            : <span className={s.catbadge}>{x.cat}</span>}
        </div>
        {x.desc && <p className={s.exDesc}>{x.desc}</p>}
        <div className={s.exSub}>
          <span>{exampleMetaLine(x, today)}</span>
          <span className={s.exGo}>열어 보기 ›</span>
        </div>
      </button>
    );
  }

  return <>
    <header className={s.top + ' ' + s.hubTop}>
      <button type="button" className={s.hubBack} onClick={onClose} data-flow-hub-close="">‹ 폴더</button>
      <h1 className={s.hubTitle}>Flow</h1>
      <button type="button" className={s.hubAdd} onClick={() => setMaking(true)} aria-haspopup="dialog" aria-expanded={making} data-flow-hub-add="">+ 만들기</button>
    </header>
    <div className={s.hubSeg} role="tablist" aria-label="Flow 보기" data-flow-hub-tabs="">
      <button
        type="button"
        role="tab"
        className={s.hubSegBtn}
        aria-selected={tab === 'examples'}
        data-flow-tab="examples"
        onClick={() => onTab('examples')}
      >
        예시
      </button>
      <button
        type="button"
        role="tab"
        className={s.hubSegBtn}
        aria-selected={tab === 'mine'}
        data-flow-tab="mine"
        onClick={() => onTab('mine')}
      >
        내 Flow <em className={s.hubSegCount} data-flow-my-count={mineCount ?? myFlows.length}>{mineCount ?? myFlows.length}</em>
      </button>
    </div>

    {tab === 'examples' ? (
      <main className={s.main + ' ' + s.hubMain} data-plan-start="" data-flow-panel="examples">
        <div className={s.wrap + ' ' + s.hubWrap}>
          <div className={s.search}>
            <label className={s.sr} htmlFor="plan-search">예시 찾기</label>
            <input
              id="plan-search"
              type="search"
              value={query}
              placeholder="예시 찾기 (예: 여권, 걷기, 이사)"
              autoComplete="off"
              enterKeyHint="search"
              onChange={(e) => { setQuery(e.target.value); setLimit(24); }}
            />
            {q && <button type="button" className={s.clear} aria-label="찾는 말 지우기" onClick={() => setQuery('')}>✕</button>}
          </div>

          <div className={s.chips} role="group" aria-label="분야" data-flow-chips="">
            <button
              type="button"
              className={s.chip}
              aria-pressed={!filter || (filter === OFFICIAL_FILTER && !view?.showOfficialFilter)}
              onClick={() => { setFilter(null); setLimit(24); }}
            >
              전체
            </button>
            {view?.showOfficialFilter && (
              <button
                type="button"
                className={s.chip + ' ' + s.chipOff}
                aria-pressed={filter === OFFICIAL_FILTER}
                data-flow-official-filter=""
                onClick={() => { setFilter(OFFICIAL_FILTER); setLimit(24); }}
              >
                공식 {view.officialCount}
              </button>
            )}
            {CATEGORIES.map((c) => (
              <button
                type="button"
                key={c}
                className={s.chip}
                aria-pressed={filter === c}
                onClick={() => { setFilter(c); setLimit(24); }}
              >
                {c}
              </button>
            ))}
          </div>

          {!catalog && (
            <p className={s.empty}>
              {failed ? '예시를 불러오지 못했어요. 직접 만들기는 쓸 수 있어요.' : '예시를 불러오는 중이에요.'}
            </p>
          )}

          {view && view.totalMatches === 0 && (
            <p className={s.empty}>
              {q ? `‘${q}’에 맞는 예시가 없어요.` : '맞는 예시가 없어요.'}
              {filter && <button type="button" className={s.link} onClick={() => setFilter(null)}>전체 예시에서 찾기</button>}
            </p>
          )}

          {view && view.showOfficialFilter && view.officialSection.length > 0 && (
            <section aria-label="공식 예시" data-flow-official-section="">
              <div className={s.hubSec}>
                <span>공식 예시</span>
                <small>{q ? `${view.officialSection.length}개` : '출처 재확인한 것부터 · 최대 10개'}</small>
              </div>
              <div className={s.exList}>
                {view.officialSection.map(renderExampleCard)}
              </div>
            </section>
          )}

          {view && !officialOnly && view.regularItems.length > 0 && (
            <section aria-label="추천 예시" data-flow-regular-section="">
              <div className={s.hubSec}>
                <span>{q ? `찾은 예시 ${view.regularItems.length}개` : filter ? `${filter} 예시 ${view.regularItems.length}개` : '추천 예시'}</span>
                {!q && !filter && <small>{CATEGORIES.length}개 분야 · {view.regularItems.length}개</small>}
              </div>
              <div className={s.exList}>
                {regularShown.map(renderExampleCard)}
              </div>
              {!q && view.regularItems.length > regularShown.length && (
                <button type="button" className={s.more} onClick={() => setLimit((n) => n + 24)}>
                  예시 더 보기 ({regularShown.length}/{view.regularItems.length})
                </button>
              )}
            </section>
          )}
        </div>
      </main>
    ) : (
      <main className={s.main + ' ' + s.hubMain} data-flow-panel="mine">
        <div className={s.wrap + ' ' + s.hubWrap}>
          {(mineCount === undefined || myFlows.length > 0) && <div className={s.hubSec}>
            <span>{mineCount === undefined ? '내가 만든 Flow' : '만드는 중'} {myFlows.length}</span>
            <small>최근 고친 순</small>
          </div>}

          {myFlows.length === 0 ? mineCount !== undefined ? null : (
            <p className={s.empty} data-flow-my-empty="">
              아직 만든 Flow가 없어요. 위의 ‘+ 만들기’로 시작해 보세요.
            </p>
          ) : (
            <div className={s.myList} data-flow-my-list="">
              {myFlows.map((item) => {
                const editDisabled = item.kind === 'server' && (readOnly || !canUseFlows);
                const status = item.published === null ? null : item.published ? 'published' : 'private';
                const statusLabel = item.published === null ? null : item.published ? (item.publishedByLink ? '링크로 보냄' : '공개 중') : '비공개';
                return (
                  <article
                    key={item.key}
                    className={s.mycard}
                    data-flow-my-item={item.key}
                    data-flow-my-kind={item.kind}
                    data-plan-draft={item.kind === 'plan' ? item.id : undefined}
                  >
                    <button
                      type="button"
                      className={s.myHead}
                      disabled={editDisabled && !onOpenMyFlow}
                      aria-label={item.title + ' 미리보기'}
                      data-flow-my-open={item.key}
                      onClick={() => (onOpenMyFlow ?? onEditMyFlow)(item)}
                    >
                      <div className={s.myRow1}>
                        <b>{item.title}</b>
                        {status && statusLabel && <span className={s.myBadge} data-flow-status={status}>{statusLabel}</span>}
                        <span className={s.chev} aria-hidden="true">›</span>
                      </div>
                      <div className={s.myMeta}>{mineCount !== undefined && item.kind === 'plan' && 'Flow에서 쓰는 계획 · '}{item.metaLine}</div>
                    </button>
                    {/* 메뉴 3차 (MENU-PLAN-v2 지우는 입구, 12/11): E249 [공개하기] (공개가 닫혀 꺼진 버튼과 안내만 보였음) and O5
                        [링크 복사] (옛 /f/<id> 주소라 운영에서 열리지 않음) are gone; 공개는 미리보기에서, 보내기는 폴더 ⋯ 'Flow로 보내기'. */}
                    <div className={s.myActs}>
                      <button
                        type="button"
                        className={s.myAct}
                        disabled={editDisabled}
                        data-flow-my-edit={item.key}
                        onClick={() => onEditMyFlow(item)}
                      >
                        고치기
                      </button>
                      <button type="button" className={s.myMore} aria-label={item.title + ' 더 보기'} aria-haspopup="dialog"
                        aria-expanded={menuFor === item.key} disabled={menuItems(item).length === 0} data-flow-my-more={item.key} onClick={() => setMenuFor(item.key)}>⋯</button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {sentAsks}

          {hasPublished && !readOnly && onOpenLibrary && (
            <button type="button" className={s.undoneLink} onClick={onOpenLibrary}>공개한 Flow 관리 ›</button>
          )}

          {undoneImportsCount > 0 && !readOnly && onOpenLibrary && (
            <button type="button" className={s.undoneLink} onClick={onOpenLibrary}>
              가져오기 취소한 Flow {undoneImportsCount}개 보기 ›
            </button>
          )}
        </div>
      </main>
    )}
    {making && <Sheet title="Flow 만들기" onClose={() => setMaking(false)}>
      <div className={s.makeRows} data-flow-make-sheet="">
        <button type="button" className={s.makeRow} data-plan-new="" data-flow-make-blank="" onClick={() => { setMaking(false); onNewBlank(); }}>
          <b>빈 계획에서 만들기</b><small>처음부터 쓰거나 글을 붙여 넣어요</small></button>
        {/* 메뉴 3차 O3·E247: '내 폴더에서 만들기' is gone — 폴더 ⋯ 'Flow로 보내기' is the one way from a folder. */}
        {onMakeAsk && <button type="button" className={s.makeRow} data-flow-make-ask="" onClick={() => { setMaking(false); onMakeAsk(); }}>
          <b>부탁 링크 만들기</b><small>할 일 하나를 보내면 받은 사람이 로그인 없이 캘린더에 넣어요</small></button>}
      </div>
    </Sheet>}
    {(() => {
      const item = menuFor ? myFlows.find((m) => m.key === menuFor) : null;
      return item ? <MenuSheet title={item.title} onClose={() => setMenuFor(null)} items={menuItems(item)} /> : null;
    })()}
  </>;
}

/** Folder picker sheet for "내 폴더에서 만들기". */
export function FlowFolderPickerSheet({
  folders,
  ownedFlows,
  onSelect,
  onClose,
}: {
  folders: readonly TuFolder[];
  ownedFlows: readonly OwnedFlow[];
  onSelect: (folder: TuFolder) => void;
  onClose: () => void;
}) {
  const live = folders.filter((f) => !f.deleted_at);
  const draftFolderIds = new Set(ownedFlows.filter((f) => !f.archived && !!f.draft).map((f) => f.folderId));
  return (
    <Sheet title="내 폴더에서 만들기" onClose={onClose}>
      <div className={s.sheetBody} data-flow-folder-picker="">
        <p className={s.sub}>어느 폴더의 할 일을 Flow로 뽑을까요?</p>
        {live.length === 0 ? (
          <p className={s.empty}>아직 폴더가 없어요. 폴더 탭에서 새 폴더를 먼저 만들어 주세요.</p>
        ) : (
          <div className={s.folderPickList}>
            {live.map((folder) => (
              <button
                type="button"
                key={folder.id}
                className={s.folderPickRow}
                data-flow-pick-folder={folder.id}
                onClick={() => onSelect(folder)}
              >
                <b>{folder.title}</b>
                {draftFolderIds.has(folder.id) && <span className={s.folderPickTag}>초안 있음</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </Sheet>
  );
}
