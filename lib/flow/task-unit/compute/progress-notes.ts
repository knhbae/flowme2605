// Pure calculations for progress timelines (오늘 자세히 · 반복 자세히) and folder per-task progress entries.
// Reads existing values and ext.rec_values.note; works identically whether PROGRESS_NOTES_WRITE is false or true.
import { isTuDate } from './dates';
import { amountText, type Goal } from './record-kind';
import { slashDay } from './today-d4';
import { readRecordNote } from '../model/record-extra';
import { readGoal } from '../model/task-extra';
import type { TuDayRecord, TuOccurrence, TuRepeat, TuTask } from '../model/types';

export const DETAIL_TIMELINE_PHONE_LIMIT = 3;
export const DETAIL_TIMELINE_PC_LIMIT = 5;
export const FOLDER_HISTORY_ENTRY_LIMIT = 2;

export type ProgressTimelineEntry = {
  day: string;
  dayLabel: string;
  valueLabel: string;
  note: string | null;
  part: boolean;
};

const round = (v: number) => Math.round(v * 10) / 10;

function formatPercentValue(percent: number | null, amount: number | null | undefined, part: boolean, fallbackPercent: number): string {
  const num = part && amount != null ? Math.min(100, round(amount)) : (percent ?? fallbackPercent);
  return `${round(num)}%${part ? ' · 여기까지' : ''}`;
}

function formatGoalValue(goal: Goal, amount: number | null | undefined, percent: number | null, part: boolean): string {
  const base = amount != null
    ? amountText({ mode: 'goal', goal, amount, period: 'task', done: false, part })
    : (percent !== null ? `${percent}%` : `0/${round(goal.target)}${goal.unit}`);
  return part ? `${base} · 여기까지` : base;
}

/** True when a day record holds an actual progress value or note (not a move-only trace row). */
export function hasDayProgressRecord(r: Pick<TuDayRecord, 'deleted_at' | 'day' | 'percent' | 'amount' | 'done_kind' | 'ext'>): boolean {
  if (r.deleted_at || !isTuDate(r.day)) return false;
  return r.percent !== null || r.amount != null || r.done_kind != null || readRecordNote(r) !== null;
}

/**
 * Date-by-date progress timeline for a normal task (newest date first).
 * Returns [] for plain check tasks with no goal, no legacy percent, and no progress records/notes.
 */
export function buildTaskProgressTimeline(
  task: Pick<TuTask, 'status' | 'percent' | 'own_values'>,
  records: readonly TuDayRecord[],
  today?: string,
): ProgressTimelineEntry[] {
  const goal = readGoal(task.own_values);
  const legacyPct = !goal && task.percent > 0 && !(task.status === 'done' && task.percent === 100);
  const relevant = records.filter(r => hasDayProgressRecord(r) && (!today || r.day <= today));
  if (!goal && !legacyPct && relevant.length === 0) return [];
  if (relevant.length === 0) return [];

  const sorted = [...relevant].sort((a, b) => b.day.localeCompare(a.day));
  const isGoalUnit = Boolean(goal && goal.unit !== '%');
  return sorted.map(r => {
    const part = r.done_kind === 'partial';
    const valueLabel = isGoalUnit
      ? formatGoalValue(goal!, r.amount, r.percent, part)
      : formatPercentValue(r.percent, r.amount, part, task.percent);
    return {
      day: r.day,
      dayLabel: slashDay(r.day),
      valueLabel,
      note: readRecordNote(r),
      part,
    };
  });
}

/** Collects every repeat id belonging to the same split lineage as `series`. */
export function repeatLineageIds(series: Pick<TuRepeat, 'id' | 'prev_repeat_id'>, allRepeats: readonly TuRepeat[]): Set<string> {
  const byId = new Map(allRepeats.map(r => [r.id, r]));
  const ids = new Set<string>([series.id]);
  // Walk backward via prev_repeat_id
  let cur: Pick<TuRepeat, 'id' | 'prev_repeat_id'> | undefined = series;
  while (cur?.prev_repeat_id && !ids.has(cur.prev_repeat_id)) {
    ids.add(cur.prev_repeat_id);
    cur = byId.get(cur.prev_repeat_id);
  }
  // Walk forward to any successors pointing into the lineage
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of allRepeats) {
      if (r.prev_repeat_id && ids.has(r.prev_repeat_id) && !ids.has(r.id)) {
        ids.add(r.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** True when an occurrence holds a progress record or note worth listing in a timeline. */
export function hasOccurrenceProgressRecord(o: Pick<TuOccurrence, 'deleted_at' | 'day' | 'status' | 'percent' | 'amount' | 'done_kind' | 'ext'>): boolean {
  if (o.deleted_at || !isTuDate(o.day) || o.status === 'detached' || o.status === 'skipped') return false;
  return o.status === 'done' || o.percent > 0 || o.amount != null || o.done_kind != null || readRecordNote(o) !== null;
}

/**
 * Date-by-date progress timeline for a repeat series and its split lineage (newest day first).
 * Reads notes strictly from `occurrence.ext.rec_values.note`, keeping repeat `memo` separate.
 * Returns [] for plain check repeats with no progress/goal records and no progress notes.
 */
export function buildRepeatProgressTimeline(
  series: TuRepeat,
  allRepeats: readonly TuRepeat[],
  occurrences: readonly TuOccurrence[],
  today?: string,
): ProgressTimelineEntry[] {
  const lineage = repeatLineageIds(series, allRepeats);
  const byId = new Map(allRepeats.map(r => [r.id, r]));
  const matched = occurrences.filter(o => lineage.has(o.repeat_id) && hasOccurrenceProgressRecord(o) && (!today || o.day <= today));
  if (matched.length === 0) return [];

  const hasProgressKind = Boolean(series.goal)
    || matched.some(o => Boolean(byId.get(o.repeat_id)?.goal) || o.amount != null || o.done_kind != null || (o.percent > 0 && o.percent < 100) || readRecordNote(o) !== null);
  if (!hasProgressKind) return [];

  // Deduplicate by day (prefer newer seq / latest repeat if a day somehow appears across splits)
  const byDay = new Map<string, TuOccurrence>();
  for (const o of matched) {
    const prev = byDay.get(o.day);
    if (!prev || o.seq >= prev.seq) byDay.set(o.day, o);
  }
  const sorted = [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day));
  return sorted.map(o => {
    const owner = byId.get(o.repeat_id) ?? series;
    const goal = owner.goal ?? series.goal ?? null;
    const part = o.done_kind === 'partial';
    let valueLabel: string;
    if (goal && goal.unit !== '%') {
      valueLabel = formatGoalValue(goal, o.amount, o.percent, part);
    } else if (goal?.unit === '%' || (o.percent > 0 && o.percent < 100) || (o.percent === 100 && part)) {
      valueLabel = formatPercentValue(o.percent, o.amount, part, o.percent);
    } else if (o.status === 'done') {
      valueLabel = '끝냄';
    } else {
      valueLabel = `${o.percent}%`;
    }
    return {
      day: o.day,
      dayLabel: slashDay(o.day),
      valueLabel,
      note: readRecordNote(o),
      part,
    };
  });
}
