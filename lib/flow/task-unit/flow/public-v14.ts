// Flow 보내기 F4 (FLOW-WRITE-SEND-PLAN-v2 §5-5, §2): pure receiver-side projection for v1.4 drafts and published Flows.
// Reads ONLY F1 allowlisted draft keys (never private memos, real sender milestone dates, task/folder/user ids).
// Loaded only from /f public routes — never imported on the app's first load (TuApp / v4-parts).
import { addDays, isTuDate } from '../compute/dates';
import { buildPublicCalendar, type PublicCalendarStep } from '../export/calendar';
import { isGoal, type TuGoal } from '../model/goal';
import type { TuRepeatEnd, TuRepeatRule } from '../model/stage3';
import type { TuGap } from '../model/task-base';
import { nextOccurrence } from '../repeat/engine';
import { FIRST_CUT_QA } from './first-cut-qa';
import { isPublicKey, isVersionKey } from '../server/flow-wire';
import { gapWords, planTextOf, ruleWords } from './folder-to-flow';
import { FLOW_FIRST_ANCHOR, draftAnchorKeys, draftMilestoneDates, placeDraftV14, type PlaceDraftV14Options, type PlacedStepV14 } from './place-v14';
import { flowTaskUnit, offsetDate, weekSpan } from './projection';
import { fitPositions, publicFitVersion, readPublicFit, writePublicFit } from './public-fit';
import type {
  FlowAnchorDef,
  FlowDraftV14,
  FlowOffset,
  FlowPublicV14,
  FlowSectionDef,
  FlowSource,
  FlowStep,
  FlowStepV14,
  FlowUnit,
  FlowWhen,
  TakeChoiceV14,
} from './types';

export type PublicV14Input = FlowDraftV14 | FlowPublicV14;

/** 바깥 연결 v1.2 맞추기: the lines (step ids) and whole 단계 (section keys) the receiver left out. Device memory only. */
export type PublicV14Off = { steps: ReadonlySet<string>; sections: ReadonlySet<string> };
export const NO_OFF: PublicV14Off = { steps: new Set(), sections: new Set() };
/** A line is out when it was left out itself or its 단계 was left out whole. */
export const isOffStep = (off: PublicV14Off, step: Pick<FlowStepV14, 'id' | 'sectionKey'>): boolean =>
  off.steps.has(step.id) || (!!step.sectionKey && off.sections.has(step.sectionKey));

const WEEKDAYS_KO = ['월', '화', '수', '목', '금', '토', '일'] as const;

function safeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw || raw.length > 2048) return '';
  try {
    const u = new URL(raw);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u.href : '';
  } catch {
    return '';
  }
}

function cleanRule(r: TuRepeatRule): TuRepeatRule {
  const out: TuRepeatRule = { freq: r.freq };
  if (r.interval !== undefined) out.interval = r.interval;
  if (Array.isArray(r.weekdays)) out.weekdays = [...r.weekdays];
  if (r.month_day !== undefined) out.month_day = r.month_day;
  if (r.nth) out.nth = { week: r.nth.week, weekday: r.nth.weekday };
  if (r.month !== undefined) out.month = r.month;
  if (r.period_only !== undefined) out.period_only = r.period_only;
  if (Array.isArray(r.months)) out.months = [...r.months];
  if (r.from !== undefined) out.from = r.from;
  if (r.calendar !== undefined) out.calendar = r.calendar;
  if (r.leap !== undefined) out.leap = r.leap;
  return out;
}

function cleanOffset(o: FlowOffset | null | undefined): FlowOffset | null {
  if (o === null || o === undefined) return null;
  if (typeof o === 'number') return Number.isSafeInteger(o) ? o : null;
  if (typeof o === 'object' && Number.isSafeInteger(o.months) && Number.isSafeInteger(o.days)) {
    return o.first ? { months: o.months, days: o.days, first: true } : { months: o.months, days: o.days };
  }
  return null;
}

