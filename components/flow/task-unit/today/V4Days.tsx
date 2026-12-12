'use client';
// today-v4 preview: today + 7 days (empty days as rows tapped to write), then collapsible month buckets (Future View v1.2).
// PC 오늘 맞춤 (11/27): PC matches the phone — no "+ 쓰기" text on empty days, no [날짜 고르기] on months (the row opens the calendar).
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactElement, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { isEventRow } from '../../../../lib/flow/task-unit/model/event-read';
import { blockKey, type TuDayBlock } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock, monthOf, periodStart, rootCount, todayPeriodLabel, type PeriodUnit, type TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import {
  activePhoneBucketMonth, bucketLabel, bucketOpenCount,
  dismissRepeatHint, emptyDayLabel, emptyWriteRowsShown, FOLD_SUMMARY_HEAD, foldSummaryParts, groupEmptyBuckets, periodFold, periodRangeLabel,
  phoneDateHeadLabel, planV4Rows, readOpenBuckets, readRepeatHintState, recordRepeatHintSeen, shouldShowRepeatHint,
  writeOpenBuckets, type V4Bucket, type V4Row,
} from '../../../../lib/flow/task-unit/compute/today-v4';
import {
  adjacentIndexByOrder, bucketEmptyNavHint, compareNodeOrder, decideNavKey, emptyDayNavHint, FOLDED_ROW_HINT,
  HEADER_BRIDGE_SELECTOR, isNavComposing, isNavHeadFocus, LINE_FIELD_SELECTOR, nextStopIndex, periodNavHint,
  sectionJumpIndex, sectionJumpIndexByOrder, TODAY_SPACER_HINT, type NavStop, type NavStopKind,
} from '../../../../lib/flow/task-unit/compute/keyboard-nav';
import { behindOverlay, landing, onEdge, spotsOf } from '../line/line-arrows';
import { repeatOnDList, tomorrowBar } from '../../../../lib/flow/task-unit/compute/today-d4';
import d4 from './TodayD4.module.css';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuTask, TuUnit } from '../../../../lib/flow/task-unit/model/types';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import type { BlockOptions, RenderBlock } from './DayBlock';
import v4 from './TuTodayV4.module.css';
import ogcss from './Ongoing.module.css';
import { revealLine } from './reveal';
import { useUndoWatch } from './undo-watch';
import { anchorScroll, heldRoom, markJump, scrollToDay, takeJump } from './scroll-anchor';
import { showDayPlan } from '../../../../lib/flow/task-unit/compute/wide-layout';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { StartLine, WriteAnywhere, waTop } from './write-anywhere';
import { PhoneCalendarSheet, type PhoneCalendarMode } from './PhoneCalendarSheet';

const WEEKDAY = '월화수목금토일';
/** Write target block key for a bucket's "N월 안에" block (both empty-bucket tap and "+ N월 안에 쓰기"). */
export function bucketMonthWriteKey(bucket: Pick<V4Bucket, 'month'>): string {
  return blockKey('month', bucket.month);
}
function layoutHasBlock(rows: readonly V4Row[], key: string): boolean {
  for (const r of rows) {
    if (r.key === key) return true;
    if (r.kind === 'bucket') {
      if (key === blockKey('month', r.month)) return true;
      if (key.startsWith('day/') && r.days.includes(key.slice(4))) return true;
      if (key.startsWith('week/') && r.weeks.includes(key.slice(5))) return true;
    }
  }
  return false;
}
type Props = {
  today: string; start: string; end: string; blocks: TaskBlocks; render: RenderBlock;
  repeats: readonly TuRepeat[]; occurrences: readonly TuOccurrence[]; paused: ReadonlySet<string>;
  memoDays: { has(day: string | null): boolean }; remainingToday: number;
  /** next4 r1 FIX (12/4): block keys holding a 하위 할 일 with its own date — such a day is not empty (SubDayRows shows it). */
  subDays?: ReadonlySet<string>;
  /** A day the screen was asked to show, kept out of an empty run so it can be scrolled to. */
  pinned?: string;
  /** Repeats decide which days show only up to here; later days show for tasks only. */
  repeatEnd: string;
  /** Set to a function that opens a block's write line (the + button uses it); with `folder`, that folder's own line there. */
  control?: MutableRefObject<((key: string, folder?: string) => void) | null>;
  /** Open tasks with no do-date (or another one) due this week / later this month, shown as 마감 in the folded row. */
  due?: { week: readonly TuTask[]; month: readonly TuTask[] };
  /** A day picked on the calendar (V10-11); n changes on every pick. An empty day from today on gets a write line. */
  temp?: { date: string; n: number } | null;
  /** next14 #11: a day jumped to from 찾기 or navigation — expands its collapsed month bucket without opening a write line. */
  reveal?: { day: string; n: number } | null;
  /** Called with the picked day when its write line closed with nothing written in it. */
  dropTemp?: (date: string) => void;

  dayOptions: (date: string) => Pick<BlockOptions, 'history' | 'before'>;
  /** D (11/23): "내일 반복 보기 ›" opens that day (its repeats are not listed). */
  openDay?: (date: string) => void;
  /** Future View v1.2: true on phone (shows date head, "다음 달까지 n개 ›", and calendar sheet). Defaults to true. */
  phone?: boolean;
  /** Current top visible day while scrolling (used for the phone date head label). */
  viewDay?: string;
  /** Month (YYYY-MM-01) of the bucket currently at the top of the scroll viewport, or null when a day row is at the top. */
  topBucket?: string | null;
  /** Optional portal host right under the top header on phone. */
  headHost?: HTMLElement | null;
  /** Called when a past date (< today) is chosen in the phone calendar sheet. */
  onJumpPast?: (date: string) => void;
  /** Today Tidy v1.3 (phone): opens 지난 날 보기 from the top row. */
  onOpenPast?: () => void;
  /** Today Tidy v1.3 (phone): scrolls back to today when "오늘로" is tapped in the top row. */
  onJumpToday?: () => void;
  /** Initial expanded bucket months (YYYY-MM-01) for tests; defaults to localStorage. */
  initialOpenBuckets?: readonly string[];
  /** Initial calendar sheet state for tests. */
  initialCalSheet?: { mode: PhoneCalendarMode; initial: string } | null;
  /** Initial temporary day block key (e.g. "day/2026-12-20") for tests. */
  initialTempKey?: string | null;
  /** Initial expanded empty-day dates for tests (phone B folding; resets on tab leave). */
  initialExpandedEmpty?: readonly string[];
  /** Initial expanded empty multi-month bucket groups for tests (resets on tab leave). */
  initialExpandedBucketGroups?: readonly (readonly string[])[];
  /** Initial chosen date being written (sim finding 8) for tests. */
  initialChosenDay?: string | null;
  /** Initial inline-write block key (e.g. "day/2026-11-26" or "day/2026-11-27") for tests. */
  initialInlineWriteKey?: string | null;
  /** Optional storage override for repeat-notice dismissal tests. */
  repeatHintStorage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Optional test hooks for today's done-fold state. */
  initialDoneOpen?: boolean;
  doneOpenStorage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** '하는 중' 1단계 (DECISIONS-NOW 11/27): phone renders open under today (body); PC renders collapsible right under today's date head (pc). */
  ongoing?: { count: number; body: ReactNode; pc?: ReactNode } | null;
  /** Tests: the folded row starts open. */
  initialFoldOpen?: boolean;
  /** today v5 (phone): a later day's head opens that day's screen (writing starts from + or a gap, not the head). */
  onDayScreen?: (date: string) => void;
  /** today v5 (phone): what follows today's 하는 중 section (the next Flow steps, moved out of the top). */
  todayAfter?: ReactNode;
  /** 오늘 화면 정리 2 — D4: the quiet end of today ('놓친 반복 N ›'): after the folded row on a phone, after todayAfter on PC. */
  todayEnd?: ReactNode;
};
const openRoots = (block: TuDayBlock) => block.unfiled.filter(l => !l.depth && l.task.status === 'open').length +
  block.folders.reduce((n, g) => n + g.lines.filter(l => !l.depth && l.task.status === 'open').length, 0);

