// 날짜 미정 일정 보관 (6번, 12/7; FLOW-A2-SPEC 2-1): the series rule, loaded apart from the first load (store/series-rule.ts,
// as the link rule). Every command passes the store's commit; when it touches an 이정표 a series counts from, or a series'
// repeat, this adds the ops that keep the series and the repeat the screens show (its projection) in step, in the same
// command (one undo, all or nothing on the server):
// - 이정표 gets a date, a new date, or none (규칙 1·2·6·7) → the projection is placed again by seriesPlacement; records stay.
//   Every series of that 이정표 is written in that save with the seq this device read (규칙 10): another device's newer
//   change refuses the whole save, so no round is made twice.
// - 이정표 deleted (규칙 8): with no date its series stay ('기준 날이 지워졌어요 · 날짜 정하기 ›', anchorPickOps brings it back);
//   with a date the placed repeats stay as ordinary repeats and the series go to the trash in the 이정표's delete batch, so
//   되돌리기 or the trash bring them back bound. Renamed → the name copy follows (4-2).
// - folder deleted with its tasks or restored → its series go and come back in that batch (3-4).
// - a projection the user deletes or restores takes its series along; '이후 바꾸기' keeps the series on the new repeat with its
//   content (4-2), unless it moves the start or the folder: then the series goes and an ordinary repeat stays (규칙 9).
// A series whose projection the user stopped (그만하기) is over: the rule leaves it.
import { addDays, daysBetween, periodEnd } from './dates';
import { countedWhen } from './linked-dates';
import { newCmdId, newOpId, newRepeatId, newTaskId } from '../model/ids';
import { SERIES_BATCH_PREFIX, isSeriesOp, type TuAnchorSeries, type TuAnchorSeriesDraft } from '../model/anchor-series';
// The series decision and undo come in with this chunk (G-02): importing them registers them (model/anchor-series seriesOps).
import { seriesDraftOf, seriesPast } from '../model/anchor-series-ops';
import type { TuOp } from '../model/ops';
import type { RecordNote, TuOccurrence, TuRepeat, TuRepeatDraft, TuRepeatEnd } from '../model/stage3';
import type { TuTimeBlock } from '../model/time-blocks';
import { applyGap, readBase, readDueBase } from '../model/task-base';
import { readExtra } from '../model/task-extra';
import type { TuFolder, TuTask } from '../model/types';
import { countEndLastDay, nextOccurrence, occurrenceCountThrough, occurrencesBetween, periodOnlyStart, repeatUnit } from '../repeat/engine';
import { offsetDate, stepStart, weekSpan } from '../flow/projection';
import type { FlowStep } from '../flow/types';

export type SeriesSchedule = { start_date: string; ends: TuRepeatEnd };
/**
 * at: the projection's days, null when no round is left to place. counted: the first and last day counted from the 이정표
 * ('12/1~12/7 · 날짜가 모두 지났어요'). missed: rounds not placed because their day is past ("지난 5회는 넣지 않았어요").
 */
export type SeriesPlacement = { at: SeriesSchedule | null; counted: { first: string; last: string | null } | null; missed: number };
type Def = Pick<TuAnchorSeriesDraft, 'start_unit' | 'start_offset' | 'end_count' | 'until_offset'> & { definition: Pick<TuRepeatDraft, 'rule'> };

/** As a Flow step, for the placement the import uses (flow/projection stepStart, weekSpan). */
const asStep = (s: Def): Pick<FlowStep, 'when' | 'repeat'> => ({
  when: { unit: s.start_unit, offset: s.start_offset },
  repeat: { rule: s.definition.rule, untilOffset: s.until_offset, count: s.end_count },
});
const later = (a: string, b: string) => (a > b ? a : b);

/**
 * 규칙 2 (one formula for the first date, a change and a late date): the rounds counted from the 이정표's date (the start
 * counted in days, weeks, months or the same day of a month with the month end kept, 1/31 + 1달 → 2/28; a "매주 안에" span
 * runs its weeks) that fall on `from` or after, from the front, at most (end_count − done). An end counted from the date
 * places every round from `from` to that end. The stored rule is never shortened: a later date brings every round back.
 * 규칙 5: a rule counted from the day a round was finished has no missed rounds: a past start begins on `from`.
 * from: today, or the day after the last record of the repeat being replaced when that is later (규칙 6).
 * done: rounds already done or skipped on this series' repeats.
 */