function cleanWhen(w: FlowWhen): FlowWhen {
  if (w.unit === 'fixed') return { unit: 'fixed', offset: 0, date: String(w.date) };
  return { unit: w.unit, offset: Number.isSafeInteger(w.offset) ? w.offset : 0 };
}

function cleanSource(src: FlowSource | undefined): FlowSource {
  const kind = src?.kind === 'official' || src?.kind === 'permission' ? src.kind : 'mine';
  return {
    kind,
    label: typeof src?.label === 'string' ? src.label : '',
    url: safeHttpUrl(src?.url),
  };
}

/**
 * Explicit F1 allowlist projection: copies ONLY the allowed FlowDraftV14 keys field by field.
 * Any stray private fields (memo, place, cost, real anchor date, task/folder/user id) are dropped.
 */
export function allowlistedDraftV14(raw: PublicV14Input): FlowDraftV14 {
  const anchors: FlowAnchorDef[] | undefined = Array.isArray(raw.anchors) && raw.anchors.length
    ? raw.anchors.map(a => ({
        key: String(a.key),
        label: String(a.label),
        ...(a.base
          ? { base: { key: String(a.base.key), months: Number(a.base.months) || 0, days: Number(a.base.days) || 0 } }
          : {}),
      }))
    : undefined;
  const anchorKeys = new Set((anchors ?? []).map(a => a.key));

  const sections: FlowSectionDef[] | undefined = Array.isArray(raw.sections) && raw.sections.length
    ? raw.sections.map(sec => ({
        key: String(sec.key),
        label: String(sec.label),
        anchorKey: sec.anchorKey && anchorKeys.has(sec.anchorKey) ? sec.anchorKey : null,
      }))
    : undefined;
  const sectionKeys = new Set((sections ?? []).map(sec => sec.key));

  const steps: FlowStepV14[] = (raw.steps ?? []).map((st): FlowStepV14 => {
    const goal: TuGoal | null = st.goal && isGoal(st.goal) ? { target: st.goal.target, unit: st.goal.unit } : null;
    const repeat = st.repeat
      ? {
          rule: cleanRule(st.repeat.rule),
          untilOffset: cleanOffset(st.repeat.untilOffset),
          count: st.repeat.count !== null && Number.isSafeInteger(st.repeat.count) ? st.repeat.count : null,
        }
      : null;
    const subchecks = Array.isArray(st.subchecks)
      ? st.subchecks.map(c => ({ id: String(c.id), title: String(c.title) }))
      : [];
    return {
      id: String(st.id),
      title: String(st.title),
      description: typeof st.description === 'string' ? st.description : '',
      completion: typeof st.completion === 'string' ? st.completion : '',
      sourceUrl: safeHttpUrl(st.sourceUrl),
      caution: typeof st.caution === 'string' ? st.caution : '',
      when: cleanWhen(st.when),
      time: typeof st.time === 'string' ? st.time : null,
      dueOffset: cleanOffset(st.dueOffset),
      subchecks,
      repeat,
      ...(goal ? { goal } : {}),
      ...(st.anchorKey && anchorKeys.has(st.anchorKey) ? { anchorKey: st.anchorKey } : {}),
      ...(st.sectionKey && sectionKeys.has(st.sectionKey) ? { sectionKey: st.sectionKey } : {}),
      ...(typeof st.dueDate === 'string' && st.dueDate ? { dueDate: st.dueDate } : {}),
    };
  });

  // 고리 A (a) '주의할 점 한 줄' = page.warn (REQ-v1 7-1). Only warn goes on; the old page's other words (check, where,
  // left, checkedOn, cover) stay out of the v1.4 copy.
  const warn = cleanWarn(raw.page?.warn);

  return {
    title: typeof raw.title === 'string' ? raw.title : '',
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    authorLabel: typeof raw.authorLabel === 'string' ? raw.authorLabel : '',
    source: cleanSource(raw.source),
    anchor: raw.anchor === 'last' ? 'last' : 'first',
    steps,
    ...(anchors ? { anchors } : {}),
    ...(sections ? { sections } : {}),
    ...(warn ? { page: { check: '', warn, where: '', left: '', checkedOn: null, cover: null } } : {}),
  };
}

