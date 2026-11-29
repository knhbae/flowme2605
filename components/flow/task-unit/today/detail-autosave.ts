// Debounced autosave controller for unified detail text fields (normal & repeat).
// - Never saves mid-composition (between compositionstart and compositionend, or while isComposing is true).
// - Schedules a 0 ms save (microtask by default) on compositionend and a 600 ms debounce on plain typing.
// - Registers pending fields for synchronous flush on pagehide, visibilitychange (hidden), and beforeunload.
// - Stages pending detail ops (extras, repeat.split) synchronously in localStorage so an immediate reload
//   recovers and flushes them on next mount even if the async IDB transaction is aborted by page unload.
// - Supports cancel on Escape to drop pending unsaved debounce without committing.
import { pendingDetailOpsKey } from '../../../../lib/flow/task-unit/store/detail-draft-key';
export { pendingDetailOpsKey };
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { gateRecordOpForSend, legacyRecordNote, PROGRESS_NOTES_WRITE } from '../../../../lib/flow/task-unit/model/record-extra';
import { gateRepeatOpForSend, REPEAT_EXTRAS_WRITE } from '../../../../lib/flow/task-unit/model/task-extra';
import { watchPromoteSplit, type WatchedPromote } from '../../../../lib/flow/task-unit/repeat/edit-model';
import { markPreviewRepeatSplit } from '../../../../lib/flow/task-unit/store/memory-store';

export const DETAIL_AUTOSAVE_MS = 600;

export type DetailAutosaveFlushReason = 'debounce' | 'composition' | 'blur' | 'hide';

export type DetailAutosaveFlushMeta = {
  reason: DetailAutosaveFlushReason;
};

export type DetailAutosaveOptions<T> = {
  delayMs?: number;
  compositionEndDelayMs?: number;
  save: (value: T, meta: DetailAutosaveFlushMeta) => void;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
};

export type DetailAutosave<T> = {
  onCompositionStart: () => void;
  onCompositionEnd: (value: T) => void;
  onInput: (value: T, eventComposing?: boolean) => void;
  onBlur: (value?: T) => boolean;
  flush: (reason?: DetailAutosaveFlushReason) => boolean;
  rescheduleIfDirty: () => void;
  cancel: () => void;
  isComposing: () => boolean;
  isDirty: () => boolean;
};

export function createDetailAutosave<T>(options: DetailAutosaveOptions<T>): DetailAutosave<T> {
  const delayMs = options.delayMs ?? DETAIL_AUTOSAVE_MS;
  const compositionEndDelayMs = options.compositionEndDelayMs ?? 0;
  const hasCustomTimer = Boolean(options.setTimer);
  const setTimerFn = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimerFn = options.clearTimer ?? (id => clearTimeout(id));

  let composing = false;
  let dirty = false;
  let pendingBlur = false;
  let pendingComposition = false;
  let hasValue = false;
  let latest: T | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let microtaskToken = 0;

  const stop = () => {
    microtaskToken++;
    pendingComposition = false;
    if (timer !== null) {
      clearTimerFn(timer);
      timer = null;
    }
  };

  const scheduleDebounce = () => {
    stop();
    timer = setTimerFn(() => {
      timer = null;
      if (composing || !dirty || !hasValue) return;
      dirty = false;
      options.save(latest as T, { reason: 'debounce' });
    }, delayMs);
  };

  const scheduleCompositionEnd = () => {
    stop();
    pendingComposition = true;
    if (hasCustomTimer || compositionEndDelayMs > 0) {
      timer = setTimerFn(() => {
        timer = null;
        pendingComposition = false;
        if (composing || !dirty || !hasValue) return;
        dirty = false;
        options.save(latest as T, { reason: 'composition' });
      }, compositionEndDelayMs);
      return;
    }
    const token = ++microtaskToken;
    queueMicrotask(() => {
      if (token !== microtaskToken) return;
      pendingComposition = false;
      if (composing || !dirty || !hasValue) return;
      dirty = false;
      options.save(latest as T, { reason: 'composition' });
    });
  };

  return {
    onCompositionStart() {
      composing = true;
      stop();
    },
    onCompositionEnd(value: T) {
      composing = false;
      latest = value;
      hasValue = true;
      dirty = true;
      stop();
      if (pendingBlur) {
        pendingBlur = false;
        dirty = false;
        options.save(value, { reason: 'blur' });
        return;
      }
      scheduleCompositionEnd();
    },
    onInput(value: T, eventComposing = false) {
      if (pendingComposition && !composing && !eventComposing && value !== undefined && Object.is(value, latest)) {
        return;
      }
      latest = value;
      hasValue = true;
      dirty = true;
      stop();
      if (composing || eventComposing) return;
      scheduleDebounce();
    },
    onBlur(value?: T) {
      if (arguments.length > 0) {
        latest = value as T;
        hasValue = true;
      }
      stop();
      if (composing) {
        pendingBlur = true;
        return false;
      }
      if (!dirty || !hasValue) return false;
      dirty = false;
      options.save(latest as T, { reason: 'blur' });
      return true;
    },
    flush(reason: DetailAutosaveFlushReason = 'hide') {
      stop();
      if (composing || !dirty || !hasValue) return false;
      dirty = false;
      options.save(latest as T, { reason });
      return true;
    },
    rescheduleIfDirty() {
      if (!composing && dirty && hasValue) scheduleDebounce();
    },
    cancel() {
      stop();
      composing = false;
      dirty = false;
      pendingBlur = false;
      hasValue = false;
      latest = undefined;
    },
    isComposing() {
      return composing;
    },
    isDirty() {
      return dirty;
    },
  };
}

