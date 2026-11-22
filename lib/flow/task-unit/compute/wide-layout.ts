// today-v4 preview on wide screens (V10-8 ~ V10-11, Gemini 2차): tablet and PC behave the same. A left rail (PC: a side
// bar with folders), the list, and a right column that is the calendar until a task's 자세히 is chosen; [달력 | 자세히]
// switches between them and there is no close button. A tablet held sideways stays at two columns below 1280px.
export type PreviewLayout = 'phone' | 'tablet' | 'pc';
export const TABLET_MIN = 700, PC_MIN = 1280;
export function previewLayout(width: number): PreviewLayout {
  return width >= PC_MIN ? 'pc' : width >= TABLET_MIN ? 'tablet' : 'phone';
}

export type SideView = 'calendar' | 'detail';
/** The right column shows on 오늘 (and 폴더 on PC), and on any tab while a task's 자세히 is open. Never on a phone. */
export function sideShown(layout: PreviewLayout, tab: 'today' | 'calendar' | 'folders', detail: string | null): boolean {
  if (layout === 'phone') return false;
  return tab === 'today' || layout === 'pc' && tab === 'folders' || !!detail;
}
/** 자세히 only when it was asked for and a task is chosen; the calendar otherwise. */
export function sideView(asked: SideView, detail: string | null): SideView {
  return asked === 'detail' && detail ? 'detail' : 'calendar';
}

/**
 * A day picked on the calendar (V10-11): a day from today on with nothing in it gets a temporary header and a write
 * line in the list; it goes away again if nothing is written. Other days are only scrolled to.
 */
export function opensTempDay(date: string, today: string, hasContent: boolean): boolean {
  return date >= today && !hasContent;
}

export type Box = { top: number; bottom: number; left: number; right: number };
export type PopoverPlace = { top: number; left: number; width: number; maxHeight: number; side: 'below' | 'above' };
/**
 * The ⋯ menu on a wide screen (V10-9): a popover right under its row, inside the row's own column, never over the other
 * column. It is right-aligned under the row's ⋯. It goes above the row only when it does not fit below and does fit
 * above; when neither fits it is held inside the column (and scrolls).
 */
export function placePopover(row: Box, column: Box, viewHeight: number, height: number,
  o: { gap?: number; pad?: number; maxWidth?: number } = {}): PopoverPlace {
  const gap = o.gap ?? 6, pad = o.pad ?? 12, maxWidth = o.maxWidth ?? 420;
  const minX = column.left + pad, maxX = column.right - pad;
  const width = Math.max(0, Math.min(maxWidth, maxX - minX));
  const left = Math.min(Math.max(Math.min(row.right, maxX) - width, minX), maxX - width);
  const lo = Math.max(column.top, 0) + pad, hi = Math.min(column.bottom, viewHeight) - pad;
  const maxHeight = Math.max(0, hi - lo);
  const below = row.bottom + gap;
  if (below + height <= hi) return { top: below, left, width, maxHeight, side: 'below' };
  const above = row.top - gap - height;
  if (above >= lo) return { top: above, left, width, maxHeight, side: 'above' };
  return { top: Math.max(lo, hi - Math.min(height, maxHeight)), left, width, maxHeight, side: 'below' };
}
