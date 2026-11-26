'use client';
// Future View v1.2 — PC right-panel time grid (preview accounts only, loaded lazily via v4Part).
// Mockup: style-mockup/future-view-v1.2.html §2 & §3.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { weekday } from '../../../../lib/flow/task-unit/compute/dates';
import {
  blockedBandStartMinutes, blockDurationMinutes, blockHeightPx, DAY_MINUTES, DEFAULT_HOUR_PX, DEFAULT_SCROLL_HOUR,
  DURATION_CHIPS, exceedsMidnight, FLOW_DRAG_TIP, formatTimeMinutes, GRID_END_HOUR, GRID_START_HOUR, gridDays, gridRangeLabel,
  isEditableEventTarget, isImportedFlowTask, layoutDayBlocks, parseTimeMinutes, PC_PANEL_STORAGE_KEY, pxToSnappedMinutes, readPcPanelPref, readRepeatDuration,
  readTaskDuration, REPEAT_DRAG_TIP, shiftGridAnchor, shouldTogglePcPanelKey, STEP_MINUTES, timeToPx, writePcPanelPref,
  type DurationInfo, type PcPanelPref, type PcSideView,
} from '../../../../lib/flow/task-unit/compute/time-grid';
import { buildDurationChipOp, buildTimeGridDrop } from '../../../../lib/flow/task-unit/actions/time-grid-commands';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { snack, useShowDone } from './preview-context';
import s from './PcTimePanel.module.css';

const WEEKDAY_KO = '월화수목금토일';
const VIEW_TABS: readonly { key: PcSideView; label: string }[] = [
  { key: 'day', label: '일' },
  { key: '3day', label: '3일' },
  { key: 'week', label: '주' },
  { key: 'month', label: '달' },
];
const HOURS = Array.from({ length: GRID_END_HOUR - GRID_START_HOUR + 1 }, (_, i) => GRID_START_HOUR + i);

// In-memory fallback when localStorage is blocked (e.g. private mode) across mount/unmount when 자세히 swaps in.
let memoryPref: PcPanelPref | null = null;

function loadPref(): PcPanelPref {
  if (typeof localStorage !== 'undefined') {
    try {
      if (localStorage.getItem(PC_PANEL_STORAGE_KEY) !== null) {
        const pref = readPcPanelPref(localStorage);
        memoryPref = pref;
        return pref;
      }
    } catch { /* fallback below */ }
  }
  return memoryPref ? { ...memoryPref } : readPcPanelPref(typeof localStorage !== 'undefined' ? localStorage : undefined);
}

function savePref(pref: PcPanelPref) {
  memoryPref = pref;
  writePcPanelPref(typeof localStorage !== 'undefined' ? localStorage : undefined, pref);
}

type GridEntry =
  | {
      kind: 'task';
      id: string;
      day: string;
      startMin: number;
      title: string;
      durationInfo: DurationInfo;
      done: boolean;
      task: TuTask;
    }
  | {
      kind: 'repeat';
      id: string;
      day: string;
      startMin: number;
      title: string;
      durationInfo: DurationInfo;
      done: boolean;
    };

type DragHover =
  | { kind: 'grid'; day: string; startMin: number; blocked: boolean }
  | { kind: 'allday'; day: string }
  | { kind: 'list-head'; day: string }
  | null;

type DragState = {
  taskId: string;
  title: string;
  baseSeq: number;
  isFlow: boolean;
  originDay: string | null;
  durationInfo: DurationInfo;
  origin: 'block' | 'allday' | 'list';
  x: number;
  y: number;
  hover: DragHover;
};

type PopoverState = {
  taskId: string;
  day: string;
  baseSeq: number;
  top: number;
  colIndex: number;
};

type BlockTipState = {
  key: string;
  kind: 'repeat' | 'flow';
  text: string;
  top: number;
  colIndex: number;
};

export type PcTimePanelProps = {
  store: TuStore;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  paused: ReadonlySet<string>;
  today: string;
  monthCalendar: ReactNode;
  hasDetail?: boolean;
  onOpenDetail?: () => void;
  modalOpen?: boolean;
  /** Test hooks (optional). */
  initialPref?: PcPanelPref;
  initialPopoverTaskId?: string | null;
  initialRepeatTipKey?: string | null;
  initialFlowTipKey?: string | null;
  nowMinutes?: number;
};

