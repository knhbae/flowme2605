// 끝이 있는 폴더 v1.2, Codex a5fab5b5 FIX 3·4, b73be1a8 FIX 1·2, next20 FIX 1·2 (12/11): two rules, no server change.
// 1. A date set by hand never keeps an old link. This device's own hand move drops it by the link rule; a device that never
//    saw the link cannot, so every device that reads rows checks them: a task whose date, folder or link changed (or whose
//    기준 날's did) and whose link no longer counts to its date (or reaches into another folder) has its link taken off —
//    one task.set 'extra' built from the server's copy here (nothing another device wrote is lost), no undo entry, no time
//    limit. Checked only once a pull is complete, so a command read in two pages is never half seen.
// 2. A snap (the link a task picked for a day gets to a 기준 날, task.set 'extra' own_values.base next to its task.move)
//    carries what it assumed — the task's day and folder, the 기준 날 and that day's date — as a watch (meta.snapWatch).
//    Where the server's copy here says otherwise just before it goes, it does not go (nor its undo). Once saved, rule 1
//    checks it. Either way "{기준 날} 따라가기를 풀었어요" is said once.
// The server takes a command all or nothing only when a row it holds has a link or is a 기준 날 (tu_apply_v1
// phase3_compound); a first snap (the server row holds no link yet) goes after its move, only once that applied (outbox
// `after`). Loaded with the link rule (store/link-kit), never on the first load (G-02).
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { hasDateLink, readBase } from '../model/task-base';
import { baseFollow, isBaseDay } from '../model/event-read';
import { countedDoDate, linkRuleOps, ownWithout, readLink, type LinkRow } from '../compute/linked-dates';
import { daysBetween, localToday } from '../compute/dates';
// The outbox and memory-store calls come in as arguments: an import from here would split them out of the first-load
// chunk's one concatenated module (G-02, Codex b73be1a8 FIX 3).
import type { enqueue, keepOthers } from './outbox';
import type { reapplyPending } from './memory-store';
import { rowKey, type Queued, type SnapWatch, type Snapshot, type StoredRow } from './idb';

const SNACK_EVENT = 'flowme:v4-snack';

type Row = Pick<TuTask, 'id' | 'seq' | 'title' | 'status' | 'folder_id' | 'do_unit' | 'do_date' | 'deleted_at' | 'own_values'>;
const server = (r: StoredRow | undefined) => (r?.local ? r.local.server : r?.value) as Row | null | undefined;
const serverRow = (s: Snapshot, id: string) => server(s.rows.get(rowKey('task', id)));
const localRow = (s: Snapshot, id: string) => s.rows.get(rowKey('task', id))?.value as Row | null | undefined;

/** The server's copy of every task here (what was last read), and the tasks this device is still changing. */
function serverTasks(s: Snapshot) {
  const rows = new Map<string, Row>(), pending = new Set<string>();
  for (const r of s.rows.values()) {
    if (r.kind !== 'task') continue;
    const row = server(r);
    if (row) rows.set(r.id, row);
    if (r.local) pending.add(r.id);
  }
  return { rows, pending };
}
/** A task's link holds: it counts to the task's date (an open task, its 기준 날 dated), or is read as broken in place. */
function holds(rows: ReadonlyMap<string, Row>, row: Row): boolean {
  const read = readLink(rows, row);
  return read.kind === 'linked' ? read.date === null || row.status !== 'open' || countedDoDate(row.do_unit, read.date) === row.do_date
    : read.kind === 'none' || read.reason !== 'other-folder';
}
const unlinkOp = (row: Row, now: number) => ({ kind: 'task.set', group: 'extra', id: row.id, opId: newOpId(), at: now, base: row.seq,
  value: { own_values: ownWithout(row.own_values, ['base']) } }) as TuOp;

