/**
 * 계획 만들기 v7.8 "넣기 전 확인": what the person putting a plan in may choose before it goes in.
 * - 요일 없는 "주 N회" (and ones with days): 주 안에 아무 때나 (one "매주 안에" task a week) | 요일 정하기 (those days).
 * - a "N개월 전" phase in a 정해진 날 plan: 그 달 안에 (the whole month) | 그날부터 M주 (that day, for M weeks).
 * - steps already over: 계획 시작을 이번 주로 (반복 plans only: the start moves to this week's Monday, order kept) ·
 *   오늘로 · 했어요로 · 빼고 넣기, or each step on its own (the dd131738 sheet).
 * A choice adds no storage field: just before the put it edits a copy of the plan text (the 반복 line's weekdays, the
 * phase line's date word) or the plan's date, and that copy goes through planToFlowDraft like any plan. The creator's
 * text is untouched; going on to 고치기 afterwards starts from the copy. Pure; no first-load module (the authoring chunk
 * stays apart), so the counts here are checked against flow/plan-ops in authoring/preview/put-choices.test.ts.
 */
import type { PastChoice } from '../flow/types';
import { stepPlacement } from '../flow/projection';
import { findPhase, findTask, parsePlan, setField } from './plan-doc';
import { addDays, isoWeekday } from './plan-dates';
import { buildPlanView, optionKeyOfPhase, type PlanView, type ViewPhase, type ViewTask } from './plan-view';
import { buildPreviewModel, type PreviewItem, type PreviewModel } from './preview/model';
import { movedRepeat, pastSteps, planToFlowDraft, type PastStep, type PlanImport } from './to-flow-draft';

export type WeekMode = 'any' | 'days';
export type PastMode = 'restart' | 'today' | 'done' | 'skip' | 'each';

export type PutChoices = {
  /** By task line: how a 주 N회 task goes in. Missing = as the plan text says. */
  week: Readonly<Record<number, { mode: WeekMode; days: readonly number[] }>>;
  /** By phase line: 0 = the whole month, 1–4 = from that day for that many weeks. Missing = as the text says. */
  span: Readonly<Record<number, number>>;
  /** Null keeps the plan's default placement (restart for 반복 plans). */
  past: PastMode | null;
  /** 'each': by step id, as the dd131738 sheet picks them. */
  pastEach: Readonly<Record<string, PastChoice>>;
};

export const NO_CHOICES: PutChoices = { week: {}, span: {}, past: null, pastEach: {} };

export type PlanInput = { text: string; anchorDate: string | null; on: readonly string[]; picks: Readonly<Record<string, string>> };

const WD = ['', '월', '화', '수', '목', '금', '토', '일'];
export const dayText = (days: readonly number[]) => [...days].sort((a, b) => a - b).map((d) => WD[d]).join('·');
export const startOfWeek = (date: string) => addDays(date, 1 - isoWeekday(date));

const DEFAULT_DAYS: Record<number, number[]> = { 1: [3], 2: [2, 5], 3: [1, 3, 5], 4: [1, 3, 5, 7], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [1, 2, 3, 4, 5, 6, 7] };

/** The days 요일 정하기 starts with: the plan's own, else the weekend for 주말 tasks, else spread over the week. */
export function exampleWeekdays(count: number, words: string, own: readonly number[] | null = null): number[] {
  if (own && own.length) return [...own].sort((a, b) => a - b).slice(0, count);
  if (/주말/.test(words)) return count === 1 ? [6] : count === 2 ? [6, 7] : [...new Set([6, 7, ...(DEFAULT_DAYS[count] ?? [1, 3, 5])])].slice(0, count).sort((a, b) => a - b);
  return [...(DEFAULT_DAYS[count] ?? [1, 3, 5])];
}

/** A weekday pressed: on/off, and when one more than `need` is on, the one pressed first goes off (the sheets' rule). */
export function toggleDay(days: readonly number[], day: number, need: number): number[] {
  if (days.includes(day)) return days.filter((d) => d !== day);
  const next = [...days, day];
  return next.length > need ? next.slice(next.length - need) : next;
}

// --- what may be chosen ---------------------------------------------------------------------------------------------

export type WeeklyPick = { task: ViewTask; count: number; weeks: number; mode: WeekMode; days: number[] };
export type MonthPick = { phase: ViewPhase; months: number; before: boolean; weeks: number; day: string; month: { start: string; end: string } };

export function includedTasks(view: PlanView): ViewTask[] {
  return [...view.loose, ...view.phases.filter((p) => p.included).flatMap((p) => p.tasks)].filter((t) => t.included);
}

