// Debounced autosave controller for unified detail text fields (normal & repeat).
// - Never saves mid-composition (between compositionstart and compositionend, or while isComposing is true).
// - Schedules a debounced save (600 ms) on non-composing input and on compositionend.
// - Supports immediate flush on blur, pagehide, or visibilitychange (hidden) when not composing.
// - Supports cancel on Escape to drop pending unsaved debounce without committing.

export const DETAIL_AUTOSAVE_MS = 600;

export type DetailAutosaveFlushReason = 'debounce' | 'blur' | 'hide';

export type DetailAutosaveFlushMeta = {
  reason: DetailAutosaveFlushReason;
};

export type DetailAutosaveOptions<T> = {
  delayMs?: number;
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
  const setTimerFn = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimerFn = options.clearTimer ?? (id => clearTimeout(id));

  let composing = false;
  let dirty = false;
  let pendingBlur = false;
  let hasValue = false;
  let latest: T | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    if (timer !== null) {
      clearTimerFn(timer);
      timer = null;
    }
  };

  const schedule = () => {
    stop();
    timer = setTimerFn(() => {
      timer = null;
      if (composing || !dirty || !hasValue) return;
      dirty = false;
      options.save(latest as T, { reason: 'debounce' });
    }, delayMs);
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
      schedule();
    },
    onInput(value: T, eventComposing = false) {
      latest = value;
      hasValue = true;
      dirty = true;
      stop();
      if (composing || eventComposing) return;
      schedule();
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
      if (!composing && dirty && hasValue) schedule();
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

/** Subscribes a flush callback to browser pagehide and visibilitychange (when hidden). */
export function subscribePageHideFlush(onHide: () => void): () => void {
  const onPageHide = () => onHide();
  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') onHide();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', onPageHide);
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  return () => {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', onPageHide);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}
