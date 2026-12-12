// D1 & I2: Single pure placement function for following a Flow ('내 날짜로 따라 하기').
// Shared by app import (flow-import / take-v14 / projection), .ics export (public-v14 / projection),
// and preview (PublicV14Page / FollowSheet / preview-model / ImportFolder).
//
// Rule D1 (mode: 'start'):
// - Steps with their own dates (fixed or counted) keep them.
// - Week-style undated steps (1주차, 2주차 …) go on the first day of that week, counting from the start date.
// - If the first step has no date, it goes on the start date.
// - Each later undated step goes on the previous step's date + 1 day.
// - If a filled undated date would pass any later fixed/dated step in the list, clamp it so order never inverts.
//
// Rule I2 (mode: 'reference'):
// - The last step (or the step marked as D-day) lands on the reference date, and earlier steps are placed
//   backwards using the same gaps D1 would produce (keeping fixed dates and never inverting order).
import { addDays, daysBetween, isTuDate, startOfWeek } from '../compute/dates';
import type { FlowAnchorDef, FlowFixedDate, FlowOffset, FlowSectionDef, FlowStepV14 } from './types';

export type FollowDateMode = 'start' | 'reference';

export type FollowDateStep = Pick<FlowStepV14, 'id' | 'title' | 'when'> & {
  anchorKey?: string;
  sectionKey?: string;
  dueOffset?: FlowOffset | null;
  dueDate?: FlowFixedDate;
  repeat?: FlowStepV14['repeat'];
  /** Optional explicit D-day marker for reference-date mode (I2). */
  dday?: boolean;
};

export type PlaceFollowDatesOptions = {
  /** Start date in 'start' mode (D1), or reference date in 'reference' mode (I2). Null = no date chosen yet. */
  date: string | null;
  /** 'start' (default, Rule D1) or 'reference' (Rule I2). */
  mode?: FollowDateMode;
  /** Today's date for resolving year-less 'MM-DD' fixed dates (defaults to `date`). */
  today?: string | null;
  /** Explicit D-day step id for 'reference' mode (I2). */
  ddayStepId?: string | null;
  /** Flow anchor direction ('first' | 'last'). */
  anchor?: 'first' | 'last';
  /** Optional v1.4 milestone definitions & resolved/chosen root dates. */
  anchors?: readonly FlowAnchorDef[];
  anchorDates?: Readonly<Record<string, string | null>>;
  /** Optional v1.4 section definitions (section-level week labels like '1주차' and rule '라'). */
  sections?: readonly FlowSectionDef[];
  /** Optional receiver-picked years for year-less 'MM-DD' fixed dates. */
  years?: Readonly<Record<string, number>>;
  /**
   * Optional custom resolver for a step's own counted date from `anchorDate` (e.g. `stepStart` in projection.ts
   * for span repeats). Defaults to standard day/week/month/monthday calculation.
   */
  resolveCounted?: (step: FollowDateStep, anchorDate: string) => string | null;
  /**
   * Optional custom resolver for a step's own fixed date (e.g. `place-v14.ts` when rule '라' has extra context).
   */
  resolveFixed?: (step: FollowDateStep, index: number) => string | null;
};

export type PlacedFollowDate = {
  id: string;
  date: string | null;
  kind: 'fixed' | 'counted' | 'week' | 'filled' | 'none';
};

// Same false-positive guards as read/when.ts: exclude parking ('1주차장', '지하 1주차') and calendar month weeks ('12월 2주차').
const WEEK_NOT_AFTER = '(?!(?:장|권|비|료|칸|면)|\\s*(?:구역|타워|공간|가능|불가|지원|할인|등록|무료|차량|차이))';
const WEEK_SUFFIX = '차(?![이량례트단별익액])|째';
const WEEK_PREFIX_BAD = /(?:(?:지하|지상|제|야외|실내|무료|유료)|\d{1,2}\s*월|(?:이번|다음|지난|매)\s*(?:달|월))\s*$/;
const ORD_WEEK: Record<string, number> = { 첫째: 1, 첫: 1, 둘째: 2, 셋째: 3, 넷째: 4, 다섯째: 5, 여섯째: 6, 일곱째: 7, 여덟째: 8 };
const WEEK_RANGE_RE = new RegExp(`(?<![\\d.])(\\d{1,2})\\s*[~∼〜～\\-–]\\s*(\\d{1,2})\\s*주\\s*(?:${WEEK_SUFFIX})${WEEK_NOT_AFTER}`);
const WEEK_NUM_RE = new RegExp(`(?<![\\d.])(\\d{1,2})\\s*주\\s*(?:${WEEK_SUFFIX})${WEEK_NOT_AFTER}`);
const WEEK_ORD_RE = /(?<![가-힣])(첫째|첫|둘째|셋째|넷째|다섯째|여섯째|일곱째|여덟째)\s*주(?![가-힣])/;
const WEEK_EN_RE = /(?<![A-Za-z\d])Week\s*(\d{1,2})(?:\s*[-–~]\s*(\d{1,2}))?(?!\d)/i;
const DDAY_TITLE_RE = /(?<![A-Za-z])(?:D\s*[-−–]?\s*day(?![A-Za-z])|D\s*[-−–]\s*0(?!\d))|디데이/i;

