'use client';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { addDays, endOfMonth, isTuDate, localToday, startOfWeek, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuGoal } from '../../../../lib/flow/task-unit/model/goal';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOccurrence, TuRepeat, TuRepeatDraft, TuRepeatEnd, TuRepeatRule } from '../../../../lib/flow/task-unit/model/stage3';
import { periodDeferredNotice, periodDroppedOccurrences, periodOnlyNextStart, planPausePeriod } from '../../../../lib/flow/task-unit/repeat/commands';
import {
  countEndLastDay,
  intervalMax,
  intervalNextFromDay,
  intervalSchedule,
  makeIntervalRule,
  nextOccurrence,
  occurrencesBetween,
  pauseMaxEndDate,
  periodOnlyStart,
  periodStartLabel,
  previewNextOccurrences,
  repeatUnit,
  ruleLabel,
} from '../../../../lib/flow/task-unit/repeat/engine';
import { LUNAR_WRITE, isLunarRule, lunarAvailable, resolveLunarDay, type LunarRule } from '../../../../lib/flow/task-unit/repeat/lunar';
import { loadLunar, onLunarLoaded } from '../../../../lib/flow/task-unit/repeat/lunar-loader';
import { useSheetClose } from '../today/SheetShell';
import v4 from '../today/TuTodayV4.module.css';
import styles from './RepeatRuleSheet.module.css';

/** Places the sheet in document.body inside v4.root so it sits above mobile FAB and escapes TaskDetail's stacking context (same as RecordSlots Overlay). */
function sheetPortal(node: ReactNode) {
  if (typeof document !== 'undefined' && document.body) {
    return createPortal(<div className={v4.root}>{node}</div>, document.body);
  }
  return node;
}

const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'] as const;
const WEEKS: readonly [number, string][] = [
  [1, '첫째'],
  [2, '둘째'],
  [3, '셋째'],
  [4, '넷째'],
  [5, '다섯째'],
  [-1, '마지막'],
];
const INTERVAL_UNITS: readonly ['daily' | 'weekly' | 'monthly', string, string][] = [
  ['daily', '며칠마다', '일마다'],
  ['weekly', '몇 주마다', '주마다'],
  ['monthly', '몇 달마다', '개월마다'],
];

export type RepeatSheetView = 'main' | 'yearly-multi' | 'weekly-count' | 'lunar' | 'pause';

export type RepeatPauseContext = {
  repeat: TuRepeat;
  occurrences: readonly TuOccurrence[];
  today?: string;
  defaultFrom?: string;
  defaultTo?: string;
  onPause: (from: string, to: string) => Promise<void>;
};

export type RepeatSourceSeries = {
  repeat: TuRepeat;
  occurrences: readonly TuOccurrence[];
};

export type RepeatRuleSheetProps = {
  draft: TuRepeatDraft;
  minDay: string;
  save: (row: TuRepeatDraft) => Promise<void>;
  close: () => void;
  pane?: boolean;
  lastDoneOn?: string | null;
  showExtras?: boolean;
  forwardEdit?: boolean;
  sourceSeries?: RepeatSourceSeries;
  initialView?: RepeatSheetView;
  initialMoreOpen?: boolean;
  pauseContext?: RepeatPauseContext;
};

function fmtMonthDay(day: string): string {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
}

function fmtDateWithWeekday(day: string, baseYear?: string): string {
  const wd = WEEKDAYS[weekday(day) - 1];
  const md = fmtMonthDay(day);
  return baseYear && day.slice(0, 4) === baseYear ? `${md} (${wd})` : `${day.slice(0, 4)}. ${md} (${wd})`;
}

function fmtFullDay(day: string): string {
  const wd = WEEKDAYS[weekday(day) - 1];
  return `${day.slice(0, 4)}년 ${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일 (${wd})`;
}

function fmtLunarSolarDay(day: string): string {
  const wd = WEEKDAYS[weekday(day) - 1];
  return `${Number(day.slice(0, 4))}년 ${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일 ${wd}`;
}

export function buildLunarRule(month: number, monthDay: number, leap: boolean): LunarRule {
  const m = Math.max(1, Math.min(12, Math.round(month)));
  const d = Math.max(1, Math.min(30, Math.round(monthDay)));
  return leap
    ? { freq: 'yearly', calendar: 'lunar', month: m, month_day: d, leap: true }
    : { freq: 'yearly', calendar: 'lunar', month: m, month_day: d };
}

export type LunarPreviewItem = {
  lunarYear: number;
  date: string;
  clamped: boolean;
  fallbackNormal: boolean;
  label: string;
};

export type LunarPreviewResult =
  | { status: 'loading' }
  | { status: 'ready'; items: LunarPreviewItem[]; hasUnsupported: boolean };

/** 앞으로 count년(기본 3년)치 음력→양력 미리 보기. */
export function buildLunarPreview(
  lunarRule: Pick<LunarRule, 'month' | 'month_day' | 'leap'>,
  fromDay: string,
  count = 3,
): LunarPreviewResult {
  if (!isTuDate(fromDay) || count < 1) return { status: 'ready', items: [], hasUnsupported: false };
  const baseYear = Number(fromDay.slice(0, 4));
  const items: LunarPreviewItem[] = [];
  let hasUnsupported = false;
  for (let y = baseYear - 1; items.length < count && y <= baseYear + count + 1; y++) {
    const resolved = resolveLunarDay(lunarRule, y);
    if (resolved.kind === 'not-loaded') return { status: 'loading' };
    if (resolved.kind === 'unsupported') {
      if (y >= baseYear) {
        hasUnsupported = true;
        break;
      }
      continue;
    }
    if (resolved.date < fromDay) continue;
    if (items.length > 0 && items[items.length - 1].date === resolved.date) continue;
    const clamped = lunarRule.month_day === 30 && resolved.day === 29;
    const fallbackNormal = lunarRule.leap === true && !resolved.leap;
    const notes: string[] = [];
    if (clamped) notes.push('(29일)');
    if (fallbackNormal) notes.push('(평달)');
    const base = fmtLunarSolarDay(resolved.date);
    items.push({
      lunarYear: y,
      date: resolved.date,
      clamped,
      fallbackNormal,
      label: notes.length ? `${base} ${notes.join(' ')}` : base,
    });
  }
  return { status: 'ready', items, hasUnsupported };
}

/** Default inclusive end date when switching to '날짜까지': the 3rd occurrence (the last preview date),
 * or the last occurrence in range (at least 2 when available). Returns null while a lunar table is not yet loaded. */
export function defaultRepeatUntilDate(rule: TuRepeatRule, startDay: string): string | null {
  if (!isTuDate(startDay)) return null;
  if (isLunarRule(rule)) {
    const lunar = buildLunarPreview(rule, startDay, 3);
    if (lunar.status === 'ready' && lunar.items.length > 0) {
      return lunar.items[lunar.items.length - 1].date;
    }
    return null;
  }
  const dates = previewNextOccurrences({ rule, start_date: startDay, ends: { kind: 'none' } }, 3);
  if (dates.length > 0) return dates[dates.length - 1];
  return addDays(startDay, 30);
}

function nthWeekOf(day: string): number {
  return Math.min(5, Math.floor((Number(day.slice(8)) - 1) / 7) + 1);
}

function initialIntervalUnit(rule: TuRepeatRule): 'daily' | 'weekly' | 'monthly' {
  if (rule.freq === 'daily' || rule.freq === 'weekly' || rule.freq === 'monthly') return rule.freq;
  return 'weekly';
}

function initialYearlyMonths(rule: TuRepeatRule, currentDay: string): number[] {
  if (rule.freq === 'yearly' && rule.months?.length) return [...rule.months].sort((a, b) => a - b);
  if (rule.freq === 'yearly' && rule.month) return [rule.month];
  return [Number(currentDay.slice(5, 7))];
}

function buildYearlyRule(months: readonly number[], monthDay: number): TuRepeatRule {
  const sorted = [...new Set(months)].filter(m => m >= 1 && m <= 12).sort((a, b) => a - b);
  if (sorted.length >= 2) return { freq: 'yearly', months: sorted, month_day: monthDay };
  return { freq: 'yearly', month: sorted[0] ?? 1, month_day: monthDay };
}

