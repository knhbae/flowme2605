// 가져오기 미리 보기 한 장 (BATCH-PLAN P5, §10 e3, §11, §12; style-mockup batch-v1.4-adds.html A·C, batch-v1.3-m123.html M3).
// Places a read plan's dates with the milestone dates the person chose and the import day, and counts what the one preview
// sheet shows: 할 일 N, 이어진 일 / 날짜 박힘 per 이정표, 날짜 기다림, 날짜 없음, 확인, 메모로 붙인 줄, 안 넣은 줄, 끝낸 걸로 넣기,
// 지난 일로 접어 둠, 시작이 지나 오늘로. Also the two answers to an over-limit ask: '하나 빼기' and '둘로 나누기'.
import { addDays, daysBetween, isTuDate, weekday as isoWeekday } from '../../compute/dates';
import { applyGap, TASK_CHECKS_LIMIT } from '../../model/task-base';
import { addMonthsClamped } from '../projection';
import { cleanLine } from './clean-line';
import { approxDays, readWhen } from './when';
import {
  READ_LIMITS, type ReadCheck, type ReadDay, type ReadGap, type ReadLine, type ReadMilestone, type ReadOwnValues, type ReadPlan,
  type ReadPoint, type ReadRepeatRule, type ReadStep, type ReadTaskBase, type ReadWhen,
} from './types';

/** The date `gap` names from `date` (model/task-base.ts: months first, clamped to the month's end, then days; null out of range). */
export { applyGap };

const ymd = (d: string) => ({ y: +d.slice(0, 4), m: +d.slice(5, 7), d: +d.slice(8, 10) });
const fmt = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const real = (y: number, m: number, d: number) => isTuDate(fmt(y, m, d)) ? fmt(y, m, d) : null;
/** 0 = Sunday, like ReadDay.weekday. */
const sunday0 = (d: string) => isoWeekday(d) % 7;

/**
 * Rule '라' (§10, §11): a year-less day before/after its milestone, searched only within a year of the milestone (2/29 never
 * slides back to 2024). Without a milestone date: the first such day on or after the import day (a 2/29 may wait for the
 * next leap year). Null: no such day in the window ('날짜로 못 읽었어요' + '확인').
 */
export function placeDay(day: ReadDay, side: 'before' | 'after' | 'none', refDate: string | null, today: string): string | null {
  if (day.year !== null) return real(day.year, day.month, day.day);
  if (!refDate || side === 'none') {
    const y0 = ymd(today).y;
    for (let y = y0; y <= y0 + 8; y++) { const d = real(y, day.month, day.day); if (d && d >= today) return d; }
    return null;
  }
  const ry = ymd(refDate).y;
  if (side === 'before') {
    const floor = addMonthsClamped(refDate, -12);
    for (let y = ry; y >= ry - 1; y--) { const d = real(y, day.month, day.day); if (d && d <= refDate && d >= floor) return d; }
  } else {
    const ceil = addMonthsClamped(refDate, 12);
    for (let y = ry; y <= ry + 1; y++) { const d = real(y, day.month, day.day); if (d && d >= refDate && d <= ceil) return d; }
  }
  return null;
}

/** Milestone dates: the given ones, chained ones counted from their parent (P3 사슬). A missing date stays null (기다림). */
export function milestoneDates(plan: Pick<ReadPlan, 'milestones'>, given: Record<string, string | null>): Record<string, string | null> {
  const out: Record<string, string | null> = { ...given };
  for (const m of plan.milestones) if (!m.chain) out[m.key] = given[m.key] ?? null;
  for (let pass = 0; pass <= plan.milestones.length; pass++)
    for (const m of plan.milestones) if (m.chain) { const p = out[m.chain.parentKey] ?? null; out[m.key] = p ? applyGap(p, m.chain.gap) : null; }
  return out;
}

