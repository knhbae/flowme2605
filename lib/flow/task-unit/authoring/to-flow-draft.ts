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
 *   매년 → 'first' at the coming occurrence of the earliest task (FlowMe's 다시 가져오기 brings next year's).
 * - "N개월 뒤/전" on a task, or a "N개월 뒤" phase → {monthday, N} (the plan date's own day N months on, 12/1);
 * - one day → {day, offset}; a whole month → {month}; a Monday–Sunday week → {week}; any other span → its first day with
 *   the last day as the due date.
 * - 매주 요일 / 매일 / N일마다 → a repeat rule until the last day; 주 N회 with days → weekly on those days; 주 N회 without
 *   days → "매주 안에" (one week task a week, for as many weeks as plan-dates periodWeekStarts, 12/1) with "주 N회" in the note.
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
};

const startOfWeek = (date: string) => addDays(date, 1 - isoWeekday(date));
const monthDiff = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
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

function repeatRule(task: FlowTask | undefined): TuRepeatRule | null {
  const t = task?.timing;
  if (!t || t.kind !== 'repeat') return null;
  if (t.pattern === 'daily') return { freq: 'daily' };
  if (t.pattern === 'every-n-days') return t.intervalDays === 1 ? { freq: 'daily' } : { freq: 'daily', interval: t.intervalDays };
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

function stepFor(t: ViewTask, phase: ViewPhase | null, source: FlowTask | undefined, base: string | null, view: PlanView,
  index: number, lossy: string[]): FlowStep {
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
    if (w.kind === 'day') when = { unit: 'day', offset: daysBetween(base, w.date) };
    else if (w.kind === 'range') {
      if (isWholeMonth(w.start, w.end)) when = { unit: 'month', offset: monthDiff(base, w.start) };
      else if (w.start === startOfWeek(w.start) && daysBetween(w.start, w.end) === 6) {
        when = { unit: 'week', offset: daysBetween(startOfWeek(base), w.start) / 7 };
      } else {
        when = { unit: 'day', offset: daysBetween(base, w.start) };
        if (dueOffset === null && w.end !== w.start) dueOffset = daysBetween(base, w.end);
      }
    } else if (w.kind === 'repeat') {
      const rule = repeatRule(source);
      if (rule && w.dates.length) {
        when = { unit: 'day', offset: daysBetween(base, w.dates[0]) };
        repeat = { rule, untilOffset: daysBetween(base, w.end), count: null };
      }
    } else if (w.kind === 'weekly') {
      const days = (w.weekdays ?? []).slice(0, w.count);
      if (days.length) {
        let first = w.start;
        while (!days.includes(isoWeekday(first)) && first < w.end) first = addDays(first, 1);
        when = { unit: 'day', offset: daysBetween(base, first) };
        repeat = { rule: { freq: 'weekly', weekdays: [...days].sort((a, b) => a - b) }, untilOffset: daysBetween(base, w.end), count: null };
        if (days.length < w.count) lossy.push(`"${title}": 주 ${w.count}회 중 요일 ${days.length}개만 골라 그 요일만 넣어요`);
      } else {
        // 12/1 flow-dates: the weeks plan-dates periodWeekStarts gives, stored as a count (not a last day) so the series stays
        // that many weeks from whatever weekday the Flow is later taken from.
        const weeks = periodWeekStarts(w.start, w.end);
        when = { unit: 'week', offset: daysBetween(startOfWeek(base), weeks[0]) / 7 };
        repeat = { rule: { freq: 'weekly', period_only: true }, untilOffset: null, count: weeks.length };
        notes.unshift('주 ' + w.count + '회');
        // 기록 종류 v3: the count is the occurrence's goal (이번 주 0/N회, plan-view); the note stays for an app without it.
        lossy.push(`"${title}": 요일 없는 주 ${w.count}회 → 매주 안에 한 건 (한 주에 ${t.goal ? t.goal.target + t.goal.unit : w.count + '회'})`);
      }
    }
  }
  // 12/1 flow-dates (Codex r3·r4, 원칙): a start said in months is stored in months ('monthday', or 'month' for a calendar
  // month's 1st), and so is an end said in months (생후 2개월 접종 from 1/31: 3/31 ~ 4/29; 1개월 안에: 1/31 ~ 2/28). An end
  // said in weeks or days ("2개월 전부터 3주", "반복: 매일 · 2주") is that many days from the start: {start months, days}.
  // Nothing said in months, nothing changes. A start the month rule does not give (a weekly "주 N회") stays in days.
  const span = base ? monthSpan(phase, source, base, view) : null;
  const start = w.kind === 'day' ? w.date : w.kind === 'range' ? w.start
    : (w.kind === 'repeat' || w.kind === 'weekly') && repeat && !repeat.rule.period_only ? w.start : null;
  if (base && span && start && offsetDate(base, span.start) === start) {
    // A weekly or daily series starts on the span's first day: the repeat engine finds its first day from there.
    when = span.first ? { unit: 'month', offset: span.start.months } : { unit: 'monthday', offset: span.start.months };
    const endOf = (end: string): FlowMonthOffset => span.end && offsetDate(base, span.end) === end ? span.end
      : { ...span.start, days: span.start.days + daysBetween(start, end) };
    if (w.kind === 'range' && w.end !== w.start && !(when.unit === 'month' && isWholeMonth(w.start, w.end)) && !chipDue) dueOffset = endOf(w.end);
    if (repeat && typeof repeat.untilOffset === 'number') repeat = { ...repeat, untilOffset: endOf(addDays(base, repeat.untilOffset)) };
  }
  if (weekAny) {
    if (time) lossy.push(`"${title}": 주 안에 아무 때나라 시각 ${time}과 알림은 넣지 않아요`);
    time = null;
  } else if (when.unit !== 'day' && when.unit !== 'monthday' && !repeat) {
    if (time) lossy.push(`"${title}": 날짜가 하루가 아니라 시각 ${time}은 설명으로`);
    if (time && !notes.some((n) => n.startsWith('시각:'))) notes.push('시각: ' + timeValue);
    time = null;
  }
  if (view.kind === 'calendar' && w.kind !== 'none') lossy.push('매년 하는 일은 올해 한 번만 들어가요 (다음 해는 다시 가져오기)');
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
 */
function countsForward(steps: readonly FlowStep[]): boolean {
  const dated = steps.filter((s) => s.when.unit !== 'none');
  return dated.some((s) => s.when.offset > 0) && dated.every((s) => s.when.offset >= 0);
}

/** The draft and choice for createImport, from the plan exactly as the screen shows it (included items only). */
export function planToFlowDraft(view: PlanView): PlanImport {
  const base = baseOf(view);
  const byLine = new Map(view.doc.tasks.map((t) => [t.lineIndex, t]));
  const lossy: string[] = [];
  const steps: FlowStep[] = [];
  const push = (t: ViewTask, phase: ViewPhase | null) => {
    if (!t.included) return;
    steps.push(stepFor(t, phase, byLine.get(t.lineIndex), base, view, steps.length, lossy));
  };
  for (const t of view.loose) push(t, null);
  for (const phase of view.phases) if (phase.included) for (const t of phase.tasks) push(t, phase);
  const folderName = oneLine(view.title, 100) || '제목 없는 계획';
  const draft: FlowDraft = {
    title: folderName, summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' },
    anchor: view.kind === 'date' && !countsForward(steps) ? 'last' : 'first', steps,
  };
  return { draft, choice: { anchor: base, selected: steps.map((s) => s.id), past: {} }, folderName, lossy: [...new Set(lossy)] };
}

export type PastStep = { id: string; title: string; date: string; repeat: boolean };

/** A step's first day and the last day of its day, week or month (flow/projection stepDate + periodEnd). */
function stepSpan(step: FlowStep, anchor: string): { start: string; end: string } | null {
  const { unit, offset } = step.when;
  if (unit === 'none') return null;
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
