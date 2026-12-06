/**
 * 계획 만들기 v6.2: the finished view of a plan text — date column words, the date field's name, optional items
 * (off by default), and the exact number "내 달력에 N개 넣기" puts in the calendar. Pure; the screen renders this.
 */
import {
  resolveDates,
  type FlowFieldKey,
  type FlowPhase,
  type FlowTask,
  type FlowTextDoc,
  type ResolvedFlowDoc,
  type ResolvedTask,
  type ResolvedTaskSchedule,
} from './flow-text';
import type { Goal } from './goal';
import { parsePlan, phaseLineParts, planKindOf, taskEditParts, type PlanKind } from './plan-doc';
import { addDays, daysBetween, isIsoDate, isoWeekday, nextMonday } from './plan-dates';

export type PlanSelection = {
  /** Keys (optionKey) of [선택] phases and tasks turned on. Everything optional is off until turned on. */
  on: readonly string[];
  /** Pick-one groups: group name → optionKey of the picked phase (the first one when unset). */
  picks: Readonly<Record<string, string>>;
};

export type PlanSettings = PlanSelection & {
  today: string;
  /** The plan's date (정해진 날 / 시작하는 날). null = the default for this plan. */
  anchorDate: string | null;
};

export type PlanWhen =
  | { kind: 'order' }
  | { kind: 'day'; date: string; relative: string | null }
  | { kind: 'range'; start: string; end: string; inherited: boolean }
  /**
   * flow-a1 (12/7): `open` — a series whose length is written nowhere (no "· N주" in its 반복, no span on its phase, no
   * "N주" in a 반복 plan's name). It goes in with no end; dates and end here are only the first 4 weeks the preview shows.
   */
  | { kind: 'repeat'; dates: string[]; start: string; end: string; pattern: string; open?: true }
  | { kind: 'weekly'; count: number; start: string; end: string; weeks: number; weekdays: number[] | null; chunks: { start: string; end: string; count: number }[]; open?: true }
  | { kind: 'none'; hint: string | null };

export type PlanDetail = {
  lineIndex: number;
  kind: 'field' | 'caution' | 'check' | 'memo';
  key: FlowFieldKey | null;
  label: string;
  value: string;
};

export type ViewTask = {
  id: string;
  lineIndex: number;
  /** The name without its date word. */
  title: string;
  /** What the name field edits (the line minus a leading date word). */
  name: string;
  token: string | null;
  optional: boolean;
  included: boolean;
  optionKey: string;
  when: PlanWhen;
  entries: number;
  details: PlanDetail[];
  repeatValue: string | null;
  /** 기록 종류 v3: the "목표: 8잔" detail, read (null when there is none or it is not a number and a unit). */
  goal: Goal | null;
  weekdays: number[] | null;
};

export type ViewPhase = {
  id: string;
  lineIndex: number;
  title: string;
  name: string;
  token: string | null;
  tokenFirst: boolean;
  optional: boolean;
  choice: string | null;
  included: boolean;
  optionKey: string;
  range: { start: string; end: string } | null;
  /** The phase's own date (과목 · 12월 14일). */
  ownDate: string | null;
  tasks: ViewTask[];
};

export type ChoiceGroup = { group: string; options: { optionKey: string; title: string }[]; picked: string };

export type PlanView = {
  doc: FlowTextDoc;
  kind: PlanKind;
  title: string;
  /** The date field's name: 입학식 날짜, 시험일, 출발일, 시작하는 날 … */
  anchorLabel: string;
  anchorDate: string | null;
  /** The name for a phase's own date (시험일 / 출발일 / 이 단계의 날짜). */
  phaseDateLabel: string;
  phases: ViewPhase[];
  loose: ViewTask[];
  choiceGroups: ChoiceGroup[];
  taskCount: number;
  includedCount: number;
  /** "내 달력에 N개 넣기": calendar entries, or the number of tasks for a plan in order only. */
  entryCount: number;
  undatedCount: number;
  /** Phase dates and the plan's date are both in use (the "단계 날짜가 우선이며…" note). */
  mixedPhaseDates: boolean;
  /** Every dated phase has its own date and nothing uses the plan's date (각 단계의 시험일 기준으로 계산돼요). */
  onlyPhaseDates: boolean;
  /** flow-a1 (12/7): the day the view was built for (settings.today): a 매년 month already under way starts its series then. */
  today?: string;
};

