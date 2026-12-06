/**
 * "내 달력에 넣기" → the existing flow-import path. A plan (as shown, with its date and choices) becomes the FlowDraft and
 * TakeChoice that `createImport` (lib/flow/task-unit/server/flow-import.ts) already turns into one folder plus its tasks
 * and repeats. Pure; no I/O.
 *
 * MERGE POINT (개발-A, claude/dev-a-public-import-20261123): `import.create` takes only a published flowId/versionId. The
 * authoring screen needs a write that takes this draft without publishing it (e.g. `import.fromDraft` {draft, choice,
 * folderName, today}) and runs the same createImport. Until then the screen shows `previewImport()` and writes nothing.
 *
 * Mapping (each choice listed in `lossy` when it is not exact):
 * - 정해진 날 plan → anchor 'last' at the plan's date ('first' when every step is on or after it, 12/1: 아이 생일); 반복 plan →
 *   'first' at its start day; 순서만 → no date (anchor null);
 *   매년 달력 → 'first' at the earliest coming task. An explicit annual month and day repeats. A month or range
 *   stays a single window because a yearly rule fixes the day for everyone who takes the link.
 * - "N개월 뒤/전" on a task, or a "N개월 뒤" phase → {monthday, N} (the plan date's own day N months on, 12/1);
 * - one day → {day, offset}; a span → its first day with the last day as the due date (12/1 r5: a span that happens to be a
 *   Monday–Sunday week or a whole month from this date is still days, since from another date it is not; a whole month
 *   is a month only in a 매년 plan or a "N개월 전" phase).
 * - 매주 요일 / 매일 / N일마다 → a repeat rule from the span's first day (the rule finds its first day) until the last day;
 *   주 N회 with days → weekly on those days; 주 N회 without days → "매주 안에" over the same span (one week task for each
 *   week flow/projection periodWeekStarts gives for the span where it is taken, 12/1 r5) with "주 N회" in the note.
 *   flow-a1 (12/7): a series whose length is written nowhere (plan-view `open`) has no last day: untilOffset and count null.
 *   flow-a1 #3: N주마다 · 격주 → every N weeks on the first day's weekday; N개월마다 · N년마다 → every N (12N) months; these
 *   count from the day a round is done ("정해진 날부터" → from: 'plan'). A 순서만 plan's 반복 line or a memo that is only a
 *   repeat ("마지막 청소한 날부터 2주마다.") → a repeat with no date (from the day it is put or taken, no end); a 매년 plan's
 *   "7~8월 · 반복: 14일마다" → that rule in the coming 7~8월 only, "7~8월에만" in its words.
 * - 시각 → the start time (the end time goes to the note); 마감 → the due offset; "- " lines → sub-checks; 주의 → caution;
 *   the phase name and other details ("장소: …") → the note.
 */
import type { FlowDraft, FlowStep, TakeChoice } from '../flow/types';
import type { TuRepeatRule } from '../model/stage3';
import type { FlowTask, RelativeOffsetTiming } from './flow-text';
import type { FlowMonthOffset } from '../flow/types';
import { chipDate } from './plan-chips';
import { addDays, addMonthsClamped, daysBetween, isoWeekday, isWholeMonth, monthOffsetOf, offsetDate, periodWeekStarts } from './plan-dates';
import type { PlanView, ViewPhase, ViewTask } from './plan-view';

export type PlanImport = {
  draft: FlowDraft;
  choice: TakeChoice;
  folderName: string;
  /** Things that did not carry over exactly, in plain words (shown to QA and in the report, not to users). */
  lossy: string[];
  /** Steps that keep their own day even when it is over (계획 시작을 이번 주로; flow/plan-ops PlanPut.keep). */
  keep?: string[];
  /**
   * flow-a1 (12/7): by step id, words the plan adds that go out with the step by default when its folder is sent as a Flow
   * ("7~8월 중": what a yearly or seasonal rule cannot hold). They are also in the step's description; the plan source keeps
   * them (authoring/plan-source OriginStep.shared) since a folder's memo never goes by default.
   */
  shared?: Record<string, string>;
};

const startOfWeek = (date: string) => addDays(date, 1 - isoWeekday(date));
const oneLine = (s: string, max: number) => s.replace(/\s*[\r\n]+\s*/g, ' ').trim().slice(0, max);
const CLOCK_RE = /(?:^|\D)([01]?\d|2[0-3]):([0-5]\d)/;

