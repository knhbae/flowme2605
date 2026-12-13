'use client';
// 모바일 시간표 (11/30 사용자 승인, style-mockup/mobile-timetable-v1.html v8; today-v5 r2 item 5, 12/1): the phone 오늘 tab's
// [시간표] view — one day on a 30-minute grid from 06:00, the row '시간 없음 N · 이번 주 안에 N ›' (its candidates open the shared
// 할 일 메뉴 with '오늘 빈 시간에 놓기' on top), an empty slot's sheet (+ 새 할 일 쓰기 · 시간 없는 할 일), blocks of folder bar ·
// title · time (no circle; a done one dimmed with ✓), a block's sheet ([끝내기 · 다른 날로 · 기록하기 · 자세히] · 다른 시간으로 바꾸기 ·
// 시간 더 잡기 · 시간 해제) and the 0.45 s long press that lifts a block to move it. Preview accounts on a phone only, loaded with the
// preview parts (v4-parts); every change is a PC time grid command.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { checkless, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { createPortal, flushSync } from 'react-dom';
import { LIFT_VIBRATE_MS, LONG_PRESS_MS } from '../../../../lib/flow/task-unit/actions/move-v2';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import {
  bandColor, blockKeyOpens, canLiftBlock, defaultWriteFolder, otherSlots, dragStartMinutes, edgeDaySide, edgeHold, edgeScrollStep, gridHeight, gridStartHour, hm,
  layoutTimetable, minuteY, nextFreeSlot, pressMove, swipeAxis, swipeDayStep, swipeFollowPx, timetableDay, ttDayLabel, ttDayShort,
  TT_HOUR_PX, TT_NO_FOLDER, TT_SLOT_PX, TT_SUPPRESS_CLICK_MS, undoneWriteText, writeMemoFor, type EdgeHold, type TtPlaced, type TtTimed, type TtUnplaced,
} from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import {
  canStartCardPress, cardDurationLabel, cardDurationMinutes, cardEdgeScrollStep, cardPlaceNotice, cardPressMove, cardTimeRange,
  cardSwipeFallback, findOverlaps, latestCardStart, overlapHintText, resolveCardDrop, snapCardStartMinutes, togglePlacingKey, TT_CARD_HOLD_MS,
} from '../../../../lib/flow/task-unit/compute/mobile-timetable-drag';
import {
  BLOCK_SNAP_MINUTES, BLOCK_TWO_LINE_MIN_MINUTES, blockDisplayParts, blockPriorityParts, canPlaceBlockOnDay,
  dragStartMinutesSnapped, folderDisplayLabels, folderOpenLabel, isLargeTextScale, observeLargeTextScale, resizeDurationMinutesSnapped, slotFractionLabel,
} from '../../../../lib/flow/task-unit/compute/time-block-ui';
import type { DailyTarget } from '../../../../lib/flow/task-unit/compute/search';
import { blockDurationMinutes, DAY_MINUTES, type DurationInfo } from '../../../../lib/flow/task-unit/compute/time-grid';
import { monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { subCandidatesOn } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';

import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { taskSlots, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { activeSeriesFor, DETACH_SUB_LINK, DETACH_SUB_PREFIX, isPastRule } from '../../../../lib/flow/task-unit/repeat/edit-model';
import { folderColors } from '../folders/FolderIcon';
// 폴더 고르기 v1 (12/1): the write sheet's chips are the shared 칩 줄 (기본값 → 최근 3 → 폴더 없음 → 찾기…), the default as
// confirmed 11/30 (폴더 없음; the folder written within 10 minutes).
import { chipsFor, FolderChipRow, FolderFind } from '../line/FolderPicker';
import { withPicked } from '../../../../lib/flow/task-unit/compute/folder-picker';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { AfterGridTail } from './after/AfterTail';
import { setMenuTop } from './LineMenu';
import { openRepeatDetail, snack } from './preview-context';
import { RecordSheetFor } from './record/RecordSlots';
import { useBottomBarMetrics } from './bottom-space';
import { placeMenuTop } from './TimetablePlaceRow';
import { adrSummary, ongoingCandidates, periodCandidates, timetableBarCut, timetableScrollForClipped } from './timetable-v5';
import { keyboardInset } from './reveal';
import { TT_FOLDER_GONE, subjectOf, ttClearTime, ttDayMoveKind, ttDetachOnce, ttFinish, ttLength, ttMoveDay, ttOwnTime, ttSetTime, ttUncheck, ttWrite, type TtDropResult, type TtResult, type TtSubject } from './timetable-actions';
import { TT_ONCE_TWICE, TT_PROGRESS_STEPS, ttDayAria, ttDayChips, ttDayPickable, ttDotDay, ttMonthTitle, ttMonthWeeks, ttMovedText, ttOnceText, ttOnceTwice,
  ttProgressSavedText, ttRepeatProgressOp } from './tt-day-move';
import { monthOf, shiftMonth } from '../../../../lib/flow/task-unit/compute/workspace';
import { MoreTimeForm } from './MoreTimeForm';
import { cancelDoneReveal, revealDoneRow } from './done-reveal';
import { SheetSection } from './SheetShell';
import s from './MobileTimetable.module.css';
import { seenSeq } from '../../../../lib/flow/task-unit/store/memory-store';

export type TtSheet = { kind: 'pick'; at: number | null } | { kind: 'write'; at: number; back: boolean } | { kind: 'block'; key: string }
  /** B 1단계 '시간 더 잡기' for that block's task (MoreTimeForm). */
  | { kind: 'more'; key: string }
  /** 시간표 다른 날로 v1.1 (mockup 장면 a): that block's day sheet — a day picked moves it there at the same time, at once. */
  | { kind: 'day'; key: string; month?: string }
  /** 다른 날로 v1.3 (Codex 12/9 B-3): a repeat block's day picked — "이번만 옮길까요?" once before it is detached (v1.1 질문 1). */
  | { kind: 'once'; key: string; to: string }
  /** 다른 날로 v1.3: a repeat block's 기록하기 — the repeat row's 진행률 sheet (the seq seen when it opened, the percent chosen). */
  | { kind: 'rprog'; key: string; base: number; value: number };
export type MobileTimetableProps = {
  store: TuStore;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  paused: ReadonlySet<string>;
  today: string;
  day: string;
  setDay: (day: string) => void;
  /** The segment row's left slot for day navigation. Without it, the dates sit above the strip. */
  head?: HTMLElement | null;
  /** 목록에서 보기 (the block sheet's row until 다른 날로 v1.2; 자세히 and the folder link cover it now): kept for callers. */
  showLine: (target: DailyTarget) => void;
  /** Item #5: tapping the folder name at the top of the block sheet opens that folder. */
  openFolder?: (folderId: string) => void;
  /** Test hooks. */
  nowMinutes?: number;
  initialSheet?: TtSheet | null;
  initialPickingExtraTaskId?: string | null;
  initialPlacingKey?: string | null;
  largeText?: boolean;
};

/** 목록에서 보기 for a done block opens today's '끝낸 일' fold (done-reveal.ts; the PC done menu uses it too). */
export { revealDoneRow };

const EMPTY_BLOCKS: readonly TuTimeBlock[] = [];
const NO_FOLDER_COLOR = 'var(--fc-slate, #5f6470)';
const nowMinutesOf = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

type Press = { key: string; subject: TtSubject; info: DurationInfo; from: number; at: number; x: number; y: number; lastY: number; grab: number; lifted: boolean; timer: ReturnType<typeof setTimeout>;
  /** 12/8 끌던 블록을 옆 날로: the day the press began on and the day the finger is over now, the block as drawn (it is drawn on the
   *  other day too), the block sheet's own day move it may take (null: it stays on its day), the finger's x and its edge hold. */
  origin: string; day: string; item: TtPlaced; dayMove: 'block' | 'task' | 'once' | null; lastX: number; hold: EdgeHold; edge: -1 | 0 | 1;
  /** Where 00:00 of the grid was on screen when the day turned (the next day is scrolled to put it there again). */
  anchor: number };
type ResizeDrag = { key: string; subject: TtSubject; startMin: number; initialMin: number; minutes: number; startY: number; moved: boolean };
/** 12/8 날 넘기기: a finger on the empty grid — where it went down, its direction once decided, and a sample ~60 ms old (the flick's speed). */
type Swipe = { id: number; x: number; y: number; axis: 'x' | 'y' | null; cx: number; t: number; sx: number; st: number };
/** next48: long-press (0.35s) drag of a '시간 없음' card onto the timetable (15-min snap, overlap hint, drop-back cancel). */
type CardDrag = {
  key: string; entry: TtUnplaced; pid: number; x0: number; y0: number; x: number; y: number;
  lifted: boolean; armed: boolean; durationMin: number; unknownRepeat: boolean;
  scrolling: boolean; initialLeft: number; el: HTMLElement; timer: ReturnType<typeof setTimeout>;
};
type CardDragView = {
  key: string; title: string; durationMin: number; x: number; y: number;
  over: boolean; minute: number | null; overlapText: string | null;
};

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** The grid lets go of a swipe that did not turn the day: back to its place (sliding when asked). */
function settleGrid(grid: HTMLElement | null, slide: boolean) {
  if (!grid) return;
  const from = grid.style.transform;
  grid.style.transform = '';
  if (slide && from && !reducedMotion()) grid.animate?.([{ transform: from }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
}
/** The lifted block's element (the same node on every day it is carried to). */
const liftedEl = (key: string) => document.querySelector<HTMLElement>(`[data-v4-tt-block="${CSS.escape(key)}"]`);
/** The day a swipe turned to slides in from the side the finger came from (+1: the next day, from the right). */
function slideIn(grid: HTMLElement | null, from: -1 | 1) {
  if (!grid || reducedMotion()) return;
  grid.animate?.([{ transform: `translateX(${from * 40}px)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'ease-out' });
}

export function MobileTimetable({ store, tasks, repeats, occurrences, paused, today, day, setDay, head, openFolder, nowMinutes: fixedNow, initialSheet = null, initialPickingExtraTaskId = null, initialPlacingKey = null, largeText: largeTextProp }: MobileTimetableProps) {
  const [measuredLarge, setMeasuredLarge] = useState(() => largeTextProp ?? isLargeTextScale());
  const largeText = largeTextProp ?? measuredLarge;
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const getBlocks = () => store.getTimeBlocks?.() ?? EMPTY_BLOCKS;
  const timeBlocks = useSyncExternalStore(store.subscribe, getBlocks, getBlocks);
  const actions = useOptionalTaskActions();
  /** 기록하기 on a task block: the list ⋯'s 기록하기 window (RecordSheetFor), as on the 하는 중 row. */
  const [record, setRecord] = useState<string | null>(null);
  const barMetrics = useBottomBarMetrics();
  const [barCut, setBarCut] = useState(0);
  const [nowMin, setNowMin] = useState(() => fixedNow ?? nowMinutesOf());
  const [sheet, setSheet] = useState<TtSheet | null>(initialSheet);
  /** 다른 날로 v1.1: the days that hold an open task of a day (the calendar's dot). */
  const taskDays = useMemo(() => new Set(tasks.filter(t => !t.deleted_at && t.status === 'open' && t.do_unit === 'day' && t.do_date)
    .map(t => t.do_date as string)), [tasks]);
  const [pickingExtra, setPickingExtra] = useState<TuTask | null>(() => (
    initialPickingExtraTaskId ? tasks.find(t => t.id === initialPickingExtraTaskId && !t.deleted_at) ?? null : null
  ));
  // The write sheet's kept text and last folder belong to this owner only (an account switch starts empty).
  const wm = writeMemoFor(store.owner);
  const [wFold, setWFold] = useState<string | null>(() => defaultWriteFolder(wm.last, Date.now(), folders));
  /** The chips' order, made when the write sheet opens (they do not move while pressed); the 찾기 창's typed text while open. */
  const [wOrder, setWOrder] = useState<(string | null)[]>(() => chipsFor(folders, store.getTasks(), wFold));
  const [wFind, setWFind] = useState<string | null>(null);
  const [pressKey, setPressKey] = useState<string | null>(null);
  /** The lifted block: its start under the finger, the day it was lifted on and the block as drawn there. */
  const [lift, setLift] = useState<{ key: string; at: number; origin: string; item: TtPlaced; turns: boolean } | null>(null);
  /** 12/8: the lifted block's finger at the left (-1) or right (1) edge, where holding turns the day. */
  const [edge, setEdge] = useState<-1 | 0 | 1>(0);
  const [resizing, setResizing] = useState<{ key: string; minutes: number } | null>(null);
  const [placingKey, setPlacingKey] = useState<string | null>(initialPlacingKey);
  const [cardDrag, setCardDrag] = useState<CardDragView | null>(null);
  const [inset, setInset] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null), bodyRef = useRef<HTMLDivElement>(null), gridRef = useRef<HTMLDivElement>(null), inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false), suppressUntil = useRef(0), pressRef = useRef<Press | null>(null), resizeRef = useRef<ResizeDrag | null>(null);
  const cardDragRef = useRef<CardDrag | null>(null);
  const swipeRef = useRef<Swipe | null>(null), slideFrom = useRef<-1 | 0 | 1>(0);

  const model = useMemo(() => timetableDay({
    tasks, repeats, occurrences, paused, day, today, timeBlocks,
    dayRecords: id => store.getDayRecords(id),
  }), [tasks, repeats, occurrences, paused, day, today, timeBlocks, store]);
  const startHour = gridStartHour(model.timed);
  const placed = useMemo(() => layoutTimetable(model.timed, startHour), [model.timed, startHour]);
  const period = useMemo(() => periodCandidates(tasks, day, timeBlocks), [tasks, day, timeBlocks]);
  const periodAll = useMemo(() => periodCandidates(tasks, day, timeBlocks, { includePlaced: true }), [tasks, day, timeBlocks]);
  const ongoingWaiting = useMemo(() => ongoingCandidates(tasks, day, today, timeBlocks), [tasks, day, today, timeBlocks]);
  const ongoingAll = useMemo(() => ongoingCandidates(tasks, day, today, timeBlocks, { includePlaced: true }), [tasks, day, today, timeBlocks]);
  const adr = adrSummary(day, model.unplaced, period.week, period.month, ongoingWaiting);
  const extraWaiting = period.week.length + period.month.length + ongoingWaiting.length;
  const placingEntry = useMemo(() => (placingKey ? model.unplaced.find(u => u.key === placingKey) ?? null : null), [placingKey, model.unplaced]);
  const folderTitle = useMemo(() => new Map(folders.filter(f => !f.deleted_at).map(f => [f.id, f.title.trim() || TT_NO_FOLDER])), [folders]);
  const folderName = (id: string | null) => (id ? folderTitle.get(id) ?? null : null);
  const folderLabels = (id: string | null) => folderDisplayLabels(id, folders);
  const folderColor = (id: string | null) => {
    const f = id ? folders.find(row => row.id === id && !row.deleted_at) : undefined;
    return f ? (folderColors[f.color ?? 'indigo'] ?? folderColors.indigo)[1] : NO_FOLDER_COLOR;
  };
  const live = useRef({ startHour, day, today, store, setDay, timed: model.timed, placeCard: (_entry: TtUnplaced, _minute: number) => {} });
  live.current.startHour = startHour;
  live.current.day = day;
  live.current.today = today;
  live.current.store = store;
  live.current.setDay = setDay;
  live.current.timed = model.timed;

  // The now line moves every minute.
  useEffect(() => {
    if (fixedNow !== undefined) return;
    const t = setInterval(() => setNowMin(nowMinutesOf()), 60_000);
    return () => clearInterval(t);
  }, [fixedNow]);

  // Observe effective workspace/task text scale for 150% priority drop & 3-overlap 1-line ellipsis.
  useEffect(() => {
    if (largeTextProp === undefined) return observeLargeTextScale(() => rootRef.current, setMeasuredLarge);
  }, [largeTextProp]);

  // A new day opens at the now line (a third down the view) or at its first block / 08:00; open sheets close.
  const shownDay = useRef(day);
  /** B 1단계 '이 할 일의 다른 시간': the block whose sheet opens once its day is shown. */
  const openOnDay = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (shownDay.current !== day) {
      shownDay.current = day; cancelDoneReveal(); setPickingExtra(null); setPlacingKey(null);
      setSheet(openOnDay.current ? { kind: 'block', key: openOnDay.current } : null);
      openOnDay.current = null;
    }
    // 12/8: a day a swipe turned to slides in from the side the finger came from.
    const slide = slideFrom.current;
    slideFrom.current = 0;
    if (slide) slideIn(gridRef.current, slide);
    const body = bodyRef.current;
    if (!body) return;
    // A day turned under a lifted block keeps the time the finger holds: the grid goes back to where it was on screen (today
    // has rows above the timetable that other days do not, and an earlier block starts a day's grid earlier).
    const held = pressRef.current;
    if (held?.lifted) {
      const grid = gridRef.current;
      if (grid && Number.isFinite(held.anchor)) body.scrollTop += grid.getBoundingClientRect().top + minuteY(0, startHour) - held.anchor;
      return;
    }
    const first = day === today ? nowMinutesOf() : Math.min(8 * 60, ...model.timed.map(t => t.startMin));
    body.scrollTop = Math.max(0, minuteY(first, startHour) - (day === today ? body.clientHeight / 3 : TT_SLOT_PX));
  }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  // 시간표 v5 + next14 #7: shrink the visible scroll viewport above FinishBar / bottom snackbar (0px overlap)
  // and scroll just enough when a previously visible block (e.g. next slot) or bottom block was clipped.
  useLayoutEffect(() => {
    const rootBottom = rootRef.current?.getBoundingClientRect().bottom ?? 0;
    const next = timetableBarCut(rootBottom, barMetrics.barTop, barMetrics.space);
    setBarCut(old => (old === next ? old : next));
  }, [barMetrics.barTop, barMetrics.space]);

  const lastCut = useRef(0);
  useLayoutEffect(() => {
    const body = bodyRef.current, before = lastCut.current;
    lastCut.current = barCut;
    if (!body || barCut <= before) return;
    const delta = barCut - before;
    const bodyRect = body.getBoundingClientRect();
    const grid = gridRef.current;
    const blocks = grid
      ? [...grid.querySelectorAll<HTMLElement>('[data-v4-tt-block]')].map(el => {
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, done: el.classList.contains(s.done) };
        })
      : [];
    const shift = timetableScrollForClipped({
      bodyTop: bodyRect.top,
      oldBottom: bodyRect.bottom + delta,
      newBottom: bodyRect.bottom,
      scrollTop: body.scrollTop,
      scrollHeight: body.scrollHeight,
      oldClientHeight: body.clientHeight + delta,
      blocks,
    });
    if (shift > 0) body.scrollTop += shift;
  }, [barCut]);
  // The menu row '오늘 빈 시간에 놓기' belongs to this view; it goes with it.
  useEffect(() => () => setMenuTop(null), []);

  // The write sheet rides on the keyboard (visualViewport; iOS keeps fixed bars under it otherwise).
  useEffect(() => {
    if ((sheet?.kind !== 'write' && sheet?.kind !== 'more') || typeof window === 'undefined') { setInset(0); return; }
    const vv = window.visualViewport;
    const update = () => setInset(keyboardInset(vv, window.innerHeight));
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    return () => { vv?.removeEventListener('resize', update); vv?.removeEventListener('scroll', update); };
  }, [sheet?.kind]);

  async function commit(res: TtResult | (TtDropResult & { subTone?: 'warn' })): Promise<boolean> {
    if (!res.ok) { if (res.message) snack({ text: res.message }); return false; }
    try {
      await store.commitOps(res.ops);
      const sub = 'sub' in res && res.sub ? { sub: res.sub } : {};
      const subTone = 'subTone' in res && res.subTone ? { subTone: res.subTone } : {};
      if ('snack' in res && res.snack) snack(res.snack());
      else if (res.text) snack({ text: res.text, ...sub, ...subTone, undo: res.undo ? { firstOpId: res.ops[0].opId } : undefined, redoDone: res.redoDone, ...(res.finish ? { finish: res.finish } : {}) });
      return true;
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
      return false;
    }
  }

  // ---- long press: 0.45 s still lifts a block (buzz); 0.35 s still lifts a '시간 없음' card (15-min snap) ----
  const drag = useRef<{ end: (keepLift?: boolean) => void; lifted: (p: Press) => void; endCard: () => void; liftCard: (cd: CardDrag) => void }>({
    end: () => {}, lifted: () => {}, endCard: () => {}, liftCard: () => {},
  });
  useEffect(() => {
    let frame = 0;
    let cardFrame = 0;
    const place = () => {
      const p = pressRef.current, grid = gridRef.current;
      if (!p?.lifted || !grid) return;
      const isBlockSlot = p.subject.kind === 'task' && !!p.subject.block;
      const at = isBlockSlot
        ? dragStartMinutesSnapped(
            p.lastY, grid.getBoundingClientRect().top, p.grab, blockDurationMinutes(p.info), live.current.startHour, TT_HOUR_PX, BLOCK_SNAP_MINUTES,
          )
        : dragStartMinutes(p.lastY, grid.getBoundingClientRect().top, p.grab, p.info, live.current.startHour);
      if (at !== p.at) { p.at = at; setLift({ key: p.key, at, origin: p.origin, item: p.item, turns: !!p.dayMove }); }
    };
    const cardTarget = (cd: CardDrag, y: number) => {
      const body = bodyRef.current, grid = gridRef.current;
      if (!body || !grid) return null;
      return resolveCardDrop(y, {
        body: body.getBoundingClientRect(), gridTop: grid.getBoundingClientRect().top, startHour: live.current.startHour,
        durationMin: cd.durationMin, unknownRepeat: cd.unknownRepeat,
      });
    };
    const updateCardDrag = () => {
      const cd = cardDragRef.current;
      if (!cd?.lifted) return;
      const target = cardTarget(cd, cd.y);
      const minute = target?.action === 'place' ? target.minute : null;
      const overlapText = minute === null ? null : overlapHintText(findOverlaps(live.current.timed, minute, cd.durationMin, cd.key));
      setCardDrag({ key: cd.key, title: cd.entry.title, durationMin: cd.durationMin, x: cd.x, y: cd.y, over: minute !== null, minute, overlapText });
    };
    const cardLoop = () => {
      const cd = cardDragRef.current, body = bodyRef.current;
      if (!cd?.lifted || !body) { cardFrame = 0; return; }
      const box = body.getBoundingClientRect();
      const edgeScroll = cardEdgeScrollStep(cd.y, box.top, box.bottom, cd.armed);
      cd.armed = edgeScroll.armed;
      if (edgeScroll.step) {
        body.scrollTop += edgeScroll.step;
        updateCardDrag();
      }
      cardFrame = requestAnimationFrame(cardLoop);
    };
    const endCard = () => {
      const cd = cardDragRef.current;
      if (cd) clearTimeout(cd.timer);
      cardDragRef.current = null;
      cancelAnimationFrame(cardFrame); cardFrame = 0;
      setCardDrag(null);
    };
    const loop = () => {
      const p = pressRef.current, body = bodyRef.current;
      if (!p?.lifted || !body) { frame = 0; return; }
      const r = body.getBoundingClientRect(), step = edgeScrollStep(p.lastY, r.top, r.bottom);
      if (step) body.scrollTop += step;
      // 12/8: held at the left or right edge, a block that may change days goes to the day before or after, one more each 0.6 s.
      const side = p.dayMove ? edgeDaySide(p.lastX, r.left, r.right, p.x) : 0;
      const now = performance.now();
      const hold = edgeHold(p.hold, side, now);
      p.hold = hold.hold;
      if (side !== p.edge) { p.edge = side; setEdge(side); }
      if (hold.step) {
        const grid = gridRef.current;
        p.anchor = grid ? grid.getBoundingClientRect().top + minuteY(0, live.current.startHour) : NaN;
        p.day = addDays(p.day, hold.step);
        live.current.setDay(p.day);
        try { navigator.vibrate?.(LIFT_VIBRATE_MS); } catch { /* no vibration here */ }
      }
      place();
      frame = requestAnimationFrame(loop);
    };
    const end = (keepLift = false) => {
      const p = pressRef.current;
      if (p) { clearTimeout(p.timer); if (p.lifted) liftedEl(p.key)?.style.removeProperty('--tt-dx'); }
      pressRef.current = null;
      cancelAnimationFrame(frame); frame = 0;
      setPressKey(null);
      setEdge(0);
      if (!keepLift) setLift(null);
    };
    // 12/8 날 넘기기: a finger that went down on the empty grid and moves sideways (1.5x, after 10px) views another day.
    const swipeMove = (e: PointerEvent): boolean => {
      const sw = swipeRef.current;
      if (!sw || e.pointerId !== sw.id) return false;
      const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
      if (!sw.axis) {
        sw.axis = swipeAxis(dx, dy);
        // Up or down first: the page scrolls and the day stays (the browser takes the finger, pan-y).
        if (sw.axis === 'y') { swipeRef.current = null; return true; }
        if (!sw.axis) return true;
      }
      if (e.timeStamp - sw.st >= 60) { sw.sx = sw.cx; sw.st = sw.t; }
      sw.cx = e.clientX; sw.t = e.timeStamp;
      const grid = gridRef.current;
      if (grid) grid.style.transform = `translateX(${swipeFollowPx(dx)}px)`;
      return true;
    };
    const swipeUp = (e: PointerEvent): boolean => {
      const sw = swipeRef.current;
      if (!sw || e.pointerId !== sw.id) return false;
      swipeRef.current = null;
      // Not sideways (a tap, or still): the press under it, if any, has its own up.
      if (sw.axis !== 'x') return false;
      // A swipe is not a tap on the slot it started on.
      suppressUntil.current = Date.now() + TT_SUPPRESS_CLICK_MS;
      const speed = (e.clientX - sw.sx) / Math.max(1, e.timeStamp - sw.st);
      const turn = swipeDayStep(e.clientX - sw.x, speed, bodyRef.current?.clientWidth || window.innerWidth);
      settleGrid(gridRef.current, !turn);
      if (!turn) return true;
      slideFrom.current = turn;
      live.current.setDay(addDays(live.current.day, turn));
      return true;
    };
    drag.current = {
      end,
      lifted: p => {
        p.lifted = true;
        // Lifted: the finger moves the block from here on, never the day's swipe.
        swipeRef.current = null;
        setPressKey(null);
        setLift({ key: p.key, at: p.from, origin: p.origin, item: p.item, turns: !!p.dayMove });
        try { navigator.vibrate?.(LIFT_VIBRATE_MS); } catch { /* no vibration here */ }
        window.getSelection()?.removeAllRanges();
        if (!frame) frame = requestAnimationFrame(loop);
      },
      endCard,
      liftCard: cd => {
        cd.lifted = true;
        clearTimeout(cd.timer);
        setPlacingKey(null);
        setPickingExtra(null);
        try { cd.el.setPointerCapture(cd.pid); } catch { /* ignore capture failure */ }
        try { navigator.vibrate?.(LIFT_VIBRATE_MS); } catch { /* no vibration here */ }
        window.getSelection()?.removeAllRanges();
        updateCardDrag();
        if (!cardFrame) cardFrame = requestAnimationFrame(cardLoop);
      },
    };
    const move = (e: PointerEvent) => {
      const cd = cardDragRef.current;
      if (cd && e.pointerId === cd.pid) {
        cd.x = e.clientX; cd.y = e.clientY;
        const kind = cardPressMove(cd.lifted, cd.x - cd.x0, cd.y - cd.y0);
        if (kind === 'scroll') { clearTimeout(cd.timer); cd.scrolling = true; return; }
        if (kind === 'drag') updateCardDrag();
        return;
      }
      const rz = resizeRef.current;
      if (rz) {
        const dy = e.clientY - rz.startY;
        const next = resizeDurationMinutesSnapped(rz.startMin, rz.initialMin, dy, TT_HOUR_PX, BLOCK_SNAP_MINUTES);
        if (!rz.moved && (Math.abs(dy) >= 4 || next !== rz.initialMin)) {
          rz.moved = true;
          rz.minutes = next;
          setResizing({ key: rz.key, minutes: next });
        } else if (rz.moved && next !== rz.minutes) {
          rz.minutes = next;
          setResizing({ key: rz.key, minutes: next });
        }
        return;
      }
      // 12/11: a finger on a block that moves before the long press is no press any more (no lift, no tap); if it goes
      // sideways it is the day's swipe, the same as on the empty grid (it started with the press, startSwipe).
      const p = pressRef.current;
      if (p && pressMove(p.lifted, e.clientX - p.x, e.clientY - p.y) === 'cancel') end();
      if (swipeMove(e)) return;
      if (!p?.lifted) return;
      p.lastY = e.clientY; p.lastX = e.clientX;
      // The block leans the finger's way a little (at most 48px), so going sideways to an edge shows.
      if (p.dayMove) liftedEl(p.key)?.style.setProperty('--tt-dx', swipeFollowPx(e.clientX - p.x) + 'px');
      place();
    };
    // Once lifted or resizing, the finger moves the block or card, not the page; a sideways swipe is the timetable's too.
    const touchMove = (e: TouchEvent) => {
      if ((pressRef.current?.lifted || resizeRef.current?.moved || swipeRef.current?.axis === 'x' || cardDragRef.current?.lifted) && e.cancelable) e.preventDefault();
    };
    const up = (e: PointerEvent) => {
      const cd = cardDragRef.current;
      if (cd && e.pointerId === cd.pid) {
        if (!cd.lifted) {
          const row = cd.el.parentElement;
          if (cd.scrolling && row) {
            suppressUntil.current = Date.now() + TT_SUPPRESS_CLICK_MS;
            const dx = cardSwipeFallback(e.clientX - cd.x0, e.clientY - cd.y0, cd.initialLeft, row.scrollLeft);
            if (dx) row.scrollLeft += dx;
          }
          endCard();
          return;
        }
        suppressUntil.current = Date.now() + TT_SUPPRESS_CLICK_MS;
        const drop = cardTarget(cd, e.clientY);
        endCard();
        if (drop?.action === 'place') live.current.placeCard(cd.entry, drop.minute);
        else if (drop) snack({ text: drop.notice });
        return;
      }
      const rz = resizeRef.current;
      if (rz) {
        resizeRef.current = null;
        if (!rz.moved) { setResizing(null); return; }
        suppressUntil.current = Date.now() + TT_SUPPRESS_CLICK_MS;
        if (rz.minutes === rz.initialMin) { setResizing(null); return; }
        const { store: st } = live.current;
        void commit(ttLength(st, rz.subject, rz.minutes, 'resize')).finally(() => setResizing(null));
        return;
      }
      if (swipeUp(e)) return;
      const p = pressRef.current;
      if (!p) return;
      if (!p.lifted) { end(); return; }
      suppressUntil.current = Date.now() + TT_SUPPRESS_CLICK_MS;
      const { store: st, today: t } = live.current;
      // Back on its own day before letting go: the same-day move.
      if (p.day === p.origin) {
        if (p.at === p.from) { end(); return; }
        end(true);
        void commit(ttSetTime(st, p.subject, p.origin, p.at, t, 'move')).finally(() => setLift(null));
        return;
      }
      // 12/8: let go on another day — the block sheet's own day move at the dropped time (이 칸만 · 다른 날로 · 이번만), its
      // notice and 되돌리기. Refused, the view goes back to the block's own day.
      end(true);
      const saved = p.dayMove === 'once' && p.subject.kind === 'repeat' ? detachOnce(p.subject, p.day, p.at)
        : p.dayMove === 'task' || p.dayMove === 'block' ? commit(ttMoveDay(st, p.subject, p.dayMove, p.origin, p.day, p.at, t))
        : Promise.resolve(false);
      void saved.then(ok => { if (!ok) live.current.setDay(p.origin); }).finally(() => setLift(null));
    };
    // The system took the finger (pointercancel, blur) while a lifted block was over another day: nothing moved, so the view
    // goes back to the block's own day.
    const lost = () => {
      const p = pressRef.current;
      if (p?.lifted && p.day !== p.origin) live.current.setDay(p.origin);
      cancel();
    };
    const cancel = () => {
      resizeRef.current = null; setResizing(null);
      if (swipeRef.current) { swipeRef.current = null; settleGrid(gridRef.current, true); }
      endCard();
      end();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', lost);
    window.addEventListener('blur', lost);
    document.addEventListener('touchmove', touchMove, { passive: false });
    return () => {
      cancel();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', lost);
      window.removeEventListener('blur', lost);
      document.removeEventListener('touchmove', touchMove);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function startBlockResize(e: ReactPointerEvent<HTMLSpanElement>, item: TtTimed) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (item.kind !== 'task' || item.slotKind !== 'block' || !item.block) return;
    if (store.readOnly || item.done) return;
    e.stopPropagation();
    drag.current.end();
    const initialMin = blockDurationMinutes(item.durationInfo);
    resizeRef.current = { key: item.key, subject: subjectOf(item), startMin: item.startMin, initialMin, minutes: initialMin, startY: e.clientY, moved: false };
  }

  function pressBlock(e: ReactPointerEvent<HTMLDivElement>, item: TtPlaced) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as Element | null)?.closest('[data-v4-tt-resize]')) return;
    // v5 r2: no circle on the block any more; the whole block lifts.
    if (!canLiftBlock({ done: item.done, onCheck: false, readOnly: store.readOnly, sheetOpen: !!sheet })) return;
    drag.current.end();
    const rect = e.currentTarget.getBoundingClientRect();
    const p: Press = { key: item.key, subject: subjectOf(item), info: item.durationInfo, from: item.startMin, at: item.startMin,
      x: e.clientX, y: e.clientY, lastY: e.clientY, grab: e.clientY - rect.top + 2, lifted: false,
      origin: day, day, item, dayMove: ttDayMoveKind(item, day, today), lastX: e.clientX, hold: null, edge: 0, anchor: NaN,
      timer: setTimeout(() => { if (pressRef.current === p) drag.current.lifted(p); }, LONG_PRESS_MS) };
    pressRef.current = p;
    setPressKey(item.key);
  }

  /** 12/8 날 넘기기: a finger down on the grid may become a sideways swipe to the next or previous day — 12/11 on a block too
   *  (its press goes first, pressBlock; moved before the long press it is no press, move()). Not on a block being resized. */
  function startSwipe(e: ReactPointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) {
      // A second finger (a pinch) ends the swipe.
      if (swipeRef.current) { swipeRef.current = null; settleGrid(gridRef.current, true); }
      return;
    }
    if (resizeRef.current || pressRef.current?.lifted) return;
    swipeRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null, cx: e.clientX, t: e.timeStamp, sx: e.clientX, st: e.timeStamp };
  }

  // ---- sheets ----
  const close = () => setSheet(null);
  const freeSlot = () => nextFreeSlot(model.timed, day === today, nowMin);
  function openPick(at: number | null) {
    if (store.readOnly) return;
    setSheet({ kind: 'pick', at });
  }
  function openWrite(at: number, back: boolean) {
    if (store.readOnly) return;
    // A line written here and undone gives its text back (v8).
    const back2 = wm.draft ? null : undoneWriteText(wm.written, wm.written ? store.getTask(wm.written.id) : undefined, Date.now());
    if (back2 !== null) { wm.draft = back2; wm.written = null; }
    const def = defaultWriteFolder(wm.last, Date.now(), folders);
    flushSync(() => { setWFold(def); setWOrder(chipsFor(folders, store.getTasks(), def)); setWFind(null); setSheet({ kind: 'write', at, back }); });
    // Focus inside the tap: a phone opens its keyboard only then.
    inputRef.current?.focus({ preventScroll: true });
  }
  function keepDraft() { if (inputRef.current) wm.draft = inputRef.current.value; }
  function dismiss() {
    if (sheet?.kind === 'write') {
      keepDraft();
      close();
      if (wm.draft.trim()) snack({ text: '쓰던 글은 남겨 뒀어요' });
      return;
    }
    close();
  }
  async function saveWrite() {
    const el = inputRef.current;
    if (!el || sheet?.kind !== 'write' || store.readOnly) return;
    const text = el.value;
    const res = ttWrite(store, { text, folderId: wFold, folderName: folderName(wFold), day, minute: sheet.at });
    if (!res.ok) {
      if (res.message === TT_FOLDER_GONE) { setWFold(null); el.focus({ preventScroll: true }); }
      if (res.message) snack({ text: res.message }); else el.focus();
      return;
    }
    wm.last = { folderId: wFold, at: Date.now() };
    wm.draft = '';
    wm.written = res.id ? { id: res.id, text: text.trim(), at: Date.now() } : null;
    close();
    if (!await commit(res)) { wm.draft = text; wm.written = null; }
  }
  function pressCard(e: ReactPointerEvent<HTMLButtonElement>, entry: TtUnplaced) {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (!canStartCardPress({ readOnly: store.readOnly, sheetOpen: !!sheet })) return;
    drag.current.end();
    drag.current.endCard();
    const { minutes: durationMin, unknownRepeat } = cardDurationMinutes(entry);
    const cd: CardDrag = {
      key: entry.key, entry, pid: e.pointerId,
      x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
      lifted: false, armed: false, durationMin, unknownRepeat, scrolling: false, initialLeft: e.currentTarget.parentElement?.scrollLeft ?? 0,
      el: e.currentTarget,
      timer: setTimeout(() => { if (cardDragRef.current === cd && !cd.scrolling) drag.current.liftCard(cd); }, TT_CARD_HOLD_MS),
    };
    cardDragRef.current = cd;
  }
  function tapCard(entry: TtUnplaced) {
    if (Date.now() < suppressUntil.current || store.readOnly) return;
    setPickingExtra(null);
    setPlacingKey(old => togglePlacingKey(old, entry.key));
  }
  function placeCard(entry: TtUnplaced, minute: number) {
    if (store.readOnly || !model.unplaced.some(u => u.key === entry.key)) return;
    close();
    setPlacingKey(null);
    const { minutes: durationMin } = cardDurationMinutes(entry);
    const overlaps = findOverlaps(model.timed, minute, durationMin, entry.key);
    const res = ttSetTime(store, subjectOf(entry), day, minute, today, 'place');
    if (!res.ok) { void commit(res); return; }
    const notice = cardPlaceNotice({ title: entry.title, startMin: minute, durationMin, overlaps, baseText: res.text });
    void commit({ ...res, text: notice.text, sub: notice.sub, subTone: notice.warn ? 'warn' : undefined });
  }
  live.current.placeCard = placeCard;

  function place(entry: TtUnplaced, at: number) {
    close();
    void commit(ttSetTime(store, subjectOf(entry), day, at, today, 'place'));
  }
  function placeTaskAt(task: TuTask, at: number, forceBlock = false) {
    close();
    void commit(ttSetTime(store, { kind: 'task', task }, day, at, today, 'place', { forceBlock }));
  }
  function pickSlot(at: number, e?: ReactMouseEvent<HTMLButtonElement>) {
    if (Date.now() < suppressUntil.current || store.readOnly) return;
    if (placingEntry) {
      const { minutes: durationMin, unknownRepeat } = cardDurationMinutes(placingEntry);
      const rect = gridRef.current?.getBoundingClientRect();
      const minute = e && e.clientY > 0 && rect && rect.height > 0
        ? snapCardStartMinutes(e.clientY, rect.top, startHour, durationMin, { unknownRepeat })
        : Math.max(startHour * 60, Math.min(latestCardStart(durationMin, unknownRepeat), at));
      placeCard(placingEntry, minute);
      return;
    }
    if (pickingExtra) {
      const task = pickingExtra;
      setPickingExtra(null);
      void commit(ttSetTime(store, { kind: 'task', task }, day, at, today, 'place', { forceBlock: true }));
      return;
    }
    openPick(at);
  }
  /**
   * A candidate of '시간 없음 · 이번 주 안에' (decision #5): the same 할 일 메뉴 as everywhere, with '오늘 빈 시간에 놓기: 15:00 ·
   * 16:00 · 고르기' on top. A chip puts it on this day at that time; closing the menu leaves it without a time. Without the
   * menu (outside TaskActions) it goes to the next free slot as before.
   */
  function openPlaceMenu(task: TuTask) {
    if (store.readOnly) return;
    close();
    if (!actions) { void commit(ttSetTime(store, { kind: 'task', task }, day, freeSlot(), today, 'place')); return; }
    setMenuTop(placeMenuTop({ task, store, day, today, nowMin, startHour, timed: model.timed, commit }));
    actions.openMenu(task.id);
  }
  /**
   * 시간표 다른 날로 v1.1 (mockup 장면 a): a day picked in the block's day sheet — the lifted block's other-day drop at the
   * block's own time (ttMoveDay: this block only, or the task's own time; ttDetachOnce: this occurrence only), so the saves,
   * 되돌리기 and the follow-move question are those already in use. The view stays on the day being looked at; the notice
   * says where it went ("12월 17일 (목) 14:00으로 옮겼어요"; a repeat keeps the 이번만 notice and its '반복 자세히 ›').
   */
  async function moveToDay(item: TtTimed, toDay: string): Promise<boolean> {
    const kind = ttDayMoveKind(item, day, today);
    const subject = subjectOf(item);
    if (store.readOnly || !kind || !ttDayPickable(toDay, today, day)) return false;
    if (kind === 'once') return subject.kind === 'repeat' ? detachOnce(subject, toDay, item.startMin) : false;
    const res = ttMoveDay(store, subject, kind, day, toDay, item.startMin, today);
    return commit(res.ok ? { ...res, text: ttMovedText(toDay, item.startMin), snack: undefined } : res);
  }
  /** This occurrence to that day at that time (the sheet's 이번만 다른 날로, or a lifted repeat block let go on another day). */
  async function detachOnce(subject: Extract<TtSubject, { kind: 'repeat' }>, targetDay: string, minute: number, done?: () => void): Promise<boolean> {
    if (store.readOnly) return false;
    const res = ttDetachOnce(store, subject, targetDay, minute);
    if (!res.ok) { if (res.message) snack({ text: res.message }); return false; }
    const series = activeSeriesFor(subject.repeat, store.getRepeats(), store.getOccurrences(), subject.day);
    const canDetail = !isPastRule(series, subject.day);
    try {
      await store.commitOps(res.ops);
      done?.();
      snack({ text: res.text, duration: 7000, undo: { firstOpId: res.ops[0].opId },
        subLink: canDetail ? { prefix: DETACH_SUB_PREFIX, label: DETACH_SUB_LINK, run: () => openRepeatDetail({ repeatId: series.id, day: subject.day }) } : undefined });
      return true;
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
      return false;
    }
  }
  /** 반복 블록의 기록하기 (다른 날로 v1.3): the repeat row's 진행률 save, its notice and 되돌리기. */
  async function saveRepeatProgress(item: Extract<TtTimed, { kind: 'repeat' }>, base: number, percent: number): Promise<boolean> {
    if (store.readOnly) return false;
    const op = ttRepeatProgressOp(item.repeat, day, item.occurrence, base, percent, today);
    try {
      await store.commitOps([op]);
      snack({ text: ttProgressSavedText(percent), undo: { firstOpId: op.opId } });
      return true;
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
      return false;
    }
  }
  function toggleDone(item: TtTimed) {
    if (store.readOnly) return;
    void commit(item.done ? ttUncheck(store, subjectOf(item), day, today) : ttFinish(store, subjectOf(item), today));
  }
  const isOngoing = (item: TtTimed) => item.kind === 'task' && !item.done && isOpenOngoing(item.task);

  // Esc cancels an active card drag, closes a sheet (keeping what was written), or clears tap-to-place mode.
  useEffect(() => {
    if (!sheet && !placingKey && !cardDrag) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isImeComposing(e, composing.current)) return;
      e.preventDefault();
      if (cardDragRef.current) { drag.current.endCard(); return; }
      if (sheet) { dismiss(); return; }
      if (placingKey) setPlacingKey(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // A block whose time was cleared elsewhere closes its sheet.
  const shown = (sheet?.kind === 'block' || sheet?.kind === 'more' || sheet?.kind === 'day' || sheet?.kind === 'once' || sheet?.kind === 'rprog') && !model.timed.some(t => t.key === sheet.key) ? null : sheet;
  const target = sheet?.kind === 'pick' ? sheet.at : sheet?.kind === 'write' ? sheet.at : null;
  const slots: number[] = [];
  for (let m = startHour * 60; m < DAY_MINUTES; m += 30) slots.push(m);
  // 12/8: a lifted block carried to another day is drawn there under the finger, as the same element (its key), so the touch
  // that holds it goes on.
  const carried = lift && lift.origin !== day && !placed.some(i => i.key === lift.key) ? { ...lift.item, lane: 0, lanes: 1 } : null;
  const blocks = carried ? [...placed, carried] : placed;
  const bodyTop = lift ? bodyRef.current?.offsetTop ?? 0 : 0;

  const nav = <div className={s.nav} data-v4-tt-nav="">
    <button type="button" aria-label="이전 날" onClick={() => setDay(addDays(day, -1))}>‹</button>
    <b data-v4-tt-day={day}>{ttDayLabel(day)}</b>
    <button type="button" aria-label="다음 날" onClick={() => setDay(addDays(day, 1))}>›</button>
  </div>;

  const blockSheet = () => {
    if (sheet?.kind !== 'block') return null;
    const item = model.timed.find(t => t.key === sheet.key);
    if (!item) return null;
    const dur = blockDurationMinutes(item.durationInfo), end = Math.min(DAY_MINUTES, item.startMin + dur);
    const subject = subjectOf(item), ro = store.readOnly;
    const isBlockSlot = item.kind === 'task' && item.slotKind === 'block';
    const target = { key: item.key, day };
    const ongoing = isOngoing(item);
    // 기록하기 (다른 날로 v1.2–v1.3): a task block records through the list ⋯'s 기록하기 window (RecordSheetFor); a repeat block
    // through the repeat row's 진행률 sheet (a repeat with a goal records by its ring, so it has none, as in the row's menu).
    const fLabels = folderLabels(item.folderId);
    const slotTotal = item.kind === 'task' ? (item.slotTotal ?? 1) : 1;
    const frac = item.kind === 'task' ? slotFractionLabel(item.slotIndex ?? 1, slotTotal) : null;
    const faint = item.kind === 'task' && !!item.faint;
    // 시간표 다른 날로 v1.1 (mockup 장면 a): the 동작 줄 on top — [끝내기 · 다른 날로 · 기록하기 · 자세히] as in the detail
    // mockup. 다른 날로 is the lifted block's own other-day move (ttDayMoveKind: this block only, the task's own time, or this
    // occurrence only); a 하는 중 records first (기록하기, it does not end there).
    const dayMove = ttDayMoveKind(item, day, today);
    const detail = item.kind === 'task'
      ? (actions ? () => { close(); actions.openDetail(item.task.id, item.done ? undefined : target); } : null)
      : () => {
        close();
        const series = activeSeriesFor(item.repeat, store.getRepeats(), store.getOccurrences(), day);
        openRepeatDetail({ repeatId: series?.id ?? item.repeat.id, day });
      };
    const tile = (act: string, icon: string, label: string, onClick: () => void, disabled = false, extra?: Record<string, string>) =>
      <button key={act} type="button" className={s.tile} data-v4-tt-act={act} disabled={disabled} onClick={onClick} {...extra}>
        <i aria-hidden="true">{icon}</i>{label}</button>;
    const recordTile = item.kind === 'task' ? tile('record', '✎', '기록하기', () => { close(); setRecord(item.task.id); }, ro)
      : !item.repeat.goal ? tile('record', '✎', '기록하기', () => setSheet({ kind: 'rprog', key: item.key, base: seenSeq(item.occurrence),
        value: item.occurrence?.percent ?? 0 }), ro)
      : null;
    const others = item.kind === 'task' && slotTotal > 1 ? otherSlots(item.task, timeBlocks, { day, blockId: item.block?.id }) : [];
    return <>
      {/* r2: folder navigation at the top of the block sheet — full path + '폴더 열기 ›' (separate from editing). */}
      {fLabels && item.folderId && (
        <button type="button" className={s.sheetFolder} data-v4-tt-sheet-folder={item.folderId}
          style={{ '--fc': folderColor(item.folderId) } as CSSProperties}
          onClick={() => { close(); openFolder?.(item.folderId!); }}>
          <span className={s.dot} aria-hidden="true" /><span>{folderOpenLabel(fLabels.path)}</span><span className={s.sheetFolderGo} aria-hidden="true">›</span>
        </button>
      )}
      <h3>{item.title}{item.kind === 'repeat' ? ' ↻' : ''}</h3>
      <p className={s.sub}>
        {hm(item.startMin)}–{hm(end)}
        {frac ? ` · ${frac}` : ''}
        {item.kind === 'task' && item.progressLabel ? ` · ${item.progressLabel}` : ''}
        {item.kind === 'task' && item.periodLabel ? ` · ${item.periodLabel}` : ''}
        {item.kind === 'task' && item.subLabel ? ` · ${item.subLabel}` : ''}
        {fLabels && !item.folderId ? ` · ${fLabels.path}` : ''}
      </p>
      {faint && <p className={s.faintNote} data-v4-tt-faint-note="">다른 날에 남아 있는 시간 조각이에요. 필요 없으면 아래에서 뺄 수 있어요.</p>}
      {/* 다른 날로 v1.1 → v1.3: the 동작 줄, one order on every block [끝내기 · 다른 날로 · 기록하기 · 자세히] — finishes (or
        reopens a done one; a 하는 중 has no 끝내기 here, it does not end), moves, records and opens 자세히. */}
      <div className={s.tiles} data-v4-tt-tiles="" role="group" aria-label="동작">
        {!(ongoing && item.kind === 'task') &&
          tile('done', '✓', item.done ? '끝냄 취소' : '끝내기', () => { close(); toggleDone(item); }, ro || (item.kind === 'task' && checkless(item.task)))}
        {dayMove && tile('date', '→', '다른 날로', () => setSheet({ kind: 'day', key: item.key }), ro, { 'data-v4-tt-move': dayMove })}
        {recordTile}
        {detail && tile('detail', '≡', '자세히', detail)}
      </div>
      {!item.done && slotTotal > 1 && !(ongoing && item.kind === 'task') && <p className={s.sub} data-v4-tt-done-note="">끝내면 할 일 하나라서 다른 칸도 함께 끝나요</p>}
      <div className={s.acts}>
        {!item.done && actions && <button type="button" className={s.act} data-v4-tt-act="retime" disabled={ro}
          onClick={() => { close(); actions.openBlockWhen(target); }}>
          다른 시간으로 바꾸기<small>빈 시간 · 직접 입력 · 길이 조절</small>
        </button>}
        {/* B 1단계 '시간 더 잡기' (mockup B ②): another block on any day — the form below (day chips · start · length). */}
        {!item.done && item.kind === 'task' && (
          <button type="button" className={s.act} data-v4-tt-act="extra" disabled={ro}
            onClick={() => setSheet({ kind: 'more', key: item.key })}>
            시간 더 잡기<small>같은 일을 다른 시간에도 놓아요</small>
          </button>
        )}
        {(!item.done || (faint && isBlockSlot)) && <button type="button" className={s.act} data-v4-tt-act="unplace" disabled={ro}
          onClick={() => { close(); void commit(ttClearTime(store, subject, day, today)); }}>
          {slotTotal > 1 || faint ? '이 칸 시간 해제' : '시간 해제'}
          <small>{slotTotal > 1 ? '다른 칸과 목록에는 남아요' : faint ? '할 일과 목록은 그대로예요' : `${day === today ? '오늘' : '그날'} 목록에는 남아요`}</small></button>}
      </div>
      {/* B 1단계 '이 할 일의 다른 시간' (mockup B ①): the task's other slots, numbered over the whole task; one opens that block. */}
      {others.length > 0 && <div className={s.acts} data-v4-tt-others="" role="group" aria-label="이 할 일의 다른 시간">
        <p className={s.othersLab}>이 할 일의 다른 시간</p>
        {others.map(o => <button key={o.key + o.day} type="button" className={s.act} data-v4-tt-other={o.key}
          onClick={() => {
            if (o.day === day) { setSheet({ kind: 'block', key: o.key }); return; }
            openOnDay.current = o.key;
            setDay(o.day);
          }}>{o.text} ›</button>)}
      </div>}
    </>;
  };

  /** B 1단계 '시간 더 잡기' (mockup B ②): the form for the block's task, prefilled from the block (the next day, the same time and length). */
  const moreSheet = (key: string) => {
    const item = model.timed.find(t => t.key === key);
    if (!item || item.kind !== 'task') return null;
    const minutes = item.slotKind === 'block' && item.block ? item.block.minutes : blockDurationMinutes(item.durationInfo);
    return <MoreTimeForm store={store} task={item.task} today={today}
      slot={{ day, startMin: item.startMin, minutes: item.durationInfo.kind === 'unknown' && item.slotKind !== 'block' ? null : minutes }}
      commit={(ops, text) => { close(); void commit({ ok: true, ops, text, undo: true }); }} />;
  };

  /**
   * 시간표 다른 날로 v1.1 (mockup 장면 a 'moveNew'): the time kept ("14:00 그대로"), 내일 · 모레 · 다음 주 같은 요일 chips and
   * this month's calendar (today on, past days dimmed and closed, a dot on a day with a task). A day pressed moves at once.
   */
  const daySheet = (key: string, month: string | undefined) => {
    const item = model.timed.find(t => t.key === key);
    const kind = item ? ttDayMoveKind(item, day, today) : null;
    if (!item || !kind) return null;
    const ro = store.readOnly;
    const end = Math.min(DAY_MINUTES, item.startMin + blockDurationMinutes(item.durationInfo));
    const shownMonth = month ?? monthOf(day < today ? today : day);
    // A repeat asks "이번만 옮길까요?" once (v1.1 질문 1); a task or a block moves at once.
    const pick = (to: string) => { if (kind === 'once') { setSheet({ kind: 'once', key, to }); return; } close(); void moveToDay(item, to); };
    const what = kind === 'block' ? '이 칸만 옮겨요' : kind === 'once' ? '이번만 일반 할 일이 돼요' : null;
    const chips = ttDayChips(today, day);
    return <div data-v4-tt-daysheet={kind}>
      <h3>다른 날로</h3>
      <p className={s.sub}>{item.title} · {ttDotDay(day)} {hm(item.startMin)}–{hm(end)}{what ? ` · ${what}` : ''}</p>
      <p className={s.dayLab}><b data-v4-tt-keep-time="">{hm(item.startMin)} 그대로</b> · {kind === 'once' ? '날짜를 누르면 이번만 옮길지 물어요' : '날짜를 누르면 바로 옮겨요'}</p>
      <div className={s.chips} data-v4-tt-daychips="">
        {chips.map(c => <button key={c.key} type="button" className={s.chip} data-v4-tt-daychip={c.date} disabled={ro}
          onClick={() => pick(c.date)}>{c.label}<small className={s.chipSub}>{c.sub}</small></button>)}
      </div>
      <div className={s.mhead}>
        <button type="button" aria-label="이전 달" disabled={shownMonth <= monthOf(today)}
          onClick={() => setSheet({ kind: 'day', key, month: shiftMonth(shownMonth, -1) })}>‹</button>
        <b data-v4-tt-month={shownMonth}>{ttMonthTitle(shownMonth)}</b>
        <button type="button" aria-label="다음 달" onClick={() => setSheet({ kind: 'day', key, month: shiftMonth(shownMonth, 1) })}>›</button>
      </div>
      <div className={s.mini} role="group" aria-label={ttMonthTitle(shownMonth)}>
        {'월화수목금토일'.split('').map(w => <span key={w} className={s.wd} aria-hidden="true">{w}</span>)}
        {ttMonthWeeks(shownMonth).flat().map((d, i) => d === null ? <span key={'x' + i} aria-hidden="true" /> :
          <button key={d} type="button" className={[s.md, d < today ? s.mdPast : '', d === today ? s.mdToday : '', d === day ? s.mdCur : '', taskDays.has(d) ? s.mdDot : ''].filter(Boolean).join(' ')}
            data-v4-tt-pickday={d} disabled={ro || !ttDayPickable(d, today, day)} aria-label={ttDayAria(d) + (d === today ? ', 오늘' : '') + (d === day ? ', 지금 날' : '')}
            onClick={() => pick(d)}>{Number(d.slice(8))}</button>)}
      </div>
    </div>;
  };

  /**
   * 다른 날로 v1.3 (Codex 12/9 B-3, TIMETABLE-MOVE v1.1 '반복 확인 문장'): "이번만 옮길까요?" — "12월 10일 (목) 10:00으로 이번만
   * 옮겨요. 다음 주부터는 원래대로 수요일이에요."; the same repeat on that day is said first (그날 두 번 보여요). [이번만 옮기기]
   * detaches this occurrence (ttDetachOnce, its notice and 되돌리기); 앞으로 모두 goes to 반복 고치기 › (반복 자세히).
   */
  const onceSheet = (key: string, to: string) => {
    const item = model.timed.find(t => t.key === key);
    if (!item || item.kind !== 'repeat' || ttDayMoveKind(item, day, today) !== 'once') return null;
    const series = activeSeriesFor(item.repeat, store.getRepeats(), store.getOccurrences(), day) ?? item.repeat;
    const twice = ttOnceTwice(series, to);
    return <div data-v4-tt-oncesheet={to}>
      <h3>이번만 옮길까요?</h3>
      <p className={s.sub}>{item.title} ↻ · {ttDotDay(day)} {hm(item.startMin)}</p>
      {twice && <p className={s.onceTwice} data-v4-tt-once-twice="">{TT_ONCE_TWICE}</p>}
      <p className={s.onceText} data-v4-tt-once-text="">{ttOnceText(to, item.startMin, series.rule, day)}</p>
      <div className={s.onceBtns}>
        <button type="button" className={s.chip} data-v4-tt-once="back" onClick={() => setSheet({ kind: 'day', key })}>다른 날 고르기</button>
        <button type="button" className={s.chip + ' ' + s.chipGo} data-v4-tt-once="go" disabled={store.readOnly}
          onClick={() => { close(); void moveToDay(item, to); }}>이번만 옮기기</button>
      </div>
      {!isPastRule(series, day) && <div className={s.acts}>
        <button type="button" className={s.act} data-v4-tt-once-edit="" onClick={() => { close(); openRepeatDetail({ repeatId: series.id, day }); }}>
          반복 고치기 ›<small>앞으로 모두 바꾸려면</small></button>
      </div>}
    </div>;
  };
  /** 다른 날로 v1.3: a repeat block's 기록하기 — the repeat row's 진행률 (0 · 20 · … · 100%, or a number), saved with 되돌리기. */
  const rprogSheet = (sh: Extract<TtSheet, { kind: 'rprog' }>) => {
    const item = model.timed.find(t => t.key === sh.key);
    if (!item || item.kind !== 'repeat' || item.repeat.goal) return null;
    const ok = Number.isInteger(sh.value) && sh.value >= 0 && sh.value <= 100;
    return <div data-v4-tt-rprog="">
      <h3>기록하기</h3>
      <p className={s.sub}>{item.title} ↻ · {ttDotDay(day)} · 진행률</p>
      <div className={s.chips + ' ' + s.adjust} data-v4-tt-rprog-steps="">
        {TT_PROGRESS_STEPS.map(v => <button key={v} type="button" className={s.chip} aria-pressed={sh.value === v} data-v4-tt-rprog-step={v}
          onClick={() => setSheet({ ...sh, value: v })}>{v}%</button>)}
      </div>
      <label className={s.progRow}><span>진행률</span>
        <input type="number" inputMode="numeric" min={0} max={100} step={1} value={Number.isNaN(sh.value) ? '' : sh.value}
          onChange={e => setSheet({ ...sh, value: e.target.value === '' ? NaN : Number(e.target.value) })} /><span>%</span></label>
      <div className={s.onceBtns}>
        <button type="button" className={s.chip} onClick={() => setSheet({ kind: 'block', key: sh.key })}>취소</button>
        <button type="button" className={s.chip + ' ' + s.chipGo} data-v4-tt-rprog-save="" disabled={store.readOnly || !ok}
          onClick={() => { close(); void saveRepeatProgress(item, sh.base, sh.value); }}>저장</button>
      </div>
    </div>;
  };

  const candidate = (task: TuTask, meta: string) => <button key={task.id} type="button" className={s.pick} data-v4-tt-candidate={task.id}
    style={{ '--fc': folderColor(task.folder_id) } as CSSProperties} onClick={() => openPlaceMenu(task)}>
    <span className={s.dot} aria-hidden="true" /><span className={s.pickTitle}>{task.title.trim() || '제목 없음'}</span><span className={s.f}>{meta}</span></button>;
  const slotCandidate = (task: TuTask, at: number, extraMeta?: string) => {
    const slotsOnDay = taskSlots(task, timeBlocks, day);
    const elig = canPlaceBlockOnDay(task, timeBlocks, day);
    const fName = folderName(task.folder_id) ?? TT_NO_FOLDER;
    const meta = !elig.ok ? elig.message
      : slotsOnDay.length > 0 ? `${hm(slotsOnDay[0].start)} 있음 · 한 칸 더`
      : extraMeta ? `${extraMeta} · ${fName}` : fName;
    return <button key={task.id} type="button" className={s.pick} data-v4-tt-place={task.id} disabled={!elig.ok}
      style={{ '--fc': folderColor(task.folder_id) } as CSSProperties}
      onClick={() => placeTaskAt(task, at, slotsOnDay.length > 0)}>
      <span className={s.dot} aria-hidden="true" /><span className={s.pickTitle}>{task.title.trim() || '제목 없음'}</span>
      <span className={s.f}>{meta}</span></button>;
  };
  const pickSheet = (at: number | null) => {
    const list = at === null, dayName = day === today ? '오늘' : monthDay(day);
    const ogList = list ? ongoingWaiting : ongoingAll;
    const wkList = list ? period.week : periodAll.week;
    const moList = list ? period.month : periodAll.month;
    // When tapping an empty slot, also offer open day-tasks already placed on this day (under the 4/day limit) for adding another slot.
    const seenIds = new Set<string>([
      ...model.unplaced.filter(u => u.kind === 'task').map(u => u.task.id),
      ...ogList.map(t => t.id), ...wkList.map(t => t.id), ...moList.map(t => t.id),
    ]);
    const placedExtras = list ? [] : tasks.filter(t =>
      !t.deleted_at && !t.parent_id && t.status === 'open' && !seenIds.has(t.id)
      && t.do_unit === 'day' && t.do_date === day && taskSlots(t, timeBlocks, day).length > 0
      && canPlaceBlockOnDay(t, timeBlocks, day).ok,
    );
    // 오늘 화면 정리 2 — D5 (규칙 3): an empty cell also takes a subtask of this day — its own time ('따로 정하기'), not a block.
    const subs = list ? [] : subCandidatesOn(tasks, day);
    const hasAny = list ? adr.total > 0 : (model.unplaced.length + ogList.length + wkList.length + moList.length + placedExtras.length + subs.length > 0);
    return <>
      <h3>{list ? '시간 없는 할 일' : `${hm(at)}에 놓을 할 일`}</h3>
      <p className={s.sub}>{list ? '고르면 할 일 메뉴에서 빈 시간에 놓을 수 있어요' : '고르면 30분으로 들어갑니다'}</p>
      {list && hasAny && <p className={s.sub}>직접 끌려면 ‘목록’에서 할 일 제목을 길게 누르세요.</p>}
      <button type="button" className={s.pick + ' ' + s.pickWrite} data-v4-tt-write={at ?? ''} onClick={() => openWrite(at ?? freeSlot(), true)}>
        <span className={s.dot} aria-hidden="true" />+ 새 할 일 쓰기{at !== null ? ` · ${hm(at)}` : ''}</button>
      {model.unplaced.length > 0 && <div className={s.gl} data-v4-tt-group="none">{dayName} · 시간 없음</div>}
      {model.unplaced.map(u => list && u.kind === 'task'
        ? candidate(u.task, [u.progressLabel, isOpenOngoing(u.task) ? '하는 중' : null, folderName(u.folderId) ?? TT_NO_FOLDER].filter(Boolean).join(' · '))
        : <button key={u.key} type="button" className={s.pick} data-v4-tt-place={u.key}
          style={{ '--fc': folderColor(u.folderId) } as CSSProperties} onClick={() => place(u, at ?? freeSlot())}>
          <span className={s.dot} aria-hidden="true" /><span className={s.pickTitle}>{u.title}{u.kind === 'repeat' ? ' ↻' : ''}</span>
          <span className={s.f}>{u.kind === 'repeat' ? '반복 · 이번만' : [u.progressLabel, folderName(u.folderId) ?? TT_NO_FOLDER].filter(Boolean).join(' · ')}</span></button>)}
      {ogList.length > 0 && <><div className={s.gl} data-v4-tt-group="ongoing">하는 중</div>
        {ogList.map(t => list ? candidate(t, folderName(t.folder_id) ?? TT_NO_FOLDER) : slotCandidate(t, at!))}</>}
      {wkList.length > 0 && <><div className={s.gl} data-v4-tt-group="week">이번 주 안에</div>
        {wkList.map(t => list ? candidate(t, folderName(t.folder_id) ?? TT_NO_FOLDER) : slotCandidate(t, at!))}</>}
      {moList.length > 0 && <><div className={s.gl} data-v4-tt-group="month">{Number(day.slice(5, 7))}월 안에</div>
        {moList.map(t => list ? candidate(t, folderName(t.folder_id) ?? TT_NO_FOLDER) : slotCandidate(t, at!))}</>}
      {placedExtras.length > 0 && <><div className={s.gl} data-v4-tt-group="placed">이미 놓인 일 · 한 칸 더</div>
        {placedExtras.map(t => slotCandidate(t, at!))}</>}
      {subs.length > 0 && <><div className={s.gl} data-v4-tt-group="sub">하위 할 일</div>
        {subs.map(({ task: t, subLabel }) => <button key={t.id} type="button" className={s.pick} data-v4-tt-place={t.id} data-v4-tt-sub=""
          style={{ '--fc': folderColor(t.folder_id) } as CSSProperties}
          // B 1단계 (끌기 일반과 같게): one that follows its task gets a time block here (it keeps following); one with its own
          // day takes this time as its own.
          onClick={() => { close(); void commit(t.do_unit === 'none' ? ttSetTime(store, { kind: 'task', task: t }, day, at!, today, 'place') : ttOwnTime(store, t, day, hm(at!), today)); }}>
          <span className={s.dot} aria-hidden="true" /><span className={s.pickTitle}>{t.title.trim() || '제목 없음'}</span>
          <span className={s.f}>{subLabel}</span></button>)}</>}
      {!hasAny && <div className={s.empty}>{day === today ? '오늘' : '이날'} 할 일이 모두 시간표에 있습니다.</div>}
    </>;
  };

  const writeSheet = (at: number, back: boolean) => <>
    <h3>{back && <button type="button" className={s.back} aria-label="할 일 고르기로 돌아가기"
      onClick={() => { keepDraft(); setSheet({ kind: 'pick', at }); }}>‹</button>}{hm(at)}에 새 할 일</h3>
    <p className={s.sub}>{hm(at)}–{hm(Math.min(DAY_MINUTES, at + 30))} · 30분</p>
    <div className={s.wrow} style={{ '--fc': folderColor(wFold) } as CSSProperties} data-v4-tt-wrow={wFold ?? ''}>
      <input ref={inputRef} className={s.win} data-v4-tt-input="" placeholder="할 일 쓰기" autoComplete="off" enterKeyHint="done"
        aria-label="새 할 일" defaultValue={wm.draft}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onBlur={() => { composing.current = false; }}
        onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
          if (e.key !== 'Enter') return;
          // Enter while a Korean syllable is being composed finishes the syllable, not the line.
          if (isImeComposing(e, composing.current)) return;
          e.preventDefault();
          void saveWrite();
        }} />
      <button type="button" className={s.wgo} data-v4-tt-save="" onClick={() => void saveWrite()}>넣기</button>
    </div>
    {/* A chip keeps the keyboard up and what is written; 찾기… lets the keyboard go (the 찾기 창 opens without it). */}
    <FolderChipRow folders={folders} order={wOrder} value={wFold} keepFocus className={s.ttChips}
      choose={id => { setWFold(id); inputRef.current?.focus({ preventScroll: true }); }} find={seed => setWFind(seed)} />
    {wFind !== null && <FolderFind folders={folders} tasks={store.getTasks()} value={wFold} title="폴더 고르기" store={store} seed={wFind}
      back={() => setWFind(null)} close={() => { setWFind(null); inputRef.current?.focus({ preventScroll: true }); }}
      // 되돌리기 of a folder made here: the sheet goes back to 폴더 없음, the text stays (Codex 12/1 FIX 2), and (next14d 5)
      // the field takes focus back from the notice once the undo has landed, unless something else was pressed meanwhile.
      undoMade={made => { setWFold(f => (f === made ? null : f)); setWOrder(o => o.filter(id => id !== made));
        return () => { const a = document.activeElement; if (!a || a === document.body || a.tagName === 'BUTTON') inputRef.current?.focus({ preventScroll: true }); }; }}
      pick={id => { setWFind(null); setWFold(id); setWOrder(o => withPicked(o, id)); inputRef.current?.focus({ preventScroll: true }); }} />}
  </>;

  return <div ref={rootRef} className={s.root} data-v4-timetable={day}>
    {head && typeof document !== 'undefined' ? createPortal(nav, head) : nav}
    {pickingExtra && (
      <div className={s.pickbar} role="status" data-v4-tt-pickbar="">
        <span className={s.pickbarTxt}>‘{pickingExtra.title.trim() || '제목 없음'}’을 놓을 빈칸을 누르세요</span>
        <button type="button" className={s.pickbarBtn} data-v4-tt-pickbar-cancel="" onClick={() => setPickingExtra(null)}>취소</button>
      </div>
    )}
    {/* next48: horizontal '시간 없음' card tray (0.35s long-press drag onto timetable, or tap card -> tap slot). */}
    {model.unplaced.length > 0 ? (
      <section className={s.tray} aria-label="시간 없는 할 일" data-v4-tt-tray="">
        <div className={s.trayHead} data-v4-tt-tray-head="">
          {cardDrag ? (
            <p><b>{cardDrag.title}</b>여기로 돌아와 놓으면 취소</p>
          ) : placingEntry ? (
            <>
              <p><b>{placingEntry.title}</b>넣을 자리를 누르세요</p>
              <button type="button" className={s.trayLink} data-v4-tt-unpick="" onClick={() => setPlacingKey(null)}>취소</button>
            </>
          ) : (
            <>
              <p><b>시간 없음 {model.unplaced.length}</b>끌거나 눌러서 넣어요</p>
              <button type="button" className={s.trayLink} data-v4-tt-adr="" onClick={() => openPick(null)}>
                {extraWaiting > 0 ? `그 외 ${extraWaiting} ›` : '전체 ›'}
              </button>
            </>
          )}
        </div>
        <div className={s.trayList} data-v4-tt-tray-list="">
          {model.unplaced.map(u => {
            const { minutes } = cardDurationMinutes(u);
            const durLabel = cardDurationLabel(minutes);
            const isPressed = placingEntry?.key === u.key;
            const isLifted = cardDrag?.key === u.key;
            return (
              <button key={u.key} type="button"
                className={[s.pill, isLifted && s.pillLifted].filter(Boolean).join(' ')}
                data-v4-tt-card={u.key}
                aria-pressed={isPressed}
                disabled={store.readOnly}
                style={{ '--fc': folderColor(u.folderId) } as CSSProperties}
                aria-label={`${u.title}${u.kind === 'repeat' ? ' 반복' : ''}, ${durLabel}. 길게 눌러 시간표로 끌거나 누른 뒤 시간표 자리를 누르세요`}
                onPointerDown={e => pressCard(e, u)}
                onContextMenu={e => e.preventDefault()}
                onClick={() => tapCard(u)}>
                <svg className={s.pillGrip} viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />
                </svg>
                <span className={s.pillTitle}>{u.title}{u.kind === 'repeat' ? ' ↻' : ''}</span>
                <small className={s.pillDur}>{durLabel}</small>
              </button>
            );
          })}
        </div>
      </section>
    ) : (
      /* v5: '시간 없음 0 · 이번 주 안에 N ›' when no untimed day tasks wait; opens the candidates. */
      <button type="button" className={s.adr} data-v4-tt-adr="" onClick={() => openPick(null)}>
        <b>{adr.label}</b><span className={s.adrT}>{adr.titles}</span><span className={s.adrGo} aria-hidden="true">›</span></button>
    )}
    <div ref={bodyRef} className={s.body} data-v4-tt-body="" data-v4-tt-space={barCut || barMetrics.space || undefined}
      style={barCut ? { marginBottom: barCut } : undefined} onPointerDown={startSwipe}>
      <div ref={gridRef} className={[s.grid, placingEntry && s.gridPlacing].filter(Boolean).join(' ')}
        style={{ height: gridHeight(startHour) }} data-v4-tt-grid="" data-v4-tt-start={startHour}
        data-v4-tt-placing={placingEntry ? placingEntry.key : undefined}
        aria-label={placingEntry ? '오늘 시간표, 넣을 자리를 누르세요' : undefined}>
        {slots.map(m => <Slot key={m} m={m} startHour={startHour} target={m === target} placing={!!placingEntry}
          onPick={e => pickSlot(m, e)} />)}
        {cardDrag?.over && cardDrag.minute !== null && (
          <div className={[s.dropSlot, cardDrag.overlapText && s.dropSlotWarn].filter(Boolean).join(' ')}
            data-v4-tt-drop-slot="" data-v4-tt-overlap={cardDrag.overlapText ?? undefined}
            style={{
              top: minuteY(cardDrag.minute, startHour) + 1,
              height: Math.max(14, Math.round(minuteY(Math.min(DAY_MINUTES, cardDrag.minute + cardDrag.durationMin), startHour) - minuteY(cardDrag.minute, startHour) - 2)),
            }}
            aria-hidden="true">
            {cardDrag.overlapText && <span className={s.dropSlotLabel}>{cardDrag.overlapText}</span>}
          </div>
        )}
        {Array.from({ length: 24 - startHour }, (_, i) => startHour + i).map(h =>
          <div key={'h' + h} className={s.hour} style={{ top: minuteY(h * 60, startHour) }} aria-hidden="true">{String(h).padStart(2, '0')}</div>)}
        {day === today && nowMin >= startHour * 60 && <div className={s.now} data-v4-tt-now="" style={{ top: minuteY(nowMin, startHour) }} />}
        {blocks.map(item => {
          const lifted = lift?.key === item.key ? lift : null;
          const activeResize = resizing?.key === item.key ? resizing : null;
          const minutes = activeResize ? activeResize.minutes : blockDurationMinutes(item.durationInfo);
          const end = Math.min(DAY_MINUTES, (lifted ? lifted.at : item.startMin) + minutes);
          const fLabels = folderLabels(item.folderId);
          const display = blockDisplayParts({ minutes, hasFolder: Boolean(fLabels), lanes: item.lanes });
          const frac = item.kind === 'task' ? slotFractionLabel(item.slotIndex ?? 1, item.slotTotal ?? 1) : null;
          const priority = blockPriorityParts({
            minutes, lanes: item.lanes, device: 'phone', hasPart: Boolean(frac), hasTail: true, largeText,
          });
          const showPart = priority.showPart && Boolean(frac);
          const faint = item.kind === 'task' && !!item.faint;
          const canResize = item.kind === 'task' && item.slotKind === 'block' && !!item.block && !store.readOnly && !item.done
            && (blockDurationMinutes(item.durationInfo) >= 45 || !!activeResize);
          const width = 100 / item.lanes;
          const height = activeResize
            ? Math.max(14, Math.round(minuteY(Math.min(DAY_MINUTES, item.startMin + activeResize.minutes), startHour) - minuteY(item.startMin, startHour) - 4))
            : item.height;
          const band = item.kind === 'task' ? item.band : undefined;
          const style = {
            '--fc': folderColor(item.folderId),
            ...(band ? { '--band': bandColor(band) } : {}),
            top: lifted ? minuteY(lifted.at, startHour) + 2 : item.top, height,
            left: `calc(${item.lane * width}% + ${item.lanes > 1 ? 2 : 4}px)`, width: `calc(${width}% - ${item.lanes > 1 ? 4 : 12}px)`,
          } as CSSProperties;
          // 오늘 화면 정리 2 — D3 (mockup today2-v3 s3tt): a subtask block reads '하위 · 위 할 일' under its name (its place
          // on the grid gives the time); a period task's block ends with '이번 주 안에'.
          const subLabel = item.kind === 'task' ? item.subLabel : undefined;
          const timeMeta = [
            subLabel,
            item.kind === 'task' ? item.progressLabel : null,
            isOngoing(item) ? '하는 중' : null,
            item.kind === 'task' ? item.periodLabel : null,
          ].filter(Boolean).join(' · ');
          const showTime = priority.showTime && !!timeMeta;
          const tallClamp = minutes >= BLOCK_TWO_LINE_MIN_MINUTES && !(largeText && item.lanes >= 3);
          const titleEl = <b className={s.t + (tallClamp ? ' ' + s.tClamp : '')}>
            {item.kind === 'task' && priority.showTail && <AfterGridTail store={store} task={item.task} minutes={minutes} place="mark" />}
            {item.title}{item.kind === 'repeat' ? ' ↻' : ''}</b>;
          return <div key={item.key} role="button" tabIndex={0}
            className={[
              s.block, minutes < 45 && s.short, priority.expandHit && s.shortHit, item.done && s.done, faint && s.faint, band && s.band,
              pressKey === item.key && s.pressing, (lifted || activeResize) && s.lifted,
            ].filter(Boolean).join(' ')}
            style={style} data-v4-tt-block={item.key} data-v4-tt-kind={item.kind} data-v4-tt-band={band}
            data-v4-tt-slot-kind={item.kind === 'task' ? item.slotKind : undefined}
            data-v4-tt-faint={faint ? 'true' : undefined}
            data-v4-tt-lanes={item.lanes}
            data-v4-tt-carried={item === carried ? lift?.origin : undefined}
            data-v4-short-hit={priority.expandHit ? 'true' : undefined}
            data-v4-block-task={item.kind === 'task' ? item.task.id : undefined}
            data-time={lifted ? hm(lifted.at) : activeResize ? `${activeResize.minutes}분` : undefined}
            aria-label={`${item.title}${subLabel ? ' · ' + subLabel : ''}${frac ? ' ' + frac : ''} ${hm(item.startMin)}–${hm(end)}${fLabels ? ' · ' + fLabels.path : ''}${item.done ? ' 끝냄' : ''}`}
            onPointerDown={e => pressBlock(e, item)}
            onContextMenu={e => e.preventDefault()}
            onClick={e => {
              if (Date.now() < suppressUntil.current) return;
              if (placingEntry) { pickSlot(item.startMin, e as unknown as ReactMouseEvent<HTMLButtonElement>); return; }
              setSheet({ kind: 'block', key: item.key });
            }}
            onKeyDown={e => {
              // Enter / Space on the block itself opens its sheet (끝내기 is its first row); IME keys are not the block's.
              if (!blockKeyOpens({ key: e.key, target: e.target, currentTarget: e.currentTarget, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode })) return;
              e.preventDefault();
              setSheet({ kind: 'block', key: item.key });
            }}>
            {/* next14c B: priority 제목 > 회차(1/2) > 시작 시각 > 앞 일 연결. */}
            {item.done && <span className={s.dck} data-v4-tt-done="" aria-hidden="true">✓</span>}
            {minutes < 45 ? (
              <>
                {titleEl}
                {showPart && <span className={s.part} data-v4-tt-part="">{frac}</span>}
                {showTime && <small className={s.tm} data-v4-tt-time="" data-v4-keep-time={item.lanes >= 2 ? 'true' : undefined}>{timeMeta}</small>}
              </>
            ) : (
              <>
                {showPart ? <span className={s.tRow}>{titleEl}<span className={s.part} data-v4-tt-part="">{frac}</span></span> : titleEl}
                {/* 다음 할 일 v1 (mockup ⑥): '→ 12:00 데리고 오기' on the block's second line. */}
                {item.kind === 'task' && priority.showTail && <AfterGridTail store={store} task={item.task} minutes={minutes} place="line" />}
                {(display.showFolder || showTime) && (
                  <span className={s.metaRow}>
                    {display.showFolder && fLabels && <span className={s.fld} data-v4-tt-folder="">{fLabels.leaf}</span>}
                    {showTime && <small className={s.tm} data-v4-tt-time="" data-v4-keep-time={item.lanes >= 2 ? 'true' : undefined}>{timeMeta}</small>}
                  </span>
                )}
              </>
            )}
            {canResize && <span className={s.resizeHandle} data-v4-tt-resize={item.key} aria-hidden="true"
              onPointerDown={e => startBlockResize(e, item)} />}
          </div>;
        })}
      </div>
    </div>
    {/* 12/8 끌던 블록을 옆 날로: at the edge, the day it goes to while held (the fill runs the 0.6 s); on another day, '12/9 (수)로'. */}
    {/* 12/11: a lifted block that may change days shows a faint ‹ › at both edges, where holding turns the day. */}
    {lift?.turns && edge === 0 && ([-1, 1] as const).map(side => <div key={'idle' + side} className={s.edgeIdle + ' ' + (side < 0 ? s.edgePrev : s.edgeNext)}
      aria-hidden="true" data-v4-tt-edge-idle={side < 0 ? 'prev' : 'next'} style={{ top: bodyTop, bottom: barCut }}>{side < 0 ? '‹' : '›'}</div>)}
    {lift && edge !== 0 && <div key={'edge' + day} className={s.edgeHint + ' ' + (edge < 0 ? s.edgePrev : s.edgeNext)} aria-hidden="true"
      data-v4-tt-edge={edge < 0 ? 'prev' : 'next'} style={{ top: bodyTop, bottom: barCut }}>
      <span>{edge < 0 ? '‹' : '›'}<br />{ttDayShort(addDays(day, edge))}</span></div>}
    {lift && lift.origin !== day && <div className={s.dayTo} role="status" data-v4-tt-dayto={day} style={{ top: bodyTop + 8 }}>{ttDayShort(day)}로</div>}
    {cardDrag && (
      <div className={[s.dragFloat, !cardDrag.over ? s.dragFloatOff : cardDrag.overlapText ? s.dragFloatWarn : ''].filter(Boolean).join(' ')}
        role="status" aria-live="polite" data-v4-tt-drag-float=""
        data-v4-tt-drag-state={!cardDrag.over ? 'cancel' : cardDrag.overlapText ? 'overlap' : 'place'}
        style={{
          left: Math.min((typeof window !== 'undefined' ? window.innerWidth : 400) - 200, Math.max(8, cardDrag.x - 60)),
          top: Math.max(8, cardDrag.y - 92),
        }}>
        {cardDrag.over && cardDrag.minute !== null ? (
          <>
            <b>{cardTimeRange(cardDrag.minute, cardDrag.durationMin)}</b>
            <small>{cardDrag.overlapText ?? cardDrag.title}</small>
          </>
        ) : (
          <>
            <b>{cardDrag.title}</b>
            <small>여기서 놓으면 취소</small>
          </>
        )}
      </div>
    )}
    {shown && <>
      <div className={s.scrim} data-v4-tt-scrim="" onClick={dismiss} />
      {/* Parts rules v1.3 (2-1): the shared shell — ✕ at the top right and a swipe down (Esc is handled above). It rides on
        the keyboard itself (inset), so the shell's bundle does not lift it (still). */}
      <SheetSection close={dismiss} escape={false} still className={s.sheet} role="dialog" aria-modal="true" data-v4-tt-sheet={shown.kind} data-v4-sheet="tt"
        aria-label={shown.kind === 'block' ? '블록' : shown.kind === 'more' ? '시간 더 잡기' : shown.kind === 'day' ? '다른 날로' : shown.kind === 'once' ? '이번만 옮기기' : shown.kind === 'rprog' ? '기록하기' : shown.kind === 'write' ? '새 할 일' : '할 일 고르기'} style={inset ? { bottom: inset } : undefined}>
        <div className={s.grab} aria-hidden="true" />
        <button type="button" className={s.x} aria-label="닫기" data-v4-sheet-x="" onClick={dismiss}>✕</button>
        {shown.kind === 'pick' ? pickSheet(shown.at) : shown.kind === 'write' ? writeSheet(shown.at, shown.back) : shown.kind === 'more' ? moreSheet(shown.key)
          : shown.kind === 'day' ? daySheet(shown.key, shown.month) : shown.kind === 'once' ? onceSheet(shown.key, shown.to)
          : shown.kind === 'rprog' ? rprogSheet(shown) : blockSheet()}
      </SheetSection>
    </>}
    {record && <RecordSheetFor store={store} id={record} close={() => setRecord(null)} />}
  </div>;
}

function Slot({ m, startHour, target, placing = false, onPick }: { m: number; startHour: number; target: boolean; placing?: boolean; onPick: (e: ReactMouseEvent<HTMLButtonElement>) => void }) {
  return <button type="button" tabIndex={placing ? 0 : -1} className={[s.slot, m % 60 ? s.half : '', target ? s.target : ''].filter(Boolean).join(' ')}
    style={{ top: minuteY(m, startHour) }} data-v4-tt-slot={hm(m)} aria-label={`${hm(m)} 빈칸`} onClick={onPick} />;
}
