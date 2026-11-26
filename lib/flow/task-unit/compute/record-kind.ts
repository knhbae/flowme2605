// 기록 종류 v3 (11/24, approved 13:4x): the rules behind the record chip, the ring and the record sheet on today.
// Mockup planning/20261117-talk/style-mockup/progress-types-v3.html; brief PROGRESS-TYPES-v1-NOTES-20261124.md
// "개발 브리프용 변경 목록"; Gemini 3rd review (lowering below the goal reopens; a running timer shows on the chip).
// Pure: the screen reads a RecordView (from the task, its day record or occurrence) and gets back what to show and do.
import { timerAmount } from '../model/goal';
import { readGoal } from '../model/task-extra';
import type { TuDayRecord, TuTask } from '../model/types';

/** What the person chose: 체크 | 진행률 | 목표 (진행률 is stored as a 100 '%' goal). */
export type RecordMode = 'check' | 'pct' | 'goal';
export type Goal = { target: number; unit: string };
/** Which count resets: 날마다 (a daily or weekday repeat), 한 주마다 (a weekly repeat without days), 끝날 때까지. */
export type RecordPeriod = 'day' | 'week' | 'task';
export type RecordView = {
  mode: RecordMode;
  goal: Goal | null;
  /** The amount for this period (today, this week, or so far). */
  amount: number;
  period: RecordPeriod;
  /** Ended (status done): set apart from the amount, so a reached goal can be reopened and 여기까지 is told apart. */
  done: boolean;
  /** 걸리는 시간 in minutes (own_values.duration), a helper timer for count tasks; it is never counted. */
  durationMin?: number | null;
  /** When a timer was started (ms), or null. */
  timerStartedAt?: number | null;
  /** Ended by 여기까지 (done_kind partial): it keeps that look even after the goal is lowered (Codex int-g r2 P2). */
  part?: boolean;
};
export type UnitKind = 'pct' | 'min' | 'hour' | 'count' | 'amount';
export const COUNT_UNITS: readonly string[] = ['번', '회', '잔', '개', '세트', '알', '장'];
export const UNIT_CHIPS: readonly string[] = ['잔', '번', '회', '분', '시간', '쪽', 'km', '문제', '회독'];
export const UNIT_LIMIT = 10, TARGET_MAX = 1_000_000;

const round = (v: number) => Math.round(v * 10) / 10;
export function unitKind(mode: RecordMode, unit: string): UnitKind {
  if (mode === 'pct' || unit === '%') return 'pct';
  if (unit === '분') return 'min';
  if (unit === '시간') return 'hour';
  return COUNT_UNITS.includes(unit) ? 'count' : 'amount';
}
const goalOf = (v: RecordView): Goal => v.mode === 'pct' ? { target: 100, unit: '%' } : v.goal ?? { target: 1, unit: '' };

/** − + step and the quick values of the record sheet, by unit (시간: 0.5; 분: 10; % 10; 횟수 1; the rest 5). */
export function stepOf(v: RecordView): number {
  const k = unitKind(v.mode, goalOf(v).unit);
  return k === 'pct' || k === 'min' ? 10 : k === 'hour' ? 0.5 : k === 'count' ? 1 : 5;
}
export function quickOf(v: RecordView): { add: number; label: string }[] {
  const u = goalOf(v).unit, k = unitKind(v.mode, u);
  if (k === 'min') return [{ add: 10, label: '+10분' }, { add: 30, label: '+30분' }, { add: 60, label: '+1시간' }];
  if (k === 'hour') return [{ add: 0.5, label: '+30분' }, { add: 1, label: '+1시간' }, { add: 2, label: '+2시간' }];
  if (k === 'pct') return [{ add: 10, label: '+10%' }, { add: 20, label: '+20%' }, { add: 50, label: '+50%' }];
  const steps = k === 'count' ? [1, 2, 3] : [5, 10, 20];
  return steps.map(add => ({ add, label: '+' + add + u }));
}
function minutes(m: number) { return m < 60 ? round(m) + '분' : Math.floor(m / 60) + '시간' + (m % 60 ? ' ' + round(m % 60) + '분' : ''); }
/** "3/8잔", "40%", "1.5/2시간", long minutes as hours ("1시간 30분/4시간"). */
export function amountText(v: RecordView): string {
  if (v.mode === 'pct') return round(v.amount) + '%';
  const g = goalOf(v);
  if (g.unit === '분' && g.target > 180) return minutes(v.amount) + '/' + minutes(g.target);
  return round(v.amount) + '/' + round(g.target) + g.unit;
}
export const periodWord = (p: RecordPeriod) => p === 'week' ? '이번 주 ' : p === 'day' ? '오늘 ' : '';
/** 0..100 for the ring (a check task has none). */
export function ringPercent(v: RecordView): number {
  if (v.mode === 'check') return 0;
  const g = goalOf(v);
  return g.target > 0 ? Math.min(100, Math.round(v.amount * 100 / g.target)) : 0;
}