/** The snaps of a command and what each assumed (the task's day and folder, the 기준 날 and its date). */
export function snapsOf(ops: readonly TuOp[], get: (id: string) => Row | null | undefined): SnapWatch[] {
  const days = new Map(ops.flatMap(op => op.kind === 'task.move' && op.to.do_unit === 'day' && op.to.do_date ? [[op.id, op.to.do_date] as const] : []));
  return ops.flatMap(op => {
    if (op.kind !== 'task.set' || op.group !== 'extra' || !days.has(op.id)) return [];
    const link = readBase((op.value as { own_values?: unknown }).own_values), row = get(op.id), base = link && get(link.id);
    if (!link || !row || !base) return [];
    return [{ opId: op.opId, id: op.id, date: days.get(op.id)!, folder: row.folder_id ?? null, base: link.id, baseDate: base.do_date ?? null,
      title: base.title?.trim() || '기준 날' }];
  });
}

/**
 * Records the command's snaps (before it is queued); a first snap is split off to go after its move. This device's own later
 * change of a watched task or its 기준 날 is the new premise (store/create-store drops those watches first).
 */
export function prepareSnaps(s: Snapshot, ops: readonly TuOp[]): [lead: TuOp[], side: TuOp[]] | null {
  const watches = snapsOf(ops, id => localRow(s, id));
  if (!watches.length) return null;
  s.meta.snapWatch = [...(s.meta.snapWatch ?? []), ...watches];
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
  // next20 FIX 1: the gap was counted from the 기준 날's date then; another date there makes it count to another day.
  if ((base.do_date ?? null) !== w.baseDate) return true;
  return dayToo && !(row.do_unit === 'day' && row.do_date === w.date);
}

function say(titles: readonly string[]) {
  if (!titles.length || typeof window === 'undefined') return;
  const detail = { text: `${[...new Set(titles)].join('·')} 따라가기를 풀었어요` + (titles.length > 1 ? ` · 할 일 ${titles.length}개` : ''), sub: '다른 기기에서 날짜나 폴더가 바뀌었어요' };
  setTimeout(() => window.dispatchEvent(new CustomEvent(SNACK_EVENT, { detail })), 60);
}

/** Just before a command goes: its snaps whose task or 기준 날 moved on elsewhere are dropped (with their undo). */
export function snapsBeforeSend(s: Snapshot, q: Queued, keep: typeof keepOthers): Queued | null {
  const watches = s.meta.snapWatch ?? [];
  const mine = (w: SnapWatch) => q.ops.some(op => op.opId === w.opId);
  const moved = new Set(q.ops.flatMap(op => op.kind === 'task.move' ? [op.id] : []));
  const gone = watches.filter(w => mine(w) && stale(s, w, !moved.has(w.id)));
  // Going (or dropped): the watch has done its part; rule 1 checks a saved link from here.
  const rest = watches.filter(w => !mine(w));
  s.meta.snapWatch = rest.length ? rest : undefined;
  if (!gone.length) return q;
  const ids = new Set(gone.map(w => w.opId));
  keep(s, q.ops.filter(op => ids.has(op.opId)));
  say(gone.map(w => w.title));
  const kept = q.ops.filter(op => !ids.has(op.opId));
  if (!kept.length) { s.outbox.delete(q.key); return null; }
  const next = { ...q, ops: kept };
  s.outbox.set(q.key, next);
  return next;
}

const shape = (r: Row | null | undefined) => r ? [r.deleted_at ? 1 : 0, r.folder_id ?? '', r.do_unit, r.do_date ?? '', JSON.stringify(readBase(r.own_values))].join('|') : '';

/** Before a pull page is laid in: which of its tasks change in a way a link can notice. */
export function linksBefore(s: Snapshot, tasks: readonly Row[], follow = baseFollow()): void {
  if (!follow) return; // links are inert: nothing to check
  // Kept in meta across the pull's pages (and a reload) until the pull is complete.
  const changed = new Set(s.meta.linkCheck);
  // A task first seen here (a new device's first read) is not a change: what was there before is not ours to judge.
  for (const t of tasks) { const old = serverRow(s, t.id); if (old && shape(old) !== shape(t)) changed.add(t.id); }
  s.meta.linkCheck = changed.size ? [...changed] : undefined;
}

/**
 * After a complete pull: every task with a link that changed, or whose 기준 날 changed, is checked; a link that no longer
 * counts to the task's date (an open task, its 기준 날 dated) or reaches into another folder is taken off. True when queued.
 * A missing 기준 날, a loop or a chain too deep stay as they read ('broken': the stored dates stay).
 */