export type PreviewRepeat = { rule: ReadRepeatRule; start: string; until: string | null; count: number | null };
export type PreviewStep = {
  key: string; lineNo: number; title: string; sectionKey: string | null; phase: string | null;
  kind: 'linked' | 'fixed' | 'repeat' | 'lunar' | 'none' | 'unreadable';
  date: string | null; due: string | null; time: string | null;
  /** base / due_base with the milestone's key as id (the made row's id replaces it). */
  base: ReadTaskBase | null; dueBase: ReadTaskBase | null;
  /** Linked to a milestone that has no date yet ('나중에 정하기'): no date until it gets one (P3). */
  waiting: boolean;
  /** Already over on the import day: put in folded as '지난 일' (§9). */
  past: boolean;
  /** Period whose start A has passed: placed on the import day and fixed (no base), 마감 kept (결정판 8차). */
  startMoved: boolean;
  repeat: PreviewRepeat | null; lunar: { month: number; day: number; leap: boolean } | null;
  checks: ReadCheck[]; memo: string[];
  /** Written with ✔ / [x]. */
  writtenDone: boolean;
  /** Put in as done (writtenDone and the '끝낸 걸로 넣기' box ticked). */
  done: boolean;
  /** own_values for the made task (tasks only; a repeat row cannot hold them). `section` is left to the caller. */
  ownValues: ReadOwnValues;
  /** Rules v2: the heading's list / 재료 lines (ReadStep.subtasks). */
  subtasks?: string[];
  /** Rules v2 R7: about how long it takes (ReadStep.minutes). */
  minutes?: number;
};
export type PreviewMilestone = {
  key: string; name: string; date: string | null; chainOf: string | null; fromFolder: boolean;
  /** Lines whose date or 마감 leans on it ('기대는 줄 31'), linked ones ('이어진 일'), fixed days in its year scope ('날짜 박힘'). */
  leaning: number; linked: number; fixed: number;
  ownValues: ReadOwnValues;
};
export type ImportPreview = {
  steps: PreviewStep[]; milestones: PreviewMilestone[];
  sections: { key: string; name: string; milestoneKey: string | null; steps: number }[];
  memoLines: { lineNo: number; raw: string; stepKey: string; memoKind: 'note' | 'link' | 'memo' }[];
  droppedLines: { lineNo: number; raw: string; why: NonNullable<ReadLine['why']> }[];
  demotedSections: { name: string; lineNo: number }[];
  asks: ReadPlan['asks'];
  counts: {
    tasks: number; linked: number; fixed: number; waiting: number; noDate: number; repeats: number; withChecks: number;
    memoLines: number; droppedLines: number; writtenDone: number; past: number; startMoved: number; demotedSections: number;
  };
};
export type PreviewOptions = {
  /** The import day (never read from a clock here). */
  today: string;
  /** Root milestone dates chosen in the preview (key → date, null = 나중에 정하기); chained ones are counted. */
  milestoneDates: Record<string, string | null>;
  /** Milestones the text leans on from the folder it goes into (paste): key → name. */
  folderMilestones?: readonly { key: string; name: string }[];
  /** The '끝낸 걸로 넣기' box (off by default). */
  asDone?: boolean;
};

type Placed = { date: string | null; base: ReadTaskBase | null; waiting: boolean; checks: ReadCheck[] };
function placePoint(p: ReadPoint, dates: Record<string, string | null>, today: string, fallback: { side: 'before' | 'after' | 'none'; refDate: string | null }): Placed {
  if (p.kind === 'relative') {
    const md = dates[p.ref.milestoneKey] ?? null;
    let date = md ? applyGap(md, p.ref.gap) : null;
    // rules v2 'N주차 X요일' (PASTE-RULES 3절): the first such 요일 on or after the week's first day, counted from the 시작 날
    // as given (never pulled back to its Monday, G)
    if (date && p.ref.weekday !== undefined) date = applyGap(date, { months: 0, days: (p.ref.weekday - sunday0(date) + 7) % 7 });
    return { date, base: { id: p.ref.milestoneKey, gap: { ...p.ref.gap } }, waiting: !md, checks: [] };
  }
  const date = placeDay(p.day, fallback.side, fallback.refDate, today);
  const checks: ReadCheck[] = [];
  if (!date) checks.push('unreadable');
  if (date && p.day.year === null && fallback.refDate && fallback.side !== 'none' && Math.abs(daysBetween(fallback.refDate, date)) > 182) checks.push('year-far');
  if (date && p.day.weekday !== null && sunday0(date) !== p.day.weekday) checks.push('weekday-mismatch');
  return { date, base: null, waiting: false, checks };
}

