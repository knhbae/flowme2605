/**
 * 계획 만들기 v7.5 preview engine, the computing half (the drawing half is components/flow/task-unit/authoring/preview).
 * One place for what every "보는 모양" shows, so the authoring screen and the public Flow page (later) read the same
 * numbers: the plan's items with their dates, the counts on the chips and the bottom bar, the plan's length, the sample
 * days of the "FlowMe에서" carousel and what each day shows, and the deadline count of the morning notice.
 *
 * Ported from the v7.5 mockup (flow-authoring-v7.html: buildPlanExportModel, countPlanForPreview, computePlanDuration,
 * computePlanChips, pickFlowMeSampleDays, buildFlowMeDaySnapshot), reading the app's PlanView instead of the mockup's own
 * parser, so the preview shows exactly the dates "할 일 N개 넣기" puts in. Pure; no I/O, no clock (today is passed in).
 */
import { addDays, daysBetween, isoWeekday, isWholeMonth, periodWeekStarts, shortDate, shortDateWeekday, weekdayName } from '../plan-dates';
import type { PlanKind } from '../plan-doc';
import { goalLabel, goalText, type GoalPer } from '../goal';
import type { PlanView, PlanWhen, ViewTask } from '../plan-view';

export type ClockInfo = { allDay: boolean; startMin: number | null; endMin: number | null; label: string };

export type PreviewItem = {
  id: string;
  lineIndex: number;
  /** Index into view.phases, or null for a task outside any phase. */
  phaseIndex: number | null;
  /** The phase's name ('' outside a phase). */
  phaseTitle: string;
  title: string;
  /** Every calendar day this task lands on (a weekly "주 N회" uses its days, or the usual days for N when none are set). */
  dates: string[];
  /** A task that spans several days (이번 주 안에, 3월 중): shown as a band, not a dot per day. For a "매주 안에" task, its first week. */
  period: { start: string; end: string } | null;
  repeat: boolean;
  /**
   * "주 N회" with no days chosen: saved as one "매주 안에" task a week (to-flow-draft: a period-only weekly repeat from the
   * week the task starts to its last day), so the preview shows one week band a week, `dates` holding each week's Monday.
   */
  perWeek: boolean;
  /** iCalendar RRULE for a repeat or a 매년 task; null otherwise. */
  rrule: string | null;
  /** The date words shown above the title: 12/2(수) · 12/2~12/8 · 매주 월·수·금 · 6주 · 3월. '' when undated. */
  dateText: string;
  /** The same for a table file: ISO dates. */
  dateCsv: string;
  time: ClockInfo | null;
  place: string;
  prep: string;
  cost: string;
  duration: string;
  /** 기록 종류 v3: the chip beside the task ("하루 8잔", "한 번 30분", "한 주에 90분", "목표 300쪽") and the goal itself. */
  goal: string | null;
  goalText: string | null;
  due: string;
  alarms: string[];
  cautions: string[];
  checks: string[];
  notes: string[];
  /** Notes, 주의, 확인, 걸리는 시간, 마감 and 알림 in one line (the table's 메모 column). */
  memo: string;
  /** The day the task's own 마감 falls on (only when the task has a 마감 line). */
  dueDate: string | null;
  optional: boolean;
};

/** One calendar entry: a day, or a span from `date` to `end` (a period task, or one week of a "매주 안에" task). */
export type PreviewOccurrence = { date: string; end: string; item: PreviewItem; period: boolean };

export type PreviewPhaseGroup = { title: string; phaseIndex: number | null; items: PreviewItem[] };

export type PreviewModel = {
  kind: PlanKind;
  title: string;
  anchorLabel: string;
  anchorDate: string | null;
  today: string;
  items: PreviewItem[];
  byPhase: PreviewPhaseGroup[];
  /** Sorted by date, then start time (all-day first). */
  occurrences: PreviewOccurrence[];
  /** No task has a date (순서만): the calendar shapes lay the tasks one a day from today and say so. */
  tentative: boolean;
  hasTimed: boolean;
  /** "할 일 N개": tasks that go in. */
  taskCount: number;
  /** "달력에는 M번": the calendar entries the put makes (a day, a period task, a week of a 매주 안에 task each). */
  calendarCount: number;
  hasRepeat: boolean;
};

// --- small helpers ---------------------------------------------------------------------------------------------------