/** page.warn as the public read gives it (flow-wire lenientExtras: up to 1000 code points, no NUL); '' when absent. */
function cleanWarn(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const text = [...raw.replace(/\u0000/g, '')].slice(0, 1000).join('');
  return text.trim() ? text : '';
}

/** Root milestone dates map initialized strictly from receiver-chosen dates (never stored or sent). */
export function initialAnchorDates(
  draft: Pick<FlowDraftV14, 'anchors'>,
  seed?: Readonly<Record<string, string | null>>,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const a of draft.anchors ?? []) {
    if (a.base) continue;
    const v = seed?.[a.key] ?? null;
    out[a.key] = v && isTuDate(v) ? v : null;
  }
  return out;
}

/** TakeChoiceV14 matching the draft's exact step list and receiver-entered root milestone dates. */
export function buildV14Choice(
  draft: FlowDraftV14,
  anchorDates: Readonly<Record<string, string | null>>,
  off: PublicV14Off = NO_OFF,
): TakeChoiceV14 {
  const roots = (draft.anchors ?? []).filter(a => !a.base);
  const anchorsMap: Record<string, string | null> = {};
  for (const r of roots) {
    const v = anchorDates[r.key] ?? null;
    anchorsMap[r.key] = v && isTuDate(v) ? v : null;
  }
  // 첫 판 1d (REQ V2): a Flow with no named 기준 날 counts from its implicit first one; the follow sheet's start day goes
  // there ('default'). Nothing else puts that key in, so a page without the sheet is as before.
  const start = roots.length ? null : anchorDates[FLOW_FIRST_ANCHOR] ?? null;
  const firstAnchor = roots.length ? anchorsMap[roots[0].key] ?? null : start && isTuDate(start) ? start : null;
  return {
    anchor: firstAnchor,
    selected: draft.steps.filter(s => !isOffStep(off, s)).map(s => s.id),
    past: {},
    ...(roots.length ? { anchors: anchorsMap } : {}),
  };
}

function isoWeekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}

/** '2027-01-24' -> '1/24 일' */
export function formatV14ShortDate(date: string): string {
  if (!isTuDate(date)) return date;
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  const w = WEEKDAYS_KO[isoWeekday(date) - 1] ?? '';
  return `${m}/${d} ${w}`;
}

function mdDisplay(fixed: string): string {
  const parts = fixed.slice(-5).split('-');
  return parts.length === 2 ? `${Number(parts[0])}/${Number(parts[1])}` : fixed;
}

function gapFromOffset(o: FlowOffset): TuGap {
  return typeof o === 'number' ? { months: 0, days: o } : { months: o.months, days: o.days };
}

function stepRelativeText(step: FlowStepV14, anchorLabel: string): string {
  const w = step.when;
  if (w.unit === 'fixed') return mdDisplay(w.date);
  if (w.unit === 'none') return '';
  const gap = w.unit === 'day'
    ? gapWords({ months: 0, days: w.offset })
    : w.unit === 'week'
      ? gapWords({ months: 0, days: w.offset * 7 })
      : gapWords({ months: w.offset, days: 0 });
  return anchorLabel ? `${anchorLabel} ${gap}` : gap;
}

function stepDueText(step: FlowStepV14, placed: PlacedStepV14, anchorLabel: string): string | null {
  if (placed.dueDate) return `마감 ${formatV14ShortDate(placed.dueDate)}`;
  if (step.dueDate) return `마감 ${mdDisplay(step.dueDate)}`;
  if (step.dueOffset !== null) {
    const g = gapWords(gapFromOffset(step.dueOffset));
    return `마감 ${anchorLabel ? `${anchorLabel} ${g}` : g}`;
  }
  return null;
}

