// 날짜 미정 일정 보관: the series decision and its undo, apart from the first load (G-02, Codex r2 P2). The store gets them
// with the series rule (store/series-rule loadSeriesRule → compute/anchor-series-rule); the memory server imports them as
// they are (server/memory-backend). Before they are in, a series op changes nothing on this device and the server's answer
// brings its rows (model/anchor-series seriesOps).
import type { TuDecision, TuDecisionContext } from './conflict';
import { newOpId } from './ids';
import type { TuMark } from './types';
import { SERIES_LIMIT, setSeriesOps, type TuAnchorSeries, type TuAnchorSeriesDraft, type TuSeriesOp } from './anchor-series';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const SERIES_ID = new RegExp('^series-' + UUID + '$');
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const seriesDraftOf = (r: TuAnchorSeries): TuAnchorSeriesDraft => ({
  folder_id: r.folder_id, anchor_task_id: r.anchor_task_id, anchor_title: r.anchor_title, start_unit: r.start_unit,
  start_offset: r.start_offset, end_count: r.end_count, until_offset: r.until_offset,
  definition: r.definition, projection_id: r.projection_id, origin: r.origin, ext: r.ext,
});
/** The earlier projections a series keeps in ext.past (their records count against its rounds). */
export const seriesPast = (r: Pick<TuAnchorSeriesDraft, 'ext'>): string[] =>
  Array.isArray(r.ext.past) ? r.ext.past.filter((x): x is string => typeof x === 'string') : [];

/**
 * 규칙 12, one count everywhere (Codex r1 FIX 17, r3 rule 7): the rules an account holds are its live repeats and its live
 * series with no live repeat showing them (a placed series and its repeat count once). Deleted rows never count. Creating
 * a series, a Flow import and a restore check it the same way; SQL tu_anchor_series_op_v1 counts alike.
 */
export function activeRuleCount(repeats: Iterable<{ id: string; deleted_at: string | null }>,
  series: Iterable<{ deleted_at: string | null; projection_id: string | null }>): number {
  let n = 0;
  const live = new Set<string>();
  for (const r of repeats) if (!r.deleted_at) { n++; live.add(r.id); }
  for (const s of series) if (!s.deleted_at && !(s.projection_id && live.has(s.projection_id))) n++;
  return n;
}

/**
 * The optimistic (and memory-server) decision; the same answers as tu_anchor_series_op_v1:
 * put → base 0 makes the row (an id in use, even deleted, is 'exists'); otherwise base is the seq the writer read, and a
 *   newer change from another device is 'exists' (the command fails whole, nothing changes). r5 rule 2 (Codex r4 P0-04): a
 *   put keeps the folder and the 이정표 the series was made with ('shape' otherwise). The 이정표 of a new series and the
 *   projection must be live rows. A projection the put lets go of must not be a deleted repeat that holds a record (a round's done,
 *   skip, memo, record note or time block): 'exists', so neither a date change nor an undo ever hides another device's
 *   records; such a projection is stopped instead (compute/anchor-series-rule).
 * delete → a tombstone with its batch (a deleted projection's batch, so the trash brings both back); restore → back.
 * A new row or a restore that adds a waiting rule past SERIES_LIMIT active rules is 'limit' (activeRuleCount).
 */
