// next14c 2차 C (바쁜 오늘): pure rules for collapsing yesterday + late-due items into a single-line chip
// and organizing them inside the '밀린 일 정리' sheet (phone bottom sheet / PC 420px right panel).
// Lazy-loaded via TodayV14Parts (v4-parts chunk) — never imported on the first-load TuApp/TuLine path.

/** Normal text scale collapse threshold: 4+ combined (yesterday + late due) collapses into the chip. */
export const BUSY_TODAY_COLLAPSE_THRESHOLD = 4;
/** 150% text scale collapse threshold: 2+ combined collapses into the chip. */
export const BUSY_TODAY_LARGE_THRESHOLD = 2;
/** Individual row action in-sheet toast duration (ms). */
export const BUSY_TODAY_ROW_TOAST_MS = 2500;
/** Bulk '어제 일 모두 오늘로' undo toast duration (ms, per GEMINI-TASK-REVIEW-v2 C: 5 seconds). */
export const BUSY_TODAY_BULK_TOAST_MS = 5000;

export type BusyTodayTab = 'yest' | 'over';

/** Returns the collapse threshold (4 at 100%, 2 at 150%). */
export function busyTodayThreshold(largeText = false): number {
  return largeText ? BUSY_TODAY_LARGE_THRESHOLD : BUSY_TODAY_COLLAPSE_THRESHOLD;
}

/** True when combined yesterday + late-due items should collapse into a 1-line chip. */
export function shouldCollapseBusyToday(yesterdayCount: number, lateDueCount: number, largeText = false): boolean {
  const total = Math.max(0, yesterdayCount) + Math.max(0, lateDueCount);
  return total >= busyTodayThreshold(largeText);
}

/**
 * Single-line chip copy:
 * - Both > 0: '어제 못 한 일 N · 지난 마감 M'
 * - Only one > 0: only the non-zero side
 * - Both 0: null (chip hidden)
 */
export function busyTodayChipLabel(yesterdayCount: number, lateDueCount: number): string | null {
  const parts: string[] = [];
  if (yesterdayCount > 0) parts.push(`어제 못 한 일 ${yesterdayCount}`);
  if (lateDueCount > 0) parts.push(`지난 마감 ${lateDueCount}`);
  return parts.length ? parts.join(' · ') : null;
}

/** Unified inline subhead when combined count is below the collapse threshold (<= 3 at 100%, <= 1 at 150%). */
export function busyTodayInlineHeading(yesterdayCount: number, lateDueCount: number): string {
  return `지난 일 ${Math.max(0, yesterdayCount) + Math.max(0, lateDueCount)}`;
}

/** Initial active tab in '밀린 일 정리': defaults to yesterday when non-empty, otherwise late due. */
export function defaultBusyTodayTab(yesterdayCount: number, lateDueCount: number): BusyTodayTab {
  if (yesterdayCount > 0) return 'yest';
  if (lateDueCount > 0) return 'over';
  return 'yest';
}

/**
 * True when '날짜 빼기' would actually change the task (moves a dated task to undated '날짜 없는 일').
 * Late-due tasks that already have no scheduled date (do_unit === 'none' && do_date === null && do_time === null)
 * have nothing for '날짜 빼기' to remove, so the button is hidden for them.
 */
export function canUndateTask(row: { do_unit: string; do_date: string | null; do_time: string | null }): boolean {
  return row.do_unit !== 'none' || row.do_date !== null || row.do_time !== null;
}