/** 1-based week number from a week-style label ('1주차', '2주차', '1~2주차', 'Week 2', '둘째 주'), or null. */
export function weekNumberOf(text: string): number | null {
  if (!text) return null;
  const checkLead = (m: RegExpExecArray) => !m[0].includes('째') || !text.slice(0, m.index).trim();
  const range = WEEK_RANGE_RE.exec(text);
  if (range && !WEEK_PREFIX_BAD.test(text.slice(0, range.index)) && checkLead(range)) {
    const a = Number(range[1]), b = Number(range[2]);
    if (a >= 1 && b >= a) return a;
  }
  const num = WEEK_NUM_RE.exec(text);
  if (num && !WEEK_PREFIX_BAD.test(text.slice(0, num.index)) && checkLead(num)) {
    const n = Number(num[1]);
    if (n >= 1) return n;
  }
  const ord = WEEK_ORD_RE.exec(text);
  if (ord && !WEEK_PREFIX_BAD.test(text.slice(0, ord.index))) {
    return ORD_WEEK[ord[1]] ?? null;
  }
  const en = WEEK_EN_RE.exec(text);
  if (en) {
    const a = Number(en[1]), b = en[2] ? Number(en[2]) : a;
    if (a >= 1 && b >= a) return a;
  }
  return null;
}

function addMonths(date: string, months: number): string {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  const year = Math.floor(total / 12), month = total - year * 12 + 1;
  if (!(year >= 1 && year <= 9999)) throw new RangeError('month out of range');
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Number(date.slice(8, 10)), last);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function defaultCountedDate(step: FollowDateStep, anchor: string): string | null {
  const { unit, offset } = step.when;
  if (unit === 'none' || unit === 'fixed') return null;
  if (!isTuDate(anchor) || !Number.isSafeInteger(offset)) throw new RangeError('invalid relative date');
  if (unit === 'day') return addDays(anchor, offset);
  if (unit === 'week') return addDays(startOfWeek(anchor), offset * 7);
  if (unit === 'monthday') return addMonths(anchor, offset);
  const m = new Date(anchor.slice(0, 7) + '-01T12:00:00Z');
  m.setUTCMonth(m.getUTCMonth() + offset);
  if (!(m.getUTCFullYear() >= 1 && m.getUTCFullYear() <= 9999)) throw new RangeError('month out of range');
  return m.toISOString().slice(0, 10);
}

type FixedDayParts = { year: number | null; month: number; day: number };

function parseFixedDay(date: FlowFixedDate): FixedDayParts | null {
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (full) return isTuDate(date) ? { year: +full[1], month: +full[2], day: +full[3] } : null;
  const md = /^(\d{2})-(\d{2})$/.exec(date);
  if (!md) return null;
  const month = +md[1], day = +md[2];
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate()
    ? { year: null, month, day } : null;
}

function realYmd(year: number, month: number, day: number): string | null {
  const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isTuDate(date) ? date : null;
}

function placeFixedDay(day: FixedDayParts, side: 'before' | 'after' | 'none', refDate: string | null, today: string): string | null {
  if (day.year !== null) return realYmd(day.year, day.month, day.day);
  if (!refDate || side === 'none') {
    const y0 = Number(today.slice(0, 4));
    for (let y = y0; y <= y0 + 8; y++) { const d = realYmd(y, day.month, day.day); if (d && d >= today) return d; }
    return null;
  }
  const ry = Number(refDate.slice(0, 4));
  if (side === 'before') {
    const floor = addMonths(refDate, -12);
    for (let y = ry; y >= ry - 1; y--) { const d = realYmd(y, day.month, day.day); if (d && d <= refDate && d >= floor) return d; }
  } else {
    const ceil = addMonths(refDate, 12);
    for (let y = ry; y <= ry + 1; y++) { const d = realYmd(y, day.month, day.day); if (d && d >= refDate && d <= ceil) return d; }
  }
  return null;
}

