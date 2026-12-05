'use client';
// 보상 장치 v1 (2026-12-05): 폴더의 오늘 첫 완료를 감지해 정체성 발자국 토스트를 1회 전달한다.
// - 같은 폴더 2번째 체크나 체크 해제 후 재체크에는 다시 띄우지 않는다.
// - 작업 스토어는 로컬 체크를 undo 기록보다 먼저 낙관적으로 게시(create-store.ts)하므로,
//   새 발자국 후보를 대기 상태로 들고 있다가 undo ID가 확정되거나(take/status/재게시) 350ms 단독 경로가 확정될 때 1회만 방출한다.
// - 기존 되돌리기 토스트/FinishBar가 열리면 take()가 흡수해 2줄째로 얹고, 토스트 없는 경로는 단독 토스트로 띄운다.
import { useEffect, useRef } from 'react';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import {
  collectFolderFootprintDays,
  collectFolderTodayEntityIds,
  detectNewFolderFootprint,
  readFootprintShownToday,
  rewardStorage,
  writeFootprintShownToday,
  type FootprintToast,
  type RewardStorage,
} from '../../../../lib/flow/task-unit/compute/reward';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';

export type { FootprintToast };

/** A notice arriving within this window after a check absorbs the footprint line into its second line. */
export const FOOTPRINT_WINDOW_MS = 3000;
/** Wait briefly so a synchronous/microtask snack() from the check path claims take() first; otherwise show alone. */
export const FOOTPRINT_ALONE_MS = 350;

type PendingFootprint = {
  fp: FootprintToast;
  today: string;
  entityIds: Set<string>;
  seenBefore: Set<string>;
  at: number;
  confirmed: boolean;
  aloneDue: boolean;
};

export type FootprintWatcherOptions = {
  getToday?: () => string;
  storage?: RewardStorage | null;
  now?: () => number;
};

export type FootprintWatcher = {
  take(): FootprintToast | null;
  dispose(): void;
};

/**
 * Watches store updates for a folder's first completion today.
 * Holds a newly detected footprint as pending until local undo confirms it (or the store has no peekUndo),
 * so optimistic check publishes (before undo is logged) are never dropped.
 */
