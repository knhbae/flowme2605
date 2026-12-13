// 이어진 날짜 다루기 (BATCH-PLAN-v1.4 §1 P3, §10, §12; TECH-DESIGN §1-4 3, §2-2). Ported from stress/sim.mjs `propagate`
// (922~957) and its invariants, with §12's one rule for a milestone that goes away.
//
// - Reading (every app): a link is followed only inside one folder, with a visited set and a depth cap of 32. A link to a
//   missing or deleted task, a task in another folder, a loop (two devices saving A→B and B→A) or a chain deeper than 32
//   reads as 'broken': the stored dates stay and nothing moves (readLink).
// - Following (P3): when a task's date changes, the tasks that count from it directly get their dates again from it
//   (always recounted from the base, so 3/31 ± 1개월 never drifts), and so on down the chain. Done tasks stay and stop the
//   chain; a base without a date leaves its followers without one ('날짜 기다림'). due_base follows the same way, one step.
// - linkRuleOps (the store runs it on every command, store/create-store.ts commit): a date set by hand (a move, a '하는 중'
//   return) drops `base`, a due
//   set by hand drops `due_base`; a task moved to another folder drops both and its followers keep their dates; a deleted
//   task's followers are fixed at their counted date (a base without a date: no date + '확인' no-base). Ops this file builds
//   are marked (isLinkedOp) so they are never read as hand moves, and a move or due that lands on the date its link counts
//   to (the base's date in the same command, else its stored date) is not a hand edit either (int-v14: a screen may send
//   the followers' moves itself).
import { periodStart } from './workspace';
import { newOpId } from '../model/ids';
import { ongoingReturnTo } from '../model/ongoing-wire';
import type { TuMoveOp, TuOp, TuSetOp } from '../model/ops';
import { applyGap, BASE_DEPTH_LIMIT, hasDateLink, readBase, readChecks, readDueBase, type TaskCheck, type TuTaskBase } from '../model/task-base';
import { readExtra, type TuExtraValues } from '../model/task-extra';
import { baseFollow } from '../model/event-read';
import type { TuTask, TuWhen } from '../model/types';

export type LinkRow = Pick<TuTask, 'id' | 'seq' | 'folder_id' | 'deleted_at' | 'status' | 'do_unit' | 'do_date' | 'do_time' |
  'due_date' | 'sort_key' | 'own_values'>;
/** What reading a link needs (a screen's narrower rows fit). */
export type LinkReadRow = Pick<LinkRow, 'id' | 'folder_id' | 'deleted_at' | 'do_date' | 'own_values'>;
/** What following a moved date needs. */
export type LinkMoveRow = LinkReadRow & Pick<LinkRow, 'status' | 'due_date' | 'do_unit'>;
type Rows = ReadonlyMap<string, LinkRow>;
export type LinkField = 'base' | 'due_base';
export type BrokenReason = 'missing' | 'other-folder' | 'cycle' | 'too-deep';
export type LinkRead =
  | { kind: 'none' }
  /** date: the date counted from the base's stored date (null: the base has none, '날짜 기다림'). */
  | { kind: 'linked'; base: string; date: string | null }
  | { kind: 'broken'; base: string; reason: BrokenReason };

const live = <R extends LinkReadRow>(row: R | undefined): row is R => !!row && !row.deleted_at;
const sameFolder = (a: LinkReadRow, b: LinkReadRow) => (a.folder_id ?? null) === (b.folder_id ?? null);
const linkOf = (row: LinkReadRow, field: LinkField): TuTaskBase | null =>
  field === 'base' ? readBase(row.own_values) : readDueBase(row.own_values);
export function rowsById<T extends { id: string }>(rows: readonly T[]): Map<string, T> {
  return new Map(rows.map(r => [r.id, r]));
}

/**
 * How `row`'s date (field 'base') or due (field 'due_base') reads. Walks up the base chain from the direct base to find a loop
 * through `row`, a loop above it, or a chain deeper than BASE_DEPTH_LIMIT; a missing or other-folder ancestor above the
 * direct base just ends the chain (that ancestor's own link is the broken one).
 */
export function readLink(rows: ReadonlyMap<string, LinkReadRow>, row: LinkReadRow, field: LinkField = 'base'): LinkRead {
  const link = linkOf(row, field);
  if (!link) return { kind: 'none' };
  const base = rows.get(link.id);
  if (link.id === row.id) return { kind: 'broken', base: link.id, reason: 'cycle' };
  if (!live(base)) return { kind: 'broken', base: link.id, reason: 'missing' };
  if (!sameFolder(row, base)) return { kind: 'broken', base: link.id, reason: 'other-folder' };
  if (field === 'base') {
    const seen = new Set([row.id]);
    let cur: LinkReadRow | undefined = base, steps = 1;
    while (cur) {
      if (seen.has(cur.id)) return { kind: 'broken', base: link.id, reason: 'cycle' };
      seen.add(cur.id);
      if (steps > BASE_DEPTH_LIMIT) return { kind: 'broken', base: link.id, reason: 'too-deep' };
      const up = readBase(cur.own_values);
      const next = up ? rows.get(up.id) : undefined;
      cur = live(next) && sameFolder(cur, next) ? next : undefined;
      steps++;
    }
  }
  return { kind: 'linked', base: link.id, date: base.do_date ? applyGap(base.do_date, link.gap) : null };
}

