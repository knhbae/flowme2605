// Pure time-grid rules for Future View v1.2 (PC right panel stage 1, preview accounts only).
import { addDays, startOfWeek, weekday } from './dates';
import type { TuTask } from '../model/types';
import { DAY_MINUTES, formatTimeMinutes, parseDurationMinutes, parseTimeMinutes, readTaskDuration, type DurationInfo } from './line-time';
// The line label part lives in line-time.ts so TuLine (first load) does not pull these grid rules in.
export { DAY_MINUTES, formatLineTimeLabel, formatTimeMinutes, parseDurationMinutes, parseTimeMinutes, readTaskDuration, type DurationInfo } from './line-time';

export type PcSideView = 'day' | '3day' | 'week' | 'month';
export type PcPanelPref = { view: PcSideView; folded: boolean };

export const GRID_START_HOUR = 0;
export const GRID_END_HOUR = 24;
export const STEP_MINUTES = 30;
export const RESIZE_STEP_MINUTES = 15;
export const MIN_DURATION_MINUTES = 15;
export const RESIZE_HANDLE_HEIGHT_PX = 8;
export const DEFAULT_BLOCK_MINUTES = 30;
export const DEFAULT_HOUR_PX = 60;
export const DEFAULT_SCROLL_HOUR = 8;
/** Top clearance above the initial 08:00 line so the 08:00 tick label is never clipped at the top edge (next14c #7, Gemini 3a). */
export const INITIAL_SCROLL_TOP_MARGIN_PX = 16;
export const DURATION_CHIPS = ['30분', '1시간', '2시간'] as const;
export type DurationChip = (typeof DURATION_CHIPS)[number];
export const RECENT_DURATIONS_STORAGE_KEY = 'flowme:v4:recent-durations:v1';
export const RECENT_DURATIONS_LIMIT = 20;
export const PC_PANEL_STORAGE_KEY = 'flowme:v4:pc-time-panel:v1';
// 메뉴 나무 v2 ②a (12/14): 오늘's right column shows that day only ('일'); 3일·주·달 live on the 캘린더 board.
export const DEFAULT_PC_PANEL_PREF: PcPanelPref = { view: 'day', folded: false };
/** The 캘린더 board's view on PC (3일 · 주 · 달 · 년), kept apart from 오늘's right column. */
export type CalendarRangeView = '3day' | 'week' | 'month' | 'year';
export const CALENDAR_RANGE_STORAGE_KEY = 'flowme:v4:calendar-range:v1';
export const DEFAULT_CALENDAR_RANGE: CalendarRangeView = 'week';
const RANGE_VIEWS: readonly CalendarRangeView[] = ['3day', 'week', 'month', 'year'];
export const REPEAT_DRAG_TIP = '↻ 끌면 이번 회차 시간만 바뀌어요 · 아래 끝을 끌면 길이';
/** A repeat block without a length handle (a time goal such as 목표 40분): the tip leaves out the length part. */
export const REPEAT_DRAG_TIP_NO_RESIZE = '↻ 끌면 이번 회차 시간만 바뀌어요';
export const REPEAT_CROSS_DAY_TIP = '↻ 반복은 다른 날로 끌 수 없어요 · 날짜별 목록에서 옮겨요';
export const REPEAT_CHANGED_TIP = '다른 곳에서 이 회차가 바뀌었어요. 다시 끌어 주세요.';
export const FLOW_DRAG_TIP = 'Flow 단계는 날짜별 목록에서 옮겨요';

/** True when a task originated from an imported Flow step (carries origin.import_id). */
export function isImportedFlowTask(task: Pick<TuTask, 'origin'> | null | undefined): boolean {
  const o = task?.origin;
  return !!o && typeof o === 'object' && !Array.isArray(o)
    && typeof (o as { import_id?: unknown }).import_id === 'string'
    && (o as { import_id: string }).import_id.length > 0;
}

