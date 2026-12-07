// Flow 보내기 F3 (12/4): one v1.4 Flow (FlowDraftV14, F1 folderToFlowV14) taken on `today` with a TakeChoiceV14 → the rows
// of one new folder, placed by the v1.4 rules: flow/place-v14 placeDraftV14, the placement the import preview
// (FlowImportSheet, components/.../import/preview-model fromFlowPublic) shows. Pure: no clock, no ids, no storage.
// Two writers read it, so both save what the preview showed:
// - server/flow-import createImport: a published v1.4 Flow taken by import.create / import.again (rows of a Flow import);
// - flow/put-v14: the sender's own draft, '이 Flow로 새 폴더 만들기' (ordinary store operations, as plan-ops does: the
//   database's import.create needs a published version).
//
// The rules (BATCH-PLAN-v1.4 §9~§12, FLOW-WRITE-SEND-PLAN-v2 §3-1 '가져올 때'):
// - 이정표: one task each (own_values.milestone), on the date chosen (null = 나중에 정하기: no date yet); a chained one counts
//   from its parent (own_values.base), and sits in the 묶음 that leans on it. An 이정표 has no done check, so it is never
//   taken as done.
// - a counted step ('day' · 'monthday') of an 이정표: the date placed plus own_values.base {that 이정표, gap}; waiting for an
//   이정표 with no date, no date yet (the link gives it one when the 이정표 gets one, compute/linked-dates). A 'week' or
//   'month' step keeps its period and no link. A 마감 counted from an 이정표 gets own_values.due_base the same way.
// - a 박힌 날짜 ('fixed'; 'MM-DD' finds its year by rule '라') and a 박힌 마감 (dueDate): the day, no link.
// - a repeat: a series from its day; one with no day of its own from the import day (e2). Waiting for an 이정표, or with no
//   day of its rule in its span, it goes in as one task with no date and its time in the note (projection datelessMemo).
// - a step already over: 끝낸 걸로 (past 'done') on its own day, 빼기 ('omit') left out, a day picked ('date', from the import
//   day on), else the import day. Moved, it drops its link (a date set by hand) and keeps no 마감 before its new day.
// - 묶음: own_values.section = the 묶음's name, made unique ('짐', '짐 2'); a 묶음 the choice leaves out puts no section.
//   Neither writer writes the folder's 묶음 list (folder.ext.sections: folder.put cannot write ext), and the folder screen
//   shows a section key with no list entry under its own name (v14-view buildSectionGroups), so the name is the key.
//   Repeats carry no 묶음: the database refuses the v1.4 keys on a repeat (tu_own_values_valid_v1 without allow_goal).
// Every own_values is checked by model/task-extra isValidOwnValues (the app mirror of tu_own_values_valid_v1).
import { isTuDate, startOfWeek } from '../compute/dates';
import { isGoal, type TuGoal } from '../model/goal';
import type { TuRepeatEnd, TuRepeatRule } from '../model/stage3';
import type { TuAnchorSeriesDraft } from '../model/anchor-series';
import type { TuGap } from '../model/task-base';
import { isValidOwnValues, nextExtra, nextGoal } from '../model/task-extra';
import { nextOccurrence, occurrencesBetween } from '../repeat/engine';
import { choiceFitsDraft } from '../server/flow-wire';
import { movedSeries } from './moved-series';
import { canPickPast, draftAnchorKeys, draftMilestoneDates, earlyDraft, placeDraftV14 } from './place-v14';
import { stepDuration } from './plan-ops';
import { datelessMemo, flowTaskUnit, offsetDate, stepStart, weekSpan } from './projection';
import type { FlowDraftV14, FlowOffset, FlowStep, FlowStepV14, TakeChoiceV14 } from './types';

