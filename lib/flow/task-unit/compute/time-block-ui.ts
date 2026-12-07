// Time Blocks UI pure rules (T3, TIME-BLOCKS-PLAN-v1 §§2–4, user feedback 2026-12-01/02).
// Lazy-loaded by timetable compute/views only — never imported on the initial TuApp / TuLine path.
import { amountAsOf } from './continue-day';
import { isTuDate } from './dates';
import { amountText, type RecordView } from './record-kind';
import { DAY_MINUTES } from './line-time';
import { readGoal } from '../model/task-extra';
import { readOngoing } from '../model/ongoing-read';
import { taskSlots, TIME_BLOCK_LIMITS, type TuTimeBlock } from '../model/time-blocks';
import { blockDayAllowed } from '../model/time-block-ops';
import type { TuDayRecord, TuFolder, TuTask } from '../model/types';

/** Drag / resize step granularity for time blocks (5 minutes, per spec & TIME_BLOCK_LIMITS.minMinutes). */
export const BLOCK_SNAP_MINUTES = 5;
/** Blocks >= 45 minutes show the folder name below the title; shorter blocks keep the folder bar only. */
export const BLOCK_FOLDER_MIN_MINUTES = 45;
/** Blocks >= 60 minutes show both folder name and time; 45..59m omit time when a folder name is shown. */
export const BLOCK_FOLDER_TIME_MIN_MINUTES = 60;
/** Blocks >= 60 minutes allow 2-line title clamping at 150% text size. */
export const BLOCK_TWO_LINE_MIN_MINUTES = 60;
/** Below 160px wide (or 2+ overlap lanes), hide time first to protect the title. */
export const BLOCK_HIDE_TIME_WIDTH_PX = 160;
/** Below 110px wide (or 3+ overlap lanes), hide folder name as well (title + colour bar only). */
export const BLOCK_HIDE_FOLDER_WIDTH_PX = 110;

export type BlockDisplayInput = {
  /** Block duration in minutes. */
  minutes: number;
  /** True when the block belongs to a live, named folder. */
  hasFolder: boolean;
  /** Number of overlapping side-by-side lanes in this time slot (default 1). */
  lanes?: number;
  /** Rendered block width in px when known (CSS @container also enforces the same breakpoints). */
  widthPx?: number | null;
};

export type BlockDisplayParts = {
  showTitle: true;
  showFolder: boolean;
  showTime: boolean;
  /** True when width (<160px) or overlap (lanes >= 2) hides the time first. */
  narrow: boolean;
  /** True when width (<110px) or overlap (lanes >= 3) hides the folder name too. */
  veryNarrow: boolean;
};

/**
 * Pure rule (Round 2, GEMINI-REVIEW-TIMETABLE-NOWLINE-FOLDER-20261202) mapping block height (duration)
 * and width/overlap to which labels are displayed:
 * - >= 60m: title + folder (if any) + time
 * - 45..59m: title + folder (time omitted when folder is shown; time kept when no folder)
 * - < 45m: colour bar only (no folder name), title + time
 * - Narrow (lanes >= 2 or widthPx < 160): hide time first
 * - Very narrow (lanes >= 3 or widthPx < 110): hide folder name too
 */
export function blockDisplayParts(input: BlockDisplayInput): BlockDisplayParts {
  const minutes = Number.isFinite(input.minutes) ? input.minutes : 0;
  const hasFolder = Boolean(input.hasFolder);
  const lanes = Math.max(1, Math.floor(input.lanes ?? 1));
  const widthPx = typeof input.widthPx === 'number' && Number.isFinite(input.widthPx) ? input.widthPx : null;

  const narrow = lanes >= 2 || (widthPx !== null && widthPx < BLOCK_HIDE_TIME_WIDTH_PX);
  const veryNarrow = lanes >= 3 || (widthPx !== null && widthPx < BLOCK_HIDE_FOLDER_WIDTH_PX);

  let showFolder = false;
  let showTime = false;
  if (minutes >= BLOCK_FOLDER_TIME_MIN_MINUTES) {
    showFolder = hasFolder;
    showTime = true;
  } else if (minutes >= BLOCK_FOLDER_MIN_MINUTES) {
    showFolder = hasFolder;
    showTime = !hasFolder;
  } else {
    showFolder = false;
    showTime = true;
  }

  if (narrow) showTime = false;
  if (veryNarrow) showFolder = false;

  return { showTitle: true, showFolder, showTime, narrow, veryNarrow };
}