const flushRegistry = new Set<() => void>();

/** Synchronously flushes every currently registered unified-detail text field. */
export function flushRegisteredDetailFields(): void {
  for (const fn of [...flushRegistry]) {
    try {
      fn();
    } catch {
      // Never let one field's error block other pending fields from flushing.
    }
  }
}

/** Subscribes a flush callback to pagehide, beforeunload, and visibilitychange (when hidden), and registers it in the shared flush registry. */
export function subscribePageHideFlush(onHide: () => void): () => void {
  flushRegistry.add(onHide);
  const onPageHide = () => onHide();
  const onBeforeUnload = () => onHide();
  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') onHide();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  return () => {
    flushRegistry.delete(onHide);
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}

export type DetailStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type StagedDetailOp = {
  op: TuOp;
  watch?: WatchedPromote;
  /** Page that is still committing it; other open pages leave it alone until that page releases it or goes away. */
  inflightBy?: string;
};

// Each page holds a Web Lock named after itself for its whole life, so another tab can tell
// "that page is still open and committing" from "that page was reloaded or killed".
const PAGE_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
const PAGE_LOCK_PREFIX = 'flowme-detail-page:';
let pageLockHeld = false;
function holdPageLock(): void {
  if (pageLockHeld) return;
  pageLockHeld = true;
  try {
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    void locks?.request(PAGE_LOCK_PREFIX + PAGE_ID, () => new Promise<void>(() => {})).catch(() => {});
  } catch {
    // No Web Locks: other tabs will treat this page as gone and may recover its drafts.
  }
}
async function defaultPageAlive(pageId: string): Promise<boolean> {
  try {
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    if (!locks?.query) return false;
    const state = await locks.query();
    return (state.held ?? []).some(lock => lock.name === PAGE_LOCK_PREFIX + pageId);
  } catch {
    return false;
  }
}
let pageAlive: (pageId: string) => Promise<boolean> = defaultPageAlive;
/** Test hook: decide whether another page is still open. */
export function setStagedPageAliveCheck(check?: (pageId: string) => Promise<boolean>): void {
  pageAlive = check ?? defaultPageAlive;
}
export const STAGED_PAGE_ID = PAGE_ID;

const inFlightByStore = new WeakMap<TuStore, Set<string>>();
const drainingByStore = new WeakMap<TuStore, Promise<number>>();