/** The usual days for "주 N회" when none are chosen (mockup defaultWeekdays), as ISO weekdays (월 = 1). */
const DEFAULT_WEEKDAYS: Record<number, number[]> = {
  1: [3], 2: [2, 5], 3: [1, 3, 5], 4: [1, 3, 5, 7], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [1, 2, 3, 4, 5, 6, 7],
};
const ICS_DAY = ['', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const WEEKDAY_CHARS = '월화수목금토일';

export function defaultWeekdays(count: number, words = ''): number[] {
  const paren = /\(([^)]+)\)/.exec(words);
  if (paren) {
    const days: number[] = [];
    for (const ch of paren[1]) { const i = WEEKDAY_CHARS.indexOf(ch); if (i >= 0 && !days.includes(i + 1)) days.push(i + 1); }
    if (days.length) return days.slice(0, count);
  }
  if (/주말/.test(words)) {
    if (count === 1) return [6];
    if (count === 2) return [6, 7];
    return [...new Set([6, 7, ...(DEFAULT_WEEKDAYS[count] ?? [1, 3, 5])])].slice(0, count);
  }
  return (DEFAULT_WEEKDAYS[count] ?? [1, 3, 5]).slice();
}

function parseClockMin(token: string): number | null {
  const s = token.trim();
  const m = /^(\d{1,2})\s*:\s*(\d{2})$/.exec(s);
  if (m) { const h = Number(m[1]), mi = Number(m[2]); return h <= 24 && mi < 60 ? h * 60 + mi : null; }
  const k = /^(오전|오후)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*반)?$/.exec(s);
  if (k) {
    let h = Number(k[2]);
    const mi = k[3] ? Number(k[3]) : /반$/.test(s) ? 30 : 0;
    if (k[1] === '오후' && h < 12) h += 12;
    if (k[1] === '오전' && h === 12) h = 0;
    return h <= 24 && mi < 60 ? h * 60 + mi : null;
  }
  return null;
}

export function clockText(min: number): string {
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}

/** "19:30~20:00", "오후 7시", "하루 종일", "~18:00" (mockup parseTimeRange). */
export function parseTimeRange(value: string): ClockInfo | null {
  const s = value.trim();
  if (!s) return null;
  if (/하루\s*종일|종일/.test(s)) return { allDay: true, startMin: null, endMin: null, label: '하루 종일' };
  const both = /^(.+?)\s*[~\-–]\s*(.+)$/.exec(s);
  if (both) {
    const a = parseClockMin(both[1]), b = parseClockMin(both[2]);
    if (a !== null && b !== null) return { allDay: false, startMin: a, endMin: b, label: clockText(a) + '~' + clockText(b) };
  }
  const endOnly = /^[~\-–]\s*(.+)$/.exec(s) ?? /^(.+?)\s*까지$/.exec(s);
  if (endOnly) {
    const e = parseClockMin(endOnly[1]);
    if (e !== null) return { allDay: false, startMin: null, endMin: e, label: '~' + clockText(e) };
  }
  const a = parseClockMin(s);
  if (a !== null) return { allDay: false, startMin: a, endMin: null, label: clockText(a) };
  return { allDay: false, startMin: null, endMin: null, label: s };
}

/** 12/2(수) · 12/2~12/8 · for 매년 plans 3월 2일 · 3월 (mockup rangeTxt). */
export function rangeText(start: string, end: string, kind: PlanKind): string {
  if (kind === 'calendar') {
    if (start === end) return Number(start.slice(5, 7)) + '월 ' + Number(start.slice(8, 10)) + '일';
    if (isWholeMonth(start, end)) return Number(start.slice(5, 7)) + '월';
    return shortDate(start) + '~' + shortDate(end);
  }
  return start === end ? shortDateWeekday(start) : shortDate(start) + '~' + shortDate(end);
}

const weekdayList = (days: readonly number[]) => [...days].sort((a, b) => a - b).map(weekdayName).join('·');

/**
 * When a task's goal counts from zero again (v3 brief: the period comes from the repeat): each day for 매일 · 요일 · N일마다
 * (everyDay for 매일, read "하루"; otherwise "한 번"), each week for 요일 없는 주 N회, else until the task is done.
 */
export function goalPerOf(t: Pick<ViewTask, 'when' | 'weekdays'>): { per: GoalPer; everyDay: boolean } {
  const w = t.when;
  if (w.kind === 'repeat') return { per: 'day', everyDay: w.pattern === '매일' };
  if (w.kind === 'weekly') return isWeekAny(t) ? { per: 'week', everyDay: false } : { per: 'day', everyDay: false };
  return { per: 'task', everyDay: false };
}

/** The goal chip of a task as shown (the authoring rows, the public page): "하루 8잔" …; null without a goal. */
export function taskGoalLabel(t: Pick<ViewTask, 'when' | 'weekdays' | 'goal'>): string | null {
  if (!t.goal) return null;
  const { per, everyDay } = goalPerOf(t);
  return goalLabel(t.goal, per, everyDay);
}

/** v7.8 "주 안에 아무 때나": a 주 N회 task without days. It has no day, so no time of day and no alarm anywhere. */
export function isWeekAny(t: Pick<ViewTask, 'when' | 'weekdays'>): boolean {
  return t.when.kind === 'weekly' && !(t.weekdays ?? []).slice(0, t.when.count).length;
}