/** Place one read step (shared by the preview and one-line input). */
export function placeStep(st: ReadStep, dates: Record<string, string | null>, today: string, asDone = false): PreviewStep {
  const checks: ReadCheck[] = [...st.checks];
  const out: PreviewStep = {
    key: st.key, lineNo: st.lineNo, title: st.title, sectionKey: st.sectionKey, phase: st.phase, kind: 'none', date: null, due: null,
    time: st.time?.hhmm ?? null, base: null, dueBase: null, waiting: false, past: false, startMoved: false, repeat: null, lunar: null,
    checks, memo: [...st.memo], writtenDone: st.done, done: st.done && asDone, ownValues: {},
    ...(st.subtasks ? { subtasks: [...st.subtasks] } : {}), ...(st.minutes ? { minutes: st.minutes } : {}),
  };
  const w: ReadWhen = st.when;
  const ref = w.kind === 'fixed' ? { side: w.side, refDate: w.refKey ? dates[w.refKey] ?? null : null } : { side: 'none' as const, refDate: null };
  // A year-less period with no milestone side to go by ('아동수당 11/20 ~ 12/19' pasted on 12/3) is the one still open on the
  // import day, so its passed A moves to the import day below (결정판 8차), instead of waiting for next year's 11/20.
  let aRef: { side: 'before' | 'after' | 'none'; refDate: string | null } = ref;
  if (w.kind === 'fixed' && w.day.year === null && (ref.side === 'none' || !ref.refDate) && st.due?.kind === 'fixed' && st.due.day.year === null) {
    const a0 = placeDay(w.day, 'before', today, today);
    const b0 = a0 ? placeDay(st.due.day, 'after', a0, today) : null;
    if (a0 && b0 && b0 >= today) aRef = { side: 'before', refDate: today };
  }
  // '1/5부터 출산 예정일 2주 전까지': the line's own linked 마감 is the nearest link, so a year-less A is the latest one before it
  if (w.kind === 'fixed' && w.day.year === null && st.due?.kind === 'relative') {
    const md = dates[st.due.ref.milestoneKey] ?? null;
    const bDate = md ? applyGap(md, st.due.ref.gap) : null;
    if (bDate) aRef = { side: 'before', refDate: bDate };
  }
  if (w.kind === 'relative' || w.kind === 'fixed') {
    const a = placePoint(w.kind === 'relative' ? { kind: 'relative', ref: w.ref } : { kind: 'fixed', day: w.day }, dates, today, aRef);
    if (aRef !== ref) a.checks = a.checks.filter(c => c !== 'year-far');
    out.kind = w.kind === 'relative' ? 'linked' : a.date ? 'fixed' : 'unreadable';
    out.date = a.date; out.base = a.base; out.waiting = a.waiting; checks.push(...a.checks);
  } else if (w.kind === 'repeat') {
    out.kind = 'repeat';
    // e2: a repeat's period is fixed as dates at import; it starts no earlier than the import day
    let start = today, until: string | null = null, count: number | null = null;
    if (w.start) { const s = placePoint(w.start, dates, today, { side: 'none', refDate: null }); if (s.date && s.date > today) start = s.date; checks.push(...s.checks); }
    if (w.end && 'count' in w.end) count = w.end.count;
    else if (w.end) { const e = placePoint(w.end.point, dates, start, { side: 'none', refDate: null }); until = e.date; checks.push(...e.checks); }
    out.repeat = { rule: w.rule, start, until, count };
  } else if (w.kind === 'lunar') { out.kind = 'lunar'; out.lunar = { month: w.month, day: w.day, leap: w.leap }; }
  else if (w.kind === 'today') { out.kind = 'fixed'; out.date = today; } // Q5: 'B까지' = 'import day ~ B'
  else out.kind = w.kind;
  if (st.due && (out.kind === 'linked' || out.kind === 'fixed' || out.kind === 'none')) {
    // 마감 B: a year-less B follows its A (the first such day on or after A), a relative B links (due_base)
    const from = out.date ?? today;
    const b = placePoint(st.due, dates, from, st.due.kind === 'fixed' && st.due.day.year === null ? { side: 'after', refDate: from } : ref);
    out.due = b.date; out.dueBase = b.base; checks.push(...b.checks.filter(c => c !== 'year-far'));
    // a 'B까지' whose B is already over is a past task on that day (like 'A ~ B' with both passed)
    if (w.kind === 'today' && out.due && out.due < today) out.date = out.due;
    if (out.date && out.due && out.due < out.date) { out.due = null; out.dueBase = null; checks.push('unreadable'); }
  }
  if (out.kind !== 'repeat' && out.kind !== 'lunar' && out.date && out.date < today) {
    if (st.due && out.due && out.due >= today) {
      // 결정판 8차: the start has passed but not the 마감 → the import day, fixed (Q7: a rule moved it, so no base)
      out.date = today; out.base = null; out.startMoved = true;
    } else out.past = true;
  }
  out.checks = [...new Set(checks)];
  out.ownValues = out.kind === 'repeat' || out.kind === 'lunar' ? {} : {
    ...(out.base ? { base: out.base } : {}), ...(out.dueBase ? { due_base: out.dueBase } : {}),
    ...(out.checks.length ? { checks: out.checks.slice(0, TASK_CHECKS_LIMIT) } : {}),
  };
  return out;
}