/** A link to another row of the take, by its ref (a writer turns refs into row ids). */
export type TakeV14Link = { ref: string; gap: TuGap };
export type TakeV14Task = {
  kind: 'task';
  /** 'm:<이정표 key>' for an 이정표, 's:<step id>' for a step, 's:<step id>#<n>' for its n-th 하위 할 일. */
  ref: string;
  /** The Flow step it comes from; null for an 이정표. */
  stepId: string | null;
  /** The 이정표 key of an 이정표 task. */
  anchorKey: string | null;
  parentRef: string | null;
  title: string; memo: string | null;
  do_unit: 'none' | 'day' | 'week' | 'month'; do_date: string | null; do_time: string | null; due_date: string | null;
  /** Its place among its siblings (the writers' sort key). */
  sort: number;
  milestone: boolean; base: TakeV14Link | null; due_base: TakeV14Link | null; section: string | null;
  goal: TuGoal | null; duration: string | null;
  done: boolean; done_on: string | null;
  /** The step's offset (legacy origin.offset); 0 for an 이정표 or a step with none. */
  offset: number;
};
export type TakeV14Repeat = {
  kind: 'repeat';
  ref: string; stepId: string;
  title: string; memo: string | null; time: string | null; checklist: { id: string; title: string }[];
  rule: TuRepeatRule; start_date: string; ends: TuRepeatEnd; goal: TuGoal | null;
  /** 끝낸 걸로: its first day is done (only when the rule has that day). */
  doneFirst: boolean;
  offset: number;
};
/**
 * 날짜 미정 일정 보관 (6번, model/anchor-series): a repeat step counted from a named 이정표 keeps its rule as a series, both
 * while the 이정표 has no date (no repeat yet: projectionRef null) and once it has one (projectionRef: the repeat made now),
 * so a date set or changed later places it again. Made only with takeV14's { series: true } (the series switch open).
 */
export type TakeV14Series = {
  kind: 'series'; ref: string; stepId: string; anchorRef: string; anchorTitle: string; projectionRef: string | null;
  title: string; memo: string | null; time: string | null; checklist: { id: string; title: string }[]; rule: TuRepeatRule; goal: TuGoal | null;
  start_unit: 'day' | 'week' | 'month' | 'monthday'; start_offset: number; end_count: number | null; until_offset: FlowOffset | null;
  offset: number;
  /** The 묶음 it sits in (its name, as a task's own_values.section), kept in the rule's ext.section (Codex r1 FIX 16). */
  section: string | null;
};
export type TakeV14Row = TakeV14Task | TakeV14Repeat | TakeV14Series;
export type TakeV14 = {
  /** In order: the 이정표, then each step (a task followed by its 하위 할 일, or a repeat). */
  rows: TakeV14Row[];
  /** Steps taken (an omitted one not counted): the import's 'affected'. */
  steps: number;
  milestones: number;
  /** 끝낸 걸로 on a repeat whose rule has no first day: left open. */
  doneSkipped: number;
};
export type TakeV14Reason = 'invalid' | 'empty';
export class TakeV14Error extends Error { constructor(readonly reason: TakeV14Reason) { super(reason); } }

const fail = (reason: TakeV14Reason): never => { throw new TakeV14Error(reason); };
const isFixed = (s: FlowStepV14) => s.when.unit === 'fixed';
/** The gap a counted day or same-day-of-month step is from its 이정표 (week/month periods have none). */
function gapOfWhen(s: FlowStepV14): TuGap | null {
  if (s.when.unit === 'day') return { months: 0, days: s.when.offset };
  if (s.when.unit === 'monthday') return { months: s.when.offset, days: 0 };
  return null;
}
/** A 마감 counted from the 이정표: days, or months and days (one counted from the 1st of a month has no gap). */
function gapOfDue(s: FlowStepV14): TuGap | null {
  const d = s.dueOffset;
  if (d === null || s.dueDate) return null;
  if (typeof d === 'number') return { months: 0, days: d };
  return d.first ? null : { months: d.months, days: d.days };
}

