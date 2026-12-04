// 반복 기록 보기 (12/5, mockup style-mockup/repeat-history-v1.html, "개발 때 바꾸는 것" first): the pure rules behind the
// 기록 tab of 반복 자세히 — this month's three numbers, the dot calendar, the last three records, and the occ.put a past day's
// fix sends. Pure; the screen (components/flow/task-unit/repeat/RepeatHistory.tsx) only draws what this returns.
//
// One rule for "did it" (규칙 1·2): a day counts as done when anything was done that day (full or 덜 함). 덜 함 shows only as
// the half dot and in the average. 넘김 and rest days (not in the rule) neither count nor break 연속; today not done yet
// neither counts nor breaks it. So M (이번 달 N/M일) = this month's due days up to today, minus 넘김, with today only once
// something was recorded on it — the same days 연속 walks over.
import { addDays, endOfMonth, isTuDate, periodEnd, weekday } from './dates';
import { eulReul, euroRo } from './today-d4';
import { AMOUNT_MAX, goalPercent, isAmount, type TuGoal } from '../model/goal';
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOccurrence, TuRepeat } from '../model/types';
import { lastOccurrence, occurrenceCountThrough, repeatUnit } from '../repeat/engine';
import { projectRepeats } from '../repeat/projection';

/** full 했음(목표 채움) · half 덜 함 · skip 넘김 · miss 놓침 · rest 쉬는 날 · open 오늘·앞으로(아직) · none 반복 밖(시작 전·끝난 뒤). */
export type HistoryMark = 'full' | 'half' | 'skip' | 'miss' | 'rest' | 'open' | 'none';
export type HistoryDay = {
  day: string;
  mark: HistoryMark;
  /** The number that day for the average (goal only): full = what was recorded (the goal when none), half = what was done, miss = 0. */
  amount: number | null;
  /** The series that owns the day (a split repeat keeps its days on the series that holds their record). */
  owner: TuRepeat | null;
  occurrence?: TuOccurrence;
};
export type HistoryCell = HistoryDay & { today: boolean; editable: boolean };
export type HistoryStats = { did: number; due: number; average: number | null; streak: number; total: number };
export type HistoryCard = { label: string; value: string; sub?: string; key: 'month' | 'average' | 'streak' | 'total' };
export type RepeatHistoryView = {
  /** The repeat as it runs now (the header, the goal and the unit words come from it). */
  series: TuRepeat;
  goal: TuGoal | null;
  month: string;
  title: string;
  monthLabel: string;
  prev: { month: string; label: string } | null;
  next: { month: string; label: string } | null;
  /** Monday-first weeks; null pads the first and last week. */
  cells: (HistoryCell | null)[];
  weeks: number;
  stats: HistoryStats;
  cards: HistoryCard[];
  recent: HistoryDay[];
};

const DONE: ReadonlySet<HistoryMark> = new Set(['full', 'half']);
const RECORDED: ReadonlySet<HistoryMark> = new Set(['full', 'half', 'skip', 'miss']);
const WD = '월화수목금토일';
const num = (x: number) => String(Math.round(x * 10) / 10);
const monthOf = (day: string) => day.slice(0, 8) + '01';
const prevMonth = (month: string) => monthOf(addDays(month, -1));
const nextMonth = (month: string) => addDays(endOfMonth(month), 1);

/** "11/23 월". */
export function historyDayLabel(day: string): string {
  return Number(day.slice(5, 7)) + '/' + Number(day.slice(8)) + ' ' + WD[weekday(day) - 1];
}

/** Every series of one repeat across its splits (prev_repeat_id both ways), the deleted ones left out. */
export function repeatLine(repeats: readonly TuRepeat[], id: string): TuRepeat[] {
  const byId = new Map(repeats.map(r => [r.id, r]));
  const next = new Map<string, TuRepeat[]>();
  for (const r of repeats) if (r.prev_repeat_id) next.set(r.prev_repeat_id, [...(next.get(r.prev_repeat_id) ?? []), r]);
  const start = byId.get(id);
  if (!start) return [];
  const seen = new Set([id]), out = [start];
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    const prev = cur.prev_repeat_id ? byId.get(cur.prev_repeat_id) : undefined;
    for (const r of [...(prev ? [prev] : []), ...(next.get(cur.id) ?? [])]) {
      if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
    }
  }
  return out.filter(r => !r.deleted_at).sort((a, b) => a.start_date.localeCompare(b.start_date));
}