function clockOf(value: string | undefined): string | null {
  const m = value ? CLOCK_RE.exec(value) : null;
  return m ? m[1].padStart(2, '0') + ':' + m[2] : null;
}

function earliestDate(view: PlanView): string | null {
  let min: string | null = null;
  const see = (d: string | null) => { if (d && (!min || d < min)) min = d; };
  for (const t of [...view.loose, ...view.phases.flatMap((p) => p.tasks)]) {
    if (!t.included) continue;
    const w = t.when;
    see(w.kind === 'day' ? w.date : w.kind === 'range' || w.kind === 'repeat' || w.kind === 'weekly' ? w.start : null);
  }
  return min;
}

/** The date steps count from: the plan's date, or for 매년 the earliest coming task; null for 순서만. */
function baseOf(view: PlanView): string | null {
  if (view.kind === 'none') return null;
  if (view.kind === 'calendar') return earliestDate(view);
  return view.anchorDate;
}

/**
 * The stored rule for a task's repeat. flow-a1 #3: 2주마다 → every 2 weeks on the first day's weekday (no first day, as in a
 * 순서만 plan: every 14 days); 6개월마다 · 1년마다 → every 6 · 12 months on the first day's day of the month (no first day: the
 * 1st until it is put, flow/plan-ops fits it to the day it starts). An interval counts from the day a round is done, as the
 * repeat engine does; "정해진 날부터" keeps the planned days (from: 'plan').
 */
function repeatRule(task: FlowTask | undefined, start: string | null): TuRepeatRule | null {
  const t = task?.timing;
  if (!t || t.kind !== 'repeat') return null;
  const from = t.from === 'plan' ? { from: 'plan' as const } : {};
  if (t.pattern === 'daily') return { freq: 'daily' };
  if (t.pattern === 'every-n-days') return t.intervalDays === 1 ? { freq: 'daily' } : { freq: 'daily', interval: t.intervalDays, ...from };
  if (t.pattern === 'every-n-weeks') {
    if (!start) return { freq: 'daily', interval: t.intervalWeeks * 7, ...from };
    return t.intervalWeeks === 1 ? { freq: 'weekly', weekdays: [isoWeekday(start)] }
      : { freq: 'weekly', interval: t.intervalWeeks, weekdays: [isoWeekday(start)], ...from };
  }
  if (t.pattern === 'every-n-months') {
    const monthDay = start ? Number(start.slice(8, 10)) : 1;
    return t.intervalMonths === 1 && start ? { freq: 'monthly', month_day: monthDay } : { freq: 'monthly', interval: t.intervalMonths, month_day: monthDay, ...from };
  }
  return { freq: 'weekly', weekdays: [...t.weekdays] };
}

/** Timings that give a task no day of its own: its day comes from its phase. */
const DAYLESS = new Set(['repeat', 'weekly-count', 'weekday-in-week']);

/**
 * 12/1 flow-dates (Codex r3·r4, 원칙: 개월로 말한 값만 개월로): where a step's start is said in months — its own "N개월 뒤/전" or
 * "N~M개월", or (for a task with no day of its own) its phase's "N개월 뒤", "N~M개월 뒤", "N개월 안에", "N개월 전부터 M주",
 * "N개월 전" — the start in months, and the end only when the end too is said in months:
 * - "N개월 뒤" / "N~M개월 뒤": from that day N months on to the day before M+1 months on → start {N}, end {M+1, -1}
 * - "N개월 안에": the plan's date to N months on → start {0}, end {N}
 * - "N개월 전" / "N~M개월 전" phase: whole calendar months → start {-M, first}, end {-N+1, -1, first}
 * - "N개월 전부터 M주", a task's own "N개월 전/뒤": start {∓N}; its length (M주) is in days, so no month end.
 * null when nothing about the start is in months, or the step counts from a phase's own date.
 */