const WEEKDAY_KO = '월화수목금토일';
const VALID_VIEWS: readonly PcSideView[] = ['day', '3day', 'week', 'month'];

/** Converts minutes from midnight into vertical pixels on the time grid. */
export function timeToPx(minutes: number, hourPx = DEFAULT_HOUR_PX, startHour = GRID_START_HOUR): number {
  return ((minutes - startHour * 60) / 60) * hourPx;
}

/** Initial vertical scrollTop for the time grid so the scroll-hour label sits wholly inside the viewport. */
export function initialGridScrollTop(
  hourPx = DEFAULT_HOUR_PX,
  scrollHour = DEFAULT_SCROLL_HOUR,
  topMarginPx = INITIAL_SCROLL_TOP_MARGIN_PX,
  startHour = GRID_START_HOUR,
): number {
  return Math.max(0, timeToPx(scrollHour * 60, hourPx, startHour) - Math.max(0, topMarginPx));
}

/** Converts vertical pixels on the time grid into raw minutes from midnight. */
export function pxToTimeMinutes(px: number, hourPx = DEFAULT_HOUR_PX, startHour = GRID_START_HOUR): number {
  return startHour * 60 + (px / hourPx) * 60;
}

/** Snaps minutes to the nearest step (default 30 min), clamped within [0, 1440]. */
export function snapMinutes(minutes: number, step = STEP_MINUTES): number {
  const snapped = Math.round(minutes / step) * step;
  return Math.max(0, Math.min(DAY_MINUTES, snapped));
}

/** Converts a Y pixel offset on the grid directly to snapped 30-min start minutes. */
export function pxToSnappedMinutes(
  px: number,
  hourPx = DEFAULT_HOUR_PX,
  startHour = GRID_START_HOUR,
  step = STEP_MINUTES,
): number {
  return snapMinutes(pxToTimeMinutes(px, hourPx, startHour), step);
}

/** Formats positive minutes as Korean duration text ("30분", "1시간", "1시간 30분", "2시간"). */
export function formatDurationMinutes(minutes: number): string {
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h > 0 && m > 0) return `${h}시간 ${m}분`;
  if (h > 0) return `${h}시간`;
  return `${m}분`;
}

export { readRepeatDuration } from './line-time';

/** Visual block duration in minutes (default 30 min when unknown). */
export function blockDurationMinutes(info: DurationInfo): number {
  return info.kind === 'unknown' ? DEFAULT_BLOCK_MINUTES : info.minutes;
}

/** Visual block height in pixels for a resolved DurationInfo. */
export function blockHeightPx(
  info: DurationInfo,
  hourPx = DEFAULT_HOUR_PX,
  gapPx = 2,
  minPx = 14,
): number {
  const mins = blockDurationMinutes(info);
  return Math.max(minPx, Math.round((mins / 60) * hourPx) - gapPx);
}

/**
 * True when placing a block at `startMin` would pass 24:00 (midnight).
 * Per v1.2 spec & mockup: unknown duration ("길이 미정") cannot be placed at/after 23:30;
 * known duration cannot end strictly past 24:00 (1440 min).
 */
export function exceedsMidnight(startMin: number, durationMin: number | null): boolean {
  if (!Number.isFinite(startMin) || startMin < 0 || startMin >= DAY_MINUTES) return true;
  if (durationMin === null) return startMin >= DAY_MINUTES - STEP_MINUTES;
  return startMin + durationMin > DAY_MINUTES;
}

/**
 * First 30-min slot minute from which the column is dimmed as "놓을 수 없음" through 24:00.
 * Returns 1440 when every 30-min slot (00:00..23:30) is valid (e.g., a known 30-min block).
 */
export function blockedBandStartMinutes(durationMin: number | null, step = STEP_MINUTES): number {
  for (let m = 0; m < DAY_MINUTES; m += step) {
    if (exceedsMidnight(m, durationMin)) return m;
  }
  return DAY_MINUTES;
}

