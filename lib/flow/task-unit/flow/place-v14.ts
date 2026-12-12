// 묶음 v1.4 D4' Flow 판 놓기 (dev-v14-parse note '판 변환 — 가져오기 쪽이 지켜야 할 것'; BATCH-PLAN §10 규칙 '라', §12).
// The dates each step of a FlowDraftV14 gets when it is taken with a TakeChoiceV14 on `today`:
// - milestones: a root one has the date chosen (null = 나중에 정하기); a chained one is counted from its parent (applyGap);
// - a counted step (day/week/month/monthday) goes through the projection (stepPlacement, stepDue) with its own milestone's
//   date (anchorKey; none = the first milestone), so a one-milestone Flow places exactly as the projection does;
// - a 'fixed' step keeps a 'YYYY-MM-DD' and places an 'MM-DD' by rule '라' (read/preview placeDay): it leans on its 묶음's
//   milestone, else the first; the nearest step above linked to that milestone (by date or by 마감) says before/after, else the
//   nearest below, else after. A year-less day whose own 마감 is linked is the latest such day before that 마감; a year-less
//   period with no milestone side is the one still open on the import day (as the paste preview reads it);
// - an undated step with a 마감 or a repeat is placed on the import day (e2, Q5);
// - a start already over whose 마감 is not is moved to the import day (결정판 8차); otherwise a day over is `past`.
// A Flow without those keys (placesAsProjection: every Flow the import can save today, published Flows being read without
// them) is placed by the projection itself, step for step as flow-import saves it (resolveFlowSelection): an undated step
// stays undated with its 마감 counted from the anchor (Codex int-v14 r1 FIX 4: the preview is the save).
// Pure (no clock). The import preview reads it now; the Flow import reads it once V14 takes open (FLOWME_TU_DATES_WRITE).
import { daysBetween, isTuDate, periodEnd } from '../compute/dates';
import { applyGap } from '../model/task-base';
import { FIRST_CUT_QA } from './first-cut-qa';
import { placeFollowDates, type FollowDateMode } from './follow-dates';
import { flowTaskUnit, offsetDate, stepDue, stepPlacement, stepStart, weekSpan } from './projection';
import { placeDay } from './read/preview';
import type { ReadDay } from './read/types';
import type { FlowDraftV14, FlowFixedDate, FlowFixedWhen, FlowStep, FlowStepV14, FlowWhen, TakeChoiceV14 } from './types';

// Here, not in flow/types: flow/types is on the first load (server/flow-wire) and only this lazy code reads it (G-02).
const isFixedWhen = (w: FlowWhen): w is FlowFixedWhen => w.unit === 'fixed';

/** The one milestone of a Flow that names none (a pre-v1.4 Flow, or a v1.4 one without `anchors`). */
export const FLOW_FIRST_ANCHOR = 'default';

export type PlacedStepV14 = {
  id: string;
  /** The milestone the step's date or 마감 counts from (none named = the first); null for a step that leans on none. */
  anchorKey: string | null;
  kind: 'linked' | 'fixed' | 'none';
  date: string | null;
  dueDate: string | null;
  /** Leans on a milestone with no date yet (나중에 정하기): no date until it gets one. */
  waiting: boolean;
  /** Over before the import day (its period's end, or its 마감). */
  past: boolean;
  /** The start it had when it was over but its 마감 was not (결정판 8차): it is placed on the import day instead. */
  movedFrom: string | null;
  /** A year-less day placed more than half a year from its milestone ('year-far'). */
  yearFar: boolean;
  /** A fixed day that has no place (02-29 with no leap year in reach), or a 마감 before its day: 'unreadable'. */
  unreadable: boolean;
};

/** A direct past choice can apply after the start period ends, even while its deadline is still ahead. */
export function canPickPast(step: FlowStepV14, placed: PlacedStepV14, anchorDate: string | null, today: string): boolean {
  if (placed.past || placed.movedFrom !== null) return true;
  const unit = placed.kind !== 'linked' ? 'day'
    : anchorDate && weekSpan(step as FlowStep, anchorDate) ? 'week' : flowTaskUnit(step.when.unit as FlowStep['when']['unit']);
  const end = periodEnd(unit, placed.date);
  return end !== null && end < today;
}

/** The milestone keys in order; a Flow without `anchors` has one, FLOW_FIRST_ANCHOR. */
export function draftAnchorKeys(draft: Pick<FlowDraftV14, 'anchors'>): string[] {
  return draft.anchors?.length ? draft.anchors.map(a => a.key) : [FLOW_FIRST_ANCHOR];
}