/** The 주 N회 tasks that go in, with how the text puts them now. */
export function weeklyPicks(view: PlanView): WeeklyPick[] {
  if (view.kind !== 'date' && view.kind !== 'repeat') return [];
  return includedTasks(view).flatMap((task) => {
    const w = task.when;
    if (w.kind !== 'weekly') return [];
    const days = (task.weekdays ?? []).slice(0, w.count);
    return [{ task, count: w.count, weeks: w.weeks, mode: days.length ? 'days' as const : 'any' as const, days }];
  });
}

function addMonths(date: string, n: number): string {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + n;
  const y = Math.floor(total / 12), m = (total % 12) + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return String(y).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(Math.min(Number(date.slice(8, 10)), last)).padStart(2, '0');
}

/** The "N개월 전/뒤" phases of a 정해진 날 plan that go in: the day "그날부터" starts on and the month it runs (그 달 안에). */
export function monthPicks(view: PlanView, all = false): MonthPick[] {
  if (view.kind !== 'date' || !view.anchorDate) return [];
  const anchor = view.anchorDate;
  return view.phases.flatMap((phase) => {
    const t = findPhase(view.doc, phase.lineIndex)?.timing;
    if ((!all && !phase.included) || phase.ownDate || !t || t.kind !== 'relative-offset' || t.unit !== 'month' || t.direction === 'within' || t.from !== t.to) return [];
    const before = t.direction === 'before';
    const day = addMonths(anchor, (before ? -1 : 1) * t.from);
    // A "N개월 뒤" phase runs from that day for a month (12/1 flow-dates: 생후 2개월 = 11/27 → 1/27 ~ 2/26), a "N개월 전" one
    // the whole calendar month.
    const start = before ? day.slice(0, 8) + '01' : day;
    const end = before ? addDays(addMonths(start, 1), -1) : addDays(addMonths(anchor, t.from + 1), -1);
    return [{ phase, months: t.from, before, weeks: t.spanWeeks ?? 0, day, month: { start, end } }];
  });
}

// --- text edits -----------------------------------------------------------------------------------------------------

/**
 * Sets how one 주 N회 task goes in: 요일 정하기 writes "(월·수·금)" into its 반복 line (adding "반복: 주 N회 (…)" when the
 * count is only on the task line), 아무 때나 takes the weekdays out. Nothing else on the lines changes.
 */
export function setWeekMode(text: string, lineIndex: number, mode: WeekMode, days: readonly number[], count: number): string {
  const task = findTask(parsePlan(text), lineIndex);
  if (!task) return text;
  const field = task.notes.find((n) => n.field?.key === 'repeat')?.field;
  if (!field) return mode === 'days' && days.length ? setField(text, lineIndex, 'repeat', '주 ' + count + '회 (' + dayText(days) + ')') : text;
  const bare = field.value.replace(/\s*\([^)]*\)/, '');
  if (mode === 'any') return bare === field.value ? text : setField(text, lineIndex, 'repeat', bare);
  const paren = ' (' + dayText(days) + ')';
  const value = /주\s*[1-7]\s*회/.test(bare) ? bare.replace(/(주\s*[1-7]\s*회)/, '$1' + paren) : bare + paren;
  return value === field.value ? text : setField(text, lineIndex, 'repeat', value);
}

/** "3개월 전" ↔ "3개월 전부터 2주" on a phase line (the word only; the rest of the line stays as written). */
export function phaseSpanToken(token: string, weeks: number): string {
  const base = token.replace(/\s*부터\s*\d+\s*주(?:\s*(?:간|동안))?\s*$/, '').trim();
  return weeks > 0 && base ? base + '부터 ' + weeks + '주' : base;
}

export function setPhaseSpan(text: string, lineIndex: number, weeks: number): string {
  const phase = findPhase(parsePlan(text), lineIndex);
  const t = phase?.timing;
  if (!phase || !t || t.kind !== 'relative-offset') return text;
  const lines = text.split('\n');
  const old = phase.text.slice(t.start, t.end);
  const at = lines[lineIndex]?.indexOf(old) ?? -1;
  if (at < 0) return text;
  const next = phaseSpanToken(old, weeks);
  if (next === old) return text;
  lines[lineIndex] = lines[lineIndex].slice(0, at) + next + lines[lineIndex].slice(at + old.length);
  return lines.join('\n');
}