function defaultWeekdaysForCount(count: number, anchor: number): number[] {
  const n = Math.max(1, Math.min(7, count));
  const out = new Set<number>([anchor]);
  for (let offset = 1; out.size < n && offset < 7; offset++) {
    out.add(((anchor - 1 + offset * 2) % 7) + 1);
  }
  for (let d = 1; out.size < n && d <= 7; d++) out.add(d);
  return [...out].sort((a, b) => a - b);
}

export function RepeatRuleSheet({
  draft,
  minDay,
  save,
  close,
  pane = false,
  lastDoneOn = null,
  showExtras = true,
  forwardEdit = false,
  sourceSeries,
  initialView,
  initialMoreOpen = false,
  pauseContext,
}: RepeatRuleSheetProps) {
  const box = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const resolvedInitialView: RepeatSheetView = initialView
    ? initialView === 'pause' && !pauseContext
      ? 'main'
      : initialView
    : isLunarRule(draft.rule)
      ? 'lunar'
      : 'main';
  const [view, setView] = useState<RepeatSheetView>(resolvedInitialView);
  const [rule, setRule] = useState<TuRepeatRule>(draft.rule);
  const [mode, setMode] = useState<'calendar' | 'interval'>(draft.rule.interval ? 'interval' : 'calendar');
  const [ends, setEnds] = useState<TuRepeatEnd>(draft.ends);
  const [start, setStart] = useState(draft.start_date);
  const [time, setTime] = useState(draft.time?.slice(0, 5) ?? '');
  const [items, setItems] = useState(draft.checklist ?? []);
  const [notifyOff, setNotifyOff] = useState(draft.notify_off ?? false);
  const [goal, setGoal] = useState<TuGoal | null>(draft.goal ?? null);
  const [moreOpen, setMoreOpen] = useState(
    initialMoreOpen ||
      Boolean(
        !draft.rule.interval &&
          ((draft.rule.freq === 'monthly' && (Boolean(draft.rule.nth) || Boolean(draft.rule.period_only))) ||
            (draft.rule.freq === 'weekly' && Boolean(draft.rule.period_only)) ||
            (draft.rule.freq === 'yearly' && Boolean(draft.rule.months?.length)) ||
            isLunarRule(draft.rule)),
      ),
  );

  const currentDay = isTuDate(start) ? start : minDay;
  const currentDom = Number(currentDay.slice(8));
  const currentMonth = Number(currentDay.slice(5, 7));

  // Lunar sub-view controls (S3b)
  const [lunarMonth, setLunarMonth] = useState<number>(() => (isLunarRule(draft.rule) ? draft.rule.month : currentMonth));
  const [lunarDay, setLunarDay] = useState<number>(() => (isLunarRule(draft.rule) ? draft.rule.month_day : Math.min(currentDom, 30)));
  const [lunarLeap, setLunarLeap] = useState<boolean>(() => (isLunarRule(draft.rule) ? Boolean(draft.rule.leap) : false));
  const [lunarTick, setLunarTick] = useState(0);

  useEffect(() => {
    if (view !== 'lunar' && !isLunarRule(rule)) return;
    const off = onLunarLoaded(() => setLunarTick(t => t + 1));
    if (!lunarAvailable()) {
      void loadLunar().then(
        () => setLunarTick(t => t + 1),
        () => {},
      );
    }
    return off;
  }, [view, rule]);

  // Interval draft controls
  const [ivUnit, setIvUnit] = useState<'daily' | 'weekly' | 'monthly'>(() => initialIntervalUnit(draft.rule));
  const [ivCount, setIvCount] = useState<number>(() => Math.max(1, draft.rule.interval ?? 2));
  const [ivBasis, setIvBasis] = useState<'done' | 'plan'>(() => (draft.rule.from === 'plan' ? 'plan' : 'done'));

  // Yearly multi-month sub-view controls
  const [multiMonths, setMultiMonths] = useState<number[]>(() => initialYearlyMonths(draft.rule, currentDay));
  const [multiDay, setMultiDay] = useState<number>(() => (draft.rule.freq === 'yearly' && draft.rule.month_day ? draft.rule.month_day : currentDom));

  // Weekly count sub-view controls
  const [weeklyTarget, setWeeklyTarget] = useState<number>(() => {
    if (draft.rule.freq === 'weekly' && draft.rule.period_only && draft.goal?.target && draft.goal.target >= 1 && draft.goal.target <= 7) {
      return Math.round(draft.goal.target);
    }
    if (draft.rule.freq === 'weekly' && draft.rule.weekdays?.length) return draft.rule.weekdays.length;
    return 3;
  });
  const [weeklyFree, setWeeklyFree] = useState<boolean>(() => !(draft.rule.freq === 'weekly' && draft.rule.weekdays?.length));
  const [weeklyDays, setWeeklyDays] = useState<number[]>(() =>
    draft.rule.freq === 'weekly' && draft.rule.weekdays?.length ? [...draft.rule.weekdays] : defaultWeekdaysForCount(3, weekday(currentDay)),
  );

  // Pause sub-view controls (pause periods start from tomorrow at the earliest)
  const pauseToday = pauseContext?.today && isTuDate(pauseContext.today) ? pauseContext.today : localToday();
  const pauseMinDay = addDays(pauseToday, 1);
  const defaultPauseFrom =
    pauseContext?.defaultFrom && isTuDate(pauseContext.defaultFrom)
      ? pauseContext.defaultFrom
      : currentDay >= pauseMinDay
        ? currentDay
        : pauseMinDay;
  const defaultPauseTo =
    pauseContext?.defaultTo && isTuDate(pauseContext.defaultTo) && pauseContext.defaultTo >= defaultPauseFrom
      ? pauseContext.defaultTo
      : addDays(defaultPauseFrom, 7);
  const [pauseFrom, setPauseFrom] = useState(defaultPauseFrom);
  const [pauseTo, setPauseTo] = useState(defaultPauseTo);

  const safeClose = () => {
    if (!busy) close();
  };
  useSheetClose(safeClose, box);

  const isEomMonthly = !rule.interval && rule.freq === 'monthly' && !rule.nth && !rule.period_only && rule.month_day === 31;
  const eomAdjustedDay = isEomMonthly && endOfMonth(currentDay) !== currentDay ? endOfMonth(currentDay) : null;

  function switchMode(next: 'calendar' | 'interval') {
    setMode(next);
    setError('');
    if (next === 'interval') {
      const clamped = Math.max(1, Math.min(intervalMax(ivUnit), ivCount));
      setIvCount(clamped);
      setRule(makeIntervalRule(ivUnit, clamped, currentDay, ivBasis));
    } else if (rule.interval) {
      setRule({ freq: 'weekly', weekdays: [weekday(currentDay)] });
    }
  }

  function updateInterval(nextUnit: 'daily' | 'weekly' | 'monthly', nextCount: number, nextBasis: 'done' | 'plan', day = currentDay) {
    const clamped = Math.max(1, Math.min(intervalMax(nextUnit), Math.round(nextCount)));
    setIvUnit(nextUnit);
    setIvCount(clamped);
    setIvBasis(nextBasis);
    setRule(makeIntervalRule(nextUnit, clamped, day, nextBasis));
  }

  function pickCalendarPreset(preset: 'daily' | 'weekly' | 'weekdays' | 'monthly' | 'monthly-eom' | 'yearly') {
    setMode('calendar');
    setError('');
    if (preset === 'daily') setRule({ freq: 'daily' });
    else if (preset === 'weekdays') setRule({ freq: 'weekdays' });
    else if (preset === 'weekly') setRule({ freq: 'weekly', weekdays: [weekday(currentDay)] });
    else if (preset === 'monthly') setRule({ freq: 'monthly', month_day: Math.min(currentDom, 30) });
    else if (preset === 'monthly-eom') setRule({ freq: 'monthly', month_day: 31 });
    else setRule({ freq: 'yearly', month: currentMonth, month_day: currentDom });
  }

  function toggleWeekday(d: number) {
    const selected = new Set(rule.weekdays ?? []);
    if (selected.has(d)) selected.delete(d);
    else selected.add(d);
    setRule(selected.size ? { freq: 'weekly', weekdays: [...selected].sort((a, b) => a - b) } : { freq: 'weekly', period_only: true });
  }

  function openYearlyMulti() {
    setMultiMonths(initialYearlyMonths(rule, currentDay));
    setMultiDay(rule.freq === 'yearly' && rule.month_day ? rule.month_day : currentDom);
    setError('');
    setView('yearly-multi');
  }

  function applyYearlyMulti() {
    if (!multiMonths.length) {
      setError('반복할 달을 하나 이상 골라 주세요.');
      return;
    }
    setMode('calendar');
    setRule(buildYearlyRule(multiMonths, multiDay));
    setError('');
    setView('main');
  }

  function openWeeklyCount() {
    const target =
      rule.freq === 'weekly' && rule.period_only && goal?.target && goal.target >= 1 && goal.target <= 7
        ? Math.round(goal.target)
        : rule.freq === 'weekly' && rule.weekdays?.length
          ? rule.weekdays.length
          : 3;
    setWeeklyTarget(target);
    setWeeklyFree(!(rule.freq === 'weekly' && rule.weekdays?.length));
    setWeeklyDays(
      rule.freq === 'weekly' && rule.weekdays?.length ? [...rule.weekdays] : defaultWeekdaysForCount(target, weekday(currentDay)),
    );
    setError('');
    setView('weekly-count');
  }

  function applyWeeklyCount() {
    setMode('calendar');
    if (weeklyFree) {
      setRule({ freq: 'weekly', period_only: true });
      setGoal({ target: weeklyTarget, unit: '회' });
    } else {
      const picked = weeklyDays.length ? [...weeklyDays].sort((a, b) => a - b) : defaultWeekdaysForCount(weeklyTarget, weekday(currentDay));
      setRule({ freq: 'weekly', weekdays: picked });
      if (goal?.unit === '회') setGoal(null);
    }
    setError('');
    setView('main');
  }

  function openLunar() {
    if (!LUNAR_WRITE) return;
    if (isLunarRule(rule)) {
      setLunarMonth(rule.month);
      setLunarDay(rule.month_day);
      setLunarLeap(Boolean(rule.leap));
    }
    setError('');
    setView('lunar');
    if (!lunarAvailable()) {
      void loadLunar().then(
        () => setLunarTick(t => t + 1),
        () => {},
      );
    }
  }

  function onStartChange(nextStart: string) {
    setStart(nextStart);
    if (mode === 'interval' && isTuDate(nextStart)) {
      setRule(makeIntervalRule(ivUnit, ivCount, nextStart, ivBasis));
    }
  }

  const effectivePeriodStart = forwardEdit ? periodOnlyNextStart(rule, currentDay) : currentDay;
  const periodDeferred = Boolean(forwardEdit && rule.period_only && effectivePeriodStart > currentDay);
  const futurePeriod = Boolean(
    forwardEdit && rule.period_only && isTuDate(minDay) && effectivePeriodStart > periodOnlyStart(rule, minDay),
  );
  const weeklyNextStart = forwardEdit
    ? periodOnlyNextStart({ freq: 'weekly', period_only: true }, currentDay)
    : currentDay;
  const weeklyDeferred = Boolean(forwardEdit && weeklyNextStart > currentDay);
  const futureWeekly = Boolean(forwardEdit && isTuDate(minDay) && weeklyNextStart > startOfWeek(minDay));

  const source = sourceSeries ?? (pauseContext ? { repeat: pauseContext.repeat, occurrences: pauseContext.occurrences } : null);
  const sourceCutDay = useMemo(() => {
    if (!source) return minDay;
    const schedule = intervalSchedule(source.repeat, source.occurrences);
    return minDay >= source.repeat.start_date && occurrencesBetween(schedule, minDay, minDay).length > 0
      ? minDay
      : (nextOccurrence(schedule, source.repeat.start_date) ?? source.repeat.start_date);
  }, [source, minDay]);
  const periodDroppedDays = useMemo(
    () => (source && periodDeferred
      ? periodDroppedOccurrences(source.repeat, source.occurrences, sourceCutDay, currentDay, effectivePeriodStart)
      : []),
    [source, periodDeferred, sourceCutDay, currentDay, effectivePeriodStart],
  );
  const weeklyDroppedDays = useMemo(
    () => (source && weeklyDeferred
      ? periodDroppedOccurrences(source.repeat, source.occurrences, sourceCutDay, currentDay, weeklyNextStart)
      : []),
    [source, weeklyDeferred, sourceCutDay, currentDay, weeklyNextStart],
  );

  const previewDates = useMemo(
    () => previewNextOccurrences({ rule, start_date: effectivePeriodStart, ends }, 3),
    [rule, effectivePeriodStart, ends],
  );
  const countLastDay = useMemo(
    () => (ends.kind === 'count' ? countEndLastDay({ rule, start_date: effectivePeriodStart, ends }) : null),
    [rule, effectivePeriodStart, ends],
  );
  const multiPreviewRule = useMemo(() => buildYearlyRule(multiMonths.length ? multiMonths : [currentMonth], multiDay), [multiMonths, multiDay, currentMonth]);
  const multiPreviewDates = useMemo(
    () => (multiMonths.length ? previewNextOccurrences({ rule: multiPreviewRule, start_date: currentDay, ends: { kind: 'none' } }, 3) : []),
    [multiMonths.length, multiPreviewRule, currentDay],
  );
  const lunarDraftRule = useMemo(() => buildLunarRule(lunarMonth, lunarDay, lunarLeap), [lunarMonth, lunarDay, lunarLeap]);
  const lunarPreview = useMemo(
    () => (view === 'lunar' ? buildLunarPreview(lunarDraftRule, currentDay, 3) : null),
    [view, lunarDraftRule, currentDay, lunarTick],
  );
  const mainLunarPreview = useMemo(
    () => (isLunarRule(rule) ? buildLunarPreview(rule, currentDay, 3) : null),
    [rule, currentDay, lunarTick],
  );
  const mainUntilDefault = useMemo(
    () => defaultRepeatUntilDate(rule, effectivePeriodStart),
    [rule, effectivePeriodStart, lunarTick],
  );
  const lunarUntilDefault = useMemo(
    () => (view === 'lunar' ? defaultRepeatUntilDate(lunarDraftRule, currentDay) : null),
    [view, lunarDraftRule, currentDay, lunarTick],
  );
  const pausePlan = useMemo(
    () => (pauseContext ? planPausePeriod(pauseContext.repeat, pauseContext.occurrences, pauseFrom, pauseTo, pauseToday) : null),
    [pauseContext, pauseFrom, pauseTo, pauseToday],
  );

  async function commitRule(nextRule: TuRepeatRule) {
    if (busy) return;
    if (!isTuDate(start) || start < minDay) {
      setError('시작할 날짜를 확인해 주세요.');
      return;
    }
    const minUntil = forwardEdit && nextRule.period_only ? effectivePeriodStart : start;
    if (ends.kind === 'until' && (!isTuDate(ends.date) || ends.date < minUntil)) {
      setError('마지막 날은 시작하는 날부터 고를 수 있어요.');
      return;
    }
    if (ends.kind === 'count' && (!Number.isSafeInteger(ends.count) || ends.count < 1)) {
      setError('반복 횟수를 확인해 주세요.');
      return;
    }
    const nextGoal =
      nextRule.freq === 'weekly' && nextRule.period_only
        ? goal ?? { target: weeklyTarget, unit: '회' }
        : goal;
    setBusy(true);
    setError('');
    try {
      await save({
        ...draft,
        rule: nextRule,
        ends,
        start_date: start,
        time: repeatUnit(nextRule) === 'day' ? time || null : null,
        notify_off: notifyOff,
        checklist: items.filter(item => item.title.trim()),
        ...(nextGoal !== undefined ? { goal: nextGoal } : {}),
      });
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : '반복을 저장하지 못했어요.');
      setBusy(false);
    }
  }

  async function submitMain(e: FormEvent) {
    e.preventDefault();
    await commitRule(rule);
  }

  async function submitLunar(e: FormEvent) {
    e.preventDefault();
    await commitRule(lunarDraftRule);
  }

  async function submitPause() {
    if (!pauseContext || !pausePlan || !pausePlan.ok || pausePlan.count === 0 || busy) return;
    setBusy(true);
    setError('');
    try {
      await pauseContext.onPause(pauseFrom, pauseTo);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : '쉬는 기간을 저장하지 못했어요.');
      setBusy(false);
    }
  }

  const weekEndSunday = addDays(startOfWeek(currentDay), 6);
  const baseYear = currentDay.slice(0, 4);
  const intervalDonePreview =
    mode === 'interval' && ivBasis === 'done' && lastDoneOn && isTuDate(lastDoneOn)
      ? intervalNextFromDay(rule, lastDoneOn)
      : null;
  const headerTitle =
    view === 'yearly-multi'
      ? '매년 여러 달'
      : view === 'weekly-count'
        ? '주 몇 번'
        : view === 'lunar'
          ? '음력 날짜'
          : view === 'pause'
            ? '쉬는 기간'
            : '반복';

  return sheetPortal(
    <div
      className={styles.overlay}
      data-v4-scrim=""
      data-v4-repeat-sheet=""
      data-v4-repeat-pane={pane ? 'true' : undefined}
      onClick={e => {
        if (e.target === e.currentTarget) safeClose();
      }}
    >
      <section ref={box} className={styles.sheet} role="dialog" aria-modal="true" aria-label={headerTitle}>
        <header className={styles.head} data-v4-sheet-head="">
          <div className={styles.grab} aria-hidden="true" />
          <div className={styles.headRow}>
            {view !== 'main' && (
              <button
                type="button"
                className={styles.backBtn}
                data-v4-repeat-back=""
                onClick={() => {
                  setError('');
                  setView('main');
                }}
              >
                ‹ 뒤로
              </button>
            )}
            <h2 className={styles.title}>{headerTitle}</h2>
            <button type="button" className={styles.closeBtn} aria-label="닫기" data-v4-sheet-x="" onClick={safeClose}>
              ✕
            </button>
          </div>
        </header>

        {view === 'main' && (
          <form className={styles.form} onSubmit={submitMain}>
            <div className={styles.sbody}>
              {draft.title && <p className={styles.source}>{draft.title}</p>}

              {/* ① 상단 2단 세그먼트 */}
              <div className={styles.seg} role="group" aria-label="반복 방식" data-v4-repeat-mode={mode}>
                <button
                  type="button"
                  className={styles.segBtn}
                  aria-pressed={mode === 'calendar'}
                  data-v4-repeat-tab="calendar"
                  onClick={() => switchMode('calendar')}
                >
                  달력 날짜대로
                </button>
                <button
                  type="button"
                  className={styles.segBtn}
                  aria-pressed={mode === 'interval'}
                  data-v4-repeat-tab="interval"
                  onClick={() => switchMode('interval')}
                >
                  며칠·몇 주 간격으로
                </button>
              </div>

              {mode === 'calendar' ? (
                <>
                  <div className={styles.group}>
                    <span className={styles.label}>자주 쓰는 반복</span>
                    <div className={styles.chips} role="group" aria-label="자주 쓰는 반복">
                      <button
                        type="button"
                        className={styles.chip}
                        aria-pressed={!rule.interval && rule.freq === 'daily'}
                        data-v4-repeat-preset="daily"
                        onClick={() => pickCalendarPreset('daily')}
                      >
                        매일
                      </button>
                      <button
                        type="button"
                        className={styles.chip}
                        aria-pressed={!rule.interval && rule.freq === 'weekly' && !rule.period_only}
                        data-v4-repeat-preset="weekly"
                        onClick={() => pickCalendarPreset('weekly')}
                      >
                        매주
                      </button>
                      <button
                        type="button"
                        className={styles.chip}
                        aria-pressed={!rule.interval && rule.freq === 'weekdays'}
                        data-v4-repeat-preset="weekdays"
                        onClick={() => pickCalendarPreset('weekdays')}
                      >
                        평일마다
                      </button>
                      <button
                        type="button"
                        className={styles.chip}
                        aria-pressed={!rule.interval && rule.freq === 'monthly' && !rule.nth && !rule.period_only && rule.month_day !== 31}
                        data-v4-repeat-preset="monthly"
                        onClick={() => pickCalendarPreset('monthly')}
                      >
                        매달
                      </button>
                      <button
                        type="button"
                        className={styles.chip}
                        aria-pressed={isEomMonthly}
                        data-v4-repeat-preset="monthly-eom"
                        onClick={() => pickCalendarPreset('monthly-eom')}
                      >
                        매달 말일
                      </button>
                      <button
                        type="button"
                        className={styles.chip}
                        aria-pressed={!rule.interval && rule.freq === 'yearly' && !rule.months?.length && !rule.calendar}
                        data-v4-repeat-preset="yearly"
                        onClick={() => pickCalendarPreset('yearly')}
                      >
                        매년
                      </button>
                    </div>
                  </div>

                  {/* Contextual calendar controls */}
                  {!rule.interval && rule.freq === 'weekly' && !rule.period_only && (
                    <div className={styles.group}>
                      <span className={styles.label}>요일</span>
                      <div className={styles.weekRow} role="group" aria-label="요일 선택">
                        {WEEKDAYS.map((name, idx) => (
                          <button
                            key={name}
                            type="button"
                            className={styles.dayBtn}
                            aria-label={`${name}요일`}
                            aria-pressed={Boolean(rule.weekdays?.includes(idx + 1))}
                            onClick={() => toggleWeekday(idx + 1)}
                          >
                            {name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {!rule.interval && rule.freq === 'weekly' && rule.period_only && (
                    <div className={styles.summaryRow} data-v4-repeat-weekly-summary="">
                      <span>
                        한 주에 {goal?.target ?? weeklyTarget}번 · 요일 자유
                      </span>
                      <button type="button" className={styles.linkBtn} onClick={openWeeklyCount}>
                        바꾸기
                      </button>
                    </div>
                  )}

                  {!rule.interval && rule.freq === 'monthly' && !rule.nth && !rule.period_only && rule.month_day !== 31 && (
                    <div className={styles.fieldRow}>
                      <label className={styles.field}>
                        매달 날짜
                        <select
                          className={styles.select}
                          aria-label="반복 날짜"
                          value={rule.month_day ?? currentDom}
                          onChange={e => setRule({ freq: 'monthly', month_day: Number(e.target.value) })}
                        >
                          {Array.from({ length: 30 }, (_, i) => (
                            <option key={i + 1} value={i + 1}>
                              {i + 1}일
                            </option>
                          ))}
                          <option value={31}>말일</option>
                        </select>
                      </label>
                    </div>
                  )}

                  {!rule.interval && rule.freq === 'monthly' && rule.nth && (
                    <div className={styles.fieldRow}>
                      <label className={styles.field}>
                        몇째 주
                        <select
                          className={styles.select}
                          value={rule.nth.week}
                          onChange={e => setRule({ freq: 'monthly', nth: { week: Number(e.target.value), weekday: rule.nth!.weekday } })}
                        >
                          {WEEKS.map(([val, label]) => (
                            <option key={val} value={val}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className={styles.field}>
                        요일
                        <select
                          className={styles.select}
                          value={rule.nth.weekday}
                          onChange={e => setRule({ freq: 'monthly', nth: { week: rule.nth!.week, weekday: Number(e.target.value) } })}
                        >
                          {WEEKDAYS.map((name, i) => (
                            <option key={name} value={i + 1}>
                              {name}요일
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}

                  {!rule.interval && rule.freq === 'yearly' && !rule.months?.length && !rule.calendar && (
                    <div className={styles.fieldRow}>
                      <label className={styles.field}>
                        월
                        <select
                          className={styles.select}
                          value={rule.month ?? currentMonth}
                          onChange={e => setRule({ freq: 'yearly', month: Number(e.target.value), month_day: rule.month_day ?? currentDom })}
                        >
                          {Array.from({ length: 12 }, (_, i) => (
                            <option key={i + 1} value={i + 1}>
                              {i + 1}월
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className={styles.field}>
                        일
                        <select
                          className={styles.select}
                          aria-label="반복 날짜"
                          value={rule.month_day ?? currentDom}
                          onChange={e => setRule({ freq: 'yearly', month: rule.month ?? currentMonth, month_day: Number(e.target.value) })}
                        >
                          {Array.from({ length: 30 }, (_, i) => (
                            <option key={i + 1} value={i + 1}>
                              {i + 1}일
                            </option>
                          ))}
                          <option value={31}>말일</option>
                        </select>
                      </label>
                    </div>
                  )}

                  {!rule.interval && rule.freq === 'yearly' && Boolean(rule.months?.length) && (
                    <div className={styles.summaryRow} data-v4-repeat-yearly-summary="">
                      <span>{ruleLabel(rule)}</span>
                      <button type="button" className={styles.linkBtn} onClick={openYearlyMulti}>
                        달 바꾸기
                      </button>
                    </div>
                  )}

                  {isLunarRule(rule) && (
                    <div className={styles.summaryRow} data-v4-repeat-lunar-summary="">
                      <span>{ruleLabel(rule)}</span>
                      <button type="button" className={styles.linkBtn} onClick={openLunar}>
                        바꾸기
                      </button>
                    </div>
                  )}

                  {/* 더 보기 › */}
                  <div className={styles.group}>
                    <button
                      type="button"
                      className={styles.moreToggle}
                      aria-expanded={moreOpen}
                      data-v4-repeat-more=""
                      onClick={() => setMoreOpen(v => !v)}
                    >
                      <span>더 보기</span>
                      <span aria-hidden="true">{moreOpen ? '⌄' : '›'}</span>
                    </button>
                    {moreOpen && (
                      <div className={styles.moreList} data-v4-repeat-more-list="">
                        <button
                          type="button"
                          className={styles.moreRow}
                          aria-pressed={!rule.interval && rule.freq === 'monthly' && Boolean(rule.nth)}
                          data-v4-repeat-more-item="monthly-nth"
                          onClick={() => setRule({ freq: 'monthly', nth: { week: nthWeekOf(currentDay), weekday: weekday(currentDay) } })}
                        >
                          <span>매달 N째 요일</span>
                          <span aria-hidden="true">›</span>
                        </button>
                        <button
                          type="button"
                          className={styles.moreRow}
                          aria-pressed={!rule.interval && rule.freq === 'monthly' && Boolean(rule.period_only)}
                          data-v4-repeat-more-item="monthly-period"
                          onClick={() => {
                            setMode('calendar');
                            setRule({ freq: 'monthly', period_only: true });
                            setError('');
                          }}
                        >
                          <span>매달 안에(날짜 없이)</span>
                          <span aria-hidden="true">›</span>
                        </button>
                        <button
                          type="button"
                          className={styles.moreRow}
                          aria-pressed={!rule.interval && rule.freq === 'weekly' && Boolean(rule.period_only)}
                          data-v4-repeat-more-item="weekly-count"
                          onClick={openWeeklyCount}
                        >
                          <span>주 몇 번</span>
                          <span aria-hidden="true">›</span>
                        </button>
                        <button
                          type="button"
                          className={styles.moreRow}
                          aria-pressed={!rule.interval && rule.freq === 'yearly' && Boolean(rule.months?.length)}
                          data-v4-repeat-more-item="yearly-multi"
                          onClick={openYearlyMulti}
                        >
                          <span>매년 여러 달</span>
                          <span aria-hidden="true">›</span>
                        </button>
                        <button
                          type="button"
                          className={styles.moreRow}
                          disabled={!LUNAR_WRITE}
                          aria-pressed={isLunarRule(rule)}
                          data-v4-repeat-more-item="lunar"
                          data-v4-repeat-lunar={LUNAR_WRITE ? 'ready' : 'soon'}
                          onClick={openLunar}
                        >
                          <span>음력 날짜</span>
                          {LUNAR_WRITE ? <span aria-hidden="true">›</span> : <span className={styles.soonBadge}>곧 열려요</span>}
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                /* 며칠·몇 주 간격으로 */
                <div className={styles.group} data-v4-repeat-interval-panel="">
                  <span className={styles.label}>간격 단위</span>
                  <div className={styles.chips} role="group" aria-label="간격 단위">
                    {INTERVAL_UNITS.map(([unit, label]) => (
                      <button
                        key={unit}
                        type="button"
                        className={styles.chip}
                        aria-pressed={ivUnit === unit}
                        data-v4-repeat-iv-unit={unit}
                        onClick={() => updateInterval(unit, ivCount, ivBasis)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <span className={styles.label}>얼마나 자주</span>
                  <div className={styles.stepper}>
                    <button
                      type="button"
                      className={styles.stepBtn}
                      aria-label="간격 줄이기"
                      disabled={ivCount <= 1}
                      onClick={() => updateInterval(ivUnit, ivCount - 1, ivBasis)}
                    >
                      −
                    </button>
                    <span className={styles.stepVal} data-v4-repeat-iv-val="">
                      {ivCount}
                      {INTERVAL_UNITS.find(u => u[0] === ivUnit)?.[2]}
                    </span>
                    <button
                      type="button"
                      className={styles.stepBtn}
                      aria-label="간격 늘리기"
                      disabled={ivCount >= intervalMax(ivUnit)}
                      onClick={() => updateInterval(ivUnit, ivCount + 1, ivBasis)}
                    >
                      +
                    </button>
                  </div>

                  <span className={styles.label}>세는 기준</span>
                  <div className={styles.seg} role="group" aria-label="세는 기준" data-v4-repeat-basis={ivBasis}>
                    <button
                      type="button"
                      className={styles.segBtn}
                      aria-pressed={ivBasis === 'done'}
                      data-v4-repeat-basis-btn="done"
                      onClick={() => updateInterval(ivUnit, ivCount, 'done')}
                    >
                      끝낸 날부터
                    </button>
                    <button
                      type="button"
                      className={styles.segBtn}
                      aria-pressed={ivBasis === 'plan'}
                      data-v4-repeat-basis-btn="plan"
                      onClick={() => updateInterval(ivUnit, ivCount, 'plan')}
                    >
                      원래 날짜부터
                    </button>
                  </div>
                  <p className={styles.note} data-v4-repeat-basis-note="">
                    {ivBasis === 'done'
                      ? lastDoneOn && isTuDate(lastDoneOn)
                        ? `끝낸 날부터 세요 · 마지막 ${fmtMonthDay(lastDoneOn)}`
                        : '끝낸 날부터 세요 · 완료하면 그날부터 다시 계산해요'
                      : `원래 날짜(${fmtMonthDay(currentDay)})부터 일정하게 세요`}
                  </p>
                </div>
              )}

              {/* 시작하는 날 · 시간 */}
              <div className={styles.fieldRow}>
                <label className={styles.field}>
                  시작하는 날
                  <input
                    className={styles.input}
                    type="date"
                    required
                    value={start}
                    min={minDay}
                    onChange={e => onStartChange(e.target.value)}
                  />
                </label>
                {repeatUnit(rule) === 'day' && (
                  <label className={styles.field}>
                    시간
                    <input className={styles.input} type="time" value={time} onChange={e => setTime(e.target.value)} />
                  </label>
                )}
              </div>
              {periodStartLabel(rule, effectivePeriodStart, minDay) && (
                <p className={styles.note} data-tu-period-start="">
                  {periodStartLabel(rule, effectivePeriodStart, minDay)}
                </p>
              )}

              {/* ⑤ 언제까지 */}
              <div className={styles.group}>
                <span className={styles.label}>언제까지</span>
                <div className={`${styles.seg} ${styles.seg3}`} role="group" aria-label="언제까지" data-v4-repeat-ends={ends.kind}>
                  <button
                    type="button"
                    className={styles.segBtn}
                    aria-pressed={ends.kind === 'none'}
                    onClick={() => setEnds({ kind: 'none' })}
                  >
                    끝 없음
                  </button>
                  <button
                    type="button"
                    className={styles.segBtn}
                    aria-pressed={ends.kind === 'until'}
                    disabled={ends.kind !== 'until' && mainUntilDefault === null}
                    onClick={() => {
                      if (ends.kind === 'until') return;
                      const nextDate = defaultRepeatUntilDate(rule, effectivePeriodStart);
                      if (nextDate) setEnds({ kind: 'until', date: nextDate });
                    }}
                  >
                    날짜까지
                  </button>
                  <button
                    type="button"
                    className={styles.segBtn}
                    aria-pressed={ends.kind === 'count'}
                    onClick={() => setEnds(ends.kind === 'count' ? ends : { kind: 'count', count: 10 })}
                  >
                    몇 번
                  </button>
                </div>

                {ends.kind === 'until' && (
                  <label className={styles.field}>
                    마지막 날
                    <input
                      className={styles.input}
                      type="date"
                      required
                      value={ends.date}
                      min={forwardEdit && rule.period_only ? effectivePeriodStart : start}
                      onChange={e => setEnds({ kind: 'until', date: e.target.value })}
                    />
                  </label>
                )}

                {ends.kind === 'count' && (
                  <>
                    <div className={styles.stepper}>
                      <button
                        type="button"
                        className={styles.stepBtn}
                        aria-label="횟수 줄이기"
                        disabled={ends.count <= 1}
                        onClick={() => setEnds({ kind: 'count', count: Math.max(1, ends.count - 1) })}
                      >
                        −
                      </button>
                      <span className={styles.stepVal} data-v4-repeat-end-count="">
                        {ends.count}번
                      </span>
                      <button
                        type="button"
                        className={styles.stepBtn}
                        aria-label="횟수 늘리기"
                        onClick={() => setEnds({ kind: 'count', count: ends.count + 1 })}
                      >
                        +
                      </button>
                    </div>
                    {countLastDay && (
                      <p className={styles.note} data-v4-repeat-end-last="">
                        마지막 {fmtFullDay(countLastDay)}
                      </p>
                    )}
                  </>
                )}
              </div>

              {/* ⑤ 다음 3번 미리 보기 */}
              <div className={styles.preview} data-v4-repeat-preview="">
                <div className={styles.previewHead}>
                  <span>다음 3번 미리 보기</span>
                  <span className={styles.previewRule}>{ruleLabel(rule)}</span>
                </div>
                {rule.freq === 'weekly' && rule.period_only ? (
                  <p className={styles.note}>
                    {periodDeferred
                      ? periodDeferredNotice(rule, effectivePeriodStart, {
                          goal: goal ?? { target: weeklyTarget, unit: '회' },
                          droppedDays: periodDroppedDays,
                        })
                      : futurePeriod
                        ? `바뀐 규칙은 ${fmtMonthDay(effectivePeriodStart)} ${WEEKDAYS[weekday(effectivePeriodStart) - 1]}부터 적용돼요`
                        : `이번 주는 ${fmtMonthDay(weekEndSunday)} 일까지 ${goal?.target ?? weeklyTarget}번이에요. 오늘 목록에는 이번 주 0/${goal?.target ?? weeklyTarget}으로 보여요.`}
                  </p>
                ) : rule.freq === 'monthly' && rule.period_only ? (
                  <p className={styles.note}>
                    {periodDeferred
                      ? periodDeferredNotice(rule, effectivePeriodStart, { droppedDays: periodDroppedDays })
                      : futurePeriod
                        ? `바뀐 규칙은 ${fmtMonthDay(effectivePeriodStart)} ${WEEKDAYS[weekday(effectivePeriodStart) - 1]}부터 적용돼요`
                        : `${Number(currentDay.slice(5, 7))}월 안에 날짜 없이 보여요.`}
                  </p>
                ) : mode === 'interval' && ivBasis === 'done' ? (
                  <>
                    {intervalDonePreview ? (
                      <ul className={styles.previewDates}>
                        <li className={styles.previewChip}>{fmtDateWithWeekday(intervalDonePreview, baseYear)}</li>
                      </ul>
                    ) : previewDates.length > 0 ? (
                      <ul className={styles.previewDates}>
                        {previewDates.map(d => (
                          <li key={d} className={styles.previewChip}>
                            {fmtDateWithWeekday(d, baseYear)}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <p className={styles.note}>끝내면 그날부터 {ruleLabel(rule)} 다음 날이 잡혀요.</p>
                  </>
                ) : mainLunarPreview ? (
                  mainLunarPreview.status === 'loading' ? (
                    <p className={styles.note} data-v4-repeat-lunar-loading="">불러오는 중</p>
                  ) : (
                    <>
                      {mainLunarPreview.items.length > 0 && (
                        <ul className={styles.previewDates}>
                          {mainLunarPreview.items.map(item => (
                            <li key={item.date} className={styles.previewChip}>
                              {item.label}
                            </li>
                          ))}
                        </ul>
                      )}
                      {mainLunarPreview.hasUnsupported && (
                        <p className={styles.note} data-v4-repeat-lunar-unsupported="">2050년까지만 계산해요</p>
                      )}
                      {mainLunarPreview.items.length === 0 && !mainLunarPreview.hasUnsupported && (
                        <p className={styles.note}>예정된 날짜가 없어요.</p>
                      )}
                    </>
                  )
                ) : previewDates.length > 0 ? (
                  <ul className={styles.previewDates}>
                    {previewDates.map(d => (
                      <li key={d} className={styles.previewChip}>
                        {fmtDateWithWeekday(d, baseYear)}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.note}>예정된 날짜가 없어요.</p>
                )}
                {eomAdjustedDay && (
                  <p className={styles.note} data-v4-repeat-eom-note="">
                    말일을 고르면 첫 날짜가 {fmtMonthDay(eomAdjustedDay)}로 맞춰져요.
                  </p>
                )}
              </div>

              {pauseContext && (
                <button
                  type="button"
                  className={styles.moreToggle}
                  data-v4-repeat-open-pause=""
                  onClick={() => {
                    setError('');
                    setView('pause');
                  }}
                >
                  <span>쉬는 기간</span>
                  <span aria-hidden="true">›</span>
                </button>
              )}

              {showExtras && (
                <details className={styles.details}>
                  <summary>하위 할 일 · 알림</summary>
                  <div className={styles.extraBody}>
                    {items.map((item, i) => (
                      <label key={item.id} className={styles.field}>
                        하위 {i + 1}
                        <input
                          className={styles.input}
                          aria-label={`하위 할 일 ${i + 1}`}
                          value={item.title}
                          data-back-original={draft.checklist?.find(original => original.id === item.id)?.title ?? ''}
                          onChange={e => setItems(items.map(v => (v.id === item.id ? { ...v, title: e.target.value } : v)))}
                        />
                      </label>
                    ))}
                    <button
                      type="button"
                      className={styles.chip}
                      onClick={() => setItems([...items, { id: newTaskId(), title: '' }])}
                    >
                      하위 할 일 추가
                    </button>
                    <label className={styles.checkRow}>
                      <input type="checkbox" checked={notifyOff} onChange={e => setNotifyOff(e.target.checked)} />이 반복은 알림 끄기
                    </label>
                  </div>
                </details>
              )}

              {error && (
                <p className={styles.err} role="alert">
                  {error}
                </p>
              )}
            </div>

            <footer className={styles.sfoot}>
              <button type="button" className={styles.cancelBtn} disabled={busy} onClick={safeClose}>
                취소
              </button>
              {/* 메뉴 2차: from 반복 자세히 the sheet's button applies the rule from this round on (one save, 5 s 되돌리기). */}
              <button type="submit" className={styles.saveBtn} disabled={busy} data-v4-repeat-save="">
                {forwardEdit ? '적용 · 이번 회차부터' : '저장'}
              </button>
            </footer>
          </form>
        )}

        {/* ③ 매년 여러 달 (D1) */}
        {view === 'yearly-multi' && (
          <div className={styles.form}>
            <div className={styles.sbody} data-v4-repeat-yearly-multi="">
              <div className={styles.group}>
                <span className={styles.label}>반복할 달 (여러 개 고를 수 있어요)</span>
                <div className={styles.monthGrid} role="group" aria-label="반복할 달">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map(m => {
                    const active = multiMonths.includes(m);
                    return (
                      <button
                        key={m}
                        type="button"
                        className={styles.monthBtn}
                        aria-pressed={active}
                        data-v4-repeat-month={m}
                        onClick={() =>
                          setMultiMonths(prev =>
                            prev.includes(m) ? prev.filter(v => v !== m) : [...prev, m].sort((a, b) => a - b),
                          )
                        }
                      >
                        {m}월
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={styles.group}>
                <span className={styles.label}>며칠에 할까요</span>
                <div className={styles.fieldRow}>
                  <select
                    className={styles.select}
                    aria-label="매년 반복 날짜"
                    value={multiDay}
                    onChange={e => setMultiDay(Number(e.target.value))}
                  >
                    {Array.from({ length: 30 }, (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        {i + 1}일
                      </option>
                    ))}
                    <option value={31}>말일</option>
                  </select>
                  <button
                    type="button"
                    className={styles.chip}
                    aria-pressed={multiDay === 31}
                    data-v4-repeat-multi-eom=""
                    onClick={() => setMultiDay(31)}
                  >
                    말일
                  </button>
                </div>
              </div>

              <div className={styles.preview}>
                <div className={styles.previewHead}>
                  <span>미리 보기</span>
                  <span className={styles.previewRule}>{multiMonths.length ? ruleLabel(multiPreviewRule) : '달을 골라 주세요'}</span>
                </div>
                {multiPreviewDates.length > 0 && (
                  <ul className={styles.previewDates}>
                    {multiPreviewDates.map(d => (
                      <li key={d} className={styles.previewChip}>
                        {fmtDateWithWeekday(d, baseYear)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {error && (
                <p className={styles.err} role="alert">
                  {error}
                </p>
              )}
            </div>
            <footer className={styles.sfoot}>
              <button type="button" className={styles.cancelBtn} onClick={() => setView('main')}>
                돌아가기
              </button>
              <button type="button" className={styles.saveBtn} disabled={!multiMonths.length} data-v4-repeat-multi-apply="" onClick={applyYearlyMulti}>
                적용
              </button>
            </footer>
          </div>
        )}

        {/* ④ 주 몇 번 (요일 자유) */}
        {view === 'weekly-count' && (
          <div className={styles.form}>
            <div className={styles.sbody} data-v4-repeat-weekly-count="">
              <div className={styles.group}>
                <span className={styles.label}>한 주에 몇 번 할까요</span>
                <div className={styles.stepper}>
                  <button
                    type="button"
                    className={styles.stepBtn}
                    aria-label="주 횟수 줄이기"
                    disabled={weeklyTarget <= 1}
                    onClick={() => setWeeklyTarget(v => Math.max(1, v - 1))}
                  >
                    −
                  </button>
                  <span className={styles.stepVal} data-v4-weekly-target="">
                    {weeklyTarget}번
                  </span>
                  <button
                    type="button"
                    className={styles.stepBtn}
                    aria-label="주 횟수 늘리기"
                    disabled={weeklyTarget >= 7}
                    onClick={() => setWeeklyTarget(v => Math.min(7, v + 1))}
                  >
                    +
                  </button>
                </div>
              </div>

              <div className={styles.group}>
                <span className={styles.label}>요일 정하기</span>
                <div className={styles.seg} role="group" aria-label="요일 정하기" data-v4-weekly-mode={weeklyFree ? 'free' : 'pick'}>
                  <button
                    type="button"
                    className={styles.segBtn}
                    aria-pressed={weeklyFree}
                    onClick={() => setWeeklyFree(true)}
                  >
                    정하지 않아요
                  </button>
                  <button
                    type="button"
                    className={styles.segBtn}
                    aria-pressed={!weeklyFree}
                    onClick={() => {
                      setWeeklyFree(false);
                      if (!weeklyDays.length) setWeeklyDays(defaultWeekdaysForCount(weeklyTarget, weekday(currentDay)));
                    }}
                  >
                    요일 고르기
                  </button>
                </div>
              </div>

              {weeklyFree ? (
                <div className={styles.preview}>
                  <p className={styles.note}>
                    {weeklyDeferred
                      ? periodDeferredNotice({ freq: 'weekly', period_only: true }, weeklyNextStart, {
                          goal: { target: weeklyTarget, unit: '회' },
                          droppedDays: weeklyDroppedDays,
                        })
                      : futureWeekly
                        ? `바뀐 규칙은 ${fmtMonthDay(weeklyNextStart)} ${WEEKDAYS[weekday(weeklyNextStart) - 1]}부터 적용돼요`
                        : `이번 주는 ${fmtMonthDay(weekEndSunday)} 일까지 ${weeklyTarget}번이에요. 오늘 목록에는 이번 주 0/${weeklyTarget}으로 보여요.`}
                  </p>
                </div>
              ) : (
                <div className={styles.group}>
                  <span className={styles.label}>요일 선택</span>
                  <div className={styles.weekRow} role="group" aria-label="요일 선택">
                    {WEEKDAYS.map((name, idx) => {
                      const d = idx + 1;
                      const on = weeklyDays.includes(d);
                      return (
                        <button
                          key={name}
                          type="button"
                          className={styles.dayBtn}
                          aria-label={`${name}요일`}
                          aria-pressed={on}
                          onClick={() =>
                            setWeeklyDays(prev => (prev.includes(d) ? prev.filter(v => v !== d) : [...prev, d].sort((a, b) => a - b)))
                          }
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <footer className={styles.sfoot}>
              <button type="button" className={styles.cancelBtn} onClick={() => setView('main')}>
                돌아가기
              </button>
              <button type="button" className={styles.saveBtn} data-v4-weekly-apply="" onClick={applyWeeklyCount}>
                적용
              </button>
            </footer>
          </div>
        )}

        {/* ⑤ 음력 날짜 (S3b) */}
        {view === 'lunar' && (
          <form className={styles.form} onSubmit={submitLunar}>
            <div className={styles.sbody} data-v4-repeat-lunar-view="">
              {draft.title && <p className={styles.source}>{draft.title}</p>}

              <div className={styles.group}>
                <span className={styles.label}>매년 음력</span>
                <div className={styles.fieldRow}>
                  <label className={styles.field}>
                    월
                    <select
                      className={styles.select}
                      aria-label="음력 월"
                      data-v4-lunar-month=""
                      value={lunarMonth}
                      onChange={e => setLunarMonth(Number(e.target.value))}
                    >
                      {Array.from({ length: 12 }, (_, i) => (
                        <option key={i + 1} value={i + 1}>
                          {i + 1}월
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={styles.field}>
                    일
                    <select
                      className={styles.select}
                      aria-label="음력 일"
                      data-v4-lunar-day=""
                      value={lunarDay}
                      onChange={e => setLunarDay(Number(e.target.value))}
                    >
                      {Array.from({ length: 30 }, (_, i) => (
                        <option key={i + 1} value={i + 1}>
                          {i + 1}일
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              <div className={styles.switchRow}>
                <div className={styles.switchText}>
                  <span>윤달 날짜예요</span>
                  <small className={styles.switchSub}>윤달이 없는 해에는 평달 같은 날에 나와요.</small>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={lunarLeap}
                  aria-label="윤달 날짜예요"
                  className={styles.switchBtn}
                  data-v4-lunar-leap=""
                  onClick={() => setLunarLeap(v => !v)}
                >
                  <span className={styles.switchTrack} aria-hidden="true">
                    <i className={styles.switchKnob} />
                  </span>
                </button>
              </div>

              <div className={styles.preview} data-v4-repeat-lunar-preview="">
                <div className={styles.previewHead}>
                  <span>앞으로 3년 미리 보기</span>
                  <span className={styles.previewRule} data-v4-lunar-rule-label="">
                    {ruleLabel(lunarDraftRule)}
                  </span>
                </div>
                {!lunarPreview || lunarPreview.status === 'loading' ? (
                  <p className={styles.note} data-v4-repeat-lunar-loading="">
                    불러오는 중
                  </p>
                ) : (
                  <>
                    {lunarPreview.items.length > 0 && (
                      <ul className={styles.previewDates} data-v4-lunar-preview-list="">
                        {lunarPreview.items.map(item => (
                          <li key={item.date} className={styles.previewChip} data-v4-lunar-preview-date={item.date}>
                            {item.label}
                          </li>
                        ))}
                      </ul>
                    )}
                    {lunarPreview.hasUnsupported && (
                      <p className={styles.note} data-v4-repeat-lunar-unsupported="">
                        2050년까지만 계산해요
                      </p>
                    )}
                  </>
                )}
                <p className={styles.note}>30일이 없는 작은달에는 29일에 나와요.</p>
              </div>

              <div className={styles.group}>
                <span className={styles.label}>언제까지</span>
                <div className={`${styles.seg} ${styles.seg3}`} role="group" aria-label="언제까지" data-v4-repeat-ends={ends.kind}>
                  <button
                    type="button"
                    className={styles.segBtn}
                    aria-pressed={ends.kind === 'none'}
                    onClick={() => setEnds({ kind: 'none' })}
                  >
                    끝 없음
                  </button>
                  <button
                    type="button"
                    className={styles.segBtn}
                    aria-pressed={ends.kind === 'until'}
                    disabled={ends.kind !== 'until' && lunarUntilDefault === null}
                    data-v4-lunar-until=""
                    onClick={() => {
                      if (ends.kind === 'until') return;
                      const nextDate = defaultRepeatUntilDate(lunarDraftRule, currentDay);
                      if (nextDate) setEnds({ kind: 'until', date: nextDate });
                    }}
                  >
                    날짜까지
                  </button>
                  <button
                    type="button"
                    className={styles.segBtn}
                    aria-pressed={ends.kind === 'count'}
                    onClick={() => setEnds(ends.kind === 'count' ? ends : { kind: 'count', count: 10 })}
                  >
                    몇 번
                  </button>
                </div>

                {ends.kind === 'until' && (
                  <label className={styles.field}>
                    마지막 날
                    <input
                      className={styles.input}
                      type="date"
                      required
                      value={ends.date}
                      min={start}
                      onChange={e => setEnds({ kind: 'until', date: e.target.value })}
                    />
                  </label>
                )}

                {ends.kind === 'count' && (
                  <div className={styles.stepper}>
                    <button
                      type="button"
                      className={styles.stepBtn}
                      aria-label="횟수 줄이기"
                      disabled={ends.count <= 1}
                      onClick={() => setEnds({ kind: 'count', count: Math.max(1, ends.count - 1) })}
                    >
                      −
                    </button>
                    <span className={styles.stepVal} data-v4-repeat-end-count="">
                      {ends.count}번
                    </span>
                    <button
                      type="button"
                      className={styles.stepBtn}
                      aria-label="횟수 늘리기"
                      onClick={() => setEnds({ kind: 'count', count: ends.count + 1 })}
                    >
                      +
                    </button>
                  </div>
                )}
              </div>

              {error && (
                <p className={styles.err} role="alert">
                  {error}
                </p>
              )}
            </div>
            <footer className={styles.sfoot}>
              <button type="button" className={styles.cancelBtn} disabled={busy} onClick={safeClose}>
                취소
              </button>
              <button type="submit" className={styles.saveBtn} disabled={busy} data-v4-repeat-lunar-save="">
                저장
              </button>
            </footer>
          </form>
        )}

        {/* ⑥ 쉬는 기간 */}
        {view === 'pause' && pauseContext && (
          <PauseBody
            pauseFrom={pauseFrom}
            pauseTo={pauseTo}
            minDay={pauseMinDay}
            busy={busy}
            error={error}
            pausePlan={pausePlan}
            onFromChange={setPauseFrom}
            onToChange={setPauseTo}
            onCancel={() => {
              if (initialView === 'pause') safeClose();
              else setView('main');
            }}
            onSubmit={submitPause}
          />
        )}
      </section>
    </div>,
  );
}

function PauseBody({
  pauseFrom,
  pauseTo,
  minDay,
  busy,
  error,
  pausePlan,
  onFromChange,
  onToChange,
  onCancel,
  onSubmit,
}: {
  pauseFrom: string;
  pauseTo: string;
  minDay: string;
  busy: boolean;
  error: string;
  pausePlan: ReturnType<typeof planPausePeriod> | null;
  onFromChange: (v: string) => void;
  onToChange: (v: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const maxEnd = isTuDate(pauseFrom) ? pauseMaxEndDate(pauseFrom) : undefined;
  return (
    <div className={styles.form} data-v4-repeat-pause-view="">
      <div className={styles.sbody}>
        <div className={styles.fieldRow}>
          <label className={styles.field}>
            쉬는 시작 날
            <input
              className={styles.input}
              type="date"
              value={pauseFrom}
              min={minDay}
              onChange={e => onFromChange(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            쉬는 마지막 날
            <input
              className={styles.input}
              type="date"
              value={pauseTo}
              min={pauseFrom >= minDay ? pauseFrom : minDay}
              max={maxEnd}
              onChange={e => onToChange(e.target.value)}
            />
          </label>
        </div>

        <p className={styles.note}>한 번에 최대 6개월까지 쉴 수 있어요.</p>

        {pausePlan && !pausePlan.ok && (
          <p className={styles.err} role="alert" data-v4-repeat-pause-err="">
            {pausePlan.message}
          </p>
        )}

        {pausePlan && pausePlan.ok && (
          <div className={styles.preview} data-v4-repeat-pause-preview="">
            <p className={styles.note}>
              {pausePlan.count > 0
                ? `이 기간의 ${pausePlan.count}번을 건너뛰어요${pausePlan.resumeDay ? ` · 다시 시작하는 날은 ${fmtDateWithWeekday(pausePlan.resumeDay, pauseFrom.slice(0, 4))}이에요` : ''}`
                : '이 기간에 건너뛸 반복이 없어요.'}
            </p>
            {pausePlan.count >= 2 && (
              <div className={styles.pausePill} data-v4-repeat-pause-pill="">
                쉬는 기간 {pausePlan.count}번 건너뜀 · {fmtMonthDay(pauseFrom)}~{fmtMonthDay(pauseTo)} ›
              </div>
            )}
          </div>
        )}

        {error && (
          <p className={styles.err} role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className={styles.sfoot}>
        <button type="button" className={styles.cancelBtn} disabled={busy} onClick={onCancel}>
          취소
        </button>
        <button
          type="button"
          className={styles.saveBtn}
          disabled={busy || !pausePlan || !pausePlan.ok || pausePlan.count === 0}
          data-v4-repeat-pause-submit=""
          onClick={onSubmit}
        >
          {pausePlan && pausePlan.ok ? `${pausePlan.count}번 건너뛰기` : '건너뛰기'}
        </button>
      </footer>
    </div>
  );
}

/** Standalone pause sheet opened from TaskDetail's '쉬는 기간 +' button. */
export function RepeatPauseSheet({
  repeat,
  occurrences,
  minDay,
  today,
  defaultFrom,
  defaultTo,
  pane = false,
  onPause,
  close,
}: {
  repeat: TuRepeat;
  occurrences: readonly TuOccurrence[];
  minDay: string;
  today?: string;
  defaultFrom?: string;
  defaultTo?: string;
  pane?: boolean;
  onPause: (from: string, to: string) => Promise<void>;
  close: () => void;
}) {
  const box = useRef<HTMLElement>(null);
  const pauseToday = today && isTuDate(today) ? today : localToday();
  const pauseMinDay = addDays(pauseToday, 1);
  const from0 = defaultFrom && isTuDate(defaultFrom) ? defaultFrom : minDay >= pauseMinDay ? minDay : pauseMinDay;
  const to0 = defaultTo && isTuDate(defaultTo) && defaultTo >= from0 ? defaultTo : addDays(from0, 7);
  const [pauseFrom, setPauseFrom] = useState(from0);
  const [pauseTo, setPauseTo] = useState(to0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const safeClose = () => {
    if (!busy) close();
  };
  useSheetClose(safeClose, box);

  const pausePlan = useMemo(
    () => planPausePeriod(repeat, occurrences, pauseFrom, pauseTo, pauseToday),
    [repeat, occurrences, pauseFrom, pauseTo, pauseToday],
  );

  async function submit() {
    if (!pausePlan.ok || pausePlan.count === 0 || busy) return;
    setBusy(true);
    setError('');
    try {
      await onPause(pauseFrom, pauseTo);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : '쉬는 기간을 저장하지 못했어요.');
      setBusy(false);
    }
  }

  return sheetPortal(
    <div
      className={styles.overlay}
      data-v4-scrim=""
      data-v4-repeat-pause-sheet=""
      data-v4-repeat-pane={pane ? 'true' : undefined}
      onClick={e => {
        if (e.target === e.currentTarget) safeClose();
      }}
    >
      <section ref={box} className={styles.sheet} role="dialog" aria-modal="true" aria-label="쉬는 기간">
        <header className={styles.head} data-v4-sheet-head="">
          <div className={styles.grab} aria-hidden="true" />
          <div className={styles.headRow}>
            <h2 className={styles.title}>쉬는 기간</h2>
            <button type="button" className={styles.closeBtn} aria-label="닫기" data-v4-sheet-x="" onClick={safeClose}>
              ✕
            </button>
          </div>
        </header>
        <PauseBody
          pauseFrom={pauseFrom}
          pauseTo={pauseTo}
          minDay={pauseMinDay}
          busy={busy}
          error={error}
          pausePlan={pausePlan}
          onFromChange={setPauseFrom}
          onToChange={setPauseTo}
          onCancel={safeClose}
          onSubmit={submit}
        />
      </section>
    </div>,
  );
}
