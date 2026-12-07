// 날짜 미정 일정 보관 (6번, 12/7): the series rule, loaded apart from the first load (store/series-rule.ts, as the link rule).
// Every command passes the store's commit; when it moves or deletes an 이정표 a series counts from, or deletes, restores or
// splits a series' repeat, this adds the ops that keep the series and the repeat the screens show (its projection) in step,
// in the same command (one undo, all or nothing on the server):
// - 이정표 gets a date or a new one → the projection is made again from the rule (see seriesSchedule); 날짜 지우기 → it goes
//   and the series waits again ('시험 날을 정하면 시작해요').
// - 이정표 deleted → the projection goes and the series stays, with no 이정표 ('기준 날이 지워졌어요 · 날짜 정하기 ›'): it is
//   on no 오늘 list and never 밀린 일 until a start is picked (seriesPickOps). Undo brings back the 이정표 and the link.
// - a projection with a record (a round's done, skip, memo, record note or time block) is stopped from today, never deleted,
//   so no record is hidden; an untouched one is deleted (a batch the trash does not list).
// - a projection the user deletes, restores or splits ('이후 바꾸기') takes its series along.
// A series whose projection the user stopped (그만하기) is over: the rule leaves it.
import { addDays, daysBetween } from './dates';
import { newCmdId, newOpId, newRepeatId } from '../model/ids';
import { SERIES_BATCH_PREFIX, seriesDraftOf, type TuAnchorSeries, type TuAnchorSeriesDraft } from '../model/anchor-series';
import type { TuOp } from '../model/ops';
import type { TuRepeat, TuRepeatDraft, TuRepeatEnd } from '../model/stage3';
import type { TuTask } from '../model/types';
import { nextOccurrence, occurrencesBetween, periodOnlyStart } from '../repeat/engine';
import { offsetDate, stepStart, weekSpan } from '../flow/projection';
import type { FlowStep } from '../flow/types';

export type SeriesSchedule = { start_date: string; ends: TuRepeatEnd };
type Def = Pick<TuAnchorSeriesDraft, 'start_unit' | 'start_offset' | 'end_count' | 'until_offset' | 'fixed_start' | 'fixed_until'> & { definition: Pick<TuRepeatDraft, 'rule'> };

/** As a Flow step, for the placement the import uses (flow/projection stepStart, weekSpan). */
const asStep = (s: Def): Pick<FlowStep, 'when' | 'repeat'> => ({
  when: { unit: s.start_unit, offset: s.start_offset },
  repeat: { rule: s.definition.rule, untilOffset: s.until_offset, count: s.end_count },
});

/**
 * The days a series runs from its 이정표's date (or from its picked start), as the import places a step (take-v14 seriesOf):
 * the start counted from the date (days, weeks, months, the same day of a month with the month end kept: 1/31 + 1달 → 2/28),
 * the end counted from the date or a count; "매주 안에" spans run their weeks. A start already past (12/7 초안 규칙) starts
 * on the first round from `today` with only the rounds left; past rounds are not made (no 밀린 일). Null: no round left.
 */
export function seriesSchedule(s: Def, anchorDate: string | null, today: string): SeriesSchedule | null {
  const rule = s.definition.rule;
  let start: string | null, end: string | null = null, count = s.end_count;
  if (s.fixed_start) { start = s.fixed_start; end = s.fixed_until; }
  else {
    if (!anchorDate) return null;
    const step = asStep(s), weeks = weekSpan(step, anchorDate);
    if (weeks) { if (!weeks.length) return null; start = weeks[0]; count = weeks.length; }
    else {
      start = stepStart(step, anchorDate);
      if (s.until_offset !== null) end = offsetDate(anchorDate, s.until_offset);
    }
  }
  if (!start || end !== null && end < start) return null;
  const ends = (): TuRepeatEnd => (end ? { kind: 'until', date: end } : count ? { kind: 'count', count } : { kind: 'none' });
  const plan = { rule, start_date: start, ends: ends(), stopped_on: null, deleted_at: null };
  if (nextOccurrence(plan, start) === null) return null;
  if (start < today) {
    const from = rule.period_only ? periodOnlyStart(rule, today) : nextOccurrence(plan, today);
    if (!from) return null;
    if (count && !end) {
      count -= from > start ? occurrencesBetween(plan, start, addDays(from, -1)).length : 0;
      if (count <= 0) return null;
    }
    start = from;
    if (end !== null && end < start) return null;
  }
  return { start_date: start, ends: ends() };
}

/** The projection's repeat draft: the series' definition on its days. */
export function seriesRepeatDraft(s: Pick<TuAnchorSeriesDraft, 'definition' | 'folder_id'>, at: SeriesSchedule): TuRepeatDraft {
  return { ...s.definition, folder_id: s.folder_id, start_date: at.start_date, ends: at.ends };
}