/**
 * The details a task shows when opened (the authoring screen's rows, the public Flow page's 할 일 상세): as written, but
 * without 시각 and 알림 on a 주 안에 아무 때나 task — the same as the preview, the .ics and what is stored (Codex 24e P2).
 */
export function shownDetails(t: Pick<ViewTask, 'when' | 'weekdays' | 'details'>): ViewTask['details'] {
  return isWeekAny(t) ? t.details.filter((d) => d.key !== 'time' && d.key !== 'alarm') : t.details;
}

/** "매주 월·수·금 · 6주", "매일 · 3주", "매주 안에 3번 · 6주" (+ " · 19:30~20:00", never on a 매주 안에 task). */
export function repeatLine(when: PlanWhen, time: ClockInfo | null, picked: readonly number[] | null): string {
  const tm = time?.label ? ' · ' + time.label : '';
  // flow-a1: a series with no length written goes on with no end ("계속"); its dates here are the first 4 weeks only.
  if (when.kind === 'weekly') {
    const days = picked && picked.length ? picked.slice(0, when.count) : null;
    const span = when.open ? '계속' : when.weeks + '주';
    if (!days) return '매주 안에 ' + when.count + '번 · ' + span;
    const head = days.length === when.count ? '매주 ' + weekdayList(days) : '매주 ' + when.count + '회(' + weekdayList(days) + ')';
    return head + ' · ' + span + tm;
  }
  if (when.kind === 'repeat') {
    const weeks = Math.max(1, Math.round((daysBetween(when.start, when.end) + 1) / 7));
    const head = (when.pattern || '반복').replace(/\s*·\s*\d+\s*주.*$/, '');
    return head + ' · ' + (when.open ? '계속' : daysBetween(when.start, when.end) >= 6 ? weeks + '주' : when.dates.length + '회') + tm;
  }
  return '';
}