const leansOn = (st: ReadStep): string[] => {
  const keys: string[] = [];
  const point = (p: ReadPoint | null | undefined) => { if (p?.kind === 'relative') keys.push(p.ref.milestoneKey); };
  const w = st.when;
  if (w.kind === 'relative') keys.push(w.ref.milestoneKey);
  if (w.kind === 'repeat') { point(w.start); if (w.end && 'point' in w.end) point(w.end.point); }
  point(st.due);
  return keys;
};

export function buildPreview(plan: ReadPlan, opts: PreviewOptions): ImportPreview {
  const { today } = opts;
  if (!isTuDate(today)) throw new RangeError('today');
  const dates = milestoneDates(plan, opts.milestoneDates);
  const steps = plan.steps.map(st => placeStep(st, dates, today, !!opts.asDone));
  const folder = (opts.folderMilestones ?? []).map((m): PreviewMilestone => ({
    key: m.key, name: m.name, date: dates[m.key] ?? null, chainOf: null, fromFolder: true, leaning: 0, linked: 0, fixed: 0, ownValues: {},
  }));
  const own = plan.milestones.map((m): PreviewMilestone => ({
    key: m.key, name: m.name, date: dates[m.key] ?? null, chainOf: m.chain?.parentKey ?? null, fromFolder: false, leaning: 0, linked: 0, fixed: 0,
    ownValues: { milestone: true, ...(m.chain ? { base: { id: m.chain.parentKey, gap: { ...m.chain.gap } } } : {}) },
  }));
  const milestones = [...folder, ...own];
  for (const st of plan.steps) {
    const p = steps.find(x => x.key === st.key)!;
    for (const k of new Set(leansOn(st))) { const m = milestones.find(x => x.key === k); if (m) m.leaning++; }
    if (p.base) { const m = milestones.find(x => x.key === p.base!.id); if (m) m.linked++; }
    if (st.when.kind === 'fixed' && st.when.refKey && p.kind === 'fixed') { const m = milestones.find(x => x.key === (st.when as { refKey: string }).refKey); if (m) m.fixed++; }
  }
  const lines = plan.lines.filter(Boolean);
  const memoLines = lines.filter(l => l.kind === 'memo').map(l => ({ lineNo: l.lineNo, raw: l.raw, stepKey: l.stepKey!, memoKind: l.memoKind! }));
  const droppedLines = lines.filter(l => l.kind === 'dropped').map(l => ({ lineNo: l.lineNo, raw: l.raw, why: l.why! }));
  const n = (f: (s: PreviewStep) => boolean) => steps.filter(f).length;
  return {
    steps, milestones,
    sections: plan.sections.map(s => ({ ...s, steps: plan.steps.filter(x => x.sectionKey === s.key).length })),
    memoLines, droppedLines, demotedSections: plan.demotedSections, asks: plan.asks,
    counts: {
      tasks: steps.length, linked: n(s => s.kind === 'linked' && !s.waiting && !s.startMoved), fixed: n(s => s.kind === 'fixed'),
      waiting: n(s => s.waiting), noDate: n(s => s.kind === 'none' || s.kind === 'unreadable'), repeats: n(s => s.kind === 'repeat' || s.kind === 'lunar'),
      withChecks: n(s => s.checks.length > 0), memoLines: memoLines.length, droppedLines: droppedLines.length, writtenDone: n(s => s.writtenDone),
      past: n(s => s.past), startMoved: n(s => s.startMoved), demotedSections: plan.demotedSections.length,
    },
  };
}

