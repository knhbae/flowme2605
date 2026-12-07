// 날짜 미정 일정 보관: the series rule (compute/anchor-series-rule.ts), loaded apart from the first load as store/link-rule.
// Only an account with a series loads it; before it has loaded, only a command on a series' 이정표 or repeat waits for it,
// and if it cannot be loaded that command alone is refused with nothing changed (LINK_RULE_RETRY_TEXT).
import type { TuAnchorSeries } from '../model/anchor-series';
import type { TuOp } from '../model/ops';
import type { SeriesRuleData } from '../compute/anchor-series-rule';

type SeriesRule = (planned: readonly TuOp[], data: SeriesRuleData, today: string, at?: number) => TuOp[];
let rule: SeriesRule | null = null;
let loading: Promise<SeriesRule> | null = null;

/** An op of the command is on an 이정표 a series counts from, or on a series' projection. */
export const touchesSeries = (ops: readonly TuOp[], series: readonly TuAnchorSeries[]): boolean => {
  const ids = new Set<string>();
  for (const s of series) { if (s.anchor_task_id) ids.add(s.anchor_task_id); if (s.projection_id) ids.add(s.projection_id); }
  return ops.some(op => ids.has(op.id));
};
export const seriesRuleNow = (): SeriesRule | null => rule;
export function loadSeriesRule(): Promise<SeriesRule> {
  return loading ??= import('../compute/anchor-series-rule').then(m => (rule = m.seriesRuleOps), e => { loading = null; throw e; });
}
