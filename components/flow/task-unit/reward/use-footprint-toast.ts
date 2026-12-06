'use client';
// 보상 장치 v1 + next14c r2:
// 원칙: 발자국 토스트는 사용자가 체크한 순간(안 끝남 → 끝남)에만 판단하고, 서버 저장 확인 뒤 폴더·날짜마다 한 번 보여 준다.
// - 다중 폴더 동시 대기·확정 지원(pendingMap)
// - 확인 대상을 할 일 ID + (반복이면 회차 날짜) + 명령(opId)으로 구분
// - 응답 유실 뒤 재진입(같은 IndexedDB/storage)에서도 확정된 완료의 발자국을 1회 방출
// '보여 줬음' 표시는 실제로 화면에 낸 순간(단독 토스트든 되돌리기 막대/FinishBar 둘째 줄이든) 한 곳(claimEntry)에서 기록한다.
import { useEffect, useRef } from 'react';
import {
  checkCompletionOpStatus,
  hasHeldDoneForTarget,
  pendingDonePhaseForRow,
  type CompletionTarget,
} from '../../../../lib/flow/task-unit/compute/confirmed-done';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import {
  buildFolderFootprintToast,
  collectFolderFootprintDays,
  collectNewlyCheckedTargetsByFolder,
  detectCheckedFolderFootprints,
  kstDateOf,
  readFootprintShownToday,
  readPendingFootprints,
  resolveTaskFolderId,
  rewardStorage,
  writeFootprintShownToday,
  writePendingFootprints,
  type FootprintToast,
  type PendingFootprintRecord,
  type RewardStorage,
} from '../../../../lib/flow/task-unit/compute/reward';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';

export type { FootprintToast };

/** A notice arriving within this window after a check absorbs the footprint line into its second line. */
export const FOOTPRINT_WINDOW_MS = 3000;
/** Deferred confirmed footprints (waiting for an existing notice to clear) stay eligible up to this window. */
export const FOOTPRINT_DEFERRED_WINDOW_MS = 15000;
/** Wait briefly so a synchronous/microtask snack() from the check path claims take() first; otherwise show alone. */
export const FOOTPRINT_ALONE_MS = 350;

export type FootprintUndoRef = { firstOpId: string } | { firstOpIds: readonly string[] } | 'last';

