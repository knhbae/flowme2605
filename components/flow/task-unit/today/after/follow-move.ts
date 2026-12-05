'use client';
// 다음 할 일 v1 B-6 (12/5, mockup next-task-link-v1 ⑦): when a task that others follow moves to another day on this device, by
// any path, the notice that path shows gets one more line, "뒤 일 '아이 데리고 오기'도 옮길까요? · 같이 옮기기"; a path that
// shows no notice gets that line alone. Nothing moves by itself.
// How a move is found: each store change compares linkDays snapshots; followOffer (actions/after-move.ts) keeps only this
// device's newest command — a change from another device, a 되돌리기, and 같이 옮기기 itself (its tasks are skipped) never ask.
import { useEffect, useRef } from 'react';
import { followOffer, linkDays, movedLinks, type FollowOffer, type FoundMoves, type LinkDays }
  from '../../../../../lib/flow/task-unit/actions/after-move';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../../lib/flow/task-unit/model/types';

export type { FollowOffer };
/** A notice this long after the move still gets the question. */
export const FOLLOW_WINDOW_MS = 3000;
/** No notice by then: the question shows alone. */
export const FOLLOW_ALONE_MS = 900;

/** Watches the store; `take` gives the offer for the move just made (once), `alone` shows one when no notice came. */
export function useFollowMove(store: TuStore, alone: (offer: FollowOffer) => void) {
  const st = useRef({
    tasks: null as readonly TuTask[] | null, days: null as LinkDays | null, seen: new Set<string>(),
    pending: null as FoundMoves | null, shown: null as { offer: FollowOffer; at: number } | null,
    skip: new Set<string>(), timer: undefined as ReturnType<typeof setTimeout> | undefined,
  });
  const show = useRef(alone); show.current = alone;
  useEffect(() => {
    const s = st.current;
    const notePeek = () => { const id = store.peekUndo?.()?.firstOpId; if (id) s.seen.add(id); };
    const look = () => {
      const tasks = store.getTasks();
      if (tasks === s.tasks) { notePeek(); return; }
      const before = s.days, seenBefore = new Set(s.seen);
      s.tasks = tasks; s.days = linkDays(tasks);
      notePeek();
      if (!before) return;
      const found = movedLinks(before, id => store.getTask(id));
      const moves = found.moves.filter(m => !s.skip.has(m.id));
      if (!moves.length) return;
      s.pending = { moves, changed: found.changed, seenBefore, at: Date.now() };
      clearTimeout(s.timer);
      s.timer = setTimeout(() => {
        const p = s.pending; s.pending = null;
        const offer = p ? followOffer(store, p) : null;
        if (offer) { s.shown = { offer, at: Date.now() }; show.current(offer); }
      }, FOLLOW_ALONE_MS);
    };
    look();
    const off = store.subscribe(look);
    return () => { off(); clearTimeout(s.timer); };
  }, [store]);
  return {
    /** For a notice that just came: the question for the move it reports, or the one shown alone a moment ago. */
    take(): FollowOffer | null {
      const s = st.current, now = Date.now();
      const p = s.pending;
      if (p && now - p.at <= FOLLOW_WINDOW_MS) {
        const offer = followOffer(store, p);
        if (offer) { s.pending = null; clearTimeout(s.timer); return offer; }
      }
      const shown = s.shown; s.shown = null;
      return shown && now - shown.at <= FOLLOW_WINDOW_MS ? shown.offer : null;
    },
    /** 같이 옮기기 is about to move these: their own day changes ask nothing. */
    skip(ids: readonly string[]) {
      const s = st.current;
      s.shown = null; s.pending = null; clearTimeout(s.timer);
      for (const id of ids) s.skip.add(id);
      setTimeout(() => { for (const id of ids) s.skip.delete(id); }, FOLLOW_WINDOW_MS);
    },
  };
}
