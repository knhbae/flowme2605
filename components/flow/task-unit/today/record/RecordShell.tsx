'use client';
// The shell shared by the record sheets (RecordSlots) and the record window (RecordWindow, 다음 묶음 C · D · F): the overlay
// placed in <body> with the today-v4 colours, the store tick, and the staging of a note while its save is on the way (a
// failed or interrupted save is recovered by detail-autosave). Moved out of RecordSlots unchanged.
import { useEffect, useReducer, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isImeComposing } from '../../../../../lib/flow/task-unit/compute/line-input';
import type { TuOp } from '../../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import { clearStagedDetailOp, releaseInFlightDetailOp, stageDetailOp } from '../detail-autosave';
import { useSheetClose } from '../SheetShell';
import s from './record.module.css';
import v4 from '../TuTodayV4.module.css';

/** Re-reads on any store change (a day record can change without the task row changing). */
export function useStoreTick(store: TuStore) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => store.subscribe(tick), [store]);
}

export function flushStoreNow(store: TuStore) {
  const active = store as TuStore & { flush?: () => Promise<void> };
  if (typeof active.flush === 'function') void active.flush().catch(() => {});
}

// A failed save belongs to the open sheet until a retry commits or the sheet closes.
export function useSheetJournal(store: TuStore, open = true) {
  const ids = useRef(new Set<string>()).current;
  useEffect(() => () => {
    for (const id of ids) releaseInFlightDetailOp(store, id);
    ids.clear();
  }, [store, open, ids]);
  return ids;
}

export function stageSheetNote(store: TuStore, op: TuOp, journal: Set<string>) {
  stageDetailOp(store, op);
  journal.add(op.opId);
  return [...journal];
}

export function clearSheetNotes(store: TuStore, journal: Set<string>, committed: readonly string[]) {
  for (const id of committed) {
    clearStagedDetailOp(store, id);
    journal.delete(id);
  }
}

export function commitHiddenNote(store: TuStore, op: TuOp, journal: Set<string>) {
  if (store.readOnly) return;
  const staged = stageSheetNote(store, op, journal);
  if (store.durable === false) return;
  const pending = store.commitOps([op]);
  flushStoreNow(store);
  void pending.then(() => {
    clearSheetNotes(store, journal, staged);
    flushStoreNow(store);
  }, () => {});
}

/**
 * The sheet over the screen (bottom sheet on a phone, centered on wide screens). It is placed in <body> inside the
 * today-v4 root class, so it takes the screen's colours and dark mode (Codex int-g P2: it was white in dark mode).
 */
export function Overlay({ close, children }: { close: () => void; children: ReactNode }) {
  const composingRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (isImeComposing(e, composingRef.current)) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);
  // Parts rules v1.3 (2-1): swipe down on the head closes it too (Esc is handled above, with the IME guard). The shell also
  // holds the sheet (부품 규칙 시트, sheet-focus): keyboard audit P2 (11/27) focus as it opens (a phone the panel, not the
  // number field, so no keyboard covers − + and 저장 until the field is pressed; a PC the field), Tab stays inside, closing
  // gives focus back to what opened it (the 기록 바꾸기 button, the ring, the line), and it sits on the keyboard.
  useSheetClose(close, panelRef, { escape: false });
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={v4.root}><div className={s.scrim} data-record-scrim="" onClick={close}>
    <div className={s.panel} ref={panelRef} tabIndex={-1} data-v4-sheet-panel=""
      onCompositionStart={() => { composingRef.current = true; }}
      onCompositionEnd={() => { composingRef.current = false; }}
      onClick={e => e.stopPropagation()}>{children}</div></div></div>, document.body);
}