function stepRepeatText(
  step: FlowStepV14,
  anchorLabel: string,
  anchorDate: string | null,
): string | null {
  if (!step.repeat) return null;
  const base = ruleWords(step.repeat.rule, step.goal ?? null);
  let end = '';
  if (step.repeat.untilOffset !== null) {
    if (anchorDate) {
      const weeks = step.when.unit === 'fixed' ? null : weekSpan({ when: step.when, repeat: step.repeat }, anchorDate);
      const lastWeek = weeks?.at(-1);
      const endDay = lastWeek ? addDays(lastWeek, 6) : offsetDate(anchorDate, step.repeat.untilOffset);
      end = `${formatV14ShortDate(endDay)}까지`;
    } else {
      const g = gapWords(gapFromOffset(step.repeat.untilOffset));
      end = `${anchorLabel ? `${anchorLabel} ` : ''}${g}까지`;
    }
  } else if (step.repeat.count) {
    end = `${step.repeat.count}번`;
  }
  return end ? `${base} (${end})` : base;
}

export type PublicV14MilestoneItem = {
  key: string;
  label: string;
  date: string | null;
  dateButtonLabel: string;
  isChained: boolean;
  parentKey: string | null;
  parentLabel: string | null;
  gapText: string | null;
  isLater: boolean;
  dependentCount: number;
};

export type PublicV14StepItem = {
  index: number;
  step: FlowStepV14;
  placed: PlacedStepV14;
  date: string | null;
  dateLabel: string | null;
  relativeLabel: string;
  dueLabel: string | null;
  repeatLabel: string | null;
  fixed: boolean;
  waiting: boolean;
  past: boolean;
  hasDate: boolean;
  /** Left out by the receiver (one by one, or with its 단계). */
  off: boolean;
};

export type PublicV14Group = {
  key: string | null;
  /** The whole 단계 is left out. */
  off: boolean;
  label: string | null;
  anchorKey: string | null;
  anchorLabel: string | null;
  steps: PublicV14StepItem[];
};

export type PublicV14ViewModel = {
  draft: FlowDraftV14;
  choice: TakeChoiceV14;
  milestones: PublicV14MilestoneItem[];
  groups: PublicV14Group[];
  summary: {
    anchorCount: number;
    sectionCount: number;
    stepCount: number;
    datedCount: number;
    undatedCount: number;
    offCount: number;
  };
};