const FIELD_LABELS: Record<FlowFieldKey, string> = {
  time: '시각', due: '마감', repeat: '반복', alarm: '알림', place: '장소', note: '메모', color: '색', priority: '중요도',
  tz: '시간대', cost: '비용', prep: '준비물', duration: '걸리는 시간', check: '확인', goal: '목표',
};

export function optionKeyOfTask(task: FlowTask): string {
  return 't:' + task.text.trim();
}

export function optionKeyOfPhase(phase: FlowPhase): string {
  return 'p:' + phase.text.replace(/^\[선택(?:\s*[:：][^\]]*)?\]\s*/, '').trim();
}

/** The date field's name for a plan (v6.2 formatAnchorDateLabel). */
export function anchorFieldLabel(anchorName: string, title: string, phaseTitles: readonly string[], kind: PlanKind): string {
  const anc = anchorName.trim();
  if (anc) {
    if (/(?:날짜|일|첫날|당일)$/.test(anc)) return anc;
    if (anc === '시작하는 날' || anc === '월급 날') return anc;
    const known: Record<string, string> = {
      '출발 날': '출발일', '시험 날': '시험일', '첫 시험 날': '첫 시험일', '발표 날': '발표일', '면접 날': '면접일',
      '이사 날': '이사일', '출국 날': '출국일', '대회 날': '대회일', '제출 날': '제출일', '구매 예정 날': '구매 예정일',
      '계약 만기 날': '계약 만기일', '완주 목표 날': '완주 목표일', '목표 지원 마감 날': '목표 지원 마감일',
      '마지막 출근 날': '마지막 출근일',
    };
    if (known[anc]) return known[anc];
    if (/\s*날$/.test(anc)) return anc.replace(/\s*날$/, ' 날짜');
    return anc + ' 날짜';
  }
  const corpus = title + ' ' + phaseTitles.join(' ');
  if (/출발|출장|여행|비행/.test(corpus)) return '출발일';
  if (/입학/.test(corpus)) return '입학식 날짜';
  if (/시험|고사|수능|자격증/.test(corpus)) return '시험일';
  if (/면접/.test(corpus)) return '면접일';
  if (/발표/.test(corpus)) return '발표일';
  if (/이사/.test(corpus)) return '이사일';
  if (/결혼/.test(corpus)) return '결혼식 날짜';
  return kind === 'repeat' ? '시작하는 날' : '맞출 날짜';
}

/** The name of a phase's own date (v6.2 stageDateFieldLabel). */
export function phaseDateFieldLabel(title: string, anchorName: string): string {
  const corpus = title + ' ' + anchorName;
  if (/시험|고사|수능|기말|중간|과목|자격증/.test(corpus)) return '시험일';
  if (/출발|출장|여행/.test(corpus)) return '출발일';
  if (/발표/.test(corpus)) return '발표일';
  if (/면접/.test(corpus)) return '면접일';
  return '이 단계의 날짜';
}

/** The weeks a repeat plan's name gives ("주 4회 홈트 6주" → 6), or null when it gives none. */
export function planWeeksSaid(title: string): number | null {
  const m = /(\d{1,2})\s*주(?!\s*(?:\d|회|차|전|뒤|후|일))/.exec(title);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 52 ? n : null;
}

/** Weeks a phase-less repeat plan spans: "주 4회 홈트 6주" → 6, otherwise 4 (what the preview shows of a series with no end). */
export function planWeeks(title: string): number {
  return planWeeksSaid(title) ?? 4;
}

function selectionFor(doc: FlowTextDoc, sel: PlanSelection) {
  const on = new Set(sel.on);
  const optional: string[] = [];
  for (const phase of doc.phases) if (phase.variant?.kind === 'optional' && on.has(optionKeyOfPhase(phase))) optional.push(phase.id);
  for (const task of doc.tasks) if (task.optional && on.has(optionKeyOfTask(task))) optional.push(task.id);
  const groups: Record<string, string> = {};
  const choiceGroups: ChoiceGroup[] = [];
  for (const g of doc.variantGroups) {
    const options = g.phases.map((p) => ({ optionKey: optionKeyOfPhase(p), title: p.title, id: p.id }));
    const picked = options.find((o) => o.optionKey === sel.picks[g.group]) ?? options[0];
    if (!picked) continue;
    groups[g.group] = picked.id;
    choiceGroups.push({ group: g.group, options: options.map(({ optionKey, title }) => ({ optionKey, title })), picked: picked.optionKey });
  }
  return { include: { optional, groups }, choiceGroups };
}