/** The five looks: 아직 안 함 · 하는 중 · 여기까지 · 목표 달성 · 넘김 (ended comes from done, not from the amount). */
export type RecordShape = 'none' | 'prog' | 'partdone' | 'reach' | 'over';
/**
 * Ended as 여기까지: ended by 여기까지 (done_kind partial, kept even when the goal is lowered under it or the kind becomes
 * 진행률) or ended under the goal. The chip, the title (no strike) and 자세히 all read this (Codex int-g r3 P2).
 */
export const endedPart = (v: RecordView) => v.done && v.mode !== 'check' && (!!v.part || v.amount < goalOf(v).target);
export function shapeOf(v: RecordView): RecordShape {
  if (v.mode === 'check') return v.done ? 'reach' : 'none';
  const g = goalOf(v);
  if (v.done) return endedPart(v) ? 'partdone' : v.mode !== 'pct' && v.amount > g.target ? 'over' : 'reach';
  return v.amount > 0 ? 'prog' : 'none';
}
export const isEnded = (s: RecordShape) => s === 'reach' || s === 'over' || s === 'partdone';
/** What the chip says: the amount, "· 여기까지" for an early end, and while a timer runs its time. */
export function chipText(v: RecordView, now = Date.now()): string {
  if (v.timerStartedAt != null) return '▶ ' + timerText(v.timerStartedAt, now);
  return amountText(v) + (shapeOf(v) === 'partdone' ? ' · 여기까지' : '');
}
/**
 * A tap on the chip: +1 at once for a count goal not ended and with no timer running; otherwise the record sheet
 * (Gemini 3rd: with a timer running, a tap opens the sheet). A long press always opens the sheet.
 */
export function chipTap(v: RecordView): 'plus' | 'sheet' {
  if (v.mode !== 'goal' || v.timerStartedAt != null) return 'sheet';
  return unitKind(v.mode, goalOf(v).unit) === 'count' && !isEnded(shapeOf(v)) ? 'plus' : 'sheet';
}
export const showsPlus = (v: RecordView) => chipTap(v) === 'plus';
/** The ring: a check task toggles; a goal or 진행률 task not ended fills to its goal and ends; an ended one reopens. */
export function ringTap(v: RecordView): 'toggle' | 'fill' | 'reopen' {
  if (v.mode === 'check') return 'toggle';
  return v.done ? 'reopen' : 'fill';
}

export type RecordResult = {
  amount: number; done: boolean;
  /** 진행률 reaching 100 asks first ("100%가 됐어요. 끝냄으로 할까요?"); nothing is ended before the answer. */
  ask?: 'end-100';
  notice?: string;
};
/**
 * Setting the amount (the sheet, +1, a quick value, the timer). Reaching the goal ends it; going over keeps it ended;
 * lowering it below the goal reopens a reached one (Gemini 3rd). 여기까지 ends below the goal only; at or above the
 * goal it is a plain end. 진행률 stops at 100 and asks before ending.
 */
