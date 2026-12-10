// 끝이 있는 폴더 v1.2, Codex a5fab5b5 FIX 3·4 + b73be1a8 FIX 1·2 (12/10), one rule: a snap (the link a task picked for a day
// gets to a 기준 날, task.set 'extra' own_values.base next to its task.move) carries what it assumed — the task's day, its
// folder and the 기준 날 — as a watch (meta.snapWatch). Where the server's copy here says otherwise, the snap is dropped
// before it goes, or, once saved, the link is taken off again; both say "{기준 날} 따라가기를 풀었어요". The server takes a
// command all or nothing only when a row it holds has a link or is a 기준 날 (tu_apply_v1 phase3_compound), and it does not
// read the folder of a link (tu_own_values_valid_v1 has no row access); no server change: the app compares the rows it got.
// A first snap (the server row holds no link yet) goes after its move, and only once the move applied (outbox `after`).
// Loaded with the link rule (store/link-rule), never on the first load (G-02).
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { hasDateLink, readBase } from '../model/task-base';
import { isBaseDay } from '../model/event-read';
import { readExtra } from '../model/task-extra';
// The outbox and memory-store calls come in as arguments: an import from here would split them out of the first-load
// chunk's one concatenated module (G-02, Codex b73be1a8 FIX 3).
import type { enqueue, keepOthers } from './outbox';
import type { reapplyPending } from './memory-store';
import { rowKey, type Queued, type SnapWatch, type Snapshot } from './idb';

/** How long a saved snap is still checked against what other devices did (rows got in that time). */
export const SNAP_WATCH_MS = 10 * 60 * 1000;
const SNACK_EVENT = 'flowme:v4-snack';

type Row = { id: string; seq: number; title?: string; folder_id?: string | null; do_unit?: string; do_date?: string | null; own_values?: unknown; deleted_at?: string | null };
const serverRow = (s: Snapshot, id: string) => { const r = s.rows.get(rowKey('task', id)); return (r?.local ? r.local.server : r?.value) as Row | null | undefined; };
const localRow = (s: Snapshot, id: string) => s.rows.get(rowKey('task', id))?.value as Row | null | undefined;

/** The snaps of a command and what each assumed (the task's day and folder, the 기준 날). */
export function snapsOf(ops: readonly TuOp[], get: (id: string) => Row | null | undefined): SnapWatch[] {
  const days = new Map(ops.flatMap(op => op.kind === 'task.move' && op.to.do_unit === 'day' && op.to.do_date ? [[op.id, op.to.do_date] as const] : []));
  return ops.flatMap(op => {
    if (op.kind !== 'task.set' || op.group !== 'extra' || !days.has(op.id)) return [];
    const link = readBase((op.value as { own_values?: unknown }).own_values), row = get(op.id), base = link && get(link.id);
    if (!link || !row || !base) return [];
    return [{ opId: op.opId, id: op.id, date: days.get(op.id)!, folder: row.folder_id ?? null, base: link.id, gap: link.gap, title: base.title?.trim() || '기준 날' }];
  });
}

/**
 * Records the command's snaps (before it is queued); a first snap is split off to go after its move. This device's own later
 * snap of a watched task is the new premise: the older watch goes (its hand moves and folder moves drop the link by rule).
 */
export function prepareSnaps(s: Snapshot, ops: readonly TuOp[]): [lead: TuOp[], side: TuOp[]] | null {
  const watches = snapsOf(ops, id => localRow(s, id));
  if (!watches.length) return null;
  s.meta.snapWatch = [...(s.meta.snapWatch ?? []).filter(w => !watches.some(n => n.id === w.id)), ...watches];
  if (ops.some(op => op.kind === 'block.put' || op.kind === 'block.delete')) return null; // outbox splitBlockSide takes them
  const first = new Set(watches.filter(w => { const r = serverRow(s, w.id); return !(r && (hasDateLink(r.own_values) || isBaseDay(r))); }).map(w => w.opId));
  const lead = ops.filter(op => !first.has(op.opId)), side = ops.filter(op => first.has(op.opId));
  return first.size && lead.length ? [lead, side] : null;
}