/** The 묶음 names as keys, each made unique ('짐', '짐 2'), by the draft's 묶음 key. */
function sectionNames(draft: FlowDraftV14): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>();
  for (const sec of draft.sections ?? []) {
    const base = sec.label.trim().slice(0, 100) || '묶음';
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base.slice(0, 95)} ${n}`;
    used.add(name);
    out.set(sec.key, name);
  }
  return out;
}

export function takeV14(draft: FlowDraftV14, choice: TakeChoiceV14, today: string, opts: { series?: boolean } = {}): TakeV14 {
  if (!isTuDate(today) || choice.anchor !== null && !isTuDate(choice.anchor)) fail('invalid');
  if (choice.early !== undefined && choice.early !== 'anchor' && choice.early !== 'today') fail('invalid');
  // 2-2: the steps the receiver started on their 기준 날 are taken as `day 0` (a start that follows it).
  draft = earlyDraft(draft, choice.early);
  const selected = new Set(choice.selected);
  if (!choice.selected.length || selected.size !== choice.selected.length || !choice.selected.every(id => draft.steps.some(s => s.id === id))) fail('invalid');
  if (('anchors' in choice || 'sections' in choice || 'years' in choice) && !choiceFitsDraft(choice, draft)) fail('invalid');
  let placed: ReturnType<typeof placeDraftV14>;
  try { placed = placeDraftV14(draft, choice, today); } catch { return fail('invalid'); }
  const keys = draftAnchorKeys(draft), first = keys[0];
  const dates = draftMilestoneDates(draft, choice);
  const anchors = draft.anchors ?? [];
  const named = new Set(anchors.map(a => a.key));
  const dropped = new Set(choice.sections ?? []);
  const names = sectionNames(draft);
  const sectionOf = (key: string | undefined | null) => (key && !dropped.has(key) ? names.get(key) ?? null : null);
  const rows: TakeV14Row[] = [];

  // 이정표 first: the steps link to them.
  anchors.forEach((a, i) => {
    const date = dates[a.key] ?? null;
    rows.push({
      kind: 'task', ref: 'm:' + a.key, stepId: null, anchorKey: a.key, parentRef: null, title: a.label, memo: null,
      do_unit: date ? 'day' : 'none', do_date: date, do_time: null, due_date: null, sort: i,
      milestone: true, base: a.base ? { ref: 'm:' + a.base.key, gap: { months: a.base.months, days: a.base.days } } : null, due_base: null,
      section: sectionOf(draft.sections?.find(sec => sec.anchorKey === a.key && !dropped.has(sec.key))?.key),
      goal: null, duration: null, done: false, done_on: null, offset: 0,
    });
  });

  let steps = 0, doneSkipped = 0;
  draft.steps.forEach((step, index) => {
    if (!selected.has(step.id)) return;
    const p = placed[index];
    const anchorKey = step.anchorKey ?? first;
    const anchorDate = dates[anchorKey] ?? null;
    const pick = canPickPast(step, p, anchorDate, today) ? choice.past[step.id] : undefined;
    if (pick?.action === 'omit') return;
    steps++;
    const origDate = p.movedFrom ?? p.date;
    const keepOriginal = pick?.action === 'date' && origDate !== null && pick.day === origDate;
    const applyPast = (p.past || pick !== undefined) && !keepOriginal;
    const done = applyPast && pick?.action === 'done';
    const moved = applyPast && !done;
    if (moved && pick?.action === 'date' && !(isTuDate(pick.day) && pick.day >= today)) fail('invalid');
    const date = moved ? (pick?.action === 'date' ? pick.day! : today) : (done || keepOriginal) && p.movedFrom ? p.movedFrom : p.date;
    const link = named.has(anchorKey) ? 'm:' + anchorKey : null;
    const sort = anchors.length + index;
    const offset = isFixed(step) ? 0 : step.when.offset;
    const goal = step.goal && isGoal(step.goal) ? { target: step.goal.target, unit: step.goal.unit } : null;
    // 날짜 미정 일정 보관: a repeat counted from a named 이정표, placed as the rule places it (not moved by a past pick).
    const keep = opts.series && step.repeat && link && p.kind === 'linked' && !moved && !done && step.when.unit !== 'none' && step.when.unit !== 'fixed';
    const seriesRow = (projectionRef: string | null): TakeV14Series => ({
      kind: 'series', ref: 'r:' + step.id, stepId: step.id, anchorRef: link!, anchorTitle: anchors.find(a => a.key === anchorKey)!.label, projectionRef, title: step.title, memo: step.description || null, time: step.time,
      checklist: step.subchecks.map(c => ({ id: c.id, title: c.title })), rule: step.repeat!.rule, goal,
      start_unit: step.when.unit as TakeV14Series['start_unit'], start_offset: step.when.offset,
      end_count: step.repeat!.untilOffset === null ? step.repeat!.count : null, until_offset: step.repeat!.untilOffset, offset,
      section: sectionOf(step.sectionKey),
    });

    if (step.repeat && date) {
      const series = seriesOf(draft, step, p.kind, anchorKey === first, anchorDate, p.date, date, moved);
      if (series) {
        const doneFirst = done && occurrencesBetween({ rule: step.repeat.rule, start_date: series.start, ends: series.ends, stopped_on: null, deleted_at: null }, series.start, series.start).length > 0;
        if (done && !doneFirst) doneSkipped++;
        rows.push({
          kind: 'repeat', ref: 's:' + step.id, stepId: step.id, title: step.title, memo: step.description || null, time: step.time,
          checklist: step.subchecks.map(c => ({ id: c.id, title: c.title })), rule: step.repeat.rule, start_date: series.start, ends: series.ends,
          goal, doneFirst, offset,
        });
        if (keep) rows.push(seriesRow('s:' + step.id));
        return;
      }
    }
    // Waiting for its 이정표's date, or no round of its rule on these days (Codex r1 FIX 11): the rule alone is kept, so a
    // later date places it.
    if (keep) { rows.push(seriesRow(null)); return; }
    // A repeat with no day (waiting, or none in its span) is one task with no date, its time in the note.
    const dateless = !!step.repeat;
    const at = dateless ? null : date;
    const unit = !at ? 'none' : moved ? 'day' : p.kind === 'linked' ? flowTaskUnit(step.when.unit as FlowStep['when']['unit']) : 'day';
    let due = p.dueDate;
    if (at && due && due < at) due = moved ? at : null;
    const gap = !moved && !dateless && p.kind === 'linked' ? gapOfWhen(step) : null;
    // A 마감 still counted from its 이정표 (not moved to the new day) keeps the link.
    const dueGap = !dateless && link && due === p.dueDate ? gapOfDue(step) : null;
    const words = dateless ? datelessMemo(step) : step.description;
    const duration = stepDuration(words);
    const memo = duration ? words.replace(/^걸리는 시간:[ \t]*\S.*$/gm, '').replace(/^\n+|\n+$/g, '').replace(/\n{2,}/g, '\n') : words;
    const ref = 's:' + step.id;
    rows.push({
      kind: 'task', ref, stepId: step.id, anchorKey: null, parentRef: null, title: step.title, memo: memo || null,
      do_unit: unit, do_date: at, do_time: unit === 'day' ? step.time : null, due_date: due, sort,
      milestone: false, base: gap && link ? { ref: link, gap } : null,
      due_base: dueGap && link ? { ref: link, gap: dueGap } : null,
      section: sectionOf(step.sectionKey), goal, duration, done, done_on: done ? at ?? today : null, offset,
    });
    step.subchecks.forEach((child, n) => rows.push({
      kind: 'task', ref: `${ref}#${n}`, stepId: step.id, anchorKey: null, parentRef: ref, title: child.title, memo: null,
      do_unit: 'none', do_date: null, do_time: null, due_date: null, sort: n,
      milestone: false, base: null, due_base: null, section: null, goal: null, duration: null, done, done_on: done ? at ?? today : null, offset,
    }));
  });
  if (!steps) fail('empty');
  return { rows, steps, milestones: anchors.length, doneSkipped };
}

