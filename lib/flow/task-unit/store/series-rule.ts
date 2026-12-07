// 날짜 미정 일정 보관: the series rule (compute/anchor-series-rule.ts) with the series decision and undo
// (model/anchor-series-ops.ts), loaded apart from the first load as store/link-rule (G-02). An account with a series, or a
// queued series op, loads it ahead; a command on a series' 이정표, repeat or folder, or holding a series op, waits for it, and
// if it cannot be loaded that command alone is refused with nothing changed (LINK_RULE_RETRY_TEXT).
import { isSeriesOp, type TuAnchorSeries } from '../model/anchor-series';
import type { TuOp } from '../model/ops';

type SeriesRule = typeof import('../compute/anchor-series-rule').seriesRuleFrom;
let rule: SeriesRule | null = null;
let loading: Promise<SeriesRule> | null = null;

/** An op of the command is on an 이정표 a series counts from, a series' projection or a folder holding a series. */
export const touchesSeries = (ops: readonly TuOp[], series: readonly TuAnchorSeries[]): boolean => {
  const ids = new Set<string>();
  for (const s of series) for (const id of [s.anchor_task_id, s.projection_id, s.folder_id]) if (id) ids.add(id);
  return ops.some(op => ids.has(op.id));
};
/**
 * r4 rule 2 (Codex r3 P1-09): a refused command is a series command when it holds a series op, moves an 이정표 a live series
 * counts from (an older build's, 규칙 10) or deletes a folder holding a live series (r4 rule 3). It is read once, when the
 * refusal comes, from the rows the answer brought over this device's, and kept on the held command (Held.series): such a
 * command is not shown on this device (memory-store rebuild) and waits whole in 저장 못 한 변경 for 다시 시도 or 버리기.
 * taskId: the 이정표 the notice names; own: the command holds a series op.
 */
export function seriesHold(ops: readonly TuOp[], series: readonly TuAnchorSeries[]): { taskId: string | null; own: boolean } | null {
  const own = ops.filter(isSeriesOp);
  const hit = series.find(x => !x.deleted_at && ops.some(op =>
    op.kind === 'task.move' && op.id === x.anchor_task_id || op.kind === 'folder.delete' && op.id === x.folder_id));
  if (!own.length && !hit) return null;
  const taskId = own.map(op => series.find(x => x.id === op.id)?.anchor_task_id ?? (op.kind === 'series.put' ? op.row.anchor_task_id : null))
    .find(Boolean) ?? hit?.anchor_task_id ?? null;
  return { taskId, own: own.length > 0 };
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
