import { addDays, endOfMonth, periodEnd } from './dates';
import type { TuUnit } from '../model/types';
// today-v4 preview on wide screens (V10-8 ~ V10-11, Gemini 2차): tablet and PC behave the same. A left rail (PC: a side
// bar with folders), the list, and a right column that is the calendar until a task's 자세히 is chosen; [달력 | 자세히]
// switches between them and there is no close button. A tablet held sideways stays at two columns below 1280px.
export type PreviewLayout = 'phone' | 'tablet' | 'pc';
export const TABLET_MIN = 700, PC_MIN = 1280;
export function previewLayout(width: number): PreviewLayout {
  return width >= PC_MIN ? 'pc' : width >= TABLET_MIN ? 'tablet' : 'phone';
}

export type SideView = 'calendar' | 'detail' | 'overdue';
/** The right column shows on 오늘 (and 폴더 on PC), and on any tab while a task's 자세히 is open. Never on a phone. */
// Codex 합친 후보 r3 (12/2): an opened folder on PC keeps the right column; its calendar there shows this folder's tasks only
// (MonthCalendar folder mode), and the folder screen then draws no calendar of its own (FolderJourneyDetail calendar={false}).
export function sideShown(layout: PreviewLayout, tab: 'today' | 'calendar' | 'folders', detail: string | null): boolean {
  if (layout === 'phone') return false;
  return tab === 'today' || layout === 'pc' && tab === 'folders' || !!detail;
}
/** 자세히 only when it was asked for and a task is chosen; the calendar otherwise. */
export function sideView(asked: SideView, detail: string | null, overdue = false): SideView {
  // V12-D6: 밀린 일 opens in the right column on tablet and PC (the list stays in view); 닫기 goes back to the calendar.
  return asked === 'detail' && detail ? 'detail' : overdue ? 'overdue' : 'calendar';
}
/** V12-D2: on a wide screen a past day picked on the calendar opens 지난 날 보기 at that day (the calendar is always beside it). */
export function opensPastView(date: string, today: string, layout: PreviewLayout): boolean {
  return layout !== 'phone' && date < today;
}
/**
 * V12-D5: the PC folder page's calendar shows only that folder's tasks; its "이 폴더 기간으로" goes to this month when
 * the folder has a task in it, else to its next open task, else to its last dated task (a finished folder's end).
 */
export function folderHomeDay(tasks: readonly { do_date: string | null; status: string }[], today: string): string {
  const dated = tasks.filter(t => t.do_date).map(t => ({ date: t.do_date!, open: t.status === 'open' }));
  if (!dated.length || dated.some(t => t.date.slice(0, 7) === today.slice(0, 7))) return today;
  const next = dated.filter(t => t.open && t.date >= today).map(t => t.date).sort()[0];
  return next ?? dated.map(t => t.date).sort().at(-1)!;
}

/**
 * A day picked on the calendar (V10-11): a day from today on with nothing in it gets a temporary header and a write
 * line in the list; it goes away again if nothing is written. Other days are only scrolled to.
 */
export function opensTempDay(date: string, today: string, hasContent: boolean): boolean {
  return date >= today && !hasContent;
}
/**
 * Showing a day in the today list (calendar pick, PC time grid '원래 줄로 가기'): an empty day from today on gets a
 * temporary write line; a day 8+ days ahead sits in a folded month bucket, which opens so its lines render
 * (Codex 11/30 FIX: a 12/14 block from 11/30 left the December bucket folded and the line was never found).
 */
export function showDayPlan(date: string, today: string, hasContent: boolean): { write: boolean; openBucket: string | null } {
  return { write: opensTempDay(date, today, hasContent), openBucket: date >= addDays(today, 8) ? date.slice(0, 7) + '-01' : null };
}

export type Box = { top: number; bottom: number; left: number; right: number };
export type PopoverPlace = { top: number; left: number; width: number; maxHeight: number; side: 'below' | 'above' };
/**
 * The ⋯ menu on a wide screen (V10-9): a popover right under its row, inside the row's own column, never over the other
 * column. It is right-aligned under the row's ⋯. It goes above the row only when it does not fit below and does fit
 * above; when neither fits it is held inside the column (and scrolls).
 */
export function placePopover(row: Box, column: Box, viewHeight: number, height: number,
  o: { gap?: number; pad?: number; maxWidth?: number; preferBelow?: boolean } = {}): PopoverPlace {
  const gap = o.gap ?? 6, pad = o.pad ?? 12, maxWidth = o.maxWidth ?? 420;
  const minX = column.left + pad, maxX = column.right - pad;
  const width = Math.max(0, Math.min(maxWidth, maxX - minX));
  const left = Math.min(Math.max(Math.min(row.right, maxX) - width, minX), maxX - width);
  const lo = Math.max(column.top, 0) + pad, hi = Math.min(column.bottom, viewHeight) - pad;
  const maxHeight = Math.max(0, hi - lo);
  const below = row.bottom + gap;
  if (below + height <= hi) return { top: below, left, width, maxHeight, side: 'below' };
  // A PC folder menu already scrolls. Leave the selected and preceding rows visible when the
  // space below can show the heading and the first actions. Near the bottom keep the usual flip.
  if (o.preferBelow && below >= lo && hi - below >= 240)
    return { top: below, left, width, maxHeight: hi - below, side: 'below' };
  const above = row.top - gap - height;
  if (above >= lo) return { top: above, left, width, maxHeight, side: 'above' };
  return { top: Math.max(lo, hi - Math.min(height, maxHeight)), left, width, maxHeight, side: 'below' };
}

/**
 * V12-D5 (Codex P2 on 3489f442): the folder calendar's month is not empty while a week, month or year task of the folder
 * overlaps it, even with no day dots (the dots are only for day tasks).
 */
export function folderPeriodInMonth(tasks: readonly { folder_id: string | null; parent_id: string | null; deleted_at: string | null;
  do_unit: string; do_date: string | null }[], folderId: string, day: string): boolean {
  const start = day.slice(0, 8) + '01', end = endOfMonth(day);
  return tasks.some(t => !t.deleted_at && !t.parent_id && t.folder_id === folderId && t.do_unit !== 'day' && t.do_unit !== 'none' && !!t.do_date
    && t.do_date <= end && (periodEnd(t.do_unit as TuUnit, t.do_date) ?? t.do_date) >= start);
}