/** The last day a series can have a round: before its stop, its 끝 날짜, or its last counted round. Null: none by `horizon`. */
function seriesEnd(r: TuRepeat, horizon: string): string | null {
  let end: string | null = r.stopped_on ? addDays(r.stopped_on, -1) : null;
  if (r.ends.kind === 'until' && (!end || r.ends.date < end)) end = r.ends.date;
  if (r.ends.kind === 'count' && occurrenceCountThrough(r, horizon) >= r.ends.count) {
    const last = lastOccurrence(r, horizon);
    if (last && (!end || last < end)) end = last;
  }
  return end;
}

/** A day's mark from its round (the owner's goal decides 덜 함). */
export function markOf(goal: TuGoal | null | undefined, occ: TuOccurrence | undefined, unit: string, day: string, today: string): HistoryMark {
  if (occ?.status === 'done') {
    const part = !!goal && (occ.done_kind === 'partial' || (goal.unit !== '%' && occ.amount != null && occ.amount < goal.target));
    return part ? 'half' : 'full';
  }
  if (occ?.status === 'skipped') return 'skip';
  const some = !!goal && (goal.unit === '%' ? (occ?.percent ?? 0) > 0 : (occ?.amount ?? 0) > 0);
  if (some && day <= today) return 'half';
  const ended = (periodEnd(unit === 'week' || unit === 'month' ? unit : 'day', day) ?? day) < today;
  return ended ? 'miss' : 'open';
}

function amountOf(goal: TuGoal | null | undefined, occ: TuOccurrence | undefined, mark: HistoryMark): number | null {
  if (!goal) return null;
  const pct = goal.unit === '%';
  if (mark === 'full') return pct ? 100 : Math.max(occ?.amount ?? goal.target, 0);
  if (mark === 'half') return pct ? (occ?.done_kind === 'partial' && occ.amount != null ? occ.amount : occ?.percent ?? 0) : occ?.amount ?? 0;
  if (mark === 'miss') return 0;
  return null;
}

/** Marks of the days the repeat is due (or recorded) between from and to, one per day. */
export function historyDays(line: readonly TuRepeat[], occurrences: readonly TuOccurrence[], from: string, to: string, today: string): Map<string, HistoryDay> {
  const out = new Map<string, HistoryDay>();
  if (!line.length || !isTuDate(from) || !isTuDate(to) || from > to) return out;
  const ids = new Set(line.map(r => r.id));
  const own = occurrences.filter(o => ids.has(o.repeat_id));
  for (const row of projectRepeats(line, own, from, to, today)) {
    const goal = row.repeat.goal ?? null;
    const mark = markOf(goal, row.occurrence, row.unit, row.day, today);
    const prev = out.get(row.day);
    // Two series on one day (a split boundary): the one holding a record wins.
    if (prev && (prev.occurrence || !row.occurrence)) continue;
    out.set(row.day, { day: row.day, mark, amount: amountOf(goal, row.occurrence, mark), owner: row.repeat, occurrence: row.occurrence });
  }
  return out;
}

/** 이번 달 N/M, 평균, 연속, 모두 (rule at the top of this file). `month` is any day of the month shown. */
export function historyStats(days: ReadonlyMap<string, HistoryDay>, month: string, today: string, goal: TuGoal | null): HistoryStats {
  const first = monthOf(month), last = endOfMonth(first) < today ? endOfMonth(first) : today;
  let did = 0, due = 0, sum = 0, total = 0, streak = 0, broken = false;
  const sorted = [...days.values()].filter(d => d.day <= today).sort((a, b) => b.day.localeCompare(a.day));
  for (const d of sorted) {
    if (DONE.has(d.mark)) total++;
    if (!broken) {
      if (DONE.has(d.mark)) streak++;
      else if (d.mark === 'miss') broken = true;
    }
    if (d.day < first || d.day > last) continue;
    if (DONE.has(d.mark)) did++;
    if (DONE.has(d.mark) || d.mark === 'miss') { due++; sum += d.amount ?? 0; }
  }
  return { did, due, average: goal && due ? Math.round((sum / due) * 10) / 10 : null, streak, total };
}

