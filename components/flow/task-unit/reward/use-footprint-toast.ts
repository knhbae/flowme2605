'use client';
// 보상 장치 v1 (2026-12-05, r3):
// 원칙: 발자국 토스트는 사용자가 체크한 순간(안 끝남 → 끝남)에만 판단하고, 폴더·날짜마다 한 번 보여 준다.
// '보여 줬음' 표시는 실제로 화면에 낸 순간(단독 토스트든 되돌리기 막대/FinishBar 둘째 줄이든) 한 곳(claimPending)에서 기록하고,
// 두 경로가 같은 기록(shownToday + storage)을 본다.
// 옮기기·지우기·복원·원격 동기화·되돌리기 등 체크가 아닌 변화에서는 토스트를 띄우지 않는다.
import { useEffect, useRef } from 'react';
import { checkCompletionOpStatus } from '../../../../lib/flow/task-unit/compute/confirmed-done';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import {
  collectFolderFootprintDays,
  collectNewlyCheckedTodayByFolder,
  detectCheckedFolderFootprint,
  readFootprintShownToday,
  rewardStorage,
  writeFootprintShownToday,
  type FootprintToast,
  type RewardStorage,
} from '../../../../lib/flow/task-unit/compute/reward';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';

export type { FootprintToast };

/** A notice arriving within this window after a check absorbs the footprint line into its second line. */
export const FOOTPRINT_WINDOW_MS = 3000;
/** Wait briefly so a synchronous/microtask snack() from the check path claims take() first; otherwise show alone. */
export const FOOTPRINT_ALONE_MS = 350;

export type FootprintUndoRef = { firstOpId: string } | { firstOpIds: readonly string[] } | 'last';

type PendingFootprint = {
  fp: FootprintToast;
  today: string;
  entityIds: Set<string>;
  seenBefore: Set<string>;
  at: number;
  confirmed: boolean;
  serverConfirmed: boolean;
  confirmedAt: number | null;
  confirmedOpId: string | null;
  aloneDue: boolean;
};

export type FootprintWatcherOptions = {
  getToday?: () => string;
  storage?: RewardStorage | null;
  now?: () => number;
  /** Return false when an external notice or an already-footprinted bar is on screen so alone() never replaces or covers it. */
  canEmitAlone?: () => boolean;
};

export type FootprintWatcher = {
  take(undo?: FootprintUndoRef): FootprintToast | null;
  dispose(): void;
};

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