export function linksAfter(s: Snapshot, done: boolean, now: number, put: { enqueue: typeof enqueue; reapplyPending: typeof reapplyPending }): boolean {
  const changed = new Set(s.meta.linkCheck);
  if (!done || !changed.size) return false;
  const { rows, pending } = serverTasks(s);
  const titles: string[] = [], later: string[] = [];
  for (const row of rows.values()) {
    const link = readBase(row.own_values);
    if (!link || row.deleted_at || !(changed.has(row.id) || changed.has(link.id))) continue;
    // A row this device is still changing is checked once that lands (its own changes follow the link rule).
    if (pending.has(row.id) || pending.has(link.id)) { later.push(row.id); continue; }
    if (holds(rows, row)) continue;
    put.enqueue(s, [unlinkOp(row, now)], now, false);
    titles.push(rows.get(link.id)?.title?.trim() || '기준 날');
  }
  s.meta.linkCheck = later.length ? later : undefined;
  if (titles.length) put.reapplyPending(s, now);
  say(titles);
  return titles.length > 0;
}

/**
 * 다시 시도 of a held command (next20 int FIX 1, 12/11): what the link rule added and what a snap assumed are worked out again
 * from the server's copy here at that moment; a date picked by hand is never written over.
 * - The hand ops go again (fresh: new opIds, current bases); the rule's ops of the first try (meta.ruleOps) do not.
 * - A snap is counted again from the 기준 날's date now, keeping the submitted fields; a 기준 날 gone, undated or in
 *   another folder: the snap is dropped and the task keeps the day picked.
 * - The link rule runs again on the server's copy; a task it would move whose link no longer holds (moved by hand on a device
 *   that never saw it) is not moved: its link is taken off instead. Either change is said once ("따라가기를 풀었어요").
 * The new rule ops are recorded for a later 다시 시도. fresh: held-retry freshRetryOps (passed in, G-02).
 */
export function retryWithRule(s: Snapshot, ops: readonly TuOp[], now: number, fresh: (s: Snapshot, ops: readonly TuOp[], now: number) => TuOp[]): TuOp[] {
  const ruleIds = new Set(s.meta.ruleOps);
  const { rows } = serverTasks(s);
  const titles: string[] = [];
  const hand = fresh(s, ops.filter(op => !ruleIds.has(op.opId)), now);
  const picked = new Map(hand.flatMap(op => op.kind === 'task.move' && op.to.do_unit === 'day' && op.to.do_date ? [[op.id, op.to.do_date] as const] : []));
  const out = hand.flatMap((op): TuOp[] => {
    if (op.kind !== 'task.set' || op.group !== 'extra') return [op];
    const link = readBase(op.value.own_values);
    const day = link && picked.get(op.id), task = rows.get(op.id), base = link && rows.get(link.id);
    if (!link || !day || !task) return [op];
    const fields = ownWithout(op.value.own_values, ['base']);
    if (!base || base.deleted_at || !isBaseDay(base) || !base.do_date || (base.folder_id ?? null) !== (task.folder_id ?? null)) {
      titles.push(base?.title?.trim() || '기준 날');
      return fields ? [{ ...op, value: { own_values: fields } } as TuOp] : [];
    }
    return [{ ...op, value: { own_values: { ...fields, base: { id: base.id, gap: { months: 0, days: daysBetween(base.do_date, day) } } } } } as TuOp];
  });
  const today = hand.find((op): op is Extract<TuOp, { kind: 'task.move' }> => op.kind === 'task.move')?.today ?? localToday(new Date(now));
  const rule = linkRuleOps(out, [...rows.values()] as unknown as LinkRow[], today, now).flatMap(op => {
    const row = rows.get(op.id);
    if (op.kind !== 'task.move' || !row || holds(rows, row)) return [op];
    titles.push(rows.get(readBase(row.own_values)?.id ?? '')?.title?.trim() || '기준 날');
    return [unlinkOp(row, now)];
  });
  if (rule.length) s.meta.ruleOps = [...(s.meta.ruleOps ?? []), ...rule.map(op => op.opId)].slice(-5000);
  say(titles);
  return [...out, ...rule];
}
