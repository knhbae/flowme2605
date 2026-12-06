'use client';
// 폴더 탭 여정판 1단계 (FOLDER-DIRECTION-v2.3.md): shared badges, rhythm line, Flow 고치기 & 이 Flow로 새 폴더 만들기.
// Loaded lazily inside the v4-parts chunk (preview accounts only).
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSheet } from '../today/sheet-focus';
import { useBackLayer } from '../today/back-layers';
import { isTuDate } from '../../../../lib/flow/task-unit/compute/dates';
import type { SecondLine, StatusTag } from '../../../../lib/flow/task-unit/compute/folder-journey';
import {
  flowSinceSaved,
  reuseTakeChoice,
  uniqueFolderName,
} from '../../../../lib/flow/task-unit/compute/folder-journey-open';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import { cleanSource } from '../../../../lib/flow/task-unit/flow/source';
import { folderDraft, importOrigin, type FolderOrigin } from '../../../../lib/flow/task-unit/flow/tasks';
import { planOrigin, planSourceBox } from '../../../../lib/flow/task-unit/authoring/plan-source';
import { isV14Draft, V14_DRAFT_TEXT, type FlowDraft, type FlowStep } from '../../../../lib/flow/task-unit/flow/types';
import { normalizedFolderTitle } from '../../../../lib/flow/task-unit/model/folders';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import { chooseStepRepeat, chooseStepUnit, editDraftStep, sameSteps, savedDraft } from '../flows/Author';
import type { FlowAccess } from '../flows/FlowContext';
import { pickDraft } from '../flows/FlowManager';
import { snack } from '../today/preview-context';
import s from './FolderJourney.module.css';

/** Subscribe to any store change (day records can change without the task row changing). */
export function useStoreTick(store: TuStore): number {
  const version = useRef(0);
  const subscribe = useCallback((onStoreChange: () => void) => store.subscribe(() => {
    version.current += 1;
    onStoreChange();
  }), [store]);
  return useSyncExternalStore(subscribe, () => version.current, () => 0);
}

export function StatusTagView({ tag }: { tag: StatusTag }) {
  if (tag.kind === 'overdue') return <span className={s.warnt}>{tag.text}</span>;
  if (tag.kind === 'dday') return <span className={s.dday}>{tag.text}</span>;
  return <span className={s.tag}>{tag.text}</span>;
}

export function SecondLineView({ line }: { line: SecondLine | null }) {
  if (!line) return null;
  if (line.kind === 'rhythm') {
    return <div className={s.rh} data-journey-rhythm="">
      <span className={s.d7} aria-hidden="true">
        {line.dots.map(dot => (
          <i
            key={dot.date}
            className={(dot.done ? s.f : '') + (dot.isToday ? ' ' + s.t : '')}
            data-done={dot.done ? '1' : undefined}
            data-today={dot.isToday ? '1' : undefined}
          />
        ))}
      </span>
      <span>{line.text}</span>
    </div>;
  }
  return <div className={s.tr} data-journey-trace="">{line.text}</div>;
}

function minDayOffset(steps: readonly FlowStep[]): number {
  let min = 0;
  let saw = false;
  for (const step of steps) {
    if (step.when.unit === 'day') {
      if (!saw || step.when.offset < min) { min = step.when.offset; saw = true; }
    }
  }
  return saw ? min : 0;
}

function stepDayLabel(step: FlowStep, minOffset: number): string {
  if (step.when.unit === 'none') return '날짜 없음';
  if (step.when.unit === 'day') return (step.when.offset - minOffset + 1) + '일째';
  if (step.when.unit === 'week') return step.when.offset >= 0 ? (step.when.offset + 1) + '주째' : Math.abs(step.when.offset) + '주 전';
  if (step.when.unit === 'monthday') return step.when.offset === 0 ? '기준일' : Math.abs(step.when.offset) + (step.when.offset > 0 ? '개월 뒤 같은 날' : '개월 전 같은 날');
  return step.when.offset >= 0 ? (step.when.offset + 1) + '달째' : Math.abs(step.when.offset) + '달 전';
}