function applyMonthDayGap(date: string, gap: { months: number; days: number }): string | null {
  try {
    return addDays(addMonths(date, gap.months), gap.days);
  } catch {
    return null;
  }
}

function yearDay(year: number, month: number, day: number): string | null {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
  return isTuDate(date) ? date : null;
}

function milestoneDateMap(anchors: readonly FlowAnchorDef[] | undefined, given: Readonly<Record<string, string | null>> | undefined, fallbackFirst: string | null): Record<string, string | null> {
  if (!anchors?.length) return { default: fallbackFirst };
  const out: Record<string, string | null> = {};
  anchors.forEach((a, i) => {
    if (!a.base) {
      out[a.key] = given && Object.hasOwn(given, a.key) ? given[a.key] ?? null : i === 0 ? fallbackFirst : null;
    }
  });
  for (let pass = 0; pass < anchors.length; pass++) {
    for (const a of anchors) {
      if (a.base) {
        const parent = out[a.base.key] ?? null;
        out[a.key] = parent ? applyMonthDayGap(parent, { months: a.base.months, days: a.base.days }) : null;
      }
    }
  }
  return out;
}

function defaultFixedDate(
  steps: readonly FollowDateStep[],
  index: number,
  options: PlaceFollowDatesOptions,
  dates: Record<string, string | null>,
  today: string | null,
): string | null {
  const s = steps[index];
  if (s.when.unit !== 'fixed') return null;
  const a = parseFixedDay(s.when.date);
  if (!a) return null;
  const picked = options.years && Object.hasOwn(options.years, s.id) ? options.years[s.id] : undefined;
  if (picked !== undefined) return yearDay(picked, a.month, a.day);
  if (a.year !== null) return yearDay(a.year, a.month, a.day);
  const refToday = today ?? options.date;
  if (!refToday) return null;
  const firstKey = options.anchors?.[0]?.key ?? 'default';
  const secAnchor = s.sectionKey ? options.sections?.find(x => x.key === s.sectionKey)?.anchorKey ?? null : null;
  const key = secAnchor ?? firstKey;
  const lean = (st: FollowDateStep): number | null => {
    if ((st.anchorKey ?? firstKey) !== key) return null;
    if (st.when.unit !== 'none' && st.when.unit !== 'fixed') {
      return st.when.unit === 'day' ? st.when.offset : st.when.unit === 'week' ? st.when.offset * 7 : st.when.offset * 30;
    }
    if (st.dueOffset == null || st.dueDate) return null;
    return typeof st.dueOffset === 'number' ? st.dueOffset : st.dueOffset.months * 30 + st.dueOffset.days;
  };
  let pick: number | null = null;
  for (let i = index - 1; i >= 0 && pick === null; i--) pick = lean(steps[i]);
  for (let i = index + 1; i < steps.length && pick === null; i++) pick = lean(steps[i]);
  const refDate = dates[key] ?? null;
  return placeFixedDay(a, refDate ? (pick !== null && pick < 0 ? 'before' : 'after') : 'none', refDate, refToday);
}

/** Week number for an undated step: its own title first, else the first step of a week-labelled section. */
function stepWeekNumber(
  steps: readonly FollowDateStep[],
  index: number,
  sections: readonly FlowSectionDef[] | undefined,
): number | null {
  const s = steps[index];
  const own = weekNumberOf(s.title);
  if (own !== null) return own;
  if (s.sectionKey && sections?.length && (index === 0 || steps[index - 1].sectionKey !== s.sectionKey)) {
    const sec = sections.find(x => x.key === s.sectionKey);
    if (sec) return weekNumberOf(sec.label);
  }
  return null;
}

/** Find the D-day step index for reference-date mode (I2). */
function resolveDdayIndex(steps: readonly FollowDateStep[], options: PlaceFollowDatesOptions): number {
  if (options.ddayStepId) {
    const byId = steps.findIndex(s => s.id === options.ddayStepId);
    if (byId >= 0) return byId;
  }
  const explicit = steps.findIndex(s => s.dday === true);
  if (explicit >= 0) return explicit;
  if (options.anchor === 'last') {
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i].when.unit === 'day' && steps[i].when.offset === 0) return i;
    }
  }
  for (let i = steps.length - 1; i >= 0; i--) {
    if (DDAY_TITLE_RE.test(steps[i].title)) return i;
  }
  return steps.length - 1;
}