export function seriesPlacement(s: Def, anchorDate: string | null, from: string, done = 0): SeriesPlacement {
  const none = (counted: SeriesPlacement['counted'] = null, missed = 0): SeriesPlacement => ({ at: null, counted, missed });
  if (!anchorDate) return none();
  const rule = s.definition.rule, step = asStep(s), weeks = weekSpan(step, anchorDate);
  let start: string | null, end: string | null = null, count = s.end_count;
  if (weeks) { if (!weeks.length) return none(); start = weeks[0]; count = weeks.length; }
  else {
    start = stepStart(step, anchorDate);
    if (s.until_offset !== null) end = offsetDate(anchorDate, s.until_offset);
  }
  if (!start || end !== null && end < start) return none();
  const ends: TuRepeatEnd = end ? { kind: 'until', date: end } : count ? { kind: 'count', count } : { kind: 'none' };
  const plan = { rule, start_date: start, ends, stopped_on: null, deleted_at: null };
  const first = nextOccurrence(plan, start);
  if (!first) return none();
  const counted = { first, last: end ?? (count ? countEndLastDay(plan) : null) };
  if (rule.interval && rule.from !== 'plan') {
    const left = count && !end ? count - done : null;
    const begin = later(start, from);
    if (left !== null && left <= 0 || end !== null && end < begin) return none(counted);
    return { at: { start_date: begin, ends: left !== null ? { kind: 'count', count: left } : ends }, counted, missed: 0 };
  }
  // The first round still running on `from`: a "매주 안에" / "매달 안에" round is its whole week or month.
  const unit = repeatUnit(rule);
  const probe = from <= start ? start : later(start, periodOnlyStart(rule, from));
  let begin = nextOccurrence(plan, probe);
  if (begin && (periodEnd(unit, begin) ?? begin) < from) begin = nextOccurrence(plan, addDays(begin, 1));
  const before = (day: string | null) => (day && day > first ? occurrencesBetween(plan, first, addDays(day, -1)).length : 0);
  if (ends.kind !== 'count') {
    const missed = Math.max(0, (begin ? before(begin) : occurrencesBetween(plan, first, counted.last ?? first).length) - done);
    return begin ? { at: { start_date: begin, ends }, counted, missed } : none(counted, missed);
  }
  const left = ends.count - done;
  const open = begin ? occurrencesBetween(plan, begin, counted.last ?? begin).length : 0;
  const n = Math.min(open, left);
  if (n <= 0 || !begin) return none(counted, Math.max(0, left));
  return { at: { start_date: begin, ends: { kind: 'count', count: n } }, counted, missed: left - n };
}

/** The projection's repeat draft: the series' definition on its days. */
export function seriesRepeatDraft(s: Pick<TuAnchorSeriesDraft, 'definition' | 'folder_id'>, at: SeriesSchedule): TuRepeatDraft {
  return { ...s.definition, folder_id: s.folder_id, start_date: at.start_date, ends: at.ends };
}