/**
 * A repeat step's series from `date`: a counted one as the projection imports it (flow-import series: a "매주 안에" span runs
 * its weeks, an over one keeps its length from the new day), a 박힌 or undated one from its day with its end counted from its
 * 이정표. Null when it has no day of its rule in its span (it then goes in as a task with no date).
 */
function seriesOf(draft: FlowDraftV14, step: FlowStepV14, kind: 'linked' | 'fixed' | 'none', firstAnchor: boolean, anchorDate: string | null,
  placedDate: string | null, date: string, moved: boolean): { start: string; ends: TuRepeatEnd } | null {
  const r = step.repeat!;
  const ends = (end: string | null): TuRepeatEnd => (end ? { kind: 'until', date: end } : r.count ? { kind: 'count', count: r.count } : { kind: 'none' });
  let start = date, end: string | null = null;
  if (kind === 'linked' && anchorDate) {
    const plain = step as unknown as FlowStep, weeks = weekSpan(plain, anchorDate);
    if (weeks) return weeks.length ? { start: moved ? startOfWeek(date) : date, ends: { kind: 'count', count: weeks.length } } : null;
    end = r.untilOffset === null ? null : offsetDate(anchorDate, r.untilOffset);
    const cap = !draft.anchors?.length && draft.anchor === 'last' && firstAnchor ? (end !== null && end > anchorDate ? end : anchorDate) : null;
    if (moved) ({ start, end } = movedSeries(r.rule, stepStart(plain, anchorDate) ?? date, end, date, cap));
  } else {
    end = r.untilOffset !== null && anchorDate ? offsetDate(anchorDate, r.untilOffset) : null;
    if (moved && placedDate) ({ start, end } = movedSeries(r.rule, placedDate, end, date, null));
  }
  if (end !== null && end < start) return null;
  const schedule = { rule: r.rule, start_date: start, ends: ends(end), stopped_on: null, deleted_at: null };
  if (end !== null && nextOccurrence(schedule, start) === null) return null;
  return { start, ends: ends(end) };
}

