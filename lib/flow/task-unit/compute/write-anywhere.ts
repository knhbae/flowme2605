// 원하는 줄에 쓰기 v3.3 (11/24 21:0x 확정; brief WRITE-ANYWHERE-v3-NOTES §11, Gemini 21:2x 점검): where a tap between
// lines writes. Pure: the today screen measures its lines (glyph boxes, bundle ends, folder heads) and asks this.
//   - On a title's lines (±4px) it is the title: editing, as now.
//   - A task with its memo and sub-tasks is one bundle. Between a bundle's end and the next task's title: "+ 새 할 일".
//   - Between two sub-task lines: "+ 하위 할 일". Between a task and its first sub-task: nothing.
//   - Below a folder's last bundle, the upper half of the next folder's head, and below the day's last folder: the folder
//     boundary — [{폴더}에 할 일] [새 폴더] [폴더 없이 할 일]. Above everything (the date head, above the first line): the top.

/** A line on screen, in order: a task (root), a sub-task, or a repeat row, its title field's full box (padding included). */
export type WaLine = { id: string; parent: string | null; folder: string | null; glyphTop: number; glyphBottom: number;
  /** A task's bundle end: the bottom of its title, memo, notes and sub-tasks (whichever is lowest). */
  contentBottom?: number;
  /** True for a repeat occurrence row (gaps between/below open a normal task in its folder). */
  repeat?: boolean };
/** A folder's head on screen (its title row), in order. */
export type WaFolder = { id: string; headTop: number; headBottom: number };
/** A dedicated write band below a repeat bundle (inside a folder or unfiled group). */
export type WaRepeatBand = { folder: string | null; top: number; bottom: number };
/** `headBottom`: the bottom of the day's own date head; a tap above it (rows over the list) is not the top. */
export type WaLayout = { lines: readonly WaLine[]; folders: readonly WaFolder[]; headBottom?: number; repeatBands?: readonly WaRepeatBand[] };
export type WaHit =
  | { kind: 'title'; id: string }
  | { kind: 'task'; after: string; y: number }
  | { kind: 'folder-task'; folder: string | null; y: number }
  | { kind: 'sub'; after: string; y: number }
  | { kind: 'folder-end'; folder: string; after: string | null; y: number }
  | { kind: 'top'; y: number };

/** What a tap at `y` means, or null (nothing: between a task and its first sub-task, inside a memo, outside the day). */
export function waHit(layout: WaLayout, y: number): WaHit | null {
  const lines = layout.lines;
  const on = lines.find(l => y >= l.glyphTop && y <= l.glyphBottom);
  if (on) return { kind: 'title', id: on.id };
  const roots = lines.filter(l => !l.parent);
  const repeatBand = layout.repeatBands?.find(b => y >= b.top && y <= b.bottom);
  if (repeatBand) {
    if (!repeatBand.folder) return { kind: 'folder-task', folder: null, y: repeatBand.top };
    const hasMoreInFolder = roots.some(r => r.folder === repeatBand.folder && r.glyphTop >= repeatBand.bottom);
    if (hasMoreInFolder) return { kind: 'folder-task', folder: repeatBand.folder, y: repeatBand.top };
    return { kind: 'folder-end', folder: repeatBand.folder, after: null, y: repeatBand.top };
  }
  const lastOf = (folder: string) => {
    const last = [...roots].reverse().find(r => r.folder === folder);
    return last && !last.repeat ? last.id : null;
  };
  // A folder head: its upper half belongs to the boundary above it, its lower half to its own folder's end.
  const head = layout.folders.find(f => y >= f.headTop && y <= f.headBottom);
  if (head) {
    const i = layout.folders.indexOf(head), upper = y < (head.headTop + head.headBottom) / 2;
    if (!upper) return { kind: 'folder-end', folder: head.id, after: lastOf(head.id), y: head.headBottom };
    const before = i > 0 ? layout.folders[i - 1] : null;
    if (before) return { kind: 'folder-end', folder: before.id, after: lastOf(before.id), y: head.headTop };
    const unfiled = [...roots].reverse().find(r => !r.folder && r.glyphBottom <= head.headTop);
    if (!unfiled) return { kind: 'top', y: head.headTop };
    return unfiled.repeat ? { kind: 'folder-task', folder: null, y: head.headTop } : { kind: 'task', after: unfiled.id, y: head.headTop };
  }
  // Sub-task lines of one task: between two of them, + 하위 할 일; between the task and its first, nothing.
  for (const root of roots) {
    const subs = lines.filter(l => l.parent === root.id);
    // A sub-task's memo belongs to it (Gemini review P2-10): the band starts below it.
    const end = (l: WaLine) => Math.max(l.glyphBottom, l.contentBottom ?? l.glyphBottom);
    if (!subs.length || y < root.glyphBottom || y > end(subs[subs.length - 1])) continue;
    if (y < subs[0].glyphTop) return null;
    for (let i = 0; i < subs.length - 1; i++) {
      if (y <= end(subs[i])) return null;
      if (y < subs[i + 1].glyphTop) return { kind: 'sub', after: subs[i].id, y: (end(subs[i]) + subs[i + 1].glyphTop) / 2 };
    }
  }
  const first = roots[0];
  const firstHead = layout.folders[0];
  const top = Math.min(first?.glyphTop ?? Infinity, firstHead?.headTop ?? Infinity);
  if (y < top) return layout.headBottom !== undefined && y < layout.headBottom ? null : { kind: 'top', y: top };
  // Between a bundle's end and the next task, repeat, or folder head below it.
  for (let i = 0; i < roots.length; i++) {
    const r = roots[i], end = Math.max(r.glyphBottom, r.contentBottom ?? r.glyphBottom), next = roots[i + 1];
    const nextHead = layout.folders.find(f => f.headTop >= end);
    const limit = Math.min(next?.glyphTop ?? Infinity, nextHead?.headTop ?? Infinity);
    if (y <= end || y >= limit) continue;
    const lastInFolder = !next || next.folder !== r.folder || (nextHead !== undefined && nextHead.headTop < (next?.glyphTop ?? Infinity));
    if (r.folder && lastInFolder) return { kind: 'folder-end', folder: r.folder, after: r.repeat ? null : r.id, y: end };
    if (r.repeat) return { kind: 'folder-task', folder: r.folder, y: end };
    return { kind: 'task', after: r.id, y: end };
  }
  // Empty folder body (below a folder head with no lines yet and before the next folder head).
  for (let i = 0; i < layout.folders.length; i++) {
    const f = layout.folders[i], nextHead = layout.folders[i + 1];
    if (y > f.headBottom && y < (nextHead?.headTop ?? Infinity) && !roots.some(r => r.folder === f.id)) {
      return { kind: 'folder-end', folder: f.id, after: null, y: f.headBottom };
    }
  }
  return null;
}

