'use client';
// 핵심 줄 A + next47 (r1 direct time, r2 sub-task clear, r4 same-place 2-week calendar):
// the 언제 창 a row's [언제] 알약 opens on its first tap, unified across normal tasks, subtasks, and timed/untimed rows
// (시간 → 날짜 → 알림 → 마감). Each choice saves at once through existing paths (되돌리기 on the snack).
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Destination } from '../../../../lib/flow/task-unit/actions/commands';
import { addDays, isTuDate, isTuDueDate, localToday, MAX_DUE_DATE, MIN_DUE_DATE, startOfWeek, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { followed, withBase } from '../../../../lib/flow/task-unit/compute/base-snap';
import { subPlaceOf } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { blockDurationMinutes, readTaskDuration } from '../../../../lib/flow/task-unit/compute/time-grid';
import {
  calendarDayAria,
  frequentTimes,
  monthGridDays,
  shiftMonthStart,
  timedSpansOnDay,
  type FrequentTimeSlot,
  type TimedSpan,
} from '../../../../lib/flow/task-unit/compute/when-direct';
import { dueAllowed, EVENT_ROW_WRITE, eventEnd, isBaseDay, isEventRow } from '../../../../lib/flow/task-unit/model/event-read';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { readBase, readDueBase } from '../../../../lib/flow/task-unit/model/task-base';
import { allTaskSlots, minutesClock, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';
import { useFlows } from '../flows/FlowContext';
import { pausedFolders, visibleTasks } from '../flows/run-model';
import { D4Sheet } from '../today/D4Parts';
import { freeSlotsFor } from '../today/free-slots';
import { snack } from '../today/preview-context';
import { I3_WEEK_PICK } from '../v14-flag';
import { DirectTimePicker } from './DirectTimePicker';
import type { WhenTarget } from './LineWhenEnd';
import { TwoWeekCalendar, type CalendarExtraChip } from './TwoWeekCalendar';
import w from './WhenSheet.module.css';

export type WhenChip = { key: string; label: string; on?: boolean; disabled?: boolean; run: () => void };
export const WHEN_TIMES = ['09:00', '11:00', '15:00'] as const;
const slash = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));