/** A take's series row as stored by both writers (flow/put-v14 series.put, server/flow-import data_rows.anchorSeries). */
export function takeSeriesDraft(row: TakeV14Series, folderId: string, idOf: (ref: string) => string, origin: TuAnchorSeriesDraft['origin']): TuAnchorSeriesDraft {
  return {
    folder_id: folderId, anchor_task_id: idOf(row.anchorRef), anchor_title: row.anchorTitle, start_unit: row.start_unit, start_offset: row.start_offset,
    end_count: row.end_count, until_offset: row.until_offset,
    definition: { title: row.title, memo: row.memo, time: row.time, checklist: row.checklist, rule: row.rule,
      ...(row.goal ? { goal: { target: row.goal.target, unit: row.goal.unit } } : {}) },
    projection_id: row.projectionRef ? idOf(row.projectionRef) : null, origin, ext: row.section ? { section: row.section } : {},
  };
}

/** A task row's own_values with the refs turned into row ids, checked as the database checks it; null when it has none. */
export function takeOwnValues(t: TakeV14Task, idOf: (ref: string) => string): Record<string, unknown> | null {
  let own: Record<string, unknown> | null = t.goal ? nextGoal(null, t.goal) : null;
  if (t.duration) own = nextExtra(own, 'duration', t.duration);
  const out: Record<string, unknown> = { ...(own ?? {}) };
  if (t.milestone) out.milestone = true;
  if (t.base) out.base = { id: idOf(t.base.ref), gap: { months: t.base.gap.months, days: t.base.gap.days } };
  if (t.due_base) out.due_base = { id: idOf(t.due_base.ref), gap: { months: t.due_base.gap.months, days: t.due_base.gap.days } };
  if (t.section) out.section = t.section;
  if (!Object.keys(out).length) return null;
  if (!isValidOwnValues(out, { allowGoal: true, allowNull: true, allowAfter: true, allowBase: true })) fail('invalid');
  return out;
}
