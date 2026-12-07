// 날짜 미정 일정 보관 (6번, 12/7; FLOW-A2-SPEC 2-1): the series rule, loaded apart from the first load (store/series-rule.ts,
// as the link rule). Every command passes the store's commit; when it touches an 이정표 a series counts from, or a series'
// repeat, this adds the ops that keep the series and the repeat the screens show (its projection) in step, in the same
// command (one undo, all or nothing on the server):
// - 이정표 gets a date, a new date, or none (규칙 1·2·6·7) → the projection is placed again by seriesPlacement; records stay.
//   Every series of that 이정표 is written in that save with the seq this device read (규칙 10): another device's newer
//   change refuses the whole save, so no round is made twice.
// - 이정표 deleted (규칙 8, r5 rule 1), on its own or under a deleted task: the placed repeats stay as ordinary repeats and
//   the series go to the trash in the 이정표's delete batch, so 되돌리기 or the trash bring them back bound (only into a live
//   folder, r4 rule 3). The server refuses a live series left on a deleted 이정표. Renamed → the name copy follows (4-2).
// - r4 rule 3 (Codex r3 P0-04, P1-10) + r5 rule 1: a folder holding a live series, or taking the 이정표 of one to the trash,
//   is not deleted until those series are turned off ('series-folder'; the server refuses it too), so a folder delete and
//   its undo never carry a series op.
// - a projection the user deletes or restores takes its series along (back only while its folder and 이정표 are live);
//   '이후 바꾸기' keeps the series on the new repeat with its content (4-2), unless it moves the start or the folder: then the
//   series goes and an ordinary repeat stays (규칙 9).
// A series whose projection the user stopped (그만하기) is over: the rule leaves it.
import { addDays, daysBetween, periodEnd } from './dates';
import { newCmdId, newOpId, newRepeatId } from '../model/ids';
import { SERIES_BATCH_PREFIX, isSeriesOp, type TuAnchorSeries, type TuAnchorSeriesDraft } from '../model/anchor-series';
// The series decision and undo come in with this chunk (G-02): importing them registers them (model/anchor-series seriesOps).
import { seriesDraftOf, seriesPast } from '../model/anchor-series-ops';
import type { TuOp, TuOpResult } from '../model/ops';
import type { RecordNote, TuOccurrence, TuRepeat, TuRepeatDraft, TuRepeatEnd } from '../model/stage3';
import type { TuSyncNotice } from '../model/store-port';
import type { TuTimeBlock } from '../model/time-blocks';
import type { TuFolder, TuRows, TuTask } from '../model/types';
import type { StoredRow } from '../store/idb';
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
 * from: the cut (cutDay, r4 rule 8): today, or tomorrow when today holds a record on the series' repeats.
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
  /** Its rounds done or skipped (규칙 2: 이미 끝냈거나 건너뛴 횟수); a round taken out as a task is not done. */
  done: number;
  /** Every day it holds a live round row, record note or time block on (r4 rule 8: a record today keeps today, cutDay). */
  days?: readonly string[];
};
/** What a repeat holds (SeriesRecords), read from its round rows and the record notes and time blocks on it. */
export function seriesRecords(repeatId: string, occurrences: readonly TuOccurrence[],
  notes: readonly { target_type: string; target_id: string; day: string; deleted_at: string | null }[]): Required<SeriesRecords> {
  let last: string | null = null, done = 0;
  const days = new Set<string>();
  for (const o of occurrences) if (o.repeat_id === repeatId && !o.deleted_at) {
    days.add(o.day);
    if (o.status === 'done' || o.status === 'skipped') done++;
  }
  for (const r of notes) if (r.target_type === 'repeat' && r.target_id === repeatId && !r.deleted_at) days.add(r.day);
  for (const d of days) if (!last || d > last) last = d;
  return { last, done, days: [...days].sort() };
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
  folderLive: id => src.getFolders().some(f => f.id === id && !f.deleted_at),
  ...(src.getTasks ? { tasks: src.getTasks } : {}),
});
export type SeriesRuleData = {
  getTask(id: string): TuTask | undefined;
  series: readonly TuAnchorSeries[];
  getRepeat(id: string): TuRepeat | undefined;
  records(repeatId: string): SeriesRecords;
  /** The folder is there and not in the trash (r4 rule 3: a series comes back only into a live folder). Default: live. */
  folderLive?(id: string): boolean;
  /** Every task (날짜 정하기 points the tasks counting from a remade 이정표 at it). */
  tasks?(): readonly TuTask[];
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const liveProjection = (s: TuAnchorSeries, data: SeriesRuleData) => {
  const p = s.projection_id ? data.getRepeat(s.projection_id) : undefined;
  return p && !p.deleted_at ? p : undefined;
};
/**
 * r4 rule 8 (Codex r3 P1-12): the one day a series' repeat stops on and its next placement starts on. Today, or tomorrow when
 * today holds a record on any of its repeats (today stays on the old one). Every open round from it on goes to the new
 * placement: a round done ahead never takes the open ones before it away (it counts in seriesDone).
 */
const cutDay = (s: Pick<TuAnchorSeries, 'ext'>, p: TuRepeat | undefined, data: SeriesRuleData, today: string): string =>
  [...seriesPast(s), ...(p ? [p.id] : [])].some(id => data.records(id).days?.includes(today)) ? addDays(today, 1) : today;
/** ext without the done count an earlier placement read (only the placement that writes it carries one). */
const noDone = (ext: TuAnchorSeriesDraft['ext']): TuAnchorSeriesDraft['ext'] => {
  const { done: _done, ...rest } = ext;
  return rest;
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
  return seriesPlacement(s, anchorDate, cutDay(s, liveProjection(s, data), data, today), seriesDone(s, data));
}

/**
 * The ops that take a projection away (a date cleared or changed, 규칙 6·7): deleted when it holds no record; else stopped on
 * the cut (cutDay, r4 rule 8; from its start at the earliest). Every record stays on the row it was written on: the ones
 * before the cut still show, and a round done ahead keeps its row and its count (seriesDone).
 */
function dropOps(p: TuRepeat | undefined, cut: string, data: SeriesRuleData, at: number): TuOp[] {
  if (!p) return [];
  const head = { id: p.id, at, opId: newOpId() };
  if (data.records(p.id).last === null) return [{ ...head, kind: 'repeat.delete', base: p.seq, deleteBatch: SERIES_BATCH_PREFIX + newCmdId() }];
  const day = later(cut, p.start_date);
  if (p.stopped_on && p.stopped_on <= day || p.ends.kind === 'until' && p.ends.date < day) return [];
  return [{ ...head, kind: 'repeat.stop', base: p.seq, day }];
}
const putOp = (s: TuAnchorSeries, change: Partial<TuAnchorSeriesDraft>, at: number): TuOp =>
  ({ kind: 'series.put', id: s.id, at, opId: newOpId(), base: s.seq, row: { ...seriesDraftOf(s), ...change } });
const withPast = (s: TuAnchorSeries, ext: TuAnchorSeriesDraft['ext'], add: string) =>
  ({ ...ext, past: [...seriesPast(s).filter(id => id !== add), add] });

/** The projection placed again for these days (or taken away with none) from the cut, and the series pointing at it. */
function reproject(s: TuAnchorSeries, live: TuRepeat | undefined, anchorDate: string | null, change: Partial<TuAnchorSeriesDraft>,
  data: SeriesRuleData, today: string, now: number): TuOp[] {
  const cut = cutDay(s, live, data, today);
  const { at } = seriesPlacement(s, anchorDate, cut, seriesDone(s, data));
  if (live && at && live.start_date === at.start_date && same(live.ends, at.ends) || !live && !at) return [putOp(s, change, now)];
  const ops = dropOps(live, cut, data, now);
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
  const titles = new Map<string, string>();
  const mentioned = new Set(planned.filter(isSeriesOp).map(op => op.id));
  const off = new Set(planned.flatMap(op => (op.kind === 'series.delete' ? [op.id] : [])));
  // r5 rule 1: a task delete or restore takes the tasks under it (model/conflict), so an 이정표 goes with its parent.
  const up = (t: TuTask | undefined, hit: (id: string) => boolean) => {
    for (let n = 0; t && n < 64; n++, t = t.parent_id ? data.getTask(t.parent_id) : undefined) if (hit(t.id)) return t.id;
    return undefined;
  };
  const folderOf = (t: TuTask | undefined) => { for (let n = 0; t && n < 64; n++, t = t.parent_id ? data.getTask(t.parent_id) : undefined) if (t.folder_id) return t.folder_id; return null; };
  for (const op of planned) {
    if (op.kind === 'task.move') moves.set(op.id, op.to.do_unit === 'none' ? null : op.to.do_date ?? null);
    else if (op.kind === 'task.delete') deletes.set(op.id, op.deleteBatch);
    else if (op.kind === 'task.restore') restores.add(op.id);
    else if (op.kind === 'task.set' && op.group === 'title') titles.set(op.id, op.value.title);
    // r4 rule 3 + r5 rule 1: '이 폴더에 날짜 규칙 N개가 있어요 · 규칙 먼저 끄기' (no series leaves a folder on its own, and
    // no 이정표 a live series counts from goes to the trash with a folder).
    else if (op.kind === 'folder.delete') {
      const ids = data.series.filter(s => !s.deleted_at && !off.has(s.id) && (s.folder_id === op.id
        || op.withTasks && !!s.anchor_task_id && folderOf(data.getTask(s.anchor_task_id)) === op.id)).map(s => s.id);
      if (ids.length) throw Object.assign(new RangeError('series-folder'), { series: ids });
    }
  }
  // r5b (Codex r5 P1 2; model/conflict task.restore): a restore brings back the tasks under it deleted in its batch, so a
  // deleted 이정표 is live after this command when it is restored itself or was deleted in the batch of a restored task above.
  const back = (a: TuTask) => !!up(a, id => restores.has(id) && (id === a.id || !!a.delete_batch && data.getTask(id)?.delete_batch === a.delete_batch));
  // r4 rule 3: a series comes back only into a live folder, counting from a live 이정표 (or one this command brings back).
  const into = (s: TuAnchorSeries) => {
    const a = s.anchor_task_id ? data.getTask(s.anchor_task_id) : undefined;
    return (!s.folder_id || data.folderLive?.(s.folder_id) !== false) && (!s.anchor_task_id || !!a && (!a.deleted_at || back(a)));
  };
  const out: TuOp[] = [];
  const done = new Set<string>();
  const head = (s: TuAnchorSeries) => ({ id: s.id, at: now, opId: newOpId() });
  const byProjection = (id: string, deleted: boolean) => data.series.find(s => s.projection_id === id && !!s.deleted_at === deleted && !mentioned.has(s.id));
  for (const op of planned) {
    if (op.kind === 'repeat.delete' && !op.deleteBatch.startsWith(SERIES_BATCH_PREFIX)) {
      const s = byProjection(op.id, false);
      if (s) { done.add(s.id); out.push({ ...head(s), kind: 'series.delete', base: s.seq, deleteBatch: op.deleteBatch }); }
    } else if (op.kind === 'repeat.restore') {
      // r5 rule 5 (Codex r4 P1 꺼 둔 규칙): only a series deleted with the repeat (one batch) comes back with it; a rule turned
      // off on its own stays off.
      const s = byProjection(op.id, true);
      if (s?.delete_batch && s.delete_batch === data.getRepeat(op.id)?.delete_batch && into(s)) {
        done.add(s.id); out.push({ ...head(s), kind: 'series.restore', deleteBatch: s.delete_batch });
      }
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
  for (const row of data.series) {
    if (done.has(row.id) || mentioned.has(row.id)) continue;
    const a = row.anchor_task_id;
    let s = row;
    if (row.deleted_at) {
      // Back with its 이정표 (one batch) when the 이정표 is live after this command (into → back); placed again when that command
      // also dates it (날짜 정하기 from the trash).
      const anchor = a ? data.getTask(a) : undefined;
      if (!a || !anchor?.deleted_at || !row.delete_batch || anchor.delete_batch !== row.delete_batch || !into(row)) continue;
      out.push({ ...head(row), kind: 'series.restore', deleteBatch: row.delete_batch });
      if (!moves.has(a)) continue;
      s = { ...row, deleted_at: null, delete_batch: null };
    }
    if (!a) continue;
    const anchor = data.getTask(a);
    const gone = up(anchor, id => deletes.has(id));
    if (gone) {
      // 규칙 8 + r5 rule 1: the series goes with its 이정표, in its batch (the trash brings both back); the placed repeats stay.
      out.push({ ...head(s), kind: 'series.delete', base: s.seq, deleteBatch: deletes.get(gone)! });
      continue;
    }
    const change: Partial<TuAnchorSeriesDraft> = {};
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
    out.push(...reproject(s, live, moves.get(a) ?? null, change, data, today, now));
  }
  return out;
}

/**
 * 날짜 정하기 (규칙 8): the 이정표 gets day (back from the trash first if it is there); the rule places its series in that
 * command and the link rule dates the tasks that count from it (compute/linked-dates revived). r5 rules 1·2: a live series'
 * 이정표 is never gone and never another task, so nothing is made again.
 */
export function anchorPickOps(anchorId: string, day: string, data: SeriesRuleData, today: string, now = Date.now()): TuOp[] {
  const t = data.getTask(anchorId);
  if (!t) return [];
  const head = { id: t.id, at: now, opId: newOpId() };
  const move: TuOp = { ...head, kind: 'task.move', base: t.seq, today, to: { do_unit: 'day', do_date: day, do_time: null }, sort_key: t.sort_key };
  return t.deleted_at ? [{ ...head, opId: newOpId(), kind: 'task.restore' }, move] : [move];
}
/** The store's entry (store/series-rule loadSeriesRule): the rule read from the store's rows. */
export const seriesRuleFrom = (planned: readonly TuOp[], src: SeriesSource, today: string, at?: number): TuOp[] =>
  seriesRuleOps(planned, seriesRuleData(src), today, at);

/**
 * r4 rule 2 (Codex r3 P1-09): a refused command is a series command when it holds a series op, moves an 이정표 a live series
 * counts from (an older build's, 규칙 10) or deletes a folder holding a live series (r4 rule 3). r5b (Codex r5 P1 1): a delete
 * the guard refuses is one too, the folder and the 이정표 the same way: a folder delete taking the 이정표 with its tasks, and a
 * task delete of the 이정표 or of a task above it (tasks: this device's rows over the answer's). taskId: the 이정표 the notice
 * names; own: the command holds a series op; deleted: it deletes one.
 */
export function seriesHold(ops: readonly TuOp[], series: readonly TuAnchorSeries[], tasks: ReadonlyMap<string, TuTask> = new Map()):
  { taskId: string | null; own: boolean; deleted?: true } | null {
  const own = ops.filter(isSeriesOp);
  const chain = (id: string | null) => {
    const out: TuTask[] = [];
    for (let t = id ? tasks.get(id) : undefined, n = 0; t && n < 64; n++, t = t.parent_id ? tasks.get(t.parent_id) : undefined) out.push(t);
    return out;
  };
  const drops = (op: TuOp, x: TuAnchorSeries) => op.kind === 'folder.delete' && (op.id === x.folder_id
    || op.withTasks && chain(x.anchor_task_id).find(t => t.folder_id)?.folder_id === op.id)
    || op.kind === 'task.delete' && (op.id === x.anchor_task_id || chain(x.anchor_task_id).some(t => t.id === op.id));
  const hit = series.find(x => !x.deleted_at && ops.some(op => op.kind === 'task.move' && op.id === x.anchor_task_id || drops(op, x)));
  if (!own.length && !hit) return null;
  const taskId = own.map(op => series.find(x => x.id === op.id)?.anchor_task_id ?? (op.kind === 'series.put' ? op.row.anchor_task_id : null))
    .find(Boolean) ?? hit?.anchor_task_id ?? null;
  return { taskId, own: own.length > 0, ...(hit && ops.some(op => drops(op, hit)) ? { deleted: true as const } : {}) };
}
/**
 * The refusal of one command (store/sender, through store/series-rule seriesRefusalNow; in this chunk for G-02), read once
 * from the rows the answer brought over this device's and kept on the held command (Held.series): such a command is not shown
 * on this device (memory-store rebuild) and waits whole in 저장 못 한 변경 with 버리기 only (r5 rule 3). On 'exists' another
 * device changed that 이정표's series first: the notice names the 이정표 ("다른 기기에서 '시험 날'을 12/15로 정했어요."), or
 * says a delete waits for 규칙 먼저 끄기 (r5b); an undo refused that way kept another device's later change.
 */
export function seriesRefusal(ops: readonly TuOp[], local: Iterable<StoredRow>, rows: TuRows | undefined, failed: TuOpResult): { notice?: TuSyncNotice } | null {
  const by = new Map<string, TuAnchorSeries>(), tasks = new Map<string, TuTask>();
  for (const r of local) if (r.kind === 'anchorSeries') by.set(r.id, r.value as TuAnchorSeries); else if (r.kind === 'task') tasks.set(r.id, r.value as TuTask);
  for (const r of rows?.anchorSeries ?? []) by.set(r.id, r);
  for (const t of rows?.tasks ?? []) tasks.set(t.id, t);
  const hold = seriesHold(ops, [...by.values()], tasks);
  if (!hold?.taskId || failed.reason !== 'exists') return hold && {};
  const undo = ops.some(op => op.kind === 'stage3.undo' || typeof (op as { undoOf?: unknown }).undoOf === 'string');
  return { notice: { id: failed.opId, taskId: hold.taskId, ...(undo ? { kind: 'kept-other' }
    : { kind: 'series-refused', ...(hold.own ? {} : { stale: true }), ...(hold.deleted ? { deleted: true } : {}) }) } };
}