export type SeriesRecords = {
  /** The last day this repeat holds a live round row, record note or time block on; null when none. */
  last: string | null;
  /**
   * The last day a round was done, skipped or taken out as its own task; null when none. Rounds start again after it (규칙 6);
   * a memo or a time block alone keeps its record but not its open rounds (Codex r1 FIX 7).
   */
  bound?: string | null;
  /** Its rounds done or skipped (규칙 2: 이미 끝냈거나 건너뛴 횟수); a round taken out as a task is not done. */
  done: number;
  /** Every day it holds a live round row, record note or time block on (r3 rule 6: a stop keeps the one today). */
  days?: readonly string[];
};
/** What a repeat holds (SeriesRecords), read from its round rows and the record notes and time blocks on it. */
export function seriesRecords(repeatId: string, occurrences: readonly TuOccurrence[],
  notes: readonly { target_type: string; target_id: string; day: string; deleted_at: string | null }[]): Required<SeriesRecords> {
  let last: string | null = null, bound: string | null = null, done = 0;
  const days = new Set<string>();
  for (const o of occurrences) if (o.repeat_id === repeatId && !o.deleted_at) {
    days.add(o.day);
    if (o.status !== 'open' && (!bound || o.day > bound)) bound = o.day;
    if (o.status === 'done' || o.status === 'skipped') done++;
  }
  for (const r of notes) if (r.target_type === 'repeat' && r.target_id === repeatId && !r.deleted_at) days.add(r.day);
  for (const d of days) if (!last || d > last) last = d;
  return { last, bound, done, days: [...days].sort() };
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
export type SeriesRuleData = {
  getTask(id: string): TuTask | undefined;
  series: readonly TuAnchorSeries[];
  getRepeat(id: string): TuRepeat | undefined;
  records(repeatId: string): SeriesRecords;
  /** A deleted folder's batch (folder.restore without one). */
  folderBatch?(id: string): string | null;
  /** Every task (날짜 정하기 points the tasks counting from a remade 이정표 at it). */
  tasks?(): readonly TuTask[];
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const liveProjection = (s: TuAnchorSeries, data: SeriesRuleData) => {
  const p = s.projection_id ? data.getRepeat(s.projection_id) : undefined;
  return p && !p.deleted_at ? p : undefined;
};
/**
 * Where the series' rounds may start again: today, or the day after its last round done, skipped or taken out (규칙 6), on
 * the repeat showing it now or one that showed it before (a round done ahead on a stopped one keeps its day, r3 rule 6).
 */
const boundaryOf = (s: Pick<TuAnchorSeries, 'ext'>, p: TuRepeat | undefined, data: SeriesRuleData, today: string): string => {
  let from = today;
  for (const id of new Set([...seriesPast(s), ...(p ? [p.id] : [])])) {
    const rec = data.records(id), last = rec.bound === undefined ? rec.last : rec.bound;
    if (last && addDays(last, 1) > from) from = addDays(last, 1);
  }
  return from;
};
/** ext without the done count an earlier placement read (only the placement that writes it carries one). */
const noDone = (ext: TuAnchorSeriesDraft['ext']): TuAnchorSeriesDraft['ext'] => {
  const { done: _done, ...rest } = ext;
  return rest;
};
type Detached = { id: string; batch: string };
const detachedOf = (s: TuAnchorSeries): Detached | null => {
  const d = s.ext.detachedFolder;
  return d && typeof d === 'object' && !Array.isArray(d) && typeof d.id === 'string' && typeof d.batch === 'string' ? { id: d.id, batch: d.batch } : null;
};
/** Rounds done or skipped on the series' repeats, the one showing now and the ones before. */
export function seriesDone(s: Pick<TuAnchorSeries, 'projection_id' | 'ext'>, data: Pick<SeriesRuleData, 'records'>): number {
  const ids = new Set([...seriesPast(s), ...(s.projection_id ? [s.projection_id] : [])]);
  let n = 0;
  for (const id of ids) n += data.records(id).done;
  return n;
}
/** The series' placement for this date, as the rule would place it now (the notice and the folder row use it). */
export function seriesPlacementNow(s: TuAnchorSeries, anchorDate: string | null, data: SeriesRuleData, today: string): SeriesPlacement {
  return seriesPlacement(s, anchorDate, boundaryOf(s, liveProjection(s, data), data, today), seriesDone(s, data));
}

/**
 * The ops that take a projection away (a date cleared or changed, 규칙 6·7; r3 rule 6, Codex r2 #7): deleted when it holds
 * no record; else stopped so that no round it has not done is left from today on (from its start at the earliest, and after
 * today when today holds a record). Every record stays on the row it was written on: the ones before today still show, a
 * round done ahead keeps its row and its count (seriesDone), and the next placement starts after it (boundaryOf).
 */
function dropOps(p: TuRepeat | undefined, data: SeriesRuleData, today: string, at: number): TuOp[] {
  if (!p) return [];
  const head = { id: p.id, at, opId: newOpId() };
  const rec = data.records(p.id);
  if (rec.last === null) return [{ ...head, kind: 'repeat.delete', base: p.seq, deleteBatch: SERIES_BATCH_PREFIX + newCmdId() }];
  const day = later(rec.days?.includes(today) ? addDays(today, 1) : today, p.start_date);
  if (p.stopped_on && p.stopped_on <= day || p.ends.kind === 'until' && p.ends.date < day) return [];
  return [{ ...head, kind: 'repeat.stop', base: p.seq, day }];
}
const putOp = (s: TuAnchorSeries, change: Partial<TuAnchorSeriesDraft>, at: number): TuOp =>
  ({ kind: 'series.put', id: s.id, at, opId: newOpId(), base: s.seq, row: { ...seriesDraftOf(s), ...change } });
const withPast = (s: TuAnchorSeries, ext: TuAnchorSeriesDraft['ext'], add: string) =>
  ({ ...ext, past: [...seriesPast(s).filter(id => id !== add), add] });

/** The projection placed again for these days (or taken away with none), and the series pointing at it. */
function reproject(s: TuAnchorSeries, live: TuRepeat | undefined, at: SeriesSchedule | null, change: Partial<TuAnchorSeriesDraft>,
  data: SeriesRuleData, today: string, now: number): TuOp[] {
  const ops = dropOps(live, data, today, now);
  let projection: string | null = null;
  if (at) {
    projection = newRepeatId();
    ops.push({ kind: 'repeat.put', id: projection, at: now, opId: newOpId(), row: seriesRepeatDraft({ ...s, ...change }, at) });
  }
  const ext = noDone(change.ext ?? s.ext);
  // done: the rounds done or skipped this placement counted; another device's since makes the server refuse it (규칙 10).
  ops.push(putOp(s, { ...change, projection_id: projection,
    ext: { ...(live && data.records(live.id).last !== null ? withPast(s, ext, live.id) : ext), done: seriesDone(s, data) } }, now));
  return ops;
}

/**
 * '이후 바꾸기' on a projection (Codex r1 FIX 13): the end the user gave the new repeat goes into the rule, so a later date
 * or a later 보내기 keeps it. A count changes the rule's count by as many rounds as the repeat gained or lost from that day;
 * an end date is kept counted from the 이정표 (its earlier form when it lands on the same day).
 */
function splitEnds(s: TuAnchorSeries, live: TuRepeat | undefined, day: string, ends: TuRepeatEnd, data: SeriesRuleData):
  Pick<TuAnchorSeriesDraft, 'end_count' | 'until_offset'> {
  if (ends.kind === 'none') return { end_count: null, until_offset: null };
  if (ends.kind === 'until') {
    const anchorDate = dateOf(s.anchor_task_id ? data.getTask(s.anchor_task_id) : undefined);
    if (!anchorDate) return { end_count: s.end_count, until_offset: s.until_offset };
    const kept = s.until_offset !== null && offsetDate(anchorDate, s.until_offset) === ends.date;
    return { end_count: null, until_offset: kept ? s.until_offset : daysBetween(anchorDate, ends.date) };
  }
  const before = live ? occurrenceCountThrough({ ...live, stopped_on: null, deleted_at: null }, addDays(day, -1)) : 0;
  if (s.end_count !== null && live?.ends.kind === 'count')
    return { end_count: Math.max(1, s.end_count + ends.count - Math.max(0, live.ends.count - before)), until_offset: null };
  const pastDone = seriesPast(s).reduce((n, id) => n + data.records(id).done, 0);
  return { end_count: Math.max(1, before + pastDone + ends.count), until_offset: null };
}

/** The 이정표's day, or null with none (a week or month 이정표 counts from its first day). */
const dateOf = (t: Pick<TuTask, 'do_unit' | 'do_date'> | undefined) => (t && t.do_unit !== 'none' ? t.do_date : null);

export function seriesRuleOps(planned: readonly TuOp[], data: SeriesRuleData, today: string, now = Date.now()): TuOp[] {
  if (!data.series.length) return [];
  const moves = new Map<string, string | null>(), deletes = new Map<string, string>(), restores = new Set<string>();
  const titles = new Map<string, string>(), folderDeletes = new Map<string, string>(), folderRestores = new Map<string, string>();
  const folderDetaches = new Map<string, string>();
  const mentioned = new Set(planned.filter(isSeriesOp).map(op => op.id));
  for (const op of planned) {
    if (op.kind === 'task.move') moves.set(op.id, op.to.do_unit === 'none' ? null : op.to.do_date ?? null);
    else if (op.kind === 'task.delete') deletes.set(op.id, op.deleteBatch);
    else if (op.kind === 'task.restore') restores.add(op.id);
    else if (op.kind === 'task.set' && op.group === 'title') titles.set(op.id, op.value.title);
    else if (op.kind === 'folder.delete') (op.withTasks ? folderDeletes : folderDetaches).set(op.id, op.deleteBatch);
    else if (op.kind === 'folder.restore') { const b = op.deleteBatch ?? data.folderBatch?.(op.id); if (b) folderRestores.set(op.id, b); }
  }
  const out: TuOp[] = [];
  const done = new Set<string>();
  const head = (s: TuAnchorSeries) => ({ id: s.id, at: now, opId: newOpId() });
  const byProjection = (id: string, deleted: boolean) => data.series.find(s => s.projection_id === id && !!s.deleted_at === deleted && !mentioned.has(s.id));
  for (const op of planned) {
    if (op.kind === 'repeat.delete' && !op.deleteBatch.startsWith(SERIES_BATCH_PREFIX)) {
      const s = byProjection(op.id, false);
      if (s) { done.add(s.id); out.push({ ...head(s), kind: 'series.delete', base: s.seq, deleteBatch: op.deleteBatch }); }
    } else if (op.kind === 'repeat.restore') {
      const s = byProjection(op.id, true);
      if (s?.delete_batch) { done.add(s.id); out.push({ ...head(s), kind: 'series.restore', deleteBatch: s.delete_batch }); }
    } else if (op.kind === 'repeat.split') {
      const s = byProjection(op.id, false);
      if (!s) continue;
      done.add(s.id);
      // 규칙 9: a start moved by hand (or another folder, 4-2) ends the link; an ordinary repeat stays.
      if (op.row.start_date !== op.day || (op.row.folder_id ?? null) !== s.folder_id) {
        out.push({ ...head(s), kind: 'series.delete', base: s.seq, deleteBatch: SERIES_BATCH_PREFIX + newCmdId() });
        continue;
      }
      const { start_date: _s, ends, folder_id: _f, ...definition } = op.row;
      out.push(putOp(s, { projection_id: op.newId, definition, ...splitEnds(s, data.getRepeat(op.id), op.day, ends, data),
        ext: withPast(s, noDone(s.ext), op.id) }, now));
    }
  }
  for (const s of data.series) {
    if (done.has(s.id) || mentioned.has(s.id)) continue;
    const a = s.anchor_task_id;
    if (s.deleted_at) {
      const anchor = a ? data.getTask(a) : undefined;
      const back = a && restores.has(a) && anchor?.deleted_at && anchor.delete_batch === s.delete_batch ||
        s.folder_id && folderRestores.get(s.folder_id) === s.delete_batch;
      if (back && s.delete_batch) out.push({ ...head(s), kind: 'series.restore', deleteBatch: s.delete_batch });
      continue;
    }
    if (s.folder_id && folderDeletes.has(s.folder_id)) {
      out.push({ ...head(s), kind: 'series.delete', base: s.seq, deleteBatch: folderDeletes.get(s.folder_id)! });
      continue;
    }
    // '할 일은 폴더 없이 남기기' (Codex r1 FIX 3): the series leaves the folder with its tasks (the trash emptied later must not
    // take it along) and goes back with them when that folder is restored in the same batch (model/folders detachedFolder).
    const change: Partial<TuAnchorSeriesDraft> = {};
    const detached = detachedOf(s);
    if (s.folder_id && folderDetaches.has(s.folder_id)) {
      change.folder_id = null;
      change.ext = { ...s.ext, detachedFolder: { id: s.folder_id, batch: folderDetaches.get(s.folder_id)! } };
    } else if (!s.folder_id && detached && folderRestores.get(detached.id) === detached.batch) {
      const { detachedFolder: _d, ...ext } = s.ext;
      change.folder_id = detached.id;
      change.ext = ext;
    }
    const putChange = () => { if (Object.keys(change).length) out.push(putOp(s, change, now)); };
    if (!a) { putChange(); continue; }
    const anchor = data.getTask(a);
    if (deletes.has(a)) {
      // 규칙 8: with a date the placed repeats stay and the series goes with the 이정표; with none it stays and waits.
      if (dateOf(anchor)) out.push({ ...head(s), kind: 'series.delete', base: s.seq, deleteBatch: deletes.get(a)! });
      else putChange();
      continue;
    }
    if (titles.has(a) && titles.get(a) !== s.anchor_title) change.anchor_title = titles.get(a)!;
    if (!moves.has(a) || moves.get(a) === dateOf(anchor) && !anchor?.deleted_at) {
      if (Object.keys(change).length) out.push(putOp(s, change, now));
      continue;
    }
    const live = liveProjection(s, data);
    if (live?.stopped_on) {
      // 그만하기 on its repeat: the series is over; the save still carries its seq (규칙 10).
      out.push(putOp(s, change, now));
      continue;
    }
    const { at } = seriesPlacement(s, moves.get(a) ?? null, boundaryOf(s, live, data, today), seriesDone(s, data));
    if (live && at && live.start_date === at.start_date && same(live.ends, at.ends) || !live && !at) {
      out.push(putOp(s, change, now));
      continue;
    }
    out.push(...reproject(s, live, at, change, data, today, now));
  }
  return out;
}

/**
 * 날짜 정하기 on '기준 날이 지워졌어요' (규칙 8): the deleted 이정표 comes back on `day` and every series of it is placed again.
 * In the trash → it is restored and moved (the rule places its series in that command; the link rule dates the tasks that
 * count from it, compute/linked-dates revived). Gone from the trash → it is made again under the kept name and every series
 * of it is bound to the new one and placed.
 */
export function anchorPickOps(anchorId: string, day: string, data: SeriesRuleData, today: string, now = Date.now()): TuOp[] {
  const t = data.getTask(anchorId);
  const head = (id: string) => ({ id, at: now, opId: newOpId() });
  if (t) {
    const move: TuOp = { ...head(t.id), kind: 'task.move', base: t.seq, today, to: { do_unit: 'day', do_date: day, do_time: null }, sort_key: t.sort_key };
    return t.deleted_at ? [{ ...head(t.id), kind: 'task.restore' }, move] : [move];
  }
  const bound = data.series.filter(s => !s.deleted_at && s.anchor_task_id === anchorId);
  if (!bound.length) return [];
  const id = newTaskId();
  const ops: TuOp[] = [
    { ...head(id), kind: 'task.put', row: { title: bound[0].anchor_title, folder_id: bound[0].folder_id, do_unit: 'day', do_date: day, do_time: null, sort_key: 'a0' } },
    { ...head(id), kind: 'task.set', group: 'extra', base: 0, value: { own_values: { milestone: true } } } as TuOp,
  ];
  for (const s of bound) {
    const live = liveProjection(s, data);
    const { at } = seriesPlacement(s, day, boundaryOf(s, live, data, today), seriesDone(s, data));
    ops.push(...reproject(s, live, at, { anchor_task_id: id }, data, today, now));
  }
  // The tasks that counted from the 이정표 (their links kept while it waited, compute/linked-dates detachFromOps) count from
  // the new one and get their dates from it (Codex r1 FIX 15); the link rule moves the tasks under them.
  const folder = bound[0].folder_id ?? null;
  for (const f of data.tasks?.() ?? []) {
    if (f.deleted_at || f.status !== 'open' || (f.folder_id ?? null) !== folder) continue;
    const base = readBase(f.own_values), due = readDueBase(f.own_values);
    const onBase = base?.id === anchorId ? base : null, onDue = due?.id === anchorId ? due : null;
    if (!onBase && !onDue) continue;
    const own = { ...readExtra(f.own_values), ...(onBase ? { base: { ...onBase, id } } : {}), ...(onDue ? { due_base: { ...onDue, id } } : {}) };
    ops.push({ ...head(f.id), kind: 'task.set', group: 'extra', base: f.seq, value: { own_values: own } } as TuOp);
    const date = onBase ? applyGap(day, onBase.gap) : undefined;
    if (date !== undefined) {
      const to = countedWhen(f, date);
      if (to.do_unit !== f.do_unit || to.do_date !== f.do_date || to.do_time !== f.do_time)
        ops.push({ ...head(f.id), kind: 'task.move', base: f.seq, today, to, sort_key: f.sort_key });
    }
    const dueDate = onDue ? applyGap(day, onDue.gap) : undefined;
    if (dueDate !== undefined && dueDate !== f.due_date)
      ops.push({ ...head(f.id), kind: 'task.set', group: 'due', base: f.seq, value: { due_date: dueDate } });
  }
  return ops;
}

/** The store's entry (store/series-rule loadSeriesRule): the rule read from the store's rows. */
export const seriesRuleFrom = (planned: readonly TuOp[], src: SeriesSource, today: string, at?: number): TuOp[] =>
  seriesRuleOps(planned, seriesRuleData(src), today, at);