/**
 * The plan text, date and choices the put uses: the choices written into a copy (phases first; tasks bottom-up so lines
 * hold). A phase's key holds its date word, so a [선택] phase that was on (or a picked one) stays on under its new word.
 */
export function applyPutChoices(plan: PlanInput, choices: PutChoices, today: string): PlanInput {
  let text = plan.text;
  let on = [...plan.on];
  let picks: Record<string, string> = { ...plan.picks };
  for (const [key, weeks] of Object.entries(choices.span)) {
    const line = Number(key);
    const old = findPhase(parsePlan(text), line);
    const next = setPhaseSpan(text, line, weeks);
    const now = next !== text ? findPhase(parsePlan(next), line) : undefined;
    if (old && now) {
      const from = optionKeyOfPhase(old), to = optionKeyOfPhase(now);
      on = on.map((k) => (k === from ? to : k));
      picks = Object.fromEntries(Object.entries(picks).map(([g, k]) => [g, k === from ? to : k]));
    }
    text = next;
  }
  const view = buildPlanView(text, { today, anchorDate: plan.anchorDate, on, picks });
  const weekly = weeklyPicks(view).filter((w) => choices.week[w.task.lineIndex]).sort((a, b) => b.task.lineIndex - a.task.lineIndex);
  for (const w of weekly) {
    const c = choices.week[w.task.lineIndex];
    text = setWeekMode(text, w.task.lineIndex, c.mode, c.days, w.count);
  }
  const restart = pastModeOf(view, choices) === 'restart' && restartable(view, today);
  return { text, anchorDate: restart ? startOfWeek(today) : plan.anchorDate, on, picks };
}

// --- steps already over -----------------------------------------------------------------------------------------------

export function isRepeatPlan(view: PlanView): boolean {
  return view.kind === 'repeat';
}

export function pastModeOf(view: PlanView, choices: PutChoices): Exclude<PastMode, 'restart'> | 'restart' {
  const m = choices.past ?? (isRepeatPlan(view) ? 'restart' : 'today');
  return m === 'restart' && !isRepeatPlan(view) ? 'today' : m;
}

/** A 반복 plan with steps already over starts again this week (its Monday, as the weekly repeats count weeks). */
function restartable(view: PlanView, today: string): boolean {
  return isRepeatPlan(view) && !!view.anchorDate && pastSteps(planToFlowDraft(view), today).length > 0;
}

// --- the sheet's numbers and the put ----------------------------------------------------------------------------------

export type PutPreview = {
  /** The plan as written and shown (before the choices): the rows list its 주 N회 tasks and "N개월 전" phases. */
  base: PlanView;
  /** The plan as it goes in (choices applied) and its preview. */
  view: PlanView;
  model: PreviewModel;
  /** What FlowAccess.putPlan gets; `keep` holds the steps 계획 시작을 이번 주로 leaves on their own day. */
  request: PlanImport;
  /**
   * Steps over in the plan with these 반복 and 기간 choices, at its own date: what "이미 지난 할 일 N개" lists and asks about
   * (a shorter phase can make one; Codex 24e P1). The rows, the checks and the put all come from this one selection.
   */
  pastAsked: PastStep[];
  /** Steps over in what goes in; after 계획 시작을 이번 주로 they keep their own day (request.keep). */
  past: PastStep[];
  pastMode: PastMode;
  /** Calendar entries each item makes as it is stored, by its line in `view` (0 when left out). */
  entries: ReadonlyMap<number, number>;
  /** "할 일 N개": what goes in (each top task, each repeat), and "달력에 M번". */
  tasks: number;
  calendar: number;
  /** The plan's date before and after (계획 시작을 이번 주로). */
  anchorBefore: string | null;
  anchorAfter: string | null;
  changed: boolean;
};

const entriesOf = (it: PreviewItem) => (it.perWeek ? it.dates.length : it.period ? 1 : it.dates.length);
const sameInput = (a: PlanInput, b: PlanInput) => a.text === b.text && a.anchorDate === b.anchorDate;