type Prepared = {
  ownDate: (string | null)[];
  ownKind: PlacedFollowDate['kind'][];
  fillable: boolean[];
};

function prepareSteps(
  steps: readonly FollowDateStep[],
  baseDate: string | null,
  options: PlaceFollowDatesOptions,
  ignoreFixed: boolean,
): Prepared {
  const n = steps.length;
  const ownDate: (string | null)[] = new Array(n).fill(null);
  const ownKind: PlacedFollowDate['kind'][] = new Array(n).fill('none');
  const fillable: boolean[] = new Array(n).fill(false);
  const firstKey = options.anchors?.[0]?.key ?? 'default';
  const hasNamedAnchors = !!options.anchors?.length;
  const dates = milestoneDateMap(options.anchors, options.anchorDates, baseDate);
  const counted = options.resolveCounted ?? defaultCountedDate;
  const today = options.today ?? baseDate;

  for (let i = 0; i < n; i++) {
    const s = steps[i];
    if (s.when.unit === 'fixed') {
      if (ignoreFixed) {
        fillable[i] = true;
      } else {
        const d = options.resolveFixed ? options.resolveFixed(s, i) : defaultFixedDate(steps, i, options, dates, today);
        ownDate[i] = d;
        ownKind[i] = d ? 'fixed' : 'none';
      }
      continue;
    }
    if (s.when.unit !== 'none') {
      const aKey = s.anchorKey ?? firstKey;
      const aDate = hasNamedAnchors ? (dates[aKey] ?? null) : baseDate;
      if (aDate) {
        const d = counted(s, aDate);
        ownDate[i] = d;
        ownKind[i] = d ? 'counted' : 'none';
      }
      // If a counted step leans on an unset milestone (or no date yet), it waits rather than being filled.
      continue;
    }
    // Undated step (when.unit === 'none')
    const wk = stepWeekNumber(steps, i, options.sections);
    if (wk !== null) {
      if (baseDate) {
        ownDate[i] = addDays(baseDate, (wk - 1) * 7);
        ownKind[i] = 'week';
      }
      continue;
    }
    // Plain undated step (steps with repeat/dueDate/dueOffset keep their own e2/Q5 rules in v1.4 when unmanaged).
    if (!s.repeat && !s.dueDate && s.dueOffset == null) {
      fillable[i] = true;
    }
  }
  return { ownDate, ownKind, fillable };
}

function placeForward(
  steps: readonly FollowDateStep[],
  startDate: string | null,
  options: PlaceFollowDatesOptions,
  ignoreFixed = false,
): PlacedFollowDate[] {
  const n = steps.length;
  const { ownDate, ownKind, fillable } = prepareSteps(steps, startDate, options, ignoreFixed);
  if (!startDate) {
    return steps.map((s, i) => ({ id: s.id, date: ownDate[i], kind: ownKind[i] }));
  }

  // Suffix minimum of later own dates (fixed / counted / week) so filled undated steps never invert order.
  const minLater: (string | null)[] = new Array(n).fill(null);
  let nextMin: string | null = null;
  for (let i = n - 1; i >= 0; i--) {
    minLater[i] = nextMin;
    if (ownDate[i] !== null && (nextMin === null || ownDate[i]! < nextMin)) {
      nextMin = ownDate[i];
    }
  }

  const out: PlacedFollowDate[] = new Array(n);
  let prev: string | null = null;
  for (let i = 0; i < n; i++) {
    if (ownDate[i] !== null) {
      out[i] = { id: steps[i].id, date: ownDate[i], kind: ownKind[i] };
      prev = ownDate[i];
      continue;
    }
    if (!fillable[i]) {
      out[i] = { id: steps[i].id, date: null, kind: 'none' };
      continue;
    }
    let cand = prev === null ? startDate : addDays(prev, 1);
    if (minLater[i] !== null && cand > minLater[i]!) cand = minLater[i]!;
    out[i] = { id: steps[i].id, date: cand, kind: 'filled' };
    prev = cand;
  }
  return out;
}