/**
 * Watches store updates for a folder's first user check (not-done -> done) today.
 * Holds a newly detected footprint as pending until local check confirmation arrives
 * (so optimistic check publishes before DB write/undo logging are never dropped),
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
  const rewardedOpIds = new Set<string>();
  let shownDay = '';
  let shownToday = new Set<string>();
  let pending: PendingFootprint | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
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

  const clearPending = () => {
    pending = null;
    clearTimeout(timer);
    timer = undefined;
  };

  const tryConfirm = (p: PendingFootprint): 'confirmed' | 'waiting-local' | 'waiting-server' | 'rejected' => {
    if (!p.confirmed) {
      if (!hasLocalCheck && !hasPeekUndo) {
        p.confirmed = true;
      } else {
        const sig = readCheckSignal();
        if (!sig?.opId || p.seenBefore.has(sig.opId) || rewardedOpIds.has(sig.opId)) return 'waiting-local';
        if (sig.ids.length > 0 && p.entityIds.size > 0 && !sig.ids.some(id => p.entityIds.has(id))) return 'waiting-local';
        p.confirmed = true;
        p.confirmedOpId = sig.opId;
        seenSignals.add(sig.opId);
      }
    }
    if (p.confirmedOpId && rewardedOpIds.has(p.confirmedOpId)) return 'rejected';
    if (p.serverConfirmed) return 'confirmed';
    const srv = checkCompletionOpStatus(store, p.confirmedOpId, [...p.entityIds]);
    if (srv === 'rejected') return 'rejected';
    if (srv === 'pending') return 'waiting-server';
    p.serverConfirmed = true;
    p.confirmedAt = now();
    return 'confirmed';
  };

  /**
   * Single gate shared by BOTH paths (standalone toast and undo-bar / FinishBar second line).
   * Checks and writes the single "already shown" record at the exact moment a server-confirmed footprint is released.
   */
  const claimPending = (undo?: FootprintUndoRef): FootprintToast | null => {
    const p = pending;
    if (!p) return null;
    const ts = now();
    const conf = tryConfirm(p);
    if (conf === 'rejected') {
      clearPending();
      return null;
    }
    if (conf === 'waiting-local') {
      if (ts - p.at > FOOTPRINT_WINDOW_MS) clearPending();
      return null;
    }
    if (conf === 'waiting-server') {
      return null;
    }
    if (p.confirmedAt !== null && ts - p.confirmedAt > FOOTPRINT_WINDOW_MS) {
      clearPending();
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
      clearPending();
      return null;
    }
    const shown = ensureShownForDay(p.today);
    if (shown.has(p.fp.folderId)) {
      clearPending();
      return null;
    }
    if (p.confirmedOpId) rewardedOpIds.add(p.confirmedOpId);
    recordShown(p.today, p.fp.folderId);
    clearPending();
    return p.fp;
  };

  const flushAlone = () => {
    timer = undefined;
    if (disposed || !pending) return;
    pending.aloneDue = true;
    const conf = tryConfirm(pending);
    if (conf === 'rejected') {
      clearPending();
      return;
    }
    if (conf === 'waiting-server') {
      return;
    }
    if (conf === 'waiting-local') {
      if (now() - pending.at > FOOTPRINT_WINDOW_MS) clearPending();
      return;
    }
    if (pending.confirmedAt !== null && now() - pending.confirmedAt > FOOTPRINT_WINDOW_MS) {
      clearPending();
      return;
    }
    if (options.canEmitAlone && !options.canEmitAlone()) {
      clearPending();
      return;
    }
    const fp = claimPending();
    if (fp) alone(fp);
  };

  const scheduleDelayedAlone = () => {
    if (disposed || timer !== undefined) return;
    timer = setTimeout(flushAlone, 0);
  };

  // Initialize baseline snapshot without emitting
  daysByFolder = snapshotDays();
  noteSignal();
  const initToday = getToday();
  if (initToday) ensureShownForDay(initToday);

  const onStatus = () => {
    if (disposed) return;
    if (!pending) {
      noteSignal();
      return;
    }
    const conf = tryConfirm(pending);
    if (conf === 'rejected') {
      clearPending();
      return;
    }
    if (conf === 'confirmed' && pending.aloneDue) {
      scheduleDelayedAlone();
    }
  };

  const look = () => {
    if (disposed) return;
    const nextTasks = store.getTasks();
    const nextRepeats = store.getRepeats();
    const nextOccurrences = store.getOccurrences();
    const nextFolders = store.getFolders();
    if (nextTasks === tasks && nextRepeats === repeats && nextOccurrences === occurrences && nextFolders === folders) {
      if (pending) {
        const conf = tryConfirm(pending);
        if (conf === 'rejected') clearPending();
        else if (conf === 'confirmed' && pending.aloneDue) scheduleDelayedAlone();
      } else {
        noteSignal();
      }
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

    if (pending) {
      if (!after.get(pending.fp.folderId)?.has(pending.today)) {
        clearPending();
      } else {
        const conf = tryConfirm(pending);
        if (conf === 'rejected') {
          clearPending();
        } else if (conf === 'confirmed') {
          if (pending.aloneDue) scheduleDelayedAlone();
        } else if (conf === 'waiting-local' && taskMutatedWhileDone(prevTasks, nextTasks, pending.entityIds)) {
          // An unconfirmed (e.g. remote-synced) completion cannot be confirmed by a later non-check edit.
          clearPending();
        }
      }
    }

    const today = getToday();
    if (!before || !today) {
      if (!pending) noteSignal();
      return;
    }
    const checkedByFolder = collectNewlyCheckedTodayByFolder({
      prevTasks,
      nextTasks,
      prevRepeats,
      nextRepeats,
      prevOccurrences,
      nextOccurrences,
      folders: nextFolders,
      today,
    });
    if (checkedByFolder.size === 0) {
      if (!pending) noteSignal();
      return;
    }

    const shown = ensureShownForDay(today);
    const detected = detectCheckedFolderFootprint({
      before,
      after,
      checkedByFolder,
      folders: nextFolders,
      today,
      shownToday: shown,
    });
    if (!detected) {
      if (!pending) noteSignal();
      return;
    }

    const nextPending: PendingFootprint = {
      fp: detected.fp,
      today,
      entityIds: detected.entityIds,
      seenBefore,
      at: now(),
      confirmed: false,
      serverConfirmed: false,
      confirmedAt: null,
      confirmedOpId: null,
      aloneDue: false,
    };
    const initConf = tryConfirm(nextPending);
    clearPending();
    if (initConf === 'rejected') return;
    pending = nextPending;
    timer = setTimeout(flushAlone, FOOTPRINT_ALONE_MS);
  };

  const off = store.subscribe(look);
  const offStatus = typeof store.subscribeStatus === 'function' ? store.subscribeStatus(onStatus) : () => {};

  return {
    /** Called by D4Snackbar when an undo toast/FinishBar opens: claims the pending footprint line once. */
    take(undo?: FootprintUndoRef): FootprintToast | null {
      if (disposed) return null;
      return claimPending(undo);
    },
    dispose() {
      disposed = true;
      off();
      offStatus();
      clearPending();
    },
  };
}

export function useFootprintToast(
  store: TuStore,
  alone: (fp: FootprintToast) => void,
  enabled = true,
  todayOverride?: string,
  canEmitAlone?: () => boolean,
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
      canEmitAlone: () => (canEmitRef.current ? canEmitRef.current() : true),
    });
    watcherRef.current = watcher;
    return () => {
      watcher.dispose();
      if (watcherRef.current === watcher) watcherRef.current = null;
    };
  }, [store, enabled]);

  return {
    /** Called by D4Snackbar when an undo toast/FinishBar opens: claims the pending footprint line once. */
    take(undo?: FootprintUndoRef): FootprintToast | null {
      return enabled ? (watcherRef.current?.take(undo) ?? null) : null;
    },
  };
}