const asks = (plan: Pick<ReadPlan, 'milestones' | 'steps'>, folderCount = 0): ReadPlan['asks'] => [
  ...(plan.milestones.length + folderCount > READ_LIMITS.milestones ? [{ kind: 'milestone-limit' as const, count: plan.milestones.length + folderCount }] : []),
  ...(plan.steps.length > READ_LIMITS.steps ? [{ kind: 'step-limit' as const, count: plan.steps.length }] : []),
];

/**
 * '하나 빼기' (e3, §12 one rule): the milestone goes; every line that leaned on it keeps the date counted now (박힘), a line
 * whose milestone had no date gets no date + 'no-base'. A milestone chained to it becomes a standalone one on its counted
 * date. Returns the new plan and the root dates to preview it with.
 */
export function dropMilestone(plan: ReadPlan, key: string, given: Record<string, string | null>, today: string): { plan: ReadPlan; milestoneDates: Record<string, string | null> } {
  if (!plan.milestones.some(m => m.key === key)) return { plan, milestoneDates: { ...given } };
  const dates = milestoneDates(plan, given);
  const md = dates[key] ?? null;
  const fixedOf = (date: string): ReadDay => ({ year: ymd(date).y, month: ymd(date).m, day: ymd(date).d, weekday: null });
  const point = (p: ReadPoint | null, st: ReadStep): ReadPoint | null => {
    if (p?.kind !== 'relative' || p.ref.milestoneKey !== key) return p;
    const d = md ? applyGap(md, p.ref.gap) : null;
    if (!d) { st.checks = [...new Set([...st.checks, 'no-base' as const])]; return null; }
    return { kind: 'fixed', day: fixedOf(d) };
  };
  const steps = plan.steps.map((s0): ReadStep => {
    const st: ReadStep = { ...s0, checks: [...s0.checks], memo: [...s0.memo] };
    const w = st.when;
    if (w.kind === 'relative' && w.ref.milestoneKey === key) {
      const d = md ? applyGap(md, w.ref.gap) : null;
      if (d) st.when = { kind: 'fixed', day: fixedOf(d), side: 'none', refKey: null };
      else { st.when = { kind: 'none', noBase: { gap: w.ref.gap, phrase: w.ref.phrase } }; st.checks = [...new Set([...st.checks, 'no-base' as const])]; }
    } else if (w.kind === 'fixed' && w.refKey === key) {
      const d = placeDay(w.day, w.side, md, today);
      st.when = d ? { kind: 'fixed', day: { ...fixedOf(d), weekday: w.day.weekday }, side: 'none', refKey: null } : { ...w, side: 'none', refKey: null };
    } else if (w.kind === 'repeat') {
      st.when = { ...w, start: point(w.start, st), end: w.end && 'point' in w.end ? ((p => p ? { point: p } : null)(point(w.end.point, st))) : w.end };
    }
    st.due = point(st.due, st);
    return st;
  });
  const milestones = plan.milestones.filter(m => m.key !== key).map(m => (m.chain?.parentKey === key ? { ...m, chain: null } : m));
  const out: ReadPlan = {
    ...plan, steps, milestones, sections: plan.sections.map(s => (s.milestoneKey === key ? { ...s, milestoneKey: null } : s)),
  };
  out.asks = asks(out);
  const roots: Record<string, string | null> = {};
  for (const m of milestones) if (!m.chain) roots[m.key] = dates[m.key] ?? null;
  return { plan: out, milestoneDates: roots };
}