/** Convenience check: whether a single-lane block of `minutes` displays its folder name. */
export function blockShowsFolderName(minutes: number, folderName: string | null | undefined): boolean {
  return blockDisplayParts({ minutes, hasFolder: Boolean(folderName && folderName.trim()) }).showFolder;
}

function fontSamples(host?: Element | null): Element[] {
  return [...new Set([
    document.documentElement,
    document.body,
    host?.closest?.('[data-tu-workspace]') ?? document.querySelector?.('[data-tu-workspace]'),
    document.querySelector?.('[data-tu-workspace] textarea[data-tu-title], [data-tu-workspace] [data-v4-repeat-title]'),
    host,
    host?.querySelector?.('[data-v14-busy-yest-row], [data-v14-busy-due-row]'),
  ].filter((el): el is Element => el != null))];
}

function fontPx(el: Element): number {
  const px = parseFloat(getComputedStyle(el).fontSize);
  return Number.isFinite(px) ? px : 16;
}

export function readEffectiveFontPx(host?: Element | null): number {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof getComputedStyle !== 'function') return 16;
  return Math.max(16, ...fontSamples(host).map(fontPx));
}

/** True when accessibility / workspace text scaling (e.g. 150%, >= 21px vs default 16px) is active. */
export function isLargeTextScale(fontPx?: number, host?: Element | null): boolean {
  const px =
    typeof fontPx === 'number' && Number.isFinite(fontPx)
      ? fontPx
      : readEffectiveFontPx(host);
  return Number.isFinite(px) && px >= 21;
}

/** Track the same font samples after mount, including inline title styles and replaced task rows. */
export function observeLargeTextScale(host: () => Element | null, changed: (large: boolean) => void) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof getComputedStyle !== 'function') return;
  let sizes = new Map<Element, number>();
  let large: boolean | undefined;
  const measure = (records: MutationRecord[] = []) => {
    const all = !records.length || records.some(r => document.head?.contains(r.target));
    const samples = all || records.some(r => r.type === 'childList') ? fontSamples(host()) : sizes.keys();
    const next = new Map<Element, number>();
    for (const el of samples) {
      const old = sizes.get(el);
      // An unrelated edit (e.g. textarea autosizing) needs no font read for the rest of the page.
      const affected = all || records.some(r => r.type === 'attributes'
        ? r.target.contains(el)
        : Array.from(r.addedNodes).some(node => node.contains(el)));
      next.set(el, old === undefined || affected ? fontPx(el) : old);
    }
    sizes = next;
    const value = isLargeTextScale(Math.max(16, ...sizes.values()));
    if (value !== large) { large = value; changed(value); }
  };
  const refresh = () => measure();
  const stylesheetLoaded = (event: Event) => {
    if (event.target instanceof HTMLLinkElement && event.target.relList.contains('stylesheet')) refresh();
  };
  const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(measure);
  observer?.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] });
  if (document.head) observer?.observe(document.head, { subtree: true, childList: true, characterData: true, attributes: true });
  document.addEventListener('load', stylesheetLoaded, true);
  window.addEventListener('resize', refresh);
  refresh();
  return () => {
    observer?.disconnect();
    document.removeEventListener('load', stylesheetLoaded, true);
    window.removeEventListener('resize', refresh);
  };
}