/** Visible dates for a non-month grid view (일 / 3일 / 주). */
export function gridDays(view: Exclude<PcSideView, 'month'>, anchor: string): string[] {
  if (view === 'day') return [anchor];
  if (view === '3day') return [anchor, addDays(anchor, 1), addDays(anchor, 2)];
  const mon = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
}

/** 12/4: how long a drag rests on a grid edge (or ‹ ›) before the grid turns a page, and again while it stays. */
export const FLIP_HOLD_MS = 500;
export const FLIP_REPEAT_MS = 900;
/** The width, from the grid's left or right side inward, where a resting drag turns the page (the left one is the hour labels). */
export const FLIP_EDGE_PX = 28;
/** Which way a drag resting at (x, y) turns the grid: -1 on its left edge, 1 on its right edge, else 0. */
export function gridFlipEdge(rect: { left: number; right: number; top: number; bottom: number }, x: number, y: number): -1 | 0 | 1 {
  if (y < rect.top || y > rect.bottom || x < rect.left - FLIP_EDGE_PX || x > rect.right + FLIP_EDGE_PX) return 0;
  if (x <= rect.left + FLIP_EDGE_PX) return -1;
  if (x >= rect.right - FLIP_EDGE_PX) return 1;
  return 0;
}

/** The hour-label gutter left of the day columns (PcTimePanel.module.css `.days { left: 44px }`). */
export const GRID_GUTTER_PX = 44;
/** The '여기로 옮기기 / 한 칸 더 놓기' choice box (`.pop { width: 276px }`) and its rough height. */
export const DROP_CHOICE_WIDTH_PX = 276;
export const DROP_CHOICE_HEIGHT_PX = 110;
const POP_MARGIN_PX = 8;

/**
 * 12/5 (next5 QA P3): where the drop choice opens, in grid-canvas pixels — at the dropped cell, not at a fixed spot.
 * Its left edge sits on the dropped column's left edge; when that runs past the grid's right side it flips so its right
 * edge sits on the column's right edge; then it is kept inside the grid. It hangs just below the dropped time row and
 * flips above that row when it would pass the bottom of the visible part (viewTop .. viewTop + viewHeight) of the grid.
 */
export function dropChoicePosition(o: {
  colIndex: number;
  colsCount: number;
  canvasWidth: number;
  startMin: number;
  viewTop: number;
  viewHeight: number;
  canvasHeight: number;
  hourPx?: number;
  width?: number;
  height?: number;
}): { left: number; top: number } {
  const cols = Math.max(1, o.colsCount);
  const col = Math.min(cols - 1, Math.max(0, o.colIndex));
  const width = Math.max(0, Math.min(o.width ?? DROP_CHOICE_WIDTH_PX, o.canvasWidth - 2 * POP_MARGIN_PX));
  const height = o.height ?? DROP_CHOICE_HEIGHT_PX;
  const colW = Math.max(0, o.canvasWidth - GRID_GUTTER_PX) / cols;
  const colLeft = GRID_GUTTER_PX + col * colW;
  const colRight = colLeft + colW;
  const maxLeft = o.canvasWidth - POP_MARGIN_PX - width;
  let left = colLeft <= maxLeft ? colLeft : colRight - width;
  left = Math.max(POP_MARGIN_PX, Math.min(maxLeft, left));

  const rowTop = timeToPx(o.startMin, o.hourPx ?? DEFAULT_HOUR_PX);
  const viewBottom = Math.min(o.canvasHeight, o.viewTop + (o.viewHeight > 0 ? o.viewHeight : o.canvasHeight));
  const below = rowTop + POP_MARGIN_PX;
  let top = below + height <= viewBottom - POP_MARGIN_PX ? below : rowTop - POP_MARGIN_PX - height;
  top = Math.max(Math.max(0, o.viewTop) + POP_MARGIN_PX, Math.min(viewBottom - POP_MARGIN_PX - height, top));
  return { left: Math.round(left), top: Math.round(Math.max(0, top)) };
}