/** Each milestone's date: a root one from the choice (the first falls back to `choice.anchor`), a chained one counted. */
export function draftMilestoneDates(draft: Pick<FlowDraftV14, 'anchors'>, choice: Pick<TakeChoiceV14, 'anchor' | 'anchors'>): Record<string, string | null> {
  const anchors = draft.anchors ?? [];
  if (!anchors.length) return { [FLOW_FIRST_ANCHOR]: choice.anchor };
  const given = (key: string, i: number) =>
    choice.anchors && Object.hasOwn(choice.anchors, key) ? choice.anchors[key] ?? null : i === 0 ? choice.anchor : null;
  const out: Record<string, string | null> = {};
  anchors.forEach((a, i) => { if (!a.base) out[a.key] = given(a.key, i); });
  for (let pass = 0; pass < anchors.length; pass++)
    for (const a of anchors) if (a.base) {
      const parent = out[a.base.key] ?? null;
      out[a.key] = parent ? applyGap(parent, { months: a.base.months, days: a.base.days }) : null;
    }
  return out;
}

/** 'MM-DD' or 'YYYY-MM-DD' as a day to place (null: not one of those). */
export function fixedDay(date: FlowFixedDate): ReadDay | null {
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (full) return isTuDate(date) ? { year: +full[1], month: +full[2], day: +full[3], weekday: null } : null;
  const md = /^(\d{2})-(\d{2})$/.exec(date);
  if (!md) return null;
  const month = +md[1], day = +md[2];
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate() ? { year: null, month, day, weekday: null } : null;
}

const counted = (s: FlowStepV14) => !isFixedWhen(s.when) && s.when.unit !== 'none';

/**
 * FLOW-A2-SPEC 2-2 시작 날 묻기: the steps whose start is unclear: a one-off with no start and only a 마감 after its 기준 날
 * (`when: none`, dueOffset > 0) in a Flow with 이정표. Placed from the day taken unless the receiver picks the 기준 날.
 */
export function startUnclearSteps(draft: Pick<FlowDraftV14, 'anchors' | 'steps'>): FlowStepV14[] {
  if (!draft.anchors?.length) return [];
  return draft.steps.filter(s => !s.repeat && s.when.unit === 'none' && !s.dueDate && s.dueOffset !== null &&
    (typeof s.dueOffset === 'number' ? s.dueOffset : s.dueOffset.months * 30 + s.dueOffset.days) > 0);
}
/** early 'anchor': those steps start on their 기준 날 (`day 0`, so they follow it); 'today' or none (old apps) changes nothing. */
export function earlyDraft<D extends Pick<FlowDraftV14, 'anchors' | 'steps'>>(draft: D, early: TakeChoiceV14['early']): D {
  if (early !== 'anchor') return draft;
  const ids = new Set(startUnclearSteps(draft).map(s => s.id));
  return ids.size ? { ...draft, steps: draft.steps.map(s => (ids.has(s.id) ? { ...s, when: { unit: 'day' as const, offset: 0 } } : s)) } : draft;
}

/**
 * No 이정표 or 묶음 and no step with anchorKey, sectionKey, dueDate, a 'fixed' day or a repeat with no day of its own: the
 * projection places it. Flow 보내기 F3: a repeat with no day ('날짜 없이 순서만', publishable since F3) starts on the import day
 * (e2) instead of going in as one task with no date, so such a Flow is placed by the v1.4 rules (the import saves it with
 * flow/take-v14, which reads this same placement).
 */