export type BlockPriorityInput = {
  /** Block duration in minutes. */
  minutes: number;
  /** Number of overlapping side-by-side lanes (default 1). */
  lanes?: number;
  device: 'phone' | 'pc';
  /** True when this block carries a split part number (e.g. 1/2). */
  hasPart?: boolean;
  /** True when this block has a linked task tail (← 앞 일 / → 뒤 일). */
  hasTail?: boolean;
  /** True when font scale is ~150% (track height stays fixed; narrow blocks drop lower priorities earlier). */
  largeText?: boolean;
};

export type BlockPriorityParts = {
  showTitle: true;
  /** Priority 2: 회차 (1/2). */
  showPart: boolean;
  /** Priority 3: 시작 시각 / 시각 메타. */
  showTime: boolean;
  /** Priority 4: 앞 일 연결 꼬리 (← 앞 일 / → 뒤 일). */
  showTail: boolean;
  /** Place time inline on row 1 instead of row 2 (PC < 30m, PC 150% 30..59m standalone). */
  inlineTime: boolean;
  /** < 30m keeps visual height proportional to duration while expanding only the hit area. */
  expandHit: boolean;
};

/**
 * next14c 2차 B: fixed drop priority in narrow/overlapping/short timetable blocks:
 * 제목 > 회차(1/2) > 시작 시각 > 앞 일 연결(꼬리).
 */
export function blockPriorityParts(input: BlockPriorityInput): BlockPriorityParts {
  const minutes = Number.isFinite(input.minutes) ? input.minutes : 0;
  const lanes = Math.max(1, Math.floor(input.lanes ?? 1));
  const hasPart = Boolean(input.hasPart);
  const hasTail = Boolean(input.hasTail);
  const large = Boolean(input.largeText);
  const expandHit = minutes < 30;

  if (minutes < 30) {
    if (input.device === 'phone') {
      return {
        showTitle: true,
        showPart: hasPart && lanes < 3,
        showTime: false,
        showTail: false,
        inlineTime: false,
        expandHit,
      };
    }
    return {
      showTitle: true,
      showPart: hasPart,
      showTime: !large && lanes < 3,
      showTail: false,
      inlineTime: true,
      expandHit,
    };
  }

  if (minutes < 60) {
    if (input.device === 'phone') {
      return {
        showTitle: true,
        showPart: hasPart && (lanes < 3 || !large),
        showTime: !large && lanes < 3,
        showTail: false,
        inlineTime: false,
        expandHit,
      };
    }
    if (lanes >= 3) {
      return {
        showTitle: true,
        showPart: hasPart,
        showTime: !large,
        showTail: false,
        inlineTime: false,
        expandHit,
      };
    }
    return {
      showTitle: true,
      showPart: hasPart,
      showTime: true,
      showTail: !large && hasTail,
      inlineTime: large && lanes === 1,
      expandHit,
    };
  }

  // >= 60 minutes
  if (input.device === 'phone') {
    if (lanes === 1) {
      return { showTitle: true, showPart: hasPart, showTime: true, showTail: !large && hasTail, inlineTime: false, expandHit };
    }
    if (lanes === 2) {
      return { showTitle: true, showPart: hasPart, showTime: !large, showTail: false, inlineTime: false, expandHit };
    }
    return { showTitle: true, showPart: hasPart && !large, showTime: false, showTail: false, inlineTime: false, expandHit };
  }

  if (lanes === 1) {
    return { showTitle: true, showPart: hasPart, showTime: true, showTail: hasTail, inlineTime: false, expandHit };
  }
  if (lanes === 2) {
    return { showTitle: true, showPart: hasPart, showTime: true, showTail: !large && hasTail, inlineTime: false, expandHit };
  }
  return { showTitle: true, showPart: hasPart, showTime: !large, showTail: false, inlineTime: false, expandHit };
}

export type FolderRef = Pick<TuFolder, 'id' | 'title' | 'parent_id' | 'deleted_at'>;
export type FolderLabels = {
  /** End (leaf) folder name shown inside a timetable block (e.g. "기획"). */
  leaf: string;
  /** Full folder path shown in block sheets, popovers, and PC tooltips (e.g. "회사 › 기획"). */
  path: string;
};