function scheduleEnd(schedule: ResolvedTaskSchedule): string | null {
  switch (schedule.kind) {
    case 'day': return schedule.date;
    case 'range': return schedule.end;
    case 'repeat': case 'weekly-count': return schedule.range.end;
    default: return null;
  }
}

function scheduleStart(schedule: ResolvedTaskSchedule): string | null {
  switch (schedule.kind) {
    case 'day': return schedule.date;
    case 'range': return schedule.start;
    case 'repeat': case 'weekly-count': return schedule.range.start;
    default: return null;
  }
}

function earliest(resolved: ResolvedFlowDoc): string | null {
  let min: string | null = null;
  for (const task of resolved.tasks) {
    const s = scheduleStart(task.schedule);
    if (s && (!min || s < min)) min = s;
  }
  for (const phase of resolved.phases) if (phase.range && (!min || phase.range.start < min)) min = phase.range.start;
  return min;
}

/** The date a plan opens with: 정해진 날 = 4 weeks out, moved later so nothing starts in the past; 반복 = next Monday. */
export function defaultAnchorDate(doc: FlowTextDoc, kind: PlanKind, today: string, sel: PlanSelection, repeatWeeks?: number): string | null {
  if (kind === 'repeat') return nextMonday(today);
  if (kind !== 'date') return null;
  const first = addDays(today, 28);
  const { include } = selectionFor(doc, sel);
  const start = earliest(resolveDates(doc, first, { include, defaultRepeatWeeks: repeatWeeks, repeatWeeksBack: true }));
  const floor = start && start < today ? addDays(first, daysBetween(start, today)) : first;
  // v7.5: a day everyone shares opens on that day (입학식 → 3월 2일), the nearest year that starts nothing in the past.
  const label = doc.anchor.kind === 'date' ? doc.anchor.label : '';
  const fixed = FIXED_ANCHOR_DAYS.find((f) => f.re.test(label));
  if (fixed) {
    for (let year = Number(today.slice(0, 4)); year <= Number(today.slice(0, 4)) + 2; year++) {
      const day = year + '-' + fixed.md;
      const s = earliest(resolveDates(doc, day, { include, defaultRepeatWeeks: repeatWeeks, repeatWeeksBack: true }));
      if (day >= today && (!s || s >= today)) return day;
    }
  }
  return floor;
}

const FIXED_ANCHOR_DAYS = [{ re: /입학식/, md: '03-02' }];

function repeatPattern(task: FlowTask): string {
  const t = task.timing;
  if (!t || t.kind !== 'repeat') return '';
  if (t.pattern === 'daily') return '매일';
  if (t.pattern === 'every-n-days') return t.intervalDays + '일마다';
  if (t.pattern === 'every-n-weeks') return t.intervalWeeks + '주마다';
  if (t.pattern === 'every-n-months') return t.intervalMonths % 12 === 0 ? t.intervalMonths / 12 + '년마다' : t.intervalMonths + '개월마다';
  return '매주 ' + t.weekdays.map((d) => '일월화수목금토'[d % 7]).join('·');
}

function weeklyEntries(schedule: Extract<ResolvedTaskSchedule, { kind: 'weekly-count' }>, weekdays: readonly number[] | null): number {
  if (!weekdays || !weekdays.length) return schedule.weeks.reduce((n, w) => n + w.count, 0);
  let n = 0;
  for (const w of schedule.weeks) {
    let hits = 0;
    for (let d = w.start; d <= w.end; d = addDays(d, 1)) if (weekdays.includes(isoWeekday(d))) hits++;
    n += Math.min(hits, schedule.count);
  }
  return n;
}