function monthSpan(phase: ViewPhase | null, source: FlowTask | undefined, base: string, view: PlanView):
  { start: FlowMonthOffset; end: FlowMonthOffset | null; first: boolean } | null {
  if ((view.kind !== 'date' && view.kind !== 'repeat') || base !== view.anchorDate || phase?.ownDate) return null;
  const own = source?.timing ?? null;
  const timing = own && !DAYLESS.has(own.kind) ? own : phase ? view.doc.phases.find((p) => p.id === phase.id)?.timing ?? null : null;
  if (!timing || timing.kind !== 'relative-offset' || timing.unit !== 'month') return null;
  const t: RelativeOffsetTiming = timing;
  const lo = Math.min(t.from, t.to), hi = Math.max(t.from, t.to), phaseTiming = timing !== own;
  if (t.direction === 'within') return { start: { months: 0, days: 0 }, end: { months: hi, days: 0 }, first: false };
  if (t.spanWeeks) return { start: { months: (t.direction === 'before' ? -1 : 1) * t.from, days: 0 }, end: null, first: false };
  if (t.direction === 'after') return { start: { months: lo, days: 0 }, end: { months: hi + 1, days: -1 }, first: false };
  // A "N개월 전" phase, or a written "N~M개월 전" span, is whole calendar months; one "N개월 전" on a task is that same day.
  if (phaseTiming || t.from !== t.to) return { start: { months: -hi, days: 0, first: true }, end: { months: -lo + 1, days: -1, first: true }, first: true };
  return { start: { months: -t.from, days: 0 }, end: null, first: false };
}

/** "5월", "7~8월": the calendar months a span covers. */
function monthWords(start: string, end: string): string {
  const a = Number(start.slice(5, 7)), b = Number(end.slice(5, 7));
  return a === b ? a + '월' : a + '~' + b + '월';
}