/** The value on a record line: "3회", "2/3회", "했음", "넘김", "놓침" (진행률: "100%", "40%"). */
export function historyValueText(d: Pick<HistoryDay, 'mark' | 'amount'>, goal: TuGoal | null): string {
  if (d.mark === 'skip') return '넘김';
  if (d.mark === 'miss') return '놓침';
  if (d.mark === 'rest') return '쉬는 날';
  if (!goal) return d.mark === 'full' || d.mark === 'half' ? '했음' : '';
  const amount = d.amount ?? 0;
  if (goal.unit === '%') return num(amount) + '%';
  if (d.mark === 'half') return num(amount) + '/' + num(goal.target) + goal.unit;
  if (d.mark === 'full') return num(amount) + goal.unit;
  return '';
}

/** The state on the fix line: "놓침", "덜 함 · 2/3회", "넘김", "했음 · 3회" ("했음" without a goal). */
export function historyStateText(d: Pick<HistoryDay, 'mark' | 'amount'>, goal: TuGoal | null): string {
  if (d.mark === 'half') return '덜 함 · ' + historyValueText(d, goal);
  if (d.mark === 'full') return goal ? '했음 · ' + historyValueText(d, goal) : '했음';
  return historyValueText(d, goal);
}

/** [했음 3회] with a goal (진행률: [했음]), [했음] without. */
export function doneButtonText(goal: TuGoal | null | undefined): string {
  return goal && goal.unit !== '%' ? '했음 ' + num(goal.target) + goal.unit : '했음';
}

const unitOf = (r: TuRepeat) => repeatUnit(r.rule);
function cardsOf(stats: HistoryStats, goal: TuGoal | null, monthLabel: string, unit: 'day' | 'week' | 'month'): HistoryCard[] {
  const dayWord = unit === 'day' ? '일' : '번';
  const streakWord = unit === 'day' ? '일' : unit === 'week' ? '주' : '달';
  const month: HistoryCard = { key: 'month', label: monthLabel, value: stats.did + '/' + stats.due + dayWord };
  const streak: HistoryCard = { key: 'streak', label: '연속', value: stats.streak + streakWord };
  if (!goal) return [month, streak, { key: 'total', label: '모두', value: stats.total + '번' }];
  return [month, { key: 'average', label: '평균', value: stats.average === null ? '–' : num(stats.average) + goal.unit, sub: '/ ' + num(goal.target) + goal.unit }, streak];
}

/**
 * The 기록 tab of one repeat for a month (clamped between the month it started and this month; future months are closed).
 * Null when the repeat is gone.
 */
export function repeatHistoryView(params: {
  repeats: readonly TuRepeat[]; occurrences: readonly TuOccurrence[]; repeatId: string; today: string; month: string;
}): RepeatHistoryView | null {
  const { repeats, occurrences, repeatId, today } = params;
  const line = repeatLine(repeats, repeatId);
  if (!line.length || !isTuDate(today)) return null;
  // The series running today (else the latest to start) names the repeat and gives the goal and the words.
  const running = line.filter(r => r.start_date <= today && !(r.stopped_on && r.stopped_on <= today));
  const series = running.at(-1) ?? line.at(-1)!;
  const goal = series.goal ?? null;
  const firstDay = line[0].start_date;
  const ends = line.map(r => seriesEnd(r, endOfMonth(today)));
  const lineEnd = ends.some(e => e === null) ? null : ends.reduce((a, b) => (a! > b! ? a : b));
  const thisMonth = monthOf(today), firstMonth = monthOf(firstDay) < thisMonth ? monthOf(firstDay) : thisMonth;
  const asked = isTuDate(params.month) ? monthOf(params.month) : thisMonth;
  const month = asked < firstMonth ? firstMonth : asked > thisMonth ? thisMonth : asked;
  const from = firstDay < month ? firstDay : month;
  const days = historyDays(line, occurrences, from, endOfMonth(thisMonth), today);

  const offset = weekday(month) - 1, last = endOfMonth(month), cells: (HistoryCell | null)[] = Array(offset).fill(null);
  for (let d = month; d <= last; d = addDays(d, 1)) {
    const rec = days.get(d);
    const base: HistoryDay = rec ?? { day: d, mark: d < firstDay || (lineEnd !== null && d > lineEnd) ? 'none' : 'rest', amount: null, owner: null };
    cells.push({ ...base, today: d === today, editable: !!rec?.owner && d < today && RECORDED.has(base.mark) });
  }
  while (cells.length % 7) cells.push(null);

  const stats = historyStats(days, month, today, goal);
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
  const monthName = (x: string) => (x.slice(0, 4) === today.slice(0, 4) ? '' : Number(x.slice(0, 4)) + '년 ') + Number(x.slice(5, 7)) + '월';
  const monthLabel = month === thisMonth ? '이번 달' : monthName(month);
  const p = prevMonth(month), n = nextMonth(month);
  const recent = [...days.values()]
    .filter(d => d.day >= month && d.day <= last && d.day <= today && RECORDED.has(d.mark))
    .sort((a, b) => b.day.localeCompare(a.day)).slice(0, 3);
  return {
    series, goal, month, title: y + '년 ' + m + '월', monthLabel,
    prev: month > firstMonth ? { month: p, label: '‹ ' + Number(p.slice(5, 7)) + '월' } : null,
    next: month < thisMonth ? { month: n, label: Number(n.slice(5, 7)) + '월 ›' } : null,
    cells, weeks: cells.length / 7, stats, cards: cardsOf(stats, goal, monthLabel, unitOf(series)), recent,
  };
}

