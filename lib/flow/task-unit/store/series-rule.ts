// 날짜 미정 일정 보관: the series rule (compute/anchor-series-rule.ts) with the series decision and undo
// (model/anchor-series-ops.ts), loaded apart from the first load as store/link-rule (G-02). An account with a series, or a
// queued series op, loads it ahead; a command on a series' 이정표 or repeat, or holding a series op, waits for it, and if it
// cannot be loaded that command alone is refused with nothing changed (LINK_RULE_RETRY_TEXT).
import { isSeriesOp, type TuAnchorSeries } from '../model/anchor-series';
import type { TuOp } from '../model/ops';
import type { TuSyncNotice } from '../model/store-port';

type SeriesRule = typeof import('../compute/anchor-series-rule').seriesRuleFrom;
let rule: SeriesRule | null = null;
let loading: Promise<SeriesRule> | null = null;

/** An op of the command is on an 이정표 a series counts from, a series' projection or a folder holding a series (or left). */
export const touchesSeries = (ops: readonly TuOp[], series: readonly TuAnchorSeries[]): boolean => {
  const ids = new Set<string>();
  for (const s of series) {
    for (const id of [s.anchor_task_id, s.projection_id, s.folder_id]) if (id) ids.add(id);
    const d = s.ext.detachedFolder;
    if (d && typeof d === 'object' && !Array.isArray(d) && typeof d.id === 'string') ids.add(d.id);
  }
  return ops.some(op => ids.has(op.id));
};
/**
 * r3 rule 2 (Codex r2 #2, #19, r2 new P1): a command on a series (a series op, or an older build's 이정표 move that named
 * none, 규칙 10) the server refused is held whole with its own opIds, never split: its rounds are not shown on this device
 * (memory-store rebuild), the server's are, and it waits in 저장 못 한 변경 for 다시 시도 or 버리기.
 */
const anchorMove = (ops: readonly TuOp[], series: readonly TuAnchorSeries[]) =>
  ops.find(op => op.kind === 'task.move' && series.some(x => !x.deleted_at && x.anchor_task_id === op.id))?.id;
export const seriesCommand = (ops: readonly TuOp[], series: readonly TuAnchorSeries[]): boolean =>
  ops.some(isSeriesOp) || !!anchorMove(ops, series);
/** The notice of an 'exists' refusal of such a command, read from the rows the answer brought (they hold the other device's
 * series) over this device's. An undo refused that way kept another device's later change. */
export function seriesRefusal(ops: readonly TuOp[], series: readonly TuAnchorSeries[]): Omit<TuSyncNotice, 'id'> | null {
  const own = ops.filter(isSeriesOp);
  const taskId = own.map(op => series.find(x => x.id === op.id)?.anchor_task_id ?? (op.kind === 'series.put' ? op.row.anchor_task_id : null))
    .find(Boolean) ?? anchorMove(ops, series);
  if (!taskId) return null;
  if (ops.some(op => op.kind === 'stage3.undo' || typeof (op as { undoOf?: unknown }).undoOf === 'string')) return { kind: 'kept-other', taskId };
  return { kind: 'series-refused', taskId, ...(own.length ? {} : { stale: true as const }) };
}
export const seriesRuleNow = (): SeriesRule | null => rule;
export function loadSeriesRule(): Promise<SeriesRule> {
  return loading ??= import('../compute/anchor-series-rule').then(m => (rule = m.seriesRuleFrom), e => { loading = null; throw e; });
}
/**
 * Loads it when `need` holds and it is not in: ahead (an account with a series, a queued series op) and before work that
 * reads it (sending, 다시 시도 and 되돌리기 of a series op). A failure leaves the server's answer to show the series.
 */
export const seriesFirst = (need: boolean): Promise<void> | undefined => (need && !rule ? loadSeriesRule().then(() => {}, () => {}) : undefined);