function currentLocalMinutes(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

export function PcTimePanel({
  store, tasks, repeats, occurrences, paused, today, monthCalendar,
  hasDetail = false, onOpenDetail, modalOpen = false,
  initialPref, initialPopoverTaskId = null, initialRepeatTipKey = null, initialFlowTipKey = null, nowMinutes: fixedNow,
}: PcTimePanelProps) {
  const showDone = useShowDone();
  const [pref, setPref] = useState<PcPanelPref>(() => initialPref ?? loadPref());
  const [anchor, setAnchor] = useState(today);
  const [nowMin, setNowMin] = useState(() => fixedNow ?? currentLocalMinutes());
  const [drag, setDrag] = useState<DragState | null>(null);
  const [popover, setPopover] = useState<PopoverState | null>(() => {
    if (!initialPopoverTaskId) return null;
    const t = tasks.find(r => r.id === initialPopoverTaskId && !r.deleted_at);
    if (!t || !t.do_date || !t.do_time) return null;
    const startMin = parseTimeMinutes(t.do_time) ?? 9 * 60;
    return { taskId: t.id, day: t.do_date, baseSeq: t.seq, top: Math.round(timeToPx(startMin)), colIndex: 0 };
  });
  const [blockTip, setBlockTip] = useState<BlockTipState | null>(() => {
    if (initialRepeatTipKey) {
      return { key: initialRepeatTipKey, kind: 'repeat', text: REPEAT_DRAG_TIP, top: Math.round(timeToPx(19 * 60)), colIndex: 0 };
    }
    if (initialFlowTipKey) {
      return { key: initialFlowTipKey, kind: 'flow', text: FLOW_DRAG_TIP, top: Math.round(timeToPx(9 * 60)), colIndex: 0 };
    }
    return null;
  });

  const panelRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const scrolledOnce = useRef(false);
  const lastToday = useRef(today);

  // Follow midnight rollover when anchor was on the previous today.
  useEffect(() => {
    const prev = lastToday.current;
    lastToday.current = today;
    if (prev !== today) setAnchor(a => (a === prev ? today : a));
  }, [today]);

  // Update the red now line every minute.
  useEffect(() => {
    if (fixedNow !== undefined) { setNowMin(fixedNow); return; }
    const update = () => setNowMin(currentLocalMinutes());
    update();
    const timer = setInterval(update, 60_000);
    return () => clearInterval(timer);
  }, [fixedNow]);

  // Initial scroll to 08:00 once when a time grid view mounts (never triggered by list scroll).
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || pref.folded || pref.view === 'month') return;
    if (!scrolledOnce.current) {
      scrolledOnce.current = true;
      el.scrollTop = timeToPx(DEFAULT_SCROLL_HOUR * 60, DEFAULT_HOUR_PX);
    }
  }, [pref.folded, pref.view]);

  const updatePref = useCallback((next: PcPanelPref | ((old: PcPanelPref) => PcPanelPref)) => {
    setPref(old => {
      const resolved = typeof next === 'function' ? next(old) : next;
      savePref(resolved);
      return resolved;
    });
  }, []);

  const toggleFold = useCallback(() => {
    setPopover(null);
    setBlockTip(null);
    updatePref(old => ({ ...old, folded: !old.folded }));
  }, [updatePref]);

  // T key toggles the panel (refused while typing, during IME composition, with modifiers, or with a modal open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dialogOpen = modalOpen || !!document.querySelector('[role="dialog"]:not([data-v4-duration-pop])');
      if (e.key === 'Escape' && !e.isComposing) {
        setPopover(null);
        setBlockTip(null);
        return;
      }
      if (!shouldTogglePcPanelKey({
        key: e.key,
        code: e.code,
        isComposing: e.isComposing,
        keyCode: e.keyCode,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        defaultPrevented: e.defaultPrevented,
        targetEditable: isEditableEventTarget(e.target),
        modalOpen: dialogOpen,
      })) return;
      e.preventDefault();
      toggleFold();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen, toggleFold]);

  // Auto-dismiss repeat/flow tip after 3 seconds or click outside.
  useEffect(() => {
    if (!blockTip) return;
    const t = setTimeout(() => setBlockTip(null), 3000);
    return () => clearTimeout(t);
  }, [blockTip]);

  // Dismiss duration popover / repeat or flow tip on pointerdown outside.
  useEffect(() => {
    if (!popover && !blockTip) return;
    const down = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('[data-v4-duration-pop], [data-v4-time-block], [data-v4-repeat-block]')) return;
      setPopover(null);
      setBlockTip(null);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [popover, blockTip]);

  const gridView = pref.view === 'month' ? null : pref.view;
  const days = useMemo(() => (gridView ? gridDays(gridView, anchor) : []), [gridView, anchor]);
  const daySet = useMemo(() => new Set(days), [days]);

  // Partition tasks and repeat occurrences into all-day chips and timed blocks per visible day.
  const { allDayByDay, timedByDay } = useMemo(() => {
    const ad = new Map<string, TuTask[]>();
    const timed = new Map<string, GridEntry[]>();
    for (const d of days) { ad.set(d, []); timed.set(d, []); }
    if (!days.length) return { allDayByDay: ad, timedByDay: timed };

    for (const task of tasks) {
      if (task.deleted_at || task.parent_id || task.status === 'skipped') continue;
      if (task.status === 'done' && !showDone) continue;
      if (task.do_unit !== 'day' || !task.do_date || !daySet.has(task.do_date)) continue;
      const startMin = parseTimeMinutes(task.do_time);
      if (startMin === null) {
        ad.get(task.do_date)!.push(task);
      } else {
        timed.get(task.do_date)!.push({
          kind: 'task',
          id: task.id,
          day: task.do_date,
          startMin,
          title: task.title.trim() || '제목 없음',
          durationInfo: readTaskDuration(task.own_values),
          done: task.status === 'done',
          task,
        });
      }
    }

    const from = days[0], to = days[days.length - 1];
    for (const occ of projectRepeats(repeats, occurrences, from, to, today)) {
      if (occ.unit !== 'day' || !daySet.has(occ.day)) continue;
      if (occ.status === 'skipped' || (occ.status === 'done' && !showDone)) continue;
      if (occ.status === 'open' && occ.repeat.folder_id && paused.has(occ.repeat.folder_id)) continue;
      const startMin = parseTimeMinutes(occ.time);
      if (startMin === null) continue;
      timed.get(occ.day)!.push({
        kind: 'repeat',
        id: 'rep|' + occ.repeat.id + '|' + occ.day,
        day: occ.day,
        startMin,
        title: occ.title.trim() || '제목 없음',
        durationInfo: readRepeatDuration(occ.repeat.goal, occ.repeat.memo),
        done: occ.status === 'done',
      });
    }

    return { allDayByDay: ad, timedByDay: timed };
  }, [days, daySet, tasks, repeats, occurrences, today, paused, showDone]);

  const placedByDay = useMemo(() => {
    const map = new Map<string, ReturnType<typeof layoutDayBlocks<GridEntry>>>();
    for (const d of days) map.set(d, layoutDayBlocks(timedByDay.get(d) ?? [], DEFAULT_HOUR_PX));
    return map;
  }, [days, timedByDay]);

  const commitDrop = useCallback(async (
    taskId: string,
    baseSeq: number,
    originDay: string | null,
    drop: { kind: 'set-time'; day: string; time: string } | { kind: 'clear-time'; day: string },
  ) => {
    if (store.readOnly) return;
    const row = store.getTask(taskId);
    if (!row || row.deleted_at) return;
    const res = buildTimeGridDrop(store, { kind: 'task', id: taskId, baseSeq, originDay }, drop, today);
    if (!res.ok) {
      if ((res.reason === 'repeat' || res.reason === 'flow') && res.message) snack({ text: res.message });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, sub: res.sub, view: res.view, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '옮기지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store, today]);

  const pickDurationChip = useCallback(async (taskId: string, baseSeq: number, chip: string) => {
    setPopover(null);
    if (store.readOnly) return;
    const task = store.getTask(taskId);
    const res = buildDurationChipOp(task, chip, baseSeq);
    if (!res.ok) return;
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store]);

  // Hit-testing helper during drag (handles grid columns, all-day cells, and list date heads).
  const hitTest = useCallback((
    clientX: number,
    clientY: number,
    grabOffsetY: number,
    durationInfo: DurationInfo,
    allowListHead: boolean,
  ): { hover: DragHover; headEl: HTMLElement | null } => {
    const el = document.elementFromPoint(clientX, clientY);
    if (!el) return { hover: null, headEl: null };

    const gridCol = el.closest<HTMLElement>('[data-v4-grid-day]');
    if (gridCol && gridCol.dataset.v4GridDay) {
      const rect = gridCol.getBoundingClientRect();
      const y = clientY - rect.top - grabOffsetY;
      const startMin = pxToSnappedMinutes(y, DEFAULT_HOUR_PX, GRID_START_HOUR, STEP_MINUTES);
      const durForCheck = durationInfo.kind === 'unknown' ? null : blockDurationMinutes(durationInfo);
      return {
        hover: { kind: 'grid', day: gridCol.dataset.v4GridDay, startMin, blocked: exceedsMidnight(startMin, durForCheck) },
        headEl: null,
      };
    }

    const allday = el.closest<HTMLElement>('[data-v4-allday]');
    if (allday && allday.dataset.v4Allday) {
      return { hover: { kind: 'allday', day: allday.dataset.v4Allday }, headEl: null };
    }

    if (allowListHead) {
      const listHead = el.closest<HTMLElement>('[data-tu-scroll="days"] h2[data-tu-date], [data-tu-scroll="days"] [data-v4-empty]');
      const day = listHead?.dataset.tuDate || listHead?.dataset.v4Empty;
      if (listHead && day && (!listHead.dataset.tuUnit || listHead.dataset.tuUnit === 'day')) {
        return { hover: { kind: 'list-head', day }, headEl: listHead };
      }
    }

    return { hover: null, headEl: null };
  }, []);

  // Pointer drag lifecycle shared by grid blocks, all-day chips, and list lines.
  const startPointerDrag = useCallback((
    opts: {
      task: TuTask;
      origin: 'block' | 'allday' | 'list';
      startX: number;
      startY: number;
      grabOffsetY: number;
      fromHandle?: boolean;
      sourceEl?: HTMLElement | null;
      onTap?: () => void;
    },
  ) => {
    if (store.readOnly) return;
    const { task, origin, startX, startY, grabOffsetY, fromHandle = false, sourceEl = null, onTap } = opts;
    const baseSeq = task.seq;
    const isFlow = isImportedFlowTask(task);
    const originDay = task.do_unit === 'day' ? task.do_date : null;
    const durationInfo = readTaskDuration(task.own_values);
    const title = task.title.trim() || '제목 없음';
    let active = false;
    let lastHover: DragHover = null;
    let highlightedHead: HTMLElement | null = null;
    let swallowClickUntil = 0;

    const clearHeadHighlight = () => {
      if (highlightedHead) {
        delete highlightedHead.dataset.v4DropTarget;
        highlightedHead = null;
      }
    };

    const cleanup = () => {
      clearHeadHighlight();
      if (sourceEl) delete sourceEl.dataset.v4Dragging;
      setDrag(null);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('blur', onCancel);
    };

    const onSwallowClick = (ev: MouseEvent) => {
      if (Date.now() <= swallowClickUntil) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      window.removeEventListener('click', onSwallowClick, true);
    };

    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX, dy = e.clientY - startY;
      const dist = Math.hypot(dx, dy);
      if (!active) {
        if (dist < (origin === 'list' ? 8 : 5)) return;
        // For list-handle drags, only take over once the pointer actually enters the time grid or all-day bar.
        if (origin === 'list' && fromHandle) {
          const probe = hitTest(e.clientX, e.clientY, 0, durationInfo, false);
          if (!probe.hover) return;
        }
        // For unfocused list-line drags, ignore clearly vertical list scrolling until moving toward the side panel.
        if (origin === 'list' && !fromHandle && Math.abs(dy) > Math.abs(dx) * 1.4) {
          const probe = hitTest(e.clientX, e.clientY, 0, durationInfo, false);
          if (!probe.hover) { cleanup(); return; }
        }
        active = true;
        setPopover(null);
        setBlockTip(null);
        if (sourceEl) sourceEl.dataset.v4Dragging = 'true';
      }

      if (e.cancelable) e.preventDefault();
      const { hover, headEl } = hitTest(e.clientX, e.clientY, grabOffsetY, durationInfo, origin !== 'list');
      lastHover = hover;
      const nextHead = isFlow && hover?.kind === 'list-head' && hover.day !== originDay ? null : headEl;
      if (nextHead !== highlightedHead) {
        clearHeadHighlight();
        if (nextHead) {
          nextHead.dataset.v4DropTarget = 'true';
          highlightedHead = nextHead;
        }
      }
      setDrag({ taskId: task.id, title, baseSeq, isFlow, originDay, durationInfo, origin, x: e.clientX, y: e.clientY, hover });
    };

    const onUp = () => {
      const wasActive = active;
      const finalHover = lastHover;
      cleanup();
      if (!wasActive) {
        onTap?.();
        return;
      }
      swallowClickUntil = Date.now() + 300;
      window.addEventListener('click', onSwallowClick, true);
      setTimeout(() => window.removeEventListener('click', onSwallowClick, true), 350);

      if (!finalHover) return;
      if (finalHover.kind === 'grid') {
        const crossDayFlow = isFlow && finalHover.day !== originDay;
        if (finalHover.blocked && !crossDayFlow) return; // snap back
        void commitDrop(task.id, baseSeq, originDay, {
          kind: 'set-time',
          day: finalHover.day,
          time: formatTimeMinutes(finalHover.startMin),
        });
      } else if (finalHover.kind === 'allday' || finalHover.kind === 'list-head') {
        void commitDrop(task.id, baseSeq, originDay, { kind: 'clear-time', day: finalHover.day });
      }
    };

    const onCancel = () => { cleanup(); };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('blur', onCancel);
  }, [store.readOnly, hitTest, commitDrop]);

  // Listen for dragging a list line in [data-tu-scroll="days"] onto the time grid.
  useEffect(() => {
    if (pref.folded || pref.view === 'month' || store.readOnly) return;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !(e.target instanceof Element)) return;
      const scroller = e.target.closest('[data-tu-scroll="days"]');
      if (!scroller) return;
      const line = e.target.closest<HTMLElement>('[data-tu-line]');
      if (!line || !line.dataset.tuLine) return;
      if (line.querySelector('textarea[data-tu-blank="true"]')) return;
      const fromHandle = !!e.target.closest('[data-tu-handle]');
      if (!fromHandle && e.target.closest('button, input, a')) return;
      if (e.target instanceof HTMLTextAreaElement && e.target === document.activeElement) return;
      const task = store.getTask(line.dataset.tuLine);
      if (!task || task.deleted_at || task.parent_id) return;
      startPointerDrag({
        task,
        origin: 'list',
        startX: e.clientX,
        startY: e.clientY,
        grabOffsetY: 14,
        fromHandle,
        sourceEl: line,
      });
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [pref.folded, pref.view, store, startPointerDrag]);

  // Folded state: narrow vertical handle on the right edge (mockup §3).
  if (pref.folded) {
    return <button type="button" className={s.handle} data-v4-side-folded="true"
      aria-label="시간 칸 펼치기 (T)" onClick={toggleFold}><b>⟨</b>시간 칸 · T</button>;
  }

  const totalHeight = (GRID_END_HOUR - GRID_START_HOUR) * DEFAULT_HOUR_PX;
  const activeDragDur = drag ? (drag.durationInfo.kind === 'unknown' ? null : blockDurationMinutes(drag.durationInfo)) : null;
  const blockedStart = blockedBandStartMinutes(activeDragDur);
  const blockedTop = timeToPx(blockedStart, DEFAULT_HOUR_PX);
  const blockedHeight = Math.max(0, totalHeight - blockedTop);
  const popTask = popover ? tasks.find(t => t.id === popover.taskId && !t.deleted_at) ?? store.getTask(popover.taskId) : null;
  const popInfo = popTask ? readTaskDuration(popTask.own_values) : null;
  const colsCount = days.length || 3;

  return <div ref={panelRef} className={s.panel} data-v4-time-panel={pref.view} data-v4-side-folded="false">
    <div className={s.sbar}>
      <div className={s.seg} role="group" aria-label="시간 칸 보기">
        {VIEW_TABS.map(t => (
          <button key={t.key} type="button" data-v4-time-view={t.key}
            aria-pressed={pref.view === t.key}
            onClick={() => { setPopover(null); setBlockTip(null); updatePref(old => ({ ...old, view: t.key })); }}>
            {t.label}
          </button>
        ))}
      </div>
      {hasDetail && onOpenDetail && (
        <button type="button" className={s.detailBtn} data-v4-open-detail="" onClick={onOpenDetail}>자세히</button>
      )}
      <button type="button" className={s.fold} data-v4-side-fold="" aria-label="시간 칸 접기 (T)" onClick={toggleFold}>
        ⟩ 접기<kbd>T</kbd>
      </button>
    </div>

    {pref.view === 'month' ? (
      <div className={s.monthHost} data-v4-month-view="">{monthCalendar}</div>
    ) : (
      <>
        <div className={s.nav}>
          <button type="button" aria-label="앞으로" onClick={() => setAnchor(a => shiftGridAnchor(gridView!, a, -1))}>‹</button>
          <b data-v4-grid-range="">{gridRangeLabel(gridView!, anchor, today)}</b>
          {!daySet.has(today) && (
            <button type="button" className={s.todayBtn} onClick={() => setAnchor(today)}>오늘</button>
          )}
          <button type="button" aria-label="뒤로" onClick={() => setAnchor(a => shiftGridAnchor(gridView!, a, 1))}>›</button>
        </div>

        <div className={s.headGrid} style={{ '--cols': colsCount } as CSSProperties}>
          <span />
          {days.map(d => (
            <div key={d} className={s.wh + (d === today ? ' ' + s.whToday : '')} data-v4-col-head={d}>
              {WEEKDAY_KO[weekday(d) - 1]}<b>{Number(d.slice(8))}</b>
            </div>
          ))}
          <span className={s.adLabel}>종일</span>
          {days.map(d => {
            const over = drag?.hover?.kind === 'allday' && drag.hover.day === d && !(drag.isFlow && drag.originDay !== d);
            return (
              <div key={'ad-' + d} data-v4-allday={d} className={s.adCell + (over ? ' ' + s.adCellOver : '')}>
                {(allDayByDay.get(d) ?? []).map(task => (
                  <button key={task.id} type="button"
                    className={s.adChip + (task.status === 'done' ? ' ' + s.adChipDone : '')}
                    data-v4-allday-chip={task.id}
                    onPointerDown={e => {
                      if (e.button !== 0 || store.readOnly) return;
                      startPointerDrag({
                        task,
                        origin: 'allday',
                        startX: e.clientX,
                        startY: e.clientY,
                        grabOffsetY: 14,
                        onTap: isImportedFlowTask(task) ? () => snack({ text: FLOW_DRAG_TIP }) : undefined,
                      });
                    }}>
                    {task.title.trim() || '제목 없음'}
                  </button>
                ))}
              </div>
            );
          })}
        </div>

        <div ref={scrollerRef} className={s.wbody} data-v4-time-grid="">
          <div ref={canvasRef} className={s.gridCanvas} style={{ height: totalHeight + 12 }}>
            {HOURS.map(h => {
              const y = (h - GRID_START_HOUR) * DEFAULT_HOUR_PX;
              return (
                <div key={h}>
                  <div className={s.hr} style={{ top: y }}>
                    <span>{String(h).padStart(2, '0')}:00</span>
                  </div>
                  {h < GRID_END_HOUR && (
                    <div className={s.hr + ' ' + s.hrHalf} style={{ top: y + DEFAULT_HOUR_PX / 2 }} />
                  )}
                </div>
              );
            })}

            <div className={s.days} style={{ '--cols': colsCount } as CSSProperties}>
              {days.map((d, colIndex) => {
                const items = placedByDay.get(d) ?? [];
                const ghost = drag?.hover?.kind === 'grid' && drag.hover.day === d && !drag.hover.blocked
                  && !(drag.isFlow && drag.originDay !== d)
                  ? drag.hover : null;
                return (
                  <div key={d} className={s.dayCol} data-v4-grid-day={d}>
                    {items.map(item => {
                      const widthPct = 100 / item.lanes;
                      const leftPct = item.lane * widthPct;
                      const style: CSSProperties = {
                        top: item.top,
                        height: item.height,
                        left: `calc(${leftPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                      };
                      const tall = item.height >= 54;

                      if (item.kind === 'repeat') {
                        return (
                          <button key={item.id} type="button"
                            className={s.block + ' ' + s.blockRepeat + (item.done ? ' ' + s.blockDone : '')}
                            style={style}
                            data-v4-repeat-block={item.id}
                            aria-label={`${item.title} 반복 할 일`}
                            onClick={() => {
                              setPopover(null);
                              setBlockTip({ key: item.id, kind: 'repeat', text: REPEAT_DRAG_TIP, top: Math.max(4, item.top), colIndex });
                            }}>
                            <span className={s.blockTitle + (tall ? ' ' + s.blockTitleTall : '')}>{item.title} ↻</span>
                            {item.durationInfo.kind === 'goal' && item.height >= 36 && (
                              <span className={s.blockSub}>{item.durationInfo.label}</span>
                            )}
                          </button>
                        );
                      }

                      const isFlow = isImportedFlowTask(item.task);
                      const isSelected = popover?.taskId === item.id;
                      const isDragging = drag?.taskId === item.id;
                      const endMin = item.startMin + blockDurationMinutes(item.durationInfo);
                      const rangeText = item.durationInfo.kind === 'duration' && endMin <= DAY_MINUTES
                        ? `${formatTimeMinutes(item.startMin)}\u2013${formatTimeMinutes(endMin)}`
                        : null;
                      const cls = [
                        s.block,
                        item.durationInfo.kind === 'unknown' ? s.blockUnknown : '',
                        item.durationInfo.kind === 'goal' ? s.blockGoal : '',
                        item.done ? s.blockDone : '',
                        isDragging ? s.blockDragging : '',
                        isSelected ? s.blockSelected : '',
                      ].filter(Boolean).join(' ');

                      const openOnTap = () => {
                        if (isFlow) {
                          setPopover(null);
                          setBlockTip({ key: item.id, kind: 'flow', text: FLOW_DRAG_TIP, top: Math.max(4, item.top), colIndex });
                          return;
                        }
                        setBlockTip(null);
                        setPopover(old => (old?.taskId === item.id ? null : {
                          taskId: item.id,
                          day: d,
                          baseSeq: item.task.seq,
                          top: item.top,
                          colIndex,
                        }));
                      };

                      return (
                        <button key={item.id} type="button"
                          className={cls}
                          style={style}
                          data-v4-time-block={item.id}
                          data-v4-block-kind={item.durationInfo.kind}
                          data-v4-flow-block={isFlow ? 'true' : undefined}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openOnTap();
                            }
                          }}
                          onPointerDown={e => {
                            if (e.button !== 0) return;
                            if (store.readOnly) { openOnTap(); return; }
                            const rect = e.currentTarget.getBoundingClientRect();
                            startPointerDrag({
                              task: item.task,
                              origin: 'block',
                              startX: e.clientX,
                              startY: e.clientY,
                              grabOffsetY: e.clientY - rect.top,
                              onTap: openOnTap,
                            });
                          }}>
                          {item.durationInfo.kind === 'unknown' ? (
                            <span className={s.blockRow}>
                              <span className={s.blockTitle}>{item.title}</span>
                              <span className={s.blockMeta}>· 길이 미정</span>
                            </span>
                          ) : item.durationInfo.kind === 'goal' ? (
                            tall ? (
                              <>
                                <span className={s.blockTitle + ' ' + s.blockTitleTall}>{item.title}</span>
                                <span className={s.blockSub}>{item.durationInfo.label}</span>
                              </>
                            ) : (
                              <span className={s.blockRow}>
                                <span className={s.blockTitle}>{item.title}</span>
                                <span className={s.blockMeta}>· {item.durationInfo.label}</span>
                              </span>
                            )
                          ) : (
                            <>
                              <span className={s.blockTitle + (tall ? ' ' + s.blockTitleTall : '')}>{item.title}</span>
                              {rangeText && item.height >= 38 && <span className={s.blockSub}>{rangeText}</span>}
                            </>
                          )}
                        </button>
                      );
                    })}

                    {ghost && drag && (
                      <div className={s.blockGhost} data-v4-drag-ghost=""
                        style={{
                          top: Math.round(timeToPx(ghost.startMin, DEFAULT_HOUR_PX)),
                          height: blockHeightPx(drag.durationInfo, DEFAULT_HOUR_PX),
                        }}>
                        {drag.title}{drag.durationInfo.kind === 'unknown' ? ' · 길이 미정' : ''}
                      </div>
                    )}

                    {blockedHeight > 0 && (
                      <div className={s.late + (drag?.hover?.kind === 'grid' && drag.hover.day === d && drag.hover.blocked ? ' ' + s.lateActive : '')}
                        data-v4-midnight-band=""
                        style={{ top: blockedTop, height: blockedHeight }}>
                        놓을 수 없음
                      </div>
                    )}

                    {d === today && (
                      <div className={s.nowl} data-v4-now-line="" style={{ top: Math.round(timeToPx(nowMin, DEFAULT_HOUR_PX)) }} />
                    )}
                  </div>
                );
              })}
            </div>

            {popover && popTask && popInfo && (
              <div className={s.pop} role="dialog" aria-label="걸리는 시간" data-v4-duration-pop={popTask.id}
                style={{
                  top: Math.max(8, Math.min(totalHeight - 110, popover.top + 28)),
                  left: popover.colIndex >= colsCount - 1 ? undefined : 48,
                  right: popover.colIndex >= colsCount - 1 ? 8 : undefined,
                }}>
                {popInfo.kind === 'goal' ? (
                  <>
                    <p><b>{popTask.title.trim() || '제목 없음'}</b> · 시간 목표</p>
                    <div className={s.popGoal} data-v4-duration-goal="">{popInfo.label}</div>
                  </>
                ) : (
                  <>
                    <p>
                      <b>{popTask.title.trim() || '제목 없음'}</b> · 걸리는 시간 · 지금: {popInfo.kind === 'duration' ? popInfo.raw : (popInfo.raw ?? '없음')}
                    </p>
                    <div className={s.chips} role="group" aria-label="걸리는 시간 고르기">
                      {DURATION_CHIPS.map(chip => (
                        <button key={chip} type="button"
                          data-v4-duration-chip={chip}
                          aria-pressed={popInfo.kind === 'duration' && popInfo.raw === chip}
                          disabled={store.readOnly}
                          onClick={() => void pickDurationChip(popTask.id, popover.baseSeq, chip)}>
                          {chip}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {blockTip && (
              <div className={s.tipb} role="status"
                data-v4-repeat-tip={blockTip.kind === 'repeat' ? '' : undefined}
                data-v4-flow-tip={blockTip.kind === 'flow' ? '' : undefined}
                style={{
                  top: Math.max(4, blockTip.top - 28),
                  left: blockTip.colIndex >= colsCount - 1 ? undefined : 48,
                  right: blockTip.colIndex >= colsCount - 1 ? 8 : undefined,
                }}>
                {blockTip.text}
              </div>
            )}
          </div>
        </div>
      </>
    )}

    {drag && (
      <div className={s.dragPill} style={{ left: drag.x, top: drag.y }} aria-hidden="true">
        {drag.title}
        {drag.hover?.kind === 'grid' && !drag.hover.blocked && !(drag.isFlow && drag.originDay !== drag.hover.day)
          ? ` · ${formatTimeMinutes(drag.hover.startMin)}` : ''}
      </div>
    )}
  </div>;
}