export function setAmount(v: RecordView, value: number, opts: { part?: boolean } = {}): RecordResult {
  // 진행률 is a whole percent (the record command takes no fraction; Codex int-g r2 P3: 42.5 was refused).
  const g = goalOf(v), amount = Math.max(0, Math.min(v.mode === 'pct' ? 100 : TARGET_MAX, v.mode === 'pct' ? Math.round(value) : round(value)));
  if (v.mode === 'check') return { amount: v.amount, done: v.done };
  if (opts.part) return amount < g.target
    ? { amount, done: true, notice: amountText({ ...v, amount }) + '에서 여기까지로 끝냈어요' }
    : { amount, done: true, notice: periodWord(v.period) + round(g.target) + g.unit + ' 다 채웠어요 · 끝냄' };
  if (v.mode === 'pct') {
    if (amount === 100 && !v.done) return { amount, done: false, ask: 'end-100' };
    return { amount, done: v.done && amount === 100 };
  }
  if (amount >= g.target) return { amount, done: true, notice: v.done ? undefined : periodWord(v.period) + round(g.target) + g.unit + ' 다 채웠어요 · 끝냄' };
  // Below the goal: a goal that was reached reopens; an early end (여기까지) stays ended at the new amount.
  const wasPart = v.done && (!!v.part || v.amount < g.target);
  return { amount, done: wasPart };
}
/** 여기까지 is offered only while the amount is below the goal and the task is not ended (Gemini 3rd). */
export const canEndHere = (v: RecordView, amount = v.amount) => v.mode !== 'check' && !v.done && amount < goalOf(v).target;
/** The ring's fill: the goal amount and done; reopening keeps the amount. */
export function ringResult(v: RecordView): RecordResult {
  const tap = ringTap(v), g = goalOf(v);
  if (tap === 'toggle') return { amount: v.amount, done: !v.done };
  if (tap === 'reopen') return { amount: v.amount, done: false, notice: '완료를 풀었어요' };
  return { amount: Math.max(v.amount, g.target), done: true, notice: amountText({ ...v, amount: Math.max(v.amount, g.target) }) + ' 끝냈어요' };
}
/**
 * The timer: minutes and hours add the time run, at most 720 minutes (개발-A's timerAmount: a forgotten timer does not
 * add days; Codex int-g P2); a count task with a 걸리는 시간 adds one.
 */
export function timerAdds(v: RecordView, startedAt: number, now: number): number {
  const k = unitKind(v.mode, goalOf(v).unit);
  if (k === 'min' || k === 'hour') {
    const run = timerAmount(new Date(startedAt).toISOString(), new Date(Math.max(startedAt, now)).toISOString(), k === 'hour' ? '시간' : '분');
    return k === 'min' ? Math.round(run) : round(run);
  }
  return k === 'count' && v.durationMin ? 1 : 0;
}
export const hasTimer = (v: RecordView) => v.mode === 'goal' && (['min', 'hour'].includes(unitKind(v.mode, goalOf(v).unit)) || (unitKind(v.mode, goalOf(v).unit) === 'count' && !!v.durationMin));
export function timerText(startedAt: number, now: number): string {
  const s = Math.max(0, Math.floor((now - startedAt) / 1000)), m = Math.floor(s / 60);
  return m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0') : m + ':' + String(s % 60).padStart(2, '0');
}