/** The date `row` would hold from its link (only for a 'linked' read), or undefined when it does not count from one. */
export function countedDate(rows: ReadonlyMap<string, LinkReadRow>, row: LinkReadRow, field: LinkField = 'base'): string | null | undefined {
  const read = readLink(rows, row, field);
  return read.kind === 'linked' ? read.date : undefined;
}

export type LinkedChange = { id: string; field: 'do' | 'due'; date: string | null };

/**
 * P3 propagation. `moved` names tasks whose date is changing (id → new do_date, null = none); every task that counts from
 * one of them directly (same folder, not deleted, its read 'linked' or a loop only above it) gets a new date from it, and
 * the walk goes on from each task whose date changed. Done/skipped tasks stay and stop the chain. Visited set + depth cap 32.
 * A row's new date is the one it will store (countedDoDate: a week/month row lands on its period's start), and the next
 * level counts from that stored date, as readLink does (Codex int-v14 r1 FIX 2).
 */
export function linkedDateChanges(rows: ReadonlyMap<string, LinkMoveRow>, moved: ReadonlyMap<string, string | null>,
  revived: ReadonlySet<string> = new Set()): LinkedChange[] {
  const followers = new Map<string, { row: LinkMoveRow; field: LinkField }[]>();
  for (const row of rows.values()) {
    if (!live(row)) continue;
    for (const field of ['base', 'due_base'] as const) {
      const link = linkOf(row, field);
      if (link && link.id !== row.id) followers.set(link.id, [...(followers.get(link.id) ?? []), { row, field }]);
    }
  }
  const out: LinkedChange[] = [];
  const visited = new Set<string>(moved.keys()), dueDone = new Set<string>();
  let level = [...moved].map(([id, date]) => ({ id, date }));
  for (let depth = 0; level.length && depth < BASE_DEPTH_LIMIT; depth++) {
    const next: { id: string; date: string | null }[] = [];
    for (const { id, date } of level) {
      const parent = rows.get(id);
      // A task restored in this command counts again (날짜 정하기 brings a deleted 이정표 back with its date, 규칙 8).
      if (!parent || parent.deleted_at && !revived.has(id)) continue;
      for (const { row, field } of followers.get(id) ?? []) {
        if (!sameFolder(row, parent) || row.status !== 'open') continue;
        const gap = linkOf(row, field)!.gap;
        const counted = date ? applyGap(date, gap) : null;
        if (field === 'due_base') {
          if (dueDone.has(row.id)) continue;
          dueDone.add(row.id);
          if (counted !== row.due_date) out.push({ id: row.id, field: 'due', date: counted });
          continue;
        }
        if (visited.has(row.id)) continue;
        visited.add(row.id);
        const stored = counted ? countedDoDate(row.do_unit, counted) : null;
        if (stored === row.do_date) continue;
        out.push({ id: row.id, field: 'do', date: stored });
        next.push({ id: row.id, date: stored });
      }
    }
    level = next;
  }
  return out;
}

const linkedOps = new WeakSet<object>();
/** Whether this op was built here (a counted date, a link dropped by rule), not by a hand edit. */
export function isLinkedOp(op: TuOp): boolean {
  return linkedOps.has(op);
}
function mark<T extends TuOp>(op: T): T {
  linkedOps.add(op);
  return op;
}

const countedUnit = (unit: LinkRow['do_unit']) => (unit === 'none' || unit === 'year' ? 'day' : unit);
/** The do_date a counted date gives a row of this unit: the date itself, or the start of its week/month. */
export function countedDoDate(unit: LinkRow['do_unit'], date: string): string {
  const u = countedUnit(unit);
  return u === 'day' ? date : periodStart(u, date);
}
/** The place a counted date makes for a row: its own unit kept (a week/month row lands on that period's start). */
export function countedWhen(row: Pick<LinkRow, 'do_unit' | 'do_time'>, date: string | null): TuWhen {
  if (!date) return { do_unit: 'none', do_date: null, do_time: null };
  const unit = countedUnit(row.do_unit);
  return { do_unit: unit, do_date: countedDoDate(unit, date), do_time: unit === 'day' ? row.do_time : null };
}

