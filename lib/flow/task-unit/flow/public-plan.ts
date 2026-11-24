/**
 * 공개 Flow 페이지 v4.2 (A 세로 타임라인, 11/24): what the public page shows for a plan, read from the plan engine of
 * 계획 만들기 (buildPlanView → buildPreviewModel, 개발-C) without changing it. Pure; the page renders this.
 * Mockup: planning/20261117-talk/style-mockup/public-flow-page-v4.2.html (timeline, relWhen, introBtnText, stepsHtml).
 */
import { buildPlanView, type PlanSettings, type PlanView, type PlanWhen, type ViewPhase, type ViewTask } from '../authoring/plan-view';
import { buildPreviewModel, firstDayOf, planDuration, rangeText, type PreviewItem, type PreviewModel } from '../authoring/preview/model';
import { daysBetween, longDate, shortDate } from '../authoring/plan-dates';

export type CoverKind = 'bag' | 'walk' | 'car' | 'box';
/** What a public page shows besides the plan text (one Flow's own words; 출처·주의 sheet). */
export type PublicInfo = {
  id: string;
  /** 한 줄 소개 under the title. */
  line: string;
  /** Who wrote it: "FlowMe가 정리". */
  trust: string;
  /** "학교별 확인 필요": a button that opens 출처와 주의. '' when there is nothing to check. */
  check: string;
  /** 해 본 사람: shown from 3. */
  tried: number;
  cover: { kind: CoverKind; label: string } | null;
  /** cited: the source the author named (공식 자료 · 교육청 안내) and its link, shown in 출처와 주의. */
  source: { warn: string; where: string; left: string; checked: string; cited?: { label: string; url: string | null } | null };
  /** The plan's date in one word for task labels: 입학 (→ 입학 7일 전, 입학 전날). */
  anchorShort: string;
};

export type Selection = Pick<PlanSettings, 'on' | 'picks'>;

/** Every [선택] phase and task on: the timeline shows their dates too, without changing what goes in. */
export function allOn(view: PlanView): Selection {
  const on = new Set<string>();
  for (const p of view.phases) {
    if (p.optional) on.add(p.optionKey);
    for (const t of p.tasks) if (t.optional) on.add(t.optionKey);
  }
  for (const t of view.loose) if (t.optional) on.add(t.optionKey);
  const picks: Record<string, string> = {};
  for (const g of view.choiceGroups) picks[g.group] = g.picked;
  return { on: [...on], picks };
}

export type PublicPlan = {
  view: PlanView;
  model: PreviewModel;
  /** The same plan with every [선택] item on (labels and spans for the timeline). */
  full: PlanView;
  fullModel: PreviewModel;
};

export function publicPlan(text: string, settings: PlanSettings): PublicPlan {
  const view = buildPlanView(text, settings);
  const model = buildPreviewModel(view, settings.today);
  const full = buildPlanView(text, { ...settings, ...allOn(view), on: [...new Set([...settings.on, ...allOn(view).on])] });
  return { view, model, full, fullModel: buildPreviewModel(full, settings.today) };
}

const isTarget = (view: PlanView) => view.kind === 'date';
/** 입학식 날 → 입학식 (the end mark of a plan counted back from its date). */
export function anchorWord(view: PlanView): string {
  const label = view.doc.anchor.kind === 'date' ? view.doc.anchor.label : '';
  return label.replace(/\s*날짜?$/, '').trim() || (isTarget(view) ? '기준 날' : '');
}

function whenSpan(w: PlanWhen): { start: string; end: string } | null {
  switch (w.kind) {
    case 'day': return { start: w.date, end: w.date };
    case 'range': return { start: w.start, end: w.end };
    case 'repeat': return w.dates.length ? { start: w.dates[0], end: w.dates[w.dates.length - 1] } : { start: w.start, end: w.end };
    case 'weekly': return { start: w.start, end: w.end };
    default: return null;
  }
}

/** The phase's days: its own period, else from its first task's day to its last (all [선택] tasks counted). */
export function phaseSpan(view: PlanView, phase: Pick<ViewPhase, 'range' | 'tasks'>): { start: string; end: string } | null {
  if (view.kind === 'none') return null;
  if (phase.range) return { ...phase.range };
  let start: string | null = null, end: string | null = null;
  for (const t of phase.tasks) {
    const s = whenSpan(t.when);
    if (!s) continue;
    if (!start || s.start < start) start = s.start;
    if (!end || s.end > end) end = s.end;
  }
  return start && end ? { start, end } : null;
}