type PendingFootprint = {
  key: string;
  fp: FootprintToast;
  today: string;
  targets: CompletionTarget[];
  entityIds: Set<string>;
  seenBefore: Set<string>;
  at: number;
  confirmed: boolean;
  serverConfirmed: boolean;
  confirmedAt: number | null;
  confirmedOpId: string | null;
  aloneDue: boolean;
  deferred: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

export type FootprintWatcherOptions = {
  getToday?: () => string;
  storage?: RewardStorage | null;
  now?: () => number;
  /** Return false when an external notice or an incompatible/already-footprinted bar is on screen so alone() never replaces or mis-attaches. */
  canEmitAlone?: (fp: FootprintToast) => boolean;
};

export type FootprintWatcher = {
  take(undo?: FootprintUndoRef, allowedFolders?: ReadonlySet<string> | null): FootprintToast | null;
  /** Claims all matching confirmed footprints (e.g. multi-folder bulk completion in one command). */
  takeAll(undo?: FootprintUndoRef, allowedFolders?: ReadonlySet<string> | null): FootprintToast[];
  /** Re-attempts emitting any confirmed footprints that were deferred while another notice was on screen. */
  flush(): void;
  dispose(): void;
};

function occDoneDay(occ: Pick<TuOccurrence, 'done_on' | 'at_ms' | 'day'>): string | null {
  return kstDateOf(occ.done_on) ?? (occ.at_ms != null ? kstDateOf(occ.at_ms) : null) ?? kstDateOf(occ.day);
}

function taskMutatedWhileDone(prevTasks: readonly TuTask[], nextTasks: readonly TuTask[], ids: ReadonlySet<string>): boolean {
  if (ids.size === 0) return false;
  const prevById = new Map<string, TuTask>();
  for (const t of prevTasks) {
    if (ids.has(t.id)) prevById.set(t.id, t);
  }
  for (const next of nextTasks) {
    if (!ids.has(next.id)) continue;
    const prev = prevById.get(next.id);
    if (!prev || prev.status !== 'done' || next.status !== 'done') continue;
    if (
      prev.title !== next.title ||
      prev.folder_id !== next.folder_id ||
      prev.parent_id !== next.parent_id ||
      prev.do_unit !== next.do_unit ||
      prev.do_date !== next.do_date ||
      prev.do_time !== next.do_time ||
      prev.due_date !== next.due_date ||
      prev.memo !== next.memo
    ) {
      return true;
    }
  }
  return false;
}

function isTargetStillDoneToday(
  target: CompletionTarget,
  today: string,
  tasks: readonly TuTask[],
  repeats: readonly TuRepeat[],
  occurrences: readonly TuOccurrence[],
): boolean {
  if (target.kind === 'task') {
    const t = tasks.find(row => row.id === target.id);
    return !!t && !t.deleted_at && t.status === 'done' && kstDateOf(t.done_on) === today;
  }
  const rep = repeats.find(r => r.id === target.id && !r.deleted_at);
  if (!rep) return false;
  const occ = occurrences.find(o => o.repeat_id === target.id && o.day === target.day && !o.deleted_at);
  return !!occ && occ.status === 'done' && occDoneDay(occ) === today;
}

/**
 * Watches store updates for each folder's first user check (not-done -> done) today.
 * Holds newly detected footprints per folder in pendingMap until both local check confirmation
 * and server confirmation arrive, persists unconfirmed entries across reload/response loss,
 * and records "shown" in a single place shared by both standalone toast and undo-bar paths.
 */
export function createFootprintWatcher(
  store: TuStore,
  alone: (fp: FootprintToast) => void,
  options: FootprintWatcherOptions = {},
): FootprintWatcher {
  const getToday = options.getToday ?? (() => localToday());
  const storage = options.storage !== undefined ? options.storage : rewardStorage();
  const now = options.now ?? (() => Date.now());
  const hasLocalCheck = typeof store.peekLocalCheck === 'function';
  const hasPeekUndo = typeof store.peekUndo === 'function';

  let tasks: readonly TuTask[] = store.getTasks();
  let repeats: readonly TuRepeat[] = store.getRepeats();
  let occurrences: readonly TuOccurrence[] = store.getOccurrences();
  let folders: readonly TuFolder[] = store.getFolders();
  let daysByFolder: Map<string, Set<string>> | null = null;
  const seenSignals = new Set<string>();
  const rewardedOpKeys = new Set<string>();
  const opFolderKey = (opId: string, folderId: string) => opId + ':' + folderId;
  let shownDay = '';
  let shownToday = new Set<string>();
  const pendingMap = new Map<string, PendingFootprint>();
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const ensureShownForDay = (today: string) => {
    if (shownDay !== today) {
      shownDay = today;
      shownToday = readFootprintShownToday(storage, store.owner, today);
    } else {
      for (const id of readFootprintShownToday(storage, store.owner, today)) {
        shownToday.add(id);
      }
    }
    return shownToday;
  };

  const syncPersistedPending = (today: string) => {
    if (!today) return;
    const records: PendingFootprintRecord[] = [];
    for (const p of pendingMap.values()) {
      if (p.today !== today) continue;
      // Preserve across reload even after serverConfirmed until actually shown (claimEntry -> removePending).
      if (!p.confirmed) continue;
      records.push({ folderId: p.fp.folderId, targets: p.targets, opId: p.confirmedOpId });
    }
    writePendingFootprints(storage, store.owner, today, records);
  };

  const recordShown = (today: string, folderId: string) => {
    const shown = ensureShownForDay(today);
    shown.add(folderId);
    writeFootprintShownToday(storage, store.owner, today, shown);
  };

  const snapshotDays = () =>
    collectFolderFootprintDays({
      tasks: store.getTasks(),
      repeats: store.getRepeats(),
      occurrences: store.getOccurrences(),
      folders: store.getFolders(),
    });

  const readCheckSignal = (): { opId: string; ids: readonly string[] } | null => {
    if (hasLocalCheck) return store.peekLocalCheck!();
    if (hasPeekUndo) {
      const peek = store.peekUndo!();
      return peek?.firstOpId ? { opId: peek.firstOpId, ids: peek.ids } : null;
    }
    return null;
  };

  const noteSignal = () => {
    const id = readCheckSignal()?.opId;
    if (id) seenSignals.add(id);
    return id ?? null;
  };

  const removePending = (key: string) => {
    const existing = pendingMap.get(key);
    if (!existing) return;
    clearTimeout(existing.timer);
    existing.timer = undefined;
    pendingMap.delete(key);
    syncPersistedPending(existing.today);
  };

  const clearAllPending = () => {
    for (const p of pendingMap.values()) {
      clearTimeout(p.timer);
      p.timer = undefined;
    }
    pendingMap.clear();
    clearTimeout(flushTimer);
    flushTimer = undefined;
  };

  const tryConfirm = (p: PendingFootprint): 'confirmed' | 'waiting-local' | 'waiting-server' | 'rejected' => {
    let newlyLocalConfirmed = false;
    if (!p.confirmed) {
      if (!hasLocalCheck && !hasPeekUndo) {
        p.confirmed = true;
        newlyLocalConfirmed = true;
      } else {
        const sig = readCheckSignal();
        if (!sig?.opId || p.seenBefore.has(sig.opId) || rewardedOpKeys.has(opFolderKey(sig.opId, p.fp.folderId))) return 'waiting-local';
        if (sig.ids.length > 0 && p.entityIds.size > 0 && !sig.ids.some(id => p.entityIds.has(id))) return 'waiting-local';
        p.confirmed = true;
        p.confirmedOpId = sig.opId;
        seenSignals.add(sig.opId);
        newlyLocalConfirmed = true;
      }
    }
    if (p.confirmedOpId && rewardedOpKeys.has(opFolderKey(p.confirmedOpId, p.fp.folderId))) return 'rejected';
    if (p.serverConfirmed) return 'confirmed';
    const srv = checkCompletionOpStatus(store, p.confirmedOpId, p.targets);
    if (srv === 'rejected') return 'rejected';
    if (srv === 'pending') {
      if (newlyLocalConfirmed) syncPersistedPending(p.today);
      return 'waiting-server';
    }
    p.serverConfirmed = true;
    p.confirmedAt = now();
    syncPersistedPending(p.today);
    return 'confirmed';
  };

  /**
   * Single gate shared by BOTH paths (standalone toast and undo-bar / FinishBar second line).
   * Checks and writes the single "already shown" record at the exact moment a server-confirmed footprint is released.
   */
  const claimEntry = (key: string, undo?: FootprintUndoRef, allowedFolders?: ReadonlySet<string> | null): FootprintToast | null => {
    const p = pendingMap.get(key);
    if (!p) return null;
    if (allowedFolders && !allowedFolders.has(p.fp.folderId)) return null;
    const ts = now();
    const conf = tryConfirm(p);
    if (conf === 'rejected') {
      removePending(key);
      return null;
    }
    if (conf === 'waiting-local') {
      if (ts - p.at > FOOTPRINT_WINDOW_MS) removePending(key);
      return null;
    }
    if (conf === 'waiting-server') {
      return null;
    }
    const maxWindow = p.deferred ? FOOTPRINT_DEFERRED_WINDOW_MS : FOOTPRINT_WINDOW_MS;
    if (p.confirmedAt !== null && ts - p.confirmedAt > maxWindow) {
      removePending(key);
      return null;
    }
    if (undo && undo !== 'last' && p.confirmedOpId) {
      const matched = 'firstOpIds' in undo
        ? undo.firstOpIds.includes(p.confirmedOpId)
        : undo.firstOpId === p.confirmedOpId;
      if (!matched) return null;
    }
    const currentDays = snapshotDays();
    daysByFolder = currentDays;
    if (!currentDays.get(p.fp.folderId)?.has(p.today)) {
      removePending(key);
      return null;
    }
    const shown = ensureShownForDay(p.today);
    if (shown.has(p.fp.folderId)) {
      removePending(key);
      return null;
    }
    if (p.confirmedOpId) rewardedOpKeys.add(opFolderKey(p.confirmedOpId, p.fp.folderId));
    recordShown(p.today, p.fp.folderId);
    removePending(key);
    return p.fp;
  };

  const flushConfirmed = () => {
    flushTimer = undefined;
    if (disposed || pendingMap.size === 0) return;
    for (const [key, p] of [...pendingMap.entries()]) {
      if (!pendingMap.has(key)) continue;
      const conf = tryConfirm(p);
      if (conf === 'rejected') {
        removePending(key);
        continue;
      }
      if (conf === 'waiting-server') continue;
      if (conf === 'waiting-local') {
        if (now() - p.at > FOOTPRINT_WINDOW_MS) removePending(key);
        continue;
      }
      if (!p.aloneDue) continue;
      const maxWindow = p.deferred ? FOOTPRINT_DEFERRED_WINDOW_MS : FOOTPRINT_WINDOW_MS;
      if (p.confirmedAt !== null && now() - p.confirmedAt > maxWindow) {
        removePending(key);
        continue;
      }
      if (options.canEmitAlone && !options.canEmitAlone(p.fp)) {
        p.deferred = true;
        continue;
      }
      const fp = claimEntry(key);
      if (fp) alone(fp);
    }
  };

  const scheduleFlush = () => {
    if (disposed || flushTimer !== undefined) return;
    flushTimer = setTimeout(flushConfirmed, 0);
  };

  const scheduleEntryAlone = (p: PendingFootprint) => {
    clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      p.timer = undefined;
      if (disposed || !pendingMap.has(p.key)) return;
      p.aloneDue = true;
      flushConfirmed();
    }, FOOTPRINT_ALONE_MS);
  };

  const seedRecoveryOnMount = (today: string) => {
    if (!today || !daysByFolder) return;
    const shown = ensureShownForDay(today);
    const held = store.getHeld?.() ?? [];
    const folderById = new Map<string, TuFolder>();
    for (const f of folders) {
      if (!f.deleted_at) folderById.set(f.id, f);
    }

    let needsImmediateFlush = false;

    // 1) Recover explicitly persisted pending footprints (handles both in-flight AND already-confirmed-during-startup).
    const persisted = readPendingFootprints(storage, store.owner, today);
    for (const rec of persisted) {
      if (shown.has(rec.folderId)) continue;
      const folder = folderById.get(rec.folderId);
      const afterDays = daysByFolder.get(rec.folderId);
      if (!folder || !afterDays?.has(today)) continue;
      const activeTargets = rec.targets.filter(
        t => isTargetStillDoneToday(t, today, tasks, repeats, occurrences) && !hasHeldDoneForTarget(held, t, rec.opId),
      );
      if (activeTargets.length === 0) continue;
      const key = today + ':' + rec.folderId;
      const entry: PendingFootprint = {
        key,
        fp: buildFolderFootprintToast({ folderId: rec.folderId, folderTitle: folder.title, afterDays, today }),
        today,
        targets: activeTargets,
        entityIds: new Set(activeTargets.map(t => t.id)),
        seenBefore: new Set(seenSignals),
        at: now(),
        confirmed: true,
        serverConfirmed: false,
        confirmedAt: null,
        confirmedOpId: rec.opId,
        aloneDue: true,
        deferred: false,
      };
      const conf = tryConfirm(entry);
      if (conf === 'rejected') continue;
      pendingMap.set(key, entry);
      if (conf === 'confirmed') needsImmediateFlush = true;
    }

    // 2) Fallback: recover any unconfirmed today-done completion carried over in IndexedDB (e.g. lost response -> 'unknown').
    if (typeof store.sendState === 'function') {
      const liveFolderIds = new Set(folderById.keys());
      const taskById = new Map<string, TuTask>();
      for (const t of tasks) taskById.set(t.id, t);
      const recoveredByFolder = new Map<string, CompletionTarget[]>();

      for (const t of tasks) {
        if (t.deleted_at || t.status !== 'done' || kstDateOf(t.done_on) !== today) continue;
        const folderId = resolveTaskFolderId(t, taskById, liveFolderIds);
        if (!folderId || shown.has(folderId) || pendingMap.has(today + ':' + folderId)) continue;
        const target: CompletionTarget = { kind: 'task', id: t.id };
        if (hasHeldDoneForTarget(held, target)) continue;
        // Never treat a non-completion edit (e.g. offline title edit on a remote or already-confirmed completion) as a pending completion.
        if (pendingDonePhaseForRow(store, 'task', t.id, today, true) === null) continue;
        const list = recoveredByFolder.get(folderId) ?? [];
        list.push(target);
        recoveredByFolder.set(folderId, list);
      }

      const liveRepeats = new Map<string, TuRepeat>();
      for (const r of repeats) {
        if (!r.deleted_at && r.folder_id && liveFolderIds.has(r.folder_id)) liveRepeats.set(r.id, r);
      }
      for (const occ of occurrences) {
        if (occ.deleted_at || occ.status !== 'done' || occDoneDay(occ) !== today) continue;
        const rep = liveRepeats.get(occ.repeat_id);
        if (!rep || !rep.folder_id) continue;
        if (shown.has(rep.folder_id) || pendingMap.has(today + ':' + rep.folder_id)) continue;
        const target: CompletionTarget = { kind: 'repeat', id: occ.repeat_id, day: occ.day };
        if (hasHeldDoneForTarget(held, target)) continue;
        if (pendingDonePhaseForRow(store, 'repeat', occ.repeat_id, occ.day, true) === null) continue;
        const list = recoveredByFolder.get(rep.folder_id) ?? [];
        list.push(target);
        recoveredByFolder.set(rep.folder_id, list);
      }

      for (const [folderId, targets] of recoveredByFolder) {
        const folder = folderById.get(folderId);
        const afterDays = daysByFolder.get(folderId);
        if (!folder || !afterDays?.has(today)) continue;
        const key = today + ':' + folderId;
        const entry: PendingFootprint = {
          key,
          fp: buildFolderFootprintToast({ folderId, folderTitle: folder.title, afterDays, today }),
          today,
          targets,
          entityIds: new Set(targets.map(t => t.id)),
          seenBefore: new Set(seenSignals),
          at: now(),
          confirmed: true,
          serverConfirmed: false,
          confirmedAt: null,
          confirmedOpId: null,
          aloneDue: true,
          deferred: false,
        };
        pendingMap.set(key, entry);
      }
    }

    syncPersistedPending(today);
    if (needsImmediateFlush) scheduleFlush();
  };

  // Initialize baseline snapshot and recover any unconfirmed completions from before reload.
  daysByFolder = snapshotDays();
  noteSignal();
  const initToday = getToday();
  if (initToday) {
    ensureShownForDay(initToday);
    seedRecoveryOnMount(initToday);
  }

  const recheckAllPending = () => {
    let anyReady = false;
    for (const [key, p] of [...pendingMap.entries()]) {
      const conf = tryConfirm(p);
      if (conf === 'rejected') {
        removePending(key);
      } else if (conf === 'confirmed' && p.aloneDue) {
        anyReady = true;
      }
    }
    if (anyReady) scheduleFlush();
  };

  const onStatus = () => {
    if (disposed) return;
    if (pendingMap.size === 0) {
      noteSignal();
      return;
    }
    recheckAllPending();
  };

  const look = () => {
    if (disposed) return;
    const nextTasks = store.getTasks();
    const nextRepeats = store.getRepeats();
    const nextOccurrences = store.getOccurrences();
    const nextFolders = store.getFolders();
    if (nextTasks === tasks && nextRepeats === repeats && nextOccurrences === occurrences && nextFolders === folders) {
      if (pendingMap.size > 0) recheckAllPending();
      else noteSignal();
      return;
    }
    const prevTasks = tasks;
    const prevRepeats = repeats;
    const prevOccurrences = occurrences;
    const before = daysByFolder;
    const seenBefore = new Set(seenSignals);
    tasks = nextTasks;
    repeats = nextRepeats;
    occurrences = nextOccurrences;
    folders = nextFolders;
    const after = snapshotDays();
    daysByFolder = after;

    if (pendingMap.size > 0) {
      let anyReady = false;
      for (const [key, p] of [...pendingMap.entries()]) {
        if (!after.get(p.fp.folderId)?.has(p.today)) {
          removePending(key);
          continue;
        }
        const conf = tryConfirm(p);
        if (conf === 'rejected') {
          removePending(key);
        } else if (conf === 'confirmed') {
          if (p.aloneDue) anyReady = true;
        } else if (conf === 'waiting-local' && taskMutatedWhileDone(prevTasks, nextTasks, p.entityIds)) {
          // An unconfirmed (e.g. remote-synced) completion cannot be confirmed by a later non-check edit.
          removePending(key);
        }
      }
      if (anyReady) scheduleFlush();
    }

    const today = getToday();
    if (!before || !today) {
      if (pendingMap.size === 0) noteSignal();
      return;
    }
    const checkedTargetsByFolder = collectNewlyCheckedTargetsByFolder({
      prevTasks,
      nextTasks,
      prevRepeats,
      nextRepeats,
      prevOccurrences,
      nextOccurrences,
      folders: nextFolders,
      today,
    });
    if (checkedTargetsByFolder.size === 0) {
      if (pendingMap.size === 0) noteSignal();
      return;
    }

    const shown = ensureShownForDay(today);
    const detectedList = detectCheckedFolderFootprints({
      before,
      after,
      checkedTargetsByFolder,
      folders: nextFolders,
      today,
      shownToday: shown,
    });
    if (detectedList.length === 0) {
      if (pendingMap.size === 0) noteSignal();
      return;
    }

    for (const detected of detectedList) {
      const key = today + ':' + detected.fp.folderId;
      const existing = pendingMap.get(key);
      if (existing) removePending(key);
      const nextPending: PendingFootprint = {
        key,
        fp: detected.fp,
        today,
        targets: detected.targets,
        entityIds: detected.entityIds,
        seenBefore,
        at: now(),
        confirmed: false,
        serverConfirmed: false,
        confirmedAt: null,
        confirmedOpId: null,
        aloneDue: false,
        deferred: false,
      };
      const initConf = tryConfirm(nextPending);
      if (initConf === 'rejected') continue;
      pendingMap.set(key, nextPending);
      scheduleEntryAlone(nextPending);
    }
    syncPersistedPending(today);
  };

  const off = store.subscribe(look);
  const offStatus = typeof store.subscribeStatus === 'function' ? store.subscribeStatus(onStatus) : () => {};

  return {
    /** Called by D4Snackbar when an undo toast/FinishBar opens: claims a matching pending footprint once. */
    take(undo?: FootprintUndoRef, allowedFolders?: ReadonlySet<string> | null): FootprintToast | null {
      if (disposed || pendingMap.size === 0) return null;
      const keys = [...pendingMap.keys()].reverse();
      for (const key of keys) {
        const claimed = claimEntry(key, undo, allowedFolders);
        if (claimed) return claimed;
      }
      return null;
    },
    takeAll(undo?: FootprintUndoRef, allowedFolders?: ReadonlySet<string> | null): FootprintToast[] {
      if (disposed || pendingMap.size === 0) return [];
      const out: FootprintToast[] = [];
      for (const key of [...pendingMap.keys()]) {
        const claimed = claimEntry(key, undo, allowedFolders);
        if (claimed) out.push(claimed);
      }
      return out;
    },
    flush() {
      if (disposed || pendingMap.size === 0) return;
      flushConfirmed();
    },
    dispose() {
      disposed = true;
      off();
      offStatus();
      clearAllPending();
    },
  };
}