function whenOf(task: FlowTask, resolved: ResolvedTask | undefined, kind: PlanKind): { when: PlanWhen; entries: number } {
  if (kind === 'none') return { when: { kind: 'order' }, entries: 1 };
  const schedule = resolved?.schedule ?? { kind: 'none', reason: 'no-timing' as const };
  switch (schedule.kind) {
    case 'day': {
      const t = task.timing;
      const relative = t && task.timingSource !== 'repeat-field' &&
        (t.kind === 'anchor-day' || t.kind === 'relative-offset' || t.kind === 'day-number') ? t.raw : null;
      return { when: { kind: 'day', date: schedule.date, relative }, entries: 1 };
    }
    case 'range':
      return { when: { kind: 'range', start: schedule.start, end: schedule.end, inherited: schedule.inherited }, entries: 1 };
    case 'repeat':
      return {
        when: { kind: 'repeat', dates: schedule.dates, start: schedule.range.start, end: schedule.range.end, pattern: repeatPattern(task) },
        entries: schedule.dates.length,
      };
    case 'weekly-count':
      return {
        when: { kind: 'weekly', count: schedule.count, start: schedule.range.start, end: schedule.range.end, weeks: schedule.weeks.length,
          weekdays: task.weekdays ?? null, chunks: schedule.weeks.map((w) => ({ start: w.start, end: w.end, count: w.count })) },
        entries: weeklyEntries(schedule, task.weekdays ?? null),
      };
    default: {
      const hint = schedule.reason === 'missing-phase-range' ? '단계에 기간을 정하면 날짜가 잡혀요' :
        schedule.reason === 'phase-not-single-week' ? '1주짜리 단계 안에서만 요일 날짜가 잡혀요' :
        schedule.reason === 'out-of-range' ? '없는 날짜예요' : null;
      return { when: { kind: 'none', hint }, entries: 0 };
    }
  }
}

function detailsOf(task: FlowTask): PlanDetail[] {
  return task.notes.map((note) => {
    if (note.kind === 'field' && note.field) {
      return { lineIndex: note.lineIndex, kind: 'field' as const, key: note.field.key, label: FIELD_LABELS[note.field.key], value: note.field.value };
    }
    if (note.kind === 'caution') return { lineIndex: note.lineIndex, kind: 'caution' as const, key: null, label: '주의', value: note.content };
    if (note.kind === 'bullet') return { lineIndex: note.lineIndex, kind: 'check' as const, key: null, label: '확인', value: note.content };
    return { lineIndex: note.lineIndex, kind: 'memo' as const, key: null, label: '메모', value: note.content };
  });
}

type Resolution = { resolved: ResolvedFlowDoc; byId: Map<string, ResolvedTask>; ranges: Map<string, { start: string; end: string } | null> };

function indexResolution(resolved: ResolvedFlowDoc): Resolution {
  const byId = new Map(resolved.tasks.map((t) => [t.task.id, t]));
  const ranges = new Map(resolved.phases.map((p) => [p.phase.id, p.range]));
  return { resolved, byId, ranges };
}