/** Moves the grid anchor backward or forward by one page (1 / 3 / 7 days). */
export function shiftGridAnchor(view: Exclude<PcSideView, 'month'>, anchor: string, dir: -1 | 1): string {
  const step = view === 'day' ? 1 : view === '3day' ? 3 : 7;
  return addDays(anchor, dir * step);
}

/** Header range label matching mockup wording: "11월 25일 수 ~ 27일 금", "11월 30일 월 ~ 12월 2일 수", "11월 25일 수". */
export function gridRangeLabel(view: Exclude<PcSideView, 'month'>, anchor: string, today: string): string {
  const days = gridDays(view, anchor);
  const first = days[0], last = days[days.length - 1];
  const wd = (d: string) => WEEKDAY_KO[weekday(d) - 1];
  const yPrefix = first.slice(0, 4) !== today.slice(0, 4) ? `${first.slice(0, 4)}년 ` : '';
  const firstText = `${yPrefix}${Number(first.slice(5, 7))}월 ${Number(first.slice(8))}일 ${wd(first)}`;
  if (first === last) return firstText;
  if (first.slice(0, 7) === last.slice(0, 7)) {
    return `${firstText} ~ ${Number(last.slice(8))}일 ${wd(last)}`;
  }
  const endY = last.slice(0, 4) !== first.slice(0, 4) ? `${last.slice(0, 4)}년 ` : '';
  return `${firstText} ~ ${endY}${Number(last.slice(5, 7))}월 ${Number(last.slice(8))}일 ${wd(last)}`;
}

export type PlacedBlock<T> = T & { top: number; height: number; lane: number; lanes: number };

/** Positions a single day's timed blocks with side-by-side lanes when blocks overlap. */
export function layoutDayBlocks<T extends { id: string; startMin: number; durationInfo: DurationInfo }>(
  items: readonly T[],
  hourPx = DEFAULT_HOUR_PX,
): PlacedBlock<T>[] {
  if (!items.length) return [];
  const sorted = [...items]
    .map(item => ({
      item,
      endMin: Math.min(DAY_MINUTES, item.startMin + blockDurationMinutes(item.durationInfo)),
    }))
    .sort((a, b) => a.item.startMin - b.item.startMin || b.endMin - a.endMin || a.item.id.localeCompare(b.item.id));

  const out: PlacedBlock<T>[] = [];
  let cluster: { item: T; endMin: number; lane: number }[] = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];

  const flush = () => {
    if (!cluster.length) return;
    const lanes = laneEnds.length;
    for (const c of cluster) {
      out.push({
        ...c.item,
        top: Math.round(timeToPx(c.item.startMin, hourPx)),
        height: blockHeightPx(c.item.durationInfo, hourPx),
        lane: c.lane,
        lanes,
      });
    }
    cluster = [];
    laneEnds = [];
    clusterEnd = -1;
  };

  for (const entry of sorted) {
    if (cluster.length && entry.item.startMin >= clusterEnd) flush();
    let lane = laneEnds.findIndex(end => end <= entry.item.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(entry.endMin);
    } else {
      laneEnds[lane] = entry.endMin;
    }
    cluster.push({ item: entry.item, endMin: entry.endMin, lane });
    if (entry.endMin > clusterEnd) clusterEnd = entry.endMin;
  }
  flush();
  return out;
}