/** The day a "마감: …" line means: D-30 · 3일 전 · 전날 · 당일 · 12월 14일 · 14일; else the task's last day. */
export function dueDateOf(value: string, base: string | null, fallback: string | null): string | null {
  const s = value.trim();
  let m: RegExpExecArray | null;
  if (base && (m = /D\s*-\s*(\d{1,3})/i.exec(s))) return addDays(base, -Number(m[1]));
  if (base && /D[- ]?day|당일/i.test(s)) return base;
  if (base && /전날/.test(s)) return addDays(base, -1);
  if (base && (m = /(\d{1,3})\s*(일|주)\s*전/.exec(s))) return addDays(base, -Number(m[1]) * (m[2] === '주' ? 7 : 1));
  if ((m = /(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(s))) {
    const near = fallback ?? base;
    const mm = String(Number(m[2])).padStart(2, '0'), dd = String(Number(m[3])).padStart(2, '0');
    if (m[1]) return m[1] + '-' + mm + '-' + dd;
    if (!near) return null;
    let y = Number(near.slice(0, 4));
    let cand = y + '-' + mm + '-' + dd;
    // The nearest such day to the task (a 마감 in January for a December task is next year's).
    if (daysBetween(near, cand) < -183) { y++; cand = y + '-' + mm + '-' + dd; }
    else if (daysBetween(near, cand) > 183) { y--; cand = y + '-' + mm + '-' + dd; }
    return cand;
  }
  return fallback;
}

// --- the model -------------------------------------------------------------------------------------------------------

function itemOf(t: ViewTask, phaseIndex: number | null, phaseTitle: string, view: PlanView, base: string | null): PreviewItem {
  const kind = view.kind;
  const place: string[] = [], prep: string[] = [], cost: string[] = [], duration: string[] = [], due: string[] = [];
  const alarms: string[] = [], cautions: string[] = [], checks: string[] = [], notes: string[] = [];
  let time: ClockInfo | null = null;
  for (const d of t.details) {
    const v = d.value.trim();
    if (!v) continue;
    if (d.kind === 'caution') cautions.push(v);
    else if (d.kind === 'check') checks.push(v);
    else if (d.kind === 'memo') notes.push(v);
    else if (d.key === 'time') time = time ?? parseTimeRange(v);
    else if (d.key === 'place') place.push(v);
    else if (d.key === 'prep') prep.push(v);
    else if (d.key === 'cost') cost.push(v);
    else if (d.key === 'duration') duration.push(v);
    else if (d.key === 'goal') continue; // the goal has its own chip and line (goal / goalText)
    else if (d.key === 'due') due.push(v);
    else if (d.key === 'alarm') alarms.push(v);
    else if (d.key === 'check') checks.push(v);
    else if (d.key === 'note') notes.push(v);
  }

  const w = t.when;
  let dates: string[] = [];
  let period: PreviewItem['period'] = null;
  let rrule: string | null = null;
  let dateText = '';
  let dateCsv = '';
  let perWeek = false;
  // What the put stores as a whole week or month (to-flow-draft stepFor) keeps no time of day: the time goes to the notes.
  let dayless = false;
  const repeat = kind !== 'none' && (w.kind === 'weekly' || w.kind === 'repeat');
  if (kind !== 'none') {
    if (w.kind === 'weekly') {
      const chosen = (w.weekdays ?? []).slice(0, w.count);
      if (chosen.length) {
        // Saved as a weekly repeat on those days from the first such day to the last day (to-flow-draft stepFor).
        const days = [...chosen].sort((a, b) => a - b);
        for (let d = w.start; d <= w.end; d = addDays(d, 1)) if (days.includes(isoWeekday(d))) dates.push(d);
        dateText = repeatLine(w, null, chosen);
        const by = days.map((d) => ICS_DAY[d]).filter(Boolean);
        if (dates.length > 1 && by.length) rrule = 'FREQ=WEEKLY;BYDAY=' + by.join(',') + (w.open ? '' : ';COUNT=' + dates.length);
      } else {
        perWeek = true;
        dayless = true;
        dates = w.open ? w.chunks.map((chunk) => mondayOf(chunk.start)) : periodWeekStarts(w.start, w.end);
        if (dates.length) period = { start: dates[0], end: addDays(dates[0], 6) };
        dateText = repeatLine(w, null, null);
        if (dates.length > 1) rrule = 'FREQ=WEEKLY' + (w.open ? '' : ';COUNT=' + dates.length);
      }
      dateCsv = dates.length ? dateText + ' (' + dates[0] + '~' + (perWeek ? addDays(dates[dates.length - 1], 6) : dates[dates.length - 1]) + ')' : dateText;
    } else if (w.kind === 'repeat') {
      dates = w.dates.slice();
      dateText = repeatLine(w, null, null);
      dateCsv = dates.length ? dateText + ' (' + dates[0] + '~' + dates[dates.length - 1] + ')' : dateText;
      const wd = /^매주\s+(.+)$/.exec(w.pattern);
      // flow-a1 #3: 6개월마다 · 1년마다 are months apart (a month's days differ).
      const months = /^(\d+)(개월|년)마다$/.exec(w.pattern);
      if (wd && dates.length > 1) {
        const by = [...wd[1]].map((ch) => WEEKDAY_CHARS.indexOf(ch) + 1).filter((d) => d > 0).sort((a, b) => a - b).map((d) => ICS_DAY[d]);
        if (by.length) rrule = 'FREQ=WEEKLY;BYDAY=' + by.join(',') + (w.open ? '' : ';COUNT=' + dates.length);
      } else if (months && dates.length > 1) {
        rrule = 'FREQ=MONTHLY;INTERVAL=' + Number(months[1]) * (months[2] === '년' ? 12 : 1) + (w.open ? '' : ';COUNT=' + dates.length);
      } else if (dates.length > 1) {
        const step = Math.max(1, daysBetween(dates[0], dates[1]));
        rrule = 'FREQ=DAILY' + (step > 1 ? ';INTERVAL=' + step : '') + (w.open ? '' : ';COUNT=' + dates.length);
      }
    } else if (w.kind === 'day') {
      dates = [w.date];
      dateText = kind === 'calendar' ? rangeText(w.date, w.date, kind) : shortDateWeekday(w.date);
      dateCsv = kind === 'calendar' ? dateText : w.date;
      if (kind === 'calendar') rrule = 'FREQ=YEARLY';
    } else if (w.kind === 'range') {
      dates = [w.start];
      if (w.start !== w.end) period = { start: w.start, end: w.end };
      dayless = isWholeMonth(w.start, w.end) || (isoWeekday(w.start) === 1 && daysBetween(w.start, w.end) === 6);
      dateText = rangeText(w.start, w.end, kind);
      dateCsv = kind === 'calendar' ? dateText : w.start === w.end ? w.start : w.start + '~' + w.end;
      if (kind === 'calendar') rrule = 'FREQ=YEARLY';
    }
  }

  // v7.8: "주 안에 아무 때나" has no day, so no time of day and no alarm anywhere (preview, table, memo, Notion, .ics).
  if (perWeek) {
    time = null;
    alarms.length = 0;
  }
  if (dayless && time) {
    notes.unshift('시각: ' + time.label);
    time = null;
  }
  const memoParts = [...(t.goal ? ['목표: ' + goalText(t.goal)] : []), ...notes, ...cautions.map((v) => '주의: ' + v)];
  if (checks.length) memoParts.push('확인: ' + checks.join(', '));
  if (duration.length) memoParts.push('걸리는 시간: ' + duration.join(', '));
  if (due.length) memoParts.push('마감: ' + due.join(', '));
  if (alarms.length) memoParts.push('알림: ' + alarms.join(', '));

  const last = period ? period.end : dates.length ? dates[dates.length - 1] : null;
  const dueDate = due.length && kind !== 'none' ? dueDateOf(due[0], base, last) : null;

  return {
    id: t.id, lineIndex: t.lineIndex, phaseIndex, phaseTitle, title: t.title || t.name, dates, period, repeat, perWeek, rrule,
    dateText, dateCsv, time, place: place.join(', '), prep: prep.join(', '), cost: cost.join(', '), duration: duration.join(', '),
    due: due.join(', '), alarms, cautions, checks, notes, memo: memoParts.join(' / '), dueDate, optional: t.optional,
    goal: kind === 'none' ? (t.goal ? goalText(t.goal) : null) : taskGoalLabel(t), goalText: t.goal ? goalText(t.goal) : null,
  };
}

/** Builds the preview of a plan as shown (its date and choices); only tasks that go in are items. */
export function buildPreviewModel(view: PlanView, today: string): PreviewModel {
  const items: PreviewItem[] = [];
  const byPhase: PreviewPhaseGroup[] = [];
  const occurrences: PreviewOccurrence[] = [];
  const push = (group: PreviewPhaseGroup, item: PreviewItem) => {
    items.push(item);
    group.items.push(item);
    if (item.perWeek) for (const date of item.dates) occurrences.push({ date, end: addDays(date, 6), item, period: true });
    else if (item.period) occurrences.push({ date: item.period.start, end: item.period.end, item, period: true });
    else for (const date of item.dates) occurrences.push({ date, end: date, item, period: false });
  };
  if (view.loose.length) {
    const group: PreviewPhaseGroup = { title: '', phaseIndex: null, items: [] };
    for (const t of view.loose) if (t.included) push(group, itemOf(t, null, '', view, view.anchorDate));
    if (group.items.length) byPhase.push(group);
  }
  view.phases.forEach((ph, index) => {
    if (!ph.included) return;
    const group: PreviewPhaseGroup = { title: ph.title || '이름 없는 단계', phaseIndex: index, items: [] };
    const base = ph.ownDate ?? (ph.range && ph.range.start === ph.range.end ? ph.range.start : view.anchorDate);
    for (const t of ph.tasks) if (t.included) push(group, itemOf(t, index, group.title, view, base));
    if (group.items.length) byPhase.push(group);
  });

  let tentative = false;
  if (!occurrences.length && items.length) {
    tentative = true;
    items.forEach((item, i) => { const date = addDays(today, i); occurrences.push({ date, end: date, item, period: false }); });
  }
  const startMin = (o: PreviewOccurrence) => (o.item.time && !o.item.time.allDay && o.item.time.startMin !== null ? o.item.time.startMin : -1);
  occurrences.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : startMin(a) - startMin(b)));

  return {
    kind: view.kind, title: view.title, anchorLabel: view.anchorLabel, anchorDate: view.anchorDate, today,
    items, byPhase, occurrences, tentative,
    hasTimed: items.some((it) => !!(it.time && !it.time.allDay && it.time.startMin !== null)),
    taskCount: view.includedCount,
    // What the put stores: one entry per day, per period task, and per week of a 매주 안에 task.
    calendarCount: items.reduce((n, it) => n + (it.perWeek ? it.dates.length : it.period ? 1 : it.dates.length), 0),
    hasRepeat: items.some((it) => it.repeat),
  };
}