export function buildPublicV14View(
  raw: PublicV14Input,
  anchorDates: Readonly<Record<string, string | null>>,
  today: string,
  off: PublicV14Off = NO_OFF,
  placeOptions?: PlaceDraftV14Options,
): PublicV14ViewModel {
  const draft = allowlistedDraftV14(raw);
  const choice = buildV14Choice(draft, anchorDates, off);
  const firstKey = draftAnchorKeys(draft)[0];
  const dates = draftMilestoneDates(draft, choice);
  const placed = placeDraftV14(draft, choice, today, placeOptions);
  const anchors = draft.anchors ?? [];
  const labelByKey = new Map(anchors.map(a => [a.key, a.label]));

  const milestones: PublicV14MilestoneItem[] = anchors.map(a => {
    const date = dates[a.key] ?? null;
    const parentLabel = a.base ? labelByKey.get(a.base.key) ?? null : null;
    const gapText = a.base ? gapWords({ months: a.base.months, days: a.base.days }) : null;
    const dependentCount = placed.filter(p => p.anchorKey === a.key).length;
    return {
      key: a.key,
      label: a.label,
      date,
      dateButtonLabel: date ? formatV14ShortDate(date) : '날짜 넣기',
      isChained: !!a.base,
      parentKey: a.base?.key ?? null,
      parentLabel,
      gapText,
      isLater: !date,
      dependentCount,
    };
  });

  const sections = draft.sections ?? [];
  const knownSections = new Set(sections.map(sec => sec.key));
  const stepEntries = draft.steps.map((step, i) => {
    const p = placed[i];
    const anchorKey = step.anchorKey ?? firstKey;
    const anchorLabel = labelByKey.get(anchorKey) ?? anchors[0]?.label ?? '';
    const anchorDate = dates[anchorKey] ?? null;
    const fixed = step.when.unit === 'fixed';
    const hasDate = !p.unreadable && (!!p.date || !!p.dueDate);
    return {
      step,
      placed: p,
      sectionKey: step.sectionKey && knownSections.has(step.sectionKey) ? step.sectionKey : null,
      date: p.date,
      dateLabel: p.date ? formatV14ShortDate(p.date) : null,
      relativeLabel: stepRelativeText(step, anchorLabel),
      dueLabel: stepDueText(step, p, anchorLabel),
      repeatLabel: stepRepeatText(step, anchorLabel, anchorDate),
      fixed,
      waiting: p.waiting,
      past: p.past,
      hasDate,
      off: isOffStep(off, step),
    };
  });

  const rawGroups: { key: string | null; label: string | null; anchorKey: string | null; anchorLabel: string | null; items: typeof stepEntries }[] = [
    {
      key: null,
      label: null,
      anchorKey: null,
      anchorLabel: null,
      items: stepEntries.filter(e => e.sectionKey === null),
    },
    ...sections.map(sec => ({
      key: sec.key,
      label: sec.label,
      anchorKey: sec.anchorKey,
      anchorLabel: sec.anchorKey ? labelByKey.get(sec.anchorKey) ?? null : null,
      items: stepEntries.filter(e => e.sectionKey === sec.key),
    })),
  ].filter(g => g.items.length > 0);

  let stepNum = 0;
  const groups: PublicV14Group[] = rawGroups.map(g => ({
    key: g.key,
    off: g.key !== null && off.sections.has(g.key),
    label: g.label,
    anchorKey: g.anchorKey,
    anchorLabel: g.anchorLabel,
    steps: g.items.map(item => ({
      index: ++stepNum,
      step: item.step,
      placed: item.placed,
      date: item.date,
      dateLabel: item.dateLabel,
      relativeLabel: item.relativeLabel,
      dueLabel: item.dueLabel,
      repeatLabel: item.repeatLabel,
      fixed: item.fixed,
      waiting: item.waiting,
      past: item.past,
      hasDate: item.hasDate,
      off: item.off,
    })),
  }));

  const datedCount = stepEntries.filter(e => e.hasDate).length;
  const undatedCount = stepEntries.length - datedCount;

  return {
    draft,
    choice,
    milestones,
    groups,
    summary: {
      anchorCount: anchors.length,
      sectionCount: sections.length,
      stepCount: draft.steps.length,
      datedCount,
      undatedCount,
      offCount: stepEntries.filter(e => e.off).length,
    },
  };
}

function calendarRepeatOf(
  step: FlowStepV14,
  placed: PlacedStepV14,
  anchorDate: string | null,
): { rule: TuRepeatRule; start_date: string; ends: TuRepeatEnd } | null {
  if (!step.repeat || !placed.date) return null;
  const r = step.repeat;
  if (placed.kind === 'linked' && anchorDate) {
    const weeks = weekSpan(step as unknown as FlowStep, anchorDate);
    if (weeks) {
      return weeks.length
        ? { rule: r.rule, start_date: placed.date, ends: { kind: 'count', count: weeks.length } }
        : null;
    }
  }
  const end = r.untilOffset !== null && anchorDate ? offsetDate(anchorDate, r.untilOffset) : null;
  if (end !== null && end < placed.date) return null;
  const ends: TuRepeatEnd = end
    ? { kind: 'until', date: end }
    : r.count
      ? { kind: 'count', count: r.count }
      : { kind: 'none' };
  const schedule = { rule: r.rule, start_date: placed.date, ends, stopped_on: null, deleted_at: null };
  if (end !== null && nextOccurrence(schedule, placed.date) === null) return null;
  return { rule: r.rule, start_date: placed.date, ends };
}

export type PublicV14CalendarResult = ReturnType<typeof buildPublicCalendar> & {
  datedSteps: number;
  omittedNotice: string | null;
  /** Steps already past today (shown as '지남'): left out of the file. */
  omittedPast: number;
  pastNotice: string | null;
  /** Steps the receiver left out (맞추기): not in the file. */
  omittedOff: number;
};