/** The note under the goal in the edit sheet: which count resets, and what the chip does. */
export function periodNote(period: RecordPeriod, unit: string, repeatLabel?: string | null): string {
  const tail = unitKind('goal', unit) === 'count' ? ' 칩을 한 번 누를 때마다 +1, 길게 누르면 기록 창이에요.' : ' 칩을 누르면 기록 창이 열려요.';
  if (period === 'day') return (repeatLabel ? repeatLabel + ' 반복이라 ' : '') + '날마다 0부터 세요.' + tail;
  if (period === 'week') return '요일 없는 주 반복이라 한 주마다 0부터 세요.' + tail;
  return '반복이 없어 끝날 때까지 쌓여요(이어 하기로 넘겨도 이어 셈).' + tail;
}
/** The goal written in the edit sheet: a number above 0 up to 1,000,000 and a unit of 1–10 characters, one line. */
export function cleanGoal(target: number, unit: string): Goal | null {
  const u = unit.replace(/[\r\n\t]+/g, ' ').trim();
  if (!Number.isFinite(target) || target <= 0 || target > TARGET_MAX || !u || [...u].length > UNIT_LIMIT || /[\0\uD800-\uDFFF]/u.test(u)) return null;
  return { target: round(target), unit: u };
}

/**
 * Accessible label for the left record ring (today-v4 preview, 11/26):
 * - progress: "진행률 35% 기록"
 * - count/time/amount goal: "3/8잔 기록", "10/30분 기록" (with period prefix for day/week repeats)
 * - plain check: "끝냄" / "끝냄 취소"
 */
export function recordRingLabel(view: RecordView): string {
  if (view.mode === 'check') return view.done ? '끝냄 취소' : '끝냄';
  if (view.mode === 'pct') return '진행률 ' + amountText(view) + ' 기록';
  return periodWord(view.period) + amountText(view) + ' 기록';
}

function goalValueText(value: number, v: RecordView): string {
  const g = goalOf(v);
  if (g.unit === '분' && g.target > 180) return minutes(value);
  return round(value) + g.unit;
}

/**
 * Compact one-line meta text under a preview record task (11/26):
 * - progress unchanged on day 3: "35% · 3일째"
 * - progress changed from 20% to 35% on day 3: "20% → 35% · 3일째"
 * - progress on day 1: "35%"
 * - count/time/amount goal: "3/8잔", "10/30분" (or "2잔 → 3/8잔 · 2일째" when changed across days)
 */
export function formatRecordMeta(
  view: RecordView,
  prior?: { value: number; dayCount: number } | null,
  now = Date.now(),
): string | null {
  if (view.mode === 'check') return null;
  const parts: string[] = [];
  if (view.timerStartedAt != null) {
    const running = '▶ ' + timerText(view.timerStartedAt, now);
    parts.push(view.amount > 0 ? amountText(view) + ' · ' + running : running);
  } else {
    const cur = amountText(view);
    if (prior && prior.dayCount > 1) {
      const changed = view.mode === 'pct'
        ? Math.round(prior.value) !== Math.round(view.amount)
        : round(prior.value) !== round(view.amount);
      const val = changed
        ? (view.mode === 'pct' ? Math.round(prior.value) + '%' : goalValueText(prior.value, view)) + ' → ' + cur
        : cur;
      parts.push(val);
      parts.push(prior.dayCount + '일째');
    } else {
      parts.push(cur);
    }
  }
  if (endedPart(view)) parts.push('여기까지');
  return parts.join(' · ');
}

export type RecordPrior = { value: number; dayCount: number };
export type TaskRecordMetaInput = { view: RecordView; prior: RecordPrior | null };

