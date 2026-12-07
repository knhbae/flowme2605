// 날짜 미정 일정 보관 (6번, 12/7; Codex 설계 inbox/codex-item6-design-20261206-2140.md, 시안 next14d v6 A).
// A repeat that counts from an 이정표 (기준 날) keeps its rule here, on the server, while the 이정표 has no date, and keeps it
// after: one row per series in tu_anchor_series_v1 (SQL flowme_private.tu_anchor_series_op_v1,
// supabase/migrations/20261207130000_flowme_tu_anchor_series_v1.sql). The repeat the screens show (its projection, an ordinary
// tu_repeats_v1 row) is made from it when the 이정표 gets a date and made again when the date changes
// (compute/anchor-series-rule.ts). Old apps never see this family (wire knownRows) and read the projection as any repeat.
import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuRepeatDraft } from './stage3';
import type { TuJson, TuJsonObject, TuMark } from './types';

/**
 * What the screens offer (r4 rule 7, Codex r3 P1-11): true, '새 폴더로 넣기' keeps a repeat counted from an 이정표 as a
 * series (flows/FlowSendNewFolder). It is not a switch: whether a series may be written is the server's alone
 * (FLOWME_TU_SERIES_WRITE, server/read-gate seriesWriteOpen), for the store and for Flow imports alike, and it is never
 * closed by a rollback (r4 rule 5). The table is never dropped once written.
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

export const isSeriesOp = (op: { kind: string }): op is TuSeriesOp => op.kind.startsWith('series.');
/** The repeat.delete batch of a projection the rule takes away: never listed in the trash (compute/trash showDeletedRepeat). */
export const SERIES_BATCH_PREFIX = 'series-redo:';
/** FLOW-A2-SPEC 2-1 규칙 12: the 5,000 repeats an account may hold are counted by rule rows (a series and its repeat once). */
export const SERIES_LIMIT = 5000;

/**
 * The series decision and its undo (model/anchor-series-ops.ts) stay out of the first load (G-02): they come in with the
 * series rule (store/series-rule loadSeriesRule) or with the memory server. Until then a series op changes nothing on this
 * device (stage3-decision answers noop, undo.ts makes no undo for it) and the server's answer brings its rows; a command
 * holding one never starts before the rule is in (create-store commit).
 */
type SeriesOps = {
  decide(op: TuSeriesOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision;
  inverse(op: TuSeriesOp, prior: TuAnchorSeries | undefined, now: number): TuSeriesOp | undefined;
};
let loaded: SeriesOps | null = null;
export const setSeriesOps = (ops: SeriesOps) => { loaded = ops; };
export const seriesOps = (): SeriesOps | null => loaded;