/** What goes in with these choices: the request for FlowAccess.putPlan and the numbers the sheet shows. */
export function putPreview(plan: PlanInput, choices: PutChoices, today: string): PutPreview {
  const viewOf = (p: PlanInput) => buildPlanView(p.text, { today, anchorDate: p.anchorDate, on: p.on, picks: p.picks });
  const before = viewOf(plan);
  const mode = pastModeOf(before, choices);
  const asked = applyPutChoices(plan, { ...choices, past: 'today' }, today);
  const askedView = sameInput(asked, plan) ? before : viewOf(asked);
  const pastAsked = pastSteps(planToFlowDraft(askedView), today);
  const applied = applyPutChoices(plan, choices, today);
  const restarted = applied.anchorDate !== asked.anchorDate;
  const view = restarted ? viewOf(applied) : askedView;
  const base = planToFlowDraft(view);
  const past = pastSteps(base, today);
  // 계획 시작을 이번 주로: what still falls before today (this Monday's day, a series from Monday) stays where the plan puts
  // it, as the preview shows (Codex 24e P2); otherwise each step over gets the chosen way.
  const pastChoice: Record<string, PastChoice> = {};
  if (!restarted && choices.past !== null) {
    for (const st of past) {
      const pick = mode === 'each' ? choices.pastEach[st.id] : pastChoiceOf(mode, choices, st.id);
      if (pick) pastChoice[st.id] = pick;
    }
  }
  const request: PlanImport = { ...base, choice: { ...base.choice, past: pastChoice }, ...(restarted && past.length ? { keep: past.map((st) => st.id) } : {}) };

  const model = buildPreviewModel(view, today);
  const pastIds = new Set(past.map((st) => st.id));
  const entries = new Map<number, number>();
  let tasks = 0, calendar = 0;
  base.draft.steps.forEach((step, i) => {
    const it = model.items[i];
    const expired = !restarted && pastIds.has(step.id) && stepPlacement(step, base.choice.anchor, today).past;
    const c = pastChoice[step.id] ?? (expired ? { action: 'today' as const } : undefined);
    let n: number;
    if (c?.action === 'omit') n = 0;
    else if (!c || c.action === 'done' || !pastIds.has(step.id)) n = it ? entriesOf(it) : 1;
    else n = step.repeat ? movedRepeat(request, step.id, c.action === 'date' && c.day ? c.day : today)?.count ?? 1 : 1;
    if (c?.action !== 'omit') tasks++;
    calendar += n;
    if (it) entries.set(it.lineIndex, n);
  });
  const changed = !sameInput(applied, plan) || (pastAsked.length > 0 && mode !== 'today' && mode !== 'restart');
  return { base: before, view, model, request, pastAsked, past, pastMode: mode, entries, tasks, calendar,
    anchorBefore: plan.anchorDate ?? before.anchorDate, anchorAfter: applied.anchorDate ?? view.anchorDate, changed };
}

/** Whether "할 일 N개 넣기" asks first: a 주 N회 task, a "N개월 전" phase, or a step already over. */
export function needsPutSheet(plan: PlanInput, today: string): boolean {
  const view = buildPlanView(plan.text, { today, anchorDate: plan.anchorDate, on: plan.on, picks: plan.picks });
  return weeklyPicks(view).length > 0 || monthPicks(view).length > 0 || pastSteps(planToFlowDraft(view), today).length > 0;
}

/** What one step already over gets with these choices (the sheet's "할 일마다" row shows it). */
export function pastChoiceOf(mode: PastMode, choices: PutChoices, id: string): PastChoice {
  return mode === 'each' ? choices.pastEach[id] ?? { action: 'today' }
    : mode === 'done' ? { action: 'done' } : mode === 'skip' ? { action: 'omit' } : { action: 'today' };
}

/**
 * The put waits: 요일 정하기 with no day on (Codex 24e P2), or a day picked for a step that is not today..the plan's date
 * (a plan counted back from it).
 */
export function putBad(pv: PutPreview, choices: PutChoices, today: string): boolean {
  if (weeklyPicks(pv.base).some((w) => { const c = choices.week[w.task.lineIndex]; return c?.mode === 'days' && !c.days.length; })) return true;
  if (pv.pastMode !== 'each') return false;
  const limit = pv.request.draft.anchor === 'last' ? pv.request.choice.anchor : null;
  return pv.pastAsked.some((st) => {
    const c = pastChoiceOf('each', choices, st.id);
    return c.action === 'date' && (!c.day || c.day < today || (limit !== null && c.day > limit));
  });
}

/** Whether the person changed anything (the sheet says "바꾼 대로 들어가요" instead of "만든 사람이 정한 대로"). */
export function putChanged(plan: PlanInput, choices: PutChoices, today: string): boolean {
  return choices.past !== null || applyPutChoices(plan, { ...choices, past: 'today' }, today).text !== plan.text;
}

/** "할 일 N개 · 달력에 M번" */
export function putSummary(pv: PutPreview): string {
  return '할 일 ' + pv.tasks + '개 · 달력에 ' + pv.calendar + '번';
}
