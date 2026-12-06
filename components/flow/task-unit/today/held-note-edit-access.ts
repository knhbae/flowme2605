import {useCallback, useEffect, useRef, useState} from 'react';
import type {TuHeldCommand, TuStore} from '../../../../lib/flow/task-unit/model/store-port';

export async function withHeldNoteLock(
  locks: LockManager | undefined, cmdId: string, signal: AbortSignal,
  setBusy: (busy: boolean) => void, action: () => Promise<void>,
) {
  if (signal.aborted) return;
  // Without Web Locks the store already restricts IndexedDB to one writable tab.
  if (!locks) return action();
  const name = 'flowme-tu-held-note-' + cmdId;
  await locks.request(name, {ifAvailable: true}, async lock => {
    if (signal.aborted) return;
    if (lock) return action();
    setBusy(true);
    // Re-enable the buttons when the other tab finishes. Never replay a click on discard.
    try { await locks.request(name, {mode: 'shared', signal}, () => {}); }
    catch (error) { if (!signal.aborted) throw error; }
    finally { if (!signal.aborted) setBusy(false); }
  });
}

/** A tab with an open editor keeps the card until it queues the draft or closes the editor. */
export function useHeldNoteEditAccess(store: TuStore, command: TuHeldCommand) {
  const {cmdId} = command;
  const lifetime = useRef<AbortController | null>(null);
  const closeEditor = useRef<(() => void) | null>(null);
  const finish = useCallback(() => closeEditor.current?.(), []);
  const [busyElsewhere, setBusyElsewhere] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => { controller.abort(); finish(); };
  }, [cmdId, finish]);

  async function run(action: (card: TuHeldCommand) => Promise<void>) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    async function onCurrentCard() {
      const card = store.readHeldNoteForReview ? await store.readHeldNoteForReview(cmdId) : command;
      if (card && !signal?.aborted) await action(card);
    }
    if (closeEditor.current) return onCurrentCard();
    return withHeldNoteLock(globalThis.navigator?.locks, cmdId, signal, setBusyElsewhere, onCurrentCard);
  }

  function open(showEditor: () => void) {
    return run(async card => {
      if (card.previousEpoch || card.copyBeforeDiscard || closeEditor.current) return;
      try {
        await new Promise<void>(done => {
          closeEditor.current = done;
          showEditor();
        });
      } finally { closeEditor.current = null; }
    });
  }
  return {open, run, busyElsewhere, finish};
}
