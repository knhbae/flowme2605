// 폴더 고르기 v1 (12/1, 사용자 "시안 좋네"): one picker for every place a folder is chosen. Plan
// planning/20261117-talk/FOLDER-PICKER-v1.md (결정 1=A 칩 줄 + 찾기 창, 2=최근에 쓴 순서, 3=새 폴더는 찾기 창 안으로);
// mockup style-mockup/folder-picker-v1.html. Pure rules only (order, 최근, 기본값, 찾기 rows, Korean keys); the parts are
// components/flow/task-unit/line/FolderPicker.tsx. No DB change: sort_key, pinned, closed_on and the tasks' folder_id ·
// updated_at are read, nothing is stored.
import { newFolderId, newOpId } from '../model/ids';
import type { TuFolderPutOp } from '../model/ops';
import { compareOrder, keyBetween } from '../model/sort-key';
import type { TuFolder, TuTask } from '../model/types';
import { isImeComposing, type ImeEventLike } from './line-input';
import { suggestFolders } from './suggest';

export const FOLDER_NONE = '폴더 없음';
export const FOLDER_FIND = '찾기…';
export const FOLDER_FIND_PLACEHOLDER = '폴더 찾기 · 새 폴더 이름';
/** The 칩 줄 holds this many 최근 folders; the 찾기 창 shows more. */
export const CHIP_RECENT = 3;
export const FIND_RECENT = 5;
/** 시간표 쓰기 시트 (확정 11/30): the folder written last stays the default for 10 minutes. */
export const TIMETABLE_KEEP_MS = 10 * 60 * 1000;
/** A key right after a composition ended (Safari ends it before the keydown) is still the composition's own Esc. */
export const IME_END_GRACE_MS = 60;

export type PickerFolder = Pick<TuFolder, 'id' | 'title' | 'parent_id' | 'sort_key' | 'pinned' | 'closed_on' | 'deleted_at'> & { source?: unknown };
export type PickerTask = Pick<TuTask, 'folder_id' | 'updated_at' | 'deleted_at'>;

export function cleanFolderName(text: string): string { return text.normalize('NFC').trim().replace(/\s+/g, ' '); }
export function folderNameKey(text: string): string { return cleanFolderName(text).toLowerCase(); }

/** Folders a picker offers: not deleted; `noSource` leaves out imported Flow folders (고르기 막대 '폴더로'). */
export function pickableFolders<F extends PickerFolder>(folders: readonly F[], opts: { noSource?: boolean } = {}): F[] {
  return folders.filter(f => !f.deleted_at && !(opts.noSource && f.source));
}

export type OrderedFolder<F> = { folder: F; depth: number };
/**
 * 폴더 탭과 같은 순서 (11/30 결정): 📌 folders first, every other folder in the user's order (sort_key); a sub-folder comes
 * right under its folder, indented. Ended folders (closed_on) are apart, for the folded '끝낸 폴더 N' at the bottom.
 */
export function pickerOrder<F extends PickerFolder>(folders: readonly F[], opts: { noSource?: boolean } = {}): { open: OrderedFolder<F>[]; closed: F[] } {
  const live = pickableFolders(folders, opts);
  const open = live.filter(f => !f.closed_on), ids = new Set(open.map(f => f.id));
  const tops = open.filter(f => !f.parent_id || !ids.has(f.parent_id));
  const sortedTops = [...tops.filter(f => f.pinned).sort(compareOrder), ...tops.filter(f => !f.pinned).sort(compareOrder)];
  const out: OrderedFolder<F>[] = [], seen = new Set<string>();
  const walk = (f: F, depth: number) => {
    if (seen.has(f.id)) return;
    seen.add(f.id); out.push({ folder: f, depth });
    for (const child of open.filter(c => c.parent_id === f.id).sort(compareOrder)) walk(child, depth + 1);
  };
  for (const f of sortedTops) walk(f, 0);
  // A loop of parents (never made by the app) still shows every folder once.
  for (const f of open) if (!seen.has(f.id)) walk(f, 0);
  return { open: out, closed: live.filter(f => f.closed_on).sort(compareOrder) };
}

/** '사이드 프로젝트 › 개발' for a sub-folder, the name alone otherwise. */
export function folderPathName(folder: Pick<PickerFolder, 'title' | 'parent_id'>, folders: readonly Pick<PickerFolder, 'id' | 'title' | 'deleted_at'>[]): string {
  const parent = folder.parent_id ? folders.find(f => f.id === folder.parent_id && !f.deleted_at) : undefined;
  return parent ? parent.title + ' › ' + folder.title : folder.title;
}

/** When a task was last written or changed in each folder (this device's copy; nothing is stored). */
export function folderLastUsed(tasks: readonly PickerTask[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of tasks) if (t.folder_id && !t.deleted_at && (out.get(t.folder_id) ?? '') < t.updated_at) out.set(t.folder_id, t.updated_at);
  return out;
}

