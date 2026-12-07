// 날짜 미정 일정 보관: the series rule (compute/anchor-series-rule.ts), loaded apart from the first load as store/link-rule.
// Only an account with a series loads it; before it has loaded, only a command on a series' 이정표 or repeat waits for it,
// and if it cannot be loaded that command alone is refused with nothing changed (LINK_RULE_RETRY_TEXT).
import type { TuAnchorSeries } from '../model/anchor-series';
import type { TuOp } from '../model/ops';
import type { RecordNote, TuOccurrence } from '../model/stage3';
import type { TuTimeBlock } from '../model/time-blocks';
import type { TuFolder, TuRepeat, TuTask } from '../model/types';
import type { SeriesRuleData } from '../compute/anchor-series-rule';

type SeriesRule = (planned: readonly TuOp[], data: SeriesRuleData, today: string, at?: number) => TuOp[];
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
 * What a repeat holds (compute/anchor-series-rule SeriesRecords): its last record's day (a round row, record note or time
 * block), the last day a round was done, skipped or taken out as its own task (where its rounds may start again), and its
 * rounds done or skipped (Codex r1 FIX 7: a round taken out as a task is not done).
 */
export function seriesRecords(repeatId: string, occurrences: readonly TuOccurrence[],
  notes: readonly { target_type: string; target_id: string; day: string; deleted_at: string | null }[]): { last: string | null; bound: string | null; done: number } {
  let last: string | null = null, bound: string | null = null, done = 0;
  for (const o of occurrences) if (o.repeat_id === repeatId && !o.deleted_at) {
    if (!last || o.day > last) last = o.day;
    if (o.status !== 'open' && (!bound || o.day > bound)) bound = o.day;
    if (o.status === 'done' || o.status === 'skipped') done++;
  }
  for (const r of notes) if (r.target_type === 'repeat' && r.target_id === repeatId && !r.deleted_at && (!last || r.day > last)) last = r.day;
  return { last, bound, done };
}
/** What the rule reads, from the store (or its memory rows): the same reads for a commit and for the folder screen. */
export type SeriesSource = {
  getTask(id: string): TuTask | undefined; getRepeats(): readonly TuRepeat[]; getOccurrences(): readonly TuOccurrence[];
  getRecordNotes(): readonly RecordNote[]; getTimeBlocks?(): readonly TuTimeBlock[]; getAnchorSeries?(): readonly TuAnchorSeries[];
  getFolders(): readonly TuFolder[]; getTasks?(): readonly TuTask[];
};
export const seriesRuleData = (src: SeriesSource): SeriesRuleData => ({
  series: src.getAnchorSeries?.() ?? [], getTask: id => src.getTask(id), getRepeat: id => src.getRepeats().find(r => r.id === id),
  records: id => seriesRecords(id, src.getOccurrences(), [...src.getRecordNotes(), ...(src.getTimeBlocks?.() ?? [])]),
  folderBatch: id => src.getFolders().find(f => f.id === id)?.delete_batch ?? null,
  ...(src.getTasks ? { tasks: src.getTasks } : {}),
});
export const seriesRuleNow = (): SeriesRule | null => rule;
export function loadSeriesRule(): Promise<SeriesRule> {
  return loading ??= import('../compute/anchor-series-rule').then(m => (rule = m.seriesRuleOps), e => { loading = null; throw e; });
}
