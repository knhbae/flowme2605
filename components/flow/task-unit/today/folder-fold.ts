// today v5 (묶음 4, 답 6): today's folders never fold by themselves; a folder the person folds stays folded on this device.
export const FOLDED_FOLDERS_KEY = 'flowme.v4.foldedFolders';

type Store = Pick<Storage, 'getItem' | 'setItem'> | undefined;
const local = (): Store => typeof localStorage !== 'undefined' ? localStorage : undefined;

export function readFoldedFolders(storage: Store = local()): ReadonlySet<string> {
  try {
    const raw = storage?.getItem(FOLDED_FOLDERS_KEY);
    const list = raw ? JSON.parse(raw) as unknown : [];
    return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);
  } catch { return new Set(); }
}

/** Folds or unfolds one folder and returns the new set (stored; storage off keeps it for this visit). */
export function toggleFoldedFolder(current: ReadonlySet<string>, id: string, storage: Store = local()): ReadonlySet<string> {
  const next = new Set(current);
  if (!next.delete(id)) next.add(id);
  try { storage?.setItem(FOLDED_FOLDERS_KEY, JSON.stringify([...next])); } catch { /* storage off */ }
  return next;
}