const EMPTY_FOLDERS: readonly TuFolder[] = [];
const EMPTY_REPEATS: readonly TuRepeat[] = [];
const EMPTY_OCCURRENCES: readonly TuOccurrence[] = [];
const EMPTY_BLOCKS: readonly TuTimeBlock[] = [];
const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'] as const;
const EVENT_SPAN_MAX = 366;
/** Formats an 일정 end date chip as '12/27 (일)'. */
export function formatEventEndChip(day: string): string {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} (${WEEKDAYS[weekday(day) - 1]})`;
}

/** Formats an 일정 span for notices: '12/24~27' (same month) or '12/30~1/2'. */
export function eventSpanText(start: string, end: string): string {
  const sameMonth = end.slice(0, 7) === start.slice(0, 7);
  return slash(start) + '~' + (sameMonth ? String(Number(end.slice(8, 10))) : slash(end));
}

/** True only when `endDay` is strictly after `startDay` and within `limit` days (default 366). */
export function isValidEventEndDay(
  startDay: string | null | undefined,
  endDay: string | null | undefined,
  limit = EVENT_SPAN_MAX,
): boolean {
  if (!startDay || !endDay || !isTuDate(startDay) || !isTuDate(endDay)) return false;
  return endDay > startDay && endDay <= addDays(startDay, limit);
}

/** Said when what the switch needs could not load (offline, never loaded before): nothing changed. */
export const KIND_OFFLINE_TEXT = '연결되면 바꿀 수 있어요';
type KindNotice = { text: string; sub?: string; undo?: { firstOpId: string } };
type EventModule = typeof import('../../../../lib/flow/task-unit/model/event');
const loadEvent = () => import('../../../../lib/flow/task-unit/model/event');
/**
 * event-fix P1-5 (Codex: offline, the row's own code failed to load and the page fell into the chunk reload): everything a
 * switch shows next is loaded before anything is saved — the decision (model/event) and what a 할 일 row draws that an 일정
 * row does not (the write line LineV21, the record ring). The 언제 창 starts this as it opens (preloadKindSwitch); a load
 * that fails (offline, never loaded) is caught here and said quietly, never thrown to the page (store/chunk rules untouched,
 * menu ① adds the offline decision there).
 */
const kindParts = () => Promise.all([loadEvent(), import('./LineV21'), import('../today/record/RecordSlots')]).then(([m]) => m);
let kindPartsLoad: Promise<EventModule> | null = null;
export function preloadKindSwitch(): Promise<EventModule | null> {
  kindPartsLoad ??= kindParts().catch(error => { kindPartsLoad = null; throw error; });
  return kindPartsLoad.catch(() => null);
}

/**
 * 할 일 ↔ 일정 (event-fix 20261215). The ops come from the row as the store holds it now. The notice says what changed and
 * what the switch took off (P1-3: '마감·완료 표시를 뺐어요'); its 되돌리기 (and the 언제 창's own strip) is the receipt undo,
 * one command with the 마감 and 끝냄 it took (store/undo.ts). A switch the server refuses later (another device changed the
 * row) is dropped by the store, which says KIND_STALE_TEXT (store/sender). 할 일로 바꾸기 never puts a 마감 back.
 */
export async function commitKindSwitch(args: {
  store: TuStore;
  id: string;
  toEvent: boolean;
  onCommitted?: (done: { firstOpId: string; text: string; sub?: string }) => void;
  notify?: (s: KindNotice) => void;
}): Promise<boolean> {
  const notify = args.notify ?? snack;
  if (args.store.readOnly) return false;
  const cur = args.store.getTask(args.id);
  if (!cur || cur.deleted_at) return false;
  const evMod = await preloadKindSwitch();
  if (!evMod) { notify({ text: KIND_OFFLINE_TEXT }); return false; }
  const fresh = args.store.getTask(args.id);
  if (!fresh || fresh.deleted_at) return false;
  // The screen offered the switch for the kind it showed; the row may have changed since (a pull while it was open).
  if (!!evMod.eventMarker(fresh.ext) === args.toEvent) { notify({ text: evMod.KIND_STALE_TEXT }); return false; }
  const h = () => ({ opId: newOpId(), at: Date.now() });
  const ops = args.toEvent ? evMod.toEventOps(fresh, h) : evMod.toTaskOps(fresh, h);
  const text = args.toEvent ? '일정으로 바꿨어요' : '할 일로 바꿨어요';
  const sub = args.toEvent ? evMod.toEventLossText(fresh) ?? undefined : undefined;
  try {
    await args.store.commitOps(ops);
  } catch {
    notify({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    return false;
  }
  args.onCommitted?.({ firstOpId: ops[0].opId, text, ...(sub ? { sub } : {}) });
  notify({ text, ...(sub ? { sub } : {}), undo: { firstOpId: ops[0].opId } });
  return true;
}

/** An 일정's end (`end = null` → 같은 날), sent only while the row is still an 일정 (P1-7). */
export async function commitEventEnd(args: {
  store: TuStore;
  id: string;
  end: string | null;
  onCommitted?: (done: { firstOpId: string; text: string }) => void;
  notify?: (s: KindNotice) => void;
}): Promise<boolean> {
  const notify = args.notify ?? snack;
  if (args.store.readOnly) return false;
  const cur = args.store.getTask(args.id);
  if (!cur || cur.deleted_at || cur.do_unit !== 'day' || !cur.do_date) return false;
  const evMod = await preloadKindSwitch();
  if (!evMod) { notify({ text: KIND_OFFLINE_TEXT }); return false; }
  const fresh = args.store.getTask(args.id);
  if (!fresh || fresh.deleted_at || fresh.do_unit !== 'day' || !fresh.do_date) return false;
  // Another device made it a 할 일 (maybe with a 마감) while the 끝 was being picked: an end would make it an 일정 again.
  if (!evMod.eventMarker(fresh.ext)) { notify({ text: evMod.KIND_STALE_TEXT }); return false; }
  if (args.end !== null && !isValidEventEndDay(fresh.do_date, args.end, evMod.EVENT_SPAN_LIMIT)) return false;
  const op = evMod.kindOp(fresh, 'event', { opId: newOpId(), at: Date.now() }, args.end ?? undefined);
  const text = args.end ? '기간을 ' + eventSpanText(fresh.do_date, args.end) + '로 정했어요' : '하루 일정으로 바꿨어요';
  try {
    await args.store.commitOps([op]);
  } catch {
    notify({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    return false;
  }
  args.onCommitted?.({ firstOpId: op.opId, text });
  notify({ text, undo: { firstOpId: op.opId } });
  return true;
}

/**
 * P1-4: a 여러 날 일정's start moved in the 언제 창 keeps its length (the end moves with it), in one command: the move, then
 * the kind with the new end (SQL reads the ops in order, so the end is checked against the new start). 날짜 빼기 drops the
 * end. 되돌리기 takes both back together.
 */
export async function commitEventStart(args: {
  store: TuStore;
  id: string;
  to: { do_unit: 'day'; do_date: string } | { do_unit: 'none'; do_date: null };
  notify?: (s: KindNotice) => void;
}): Promise<boolean> {
  const notify = args.notify ?? snack;
  if (args.store.readOnly) return false;
  const evMod = await preloadKindSwitch();
  if (!evMod) { notify({ text: KIND_OFFLINE_TEXT }); return false; }
  const row = args.store.getTask(args.id);
  const end = row && evMod.eventMarker(row.ext)?.end;
  if (!row || row.deleted_at || !end) return false;
  const days = row.do_unit === 'day' && row.do_date && end > row.do_date
    ? Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(row.do_date + 'T00:00:00Z')) / 86400000) : 0;
  const nextEnd = args.to.do_unit === 'day' && days > 0 ? addDays(args.to.do_date, days) : undefined;
  const at = Date.now();
  const ops: TuOp[] = [
    { kind: 'task.move', id: row.id, opId: newOpId(), at, base: row.seq, to: { ...args.to, do_time: args.to.do_unit === 'day' ? row.do_time : null },
      sort_key: row.sort_key, today: localToday() } as TuOp,
    evMod.kindOp(row, 'event', { opId: newOpId(), at }, nextEnd),
  ];
  try {
    await args.store.commitOps(ops);
  } catch {
    notify({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    return false;
  }
  notify({ text: nextEnd ? '기간을 ' + eventSpanText(args.to.do_date!, nextEnd) + '로 옮겼어요' : '날짜를 뺐어요 · 소제목이 됐어요', undo: { firstOpId: ops[0].opId } });
  return true;
}

// Native date controls zero-pad a single digit before the user has finished the segment.
// A leading zero clears the native value until the next key. Larger digits (e.g. day 5)
// complete the segment on their own because no second digit would fit.
type DueEdit = { digits: string; before: string };
function incompleteDuePart(edit: DueEdit, value: string) {
  if (!edit.before && edit.digits.at(-2) === '0') return false;
  const key = edit.digits.at(-1);
  const day = value.slice(8), month = value.slice(5, 7);
  return (day !== edit.before.slice(8) && day === '0' + key && Number(day) <= 3)
    || (month !== edit.before.slice(5, 7) && month === '01' && key === '1');
}

const chip = (c: WhenChip) => (
  <button
    key={c.key}
    type="button"
    className={w.chip}
    aria-pressed={c.on ? 'true' : 'false'}
    data-when-chip={c.key}
    disabled={c.disabled}
    onClick={c.run}
  >
    {c.label}
  </button>
);

/** Prefer whole hours, keeping the familiar 15:00 shortcut only when the task still fits there. */
export function suggestedTimes(free: readonly number[]): string[] {
  const hours = free.filter(m => m % 60 === 0);
  const picks = hours.length ? hours.slice(0, 3) : free.slice(0, 3);
  if (hours.indexOf(900) >= 3) picks[2] = 900;
  return picks.map(minutesClock);
}

/** Up to 3 quick time chips; if the task already has a time not in the free list, include it in chronological order. */
export function timeChipList(free: readonly number[], current: string | null): string[] {
  const base = suggestedTimes(free);
  const list = [...base];
  if (current && !list.includes(current)) {
    list.splice(0, 1, current);
    list.sort((a, b) => a.localeCompare(b));
  }
  return list;
}

function TimeChoices({ times, current, disabled, choose }: { times: readonly string[]; disabled?: boolean; current?: string | null; choose: (t: string) => void }) {
  return times.length ? (
    <>{times.map(t => chip({ key: t, label: t, on: current === t, disabled, run: () => choose(t) }))}</>
  ) : (
    <span className={w.note}>남은 빈 시간이 없어요</span>
  );
}

export type WhenCalendarConfig = {
  today: string;
  selectedDay: string | null;
  allowPast: boolean;
  maxDay?: string | null;
  extraChips?: readonly CalendarExtraChip[];
  onPickDay: (day: string) => void;
};

export type WhenDirectTimeConfig = {
  frequent: readonly FrequentTimeSlot[];
  spans: readonly TimedSpan[];
  durationMin: number;
  selfTaskId?: string | null;
  selfSpanId?: string | null;
};

/** Pure sync helper for WhenSheet's uncontrolled native date input (fold-in (a)). */
export function syncDueInputValue(
  input: { value: string } | null,
  savedValue: string,
  prevSavedValue: string,
  editing: boolean,
): { clearEdit: boolean; synced: boolean } {
  const storeChanged = savedValue !== prevSavedValue;
  if (input && (storeChanged || !editing) && input.value !== savedValue) {
    input.value = savedValue;
    return { clearEdit: storeChanged, synced: true };
  }
  return { clearEdit: storeChanged, synced: false };
}

/** Commits a deadline change and restores the saved input value if the save rejects or returns false. */
export async function applyDueCommit(
  setDue: (next: string | null) => Promise<boolean | void> | boolean | void,
  next: string | null,
  getSaved: () => string,
  getInput: () => { value: string } | null,
  isCurrent: () => boolean,
): Promise<boolean> {
  const revert = () => {
    if (!isCurrent()) return;
    const input = getInput();
    if (input) input.value = getSaved();
  };
  try {
    const res = await setDue(next);
    if (res === false) {
      revert();
      return false;
    }
    return true;
  } catch {
    revert();
    return false;
  }
}

export function WhenSheet({
  title,
  kind,
  scopePicker,
  hideDates,
  scope,
  close,
  dates,
  dateHeading,
  eventDatesFirst = false,
  eventEnd: eventEndProp,
  calendar,
  dateNote,
  dateAction,
  confirmDates,
  time,
  timeNote,
  timeHeading,
  allDayTime = false,
  quickTimes,
  directTime,
  alarm,
  due,
  more,
  kindSwitch,
  part,
  block,
  initialOwnOpen = false,
  initialMoreTimeOpen = false,
  initialTypeTimeOpen = false,
  initialMonthOpen = false,
  initialEndOpen = false,
}: {
  title: string;
  kind: string;
  scopePicker?: ReactNode;
  hideDates?: boolean;
  /** A repeat round: what a change here touches, and 원래대로 when this round differs. */
  scope?: { text: string; restore?: () => void };
  close: () => void;
  /** Legacy date chips (e.g. RepeatRowV4) when `calendar` is not passed. */
  dates: readonly WhenChip[];
  /** Heading for the date section ('날짜' for tasks, '시작' for an 일정). */
  dateHeading?: string;
  /** For an 일정: show 시작 → 끝 → 시간 in mockup v3.3 section 6 order. */
  eventDatesFirst?: boolean;
  /** For a day 일정: 끝 section (같은 날 / end chip / 달력 ›). */
  eventEnd?: {
    startDay: string;
    value: string | null;
    /** A stored end that is not after the start (an older app moved it): nothing reads as chosen; 같은 날 clears it. */
    stale?: boolean;
    disabled?: boolean;
    set: (end: string | null) => Promise<boolean | void> | boolean | void;
  };
  /** r4-calendar-same-place: shared 2-week calendar with 오늘·내일 chips above and in-place month calendar. */
  calendar?: WhenCalendarConfig;
  /** Said under the date section (a round follows its repeat; a task follows its 기준 날; an 일정 becomes 소제목). */
  dateNote?: string;
  /** A link after the note ([날짜 고정]). */
  dateAction?: { label: string; run: () => void };
  confirmDates?: boolean;
  /** null: the row cannot take a time where it is (a week or month row); the line says why. */
  time: { value: string | null; choose: (t: string | null) => void; disabled?: boolean } | { note: string };
  /** Extra note under the time chips (e.g., extra timetable blocks). */
  timeNote?: string;
  /** Heading for the time section ('오늘 빈 시간' / '빈 시간' / '시간'). */
  timeHeading?: string;
  /** For an 일정: show '하루 종일' chip in the time row instead of '시간 빼기'. */
  allDayTime?: boolean;
  /** Suggested time chips (from free slots); falls back to WHEN_TIMES. */
  quickTimes?: readonly string[];
  /** r1-direct-time: frequent times + live day spans for the '직접' disclosure. */
  directTime?: WhenDirectTimeConfig;
  alarm?: { text: string; clearNote?: string; toggle?: { on: boolean; run: () => void } } | null;
  /** 마감; undefined: this row has none to set (a repeat round). Returns false/rejected Promise on failure so input reverts. */
  due?: { value: string | null; set: (d: string | null) => Promise<boolean | void> | boolean | void };
  more?: readonly WhenChip[];
  /** Last section ('종류'): quiet link button to switch 할 일 ↔ 일정. Omitted for 기준 날, read-only, or switch off. */
  kindSwitch?: { label: string; disabled?: boolean; run: () => void;
    /** The switch just made here: what it did and its 되돌리기, on the first tap (event-fix P1-3). */
    done?: { text: string; sub?: string; undo: () => void } };
  /** A timetable slot keeps its day. The choices exclude its current start and respect its length. */
  block?: { times: readonly string[]; adjustments: ReactNode };
  /** 'due': opened from the red ~M/D, so the 마감 line is open and in view. */
  part?: WhenTarget['part'];
  /** Test hooks for initial disclosure state. */
  initialOwnOpen?: boolean;
  initialMoreTimeOpen?: boolean;
  initialTypeTimeOpen?: boolean;
  initialMonthOpen?: boolean;
  initialEndOpen?: boolean;
}) {
  const [own, setOwn] = useState(initialOwnOpen);
  const [endOpen, setEndOpen] = useState(initialEndOpen);
  const defaultEndMonth = ((eventEndProp?.value ?? eventEndProp?.startDay) ?? '2026-01-01').slice(0, 7) + '-01';
  const [endMonth, setEndMonth] = useState(defaultEndMonth);
  const hasEventEnd = !!eventEndProp;
  useEffect(() => {
    if (!hasEventEnd) setEndOpen(false);
  }, [hasEventEnd]);
  const [dueOpen, setDueOpen] = useState(part === 'due' || (part !== 'today' && !!due?.value));
  const dueRef = useRef<HTMLDivElement>(null);
  const dueInputRef = useRef<HTMLInputElement>(null);
  const dueEdit = useRef<DueEdit | null>(null);
  const dueValue = due?.value ?? '';
  const dueSavedRef = useRef(dueValue);
  dueSavedRef.current = dueValue;
  const prevDueRef = useRef(dueValue);
  const dueSaveSeq = useRef(0);

  // Fold-in (a): re-sync the deadline input whenever the store's due_date changes while the sheet is open.
  useEffect(() => {
    const res = syncDueInputValue(dueInputRef.current, dueValue, prevDueRef.current, !!dueEdit.current);
    const storeChanged = dueValue !== prevDueRef.current;
    prevDueRef.current = dueValue;
    if (res.clearEdit) dueEdit.current = null;
    if (storeChanged && dueValue) setDueOpen(true);
  }, [dueValue, dueOpen]);

  useEffect(() => {
    if (part !== 'due') return;
    const el = dueRef.current;
    el?.scrollIntoView({ block: 'nearest' });
    el?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
  }, [part]);

  const commitDue = (next: string | null, closeOnSuccess = false) => {
    if (!due) return;
    const seq = ++dueSaveSeq.current;
    void applyDueCommit(
      due.set,
      next,
      () => dueSavedRef.current,
      () => dueInputRef.current,
      () => dueSaveSeq.current === seq,
    ).then(ok => {
      if (!ok && dueSaveSeq.current === seq) dueEdit.current = null;
      if (ok && closeOnSuccess && dueSaveSeq.current === seq) setDueOpen(false);
    });
  };

  const timeLine = 'choose' in time ? time : null;
  const heading = timeHeading ?? (block ? '빈 시간' : '시간');
  const shownTimes: readonly string[] = block ? block.times : quickTimes ?? (scopePicker ? ['08:30', '09:30', '19:00'] : WHEN_TIMES);

  // Unified order (r2 + r4): 시간 (with '시간 빼기' right of the heading) → 날짜 → 알림 → 마감 → 더 → 종류.
  // For an 일정 (eventDatesFirst): 시작 → 끝 → 시간(하루 종일) → 알림 → 종류.
  const timeSection = (
    <div className={w.sec} data-when-section="time">
      <div className={w.secHead}>
        <span className={w.head}>{heading}</span>
        {timeLine && timeLine.value && !block && !allDayTime && (
          <button
            type="button"
            className={w.link}
            data-when-chip="no-time"
            disabled={timeLine.disabled}
            onClick={() => timeLine.choose(null)}
          >
            시간 빼기
          </button>
        )}
      </div>
      {timeLine ? (
        <>
          <div className={w.chips}>
            {allDayTime && !block && (
              <button
                type="button"
                className={w.chip}
                data-when-chip="no-time"
                aria-pressed={!timeLine.value ? 'true' : 'false'}
                disabled={timeLine.disabled}
                onClick={() => { if (timeLine.value) timeLine.choose(null); }}
              >
                하루 종일
              </button>
            )}
            <TimeChoices times={shownTimes} disabled={timeLine.disabled} current={timeLine.value} choose={t => timeLine.choose(t)} />
            {!block && !quickTimes && timeLine.value && !shownTimes.includes(timeLine.value) &&
              chip({ key: 'now', disabled: timeLine.disabled, label: timeLine.value, on: true, run: () => setOwn(true) })}
            <button
              type="button"
              className={w.chip}
              data-when-chip="own"
              disabled={timeLine.disabled}
              aria-expanded={own}
              onClick={() => setOwn(o => !o)}
            >
              직접
            </button>
          </div>
          {own && !timeLine.disabled && directTime && (
            <DirectTimePicker
              {...directTime}
              currentValue={timeLine.value}
              initialMoreOpen={initialMoreTimeOpen}
              initialTypeOpen={initialTypeTimeOpen}
              onChoose={t => {
                setOwn(false);
                timeLine.choose(t);
              }}
            />
          )}
          {own && !timeLine.disabled && !directTime && (
            <form className={w.own} onSubmit={e => {
              e.preventDefault();
              const value = new FormData(e.currentTarget).get('time');
              if (typeof value === 'string' && /^\d\d:\d\d$/.test(value)) {
                setOwn(false);
                timeLine.choose(value);
              }
            }}>
              <input name="time" type="time" aria-label="시간 직접 적기" defaultValue={timeLine.value ?? ''} />
              <button type="submit" className={w.chip}>확인</button>
            </form>
          )}
          {timeNote && <p className={w.note} data-when-time-note="">{timeNote}</p>}
        </>
      ) : (
        <p className={w.note}>{'note' in time ? time.note : ''}</p>
      )}
    </div>
  );

  const dateSection = !block && !hideDates && (calendar || dates.length > 0 || dateNote) && (
    <div className={w.sec} data-when-section="date">
      <span className={w.head}>{dateHeading ?? '날짜'}</span>
      {calendar ? (
        <TwoWeekCalendar
          today={calendar.today}
          selectedDay={calendar.selectedDay}
          allowPast={calendar.allowPast}
          maxDay={calendar.maxDay}
          extraChips={calendar.extraChips}
          initialMonthOpen={initialMonthOpen}
          onPickDay={calendar.onPickDay}
        />
      ) : (
        dates.length > 0 && <div className={w.chips}>{dates.map(chip)}</div>
      )}
      {dateNote && (
        <p className={w.note} data-when-follow={dateAction ? '' : undefined}>
          {dateNote}
          {dateAction && (
            <button type="button" className={w.link} data-when-pin="" onClick={dateAction.run}>
              {dateAction.label}
            </button>
          )}
        </p>
      )}
    </div>
  );

  const endGrid = eventEndProp && endOpen ? monthGridDays(endMonth) : null;
  const endSection = eventEndProp && (
    <div className={w.sec} data-when-section="end">
      <span className={w.head}>끝</span>
      <div className={w.chips}>
        <button
          type="button"
          className={w.chip}
          data-when-chip="same-day"
          aria-pressed={!eventEndProp.value && !eventEndProp.stale ? 'true' : 'false'}
          disabled={eventEndProp.disabled}
          onClick={() => {
            setEndOpen(false);
            if (eventEndProp.value || eventEndProp.stale) void eventEndProp.set(null);
          }}
        >
          같은 날
        </button>
        {eventEndProp.value && (
          <button
            type="button"
            className={w.chip}
            data-when-chip="end-date"
            aria-pressed="true"
            disabled={eventEndProp.disabled}
            onClick={() => {
              setEndMonth(eventEndProp.value!.slice(0, 7) + '-01');
              setEndOpen(o => !o);
            }}
          >
            {formatEventEndChip(eventEndProp.value)}
          </button>
        )}
        <button
          type="button"
          className={w.chip + ' ' + w.endPick}
          data-when-chip="end-pick"
          aria-expanded={endOpen}
          disabled={eventEndProp.disabled}
          onClick={() => {
            setEndMonth((eventEndProp.value ?? eventEndProp.startDay).slice(0, 7) + '-01');
            setEndOpen(o => !o);
          }}
        >
          달력 ›
        </button>
      </div>
      {endOpen && endGrid && (
        <div className={w.endCal} data-when-end-cal="">
          <div className={w.endMonHead}>
            <button
              type="button"
              className={w.endMonNav}
              aria-label="지난달 보기"
              onClick={() => setEndMonth(m => shiftMonthStart(m, -1))}
            >
              ‹
            </button>
            <b data-when-end-month="">{endGrid.label}</b>
            <button
              type="button"
              className={w.endMonNav}
              aria-label="다음 달 보기"
              onClick={() => setEndMonth(m => shiftMonthStart(m, 1))}
            >
              ›
            </button>
          </div>
          <div className={w.endGrid} role="group" aria-label={endGrid.label + ' 끝 날짜 달력'}>
            {WEEKDAYS.map(wd => (
              <span key={wd} className={w.endWd} aria-hidden="true">
                {wd}
              </span>
            ))}
            {Array.from({ length: endGrid.leadingBlanks }, (_, i) => (
              <span key={'eb' + i} aria-hidden="true" />
            ))}
            {endGrid.days.map(d => {
              const off = !!eventEndProp.disabled || !isValidEventEndDay(eventEndProp.startDay, d);
              return (
                <button
                  key={d}
                  type="button"
                  className={w.endDay}
                  data-when-end-day={d}
                  aria-label={calendarDayAria(d)}
                  aria-pressed={eventEndProp.value === d ? 'true' : 'false'}
                  disabled={off}
                  onClick={() => {
                    if (off) return;
                    setEndOpen(false);
                    void eventEndProp.set(d);
                  }}
                >
                  {Number(d.slice(8, 10))}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  const repeat = more?.find(c => c.key === 'repeat');
  const otherMore = more?.filter(c => c !== repeat) ?? [];

  return (
    <D4Sheet title={title + ' · 언제'} label={title + ' 언제'} close={close}>
      {/* Focusing the first field scrolls Chromium's date editor into view even with preventScroll.
          Only an explicit deadline tap should open this sheet below the time controls. */}
      <div className={w.box} data-when-sheet={part ?? ''} tabIndex={-1} data-sheet-start={part === 'due' ? undefined : ''}>
        <p className={w.kind}>{kind}</p>
        {scopePicker}
        {scope && (
          <p className={w.scope} data-when-scope="">
            {scope.text}
            {scope.restore && (
              <button type="button" className={w.link} data-when-restore="" onClick={scope.restore}>
                원래대로
              </button>
            )}
          </p>
        )}

        {eventDatesFirst ? (
          <>
            {dateSection}
            {endSection}
            {timeSection}
          </>
        ) : (
          <>
            {timeSection}
            {dateSection}
            {endSection}
          </>
        )}

        {block && (
          <details className={w.extra}>
            <summary className={w.fold}>시간 세부 조절</summary>
            {block.adjustments}
          </details>
        )}

        {alarm && (
          <div className={w.sec} data-when-alarm="">
            <span className={w.head}>알림</span>
            <p className={w.line}>
              {alarm.text}
              {alarm.toggle && (
                <button
                  type="button"
                  className={w.link}
                  aria-pressed={alarm.toggle.on}
                  onClick={alarm.toggle.run}
                >
                  {alarm.toggle.on ? '끄기' : '켜기'}
                </button>
              )}
            </p>
            {alarm.clearNote && (
              <p className={w.note} data-when-alarm-clear-note="">
                {alarm.clearNote}
              </p>
            )}
          </div>
        )}

        {due && (
          <button
            type="button"
            className={w.fold}
            data-when-chip="due"
            aria-expanded={dueOpen}
            onClick={() => setDueOpen(o => !o)}
          >
            마감<span>{due.value ? slash(due.value) : '없음'}</span>
          </button>
        )}
        {due && dueOpen && <div ref={dueRef} className={w.sec} data-when-due="">
            <p className={w.line}>
              {/* WebKit may expose text. Chromium emits change for each digit, even a zero-padded partial year or day. */}
              <input
                ref={dueInputRef}
                type="date"
                aria-label="마감 날짜"
                min={MIN_DUE_DATE}
                max={MAX_DUE_DATE}
                defaultValue={due.value ?? ''}
                onPointerDown={() => { dueEdit.current = null; }}
                onKeyDown={e => {
                  if (e.currentTarget.type !== 'date' || e.nativeEvent.isComposing) return;
                  if (/^\d$/.test(e.key)) {
                    dueEdit.current = { digits: (dueEdit.current?.digits ?? '') + e.key, before: e.currentTarget.value };
                  } else if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    dueEdit.current = null;
                    e.currentTarget.value = dueSavedRef.current;
                  } else if (['ArrowUp', 'ArrowDown', 'Backspace', 'Delete'].includes(e.key)) {
                    dueEdit.current = null;
                  }
                }}
                onChange={e => {
                  const value = e.target.value;
                  if (!isTuDueDate(value)) return;
                  // Leave typed month/day changes local until confirmation so e.g. 03/15 is one undo step.
                  const edit = dueEdit.current;
                  if (edit && !edit.digits.endsWith(value.slice(0, 4)) && edit.digits !== value.replaceAll('-', '')) return;
                  dueEdit.current = null;
                  if (value !== dueSavedRef.current) commitDue(value);
                }}
                onBlur={e => {
                  const value = e.target.value, edit = dueEdit.current;
                  dueEdit.current = null;
                  if (!isTuDueDate(value) || (edit && incompleteDuePart(edit, value))) {
                    e.target.value = dueSavedRef.current;
                  } else if (edit && value !== dueSavedRef.current) {
                    commitDue(value);
                  }
                }}
              />
              {due.value && <span className={w.dueWord}>~{slash(due.value)}</span>}
              {due.value && (
                <button
                  type="button"
                  className={w.link}
                  data-when-due-clear=""
                  onClick={() => commitDue(null, true)}
                >
                  마감 빼기
                </button>
              )}
            </p>
          </div>
        }

        {repeat && (
          <details className={w.extra}>
            <summary className={w.fold}>반복</summary>
            <button type="button" className={w.link} data-when-chip="repeat" onClick={repeat.run}>
              자세히에서 반복 정하기 ›
            </button>
          </details>
        )}

        {otherMore.length > 0 && (
          <details className={w.extra}>
            <summary className={w.fold}>더 보기</summary>
            <div className={w.chips}>{otherMore.map(chip)}</div>
          </details>
        )}

        {kindSwitch && (
          <div className={w.kindSec} data-when-section="kind">
            <span className={w.head}>종류</span>
            <button
              type="button"
              className={w.link}
              data-when-chip="kind"
              disabled={kindSwitch.disabled}
              onClick={kindSwitch.run}
            >
              {kindSwitch.label}
            </button>
            {kindSwitch.done && (
              <p className={w.note} role="status" data-when-kind-done="">
                {kindSwitch.done.text}{kindSwitch.done.sub ? ' · ' + kindSwitch.done.sub : ''}
                <button type="button" className={w.link} data-when-kind-undo="" onClick={kindSwitch.done.undo}>되돌리기</button>
              </p>
            )}
          </div>
        )}

        <p className={w.foot}>
          {confirmDates ? '날짜를 바꾼 뒤 알림 줄에서 되돌릴 수 있어요.' : '✓ 고르는 즉시 저장돼요 · 알림 줄에서 되돌리기'}
        </p>
      </div>
    </D4Sheet>
  );
}

/**
 * The 언제 창 of a task or a 하위 할 일 (TaskActions opens it). Dates and times go through `move`
 * (TaskActions deliver → transferTasks: rule A for 하위 할 일, follow moves, 되돌리기); 마감 and 알림 as 자세히 writes them.
 */
export function TaskWhenSheet({
  store,
  id,
  part,
  close,
  move,
  detail,
  eventWrite = EVENT_ROW_WRITE,
  todayOverride,
  nowMinOverride,
  initialOwnOpen,
  initialMoreTimeOpen,
  initialTypeTimeOpen,
  initialMonthOpen,
  initialEndOpen,
}: {
  store: TuStore;
  id: string;
  part?: WhenTarget['part'];
  close: () => void;
  move: (when: NonNullable<Destination['when']>) => void;
  pick?: () => void;
  detail: () => void;
  /** Override for EVENT_ROW_WRITE (default EVENT_ROW_WRITE); tests pass false to check switch-off state. */
  eventWrite?: boolean;
  /** Optional test overrides for deterministic clock & disclosure tests. */
  todayOverride?: string;
  nowMinOverride?: number;
  initialOwnOpen?: boolean;
  initialMoreTimeOpen?: boolean;
  initialTypeTimeOpen?: boolean;
  initialMonthOpen?: boolean;
  initialEndOpen?: boolean;
}) {
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const getFolders = () => (typeof store.getFolders === 'function' ? store.getFolders() : EMPTY_FOLDERS);
  const getRepeats = () => (typeof store.getRepeats === 'function' ? store.getRepeats() : EMPTY_REPEATS);
  const getOccurrences = () => (typeof store.getOccurrences === 'function' ? store.getOccurrences() : EMPTY_OCCURRENCES);
  const getBlocks = () => (typeof store.getTimeBlocks === 'function' ? store.getTimeBlocks() : EMPTY_BLOCKS);
  const folders = useSyncExternalStore(store.subscribe, getFolders, getFolders);
  const repeats = useSyncExternalStore(store.subscribe, getRepeats, getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, getOccurrences, getOccurrences);
  const timeBlocks = useSyncExternalStore(store.subscribe, getBlocks, getBlocks);
  const kindBusy = useRef(false);
  // P1-3: the last switch's own 되돌리기, in the sheet (the workspace notice under it needs the sheet closed first).
  const [kindDone, setKindDone] = useState<{ firstOpId: string; text: string; sub?: string } | null>(null);
  const flows = useFlows();
  const task = tasks.find(t => t.id === id && !t.deleted_at);
  useEffect(() => { if (!task) close(); }, [task, close]);
  // P1-5: what a switch needs loads as the sheet opens (online, as a rule), so a switch made offline later finds it.
  useEffect(() => { if (eventWrite && !store.readOnly) void preloadKindSwitch(); }, [eventWrite, store]);

  const today = todayOverride ?? localToday();
  const nextWeek = addDays(startOfWeek(today), 7);
  const sub = !!task?.parent_id;
  const day = task && task.do_unit === 'day' ? task.do_date : null;
  const subPlace = task && sub ? subPlaceOf(task, tid => tasks.find(r => r.id === tid)) : null;
  const targetDay = day ?? (subPlace?.do_unit === 'day' && subPlace.do_date ? subPlace.do_date : today);
  const durationMin = blockDurationMinutes(readTaskDuration(task?.own_values));

  const paused = useMemo(() => pausedFolders(folders, flows?.imports ?? []), [folders, flows?.imports]);
  const liveTasks = useMemo(() => visibleTasks(tasks, paused), [tasks, paused]);

  const daySpans = useMemo(
    () => timedSpansOnDay({ tasks: liveTasks, timeBlocks, repeats, occurrences, paused, day: targetDay, today }),
    [liveTasks, timeBlocks, repeats, occurrences, paused, targetDay, today],
  );

  const nowMin = nowMinOverride ?? (() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); })();
  const free = useMemo(() => {
    if (!task) return { label: '', slots: [] as number[], more: [] as number[] };
    const timed = daySpans.map(s => ({
      key: s.id,
      title: s.title,
      folderId: null,
      startMin: s.startMin,
      durationInfo: { kind: 'duration' as const, minutes: s.minutes, raw: s.minutes + '분' },
      done: false,
      kind: 'task' as const,
      task,
    }));
    return freeSlotsFor(timed, targetDay, today, nowMin, durationMin, task.id);
  }, [daySpans, targetDay, today, nowMin, durationMin, task]);

  const frequent = useMemo(
    () => frequentTimes({ tasks, timeBlocks, today, nextFreeMin: free.more[0] ?? null }),
    [tasks, timeBlocks, today, free.more],
  );

  if (!task) return null;

  const ev = isEventRow(task);
  const baseDay = !sub && isBaseDay(task);
  const follows = followed(tasks, task);
  const confirmDates = I3_WEEK_PICK && baseDay && tasks.some(
    row => !row.deleted_at && row.id !== id && row.folder_id === task.folder_id
      && (readBase(row.own_values)?.id === id || readDueBase(row.own_values)?.id === id),
  );
  const on = (unit: string, date: string) => task.do_unit === unit && task.do_date === date;

  // Fold-in (a): returns Promise<boolean> so rejected writes restore the deadline input's saved value.
  const write = (op: TuOp, text: string): Promise<boolean> => {
    if (store.readOnly) return Promise.resolve(false);
    return store.commitOps([op]).then(
      () => {
        snack({ text, undo: { firstOpId: op.opId } });
        return true;
      },
      () => {
        snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
        return false;
      },
    );
  };
  const head = () => ({ id, opId: newOpId(), at: Date.now(), base: store.getTask(id)?.seq ?? task.seq });
  const accountOn = (store.getSettings?.() as { notifications?: { timed?: unknown } } | undefined)?.notifications?.timed !== false;
  const timed = !!day && !!task.do_time;
  const currentClock = day ? task.do_time?.slice(0, 5) ?? null : null;

  const extraBlocks = sub
    ? allTaskSlots(task, timeBlocks).filter(s => s.day >= today && s.kind === 'block')
    : [];
  const allSubPieces = sub ? allTaskSlots(task, timeBlocks).filter(s => s.day >= today) : [];
  const parent = sub ? tasks.find(t => t.id === task.parent_id && !t.deleted_at) : undefined;
  const parentName = parent ? (parent.title.trim() || '제목 없음') : null;

  const apply: typeof move = when => {
    close();
    move(when);
  };

  const canEditTime = !(sub && task.status !== 'open') && (task.do_unit === 'day' || task.do_unit === 'none');
  const timeProp = !canEditTime
    ? sub && allSubPieces.length > 0
      ? { note: '시간표에 잡아 둔 시간 ' + allSubPieces.map(s => minutesClock(s.start)).join(' · ') + ' · 시간표에서 바꿔요' }
      : { note: task.do_unit !== 'day' && task.do_unit !== 'none' ? '하루를 고르면 시간을 정할 수 있어요' : '끝낸 하위 할 일의 시간은 바꿀 수 없어요' }
    : {
        value: currentClock,
        choose: (t: string | null) => {
          if (t === null) {
            if (day) apply({ do_unit: 'day', do_date: day, do_time: null });
            return;
          }
          if (t === currentClock) { close(); return; }
          apply({ do_unit: 'day', do_date: targetDay, do_time: t });
        },
      };

  const extraNote = canEditTime && extraBlocks.length > 0
    ? '시간표에 잡아 둔 시간 ' + extraBlocks.map(s => minutesClock(s.start)).join(' · ') + ' · 시간표에서 바꿔요'
    : undefined;

  const quickTimes = canEditTime ? timeChipList(free.more, currentClock) : undefined;
  const timeHeading = ev ? '시간' : !currentClock && targetDay === today ? '오늘 빈 시간' : '시간';

  // P1-4: a 여러 날 일정 (an end stored) moves with its end; anything else moves as before.
  const storedEnd = ev && eventWrite ? (task.ext?.event as { end?: unknown } | undefined)?.end : undefined;
  const moveStart = (to: { do_unit: 'day'; do_date: string } | { do_unit: 'none'; do_date: null }) => {
    if (typeof storedEnd !== 'string') { apply(to); return; }
    close();
    void commitEventStart({ store, id, to });
  };
  const calendarExtraChips: CalendarExtraChip[] = [
    {
      key: 'none',
      label: sub ? '위 할 일 날짜 따르기' : '날짜 빼기',
      on: task.do_unit === 'none',
      run: () => moveStart({ do_unit: 'none', do_date: null }),
    },
  ];

  const alarmActive = timed && accountOn && !task.notify_off;
  const alarmProp = !timed
    ? null
    : !accountOn
      ? { text: ev ? '시각 있는 일정 알림이 꺼져 있어요' : '시각 있는 할 일 알림이 꺼져 있어요' }
      : {
          text: task.notify_off
            ? (ev ? '이 일정은 알리지 않아요' : '이 할 일은 알리지 않아요')
            : task.do_time!.slice(0, 5) + '에 맞춰 알려요',
          clearNote: alarmActive && canEditTime ? (ev ? '하루 종일로 바꾸면 알림도 꺼져요.' : '시간을 빼면 알림도 꺼져요.') : undefined,
          toggle: {
            on: !task.notify_off,
            run: () => {
              void write(
                { ...head(), kind: 'task.set', group: 'notify', value: { notify_off: !task.notify_off } },
                task.notify_off ? '알림을 켰어요' : (ev ? '이 일정의 알림을 껐어요' : '이 일의 알림을 껐어요'),
              );
            },
          },
        };

  const moreChips: WhenChip[] = sub || baseDay || ev
    ? []
    : [
        { key: 'repeat', label: '+ 반복 ›', run: () => { close(); detail(); } },
        ...(I3_WEEK_PICK && baseDay
          ? []
          : [{ key: 'next-week', label: '다음 주 안에', on: on('week', nextWeek), run: () => apply({ do_unit: 'week', do_date: nextWeek }) }]),
        ...(ev ? [] : [{ key: 'ongoing', label: '+ 며칠 계속 ›', run: () => { close(); detail(); } }]),
      ];

  const undoKind = () => {
    const done = kindDone;
    if (!done || store.readOnly) return;
    setKindDone(null);
    void store.undo({ firstOpId: done.firstOpId }).then(
      () => snack({ text: '되돌렸어요' }),
      () => snack({ text: '이 작업은 되돌릴 수 없습니다.' }),
    );
  };
  const canWriteEvent = eventWrite && !store.readOnly;
  const kindSwitch = !isBaseDay(task) && canWriteEvent
    ? {
        label: ev ? '할 일로 바꾸기' : '일정으로 바꾸기',
        done: kindDone ? { text: kindDone.text, sub: kindDone.sub, undo: undoKind } : undefined,
        run: () => {
          if (kindBusy.current) return;
          kindBusy.current = true;
          void commitKindSwitch({ store, id, toEvent: !ev, onCommitted: setKindDone }).finally(() => { kindBusy.current = false; });
        },
      }
    : undefined;
  const eventEndProp = ev && !baseDay && day && eventWrite
    ? {
        startDay: day,
        value: eventEnd(task),
        // An end an older app left on or before the start: neither 같은 날 nor a date is shown as chosen (P1-4).
        stale: typeof storedEnd === 'string' && !eventEnd(task),
        disabled: store.readOnly,
        set: (end: string | null) => {
          if (kindBusy.current) return Promise.resolve(false);
          kindBusy.current = true;
          return commitEventEnd({ store, id, end, onCommitted: setKindDone }).finally(() => { kindBusy.current = false; });
        },
      }
    : undefined;

  return (
    <WhenSheet
      title={task.title.trim() || '제목 없음'}
      kind={
        baseDay
          ? '기준 날'
          : ev
            ? sub
              ? '하위 일정'
              : '일정'
            : sub
              ? parentName
                ? '하위 할 일 · ' + parentName + ' 아래'
                : '하위 할 일'
              : '할 일'
      }
      close={close}
      part={!ev ? part : undefined}
      confirmDates={confirmDates}
      dates={[]}
      dateHeading={ev ? '시작' : undefined}
      eventDatesFirst={ev}
      eventEnd={eventEndProp}
      calendar={{
        today,
        selectedDay: day,
        allowPast: ev || task.status !== 'done',
        maxDay: flows?.limit(task) ?? null,
        extraChips: calendarExtraChips,
        onPickDay: picked => {
          if (on('day', picked)) {
            close();
            return;
          }
          moveStart({ do_unit: 'day', do_date: picked });
        },
      }}
      dateNote={[
        ev && !sub ? '날짜를 빼면 소제목이 돼요' : '',
        follows ? follows.words + ' · 따라가요' : '',
        confirmDates ? '날짜를 바꾸면 따라오는 할 일도 옮길지 물어요.' : '',
      ].filter(Boolean).join(' ')}
      dateAction={
        follows && !store.readOnly
          ? {
              label: '날짜 고정',
              run: () => {
                void write(
                  { ...head(), kind: 'task.set', group: 'extra', value: { own_values: withBase(task.own_values, null) } } as TuOp,
                  '날짜를 고정했어요 · 기준 날이 움직여도 그대로예요',
                );
              },
            }
          : undefined
      }
      time={timeProp}
      timeNote={extraNote}
      timeHeading={timeHeading}
      allDayTime={ev}
      quickTimes={quickTimes}
      directTime={{
        frequent,
        spans: daySpans,
        durationMin,
        selfTaskId: task.id,
      }}
      alarm={alarmProp}
      due={ev || baseDay || !dueAllowed(task) ? undefined : {
        value: task.due_date ?? null,
        set: d =>
          write(
            { ...head(), kind: 'task.set', group: 'due', value: { due_date: d } },
            d ? '마감을 ' + Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)) + '로 정했어요' : '마감을 뺐어요',
          ),
      }}
      more={moreChips}
      kindSwitch={kindSwitch}
      initialOwnOpen={initialOwnOpen}
      initialMoreTimeOpen={initialMoreTimeOpen}
      initialTypeTimeOpen={initialTypeTimeOpen}
      initialMonthOpen={initialMonthOpen}
      initialEndOpen={initialEndOpen}
    />
  );
}