/** A span already under way (a 매주 안에 week that began on Monday) counts from today, the first day it can be done. */
export function firstDayOf(o: PreviewOccurrence, today: string): string {
  return o.period && o.date < today && o.end >= today ? today : o.date;
}

// --- numbers on the chips --------------------------------------------------------------------------------------------

/**
 * The plan's length from its real schedule, both ends counted: 12 days or more in weeks (21 days → 3주), 55 days or more
 * in months. Phase ranges stand in only when no task has a date (mockup computePlanDuration, v7.4).
 */
export function planDuration(view: PlanView, model: PreviewModel): string {
  if (view.kind === 'calendar') return '1년';
  // flow-a1: a 반복 plan with a series whose length is written nowhere runs on with no end.
  if (view.kind === 'repeat' && [...view.loose, ...view.phases.filter((p) => p.included).flatMap((p) => p.tasks)]
    .some((t) => t.included && (t.when.kind === 'repeat' || t.when.kind === 'weekly') && t.when.open)) return '계속';
  const named = view.phases.filter((p) => p.included).length;
  if (view.kind === 'none') return named > 0 ? '단계 ' + named + '개' : '자유 기간';
  let min: string | null = null, max: string | null = null;
  const mark = (d: string | null | undefined) => {
    if (!d) return;
    if (!min || d < min) min = d;
    if (!max || d > max) max = d;
  };
  if (!model.tentative) for (const o of model.occurrences) { mark(firstDayOf(o, model.today)); mark(o.end); }
  if (!min) for (const ph of view.phases) if (ph.included && ph.range) { mark(ph.range.start); mark(ph.range.end); }
  if (min && max) {
    const span = daysBetween(min, max) + 1;
    if (span >= 55) return Math.round(span / 30) + '개월';
    if (span >= 12) return Math.max(1, Math.round(span / 7)) + '주';
    return span + '일';
  }
  const t = /(\d+)\s*(개월|달|주|일)/.exec(view.title);
  return t ? t[1] + (t[2] === '달' ? '개월' : t[2]) : '날짜 계획';
}