/** Reads PC right-panel view & folded preference from localStorage as stored (defaults to 일 + expanded). */
export function readPcPanelPref(storage: Pick<Storage, 'getItem'> | undefined): PcPanelPref {
  try {
    const raw = storage?.getItem(PC_PANEL_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PC_PANEL_PREF };
    const parsed = JSON.parse(raw) as { view?: unknown; folded?: unknown } | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PC_PANEL_PREF };
    const view = VALID_VIEWS.includes(parsed.view as PcSideView) ? (parsed.view as PcSideView) : DEFAULT_PC_PANEL_PREF.view;
    const folded = typeof parsed.folded === 'boolean' ? parsed.folded : DEFAULT_PC_PANEL_PREF.folded;
    return { view, folded };
  } catch {
    return { ...DEFAULT_PC_PANEL_PREF };
  }
}

/**
 * 메뉴 나무 v2 ②a: 오늘's right column reads '일' whatever was stored. A browser that kept 3일·주·달 there moves that choice
 * once to the 캘린더 board (only if the board has none yet) and stores '일' back, so an old value never opens a view
 * 오늘 no longer has. Folded stays as it was.
 */
export function migratePcPanelPref(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined): PcPanelPref {
  const stored = readPcPanelPref(storage);
  if (stored.view === 'day') return stored;
  const pref: PcPanelPref = { view: 'day', folded: stored.folded };
  try {
    if (storage) { // a non-'일' view can only come from a stored value
      if (storage.getItem(CALENDAR_RANGE_STORAGE_KEY) === null) storage.setItem(CALENDAR_RANGE_STORAGE_KEY, JSON.stringify({ view: stored.view }));
      storage.setItem(PC_PANEL_STORAGE_KEY, JSON.stringify(pref));
    }
  } catch { /* Private mode or full storage: 오늘 still opens '일' (in memory). */ }
  return pref;
}

/** The 캘린더 board's stored view; '주' when none or unreadable. */
export function readCalendarRange(storage: Pick<Storage, 'getItem'> | undefined): CalendarRangeView {
  try {
    const raw = storage?.getItem(CALENDAR_RANGE_STORAGE_KEY);
    const view = raw ? (JSON.parse(raw) as { view?: unknown } | null)?.view : null;
    return RANGE_VIEWS.includes(view as CalendarRangeView) ? view as CalendarRangeView : DEFAULT_CALENDAR_RANGE;
  } catch {
    return DEFAULT_CALENDAR_RANGE;
  }
}

export function writeCalendarRange(storage: Pick<Storage, 'setItem'> | undefined, view: CalendarRangeView): void {
  try { storage?.setItem(CALENDAR_RANGE_STORAGE_KEY, JSON.stringify({ view })); } catch { /* in memory only */ }
}

/** Saves PC right-panel view & folded preference to localStorage safely. */
export function writePcPanelPref(storage: Pick<Storage, 'setItem'> | undefined, pref: PcPanelPref): void {
  try {
    storage?.setItem(PC_PANEL_STORAGE_KEY, JSON.stringify({ view: pref.view, folded: pref.folded }));
  } catch {
    /* Private mode or full storage keeps in-memory state only. */
  }
}

export type PanelKeyCheck = {
  key: string;
  code?: string;
  isComposing?: boolean;
  keyCode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
  targetEditable?: boolean;
  modalOpen?: boolean;
};

/**
 * Pure guard for the T shortcut toggling the PC right panel.
 * Refuses during IME composition, inside inputs/textareas/contenteditable, with modifiers, or while a modal is open.
 */
export function shouldTogglePcPanelKey(e: PanelKeyCheck): boolean {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.targetEditable || e.modalOpen) return false;
  return e.key.toLowerCase() === 't' || e.code === 'KeyT';
}

/** True when a DOM event target is an editable field where typing should never trigger T. */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return false;
}

/** Normalizes a duration text or positive minute count into canonical Korean label ("45분", "1시간 30분"). */
export function normalizeDurationLabel(value: string | number | null | undefined): string | null {
  if (typeof value === 'number') {
    const mins = Math.round(value);
    return Number.isFinite(mins) && mins > 0 ? formatDurationMinutes(mins) : null;
  }
  const mins = parseDurationMinutes(value);
  return mins !== null ? formatDurationMinutes(mins) : null;
}