type Anchor = { key: string; offset: number };
const SCROLLER = '[data-tu-scroll="days"]';
function rowRect(el: Element) {
  // A day block's wrapper has display: contents; measure its section.
  return (el.classList.contains(v4.blockWrap) ? el.firstElementChild ?? el : el).getBoundingClientRect();
}
/** The first rows visible at the top of the list, with their distance from the top edge. */
function visibleAnchors(): Anchor[] {
  const view = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>(SCROLLER);
  if (!view) return [];
  const top = view.getBoundingClientRect().top;
  const out: Anchor[] = [];
  for (const el of view.querySelectorAll<HTMLElement>(':scope > [data-v4-row]')) {
    const r = rowRect(el);
    if (r.bottom <= top + 1) continue;
    out.push({ key: el.dataset.v4Row!, offset: r.top - top });
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * The block that holds focus or an IME composition, as "key" or "key#blank" when it started in that block's write line.
 * It clears only after focus has left, the composition has ended and 300 ms have passed.
 */
function useLiveBlock() {
  const [live, setLive] = useState<string | null>(null);
  useEffect(() => {
    let composing: string | null = null, timer: ReturnType<typeof setTimeout> | undefined;
    // A line inside the list but outside any block (none today) still locks the list, as "list".
    // A focused block/period head button or nav stop is never "being written" and must not block collapsing.
    const keyOf = (el: EventTarget | Element | null) => !(el instanceof Element) || isNavHeadFocus(el) ? null
      : el.closest<HTMLElement>('[data-tu-v4-block]')?.dataset.tuV4Block ?? (el.closest(SCROLLER) && el.matches('textarea, input') ? 'list' : null);
    const isBlank = (el: EventTarget | Element | null) => el instanceof HTMLTextAreaElement && el.dataset.tuBlank === 'true';
    // Staying in the same block keeps the write-line mark it started with.
    const mark = (k: string, blank: boolean) => setLive(old => old && old.split('#')[0] === k ? (blank && !old.endsWith('#blank') ? k + '#blank' : old) : blank ? k + '#blank' : k);
    const settle = () => { clearTimeout(timer); timer = setTimeout(() => { if (composing) return; const k = keyOf(document.activeElement);
      setLive(old => !k ? null : old && old.split('#')[0] === k ? old : k); }, 300); };
    const focus = (e: FocusEvent) => {
      const k = keyOf(e.target);
      if (k) { clearTimeout(timer); mark(k, isBlank(e.target)); }
      else if (!composing && isNavHeadFocus(e.target)) { clearTimeout(timer); setLive(null); }
      else settle();
    };
    const begin = (e: CompositionEvent) => { composing = keyOf(e.target); if (composing) { clearTimeout(timer); mark(composing, isBlank(e.target)); } };
    const end = () => { composing = null; settle(); };
    document.addEventListener('focusin', focus, true); document.addEventListener('focusout', settle, true);
    document.addEventListener('compositionstart', begin, true); document.addEventListener('compositionend', end, true);
    return () => { clearTimeout(timer); document.removeEventListener('focusin', focus, true); document.removeEventListener('focusout', settle, true);
      document.removeEventListener('compositionstart', begin, true); document.removeEventListener('compositionend', end, true); };
  }, []);
  return live;
}
/**
 * After scrolling stops, a header caught mid-push (or a band showing above a header) is finished by the shorter way,
 * at most one header height, so the topmost day's header ends fully visible under the top bar. Skipped while writing.
 */
function useSettledHeader() {
  useEffect(() => {
    const view = document.querySelector<HTMLElement>(SCROLLER);
    if (!view) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fix = () => {
      if (document.activeElement instanceof HTMLTextAreaElement && view.contains(document.activeElement)) return;
      const top = view.getBoundingClientRect().top;
      const sec = [...view.querySelectorAll<HTMLElement>(':scope > [data-tu-v4-block] > section')].find(s => s.getBoundingClientRect().bottom > top + 0.5);
      const h = sec?.querySelector<HTMLElement>(':scope > h2');
      // 머리 3단계 v2 (12/5): only level-1 heads stick now; a date head that scrolls away has nothing to finish.
      if (!sec || !h || getComputedStyle(h).position !== 'sticky') return;
      const sr = sec.getBoundingClientRect(), hr = h.getBoundingClientRect();
      if (sr.top > top + 0.5) return; // a fold, month or slim row is at the top
      const band = parseFloat(getComputedStyle(h).borderTopWidth) || 0, textTop = hr.top + band - top;
      // Pushed up by the next day: go back by the overshoot, or on to the next row, whichever is shorter.
      // A band above the header (section top at or above the edge): hide it.
      let delta = 0;
      if (textTop < -0.5) { const forward = sr.bottom - top; delta = -textTop <= forward ? textTop : forward; }
      else if (textTop > 0.5 && textTop <= band + 0.5 && sr.top <= top + 0.5) delta = textTop;
      if (Math.abs(delta) >= 1) view.scrollBy({ top: delta, behavior: 'smooth' });
    };
    const native = 'onscrollend' in window;
    const later = () => { clearTimeout(timer); timer = setTimeout(fix, 160); };
    if (native) view.addEventListener('scrollend', fix); else view.addEventListener('scroll', later, { passive: true });
    return () => { clearTimeout(timer); view.removeEventListener('scrollend', fix); view.removeEventListener('scroll', later); };
  }, []);
}
export function V4Days({
  today, start: requestedStart, end: requestedEnd, repeatEnd, blocks, render, repeats, occurrences, paused, memoDays, subDays,
  remainingToday, dayOptions, pinned, control, due, temp, reveal, dropTemp, openDay,
  phone = true, viewDay, topBucket, headHost, onJumpPast, onJumpToday,
  initialOpenBuckets, initialCalSheet = null, initialTempKey = null, initialExpandedEmpty, initialExpandedBucketGroups, initialChosenDay = null, initialInlineWriteKey = null,
  repeatHintStorage, initialDoneOpen, doneOpenStorage, ongoing = null, initialFoldOpen = false, onDayScreen, todayAfter = null, todayEnd = null,
}: Props) {
  // Today and tomorrow are always in the list, even after a jump to a far earlier day.
  const end = requestedEnd < addDays(today, 1) ? addDays(today, 1) : requestedEnd;
  // A block that holds focus or an active IME composition is "live". Nothing (midnight, a closing write line, a moving
  // list start) may unmount, re-key or hide its lines until focus leaves and the composition has ended and settled.
  const liveMark = useLiveBlock(), live = liveMark?.split('#')[0] ?? null, liveBlank = liveMark?.endsWith('#blank') ? live : null;
  // 기록 종류 v3 (총괄 11/25): a snack 되돌리기 the server kept from happening says so (undo-watch; the day block carries the store).
  useUndoWatch(render(getBlock(blocks, 'day', today), {}));
  const liveDay = live?.startsWith('day/') ? live.slice(4) : null;
  const start = liveDay && liveDay < requestedStart ? liveDay : requestedStart;
  const [writing, setWriting] = useState<string | null>(initialInlineWriteKey);
  // Keyboard nav: block key currently being written in place on an originally-empty row or today spacer (keeps list height).
  const [inlineWriteKey, setInlineWriteKey] = useState<string | null>(initialInlineWriteKey);
  const inlineWriteLineIdRef = useRef<string | null>(null);
  // The picked empty day shown with a temporary header (V10-11), as its block key.
  const [tempKey, setTempKey] = useState<string | null>(initialTempKey);
  // 머리 3단계 v2: later periods ('다음 주 안에') fold to one row; the ones opened here (this visit only).
  const [openPeriods, setOpenPeriods] = useState<ReadonlySet<string>>(() => new Set());
  // Today Tidy v1.3 (sim finding 8): the date chosen from a sheet while actively writing on it.
  const [chosenDay, setChosenDay] = useState<string | null>(initialChosenDay);
  // Today Tidy v1.3 (B): expanded empty-day runs; lives in component state only so leaving the tab re-folds them.
  const [expandedEmpty, setExpandedEmpty] = useState<ReadonlySet<string>>(() => new Set(initialExpandedEmpty ?? []));
  const expandEmptyRun = useCallback((dates: readonly string[]) => {
    setExpandedEmpty(old => {
      const next = new Set(old);
      for (const d of dates) next.add(d);
      return next;
    });
  }, []);
  const collapseEmptyRun = useCallback((dates: readonly string[]) => {
    setExpandedEmpty(old => {
      const next = new Set(old);
      for (const d of dates) {
        const k = blockKey('day', d);
        if (k === writing || k === live) continue;
        next.delete(d);
      }
      return next;
    });
  }, [writing, live]);
  // Keyboard nav: expanded multi-month empty bucket groups (maps each expanded month to its group's months list).
  const [expandedBucketGroupMap, setExpandedBucketGroupMap] = useState<ReadonlyMap<string, readonly string[]>>(() => {
    const map = new Map<string, readonly string[]>();
    for (const group of initialExpandedBucketGroups ?? []) {
      const months = [...group];
      for (const m of months) map.set(m, months);
    }
    return map;
  });
  const expandBucketGroup = useCallback((months: readonly string[]) => {
    if (!months.length) return;
    setExpandedBucketGroupMap(old => {
      const next = new Map(old);
      const copy = [...months];
      for (const m of copy) next.set(m, copy);
      return next;
    });
  }, []);
  const collapseBucketGroup = useCallback((month: string) => {
    setExpandedBucketGroupMap(old => {
      const group = old.get(month);
      if (!group) return old;
      const next = new Map(old);
      for (const m of group) {
        const k = blockKey('month', m);
        if (k === writing || k === live) continue;
        next.delete(m);
      }
      return next;
    });
  }, [writing, live]);
  // Future View v1.2: expanded month buckets (YYYY-MM-01), kept on this device only via localStorage.
  const [openBuckets, setOpenBuckets] = useState<ReadonlySet<string>>(() => {
    const base = initialOpenBuckets ? new Set(initialOpenBuckets) : readOpenBuckets(typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (reveal && reveal.day >= addDays(today, 8)) base.add(monthOf(reveal.day));
    return base;
  });
  const setBucketOpen = useCallback((month: string, open: boolean) => {
    setOpenBuckets(old => {
      if (old.has(month) === open) return old;
      const next = new Set(old);
      if (open) next.add(month); else next.delete(month);
      writeOpenBuckets(typeof localStorage !== 'undefined' ? localStorage : undefined, next);
      return next;
    });
  }, []);
  // Future View v1.2: calendar sheet opened from the phone date head or a bucket's [날짜 고르기].
  const [calSheet, setCalSheet] = useState<{ mode: PhoneCalendarMode; initial: string } | null>(initialCalSheet);
  // This week / this month: one folded row above today (V10-1), opened in place (V10-4).
  const [foldOpen, setFoldOpen] = useState(initialFoldOpen);
  const weekKey = blockKey('week', periodStart('week', today)), monthKey = blockKey('month', periodStart('month', today));
  // 오늘 화면 정리 2 — D3: this year's 올해 안에 tasks join the folded row when there are any.
  const yearKey = blockKey('year', periodStart('year', today));
  const projFrom = [start, periodStart('week', today), periodStart('month', today)].sort()[0];
  // Repeat rows decide whether a day or period has anything to show; counts use open rows only.
  const repeatRows = useMemo(() => {
    const all = new Map<string, number>(), open = new Map<string, number>();
    for (const row of projectRepeats(repeats, occurrences, projFrom, repeatEnd < end ? repeatEnd : end, today)) {
      if (row.repeat.folder_id && paused.has(row.repeat.folder_id)) continue;
      // D (11/23): only the occurrences due now are listed (a 매주/매달 안에 one for its whole week or month); later
      // ones stay on the calendar.
      if (!repeatOnDList(row.day, today, row.unit)) continue;
      const key = blockKey(row.unit, row.day);
      all.set(key, (all.get(key) ?? 0) + 1);
      if (row.status === 'open') open.set(key, (open.get(key) ?? 0) + 1);
    }
    return { all, open };
  }, [repeats, occurrences, projFrom, end, repeatEnd, today, paused]);
  const laterRepeats = useMemo(() => {
    const tomorrow = addDays(today, 1);
    let tomorrowCount = 0, any = false;
    for (const row of projectRepeats(repeats, occurrences, tomorrow, addDays(today, 7), today)) {
      if (row.repeat.folder_id && paused.has(row.repeat.folder_id)) continue;
      any = true;
      if (row.day === tomorrow && row.unit === 'day' && row.status === 'open') tomorrowCount++;
    }
    return { tomorrow: tomorrowCount, any };
  }, [repeats, occurrences, today, paused]);
  // Repeat notice: visible until dismissed once (persisted on this device) or for the first 3 days.
  // Evaluated once on mount (never changes on scroll); dismissing hides in place without changing list height until next mount/tab open.
  const hintStorage = repeatHintStorage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  const [repeatHintAllowed] = useState(() => shouldShowRepeatHint(readRepeatHintState(hintStorage), today));
  const [repeatHintDismissed, setRepeatHintDismissed] = useState(false);
  useEffect(() => {
    if (repeatHintAllowed && laterRepeats.any) recordRepeatHintSeen(hintStorage, today);
    // Record first-seen day once per mount when shown; never triggers a height change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repeatHintAllowed, laterRepeats.any]);
  // ---- One writing lock for the whole list (QA2 principle A) ----
  // The list's structure (which rows exist, their keys and order, which day is today, the folded row and its buckets
  // and due rows) is computed here as one layout. While any line in the list has focus or an IME composition
  // (and for 300 ms after both end), the last layout computed before writing began is used as it is, so nothing
  // the person is writing in is unmounted, re-keyed or moved: midnight, a save landing, a task leaving a period, a
  // due row changing date. It is recomputed once, when writing ends.
  const rowsNow = useMemo(() => {
    const has = (unit: TuUnit, date: string) => rootCount(getBlock(blocks, unit, date)) > 0 || repeatRows.all.has(blockKey(unit, date)) ||
      !!subDays?.has(blockKey(unit, date)) || writing === blockKey(unit, date) || live === blockKey(unit, date) || tempKey === blockKey(unit, date) || (unit === 'day' && (date === pinned || memoDays.has(date)));
    // Extend end to cover any day or month currently being written, temporarily opened, or pinned (e.g. a far date picked on the calendar sheet).
    let scanEnd = end;
    for (const candidate of [writing?.slice(writing.indexOf('/') + 1), live?.slice(live.indexOf('/') + 1), tempKey?.slice(tempKey.indexOf('/') + 1), pinned]) {
      if (candidate && /^\d{4}-\d{2}-\d{2}$/.test(candidate) && candidate > scanEnd) scanEnd = candidate;
    }
    return planV4Rows({ start, end: scanEnd, today, dayHasContent: date => has('day', date), periodHasContent: (unit, date) => has(unit, date), buckets: true, foldEmpty: phone });
  }, [blocks, repeatRows, subDays, writing, live, tempKey, pinned, memoDays, start, end, today, phone]);
  const layoutNow = useMemo<Layout>(() => {
    const roots = (key: string) => { const unit = key.slice(0, key.indexOf('/')) as PeriodUnit, block = getBlock(blocks, unit, key.slice(key.indexOf('/') + 1));
      const lines = block.unfiled.concat(block.folders.flatMap(g => g.lines)).filter(l => !l.depth);
      // 일정 줄 2a: an 일정 keeps its period shown (all) but is never open or done work.
      const counted = lines.filter(l => !isEventRow(l.task));
      return { open: counted.filter(l => l.task.status === 'open').length + (repeatRows.open.get(key) ?? 0), all: lines.length + (repeatRows.all.get(key) ?? 0),
        done: counted.filter(l => l.task.status === 'done').length }; };
    const none = { open: 0, all: 0, done: 0 }, yearRoots = roots(yearKey);
    const yearShown = yearRoots.all > 0 || writing === yearKey || live === yearKey;
    const foldKeys = [weekKey, monthKey, ...(yearShown ? [yearKey] : [])].filter(k => !rowsNow.some(r => r.key === k));
    const w = foldKeys.includes(weekKey) ? roots(weekKey) : none, m = foldKeys.includes(monthKey) ? roots(monthKey) : none;
    const y = foldKeys.includes(yearKey) ? yearRoots : none;
    const entry = (row: TuTask): DueEntry => ({ id: row.id, unit: row.do_unit, date: row.do_date, folderId: row.folder_id, task: row });
    const dueWeek = (due?.week ?? []).map(entry), dueMonth = (due?.month ?? []).map(entry);
    // Shown when the periods hold anything, done tasks included (nothing production lists may become unreachable),
    // or while actively writing into this week / this month from the bucket sheet.
    const foldWriting = writing === weekKey || live === weekKey || writing === monthKey || live === monthKey || writing === yearKey || live === yearKey;
    const periodTasks = !!periodFold(w.all + dueWeek.length, m.all + dueMonth.length) || y.all > 0;
    const fold = periodTasks
      ? { week: w.open + dueWeek.length, month: m.open + dueMonth.length, year: y.open, done: w.done + m.done + y.done }
      : foldWriting ? { week: 0, month: 0, year: 0, done: 0 } : null;
    // 머리 3단계 v2 r1: empty day rows and the empty '다음 주 안에' row are write rows of an empty list only (frozen with the
    // rows). A row there only because it is being written in (or was picked) holds nothing yet: it does not hide them, so
    // the rows around the line being written stay put; once saved they go when writing ends.
    const holds = (unit: TuUnit, date: string) => rootCount(getBlock(blocks, unit, date)) > 0 || repeatRows.all.has(blockKey(unit, date))
      || !!subDays?.has(blockKey(unit, date)) || (unit === 'day' && memoDays.has(date));
    const filled = rowsNow.flatMap<V4Row>(r => r.kind === 'day' || r.kind === 'period' ? (holds(r.kind === 'day' ? 'day' : r.unit, r.date) ? [r] : [])
      : r.kind === 'bucket' ? [{ ...r, monthHasContent: r.monthHasContent && holds('month', r.month), days: r.days.filter(d => holds('day', d)), weeks: r.weeks.filter(ws => holds('week', ws)) }]
      : [r]);
    const emptyWrite = emptyWriteRowsShown(filled, today, roots(blockKey('day', today)).all > 0, periodTasks);
    return { today, rows: rowsNow, foldKeys, fold, dueWeek, dueMonth, openBuckets, tempKey, expandedEmpty, expandedBucketGroupMap, emptyWrite };
  }, [today, rowsNow, weekKey, monthKey, yearKey, blocks, repeatRows, due, openBuckets, tempKey, expandedEmpty, expandedBucketGroupMap, writing, live, subDays, memoDays]);
  const frozen = useRef<Layout | null>(null);
  // At midnight the layout follows the new day unless a text field is being written (a focused button, such as the
  // '끝낸 일' toggle, used to hold the old day until focus left; Codex 11/30 month-boundary check).
  const typingNow = typeof document !== 'undefined' && (document.activeElement instanceof HTMLTextAreaElement
    || document.activeElement instanceof HTMLInputElement || !!(document.activeElement as HTMLElement | null)?.isContentEditable);
  // A tap that opens another block (an empty day, a bucket, a calendar day) while a line is written joins the layout
  // right away, so its write line gets the caret in the same tap; the line being left is blurred (and saved) by write().
  if (!liveMark || !frozen.current || (frozen.current.today !== layoutNow.today && !typingNow)
    || (writing && !layoutHasBlock(frozen.current.rows, writing) && !frozen.current.foldKeys.includes(writing))
    || (writing && frozen.current.foldKeys.includes(writing) && !frozen.current.fold)
    || frozen.current.openBuckets !== openBuckets || frozen.current.tempKey !== tempKey || frozen.current.expandedEmpty !== expandedEmpty
    || frozen.current.expandedBucketGroupMap !== expandedBucketGroupMap) frozen.current = layoutNow;
  const L = frozen.current;
  // Keep real later days, periods and explicit calendar selections reachable.
  // A fresh list needs only one invitation to write, on today.
  const onlyStart = L.emptyWrite && !ongoing?.count && !memoDays.has(L.today) && !subDays?.has(blockKey('day', L.today))
    && !writing && !live && !tempKey && !foldOpen && !L.fold && !L.expandedEmpty.size;
  const rows = L.rows;
  const tomorrowOf = addDays(L.today, 1);

  useSettledHeader();
  // When rows are added, merged or dropped, keep the row the person is looking at where it was (B5, midnight).
  // The DOM still shows the previous rows while this renders, so the anchors come from what is on screen now.
  const signature = rows.map(r => r.key).join('|');
  const committed = useRef(signature), pendingAnchors = useRef<Anchor[] | null>(null);
  if (committed.current !== signature && pendingAnchors.current === null) pendingAnchors.current = visibleAnchors();
  useLayoutEffect(() => {
    const anchors = pendingAnchors.current;
    pendingAnchors.current = null;
    if (committed.current === signature) return;
    committed.current = signature;
    const view = document.querySelector<HTMLElement>(SCROLLER);
    if (!view || !anchors) return;
    const top = view.getBoundingClientRect().top;
    for (const a of anchors) {
      const el = view.querySelector(':scope > [data-v4-row="' + CSS.escape(a.key) + '"]');
      if (!el) continue;
      const delta = rowRect(el).top - top - a.offset;
      if (Math.abs(delta) >= 1) view.scrollTop += delta;
      break;
    }
  }, [signature]);
  // QA P3 (16f367ec, B5): any change in the rows' sizes (a line moved to a day above, a day emptied near the end) keeps
  // the row the person is looking at in place, before paint. Near the end of the list that can need more room than the
  // list has: a temporary end hold of exactly the missing amount (only ever below the visible bottom; it shrinks as the
  // list scrolls up). While a line is written the reveal logic owns the scroll, so the row is only re-recorded.
  useEffect(() => {
    const view = document.querySelector<HTMLElement>(SCROLLER);
    if (!view) return;
    // own: the scrollTop this code set last; only a scroll event that lands there is its own (a correction that did not
    // move the list fires no event, and must not swallow the person's next scroll — D4 b5end).
    let hold = 0, anchor: Anchor | null = null, own: number | null = null;
    const setHold = (h: number) => { hold = h; if (h) view.style.setProperty('--v4-end-hold', h + 'px'); else view.style.removeProperty('--v4-end-hold'); };
    const box = () => ({ scrollTop: view.scrollTop, scrollHeight: view.scrollHeight, clientHeight: view.clientHeight, hold });
    const record = () => { anchor = visibleAnchors()[0] ?? null; };
    const shrink = () => { if (!hold) return; const need = heldRoom(box()); if (need < hold) setHold(need); };
    const restore = () => {
      // Writing means a text field in the list has focus (a focused ⋯ or a menu is not writing).
      const a = document.activeElement, writing = (a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && view.contains(a);
      if (!anchor || writing || takeJump(view)) { record(); return; }
      const el = view.querySelector(':scope > [data-v4-row="' + CSS.escape(anchor.key) + '"]');
      if (el) {
        const delta = rowRect(el).top - view.getBoundingClientRect().top - anchor.offset;
        if (Math.abs(delta) >= 1) {
          const fix = anchorScroll(box(), delta);
          // The new end room must be laid out before the scroll is set, or the browser clamps it right away.
          if (fix.hold > hold) { setHold(fix.hold); void view.scrollHeight; }
          view.scrollTop = fix.scrollTop; own = view.scrollTop;
        }
      }
      shrink(); record();
    };
    const sizes = new ResizeObserver(restore);
    const watch = () => { sizes.disconnect(); for (const row of view.querySelectorAll<HTMLElement>(':scope > [data-v4-row]')) sizes.observe(row.classList.contains(v4.blockWrap) ? (row.firstElementChild as HTMLElement) ?? row : row); };
    const rowsChanged = new MutationObserver(() => { watch(); restore(); });
    rowsChanged.observe(view, { childList: true });
    const onScroll = () => { const mine = own !== null && Math.abs(view.scrollTop - own) < 1; own = null; if (mine) return; shrink(); record(); };
    view.addEventListener('scroll', onScroll, { passive: true });
    watch(); record();
    return () => { sizes.disconnect(); rowsChanged.disconnect(); view.removeEventListener('scroll', onScroll); setHold(0); };
  }, []);
  // D (11/23): on tablet/PC, today fills the first screen with the tomorrow bar below; on phone (Future View v1.2),
  // today flows directly into the next 7 days and month buckets.
  const isFirstToday = !phone && rows.some(r => r.kind === 'day' && r.date === L.today);
  useLayoutEffect(() => {
    const view = document.querySelector<HTMLElement>(SCROLLER);
    if (!view) return;
    if (!isFirstToday) { view.style.removeProperty('--v4-today-fill'); return; }
    const measure = () => {
      const a = document.activeElement;
      if ((a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && view.contains(a)) return;
      const sec = view.querySelector<HTMLElement>(':scope > [data-v4-row="day/' + L.today + '"] > section');
      const bar = view.querySelector<HTMLElement>(':scope > [data-v4-row="tomorrow-bar"]');
      if (!sec) return;
      const top = sec.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop;
      const fill = Math.max(0, Math.floor(view.clientHeight - top - (bar?.offsetHeight ?? 0)));
      view.style.setProperty('--v4-today-fill', fill + 'px');
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(view);
    return () => sizes.disconnect();
  }, [isFirstToday, L.today]);
  function goTomorrow() {
    const view = document.querySelector<HTMLElement>(SCROLLER), tomorrow = addDays(L.today, 1);
    const row = view?.querySelector<HTMLElement>(':scope > [data-v4-row="day/' + tomorrow + '"]');
    if (!view || !row) return;
    markJump(view);
    view.scrollTo({ top: view.scrollTop + rowRect(row).top - view.getBoundingClientRect().top, behavior: 'smooth' });
  }
  function renderRepeatHint() {
    if (!repeatHintAllowed || !laterRepeats.any) return null;
    return <div key="repeat-hint" data-v4-row="repeat-hint"
      data-v4-repeat-hint={repeatHintDismissed ? 'dismissed' : 'visible'}
      aria-hidden={repeatHintDismissed || undefined}
      className={d4.repeatHint + (repeatHintDismissed ? ' ' + d4.repeatHintHidden : '')}>
      <span aria-hidden="true">↻</span>
      <span className={d4.repeatHintText} title="이후 반복은 숨김 · 날짜를 누르면 보여요">이후 반복은 숨김 · 날짜를 누르면 보여요</span>
      <button type="button" className={d4.repeatHintClose} data-v4-repeat-hint-close="" aria-label="반복 안내 닫기"
        tabIndex={repeatHintDismissed ? -1 : undefined} disabled={repeatHintDismissed}
        onClick={() => { dismissRepeatHint(hintStorage); setRepeatHintDismissed(true); }}>×</button>
    </div>;
  }
  function tomorrowRow() {
    if (onlyStart) return null;
    if (phone) return renderRepeatHint();
    const tomorrow = addDays(L.today, 1), tb = getBlock(blocks, 'day', tomorrow);
    const titles = tb.unfiled.concat(tb.folders.flatMap(g => g.lines)).filter(l => !l.depth && l.task.status === 'open').map(l => l.task.title.trim() || '제목 없음');
    let later = 0;
    for (const r of rows) {
      if (r.kind === 'day' && r.date > tomorrow) later += openRoots(getBlock(blocks, 'day', r.date));
      else if (r.kind === 'bucket') later += bucketOpenCount(r, dayOpen, periodOpen);
    }
    const bar = tomorrowBar(titles, laterRepeats.tomorrow, later);
    return <Fragment key="tomorrow-bar">
      <button type="button" data-v4-row="tomorrow-bar" className={d4.tomorrowBar} data-v4-tomorrow={bar.action}
        onClick={() => bar.action === 'day' ? openDay?.(tomorrow) : goTomorrow()}>
        <span className={d4.tomorrowMain}>{bar.label}</span>{bar.sub && <span className={d4.meta}>{bar.sub}</span>}</button>
      {renderRepeatHint()}
    </Fragment>;
  }
  /** A block's own top-level write line: its last one, never one of a block shown inside it (today holds the period rows). */
  function ownBlank(key: string, folder = '') {
    const el = document.querySelector('[data-tu-v4-block="' + key + '"]');
    if (!el) return undefined;
    const all = [...el.querySelectorAll<HTMLTextAreaElement>('[data-tu-place][data-tu-parent-id=""][data-tu-folder-id="' + CSS.escape(folder) + '"] textarea[data-tu-blank="true"]')]
      .filter(t => t.closest('[data-tu-v4-block]') === el);
    return folder ? all[0] : all[all.length - 1];
  }
  function write(key: string, button: HTMLElement | null, also?: () => void) {
    // Render and focus inside the tap so the phone keyboard opens. The day's own write line is its last blank line;
    // folder groups come before it. A line that loses its blank slot right after (a save landing, a draft closing)
    // must not leave focus on the header, so focus is checked again on the next frames.
    // First end the line being written elsewhere (this commits an IME composition and saves it), then switch.
    const prior = document.activeElement;
    if (prior instanceof HTMLTextAreaElement && !prior.closest('[data-tu-v4-block="' + key + '"]')) prior.blur();
    flushSync(() => { setWriteFolder(null); also?.(); setWriting(key); });
    // The block's own top-level write line (never a subtask's or a folder group's blank line).
    const target = () => ownBlank(key);
    const put = () => { const t = target(); if (!t) return; t.focus({ preventScroll: true }); revealLine(t); };
    put();
    // Only right after the tap, and only until the person presses anything else: their next tap must win.
    const until = performance.now() + 300;
    let pressed = false;
    const press = () => { pressed = true; };
    document.addEventListener('pointerdown', press, true); document.addEventListener('keydown', press, true);
    setTimeout(() => { document.removeEventListener('pointerdown', press, true); document.removeEventListener('keydown', press, true); }, 320);
    const again = () => { if (pressed || performance.now() > until) return; const a = document.activeElement; if (!a || a === document.body || button && (a === button || button.contains(a))) put(); };
    requestAnimationFrame(() => { again(); requestAnimationFrame(again); });
    setTimeout(again, 120);
  }
  // Ending a composition can move the page under the finger (the browser reveals the committed caret), so the release
  // may land beside the header. A tap that started on a header still opens that header's write line, inside the tap.
  const writeRef = useRef(write);
  writeRef.current = write;
  // 원하는 줄에 쓰기 v3.3 (11/24 21:0x): a day head, the start line of an empty day and a tap above everything offer where to
  // write (WriteAnywhere's top choices) instead of opening the no-folder line straight away. Period heads still write.
  const openHead = (key: string, button: HTMLElement | null) => {
    if (key.startsWith('day/') && waTop.open && button) waTop.open(key.slice(4), button); else write(key, button);
  };
  // The store, from the block renderer's own element (TuToday gives it to every DayBlock), so TuToday stays as it is.
  const store = (render(getBlock(blocks, 'day', L.today), {}) as ReactElement<{ store: TuStore }>).props.store;
  const scroller = useCallback(() => document.querySelector<HTMLElement>(SCROLLER), []);
  // Whether a line is being written in the list (the first-time guide waits for it), and whether a gap started a write.
  const [typing, setTyping] = useState(false), [gapWrites, setGapWrites] = useState(0);
  // 원하는 줄에 쓰기 (총괄 11/25): a write line opens where its task shows once saved. A folder's line (a new folder, or one
  // with nothing in it today) is that folder's own write line, its box shown while it is written.
  const [writeFolder, setWriteFolder] = useState<{ key: string; folder: string } | null>(null);
  function writeIn(key: string, folder: string) {
    const prior = document.activeElement;
    if (prior instanceof HTMLTextAreaElement && !prior.closest('[data-tu-v4-block="' + key + '"]')) prior.blur();
    flushSync(() => { setWriteFolder({ key, folder }); setWriting(key); });
    const put = () => {
      const t = ownBlank(key, folder);
      if (!t || t === document.activeElement) return;
      t.focus({ preventScroll: true }); revealLine(t);
    };
    put(); requestAnimationFrame(() => { put(); requestAnimationFrame(put); });
  }
  const writeInRef = useRef(writeIn);
  writeInRef.current = writeIn;
  // The blocks whose bottom write line showed in the last render: a live line keeps it (a composition outlasting the
  // write), but a line written elsewhere in the day (a gap's + 새 할 일, an Enter) does not bring it up — it is any empty
  // line to useLiveBlock (int-h: two empty lines on 폴더 없이 할 일).
  const tailShown = useRef(new Set<string>());
  useEffect(() => {
    const el = scroller();
    if (!el) return;
    const sync = () => setTimeout(() => setTyping(document.activeElement instanceof HTMLTextAreaElement && el.contains(document.activeElement)), 0);
    el.addEventListener('focusin', sync); el.addEventListener('focusout', sync);
    return () => { el.removeEventListener('focusin', sync); el.removeEventListener('focusout', sync); };
  }, [scroller]);
  useLayoutEffect(() => {
    if (!control) return;
    // 12/7: + 할 일 on an open folder page writes that folder's line (writeIn, as a gap's folder chip does).
    control.current = (key, folder) => folder ? writeInRef.current(key, folder) : writeRef.current(key, null);
    return () => { control.current = null; };
  }, [control]);
  // V10-11: a day picked on the calendar. An empty day from today on gets a temporary header and its write line in the
  // same render; when writing there ends with nothing written, the header goes away (and the day is no longer kept).
  const hasContent = (date: string) => rootCount(getBlock(blocks, 'day', date)) > 0 || repeatRows.all.has(blockKey('day', date)) || memoDays.has(date) ||
    !!subDays?.has(blockKey('day', date));
  const contentRef = useRef(hasContent);
  contentRef.current = hasContent;
  const revealSeen = useRef(0);
  useLayoutEffect(() => {
    if (!reveal || reveal.n === revealSeen.current) return;
    revealSeen.current = reveal.n;
    if (reveal.day >= addDays(today, 8)) setBucketOpen(monthOf(reveal.day), true);
  }, [reveal, today, setBucketOpen]);
  const tempSeen = useRef(0);
  useEffect(() => {
    if (!temp || temp.n === tempSeen.current) return;
    const key = blockKey('day', temp.date);
    const frame = requestAnimationFrame(() => {
      tempSeen.current = temp.n;
      const plan = showDayPlan(temp.date, today, contentRef.current(temp.date));
      if (plan.write) {
        writeRef.current(key, null, () => {
          if (plan.openBucket) setBucketOpen(plan.openBucket, true);
          setTempKey(key);
        });
      } else if (plan.openBucket) {
        setBucketOpen(plan.openBucket, true);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [temp, today, setBucketOpen]);
  useEffect(() => {
    if (!tempKey || writing === tempKey || live === tempKey) return;
    const date = tempKey.slice(tempKey.indexOf('/') + 1);
    setTempKey(null);
    if (!contentRef.current(date)) {
      dropTemp?.(date);
      const m = monthOf(date);
      const b = rowsRef.current.find((r): r is V4Bucket => r.kind === 'bucket' && r.month === m);
      if (b && !b.monthHasContent && b.weeks.length === 0 && b.days.every(d => d === date)) setBucketOpen(m, false);
    }
  }, [tempKey, writing, live, dropTemp, setBucketOpen]);
  useEffect(() => {
    if (!chosenDay) return;
    const key = blockKey('day', chosenDay);
    if (writing !== key && live !== key && tempKey !== key) setChosenDay(null);
  }, [chosenDay, writing, live, tempKey]);
  useEffect(() => {
    let intent: { key: string; button: HTMLElement; at: number } | null = null;
    const down = (e: PointerEvent) => {
      const button = e.target instanceof Element ? e.target.closest<HTMLElement>(SCROLLER + ' h2[data-tu-date] > button') : null;
      const h = button?.parentElement;
      intent = button && h ? { key: (h.dataset.tuUnit || 'day') + '/' + h.dataset.tuDate, button, at: performance.now() } : null;
    };
    const cancel = () => { intent = null; };
    const click = (e: MouseEvent) => {
      const hit = intent; intent = null;
      if (!hit || performance.now() - hit.at > 1000 || !hit.button.isConnected) return;
      if (e.target instanceof Node && hit.button.contains(e.target)) return;
      e.preventDefault(); e.stopPropagation();
      if (hit.key.startsWith('day/') && waTop.open) waTop.open(hit.key.slice(4), hit.button); else writeRef.current(hit.key, hit.button);
    };
    document.addEventListener('pointerdown', down, true); document.addEventListener('pointercancel', cancel, true);
    document.addEventListener('click', click, true);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('pointercancel', cancel, true);
      document.removeEventListener('click', click, true); };
  }, []);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const repeatAllRef = useRef(repeatRows.all);
  repeatAllRef.current = repeatRows.all;
  function closeIfIdle(key: string, el: HTMLElement) {
    setTimeout(() => {
      if (el.contains(document.activeElement)) return;
      setInlineWriteKey(k => {
        if (k === key) { inlineWriteLineIdRef.current = null; return null; }
        return k;
      });
      if ([...el.querySelectorAll<HTMLTextAreaElement>('textarea[data-tu-blank="true"]')].some(t => t.value)) return;
      setWriting(w => w === key ? null : w);
      setWriteFolder(f => f?.key === key ? null : f);
      const thisWeekKey = blockKey('week', periodStart('week', L.today));
      const thisMonthKey = blockKey('month', monthOf(L.today));
      if ((key === thisWeekKey && rootCount(getBlock(blocksRef.current, 'week', thisWeekKey.slice(5))) === 0 && !repeatAllRef.current.has(thisWeekKey))
        || (key === thisMonthKey && rootCount(getBlock(blocksRef.current, 'month', thisMonthKey.slice(6))) === 0 && !repeatAllRef.current.has(thisMonthKey))) {
        setFoldOpen(false);
      }
      if (key.startsWith('month/') && key !== thisMonthKey) {
        const m = key.slice(6);
        const b = rowsRef.current.find((r): r is V4Bucket => r.kind === 'bucket' && r.month === m);
        const hasText = [...el.querySelectorAll<HTMLTextAreaElement>('textarea[data-tu-title]')].some(t => t.value.trim().length > 0);
        const stillEmpty = !hasText && b && b.days.length === 0 && b.weeks.length === 0
          && rootCount(getBlock(blocksRef.current, 'month', m)) === 0 && !repeatAllRef.current.has(key);
        if (stillEmpty) setBucketOpen(m, false);
      }
    }, 0);
  }
  function startInlineWrite(key: string, button: HTMLElement | null, initialChar?: string) {
    const isEmptyDay = key.startsWith('day/') && !contentRef.current(key.slice(4));
    const isTodaySpacer = key === blockKey('day', L.today);
    const isThisMonth = key === blockKey('month', monthOf(L.today));
    const isThisWeek = key === blockKey('week', periodStart('week', L.today));
    const openBucketMonth = key.startsWith('month/') && !isThisMonth ? key.slice(6) : null;
    const openFoldPeriod = isThisWeek || isThisMonth;
    write(key, button, () => {
      if (isEmptyDay || isTodaySpacer) setInlineWriteKey(key);
      else { setInlineWriteKey(null); inlineWriteLineIdRef.current = null; }
      if (openBucketMonth) setBucketOpen(openBucketMonth, true);
      if (openFoldPeriod) setFoldOpen(true);
    });
    const field = ownBlank(key);
    inlineWriteLineIdRef.current = (isEmptyDay || isTodaySpacer) ? (field?.dataset.tuTitle ?? null) : null;
    if (initialChar && field) {
      field.value = initialChar;
      field.setSelectionRange(initialChar.length, initialChar.length);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  const navActionsRef = useRef({
    startInlineWrite,
    setFoldOpen,
    expandEmptyRun,
    collapseEmptyRun,
    expandBucketGroup,
    collapseBucketGroup,
    setBucketOpen,
    expandedBucketGroupMap,
    readOnly: store.readOnly,
  });
  navActionsRef.current = {
    startInlineWrite,
    setFoldOpen,
    expandEmptyRun,
    collapseEmptyRun,
    expandBucketGroup,
    collapseBucketGroup,
    setBucketOpen,
    expandedBucketGroupMap,
    readOnly: store.readOnly,
  };
  // Keyboard navigation across all visible writable stops in screen order (preview accounts only, PC & tablet with keyboard).
  // Never inserts lines on arrival, never moves focus on scroll, and blocks ↑↓←→ during IME composition.
  useEffect(() => {
    const view = scroller();
    if (!view) return;
    const composing = new WeakSet<EventTarget>();
    const onCompStart = (e: CompositionEvent) => { if (e.target) composing.add(e.target); };
    const onCompEnd = (e: CompositionEvent) => { if (e.target) composing.delete(e.target); };

    const STOP_SELECTOR = `${LINE_FIELD_SELECTOR}, [data-v4-nav-stop]`;
    const isVisibleStop = (el: HTMLElement): boolean => {
      if (el.getClientRects().length === 0) return false;
      if (el.closest('[data-v4-detail-page], [aria-hidden="true"]')) return false;
      if (el instanceof HTMLButtonElement && el.disabled) return false;
      if (el instanceof HTMLTextAreaElement && el.readOnly) return false;
      return true;
    };
    const buildStops = () => {
      const els = [...view.querySelectorAll<HTMLElement>(STOP_SELECTOR)].filter(isVisibleStop);
      const seenBlocks = new Set<string>();
      const stops: NavStop[] = els.map((el, idx) => {
        if (el instanceof HTMLTextAreaElement) {
          const blockEl = el.closest<HTMLElement>('[data-tu-v4-block]');
          const blockId = blockEl?.dataset.tuV4Block ?? ('ta-' + idx);
          const firstInBlock = !seenBlocks.has(blockId);
          seenBlocks.add(blockId);
          const id = el.dataset.tuTitle
            ? 'task/' + el.dataset.tuTitle
            : el.dataset.v4RepeatTitle !== undefined
              ? 'repeat/' + idx
              : 'memo/' + idx;
          return {
            id,
            kind: 'task',
            folded: false,
            collapsible: false,
            singleTarget: false,
            sectionStart: firstInBlock,
          };
        }
        const kind = (el.dataset.v4NavStop ?? 'empty-day') as NavStopKind;
        const blockEl = el.closest<HTMLElement>('[data-tu-v4-block]');
        if (blockEl?.dataset.tuV4Block && kind === 'period') seenBlocks.add(blockEl.dataset.tuV4Block);
        return {
          id: el.dataset.v4NavId ?? ('stop-' + idx),
          kind,
          folded: el.dataset.v4NavFolded === 'true',
          collapsible: !!el.dataset.v4NavCollapsible,
          singleTarget: !!el.dataset.v4NavTarget,
          targetKey: el.dataset.v4NavTarget,
          sectionStart: el.dataset.v4NavSection === 'true',
          collapseId: el.dataset.v4NavCollapsible,
        };
      });
      return { els, stops };
    };
    const focusStop = (target: HTMLElement, fromEl: HTMLElement, dir: -1 | 1, caretX?: number) => {
      if (target instanceof HTMLTextAreaElement) {
        const innerLeft = target.getBoundingClientRect().left + target.clientLeft;
        const x = caretX ?? 0;
        const caret = landing(spotsOf(target), Math.max(0, x - innerLeft), dir === -1);
        target.focus({ preventScroll: true });
        target.setSelectionRange(caret, caret);
      } else {
        if (fromEl instanceof HTMLTextAreaElement) fromEl.blur();
        target.focus({ preventScroll: true });
      }
      revealLine(target);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [data-wa-pop]')) return;
      const rawTarget = e.target instanceof HTMLElement ? e.target : null;
      if (!rawTarget || !view.contains(rawTarget)) return;
      // Keyboard audit P2: a list left behind the phone's 자세히 page or a record sheet does not move.
      if (behindOverlay(rawTarget)) return;
      const currentEl = rawTarget.matches(STOP_SELECTOR) ? rawTarget : rawTarget.closest<HTMLElement>(STOP_SELECTOR);
      if (!currentEl || !view.contains(currentEl)) {
        // Bridge ↑↓ across folder heads, repeat group heads, day heads and fold toggles so focus never stalls on headers.
        const headerEl = rawTarget.matches(HEADER_BRIDGE_SELECTOR) ? rawTarget : rawTarget.closest<HTMLElement>(HEADER_BRIDGE_SELECTOR);
        if (!headerEl || !view.contains(headerEl)) return;
        if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.shiftKey) return;
        if (isNavComposing({ isComposing: e.isComposing, composing: composing.has(rawTarget) || composing.has(headerEl), keyCode: e.keyCode })) return;
        const dir: -1 | 1 = e.key === 'ArrowUp' ? -1 : 1;
        const { els, stops } = buildStops();
        const orders = els.map(el => compareNodeOrder(headerEl, el));
        const targetIdx = (e.ctrlKey || e.metaKey)
          ? sectionJumpIndexByOrder(stops, orders, dir)
          : adjacentIndexByOrder(orders, dir);
        if (targetIdx === null) return;
        e.preventDefault();
        focusStop(els[targetIdx], headerEl, dir);
        return;
      }

      const { els, stops } = buildStops();
      const currentIndex = els.indexOf(currentEl);
      if (currentIndex < 0) return;
      const stop = stops[currentIndex];
      const inTextarea = currentEl instanceof HTMLTextAreaElement;

      const ime = isNavComposing({ isComposing: e.isComposing, composing: composing.has(rawTarget) || composing.has(currentEl), keyCode: e.keyCode });
      if (ime) return;

      // On folded buttons, swallow Space so browser button activation does not bypass the folded-row typing rule.
      if (!inTextarea && stop.folded && e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        return;
      }

      let atTopEdge = true;
      let atBottomEdge = true;
      let caretX: number | undefined;
      if (inTextarea && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (currentEl.selectionStart !== currentEl.selectionEnd) {
          atTopEdge = false;
          atBottomEdge = false;
        } else {
          const here = spotsOf(currentEl);
          atTopEdge = onEdge(here, currentEl.selectionStart, true);
          atBottomEdge = onEdge(here, currentEl.selectionStart, false);
          const innerLeft = currentEl.getBoundingClientRect().left + currentEl.clientLeft;
          caretX = innerLeft + here[Math.min(currentEl.selectionStart, here.length - 1)].left;
        }
      }

      const actions = navActionsRef.current;
      const action = decideNavKey(
        {
          key: e.key,
          keyCode: e.keyCode,
          isComposing: e.isComposing,
          composing: composing.has(rawTarget) || composing.has(currentEl),
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
          defaultPrevented: e.defaultPrevented,
        },
        stop,
        { inTextarea, atTopEdge, atBottomEdge, readOnly: actions.readOnly },
      );
      if (action.kind === 'none') return;

      if (action.kind === 'move' || action.kind === 'section-jump') {
        const targetIdx = action.kind === 'move'
          ? nextStopIndex(stops, currentIndex, action.dir)
          : sectionJumpIndex(stops, currentIndex, action.dir);
        if (targetIdx === null) return;
        e.preventDefault();
        focusStop(els[targetIdx], currentEl, action.dir, caretX);
        return;
      }

      if (action.kind === 'expand') {
        e.preventDefault();
        if (stop.kind === 'folded-period') {
          flushSync(() => actions.setFoldOpen(true));
          const next = view.querySelector<HTMLElement>('[data-v4-row="periods"][data-v4-nav-stop="period"], [data-v4-row="periods"] [data-v4-nav-stop]');
          if (next) { next.focus({ preventScroll: true }); revealLine(next); }
        } else if (stop.kind === 'folded-empty-days') {
          const dates = (currentEl.dataset.v4NavExpandDates ?? '').split(',').filter(Boolean);
          if (!dates.length) return;
          flushSync(() => actions.expandEmptyRun(dates));
          const first = view.querySelector<HTMLElement>('[data-v4-empty="' + CSS.escape(dates[0]) + '"]');
          if (first) { first.focus({ preventScroll: true }); revealLine(first); }
        } else if (stop.kind === 'folded-months') {
          const months = (currentEl.dataset.v4NavExpandMonths ?? '').split(',').filter(Boolean);
          if (!months.length) return;
          flushSync(() => actions.expandBucketGroup(months));
          const first = view.querySelector<HTMLElement>('[data-v4-bucket-toggle="' + CSS.escape(months[0]) + '"]');
          if (first) { first.focus({ preventScroll: true }); revealLine(first); }
        } else if (stop.kind === 'bucket-folded') {
          const month = currentEl.dataset.v4NavBucket;
          if (!month) return;
          flushSync(() => actions.setBucketOpen(month, true));
          const head = view.querySelector<HTMLElement>('[data-v4-bucket-toggle="' + CSS.escape(month) + '"]');
          if (head) { head.focus({ preventScroll: true }); revealLine(head); }
        }
        return;
      }

      if (action.kind === 'collapse') {
        const cid = stop.collapseId;
        if (!cid) return;
        e.preventDefault();
        if (cid === 'periods') {
          flushSync(() => actions.setFoldOpen(false));
          const foldBtn = view.querySelector<HTMLElement>('[data-v4-row="periods"]');
          if (foldBtn) { foldBtn.focus({ preventScroll: true }); revealLine(foldBtn); }
        } else if (cid.startsWith('bucket:')) {
          const month = cid.slice(7);
          flushSync(() => actions.setBucketOpen(month, false));
          const head = view.querySelector<HTMLElement>('[data-v4-bucket-toggle="' + CSS.escape(month) + '"]');
          if (head) { head.focus({ preventScroll: true }); revealLine(head); }
        } else if (cid.startsWith('bucket-group:')) {
          const month = cid.slice(13);
          const group = actions.expandedBucketGroupMap.get(month);
          const firstMonth = group?.[0] ?? month;
          flushSync(() => actions.collapseBucketGroup(month));
          const groupBtn = view.querySelector<HTMLElement>('[data-v4-bucket-empty-group][data-v4-bucket="' + CSS.escape(firstMonth) + '"] [data-v4-nav-stop]');
          if (groupBtn) { groupBtn.focus({ preventScroll: true }); revealLine(groupBtn); }
        } else if (cid.includes('..')) {
          const wrap = currentEl.closest<HTMLElement>('[data-v4-empty-expanded]');
          const dates = [...(wrap?.querySelectorAll<HTMLElement>('[data-v4-empty]') ?? [])].map(n => n.dataset.v4Empty!).filter(Boolean);
          if (!dates.length) return;
          flushSync(() => actions.collapseEmptyRun(dates));
          const runBtn = view.querySelector<HTMLElement>('[data-v4-empty-run="' + CSS.escape(cid) + '"]');
          if (runBtn) { runBtn.focus({ preventScroll: true }); revealLine(runBtn); }
        }
        return;
      }

      if (action.kind === 'start-write' && stop.targetKey) {
        e.preventDefault();
        actions.startInlineWrite(stop.targetKey, currentEl, action.initialChar);
      }
    };

    view.addEventListener('compositionstart', onCompStart, true);
    view.addEventListener('compositionend', onCompEnd, true);
    view.addEventListener('keydown', onKeyDown);
    return () => {
      view.removeEventListener('compositionstart', onCompStart, true);
      view.removeEventListener('compositionend', onCompEnd, true);
      view.removeEventListener('keydown', onKeyDown);
    };
  }, [scroller]);
  useEffect(() => {
    if (inlineWriteKey && writing !== inlineWriteKey && live !== inlineWriteKey) {
      setInlineWriteKey(null);
      inlineWriteLineIdRef.current = null;
    }
  }, [inlineWriteKey, writing, live]);
  function block(unit: TuUnit, date: string, head: ReactNode, extra: Pick<BlockOptions, 'history' | 'before'> & { hideHead?: boolean } = {}, headClass = v4.dh, navHead?: NonNullable<BlockOptions['v4']>['nav']) {
    const key = blockKey(unit, date);
    const isToday = unit === 'day' && date === L.today;
    const isFuture = date > L.today;
    // today v5 (phone): a later day's head opens its screen (›); the head no longer starts a write line.
    const toScreen = phone && unit === 'day' && isFuture && !!onDayScreen;
    const count = rootCount(getBlock(blocks, unit, date));
    const shown = writing === key || liveBlank === key && tailShown.current.has(key), empty = count === 0 && !repeatRows.all.has(key);
    if (shown) tailShown.current.add(key); else tailShown.current.delete(key);
    const isInlineEmptyDay = inlineWriteKey === key && unit === 'day' && !isToday && key !== tempKey && count <= 1;
    const isTodayInline = isToday && inlineWriteKey === key && shown;
    // 원하는 줄에 쓰기 v3.3: a day with tasks has no bottom write line (taps between lines write); an empty today starts from
    // its start line; the first-time guide sits under today's head.
    // today v5 (빈 계정): an empty today's start line writes on today straight away.
    // next14c 2차 C (GEMINI-TASK-REVIEW-v2): remove '할 일 사이를 누르면…' tip line.
    const top = !isToday ? null : empty ? (shown && !isTodayInline ? null : <StartLine onOpen={button => phone ? write(key, button) : openHead(key, button)} />) : null;
    // 머리 3단계 v2 (12/5, phone and PC): today's section has no head (the top line names the day); under its lines come the
    // period fold row (level 3), then the level-1 sections 하는 중 and 끝낸 일 (today's done fold).
    const { hideHead: hideOwnHead = false, ...blockExtra } = extra;
    const dayBefore = extra.before;
    const todayBeforeDone = isToday ? <>{todayAfter}{foldRow()}{todayEnd}{ongoingSection()}</> : undefined;
    return <div key={key}
      className={isInlineEmptyDay ? v4.inlineWriteWrap : v4.blockWrap + (isFuture ? ' ' + v4.futureRow : '')}
      data-tu-v4-block={key}
      data-v4-row={(unit === 'day' ? 'day/' : unit + '/') + date}
      data-v4-future={isFuture ? '' : undefined}
      data-v4-inline-write={isInlineEmptyDay ? 'true' : undefined}
      data-v4-today-inline-write={isTodayInline ? 'true' : undefined}
      onFocusCapture={e => {
        if (isTodayInline && e.target instanceof HTMLTextAreaElement && e.target.dataset.tuBlank !== 'true' && e.target.dataset.tuTitle !== inlineWriteLineIdRef.current) {
          setInlineWriteKey(null);
          inlineWriteLineIdRef.current = null;
          setWriting(w => w === key ? null : w);
        }
      }}
      onKeyDownCapture={e => {
        if ((isInlineEmptyDay || isTodayInline) && e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229
          && e.target instanceof HTMLTextAreaElement && e.target.value.trim().length > 0) {
          setInlineWriteKey(null);
          inlineWriteLineIdRef.current = null;
        }
      }}
      onBlurCapture={e => { if (writing === key || inlineWriteKey === key) closeIfIdle(key, e.currentTarget); }}>
      {render(getBlock(blocks, unit, date), {
        ...blockExtra, before: top ? <>{dayBefore}{top}</> : dayBefore,
        heading: unit === 'day' ? undefined : todayPeriodLabel(unit as PeriodUnit, date, L.today), showGroupMove: unit === 'day',
        showBlank: shown && writeFolder?.key !== key,
        // 머리 3단계 v2: a later day's head is the date only (no ›, no count); pressing it still opens that day's screen (phone).
        v4: { head: isToday || isInlineEmptyDay || hideOwnHead ? null : head, headClass: headClass + (isToday ? ' ' + v4.today : '') + (toScreen ? ' ' + v4.dhGo : ''), hideHead: isToday || isInlineEmptyDay || hideOwnHead, headVerb: toScreen ? '그날 보기' : undefined, onHead: e => toScreen ? onDayScreen!(date) : openHead(key, e.currentTarget), nav: navHead, writeFolder: writeFolder?.key === key ? writeFolder.folder : null,
          // 오늘 화면 정리 3 (12/5): 하는 중 sits above today's done fold; 머리 3단계 v2: on PC too, with the period fold row above it.
          beforeDone: todayBeforeDone, flatFolders: !isToday,
          foldDone: unit === 'day', hideDone: false, todayFoldDone: isToday, initialDoneOpen: isToday ? initialDoneOpen : undefined, doneOpenStorage: isToday ? doneOpenStorage : undefined, foldClass: v4.donef, sectionClass: v4.section + (isToday && !phone ? ' ' + d4.todayArea : '') + (isTodayInline ? ' ' + v4.todayInlineWriteSection + (!phone ? ' ' + v4.todayInlineWide : '') : '') + (isFuture ? ' ' + v4.futureSection : '') + (isInlineEmptyDay ? ' ' + v4.inlineWriteSection : '') },
      })}
    </div>;
  }
  const dayOpen = (date: string) => openRoots(getBlock(blocks, 'day', date)) + (repeatRows.open.get(blockKey('day', date)) ?? 0);
  const periodOpen = (unit: PeriodUnit, date: string) => openRoots(getBlock(blocks, unit, date)) + (repeatRows.open.get(blockKey(unit, date)) ?? 0);
  function handleWriteMonth(month: string) {
    setCalSheet(null);
    const key = blockKey('month', month);
    if (month === monthOf(L.today)) {
      const view = scroller();
      const target = view?.querySelector<HTMLElement>('[data-v4-row="periods"]');
      if (view && target) {
        markJump(view);
        view.scrollTop = Math.max(0, view.scrollTop + target.getBoundingClientRect().top - view.getBoundingClientRect().top - 8);
      }
      write(key, null, () => setFoldOpen(true));
      return;
    }
    write(key, null, () => setBucketOpen(month, true));
    const view = scroller();
    const bucketEl = view?.querySelector<HTMLElement>('[data-v4-bucket="' + month + '"]');
    if (view && bucketEl) {
      markJump(view);
      view.scrollTo({ top: Math.max(0, view.scrollTop + bucketEl.getBoundingClientRect().top - view.getBoundingClientRect().top - 8), behavior: 'smooth' });
    }
  }
  function handleCalendarConfirm(date: string) {
    const mode = calSheet?.mode ?? 'jump';
    setCalSheet(null);
    if (date < L.today) { onJumpPast?.(date); return; }
    const inBucket = date >= addDays(L.today, 8);
    const key = blockKey('day', date);
    const filled = contentRef.current(date);
    if (mode === 'jump' && filled) {
      flushSync(() => { if (inBucket) setBucketOpen(monthOf(date), true); });
      const view = scroller();
      if (view) scrollToDay(view, date);
      return;
    }
    write(key, null, () => {
      setChosenDay(date);
      if (inBucket) setBucketOpen(monthOf(date), true);
      if (!filled) setTempKey(key);
    });
    const view = scroller();
    if (view) scrollToDay(view, date);
  }
  function renderDay(date: string, inBucket = false) {
    // 오늘 화면 정리 3 (12/5): '7 월' read as July. The head reads '7일 (월)', and '1월 2일 (토)' in another month (phone and PC).
    void inBucket;
    // 머리 3단계 v2 (12/5): a level-2 date head, '7일 (월)' / '6일 (일) · 내일' — no tag chip, no count (today has no head).
    const showMonth = date.slice(0, 7) !== L.today.slice(0, 7);
    const isTomorrow = date === tomorrowOf, key = blockKey('day', date);
    const dayHead = <>{showMonth && <span className={v4.dm}>{Number(date.slice(5, 7))}월</span>}
      <span className={v4.dn}>{Number(date.slice(8))}일</span>
      <span className={v4.wd} data-wd={weekday(date)}>({WEEKDAY[weekday(date) - 1]})</span>{isTomorrow && <span data-v4-tomorrow-word="">· 내일</span>}</>;
    const head = key === tempKey && !dayOpen(date) && rootCount(getBlock(blocks, 'day', date)) === 0
      ? <>{dayHead}<span className={v4.tmpn} data-v4-temp="">쓰지 않고 다른 곳을 누르면 사라집니다</span></>
      : dayHead;
    return block('day', date, head, dayOptions(date));
  }
  function foldRow() {
    // today v5 (묶음 4, 결정 12/1 안 A): 하는 중 is its own open section under today (ongoingSection), not in this row.
    const og = null as { count: number; body: ReactNode } | null;
    const fold = L.fold ?? (og ? { week: 0, month: 0, year: 0, done: 0 } : null);
    const lThisWeek = periodStart('week', L.today);
    const lWeekKey = blockKey('week', lThisWeek);
    if (!fold) {
      if (onlyStart || !L.foldKeys.includes(lWeekKey)) return null;
      const range = periodRangeLabel('week', lThisWeek);
      // today v5 (빈 계정, 평가 L3): the period write rows wait behind one quiet line, so the first task goes on today.
      // 머리 3단계 v2: these are level-3 rows (one line, no box), as the folded period row is.
      // r1 FIX (Codex 7): the empty '다음 주 안에' write row is an empty list's only (as the empty days); the line names
      // only what it opens.
      // next14d 5 (평가 3회 A, 현우 PC): an empty list on PC does the same — its first line went into the week from the
      // '이번 주 안에' write row right under 오늘 할 일을 써 보세요. PC shows '다음 주 안에' in its list, so the line names this week only.
      if ((phone || L.emptyWrite) && !foldOpen && writing !== lWeekKey && live !== lWeekKey) return <button type="button" key="periods" data-v4-row="periods"
        data-v4-periods-phone={phone ? '' : undefined}
        data-v4-empty-periods="" className={v4.f3 + ' ' + v4.navRow} aria-expanded="false"
        data-v4-nav-stop="folded-period" data-v4-nav-id="periods" data-v4-nav-folded="true" data-v4-nav-section="true"
        onClick={() => setFoldOpen(true)}><span>{phone && L.emptyWrite ? '이번 주 안에 · 다음 주 안에' : '이번 주 안에'}</span><span className={v4.chev} aria-hidden="true">›</span></button>;
      if (phone) return <Fragment key="periods"><button type="button" data-v4-row="periods" data-v4-periods-phone=""
        data-v4-week-write={lThisWeek}
        data-v4-nav-stop="period" data-v4-nav-id={'period/' + lWeekKey}
        data-v4-nav-target={lWeekKey} data-v4-nav-section="true"
        className={v4.f3 + ' ' + v4.navRow}
        onMouseDown={e => e.preventDefault()}
        aria-label={'이번 주 안에 · ' + range + ' · 할 일 쓰기'}
        onClick={e => startInlineWrite(lWeekKey, e.currentTarget)}>
        <span>이번 주 안에</span><small>{range}</small>
        <span className={v4.navHint} data-v4-nav-hint="">{periodNavHint('이번 주 안에')}</span>
      </button>{L.emptyWrite && !hasNextWeekRow && renderEmptyNextWeek()}</Fragment>;
      return <button type="button" key="periods" data-v4-row="periods"
        data-v4-week-write={lThisWeek}
        data-v4-nav-stop="period" data-v4-nav-id={'period/' + lWeekKey}
        data-v4-nav-target={lWeekKey} data-v4-nav-section="true"
        className={v4.f3 + ' ' + v4.navRow}
        onMouseDown={e => e.preventDefault()}
        aria-label={'이번 주 안에 · ' + range + ' · 할 일 쓰기'}
        onClick={e => startInlineWrite(lWeekKey, e.currentTarget)}>
        <span className={v4.weekWriteLabel}><span>이번 주 안에</span><small>· {range}</small></span>
        <span className={v4.navHint} data-v4-nav-hint="">{periodNavHint('이번 주 안에')}</span>
      </button>;
    }
    // Writing or composing inside the folded row keeps it open; a focused period head button does not.
    const onHead = typeof document !== 'undefined' && isNavHeadFocus(document.activeElement);
    const busy = !onHead && !!liveMark && (L.foldKeys.includes(live ?? '') || !!live?.startsWith('due/'));
    const writingFold = L.foldKeys.includes(writing ?? '');
    // today v5: the phone box names the month (이번 주 안에 2 · 12월 안에 3), as its open sub-heads do.
    const thisMonthIn = Number(L.today.slice(5, 7)) + '월 안에';
    const parts = og ? ([['이번 주 안에', fold.week], ['이번 달 안에', fold.month], ['하는 중', og.count]] as const).filter(([, n], i) => i === 2 || n > 0) : [];
    // 오늘 화면 정리 2 — D3: '올해 안에 N' joins the row only when N > 0 (integration note 12/4).
    const only = (unit: 'week' | 'month' | 'year') => !fold.done && (unit === 'week' ? fold.week > 0 : fold.week === 0)
      && (unit === 'month' ? fold.month > 0 : fold.month === 0) && (unit === 'year' ? fold.year > 0 : fold.year === 0);
    // 오늘 화면 정리 3 (12/5): the mixed row ('이번 주 안에 0 · 12월 안에 1 · 끝냄 1') counts the open tasks set for this
    // week / this month / this year (with the ones due then) and the finished ones among them. It says so first
    // ('기간 할 일 · 12월 안에 1 · 끝냄 1') and leaves out the zeros; with nothing to count it is not shown.
    const summary = foldSummaryParts(fold, thisMonthIn);
    if (!summary.length && !foldOpen && !busy && !writingFold) return null;
    // 머리 3단계 v2 (12/5): a level-3 fold row, phone and PC alike: '기간 할 일 · 12월 안에 1 · 끝냄 1 ›' (numbers lighter, no
    // bold words), or one period's own '이번 주 안에 · 3 ›'.
    const num = (n: number) => <span className={v4.n}>{n}</span>;
    const onlyName = only('week') ? '이번 주 안에' : only('month') ? thisMonthIn : only('year') ? '올해 안에' : null;
    const label = og
      ? <span data-v4-fold-ongoing="">{parts.map(([name, n], i) => <Fragment key={name}>{i ? ' · ' : ''}{name} {num(n)}</Fragment>)}{fold.done ? <> · 끝냄 {num(fold.done)}</> : null}</span>
      : onlyName
        ? <span data-v4-fold-only="">{onlyName} · {num(only('week') ? fold.week : only('month') ? fold.month : fold.year)}</span>
        : <span data-v4-fold-summary="">{FOLD_SUMMARY_HEAD}{summary.map(([name, n]) => <Fragment key={name}> · {name} {num(n)}</Fragment>)}</span>;
    if (!foldOpen && !busy && !writingFold) {
      return <button type="button" key="periods" data-v4-row="periods" data-v4-periods-phone={phone ? '' : undefined}
        data-v4-nav-stop="folded-period" data-v4-nav-id="periods" data-v4-nav-folded="true" data-v4-nav-section="true"
        className={v4.f3 + ' ' + v4.navRow} aria-expanded="false" onClick={() => setFoldOpen(true)}>
        {label}<span className={v4.navHint} data-v4-nav-hint="">{FOLDED_ROW_HINT}</span><span className={v4.chev} aria-hidden="true">›</span></button>;
    }
    const bucket = (key: string) => { const unit = key.slice(0, key.indexOf('/')) as PeriodUnit, date = key.slice(key.indexOf('/') + 1);
      // With 하는 중 in the row the sub-heads read 이번 주 안에 / 12월 안에 / 하는 중 (DECISIONS-NOW 11/27).
      const pLabel = (og || phone) && unit === 'month' ? Number(date.slice(5, 7)) + '월 안에' : todayPeriodLabel(unit, date, L.today);
      // An empty period (no task or repeat, not being written into) reads as a write slot, not an empty section
      // (user 11/30 phone: '11월 안에 · 11월' with nothing under it). Same button, same write target and keyboard stop.
      const slot = rootCount(getBlock(blocks, unit, date)) === 0 && !repeatRows.all.has(key)
        && writing !== key && live !== key && liveBlank !== key && tempKey !== key;
      const head = slot
        ? <><span className={v4.perWrite} data-v4-period-write="">+ {pLabel} 쓰기</span><span className={v4.navHint} data-v4-nav-hint="">{periodNavHint(pLabel)}</span></>
        : <><span className={v4.lb}>{pLabel}</span><span className={v4.rg}>· {periodRangeLabel(unit, date)}</span><span className={v4.navHint} data-v4-nav-hint="">{periodNavHint(pLabel)}</span></>;
      return block(unit, date, head, {}, v4.gl, {
        stop: 'period',
        id: 'period/' + key,
        target: key,
        collapsible: 'periods',
        section: true,
      }); };
    // Due this week / later this month: the same rows production lists under 이번 주 마감. Each row keeps the place it
    // was shown in while it is being written, even if its date changes.
    const current = new Map([...(due?.week ?? []), ...(due?.month ?? [])].map(row => [row.id, row]));
    const dueList = (entries: readonly DueEntry[], title: string) => entries.length ? <div key={title} className={v4.dueg} data-v4-due={title}>
      <div className={v4.dueh}>{title}</div>
      {entries.map(e => <div key={e.id} data-tu-v4-block={'due/' + e.id}>{render({ unit: e.unit, date: e.date, unfiled: [{ task: current.get(e.id) ?? e.task, depth: 0 }], folders: [] },
        { folderId: e.folderId, flat: true, showBlank: false })}</div>)}</div> : null;
    return <div key="periods" data-v4-row="periods" data-v4-periods-phone={phone ? '' : undefined} className={v4.perx + ' ' + v4.f3Body}>
      <button type="button" className={v4.f3} aria-expanded="true" aria-label="기간 할 일 접기" data-v4-fold-close="" onClick={() => setFoldOpen(false)}>
        {label}<span className={v4.chev} aria-hidden="true">⌄</span></button>
      {L.foldKeys.filter(k => k.startsWith('week/')).map(bucket)}{dueList(L.dueWeek, '이번 주 마감')}
      {L.foldKeys.filter(k => k.startsWith('month/')).map(bucket)}{dueList(L.dueMonth, '이번 달 마감')}
      {L.foldKeys.filter(k => k.startsWith('year/')).map(bucket)}
      {og && <div data-v4-ongoing-group=""><div className={ogcss.head} data-v4-subhead="ongoing">하는 중</div>{og.body}</div>}
    </div>;
  }
  /** today v5 (묶음 4, 결정 12/1 안 A): 하는 중 open under today — its own head, the list (3 + 'N개 더' in the body). */
  function ongoingSection() {
    if (!ongoing || ongoing.count <= 0) return null;
    // 머리 3단계 v2 (12/5): a level-1 section head '하는 중 2' (no ◐ picture; it does not fold).
    return <section key="ongoing" className={v4.ogSec} data-v4-row="ongoing" data-v4-ongoing-group="" aria-label="하는 중">
      <div className={v4.s1} data-v4-subhead="ongoing" data-v4-section-head="ongoing" role="heading" aria-level={2}>
        하는 중 <span className={v4.n}>{ongoing.count}</span></div>{ongoing.body}</section>;
  }
  /** 머리 3단계 v2 (12/5): the level-1 head over the later days ('다가오는 일'), shown when something comes after today. */
  function upcomingHead() {
    return <div key="upcoming-head" className={v4.s1} data-v4-row="upcoming-head" data-v4-section-head="upcoming" role="heading" aria-level={2}>다가오는 일</div>;
  }
  const activeChosenDay = (chosenDay && (
    writing === blockKey('day', chosenDay)
    || live === blockKey('day', chosenDay)
    || tempKey === blockKey('day', chosenDay)
    || (chosenDay === initialChosenDay && !writing && !live && !tempKey)
  )) ? chosenDay : (tempKey?.startsWith('day/') ? tempKey.slice(4) : null);
  const inBucketView = activePhoneBucketMonth(L.today, viewDay, topBucket) !== null;
  // today v5: the date head is one line — the date (tap: 날짜로 가기) here, ✓ N and [목록 | 시간표] beside it (TuToday).
  // 지난 날 moved into ⋯ and '다음 달까지 N' left the head; in a far month '오늘로' stays.
  const phoneDateLabel = phoneDateHeadLabel(L.today, viewDay, topBucket, activeChosenDay);
  const phoneTop = phone ? <div className={v4.phoneTop + ' ' + v4.phoneTop5} data-v4-phone-top="">
    <button type="button" className={v4.phoneDateHead} data-v4-date-head="" title={phoneDateLabel}
      onClick={() => setCalSheet({ mode: 'jump', initial: activeChosenDay ?? viewDay ?? L.today })}>
      <b>{phoneDateLabel}</b></button>
    {inBucketView && <button type="button" className={v4.phoneTopLink} data-v4-today-btn="" onClick={onJumpToday}>오늘로</button>}
  </div> : null;

  const displayRows = phone
    ? groupEmptyBuckets(rows, b => {
        const mk = bucketMonthWriteKey(b);
        return expandedBucketGroupMap.has(b.month) || writing === mk || live === mk || (openBuckets.has(b.month) && (b.monthHasContent || b.days.length > 0 || b.weeks.length > 0));
      })
    : rows;
  const lNextWeek = addDays(periodStart('week', L.today), 7);
  const lNextWeekKey = blockKey('week', lNextWeek);
  const hasNextWeekRow = displayRows.some(r => r.kind === 'period' && r.key === lNextWeekKey);
  const renderEmptyNextWeek = () => {
    const range = periodRangeLabel('week', lNextWeek);
    return <button type="button" key={'week-write/' + lNextWeek}
      data-v4-row={'week-write/' + lNextWeek}
      data-v4-week-write={lNextWeek}
      data-v4-nav-stop="period" data-v4-nav-id={'period/' + lNextWeekKey}
      data-v4-nav-target={lNextWeekKey} data-v4-nav-section="true"
      className={v4.f3 + ' ' + v4.navRow}
      onMouseDown={e => e.preventDefault()}
      aria-label={'다음 주 안에 · ' + range + ' · 할 일 쓰기'}
      onClick={e => startInlineWrite(lNextWeekKey, e.currentTarget)}>
      <span>다음 주 안에</span><small>{range}</small>
      <span className={v4.navHint} data-v4-nav-hint="">{periodNavHint('다음 주 안에')}</span>
    </button>;
  };
  // 머리 3단계 v2: '다가오는 일' heads the rows after today when any of them shows.
  const hasUpcoming = displayRows.some(r => (r.kind === 'day' && r.date > L.today) || r.kind === 'period' || r.kind === 'whead'
    || (r.kind === 'bucket' && (r.monthHasContent || r.days.length > 0 || r.weeks.length > 0))
    || (r.kind === 'empty' && !onlyStart && L.emptyWrite && (!phone || r.dates.length === 1 || r.dates.includes(lNextWeek))));

  return <>{phoneTop && (headHost && typeof document !== 'undefined' ? createPortal(phoneTop, headHost) : phoneTop)}{displayRows.map(row => {
    if (row.kind === 'empty') {
      // 머리 3단계 v2 r1 (12/5): empty days (and the '다음 주 안에' write row before them) show on an empty list only.
      if (onlyStart || !L.emptyWrite) return null;
      if (!phone) {
        const date = row.dates[0];
        const label = emptyDayLabel(date, L.today);
        const btn = <button type="button" key={row.key} data-v4-row={row.key} data-v4-empty={date} data-tu-day={date}
          data-v4-nav-stop="empty-day" data-v4-nav-id={'empty/' + date} data-v4-nav-target={blockKey('day', date)}
          className={v4.empRow + ' ' + v4.navRow} onMouseDown={e => e.preventDefault()}
          aria-label={label + ' · 할 일 쓰기'}
          onClick={e => startInlineWrite(blockKey('day', date), e.currentTarget)}>
          <b>{label}</b><span className={v4.navHint} data-v4-nav-hint="">{emptyDayNavHint(date)}</span></button>;
        return !hasNextWeekRow && date === lNextWeek ? <Fragment key={row.key}>{renderEmptyNextWeek()}{btn}</Fragment> : btn;
      }
      if (row.dates.length === 1) {
        const date = row.dates[0];
        const label = emptyDayLabel(date, L.today);
        const btn = <button type="button" key={row.key} data-v4-row={row.key} data-v4-empty={date} data-tu-day={date}
          data-v4-nav-stop="empty-day" data-v4-nav-id={'empty/' + date} data-v4-nav-target={blockKey('day', date)}
          className={v4.empRowPhone + ' ' + v4.navRow} onMouseDown={e => e.preventDefault()}
          aria-label={label + ' · 할 일 쓰기'}
          onClick={e => startInlineWrite(blockKey('day', date), e.currentTarget)}>
          <b>{label}</b><span className={v4.navHint} data-v4-nav-hint="">{emptyDayNavHint(date)}</span></button>;
        return !hasNextWeekRow && date === lNextWeek ? <Fragment key={row.key}>{renderEmptyNextWeek()}{btn}</Fragment> : btn;
      }
      const isExpanded = row.dates.some(d => L.expandedEmpty.has(d));
      const rangeKey = row.dates[0] + '..' + row.dates[row.dates.length - 1];
      if (!isExpanded) {
        // 오늘 화면 정리 3 (12/5): a folded run of empty days ('9~12일 · 비어 있음') is noise; it is not shown. The date head's
        // calendar still writes on any of those days. The '다음 주 안에' write row that sat before it stays.
        return !hasNextWeekRow && row.dates.includes(lNextWeek) ? <Fragment key={row.key}>{renderEmptyNextWeek()}</Fragment> : null;
      }
      return <div key={row.key} data-v4-row={row.key} data-v4-empty-expanded={rangeKey} className={v4.empRunExpanded}>
        {row.dates.map((date, idx) => {
          const label = emptyDayLabel(date, L.today);
          const isLast = idx === row.dates.length - 1;
          const item = <div key={date} className={v4.empRunItem}>
            <button type="button" data-v4-empty={date} data-tu-day={date}
              data-v4-nav-stop="empty-day" data-v4-nav-id={'empty/' + date}
              data-v4-nav-target={blockKey('day', date)} data-v4-nav-collapsible={rangeKey}
              className={v4.empRowPhone + ' ' + v4.navRow} onMouseDown={e => e.preventDefault()}
              aria-label={label + ' · 할 일 쓰기'}
              onClick={e => startInlineWrite(blockKey('day', date), e.currentTarget)}>
              <b>{label}</b><span className={v4.navHint} data-v4-nav-hint="">{emptyDayNavHint(date)}</span></button>
            {isLast && <button type="button" className={v4.empCollapse} data-v4-empty-collapse={rangeKey}
              onClick={() => collapseEmptyRun(row.dates)}>▴ 접기</button>}
          </div>;
          return !hasNextWeekRow && date === lNextWeek ? <Fragment key={date}>{renderEmptyNextWeek()}{item}</Fragment> : item;
        })}
      </div>;
    }
    // 오늘 화면 정리 3 (12/5): empty months ('1월~3월 · 비어 있음') are not shown; the date head's calendar writes there.
    // An empty month with only '이번 달 안에' tasks above ('12월 남은 날 · 위에 N개 ↑') is not shown either.
    if (row.kind === 'bucket-group') return null;
    if (row.kind === 'bucket') {
      const monthNum = Number(row.month.slice(5, 7));
      const label = bucketLabel(row, L.today);
      const monthBlockKey = bucketMonthWriteKey(row);
      const count = bucketOpenCount(row, dayOpen, periodOpen);
      const hasAny = row.monthHasContent || row.days.length > 0 || row.weeks.length > 0;
      const bucketBusy = !!liveMark && (live === monthBlockKey || row.days.some(d => live === 'day/' + d) || row.weeks.some(w => live === 'week/' + w));
      const writingHere = writing === monthBlockKey || live === monthBlockKey;
      const isOpen = (openBuckets.has(row.month) && (hasAny || writingHere)) || bucketBusy;
      const showMonthBlock = (row.hasMonthBlock && (row.monthHasContent || writingHere)) || (!row.hasMonthBlock && !foldOpen && writingHere);
      // 오늘 화면 정리 3 (12/5): an empty month ('1월 · 비어 있음', '12월 남은 날 · 위에 N개 ↑') is not shown (phone and PC).
      if (!hasAny && !isOpen) return null;
      // 머리 3단계 v2 (12/5): a later month is a level-3 fold row too, '1월 · 3 ›' / '1월 · 3 ⌄' (no box, no ▾ / ▴).
      const monthCount = count > 0 ? <><span aria-hidden="true">·</span><span className={v4.n}>{count}</span></> : null;
      if (phone) {
        return <Fragment key={row.key}>
          <div data-v4-row={row.key} data-v4-bucket={row.month} data-v4-bucket-open={isOpen ? 'true' : 'false'} data-v4-bucket-from={row.from} className={v4.bucketWrap + ' ' + v4.f3Wrap}>
            <button type="button" className={v4.f3 + ' ' + v4.navRow}
                data-v4-bucket-toggle={row.month} data-v4-bucket-target={monthBlockKey}
                data-v4-nav-stop={isOpen ? 'bucket-open' : 'bucket-folded'}
                data-v4-nav-id={'bucket/' + row.month}
                data-v4-nav-folded={!isOpen ? 'true' : undefined}
                data-v4-nav-collapsible={isOpen ? 'bucket:' + row.month : undefined}
                data-v4-nav-bucket={row.month}
                data-v4-nav-section="true"
                aria-expanded={isOpen}
                onClick={() => setBucketOpen(row.month, !isOpen)}>
                <span>{label}</span>{monthCount}
                {!isOpen && <span className={v4.navHint} data-v4-nav-hint="">{FOLDED_ROW_HINT}</span>}
                <span className={v4.chev} aria-hidden="true">{isOpen ? '⌄' : '›'}</span>
              </button>
            {isOpen && <div className={v4.bucketBody + ' ' + v4.f3Body} data-v4-bucket-body={row.month}>
              {showMonthBlock && block('month', row.month, <span className={v4.bucketSub}>{monthNum}월 안에</span>, {}, v4.gl)}
              {row.weeks.map(ws => block('week', ws, <span className={v4.lb}>{todayPeriodLabel('week', ws, L.today)}</span>, {}, v4.gl))}
              {row.days.map(date => renderDay(date, true))}
              <button type="button" className={v4.bucketAdd + ' ' + v4.navRow} data-v4-bucket-add={row.month} data-v4-bucket-sheet={row.month}
                data-v4-nav-stop="bucket-write" data-v4-nav-id={'bucket-add/' + row.month}
                data-v4-nav-target={monthBlockKey} data-v4-nav-collapsible={'bucket:' + row.month}
                onClick={() => setCalSheet({ mode: 'bucket', initial: row.from })}>+ {monthNum}월 안에 쓰기<span className={v4.navHint} data-v4-nav-hint="">{bucketEmptyNavHint(row.month)}</span></button>
            </div>}
          </div>
        </Fragment>;
      }
      return <div key={row.key} data-v4-row={row.key} data-v4-bucket={row.month} data-v4-bucket-open={isOpen ? 'true' : 'false'} data-v4-bucket-from={row.from} className={v4.bucketWrap + ' ' + v4.f3Wrap}>
        <div>
          <button type="button" className={v4.f3 + ' ' + v4.navRow} data-v4-bucket-toggle={row.month} data-v4-bucket-target={monthBlockKey}
            data-v4-nav-stop={isOpen ? 'bucket-open' : 'bucket-folded'}
            data-v4-nav-id={'bucket/' + row.month}
            data-v4-nav-folded={hasAny && !isOpen ? 'true' : undefined}
            data-v4-nav-collapsible={isOpen ? 'bucket:' + row.month : undefined}
            data-v4-nav-bucket={row.month}
            data-v4-nav-section="true"
            aria-expanded={hasAny ? isOpen : undefined}
            onClick={() => { if (hasAny) setBucketOpen(row.month, !isOpen); else setCalSheet({ mode: 'bucket', initial: row.from }); }}>
            <span>{label}</span>{monthCount}
            {!isOpen && <span className={v4.navHint} data-v4-nav-hint="">{FOLDED_ROW_HINT}</span>}<span className={v4.chev} aria-hidden="true">{isOpen ? '⌄' : '›'}</span>
          </button>
        </div>
        {isOpen && <div className={v4.bucketBody + ' ' + v4.f3Body} data-v4-bucket-body={row.month}>
          {showMonthBlock && block('month', row.month, <span className={v4.bucketSub}>{monthNum}월 안에</span>, {}, v4.gl)}
          {row.weeks.map(ws => block('week', ws, <span className={v4.lb}>{todayPeriodLabel('week', ws, L.today)}</span>, {}, v4.gl))}
          {row.days.map(date => renderDay(date, true))}
          <button type="button" className={v4.bucketAdd + ' ' + v4.navRow} data-v4-bucket-add={row.month} data-v4-bucket-sheet={row.month}
            data-v4-nav-stop="bucket-write" data-v4-nav-id={'bucket-add/' + row.month}
            data-v4-nav-target={monthBlockKey} data-v4-nav-collapsible={'bucket:' + row.month}
            onMouseDown={e => e.preventDefault()}
            onClick={() => setCalSheet({ mode: 'bucket', initial: row.from })}>+ {monthNum}월 안에 쓰기</button>
        </div>}
      </div>;
    }
    if (row.kind === 'month') return <div key={row.key} data-v4-row={row.key} className={v4.month} role="separator" aria-label={Number(row.month.slice(5, 7)) + '월'}>
      <b>{Number(row.month.slice(5, 7))}월</b><i /></div>;
    if (row.kind === 'whead') {
      const ws = row.start, next = ws === addDays(periodStart('week', L.today), 7);
      const span = periodRangeLabel('week', ws), range = span.includes('월') ? span : Number(ws.slice(5, 7)) + '월 ' + span;
      return <button type="button" key={row.key} data-v4-row={row.key} data-v4-whead={ws}
        data-v4-nav-stop="period" data-v4-nav-id={'whead/' + ws} data-v4-nav-target={blockKey('week', ws)} data-v4-nav-section="true"
        className={v4.wkh + ' ' + v4.navRow} onMouseDown={e => e.preventDefault()}
        aria-label={(next ? '다음 주 · ' : '') + range + ' · 그 주 안에 할 일 쓰기'} onClick={e => write(blockKey('week', ws), e.currentTarget)}>
        {next && <span className={v4.wkn}>다음 주</span>}<span className={v4.wkr}>{range}</span><span className={v4.navHint} data-v4-nav-hint="">{periodNavHint(next ? '다음 주 안에' : '그 주 안에')}</span></button>;
    }
    if (row.kind === 'mhead') {
      const label = todayPeriodLabel('month', row.month, L.today, true);
      return <div key={row.key} data-v4-row={row.key} data-v4-mhead={row.month} className={v4.mhd} role="separator" aria-label={label}>
        <b>{label}</b></div>;
    }
    if (row.kind === 'period') {
      // 머리 3단계 v2 (12/5): a later period ('다음 주 안에') is a level-3 fold row, '다음 주 안에 · 1 ›'; it opens while written in.
      const count = periodOpen(row.unit, row.date);
      const pLabel = todayPeriodLabel(row.unit, row.date, L.today);
      const pKey = row.key;
      const isOpenP = openPeriods.has(pKey) || writing === pKey || live === pKey || liveBlank === pKey || tempKey === pKey;
      return <Fragment key={pKey}>
        <button type="button" className={v4.f3 + ' ' + v4.navRow} data-v4-row={'period-fold/' + pKey} data-v4-period-fold={pKey} aria-expanded={isOpenP}
          data-v4-nav-stop="period" data-v4-nav-id={'period/' + pKey} data-v4-nav-target={pKey} data-v4-nav-section="true"
          aria-label={pLabel + ' · ' + periodRangeLabel(row.unit, row.date) + (isOpenP ? ' 접기' : ' 펼치기')}
          onClick={() => setOpenPeriods(old => { const next = new Set(old); if (!next.delete(pKey)) next.add(pKey); return next; })}>
          <span>{pLabel}</span>{count > 0 && <><span aria-hidden="true">·</span><span className={v4.n}>{count}</span></>}
          <span className={v4.navHint} data-v4-nav-hint="">{periodNavHint(pLabel)}</span><span className={v4.chev} aria-hidden="true">{isOpenP ? '⌄' : '›'}</span></button>
        {isOpenP && block(row.unit, row.date, null, { hideHead: true })}
      </Fragment>;
    }
    const { date } = row;
    const isToday = date === L.today;
    const todayKey = blockKey('day', L.today);
    const todayEmpty = isToday && rootCount(getBlock(blocks, 'day', date)) === 0 && !repeatRows.all.has(todayKey);
    const writingTodayInline = isToday && inlineWriteKey === todayKey && (writing === todayKey || (liveBlank === todayKey && tailShown.current.has(todayKey)));
    const nextWeekPrefix = L.emptyWrite && !hasNextWeekRow && date === lNextWeek ? renderEmptyNextWeek() : null;
    // 머리 3단계 v2 (12/5): today's block holds its period fold row, 하는 중 and 끝낸 일 (block()); then '다가오는 일'.
    if (phone && isToday) {
      return <Fragment key={row.key}>
        {renderDay(date, false)}
        {!onlyStart && !writingTodayInline && <button type="button" className={v4.todaySpacer + ' ' + v4.navRow} data-v4-row="today-spacer" data-v4-today-spacer=""
          data-v4-nav-stop="today-spacer" data-v4-nav-id="today-spacer" data-v4-nav-target={todayKey}
          data-v4-nav-section={todayEmpty ? 'true' : undefined}
          aria-label="오늘(폴더 없이) 할 일 쓰기" onMouseDown={e => e.preventDefault()}
          onClick={e => startInlineWrite(todayKey, e.currentTarget)}>
          {hasUpcoming && !todayEmpty && '+ 오늘 할 일 쓰기'}
          <span className={v4.navHint} data-v4-nav-hint="">{TODAY_SPACER_HINT}</span>
        </button>}
        {hasUpcoming && upcomingHead()}
        {tomorrowRow()}
      </Fragment>;
    }
    return <Fragment key={row.key}>{nextWeekPrefix}{renderDay(date, false)}{isToday && !onlyStart && !writingTodayInline && <button type="button" className={v4.todayWriteSpacer + ' ' + v4.navRow}
      data-v4-row="today-write-spacer" data-v4-nav-stop="today-spacer" data-v4-nav-id="today-spacer"
      data-v4-nav-target={todayKey} data-v4-nav-section={todayEmpty ? 'true' : undefined}
      aria-label="오늘(폴더 없이) 할 일 쓰기" onMouseDown={e => e.preventDefault()}
      onClick={e => startInlineWrite(todayKey, e.currentTarget)}>
      <span className={v4.navHint} data-v4-nav-hint="">{TODAY_SPACER_HINT}</span>
    </button>}{isToday && hasUpcoming && upcomingHead()}{isToday && tomorrowRow()}</Fragment>;
  })}{calSheet && <PhoneCalendarSheet today={L.today} initial={calSheet.initial} mode={calSheet.mode}
    hasDot={d => rootCount(getBlock(blocks, 'day', d)) > 0} onConfirm={handleCalendarConfirm} onWriteMonth={handleWriteMonth} onClose={() => setCalSheet(null)} />}
  <WriteAnywhere store={store} root={scroller} writeNoFolder={(key, anchor) => write(key, anchor)} writeInFolder={writeIn} onWrite={() => setGapWrites(n => n + 1)} /></>;
}
type DueEntry = { id: string; unit: TuUnit; date: string | null; folderId: string | null; task: TuTask };
type Layout = { today: string; rows: V4Row[]; foldKeys: string[]; fold: { week: number; month: number; year: number; done: number } | null; dueWeek: DueEntry[]; dueMonth: DueEntry[];
  openBuckets: ReadonlySet<string>; tempKey: string | null; expandedEmpty: ReadonlySet<string>; expandedBucketGroupMap: ReadonlyMap<string, readonly string[]>;
  /** 머리 3단계 v2 r1: an empty list shows its empty day rows and '다음 주 안에' write row (emptyWriteRowsShown). */
  emptyWrite: boolean };
