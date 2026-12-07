// 묶음 안 행 아래에서 쓴 줄 (12/7, Codex QA ④) and 폴더 고침 r2 P2-1·P2-2 (12/8): a new task carries no own_values, so the
// 묶음 of the row it was written under follows as its own 'extra' change. Each task asked for is written once its row is
// saved — the first line and every line an Enter or a paste made (P2-1) — and a failed local write is not dropped (P2-2):
// it is tried again after 2 and 5 seconds, then '묶음에 넣지 못했어요 · 다시 시도'. The wish stays on the device
// (localStorage) until it is written, so the folder page writes it after a reload too. A change the server refuses later
// is not repeated (the wish is gone once the local write succeeded), and a task moved out of the 묶음 by hand stays out.
// Tabs share that list (12/8 Codex QA P1-2: a second tab replaced it with its own): each change reads it again and changes
// only its own ids (read, merge by id, write), and a tab takes in what another tab added (the storage event).
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { snack } from '../today/preview-context';
import { folderSectionOps, readTaskSection } from '../v14-view';

/** The waits before the second and third try; a third failure is told. */
export const SECTION_WAITS = [2000, 5000] as const;
const KEY = 'flowme.tu.folder-section.v1';
// A line opened but never written leaves a wish no row answers: it goes after a day (and past 200 wishes).
const KEEP = 86_400_000, MOST = 200;

type Wish = { section: string; at: number; tries: number; next: number; busy: boolean };
type Saved = Record<string, { section: string; at: number }>;
const wishes = new Map<string, Wish>();
let loaded = false, heard = false;
let watched: { store: TuStore; off: () => void } | null = null;
/** The store the last wish or try was for: another tab's wishes are tried there. */
let last: TuStore | null = null;
let offStorage: (() => void) | null = null;
const timers = new Set<ReturnType<typeof setTimeout>>();

function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
/** Every tab's wishes as stored now. */
function stored(): Saved {
  const out: Saved = {};
  try {
    const saved = JSON.parse(storage()?.getItem(KEY) ?? '{}') as Record<string, { section?: unknown; at?: unknown }>;
    for (const [id, w] of Object.entries(saved ?? {})) if (typeof w?.section === 'string' && typeof w.at === 'number') out[id] = { section: w.section, at: w.at };
  } catch { /* a broken or blocked storage keeps only this session's wishes */ }
  return out;
}
/** The stored wishes this tab does not hold yet (from before a reload, or another tab's); true when one came. */
function absorb(): boolean {
  let added = false;
  for (const [id, w] of Object.entries(stored())) if (!wishes.has(id)) { wishes.set(id, { ...w, tries: 0, next: 0, busy: false }); added = true; }
  return added;
}
function load() {
  if (loaded) return;
  loaded = true;
  absorb();
  // Another tab's change to the list: its new wishes join this tab's and are tried here too (a row written twice with the
  // same 묶음 is no change the second time).
  const win = typeof window === 'undefined' ? undefined : window;
  if (typeof win?.addEventListener !== 'function') return;
  const heardOther = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return;
    if (absorb() && last) void settleSections(last);
  };
  win.addEventListener('storage', heardOther);
  offStorage = () => win.removeEventListener('storage', heardOther);
}
/** Read, merge by id, write: this tab's `put` ids get its wishes, its `drop` ids go; every other tab's stay. */
function save(put: Iterable<string>, drop: Iterable<string> = []) {
  const s = storage();
  if (!s) return;
  try {
    const all = stored();
    for (const id of drop) delete all[id];
    for (const id of put) { const w = wishes.get(id); if (w) all[id] = { section: w.section, at: w.at }; }
    const ids = Object.keys(all).sort((a, b) => all[a].at - all[b].at);
    for (const id of ids.slice(0, Math.max(0, ids.length - MOST))) delete all[id];
    if (!Object.keys(all).length) s.removeItem(KEY);
    else s.setItem(KEY, JSON.stringify(all));
  } catch { /* the wish still lives in memory for this session */ }
}
function later(store: TuStore, wait: number) {
  const timer = setTimeout(() => { timers.delete(timer); void settleSections(store); }, wait);
  (timer as { unref?: () => void }).unref?.();
  timers.add(timer);
}
function watch(store: TuStore) {
  if (!wishes.size) { watched?.off(); watched = null; return; }
  if (watched?.store === store) return;
  watched?.off();
  // A row saved later (the store's local transaction, or a retry of its title) answers its wish; one look per turn.
  const off = store.subscribe(() => { if (heard) return; heard = true; later(store, 0); });
  watched = { store, off };
}

/** Asks for `section` on the tasks `ids` (saved now or later). */
export function wantSection(store: TuStore, ids: readonly string[], section: string): void {
  if (store.readOnly || !ids.length) return;
  last = store;
  load();
  const at = Date.now(), added: string[] = [], over: string[] = [];
  for (const id of ids) if (!wishes.has(id)) { wishes.set(id, { section, at, tries: 0, next: 0, busy: false }); added.push(id); }
  while (wishes.size > MOST) { const oldest = wishes.keys().next().value!; wishes.delete(oldest); over.push(oldest); }
  save(added, over);
  void settleSections(store);
}

/** Writes the wishes whose rows are saved; resolves when this try is done. */
export async function settleSections(store: TuStore, now = Date.now()): Promise<void> {
  heard = false;
  if (store.readOnly) return;
  last = store;
  load();
  const due = new Map<string, TuTask[]>();
  const dropped: string[] = [];
  for (const [id, w] of wishes) {
    if (now - w.at > KEEP) { wishes.delete(id); dropped.push(id); continue; }
    if (w.busy || w.next > now) continue;
    const row = store.getTask(id);
    if (!row) continue; // not saved yet (or another account's)
    if (row.deleted_at || readTaskSection(row.own_values) === w.section) { wishes.delete(id); dropped.push(id); continue; }
    due.set(w.section, [...(due.get(w.section) ?? []), row]);
  }
  if (dropped.length) save([], dropped);
  const ops = [...due].flatMap(([section, rows]) => folderSectionOps(rows, section));
  if (!ops.length) { watch(store); return; }
  const ids = ops.map(op => op.id);
  for (const id of ids) wishes.get(id)!.busy = true;
  watch(store);
  try {
    await store.commitOps(ops);
    for (const id of ids) wishes.delete(id);
    save([], ids);
    watch(store);
  } catch {
    let failed = false;
    for (const id of ids) {
      const w = wishes.get(id);
      if (!w) continue;
      w.busy = false; w.tries++;
      if (w.tries > SECTION_WAITS.length) { w.next = Infinity; failed = true; }
      else { w.next = now + SECTION_WAITS[w.tries - 1]; later(store, SECTION_WAITS[w.tries - 1]); }
    }
    if (failed) snack({ text: '묶음에 넣지 못했어요', action: { label: '다시 시도', run: () => retry(store) } });
  }
}

function retry(store: TuStore) {
  for (const w of wishes.values()) if (w.next === Infinity) { w.tries = 0; w.next = 0; }
  void settleSections(store);
}

/** Tests: forgets this session's wishes (and the saved ones unless `keepSaved`). */
export function resetSectionQueue(o: { keepSaved?: boolean } = {}): void {
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  watched?.off(); watched = null; heard = false;
  offStorage?.(); offStorage = null; last = null;
  wishes.clear(); loaded = false;
  if (!o.keepSaved) { try { storage()?.removeItem(KEY); } catch { /* none */ } }
}