/** What a fix does: [했음 N회] / [했음], [넘김], or a number from [양 고치기]. */
export type HistoryFix = { kind: 'done' } | { kind: 'skip' } | { kind: 'amount'; amount: number };

/** The number [양 고치기] accepts: 0 … the most a record holds (진행률 0 … 100, whole), two decimals. */
export function cleanFixAmount(raw: string, goal: TuGoal | null): number | null {
  const text = raw.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const n = Number(text);
  if (!goal || !isAmount(n) || n > AMOUNT_MAX) return null;
  if (goal.unit === '%' && (n > 100 || !Number.isInteger(n))) return null;
  return n;
}

/**
 * The one occ.put a past day's fix sends, on the day's owner and over the round as it is now (the same command 오늘 화면's
 * 끝냄 · 안 하기 · 기록 send). Only that day changes; done_on is the day itself (it was done then), or the one it already had.
 * Null when the day cannot be fixed here (today, a future day, a day the repeat does not have).
 */
export function historyFixOp(owner: TuRepeat, day: string, occurrence: TuOccurrence | undefined, fix: HistoryFix, today: string, at = Date.now()): Extract<TuOp, { kind: 'occ.put' }> | null {
  if (!isTuDate(day) || day >= today) return null;
  const goal = owner.goal ?? null;
  const doneOn = occurrence?.status === 'done' && occurrence.done_on ? occurrence.done_on : day;
  let value: Extract<TuOp, { kind: 'occ.put' }>['value'];
  if (fix.kind === 'skip') value = { status: 'skipped', percent: 0 };
  else if (fix.kind === 'done') {
    value = !goal ? { status: 'done', percent: 100, done_on: doneOn }
      : goal.unit === '%' ? { status: 'done', percent: 100, done_on: doneOn, done_kind: 'full' }
        : { status: 'done', percent: 100, done_on: doneOn, done_kind: 'full', amount: Math.max(occurrence?.amount ?? 0, goal.target) };
  } else {
    if (!goal) return null;
    const n = fix.amount, target = goal.unit === '%' ? 100 : goal.target;
    if (!isAmount(n) || (goal.unit === '%' && n > 100)) return null;
    if (n <= 0) value = goal.unit === '%' ? { status: 'open', percent: 0, done_on: null, done_kind: null, amount: null }
      : { status: 'open', percent: 0, done_on: null, done_kind: null, amount: 0 };
    else if (n >= target) value = goal.unit === '%' ? { status: 'done', percent: 100, done_on: doneOn, done_kind: 'full' }
      : { status: 'done', percent: 100, done_on: doneOn, done_kind: 'full', amount: n };
    else value = { status: 'done', percent: goal.unit === '%' ? n : goalPercent(n, goal) ?? 0, done_on: doneOn, done_kind: 'partial', amount: n };
  }
  return { kind: 'occ.put', id: owner.id, opId: newOpId(), at, day, base: occurrence?.seq ?? 0, value };
}

/** The notice over the fix line: "11/23을 했음으로 바꿨어요", "… 넘김으로 …", "… 2회로 …". */
export function historyFixNotice(day: string, fix: HistoryFix, goal: TuGoal | null): string {
  const d = Number(day.slice(5, 7)) + '/' + Number(day.slice(8));
  const what = fix.kind === 'done' ? '했음' : fix.kind === 'skip' ? '넘김'
    : fix.amount <= 0 ? '놓침' : num(fix.amount) + (goal?.unit ?? '');
  return d + eulReul(d) + ' ' + what + euroRo(what) + ' 바꿨어요';
}