export function anchorSeriesDecision(op: TuSeriesOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision {
  if (!SERIES_ID.test(op.id)) return { result: 'rejected', reason: 'id' };
  const prior = ctx.getS3?.('anchorSeries', op.id);
  const stale = (base: number) => !!prior && prior.seq > base && prior.device_id !== mark.d;
  const write = (row: TuAnchorSeries): TuDecision => ({ result: 'applied', s3: [{ kind: 'anchorSeries', key: op.id, row }] });
  const touch = { seq: mark.s, at_ms: mark.t, device_id: mark.d, updated_at: stamp };
  // 규칙 12 (r3 rule 7): a rule this op adds past SERIES_LIMIT active rules. The count is read before the op and already
  // holds a repeat an earlier op of the command made or restored; a series with a live repeat adds nothing more.
  const shown = (id: string | null) => { const p = id ? ctx.getS3?.('repeat', id) : undefined; return !!p && !p.deleted_at; };
  const over = (projection: string | null) => (ctx.activeRuleCount?.() ?? 0) + (shown(projection) ? 0 : 1) > SERIES_LIMIT;
  if (op.kind === 'series.restore') {
    if (!prior) return { result: 'rejected', reason: 'missing' };
    if (!prior.deleted_at || prior.delete_batch !== op.deleteBatch) return { result: 'noop' };
    if (!shown(prior.projection_id) && over(null)) return { result: 'rejected', reason: 'limit' };
    return write({ ...prior, ...touch, deleted_at: null, delete_batch: null });
  }
  if (op.kind === 'series.delete') {
    if (!prior) return { result: 'rejected', reason: 'missing' };
    if (prior.deleted_at) return { result: 'noop' };
    if (stale(op.base)) return { result: 'rejected', reason: 'exists' };
    return write({ ...prior, ...touch, deleted_at: stamp, delete_batch: op.deleteBatch });
  }
  const r = op.row;
  if (prior ? prior.deleted_at || stale(op.base) : op.base !== 0 && !ctx.optimistic) return { result: 'rejected', reason: 'exists' };
  if (prior && (prior.folder_id !== r.folder_id || prior.anchor_task_id !== r.anchor_task_id)) return { result: 'rejected', reason: 'shape' };
  if (r.folder_id && ctx.getFolder?.(r.folder_id)?.deleted_at !== null) return { result: 'rejected', reason: 'folder-missing' };
  if (r.end_count !== null && r.until_offset !== null) return { result: 'rejected', reason: 'shape' };
  // A new series counts from a live task (r5 rule 1: the server keeps it live while the series is, server/memory-backend seriesGuard).
  if (r.anchor_task_id && !prior) {
    const t = ctx.getTask?.(r.anchor_task_id); if (!t || t.deleted_at) return { result: 'rejected', reason: 'missing' };
  }
  if (r.projection_id) { const p = ctx.getS3?.('repeat', r.projection_id); if (!p || p.deleted_at) return { result: 'rejected', reason: 'missing' }; }
  const dropped = prior?.projection_id && prior.projection_id !== r.projection_id ? ctx.getS3?.('repeat', prior.projection_id) : undefined;
  // r2 P1-1 (Codex FIX 9; SQL tu_anchor_series_op_v1): the repeat a move lets go of keeps its records only live and in the
  // series' past list (anchor-series-rule reproject). A writer that had not read one of them (deleted it, or left it out of
  // the list) is refused whole; its device reads the records and places it again (held, then 다시 시도).
  if (dropped && ctx.hasRepeatRecords?.(dropped.id) && (dropped.deleted_at || !seriesPast(r).includes(dropped.id))) return { result: 'rejected', reason: 'exists' };
  // Codex r1 FIX 7: placed again with the rounds done or skipped the writer counted (ext.done); another device's since → 'exists'.
  if (prior && prior.projection_id !== r.projection_id && typeof r.ext.done === 'number' && ctx.seriesDone &&
    ctx.seriesDone([...new Set([...seriesPast(r), ...(prior.projection_id ? [prior.projection_id] : [])])]) !== r.ext.done) return { result: 'rejected', reason: 'exists' };
  // A new series adds one rule: itself while it waits, or the repeat this command made for it.
  if (!prior && over(r.projection_id)) return { result: 'rejected', reason: 'limit' };
  if (prior && same(seriesDraftOf(prior), r)) return { result: 'noop' };
  return write({ ...r, id: op.id, ...touch, created_at: prior?.created_at ?? stamp, deleted_at: null, delete_batch: null });
}

/**
 * The op that takes one series op back (undo.ts): a put goes back to the earlier row, or deletes the row it made; a delete
 * restores; a restore deletes again. The store sends these after the command's other undo ops (undo.ts), so the
 * projection change is already back when the put checks it.
 */
export function anchorSeriesInverse(op: TuSeriesOp, prior: TuAnchorSeries | undefined, now: number): TuSeriesOp | undefined {
  const head = { id: op.id, at: now, opId: newOpId() };
  if (op.kind === 'series.put') {
    if (!prior || prior.deleted_at) return { ...head, kind: 'series.delete', base: 0, deleteBatch: 'undo:' + op.opId };
    // The count an earlier placement read (ext.done) is no claim about the rounds now: the undo goes without it.
    const { done: _done, ...ext } = prior.ext;
    return { ...head, kind: 'series.put', base: prior.seq, row: { ...seriesDraftOf(prior), ext } };
  }
  if (!prior) return undefined;
  if (op.kind === 'series.delete') return prior.deleted_at ? undefined : { ...head, kind: 'series.restore', deleteBatch: op.deleteBatch };
  return prior.deleted_at ? { ...head, kind: 'series.delete', base: prior.seq, deleteBatch: prior.delete_batch ?? 'undo:' + op.opId } : undefined;
}

setSeriesOps({ decide: anchorSeriesDecision, inverse: anchorSeriesInverse });