/** `shared`: the step's words that go public with it by default (PlanImport.shared). */
function stepFor(t: ViewTask, phase: ViewPhase | null, source: FlowTask | undefined, base: string | null, view: PlanView,
  index: number, lossy: string[], shared: string[]): FlowStep {
  const title = oneLine(t.title || t.name || '(이름 없음)', 2000);
  const notes: string[] = [];
  if (phase?.title) notes.push('단계 · ' + phase.title);
  const timeValue = t.details.find((d) => d.key === 'time')?.value;
  let time = clockOf(timeValue);
  if (timeValue && (/~/.test(timeValue) || !time)) notes.push('시각: ' + timeValue);
  const dueValue = t.details.find((d) => d.key === 'due')?.value;
  const anchor = phase?.ownDate ?? base;
  let dueOffset: FlowStep['dueOffset'] = null, chipDue = false;
  if (dueValue && base) {
    const due = chipDate(dueValue, anchor);
    // 12/1 flow-dates (Codex r3): a due worded in months ("마감: 1개월 뒤") counts months from the plan's date.
    chipDue = !!due;
    if (due) dueOffset = /개월|달/.test(dueValue) && base === view.anchorDate && !phase?.ownDate ? monthOffsetOf(base, due) : daysBetween(base, due);
    else notes.push('마감: ' + dueValue);
    const dueClock = clockOf(dueValue);
    if (due && dueClock) notes.push('마감 시각: ' + dueClock);
  } else if (dueValue) notes.push('마감: ' + dueValue);
  for (const d of t.details) {
    if (d.kind === 'field' && d.key && !['time', 'due', 'repeat', 'check'].includes(d.key) && !(d.key === 'goal' && t.goal)) notes.push(d.label + ': ' + d.value);
    else if (d.kind === 'memo') notes.push(d.value);
  }
  const checkField = t.details.find((d) => d.key === 'check');
  const checks = [
    ...t.details.filter((d) => d.kind === 'check').map((d) => d.value),
    ...(checkField ? checkField.value.split(/\s*,\s*/) : []),
  ].map((c) => oneLine(c, 2000)).filter(Boolean);
  const caution = t.details.filter((d) => d.kind === 'caution').map((d) => d.value).join('\n').slice(0, 2000);

  let when: FlowStep['when'] = { unit: 'none', offset: 0 };
  let repeat: FlowStep['repeat'] = null;
  const w = t.when;
  // v7.8: "주 안에 아무 때나" (주 N회 without days) has no day, so it keeps no time of day and no alarm (as preview/model).
  const weekAny = !!base && w.kind === 'weekly' && !(w.weekdays ?? []).slice(0, w.count).length;
  if (weekAny) {
    for (let i = notes.length - 1; i >= 0; i--) if (/^(?:시각|알림): /.test(notes[i])) notes.splice(i, 1);
  }
  if (base) {
    const timing = view.kind === 'calendar'
      ? source?.timing ?? (phase && view.doc.phases.find((p) => p.id === phase.id)?.timing)
      : null;
    const annual = timing?.kind === 'calendar-month' && (timing.yearly || /^(?:매년|해마다|매해)$/.test(t.repeatValue?.trim() ?? '')) ? timing : null;
    if (annual?.day !== undefined
        && (w.kind === 'day' || w.kind === 'range')) {
      const date = w.kind === 'day' ? w.date : w.start;
      when = { unit: 'day', offset: daysBetween(base, date) };
      repeat = { rule: { freq: 'yearly', month: annual.startMonth, month_day: annual.day }, untilOffset: null, count: null };
    } else if (w.kind === 'day') when = { unit: 'day', offset: daysBetween(base, w.date) };
    else if (w.kind === 'range') {
      if (view.kind === 'calendar' && isWholeMonth(w.start, w.end)) {
        when = { unit: 'month', offset: monthOffsetOf(base, w.start, true).months };
      } else {
        when = { unit: 'day', offset: daysBetween(base, w.start) };
        if (dueOffset === null && w.end !== w.start) dueOffset = daysBetween(base, w.end);
      }
      if (annual) {
        const words = '매년 ' + monthWords(w.start, w.end) + ' 중';
        notes.push(words);
        shared.push(words);
        lossy.push('매년 하는 일은 월과 일을 함께 써야 반복돼요. 달만 쓴 일은 이번 한 번 들어가요.');
      }
    } else if (w.kind === 'repeat') {
      const rule = repeatRule(source, w.dates[0] ?? w.start);
      // 12/1 r6: kept even with none of its days in the span from this date — from another date it may have some; where it
      // has none it goes in as one task with no date (flow/projection emptySeries).
      if (rule) {
        when = { unit: 'day', offset: daysBetween(base, w.start) };
        // flow-a1: a series with no length written (plan-view `open`) has no end: both end values stay null.
        repeat = { rule, untilOffset: w.open ? null : daysBetween(base, w.end), count: null };
        if (view.kind === 'calendar') {
          // flow-a1 #3: "7~8월 · 반복: 14일마다" — the coming 7~8월 only; a rule that comes back every year in those months
          // only is not stored yet (calendarWindow), so the months go in its words.
          const words = monthWords(w.start, w.end) + '에만';
          notes.push(words);
          shared.push(words);
          lossy.push(`"${title}": ${w.pattern} ${words} — 다가오는 한 철만 (해마다 그 철에 다시는 아직 못 함)`);
        }
      }
    } else if (w.kind === 'weekly') {
      const days = (w.weekdays ?? []).slice(0, w.count);
      if (days.length) {
        when = { unit: 'day', offset: daysBetween(base, w.start) };
        repeat = { rule: { freq: 'weekly', weekdays: [...days].sort((a, b) => a - b) }, untilOffset: w.open ? null : daysBetween(base, w.end), count: null };
        if (days.length < w.count) lossy.push(`"${title}": 주 ${w.count}회 중 요일 ${days.length}개만 골라 그 요일만 넣어요`);
      } else {
        // 12/1 flow-dates r5: its span (first and last day, each in the unit it was said in), not a count of weeks: the weeks
        // come from the span where the Flow is taken (flow/projection weekSpan), since a month or a mid-week span holds
        // another number of weeks from another date.
        when = w.open
          ? { unit: 'week', offset: daysBetween(startOfWeek(base), startOfWeek(w.start)) / 7 }
          : { unit: 'day', offset: daysBetween(base, w.start) };
        repeat = { rule: { freq: 'weekly', period_only: true }, untilOffset: w.open ? null : daysBetween(base, w.end), count: null };
        notes.unshift('주 ' + w.count + '회');
        // 기록 종류 v3: the count is the occurrence's goal (이번 주 0/N회, plan-view); the note stays for an app without it.
        lossy.push(`"${title}": 요일 없는 주 ${w.count}회 → 매주 안에 한 건 (한 주에 ${t.goal ? t.goal.target + t.goal.unit : w.count + '회'})`);
      }
    }
  } else if (view.kind === 'none') {
    // flow-a1 #3: a 순서만 plan's "반복: 2주마다" or "메모: 마지막 청소한 날부터 2주마다." — a repeat with no date: it starts
    // the day it is put or taken, with no end.
    const rule = repeatRule(source, null);
    if (rule) repeat = { rule, untilOffset: null, count: null };
  }
  // 12/1 flow-dates (Codex r3·r4·r5, 원칙): each value is stored in the unit it was said in. A start said in months is in
  // months ('monthday', or 'month' for a calendar month's 1st); an end is in months only when the end itself was said in
  // months — the span's end from "N개월 뒤", "N~M개월", "N개월 안에", "N개월 전" (생후 2개월 접종 from 1/31: 3/31 ~ 4/29;
  // 1개월 안에: 1/31 ~ 2/28). An end said in weeks or days — "2개월 전부터 3주", a series' own "반복: 매일 · 4주" — is that many
  // days from the start, {start months, days}, even where it happens to fall on the month's end (r5: 12/1 + 2개월 → 2/1, 4주
  // → 2/28 is not "3개월 −1일"). The words decide which, never the dates. Nothing said in months, nothing changes.
  const span = base ? monthSpan(phase, source, base, view) : null;
  const start = w.kind === 'day' ? w.date : w.kind === 'range' || ((w.kind === 'repeat' || w.kind === 'weekly') && repeat) ? w.start : null;
  if (base && span && start && offsetDate(base, span.start) === start) {
    when = span.first ? { unit: 'month', offset: span.start.months } : { unit: 'monthday', offset: span.start.months };
    const days = (end: string): FlowMonthOffset => ({ ...span.start, days: span.start.days + daysBetween(start, end) });
    const endOf = (end: string, saidInMonths: boolean): FlowMonthOffset =>
      saidInMonths && span.end && offsetDate(base, span.end) === end ? span.end : days(end);
    if (w.kind === 'range' && !chipDue) {
      dueOffset = when.unit === 'month' && isWholeMonth(w.start, w.end) ? null : w.end !== w.start ? endOf(w.end, true) : null;
    }
    // "반복: … · N주" gives the series its own length (flow-text taskRepeatRange): weeks, from the span's first day.
    if (repeat && typeof repeat.untilOffset === 'number') repeat = { ...repeat, untilOffset: endOf(addDays(base, repeat.untilOffset), !source?.repeatWeeks) };
  }
  // A series keeps its last day as {months, days} even with no months in it: that marks it a span from the plan text, placed
  // on its first day on the rule and, for "매주 안에", in the weeks the span holds (flow/types FlowOffset).
  if (repeat && typeof repeat.untilOffset === 'number') repeat = { ...repeat, untilOffset: { months: 0, days: repeat.untilOffset } };
  if (weekAny) {
    if (time) lossy.push(`"${title}": 주 안에 아무 때나라 시각 ${time}과 알림은 넣지 않아요`);
    time = null;
  } else if (when.unit !== 'day' && when.unit !== 'monthday' && (!repeat || when.unit === 'none')) {
    if (time) lossy.push(`"${title}": 날짜가 하루가 아니라 시각 ${time}은 설명으로`);
    if (time && !notes.some((n) => n.startsWith('시각:'))) notes.push('시각: ' + timeValue);
    time = null;
  }
  if (phase?.title) lossy.push(`단계 "${phase.title}"는 그 할 일들의 설명 첫 줄로`);
  return {
    id: 'step-' + (index + 1), title, description: notes.join('\n').slice(0, 20000), completion: '', sourceUrl: '', caution, when, time,
    dueOffset, subchecks: checks.map((c, i) => ({ id: 'check-' + (index + 1) + '-' + (i + 1), title: c })), repeat,
    // 기록 종류 v3: the "목표:" line as the step's goal (an import gives it to the task or repeat; nothing recorded travels).
    ...(t.goal ? { goal: { target: t.goal.target, unit: t.goal.unit } } : {}),
  };
}