export type SplitPart = { plan: ReadPlan; milestoneDates: Record<string, string | null>; copiedMilestones: string[] };

/**
 * '둘로 나누기' (e3, §12): cut only between segments (a 묶음 or a heading's run of lines), so each folder holds at most 3
 * milestones and 500 lines; each folder keeps the milestones its lines lean on. A folder with none gets a copy of the first
 * folder's first milestone on the same date, not linked (§12). A milestone that also sits in an earlier folder is a copy
 * too (same date, own row). With 4 milestones written in order, the 4th starts ②.
 */
export function splitPlan(plan: ReadPlan, given: Record<string, string | null>): SplitPart[] {
  const dates = milestoneDates(plan, given);
  const byKey = new Map(plan.milestones.map(m => [m.key, m]));
  const close = (keys: Iterable<string>) => {
    const out = new Set<string>();
    for (let k of keys) { let guard = 0; while (k && byKey.has(k) && !out.has(k) && guard++ < 8) { out.add(k); k = byKey.get(k)!.chain?.parentKey ?? ''; } }
    return out;
  };
  const refs = (st: ReadStep) => {
    const keys = leansOn(st);
    if (st.when.kind === 'fixed' && st.when.refKey) keys.push(st.when.refKey);
    const sm = plan.sections.find(s => s.key === st.sectionKey)?.milestoneKey;
    if (sm) keys.push(sm);
    return keys;
  };
  const segments: ReadStep[][] = [];
  for (const st of plan.steps) {
    const last = segments[segments.length - 1];
    if (last && last[0].sectionKey === st.sectionKey && last[0].phase === st.phase) last.push(st); else segments.push([st]);
  }
  const groups: ReadStep[][] = [];
  let cur: ReadStep[] = [], curRefs = new Set<string>();
  const fits = (more: ReadStep[]) => {
    const r = close([...curRefs, ...more.flatMap(refs)]);
    return r.size <= READ_LIMITS.milestones && cur.length + more.length <= READ_LIMITS.steps;
  };
  const add = (more: ReadStep[]) => { cur.push(...more); curRefs = close([...curRefs, ...more.flatMap(refs)]); };
  for (const seg of segments) {
    if (cur.length && !fits(seg)) { groups.push(cur); cur = []; curRefs = new Set(); }
    if (fits(seg)) { add(seg); continue; }
    // one segment alone is over a limit: cut inside it, line by line
    for (const st of seg) { if (cur.length && !fits([st])) { groups.push(cur); cur = []; curRefs = new Set(); } add([st]); }
  }
  if (cur.length || !groups.length) groups.push(cur);

  const firstLine = groups.map(g => g[0]?.lineNo ?? Infinity);
  const seen = new Set<string>();
  return groups.map((g, i): SplitPart => {
    const keys = close(g.flatMap(refs));
    const copied: string[] = [];
    if (!keys.size && i > 0) {
      const first = plan.milestones.find(m => close(groups[0].flatMap(refs)).has(m.key)) ?? plan.milestones[0];
      if (first) keys.add(first.key);
    }
    for (const k of keys) if (seen.has(k)) copied.push(k);
    for (const k of keys) seen.add(k);
    const milestones = plan.milestones.filter(m => keys.has(m.key)).map(m => (m.chain && !keys.has(m.chain.parentKey) ? { ...m, chain: null } : m));
    const stepKeys = new Set(g.map(s => s.key));
    const from = i === 0 ? 0 : firstLine[i], to = firstLine[i + 1] ?? Infinity;
    const part: ReadPlan = {
      ...plan, milestones, steps: g,
      sections: plan.sections.filter(s => g.some(st => st.sectionKey === s.key)),
      headings: plan.headings.filter(h => h.lineNo >= from && h.lineNo < to),
      lines: plan.lines.map(l => (l && (l.stepKey ? stepKeys.has(l.stepKey) : l.lineNo >= from && l.lineNo < to) ? l : undefined)) as ReadLine[],
      demotedSections: plan.demotedSections.filter(d => d.lineNo >= from && d.lineNo < to),
      brokenChains: i === 0 ? plan.brokenChains : [],
      asks: [],
    };
    part.asks = asks(part);
    const roots: Record<string, string | null> = {};
    for (const m of milestones) if (!m.chain) roots[m.key] = dates[m.key] ?? null;
    return { plan: part, milestoneDates: roots, copiedMilestones: copied };
  });
}

