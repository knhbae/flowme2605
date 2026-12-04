// 음력 표 지연 로드 (REPEAT-WIDE-PLAN-v2 §4, S3a; G-02). This file is the ONLY place that imports kor-lunar, and only with
// import(): the library stays out of the first load. It loads when the account has a live lunar repeat (store open, a pull),
// when the engine meets a lunar rule before the table is in, or when the repeat sheet's 음력 날짜 opens (S3b calls
// loadLunar). Once loaded it installs the converter in repeat/lunar.ts and tells subscribers (the store re-publishes its
// repeats so every lunar series shows its days). A failed load (offline before the chunk was fetched) is tried again later.
import type { TuRepeat } from '../model/types';
import { isLunarRule, lunarAvailable, setLunarConverter, setLunarLoadRequest, type LunarConverter } from './lunar';

/** The part of kor-lunar this adapter uses (kept local so no type reference to the package is needed elsewhere). */
export interface KorLunarModule {
  LunarCalendar: { isValid(year: number, month: number, day: number, isLeapMonth?: boolean): boolean };
  toSolar(year: number, month: number, day: number, isLeapMonth?: boolean): { year: number; month: number; day: number };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** kor-lunar → LunarConverter: null for a lunar day that does not exist or lies outside the table (never a guessed day). */
export function korLunarConverter(mod: KorLunarModule): LunarConverter {
  return (year, month, day, leap) => {
    if (!mod.LunarCalendar.isValid(year, month, day, leap)) return null;
    const s = mod.toSolar(year, month, day, leap);
    return `${pad(s.year, 4)}-${pad(s.month)}-${pad(s.day)}`;
  };
}

/** A live repeat of the account is lunar. */
export const hasLunarRepeat = (repeats: readonly Pick<TuRepeat, 'rule' | 'deleted_at'>[]): boolean =>
  repeats.some(r => !r.deleted_at && isLunarRule(r.rule));

const RETRY_AFTER_MS = 30_000;
let loading: Promise<void> | null = null;
let failedAt = -Infinity;
const listeners = new Set<() => void>();

/** Loads the table once and installs it; resolves when it is in. A failed load rejects and is tried again on the next call. */
export function loadLunar(): Promise<void> {
  if (lunarAvailable()) return Promise.resolve();
  return loading ??= import('kor-lunar').then(
    (m: unknown) => {
      const mod = ((m as { default?: KorLunarModule }).default ?? m) as KorLunarModule;
      setLunarConverter(korLunarConverter(mod));
      for (const fn of [...listeners]) { try { fn(); } catch { /* a subscriber's failure does not undo the load */ } }
    },
    e => { loading = null; failedAt = Date.now(); throw e; },
  );
}

/** Calls `fn` once the table has loaded (each later load too, e.g. after a reset in tests). Returns the unsubscribe. */
export function onLunarLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Starts loading in the background, never throws; after a failure it waits a little before the next try. */
export function requestLunar(): void {
  if (lunarAvailable() || loading || Date.now() - failedAt < RETRY_AFTER_MS) return;
  loadLunar().catch(() => {});
}

/** Store boot / pull: loads only when the account has at least one live lunar repeat. */
export function preloadLunar(repeats: readonly Pick<TuRepeat, 'rule' | 'deleted_at'>[]): void {
  if (!lunarAvailable() && hasLunarRepeat(repeats)) requestLunar();
}

// The engine (repeat/lunar.ts) asks through this hook when it meets a lunar rule before the table is in.
setLunarLoadRequest(requestLunar);