export function createFootprintWatcher(
  store: TuStore,
  alone: (fp: FootprintToast) => void,
  options: FootprintWatcherOptions = {},
): FootprintWatcher {
  const getToday = options.getToday ?? (() => localToday());
  const storage = options.storage !== undefined ? options.storage : rewardStorage();
  const now = options.now ?? (() => Date.now());

  let tasks: readonly TuTask[] | null = null;
  let repeats: readonly TuRepeat[] | null = null;
  let occurrences: readonly TuOccurrence[] | null = null;
  let daysByFolder: Map<string, Set<string>> | null = null;
  const seenUndo = new Set<string>();
  let shownDay = '';
  let shownToday = new Set<string>();
  let pending: PendingFootprint | null = null;
  let shownAlone: { fp: FootprintToast; at: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const ensureShownForDay = (today: string) => {
    if (shownDay !== today) {
      shownDay = today;
      shownToday = readFootprintShownToday(storage, store.owner, today);
    }
    return shownToday;
  };

  const snapshotDays = () =>
    collectFolderFootprintDays({
      tasks: store.getTasks(),
      repeats: store.getRepeats(),
      occurrences: store.getOccurrences(),
      folders: store.getFolders(),
    });

  const notePeek = () => {
    const id = store.peekUndo?.()?.firstOpId;
    if (id) seenUndo.add(id);
    return id ?? null;
  };

  const clearPending = () => {
    pending = null;
    clearTimeout(timer);
    timer = undefined;
  };

  const tryConfirm = (p: PendingFootprint): boolean => {
    if (p.confirmed) return true;
    if (typeof store.peekUndo !== 'function') {
      p.confirmed = true;
      return true;
    }
    const peek = store.peekUndo();
    if (!peek?.firstOpId || p.seenBefore.has(peek.firstOpId)) return false;
    if (peek.ids.length > 0 && p.entityIds.size > 0 && !peek.ids.some(id => p.entityIds.has(id))) return false;
    p.confirmed = true;
    seenUndo.add(peek.firstOpId);
    return true;
  };

  const claimPending = (markShownAlone: boolean): FootprintToast | null => {
    const p = pending;
    if (!p) return null;
    const ts = now();
    if (ts - p.at > FOOTPRINT_WINDOW_MS) {
      clearPending();
      return null;
    }
    if (!tryConfirm(p)) return null;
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
    shown.add(p.fp.folderId);
    writeFootprintShownToday(storage, store.owner, p.today, shown);
    clearPending();
    if (markShownAlone) {
      shownAlone = { fp: p.fp, at: ts };
    }
    return p.fp;
  };

  const flushAlone = () => {
    timer = undefined;
    if (disposed || !pending) return;
    pending.aloneDue = true;
    if (now() - pending.at > FOOTPRINT_WINDOW_MS) {
      clearPending();
      return;
    }
    const fp = claimPending(true);
    if (fp) alone(fp);
  };

  const scheduleDelayedAlone = () => {
    if (disposed || timer !== undefined) return;
    timer = setTimeout(flushAlone, 0);
  };

  // Initialize baseline snapshot without emitting
  tasks = store.getTasks();
  repeats = store.getRepeats();
  occurrences = store.getOccurrences();
  daysByFolder = snapshotDays();
  notePeek();
  const initToday = getToday();
  if (initToday) ensureShownForDay(initToday);

  const onStatus = () => {
    if (disposed) return;
    if (!pending) {
      notePeek();
      return;
    }
    if (tryConfirm(pending) && pending.aloneDue) {
      scheduleDelayedAlone();
    }
  };

  const look = () => {
    if (disposed) return;
    const nextTasks = store.getTasks();
    const nextRepeats = store.getRepeats();
    const nextOccurrences = store.getOccurrences();
    if (nextTasks === tasks && nextRepeats === repeats && nextOccurrences === occurrences) {
      if (pending) {
        if (tryConfirm(pending) && pending.aloneDue) scheduleDelayedAlone();
      } else {
        notePeek();
      }
      return;
    }
    const before = daysByFolder;
    const seenBefore = new Set(seenUndo);
    tasks = nextTasks;
    repeats = nextRepeats;
    occurrences = nextOccurrences;
    const after = snapshotDays();
    daysByFolder = after;

    if (pending) {
      if (!after.get(pending.fp.folderId)?.has(pending.today)) {
        clearPending();
      } else if (tryConfirm(pending) && pending.aloneDue) {
        scheduleDelayedAlone();
      }
    }

    const today = getToday();
    if (!before || !today) {
      if (!pending) notePeek();
      return;
    }
    const shown = ensureShownForDay(today);
    const fp = detectNewFolderFootprint({
      before,
      after,
      folders: store.getFolders(),
      today,
      shownToday: shown,
    });
    if (!fp) {
      if (!pending) notePeek();
      return;
    }

    const entityIds = collectFolderTodayEntityIds({
      folderId: fp.folderId,
      today,
      tasks: nextTasks,
      repeats: nextRepeats,
      occurrences: nextOccurrences,
      folders: store.getFolders(),
    });
    const nextPending: PendingFootprint = {
      fp,
      today,
      entityIds,
      seenBefore,
      at: now(),
      confirmed: false,
      aloneDue: false,
    };
    tryConfirm(nextPending);
    clearPending();
    pending = nextPending;
    timer = setTimeout(flushAlone, FOOTPRINT_ALONE_MS);
  };

  const off = store.subscribe(look);
  const offStatus = typeof store.subscribeStatus === 'function' ? store.subscribeStatus(onStatus) : () => {};

  return {
    /** Called by D4Snackbar when a toast/FinishBar opens: claims the pending footprint line once. */
    take(): FootprintToast | null {
      if (disposed) return null;
      const claimed = claimPending(false);
      if (claimed) return claimed;
      const shown = shownAlone;
      shownAlone = null;
      return shown && now() - shown.at <= FOOTPRINT_WINDOW_MS ? shown.fp : null;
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
) {
  const watcherRef = useRef<FootprintWatcher | null>(null);
  const showRef = useRef(alone);
  showRef.current = alone;
  const todayRef = useRef(todayOverride);
  todayRef.current = todayOverride;

  useEffect(() => {
    if (!enabled) {
      watcherRef.current = null;
      return;
    }
    const watcher = createFootprintWatcher(store, fp => showRef.current(fp), {
      getToday: () => todayRef.current ?? localToday(),
      storage: rewardStorage(),
    });
    watcherRef.current = watcher;
    return () => {
      watcher.dispose();
      if (watcherRef.current === watcher) watcherRef.current = null;
    };
  }, [store, enabled]);

  return {
    /** Called by D4Snackbar when a toast/FinishBar opens: claims the pending footprint line once. */
    take(): FootprintToast | null {
      return enabled ? (watcherRef.current?.take() ?? null) : null;
    },
  };
}