function resolveStorage(storage?: DetailStorage): DetailStorage | undefined {
  if (storage) return storage;
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function readStagedDetailOps(deviceId: string, storage?: DetailStorage, owner?: string): StagedDetailOp[] {
  const s = resolveStorage(storage);
  if (!s || !deviceId) return [];
  try {
    const entries = new Map<string,StagedDetailOp>();
    for (const key of new Set([pendingDetailOpsKey(deviceId),pendingDetailOpsKey(deviceId,owner)])) {
      const raw=s.getItem(key);
      if (!raw) continue;
      const parsed:unknown=JSON.parse(raw);
      if (Array.isArray(parsed)) for (const item of parsed)
        if (typeof item?.op?.opId === 'string') entries.set(item.op.opId,item);
    }
    return [...entries.values()];
  } catch {
    return [];
  }
}

function writeStagedDetailOps(deviceId: string, list: StagedDetailOp[], storage?: DetailStorage, owner?: string): void {
  const s = resolveStorage(storage);
  if (!s || !deviceId) return;
  try {
    const key = pendingDetailOpsKey(deviceId,owner);
    if (!list.length) s.removeItem(key);
    else s.setItem(key, JSON.stringify(list));
    if (owner) s.removeItem(pendingDetailOpsKey(deviceId));
  } catch {
    // Best-effort durable staging when localStorage is unavailable or full.
  }
}

/** Synchronously writes a pending detail op to localStorage before async IDB commitOps finishes. */
export function stageDetailOp(
  store: TuStore,
  op: TuOp,
  watch?: WatchedPromote,
  storage?: DetailStorage,
): void {
  if (!store.deviceId) return;
  let inFlight = inFlightByStore.get(store);
  if (!inFlight) {
    inFlight = new Set<string>();
    inFlightByStore.set(store, inFlight);
  }
  inFlight.add(op.opId);
  const list = readStagedDetailOps(store.deviceId, storage, store.owner).filter(item => item.op.opId !== op.opId);
  holdPageLock();
  list.push(watch ? { op, watch, inflightBy: PAGE_ID } : { op, inflightBy: PAGE_ID });
  writeStagedDetailOps(store.deviceId, list, storage, store.owner);
}

/** Clears a staged detail op once its IDB commitOps transaction has durably completed. */
export function clearStagedDetailOp(store: TuStore, opId: string, storage?: DetailStorage): void {
  inFlightByStore.get(store)?.delete(opId);
  if (!store.deviceId) return;
  const prev = readStagedDetailOps(store.deviceId, storage, store.owner);
  if (!prev.length) return;
  const next = prev.filter(item => item.op.opId !== opId);
  if (next.length !== prev.length) writeStagedDetailOps(store.deviceId, next, storage, store.owner);
}

/** This tab stops owning the staged op (its commit failed or the page is leaving); any tab may now recover it. */
export function releaseInFlightDetailOp(store: TuStore, opId: string, storage?: DetailStorage): void {
  inFlightByStore.get(store)?.delete(opId);
  if (!store.deviceId) return;
  const prev = readStagedDetailOps(store.deviceId, storage, store.owner);
  if (!prev.some(item => item.op.opId === opId && item.inflightBy !== undefined)) return;
  const next = prev.map(item => {
    if (item.op.opId !== opId) return item;
    const { inflightBy: _released, ...rest } = item;
    return rest;
  });
  writeStagedDetailOps(store.deviceId, next, storage, store.owner);
}

function isStagedOpAlreadyApplied(store: TuStore, op: TuOp): boolean {
  // A staged op whose id is durably queued must not be committed again: a batch with the same opId twice is rejected as invalid.
  if (store.localOpState?.(op.opId) === 'queued') return true;
  if (typeof store.getHeld === 'function') {
    for (const h of store.getHeld()) {
      if (!h.previousEpoch && h.ops.some(o => o.opId === op.opId)) return true;
    }
  }
  if (op.kind === 'repeat.split') {
    return store.getRepeats().some(r => r.id === op.newId);
  }
  if (op.kind === 'task.set') {
    const row = store.getTask(op.id);
    if (!row) return false;
    if (op.group === 'title' && 'title' in op.value) return row.title === op.value.title;
    if (op.group === 'extra' && 'own_values' in op.value) {
      return JSON.stringify(row.own_values ?? null) === JSON.stringify(op.value.own_values ?? null);
    }
  }
  // Notes are not judged by the screen version: after a failed local commit the screen can still show the unsaved note.
  // Replaying a note whose op id the server already applied is safe (the server dedupes by op id).
  return false;
}

/** Replays any synchronously staged detail ops left in localStorage after an immediate reload. */
export function drainStagedDetailOps(
  store: TuStore,
  storage?: DetailStorage,
  writeExtras = REPEAT_EXTRAS_WRITE,
  writeNotes = PROGRESS_NOTES_WRITE,
): Promise<number> {
  if (store.readOnly || !store.deviceId) return Promise.resolve(0);
  const running = drainingByStore.get(store);
  if (running) return running;
  const run = (async () => {
    const staged = readStagedDetailOps(store.deviceId, storage, store.owner);
    if (!staged.length) return 0;
    const inFlight = inFlightByStore.get(store);
    let replayed = 0;
    for (const entry of staged) {
      if (store.readOnly) break;
      const { op, watch } = entry;
      if (inFlight?.has(op.opId)) continue;
      // Its local commit is still running: keep the staged copy (that commit may fail) and do not write it twice.
      if (store.localOpState?.(op.opId) === 'pending') continue;
      // Another open tab is still committing it (localStorage is shared, pending state is not).
      if (entry.inflightBy && entry.inflightBy !== PAGE_ID && store.localOpState?.(op.opId) !== 'queued' &&
          await pageAlive(entry.inflightBy)) continue;
      if ((!writeNotes || store.durable === false) && op.kind.startsWith('note.')) continue;
      const afterExtras = gateRepeatOpForSend(op, writeExtras);
      const gatedOp = afterExtras
        ? gateRecordOpForSend(afterExtras, writeNotes)
        : null;
      if (!gatedOp) {
        if (legacyRecordNote(op) !== undefined) {
          try { await store.keepLegacyNote(op); } catch { continue; }
        }
        clearStagedDetailOp(store, op.opId, storage);
        continue;
      }
      if (isStagedOpAlreadyApplied(store, gatedOp)) {
        clearStagedDetailOp(store, op.opId, storage);
        continue;
      }
      if (gatedOp.kind === 'repeat.split') {
        markPreviewRepeatSplit(gatedOp.opId);
        if (watch) watchPromoteSplit(watch);
      }
      try {
        await store.commitOps([gatedOp]);
        clearStagedDetailOp(store, op.opId, storage);
        replayed++;
      } catch {
        // Keep staged for retry if commit failed transiently.
      }
    }
    if (replayed > 0) {
      const active = store as TuStore & { flush?: () => Promise<void> };
      if (typeof active.flush === 'function') void active.flush().catch(() => {});
    }
    return replayed;
  })().finally(() => {
    if (drainingByStore.get(store) === run) drainingByStore.delete(store);
  });
  drainingByStore.set(store, run);
  return run;
}
