// Pure calculations for progress timelines (오늘 자세히 · 반복 자세히) and folder per-task progress entries.
// Joins independent notes to dated values, with a fallback for earlier extensions; works identically whether PROGRESS_NOTES_WRITE is false or true.
import { isTuDate } from './dates';
import { amountText, type Goal } from './record-kind';
import { slashDay } from './today-d4';
import { noteFields, recordNoteLine } from '../model/record-extra';
import { readGoal } from '../model/task-extra';
import type { RecordNote, TuDayRecord, TuOccurrence, TuRepeat, TuTask } from '../model/types';
import { repeatHistory } from '../repeat/projection';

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

/**
 * Date-by-date progress timeline for a normal task (newest date first).
 * Returns [] for plain check tasks with no goal, no legacy percent, and no progress records/notes.
 */
export function buildTaskProgressTimeline(
  task: Pick<TuTask, 'id' | 'status' | 'percent' | 'own_values'>,
  records: readonly TuDayRecord[],
  today?: string,
  notes: readonly RecordNote[] = [],
): ProgressTimelineEntry[] {
  const goal = readGoal(task.own_values);
  const byDay = new Map(notes.filter(n => n.target_type === 'task' && n.target_id === task.id).map(n => [n.day, n]));
  const result = new Map<string, ProgressTimelineEntry>();
  for (const r of records) {
    if (r.task_id !== task.id || r.deleted_at || !isTuDate(r.day)) continue;
    const part = r.done_kind === 'partial';
    // 끝낼 때 한 줄 v2: the day's feel reads before its note ("힘듦 · 영수증 정리하다 30분 더 걸림").
    const note = recordNoteLine(noteFields(byDay.get(r.day), r.ext));
    if (r.percent === null && r.amount == null && !r.done_kind) {
      if (note) result.set(r.day, noteOnlyEntry(r.day, note));
      continue;
    }
    const valueLabel = goal && goal.unit !== '%'
      ? formatGoalValue(goal, r.amount, r.percent, part)
      : formatPercentValue(r.percent, r.amount, part, task.percent);
    result.set(r.day, {day:r.day,dayLabel:slashDay(r.day),valueLabel,note,part});
  }
  for (const n of byDay.values()) {
    const line = recordNoteLine(n.fields);
    if (line && !result.has(n.day)) result.set(n.day,noteOnlyEntry(n.day,line));
  }
  return [...result.values()].filter(r => !today || r.day <= today).sort((a,b) => b.day.localeCompare(a.day));
}

function noteOnlyEntry(day: string, note: string): ProgressTimelineEntry {
  return { day, dayLabel: slashDay(day), valueLabel: '', note, part: false };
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

/**
 * Date-by-date progress timeline for a repeat series and its split lineage (newest day first).
 * Reads notes by occurrence and day, including notes without an occurrence value.
 * Returns [] for plain check repeats with no progress/goal records and no progress notes.
 */
export function buildRepeatProgressTimeline(
  series: TuRepeat,
  allRepeats: readonly TuRepeat[],
  occurrences: readonly TuOccurrence[],
  today?: string,
  notes: readonly RecordNote[] = [],
): ProgressTimelineEntry[] {
  const lineage = repeatLineageIds(series, allRepeats);
  const byId = new Map(allRepeats.map(r => [r.id, r]));
  const familyNotes = notes.filter(n => n.target_type === 'repeat' && lineage.has(n.target_id) && (!today || n.day <= today));
  const key = (id: string, day: string) => id + '|' + day;
  const noteRows = new Map(familyNotes.map(n => [key(n.target_id, n.day), n]));
  const visible = occurrences.filter(o => lineage.has(o.repeat_id) && isTuDate(o.day) && !o.deleted_at && (!today || o.day <= today));
  const hidden = new Set(visible.filter(o => o.status === 'skipped' || o.status === 'detached').map(o => key(o.repeat_id, o.day)));
  const noteFor = (o: TuOccurrence) => noteFields(noteRows.get(key(o.repeat_id, o.day)), o.ext).note ?? null;
  const hasValue = (o: TuOccurrence) => o.status === 'done' || o.percent > 0 || o.amount != null || o.done_kind != null;
  const matched = visible.filter(o => !hidden.has(key(o.repeat_id, o.day)) && (hasValue(o) || noteFor(o)));
  const hasProgressKind = Boolean(series.goal) || matched.some(o => Boolean(byId.get(o.repeat_id)?.goal)
    || o.amount != null || o.done_kind != null || (o.percent > 0 && o.percent < 100) || noteFor(o));

  // Group matched occurrences by day. A single candidate is always kept (even when its repeat body was purged);
  // when multiple candidates share a day, deduplicate via the single shared repeat-occurrence selector.
  const candidatesByDay = new Map<string, TuOccurrence[]>();
  if (hasProgressKind) {
    for (const o of matched) {
      const list = candidatesByDay.get(o.day);
      if (list) list.push(o);
      else candidatesByDay.set(o.day, [o]);
    }
  }
  const reps = allRepeats.some(r => r.id === series.id) ? allRepeats : [...allRepeats, series];
  let history: ReturnType<typeof repeatHistory> | null = null;
  const byDay = new Map<string, TuOccurrence>();
  for (const [day, list] of candidatesByDay) {
    if (list.length === 1) {
      byDay.set(day, list[0]);
      continue;
    }
    history ??= repeatHistory(reps, matched, today ?? '9999-12-31');
    byDay.set(day, history.owner(series, day).occurrence ?? list[0]);
  }
  const sorted = [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day));
  const result: ProgressTimelineEntry[] = sorted.map(o => {
    const note = noteFor(o);
    if (!hasValue(o) && note) return noteOnlyEntry(o.day, note);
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
      note,
      part,
    };
  });
  const knownDays = new Set(result.map(entry => entry.day));
  for (const n of [...familyNotes].sort((a,b)=>b.seq-a.seq)) {
    if (!knownDays.has(n.day) && n.fields.note && !hidden.has(key(n.target_id, n.day))) {
      result.push(noteOnlyEntry(n.day,n.fields.note));
      knownDays.add(n.day);
    }
  }
  return result.sort((a,b)=>b.day.localeCompare(a.day));
}