export function useFootprintToast(
  store: TuStore,
  alone: (fp: FootprintToast) => void,
  enabled = true,
  todayOverride?: string,
  canEmitAlone?: (fp: FootprintToast) => boolean,
) {
  const watcherRef = useRef<FootprintWatcher | null>(null);
  const showRef = useRef(alone);
  showRef.current = alone;
  const todayRef = useRef(todayOverride);
  todayRef.current = todayOverride;
  const canEmitRef = useRef(canEmitAlone);
  canEmitRef.current = canEmitAlone;

  useEffect(() => {
    if (!enabled) {
      watcherRef.current = null;
      return;
    }
    const watcher = createFootprintWatcher(store, fp => showRef.current(fp), {
      getToday: () => todayRef.current ?? localToday(),
      storage: rewardStorage(),
      canEmitAlone: fp => (canEmitRef.current ? canEmitRef.current(fp) : true),
    });
    watcherRef.current = watcher;
    return () => {
      watcher.dispose();
      if (watcherRef.current === watcher) watcherRef.current = null;
    };
  }, [store, enabled]);

  return {
    /** Called by D4Snackbar when an undo toast/FinishBar opens: claims a pending footprint line once. */
    take(undo?: FootprintUndoRef, allowedFolders?: ReadonlySet<string> | null): FootprintToast | null {
      return enabled ? (watcherRef.current?.take(undo, allowedFolders) ?? null) : null;
    },
    takeAll(undo?: FootprintUndoRef, allowedFolders?: ReadonlySet<string> | null): FootprintToast[] {
      return enabled ? (watcherRef.current?.takeAll(undo, allowedFolders) ?? []) : [];
    },
    flush() {
      if (enabled) watcherRef.current?.flush();
    },
  };
}