/** "입학식 기준", "발표 기준", "날짜 기준" (mockup formatAnchorBasisChip). */
export function anchorBasisChip(view: PlanView): string {
  const anc = view.doc.anchor.kind === 'date' ? view.doc.anchor.label.trim() : '';
  if (anc) {
    const fixed: Record<string, string> = { '월급 날': '월급날 기준', '목표 지원 마감 날': '지원 마감 기준', '갱신 마감일': '갱신 마감 기준', '명절 당일': '명절 기준' };
    if (fixed[anc]) return fixed[anc];
    let s = anc;
    if (/\s+날$/.test(s)) {
      const stem = s.replace(/\s+날$/, '').trim();
      if (stem && !/(?:는|할|될|인|한|온|간|은|을|를)$/.test(stem)) s = stem;
    }
    return s + ' 기준';
  }
  const lbl = view.anchorLabel;
  if (lbl && lbl !== '맞출 날짜' && lbl !== '시작하는 날') {
    const s = lbl.replace(/\s*날짜$/, '').replace(/일$/, '').trim();
    if (s) return s + ' 기준';
  }
  return '날짜 기준';
}

function repeatCadence(view: PlanView): string {
  for (const t of [...view.loose, ...view.phases.filter((p) => p.included).flatMap((p) => p.tasks)]) {
    if (!t.included) continue;
    const w = t.when;
    if (w.kind === 'weekly') return '매주 ' + w.count + '번';
    if (w.kind === 'repeat') {
      const wd = /^매주\s+(.+)$/.exec(w.pattern);
      if (wd) return '매주 ' + wd[1].split('·').length + '번';
      if (/매일/.test(w.pattern)) return '매일';
      return w.pattern || '매주 반복';
    }
  }
  return '';
}

export type PlanChip = { text: string; accent: boolean };

/** The three chips under the title (mockup computePlanChips, v7.2 everyday words). */
export function planChips(view: PlanView, model: PreviewModel): PlanChip[] {
  const dur = planDuration(view, model);
  const tasks = { text: '할 일 ' + model.taskCount + '개', accent: false };
  if (view.kind === 'repeat') {
    const cadence = repeatCadence(view);
    const hasDur = dur !== '날짜 계획' && dur !== '자유 기간';
    const rep = cadence && hasDur ? cadence + ' · ' + dur : cadence || (hasDur ? '반복 · ' + dur : '매주 반복');
    const chips = [tasks, { text: rep, accent: true }];
    if (!rep.includes(dur) && dur !== '날짜 계획') chips.unshift({ text: dur, accent: false });
    return chips;
  }
  if (view.kind === 'calendar') {
    let first = 13;
    for (const it of model.items) for (const d of it.period ? [it.period.start] : it.dates) first = Math.min(first, Number(d.slice(5, 7)));
    return [{ text: dur, accent: false }, tasks, { text: first <= 12 ? '매년 ' + first + '월' : '매년', accent: true }];
  }
  return [{ text: dur, accent: false }, tasks, { text: view.kind === 'none' ? '순서대로' : anchorBasisChip(view), accent: true }];
}

/** The line under an example card on the start screen: "3개월 · 할 일 9개". */
export function cardLine(view: PlanView, model: PreviewModel): string {
  return planDuration(view, model) + ' · 할 일 ' + model.taskCount + '개';
}

/** The bottom bar's second line, only when repeats make the calendar count differ from the task count (9 · 29). */
export function calendarCountLine(model: PreviewModel): string | null {
  if (!model.hasRepeat || model.kind === 'none' || model.calendarCount <= 0 || model.calendarCount === model.taskCount) return null;
  return '반복 포함, 달력에는 ' + model.calendarCount + '번 들어가요';
}

// --- "FlowMe에서": sample days and what each shows --------------------------------------------------------------------

export type SampleDay = { key: 'first' | 'mid' | 'prev' | 'last'; label: string; short: string; date: string };

type DayItems = { regular: { item: PreviewItem; period: boolean }[]; repeats: { item: PreviewItem }[] };

