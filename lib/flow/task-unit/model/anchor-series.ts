// 날짜 미정 일정 보관 (6번, 12/7; Codex 설계 inbox/codex-item6-design-20261206-2140.md, 시안 next14d v6 A).
// A repeat that counts from an 이정표 (기준 날) keeps its rule here, on the server, while the 이정표 has no date, and keeps it
// after: one row per series in tu_anchor_series_v1 (SQL flowme_private.tu_anchor_series_op_v1,
// supabase/migrations/20261207130000_flowme_tu_anchor_series_v1.sql). The repeat the screens show (its projection, an ordinary
// tu_repeats_v1 row) is made from it when the 이정표 gets a date and made again when the date changes
// (compute/anchor-series-rule.ts). Old apps never see this family (wire knownRows) and read the projection as any repeat.
import type { TuDecision, TuDecisionContext } from './conflict';
import { newOpId } from './ids';
import type { TuRepeatDraft } from './stage3';
import type { TuJson, TuJsonObject, TuMark } from './types';

/**
 * Deploy gate (T0 DB → T1 read → T3 write), as 시간 조각:
 * - false: read-only (createTuStore refuses series commands; Flow put and the rule fall back to the old dateless task).
 * - true: an 이정표 with no date keeps its repeats as series; dates project them.
 * Turning it off stops new series; stored rows stay readable. The table is never dropped.
 */
export const ANCHOR_SERIES_WRITE: boolean = true;

export type TuSeriesUnit = 'day' | 'week' | 'month' | 'monthday';
/** A span end counted from the 이정표: days, or months then days (flow/types FlowOffset). */
export type TuSeriesOffset = number | { months: number; days: number; first?: true };
/** What the projection repeats: a repeat draft without its days (start_date, ends) and folder. */
export type TuSeriesDefinition = Omit<TuRepeatDraft, 'start_date' | 'ends' | 'folder_id'>;
export type TuAnchorSeriesDraft = {
  folder_id: string | null;
  /**
   * The 이정표 it counts from (FLOW-A2-SPEC 2-1). It stays while that 이정표 is deleted with no date ('기준 날이 지워졌어요 ·
   * 날짜 정하기 ›': 날짜 정하기 brings that 이정표 back, or makes it again from anchor_title once the trash was emptied).
   */
  anchor_task_id: string | null;
  /** The 이정표's name, kept so 날짜 정하기 can make it again under the same name after the trash was emptied. */
  anchor_title: string;
  start_unit: TuSeriesUnit; start_offset: number;
  /** At most one end: a count, or an end counted from the 이정표. None: no end. The stored rule is never shortened. */
  end_count: number | null; until_offset: TuSeriesOffset | null;
  definition: TuSeriesDefinition;
  /** The repeat showing it now; null while it waits (or when every round counted from the date is past). */
  projection_id: string | null;
  /** {import_id} for a Flow import (its undo takes the series too); null otherwise. */
  origin: TuJson;
  /** past: the repeats that showed it before (their done and skipped rounds count against end_count). */
  ext: TuJsonObject;
};
export type TuAnchorSeries = TuAnchorSeriesDraft & {
  id: string; seq: number; at_ms: number; device_id: string;
  created_at: string; updated_at: string; deleted_at: string | null; delete_batch: string | null;
};
type Head = { opId: string; id: string; at: number };
export type TuSeriesPut = Head & { kind: 'series.put'; base: number; row: TuAnchorSeriesDraft };
export type TuSeriesDelete = Head & { kind: 'series.delete'; base: number; deleteBatch: string };
export type TuSeriesRestore = Head & { kind: 'series.restore'; deleteBatch: string };
export type TuSeriesOp = TuSeriesPut | TuSeriesDelete | TuSeriesRestore;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const SERIES_ID = new RegExp('^series-' + UUID + '$');
export const isSeriesOp = (op: { kind: string }): op is TuSeriesOp => op.kind.startsWith('series.');
/** The repeat.delete batch of a projection the rule takes away: never listed in the trash (compute/trash showDeletedRepeat). */
export const SERIES_BATCH_PREFIX = 'series-redo:';
/** FLOW-A2-SPEC 2-1 규칙 12: the 5,000 repeats an account may hold are counted by rule rows (a series and its repeat once). */
export const SERIES_LIMIT = 5000;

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
 * The optimistic (and memory-server) decision; the same answers as tu_anchor_series_op_v1:
 * put → base 0 makes the row (an id in use, even deleted, is 'exists'); otherwise base is the seq the writer read, and a
 *   newer change from another device is 'exists' (the command fails whole, nothing changes). The 이정표 and the projection
 *   must be live rows. A projection the put lets go of must not be a deleted repeat that holds a record (a round's done,
 *   skip, memo, record note or time block): 'exists', so neither a date change nor an undo ever hides another device's
 *   records; such a projection is stopped instead (compute/anchor-series-rule).
 * delete → a tombstone with its batch (a deleted projection's batch, so the trash brings both back); restore → back.
 */
export function anchorSeriesDecision(op: TuSeriesOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision {
  if (!SERIES_ID.test(op.id)) return { result: 'rejected', reason: 'id' };
  const prior = ctx.getS3?.('anchorSeries', op.id);
  const stale = (base: number) => !!prior && prior.seq > base && prior.device_id !== mark.d;
  const write = (row: TuAnchorSeries): TuDecision => ({ result: 'applied', s3: [{ kind: 'anchorSeries', key: op.id, row }] });
  const touch = { seq: mark.s, at_ms: mark.t, device_id: mark.d, updated_at: stamp };
  if (op.kind === 'series.restore') {
    if (!prior) return { result: 'rejected', reason: 'missing' };
    if (!prior.deleted_at || prior.delete_batch !== op.deleteBatch) return { result: 'noop' };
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
  if (r.folder_id && ctx.getFolder?.(r.folder_id)?.deleted_at !== null) return { result: 'rejected', reason: 'folder-missing' };
  if (r.end_count !== null && r.until_offset !== null) return { result: 'rejected', reason: 'shape' };
  // A new or changed 이정표 must be a live task; an unchanged one may be deleted (기준 날이 지워졌어요) or gone from the trash.
  if (r.anchor_task_id && r.anchor_task_id !== prior?.anchor_task_id) {
    const t = ctx.getTask?.(r.anchor_task_id); if (!t || t.deleted_at) return { result: 'rejected', reason: 'missing' };
  }
  if (r.projection_id) { const p = ctx.getS3?.('repeat', r.projection_id); if (!p || p.deleted_at) return { result: 'rejected', reason: 'missing' }; }
  const dropped = prior?.projection_id && prior.projection_id !== r.projection_id ? ctx.getS3?.('repeat', prior.projection_id) : undefined;
  if (dropped?.deleted_at && ctx.hasRepeatRecords?.(dropped.id)) return { result: 'rejected', reason: 'exists' };
  // Codex r1 FIX 7: placed again with the rounds done or skipped the writer counted (ext.done); another device's since → 'exists'.
  if (prior && prior.projection_id !== r.projection_id && typeof r.ext.done === 'number' && ctx.seriesDone &&
    ctx.seriesDone([...new Set([...seriesPast(r), ...(prior.projection_id ? [prior.projection_id] : [])])]) !== r.ext.done) return { result: 'rejected', reason: 'exists' };
  // 규칙 12 (Codex r1 FIX 17): 5,000 live series rows an account.
  if (!prior && (ctx.liveSeriesCount?.() ?? 0) >= SERIES_LIMIT) return { result: 'rejected', reason: 'limit' };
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