/** Reads this device's last 20 duration picks from localStorage safely. */
export function readRecentDurationHistory(storage: Pick<Storage, 'getItem'> | undefined): string[] {
  try {
    const raw = storage?.getItem(RECENT_DURATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string' && typeof item !== 'number') continue;
      const label = normalizeDurationLabel(item);
      if (label) out.push(label);
    }
    return out.slice(-RECENT_DURATIONS_LIMIT);
  } catch {
    return [];
  }
}

/** Appends one duration pick (kept to last 20) and saves to localStorage inside try/catch. */
export function recordRecentDuration(
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
  value: string | number,
  currentHistory?: readonly string[],
): string[] {
  const base = currentHistory ? [...currentHistory].slice(-RECENT_DURATIONS_LIMIT) : readRecentDurationHistory(storage);
  const label = normalizeDurationLabel(value);
  if (!label) return base;
  const next = [...base, label].slice(-RECENT_DURATIONS_LIMIT);
  try {
    storage?.setItem(RECENT_DURATIONS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* Private mode or full storage keeps in-memory history only. */
  }
  return next;
}

/**
 * Returns the 3 most-used durations from the last 20 picks (tie-breaking by recency, then shorter duration),
 * filling remaining slots from the defaults (30분, 1시간, 2시간).
 */
export function recentDurationChips(history: readonly string[]): [string, string, string] {
  const recent = history.slice(-RECENT_DURATIONS_LIMIT);
  const stats = new Map<string, { count: number; lastIndex: number; minutes: number }>();
  recent.forEach((raw, idx) => {
    const mins = parseDurationMinutes(raw);
    if (mins === null) return;
    const label = formatDurationMinutes(mins);
    const prev = stats.get(label);
    if (prev) {
      prev.count += 1;
      prev.lastIndex = idx;
    } else {
      stats.set(label, { count: 1, lastIndex: idx, minutes: mins });
    }
  });
  const ranked = [...stats.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].lastIndex - a[1].lastIndex || a[1].minutes - b[1].minutes)
    .map(([label]) => label);
  const out: string[] = ranked.slice(0, 3);
  for (const fallback of DURATION_CHIPS) {
    if (out.length >= 3) break;
    if (!out.includes(fallback)) out.push(fallback);
  }
  return [out[0], out[1], out[2]];
}

/** Steps a duration in 15-minute increments, enforcing min 15 min and optional 24:00 limit from `startMin`. */
export function stepDurationMinutes(
  currentMinutes: number,
  deltaSteps: number,
  startMin?: number | null,
  step = RESIZE_STEP_MINUTES,
  min = MIN_DURATION_MINUTES,
): number {
  const maxAvailable = startMin != null && Number.isFinite(startMin)
    ? Math.max(min, Math.floor((DAY_MINUTES - startMin) / step) * step)
    : DAY_MINUTES;
  let next = Number.isFinite(currentMinutes) ? currentMinutes : DEFAULT_BLOCK_MINUTES;
  if (deltaSteps > 0) {
    const rem = next % step;
    next = rem === 0 ? next + deltaSteps * step : next + (step - rem) + (deltaSteps - 1) * step;
  } else if (deltaSteps < 0) {
    const rem = next % step;
    next = rem === 0 ? next + deltaSteps * step : next - rem + (deltaSteps + 1) * step;
  }
  return Math.max(min, Math.min(maxAvailable, Math.round(next)));
}

export type CustomDurationParseResult =
  | { ok: true; minutes: number; label: string }
  | { ok: false; reason: 'invalid' | 'midnight' };

/** Parses custom duration text ("45분", "1시간 30분", "90분") with the existing parser and optional 24:00 check. */
export function parseCustomDurationInput(text: string, startMin?: number | null): CustomDurationParseResult {
  const mins = parseDurationMinutes(text);
  if (mins === null) return { ok: false, reason: 'invalid' };
  if (startMin != null && Number.isFinite(startMin) && startMin + mins > DAY_MINUTES) {
    return { ok: false, reason: 'midnight' };
  }
  return { ok: true, minutes: mins, label: formatDurationMinutes(mins) };
}