export type SeriesRuleData = {
  getTask(id: string): Pick<TuTask, 'title' | 'deleted_at'> | undefined;
  series: readonly TuAnchorSeries[];
  getRepeat(id: string): TuRepeat | undefined;
  /** The last day this repeat holds a live round row, record note or time block on; null when none. */
  lastRecord(repeatId: string): string | null;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Where a projection with records ends: the day after its last record, today at the earliest. Its rounds before stay
 * (every record shows where it was made); the new projection takes over from there.
 */
const boundaryOf = (p: TuRepeat | undefined, data: SeriesRuleData, today: string): string => {
  const last = p ? data.lastRecord(p.id) : null;
  return last && addDays(last, 1) > today ? addDays(last, 1) : today;
};
/** The ops that take a projection away: stopped at boundaryOf when it holds a record, else deleted. */
function dropOps(p: TuRepeat | undefined, data: SeriesRuleData, today: string, at: number): TuOp[] {
  if (!p) return [];
  const head = { id: p.id, at, opId: newOpId() };
  if (data.lastRecord(p.id) === null) return [{ ...head, kind: 'repeat.delete', base: p.seq, deleteBatch: SERIES_BATCH_PREFIX + newCmdId() }];
  const day = boundaryOf(p, data, today);
  if (day <= p.start_date || p.ends.kind === 'until' && p.ends.date < day) return [];
  return [{ ...head, kind: 'repeat.stop', base: p.seq, day }];
}
const putOp = (s: TuAnchorSeries, change: Partial<TuAnchorSeriesDraft>, at: number): TuOp =>
  ({ kind: 'series.put', id: s.id, at, opId: newOpId(), base: s.seq, row: { ...seriesDraftOf(s), ...change } });

/** The projection, made again for these days (or taken away with none), and the series pointing at it. */
function reproject(s: TuAnchorSeries, live: TuRepeat | undefined, at: SeriesSchedule | null, change: Partial<TuAnchorSeriesDraft>,
  data: SeriesRuleData, today: string, now: number): TuOp[] {
  const ops = dropOps(live, data, today, now);
  let projection: string | null = null;
  if (at) {
    projection = newRepeatId();
    ops.push({ kind: 'repeat.put', id: projection, at: now, opId: newOpId(), row: seriesRepeatDraft({ ...s, ...change }, at) });
  }
  ops.push(putOp(s, { ...change, projection_id: projection }, now));
  return ops;
}

export function seriesRuleOps(planned: readonly TuOp[], data: SeriesRuleData, today: string, now = Date.now()): TuOp[] {
  if (!data.series.length) return [];
  const dates = new Map<string, string | null>(), gone = new Set<string>(), mentioned = new Set(planned.map(op => op.id));
  for (const op of planned) {
    if (op.kind === 'task.move') dates.set(op.id, op.to.do_unit === 'none' ? null : op.to.do_date);
    else if (op.kind === 'task.delete') gone.add(op.id);
  }
  const out: TuOp[] = [];
  const done = new Set<string>();
  const byProjection = (id: string, deleted: boolean) => data.series.find(s => s.projection_id === id && !!s.deleted_at === deleted && !mentioned.has(s.id));
  for (const op of planned) {
    if (op.kind === 'repeat.delete' && !op.deleteBatch.startsWith(SERIES_BATCH_PREFIX)) {
      const s = byProjection(op.id, false);
      if (s) { done.add(s.id); out.push({ kind: 'series.delete', id: s.id, at: now, opId: newOpId(), base: s.seq, deleteBatch: op.deleteBatch }); }
    } else if (op.kind === 'repeat.restore') {
      const s = byProjection(op.id, true);
      if (s?.delete_batch) { done.add(s.id); out.push({ kind: 'series.restore', id: s.id, at: now, opId: newOpId(), deleteBatch: s.delete_batch }); }
    } else if (op.kind === 'repeat.split') {
      const s = byProjection(op.id, false);
      if (s) {
        done.add(s.id);
        const { start_date: _s, ends: _e, folder_id: _f, ...definition } = op.row;
        out.push(putOp(s, { projection_id: op.newId, definition }, now));
      }
    }
  }
  for (const s of data.series) {
    const a = s.anchor_task_id;
    if (s.deleted_at || !a || done.has(s.id) || mentioned.has(s.id) || !dates.has(a) && !gone.has(a)) continue;
    const p = s.projection_id ? data.getRepeat(s.projection_id) : undefined;
    const live = p && !p.deleted_at ? p : undefined;
    if (live?.stopped_on) continue;
    if (gone.has(a)) {
      const title = data.getTask(a)?.title;
      out.push(...reproject(s, live, null, { anchor_task_id: null, ext: { ...s.ext, ...(title ? { lost_anchor: title } : {}) } }, data, today, now));
      continue;
    }
    // A projection with records keeps its rounds up to its last record; the rule counts the rest from the day after.
    const at = seriesSchedule(s, dates.get(a) ?? null, boundaryOf(live, data, today));
    if (!live && !at) continue;
    if (live && at && live.start_date === at.start_date && same(live.ends, at.ends)) continue;
    out.push(...reproject(s, live, at, {}, data, today, now));
  }
  return out;
}

/**
 * 날짜 정하기 on a series with no 이정표 ('기준 날이 지워졌어요'): it starts on `day` and keeps its length (a count, or its
 * span from start to end as the rule counted it), then shows from that day.
 */
export function seriesPickOps(s: TuAnchorSeries, day: string, data: SeriesRuleData, today: string, now = Date.now()): TuOp[] {
  let fixed_until: string | null = s.fixed_until;
  if (s.until_offset !== null) {
    const probe = seriesSchedule({ ...s, fixed_start: null, fixed_until: null }, day, '0001-01-01');
    fixed_until = probe?.ends.kind === 'until' ? addDays(day, daysBetween(probe.start_date, probe.ends.date)) : null;
  } else if (s.fixed_start && s.fixed_until) fixed_until = addDays(day, daysBetween(s.fixed_start, s.fixed_until));
  const change: Partial<TuAnchorSeriesDraft> = { anchor_task_id: null, fixed_start: day, fixed_until, until_offset: null };
  const p = s.projection_id ? data.getRepeat(s.projection_id) : undefined;
  const live = p && !p.deleted_at ? p : undefined;
  return reproject(s, live, seriesSchedule({ ...s, ...change } as Def, null, boundaryOf(live, data, today)), change, data, today, now);
}