/** The ops for a set of counted changes (task.move for dates, task.set 'due' for due dates), all marked as linked. */
export function linkedChangeOps(rows: Rows, changes: readonly LinkedChange[], today: string, at = Date.now()): TuOp[] {
  const ops: TuOp[] = [];
  for (const change of changes) {
    const row = rows.get(change.id);
    if (!row) continue;
    if (change.field === 'do') {
      const to = countedWhen(row, change.date);
      if (to.do_unit === row.do_unit && to.do_date === row.do_date && to.do_time === row.do_time) continue;
      ops.push(mark<TuMoveOp>({ id: row.id, opId: newOpId(), at, kind: 'task.move', base: row.seq, today, to, sort_key: row.sort_key }));
    } else {
      ops.push(mark<TuSetOp>({ id: row.id, opId: newOpId(), at, kind: 'task.set', group: 'due', base: row.seq, value: { due_date: change.date } }));
    }
  }
  return ops;
}

/** own_values without the named links, checks added (null when nothing is left), as task.set group 'extra' expects. */
export function ownWithout(own: unknown, drop: readonly LinkField[], addChecks: readonly TaskCheck[] = []): TuExtraValues | null {
  const next: TuExtraValues = { ...readExtra(own) };
  for (const key of drop) delete next[key];
  if (addChecks.length) {
    const checks = [...new Set([...readChecks(own), ...addChecks])].slice(0, 8);
    next.checks = checks;
  }
  return Object.keys(next).length ? next : null;
}
function extraOp(row: LinkRow, own: TuExtraValues | null, at: number): TuSetOp {
  return mark<TuSetOp>({ id: row.id, opId: newOpId(), at, kind: 'task.set', group: 'extra', base: row.seq, value: { own_values: own } });
}

/**
 * §12 one rule for a base that goes away (folder delete of a milestone, 묶음 빼기, a deleted task): each task counting from
 * it directly is fixed at its counted date (its own followers keep counting from it). A base without a date leaves the
 * follower with no date and a '확인' no-base, and keeps its link to it (FLOW-A2-SPEC 규칙 8; r3 rule 8, Codex r2 #15:
 * '기준 날이 지워졌어요' in the '확인' place), so the 이정표 back from the trash on a day (or 날짜 정하기) dates it again.
 * `gone` are the ids leaving together (their followers among them are skipped).
 */
export function detachFromOps(rows: Rows, gone: ReadonlySet<string>, today: string, at = Date.now(), follow = baseFollow()): TuOp[] {
  const ops: TuOp[] = [];
  for (const row of rows.values()) {
    if (!live(row) || gone.has(row.id)) continue;
    const drop: LinkField[] = [];
    let date: string | null | undefined, due: string | null | undefined, noBase = false;
    for (const field of ['base', 'due_base'] as const) {
      const link = linkOf(row, field);
      if (!link || !gone.has(link.id)) continue;
      const base = rows.get(link.id);
      const kept = live(base) && !base.do_date && sameFolder(row, base) && row.status === 'open';
      if (!kept) drop.push(field);
      // Already broken (another folder) or a done task: the link goes, the stored dates stay.
      if (!live(base) || !sameFolder(row, base) || row.status !== 'open') continue;
      const counted = base.do_date ? applyGap(base.do_date, link.gap) : null;
      if (!base.do_date) noBase = true;
      if (field === 'base') date = counted; else due = counted;
    }
    if (drop.length || noBase && !readChecks(row.own_values).includes('no-base'))
      ops.push(extraOp(row, ownWithout(row.own_values, drop, noBase ? ['no-base'] : []), at));
    // BASE_FOLLOW off: the links go, no date is counted again.
    if (!follow) continue;
    if (date !== undefined) ops.push(...linkedChangeOps(rows, [{ id: row.id, field: 'do', date }], today, at));
    if (due !== undefined && due !== row.due_date) ops.push(...linkedChangeOps(rows, [{ id: row.id, field: 'due', date: due }], today, at));
  }
  return ops;
}

/**
 * The link rules for one command (store commit), appended after its own ops. A command that writes a task's own_values
 * itself (task.set 'extra') decides that task's links: no rule touches it. Rules (TECH-DESIGN §2-2, §12):
 * - a hand date change (task.move, a '하는 중' return) drops `base`; a hand due change (task.set 'due') drops `due_base`;
 * - a task moved to another folder (task.set 'folder') drops both, and the tasks counting from it keep their dates (links dropped);
 * - a deleted task's followers are fixed at their counted date (detachFromOps);
 * - a task whose date changed (by hand or by rule) moves its followers (linkedDateChanges), unless the command moves them too.
 * Returns [] when no row in the account holds a link (the common case: one scan, no ops).
 */