/** Snaps a dragged resize duration to 15-minute steps, minimum 15 min, never ending past 24:00. */
export function snapResizeDurationMinutes(
  startMin: number,
  rawDurationMin: number,
  step = RESIZE_STEP_MINUTES,
  min = MIN_DURATION_MINUTES,
): number | null {
  if (!Number.isFinite(startMin) || !Number.isFinite(rawDurationMin)) return null;
  const maxAvailable = DAY_MINUTES - startMin;
  if (maxAvailable < min) return null;
  const maxSnapped = Math.floor(maxAvailable / step) * step;
  if (maxSnapped < min) return null;
  const snapped = Math.round(rawDurationMin / step) * step;
  return Math.max(min, Math.min(maxSnapped, snapped));
}

/** Converts a vertical drag delta (px) on the bottom resize handle into a snapped resize duration in minutes. */
export function pxDeltaToResizeMinutes(
  startMin: number,
  initialDurationMin: number,
  deltaY: number,
  hourPx = DEFAULT_HOUR_PX,
): number | null {
  if (!Number.isFinite(deltaY) || !Number.isFinite(hourPx) || hourPx <= 0) return null;
  const raw = initialDurationMin + (deltaY / hourPx) * 60;
  return snapResizeDurationMinutes(startMin, raw);
}

/** True when picking `chip` duration for a task starting at `startMin` would end past 24:00. */
export function isDurationChipExceedingMidnight(startMin: number | null | undefined, chip: string): boolean {
  if (startMin == null || !Number.isFinite(startMin)) return false;
  const mins = parseDurationMinutes(chip);
  if (mins === null) return false;
  return exceedsMidnight(startMin, mins);
}

/** Only open regular (non-repeat, non-imported-Flow, non-time-goal) tasks are resizable on the PC time grid. */
export function isBlockResizable(
  item: { kind: 'task' | 'repeat'; done?: boolean; durationInfo?: DurationInfo; task?: Partial<Pick<TuTask, 'origin' | 'own_values' | 'status'>> | null },
  readOnly = false,
): boolean {
  // Repeat occurrences resize too (this occurrence only, 11/30); imported Flow steps and time goals do not.
  if (readOnly || item.done || item.task?.status === 'done') return false;
  if (item.kind === 'task' && isImportedFlowTask(item.task ? { origin: item.task.origin ?? null } : null)) return false;
  const info = item.durationInfo ?? (item.kind === 'task' && item.task?.own_values !== undefined ? readTaskDuration(item.task.own_values) : null);
  if (info?.kind === 'goal') return false;
  return true;
}

/** Only open non-repeat, non-imported-Flow tasks can be dragged on the PC time grid. */
export function isBlockDraggable(
  item: { kind: 'task' | 'repeat'; done?: boolean; task?: Partial<Pick<TuTask, 'origin' | 'status'>> | null },
  readOnly = false,
): boolean {
  if (readOnly || item.kind !== 'task' || item.done || item.task?.status === 'done') return false;
  if (isImportedFlowTask(item.task ? { origin: item.task.origin ?? null } : null)) return false;
  return true;
}

/** Classifies a pointerdown target inside a grid block: only the bottom handle starts a resize, never a move. */
export function classifyBlockPointerTarget(
  target: EventTarget | { closest?: (selector: string) => unknown } | null | undefined,
): 'resize' | 'move' {
  if (!target || typeof target !== 'object') return 'move';
  const maybe = target as { closest?: (selector: string) => unknown };
  return typeof maybe.closest === 'function' && maybe.closest('[data-v4-resize-handle]') ? 'resize' : 'move';
}