export function dayItems(model: PreviewModel, date: string): DayItems {
  const regular: DayItems['regular'] = [], repeats: DayItems['repeats'] = [];
  const seenReg = new Set<string>(), seenRep = new Set<string>();
  for (const occ of model.occurrences) {
    const it = occ.item;
    if (occ.period) {
      if (date >= occ.date && date <= occ.end && !seenReg.has(it.id)) { seenReg.add(it.id); regular.push({ item: it, period: true }); }
    } else if (occ.date === date) {
      if (it.repeat) { if (!seenRep.has(it.id)) { seenRep.add(it.id); repeats.push({ item: it }); } }
      else if (!seenReg.has(it.id)) { seenReg.add(it.id); regular.push({ item: it, period: false }); }
    }
  }
  return { regular, repeats };
}

/**
 * Up to three days to look at: the first task day, a middle day (a repeat day preferred), and the day before the last
 * ("마지막 전날"; "마지막 일정 전 회차" when the one before is further back; "마지막 날" when it is the last). Same days
 * show once (mockup pickFlowMeSampleDays, v7.4).
 */
export function sampleDays(model: PreviewModel): SampleDay[] {
  const unique = [...new Set(model.occurrences.map((o) => firstDayOf(o, model.today)))].sort();
  if (!unique.length) {
    const t = model.today;
    return [
      { key: 'first', label: '첫 할 일 날', short: '첫 날', date: t },
      { key: 'mid', label: '중간 날', short: '중간', date: addDays(t, 3) },
      { key: 'prev', label: '마지막 전날', short: '마지막 전날', date: addDays(t, 6) },
    ];
  }
  const first = unique[0];
  let last = unique[unique.length - 1];
  for (const o of model.occurrences) if (o.end > last) last = o.end;
  if (unique.length === 1 && last === first) return [{ key: 'first', label: '할 일 날', short: '할 일 날', date: first }];
  if (unique.length === 2 && last === unique[1]) {
    return [{ key: 'first', label: '첫 할 일 날', short: '첫 날', date: first }, { key: 'last', label: '마지막 날', short: '마지막 날', date: last }];
  }
  const midTarget = (daysBetween(first, last)) / 2;
  let mid = unique[Math.floor((unique.length - 1) / 2)];
  let best = Infinity;
  for (const d of unique) {
    if (unique.length >= 3 && (d === first || d === last)) continue;
    const dist = Math.abs(daysBetween(first, d) - midTarget);
    const score = dist * (dayItems(model, d).repeats.length ? 0.65 : 1);
    if (score < best) { best = score; mid = d; }
  }
  if (mid === first && last > first) mid = addDays(first, Math.max(1, Math.round(daysBetween(first, last) / 2)));

  const before = addDays(last, -1);
  let prev = before;
  const onBefore = dayItems(model, before);
  if (!(onBefore.regular.length + onBefore.repeats.length) && unique.length >= 2) {
    const cand = [...unique].reverse().find((d) => d < last);
    if (cand && (cand > first || before <= first)) prev = cand;
  }
  if (prev <= first && unique.length >= 2) prev = last;
  const gap = daysBetween(prev, last);
  const prevLabel = gap <= 0 ? '마지막 날' : gap > 1 ? '마지막 일정 전 회차' : '마지막 전날';
  const out: SampleDay[] = [
    { key: 'first', label: '첫 할 일 날', short: '첫 날', date: first },
    { key: 'mid', label: '중간 날', short: '중간', date: mid },
    { key: 'prev', label: prevLabel, short: prevLabel, date: prev },
  ];
  const seen = new Set<string>();
  return out.filter((d) => (seen.has(d.date) ? false : (seen.add(d.date), true)));
}

/** Other things already in someone's day, drawn dimmed so the plan reads as mixed into a real day. */
const EXISTING_POOL = [
  { folder: '집', task: '우유·달걀 장보기', repeat: '영양제 챙겨 먹기' },
  { folder: '회사', task: '주간 회의 자료 확인', repeat: '영양제 챙겨 먹기' },
  { folder: '집', task: '분리수거 내놓기', repeat: '영양제 챙겨 먹기' },
] as const;

export type DaySnapshot = {
  date: string;
  regular: DayItems['regular'];
  repeats: DayItems['repeats'];
  dimmed: { folder: string; title: string };
  dimmedRepeat: { title: string; label: string } | null;
  tomorrow: string;
  tomorrowCount: number;
  /** This plan's tasks that day ("이 계획 N개"). */
  planCount: number;
  /** With the dimmed ones (the morning notice's "오늘 할 일 N개"). */
  totalCount: number;
  /** Tasks whose own 마감 is that day; 0 when the plan has no 마감 lines. */
  deadlineCount: number;
};

