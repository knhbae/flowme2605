'use client';
// today-v4 preview: one header row per day from today, empty days left out (today and tomorrow always), sticky headers (CSS only).
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { blockKey, type TuDayBlock } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock, periodStart, rootCount, todayPeriodLabel, type PeriodUnit, type TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import { periodFold, periodRangeLabel, planV4Rows, type V4Row } from '../../../../lib/flow/task-unit/compute/today-v4';
import { repeatOnDList, tomorrowBar } from '../../../../lib/flow/task-unit/compute/today-d4';
import d4 from './TodayD4.module.css';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuTask, TuUnit } from '../../../../lib/flow/task-unit/model/types';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import type { BlockOptions, RenderBlock } from './DayBlock';
import v4 from './TuTodayV4.module.css';
import { revealLine } from './reveal';
import { useUndoWatch } from './undo-watch';
import { anchorScroll, heldRoom, markJump, takeJump } from './scroll-anchor';
import { opensTempDay } from '../../../../lib/flow/task-unit/compute/wide-layout';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { StartLine, WriteAnywhere, WriteGuide, waTop } from './write-anywhere';

const WEEKDAY = '월화수목금토일';
type Props = {
  today: string; start: string; end: string; blocks: TaskBlocks; render: RenderBlock;
  repeats: readonly TuRepeat[]; occurrences: readonly TuOccurrence[]; paused: ReadonlySet<string>;
  memoDays: { has(day: string | null): boolean }; remainingToday: number;
  /** A day the screen was asked to show, kept out of an empty run so it can be scrolled to. */
  pinned?: string;
  /** Repeats decide which days show only up to here; later days show for tasks only. */
  repeatEnd: string;
  /** Set to a function that opens a block's write line (the + button uses it). */
  control?: MutableRefObject<((key: string) => void) | null>;
  /** Open tasks with no do-date (or another one) due this week / later this month, shown as 마감 in the folded row. */
  due?: { week: readonly TuTask[]; month: readonly TuTask[] };
  /** A day picked on the calendar (V10-11); n changes on every pick. An empty day from today on gets a write line. */
  temp?: { date: string; n: number } | null;
  /** Called with the picked day when its write line closed with nothing written in it. */
  dropTemp?: (date: string) => void;

  dayOptions: (date: string) => Pick<BlockOptions, 'history' | 'before'>;
  /** D (11/23): "내일 반복 보기 ›" opens that day (its repeats are not listed). */
  openDay?: (date: string) => void;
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
    const keyOf = (el: EventTarget | Element | null) => !(el instanceof Element) ? null
      : el.closest<HTMLElement>('[data-tu-v4-block]')?.dataset.tuV4Block ?? (el.closest(SCROLLER) && el.matches('textarea, input') ? 'list' : null);
    const isBlank = (el: EventTarget | Element | null) => el instanceof HTMLTextAreaElement && el.dataset.tuBlank === 'true';
    // Staying in the same block keeps the write-line mark it started with.
    const mark = (k: string, blank: boolean) => setLive(old => old && old.split('#')[0] === k ? (blank && !old.endsWith('#blank') ? k + '#blank' : old) : blank ? k + '#blank' : k);
    const settle = () => { clearTimeout(timer); timer = setTimeout(() => { if (composing) return; const k = keyOf(document.activeElement);
      setLive(old => !k ? null : old && old.split('#')[0] === k ? old : k); }, 300); };
    const focus = (e: FocusEvent) => { const k = keyOf(e.target); if (k) { clearTimeout(timer); mark(k, isBlank(e.target)); } else settle(); };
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
      if (!sec || !h) return;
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
export function V4Days({ today, start: requestedStart, end: requestedEnd, repeatEnd, blocks, render, repeats, occurrences, paused, memoDays, remainingToday, dayOptions, pinned, control, due, temp, dropTemp, openDay }: Props) {
  // Today and tomorrow are always in the list, even after a jump to a far earlier day.
  const end = requestedEnd < addDays(today, 1) ? addDays(today, 1) : requestedEnd;
  // A block that holds focus or an active IME composition is "live". Nothing (midnight, a closing write line, a moving
  // list start) may unmount, re-key or hide its lines until focus leaves and the composition has ended and settled.
  const liveMark = useLiveBlock(), live = liveMark?.split('#')[0] ?? null, liveBlank = liveMark?.endsWith('#blank') ? live : null;
  // 기록 종류 v3 (총괄 11/25): a snack 되돌리기 the server kept from happening says so (undo-watch; the day block carries the store).
  useUndoWatch(render(getBlock(blocks, 'day', today), {}));
  const liveDay = live?.startsWith('day/') ? live.slice(4) : null;
  const start = liveDay && liveDay < requestedStart ? liveDay : requestedStart;
  const [writing, setWriting] = useState<string | null>(null);
  // The picked empty day shown with a temporary header (V10-11), as its block key.
  const [tempKey, setTempKey] = useState<string | null>(null);
  // V12-1: thin rows split from a run of empty days stay split while this list is on screen.
  const [split, setSplit] = useState<ReadonlySet<string>>(() => new Set());
  // A one-day thin row once tapped stays opened as that day's own row (left unwritten too) until the list leaves the screen.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  // This week / this month: one folded row above today (V10-1), opened in place (V10-4).
  const [foldOpen, setFoldOpen] = useState(false);
  const weekKey = blockKey('week', periodStart('week', today)), monthKey = blockKey('month', periodStart('month', today));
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
  // ---- One writing lock for the whole list (QA2 principle A) ----
  // The list's structure (which rows exist, their keys and order, which day is today, the folded row and its buckets
  // and due rows) is computed here as one layout. While any line in the list has focus or an IME composition
  // (and for 300 ms after both end), the last layout computed before writing began is used as it is, so nothing
  // the person is writing in is unmounted, re-keyed or moved: midnight, a save landing, a task leaving a period, a
  // due row changing date. It is recomputed once, when writing ends.
  const rowsNow = useMemo(() => {
    const has = (unit: TuUnit, date: string) => rootCount(getBlock(blocks, unit, date)) > 0 || repeatRows.all.has(blockKey(unit, date)) ||
      writing === blockKey(unit, date) || live === blockKey(unit, date) || tempKey === blockKey(unit, date) || (unit === 'day' && (date === pinned || memoDays.has(date) || opened.has(date)));
    return planV4Rows({ start, end, today, dayHasContent: date => has('day', date), periodHasContent: (unit, date) => has(unit, date),
      emptyUntil: addDays(periodStart('week', today), 6), split, heads: true });
  }, [blocks, repeatRows, writing, live, tempKey, pinned, memoDays, start, end, today, split, opened]);
  const layoutNow = useMemo<Layout>(() => {
    const foldKeys = [weekKey, monthKey].filter(k => !rowsNow.some(r => r.key === k));
    const roots = (key: string) => { const unit = key.slice(0, key.indexOf('/')) as PeriodUnit, block = getBlock(blocks, unit, key.slice(key.indexOf('/') + 1));
      const lines = block.unfiled.concat(block.folders.flatMap(g => g.lines)).filter(l => !l.depth);
      return { open: lines.filter(l => l.task.status === 'open').length + (repeatRows.open.get(key) ?? 0), all: lines.length + (repeatRows.all.get(key) ?? 0),
        done: lines.filter(l => l.task.status === 'done').length }; };
    const w = foldKeys.includes(weekKey) ? roots(weekKey) : { open: 0, all: 0, done: 0 }, m = foldKeys.includes(monthKey) ? roots(monthKey) : { open: 0, all: 0, done: 0 };
    const entry = (row: TuTask): DueEntry => ({ id: row.id, unit: row.do_unit, date: row.do_date, folderId: row.folder_id, task: row });
    const dueWeek = (due?.week ?? []).map(entry), dueMonth = (due?.month ?? []).map(entry);
    // Shown when the periods hold anything, done tasks included (nothing production lists may become unreachable).
    const fold = periodFold(w.all + dueWeek.length, m.all + dueMonth.length)
      ? { week: w.open + dueWeek.length, month: m.open + dueMonth.length, done: w.done + m.done } : null;
    return { today, rows: rowsNow, foldKeys, fold, dueWeek, dueMonth, split, opened };
  }, [today, rowsNow, weekKey, monthKey, blocks, repeatRows, due, split, opened]);
  const frozen = useRef<Layout | null>(null);
  // A tap that opens another block (a thin day, a week header) while a line is written: that block joins the layout
  // right away, so its write line gets the caret in the same tap; the line being left is blurred (and saved) by write().
  // A run split or a day opened by a tap shows at once too (both come only from the person's own tap).
  if (!liveMark || !frozen.current || (writing && !frozen.current.rows.some(r => r.key === writing))
    || frozen.current.split !== split || frozen.current.opened !== opened) frozen.current = layoutNow;
  const L = frozen.current;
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
  // D (11/23): today fills the first screen; the tomorrow bar sits at its bottom. Measured when not writing (the keyboard
  // must not shrink it under the caret) and kept as a CSS variable on the list.
  const isFirstToday = rows.some(r => r.kind === 'day' && r.date === L.today);
  useLayoutEffect(() => {
    const view = document.querySelector<HTMLElement>(SCROLLER);
    if (!view || !isFirstToday) return;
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
  function tomorrowRow() {
    const tomorrow = addDays(L.today, 1), tb = getBlock(blocks, 'day', tomorrow);
    const titles = tb.unfiled.concat(tb.folders.flatMap(g => g.lines)).filter(l => !l.depth && l.task.status === 'open').map(l => l.task.title.trim() || '제목 없음');
    let later = 0;
    for (const r of rows) if (r.kind === 'day' && r.date > tomorrow) later += openRoots(getBlock(blocks, 'day', r.date));
    const bar = tomorrowBar(titles, laterRepeats.tomorrow, later);
    return <Fragment key="tomorrow-bar">
      <button type="button" data-v4-row="tomorrow-bar" className={d4.tomorrowBar} data-v4-tomorrow={bar.action}
        onClick={() => bar.action === 'day' ? openDay?.(tomorrow) : goTomorrow()}>
        <span className={d4.tomorrowMain}>{bar.label}</span>{bar.sub && <span className={d4.meta}>{bar.sub}</span>}</button>
      {laterRepeats.any && <div data-v4-row="repeat-hint" className={d4.repeatHint}><span aria-hidden="true">↻</span>이후 반복은 숨김 · 날짜를 누르면 보여요</div>}
    </Fragment>;
  }
  function write(key: string, button: HTMLElement | null, also?: () => void) {
    // Render and focus inside the tap so the phone keyboard opens. The day's own write line is its last blank line;
    // folder groups come before it. A line that loses its blank slot right after (a save landing, a draft closing)
    // must not leave focus on the header, so focus is checked again on the next frames.
    // First end the line being written elsewhere (this commits an IME composition and saves it), then switch.
    const prior = document.activeElement;
    if (prior instanceof HTMLTextAreaElement && !prior.closest('[data-tu-v4-block="' + key + '"]')) prior.blur();
    flushSync(() => { also?.(); setWriting(key); });
    // The block's own top-level write line (never a subtask's or a folder group's blank line).
    const target = () => { const all = document.querySelector('[data-tu-v4-block="' + key + '"]')?.querySelectorAll<HTMLTextAreaElement>('[data-tu-place][data-tu-parent-id=""][data-tu-folder-id=""] textarea[data-tu-blank="true"]'); return all?.[all.length - 1]; };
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
      const t = document.querySelector<HTMLTextAreaElement>('[data-tu-v4-block="' + key + '"] [data-tu-place][data-tu-folder-id="' + CSS.escape(folder) + '"][data-tu-parent-id=""] textarea[data-tu-blank="true"]');
      if (!t || t === document.activeElement) return;
      t.focus({ preventScroll: true }); revealLine(t);
    };
    put(); requestAnimationFrame(() => { put(); requestAnimationFrame(put); });
  }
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
    control.current = key => writeRef.current(key, null);
    return () => { control.current = null; };
  }, [control]);
  // V10-11: a day picked on the calendar. An empty day from today on gets a temporary header and its write line in the
  // same render; when writing there ends with nothing written, the header goes away (and the day is no longer kept).
  const hasContent = (date: string) => rootCount(getBlock(blocks, 'day', date)) > 0 || repeatRows.all.has(blockKey('day', date)) || memoDays.has(date);
  const contentRef = useRef(hasContent);
  contentRef.current = hasContent;
  const tempSeen = useRef(0);
  useEffect(() => {
    if (!temp || temp.n === tempSeen.current) return;
    const key = blockKey('day', temp.date);
    const frame = requestAnimationFrame(() => {
      tempSeen.current = temp.n;
      if (opensTempDay(temp.date, today, contentRef.current(temp.date))) writeRef.current(key, null, () => setTempKey(key));
    });
    return () => cancelAnimationFrame(frame);
  }, [temp, today]);
  useEffect(() => {
    if (!tempKey || writing === tempKey || live === tempKey) return;
    const date = tempKey.slice(tempKey.indexOf('/') + 1);
    setTempKey(null);
    if (!contentRef.current(date)) dropTemp?.(date);
  }, [tempKey, writing, live, dropTemp]);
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
  function closeIfIdle(key: string, el: HTMLElement) {
    setTimeout(() => {
      if (el.contains(document.activeElement)) return;
      if ([...el.querySelectorAll<HTMLTextAreaElement>('textarea[data-tu-blank="true"]')].some(t => t.value)) return;
      setWriting(w => w === key ? null : w);
      setWriteFolder(f => f?.key === key ? null : f);
    }, 0);
  }
  function block(unit: TuUnit, date: string, head: ReactNode, extra: Pick<BlockOptions, 'history' | 'before'> = {}, headClass = v4.dh) {
    const key = blockKey(unit, date);
    const isToday = unit === 'day' && date === L.today;
    const shown = writing === key || liveBlank === key && tailShown.current.has(key), empty = rootCount(getBlock(blocks, unit, date)) === 0 && !repeatRows.all.has(key);
    if (shown) tailShown.current.add(key); else tailShown.current.delete(key);
    // 원하는 줄에 쓰기 v3.3: a day with tasks has no bottom write line (taps between lines write); an empty today starts from
    // its start line; the first-time guide sits under today's head.
    const top = !isToday ? null : empty ? (shown ? null : <StartLine onOpen={button => openHead(key, button)} />)
      : <WriteGuide show writing={typing} gapWrites={gapWrites} />;
    return <div key={key} className={v4.blockWrap} data-tu-v4-block={key} data-v4-row={(unit === 'day' ? 'day/' : unit + '/') + date} onBlurCapture={e => { if (writing === key) closeIfIdle(key, e.currentTarget); }}>
      {render(getBlock(blocks, unit, date), {
        ...extra, before: top ? <>{extra.before}{top}</> : extra.before,
        heading: unit === 'day' ? undefined : todayPeriodLabel(unit as PeriodUnit, date, L.today), showGroupMove: unit === 'day',
        showBlank: shown && writeFolder?.key !== key,
        v4: { head, headClass: headClass + (isToday ? ' ' + v4.today : ''), onHead: e => openHead(key, e.currentTarget), writeFolder: writeFolder?.key === key ? writeFolder.folder : null,
          foldDone: unit === 'day', hideDone: unit === 'day', foldClass: v4.donef, sectionClass: v4.section + (isToday ? ' ' + d4.todayArea : '') },
      })}
    </div>;
  }
  // Open tasks in a week (its seven days and its own "그 주 안에" tasks) or in a month (its days and "N월 안에").
  function periodOpen(unit: 'week' | 'month', first: string) {
    const last = unit === 'week' ? addDays(first, 6) : addDays(addDays(first.slice(0, 7) + '-28', 4).slice(0, 7) + '-01', -1);
    let n = openRoots(getBlock(blocks, unit, first)) + (repeatRows.open.get(blockKey(unit, first)) ?? 0);
    for (let d = first; d <= last; d = addDays(d, 1)) n += openRoots(getBlock(blocks, 'day', d)) + (repeatRows.open.get(blockKey('day', d)) ?? 0);
    return n;
  }
  function foldRow() {
    const fold = L.fold;
    if (!fold) return null;
    // Writing or composing inside the folded row keeps it open.
    const busy = !!liveMark && (L.foldKeys.includes(live ?? '') || !!live?.startsWith('due/'));
    const label = <span>이번 주 안에 <b>{fold.week}</b> · 이번 달 안에 <b>{fold.month}</b>{fold.done ? <> · 끝냄 {fold.done}</> : null}</span>;
    if (!foldOpen && !busy) return <button type="button" key="periods" data-v4-row="periods" className={v4.perq} aria-expanded="false" onClick={() => setFoldOpen(true)}>
      {label}<span aria-hidden="true">›</span></button>;
    const bucket = (key: string) => { const unit = key.slice(0, key.indexOf('/')) as PeriodUnit, date = key.slice(key.indexOf('/') + 1);
      return block(unit, date, <><span className={v4.lb}>{todayPeriodLabel(unit, date, L.today)}</span><span className={v4.rg}>· {periodRangeLabel(unit, date)}</span></>, {}, v4.gl); };
    // Due this week / later this month: the same rows production lists under 이번 주 마감. Each row keeps the place it
    // was shown in while it is being written, even if its date changes.
    const current = new Map([...(due?.week ?? []), ...(due?.month ?? [])].map(row => [row.id, row]));
    const dueList = (entries: readonly DueEntry[], title: string) => entries.length ? <div key={title} className={v4.dueg} data-v4-due={title}>
      <div className={v4.dueh}>{title}</div>
      {entries.map(e => <div key={e.id} data-tu-v4-block={'due/' + e.id}>{render({ unit: e.unit, date: e.date, unfiled: [{ task: current.get(e.id) ?? e.task, depth: 0 }], folders: [] },
        { folderId: e.folderId, flat: true, showBlank: false })}</div>)}</div> : null;
    return <div key="periods" data-v4-row="periods" className={v4.perx}>
      <div className={v4.ph2}>{label}<button type="button" aria-expanded="true" onClick={() => setFoldOpen(false)}>접기 ▴</button></div>
      {L.foldKeys.filter(k => k.startsWith('week/')).map(bucket)}{dueList(L.dueWeek, '이번 주 마감')}
      {L.foldKeys.filter(k => k.startsWith('month/')).map(bucket)}{dueList(L.dueMonth, '이번 달 마감')}
    </div>;
  }
  return <>{rows.map(row => {
    if (row.kind === 'empty') {
      // V12-1: a single empty day opens its write line inside the tap; a run of days splits into one thin row per day
      // (no keyboard), and the day tapped next is written in.
      const label = row.dates.map(d => Number(d.slice(8)) + ' ' + WEEKDAY[weekday(d) - 1]).join(' · ');
      const many = row.dates.length > 1;
      return <button type="button" key={row.key} data-v4-row={row.key} data-v4-empty={row.dates.join(' ')} className={v4.emp} onMouseDown={e => e.preventDefault()}
        aria-label={many ? label + ' · 빈 날 펼치기' : label + ' · 할 일 쓰기'}
        onClick={e => many ? setSplit(old => new Set([...old, ...row.dates]))
          : write(blockKey('day', row.dates[0]), e.currentTarget, () => setOpened(old => new Set([...old, row.dates[0]])))}>
        <span>{label}</span><span className={d4.emptyNote}>예정 없음</span></button>;
    }
    if (row.kind === 'month') return <div key={row.key} data-v4-row={row.key} className={v4.month} role="separator" aria-label={Number(row.month.slice(5, 7)) + '월'}>
      <b>{Number(row.month.slice(5, 7))}월</b><i /></div>;
    // V12-2: from next week on, a header for a week (tapping opens "그 주 안에") and for a later month.
    if (row.kind === 'whead') {
      const ws = row.start, next = ws === addDays(periodStart('week', L.today), 7);
      const span = periodRangeLabel('week', ws), range = span.includes('월') ? span : Number(ws.slice(5, 7)) + '월 ' + span, count = periodOpen('week', ws);
      return <button type="button" key={row.key} data-v4-row={row.key} data-v4-whead={ws} className={v4.wkh} onMouseDown={e => e.preventDefault()}
        aria-label={(next ? '다음 주 · ' : '') + range + ' · 그 주 안에 할 일 쓰기'} onClick={e => write(blockKey('week', ws), e.currentTarget)}>
        {next && <span className={v4.wkn}>다음 주</span>}<span className={v4.wkr}>{range}</span><span className={v4.meta}>{count ? count + '개' : ''}</span></button>;
    }
    if (row.kind === 'mhead') {
      const label = todayPeriodLabel('month', row.month, L.today, true), count = periodOpen('month', row.month);
      return <div key={row.key} data-v4-row={row.key} data-v4-mhead={row.month} className={v4.mhd} role="separator" aria-label={label}>
        <b>{label}</b><span className={v4.meta}>{count ? count + '개' : ''}</span></div>;
    }
    if (row.kind === 'period' && row.date > addDays(periodStart('week', L.today), 6)) {
      // Under its header: "다음 주 안에" / "그 주 안에" / "12월 안에".
      const label = row.unit === 'week' ? (row.date === addDays(periodStart('week', L.today), 7) ? '다음 주 안에' : '그 주 안에')
        : todayPeriodLabel('month', row.date, L.today, true) + ' 안에';
      return block(row.unit, row.date, <span className={v4.lb}>{label}</span>, {}, v4.gl);
    }
    if (row.kind === 'period') {
      const count = openRoots(getBlock(blocks, row.unit, row.date)) + (repeatRows.open.get(blockKey(row.unit, row.date)) ?? 0);
      return block(row.unit, row.date, <><span className={v4.lb}>{todayPeriodLabel(row.unit, row.date, L.today)}</span>
        <span className={v4.rg}>· {periodRangeLabel(row.unit, row.date)}</span><span className={v4.meta}>{count ? count + '개' : ''}</span></>);
    }
    const { date } = row;
    const dayHead = (tag: string | null, meta: string) => <><span className={v4.dn}>{Number(date.slice(8))}</span>
      <span className={v4.wd} data-wd={weekday(date)}>{WEEKDAY[weekday(date) - 1]}</span>{tag && <span className={v4.tag + (tag === '내일' ? ' ' + v4.soft : '')}>{tag}</span>}
      <span className={v4.meta}>{meta}</span></>;
    const isToday = date === L.today;
    const open = openRoots(getBlock(blocks, 'day', date)) + (repeatRows.open.get(blockKey('day', date)) ?? 0);
    const isTomorrow = date === tomorrowOf, key = blockKey('day', date);
    const tag = isToday ? '오늘' : isTomorrow ? '내일' : null;
    // An empty tomorrow is one header row with a faint +; tapping it opens writing.
    const emptyTomorrow = isTomorrow && !open && writing !== key && liveBlank !== key && rootCount(getBlock(blocks, 'day', date)) === 0 &&
      !repeatRows.all.has(key) && !memoDays.has(date);
    const done = isToday && !remainingToday && getBlock(blocks, 'day', date).unfiled.concat(getBlock(blocks, 'day', date).folders.flatMap(g => g.lines)).some(l => !l.depth && l.task.status === 'done');
    const head = emptyTomorrow ? <>{dayHead(tag, '')}<span className={d4.emptyNote}>예정 없음</span></>
      : key === tempKey && !open && rootCount(getBlock(blocks, 'day', date)) === 0 ? <>{dayHead(tag, '')}<span className={v4.tmpn} data-v4-temp="">쓰지 않고 다른 곳을 누르면 사라집니다</span></>
      : dayHead(tag, isToday ? (done ? '다 끝냄' : '남은 일 ' + remainingToday + '개') : open ? open + '개' : '');
    return <Fragment key={row.key}>{isToday && foldRow()}{block('day', date, head, dayOptions(date))}{isToday && tomorrowRow()}</Fragment>;
  })}<WriteAnywhere store={store} root={scroller} writeNoFolder={(key, anchor) => write(key, anchor)} writeInFolder={writeIn} onWrite={() => setGapWrites(n => n + 1)} /></>;
}
type DueEntry = { id: string; unit: TuUnit; date: string | null; folderId: string | null; task: TuTask };
type Layout = { today: string; rows: V4Row[]; foldKeys: string[]; fold: { week: number; month: number; done: number } | null; dueWeek: DueEntry[]; dueMonth: DueEntry[];
  split: ReadonlySet<string>; opened: ReadonlySet<string> };