/** The hash that carries the receiver's 기준 날 back to this page: '#d=YYYY-MM-DD'. After '#', so it never reaches a server. */
export const PUBLIC_V14_DATE_HASH = /^#d=(\d{4}-\d{2}-\d{2})$/;

/**
 * 바깥 연결 1단계 (STAGE1-v1 4절 7번): the plan link an event's memo starts with. With exactly one 기준 날 put in, its date
 * rides after '#' (#d=YYYY-MM-DD) so coming back through the link fills it again; the date still never goes to a server.
 */
export function publicV14PlanLink(
  planUrl: string,
  raw: PublicV14Input,
  anchorDates: Readonly<Record<string, string | null>>,
  off: PublicV14Off = NO_OFF,
  count: number | null = null,
): string {
  return planUrl.split('#')[0] + publicV14FitHash(raw, anchorDates, off, { count });
}

/**
 * 바깥 연결 v1.2: the whole fit after '#' — the one 기준 날 (as '#d='), the lines and 단계 left out, and optionally the
 * event count (memo links) and the one-time "continue to FlowMe" mark. '' when there is nothing to carry.
 */
export function publicV14FitHash(
  raw: PublicV14Input,
  anchorDates: Readonly<Record<string, string | null>>,
  off: PublicV14Off = NO_OFF,
  extra: { count?: number | null; resume?: boolean } = {},
): string {
  const draft = allowlistedDraftV14(raw);
  const pos = fitPositions(draft, off.steps, off.sections);
  return writePublicFit({ dates: rootDates(draft, anchorDates), ver: publicFitVersion((raw as Partial<FlowPublicV14>).versionId),
    off: pos.off, offSections: pos.offSections, count: extra.count ?? null, resume: !!extra.resume });
}

/** The date put in for each independent 기준 날, in the draft's order (Codex 5f749037 FIX 2: two or three, not only one). */
function rootDates(draft: FlowDraftV14, anchorDates: Readonly<Record<string, string | null>>): (string | null)[] {
  const roots = (draft.anchors ?? []).filter(a => !a.base);
  // QA mvp-first #2: a Flow with no named 기준 날 carries the follow sheet's start day ('default') the same way, so it
  // comes back after the sign-in. Only that sheet puts the key in: without it the hash is as before.
  if (!roots.length) { const start = anchorDates[FLOW_FIRST_ANCHOR]; return start && isTuDate(start) ? [start] : []; }
  const picked = buildV14Choice(draft, anchorDates).anchors ?? {};
  return roots.map(a => picked[a.key] ?? null);
}

/** '#d=…' for the 기준 날 put in (one per independent 기준 날, public-fit 'd'), else ''. */
export function publicV14DateHash(raw: PublicV14Input, anchorDates: Readonly<Record<string, string | null>>): string {
  return writePublicFit({ dates: rootDates(allowlistedDraftV14(raw), anchorDates), ver: null, off: [], offSections: [], count: null, resume: false });
}

/** Every 기준 날 a fit hash names, each with its key (independent 기준 날 in the draft's order). */
export function publicV14HashDates(hash: string, raw: Pick<FlowDraftV14, 'anchors'>): { key: string; date: string }[] {
  return publicV14FitDates(readPublicFit(hash)?.dates ?? [], raw);
}

/** Use the dates already accepted by the page's runtime switch, including calendar fragments. */
export function publicV14FitDates(dates: readonly (string | null)[], raw: Pick<FlowDraftV14, 'anchors'>): { key: string; date: string }[] {
  const roots = (raw.anchors ?? []).filter(a => !a.base);
  if (!roots.length) return dates[0] && isTuDate(dates[0]) ? [{ key: FLOW_FIRST_ANCHOR, date: dates[0] }] : [];
  return roots.flatMap((a, i) => (dates[i] && isTuDate(dates[i]!) ? [{ key: String(a.key), date: dates[i]! }] : []));
}