/**
 * 12/1 flow-dates: what a folder's dates count from — the Flow it was taken from, else the plan put in from 계획 만들기 on
 * this device — or null when neither says (another device, a folder made by hand).
 */
export function folderOrigin(flows: Pick<FlowAccess, 'imports'>, deviceId: string, folderId: string): FolderOrigin | null {
  const taken = importOrigin(flows.imports, folderId);
  if (taken) return taken;
  let storage: Storage | null = null;
  try { storage = typeof window === 'undefined' ? null : window.localStorage; } catch { storage = null; }
  return planOrigin(planSourceBox(storage, deviceId).get(folderId));
}

/** The draft with each step's timing counted from `kind` (the folder's first or last dated item); everything else kept. */
function withAnchor(draft: FlowDraft, fresh: FlowDraft): FlowDraft {
  const byId = new Map(fresh.steps.map(st => [st.id, st]));
  return {
    ...draft, anchor: fresh.anchor, steps: draft.steps.map(st => {
      const f = byId.get(st.id);
      if (!f) return st;
      return { ...st, when: f.when, dueOffset: f.dueOffset, repeat: st.repeat && f.repeat ? { ...st.repeat, untilOffset: f.repeat.untilOffset } : st.repeat };
    }),
  };
}

function createEmptyStep(): FlowStep {
  return {
    id: 'step-' + crypto.randomUUID(),
    title: '',
    description: '',
    completion: '',
    sourceUrl: '',
    caution: '',
    when: { unit: 'day', offset: 0 },
    time: null,
    dueOffset: null,
    subchecks: [],
    repeat: null,
  };
}

const PUT_ERROR_TEXT: Record<string, string> = {
  'folder-name': '같은 이름의 폴더가 이미 있어요. 다른 이름을 적어 주세요.',
  empty: '넣을 단계가 없어요.',
  limit: '할 일이나 폴더가 너무 많아 만들지 못했어요.',
  invalid: '단계 내용을 확인한 뒤 다시 시도해 주세요.',
  'read-only': '이 탭에서는 읽을 수만 있어 새 폴더를 만들지 못했어요.',
};