/**
 * Resolves a folder's leaf name (for compact blocks) and full ancestor path (for sheets/popovers/tooltips).
 * Returns null when folderId is absent, deleted, or untitled (폴더 없음 is left empty).
 */
export function folderDisplayLabels(
  folderId: string | null | undefined,
  folders: readonly FolderRef[],
): FolderLabels | null {
  if (!folderId) return null;
  const byId = new Map<string, FolderRef>();
  for (const f of folders) if (!f.deleted_at) byId.set(f.id, f);
  const target = byId.get(folderId);
  if (!target) return null;
  const leaf = target.title.trim();
  if (!leaf) return null;
  const parts: string[] = [leaf];
  const seen = new Set<string>([target.id]);
  let cur = target.parent_id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const parent = byId.get(cur);
    if (!parent) break;
    const t = parent.title.trim();
    if (t) parts.unshift(t);
    cur = parent.parent_id;
  }
  return { leaf, path: parts.join(' › ') };
}

/** Navigation label for the top of a block sheet/popover (clarifies opening/moving vs editing). */
export function folderOpenLabel(folderPath: string): string {
  return `${folderPath} 폴더 열기`;
}

/** Snaps minutes to `step` (default 5 min), clamped to [0, 1440]. */
export function snapBlockMinutes(minutes: number, step = BLOCK_SNAP_MINUTES): number {
  const snapped = Math.round(minutes / step) * step;
  return Math.max(0, Math.min(DAY_MINUTES, snapped));
}

/**
 * Converts a pointer Y position during a block move drag into a snapped start minute (default 5-min step),
 * clamped so the block stays inside [startHour * 60, 1440 - durationMin].
 */
export function dragStartMinutesSnapped(
  pointerY: number,
  gridTop: number,
  grabOffset: number,
  durationMin: number,
  startHour: number,
  hourPx: number,
  step = BLOCK_SNAP_MINUTES,
): number {
  const raw = startHour * 60 + ((pointerY - gridTop - grabOffset) / hourPx) * 60;
  const minStart = startHour * 60;
  const maxStart = Math.max(minStart, DAY_MINUTES - Math.max(TIME_BLOCK_LIMITS.minMinutes, durationMin));
  const snapped = Math.round(raw / step) * step;
  return Math.max(minStart, Math.min(maxStart, snapped));
}

/**
 * Converts a vertical pixel delta during a bottom-edge resize drag into a snapped duration in minutes
 * (default 5-min step, min 5 min, max 1440 - startMin).
 */
export function resizeDurationMinutesSnapped(
  startMin: number,
  initialMinutes: number,
  deltaY: number,
  hourPx: number,
  step = BLOCK_SNAP_MINUTES,
  minMinutes: number = TIME_BLOCK_LIMITS.minMinutes,
): number {
  const maxMinutes = Math.max(minMinutes, DAY_MINUTES - startMin);
  const raw = initialMinutes + (deltaY / hourPx) * 60;
  const snapped = Math.round(raw / step) * step;
  return Math.max(minMinutes, Math.min(maxMinutes, snapped));
}

export type BlockEligibility =
  | { ok: true; currentSlots: number; liveBlocks: number }
  | { ok: false; reason: 'done' | 'paused' | 'day' | 'limit'; message: string };

/**
 * Checks whether a new time slot for `task` may be placed on `day` (Plan §2):
 * - Done/deleted tasks: refused
 * - Paused 하는 중: refused ("잠시 멈춘 일은 다시 시작한 뒤 놓을 수 있어요")
 * - Day rules (`blockDayAllowed`): refused with Korean reason
 * - Max 4 slots per task per day (`TIME_BLOCK_LIMITS.perDay`): refused ("하루에 최대 4칸까지 놓을 수 있어요")
 */