/** The date a '#d=' hash names, for a Flow with exactly one 기준 날 (its key), else null. */
export function publicV14HashDate(hash: string, raw: Pick<FlowDraftV14, 'anchors'>): { key: string; date: string } | null {
  const date = readPublicFit(hash)?.dates[0] ?? null;
  const roots = (raw.anchors ?? []).filter(a => !a.base);
  if (!date || roots.length !== 1 || !isTuDate(date)) return null;
  return { key: String(roots[0].key), date };
}

/**
 * Builds an .ics calendar file from a v1.4 draft/Flow using ONLY allowlisted fields and dated steps.
 * Undated steps (e.g. linked to an unset milestone or 'none') are omitted and counted in omittedUndated.
 */
export function buildPublicV14Calendar(
  raw: PublicV14Input,
  anchorDates: Readonly<Record<string, string | null>>,
  today: string,
  options: { planUrl?: string; off?: PublicV14Off; firstCut?: boolean } & PlaceDraftV14Options = {},
): PublicV14CalendarResult {
  const draft = allowlistedDraftV14(raw);
  const off = options.off ?? NO_OFF;
  const choice = buildV14Choice(draft, anchorDates, off);
  const firstKey = draftAnchorKeys(draft)[0];
  const dates = draftMilestoneDates(draft, choice);
  const placeOpts: PlaceDraftV14Options = { followDates: options.followDates, mode: options.mode, ddayStepId: options.ddayStepId };
  const placed = placeDraftV14(draft, choice, today, placeOpts);
  const stampAnchor = Object.values(dates).find((d): d is string => !!d && isTuDate(d)) ?? today;
  const rawPub = raw as Partial<FlowPublicV14>;
  const flowId = isPublicKey(rawPub.flowId) ? rawPub.flowId : 'draft';
  const revision = typeof rawPub.number === 'number' && Number.isSafeInteger(rawPub.number) ? rawPub.number : 1;
  const updatedAt = typeof rawPub.publishedAt === 'string' && Number.isFinite(Date.parse(rawPub.publishedAt))
    ? rawPub.publishedAt
    : stampAnchor + 'T00:00:00Z';

  const calSteps: PublicCalendarStep[] = [];
  let datedSteps = 0;
  let omittedPast = 0;
  let omittedOff = 0;
  // Every event's memo starts with the plan: '<Flow 이름> · 계획 다시 보기' and its link (the 출처 lines stay below).
  // The link carries the fit (기준 날, lines left out) and how many events this file holds, for the way back (F3).
  const fileCount = options.planUrl && draft.title ? buildPublicV14Calendar(raw, anchorDates, today, { off, ...placeOpts }).eventCount : 0;
  const version = (options.firstCut ?? FIRST_CUT_QA) && flowId !== 'draft' && isVersionKey(rawPub.versionId) ? rawPub.versionId : null;
  const fit = version && fileCount ? {
    dates: rootDates(draft, anchorDates), ver: publicFitVersion(version), version, count: fileCount, resume: false,
    off: [], offSections: [], offIds: draft.steps.filter(step => isOffStep(off, step)).map(step => step.id),
  } : null;
  const planLink = !fit && options.planUrl && draft.title
    ? publicV14PlanLink(options.planUrl, raw, anchorDates, off, fileCount || null) : '';
  const address = options.planUrl?.split('#')[0] ?? '';
  const [path, query] = address.split('?');
  const params = new URLSearchParams(query);
  // An obsolete ?version= would 404 after a same-address update. Keep the full ID with the fit instead.
  if (version) params.delete('version');

  draft.steps.forEach((step, i) => {
    const p = placed[i];
    if (isOffStep(off, step)) {
      omittedOff++;
      return;
    }
    const anchorKey = step.anchorKey ?? firstKey;
    const anchorDate = dates[anchorKey] ?? null;
    const returnLink = fit
      ? path + (params.size ? '?' + params : '') + writePublicFit({ ...fit, step: step.id }, true) : planLink;
    // R1 represents N주차 by its first and last day. D1 exports one event on the first
    // day and keeps the end in its memo. Leave other deadlines and the classic export alone.
    const weekEnd = options.followDates && !step.repeat && p.date && step.when.unit === 'day'
      && step.when.offset >= 0 && step.when.offset % 7 === 0 && step.dueOffset === step.when.offset + 6
      ? p.dueDate : null;
    const note = [
      ...(returnLink ? [draft.title + ' · 계획 다시 보기', returnLink] : []),
      weekEnd ? '마감: ' + weekEnd : '',
      step.description,
      step.completion ? `완료 기준: ${step.completion}` : '',
      step.goal ? `목표: ${step.goal.target}${step.goal.unit}` : '',
      ...step.subchecks.map(c => `☐ ${c.title}`),
      draft.source.label,
      draft.authorLabel,
    ].filter(Boolean).join('\n');
    const sourceUrl = step.sourceUrl || draft.source.url;
    const url = fit ? returnLink : undefined;

    if (p.unreadable) {
      calSteps.push({ id: step.id, title: step.title, unit: 'none', date: null, dueDate: null, description: note, url, caution: step.caution, sourceUrl });
      return;
    }
    if (step.repeat) {
      const rep = calendarRepeatOf(step, p, anchorDate);
      // Codex 5f749037 FIX 3: a repeat with no day left from today on (it ended before today) stays out like a past step.
      if (rep && nextOccurrence({ rule: rep.rule, start_date: rep.start_date, ends: rep.ends, stopped_on: null, deleted_at: null }, today) === null) {
        omittedPast++;
        return;
      }
      if (!rep) {
        if (p.dueDate && p.dueDate < today) {
          omittedPast++;
          return;
        }
        calSteps.push({ id: step.id, title: step.title, unit: 'none', date: null, dueDate: p.dueDate, description: note, url, caution: step.caution, sourceUrl });
        if (p.dueDate) datedSteps++;
        return;
      }
      datedSteps++;
      calSteps.push({
        id: step.id,
        title: step.title,
        unit: 'day',
        date: rep.start_date,
        time: step.time,
        dueDate: p.dueDate,
        description: note, url,
        caution: step.caution,
        sourceUrl,
        repeat: rep,
      });
      return;
    }
    if (!p.date && !p.dueDate) {
      calSteps.push({ id: step.id, title: step.title, unit: 'none', date: null, dueDate: null, description: note, url, caution: step.caution, sourceUrl });
      return;
    }
    // 4절 6번: a step already past (the page's '지남') stays out of the file; the page says how many.
    if (p.past || (!p.date && !!p.dueDate && p.dueDate < today)) {
      omittedPast++;
      return;
    }
    datedSteps++;
    const unit = !p.date
      ? 'none'
      : p.kind === 'linked'
        ? flowTaskUnit(step.when.unit as FlowUnit)
        : 'day';
    calSteps.push({
      id: step.id,
      title: step.title,
      unit,
      date: p.date,
      time: unit === 'day' ? step.time : null,
      dueDate: weekEnd ? null : p.dueDate,
      description: note, url,
      caution: step.caution,
      sourceUrl,
    });
  });

  const cal = buildPublicCalendar({
    flowId,
    anchor: stampAnchor,
    steps: calSteps,
    title: draft.title,
    revision,
    updatedAt,
  });

  return {
    ...cal,
    datedSteps,
    omittedPast,
    omittedOff,
    pastNotice: omittedPast > 0 ? `이미 지난 ${omittedPast}개는 캘린더에 넣지 않아요` : null,
    omittedNotice:
      draft.steps.length > 0 && cal.eventCount === 0 && omittedPast === 0 && omittedOff === 0
        ? '날짜가 정해진 일이 없어서 달력에 넣을 일정이 없어요'
        : cal.omittedUndated > 0
          ? `${cal.omittedUndated}개는 날짜가 없어 빠져요`
          : null,
  };
}

/** F1 planText serialized strictly from the allowlisted v1.4 draft. */
export function buildPublicV14PlanText(raw: PublicV14Input): string {
  return planTextOf(allowlistedDraftV14(raw));
}