/** 당일 · 전날 · 3일 전 · 2주 전 · 2일 뒤 (mockup relDay). */
function relDay(d: number): string {
  if (d === 0) return '당일';
  if (d === 1) return '전날';
  if (d < 0) return -d + '일 뒤';
  return d % 7 === 0 ? d / 7 + '주 전' : d + '일 전';
}
/** "1주 전~당일", "3~1일 전": a span counted back from the plan's date. */
function relSpan(start: string, end: string, anchor: string): string {
  const a = daysBetween(start, anchor), b = daysBetween(end, anchor);
  if (a === b) return relDay(a);
  const ra = relDay(a), rb = relDay(b), aBefore = / 전$/.test(ra), bBefore = / 전$/.test(rb);
  return ra.replace(/ 전$/, '') + (aBefore && bBefore ? '~' + rb : aBefore ? ' 전~' + rb : '~' + rb);
}
const monthOf = (date: string) => Number(date.slice(5, 7)) + '월';
function spanText(view: PlanView, s: { start: string; end: string }): string {
  if (view.kind === 'calendar') return monthOf(s.start);
  return s.start === s.end ? shortDate(s.start) : shortDate(s.start) + '~' + shortDate(s.end);
}

export type RowState = 'none' | 'past' | 'now' | 'later';
export type TimelineRow = {
  /** Index into view.phases; null for the tasks outside any phase. */
  phaseIndex: number | null;
  name: string;
  optional: boolean;
  /** 1, 2, 3 … for the steps everyone does; null for a [선택] phase (drawn with +). */
  num: number | null;
  /** Before a date is put in: the phase's own words (3개월 전, 1~2주차, 1월) or one counted from the date (1주 전~당일).
   *  After: the real days (12/1~12/31). */
  when: string;
  /** After a date is put in: D-91 for a plan counted back from its date (not on a step that is over), 1~2주차 for a repeat. */
  rel: string;
  state: RowState;
  span: { start: string; end: string } | null;
};
export type Timeline = {
  rows: TimelineRow[];
  optional: TimelineRow[];
  /** 반복 plan: "시작" / "11/30 시작" at the top. */
  start: string | null;
  /** 정해진 날 plan: "입학식" / "3/2 입학식" at the end. */
  end: string | null;
  /** Where the 오늘 mark goes among rows (rows.length = after the last); -1 = none. */
  todayAt: number;
  /** The 오늘 mark goes above the start mark (a repeat starting after today). */
  todayFirst: boolean;
  dated: boolean;
};

/** Phase name on the timeline: 순서만 plans write "1단계 · " before it, which the number already says. */
function rowName(view: PlanView, phase: ViewPhase | null): string {
  const name = phase ? phase.name || phase.title : '';
  if (!name) return '할 일';
  return view.kind === 'none' ? name.replace(/^\d+\s*단계\s*[·:]\s*/, '') || name : name;
}

/**
 * The A timeline (v4.1/4.2). `dated` once the visitor puts in their own date (date screen, 넣기 확인, or ?anchor=): real
 * days, D-, 오늘, 지금 · 지남. Before that, relative words only. A [선택] phase goes to its own group below; numbers and
 * 오늘 count the steps everyone does. A 매년 plan has no date to pick and keeps month order (1월 → 11월, mockup v4.1).
 */