/** Resolves the RecordView and prior-day summary used to format a task's preview meta line, or null for plain check tasks. */
export function taskRecordMetaInput(
  task: Pick<TuTask, 'status' | 'percent' | 'do_date' | 'own_values'>,
  records: readonly TuDayRecord[],
  today: string,
): TaskRecordMetaInput | null {
  if (task.status === 'skipped') return null;
  const goal = readGoal(task.own_values);
  const legacyPct = !goal && task.percent > 0 && !(task.status === 'done' && task.percent === 100);
  if (!goal && !legacyPct) return null;

  const done = task.status === 'done';
  const live = records.filter(r => !r.deleted_at && r.day <= today).sort((a, b) => a.day.localeCompare(b.day));
  const last = live.at(-1);
  const part = done && last?.done_kind === 'partial';
  const partPct = part && last?.amount != null ? Math.min(100, last.amount) : null;

  let view: RecordView;
  if (!goal) {
    view = { mode: 'pct', goal: null, amount: task.percent, period: 'task', done };
  } else if (goal.unit === '%') {
    view = { mode: 'pct', goal: null, amount: partPct ?? task.percent, period: 'task', done, part };
  } else {
    const withAmount = [...live].reverse().find(r => r.amount != null);
    const timerRec = [...live].reverse().find(r => r.started_at);
    view = {
      mode: 'goal',
      goal,
      amount: withAmount?.amount ?? 0,
      period: 'task',
      done,
      part,
      timerStartedAt: timerRec?.started_at ? Date.parse(timerRec.started_at) : null,
    };
  }

  const refDay = task.do_date ?? today;
  const earlier = view.mode === 'pct'
    ? records.filter(r => !r.deleted_at && r.day < refDay && r.percent !== null).sort((a, b) => a.day.localeCompare(b.day))
    : records.filter(r => !r.deleted_at && r.day < refDay && r.amount != null).sort((a, b) => a.day.localeCompare(b.day));
  const lastEarlier = earlier.at(-1);
  const prior = lastEarlier
    ? { value: view.mode === 'pct' ? lastEarlier.percent! : lastEarlier.amount!, dayCount: earlier.length + 1 }
    : null;
  return { view, prior };
}

/** Computes the compact preview meta line for a task and its day records, or null for plain check tasks. */
export function taskRecordMeta(
  task: Pick<TuTask, 'status' | 'percent' | 'do_date' | 'own_values'>,
  records: readonly TuDayRecord[],
  today: string,
  now = Date.now(),
): string | null {
  const input = taskRecordMetaInput(task, records, today);
  return input ? formatRecordMeta(input.view, input.prior, now) : null;
}

export type DoneSummary = { partial: boolean; label: string | null };

/** Summarizes a done task's completion kind (full vs 여기까지 partial) and optional compact meta label. */
export function taskDoneSummary(
  task: Pick<TuTask, 'status' | 'percent' | 'do_date' | 'own_values'>,
  records: readonly TuDayRecord[],
  today: string,
): DoneSummary {
  if (task.status !== 'done') return { partial: false, label: null };
  const input = taskRecordMetaInput(task, records, today);
  if (input) {
    const partial = endedPart(input.view);
    const label = formatRecordMeta(input.view, null);
    return { partial, label };
  }
  const live = records.filter(r => !r.deleted_at && r.day <= today).sort((a, b) => a.day.localeCompare(b.day));
  const last = live.at(-1);
  if (last?.done_kind === 'partial') {
    return { partial: true, label: task.percent > 0 && task.percent < 100 ? `${task.percent}% · 여기까지` : '여기까지' };
  }
  return { partial: false, label: null };
}

/** Summarizes a done repeat occurrence's completion kind (full vs 여기까지 partial) and optional compact meta label. */
export function occurrenceDoneSummary(
  repeat: { goal?: Goal | null },
  occurrence: { status?: string; percent?: number; amount?: number | null; done_kind?: string | null } | undefined,
): DoneSummary {
  if (occurrence?.status !== 'done') return { partial: false, label: null };
  const goal = repeat.goal ?? null;
  const part = occurrence.done_kind === 'partial';
  if (goal) {
    const pct = goal.unit === '%';
    const amount = pct
      ? (part && occurrence.amount != null ? Math.min(100, occurrence.amount) : (occurrence.percent ?? 0))
      : (occurrence.amount ?? 0);
    const view: RecordView = { mode: pct ? 'pct' : 'goal', goal: pct ? null : goal, amount, period: 'day', done: true, part };
    const partial = endedPart(view);
    return { partial, label: formatRecordMeta(view, null) };
  }
  if (part) {
    const p = occurrence.percent ?? 0;
    return { partial: true, label: p > 0 && p < 100 ? `${p}% · 여기까지` : '여기까지' };
  }
  return { partial: false, label: null };
}
