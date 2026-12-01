'use client';
/**
 * Flow 한곳 정리 1단계 (FLOW-HUB-v1.md) & 계획 만들기 v6.2 (preview accounts only).
 * Full screen over the app: Flow Hub ([예시 | 내 Flow N]), an example view, and the plan being written
 * (finished view ↔ 글로 쓰기). Reuses the existing catalog (99), local plan drafts ("쓰던 계획"),
 * server Flow drafts (FlowProvider list), FolderJourneyFlowSheet, and FolderJourneyReuseSheet.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  CATEGORIES,
  OFFICIAL_FILTER,
  indexCatalog,
  loadCatalog,
  type CatalogItem,
} from '../../../../lib/flow/task-unit/authoring/catalog';
import { draftBox, isBlankPlanText, newDraftId, type PlanDraft } from '../../../../lib/flow/task-unit/authoring/drafts';
import { leftNote, planSourceBox } from '../../../../lib/flow/task-unit/authoring/plan-source';
import { anchorLineFor } from '../../../../lib/flow/task-unit/authoring/plan-doc';
import { buildPlanView } from '../../../../lib/flow/task-unit/authoring/plan-view';
import { buildPreviewModel, cardLine } from '../../../../lib/flow/task-unit/authoring/preview/model';
import { planToFlowDraft, type PlanImport } from '../../../../lib/flow/task-unit/authoring/to-flow-draft';
import { mergeMyFlows, selectCatalogView, type MyFlowItem } from '../../../../lib/flow/task-unit/compute/flow-hub';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import type { FlowDraft } from '../../../../lib/flow/task-unit/flow/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { FlowAccess } from '../flows/FlowContext';
import { FolderJourneyFlowSheet, FolderJourneyReuseSheet } from '../folders/FolderJourneyParts';
import { useCompositionGuard } from './ime';
import { PlanScreen, type SaveState, type WorkingPlan } from './PlanScreen';
import { Sheet } from './Sheets';
import { TextScreen } from './TextScreen';
import s from './authoring.module.css';

export type FlowHubTab = 'examples' | 'mine';

type Screen = { kind: 'start' } | { kind: 'example'; id: string } | { kind: 'edit' } | { kind: 'text'; paste: boolean };
type Toast = { message: string; undo?: () => void; action?: { label: string; run: () => void } };

const PLAN_KIND_LABEL: Record<string, string> = {
  date: '기준 날',
  repeat: '반복',
  calendar: '매년',
  none: '순서만',
};

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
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
  'folder-name': '같은 이름의 폴더가 이미 있어요. 계획 이름을 바꾼 뒤 다시 넣어 주세요.',
  empty: '넣을 할 일이 없어요.',
  limit: '할 일이나 폴더가 너무 많아 넣지 못했어요.',
  invalid: '계획을 넣지 못했어요. 글로 쓰기에서 내용을 확인해 주세요.',
};

/** After a put the screen shows "할 일 N개 넣었어요 · 되돌리기" in place of the button, one per example or draft. */
export type PutDone = { key: string; count: number; firstOpId: string; folderId: string };

/** PlanPutError's reason, read by shape: importing plan-ops here would put a first-load module in this lazy chunk. */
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
  initialTab?: FlowHubTab;
  onOpenFolder?: (id: string) => void;
  onDraftsChange?: () => void;
  onClose: () => void;
};