export function linkRuleOps(planned: readonly TuOp[], rows: readonly LinkRow[], today: string, at = Date.now(), follow = baseFollow()): TuOp[] {
  if (!rows.some(r => !r.deleted_at && hasDateLink(r.own_values))) return [];
  const byId = rowsById(rows), getTask = (id: string) => byId.get(id);
  const ownSet = new Set<string>(), commandMoves = new Set<string>(), commandDue = new Set<string>();
  for (const op of planned) {
    if (op.kind === 'task.set' && op.group === 'extra') ownSet.add(op.id);
    if (op.kind === 'task.move' || ongoingReturnTo(op)) commandMoves.add(op.id);
    if (op.kind === 'task.set' && op.group === 'due') commandDue.add(op.id);
  }
  // Dates this command gives by hand: a follower moved to what its link counts to from them keeps its link.
  const commandDate = new Map<string, string | null>();
  for (const op of planned) if (op.kind === 'task.move' && !isLinkedOp(op)) commandDate.set(op.id, op.to.do_date);
  const countsTo = (row: LinkRow, field: LinkField, date: string | null): boolean => {
    const link = linkOf(row, field), base = link ? getTask(link.id) : undefined;
    if (!link || !live(base) || !sameFolder(row, base) || date === null) return false;
    const from = commandDate.has(link.id) ? commandDate.get(link.id)! : base.do_date;
    const counted = from ? applyGap(from, link.gap) : null;
    return counted !== null && (counted === date || (field === 'base' && countedWhen(row, counted).do_date === date));
  };
  const out: TuOp[] = [];
  const drops = new Map<string, Set<LinkField>>();
  const dropLink = (id: string, field: LinkField) => {
    const row = getTask(id);
    if (!row || ownSet.has(id) || !linkOf(row, field)) return;
    drops.set(id, new Set([...(drops.get(id) ?? []), field]));
  };
  const moved = new Map<string, string | null>(), gone = new Set<string>();
  const revived = new Set(planned.filter(op => op.kind === 'task.restore').map(op => op.id));
  for (const op of planned) {
    if (isLinkedOp(op)) continue;
    const row = getTask(op.id);
    if (!row) continue;
    if (op.kind === 'task.move' && op.undoOf === undefined) {
      if (!countsTo(row, 'base', op.to.do_date)) dropLink(op.id, 'base');
      moved.set(op.id, op.to.do_date);
    } else if (ongoingReturnTo(op)) {
      dropLink(op.id, 'base');
      moved.set(op.id, ongoingReturnTo(op)!.do_date);
    } else if (op.kind === 'task.set' && op.group === 'due') {
      if (!countsTo(row, 'due_base', op.value.due_date)) dropLink(op.id, 'due_base');
    } else if (op.kind === 'task.set' && op.group === 'folder' && (op.value.folder_id ?? null) !== (row.folder_id ?? null)) {
      dropLink(op.id, 'base');
      dropLink(op.id, 'due_base');
      // Its followers stay where they are and stop counting from it (dates kept).
      for (const follower of byId.values()) {
        if (!live(follower) || follower.id === op.id || ownSet.has(follower.id) || planned.some(p => p.id === follower.id && p.kind === 'task.set' && p.group === 'folder')) continue;
        if (readBase(follower.own_values)?.id === op.id) dropLink(follower.id, 'base');
        if (readDueBase(follower.own_values)?.id === op.id) dropLink(follower.id, 'due_base');
      }
    } else if (op.kind === 'task.delete') {
      gone.add(op.id);
    }
  }
  for (const [id, fields] of drops) {
    const row = getTask(id)!;
    out.push(extraOp(row, ownWithout(row.own_values, [...fields]), at));
  }
  if (gone.size) {
    const detached = detachFromOps(byId, gone, today, at, follow).filter(op => !ownSet.has(op.id) && !drops.has(op.id));
    out.push(...detached.filter(op => !(op.kind === 'task.move' && commandMoves.has(op.id)) && !(op.kind === 'task.set' && op.group === 'due' && commandDue.has(op.id))));
  }
  // BASE_FOLLOW off: a date changing moves no task that counts from it.
  if (moved.size && follow) {
    // Follow the graph that will survive this command. Filtering out a detached row *after* traversal
    // would still move its children and their deadlines through an edge the user just removed.
    const graph = new Map(byId);
    for (const op of [...planned, ...out]) {
      if (op.kind !== 'task.set' || op.group !== 'extra') continue;
      const row = graph.get(op.id);
      if (row) graph.set(op.id, { ...row, own_values: op.value.own_values });
    }
    const changes = linkedDateChanges(graph, moved, revived).filter(c => !gone.has(c.id) && !ownSet.has(c.id) &&
      !(c.field === 'do' ? commandMoves.has(c.id) : commandDue.has(c.id)) && !(drops.get(c.id)?.has(c.field === 'do' ? 'base' : 'due_base')));
    out.push(...linkedChangeOps(byId, changes, today, at));
  }
  return out;
}