export function daySnapshot(model: PreviewModel, date: string, index: number): DaySnapshot {
  const { regular, repeats } = dayItems(model, date);
  const pool = EXISTING_POOL[index % EXISTING_POOL.length];
  const dimmedRepeat = repeats.length ? null : { title: pool.repeat, label: '매일 반복 · 오늘 회차' };
  const tomorrow = addDays(date, 1);
  const t = dayItems(model, tomorrow);
  const planCount = regular.length + repeats.length;
  let deadlineCount = 0;
  for (const it of model.items) if (it.dueDate === date) deadlineCount++;
  return {
    date, regular, repeats, dimmed: { folder: pool.folder, title: pool.task }, dimmedRepeat, tomorrow,
    tomorrowCount: t.regular.length + t.repeats.length || 1,
    planCount, totalCount: planCount + 1 + (dimmedRepeat ? 1 : 0), deadlineCount,
  };
}

/** The folder card's "중간쯤 진행한 모습": about a third done, the next task, up to two phases with one or two rows. */
export function folderProgress(model: PreviewModel) {
  const total = model.items.length;
  const done = total === 2 || total === 3 ? 1 : total > 3 ? Math.min(total - 1, Math.max(1, Math.round(total * 0.35))) : 0;
  const doneIds = new Set(model.items.slice(0, done).map((it) => it.id));
  const next = model.items[done] ?? model.items[0] ?? null;
  const groups = model.byPhase.slice(0, 2).map((g, gi) => {
    const max = gi === 0 && model.byPhase.length > 1 ? 1 : 2;
    let rows = g.items.filter((it) => !(next && it.id === next.id && g.items.length > 1)).slice(0, max);
    if (!rows.length && g.items.length) rows = [g.items[0]];
    const pDone = g.items.filter((it) => doneIds.has(it.id)).length;
    return {
      title: g.title || '할 일 목록',
      stat: pDone === g.items.length && g.items.length > 0 ? '끝냄' : pDone + '/' + g.items.length,
      rows: rows.map((it) => ({ item: it, done: doneIds.has(it.id) })),
    };
  });
  return {
    total, done, left: Math.max(0, total - done), percent: total ? Math.round((done / total) * 100) : 0, next, groups,
    moreGroups: Math.max(0, model.byPhase.length - 2),
  };
}

/** The 8 a.m. notice: one title line and two body lines, no blame, a 마감 count only when the plan has 마감 lines. */
export function morningNotice(snap: DaySnapshot): { title: string; lines: [string, string] } {
  const title = '오늘 할 일 ' + snap.totalCount + '개' +
    (snap.deadlineCount > 0 ? ' · 마감 ' + snap.deadlineCount + '개' : snap.repeats.length > 0 ? ' · 반복 ' + snap.repeats.length + '개' : '');
  const all = [...snap.regular.map((r) => r.item), ...snap.repeats.map((r) => r.item)];
  const at = (it: PreviewItem) => (it.time?.startMin != null && !it.time.allDay ? clockText(it.time.startMin) + ' ' : '');
  if (all.length >= 2) {
    const rest = Math.max(1, snap.totalCount - 1);
    return { title, lines: ['· ' + at(all[0]) + all[0].title, (rest > 1 ? '외 ' + rest + '개 · ' : '· ') + all[1].title] };
  }
  if (all.length === 1) {
    const rest = Math.max(0, snap.totalCount - 1);
    return { title, lines: ['· ' + at(all[0]) + all[0].title, rest > 0 ? '그 밖의 할 일 ' + rest + '개 · 차분히 시작해 보세요' : '오늘은 이 한 가지만 가볍게 챙겨 보세요'] };
  }
  return { title, lines: ['· ' + snap.dimmed.title, '여유 있는 날이에요 · 내일 일정을 가볍게 살펴보세요'] };
}

/** "11/23~11/29 · 이번 주 안에" / "이 주 안에" / "기간 안에" / "3월 안에" (mockup formatPeriodAgendaMeta). */
export function periodAgendaText(item: PreviewItem, model: PreviewModel, span?: { start: string; end: string }): string {
  const p = span ?? item.period;
  if (!p) return item.dateText || '기간 안에';
  if (model.kind === 'calendar' && isWholeMonth(p.start, p.end)) return Number(p.start.slice(5, 7)) + '월 안에';
  const text = rangeText(p.start, p.end, model.kind);
  if (daysBetween(p.start, p.end) + 1 <= 7) {
    const monday = addDays(model.today, 1 - isoWeekday(model.today));
    const sunday = addDays(monday, 6);
    return text + ' · ' + (p.start <= sunday && p.end >= monday ? '이번 주 안에' : '이 주 안에');
  }
  return text + ' · 기간 안에';
}

/** Monday of the week a date is in. */
export function mondayOf(date: string): string {
  return addDays(date, 1 - isoWeekday(date));
}