/**
 * 12/1 flow-dates: a 정해진 날 plan whose dated steps all fall on or after its date (아이 생일, 입학 날) counts forward from
 * it, like a 시작하는 날 plan: its anchor is 'first', so a step already over may move to any later day (flow/projection
 * bounds) instead of only up to a date that is itself over. One step before the date keeps it 'last' (대회 날, 이사 날).
 * 12/1 r5: a plan whose steps all start on its date but run past it (1~2주차, 1개월 안에) counts forward too.
 */
function countsForward(steps: readonly FlowStep[]): boolean {
  const dated = steps.filter((s) => s.when.unit !== 'none');
  const after = (o: FlowStep['dueOffset'] | undefined) => o != null && (typeof o === 'number' ? o > 0 : o.months > 0 || (o.months === 0 && o.days > 0));
  return dated.some((s) => s.when.offset > 0 || after(s.dueOffset) || after(s.repeat?.untilOffset)) && dated.every((s) => s.when.offset >= 0);
}

/** The draft and choice for createImport, from the plan exactly as the screen shows it (included items only). */
export function planToFlowDraft(view: PlanView): PlanImport {
  const base = baseOf(view);
  const byLine = new Map(view.doc.tasks.map((t) => [t.lineIndex, t]));
  const lossy: string[] = [];
  const steps: FlowStep[] = [];
  const shared: Record<string, string> = {};
  const push = (t: ViewTask, phase: ViewPhase | null) => {
    if (!t.included) return;
    const words: string[] = [];
    const step = stepFor(t, phase, byLine.get(t.lineIndex), base, view, steps.length, lossy, words);
    if (words.length) shared[step.id] = words.join('\n');
    steps.push(step);
  };
  for (const t of view.loose) push(t, null);
  for (const phase of view.phases) if (phase.included) for (const t of phase.tasks) push(t, phase);
  const folderName = oneLine(view.title, 100) || '제목 없는 계획';
  const draft: FlowDraft = {
    title: folderName, summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' },
    anchor: view.kind === 'date' && !countsForward(steps) ? 'last' : 'first', steps,
  };
  return { draft, choice: { anchor: base, selected: steps.map((s) => s.id), past: {} }, folderName, lossy: [...new Set(lossy)],
    ...(Object.keys(shared).length ? { shared } : {}) };
}