export default function PlanAuthoring({
  store,
  today,
  flows,
  folders,
  tasks,
  initialTab = 'examples',
  onOpenFolder,
  onDraftsChange,
  onClose,
}: PlanAuthoringProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  useCompositionGuard(rootRef);
  const deviceId = store.deviceId;
  const box = useMemo(() => draftBox(safeStorage(), deviceId), [deviceId]);
  const sources = useMemo(() => planSourceBox(safeStorage(), deviceId), [deviceId]);
  const [hubTab, setHubTab] = useState<FlowHubTab>(initialTab);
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
  const [editingServerFlow, setEditingServerFlow] = useState<{
    folder: Pick<TuFolder, 'id' | 'title'>;
    flowId?: string;
    folderDeleted?: boolean;
  } | null>(null);
  const [reusingDraft, setReusingDraft] = useState<FlowDraft | null>(null);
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
  useEffect(() => {
    // A second mount (development re-run) reuses the entry instead of stacking another one.
    if ((window.history.state as { flowmePlan?: number } | null)?.flowmePlan) window.history.replaceState({ ...window.history.state, flowmePlan: 1 }, '');
    else window.history.pushState({ ...(window.history.state ?? {}), flowmePlan: 1 }, '');
    const pop = (event: PopStateEvent) => {
      const depth = (event.state as { flowmePlan?: number } | null)?.flowmePlan;
      if (!depth) closeRef.current();
      else setStack((prev) => (depth < prev.length ? prev.slice(0, depth) : prev));
      setToast(afterPop.current);
      afterPop.current = null;
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  const stackRef = useRef(stack);
  stackRef.current = stack;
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
  const flush = useCallback(() => {
    const d = pending.current;
    if (!d) return;
    pending.current = null;
    if (isBlankPlanText(d.text)) return;
    const ok = box.save(d);
    setSaveState(ok ? 'saved' : 'failed');
    if (ok) {
      setDrafts(box.list());
      notifyDraftsChange.current?.();
    }
  }, [box]);
  useEffect(() => {
    if (!draft) return;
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

  const updateDraft = useCallback((next: WorkingPlan) => {
    setDraft((d) => (d ? { ...d, ...next, updatedAt: Date.now() } : d));
  }, []);

  const startNew = () => {
    flush();
    const now = Date.now();
    setDraft({ id: newDraftId(), text: '\n' + anchorLineFor('none'), anchorDate: null, on: [], picks: {}, from: null, createdAt: now, updatedAt: now });
    setSaveState('new');
    push({ kind: 'edit' });
  };
  const openDraft = (id: string) => {
    flush();
    const d = box.get(id);
    if (!d) { setDrafts(box.list()); notifyDraftsChange.current?.(); return; }
    setDraft(d);
    setSaveState('saved');
    push({ kind: 'edit' });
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
  const put = async (key: string, request: PlanImport, source: WorkingPlan, example: CatalogItem | null, commit: (next: WorkingPlan) => void) => {
    if (puttingRef.current || doneRef.current.some((d) => d.key === key)) return;
    if (!flows || store.readOnly) {
      setToast({ message: store.readOnly ? '지금은 읽기 전용이라 넣을 수 없어요.' : '지금은 넣을 수 없어요. 앱을 다시 열어 주세요.' });
      return;
    }
    puttingRef.current = true;
    setPutting(true);
    try {
      const result = await flows.putPlan({ draft: request.draft, choice: request.choice, folderName: request.folderName, today, ...(request.keep ? { keep: request.keep } : {}) });
      commit(source);
      // "N개 넣었어요" counts what went in and shows up (each top task, each repeat with a day), not what was picked.
      setDoneList([...doneRef.current.filter((d) => d.key !== key), { key, count: result.placed, firstOpId: result.firstOpId, folderId: result.folderId }]);
      // The text that went in, under the new folder: a later 공개 of that folder can send it as planText (plan-source.ts).
      const omitted = new Set(Object.entries(request.choice.past).filter(([, c]) => c.action === 'omit').map(([id]) => id));
      const went = request.draft.steps.filter((st) => request.choice.selected.includes(st.id) && !omitted.has(st.id));
      // 12/1 flow-dates: how the plan counts its dates and each step's timing and words, for a later 'Flow로 만들기'.
      sources.keep({ v: 1, folderId: result.folderId, text: source.text, anchorDate: request.choice.anchor, on: [...source.on], picks: { ...source.picks },
        from: example?.id ?? null, cat: example?.cat ?? null, left: example ? leftNote(example.check) : '',
        titles: went.map((st) => st.title), at: Date.now(), anchor: request.draft.anchor,
        steps: went.map((st) => ({ when: { ...st.when }, description: st.description, completion: st.completion, sourceUrl: st.sourceUrl, caution: st.caution,
          dueOffset: st.dueOffset, repeat: st.repeat ? { untilOffset: st.repeat.untilOffset } : null })) });
      setToast(null);
    } catch (e) {
      const reason = putReason(e);
      setToast({ message: reason ? PUT_FAILED[reason] : '넣지 못했어요. 잠시 뒤 다시 해 주세요.' });
    } finally {
      puttingRef.current = false;
      setPutting(false);
    }
  };

  const doneFor = (key: string) => {
    const d = done.find((x) => x.key === key);
    return d ? { count: d.count, undo: () => { void undoPut(d); } } : null;
  };

  const summarizePlan = useCallback((d: PlanDraft) => {
    try {
      const view = buildPlanView(d.text, { today, anchorDate: d.anchorDate, on: d.on, picks: d.picks });
      return { kindLabel: PLAN_KIND_LABEL[view.kind] ?? '순서만', stepCount: view.includedCount };
    } catch {
      return { kindLabel: '순서만', stepCount: 0 };
    }
  }, [today]);

  const myFlows = useMemo(
    () => mergeMyFlows({
      owned: flows?.state?.flows,
      planDrafts: drafts,
      folders: liveFolders,
      today,
      summarizePlan,
    }),
    [flows?.state?.flows, drafts, liveFolders, today, summarizePlan],
  );

  const openCreatedFolder = (id: string) => {
    flush();
    if (typeof window !== 'undefined' && (window.history.state as { flowmePlan?: number } | null)?.flowmePlan) {
      window.history.replaceState({ ...window.history.state, flowmePlan: undefined }, '');
    }
    onOpenFolder?.(id);
    closeRef.current();
  };

  const editMyFlow = (item: MyFlowItem) => {
    if (item.kind === 'plan') {
      openDraft(item.id);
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
      setReusingDraft(item.draftData);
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

  let content: ReactNode;
  if (screen.kind === 'start') {
    content = <FlowHubStart
      tab={hubTab}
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
    />;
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
      onRemove={removeDraft} inserting={putting} done={doneFor('ed:' + draft.id)} onInsert={(request, source) => { flush(); void put('ed:' + draft.id, request, source, catalog?.find((x) => x.id === draft.from) ?? null, (next) => {
        if (next.text !== draft.text || next.anchorDate !== draft.anchorDate) updateDraft(next);
      }); }} />;
  } else if (screen.kind === 'text' && draft) {
    content = <TextScreen key={'tx-' + draft.id} text={draft.text} paste={screen.paste} saveState={saveState}
      onChange={(text) => updateDraft({ text, anchorDate: draft.anchorDate, on: draft.on, picks: draft.picks })} onDone={back} />;
  } else {
    content = null;
  }

  return createPortal(<div ref={rootRef} className={s.root} role="dialog" aria-modal="true" aria-label="Flow" data-plan-authoring="" data-flow-hub="">
    {content}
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
};

/**
 * Top screen of the Flow Hub: segment [예시 | 내 Flow N].
 * Exported as a pure presentational view so unit/UI tests can verify both tabs, official filter hiding at N = 0,
 * official badge/filter display when official items exist, merged draft ordering, and action wiring.
 */
export function FlowHubStart({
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
  onMakeFromFolder,
  onExample,
  onEditMyFlow,
  onReuseMyFlow,
  initialFilter = null,
}: FlowHubStartProps) {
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
      <button type="button" className={s.hubAdd} onClick={onNewBlank} data-flow-hub-add="">+ 만들기</button>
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
        내 Flow <em className={s.hubSegCount} data-flow-my-count={myFlows.length}>{myFlows.length}</em>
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
          <div className={s.hubSec}><span>새로 만들기</span></div>
          <div className={s.make2}>
            <button
              type="button"
              className={s.makebtn + ' ' + s.makebtnPri}
              data-plan-new=""
              data-flow-make-blank=""
              onClick={onNewBlank}
            >
              <b>+ 빈 계획에서 만들기</b>
              <small>처음부터 직접 쓰거나 글로 적기</small>
            </button>
            <button
              type="button"
              className={s.makebtn}
              disabled={readOnly || !canUseFlows}
              data-flow-make-folder=""
              onClick={onMakeFromFolder}
            >
              <b>내 폴더에서 만들기</b>
              <small>이미 쌓은 할 일을 Flow로 뽑기</small>
            </button>
          </div>

          <div className={s.hubSec}>
            <span>내가 만든 Flow</span>
            <small>최근 고친 순</small>
          </div>

          {myFlows.length === 0 ? (
            <p className={s.empty} data-flow-my-empty="">
              아직 만든 Flow가 없어요. 위에서 새 Flow를 만들어 보세요.
            </p>
          ) : (
            <div className={s.myList} data-flow-my-list="">
              {myFlows.map((item) => {
                const editDisabled = item.kind === 'server' && (readOnly || !canUseFlows);
                const reuseDisabled = readOnly || !canUseFlows || item.stepCount === 0;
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
                      disabled={editDisabled}
                      onClick={() => onEditMyFlow(item)}
                    >
                      <div className={s.myRow1}>
                        <b>{item.title}</b>
                        <span className={s.chev} aria-hidden="true">›</span>
                      </div>
                      <div className={s.myMeta}>{item.metaLine}</div>
                    </button>
                    <div className={s.myActs}>
                      <button
                        type="button"
                        className={s.myActPri}
                        disabled={editDisabled}
                        data-flow-my-edit={item.key}
                        onClick={() => onEditMyFlow(item)}
                      >
                        고치기
                      </button>
                      <button
                        type="button"
                        className={s.myAct}
                        disabled={reuseDisabled}
                        data-flow-my-reuse={item.key}
                        onClick={() => onReuseMyFlow(item)}
                      >
                        새 폴더로 쓰기
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {undoneImportsCount > 0 && !readOnly && onOpenLibrary && (
            <button type="button" className={s.undoneLink} onClick={onOpenLibrary}>
              가져오기 취소한 Flow {undoneImportsCount}개 보기 ›
            </button>
          )}
        </div>
      </main>
    )}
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