/** [이 Flow로 새 폴더 만들기] sheet: choose starting day & folder name -> plan-ops put -> new folder + 되돌리기. */
export function FolderJourneyReuseSheet({
  draft,
  store,
  flows,
  today,
  openFolder,
  close,
  onBack = close,
}: {
  draft: FlowDraft;
  store: TuStore;
  flows: FlowAccess;
  today: string;
  openFolder: (id: string) => void;
  close: () => void;
  onBack?: () => void;
}) {
  const existing = store.getFolders();
  const [folderName, setFolderName] = useState(() => uniqueFolderName(draft.title, existing));
  const initialName = useRef(folderName);
  const sheetBox = useRef<HTMLElement>(null);
  // 부품 규칙 시트 (today/sheet-focus): focus as it opens, Tab inside, on the keyboard.
  useSheet(sheetBox);
  const [startDay, setStartDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const hasDated = useMemo(() => draft.steps.some(step => step.when.unit !== 'none'), [draft.steps]);
  const cleanName = folderName.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  const duplicate = useMemo(
    () => !!cleanName && existing.some(f => !f.deleted_at && !f.parent_id && normalizedFolderTitle(f.title) === normalizedFolderTitle(cleanName)),
    [cleanName, existing],
  );
  const canCreate = !busy && !store.readOnly && !!cleanName && cleanName.length <= 100 && !duplicate && draft.steps.length > 0 && (!hasDated || isTuDate(startDay));
  const safeClose = () => { if (!busy) close(); };
  useBackLayer(sheetBox, () => { if (!busy) onBack(); });

  async function submit() {
    if (!canCreate) return;
    setBusy(true);
    setError('');
    try {
      const cleanDraft: FlowDraft = {
        ...pickDraft(draft),
        source: cleanSource(draft.source),
      };
      const choice = reuseTakeChoice(cleanDraft, startDay);
      const result = await flows.putPlan({ draft: cleanDraft, choice, folderName: cleanName, today });
      close();
      openFolder(result.folderId);
      snack({
        text: `‘${cleanName}’ 폴더를 만들었어요`,
        sub: `할 일 ${result.placed}개를 넣었어요`,
        undo: { firstOpId: result.firstOpId },
      });
    } catch (e) {
      const reason = e && typeof e === 'object' && 'reason' in e
        ? String((e as { reason: unknown }).reason)
        : e instanceof Error ? e.message : '';
      setError(PUT_ERROR_TEXT[reason] ?? '새 폴더를 만들지 못했어요. 다시 시도해 주세요.');
      setBusy(false);
    }
  }

  return (
    <div className={s.flowOverlay} onClick={safeClose}>
      <section
        ref={sheetBox}
        className={s.flowModal}
        role="dialog"
        aria-modal="true"
        aria-label="이 Flow로 새 폴더 만들기"
        data-journey-reuse-sheet=""
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') safeClose(); }}
      >
        <div className={s.flowBar}>
          <span className={s.spacer} />
          <button type="button" disabled={busy} onClick={safeClose}>닫기</button>
        </div>
        <div className={s.dialogBody}>
          <h3>이 Flow로 새 폴더 만들기</h3>
          <p>{hasDated ? '시작하는 날을 고르면 새 폴더가 생겨요.' : '날짜 없이 순서대로 새 폴더에 들어가요.'} 단계 {draft.steps.length}개가 들어가요.</p>
          <label className={s.dialogField}>
            새 폴더 이름
            <input
              type="text"
              maxLength={100}
              disabled={busy}
              value={folderName}
              data-back-original={initialName.current}
              onChange={e => setFolderName(e.target.value)}
              data-journey-reuse-name=""
            />
          </label>
          {duplicate && <p className={s.err} role="status">같은 이름의 폴더가 이미 있어요.</p>}
          {hasDated && (
            <label className={s.dialogField}>
              시작하는 날
              <input
                type="date"
                disabled={busy}
                value={startDay}
                onChange={e => setStartDay(e.target.value)}
                data-journey-reuse-start=""
              />
            </label>
          )}
          {error && <p className={s.err} role="alert" data-journey-reuse-error="">{error}</p>}
          <div className={s.dialogBtns}>
            <button type="button" className={s.pri} disabled={!canCreate} data-journey-reuse-submit="" onClick={() => void submit()}>
              {busy ? '만드는 중…' : '새 폴더 만들기'}
            </button>
            <button type="button" disabled={busy} onClick={safeClose}>취소</button>
          </div>
        </div>
      </section>
    </div>
  );
}

const INITIAL_VISIBLE_STEPS = 5;
export const FLOW_REMOTE_CHANGED_TEXT = '다른 기기에서 이 Flow를 고쳤어요';

/** True when the remote draft version changed since the sheet was opened or last reloaded. */
export function hasDraftMoved(
  base: Pick<OwnedFlow, 'id' | 'seq' | 'draft'> | undefined,
  current: Pick<OwnedFlow, 'id' | 'seq' | 'draft'> | undefined,
): boolean {
  if (!base?.draft && !current?.draft) return false;
  if (!base?.draft || !current?.draft) return true;
  return base.id !== current.id || base.seq !== current.seq || base.draft.versionId !== current.draft.versionId;
}

/** Human-readable list of unsaved local edits made between the loaded draft and the user's current copy. */
export function diffDraftEdits(before: FlowDraft, after: FlowDraft): string[] {
  const edits: string[] = [];
  if (before.title !== after.title) {
    edits.push(`제목 · ${after.title || '(제목 없음)'}`);
  }
  const beforeById = new Map(before.steps.map(st => [st.id, st]));
  const afterById = new Map(after.steps.map(st => [st.id, st]));
  for (const st of after.steps) {
    const prev = beforeById.get(st.id);
    if (!prev) {
      edits.push(`단계 추가 · ${st.title || '(제목 없음)'}`);
    } else if (prev.title !== st.title) {
      edits.push(`단계 이름 · ${prev.title || '(제목 없음)'} → ${st.title || '(제목 없음)'}`);
    } else if (!sameSteps([prev], [st])) {
      edits.push(`단계 고침 · ${st.title || '(제목 없음)'}`);
    }
  }
  for (const st of before.steps) {
    if (!afterById.has(st.id)) {
      edits.push(`단계 뺌 · ${st.title || '(제목 없음)'}`);
    }
  }
  const keptBefore = before.steps.filter(st => afterById.has(st.id)).map(st => st.id);
  const keptAfter = after.steps.filter(st => beforeById.has(st.id)).map(st => st.id);
  if (keptBefore.length > 1 && keptBefore.some((id, idx) => keptAfter[idx] !== id)) {
    edits.push('단계 순서 바꿈');
  }
  return edits;
}

/**
 * Reconcile an open Flow edit sheet with a newer remote draft version:
 * reloads the latest steps and keeps the user's unsaved edits in a separate list so stale steps are never saved with a newer seq.
 */
export function reconcileRemoteDraft(args: {
  baseOwned?: OwnedFlow;
  currentOwned?: OwnedFlow;
  opened: FlowDraft;
  draft: FlowDraft;
  fallbackDraft: () => FlowDraft;
}): { moved: boolean; nextBaseOwned?: OwnedFlow; nextDraft: FlowDraft; edits: string[] } {
  if (!hasDraftMoved(args.baseOwned, args.currentOwned)) {
    return { moved: false, nextBaseOwned: args.baseOwned, nextDraft: args.draft, edits: [] };
  }
  const nextDraft = args.currentOwned?.draft ? pickDraft(args.currentOwned.draft) : args.fallbackDraft();
  const edits = diffDraftEdits(args.opened, args.draft);
  return { moved: true, nextBaseOwned: args.currentOwned, nextDraft, edits };
}

/**
 * Flow 고치기 / Flow로 만들기 screen (FOLDER-DIRECTION-v2.3.md Task 6 & mockup phone 3).
 * Saves into the existing `tu_flow_versions_v1` draft store. No publish button in stage 1.
 */
export function FolderJourneyFlowSheet({
  folder,
  owned,
  store,
  flows,
  tasks,
  repeats,
  occurrences,
  today,
  openFolder,
  close,
  backLabel,
  folderDeleted = false,
}: {
  folder: Pick<TuFolder, 'id' | 'title'>;
  owned?: OwnedFlow;
  store: TuStore;
  flows: FlowAccess;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  today: string;
  openFolder: (id: string) => void;
  close: () => void;
  backLabel?: string;
  folderDeleted?: boolean;
}) {
  // 12/1 flow-dates: the folder keeps the day it counted from (대회 날 · 생일 · 이사 날) and its steps' words when it was
  // taken from a Flow or put in from a plan on this device; otherwise the person picks below before saving.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const origin = useMemo(() => folderOrigin(flows, store.deviceId, folder.id), [folder.id]);
  const buildFolderDraft = useCallback(
    () => folderDraft(
      { tasks: [...store.getTasks()], folders: [...store.getFolders()], dayRecords: [], repeats: [...store.getRepeats()] },
      folder.id,
      origin?.anchor ?? 'first',
      origin,
    ),
    [folder.id, store, origin],
  );
  // Codex next1 r1 FIX 4, r2 B.4: a v1.4 Flow (이정표 · 묶음) is only shown here: this editor would drop them. That is its
  // draft, or with no draft the 판 a save would start a new one over (the server refuses both as 'v14-draft'). No step
  // editors, no refill, no add, no save; the note says where it can be changed.
  const shownFlow = owned?.draft ?? owned?.published ?? null;
  const v14Locked = !!shownFlow && isV14Draft(shownFlow);
  const initialDraft = useMemo<FlowDraft>(() => {
    if (owned?.draft) return pickDraft(owned.draft);
    if (v14Locked && shownFlow) return pickDraft(shownFlow);
    return folderDraft(
      { tasks: [...tasks], folders: [...store.getFolders()], dayRecords: [], repeats: [...repeats] },
      folder.id,
      origin?.anchor ?? 'first',
      origin,
    );
    // Built once on open so live edits don't overwrite the editor state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder.id]);

  // Freeze the owned draft version this sheet loaded from; never send stale steps under a newer seq.
  const [baseOwned, setBaseOwned] = useState<OwnedFlow | undefined>(() => owned);
  const [draft, setDraft] = useState<FlowDraft>(initialDraft);
  const [opened, setOpened] = useState<FlowDraft>(initialDraft);
  const [remoteNotice, setRemoteNotice] = useState(false);
  const [myEdits, setMyEdits] = useState<string[]>([]);
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const sheetBox = useRef<HTMLElement>(null);
  // 부품 규칙 시트 (today/sheet-focus): focus as it opens, Tab inside, on the keyboard.
  useSheet(sheetBox);
  const [showAll, setShowAll] = useState(false);
  const [confirmRefill, setConfirmRefill] = useState(false);
  const [newStepTitles, setNewStepTitles] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reusing, setReusing] = useState(false);
  useBackLayer(sheetBox, () => {
    if (busy || reusing) return;
    if ((myEdits.length || diffDraftEdits(opened, draft).length) && !window.confirm('아직 저장하지 않은 글을 버리고 닫을까요?')) return;
    close();
  });
  // 12/1 flow-dates: a new draft whose day to count from nobody knows asks for it before it can be saved.
  const needsAnchor = !v14Locked && !owned?.draft && !origin && initialDraft.steps.some(st => st.when.unit !== 'none');
  const [anchorPick, setAnchorPick] = useState<'first' | 'last' | null>(null);
  const pickAnchor = (kind: 'first' | 'last') => {
    const fresh = folderDraft(
      { tasks: [...store.getTasks()], folders: [...store.getFolders()], dayRecords: [], repeats: [...store.getRepeats()] },
      folder.id,
      kind,
    );
    setDraft(prev => withAnchor(prev, fresh));
    setAnchorPick(kind);
  };

  // When another device saves while this sheet is open, reload the latest steps and preserve unsaved edits in "내가 고친 것".
  useEffect(() => {
    if (busy || !hasDraftMoved(baseOwned, owned)) return;
    const reconciled = reconcileRemoteDraft({
      baseOwned,
      currentOwned: owned,
      opened,
      draft,
      fallbackDraft: buildFolderDraft,
    });
    if (!reconciled.moved) return;
    setBaseOwned(reconciled.nextBaseOwned);
    setOpened(reconciled.nextDraft);
    setDraft(reconciled.nextDraft);
    setEditingStepId(null);
    setConfirmRefill(false);
    setError('');
    setRemoteNotice(true);
    if (reconciled.edits.length > 0) {
      setMyEdits(prev => Array.from(new Set([...prev, ...reconciled.edits])));
    }
  }, [baseOwned, owned, busy, opened, draft, buildFolderDraft]);

  const flowInfo = useMemo(
    () => baseOwned?.draft ? flowSinceSaved({ folderId: folder.id, savedAt: baseOwned.draft.savedAt, tasks, repeats, occurrences }) : null,
    [folder.id, baseOwned?.draft, tasks, repeats, occurrences],
  );

  const minOffset = useMemo(() => minDayOffset(draft.steps), [draft.steps]);
  const visibleSteps = showAll ? draft.steps : draft.steps.slice(0, INITIAL_VISIBLE_STEPS);
  const hiddenCount = Math.max(0, draft.steps.length - visibleSteps.length);

  const set = (patch: Partial<FlowDraft>) => setDraft(prev => ({ ...prev, ...patch }));
  const editStep = (id: string, patch: Partial<FlowStep>) => setDraft(prev => editDraftStep(prev, id, patch));
  const shiftStep = (index: number, delta: number) => {
    const next = [...draft.steps];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    set({ steps: next });
  };

  function refillFromFolder() {
    const existingTitles = new Set(draft.steps.map(st => st.title.trim()));
    const fresh = folderDraft(
      { tasks: [...store.getTasks()], folders: [...store.getFolders()], dayRecords: [], repeats: [...store.getRepeats()] },
      folder.id,
      draft.anchor,
      origin?.anchor === draft.anchor ? origin : null,
    );
    const added = new Set(fresh.steps.map(st => st.title.trim()).filter(t => t && !existingTitles.has(t)));
    setNewStepTitles(added);
    setDraft(prev => ({ ...prev, steps: fresh.steps }));
    setConfirmRefill(false);
    setShowAll(true);
    setEditingStepId(null);
  }

  const ready = !v14Locked && !!draft.title.trim() && draft.steps.length > 0 && draft.steps.every(st => st.title.trim() && st.subchecks.every(c => c.title.trim()))
    && (!needsAnchor || anchorPick !== null);

  async function save() {
    if (!ready || busy || store.readOnly) return;
    if (!flows.saveDraft) {
      setError('지금은 저장할 수 없어요.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payload = savedDraft(opened, { ...draft, source: cleanSource(draft.source) });
      let failReason = '';
      // Always save against baseOwned (the version loaded into this editor), never a newer remote seq.
      const res = await flows.saveDraft(folder.id, payload, baseOwned, r => { failReason = r; });
      if (!res) {
        if (/stale|conflict|base|epoch/.test(failReason)) {
          setRemoteNotice(true);
          const edits = diffDraftEdits(opened, draft);
          if (edits.length > 0 && !hasDraftMoved(baseOwned, owned)) {
            setMyEdits(prev => (prev.length ? prev : edits));
          }
          setError('');
        } else if (failReason === 'v14-draft') {
          // a new 판 over a published v1.4 Flow: the server keeps its 이정표 and 묶음 (Codex next1 r1 FIX 4)
          setError(V14_DRAFT_TEXT);
        } else {
          setError('저장하지 못했어요. 연결과 입력을 확인한 뒤 다시 시도해 주세요.');
        }
        setBusy(false);
        return;
      }
      snack({ text: 'Flow를 저장했어요' });
      close();
    } catch {
      setError('저장하지 못했어요. 다시 시도해 주세요.');
      setBusy(false);
    }
  }

  return (
    <>
      <div className={s.flowOverlay} onClick={() => { if (!busy && !reusing) close(); }}>
        <section
          ref={sheetBox}
          className={s.flowModal}
          role="dialog"
          aria-modal="true"
          aria-label={v14Locked ? 'Flow 보기' : owned?.draft ? 'Flow 고치기' : 'Flow로 만들기'}
          data-journey-flow-sheet=""
          onClick={e => e.stopPropagation()}
          onKeyDown={e => { if (e.key === 'Escape' && !busy && !reusing) close(); }}
        >
          <div className={s.flowBar}>
            <button type="button" disabled={busy} onClick={close}>‹ {backLabel ?? folder.title}</button>
            <span className={s.spacer} />
            <button type="button" disabled={busy} onClick={close}>닫기</button>
          </div>
          <div className={s.flowScroll}>
            {remoteNotice && (
              <div className={s.refillConfirm} role="alert" data-journey-flow-conflict="">
                <p><b>{FLOW_REMOTE_CHANGED_TEXT}</b>. 최신 단계를 다시 불러왔어요.</p>
                {myEdits.length > 0 && (
                  <div className={s.myEdits} data-journey-flow-my-edits="">
                    <p><b>내가 고친 것</b></p>
                    <ul>
                      {myEdits.map((item, idx) => <li key={idx}>{item}</li>)}
                    </ul>
                  </div>
                )}
                <div className={s.acts2}>
                  <button type="button" onClick={() => { setRemoteNotice(false); setMyEdits([]); }}>확인</button>
                </div>
              </div>
            )}
            {v14Locked && <p className={s.saved} role="status" data-journey-flow-v14="">{V14_DRAFT_TEXT}</p>}
            <div className={s.fh}>
              <h4 className={s.flowTitle}>{draft.title || folder.title} Flow</h4>
              {v14Locked ? null : flowInfo ? (
                <p className={s.saved} data-journey-flow-notice="">
                  <b>{flowInfo.savedLabel}</b> · 저장하면 이 Flow 하나가 바뀌어요. 이전 저장은 남지 않아요.
                </p>
              ) : (
                <p className={s.saved} data-journey-flow-notice="">
                  지금까지 한 일로 다시 쓸 수 있는 계획을 만들어요. 저장하면 이 Flow 하나가 바뀌어요. 이전 저장은 남지 않아요.
                </p>
              )}
            </div>

            {!v14Locked && !folderDeleted && owned?.draft && !confirmRefill && (
              <button
                type="button"
                className={s.refill}
                disabled={busy}
                data-journey-flow-refill=""
                onClick={() => setConfirmRefill(true)}
              >
                <span>{flowInfo?.refillLabel ?? '폴더 할 일로 다시 채우기'}</span>
                <span aria-hidden="true">›</span>
              </button>
            )}

            {confirmRefill && (
              <div className={s.refillConfirm} role="region" aria-label="단계 다시 채우기 확인" data-journey-refill-confirm="">
                <p>폴더의 지금 할 일로 단계 목록을 다시 채울까요? 손으로 고친 단계가 바뀔 수 있어요.</p>
                <div className={s.acts2}>
                  <button type="button" className={s.pri} data-journey-refill-ok="" onClick={refillFromFolder}>다시 채우기</button>
                  <button type="button" onClick={() => setConfirmRefill(false)}>취소</button>
                </div>
              </div>
            )}

            {needsAnchor && (
              <div className={s.refillConfirm} role="group" aria-label="날짜를 셀 기준" data-journey-flow-anchor={anchorPick ?? ''}>
                <p><b>날짜를 어느 날 기준으로 셀까요?</b> 이 폴더가 어떤 날을 기준으로 했는지 알 수 없어요. 가져가는 사람은 이 기준 날에 자기 날짜를 넣어요. 골라야 저장할 수 있어요.</p>
                <div className={s.acts2}>
                  <button type="button" aria-pressed={anchorPick === 'first'} className={anchorPick === 'first' ? s.pri : undefined} data-journey-flow-anchor-pick="first" onClick={() => pickAnchor('first')}>첫 할 일 날 (시작하는 날, 생일)</button>
                  <button type="button" aria-pressed={anchorPick === 'last'} className={anchorPick === 'last' ? s.pri : undefined} data-journey-flow-anchor-pick="last" onClick={() => pickAnchor('last')}>마지막 할 일 날 (대회 날, 이사 날)</button>
                </div>
              </div>
            )}

            <div className={s.sec}>
              <span>단계</span>
              <small>시작하는 날에서 며칠째</small>
            </div>

            {draft.steps.length === 0 && !v14Locked && (
              <p className={s.stepEmpty}>아직 단계가 없어요. 아래에서 단계를 추가해 보세요.</p>
            )}

            {visibleSteps.map((step, index) => {
              const isOpen = editingStepId === step.id;
              const isNew = newStepTitles.has(step.title.trim());
              return (
                <div key={step.id} data-journey-flow-step={step.id}>
                  <div className={s.fstep}>
                    <em>{stepDayLabel(step, minOffset)}</em>
                    {v14Locked ? <span className={s.fstepTitle}>{step.title || '(제목 없음)'}</span> : <button
                      type="button"
                      className={s.fstepTitle}
                      aria-expanded={isOpen}
                      onClick={() => setEditingStepId(isOpen ? null : step.id)}
                    >
                      {step.title || '(제목 없음)'}
                      {isNew && <span className={s.fstepNew}> 새로</span>}
                    </button>}
                  </div>
                  {isOpen && !v14Locked && (
                    <div className={s.fstepEdit}>
                      <label>
                        단계 이름
                        <input
                          type="text"
                          value={step.title}
                          onChange={e => editStep(step.id, { title: e.target.value })}
                        />
                      </label>
                      <label>
                        시점
                        <select
                          value={step.when.unit}
                          onChange={e => editStep(step.id, chooseStepUnit(step, e.target.value as FlowStep['when']['unit']))}
                        >
                          <option value="none">{step.repeat ? '날짜 없음 (반복 해제)' : '날짜 없음'}</option>
                          <option value="day">일</option>
                          <option value="week">주</option>
                          <option value="month">달</option>
                          {step.when.unit === 'monthday' && <option value="monthday">개월 (같은 날)</option>}
                        </select>
                      </label>
                      {step.when.unit !== 'none' && (
                        <label>
                          {step.when.unit === 'day' ? '며칠째 (1 = 시작하는 날)' : step.when.unit === 'monthday' ? '몇 개월 (0 = 기준일, 이전은 음수)' : '간격 (0부터)'}
                          <input
                            type="number"
                            step="1"
                            value={step.when.unit === 'day' ? step.when.offset - minOffset + 1 : step.when.offset}
                            onChange={e => {
                              const n = Number(e.target.value);
                              if (!Number.isSafeInteger(n)) return;
                              const offset = step.when.unit === 'day' ? n - 1 + minOffset : n;
                              editStep(step.id, { when: { ...step.when, offset } });
                            }}
                          />
                        </label>
                      )}
                      {(step.when.unit === 'day' || step.when.unit === 'monthday') && (
                        <label>
                          시간
                          <input
                            type="time"
                            value={step.time ?? ''}
                            onChange={e => editStep(step.id, { time: e.target.value || null })}
                          />
                        </label>
                      )}
                      <label>
                        반복
                        <select
                          value={step.repeat?.rule.freq ?? ''}
                          onChange={e => editStep(step.id, chooseStepRepeat(step, e.target.value as NonNullable<FlowStep['repeat']>['rule']['freq'] | ''))}
                        >
                          <option value="">반복 없음</option>
                          <option value="daily">매일</option>
                          <option value="weekdays">평일</option>
                          <option value="weekly">매주</option>
                          <option value="monthly">매달</option>
                          <option value="yearly">매년</option>
                        </select>
                      </label>
                      {step.repeat && <small>{ruleLabel(step.repeat.rule)}</small>}
                      <div className={s.fstepBtns}>
                        <button type="button" disabled={index === 0} onClick={() => shiftStep(index, -1)}>위로</button>
                        <button type="button" disabled={index === draft.steps.length - 1} onClick={() => shiftStep(index, 1)}>아래로</button>
                        <button
                          type="button"
                          className={s.del}
                          onClick={() => {
                            set({ steps: draft.steps.filter(st => st.id !== step.id) });
                            setEditingStepId(null);
                          }}
                        >
                          단계 빼기
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {hiddenCount > 0 && (
              <button type="button" className={s.moreSteps} onClick={() => setShowAll(true)}>
                <span>단계 {hiddenCount}개 더 보기</span>
                <span aria-hidden="true">›</span>
              </button>
            )}

            {!v14Locked && <button
              type="button"
              className={s.addStepBtn}
              disabled={busy}
              onClick={() => {
                const created = createEmptyStep();
                set({ steps: [...draft.steps, created] });
                setShowAll(true);
                setEditingStepId(created.id);
              }}
            >
              + 단계 추가
            </button>}

            {error && <p className={s.err} role="alert">{error}</p>}
          </div>

          {!v14Locked && <div className={s.bottom2}>
            <button
              type="button"
              disabled={!ready || busy || store.readOnly}
              data-journey-flow-reuse=""
              onClick={() => setReusing(true)}
            >
              이 Flow로 새 폴더 만들기
            </button>
            <button
              type="button"
              className={s.pri}
              disabled={!ready || busy || store.readOnly}
              data-journey-flow-save=""
              onClick={() => void save()}
            >
              {busy ? '저장 중…' : '저장'}
            </button>
          </div>}
        </section>
      </div>

      {reusing && (
        <FolderJourneyReuseSheet
          draft={draft}
          store={store}
          flows={flows}
          today={today}
          openFolder={openFolder}
          close={() => { setReusing(false); close(); }}
          onBack={() => setReusing(false)}
        />
      )}
    </>
  );
}
