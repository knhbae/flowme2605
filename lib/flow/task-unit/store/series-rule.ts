// 날짜 미정 일정 보관: the series rule (compute/anchor-series-rule.ts) with the series decision and undo
// (model/anchor-series-ops.ts), loaded apart from the first load as store/link-rule (G-02). An account with a series, or a
// queued series op, loads it ahead; a command on a series' 이정표, repeat or folder, or holding a series op, waits for it, and
// if it cannot be loaded that command alone is refused with nothing changed (LINK_RULE_RETRY_TEXT). A refusal loads it too
// (store/sender) to read whether the refused command is a series command (seriesRefusalNow).
import { isSeriesOp, type TuAnchorSeries } from '../model/anchor-series';
import type { TuOp } from '../model/ops';

type SeriesRuleModule = typeof import('../compute/anchor-series-rule');
type SeriesRule = SeriesRuleModule['seriesRuleFrom'];
let rule: SeriesRuleModule | null = null;
let loading: Promise<SeriesRuleModule> | null = null;

/** An op of the command is on an 이정표 a series counts from, a series' projection or a folder holding a series. */
export const touchesSeries = (ops: readonly TuOp[], series: readonly TuAnchorSeries[]): boolean => {
  const ids = new Set<string>();
  for (const s of series) for (const id of [s.anchor_task_id, s.projection_id, s.folder_id]) if (id) ids.add(id);
  return ops.some(op => ids.has(op.id));
};
export const seriesRuleNow = (): SeriesRule | null => rule?.seriesRuleFrom ?? null;
export function loadSeriesRule(): Promise<SeriesRule> {
  return (loading ??= import('../compute/anchor-series-rule').then(m => (rule = m), e => { loading = null; throw e; })).then(m => m.seriesRuleFrom);
}
/**
 * r4 rule 2: the refusal read by the rule (compute/anchor-series-rule seriesRefusal). Without it (it could not be loaded) a
 * refused command is a series command when it holds a series op.
 */
export const seriesRefusalNow: SeriesRuleModule['seriesRefusal'] = (ops, local, rows, failed) =>
  rule ? rule.seriesRefusal(ops, local, rows, failed) : ops.some(isSeriesOp) ? {} : null;
/**
 * Loads it when `need` holds and it is not in: ahead (an account with a series, a queued series op) and before work that
 * reads it (sending, a refusal, 다시 시도 and 되돌리기 of a series op). A failure leaves the server's answer to show the series.
 */
export const seriesFirst = (need: boolean): Promise<void> | undefined => (need && !rule ? loadSeriesRule().then(() => {}, () => {}) : undefined);