/** 최근 (결정 2): the folders a task was last written or changed in, newest first; ended and deleted folders never. */
export function recentFolders<F extends PickerFolder>(folders: readonly F[], lastUsed: ReadonlyMap<string, string>,
  opts: { limit: number; skip?: string | null; noSource?: boolean }): string[] {
  return pickableFolders(folders, opts).filter(f => !f.closed_on && lastUsed.has(f.id) && f.id !== opts.skip)
    .sort((a, b) => { const x = lastUsed.get(a.id)!, y = lastUsed.get(b.id)!; return x !== y ? (x < y ? 1 : -1) : compareOrder(a, b); })
    .slice(0, opts.limit).map(f => f.id);
}

/**
 * 칩 줄: [기본값 ✓] [최근 1–3] [폴더 없음] (then [찾기…], drawn by the part). The default first; 최근 without it; 폴더 없음
 * last unless it is the default itself. Made once when the row opens, so the chips never move while they are pressed.
 */
export function chipOrder(def: string | null, recent: readonly string[], limit = CHIP_RECENT): (string | null)[] {
  return [def, ...recent.filter(id => id !== def).slice(0, limit), ...(def !== null ? [null] : [])];
}
/** A folder picked through 찾기 that is not on the row goes right after the default (for this writing only). */
export function withPicked(order: readonly (string | null)[], picked: string | null): (string | null)[] {
  return order.includes(picked) ? [...order] : [order[0] ?? null, picked, ...order.slice(1)];
}

/** Where the folder is being chosen (plan §3). */
export type FolderPlace =
  | { kind: 'folder-end'; folder: string }
  | { kind: 'below-task'; aboveFolder: string | null }
  | { kind: 'date-head' } | { kind: 'empty-day' } | { kind: 'today-margin' }
  | { kind: 'timetable'; last: { folderId: string | null; at: number } | null; now: number }
  /** 자세히 · 옮기기 · 고르기 막대: the task's own folder is shown with ✓ (its value, not a default). */
  | { kind: 'current'; folder: string | null };
/** 기본값 (plan §3): a folder's own box → that folder; the line under a task → its folder; a date head, an empty day, today's
 * margin → 폴더 없음; the timetable → 폴더 없음 unless written within 10 minutes (then that folder). A gone folder → 폴더 없음. */
export function defaultFolder(place: FolderPlace, folders: readonly PickerFolder[]): string | null {
  const live = (id: string | null) => (id && folders.some(f => f.id === id && !f.deleted_at) ? id : null);
  switch (place.kind) {
    case 'folder-end': return live(place.folder);
    case 'below-task': return live(place.aboveFolder);
    case 'timetable': {
      const last = place.last;
      if (!last || last.folderId === null || place.now < last.at || place.now - last.at >= TIMETABLE_KEEP_MS) return null;
      return live(last.folderId);
    }
    case 'current': return live(place.folder);
    default: return null;
  }
}

export type FindRow =
  | { kind: 'none' }
  | { kind: 'folder'; id: string; depth: number; path: string | null; pinned: boolean; closed: boolean }
  | { kind: 'closed-toggle'; count: number; open: boolean }
  | { kind: 'new'; name: string }
  /** The typed name belongs to a folder this place cannot take (an imported Flow folder on the 고르기 막대): no new folder of
   * that name, and that folder is not offered either (Codex 12/1 FIX 1). */
  | { kind: 'taken'; name: string };
const JAMO_ONLY = /^[ㄱ-ㅎㅏ-ㅣ\s]+$/;
const MAX_FOUND = 12;
/**
 * 찾기 창's rows. Nothing typed: 폴더 없음 · the folders in 폴더 탭 order · '끝낸 폴더 N' (folded). Typed: the folders that match
 * (suggestFolders: 정확 > 앞부분 > 포함 > 초성, 최근 first; then sub-folders whose folder matches, shown as a path), and
 * `+ '이름' 새 폴더` unless that name exists or only jamo were typed (초성 찾기) — first when nothing matches (Enter makes it).
 */