/** What the snap assumed no longer holds in the server's copy here (dayToo: its move is already sent). */
function stale(s: Snapshot, w: SnapWatch, dayToo: boolean): boolean {
  const row = serverRow(s, w.id);
  if (!row) return false; // a row the server has not got yet: nothing to compare
  const base = serverRow(s, w.base) ?? localRow(s, w.base);
  if (row.deleted_at || !base || base.deleted_at || !isBaseDay(base)) return true;
  if ((row.folder_id ?? null) !== w.folder || (base.folder_id ?? null) !== w.folder) return true;
  return dayToo && !(row.do_unit === 'day' && row.do_date === w.date);
}

function say(gone: readonly SnapWatch[]) {
  if (!gone.length || typeof window === 'undefined') return;
  const titles = [...new Set(gone.map(w => w.title))];
  const detail = { text: `${titles.join('·')} 따라가기를 풀었어요` + (gone.length > 1 ? ` · 할 일 ${gone.length}개` : ''), sub: '다른 기기에서 날짜나 폴더가 바뀌었어요' };
  setTimeout(() => window.dispatchEvent(new CustomEvent(SNACK_EVENT, { detail })), 60);
}

/** Just before a command goes: its snaps whose task or 기준 날 moved on elsewhere are dropped (with their undo). */
export function snapsBeforeSend(s: Snapshot, q: Queued, keep: typeof keepOthers): Queued | null {
  const watches = s.meta.snapWatch ?? [];
  const moved = new Set(q.ops.flatMap(op => op.kind === 'task.move' ? [op.id] : []));
  const gone = watches.filter(w => q.ops.some(op => op.opId === w.opId) && stale(s, w, !moved.has(w.id)));
  if (!gone.length) return q;
  const ids = new Set(gone.map(w => w.opId));
  s.meta.snapWatch = watches.filter(w => !ids.has(w.opId));
  keep(s, q.ops.filter(op => ids.has(op.opId)));
  say(gone);
  const kept = q.ops.filter(op => !ids.has(op.opId));
  if (!kept.length) { s.outbox.delete(q.key); return null; }
  const next = { ...q, ops: kept };
  s.outbox.set(q.key, next);
  return next;
}

/**
 * After rows came in: a saved snap whose day or folder another device changed in between (or whose 기준 날 went) is taken
 * off again — one task.set 'extra' without the link, no undo entry. A snap that did not land (refused, lost) stops being
 * watched; one that holds is watched SNAP_WATCH_MS more. True when something was queued.
 */
export function snapsAfterRows(s: Snapshot, now: number, put: { enqueue: typeof enqueue; reapplyPending: typeof reapplyPending }): boolean {
  const watches = s.meta.snapWatch ?? [];
  if (!watches.length) return false;
  const queued = new Set([...s.outbox.values()].flatMap(q => q.ops.map(op => op.opId)));
  const keep: SnapWatch[] = [], gone: SnapWatch[] = [];
  for (const w of watches) {
    if (queued.has(w.opId)) { keep.push(w); continue; }
    const row = serverRow(s, w.id), link = row ? readBase(row.own_values) : null;
    if (!row || !link || link.id !== w.base || link.gap.days !== w.gap.days || link.gap.months !== w.gap.months) continue;
    if (stale(s, w, true)) {
      const own = { ...readExtra(row.own_values) };
      delete own.base;
      put.enqueue(s, [{ kind: 'task.set', group: 'extra', id: w.id, opId: newOpId(), at: now, base: row.seq,
        value: { own_values: Object.keys(own).length ? own : null } } as TuOp], now, false);
      gone.push(w);
      continue;
    }
    const seen = w.seen ?? now;
    if (now - seen < SNAP_WATCH_MS) keep.push({ ...w, seen });
  }
  s.meta.snapWatch = keep.length ? keep : undefined;
  if (gone.length) put.reapplyPending(s, now);
  say(gone);
  return gone.length > 0;
}
