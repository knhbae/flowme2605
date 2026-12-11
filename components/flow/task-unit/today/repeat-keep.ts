// next22 FIX 1d (Codex QA 3rd, 12/11): what 반복 자세히 shows is kept on this device at once — written synchronously on each
// change and on pagehide, before any save runs — so a reload, a slow phone or a save still on its way never loses the last
// values. It is let go once a command carrying it is on this device (outbox or held); reopening the repeat shows it and
// saves it again.
import type { TuRepeatDraft } from '../../../../lib/flow/task-unit/model/stage3';

export type RepeatKeep = { ids: string[]; row: TuRepeatDraft; at: number; /** The command built from it, once staged. */ opId?: string };
type KeepStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_KEEPS = 20;
const keyOf = (owner: string, deviceId: string) => `flowme-tu-repeat-keep:v1:${owner}:${deviceId}`;

function defaultStorage(): KeepStorage | undefined {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : undefined;
  } catch {
    return undefined;
  }
}
function isKeep(value: unknown): value is RepeatKeep {
  if (!value || typeof value !== 'object') return false;
  const k = value as Partial<RepeatKeep>;
  return Array.isArray(k.ids) && k.ids.every(id => typeof id === 'string') && typeof k.at === 'number'
    && !!k.row && typeof k.row === 'object' && typeof (k.row as TuRepeatDraft).title === 'string';
}

export function readRepeatKeeps(owner: string, deviceId: string, storage = defaultStorage(), now = Date.now()): RepeatKeep[] {
  if (!storage || !deviceId) return [];
  try {
    const raw = storage.getItem(keyOf(owner, deviceId));
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(isKeep).filter(k => now - k.at < MAX_AGE_MS) : [];
  } catch {
    return [];
  }
}
function writeAll(owner: string, deviceId: string, list: RepeatKeep[], storage: KeepStorage) {
  const key = keyOf(owner, deviceId);
  if (!list.length) storage.removeItem(key);
  else storage.setItem(key, JSON.stringify(list.slice(-MAX_KEEPS)));
}

/** Keeps the screen's values for this repeat (ids: the series it shows and the ones it was cut from). */
export function writeRepeatKeep(owner: string, deviceId: string, keep: RepeatKeep, storage = defaultStorage()): boolean {
  if (!storage || !deviceId) return false;
  try {
    const ids = new Set(keep.ids);
    const list = readRepeatKeeps(owner, deviceId, storage).filter(k => !k.ids.some(id => ids.has(id)));
    writeAll(owner, deviceId, [...list, keep], storage);
    return true;
  } catch {
    return false;
  }
}

/** The kept values for a repeat whose series or ancestors are among ids (the newest). */
export function findRepeatKeep(owner: string, deviceId: string, ids: readonly string[], storage = defaultStorage()): RepeatKeep | undefined {
  const want = new Set(ids);
  return readRepeatKeeps(owner, deviceId, storage).filter(k => k.ids.some(id => want.has(id))).sort((a, b) => b.at - a.at)[0];
}

/** Notes the command built from the kept values (kept at or before upTo): once it is queued or staged they need no new save. */
export function markRepeatKeep(owner: string, deviceId: string, ids: readonly string[], upTo: number, opId: string, storage = defaultStorage()): void {
  if (!storage || !deviceId) return;
  try {
    const want = new Set(ids);
    const list = readRepeatKeeps(owner, deviceId, storage);
    let changed = false;
    const next = list.map(k => (k.ids.some(id => want.has(id)) && k.at <= upTo ? (changed = true, { ...k, opId }) : k));
    if (changed) writeAll(owner, deviceId, next, storage);
  } catch { /* the restore compares values instead */ }
}

/** Lets the kept values go once a command carrying them (kept at or before upTo) is on this device. */
export function clearRepeatKeep(owner: string, deviceId: string, ids: readonly string[], upTo: number, storage = defaultStorage()): void {
  if (!storage || !deviceId) return;
  try {
    const want = new Set(ids);
    const list = readRepeatKeeps(owner, deviceId, storage);
    const next = list.filter(k => !(k.ids.some(id => want.has(id)) && k.at <= upTo));
    if (next.length !== list.length) writeAll(owner, deviceId, next, storage);
  } catch { /* the next save lets it go */ }
}