export type OneLineFolder = {
  milestones: readonly { key: string; name: string; date: string | null }[];
  /** The 묶음 the line is written in, if its 묶음 has a milestone. */
  sectionMilestoneKey?: string | null;
};
/**
 * 한 줄 입력 (e7, §11): in a folder with milestones the same P6 as a paste. In a folder without one: a '뒤' date counts
 * from today, a '전' date (or '같은 날') gets no date + 'no-base' (no new past dates). A year-less day is the first one on
 * or after today.
 */
export function readOneLine(text: string, folder: OneLineFolder, today: string): PreviewStep {
  const c = cleanLine(text);
  const body = c.text || String(text ?? '').trim();
  const ctx = { milestones: folder.milestones, sectionMilestoneKey: folder.sectionMilestoneKey ?? null, firstMilestoneKey: folder.milestones[0]?.key ?? null };
  const r = readWhen(body, ctx);
  const st: ReadStep = {
    key: 'line', lineNo: 1, text: body, title: r.title, sectionKey: null, phase: null, when: r.when, due: r.due, time: r.time,
    checks: [...r.checks, ...(c.fixes.length ? ['typo' as const] : [])], memo: c.urls.length ? [c.urls.join(' ')] : [], done: c.checkmark, fixes: c.fixes,
  };
  const dates: Record<string, string | null> = {};
  for (const m of folder.milestones) dates[m.key] = m.date;
  if (!folder.milestones.length && st.when.kind === 'none' && st.when.noBase && approxDays(st.when.noBase.gap) > 0) {
    const { gap, phrase, until } = st.when.noBase, d = applyGap(today, gap);
    if (d) {
      const day = { year: ymd(d).y, month: ymd(d).m, day: ymd(d).d, weekday: null };
      // '3일 뒤까지' with no milestone: today ~ today + 3 (Q5)
      if (until) { st.when = { kind: 'today' }; st.due = { kind: 'fixed', day }; }
      else st.when = { kind: 'fixed', day, side: 'none', refKey: null };
      st.checks = st.checks.filter(x => x !== 'no-base');
      const at = body.indexOf(phrase), tail = until && at >= 0 ? /^\s*까지/.exec(body.slice(at + phrase.length))?.[0].length ?? 0 : 0;
      st.title = (at >= 0 ? body.slice(0, at) + ' ' + body.slice(at + phrase.length + tail) : body).replace(/\s+/g, ' ').trim() || body;
    }
  }
  return placeStep(st, dates, today);
}