/** Builds the finished view of a plan text with the user's date and choices. */
export function buildPlanView(text: string, settings: PlanSettings): PlanView {
  const doc = parsePlan(text);
  const kind = planKindOf(doc);
  const anchorName = doc.anchor.kind === 'date' ? doc.anchor.label : '';
  const { include, choiceGroups } = selectionFor(doc, settings);
  const repeatWeeks = kind === 'repeat' ? planWeeks(doc.title) : undefined;

  let anchorDate: string | null = null;
  let primary: Resolution;
  let nextYear: Resolution | null = null;
  if (kind === 'date' || kind === 'repeat') {
    anchorDate = settings.anchorDate && isIsoDate(settings.anchorDate)
      ? settings.anchorDate : defaultAnchorDate(doc, kind, settings.today, settings, repeatWeeks);
    primary = indexResolution(resolveDates(doc, anchorDate!, { include, defaultRepeatWeeks: repeatWeeks, repeatWeeksBack: kind === 'date' }));
  } else if (kind === 'calendar') {
    // 매년: each month is the coming one — this year's unless it has already passed.
    const year = Number(settings.today.slice(0, 4));
    primary = indexResolution(resolveDates(doc, { kind: 'calendar', year }, { include }));
    nextYear = indexResolution(resolveDates(doc, { kind: 'calendar', year: year + 1 }, { include }));
  } else {
    primary = indexResolution(resolveDates(doc, { kind: 'none' }, { include }));
  }

  const pickTask = (task: FlowTask): ResolvedTask | undefined => {
    const r = primary.byId.get(task.id);
    if (!nextYear || !r) return r;
    const end = scheduleEnd(r.schedule);
    return end && end < settings.today ? nextYear.byId.get(task.id) ?? r : r;
  };
  const pickRange = (phase: FlowPhase) => {
    const r = primary.ranges.get(phase.id) ?? null;
    if (!nextYear || !r) return r;
    return r.end < settings.today ? nextYear.ranges.get(phase.id) ?? r : r;
  };

  const on = new Set(settings.on);
  const pickedKeys = new Set(choiceGroups.map((g) => g.picked));
  let taskCount = 0, includedCount = 0, entryCount = 0, undatedCount = 0;

  /**
   * 기록 종류 v3 (Codex 24g P2): 요일 없는 주 N회 counts the week's times (이번 주 0/N회) unless a "목표:" line says
   * otherwise ("한 주에 90분"). Only the view holds it, so the chip, the exports and the put agree and the text stays as written.
   */
  const weekCount = (when: PlanWhen): Goal | null =>
    when.kind === 'weekly' && !(when.weekdays ?? []).slice(0, when.count).length ? { target: when.count, unit: '회' } : null;

  // flow-a1: a 반복 plan whose name gives no weeks lets a series with no "· N주" and no phase span run on with no end.
  const lengthless = kind === 'repeat' && planWeeksSaid(doc.title) === null;
  const viewTask = (task: FlowTask, phaseIncluded: boolean, phaseRange: { start: string; end: string } | null): ViewTask => {
    const optionKey = optionKeyOfTask(task);
    const included = phaseIncluded && (!task.optional || on.has(optionKey));
    const found = whenOf(task, pickTask(task), kind);
    const { entries } = found;
    const when: PlanWhen = lengthless && !task.repeatWeeks && !phaseRange && (found.when.kind === 'repeat' || found.when.kind === 'weekly')
      ? { ...found.when, open: true } : found.when;
    const { token, rest } = taskEditParts(task);
    // A repeat phrase read from the line belongs in its title until it has an actual schedule.
    const title = when.kind === 'none' && task.timing?.kind === 'repeat' && task.timingSource === 'line' ? task.text : task.title;
    const repeatNote = task.notes.find((n) => n.field?.key === 'repeat');
    taskCount++;
    if (included) {
      includedCount++;
      entryCount += entries;
      if (kind !== 'none' && entries === 0) undatedCount++;
    }
    return {
      id: task.id, lineIndex: task.lineIndex, title, name: rest, token,
      optional: !!task.optional, included, optionKey, when, entries: included ? entries : 0,
      details: detailsOf(task), repeatValue: repeatNote?.field?.value ?? null, weekdays: task.weekdays ?? null, goal: task.goal ?? weekCount(when),
    };
  };

  const phases: ViewPhase[] = doc.phases.map((phase) => {
    const optionKey = optionKeyOfPhase(phase);
    const variant = phase.variant;
    const included = !variant || (variant.kind === 'optional' ? on.has(optionKey) : pickedKeys.has(optionKey));
    const parts = phaseLineParts(phase);
    const range = kind === 'none' ? null : pickRange(phase);
    return {
      id: phase.id, lineIndex: phase.lineIndex, title: phase.title, name: parts.name, token: parts.token, tokenFirst: parts.tokenFirst,
      optional: variant?.kind === 'optional', choice: variant?.kind === 'choice' ? variant.group : null, included, optionKey,
      range, ownDate: phase.timing?.kind === 'absolute-date' && range ? range.start : null,
      tasks: phase.tasks.map((task) => viewTask(task, included, range)),
    };
  });
  const loose = doc.unphasedTasks.map((task) => viewTask(task, true, null));

  const hasPhaseDates = phases.some((p) => p.ownDate && p.included);
  const usesPlanDate = kind === 'date' && (
    loose.some((t) => t.included && t.when.kind !== 'none') ||
    phases.some((p) => p.included && !p.ownDate && (p.range !== null || p.tasks.some((t) => t.included && t.when.kind !== 'none'))));

  return {
    doc, kind, title: doc.title,
    anchorLabel: anchorFieldLabel(anchorName, doc.title, doc.phases.map((p) => p.title), kind),
    anchorDate,
    phaseDateLabel: phaseDateFieldLabel(doc.title, anchorName),
    phases, loose, choiceGroups, taskCount, includedCount,
    entryCount: kind === 'none' ? includedCount : entryCount,
    undatedCount, mixedPhaseDates: hasPhaseDates && usesPlanDate, onlyPhaseDates: hasPhaseDates && !usesPlanDate,
    today: settings.today,
  };
}