export function placesAsProjection(draft: FlowDraftV14): boolean {
  return !draft.anchors?.length && !draft.sections?.length &&
    !draft.steps.some(s => s.anchorKey != null || s.sectionKey != null || s.dueDate != null || isFixedWhen(s.when) || !!s.repeat && s.when.unit === 'none');
}
/** A step as the projection places it with `anchor` (resolveFlowSelection before a past pick). */
function projected(s: FlowStepV14, anchor: string | null, today: string): PlacedStepV14 {
  const step = s as unknown as FlowStep, isCounted = counted(s), leans = isCounted || s.dueOffset !== null;
  const placed = stepPlacement(step, anchor, today);
  return {
    id: s.id, anchorKey: leans ? FLOW_FIRST_ANCHOR : null, kind: isCounted ? 'linked' : 'none', date: placed.date,
    dueDate: anchor ? stepDue(step, anchor) : null, waiting: !anchor && leans, past: placed.past, movedFrom: null, yearFar: false, unreadable: false,
  };
}
/** Days, roughly, from a milestone to a step that leans on it by its date, else by its 마감 (null: it leans on another or none). */
function leanDays(s: FlowStepV14, key: string, first: string): number | null {
  if ((s.anchorKey ?? first) !== key) return null;
  if (counted(s)) {
    const w = s.when as Exclude<FlowStepV14['when'], { unit: 'fixed' }>;
    return w.unit === 'day' ? w.offset : w.unit === 'week' ? w.offset * 7 : w.offset * 30;
  }
  if (s.dueOffset === null || s.dueDate) return null;
  return typeof s.dueOffset === 'number' ? s.dueOffset : s.dueOffset.months * 30 + s.dueOffset.days;
}

/** Rule '라': which side of its milestone a year-less fixed step falls, and that milestone. */
function fixedSide(draft: FlowDraftV14, index: number, first: string): { key: string; side: 'before' | 'after' } {
  const step = draft.steps[index];
  const key = (step.sectionKey ? draft.sections?.find(x => x.key === step.sectionKey)?.anchorKey : null) ?? first;
  let pick: number | null = null;
  for (let i = index - 1; i >= 0 && pick === null; i--) pick = leanDays(draft.steps[i], key, first);
  for (let i = index + 1; i < draft.steps.length && pick === null; i++) pick = leanDays(draft.steps[i], key, first);
  return { key, side: pick !== null && pick < 0 ? 'before' : 'after' };
}

/** `year`'s day of a 박힌 날짜 picked in the preview (02-29 in a common year is the 28th, as the sheet's year chip shows it). */
function yearDay(year: number, month: number, day: number): string | null {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
  return isTuDate(date) ? date : null;
}

export type PlaceDraftV14Options = {
  /** Fill undated steps with D1 (placeFollowDates). Defaults to true for Flows without named milestones (anchor !== 'last') and FIRST_CUT_QA otherwise. */
  followDates?: boolean;
  /** Optional placement mode ('start' for D1, 'reference' for I2). */
  mode?: FollowDateMode;
  /** Optional explicit D-day step id for reference mode (I2). */
  ddayStepId?: string | null;
};