export function publicTimeline(plan: Pick<PublicPlan, 'full'>, dated: boolean, today: string): Timeline {
  const view = plan.full;
  const abs = dated && (view.kind === 'date' || view.kind === 'repeat') && !!view.anchorDate;
  // 매년 (총괄 11/24): month order until the visitor has looked at it in their calendar; then the coming months first, as
  // the engine places them (this month 지금, then the next), and the months already past this year below with 내년.
  const yearly = dated && view.kind === 'calendar';
  const anchor = view.anchorDate;
  type Draft = TimelineRow & { i: number; k: number; token: string | null };
  const drafts: Draft[] = [];
  if (view.loose.length) drafts.push({ phaseIndex: null, name: '할 일', optional: false, num: null, when: '', rel: '', state: 'none',
    span: phaseSpan(view, { range: null, tasks: view.loose }), i: -1, k: 0, token: null });
  view.phases.forEach((p, i) => {
    if (p.choice && !p.included) return;
    drafts.push({ phaseIndex: i, name: rowName(view, p), optional: p.optional, num: null, when: '', rel: '', state: 'none',
      span: phaseSpan(view, p), i, k: 0, token: p.token });
  });
  let key = -Infinity;
  for (const r of drafts) {
    if (r.span) key = view.kind === 'calendar' && !yearly ? Number(r.span.start.slice(5, 7)) : Date.parse(r.span.start) / 864e5;
    r.k = key;
  }
  drafts.sort((x, y) => x.k - y.k || x.i - y.i);
  let num = 0;
  for (const r of drafts) {
    if (!r.optional) r.num = ++num;
    if (yearly) {
      r.when = r.span ? monthOf(r.span.start) : r.token ?? '';
      r.state = !r.span ? 'none' : r.span.start <= today && r.span.end >= today ? 'now' : r.span.end < today ? 'past' : 'later';
      r.rel = r.span && r.span.start.slice(0, 4) > today.slice(0, 4) ? '내년' : '';
      continue;
    }
    if (!abs) {
      r.when = view.kind === 'calendar' ? (r.span ? monthOf(r.span.start) : r.token ?? '')
        : view.kind === 'none' ? ''
        : r.token ?? (isTarget(view) && r.span && anchor ? relSpan(r.span.start, r.span.end, anchor) : '');
      continue;
    }
    r.when = r.span ? spanText(view, r.span) : '';
    r.state = !r.span ? 'none' : r.span.end < today ? 'past' : r.span.start <= today ? 'now' : 'later';
    if (isTarget(view) && r.span && r.state !== 'past' && anchor) {
      const d = daysBetween(r.span.start, anchor);
      r.rel = d > 0 ? 'D-' + d : d === 0 ? 'D-day' : 'D+' + -d;
    } else r.rel = view.kind === 'repeat' && r.span ? r.token ?? '' : '';
  }
  const strip = ({ i: _i, k: _k, token: _t, ...row }: Draft): TimelineRow => row;
  const rows = drafts.filter((r) => !r.optional).map(strip), optional = drafts.filter((r) => r.optional).map(strip);
  const nowIdx = rows.findIndex((r) => r.state === 'now');
  let nextIdx = rows.findIndex((r) => r.state === 'later');
  if (nextIdx < 0 && nowIdx < 0) nextIdx = rows.length;
  const anyDated = rows.some((r) => !!r.span);
  let todayAt = !(abs || yearly) || !anyDated || nowIdx >= 0 ? -1 : nextIdx;
  let todayFirst = false;
  let start: string | null = null;
  if (view.kind === 'repeat') {
    start = abs && anchor ? shortDate(anchor) + ' 시작' : '시작';
    if (abs && todayAt === 0 && anchor && anchor > today) { todayFirst = true; todayAt = -1; }
  }
  const end = isTarget(view) ? (abs && anchor ? shortDate(anchor) + ' ' + anchorWord(view) : anchorWord(view)) : null;
  return { rows, optional, start, end, todayAt, todayFirst, dated: abs || yearly };
}

/** "3개월 · 할 일 9개 · 해 본 사람 142명"; the count only from 3 people. */
export function summaryLine(plan: Pick<PublicPlan, 'view' | 'model'>, tried: number): string {
  const parts = [planDuration(plan.view, plan.model), '할 일 ' + plan.model.taskCount + '개'];
  if (tried >= 3) parts.push('해 본 사람 ' + tried + '명');
  return parts.filter(Boolean).join(' · ');
}

/** The first screen's button: 내 날짜로 보기 → 입학식 3/2 기준으로 보기 / 11/30 시작으로 보기 once a date is in. */
export function introButton(view: PlanView, dated: boolean): string {
  if ((view.kind === 'date' || view.kind === 'repeat') && dated && view.anchorDate) {
    if (view.kind === 'repeat') return shortDate(view.anchorDate) + ' 시작으로 보기';
    const word = anchorWord(view);
    return (word ? word + ' ' : '') + shortDate(view.anchorDate) + ' 기준으로 보기';
  }
  if (view.kind === 'date' || view.kind === 'repeat') return '내 날짜로 보기';
  return view.kind === 'calendar' ? '내 달력에서 보기' : '넣기 전에 보기';
}