export type WaPopPlacementInput = {
  lineY: number;
  popWidth: number;
  popHeight: number;
  viewport: { top: number; bottom: number; left: number; right: number };
  list: { left: number; right: number };
  gap?: number;
  margin?: number;
};

export type WaPopPlacement = {
  side: 'below' | 'above';
  top: number;
  left: number;
  maxWidth: number;
};

/**
 * Places the write-anywhere choice popup directly below the write line (`lineY + gap`), flipping directly
 * above (`lineY - gap - popHeight`) when there is not enough room below. Aligns with the write line's left
 * inset (+44px) while staying clamped within the list and viewport.
 */
export function placeWritePop(input: WaPopPlacementInput): WaPopPlacement {
  const gap = input.gap ?? 6;
  const margin = input.margin ?? 8;
  const minTop = input.viewport.top + margin;
  const maxBottom = input.viewport.bottom - margin;
  const spaceBelow = maxBottom - (input.lineY + gap);
  const spaceAbove = (input.lineY - gap) - minTop;
  let side: 'below' | 'above';
  let top: number;
  if (input.popHeight <= spaceBelow || spaceBelow >= spaceAbove) {
    side = 'below';
    top = Math.max(minTop, Math.min(input.lineY + gap, maxBottom - input.popHeight));
  } else {
    side = 'above';
    top = Math.max(minTop, input.lineY - gap - input.popHeight);
  }
  const availLeft = Math.max(input.viewport.left + margin, input.list.left + margin);
  const availRight = Math.min(input.viewport.right - margin, input.list.right - margin);
  const maxWidth = Math.max(160, Math.min(312, Math.floor(availRight - availLeft)));
  const effWidth = Math.min(input.popWidth, maxWidth);
  const desiredLeft = input.list.left + 44;
  const left = Math.round(Math.max(availLeft, Math.min(desiredLeft, availRight - effWidth)));
  return { side, top: Math.round(top), left, maxWidth };
}

/** One-line hint describing the primary (default) action of a write-anywhere choice popup. */
export function primaryChoiceHint(label: string): string {
  return label + ' · Enter';
}

/**
 * The y a click on a repeat write band stands for: the press itself when it fell on the band, otherwise (a keyboard or
 * screen-reader activation, which brings no press) the band's middle, so the band always opens its own write line.
 */
export function bandTapY(band: { top: number; bottom: number }, pressY: number | null): number {
  return pressY !== null && pressY >= band.top && pressY <= band.bottom ? pressY : (band.top + band.bottom) / 2;
}

/** The first-time guide, one line (Gemini web review of the built screens 11/25, chosen by the orchestrator). */
export const WA_GUIDE = '할 일 사이를 누르면 그 자리에 바로 써요';