/** `choice.years` (Codex next1 r1 FIX 3): a 박힌 날짜 whose year was picked in the preview is on that year, not rule '라'. */
export function placeDraftV14(
  draft: FlowDraftV14,
  choice: Pick<TakeChoiceV14, 'anchor' | 'anchors' | 'years' | 'early'>,
  today: string,
  options: PlaceDraftV14Options = {},
): PlacedStepV14[] {
  if (!isTuDate(today)) throw new RangeError('today');
  draft = earlyDraft(draft, choice.early);
  const hasNamedAnchors = !!draft.anchors?.length;
  const useFollow = options.followDates ?? (hasNamedAnchors ? FIRST_CUT_QA : draft.anchor !== 'last');
  if (placesAsProjection(draft)) {
    const base = draft.steps.map(s => projected(s, choice.anchor, today));
    if (useFollow && choice.anchor !== null) {
      const filled = placeFollowDates(draft.steps, {
        date: choice.anchor,
        mode: options.mode,
        ddayStepId: options.ddayStepId,
        today,
        anchor: draft.anchor,
        sections: draft.sections,
        resolveCounted: (st, a) => stepStart(st as unknown as FlowStep, a),
      });
      return base.map((p, i) => {
        if (p.waiting) return p;
        if (options.mode !== 'reference' && (p.date !== null || draft.steps[i].when.unit !== 'none')) return p;
        const d = filled[i]?.date ?? null;
        if (!d) return p;
        const past = d < today && !(p.dueDate !== null && p.dueDate >= d && p.dueDate >= today);
        return { ...p, anchorKey: p.anchorKey ?? FLOW_FIRST_ANCHOR, date: d, past };
      });
    }
    return base;
  }
  const first = draftAnchorKeys(draft)[0];
  const dates = draftMilestoneDates(draft, choice);
  const results = draft.steps.map((s, index): PlacedStepV14 => {
    const anchorKey = s.anchorKey ?? first;
    const anchorDate = dates[anchorKey] ?? null;
    const out: PlacedStepV14 = {
      id: s.id, anchorKey: null, kind: 'none', date: null, dueDate: null, waiting: false, past: false, movedFrom: null, yearFar: false, unreadable: false,
    };
    const dueOf = (from: string | null): string | null => {
      if (s.dueDate) {
        const b = fixedDay(s.dueDate);
        return b ? placeDay(b, 'after', from ?? today, today) : null;
      }
      if (s.dueOffset === null) return null;
      out.anchorKey = anchorKey;
      if (!anchorDate) { out.waiting = true; return null; }
      return offsetDate(anchorDate, s.dueOffset);
    };
    if (counted(s)) {
      out.kind = 'linked';
      out.anchorKey = anchorKey;
      if (!anchorDate) out.waiting = true;
      else {
        const placed = stepPlacement(s as unknown as FlowStep, anchorDate, today);
        out.date = placed.date;
        out.past = placed.past;
        out.dueDate = s.dueDate ? dueOf(out.date) : stepDue(s, anchorDate);
      }
    } else if (isFixedWhen(s.when)) {
      out.kind = 'fixed';
      const a = fixedDay(s.when.date);
      if (!a) out.unreadable = true;
      else {
        let ref: { side: 'before' | 'after' | 'none'; refDate: string | null } = { side: 'none', refDate: null };
        let farFrom: string | null = null;
        if (a.year === null) {
          const side = fixedSide(draft, index, first);
          ref = { side: side.side, refDate: dates[side.key] ?? null };
          farFrom = ref.refDate;
          const b = s.dueDate ? fixedDay(s.dueDate) : null;
          if (!ref.refDate && b && b.year === null) {
            const a0 = placeDay(a, 'before', today, today), b0 = a0 ? placeDay(b, 'after', a0, today) : null;
            if (a0 && b0 && b0 >= today) { ref = { side: 'before', refDate: today }; farFrom = null; }
          }
          if (s.dueOffset !== null && !s.dueDate && anchorDate) { ref = { side: 'before', refDate: offsetDate(anchorDate, s.dueOffset) }; farFrom = null; }
        }
        const picked = choice.years && Object.hasOwn(choice.years, s.id) ? choice.years[s.id] : undefined;
        out.date = picked !== undefined ? yearDay(picked, a.month, a.day) : placeDay(a, ref.side, ref.refDate, today);
        if (!out.date) out.unreadable = true;
        else if (farFrom && Math.abs(daysBetween(farFrom, out.date)) > 182) out.yearFar = true;
        out.dueDate = dueOf(out.date);
      }
    } else if (s.dueDate || s.dueOffset !== null || s.repeat) {
      out.date = today;
      out.dueDate = dueOf(today);
    }
    if (out.date && out.dueDate && out.dueDate < out.date) { out.dueDate = null; out.unreadable = true; }
    if (out.kind === 'linked' && out.past && out.dueDate && out.dueDate >= today) out.past = false;
    if (out.kind !== 'linked' && out.date && out.date < today) {
      if (out.dueDate && out.dueDate >= today) { out.movedFrom = out.date; out.date = today; } else out.past = true;
    }
    return out;
  });

  if (useFollow) {
    const followDate = hasNamedAnchors ? (dates[first] ?? choice.anchor) : choice.anchor;
    if (followDate !== null) {
      const filled = placeFollowDates(draft.steps, {
        date: followDate,
        mode: options.mode,
        ddayStepId: options.ddayStepId,
        today,
        anchor: draft.anchor,
        anchors: draft.anchors,
        anchorDates: dates,
        sections: draft.sections,
        years: choice.years,
        resolveCounted: (st, a) => stepStart(st as unknown as FlowStep, a),
        resolveFixed: (_st, idx) => (results[idx].kind === 'fixed' ? results[idx].date : null),
      });
      for (let i = 0; i < results.length; i++) {
        const out = results[i];
        if (out.waiting || out.unreadable) continue;
        if (options.mode !== 'reference' && (out.date !== null || draft.steps[i].when.unit !== 'none')) continue;
        const d = filled[i]?.date ?? null;
        if (!d || d === out.date) continue;
        out.date = d;
        out.anchorKey = out.anchorKey ?? first;
        if (out.dueDate && out.dueDate < out.date) { out.dueDate = null; out.unreadable = true; }
        out.past = false;
        out.movedFrom = null;
        if (out.date < today) {
          if (out.dueDate && out.dueDate >= today) { out.movedFrom = out.date; out.date = today; }
          else out.past = true;
        }
      }
    }
  }
  return results;
}
