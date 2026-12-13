'use client';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  CHECK_REJECTED_TEXT,
  extractRejectedChecks,
  type RejectedCheckTarget,
} from '../../../../lib/flow/task-unit/compute/confirmed-done';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { openSaveStatus, SNACK_EVENT, type RecordSubmission, type Snack } from './preview-context';
import { SAVE_STATUS_LABEL, sendNoticeText, startSendWatch, type SendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import { useSendPhase } from './use-send-phase';
import { FinishBar, planFinishBar, type FinishBarEnd, type FinishBarTarget } from './FinishBar';
import { FINISH_DAY_OFF_TEXT, FINISH_SAVE_FAILED, finishEngaged, finishIgnored, finishStorage, freshFinishClock, readFinishMemory, writeFinishMemory,
  type FinishMemory } from '../../../../lib/flow/task-unit/compute/finish-prompt';
import { nextTaskOffered } from '../../../../lib/flow/task-unit/actions/next-task';
import { followMoveOps } from '../../../../lib/flow/task-unit/actions/after-move';
import { NextTaskHost } from './after/NextTaskSheet';
import { openNextTask } from './after/next-task-event';
import { useFollowMove, type FollowOffer } from './after/follow-move';
import { REWARD_V1 } from '../reward-flag';
import { resolveTaskFolderId } from '../../../../lib/flow/task-unit/compute/reward';
import { useFootprintToast, type FootprintToast, type FootprintUndoRef } from '../reward/use-footprint-toast';
import { useFabBarLift } from './bottom-space';
import { revealDoneRow } from './done-reveal';
import rw from '../reward/Reward.module.css';
import d4 from './TodayD4.module.css';
import { flowStepOf } from '../../../../lib/flow/task-unit/flow/loopa';
import { useFlows } from '../flows/FlowContext';
import { useFirstCut } from '../FirstCut';
import { canReview } from '../../../../lib/flow/task-unit/flow/first-cut';
import { useFlowNotesCall } from '../loopa/notes-client';

/** "되돌리기" for 5 s after a change; 보기 goes to the day it touched. Undoing a done tick offers 다시 끝내기.
 * 끝낼 때 한 줄 v2: after one check the 미니바 (FinishBar) takes this notice's place when its rules let it show.
 * 저장 믿음 (12/1): a notice after a change says 보내는 중 until the server has it, then its text; a rejection or a wait
 * says so with 저장 상태 (send-watch.ts). Its 5 s start once the change has an answer.
 * 다음 할 일 v1 B-6: a notice for a move of a task others follow asks "뒤 일 '…'도 옮길까요? · 같이 옮기기" (follow-move.ts). */
export type D4ShownNotice = Snack & { n: number; watch?: SendWatch | null;
  earlierMoveError?: string;
  /** The 같이 옮기기 question on this notice. */
  follow?: FollowOffer;
  /** 되돌리기 takes this command back too, after its own (같이 옮기기: the followers, then the move itself). */
  undoAlso?: { firstOpId: string };
  /** 보상 장치 v1: folder's first completion today — shown as the second line when overlapping with an existing notice. */
  footprint?: FootprintToast;
  /** next14c r2: additional simultaneous confirmed footprints when multiple folders confirm together. */
  extraFootprints?: FootprintToast[];
  /** True only when the footprint is rendered as a standalone toast (no existing notice or FinishBar on screen). */
  footprintAlone?: boolean };
export type D4BarNotice = FinishBarTarget & { n: number };
export type D4NoticeState = { shown: D4ShownNotice | null; bar: D4BarNotice | null };
type Shown = D4ShownNotice;
export function rejectedMoveNotice(current: Shown | null, id: string, text: string, n: number): Shown {
  if (current && !current.rejectedMoveId && (!current.undo || current.undo === 'last' || current.undo.firstOpId !== id))
    return {...current, earlierMoveError: text};
  return {n, text, rejectedMoveId: id};
}
type Notice = Snack & Pick<Shown, 'follow' | 'undoAlso' | 'footprint' | 'footprintAlone'>;

/** Notices rendered outside D4Snackbar (TaskActions Toast, RepeatHistory notice, etc.) that a standalone footprint toast must never cover. */
export const EXTERNAL_NOTICE_SELECTOR = '[data-tu-toast], [data-v4-history-notice], [data-v14-change-toast]';

export function hasExternalNotice(doc: Pick<Document, 'querySelector'> | null | undefined = typeof document === 'undefined' ? null : document): boolean {
  return !!doc?.querySelector(EXTERNAL_NOTICE_SELECTOR);
}

/** Extracts the undo/op ref from any check notice (plain undo or multi-part record save) so D4Snackbar absorbs the footprint as a 2nd line. */
export function footprintRefOfSnack(s: Snack): FootprintUndoRef | null {
  if (s.record) {
    if (s.record.undo || !s.record.parts.length) return null;
    return { firstOpIds: s.record.parts.map(p => p.firstOpId) };
  }
  return s.undo ?? null;
}

function resolveEntityFolders(store: TuStore, ids: Iterable<string>): Set<string> {
  const tasks = store.getTasks?.() ?? [];
  const taskById = new Map(tasks.map(t => [t.id, t]));
  const folders = store.getFolders?.() ?? [];
  const liveFolderIds = new Set(folders.filter(f => !f.deleted_at).map(f => f.id));
  const repeats = store.getRepeats?.() ?? [];
  const repeatById = new Map(repeats.filter(r => !r.deleted_at).map(r => [r.id, r]));
  const out = new Set<string>();
  for (const id of ids) {
    const t = taskById.get(id);
    if (t) {
      const fid = resolveTaskFolderId(t, taskById, liveFolderIds);
      if (fid) out.add(fid);
      continue;
    }
    const r = repeatById.get(id);
    if (r?.folder_id && liveFolderIds.has(r.folder_id)) out.add(r.folder_id);
  }
  return out;
}

/** Resolves the folder ID(s) that a completion notice/bar belongs to, or null if unscoped (empty / standalone / non-entity). */
export function noticeFolderIds(store: TuStore, state: D4NoticeState): ReadonlySet<string> | null {
  const ids = new Set<string>();
  if (state.bar) {
    ids.add(state.bar.taskId);
  } else if (state.shown) {
    if (state.shown.footprintAlone) return null;
    if (state.shown.finish && !('quiet' in state.shown.finish)) ids.add(state.shown.finish.taskId);
    if (state.shown.redoDone) ids.add(state.shown.redoDone);
    for (const id of state.shown.watch?.ids ?? []) ids.add(id);
    for (const id of state.shown.track ?? []) ids.add(id);
  } else {
    return null;
  }
  if (ids.size === 0) return null;
  return resolveEntityFolders(store, ids);
}

function snackFolderIds(store: TuStore, s: Snack): ReadonlySet<string> | null {
  const ids = new Set<string>();
  if (s.finish && !('quiet' in s.finish)) ids.add(s.finish.taskId);
  if (s.redoDone) ids.add(s.redoDone);
  for (const id of s.track ?? []) ids.add(id);
  if (s.undo) {
    for (const id of store.commandIds?.(s.undo) ?? []) ids.add(id);
  }
  if (ids.size === 0) return null;
  return resolveEntityFolders(store, ids);
}

/**
 * Principle (r4 + next14c r3 #3): a footprint NEVER replaces or covers an existing notice, and when attached to a
 * completion notice/FinishBar it ONLY attaches if the footprint's folder belongs to that notice's task(s).
 */
export function canReceiveFootprintAlone(
  state: D4NoticeState,
  externalNotice = false,
  fp?: FootprintToast,
  allowedFolders?: ReadonlySet<string> | null,
): boolean {
  if (state.bar) {
    if (state.bar.footprint) return false;
    if (allowedFolders != null && fp) return allowedFolders.has(fp.folderId);
    return true;
  }
  if (state.shown) {
    if (state.shown.footprintAlone) return true;
    if (allowedFolders != null && fp) {
      if (!allowedFolders.has(fp.folderId)) return false;
      if (!state.shown.footprint) return true;
      if (state.shown.footprint.folderId === fp.folderId || state.shown.extraFootprints?.some(f => f.folderId === fp.folderId)) {
        return false;
      }
      return true;
    }
    return !state.shown.footprint;
  }
  return !externalNotice;
}

export function applyFootprintAlone(
  state: D4NoticeState,
  fp: FootprintToast,
  nextN: () => number,
  externalNotice = false,
  allowedFolders?: ReadonlySet<string> | null,
): D4NoticeState {
  if (state.bar) {
    if (state.bar.footprint) return state;
    if (allowedFolders != null && !allowedFolders.has(fp.folderId)) return state;
    return { ...state, bar: { ...state.bar, footprint: fp } };
  }
  if (state.shown) {
    if (state.shown.footprintAlone) {
      if (state.shown.footprint?.folderId === fp.folderId || state.shown.extraFootprints?.some(f => f.folderId === fp.folderId)) {
        return state;
      }
      return {
        ...state,
        shown: { ...state.shown, extraFootprints: [...(state.shown.extraFootprints ?? []), fp] },
      };
    }
    if (allowedFolders != null && !allowedFolders.has(fp.folderId)) return state;
    if (!state.shown.footprint) {
      return { ...state, shown: { ...state.shown, footprint: fp } };
    }
    if (allowedFolders != null && allowedFolders.has(fp.folderId)) {
      if (state.shown.footprint.folderId === fp.folderId || state.shown.extraFootprints?.some(f => f.folderId === fp.folderId)) {
        return state;
      }
      return {
        ...state,
        shown: { ...state.shown, extraFootprints: [...(state.shown.extraFootprints ?? []), fp] },
      };
    }
    return state;
  }
  if (externalNotice) return state;
  return {
    bar: null,
    shown: { text: fp.text, footprint: fp, footprintAlone: true, duration: 5000, n: nextN(), watch: null },
  };
}

const EMPTY_HELD: readonly import('../../../../lib/flow/task-unit/model/store-port').TuHeldCommand[] = [];

/** next14d 6: what [다시 시도] says once the check is on its way again; the success line shows when the server has it. */
export const CHECK_RETRIED_TEXT = '끝낸 표시를 저장했어요', CHECK_RETRYING_TEXT = '다시 보내는 중이에요';

/** next14c 2차 A: 400으로 풀린 체크를 다시 시도한다(전송 중지 상태면 retrySync 함께 호출). queued: the checks are in the queue,
 * before any answer (next14d 6: its notice watches them from there). */
export async function retryRejectedCheck(store: TuStore, targets: readonly RejectedCheckTarget[], queued?: () => void): Promise<void> {
  if (store.readOnly) return;
  for (const t of targets) {
    if (t.kind === 'task') {
      await store.setDone(t.id, true, t.today);
    } else {
      const occ = store.getOccurrences().find(o => o.repeat_id === t.id && o.day === t.day && !o.deleted_at);
      await store.commitOps([{
        kind: 'occ.put',
        id: t.id,
        day: t.day,
        opId: newOpId(),
        at: Date.now(),
        base: occ?.seq ?? 0,
        value: t.value,
      }]);
    }
  }
  queued?.();
  if (store.getStatus?.().stopped && typeof store.retrySync === 'function') {
    await store.retrySync();
  }
}

export function D4Snackbar({ store, view, today, showDoneList, initialShown = null, initialBar = null }: {
  store: TuStore; view: (day: string) => void; today?: string;
  showDoneList?: () => void;
  initialShown?: D4ShownNotice | null; initialBar?: D4BarNotice | null;
}) {
  const [shown, setShownState] = useState<Shown | null>(initialShown);
  // A folder's send action can outlive both the folder and the timed notice that offered it.
  const [question, setQuestion] = useState<ReactNode>(null);
  const shownRef = useRef<Shown | null>(shown);
  const setShown = (next: Shown | null | ((old: Shown | null) => Shown | null)) => {
    if (typeof next === 'function') {
      const value = next(shownRef.current);
      shownRef.current = value;
      setShownState(value);
    } else {
      shownRef.current = next;
      setShownState(next);
    }
  };
  const [expired,setExpired]=useState(0);
  const n = useRef(Math.max(initialShown?.n ?? 0, initialBar?.n ?? 0));
  const [bar, setBarState] = useState<D4BarNotice | null>(initialBar);
  const barRef = useRef<D4BarNotice | null>(bar);
  const setBar = (next: D4BarNotice | null | ((old: D4BarNotice | null) => D4BarNotice | null)) => {
    if (typeof next === 'function') {
      const value = next(barRef.current);
      barRef.current = value;
      setBarState(value);
    } else {
      barRef.current = next;
      setBarState(next);
    }
  };
  const clock = useRef(freshFinishClock());
  // The day's ignore count lives in localStorage; this copy keeps it for the session where storage cannot be reached.
  const memory = useRef<FinishMemory | null>(null);
  // 따라 하기 고리 A (c): with FLOW_NOTES_WRITE, a Flow step's check is not held back by the day's three ignores.
  const cut = useFirstCut(), flowImports = useFlows()?.imports, notesOn = !!useFlowNotesCall();
  const flowStepRef = useRef<((id: string) => boolean) | undefined>(undefined);
  flowStepRef.current = notesOn ? id => canReview(cut, flowStepOf(flowImports, store.getTask(id))?.flowId) : undefined;
  const present = (s: Notice) => {
    const ids = s.record ? null : s.track ?? (s.undo ? store.commandIds?.(s.undo) : null);
    const watch = startSendWatch(store, ids, s.undo && s.undo !== 'last' ? s.undo.firstOpId : undefined);
    setShown({ ...s, n: ++n.current, watch });
  };
  const presentRef = useRef(present); presentRef.current = present;
  // A move by a path with no notice of its own: the question alone.
  const follow = useFollowMove(store, offer => presentRef.current({ text: offer.ask, follow: offer, duration: 8000 }));
  // 보상 장치 v1 (r4 + next14c r3 #3): never replace or cover an active notice/FinishBar, and only attach footprints whose folder matches the active notice.
  const canShowFootprintAlone = (fp: FootprintToast) => {
    const st: D4NoticeState = { shown: shownRef.current, bar: barRef.current };
    return canReceiveFootprintAlone(st, hasExternalNotice(), fp, noticeFolderIds(store, st));
  };
  const showFootprintAlone = (fp: FootprintToast) => {
    const prev: D4NoticeState = { shown: shownRef.current, bar: barRef.current };
    const next = applyFootprintAlone(prev, fp, () => ++n.current, hasExternalNotice(), noticeFolderIds(store, prev));
    if (next.bar !== prev.bar) setBar(next.bar);
    if (next.shown !== prev.shown) setShown(next.shown);
  };
  const footprint = useFootprintToast(store, showFootprintAlone, REWARD_V1, today, canShowFootprintAlone);
  useEffect(() => {
    if (!shown && !bar) footprint.flush();
  }, [shown, bar]);
  // next14c 2차 A: 체크만 400으로 거절되면 체크를 풀고(discardHeld) '저장하지 못해 체크를 풀었어요 [다시 시도]' 알림을 띄운다.
  // 완료 메모 글이 포함된 거절은 isCheckOnlyHeld가 false이므로 기존 보관 메모 카드를 유지한다.
  const readHeld = () => store.getHeld?.() ?? EMPTY_HELD;
  const held = useSyncExternalStore(store.subscribeStatus, readHeld, readHeld);
  const handledRejectedChecks = useRef(new Set<string>());
  useEffect(() => {
    const targets = extractRejectedChecks(held, store, today ?? localToday()).filter(
      t => !handledRejectedChecks.current.has(t.cmdId),
    );
    if (!targets.length) return;
    const cmdIds = [...new Set(targets.map(t => t.cmdId))];
    for (const id of cmdIds) handledRejectedChecks.current.add(id);
    if (!store.readOnly && typeof store.discardHeld === 'function') {
      for (const id of cmdIds) void store.discardHeld(id).catch(() => {});
    }
    setBar(null);
    presentRef.current({
      text: CHECK_REJECTED_TEXT,
      duration: 8000,
      action: { label: '다시 시도', run: () => { void retryRejectedCheck(store, targets, () => presentRef.current(
        { text: CHECK_RETRIED_TEXT, pending: CHECK_RETRYING_TEXT, track: [...new Set(targets.map(t => t.id))] })); } },
    });
  }, [held, store, today]);
  useEffect(() => {
    const on = (e: Event) => {
      const s = (e as CustomEvent<Snack>).detail;
      if (!s) return;
      if (s.dismissAction) {
        setShown(current => current?.action?.run === s.dismissAction ? null : current);
        return;
      }
      if (s.rejectedMoveId) {
        setShown(rejectedMoveNotice(shownRef.current, s.rejectedMoveId, s.text, ++n.current));
        return;
      }
      const fpRef = REWARD_V1 ? footprintRefOfSnack(s) : null;
      const allowedFolders = REWARD_V1 ? snackFolderIds(store, s) : null;
      if (s.finish) {
        const plan = planFinishBar(store, s, clock.current, { fallback: memory.current, flowStep: flowStepRef.current });
        clock.current = plan.clock;
        const barFp = plan.target && fpRef ? footprint.take(fpRef, REWARD_V1 ? resolveEntityFolders(store, [plan.target.taskId]) : null) : null;
        if (plan.target) { setShown(null); setBar({ ...plan.target, ...(barFp ? { footprint: barFp } : {}), n: ++n.current }); return; }
      }
      const fps = fpRef ? footprint.takeAll(fpRef, allowedFolders) : [];
      const [fp, ...extraFootprints] = fps;
      // Another check within 3 s (a burst) or any other change: the bar steps aside without counting an ignore.
      setBar(null);
      // The move a notice reports (it has 되돌리기) may have open followers: the notice asks about them too.
      const offer = s.undo && !s.record && !s.finish ? follow.take() : null;
      const next: Notice = offer ? { ...s, follow: offer, duration: Math.max(s.duration ?? 5000, 8000) } : s;
      present({ ...next, ...(fp ? { footprint: fp } : {}), ...(extraFootprints.length ? { extraFootprints } : {}) });
    };
    window.addEventListener(SNACK_EVENT, on);
    return () => window.removeEventListener(SNACK_EVENT, on);
  }, [store]);
  const remember = (next: FinishMemory) => { memory.current = next; writeFinishMemory(finishStorage(), store.owner, next); };
  const stored = () => readFinishMemory(finishStorage(), store.owner) ?? memory.current;
  const endBar = (b: FinishBarTarget & { n: number }, how: FinishBarEnd) => {
    setBar(old => old?.n === b.n ? null : old);
    if (how !== 'ignored') return;
    const r = finishIgnored(stored(), b.day);
    remember(r.memory);
    if (r.announce) present({ text: FINISH_DAY_OFF_TEXT });
  };
  const records = shown?.record?.parts;
  const readReceipts = () => records?.map(p => p.cmdId ? store.getCommandReceipt(p.cmdId) ?? 'pending' : 'rejected').join(',') ?? '';
  const receipts = useSyncExternalStore(store.subscribeStatus, readReceipts, readReceipts);
  const waiting=receipts.split(',').includes('pending');
  useEffect(()=>{
    if(!shown || !waiting)return;
    const timer=setTimeout(()=>setExpired(shown.n),15000);
    return ()=>clearTimeout(timer);
  },[shown,waiting]);
  const results = receipts ? receipts.split(',').map(r=>r==='pending' && expired===shown?.n?'unknown':r) : [];
  const pending = results.includes('pending');
  const phase = useSendPhase(store, shown?.watch);
  const trouble = phase === 'failed' || phase === 'waiting' || phase === 'unknown';
  useEffect(() => {
    if (!shown || pending || phase === 'sending') return;
    const ms = trouble ? Math.max(shown.duration ?? 5000, 8000) : shown.duration ?? 5000;
    const t = setTimeout(() => setShown(old => old?.n === shown.n ? null : old), ms);
    return () => clearTimeout(t);
  }, [shown, pending, receipts, phase, trouble]);
  // next14 #8: lift the phone '+' FAB above any visible bottom snackbar / finish bar; returns to default on close.
  useFabBarLift(Boolean(shown || bar));
  const finishBar = bar && <FinishBar key={bar.n} store={store} target={bar} end={how => endBar(bar, how)}
    showInList={showDoneList && (() => {
      showDoneList();
      view(bar.day);
      revealDoneRow({ kind: 'task', id: bar.taskId }, bar.day === today, undefined, undefined, undefined, { store });
    })}
    engaged={() => remember(finishEngaged(stored(), bar.day))} notice={present} />;
  // 이어진 일: the 다음 할 일 sheet (openNextTask from the bar, this notice or 자세히) lives here, in the same lazy chunk.
  const nextHost = <NextTaskHost store={store} />;
  if (!shown) return <>{finishBar}{nextHost}{question}</>;
  // r2 P1-4: a notice whose words depend on what the server did (반복 지우기) reads them once the change is sent.
  const s = shown.settled && phase === 'sent' ? { ...shown, text: shown.settled() } : shown;
  const undo = () => {
    setShown(null);
    const target = s.undo === 'last' ? undefined : s.undo;
    if (s.record) {
      const parts = s.record.parts.map((part, i) => ({ part, result: results[i] })).reverse();
      void (async () => {
        const inverses: RecordSubmission[] = [];
        for (const { part, result } of parts) {
          if (result !== 'applied') continue;
          let cmdId: string | undefined;
          try { await store.undo({ firstOpId: part.firstOpId }, id => { cmdId = id; }); }
          catch { /* A later local change can make this command unavailable. */ }
          inverses.push({ ...part, cmdId });
        }
        setShown({ n: ++n.current, text: '', record: { undo: true, parts: inverses } });
      })();
      return;
    }
    if (s.undoGroup) {
      const group = s.undoGroup;
      void (store.undoGroup ? store.undoGroup(group) : Promise.reject(new Error('no-group-undo'))).then(
        () => present({ text: '되돌렸어요', pending: '되돌리는 중이에요', ...(s.watch ? { track: s.watch.ids } : {}) }),
        () => present({ text: '되돌리지 못했어요' }));
      return;
    }
    void store.undo(target).then(async () => {
      if (s.undoAlso) { try { await store.undo(s.undoAlso); } catch { /* the move was taken back elsewhere already */ } }
      s.afterUndo?.();
      const redo = s.redoDone;
      present({ text: s.undoText ?? '되돌렸어요', pending: '되돌리는 중이에요', ...(s.watch ? { track: s.watch.ids } : {}),
        ...(redo ? { action: { label: '다시 끝내기', run: () => { void store.setDone(redo, true, localToday()); } } } : {}) });
    }, () => present({ text: '되돌리지 못했어요' }));
  };
  // A change the server turned down or that waits keeps no other action; 저장 상태 shows what is kept and lets it go again.
  const action: Snack['action'] = trouble ? { label: SAVE_STATUS_LABEL, run: openSaveStatus } : s.action;
  const canUndo = s.record ? !s.record.undo && !pending && results.includes('applied')
    // 다음 묶음 D④: the record window's notice undoes its whole session as one group.
    : !s.undo && s.undoGroup?.length ? !!store.undoGroup && phase !== 'failed' : !!s.undo && phase !== 'failed';
  const text = s.record ? recordReceiptText(s.record.parts, results, s.record.undo) : sendNoticeText(phase, s.text, s.pending);
  // 끝냈어요 · + 다음 할 일 (the plain done notice, when the bar did not take its place).
  const nextFrom = !trouble && s.redoDone && store.getTask(s.redoDone)?.status === 'done' && nextTaskOffered(store, s.redoDone) ? s.redoDone : null;
  // 같이 옮기기: each follower moves by its own previous task's days, all in one command; its 되돌리기 takes back the move as well.
  const offer = !trouble && !store.readOnly ? s.follow : undefined;
  const moveTogether = (o: FollowOffer) => {
    setShown(null);
    let ops: ReturnType<typeof followMoveOps>;
    try { ops = followMoveOps(store, o.shifts, localToday()); } catch { present({ text: '옮기지 못했어요. 다시 시도해 주세요.' }); return; }
    if (!ops.length) return;
    follow.skip(o.ids);
    void store.commitOps(ops).then(
      () => present({ text: o.done, undo: { firstOpId: ops[0].opId }, ...(o.firstOpId ? { undoAlso: { firstOpId: o.firstOpId } } : {}) }),
      () => present({ text: '옮기지 못했어요. 다시 시도해 주세요.' }));
  };
  const alone = !!offer && s.text === offer.ask;
  const fpAlone = !!s.footprint && !!s.footprintAlone;
  const isErrorSnack = !!s.rejectedMoveId || phase === 'failed' || s.text === CHECK_REJECTED_TEXT || s.text === FINISH_SAVE_FAILED;
  return <>{finishBar}{nextHost}{question}<div className={d4.snack + (isErrorSnack ? ' ' + d4.snackErr : '')} role="status" aria-live="polite" data-v4-snack="" data-v4-snack-error={isErrorSnack ? 'true' : undefined} data-record-receipts={s.record ? '' : undefined}
    data-v4-send={s.watch ? phase : undefined} data-reward-footprint-toast={fpAlone ? '' : undefined} data-milestone={fpAlone && s.footprint?.milestone ? '' : undefined} key={s.n}>
    <div className={d4.snackBody}>
      <div className={d4.snackMain}>{fpAlone
        ? <span className={rw.fpToastRow}><span className={rw.fpMark + (s.footprint?.milestone ? ' ' + rw.fpMarkMilestone : '')} aria-hidden="true" /><span>{text}</span></span>
        : <span>{text}</span>}
        {s.view && <><span aria-hidden="true"> · </span><button type="button" onClick={() => { setShown(null); view(s.view!); }}>보기</button></>}
        {action && <><span aria-hidden="true"> · </span><button type="button" aria-haspopup={action.ask ? 'dialog' : undefined} onClick={() => {
          setShown(null);
          if (action.ask) setQuestion(action.ask(action.run, () => setQuestion(null)));
          else action.run();
        }}>{action.label}</button></>}
        {nextFrom && <><span aria-hidden="true"> · </span><button type="button" data-v4-snack-next="" onClick={() => { setShown(null); openNextTask(nextFrom); }}>+ 다음 할 일</button></>}
        {offer && alone && <><span aria-hidden="true"> · </span><button type="button" data-v4-follow-move="" onClick={() => moveTogether(offer)}>같이 옮기기</button></>}</div>
      {s.sub && <div className={d4.snackSub + (s.subTone === 'warn' ? ' ' + d4.snackSubWarn : '')} data-v4-snack-warn={s.subTone === 'warn' ? 'true' : undefined}>{s.sub}</div>}
      {s.earlierMoveError && <div className={d4.snackSub}>{s.earlierMoveError}</div>}
      {fpAlone && s.extraFootprints?.map(efp => (
        <div key={efp.folderId} className={d4.snackSub + ' ' + rw.fpToastSub} data-reward-footprint-line="" data-milestone={efp.milestone ? '' : undefined}>
          <span className={rw.fpMark + (efp.milestone ? ' ' + rw.fpMarkMilestone : '')} aria-hidden="true" /><span>{efp.text}</span>
        </div>
      ))}
      {s.footprint && !fpAlone && phase === 'sent' && <div className={d4.snackSub + ' ' + rw.fpToastSub} data-reward-footprint-line="" data-milestone={s.footprint.milestone ? '' : undefined}>
        <span className={rw.fpMark + (s.footprint.milestone ? ' ' + rw.fpMarkMilestone : '')} aria-hidden="true" /><span>{s.footprint.text}</span></div>}
      {!fpAlone && phase === 'sent' && s.extraFootprints?.map(efp => (
        <div key={efp.folderId} className={d4.snackSub + ' ' + rw.fpToastSub} data-reward-footprint-line="" data-milestone={efp.milestone ? '' : undefined}>
          <span className={rw.fpMark + (efp.milestone ? ' ' + rw.fpMarkMilestone : '')} aria-hidden="true" /><span>{efp.text}</span>
        </div>
      ))}
      {offer && !alone && <div className={d4.snackSub} data-v4-follow-ask="">{offer.ask}<span aria-hidden="true"> · </span>
        <button type="button" className={d4.snackSubLink} data-v4-follow-move="" onClick={() => moveTogether(offer)}>같이 옮기기</button></div>}
      {s.subLink && <div className={d4.snackSub}>{s.subLink.prefix}<button type="button" className={d4.snackSubLink} onClick={() => { setShown(null); s.subLink!.run(); }}>{s.subLink.label}</button></div>}
    </div>
    {canUndo && !store.readOnly && <button type="button" className={d4.snackUndo} onClick={undo}>되돌리기</button>}
    {canUndo && phase !== 'sending' && <span key={phase} className={d4.snackBar} aria-hidden="true" />}
  </div></>;
}

export function recordReceiptText(parts: readonly RecordSubmission[], results: readonly string[], undo: boolean) {
  if (results.includes('pending')) return undo ? '되돌리기 결과를 기다리고 있어요' : '기기에 보관했어요. 저장 결과를 기다리고 있어요';
  if (undo && parts.length > 1 && results.every(r => r === 'applied')) return '되돌렸어요';
  return parts.map((part, i) => {
    const field = part.note ? '메모' : '수치';
    if (results[i] === 'unknown') return field + (undo ? ' 되돌리기 결과 확인 못 함' : ' 저장 결과 확인 못 함');
    if (results[i] === 'applied') return field + (undo ? '를 되돌렸어요' : '를 저장했어요');
    if (!undo && results[i] === 'noop') return field + '는 이미 같은 내용이에요';
    return field + (undo ? '를 되돌리지 못했어요' : '를 저장하지 못했어요');
  }).join('. ');
}