/** "첫 할 일 12월 1일(화)부터 · 취학통지서 …" on the date screen and in 넣기 확인. null when nothing is left. */
export function firstTask(model: PreviewModel): { when: string; title: string } | null {
  const o = model.occurrences[0];
  if (!o) return null;
  if (model.kind === 'calendar') return { when: o.date.slice(0, 4) + '년 ' + monthOf(o.date), title: o.item.title };
  return { when: longDate(firstDayOf(o, model.today)) + (o.period ? '부터' : ''), title: o.item.title };
}

const itemByLine = (model: PreviewModel) => new Map(model.items.map((it) => [it.lineIndex, it]));

/** The small line above a task in a phase: relative before a date is in (입학 7일 전, 주 3회), real days after. */
export function taskLabel(task: ViewTask, item: PreviewItem | undefined, dated: boolean, anchorShort: string): string {
  let label = '';
  if (dated) label = item ? item.dateText + (item.time?.label && !item.dateText.includes(item.time.label) ? ' · ' + item.time.label : '') : '';
  else if (task.token) {
    const tok = task.token, d = /^D-(\d+)$/.exec(tok);
    label = anchorShort && d ? anchorShort + ' ' + d[1] + '일 전' : anchorShort && (tok === '전날' || tok === '당일') ? anchorShort + ' ' + tok : tok;
  }
  return task.optional ? (label ? label + ' · ' : '') + '선택' : label;
}

export type PhaseRow = { phase: ViewPhase | null; phaseIndex: number | null; name: string; optional: boolean; sub: string; past: boolean; tasks: { task: ViewTask; label: string; item: PreviewItem | undefined }[] };

/** "단계와 할 일" on the date screen and the body a timeline row opens to. */
export function phaseRows(plan: PublicPlan, dated: boolean, anchorShort: string): PhaseRow[] {
  const view = plan.full, items = itemByLine(plan.fullModel), out: PhaseRow[] = [];
  const row = (phase: ViewPhase | null, phaseIndex: number | null, tasks: ViewTask[]): PhaseRow => {
    const optional = !!phase?.optional;
    const nOpt = optional ? tasks.length : tasks.filter((t) => t.optional).length, n = optional ? 0 : tasks.length - nOpt;
    const count = optional ? '할 일 ' + nOpt + '개' : '할 일 ' + n + '개' + (nOpt ? ' · 선택 ' + nOpt + '개' : '');
    const its = tasks.map((t) => items.get(t.lineIndex)).filter((x): x is PreviewItem => !!x);
    let sub: string;
    if (dated) {
      const ds = its.map((it) => it.dateText).filter(Boolean);
      const span = phase?.range ?? null;
      const when = ds.length && ds.every((d) => d === ds[0]) ? ds[0] : span ? rangeText(span.start, span.end, view.kind) : '';
      sub = (when ? when + ' · ' : '') + count;
    } else {
      const rel = phase?.token ?? '';
      sub = optional ? '필요할 때 · ' + count : (rel ? (anchorShort ? anchorShort + ' ' : '') + rel + ' · ' : '') + count;
    }
    const last = (it: PreviewItem) => it.period?.end ?? it.dates[it.dates.length - 1];
    const past = dated && its.length > 0 && its.every((it) => { const l = last(it); return !!l && l < plan.model.today; });
    return { phase, phaseIndex, name: rowName(view, phase), optional, sub, past,
      tasks: tasks.map((task) => { const item = items.get(task.lineIndex); return { task, item, label: taskLabel(task, item, dated, anchorShort) }; }) };
  };
  if (view.loose.length) out.push(row(null, null, view.loose));
  view.phases.forEach((p, i) => { if (!p.choice || p.included) out.push(row(p, i, p.tasks)); });
  return out;
}

/** Whether a [선택] phase or task goes in (the visitor's switches; everything optional starts off). */
export function isOn(selection: Selection, key: string): boolean {
  return selection.on.includes(key);
}
export function toggle(selection: Selection, key: string): Selection {
  return { ...selection, on: selection.on.includes(key) ? selection.on.filter((k) => k !== key) : [...selection.on, key] };
}
