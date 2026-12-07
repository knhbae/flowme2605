// 묶음 안 행 아래에서 쓴 줄 (12/7, Codex QA ④) and 폴더 고침 r2 P2-1·P2-2 (12/8): a new task carries no own_values, so the
// 묶음 of the row it was written under follows as its own 'extra' change. Each task asked for is written once its row is
// saved — the first line and every line an Enter or a paste made (P2-1) — and a failed local write is not dropped (P2-2):
// it is tried again after 2 and 5 seconds, then '묶음에 넣지 못했어요 · 다시 시도'. The wish stays on the device
// (localStorage) until it is written, so the folder page writes it after a reload too. A change the server refuses later
// is not repeated (the wish is gone once the local write succeeded), and a task moved out of the 묶음 by hand stays out.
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
const wishes = new Map<string, Wish>();
let loaded = false, heard = false;
let watched: { store: TuStore; off: () => void } | null = null;
const timers = new Set<ReturnType<typeof setTimeout>>();

function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
function load() {
  if (loaded) return;
  loaded = true;
  try {
    const saved = JSON.parse(storage()?.getItem(KEY) ?? '{}') as Record<string, { section?: unknown; at?: unknown }>;
    for (const [id, w] of Object.entries(saved)) {
      if (typeof w?.section === 'string' && typeof w.at === 'number' && !wishes.has(id)) wishes.set(id, { section: w.section, at: w.at, tries: 0, next: 0, busy: false });
    }
  } catch { /* a broken or blocked storage keeps only this session's wishes */ }
}
function save() {
  const s = storage();
  if (!s) return;
  try {
    if (!wishes.size) s.removeItem(KEY);
    else s.setItem(KEY, JSON.stringify(Object.fromEntries([...wishes].map(([id, w]) => [id, { section: w.section, at: w.at }]))));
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
  load();
  const at = Date.now();
  for (const id of ids) if (!wishes.has(id)) wishes.set(id, { section, at, tries: 0, next: 0, busy: false });
  while (wishes.size > MOST) wishes.delete(wishes.keys().next().value!);
  save();
  void settleSections(store);
}

/** Writes the wishes whose rows are saved; resolves when this try is done. */
export async function settleSections(store: TuStore, now = Date.now()): Promise<void> {
  heard = false;
  if (store.readOnly) return;
  load();
  const due = new Map<string, TuTask[]>();
  let dropped = false;
  for (const [id, w] of wishes) {
    if (now - w.at > KEEP) { wishes.delete(id); dropped = true; continue; }
    if (w.busy || w.next > now) continue;
    const row = store.getTask(id);
    if (!row) continue; // not saved yet (or another account's)
    if (row.deleted_at || readTaskSection(row.own_values) === w.section) { wishes.delete(id); dropped = true; continue; }
    due.set(w.section, [...(due.get(w.section) ?? []), row]);
  }
  if (dropped) save();
  const ops = [...due].flatMap(([section, rows]) => folderSectionOps(rows, section));
  if (!ops.length) { watch(store); return; }
  const ids = ops.map(op => op.id);
  for (const id of ids) wishes.get(id)!.busy = true;
  watch(store);
  try {
    await store.commitOps(ops);
    for (const id of ids) wishes.delete(id);
    save();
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
  wishes.clear(); loaded = false;
  if (!o.keepSaved) { try { storage()?.removeItem(KEY); } catch { /* none */ } }
}