export function findRows<F extends PickerFolder>(folders: readonly F[], lastUsed: ReadonlyMap<string, string>, query: string,
  opts: { showClosed?: boolean; allowNone?: boolean; allowCreate?: boolean; noSource?: boolean } = {}): FindRow[] {
  const { allowNone = true, allowCreate = true } = opts;
  const typed = cleanFolderName(query), live = pickableFolders(folders, opts);
  const row = (f: F, depth: number, path: boolean): FindRow => ({ kind: 'folder', id: f.id, depth, pinned: !!f.pinned, closed: !!f.closed_on,
    path: path && f.parent_id ? folderPathName(f, folders) : null });
  if (!typed) {
    const { open, closed } = pickerOrder(folders, opts);
    const rows: FindRow[] = allowNone ? [{ kind: 'none' }] : [];
    for (const o of open) rows.push(row(o.folder, o.depth, false));
    if (closed.length) {
      rows.push({ kind: 'closed-toggle', count: closed.length, open: !!opts.showClosed });
      if (opts.showClosed) for (const f of closed) rows.push(row(f, 0, false));
    }
    return rows;
  }
  const refs = live.map(f => ({ id: f.id, name: f.title, lastUsedAt: lastUsed.get(f.id) ?? null }));
  const found = suggestFolders(typed, refs, { limit: 8 }).map(r => r.id);
  const key = folderNameKey(typed);
  const { open, closed } = pickerOrder(folders, opts);
  for (const f of [...open.map(o => o.folder), ...closed]) {
    if (found.length >= MAX_FOUND) break;
    if (found.includes(f.id) || !f.parent_id) continue;
    const parent = live.find(p => p.id === f.parent_id);
    if (parent && folderNameKey(parent.title).includes(key)) found.push(f.id);
  }
  const rows: FindRow[] = found.map(id => row(live.find(f => f.id === id)!, 0, true));
  const target = newFolderTarget(folders, typed, opts);
  if (target.kind === 'taken') rows.push({ kind: 'taken', name: typed });
  else if (allowCreate && target.kind === 'new' && !JAMO_ONLY.test(typed)) {
    const add: FindRow = { kind: 'new', name: typed };
    if (rows.length) rows.push(add); else rows.unshift(add);
  }
  return rows;
}
/**
 * What a typed name means for 새 폴더 here: an existing folder this place may take (pick it), one it may not (`taken`:
 * nothing is made or moved — a same name would be refused anyway), or a free name (`new`). Every live folder counts for
 * the name; only the pickable ones are targets.
 */
export function newFolderTarget<F extends PickerFolder>(folders: readonly F[], name: string, opts: { noSource?: boolean } = {}):
  { kind: 'existing'; id: string } | { kind: 'taken' } | { kind: 'new' } | { kind: 'empty' } {
  const key = folderNameKey(name);
  if (!key) return { kind: 'empty' };
  const same = folders.filter(f => !f.deleted_at && folderNameKey(f.title) === key);
  if (!same.length) return { kind: 'new' };
  const ok = pickableFolders(same, opts)[0];
  return ok ? { kind: 'existing', id: ok.id } : { kind: 'taken' };
}
/** The row picked first: the current folder's row when nothing is typed, the top row otherwise. */
export function firstRow(rows: readonly FindRow[], current: string | null | undefined, typed: boolean): number {
  if (!typed && current !== undefined) {
    const at = rows.findIndex(r => (current === null ? r.kind === 'none' : r.kind === 'folder' && r.id === current));
    if (at >= 0) return at;
  }
  return 0;
}
/** ↑↓ in the 찾기 창 (the ends stay). */
export function moveRow(at: number, key: string, count: number): number | null {
  if (key !== 'ArrowDown' && key !== 'ArrowUp' || count <= 0) return null;
  return Math.max(0, Math.min(count - 1, at + (key === 'ArrowDown' ? 1 : -1)));
}

/**
 * 한글 조합 중에는 Enter와 Esc를 받지 않습니다 (plan §5): the event's own isComposing / keyCode 229 / 'Process', the field's
 * tracked composition, and an Esc that comes right after the composition ended (Safari ends it before the keydown; the
 * 11/27 키보드 점검 P1 where the date head's new-folder field closed on a composing Esc).
 */
export function imeHoldsKey(event: ImeEventLike & { key?: string }, composing: boolean, endedAt: number, now: number): boolean {
  if (isImeComposing(event, composing)) return true;
  return event.key === 'Escape' && now - endedAt >= 0 && now - endedAt < IME_END_GRACE_MS;
}

/** The existing 폴더 만들기 연산: one folder.put after the last folder (the same as the write line's and the date head's). */
export function newFolderPut(folders: readonly Pick<PickerFolder, 'sort_key'>[], title: string, deviceId: string,
  ids: { id?: string; opId?: string; at?: number } = {}): TuFolderPutOp {
  const last = folders.reduce<string | null>((k, f) => (k === null || k < f.sort_key ? f.sort_key : k), null);
  return { kind: 'folder.put', id: ids.id ?? newFolderId(), opId: ids.opId ?? newOpId(), at: ids.at ?? Date.now(),
    row: { title: cleanFolderName(title), sort_key: keyBetween(last, null, deviceId.slice(-2)) ?? (last || 'U') } };
}
/** "새 폴더 '독서 모임'을 만들었어요" (받침에 맞춘 조사). */
export function createdText(name: string): string {
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  const josa = code < 0 || code > 11171 ? '을(를)' : code % 28 === 0 ? '를' : '을';
  return '새 폴더 ‘' + name + '’' + josa + ' 만들었어요';
}
