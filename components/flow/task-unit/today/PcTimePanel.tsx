'use client';
// Future View v1.2 — PC right-panel time grid (preview accounts only, loaded lazily via v4Part).
// Mockup: style-mockup/future-view-v1.2.html §2 & §3; today-v5 r2 item 5 (12/1): blocks are folder bar · title · time with
// a ✓ when done, a circle on mouse hover finishes in one click, an empty slot opens a one-line write, all-day keeps 2 rows + '+N'.
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { checkless, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import {
  blockedBandStartMinutes, blockDurationMinutes, blockHeightPx, classifyBlockPointerTarget, DAY_MINUTES, DEFAULT_BLOCK_MINUTES,
  DEFAULT_HOUR_PX, DEFAULT_SCROLL_HOUR, dropChoicePosition, exceedsMidnight, FLIP_HOLD_MS, FLIP_REPEAT_MS, FLOW_DRAG_TIP, formatDurationMinutes, gridFlipEdge, formatTimeMinutes, GRID_END_HOUR,
  GRID_START_HOUR, gridDays, gridRangeLabel, INITIAL_SCROLL_TOP_MARGIN_PX, initialGridScrollTop, isBlockResizable, isDurationChipExceedingMidnight, isEditableEventTarget, isImportedFlowTask, layoutDayBlocks,
  MIN_DURATION_MINUTES, parseCustomDurationInput, parseDurationMinutes, parseTimeMinutes, PC_PANEL_STORAGE_KEY, pxDeltaToResizeMinutes,
  pxToSnappedMinutes, migratePcPanelPref, readRecentDurationHistory, readRepeatDuration, readTaskDuration, recentDurationChips,
  recordRecentDuration, REPEAT_CROSS_DAY_TIP, REPEAT_DRAG_TIP, REPEAT_DRAG_TIP_NO_RESIZE, RESIZE_STEP_MINUTES, shiftGridAnchor, shouldTogglePcPanelKey, STEP_MINUTES,
  stepDurationMinutes, timeToPx, writePcPanelPref,
  type DurationInfo, type PcPanelPref, type PcSideView,
} from '../../../../lib/flow/task-unit/compute/time-grid';
import {
  buildDurationChipOp, buildDurationResizeOp, buildRepeatDurationResizeOp, buildRepeatTimeGridDrop, buildTimeGridDrop,
  buildUncheckRepeatCommand, buildUncheckTaskCommand,
} from '../../../../lib/flow/task-unit/actions/time-grid-commands';
import {
  buildMoveTimeBlock, buildPlaceTaskSlot, buildRemoveTaskSlot, buildResizeTimeBlock,
} from '../../../../lib/flow/task-unit/actions/time-block-commands';
import {
  BLOCK_SNAP_MINUTES, blockDisplayParts, blockPriorityParts, folderDisplayLabels, folderOpenLabel,
  isLargeTextScale, observeLargeTextScale, isOrphanBlock, openTaskProgressLabel, resizeDurationMinutesSnapped, slotFractionLabel,
} from '../../../../lib/flow/task-unit/compute/time-block-ui';
import { occurrenceDoneSummary, taskDoneSummary } from '../../../../lib/flow/task-unit/compute/record-kind';
import { doneText, repeatOnDList } from '../../../../lib/flow/task-unit/compute/today-d4';
import { readExtra } from '../../../../lib/flow/task-unit/model/task-extra';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import { allTaskSlots, finishFreedText, taskSlots, TIME_BLOCK_LIMITS, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import { liveTimeBlocks } from '../../../../lib/flow/task-unit/model/time-block-ops';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { activeSeriesFor } from '../../../../lib/flow/task-unit/repeat/edit-model';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { recordsInOngoing } from '../../../../lib/flow/task-unit/compute/ongoing-subtasks';
import { subFinish } from './sub-finish-entry';

import { openRepeatDetail, snack } from './preview-context';
import { occurrenceFinishOps, taskFinishOps } from './record/record-model';
import { RecordSheetFor } from './record/RecordSlots';
import { revealDoneRow, type DoneRevealTarget } from './done-reveal';
import { ttOwnTime, ttWrite } from './timetable-actions';
import { altDropAddsBlock, staysNote, timedSubsLeft } from '../../../../lib/flow/task-unit/actions/drag-timetable';
import { MoreTimeForm } from './MoreTimeForm';
import type { BlockTarget } from './BlockWhenSheet';
import { allDayShown, inlineKey, ongoingCandidates, slotAt } from './timetable-v5';
import { ownDatedTimedOn } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { bandColor, numberSlots, subtaskLook } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { blockPeriodTail } from '../../../../lib/flow/task-unit/compute/today-window';
import { revealLine } from './reveal';
import { AfterGridTail } from './after/AfterTail';
import { useBlockFit } from './block-fit';
import { folderColors } from '../folders/FolderIcon';
import s from './PcTimePanel.module.css';
import { useBackLayer } from './back-layers';
import { TuSessionOwnerContext } from '../session-owner';
import { seenSeq } from '../../../../lib/flow/task-unit/store/memory-store';

const WEEKDAY_KO = '월화수목금토일';
const HOURS = Array.from({ length: GRID_END_HOUR - GRID_START_HOUR + 1 }, (_, i) => GRID_START_HOUR + i);

// In-memory fallback when localStorage is blocked (e.g. private mode) across mount/unmount when 자세히 swaps in.
let memoryPref: PcPanelPref | null = null;
let memoryDurationHistory: string[] | null = null;

function loadDurationHistory(): string[] {
  const stored = readRecentDurationHistory(typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (stored.length > 0) {
    memoryDurationHistory = stored;
    return stored;
  }
  return memoryDurationHistory ? [...memoryDurationHistory] : [];
}

// 메뉴 나무 v2 ②a: 오늘's right column is '일' only; a stored 3일·주·달 moves to the 캘린더 board (migratePcPanelPref).
function loadPref(): PcPanelPref {
  if (typeof localStorage !== 'undefined') {
    try {
      if (localStorage.getItem(PC_PANEL_STORAGE_KEY) !== null) {
        const pref = migratePcPanelPref(localStorage);
        memoryPref = pref;
        return pref;
      }
    } catch { /* fallback below */ }
  }
  return memoryPref ? { ...memoryPref, view: 'day' } : migratePcPanelPref(typeof localStorage !== 'undefined' ? localStorage : undefined);
}

function savePref(pref: PcPanelPref) {
  memoryPref = pref;
  writePcPanelPref(typeof localStorage !== 'undefined' ? localStorage : undefined, pref);
}

const EMPTY_BLOCKS: readonly TuTimeBlock[] = [];
/** B 1단계: a subtask's slot shows its root's folder; other tasks their own. */
const entryFolderId = (e: { task: TuTask; folderId?: string | null }) => (e.folderId !== undefined ? e.folderId : e.task.folder_id);

type GridEntry =
  | {
      kind: 'task';
      id: string;
      day: string;
      startMin: number;
      title: string;
      durationInfo: DurationInfo;
      done: boolean;
      partial: boolean;
      doneLabel: string | null;
      progressLabel: string | null;
      task: TuTask;
      slotKind: 'main' | 'block';
      block?: TuTimeBlock;
      slotIndex: number;
      slotTotal: number;
      faint?: boolean;
      /** 오늘 화면 정리 2 — D3: an own-dated subtask's tail, '하위 · 위 할 일'. */
      subLabel?: string;
      /** D3: a period task's block in its current period, '이번 주 안에'. */
      periodLabel?: string | null;
      /** B 1단계: a subtask's slot — the task above (its band colour) and the root's folder (the left line). */
      band?: string;
      folderId?: string | null;
    }
  | {
      kind: 'repeat';
      id: string;
      day: string;
      startMin: number;
      title: string;
      durationInfo: DurationInfo;
      done: boolean;
      partial: boolean;
      doneLabel: string | null;
      repeat: TuRepeat;
      occurrence?: TuOccurrence;
    };

/** All-day strip entry: an untimed task, or an open repeat occurrence without a time on that day. */
type AllDayEntry =
  | { kind: 'task'; id: string; task: TuTask; ongoing?: boolean }
  | { kind: 'repeat'; id: string; day: string; title: string; repeat: TuRepeat; occurrence?: TuOccurrence };

/** What a pointer drag carries: a task row (or one time block of it), or one repeat occurrence. */
type DragSubject =
  | { kind: 'task'; task: TuTask; block?: TuTimeBlock }
  | { kind: 'repeat'; repeat: TuRepeat; day: string; occurrence?: TuOccurrence; title: string };

type DragHover =
  | { kind: 'grid'; day: string; startMin: number; blocked: boolean }
  | { kind: 'allday'; day: string }
  | { kind: 'list-head'; day: string }
  | null;

/** A later day's head or an empty day row in the list (a period's head is not a day: no drop there). */
export const LIST_HEAD_DROP = '[data-tu-scroll="days"] h2[data-tu-date], [data-tu-scroll="days"] [data-v4-empty]';
/** 머리 3단계 v2 r1 (12/5): today has no head, so its top date line and its section take a drop for today instead. */
export const TODAY_DROP = '[data-v4-drop-day]';
/** The period fold row sits in today's section with blocks of its own; a drop there is not a drop on today. */
const NOT_TODAY_DROP = '[data-v4-row="periods"]';
/**
 * Where a block dragged out of the time panel lands in the list (no time, that day), and the element that lights up
 * ([data-v4-drop-target], the same look the day head had): a day head / empty day row, else today's top line or section.
 */
export function listDropTarget(el: Pick<Element, 'closest'>): { day: string; el: HTMLElement } | null {
  const head = el.closest<HTMLElement>(LIST_HEAD_DROP);
  if (head) {
    const day = head.dataset.tuDate || head.dataset.v4Empty;
    return day && (!head.dataset.tuUnit || head.dataset.tuUnit === 'day') ? { day, el: head } : null;
  }
  const area = el.closest<HTMLElement>(TODAY_DROP);
  const day = area?.dataset.v4DropDay;
  return area && day && !el.closest(NOT_TODAY_DROP) ? { day, el: area } : null;
}

/**
 * A press in the list that drags a repeat occurrence onto the grid: an open row, from its ⋮⋮ grip (like a task line's
 * grip) or its body, not from its buttons or a title being written.
 */
export function listRepeatPress(target: Element, active: Element | null): { row: HTMLElement; repeatId: string; day: string; fromHandle: boolean } | null {
  const row = target.closest<HTMLElement>('[data-tu-repeat][data-tu-occ-day]');
  if (!row || row.dataset.tuOccStatus !== 'open') return null;
  const fromHandle = !!target.closest('[data-tu-grip]');
  if (!fromHandle && target.closest('button, input, a')) return null;
  if (target === active && target.tagName === 'TEXTAREA') return null;
  return { row, repeatId: row.dataset.tuRepeat!, day: row.dataset.tuOccDay!, fromHandle };
}

/** A repeat dragged over another day's column: the refusal the drop would give, shown before the release (the rule stays). */
export function dragRefusal(drag: Pick<DragState, 'taskId' | 'dayLocked' | 'originDay' | 'hover'> | null): string | null {
  return drag && drag.dayLocked && drag.taskId.startsWith('rep|') && drag.hover && drag.hover.day !== drag.originDay
    ? REPEAT_CROSS_DAY_TIP : null;
}

type DragState = {
  /** Block key ('blk|<blockId>', task id, or 'rep|<repeatId>|<day>'). */
  taskId: string;
  title: string;
  baseSeq: number;
  /** True when dragging an existing time block (5-minute snap; main slots and repeats keep 30-minute snap). */
  isBlock: boolean;
  /** Imported Flow steps and repeat occurrences stay on their day: other days show no drop preview. */
  dayLocked: boolean;
  originDay: string | null;
  durationInfo: DurationInfo;
  origin: 'block' | 'allday' | 'list';
  x: number;
  y: number;
  hover: DragHover;
};

type PopoverState = {
  blockKey: string;
  taskId: string;
  day: string;
  startMin: number;
  baseSeq: number;
  baseDuration: string | null;
  block?: TuTimeBlock;
  slotIndex: number;
  slotTotal: number;
  faint?: boolean;
  top: number;
  colIndex: number;
  customOpen: boolean;
  stepperMin: number;
  inputText: string;
  error: string | null;
  /** B 1단계 '＋ 시간 더 잡기': the form (MoreTimeForm) in place of the length chips. */
  moreOpen?: boolean;
};

type DropChoiceState = {
  taskId: string;
  title: string;
  day: string;
  startMin: number;
  baseSeq: number;
  originDay: string | null;
  /** Grid-canvas pixels at the dropped cell (dropChoicePosition). */
  top: number;
  left: number;
};

type ResizeState = {
  taskId: string;
  title: string;
  day: string;
  startMin: number;
  durationMin: number;
  baseSeq: number;
  baseDuration: string | null;
  block?: TuTimeBlock;
};

type RepeatTipState = {
  key: string;
  top: number;
  colIndex: number;
};

type DonePopoverState =
  | {
      kind: 'task';
      key: string;
      taskId: string;
      day: string;
      startMin: number;
      endMin: number;
      title: string;
      baseSeq: number;
      partial: boolean;
      top: number;
      colIndex: number;
    }
  | {
      kind: 'repeat';
      key: string;
      repeatId: string;
      day: string;
      startMin: number;
      endMin: number;
      title: string;
      baseSeq: number;
      partial: boolean;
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
  onOpenTaskDetail?: (taskId: string, block?: BlockTarget) => void;
  onBlockWhen?: (block: BlockTarget) => void;
  /** Item #5: clicking the folder name at the top of a block popover opens that folder. */
  onOpenFolder?: (folderId: string) => void;
  /** 원래 줄로 가기: shows that day in the list (TuToday's jump), then the block's line gets the caret. */
  onShowDay?: (day: string) => void;
  modalOpen?: boolean;
  /**
   * 메뉴 나무 v2 ②a (12/14): 'today' is 오늘's right column (그날 시간, the day only; `initialPref` still sets the view in
   * tests); 'range' is the 캘린더 board, the same grid and drag for 3일 or 주 (`rangeView`), with no fold, tabs or 자세히.
   * In 'range' a column head shows that day (`onShowDay`).
   */
  mode?: 'today' | 'range';
  rangeView?: '3day' | 'week';
  /** 'range': the first and last day in view, each time they change (the 캘린더 head counts what was finished in them). */
  onRange?: (from: string, to: string) => void;
  /**
   * 'range' (Codex ② r1): the 캘린더 owns one picked day and one folder filter, shared by the board, the right column and new
   * items. The board always shows `day`; turning its pages (‹ › 오늘, a drag resting on an edge) picks the day it lands on
   * (`select`). With `folder`, only that folder's blocks show (and can be dragged) and a line written on an empty slot goes
   * into it.
   */
  day?: string;
  select?: (date: string) => void;
  folder?: { id: string; title: string } | null;
  /** Test hooks (optional). */
  initialPref?: PcPanelPref;
  initialPopoverTaskId?: string | null;
  initialPopoverCustomOpen?: boolean;
  initialPopoverMoreOpen?: boolean;
  initialRecentDurations?: readonly string[];
  initialRepeatTipKey?: string | null;
  initialDonePopoverKey?: string | null;
  initialHoverTipKey?: string | null;
  nowMinutes?: number;
  largeText?: boolean;
};

function currentLocalMinutes(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function initialCustomMinutes(info: DurationInfo, startMin: number): number {
  const raw = info.kind === 'duration' ? info.minutes : DEFAULT_BLOCK_MINUTES;
  return stepDurationMinutes(raw, 0, startMin);
}

/** The empty slot's line as a new task at that day and time, in the 캘린더's folder when one is picked (Codex ② r1 P1-3). */
export function slotWrite(store: TuStore, draft: { day: string; startMin: number; text: string }, folder: { id: string; title: string } | null) {
  return ttWrite(store, { text: draft.text, folderId: folder?.id ?? null, folderName: folder?.title ?? null, day: draft.day, minute: draft.startMin });
}

/**
 * Codex ② r1 P1-1: the empty slot's line when the panel goes away mid-typing (narrower than PC, back, another tab). Saved
 * like a blur if the account that started it is still the one signed in; otherwise (or when it cannot be saved) nothing is
 * written and the text comes back for the notice, so it is never dropped silently.
 */
export async function saveSlotDraftOnLeave(store: TuStore, draft: { day: string; startMin: number; text: string; owner: string | null },
  folder: { id: string; title: string } | null, owner: (() => string | null) | null):
  Promise<{ saved: true; text: string; firstOpId: string } | { saved: false; kept: string }> {
  const kept = { saved: false as const, kept: draft.text.trim() };
  if (!draft.text.trim() || store.readOnly || (owner && owner() !== draft.owner)) return kept;
  const res = slotWrite(store, draft, folder);
  if (!res.ok) return kept;
  try {
    await store.commitOps(res.ops);
    return { saved: true, text: res.text, firstOpId: res.ops[0].opId };
  } catch { return kept; }
}

export function PcTimePanel({
  store, tasks, repeats, occurrences, paused, today, monthCalendar, mode = 'today', rangeView = 'week', onRange, day: pickedDay, select: pickDay, folder: onlyFolder = null,
  hasDetail = false, onOpenDetail, onOpenTaskDetail, onBlockWhen, onOpenFolder, onShowDay, modalOpen = false,
  initialPref, initialPopoverTaskId = null, initialPopoverCustomOpen = false, initialPopoverMoreOpen = false, initialRecentDurations, initialRepeatTipKey = null, initialDonePopoverKey = null, initialHoverTipKey = null, nowMinutes: fixedNow, largeText: largeTextProp,
}: PcTimePanelProps) {
  const [measuredLarge, setMeasuredLarge] = useState(() => largeTextProp ?? isLargeTextScale());
  const largeText = largeTextProp ?? measuredLarge;
  const getBlocks = useCallback(() => store.getTimeBlocks?.() ?? EMPTY_BLOCKS, [store]);
  const timeBlocks = useSyncExternalStore(store.subscribe, getBlocks, getBlocks);
  const [pref, setPref] = useState<PcPanelPref>(() => initialPref ?? (mode === 'range' ? { view: rangeView, folded: false } : loadPref()));
  const range = mode === 'range';
  // The view and fold this panel draws: the board's own view in 'range', the stored (or test) pref in 'today'.
  const view: PcSideView = range ? rangeView : pref.view;
  const folded = range ? false : pref.folded;
  const [durationHistory, setDurationHistory] = useState<string[]>(() => (
    initialRecentDurations ? [...initialRecentDurations] : loadDurationHistory()
  ));
  const [anchor, setAnchor] = useState(() => (mode === 'range' && pickedDay) || today);
  const [nowMin, setNowMin] = useState(() => fixedNow ?? currentLocalMinutes());
  const [drag, setDrag] = useState<DragState | null>(null);
  const [resize, setResize] = useState<ResizeState | null>(null);
  const [dropChoice, setDropChoice] = useState<DropChoiceState | null>(null);
  const [pickingExtra, setPickingExtra] = useState<TuTask | null>(null);
  const [popover, setPopover] = useState<PopoverState | null>(() => {
    if (!initialPopoverTaskId) return null;
    if (initialPopoverTaskId.startsWith('blk|')) {
      const bid = initialPopoverTaskId.slice(4);
      const b = (store.getTimeBlocks?.() ?? []).find(x => x.id === bid && !x.deleted_at);
      const t = b ? tasks.find(r => r.id === b.target_id && !r.deleted_at && r.status !== 'done') : undefined;
      if (!b || !t) return null;
      const slots = allTaskSlots(t, store.getTimeBlocks?.() ?? []);
      const slot = slots.find(s => s.kind === 'block' && s.blockId === b.id);
      return {
        blockKey: initialPopoverTaskId,
        taskId: t.id,
        day: b.day,
        startMin: b.start_min,
        baseSeq: t.seq,
        baseDuration: null,
        block: b,
        slotIndex: slot?.index ?? 1,
        slotTotal: slot?.total ?? 1,
        faint: isOrphanBlock(t, b),
        top: Math.round(timeToPx(b.start_min)),
        colIndex: 0,
        customOpen: initialPopoverCustomOpen,
        stepperMin: b.minutes,
        inputText: formatDurationMinutes(b.minutes),
        error: null,
        moreOpen: initialPopoverMoreOpen,
      };
    }
    const t = tasks.find(r => r.id === initialPopoverTaskId && !r.deleted_at);
    if (!t || !t.do_date || !t.do_time || t.status === 'done') return null;
    const startMin = parseTimeMinutes(t.do_time) ?? 9 * 60;
    const info = readTaskDuration(t.own_values);
    const stepperMin = initialCustomMinutes(info, startMin);
    const slots = allTaskSlots(t, store.getTimeBlocks?.() ?? []);
    const slot = slots.find(s => s.kind === 'main');
    return {
      blockKey: t.id,
      taskId: t.id,
      day: t.do_date,
      startMin,
      baseSeq: t.seq,
      baseDuration: readExtra(t.own_values).duration ?? null,
      slotIndex: slot?.index ?? 1,
      slotTotal: slot?.total ?? 1,
      top: Math.round(timeToPx(startMin)),
      colIndex: 0,
      customOpen: initialPopoverCustomOpen,
      stepperMin,
      inputText: formatDurationMinutes(stepperMin),
      error: null,
    };
  });
  const [repeatTip, setRepeatTip] = useState<RepeatTipState | null>(() => (
    initialRepeatTipKey ? { key: initialRepeatTipKey, top: Math.round(timeToPx(19 * 60)), colIndex: 0 } : null
  ));
  const [donePopover, setDonePopover] = useState<DonePopoverState | null>(() => {
    if (!initialDonePopoverKey) return null;
    if (initialDonePopoverKey.startsWith('rep|')) {
      const [, repId, repDay] = initialDonePopoverKey.split('|');
      const rep = repeats.find(r => r.id === repId);
      const occ = occurrences.find(o => o.repeat_id === repId && o.day === repDay && !o.deleted_at);
      if (!rep || !occ || occ.status !== 'done') return null;
      const startMin = parseTimeMinutes(occ.time ?? rep.time) ?? 9 * 60;
      const durInfo = readRepeatDuration(rep.goal, rep.memo, rep, occ);
      const endMin = Math.min(DAY_MINUTES, startMin + blockDurationMinutes(durInfo));
      const summary = occurrenceDoneSummary(rep, occ);
      return {
        kind: 'repeat',
        key: initialDonePopoverKey,
        repeatId: rep.id,
        day: repDay,
        startMin,
        endMin,
        title: (occ.title_snapshot || rep.title).trim() || '제목 없음',
        baseSeq: seenSeq(occ),
        partial: summary.partial,
        top: Math.round(timeToPx(startMin)),
        colIndex: 0,
      };
    }
    if (initialDonePopoverKey.startsWith('blk|')) {
      const b = (store.getTimeBlocks?.() ?? []).find(x => x.id === initialDonePopoverKey.slice(4) && !x.deleted_at);
      const bt = b ? tasks.find(r => r.id === b.target_id && !r.deleted_at && r.status === 'done') : undefined;
      if (!b || !bt) return null;
      return { kind: 'task', key: initialDonePopoverKey, taskId: bt.id, day: b.day, startMin: b.start_min, endMin: Math.min(DAY_MINUTES, b.start_min + b.minutes),
        title: bt.title.trim() || '제목 없음', baseSeq: bt.seq, partial: false, top: Math.round(timeToPx(b.start_min)), colIndex: 0 };
    }
    const t = tasks.find(r => r.id === initialDonePopoverKey && !r.deleted_at && r.status === 'done');
    if (!t || !t.do_date || !t.do_time) return null;
    const startMin = parseTimeMinutes(t.do_time) ?? 9 * 60;
    const durInfo = readTaskDuration(t.own_values);
    const endMin = Math.min(DAY_MINUTES, startMin + blockDurationMinutes(durInfo));
    const summary = taskDoneSummary(t, store.getDayRecords(t.id), today);
    return {
      kind: 'task',
      key: t.id,
      taskId: t.id,
      day: t.do_date,
      startMin,
      endMin,
      title: t.title.trim() || '제목 없음',
      baseSeq: t.seq,
      partial: summary.partial,
      top: Math.round(timeToPx(startMin)),
      colIndex: 0,
    };
  });

  // 시간표 v5: the all-day row opened past its 2 rows; the empty slot's one-line write (text kept after a failed save);
  // 기록하기 on a 하는 중 block (the record sheet).
  const [adOpen, setAdOpen] = useState(false);
  const [inline, setInline] = useState<{ day: string; startMin: number; text?: string } | null>(null);
  const [recordId, setRecordId] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(initialHoverTipKey ?? null);
  const inlineComposing = useRef(false), inlineDone = useRef(false), slotDown = useRef(false);
  // Codex ② r1: a line written on an empty slot is never dropped because the panel goes away (the window narrows below PC,
  // back closes the 캘린더, the tab changes). Like the folder name rule: on the way out it is saved if it still belongs to
  // the account that started it; otherwise the notice shows the text.
  const sessionOwner = useContext(TuSessionOwnerContext);
  const inlineDraft = useRef<{ day: string; startMin: number; text: string; owner: string | null } | null>(null);
  const draftEnv = useRef({ store, folder: null as { id: string; title: string } | null, owner: sessionOwner });
  draftEnv.current = { store, folder: mode === 'range' ? onlyFolder : null, owner: sessionOwner };
  useEffect(() => () => {
    const draft = inlineDraft.current;
    inlineDraft.current = null;
    if (!draft || inlineDone.current || !draft.text.trim()) return;
    inlineDone.current = true;
    const { store: at, folder, owner } = draftEnv.current;
    void saveSlotDraftOnLeave(at, draft, folder, owner).then(r => snack(r.saved
      ? { text: r.text, undo: { firstOpId: r.firstOpId } } : { text: '저장하지 못한 글: ‘' + r.kept + '’' }));
  }, []);

  const panelRef = useRef<HTMLDivElement>(null);
  // Keyboard audit P2 (11/27): a menu opened from the keyboard takes focus; Esc gives it back to the block.
  const keyOpenRef = useRef(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const customComposingRef = useRef(false);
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

  // Observe effective workspace/task text scale for PC 150% priority & 2-overlap padding.
  useEffect(() => {
    if (largeTextProp === undefined) return observeLargeTextScale(() => panelRef.current, setMeasuredLarge);
  }, [largeTextProp]);
  // next14d 6: block time lines drop their extras instead of cutting words (block-fit).
  useBlockFit(panelRef, largeText);

  // Initial scroll to 08:00 once when a time grid view mounts (never triggered by list scroll).
  // next14c #7 (Gemini 3a): keep top clearance for the 08:00 label's upward overhang (including 150% font scale).
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || folded || view === 'month') return;
    if (!scrolledOnce.current) {
      scrolledOnce.current = true;
      const lbl = el.querySelector<HTMLElement>('[data-v4-hour-label="' + DEFAULT_SCROLL_HOUR + '"]');
      const overhang = lbl ? Math.ceil(Math.max(0, -lbl.offsetTop, lbl.offsetHeight / 2)) + 6 : INITIAL_SCROLL_TOP_MARGIN_PX;
      el.scrollTop = initialGridScrollTop(DEFAULT_HOUR_PX, DEFAULT_SCROLL_HOUR, Math.max(INITIAL_SCROLL_TOP_MARGIN_PX, overhang));
    }
  }, [folded, view]);

  const updatePref = useCallback((next: PcPanelPref | ((old: PcPanelPref) => PcPanelPref)) => {
    setPref(old => {
      const resolved = typeof next === 'function' ? next(old) : next;
      savePref(resolved);
      return resolved;
    });
  }, []);

  const toggleFold = useCallback(() => {
    setPopover(null);
    setDonePopover(null);
    setRepeatTip(null);
    setHoveredKey(null);
    updatePref(old => ({ ...old, folded: !old.folded }));
  }, [updatePref]);

  // Reset custom duration IME state whenever the custom input closes.
  useEffect(() => {
    if (!popover?.customOpen) customComposingRef.current = false;
  }, [popover?.customOpen]);

  // T key toggles the panel (refused while typing, during IME composition, with modifiers, or with a modal open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dialogOpen = modalOpen || !!document.querySelector('[role="dialog"]:not([data-v4-duration-pop]):not([data-v4-done-pop]):not([data-v4-repeat-pop])');
      if (e.key === 'Escape') {
        if (e.defaultPrevented || isImeComposing(e, customComposingRef.current)) return;
        const menu = document.activeElement instanceof Element
          ? document.activeElement.closest<HTMLElement>('[data-v4-duration-pop], [data-v4-repeat-pop], [data-v4-done-pop]') : null;
        const menuKey = menu ? menu.dataset.v4DurationPop ?? menu.dataset.v4RepeatPop ?? menu.dataset.v4DonePop : undefined;
        if (menuKey) {
          panelRef.current?.querySelector<HTMLElement>('[data-v4-time-block="' + CSS.escape(menuKey) + '"], [data-v4-repeat-block="' + CSS.escape(menuKey) + '"]')
            ?.focus({ preventScroll: true });
        }
        setPopover(null);
        setDonePopover(null);
        setRepeatTip(null);
        setDropChoice(null);
        setPickingExtra(null);
        setHoveredKey(null);
        return;
      }
      if (range) return; // the 캘린더 board does not fold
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
  }, [modalOpen, toggleFold, range]);

  // Dismiss the block menus (duration popover, done popover, repeat block menu, drop choice) on pointerdown outside.
  // 시간표 블록 정리 (11/30): the repeat tip became a menu with actions, so it no longer fades after 3 seconds.
  useEffect(() => {
    if (!popover && !donePopover && !repeatTip && !dropChoice) return;
    const down = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('[data-v4-duration-pop], [data-v4-done-pop], [data-v4-repeat-pop], [data-v4-drop-choice], [data-v4-time-block], [data-v4-repeat-block]')) return;
      setPopover(null);
      setDonePopover(null);
      setRepeatTip(null);
      setDropChoice(null);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [popover, donePopover, repeatTip, dropChoice]);

  useEffect(() => {
    if (!keyOpenRef.current) return;
    if (!popover && !donePopover && !repeatTip) return;
    keyOpenRef.current = false;
    panelRef.current?.querySelector<HTMLElement>('[data-v4-duration-pop] button:not(:disabled), [data-v4-repeat-pop] button:not(:disabled), [data-v4-done-pop] button:not(:disabled)')
      ?.focus({ preventScroll: true });
  }, [popover?.taskId, repeatTip?.key, donePopover?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  /** ↑↓ on a block: the block above or below in the same day column (keyboard audit P2: the grid had no arrow moves). */
  const blockArrow = (e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; currentTarget: HTMLElement; preventDefault: () => void }) => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
    const col = e.currentTarget.closest('[data-v4-grid-day]');
    if (!col) return false;
    const blocks = [...col.querySelectorAll<HTMLElement>('[data-v4-time-block], [data-v4-repeat-block]')]
      .sort((a, b) => a.offsetTop - b.offsetTop || a.offsetLeft - b.offsetLeft);
    const next = blocks[blocks.indexOf(e.currentTarget) + (e.key === 'ArrowUp' ? -1 : 1)];
    e.preventDefault();
    next?.focus();
    return true;
  };

  const gridView = view === 'month' ? null : view;
  const days = useMemo(() => (gridView ? gridDays(gridView, anchor) : []), [gridView, anchor]);
  const daySet = useMemo(() => new Set(days), [days]);
  // 'range': the picked day is always in view (a day picked on 달·년 or the right column brings its page), and a page turned
  // here picks the day it lands on, so the right column and new items never belong to a day the board is not showing.
  // Codex ② r2: also when 주 becomes 3일 (or back): the new view's page must hold the picked day.
  useEffect(() => { if (range && pickedDay && !gridDays(gridView ?? 'week', anchor).includes(pickedDay)) setAnchor(pickedDay); },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new pick or view moves the page; a page turn reports below
    [range, pickedDay, gridView]);
  const turnedTo = useRef(anchor);
  useEffect(() => {
    if (!range || turnedTo.current === anchor) return;
    turnedTo.current = anchor;
    if (pickDay && pickedDay !== anchor) pickDay(anchor);
  }, [range, anchor, pickDay, pickedDay]);
  const inScope = (folderId: string | null | undefined) => !onlyFolder || folderId === onlyFolder.id;
  const rangeFrom = days[0], rangeTo = days[days.length - 1];
  useEffect(() => { if (rangeFrom && rangeTo) onRange?.(rangeFrom, rangeTo); }, [onRange, rangeFrom, rangeTo]);

  // Partition tasks (main do_time + tu_time_blocks_v1) and repeat occurrences into all-day chips and timed blocks per visible day.
  const { allDayByDay, timedByDay } = useMemo(() => {
    const ad = new Map<string, AllDayEntry[]>();
    const timed = new Map<string, GridEntry[]>();
    for (const d of days) { ad.set(d, []); timed.set(d, []); }
    if (!days.length) return { allDayByDay: ad, timedByDay: timed };

    const byId = new Map<string, TuTask>();
    for (const t of tasks) if (!t.deleted_at) byId.set(t.id, t);
    const liveBlocks = liveTimeBlocks(timeBlocks, id => byId.get(id)).filter(b => daySet.has(b.day));
    const hasBlockByDay = new Map<string, Set<string>>();
    for (const b of liveBlocks) {
      let set = hasBlockByDay.get(b.day);
      if (!set) { set = new Set(); hasBlockByDay.set(b.day, set); }
      set.add(b.target_id);
    }

    for (const task of tasks) {
      if (task.deleted_at || task.parent_id || task.status === 'skipped' || !inScope(task.folder_id)) continue;
      // Item #6: deadline-today tasks with no do_date are shown on today's list, so keep them in today's all-day unless placed via a block.
      if (daySet.has(today) && task.do_unit === 'none' && task.status === 'open' && task.due_date === today && !isOpenOngoing(task)) {
        if (!hasBlockByDay.get(today)?.has(task.id)) ad.get(today)!.push({ kind: 'task', id: task.id, task });
        continue;
      }
      if (task.do_unit !== 'day' || !task.do_date || !daySet.has(task.do_date)) continue;
      const startMin = parseTimeMinutes(task.do_time);
      if (startMin === null) {
        // Hide done chips in the all-day strip (11/26: left list's "끝낸 일 N ▾" covers them).
        if (task.status === 'done' || hasBlockByDay.get(task.do_date)?.has(task.id)) continue;
        ad.get(task.do_date)!.push({ kind: 'task', id: task.id, task });
      } else {
        const done = task.status === 'done';
        const recs = store.getDayRecords(task.id);
        const summary = done ? taskDoneSummary(task, recs, today) : { partial: false, label: null };
        timed.get(task.do_date)!.push({
          kind: 'task',
          id: task.id,
          day: task.do_date,
          startMin,
          title: task.title.trim() || '제목 없음',
          durationInfo: readTaskDuration(task.own_values),
          done,
          partial: summary.partial,
          doneLabel: summary.label,
          progressLabel: openTaskProgressLabel(task, recs, task.do_date),
          task,
          slotKind: 'main',
          slotIndex: 1,
          slotTotal: 1,
        });
      }
    }

    // Time blocks (tu_time_blocks_v1) on visible days. B 1단계: a subtask's blocks too ('↳ 위 이름', the task above's band).
    for (const b of liveBlocks) {
      const task = byId.get(b.target_id);
      if (!task || task.status === 'skipped') continue;
      const sub = task.parent_id ? subtaskLook(byId, task) : null;
      if (task.parent_id && !sub) continue;
      const folderId = sub ? sub.folderId : task.folder_id;
      if (!inScope(folderId)) continue;
      if (task.status === 'open' && folderId && paused.has(folderId)) continue;
      const done = task.status === 'done';
      const recs = store.getDayRecords(task.id);
      const summary = done ? taskDoneSummary(task, recs, today) : { partial: false, label: null };
      timed.get(b.day)!.push({
        kind: 'task',
        id: 'blk|' + b.id,
        day: b.day,
        startMin: b.start_min,
        title: task.title.trim() || '제목 없음',
        durationInfo: { kind: 'duration', minutes: b.minutes, raw: formatDurationMinutes(b.minutes) },
        done,
        partial: summary.partial,
        doneLabel: summary.label,
        progressLabel: openTaskProgressLabel(task, recs, b.day),
        task,
        slotKind: 'block',
        block: b,
        slotIndex: 1,
        slotTotal: 1,
        faint: isOrphanBlock(task, b),
        periodLabel: sub ? null : blockPeriodTail(task, b.day, today),
        ...(sub ? { subLabel: sub.subLabel, band: sub.band, folderId } : {}),
      });
    }

    // 묶음 5 (하위 날짜): a subtask with its own date and time is a block on that day: its own name, then a '하위 · 위' tail (D3).
    for (const d of days) for (const s of ownDatedTimedOn(tasks, d)) {
      const startMin = parseTimeMinutes(s.task.do_time);
      if (startMin === null || !inScope(s.folderId)) continue;
      const done = s.task.status === 'done';
      const recs = store.getDayRecords(s.task.id);
      const summary = done ? taskDoneSummary(s.task, recs, today) : { partial: false, label: null };
      timed.get(d)!.push({ kind: 'task', id: s.task.id, day: d, startMin, title: s.title, subLabel: s.subLabel, durationInfo: readTaskDuration(s.task.own_values),
        done, partial: summary.partial, doneLabel: summary.label, progressLabel: openTaskProgressLabel(s.task, recs, d),
        task: s.task, slotKind: 'main', slotIndex: 1, slotTotal: 1, band: s.task.parent_id ?? undefined, folderId: s.folderId });
    }

    // Slot numbers: B 1단계 the whole task's '1/2 · 2/2' across its days (a 하는 중 keeps the day's own number).
    for (const d of days) numberSlots(timed.get(d)!, timeBlocks, d);

    // v5 + T3: today's active 하는 중 tasks without a block today wait in today's all-day row (dragging creates a time block).
    if (daySet.has(today)) {
      for (const task of ongoingCandidates(tasks, today, today, timeBlocks)) if (inScope(task.folder_id)) ad.get(today)!.push({ kind: 'task', id: task.id, task, ongoing: true });
    }

    const from = days[0], to = days[days.length - 1];
    for (const occ of projectRepeats(repeats, occurrences, from, to, today)) {
      if (occ.unit !== 'day' || !daySet.has(occ.day)) continue;
      if (occ.status === 'skipped' || !inScope(occ.repeat.folder_id)) continue;
      if (occ.status === 'open' && occ.repeat.folder_id && paused.has(occ.repeat.folder_id)) continue;
      const startMin = parseTimeMinutes(occ.time);
      if (startMin === null) {
        // An open repeat without a time shows in the all-day strip so it can be dragged onto a time (this occurrence only).
        if (occ.status === 'open') {
          ad.get(occ.day)!.push({
            kind: 'repeat', id: 'rep|' + occ.repeat.id + '|' + occ.day, day: occ.day,
            title: occ.title.trim() || '제목 없음', repeat: occ.repeat, occurrence: occ.occurrence,
          });
        }
        continue;
      }
      const done = occ.status === 'done';
      const summary = done ? occurrenceDoneSummary(occ.repeat, occ.occurrence) : { partial: false, label: null };
      timed.get(occ.day)!.push({
        kind: 'repeat',
        id: 'rep|' + occ.repeat.id + '|' + occ.day,
        day: occ.day,
        startMin,
        title: occ.title.trim() || '제목 없음',
        durationInfo: readRepeatDuration(occ.repeat.goal, occ.repeat.memo, occ.repeat, occ.occurrence),
        done,
        partial: summary.partial,
        doneLabel: summary.label,
        repeat: occ.repeat,
        occurrence: occ.occurrence,
      });
    }

    return { allDayByDay: ad, timedByDay: timed };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inScope reads onlyFolder
  }, [days, daySet, tasks, repeats, occurrences, today, paused, store, timeBlocks, onlyFolder?.id]);

  const placedByDay = useMemo(() => {
    const map = new Map<string, ReturnType<typeof layoutDayBlocks<GridEntry>>>();
    for (const d of days) map.set(d, layoutDayBlocks(timedByDay.get(d) ?? [], DEFAULT_HOUR_PX));
    return map;
  }, [days, timedByDay]);

  // r2: blocks show leaf folder name (>=45m), popovers & custom tooltips show full path ('폴더 없음' is left empty).
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const folderLabelsOf = useCallback((folderId: string | null | undefined) => folderDisplayLabels(folderId, folders), [folders]);
  // Parts rules v1.3: a block's 3px left bar is its folder colour (회색 for none), the same as the phone timetable.
  const folderTints = useMemo(() => new Map(folders.filter(f => !f.deleted_at).map(f => [f.id, (folderColors[f.color ?? 'indigo'] ?? folderColors.indigo)[1]])), [folders]);
  const folderTintOf = (folderId: string | null | undefined) => (folderId ? folderTints.get(folderId) : undefined) ?? 'var(--fc-slate, #5f6470)';

  const closeMenus = useCallback(() => {
    setPopover(null);
    setDonePopover(null);
    setRepeatTip(null);
    setDropChoice(null);
    setHoveredKey(null);
  }, []);

  // 블록 동작 1/3 — 끝냄: the same commands as one tap on the list line (task ring / check, or this occurrence).
  const finishTaskBlock = useCallback(async (taskId: string) => {
    closeMenus();
    if (store.readOnly) return;
    const task = store.getTask(taskId);
    if (!task || task.deleted_at || task.status === 'done') return;
    const res = taskFinishOps(task, store.getDayRecords(taskId), today);
    if (!res.ops.length) return;
    // fix1 P1-6: a 하위 할 일 ends through the one 하위 끝내기 (its 끝내기 막대 and the question about the task above).
    const sub = task.parent_id ? subFinish(store, taskId, res, today) : null;
    if (sub) {
      try { await store.commitOps(sub.ops); snack(sub.snack()); }
      catch { snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' }); }
      return;
    }
    // B 1단계: finishing frees the task's later blocks (create-store); the notice says which ('남은 시간 1칸(12/9 수 19:00)은 비웠어요').
    const freed = finishFreedText(res.ops, store, Date.now());
    try {
      await store.commitOps(res.ops);
      const done = store.getTask(taskId)?.status === 'done';
      snack({
        text: res.notice ?? doneText(task.title.trim() || '할 일', true),
        ...(done && freed ? { sub: freed } : {}),
        undo: { firstOpId: res.ops[0].opId },
        redoDone: res.check ? taskId : undefined,
        // 끝낼 때 한 줄 v2: one block's circle is one check (FINISH-NOTE-v2 §3), so it may get the 미니바.
        ...(done ? { finish: freed ? { quiet: true } as const : { taskId, day: today } } : {}),
      });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store, today, closeMenus]);

  const finishRepeatBlock = useCallback(async (repeatId: string, day: string) => {
    closeMenus();
    if (store.readOnly) return;
    const repeat = store.getRepeats().find(r => r.id === repeatId);
    if (!repeat || repeat.deleted_at) return;
    const occ = store.getOccurrences().find(o => o.repeat_id === repeatId && o.day === day && !o.deleted_at);
    if (occ?.status === 'done') return;
    const res = occurrenceFinishOps(repeat, occ, day, today);
    if (!res.ops.length) return;
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice ?? doneText((occ?.title_snapshot || repeat.title).trim() || '할 일', true), undo: { firstOpId: res.ops[0].opId }, finish: { quiet: true } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store, today, closeMenus]);

  /**
   * Whether a repeat occurrence has a line in the list to go to: past days (밀린 일 / past view) and today do; the today
   * tab hides later days' repeat rows (TuToday's repeatOnDList rule). Codex r2 11/30: a 12/14 repeat block found no line.
   */
  const repeatLineShown = (day: string) => day < today || repeatOnDList(day, today, 'day');
  /** A repeat occurrence without a line opens its 반복 자세히 instead (the done menu's 자세히 path). */
  const openRepeatOccurrence = useCallback((repeatId: string, day: string) => {
    closeMenus();
    const rep = store.getRepeats().find(r => r.id === repeatId);
    const series = rep ? activeSeriesFor(rep, store.getRepeats(), store.getOccurrences(), day) : null;
    openRepeatDetail({ repeatId: series?.id ?? repeatId, day });
  }, [store, closeMenus]);

  // 블록 동작 3/3 — 원래 줄로 가기: the list shows that day, then the caret goes to the end of the block's own line.
  const goToLine = useCallback((target: { kind: 'task'; id: string; day: string } | { kind: 'repeat'; repeatId: string; day: string }) => {
    closeMenus();
    onShowDay?.(target.day);
    if (typeof document === 'undefined') return;
    const selector = target.kind === 'task'
      ? 'textarea[data-tu-title="' + CSS.escape(target.id) + '"]'
      : '[data-tu-repeat="' + CSS.escape(target.repeatId) + '"][data-tu-occ-day="' + target.day + '"] textarea';
    let tries = 0;
    const find = () => {
      const field = [...document.querySelectorAll<HTMLTextAreaElement>(selector)]
        .find(el => !el.closest('[data-v4-detail-page], [data-v4-time-panel]') && el.getClientRects().length > 0);
      if (field) {
        field.focus({ preventScroll: true });
        field.setSelectionRange(field.value.length, field.value.length);
        revealLine(field);
        return;
      }
      // A folded month bucket opens a frame later (V4Days' temp effect) and renders its lines after that.
      if (++tries < 60) requestAnimationFrame(find);
      else snack({ text: '목록에서 이 줄을 찾지 못했어요' });
    };
    requestAnimationFrame(find);
  }, [onShowDay, closeMenus]);

  // 시간표 v5 + next14 #7: '목록에서 보기' on a done block — the day in the list, then today's '끝낸 일' fold opens on that row.
  const showDoneInList = (target: DoneRevealTarget, day: string) => {
    closeMenus();
    onShowDay?.(day);
    if (typeof document !== 'undefined') revealDoneRow(target, day === today, undefined, undefined, undefined, { store });
  };

  // 시간표 v5: the empty slot's one line. Enter saves a new task at that day and time (the phone timetable's write command,
  // 폴더 없음), Esc cancels; a blur with text saves too, so nothing typed is lost. A failed save opens the line again with it.
  const openInline = (day: string, startMin: number) => {
    inlineDone.current = false;
    inlineComposing.current = false;
    closeMenus();
    inlineDraft.current = { day, startMin, text: '', owner: sessionOwner?.() ?? null };
    setInline({ day, startMin });
  };
  const endInline = async (how: 'save' | 'cancel', text: string) => {
    const at = inline;
    if (!at || inlineDone.current) return;
    inlineDone.current = true;
    inlineComposing.current = false;
    inlineDraft.current = null;
    setInline(null);
    if (how === 'cancel' || !text.trim() || store.readOnly) return;
    const res = slotWrite(store, { ...at, text }, mode === 'range' ? onlyFolder : null);
    if (!res.ok) { if (res.message) snack({ text: res.message }); return; }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.text, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
      inlineDone.current = false;
      inlineDraft.current = { day: at.day, startMin: at.startMin, text, owner: sessionOwner?.() ?? null };
      setInline({ ...at, text });
    }
  };
  // Touch back (back-guard): an open block menu or the empty-slot line closes first (the line is saved, as on blur), never the
  // 캘린더 or 오늘 behind it.
  useBackLayer(panelRef, () => {
    if (inline) void endInline('save', inlineDraft.current?.text ?? '');
    else { closeMenus(); setPickingExtra(null); }
  }, !!(inline || popover || donePopover || repeatTip || dropChoice || pickingExtra));

  const commitPlaceSlot = useCallback(async (taskId: string, day: string, startMin: number, forceBlock = false, minutes?: number) => {
    if (store.readOnly) return;
    const res = buildPlaceTaskSlot(store, taskId, day, startMin, today, { forceBlock, minutes, mode: forceBlock ? 'extra' : 'place' });
    if (!res.ok) {
      if (res.message) snack({ text: res.message });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: res.undo ? { firstOpId: res.ops[0].opId } : undefined });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store, today]);

  const commitMoveBlock = useCallback(async (block: TuTimeBlock, toDay: string, toStartMin: number) => {
    if (store.readOnly) return;
    const res = buildMoveTimeBlock(store, block, toDay, toStartMin, 'move');
    if (!res.ok) {
      if (res.message) snack({ text: res.message });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: res.undo ? { firstOpId: res.ops[0].opId } : undefined });
    } catch {
      snack({ text: '옮기지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store]);

  const commitRemoveSlot = useCallback(async (
    taskId: string,
    slot: { kind: 'main'; day: string; baseSeq?: number } | { kind: 'block'; block: TuTimeBlock },
  ) => {
    if (store.readOnly) return;
    const res = buildRemoveTaskSlot(store, taskId, slot, today);
    if (!res.ok) {
      if (res.message) snack({ text: res.message });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: res.undo ? { firstOpId: res.ops[0].opId } : undefined });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store, today]);

  const commitResizeBlock = useCallback(async (block: TuTimeBlock, minutes: number) => {
    if (store.readOnly) return;
    const res = buildResizeTimeBlock(store, block, minutes, 'resize');
    if (!res.ok) {
      if (res.message) snack({ text: res.message });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: res.undo ? { firstOpId: res.ops[0].opId } : undefined });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store]);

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
    // 오늘 화면 정리 2 — D5 (규칙 3): moved to another day, its subtasks with their own time stay where they are.
    const stays = row.do_unit === 'day' && row.do_date === drop.day ? null
      : staysNote(timedSubsLeft(store.getTasks(), [taskId], { do_unit: 'day', do_date: drop.day }));
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, sub: [res.sub, stays].filter(Boolean).join(' · ') || undefined, view: res.view, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '옮기지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store, today]);

  // 오늘 화면 정리 2 — D5 (규칙 3): a subtask dropped on the grid gets its own day and time ('따로 정하기'), never a block.
  const commitOwnTime = useCallback(async (taskId: string, day: string, time: string | null) => {
    if (store.readOnly) return;
    const row = store.getTask(taskId);
    if (!row || row.deleted_at) return;
    const res = ttOwnTime(store, row, day, time, today);
    if (!res.ok) {
      if (res.message) snack({ text: res.message });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.text, sub: res.sub, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '옮기지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store, today]);

  const commitRepeatDrop = useCallback(async (
    repeatId: string,
    day: string,
    baseSeq: number,
    drop: { kind: 'set-time'; day: string; time: string } | { kind: 'clear-time'; day: string },
  ) => {
    if (store.readOnly) return;
    const repeat = store.getRepeats().find(r => r.id === repeatId);
    const occ = store.getOccurrences().find(o => o.repeat_id === repeatId && o.day === day && !o.deleted_at);
    const res = buildRepeatTimeGridDrop(repeat, day, occ, drop, baseSeq);
    if (!res.ok) {
      if (res.message) snack({ text: res.message });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '옮기지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store]);

  const pickDurationChip = useCallback(async (taskId: string, baseSeq: number, chip: string, baseDuration?: string | null) => {
    setPopover(null);
    if (store.readOnly) return;
    const task = store.getTask(taskId);
    const res = buildDurationChipOp(task, chip, baseSeq, baseDuration);
    if (!res.ok) return;
    try {
      await store.commitOps(res.ops);
      setDurationHistory(old => {
        const next = recordRecentDuration(typeof localStorage !== 'undefined' ? localStorage : undefined, chip, old);
        memoryDurationHistory = next;
        return next;
      });
      snack({ text: res.notice, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store]);

  const commitResize = useCallback(async (taskId: string, baseSeq: number, minutes: number, baseDuration: string | null) => {
    if (store.readOnly) return;
    const task = store.getTask(taskId);
    const res = buildDurationResizeOp(task, minutes, baseSeq, baseDuration);
    if (!res.ok) return;
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store]);

  const uncheckDoneBlock = useCallback(async (pop: DonePopoverState) => {
    setDonePopover(null);
    if (store.readOnly) return;
    if (pop.kind === 'task') {
      const task = store.getTask(pop.taskId);
      const res = buildUncheckTaskCommand(task, store.getDayRecords(pop.taskId), pop.day, pop.baseSeq);
      if (!res.ok) return;
      try {
        await store.commitOps(res.ops);
        snack({ text: res.notice, undo: { firstOpId: res.ops[0].opId } });
      } catch {
        snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
      }
      return;
    }
    const repeat = store.getRepeats().find(r => r.id === pop.repeatId);
    if (!repeat || repeat.deleted_at) {
      snack({ text: '반복이 지워져서 되돌릴 수 없어요' });
      return;
    }
    const occ = store.getOccurrences().find(o => o.repeat_id === pop.repeatId && o.day === pop.day && !o.deleted_at);
    const res = buildUncheckRepeatCommand(repeat, pop.day, occ, today, pop.baseSeq);
    if (!res.ok) {
      if (res.reason === 'missing') snack({ text: '반복이 지워져서 되돌릴 수 없어요' });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store, today]);

  const commitRepeatResize = useCallback(async (repeatId: string, day: string, baseSeq: number, minutes: number) => {
    if (store.readOnly) return;
    const repeat = store.getRepeats().find(r => r.id === repeatId);
    const occ = store.getOccurrences().find(o => o.repeat_id === repeatId && o.day === day && !o.deleted_at);
    const res = buildRepeatDurationResizeOp(repeat, day, occ, minutes, baseSeq);
    if (!res.ok) {
      if (res.message) snack({ text: res.message });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }, [store]);

  const startPointerResize = useCallback((opts: {
    task?: TuTask;
    block?: TuTimeBlock;
    /** A repeat occurrence: only this occurrence's length changes. */
    rep?: { repeat: TuRepeat; day: string; occurrence?: TuOccurrence; title: string };
    day: string;
    startMin: number;
    startY: number;
    pointerId: number;
    /** Chromium can route a tap at the center of a short block to its bottom handle. */
    onTap?: () => void;
  }) => {
    const { task, block, rep, day, startMin, startY } = opts;
    if (store.readOnly || (!task && !rep)) return;
    if (task && !block && (task.status === 'done' || isImportedFlowTask(task) || readTaskDuration(task.own_values).kind === 'goal')) return;
    if (task && block && task.status === 'done') return;
    const info = block
      ? { kind: 'duration' as const, minutes: block.minutes, raw: formatDurationMinutes(block.minutes) }
      : task ? readTaskDuration(task.own_values) : readRepeatDuration(rep!.repeat.goal, rep!.repeat.memo, rep!.repeat, rep!.occurrence);
    if (info.kind === 'goal') return;
    const resizeKey = block ? 'blk|' + block.id : task ? task.id : 'rep|' + rep!.repeat.id + '|' + rep!.day;
    const baseSeq = task ? task.seq : seenSeq(rep!.occurrence);
    const baseDuration = task && !block ? readExtra(task.own_values).duration ?? null : null;
    const initialDurationMin = blockDurationMinutes(info);
    const title = (task ? task.title : rep!.title).trim() || '제목 없음';
    let lastMin = block
      ? initialDurationMin
      : (pxDeltaToResizeMinutes(startMin, initialDurationMin, 0, DEFAULT_HOUR_PX) ?? initialDurationMin);
    let moved = false;

    setPopover(null);
    setDonePopover(null);
    setRepeatTip(null);
    setDropChoice(null);
    setResize({ taskId: resizeKey, title, day, startMin, durationMin: lastMin, baseSeq, baseDuration, block });

    const cleanup = () => {
      setResize(null);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('blur', onCancel);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== opts.pointerId) return;
      if (e.cancelable) e.preventDefault();
      const dy = e.clientY - startY;
      if (Math.abs(dy) >= 2) moved = true;
      const nextMin = block
        ? resizeDurationMinutesSnapped(startMin, initialDurationMin, dy, DEFAULT_HOUR_PX, BLOCK_SNAP_MINUTES)
        : pxDeltaToResizeMinutes(startMin, initialDurationMin, dy, DEFAULT_HOUR_PX);
      if (nextMin === null) return;
      lastMin = nextMin;
      setResize({ taskId: resizeKey, title, day, startMin, durationMin: nextMin, baseSeq, baseDuration, block });
    };

    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== opts.pointerId) return;
      cleanup();
      // Chromium may hit-test the release click against the newly opened menu. WebKit may
      // send no click at all. A fresh press always starts a new gesture, even with the same id.
      const guard = new AbortController();
      const stop = () => { guard.abort(); clearTimeout(expiry); };
      const expiry = setTimeout(stop, 1000);
      const capture = { capture: true, signal: guard.signal };
      window.addEventListener('pointerdown', stop, capture);
      window.addEventListener('click', click => {
        if (!click.detail || ('pointerId' in click && click.pointerId !== up.pointerId)) return;
        click.preventDefault();
        click.stopPropagation();
        stop();
      }, capture);
      if (!moved) {
        opts.onTap?.();
        return;
      }
      if (block) void commitResizeBlock(block, lastMin);
      else if (task) void commitResize(task.id, baseSeq, lastMin, baseDuration);
      else void commitRepeatResize(rep!.repeat.id, rep!.day, baseSeq, lastMin);
    };

    const onCancel = () => { cleanup(); };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('blur', onCancel);
  }, [store.readOnly, commitResize, commitResizeBlock, commitRepeatResize]);

  // Hit-testing helper during drag (handles grid columns, all-day cells, and list date heads).
  const hitTest = useCallback((
    clientX: number,
    clientY: number,
    grabOffsetY: number,
    durationInfo: DurationInfo,
    allowListHead: boolean,
    snapStep: number = STEP_MINUTES,
  ): { hover: DragHover; headEl: HTMLElement | null } => {
    const el = document.elementFromPoint(clientX, clientY);
    if (!el) return { hover: null, headEl: null };

    const gridCol = el.closest<HTMLElement>('[data-v4-grid-day]');
    if (gridCol && gridCol.dataset.v4GridDay) {
      const rect = gridCol.getBoundingClientRect();
      const y = clientY - rect.top - grabOffsetY;
      const startMin = pxToSnappedMinutes(y, DEFAULT_HOUR_PX, GRID_START_HOUR, snapStep);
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
      const target = listDropTarget(el);
      if (target) return { hover: { kind: 'list-head', day: target.day }, headEl: target.el };
    }

    return { hover: null, headEl: null };
  }, []);

  // Pointer drag lifecycle shared by grid blocks, all-day chips, and list lines.
  const startPointerDrag = useCallback((
    opts: {
      subject: DragSubject;
      origin: 'block' | 'allday' | 'list';
      startX: number;
      startY: number;
      grabOffsetY: number;
      fromHandle?: boolean;
      sourceEl?: HTMLElement | null;
      onTap?: () => void;
    },
  ) => {
    const { subject, origin, startX, startY, grabOffsetY, fromHandle = false, sourceEl = null, onTap } = opts;
    if (store.readOnly || (subject.kind === 'task' && subject.task.status === 'done')) return;
    const task = subject.kind === 'task' ? subject.task : null;
    const block = subject.kind === 'task' ? subject.block : undefined;
    const rep = subject.kind === 'repeat' ? subject : null;
    const dragKey = block ? 'blk|' + block.id : task ? task.id : 'rep|' + rep!.repeat.id + '|' + rep!.day;
    const baseSeq = task ? task.seq : seenSeq(rep!.occurrence);
    const dayLocked = task ? isImportedFlowTask(task) : true;
    const originDay = block ? block.day : task ? (task.do_unit === 'day' ? task.do_date : null) : rep!.day;
    const durationInfo = block
      ? { kind: 'duration' as const, minutes: block.minutes, raw: formatDurationMinutes(block.minutes) }
      : task
        ? readTaskDuration(task.own_values)
        : readRepeatDuration(rep!.repeat.goal, rep!.repeat.memo, rep!.repeat, rep!.occurrence);
    const title = (task ? task.title : rep!.title).trim() || '제목 없음';
    const commit = (drop: { kind: 'set-time'; day: string; time: string } | { kind: 'clear-time'; day: string }) => {
      if (subject.kind === 'repeat') return commitRepeatDrop(subject.repeat.id, subject.day, baseSeq, drop);
      // A subtask with its own day (a list row or its own timed block): its own day and time; on a day head, that day without
      // a time. B 1단계 (NOTES B② 끌기 일반과 같게): one that follows its task gets a time block on a time cell (below).
      if (subject.task.parent_id && !block && (drop.kind === 'clear-time' || subject.task.do_unit === 'day')) {
        return commitOwnTime(subject.task.id, drop.day, drop.kind === 'set-time' ? drop.time : null);
      }
      if (block) {
        if (drop.kind === 'clear-time') return commitRemoveSlot(subject.task.id, { kind: 'block', block });
        const startMin = parseTimeMinutes(drop.time) ?? block.start_min;
        return commitMoveBlock(block, drop.day, startMin);
      }
      if (drop.kind === 'clear-time') {
        if (subject.task.do_unit === 'day' && subject.task.do_date === drop.day) {
          return commitRemoveSlot(subject.task.id, { kind: 'main', day: drop.day, baseSeq });
        }
        return commitDrop(subject.task.id, baseSeq, originDay, drop);
      }
      // Placing a task from the list or all-day strip onto a grid slot:
      const startMin = parseTimeMinutes(drop.time) ?? 9 * 60;
      const cur = store.getTask(subject.task.id) ?? subject.task;
      const curBlocks = store.getTimeBlocks?.() ?? [];
      const existingOnDay = taskSlots(cur, curBlocks, drop.day);
      // Plan §6: dragging an already-placed list row onto a day where it already has a slot offers '여기로 옮기기' / '한 칸 더 놓기'.
      if (origin === 'list' && existingOnDay.length > 0) {
        // Read from the drawn columns: the grid may have turned a page during the drag (gridFlipEdge).
        // 12/5 (next5 QA P3): the choice opens at the dropped cell (its column and time row), kept inside the visible grid.
        const scroller = scrollerRef.current;
        const cols = [...(scroller?.querySelectorAll<HTMLElement>('[data-v4-grid-day]') ?? [])].map(c => c.dataset.v4GridDay);
        const colIdx = Math.max(0, cols.indexOf(drop.day));
        const pos = dropChoicePosition({
          colIndex: colIdx, colsCount: cols.length, canvasWidth: canvasRef.current?.clientWidth ?? 0, startMin,
          viewTop: scroller?.scrollTop ?? 0, viewHeight: scroller?.clientHeight ?? 0,
          canvasHeight: (GRID_END_HOUR - GRID_START_HOUR) * DEFAULT_HOUR_PX,
        });
        setDropChoice({ taskId: cur.id, title, day: drop.day, startMin, baseSeq, originDay, top: pos.top, left: pos.left });
        return;
      }
      // Period (week/month/year), undated (none), or 하는 중 tasks keep their 하는 날 and get a time block!
      if (origin !== 'block' && (cur.do_unit !== 'day' || isOpenOngoing(cur))) {
        return commitPlaceSlot(cur.id, drop.day, startMin, false);
      }
      return commitDrop(subject.task.id, baseSeq, originDay, drop);
    };
    let active = false;
    let lastHover: DragHover = null;
    let highlightedHead: HTMLElement | null = null;
    let swallowClickUntil = 0;

    // 12/4 live feedback ("주간 시간표에서 … 전주나 다음주로 보낼 방법이 없어보임"): held on the grid's left or right edge, or
    // on ‹ ›, for FLIP_HOLD_MS, the grid turns to the previous or next range (again every FLIP_REPEAT_MS while held there) and
    // the drop lands in it at the same time. Not for a day-locked drag (a repeat, an imported Flow step).
    let flipDir: -1 | 0 | 1 = 0, flipTimer: ReturnType<typeof setTimeout> | null = null, flipEl: HTMLElement | null = null;
    const flipView = gridView;
    const stopFlip = () => {
      if (flipTimer) clearTimeout(flipTimer);
      flipTimer = null; flipDir = 0;
      if (flipEl) { delete flipEl.dataset.v4FlipEdge; flipEl = null; }
    };
    const flipAt = (x: number, y: number): { dir: -1 | 0 | 1; el: HTMLElement | null } => {
      if (dayLocked || !flipView) return { dir: 0, el: null };
      const button = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-v4-grid-flip]');
      if (button) return { dir: button.dataset.v4GridFlip === '-1' ? -1 : 1, el: button };
      const grid = scrollerRef.current;
      if (!grid) return { dir: 0, el: null };
      const dir = gridFlipEdge(grid.getBoundingClientRect(), x, y);
      return { dir, el: dir ? grid : null };
    };
    const flipNow = (dir: -1 | 1) => {
      setAnchor(a => shiftGridAnchor(flipView!, a, dir));
      // The pointer may stay still: the hovered slot moves with the page (same weekday column, same time). Reading the
      // turned grid under the pointer again would shift the time when the all-day row changes height (Codex next5 r1 1).
      if (lastHover && (lastHover.kind === 'grid' || lastHover.kind === 'allday')) {
        lastHover = { ...lastHover, day: shiftGridAnchor(flipView!, lastHover.day, dir) };
        const hover = lastHover;
        setDrag(d => d ? { ...d, hover } : d);
      }
      flipTimer = setTimeout(() => { if (flipDir === dir) flipNow(dir); }, FLIP_REPEAT_MS);
    };
    const trackFlip = (x: number, y: number) => {
      const { dir, el } = flipAt(x, y);
      if (dir === flipDir && el === flipEl) return;
      stopFlip();
      if (!dir || !el) return;
      flipDir = dir; flipEl = el;
      el.dataset.v4FlipEdge = dir < 0 ? 'prev' : 'next';
      flipTimer = setTimeout(() => { if (flipDir === dir) flipNow(dir); }, FLIP_HOLD_MS);
    };

    const clearHeadHighlight = () => {
      if (highlightedHead) {
        delete highlightedHead.dataset.v4DropTarget;
        highlightedHead = null;
      }
    };

    const cleanup = () => {
      stopFlip();
      clearHeadHighlight();
      if (sourceEl) delete sourceEl.dataset.v4Dragging;
      setDrag(null);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('blur', onCancel);
      window.removeEventListener('keydown', onKey, true);
    };

    const onSwallowClick = (ev: MouseEvent) => {
      if (Date.now() <= swallowClickUntil) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      window.removeEventListener('click', onSwallowClick, true);
    };

    const isBlock = Boolean(block);
    const snapStep = isBlock ? BLOCK_SNAP_MINUTES : STEP_MINUTES;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX, dy = e.clientY - startY;
      const dist = Math.hypot(dx, dy);
      if (!active) {
        if (dist < (origin === 'list' ? 8 : 5)) return;
        // For list-handle drags, only take over once the pointer actually enters the time grid or all-day bar.
        if (origin === 'list' && fromHandle) {
          const probe = hitTest(e.clientX, e.clientY, 0, durationInfo, false, snapStep);
          if (!probe.hover) return;
        }
        // For unfocused list-line drags, ignore clearly vertical list scrolling until moving toward the side panel.
        if (origin === 'list' && !fromHandle && Math.abs(dy) > Math.abs(dx) * 1.4) {
          const probe = hitTest(e.clientX, e.clientY, 0, durationInfo, false, snapStep);
          if (!probe.hover) { cleanup(); return; }
        }
        active = true;
        setPopover(null);
        setRepeatTip(null);
        if (sourceEl) sourceEl.dataset.v4Dragging = 'true';
      }

      if (e.cancelable) e.preventDefault();
      trackFlip(e.clientX, e.clientY);
      const { hover, headEl } = hitTest(e.clientX, e.clientY, grabOffsetY, durationInfo, origin !== 'list', snapStep);
      lastHover = hover;
      const nextHead = dayLocked && hover?.kind === 'list-head' && hover.day !== originDay ? null : headEl;
      if (nextHead !== highlightedHead) {
        clearHeadHighlight();
        if (nextHead) {
          nextHead.dataset.v4DropTarget = 'true';
          highlightedHead = nextHead;
        }
      }
      setDrag({ taskId: dragKey, title, baseSeq, isBlock, dayLocked, originDay, durationInfo, origin, x: e.clientX, y: e.clientY, hover });
    };

    const onUp = (e: PointerEvent) => {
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
      // B 1단계 Alt(Option)+끌기: one more block of the same length at the drop; the dragged one stays.
      if (task && finalHover.kind === 'grid' && altDropAddsBlock({ origin, subject: subject.kind, altKey: e.altKey, hover: finalHover.kind, done: task.status !== 'open' })) {
        if (finalHover.blocked) return;
        const minutes = block ? block.minutes : durationInfo.kind === 'duration' ? durationInfo.minutes : undefined;
        void commitPlaceSlot(task.id, finalHover.day, finalHover.startMin, true, minutes);
        return;
      }
      if (finalHover.kind === 'grid') {
        const crossDayLocked = dayLocked && finalHover.day !== originDay;
        if (finalHover.blocked && !crossDayLocked) return; // snap back
        void commit({
          kind: 'set-time',
          day: finalHover.day,
          time: formatTimeMinutes(finalHover.startMin),
        });
      } else if (finalHover.kind === 'allday' || finalHover.kind === 'list-head') {
        void commit({ kind: 'clear-time', day: finalHover.day });
      }
    };

    const onCancel = () => { cleanup(); };
    // Esc drops the drag where it is: nothing is saved, a turn not yet made does not happen (Codex next5 r1 2), and the
    // click that follows the later button release does not open the block.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !active) return;
      e.preventDefault(); e.stopPropagation();
      cleanup();
      swallowClickUntil = Date.now() + 10_000;
      window.addEventListener('click', onSwallowClick, true);
      setTimeout(() => window.removeEventListener('click', onSwallowClick, true), 10_000);
    };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('blur', onCancel);
  }, [store, days, gridView, hitTest, commitDrop, commitRepeatDrop, commitMoveBlock, commitPlaceSlot, commitRemoveSlot, commitOwnTime]);

  // Listen for dragging a list line in [data-tu-scroll="days"] onto the time grid.
  useEffect(() => {
    if (folded || view === 'month' || store.readOnly) return;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !(e.target instanceof Element)) return;
      // 'range': the 캘린더's right column (a day from today on) drags onto the board like 오늘's list.
      const scroller = e.target.closest(range ? '[data-tu-scroll="days"], [data-v12-dayrows]' : '[data-tu-scroll="days"]');
      if (!scroller) return;
      // [data-tu-drag]: a 하는 중 row (OngoingSection) drags onto the grid like a line (모델 v2, Codex 12/1 P2): it gets that
      // day and time and stays 하는 중.
      const line = e.target.closest<HTMLElement>('[data-tu-line],[data-tu-drag]');
      const lineId = line?.dataset.tuLine ?? line?.dataset.tuDrag;
      if (!line || !lineId) {
        // A repeat row (data-tu-repeat + data-tu-occ-day): dragging it onto the grid sets this occurrence's time only.
        const press = listRepeatPress(e.target, document.activeElement);
        if (!press) return;
        const { row: repRow, repeatId, day, fromHandle: repFromHandle } = press;
        const entry = projectRepeats(store.getRepeats(), store.getOccurrences(), day, day, today)
          .find(o => o.unit === 'day' && o.day === day && o.status === 'open' && (o.repeat.id === repeatId || o.occurrence?.repeat_id === repeatId));
        if (!entry) return;
        startPointerDrag({
          subject: { kind: 'repeat', repeat: entry.repeat, day, occurrence: entry.occurrence, title: entry.title },
          origin: 'list',
          startX: e.clientX,
          startY: e.clientY,
          grabOffsetY: 14,
          fromHandle: repFromHandle,
          sourceEl: repRow,
        });
        return;
      }
      if (line.querySelector('textarea[data-tu-blank="true"]')) return;
      const fromHandle = !!e.target.closest('[data-tu-handle], [data-tu-grip]');
      if (!fromHandle && e.target.closest('button, input, a')) return;
      if (e.target instanceof HTMLTextAreaElement && e.target === document.activeElement) return;
      const task = store.getTask(lineId);
      // D5: a subtask drags too (it gets its own day and time on the grid, commitOwnTime).
      if (!task || task.deleted_at || task.status === 'done' || task.status === 'skipped' || isImportedFlowTask(task)) return;
      startPointerDrag({
        subject: { kind: 'task', task },
        origin: 'list',
        startX: e.clientX,
        startY: e.clientY,
        grabOffsetY: 14,
        fromHandle,
        sourceEl: line,
      });
    };
    document.addEventListener('pointerdown', onDown, true);
    // While this listener is on, repeat rows show their ⋮⋮ grip (TaskActions.module.css); with no grid to drop on it hides.
    const list = document.querySelector('[data-tu-scroll="days"]');
    list?.setAttribute('data-v4-grid-drop', '');
    return () => { document.removeEventListener('pointerdown', onDown, true); list?.removeAttribute('data-v4-grid-drop'); };
  }, [folded, view, store, startPointerDrag, today, range]);

  // Folded state: narrow vertical handle on the right edge (mockup §3).
  if (folded) {
    return <button type="button" className={s.handle} data-v4-side-folded="true"
      aria-label="그날 시간 펼치기 (T)" onClick={toggleFold}><b>⟨</b>그날 시간 · T</button>;
  }

  const totalHeight = (GRID_END_HOUR - GRID_START_HOUR) * DEFAULT_HOUR_PX;
  const activeDragDur = drag ? (drag.durationInfo.kind === 'unknown' ? null : blockDurationMinutes(drag.durationInfo)) : null;
  const blockedStart = blockedBandStartMinutes(activeDragDur, drag?.isBlock ? BLOCK_SNAP_MINUTES : STEP_MINUTES);
  const blockedTop = timeToPx(blockedStart, DEFAULT_HOUR_PX);
  const blockedHeight = Math.max(0, totalHeight - blockedTop);
  const popTask = popover ? tasks.find(t => t.id === popover.taskId && !t.deleted_at) ?? store.getTask(popover.taskId) : null;
  const popBlock = popover?.block ? (timeBlocks.find(b => b.id === popover.block!.id && !b.deleted_at) ?? popover.block) : undefined;
  const popInfo = popBlock
    ? { kind: 'duration' as const, minutes: popBlock.minutes, raw: formatDurationMinutes(popBlock.minutes) }
    : popTask ? readTaskDuration(popTask.own_values) : null;
  const durationChips = recentDurationChips(durationHistory);
  const colsCount = days.length || 3;
  const activeHoverKey = !drag && !resize && !popover && !donePopover && !repeatTip && !dropChoice ? hoveredKey : null;
  const hoverTipId = activeHoverKey ? 'v4-block-tip-' + activeHoverKey.replace(/[^a-zA-Z0-9_-]/g, '_') : undefined;

  const stepCustomDuration = (delta: -1 | 1) => {
    setPopover(old => {
      if (!old) return null;
      if (old.block) {
        const nextMin = Math.max(TIME_BLOCK_LIMITS.minMinutes, Math.min(DAY_MINUTES - old.startMin, old.stepperMin + delta * BLOCK_SNAP_MINUTES));
        return { ...old, stepperMin: nextMin, inputText: formatDurationMinutes(nextMin), error: null };
      }
      const nextMin = stepDurationMinutes(old.stepperMin, delta, old.startMin);
      return { ...old, stepperMin: nextMin, inputText: formatDurationMinutes(nextMin), error: null };
    });
  };

  const submitCustomDuration = () => {
    if (customComposingRef.current || !popover || !popTask || store.readOnly) return;
    if (popBlock) {
      const parsedMin = parseDurationMinutes(popover.inputText);
      if (parsedMin === null || parsedMin < TIME_BLOCK_LIMITS.minMinutes) {
        setPopover(old => old ? { ...old, error: '예: 45분, 1시간 30분처럼 입력해 주세요' } : null);
        return;
      }
      if (popover.startMin + parsedMin > DAY_MINUTES) {
        setPopover(old => old ? { ...old, error: '24:00을 넘을 수 없어요' } : null);
        return;
      }
      setPopover(null);
      void commitResizeBlock(popBlock, parsedMin);
      return;
    }
    const parsed = parseCustomDurationInput(popover.inputText, popover.startMin);
    if (!parsed.ok) {
      setPopover(old => old ? {
        ...old,
        error: parsed.reason === 'midnight' ? '24:00을 넘을 수 없어요' : '예: 45분, 1시간 30분처럼 입력해 주세요',
      } : null);
      return;
    }
    void pickDurationChip(popTask.id, popover.baseSeq, parsed.label, popover.baseDuration);
  };

  return <div ref={panelRef} className={s.panel + (range ? ' ' + s.board : '')} data-v4-time-panel={view} data-v4-time-mode={mode} data-v4-side-folded="false">
    {/* 메뉴 나무 v2 ②a: 오늘 shows that day only (그날 시간); 3일·주·달 are the 캘린더 board's, which brings its own head. */}
    {!range && <div className={s.sbar}>
      <b className={s.sbarTitle} data-v4-time-title="">그날 시간</b>
      {hasDetail && onOpenDetail && (
        <button type="button" className={s.detailBtn} data-v4-open-detail="" onClick={onOpenDetail}>자세히</button>
      )}
      <button type="button" className={s.fold} data-v4-side-fold="" aria-label="그날 시간 접기 (T)" onClick={toggleFold}>
        ⟩ 접기<kbd>T</kbd>
      </button>
    </div>}

    {view === 'month' ? (
      <div className={s.monthHost} data-v4-month-view="">{monthCalendar}</div>
    ) : (
      <>
        <div className={s.nav}>
          <button type="button" aria-label="앞으로" data-v4-grid-flip="-1" onClick={() => setAnchor(a => shiftGridAnchor(gridView!, a, -1))}>‹</button>
          <b data-v4-grid-range="">{gridRangeLabel(gridView!, anchor, today)}</b>
          {!daySet.has(today) && (
            <button type="button" className={s.todayBtn} onClick={() => setAnchor(today)}>오늘</button>
          )}
          <button type="button" aria-label="뒤로" data-v4-grid-flip="1" onClick={() => setAnchor(a => shiftGridAnchor(gridView!, a, 1))}>›</button>
        </div>

        {pickingExtra && (
          <div className={s.pickbar} role="status" data-v4-pc-pickbar="">
            <span>‘{pickingExtra.title.trim() || '제목 없음'}’을 놓을 빈칸을 누르세요</span>
            <button type="button" data-v4-pc-pickbar-cancel="" onClick={() => setPickingExtra(null)}>취소</button>
          </div>
        )}

        <div className={s.headGrid} style={{ '--cols': colsCount } as CSSProperties}>
          <span />
          {days.map(d => (
            range && onShowDay ? (
              <button type="button" key={d} className={s.wh + ' ' + s.whPick + (d === today ? ' ' + s.whToday : '')} data-v4-col-head={d}
                aria-label={Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8)) + '일 보기'} onClick={() => onShowDay(d)}>
                {WEEKDAY_KO[weekday(d) - 1]}<b>{Number(d.slice(8))}</b>
              </button>
            ) : (
              <div key={d} className={s.wh + (d === today ? ' ' + s.whToday : '')} data-v4-col-head={d}>
                {WEEKDAY_KO[weekday(d) - 1]}<b>{Number(d.slice(8))}</b>
              </div>
            )
          ))}
          <span className={s.adLabel}>종일
            {/* v5: 2 rows a day, then '+N'; opened, 접기 here folds every day back. */}
            {adOpen && days.some(d => (allDayByDay.get(d)?.length ?? 0) > 2) && (
              <button type="button" className={s.adFold} data-v4-allday-fold="" onClick={() => setAdOpen(false)}>접기</button>
            )}
          </span>
          {days.map(d => {
            const over = drag?.hover?.kind === 'allday' && drag.hover.day === d && !(drag.dayLocked && drag.originDay !== d);
            const { shown: adShown, more: adMore } = allDayShown(allDayByDay.get(d) ?? [], adOpen);
            return (
              <div key={'ad-' + d} data-v4-allday={d} className={s.adCell + (adOpen ? ' ' + s.adCellOpen : '') + (over ? ' ' + s.adCellOver : '')}>
                {adShown.map(entry => entry.kind === 'repeat' ? (
                  <button key={entry.id} type="button"
                    className={s.adChip + (drag?.taskId === entry.id ? ' ' + s.adChipDragging : '')}
                    style={{ '--fc': folderTintOf(entry.repeat.folder_id) } as CSSProperties}
                    data-v4-allday-chip={entry.id}
                    data-v4-allday-repeat=""
                    aria-label={`${entry.title} 반복 할 일 · 끌어서 이번 회차 시간 정하기`}
                    onKeyDown={e => {
                      if (e.key !== 'Enter' || isImeComposing(e)) return;
                      e.preventDefault();
                      if (repeatLineShown(entry.day)) goToLine({ kind: 'repeat', repeatId: entry.repeat.id, day: entry.day });
                      else openRepeatOccurrence(entry.repeat.id, entry.day);
                    }}
                    onPointerDown={e => {
                      if (e.button !== 0 || store.readOnly) return;
                      startPointerDrag({
                        subject: { kind: 'repeat', repeat: entry.repeat, day: entry.day, occurrence: entry.occurrence, title: entry.title },
                        origin: 'allday',
                        startX: e.clientX,
                        startY: e.clientY,
                        grabOffsetY: 14,
                      });
                    }}>
                    {entry.title} ↻
                  </button>
                ) : (
                  <button key={entry.id} type="button"
                    className={s.adChip + (entry.task.status === 'done' ? ' ' + s.adChipDone : '')}
                    style={{ '--fc': folderTintOf(entry.task.folder_id) } as CSSProperties}
                    data-v4-allday-chip={entry.id}
                    onKeyDown={e => {
                      if (e.key !== 'Enter' || isImeComposing(e) || !entry.task.do_date) return;
                      e.preventDefault();
                      goToLine({ kind: 'task', id: entry.task.id, day: entry.task.do_date });
                    }}
                    onPointerDown={e => {
                      if (e.button !== 0 || store.readOnly || isImportedFlowTask(entry.task)) return;
                      startPointerDrag({
                        subject: { kind: 'task', task: entry.task },
                        origin: 'allday',
                        startX: e.clientX,
                        startY: e.clientY,
                        grabOffsetY: 14,
                      });
                    }}>
                    {entry.task.title.trim() || '제목 없음'}
                    {entry.ongoing && <span className={s.adSub}> · 하는 중</span>}
                  </button>
                ))}
                {adMore > 0 && (
                  <button type="button" className={s.adMore} data-v4-allday-more={d} aria-label={`종일 할 일 ${adMore}개 더 보기`}
                    onClick={() => setAdOpen(true)}>+{adMore}</button>
                )}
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
                    <span data-v4-hour-label={h}>{String(h).padStart(2, '0')}:00</span>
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
                  && !(drag.dayLocked && drag.originDay !== d)
                  ? drag.hover : null;
                return (
                  <div key={d} className={s.dayCol} data-v4-grid-day={d}
                    // v5: a click on the column itself (not a block) opens the one-line write in that half hour. A press while
                    // a menu, a drag or another write was open only closes that.
                    onPointerDown={e => {
                      slotDown.current = e.button === 0 && e.target === e.currentTarget && !store.readOnly
                        && !popover && !donePopover && !repeatTip && !dropChoice && !inline && !drag && !resize;
                    }}
                    onClick={e => {
                      if (!slotDown.current || e.target !== e.currentTarget) return;
                      slotDown.current = false;
                      const at = slotAt(e.clientY - e.currentTarget.getBoundingClientRect().top, DEFAULT_HOUR_PX);
                      if (pickingExtra) {
                        const targetTask = pickingExtra;
                        setPickingExtra(null);
                        void commitPlaceSlot(targetTask.id, d, at, true);
                        return;
                      }
                      openInline(d, at);
                    }}>
                    {items.map(item => {
                      const widthPct = 100 / item.lanes;
                      const leftPct = item.lane * widthPct;
                      const style: CSSProperties = {
                        top: item.top,
                        height: item.height,
                        left: `calc(${leftPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                        '--fc': folderTintOf(item.kind === 'task' ? entryFolderId(item) : item.repeat.folder_id),
                        ...(item.kind === 'task' && item.band ? { '--band': bandColor(item.band) } : {}),
                      } as CSSProperties;
                      // v5 r2: no folder name on the block (its bar is the folder colour); title, then the time on a second
                      // line when there is room (38px), else on the title's line.
                      const blockHeight = resize?.taskId === item.id
                        ? Math.max(14, Math.round((resize.durationMin / 60) * DEFAULT_HOUR_PX) - 2)
                        : item.height;
                      const tall = blockHeight >= 38;
                      const twoLines = blockHeight >= 38;
                      const doneMark = item.done ? <span className={s.doneMark} data-v4-block-done="" aria-hidden="true">✓</span> : null;
                      // v5 r2: a circle at the block's right end appears on mouse hover (or keyboard focus) and finishes it in one
                      // click, where the block is wide enough; a done block (✓) and a 하는 중 one (기록하기) have none.
                      const showCheck = !item.done && !(item.kind === 'task' && (isOpenOngoing(item.task) || checkless(item.task)))
                        && (gridView === 'day' ? item.lanes <= 2 : gridView === '3day' && item.lanes === 1);
                      const checkButton = showCheck ? (
                        <button type="button"
                          className={s.blockCheck}
                          data-v4-block-check={item.id}
                          aria-label={`${item.title} 끝냄`}
                          title="끝내기"
                          disabled={store.readOnly}
                          style={{ top: item.top, left: `calc(${leftPct + widthPct}% - 32px)`, height: Math.min(30, Math.max(20, blockHeight)) }}
                          onClick={() => {
                            if (item.kind === 'task') void finishTaskBlock(item.task.id);
                            else void finishRepeatBlock(item.repeat.id, item.day);
                          }}>
                          <i aria-hidden="true" />
                        </button>
                      ) : null;

                      if (item.kind === 'repeat') {
                        const repEndMin = Math.min(DAY_MINUTES, item.startMin + blockDurationMinutes(item.durationInfo));
                        const repFolder = folderLabelsOf(item.repeat.folder_id);
                        const repDur = resize?.taskId === item.id ? resize.durationMin : blockDurationMinutes(item.durationInfo);
                        const repDisplay = blockDisplayParts({ minutes: repDur, hasFolder: Boolean(repFolder), lanes: item.lanes });
                        const repPriority = blockPriorityParts({ minutes: repDur, lanes: item.lanes, device: 'pc', hasPart: false, hasTail: false, largeText });
                        const repShowTime = repPriority.showTime && (item.partial || item.durationInfo.kind === 'goal');
                        const repTwoLines = twoLines && !repPriority.inlineTime;
                        const openRepDone = () => {
                          setPopover(null);
                          setRepeatTip(null);
                          setDonePopover(old => (old?.key === item.id ? null : {
                            kind: 'repeat',
                            key: item.id,
                            repeatId: item.repeat.id,
                            day: item.day,
                            startMin: item.startMin,
                            endMin: repEndMin,
                            title: item.title,
                            baseSeq: seenSeq(item.occurrence),
                            partial: item.partial,
                            top: item.top,
                            colIndex,
                          }));
                        };
                        const openRepMenu = () => {
                          setPopover(null);
                          setDonePopover(null);
                          setRepeatTip(old => (old?.key === item.id ? null : { key: item.id, top: Math.max(4, item.top), colIndex }));
                        };
                        const repSelected = donePopover?.key === item.id;
                        const repCanResize = isBlockResizable(item, store.readOnly);
                        const repResizing = resize?.taskId === item.id;
                        const repStyle: CSSProperties = repResizing
                          ? { ...style, height: Math.max(14, Math.round((resize.durationMin / 60) * DEFAULT_HOUR_PX) - 2) }
                          : style;
                        return (
                          <Fragment key={item.id}>
                          <button type="button"
                            className={[
                              s.block,
                              s.blockRepeat,
                              repPriority.expandHit ? s.blockShortHit : '',
                              checkButton ? s.blockWithCheck : '',
                              repResizing ? s.blockResizing : '',
                              item.done ? s.blockDone : '',
                              item.done && item.partial ? s.blockPart : '',
                              repSelected ? s.blockSelected : '',
                              drag?.taskId === item.id ? s.blockDragging : '',
                            ].filter(Boolean).join(' ')}
                            style={repStyle}
                            data-v4-repeat-block={item.id}
                            data-v4-block-lanes={item.lanes}
                            data-v4-large-text={largeText ? 'true' : undefined}
                            data-v4-short-hit={repPriority.expandHit ? 'true' : undefined}
                            data-v4-done-block={item.done ? 'true' : undefined}
                            data-v4-done-part={item.done && item.partial ? 'true' : undefined}
                            aria-label={`${item.title} 반복 할 일${repFolder ? ' · ' + repFolder.path : ''}${item.done ? ' (끝냄)' : ''}`}
                            aria-describedby={activeHoverKey === item.id ? hoverTipId : undefined}
                            onMouseEnter={() => setHoveredKey(item.id)}
                            onMouseLeave={() => setHoveredKey(k => (k === item.id ? null : k))}
                            onFocus={() => setHoveredKey(item.id)}
                            onBlur={() => setHoveredKey(k => (k === item.id ? null : k))}
                            onKeyDown={e => {
                              if (isImeComposing(e)) return;
                              if (e.key === 'Enter' || e.key === ' ') keyOpenRef.current = true;
                              else blockArrow(e);
                            }}
                            onPointerDown={e => {
                              if (e.button !== 0 || item.done || store.readOnly) return;
                              const rect = e.currentTarget.getBoundingClientRect();
                              startPointerDrag({
                                subject: { kind: 'repeat', repeat: item.repeat, day: item.day, occurrence: item.occurrence, title: item.title },
                                origin: 'block',
                                startX: e.clientX,
                                startY: e.clientY,
                                grabOffsetY: e.clientY - rect.top,
                              });
                            }}
                            onClick={item.done ? openRepDone : openRepMenu}>
                            {doneMark}
                            {(() => {
                              const title = item.done ? <><span className={s.blockTitleText}>{item.title}</span> ↻</> : <>{item.title} ↻</>;
                              const meta = item.done && item.partial ? (item.doneLabel ?? '여기까지')
                                : item.durationInfo.kind === 'goal' ? item.durationInfo.label : null;
                              return repTwoLines
                                ? <>
                                    <span className={s.blockTitle + (tall ? ' ' + s.blockTitleTall : '')}>{title}</span>
                                    {(repDisplay.showFolder || repShowTime) && (
                                      <span className={s.blockSubRow} data-v4-fit="">
                                        {repDisplay.showFolder && repFolder && <span className={s.blockFolderLine} data-v4-block-folder="">{repFolder.leaf}</span>}
                                        {repShowTime && <span className={s.blockSub} data-v4-keep-time={item.lanes >= 2 ? 'true' : undefined}>{meta}</span>}
                                      </span>
                                    )}
                                  </>
                                : <span className={s.blockRow} data-v4-fit=""><span className={s.blockTitle}>{title}</span>{repShowTime && <span className={s.blockMeta} data-v4-keep-time={item.lanes >= 2 ? 'true' : undefined} data-v4-time-first={item.lanes === 1 ? '' : undefined}>{meta}</span>}</span>;
                            })()}
                            {repCanResize && (
                              <span
                                className={s.resizeHandle}
                                data-v4-resize-handle={item.id}
                                aria-hidden="true"
                                onClick={e => e.stopPropagation()}
                                onPointerDown={e => {
                                  if (e.button !== 0) return;
                                  e.stopPropagation();
                                  e.preventDefault();
                                  startPointerResize({
                                    rep: { repeat: item.repeat, day: item.day, occurrence: item.occurrence, title: item.title },
                                    onTap: repeatTip?.key !== item.id ? openRepMenu : undefined,
                                    pointerId: e.pointerId,
                                    day: item.day,
                                    startMin: item.startMin,
                                    startY: e.clientY,
                                  });
                                }}
                              />
                            )}
                          </button>
                          {checkButton}
                          </Fragment>
                        );
                      }

                      const isFlow = isImportedFlowTask(item.task);
                      const canResize = item.slotKind === 'block'
                        ? !store.readOnly && !item.done
                        : isBlockResizable(item, store.readOnly);
                      const isResizing = resize?.taskId === item.id;
                      const activeHeight = isResizing
                        ? Math.max(14, Math.round((resize.durationMin / 60) * DEFAULT_HOUR_PX) - 2)
                        : item.height;
                      const blockStyle: CSSProperties = isResizing ? { ...style, height: activeHeight } : style;
                      const isSelected = popover?.blockKey === item.id || donePopover?.key === item.id;
                      const isDragging = drag?.taskId === item.id;
                      const activeDurMin = isResizing ? resize.durationMin : blockDurationMinutes(item.durationInfo);
                      const endMin = item.startMin + activeDurMin;
                      const rangeText = (isResizing || item.durationInfo.kind === 'duration') && endMin <= DAY_MINUTES
                        ? `${formatTimeMinutes(item.startMin)}\u2013${formatTimeMinutes(endMin)}`
                        : null;
                      const taskFolder = folderLabelsOf(entryFolderId(item));
                      const taskDisplay = blockDisplayParts({ minutes: activeDurMin, hasFolder: Boolean(taskFolder), lanes: item.lanes });
                      const frac = slotFractionLabel(item.slotIndex, item.slotTotal);
                      const taskPriority = blockPriorityParts({
                        minutes: activeDurMin, lanes: item.lanes, device: 'pc', hasPart: Boolean(frac), hasTail: true, largeText,
                      });
                      const taskShowPart = taskPriority.showPart && Boolean(frac);
                      const taskTwoLines = twoLines && !taskPriority.inlineTime;
                      const cls = [
                        s.block,
                        taskPriority.expandHit ? s.blockShortHit : '',
                        item.durationInfo.kind === 'unknown' ? s.blockUnknown : '',
                        item.durationInfo.kind === 'goal' ? s.blockGoal : '',
                        isFlow ? s.blockFlow : '',
                        item.done ? s.blockDone : '',
                        item.done && item.partial ? s.blockPart : '',
                        item.faint ? s.blockFaint : '',
                        item.band ? s.blockBand : '',
                        isDragging ? s.blockDragging : '',
                        isResizing ? s.blockResizing : '',
                        isSelected ? s.blockSelected : '',
                      ].filter(Boolean).join(' ');

                      const openDonePopover = () => {
                        setPopover(null);
                        setRepeatTip(null);
                        setDropChoice(null);
                        setDonePopover(old => (old?.key === item.id ? null : {
                          kind: 'task',
                          key: item.id,
                          taskId: item.task.id,
                          day: d,
                          startMin: item.startMin,
                          endMin: Math.min(DAY_MINUTES, endMin),
                          title: item.title,
                          baseSeq: item.task.seq,
                          partial: item.partial,
                          top: item.top,
                          colIndex,
                        }));
                      };

                      const openOnTap = () => {
                        setDonePopover(null);
                        setRepeatTip(null);
                        setDropChoice(null);
                        setPopover(old => {
                          if (old?.blockKey === item.id) return null;
                          const stepperMin = item.block ? item.block.minutes : initialCustomMinutes(item.durationInfo, item.startMin);
                          return {
                            blockKey: item.id,
                            taskId: item.task.id,
                            day: d,
                            startMin: item.startMin,
                            baseSeq: item.task.seq,
                            baseDuration: item.block ? null : (readExtra(item.task.own_values).duration ?? null),
                            block: item.block,
                            slotIndex: item.slotIndex,
                            slotTotal: item.slotTotal,
                            faint: item.faint,
                            top: item.top,
                            colIndex,
                            customOpen: false,
                            stepperMin,
                            inputText: formatDurationMinutes(stepperMin),
                            error: null,
                          };
                        });
                      };

                      // The time axis and accessible name already supply the start.
                      const lengthNote = item.done && item.partial ? (item.doneLabel ?? '여기까지')
                        : isResizing ? formatDurationMinutes(resize.durationMin) : rangeText ? null
                        : item.durationInfo.kind === 'goal' ? item.durationInfo.label : '길이 미정';
                      const notes = [
                        lengthNote, !item.done ? item.progressLabel : null, item.periodLabel, item.subLabel,
                      ].filter(Boolean);
                      const taskShowTime = taskPriority.showTime && notes.length > 0;
                      const taskMeta = notes.map((x, i) =>
                        <span key={i} data-v4-fit-drop={x === '길이 미정' ? '3' : ''}>{(i ? ' · ' : '') + x}</span>);
                      const tailInRow = taskPriority.showTail && activeDurMin < 60;
                      return (
                        <Fragment key={item.id}>
                        <button type="button"
                          className={cls + (checkButton ? ' ' + s.blockWithCheck : '')}
                          style={blockStyle}
                          data-v4-time-block={item.id}
                          data-v4-block-kind={item.durationInfo.kind}
                          data-v4-flow-block={isFlow ? 'true' : undefined}
                          data-v4-done-block={item.done ? 'true' : undefined}
                          data-v4-done-part={item.done && item.partial ? 'true' : undefined}
                          data-v4-slot-kind={item.slotKind}
                          data-v4-block-faint={item.faint ? 'true' : undefined}
                          data-v4-block-band={item.band}
                          data-v4-block-task={item.task.id}
                          data-v4-block-lanes={item.lanes}
                          data-v4-large-text={largeText ? 'true' : undefined}
                          data-v4-short-hit={taskPriority.expandHit ? 'true' : undefined}
                          aria-label={`${item.title}${frac ? ' ' + frac : ''}${item.subLabel ? ' · ' + item.subLabel : ''} ${formatTimeMinutes(item.startMin)}\u2013${formatTimeMinutes(Math.min(DAY_MINUTES, endMin))}${taskFolder ? ' · ' + taskFolder.path : ''}${item.done ? ' 끝냄' : ''}`}
                          aria-describedby={activeHoverKey === item.id ? hoverTipId : undefined}
                          onMouseEnter={() => setHoveredKey(item.id)}
                          onMouseLeave={() => setHoveredKey(k => (k === item.id ? null : k))}
                          onFocus={() => setHoveredKey(item.id)}
                          onBlur={() => setHoveredKey(k => (k === item.id ? null : k))}
                          onKeyDown={e => {
                            if (isImeComposing(e)) return;
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              keyOpenRef.current = true;
                              if (item.done) openDonePopover(); else openOnTap();
                            } else blockArrow(e);
                          }}
                          onPointerDown={e => {
                            if (e.button !== 0) return;
                            if (item.done) { openDonePopover(); return; }
                            if (classifyBlockPointerTarget(e.target) === 'resize') return;
                            if (store.readOnly || isFlow) { openOnTap(); return; }
                            const rect = e.currentTarget.getBoundingClientRect();
                            startPointerDrag({
                              subject: { kind: 'task', task: item.task, block: item.block },
                              origin: 'block',
                              startX: e.clientX,
                              startY: e.clientY,
                              grabOffsetY: e.clientY - rect.top,
                              onTap: openOnTap,
                            });
                          }}>
                          {doneMark}
                          {taskTwoLines ? (
                            <>
                              {taskShowPart ? (
                                <span className={s.blockRow}>
                                  <span className={s.blockTitle + (activeHeight >= 38 ? ' ' + s.blockTitleTall : '')}>
                                    <span className={s.blockTitleText}>
                                      {taskPriority.showTail && <AfterGridTail store={store} task={item.task} minutes={activeDurMin} place="mark" />}{item.title}</span>
                                  </span>
                                  <span className={s.blockPart} data-v4-block-part="">{frac}</span>
                                </span>
                              ) : (
                                <span className={s.blockTitle + (activeHeight >= 38 ? ' ' + s.blockTitleTall : '')}>
                                  <span className={s.blockTitleText}>
                                    {taskPriority.showTail && <AfterGridTail store={store} task={item.task} minutes={activeDurMin} place="mark" />}{item.title}</span>
                                </span>
                              )}
                              {/* 다음 할 일 v1 (mockup ⑥): '→ 12:00 데리고 오기' under the title (gated by B priority). */}
                              {taskPriority.showTail && !tailInRow && <AfterGridTail store={store} task={item.task} minutes={activeDurMin} place="line" />}
                              {(taskDisplay.showFolder || taskShowTime || tailInRow) && (
                                <span className={s.blockSubRow} data-v4-fit="" data-v4-tail-row={tailInRow ? '' : undefined}>
                                  {taskDisplay.showFolder && taskFolder && <span className={s.blockFolderLine} data-v4-block-folder="">{taskFolder.leaf}</span>}
                                  {taskShowTime && <span className={s.blockSub} data-v4-keep-time={item.lanes >= 2 ? 'true' : undefined}>{taskMeta}</span>}
                                  {tailInRow && <AfterGridTail store={store} task={item.task} minutes={activeDurMin} place="line" />}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className={s.blockRow} data-v4-fit="">
                              <span className={s.blockTitle}>
                                <span className={s.blockTitleText}>
                                  {taskPriority.showTail && <AfterGridTail store={store} task={item.task} minutes={activeDurMin} roomy={false} place="mark" />}{item.title}</span>
                              </span>
                              {taskShowPart && <span className={s.blockPart} data-v4-block-part="">{frac}</span>}
                              {taskShowTime && <span className={s.blockMeta} data-v4-keep-time={item.lanes >= 2 ? 'true' : undefined} data-v4-time-first={item.lanes === 1 ? '' : undefined}>{taskMeta}</span>}
                            </span>
                          )}
                          {canResize && (
                            <span
                              className={s.resizeHandle}
                              data-v4-resize-handle={item.id}
                              aria-hidden="true"
                              onClick={e => e.stopPropagation()}
                              onPointerDown={e => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                e.preventDefault();
                                startPointerResize({
                                  task: item.task,
                                  block: item.block,
                                  onTap: popover?.blockKey !== item.id ? openOnTap : undefined,
                                  pointerId: e.pointerId,
                                  day: d,
                                  startMin: item.startMin,
                                  startY: e.clientY,
                                });
                              }}
                            />
                          )}
                        </button>
                        {checkButton}
                        </Fragment>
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

                    {inline && inline.day === d && (
                      <div className={s.inl} data-v4-inline-write={formatTimeMinutes(inline.startMin)}
                        style={{ top: Math.round(timeToPx(inline.startMin, DEFAULT_HOUR_PX)) }}>
                        <input type="text" className={s.inlIn} data-v4-inline-input="" autoFocus autoComplete="off" enterKeyHint="done"
                          aria-label={`${formatTimeMinutes(inline.startMin)} 새 할 일`} placeholder="할 일 쓰기" defaultValue={inline.text ?? ''}
                          onChange={e => { if (inlineDraft.current) inlineDraft.current.text = e.currentTarget.value; }}
                          onCompositionStart={() => { inlineComposing.current = true; }}
                          onCompositionEnd={() => { inlineComposing.current = false; }}
                          onKeyDown={e => {
                            // Enter while a Korean syllable is composed only finishes the syllable (no save, no cancel).
                            const k = inlineKey({ key: e.key, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }, inlineComposing.current);
                            if (!k) return;
                            e.preventDefault();
                            e.stopPropagation();
                            void endInline(k, e.currentTarget.value);
                          }}
                          onBlur={e => { void endInline('save', e.currentTarget.value); }} />
                        <small>{formatTimeMinutes(inline.startMin)} · Enter 저장 · Esc 취소</small>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {activeHoverKey && hoverTipId && (() => {
              let found: { entry: ReturnType<typeof layoutDayBlocks<GridEntry>>[number]; colIndex: number } | null = null;
              for (let ci = 0; ci < days.length; ci++) {
                const hit = (placedByDay.get(days[ci]) ?? []).find(p => p.id === activeHoverKey);
                if (hit) { found = { entry: hit, colIndex: ci }; break; }
              }
              if (!found) return null;
              const { entry, colIndex } = found;
              const folderId = entry.kind === 'task' ? entry.task.folder_id : entry.repeat.folder_id;
              const folder = folderLabelsOf(folderId);
              const durMin = blockDurationMinutes(entry.durationInfo);
              const endM = Math.min(DAY_MINUTES, entry.startMin + durMin);
              const frac = entry.kind === 'task' ? slotFractionLabel(entry.slotIndex, entry.slotTotal) : null;
              const tipTitle = entry.kind === 'repeat' ? `${entry.title} ↻` : `${entry.title}${frac ? ` (${frac})` : ''}`;
              const tipMeta = [
                `${formatTimeMinutes(entry.startMin)}\u2013${formatTimeMinutes(endM)}`,
                entry.kind === 'task' && !entry.done ? entry.progressLabel : null,
                // today2 r1 P2: a short sub-task cell has no room for its '하위 · 이사 준비' tail; the tooltip carries it.
                entry.kind === 'task' ? entry.subLabel : null,
                entry.done ? (entry.partial ? (entry.doneLabel ?? '여기까지') : '끝냄') : null,
              ].filter(Boolean).join(' · ');
              const above = entry.top >= 64;
              const posStyle: CSSProperties = {
                top: above ? Math.max(4, entry.top - 6) : entry.top + entry.height + 6,
                ...(colsCount === 1
                  ? { left: 48 }
                  : colIndex >= colsCount - 1
                    ? { right: 8 }
                    : { left: `calc(44px + ${colIndex} * (100% - 44px) / ${colsCount} + 4px)` }),
              };
              return (
                <div id={hoverTipId} role="tooltip" data-v4-block-tooltip={entry.id}
                  className={s.blockTip + (above ? ' ' + s.blockTipAbove : '')} style={posStyle}>
                  <span className={s.blockTipTitle}>{tipTitle}</span>
                  {folder && (
                    <span className={s.blockTipFolder} data-v4-tooltip-folder="" style={{ '--fc': folderTintOf(folderId) } as CSSProperties}>
                      <i aria-hidden="true" /><span>{folder.path}</span>
                    </span>
                  )}
                  <span className={s.blockTipMeta}>{tipMeta}</span>
                </div>
              );
            })()}

            {popover && popTask && popInfo && (() => {
              const popFolder = folderLabelsOf(popTask.folder_id);
              const isMulti = popover.slotTotal > 1 || !!popover.faint;
              const popMinutes = popBlock ? popBlock.minutes : popInfo.kind === 'duration' ? popInfo.minutes : null;
              const target = { key: popover.blockKey, day: popover.day };
              const canRecord = recordsInOngoing(popTask, id => store.getTask(id));
              const canFinish = !isOpenOngoing(popTask);
              const linkTitle = canRecord && canFinish && !!onOpenTaskDetail && !!onBlockWhen;
              const showLine = () => goToLine({ kind: 'task', id: popTask.id, day: popTask.do_date ?? popover.day });
              const title = popTask.title.trim() || '제목 없음';
              return (
              <div className={s.pop} role="dialog" aria-label="블록 메뉴" data-v4-duration-pop={popover.blockKey}
                style={{
                  top: Math.max(8, Math.min(totalHeight - (popover.moreOpen ? 420 : popover.customOpen ? 300 : 210), popover.top + 28)),
                  left: popover.colIndex >= colsCount - 1 ? undefined : 48,
                  right: popover.colIndex >= colsCount - 1 ? 8 : undefined,
                }}>
                {/* r2: folder navigation at the top of the popover — full path + '폴더 열기 ›' (separate from editing). */}
                {popFolder && popTask.folder_id && (
                  <button type="button" className={s.popFolder} data-v4-pop-folder={popTask.folder_id}
                    style={{ '--fc': folderTintOf(popTask.folder_id) } as CSSProperties}
                    onClick={() => { closeMenus(); onOpenFolder?.(popTask.folder_id!); }}>
                    <i aria-hidden="true" /><span>{folderOpenLabel(popFolder.path)}</span><span aria-hidden="true">›</span>
                  </button>
                )}
                {linkTitle && (
                  <button type="button" className={s.popFolder} data-v4-pop-line={popTask.id} onClick={showLine}>
                    <span>{title}</span><span>원래 줄로 가기 <span aria-hidden="true">›</span></span>
                  </button>
                )}
                {/* 블록 동작 (11/30 + T3): 끝냄(기록하기) · 시간 해제(이 칸 시간 빼기) · 원래 줄로 가기 (+ 한 칸 더 놓기). */}
                <div className={s.blockActs} role="group" aria-label="블록 동작" data-v4-block-acts="">
                  {/* v5 r2: a 하는 중 task does not end from the grid; its first action records today. fix1 P1-5: a 하위 할 일 of a
                      하는 중 records too (the window above, with it chosen) and still ends here. */}
                  {canRecord && (
                    <button type="button" data-v4-block-act="record" disabled={store.readOnly}
                      onClick={() => { closeMenus(); setRecordId(popTask.id); }}>기록하기</button>
                  )}
                  {canFinish && (
                    <button type="button" data-v4-block-act="done" disabled={store.readOnly || checkless(popTask)}
                      title={popover.slotTotal > 1 ? '할 일 하나라서 다른 칸도 함께 끝나요' : undefined}
                      onClick={() => void finishTaskBlock(popTask.id)}>끝냄</button>
                  )}
                  <button type="button" data-v4-block-act="unplace" disabled={store.readOnly}
                    title={isMulti ? '이 칸만 빼요. 다른 칸과 목록에는 남아요' : '오늘 목록에는 남아요'}
                    onClick={() => {
                      const target = popover;
                      closeMenus();
                      void commitRemoveSlot(
                        popTask.id,
                        target.block ? { kind: 'block', block: target.block } : { kind: 'main', day: target.day, baseSeq: target.baseSeq },
                      );
                    }}>{isMulti ? '이 칸 시간 해제' : '시간 해제'}</button>
                  {!linkTitle && <button type="button" data-v4-block-act="line" onClick={showLine}>원래 줄로 가기</button>}
                  {/* 12/4 피드백: 시간표에서 제목·메모·장소를 바로 고치는 길. 끝낸 블록의 자세히와 같은 창을 연다. */}
                  {onOpenTaskDetail && (
                    <button type="button" data-v4-block-act="detail"
                      onClick={() => { closeMenus(); onOpenTaskDetail(popTask.id, target); }}>자세히</button>
                  )}
                </div>
                {onBlockWhen && !popover.moreOpen && <button type="button" className={s.retime} data-v4-block-act="retime"
                  disabled={store.readOnly} onClick={() => { closeMenus(); onBlockWhen(target); }}>다른 시간으로 바꾸기</button>}
                {/* B 1단계 '＋ 시간 더 잡기' (mockup B ⑥): a subtask too; the form opens in the popover (day · start · length). */}
                {!popover.faint && !popover.moreOpen && (
                  <button type="button" className={s.extraBtn} data-v4-block-extra="" disabled={store.readOnly}
                    title="다른 날이나 같은 날에 한 칸 더 놓아요"
                    onClick={() => setPopover(old => old ? { ...old, moreOpen: true, customOpen: false } : null)}>
                    ＋ 시간 더 잡기
                  </button>
                )}
                {popover.faint && (
                  <p className={s.popNote} data-v4-faint-note="">다른 날에 남아 있는 시간 조각이에요. 위에서 뺄 수 있어요.</p>
                )}
                {popover.moreOpen ? (
                  <MoreTimeForm store={store} task={popTask} today={today}
                    slot={{ day: popover.day, startMin: popover.startMin, minutes: popMinutes }}
                    commit={(ops, text) => {
                      closeMenus();
                      if (store.readOnly) return;
                      void store.commitOps(ops).then(
                        () => snack({ text, undo: { firstOpId: ops[0].opId } }),
                        () => snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' }),
                      );
                    }} />
                ) : popInfo.kind === 'goal' ? (
                  <>
                    <p>{!linkTitle && <><b>{title}</b> · </>}시간 목표</p>
                    <div className={s.popGoal} data-v4-duration-goal="">{popInfo.label}</div>
                  </>
                ) : (
                  <>
                    <p>
                      {!linkTitle && <b>{title}</b>}
                      {popover.slotTotal > 1 ? ` (${popover.slotIndex}/${popover.slotTotal})` : ''}
                      {(!linkTitle || popover.slotTotal > 1) && ' · '}{popBlock ? '이 칸 길이' : '걸리는 시간'} · 지금: {popInfo.kind === 'duration' ? popInfo.raw : (popInfo.raw ?? '없음')}
                    </p>
                    <details className={s.length} open={popover.customOpen || !onBlockWhen}>
                    <summary>{popBlock ? '이 칸 길이 조절' : '걸리는 시간 바꾸기'}</summary>
                    <div className={s.chips} role="group" aria-label="걸리는 시간 고르기">
                      {durationChips.map(chip => {
                        const pastMidnight = isDurationChipExceedingMidnight(popover.startMin, chip);
                        return (
                          <button key={chip} type="button"
                            data-v4-duration-chip={chip}
                            aria-pressed={popInfo.kind === 'duration' && popInfo.raw === chip}
                            disabled={store.readOnly || pastMidnight}
                            title={pastMidnight ? '24:00을 넘을 수 없어요' : undefined}
                            onClick={() => {
                              if (popBlock) {
                                const mins = parseDurationMinutes(chip);
                                setPopover(null);
                                if (mins !== null) void commitResizeBlock(popBlock, mins);
                              } else {
                                void pickDurationChip(popTask.id, popover.baseSeq, chip, popover.baseDuration);
                              }
                            }}>
                            {chip}
                          </button>
                        );
                      })}
                      <button type="button"
                        className={s.chipCustom}
                        data-v4-duration-custom-toggle=""
                        aria-expanded={popover.customOpen}
                        disabled={store.readOnly}
                        onClick={() => setPopover(old => old ? { ...old, customOpen: !old.customOpen, error: null } : null)}>
                        직접…
                      </button>
                    </div>
                    {popover.customOpen && (
                      <div className={s.customBox} data-v4-duration-custom="">
                        <div className={s.stepper} role="group" aria-label={popBlock ? '5분 단위 조절' : '15분 단위 조절'}>
                          <button type="button" data-v4-duration-step="-1" aria-label={popBlock ? '5분 줄이기' : '15분 줄이기'}
                            disabled={store.readOnly || popover.stepperMin <= (popBlock ? TIME_BLOCK_LIMITS.minMinutes : MIN_DURATION_MINUTES)}
                            onClick={() => stepCustomDuration(-1)}>−</button>
                          <span className={s.stepperVal} data-v4-duration-stepper-value="">{formatDurationMinutes(popover.stepperMin)}</span>
                          <button type="button" data-v4-duration-step="1" aria-label={popBlock ? '5분 늘리기' : '15분 늘리기'}
                            disabled={store.readOnly || popover.startMin + popover.stepperMin + (popBlock ? BLOCK_SNAP_MINUTES : RESIZE_STEP_MINUTES) > DAY_MINUTES}
                            onClick={() => stepCustomDuration(1)}>+</button>
                        </div>
                        <form className={s.customForm} onSubmit={e => { e.preventDefault(); if (!customComposingRef.current) submitCustomDuration(); }}>
                          <input type="text" className={s.customInput} data-v4-duration-input=""
                            aria-label="걸리는 시간 직접 입력"
                            placeholder="45분, 1시간 30분"
                            value={popover.inputText}
                            disabled={store.readOnly}
                            onCompositionStart={() => { customComposingRef.current = true; }}
                            onCompositionEnd={e => {
                              customComposingRef.current = false;
                              const v = e.currentTarget.value;
                              const parsed = parseDurationMinutes(v);
                              const minM = popBlock ? TIME_BLOCK_LIMITS.minMinutes : MIN_DURATION_MINUTES;
                              setPopover(old => old ? {
                                ...old,
                                inputText: v,
                                stepperMin: parsed !== null && parsed >= minM ? parsed : old.stepperMin,
                                error: null,
                              } : null);
                            }}
                            onChange={e => {
                              const v = e.target.value;
                              const parsed = parseDurationMinutes(v);
                              const minM = popBlock ? TIME_BLOCK_LIMITS.minMinutes : MIN_DURATION_MINUTES;
                              setPopover(old => old ? {
                                ...old,
                                inputText: v,
                                stepperMin: parsed !== null && parsed >= minM ? parsed : old.stepperMin,
                                error: null,
                              } : null);
                            }}
                            onKeyDown={e => {
                              if (isImeComposing(e, customComposingRef.current)) {
                                if (e.key === 'Enter' || e.code === 'Enter') { e.preventDefault(); e.stopPropagation(); }
                                return;
                              }
                              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPopover(null); }
                            }} />
                          <button type="submit" className={s.customSave} data-v4-duration-apply="" disabled={store.readOnly}>적용</button>
                        </form>
                        {popover.error && <div className={s.customErr} role="alert" data-v4-duration-error="">{popover.error}</div>}
                      </div>
                    )}
                    </details>
                  </>
                )}
                {isImportedFlowTask(popTask) && (
                  <p className={s.popNote} data-v4-flow-note="">{FLOW_DRAG_TIP}</p>
                )}
              </div>
              );
            })()}

            {dropChoice && (
              <div className={s.pop} role="dialog" aria-label="시간 놓기 고르기" data-v4-drop-choice={dropChoice.taskId}
                style={{ top: dropChoice.top, left: dropChoice.left }}>
                <p><b>{dropChoice.title}</b> · {formatTimeMinutes(dropChoice.startMin)}</p>
                <div className={s.blockActs} role="group" aria-label="시간 놓기 방법">
                  <button type="button" data-v4-drop-opt="move" onClick={() => {
                    const dc = dropChoice;
                    setDropChoice(null);
                    const cur = store.getTask(dc.taskId);
                    const curBlocks = store.getTimeBlocks?.() ?? [];
                    const firstBlock = cur ? taskSlots(cur, curBlocks, dc.day).find(sl => sl.kind === 'block') : undefined;
                    if (cur && cur.do_unit === 'day' && cur.do_date === dc.day) {
                      void commitDrop(dc.taskId, dc.baseSeq, dc.originDay, { kind: 'set-time', day: dc.day, time: formatTimeMinutes(dc.startMin) });
                    } else if (firstBlock?.blockId) {
                      const blk = curBlocks.find(b => b.id === firstBlock.blockId && !b.deleted_at);
                      if (blk) void commitMoveBlock(blk, dc.day, dc.startMin);
                    } else {
                      void commitPlaceSlot(dc.taskId, dc.day, dc.startMin, false);
                    }
                  }}>여기로 옮기기</button>
                  <button type="button" data-v4-drop-opt="extra" onClick={() => {
                    const dc = dropChoice;
                    setDropChoice(null);
                    void commitPlaceSlot(dc.taskId, dc.day, dc.startMin, true);
                  }}>한 칸 더 놓기</button>
                </div>
              </div>
            )}

            {donePopover && (() => {
              const donePopDeletedRepeat = donePopover.kind === 'repeat' && Boolean(
                (repeats.find(r => r.id === donePopover.repeatId) ?? store.getRepeats().find(r => r.id === donePopover.repeatId))?.deleted_at,
              );
              const doneFolderId = donePopover.kind === 'task'
                ? (tasks.find(t => t.id === donePopover.taskId) ?? store.getTask(donePopover.taskId))?.folder_id
                : (repeats.find(r => r.id === donePopover.repeatId) ?? store.getRepeats().find(r => r.id === donePopover.repeatId))?.folder_id;
              const doneFolder = folderLabelsOf(doneFolderId);
              // B 1단계: a block left on a finished task (placed on another device) is faint; it can be taken off here.
              const doneTask = donePopover.kind === 'task' ? tasks.find(t => t.id === donePopover.taskId) ?? store.getTask(donePopover.taskId) : undefined;
              const leftBlock = doneTask && donePopover.key.startsWith('blk|')
                ? timeBlocks.find(b => b.id === donePopover.key.slice(4) && !b.deleted_at) : undefined;
              const faintLeft = doneTask && leftBlock && isOrphanBlock(doneTask, leftBlock) ? leftBlock : null;
              return (
              <div className={s.pop} role="dialog" aria-label="끝낸 블록 메뉴" data-v4-done-pop={donePopover.key}
                style={{
                  top: Math.max(8, Math.min(totalHeight - 170, donePopover.top + 28)),
                  left: donePopover.colIndex >= colsCount - 1 ? undefined : 48,
                  right: donePopover.colIndex >= colsCount - 1 ? 8 : undefined,
                }}>
                {doneFolder && doneFolderId && (
                  <button type="button" className={s.popFolder} data-v4-pop-folder={doneFolderId}
                    style={{ '--fc': folderTintOf(doneFolderId) } as CSSProperties}
                    onClick={() => { closeMenus(); onOpenFolder?.(doneFolderId); }}>
                    <i aria-hidden="true" /><span>{folderOpenLabel(doneFolder.path)}</span><span aria-hidden="true">›</span>
                  </button>
                )}
                <p className={s.donePopTitle}>
                  <span className={s.doneCheck} aria-hidden="true">✓</span>
                  {donePopover.kind === 'repeat' && <span className={s.doneRepeat} aria-hidden="true">↻</span>}
                  <b>{donePopover.title}</b>
                </p>
                <p>{formatTimeMinutes(donePopover.startMin)}{'\u2013'}{formatTimeMinutes(donePopover.endMin)} · {donePopover.partial ? '여기까지 끝낸 일' : '끝낸 일'}</p>
                <div className={s.donePopActs}>
                  <button type="button" className={s.donePopPrimary} data-v4-done-uncheck=""
                    data-v4-repeat-deleted={donePopDeletedRepeat ? 'true' : undefined}
                    title={donePopDeletedRepeat ? '반복이 지워져서 되돌릴 수 없어요' : undefined}
                    disabled={store.readOnly || donePopDeletedRepeat}
                    onClick={() => void uncheckDoneBlock(donePopover)}>
                    끝냄 취소
                  </button>
                  {faintLeft && doneTask && (
                    <button type="button" className={s.donePopSec} data-v4-done-unplace="" disabled={store.readOnly}
                      title="할 일과 목록은 그대로예요"
                      onClick={() => { setDonePopover(null); void commitRemoveSlot(doneTask.id, { kind: 'block', block: faintLeft }); }}>
                      이 칸 시간 해제
                    </button>
                  )}
                  {(donePopover.kind === 'task' || repeatLineShown(donePopover.day)) && (
                    // v5: back to the list; on today the '끝낸 일' fold opens on that row.
                    <button type="button" className={s.donePopSec} data-v4-done-line=""
                      onClick={() => showDoneInList(
                        donePopover.kind === 'task'
                          ? { kind: 'task', id: donePopover.taskId }
                          : { kind: 'repeat', id: donePopover.repeatId, day: donePopover.day },
                        donePopover.day,
                      )}>
                      목록에서 보기
                    </button>
                  )}
                  {(donePopover.kind === 'repeat' || onOpenTaskDetail) && (
                    <button type="button" className={s.donePopSec} data-v4-done-detail=""
                      onClick={() => {
                        const target = donePopover;
                        setDonePopover(null);
                        if (target.kind === 'task') {
                          onOpenTaskDetail?.(target.taskId);
                        } else {
                          const rep = store.getRepeats().find(r => r.id === target.repeatId);
                          const series = rep ? activeSeriesFor(rep, store.getRepeats(), store.getOccurrences(), target.day) : null;
                          openRepeatDetail({ repeatId: series?.id ?? target.repeatId, day: target.day });
                        }
                      }}>
                      자세히
                    </button>
                  )}
                </div>
                <p className={s.popNote} data-v4-done-note="">
                  {donePopDeletedRepeat ? '반복이 지워져서 되돌릴 수 없어요' : '끝낸 블록은 끌거나 길이를 바꿀 수 없어요'}
                </p>
              </div>
              );
            })()}

            {repeatTip && (() => {
              // 블록 동작 (11/30): an open repeat block's menu — 끝냄 · 시간 해제 · 원래 줄로 가기 for this occurrence only,
              // with the drag tip under them (it no longer fades on its own).
              const repItem = [...placedByDay.values()].flat().find(p => p.id === repeatTip.key);
              const rep = repItem?.kind === 'repeat' && !repItem.done ? repItem : null;
              // A block without a length handle (time goal) leaves out '아래 끝을 끌면 길이'.
              const tip = rep && !isBlockResizable(rep, store.readOnly) ? REPEAT_DRAG_TIP_NO_RESIZE : REPEAT_DRAG_TIP;
              if (!rep) {
                return (
                  <div className={s.tipb} role="status" data-v4-repeat-tip=""
                    style={{
                      top: Math.max(4, repeatTip.top - 28),
                      left: repeatTip.colIndex >= colsCount - 1 ? undefined : 48,
                      right: repeatTip.colIndex >= colsCount - 1 ? 8 : undefined,
                    }}>
                    {tip}
                  </div>
                );
              }
              const repEnd = Math.min(DAY_MINUTES, rep.startMin + blockDurationMinutes(rep.durationInfo));
              const repFolder = folderLabelsOf(rep.repeat.folder_id);
              return (
                <div className={s.pop} role="dialog" aria-label="반복 블록 메뉴" data-v4-repeat-pop={rep.id}
                  style={{
                    top: Math.max(8, Math.min(totalHeight - 190, repeatTip.top + 28)),
                    left: repeatTip.colIndex >= colsCount - 1 ? undefined : 48,
                    right: repeatTip.colIndex >= colsCount - 1 ? 8 : undefined,
                  }}>
                  {repFolder && rep.repeat.folder_id && (
                    <button type="button" className={s.popFolder} data-v4-pop-folder={rep.repeat.folder_id}
                      style={{ '--fc': folderTintOf(rep.repeat.folder_id) } as CSSProperties}
                      onClick={() => { closeMenus(); onOpenFolder?.(rep.repeat.folder_id!); }}>
                      <i aria-hidden="true" /><span>{folderOpenLabel(repFolder.path)}</span><span aria-hidden="true">›</span>
                    </button>
                  )}
                  <p><b>{rep.title}</b> ↻ · {formatTimeMinutes(rep.startMin)}{'–'}{formatTimeMinutes(repEnd)}{repFolder ? ' · ' + repFolder.path : ''}</p>
                  <div className={s.blockActs} role="group" aria-label="이번 회차 동작" data-v4-block-acts="">
                    <button type="button" data-v4-block-act="done" disabled={store.readOnly}
                      onClick={() => void finishRepeatBlock(rep.repeat.id, rep.day)}>끝냄</button>
                    <button type="button" data-v4-block-act="unplace" disabled={store.readOnly} title="오늘 목록에는 남아요"
                      onClick={() => {
                        closeMenus();
                        void commitRepeatDrop(rep.repeat.id, rep.day, seenSeq(rep.occurrence), { kind: 'clear-time', day: rep.day });
                      }}>시간 해제</button>
                    {repeatLineShown(rep.day) ? (
                      <button type="button" data-v4-block-act="line"
                        onClick={() => goToLine({ kind: 'repeat', repeatId: rep.repeat.id, day: rep.day })}>원래 줄로 가기</button>
                    ) : (
                      <button type="button" data-v4-block-act="detail"
                        onClick={() => openRepeatOccurrence(rep.repeat.id, rep.day)}>반복 자세히</button>
                    )}
                  </div>
                  {onBlockWhen && <button type="button" className={s.retime} data-v4-block-act="retime" disabled={store.readOnly}
                    onClick={() => { closeMenus(); onBlockWhen({ key: rep.id, day: rep.day }); }}>다른 시간으로 바꾸기</button>}
                  <p className={s.popNote} data-v4-repeat-tip="">{tip}</p>
                </div>
              );
            })()}
          </div>
        </div>
      </>
    )}

    {recordId && <RecordSheetFor store={store} id={recordId} close={() => setRecordId(null)} />}

    {drag && (() => {
      const refusal = dragRefusal(drag);
      return <div className={s.dragPill} style={{ left: drag.x, top: drag.y }} aria-hidden="true" data-v4-drag-refused={refusal ? '' : undefined}>
        {drag.title}
        {drag.hover?.kind === 'grid' && !drag.hover.blocked && !(drag.dayLocked && drag.originDay !== drag.hover.day)
          ? ` · ${formatTimeMinutes(drag.hover.startMin)}` : ''}
        {refusal && <span className={s.dragRefusal}>{refusal}</span>}
      </div>;
    })()}
  </div>;
}