export type PastStep = { id: string; title: string; date: string; repeat: boolean };

/** A "매주 안에" series stored as its span (flow/projection weekSpan): the Mondays of its weeks from `anchor`. */
function spanWeeks(step: FlowStep, anchor: string): string[] | null {
  const r = step.repeat;
  if (!r?.rule.period_only || r.rule.freq !== 'weekly' || typeof r.untilOffset !== 'object' || r.untilOffset === null || step.when.unit === 'week' || step.when.unit === 'none') return null;
  const first = stepSpan({ ...step, repeat: null }, anchor)!.start;
  return periodWeekStarts(first, offsetDate(anchor, r.untilOffset));
}

/** A step's first day and the last day of its day, week or month (flow/projection stepStart + periodEnd). */
function stepSpan(step: FlowStep, anchor: string): { start: string; end: string } | null {
  const { unit, offset } = step.when;
  if (unit === 'none') return null;
  const weeks = spanWeeks(step, anchor);
  if (weeks?.length) return { start: weeks[0], end: addDays(weeks[0], 6) };
  // A span from the plan text starts on its first day on the rule (flow/projection stepStart).
  const rule = step.repeat && typeof step.repeat.untilOffset === 'object' && step.repeat.untilOffset ? step.repeat.rule : null;
  if (rule && !rule.period_only && unit !== 'week' && unit !== 'month') {
    const from = unit === 'day' ? addDays(anchor, offset) : addMonthsClamped(anchor, offset);
    const until = offsetDate(anchor, step.repeat!.untilOffset!);
    let d = from;
    for (let i = 0; i < 7 && d <= until && onRule(rule, from, d) === false; i++) d = addDays(d, 1);
    // None of its days in its span: a task with no date, never over (flow/projection emptySeries).
    if (d > until || onRule(rule, from, d) === false) return null;
    return { start: d, end: d };
  }
  if (unit === 'day') { const d = addDays(anchor, offset); return { start: d, end: d }; }
  if (unit === 'monthday') { const d = addMonthsClamped(anchor, offset); return { start: d, end: d }; }
  if (unit === 'week') { const start = addDays(startOfWeek(anchor), offset * 7); return { start, end: addDays(start, 6) }; }
  const total = Number(anchor.slice(0, 4)) * 12 + Number(anchor.slice(5, 7)) - 1 + offset;
  const monthOf = (n: number) => String(Math.floor(n / 12)).padStart(4, '0') + '-' + String((n % 12) + 1).padStart(2, '0') + '-01';
  return { start: monthOf(total), end: addDays(monthOf(total + 1), -1) };
}