export function canPlaceBlockOnDay(
  task: Pick<TuTask, 'id' | 'do_unit' | 'do_date' | 'do_time' | 'deleted_at' | 'status' | 'ext'>,
  blocks: readonly TuTimeBlock[],
  day: string,
  opts: { ignoreBlockId?: string } = {},
): BlockEligibility {
  if (task.deleted_at || task.status !== 'open') {
    return { ok: false, reason: 'done', message: '끝낸 일은 시간표에 더 놓을 수 없어요' };
  }
  const ongoing = readOngoing(task.ext);
  const movingExisting = Boolean(opts.ignoreBlockId);
  if (ongoing && ongoing.mode === 'paused') {
    if (!movingExisting) {
      return { ok: false, reason: 'paused', message: '잠시 멈춘 일은 다시 시작한 뒤 놓을 수 있어요' };
    }
    if (!isTuDate(day)) {
      return { ok: false, reason: 'day', message: '올바른 날짜가 아니에요' };
    }
  } else if (!blockDayAllowed(task, day)) {
    const message = task.do_unit === 'week'
      ? '이번 주 안의 날에만 놓을 수 있어요'
      : task.do_unit === 'month'
        ? '이번 달 안의 날에만 놓을 수 있어요'
        : task.do_unit === 'year'
          ? '올해 안의 날에만 놓을 수 있어요'
          : '하루 할 일은 원래 날짜에만 나눠 놓을 수 있어요';
    return { ok: false, reason: 'day', message };
  }
  const filtered = opts.ignoreBlockId ? blocks.filter(b => b.id !== opts.ignoreBlockId) : blocks;
  const slots = taskSlots(task, filtered, day);
  const liveBlocks = filtered.filter(b => !b.deleted_at && b.target_type === 'task' && b.target_id === task.id && b.day === day).length;
  if (slots.length >= TIME_BLOCK_LIMITS.perDay || liveBlocks >= TIME_BLOCK_LIMITS.perDay) {
    return { ok: false, reason: 'limit', message: `하루에 최대 ${TIME_BLOCK_LIMITS.perDay}칸까지 놓을 수 있어요` };
  }
  return { ok: true, currentSlots: slots.length, liveBlocks };
}

/**
 * Plan §4: when a 하는 중 task returns to an ordinary task, existing blocks on days that no longer match
 * its `하는 날` stay visible as faint blocks so the user can remove them from the block sheet.
 */
export function isOrphanBlock(
  task: Pick<TuTask, 'do_unit' | 'do_date' | 'deleted_at' | 'status' | 'ext'> & Partial<Pick<TuTask, 'done_on'>>,
  block: Pick<TuTimeBlock, 'day' | 'deleted_at'>,
): boolean {
  if (block.deleted_at || task.deleted_at) return false;
  // B 1단계 (NOTES B③): a block after the day a task was finished (one device finished, another added time) shows faint.
  if (task.status === 'done') return !!task.done_on && block.day > task.done_on;
  if (task.status !== 'open') return false;
  if (readOngoing(task.ext)) return false;
  return !blockDayAllowed(task, block.day);
}

/** "1/2", "2/2" only when the task has more than one slot on that day (Plan §2). */
export function slotFractionLabel(index: number, total: number): string | null {
  return total > 1 ? `${index}/${total}` : null;
}

/**
 * Short progress cue for an open task on the timetable (Item #6 — 50% / goal progress tasks stay clearly identifiable).
 * Returns e.g. "50%", "3/8잔", or null when no progress has been recorded yet.
 */
export function openTaskProgressLabel(
  task: Pick<TuTask, 'status' | 'percent' | 'own_values'>,
  records: readonly TuDayRecord[],
  day: string,
): string | null {
  if (task.status !== 'open') return null;
  const goal = readGoal(task.own_values);
  if (goal && goal.unit !== '%') {
    const amount = amountAsOf(records, day);
    if (amount <= 0) return null;
    const view: RecordView = { mode: 'goal', goal, amount, period: 'task', done: false };
    return amountText(view);
  }
  const pct = task.percent > 0 ? task.percent : 0;
  return pct > 0 ? `${pct}%` : null;
}
