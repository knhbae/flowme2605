'use client';
// 보상 장치 v1 (2026-12-05): 폴더의 오늘 첫 완료를 감지해 정체성 발자국 토스트를 1회 전달한다.
// - 같은 폴더 2번째 체크나 체크 해제 후 재체크에는 다시 띄우지 않는다.
// - 기존 되돌리기 토스트/FinishBar가 열리면 take()가 흡수해 2줄째로 얹고, 토스트 없는 경로는 단독 토스트로 띄운다.
import { useEffect, useRef } from 'react';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import {
  collectFolderFootprintDays,
  detectNewFolderFootprint,
  readFootprintShownToday,
  rewardStorage,
  writeFootprintShownToday,
  type FootprintToast,
} from '../../../../lib/flow/task-unit/compute/reward';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';

export type { FootprintToast };

/** A notice arriving within this window after a check absorbs the footprint line into its second line. */
export const FOOTPRINT_WINDOW_MS = 3000;
/** Wait briefly so a synchronous/microtask snack() from the check path claims take() first; otherwise show alone. */
export const FOOTPRINT_ALONE_MS = 350;

export function useFootprintToast(
  store: TuStore,
  alone: (fp: FootprintToast) => void,
  enabled = true,
  todayOverride?: string,
) {
  const st = useRef({
    tasks: null as readonly TuTask[] | null,
    repeats: null as readonly TuRepeat[] | null,
    occurrences: null as readonly TuOccurrence[] | null,
    daysByFolder: null as Map<string, Set<string>> | null,
    seenUndo: new Set<string>(),
    shownDay: '' as string,
    shownToday: new Set<string>(),
    pending: null as { fp: FootprintToast; at: number } | null,
    shownAlone: null as { fp: FootprintToast; at: number } | null,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  });
  const showRef = useRef(alone);
  showRef.current = alone;
  const todayRef = useRef(todayOverride);
  todayRef.current = todayOverride;

  useEffect(() => {
    if (!enabled) return;
    const s = st.current;
    const currentToday = () => todayRef.current ?? localToday();
    const ensureShownForDay = (today: string) => {
      if (s.shownDay !== today) {
        s.shownDay = today;
        s.shownToday = readFootprintShownToday(rewardStorage(), store.owner, today);
      }
      return s.shownToday;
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
      if (id) s.seenUndo.add(id);
      return id ?? null;
    };

    // Initialize baseline snapshot without emitting
    s.tasks = store.getTasks();
    s.repeats = store.getRepeats();
    s.occurrences = store.getOccurrences();
    s.daysByFolder = snapshotDays();
    notePeek();
    const initToday = currentToday();
    if (initToday) ensureShownForDay(initToday);

    const look = () => {
      const tasks = store.getTasks();
      const repeats = store.getRepeats();
      const occurrences = store.getOccurrences();
      if (tasks === s.tasks && repeats === s.repeats && occurrences === s.occurrences) {
        notePeek();
        return;
      }
      const before = s.daysByFolder;
      const seenBefore = new Set(s.seenUndo);
      s.tasks = tasks;
      s.repeats = repeats;
      s.occurrences = occurrences;
      const after = snapshotDays();
      s.daysByFolder = after;
      const peekId = notePeek();

      if (!before) return;
      // Ignore remote syncs and undo commands when peekUndo is supported: only a brand-new local command may toast.
      if (typeof store.peekUndo === 'function' && (!peekId || seenBefore.has(peekId))) return;

      const today = currentToday();
      if (!today) return;
      const shownToday = ensureShownForDay(today);
      const fp = detectNewFolderFootprint({
        before,
        after,
        folders: store.getFolders(),
        today,
        shownToday,
      });
      if (!fp) return;

      shownToday.add(fp.folderId);
      writeFootprintShownToday(rewardStorage(), store.owner, today, shownToday);

      s.pending = { fp, at: Date.now() };
      clearTimeout(s.timer);
      s.timer = setTimeout(() => {
        const p = s.pending;
        s.pending = null;
        if (p) {
          s.shownAlone = { fp: p.fp, at: Date.now() };
          showRef.current(p.fp);
        }
      }, FOOTPRINT_ALONE_MS);
    };

    const off = store.subscribe(look);
    return () => {
      off();
      clearTimeout(s.timer);
    };
  }, [store, enabled]);

  return {
    /** Called by D4Snackbar when a toast/FinishBar opens: claims the pending footprint line once. */
    take(): FootprintToast | null {
      if (!enabled) return null;
      const s = st.current;
      const now = Date.now();
      const p = s.pending;
      if (p && now - p.at <= FOOTPRINT_WINDOW_MS) {
        s.pending = null;
        clearTimeout(s.timer);
        return p.fp;
      }
      const shown = s.shownAlone;
      s.shownAlone = null;
      return shown && now - shown.at <= FOOTPRINT_WINDOW_MS ? shown.fp : null;
    },
  };
}