/**
 * Steps whose day — or week or month — is already over on `today`, the same rule as flow/projection stepPlacement. The
 * put would move them to today unless told otherwise, so the screen asks first, as 가져오기 does ("지난 단계 고르기").
 * Kept here (not imported from flow/projection) so the authoring chunk shares no module with the first load.
 */
export function pastSteps(request: PlanImport, today: string): PastStep[] {
  const anchor = request.choice.anchor;
  if (!anchor) return [];
  const out: PastStep[] = [];
  for (const step of request.draft.steps) {
    if (!request.choice.selected.includes(step.id)) continue;
    const span = stepSpan(step, anchor);
    if (span && span.end < today) out.push({ id: step.id, title: step.title, date: span.start, repeat: !!step.repeat });
  }
  return out;
}

/** Whether a rule the plan text makes falls on `day` (a series starting `start`); null for a rule it never makes. */
function onRule(rule: TuRepeatRule, start: string, day: string): boolean | null {
  const wd = isoWeekday(day);
  if (rule.freq === 'daily') return rule.interval ? daysBetween(start, day) % rule.interval === 0 : true;
  if (rule.freq === 'weekdays' && !rule.interval) return wd <= 5;
  if (rule.freq === 'weekly' && !rule.interval) return rule.period_only ? wd === 1 : (rule.weekdays ?? []).includes(wd);
  return null;
}

export type MovedRepeat = { first: string; last: string; count: number; period: boolean };

/**
 * Where a past repeat goes when put on `day` by 오늘로 or 날짜 고르기: flow/plan-ops movedSeries, kept here for the sheet
 * (no first-load module). It starts that day (a "매주 안에" series in that week), keeps its rule and length, stays within a
 * plan's date when the plan counts back from it, and keeps at least its first day. The sheet shows the first and last
 * days and the count; authoring/preview/past-repeat.test.ts checks them against the stored series expanded by the repeat engine.
 */
export function movedRepeat(request: PlanImport, stepId: string, day: string): MovedRepeat | null {
  const anchor = request.choice.anchor;
  const step = request.draft.steps.find((s) => s.id === stepId);
  const span = step && anchor ? stepSpan(step, anchor) : null;
  if (!step?.repeat || !anchor || !span) return null;
  const { rule, untilOffset, count } = step.repeat;
  if (rule.period_only && rule.freq !== 'weekly') return null;
  const start = rule.period_only ? startOfWeek(day) : day;
  // A "매주 안에" span keeps its number of weeks (flow/projection stepSeries).
  const weeks = spanWeeks(step, anchor);
  if (weeks) { const n = Math.max(1, weeks.length); return { first: start, last: addDays(start, 7 * (n - 1)), count: n, period: true }; }
  const until = untilOffset === null ? null : offsetDate(anchor, untilOffset);
  let end = until === null ? null : addDays(start, Math.max(0, daysBetween(span.start, until)));
  const cap = request.draft.anchor === 'last' ? (until !== null && until > anchor ? until : anchor) : null;
  if (end !== null && cap !== null && end > cap) end = cap;
  let first: string | null = null;
  for (let d = start, i = 0; i < 400 && !first; d = addDays(d, 1), i++) {
    const on = onRule(rule, start, d);
    if (on === null) return null;
    if (on) first = d;
  }
  if (!first) return null;
  if (end !== null && end < first) end = first;
  let last = first, n = 0;
  for (let d = first; (end === null || d <= end) && (count === null || n < count) && n < 5000; d = addDays(d, 1)) {
    if (onRule(rule, start, d)) { n++; last = d; }
    if (end === null && count === null) break;
  }
  return { first, last, count: n, period: !!rule.period_only };
}

/** The latest day a past step may move to: the plan's date for a plan counted back from it (flow/projection bounds). */
export function pastStepLimit(request: PlanImport): string | null {
  return request.draft.anchor === 'last' ? request.choice.anchor : null;
}