/**
 * Single pure date-placement function for following a Flow (Rule D1 & Rule I2).
 *
 * - mode `'start'` (default, Rule D1): places undated steps starting at `date` (+1 day each, clamped to any
 *   later fixed/dated step) and places week-style steps (`1주차`, `2주차` …) on the first day of that week.
 * - mode `'reference'` (Rule I2): lands the D-day step (or last step) on `date` and places earlier steps
 *   backwards using the same gaps D1 would produce.
 */
export function placeFollowDates(
  steps: readonly FollowDateStep[],
  options: PlaceFollowDatesOptions,
): PlacedFollowDate[] {
  if (!steps.length) return [];
  const { date, mode = 'start' } = options;
  if (date !== null && !isTuDate(date)) throw new RangeError('invalid date');
  if (options.today != null && !isTuDate(options.today)) throw new RangeError('invalid today');

  if (mode === 'start' || date === null) {
    return placeForward(steps, date, options);
  }

  // Rule I2 (reference-date mode): land the D-day step (or last step) on `date`.
  const refIdx = resolveDdayIndex(steps, options);
  const hasFixed = steps.some(s => s.when.unit === 'fixed');

  // When no fixed calendar dates exist, D1 gaps are shift-invariant: probe from `date` and shift so refIdx lands on `date`.
  if (!hasFixed) {
    const probe = placeForward(steps, date, options);
    const probeRef = probe[refIdx]?.date ?? null;
    if (probeRef !== null) {
      const shift = daysBetween(probeRef, date);
      const effectiveStart = addDays(date, shift);
      return placeForward(steps, effectiveStart, options);
    }
  }

  // Fallback when a fixed calendar date prevents forward D1 from reaching `date` at refIdx:
  // keep fixed dates pinned, compute relative/week steps from the non-fixed probe's start date,
  // pin refIdx (if fillable) to `date`, and walk backwards before refIdx / forwards after refIdx without inverting.
  const noFixedProbe = placeForward(steps, date, options, true);
  const nfRef = noFixedProbe[refIdx]?.date ?? date;
  const effectiveStart = addDays(date, daysBetween(nfRef, date));
  const { ownDate, ownKind, fillable } = prepareSteps(steps, effectiveStart, options, false);

  const n = steps.length;
  const placed: (string | null)[] = [...ownDate];
  const kinds: PlacedFollowDate['kind'][] = [...ownKind];
  if (placed[refIdx] === null && fillable[refIdx]) {
    placed[refIdx] = date;
    kinds[refIdx] = 'filled';
  }

  // Prefix max of earlier pinned dates and suffix min of later pinned dates.
  const maxEarlier: (string | null)[] = new Array(n).fill(null);
  let prevMax: string | null = null;
  for (let i = 0; i < n; i++) {
    maxEarlier[i] = prevMax;
    if (placed[i] !== null && (prevMax === null || placed[i]! > prevMax)) prevMax = placed[i];
  }
  const minLater: (string | null)[] = new Array(n).fill(null);
  let nextMin: string | null = null;
  for (let i = n - 1; i >= 0; i--) {
    minLater[i] = nextMin;
    if (placed[i] !== null && (nextMin === null || placed[i]! < nextMin)) nextMin = placed[i];
  }

  // Place earlier fillable steps backwards from refIdx.
  let nextDate: string | null = placed[refIdx];
  for (let i = refIdx - 1; i >= 0; i--) {
    if (placed[i] !== null) {
      nextDate = placed[i];
      continue;
    }
    if (!fillable[i]) continue;
    let cand = nextDate ? addDays(nextDate, -1) : date;
    if (minLater[i] !== null && cand > minLater[i]!) cand = minLater[i]!;
    if (maxEarlier[i] !== null && cand < maxEarlier[i]!) cand = maxEarlier[i]!;
    placed[i] = cand;
    kinds[i] = 'filled';
    nextDate = cand;
  }

  // Place later fillable steps forwards after refIdx.
  let prevDate: string | null = placed[refIdx];
  for (let i = refIdx + 1; i < n; i++) {
    if (placed[i] !== null) {
      prevDate = placed[i];
      continue;
    }
    if (!fillable[i]) continue;
    let cand = prevDate ? addDays(prevDate, 1) : date;
    if (minLater[i] !== null && cand > minLater[i]!) cand = minLater[i]!;
    placed[i] = cand;
    kinds[i] = 'filled';
    prevDate = cand;
  }

  return steps.map((s, i) => ({ id: s.id, date: placed[i], kind: kinds[i] }));
}
