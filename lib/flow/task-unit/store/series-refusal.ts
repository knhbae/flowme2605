// 날짜 미정 일정 보관 (FLOW-A2-SPEC 2-1 규칙 10; Codex r1 FIX 2, 19): what of a command the server refused whole goes because
// another device changed an 이정표's date or its series first. Only an 'exists' refusal of a command on a series counts (or
// of an older build's 이정표 date save that named no series, stale). The part that goes is the series, their 이정표, the repeats
// they show and the tasks that count from those 이정표; every other op of the command is sent again (new opIds, the same
// bases) and keeps its undo, so a move made together with the 이정표 is not lost.
import { SERIES_BATCH_PREFIX, isSeriesOp, type TuAnchorSeries } from '../model/anchor-series';
import type { TuOp, TuOpResult } from '../model/ops';
import { readBase, readDueBase } from '../model/task-base';
import type { TuTask } from '../model/types';
import type { Queued, Snapshot } from './idb';

/**
 * undo: a 되돌리기 (it names what it takes back: stage3.undo, undoOf) refused that way goes whole: part of an undo is no undo.
 * The server kept another device's later change (a record on a round included, Codex r1 FIX 1), so the notice says that.
 */
export type SeriesSplit = { related: Set<string>; anchorId: string; stale: boolean; undo: boolean; rest: TuOp[]; gone: TuOp[] };

const rowsOf = <T,>(s: Snapshot, kind: string): T[] => {
  const out: T[] = [];
  for (const r of s.rows.values()) if (r.kind === kind) out.push(r.value as T);
  return out;
};

export function seriesSplit(s: Snapshot, q: Pick<Queued, 'ops'>, failed: TuOpResult | undefined): SeriesSplit | null {
  if (failed?.result !== 'rejected' || failed.reason !== 'exists') return null;
  const series = rowsOf<TuAnchorSeries>(s, 'anchorSeries');
  if (!series.length) return null;
  const own = q.ops.filter(isSeriesOp);
  const anchors: string[] = [], related = new Set<string>();
  const add = (id: string | null | undefined, anchor = false) => { if (!id) return; related.add(id); if (anchor && !anchors.includes(id)) anchors.push(id); };
  // The rule's own repeat ops go too: the projection it took away (deleted under a series-redo batch, or stopped and kept in
  // ext.past) is not on the series row this device already rewrote, and sent alone it would delete a repeat another
  // device's record is on.
  const past = (ext: unknown) => { const p = (ext as { past?: unknown } | null)?.past; return Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string') : []; };
  for (const op of own) {
    related.add(op.id);
    const row = series.find(x => x.id === op.id);
    if (op.kind === 'series.put') { add(op.row.anchor_task_id, true); add(op.row.projection_id); past(op.row.ext).forEach(id => add(id)); }
    add(row?.anchor_task_id, true); add(row?.projection_id); past(row?.ext).forEach(id => add(id));
  }
  for (const op of q.ops) if (op.kind === 'repeat.delete' && op.deleteBatch.startsWith(SERIES_BATCH_PREFIX)) add(op.id);
  const stale = !own.length;
  if (stale) for (const op of q.ops)
    if (op.kind === 'task.move' && series.some(x => !x.deleted_at && x.anchor_task_id === op.id)) add(op.id, true);
  if (!anchors.length) return null;
  // The tasks that count from those 이정표 (their dates moved with them in this command).
  const tasks = rowsOf<TuTask>(s, 'task');
  for (let grew = true; grew;) {
    grew = false;
    for (const t of tasks) {
      if (related.has(t.id)) continue;
      const b = readBase(t.own_values)?.id, d = readDueBase(t.own_values)?.id;
      if (b && related.has(b) || d && related.has(d)) { related.add(t.id); grew = true; }
    }
  }
  const undo = q.ops.some(op => op.kind === 'stage3.undo' || typeof (op as { undoOf?: unknown }).undoOf === 'string');
  if (undo) return { related, anchorId: anchors[0], stale, undo, rest: [], gone: [...q.ops] };
  const rest = q.ops.filter(op => !related.has(op.id)), gone = q.ops.filter(op => related.has(op.id));
  return { related, anchorId: anchors[0], stale, undo, rest, gone };
}

type Entry = Snapshot['meta']['undo'][number];
/** The command's undo entry without the part that went, its other ops renamed to the opIds they are sent again under. */
export function keepUndoPart(s: Snapshot, firstOpId: string | undefined, related: ReadonlySet<string>, renamed: ReadonlyMap<string, string>) {
  if (firstOpId === undefined) return;
  const at = s.meta.undo.findIndex(e => e.firstOpId === firstOpId);
  if (at < 0) return;
  const e = s.meta.undo[at];
  const re = <T extends { opId: string }>(list: T[] | undefined) => list?.flatMap(x => renamed.has(x.opId) ? [{ ...x, opId: renamed.get(x.opId)! }] : []);
  const ops = e.ops.filter(b => !related.has(b.id)).map(b => {
    const undoOf = (b as { undoOf?: unknown }).undoOf;
    return typeof undoOf === 'string' && renamed.has(undoOf) ? { ...b, undoOf: renamed.get(undoOf)! } as TuOp : b;
  });
  if (!ops.length) { s.meta.undo = s.meta.undo.filter((_, i) => i !== at); return; }
  const { move, ...head } = e;
  const next: Entry = { ...head, ops, ...(move && renamed.has(move.id) ? { move: { ...move, id: renamed.get(move.id)! } } : {}),
    ...(e.s3 ? { s3: re(e.s3) } : {}), ...(e.progress ? { progress: re(e.progress) } : {}),
    ...(e.resolutions ? { resolutions: re(e.resolutions) } : {}), ...(e.ongoing ? { ongoing: re(e.ongoing) } : {}),
    ...(e.moves ? { moves: e.moves.flatMap(m => renamed.has(m.id) ? [{ ...m, id: renamed.get(m.id)! }] : []) } : {}) };
  s.meta.undo = s.meta.undo.map((x, i) => (i === at ? next : x));
}

/** opIds of the part that went (send-watch and confirmed-done read them as refused); the last 500. */
export function rememberRefused(s: Snapshot, ops: readonly TuOp[]) {
  const ids = [...(s.meta.refused ?? []), ...ops.map(op => op.opId)];
  s.meta.refused = ids.slice(-500);
}
