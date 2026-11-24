// 원하는 줄에 쓰기 v3.3 (11/24 21:0x 확정; brief WRITE-ANYWHERE-v3-NOTES §11, Gemini 21:2x 점검): where a tap between
// lines writes. Pure: the today screen measures its lines (glyph boxes, bundle ends, folder heads) and asks this.
//   - On a title's lines (±4px) it is the title: editing, as now.
//   - A task with its memo and sub-tasks is one bundle. Between a bundle's end and the next task's title: "+ 새 할 일".
//   - Between two sub-task lines: "+ 하위 할 일". Between a task and its first sub-task: nothing.
//   - Below a folder's last bundle, the upper half of the next folder's head, and below the day's last folder: the folder
//     boundary — [{폴더}에 할 일] [새 폴더] [폴더 없이 할 일]. Above everything (the date head, above the first line): the top.

/** A line on screen, in order: a task (root) or a sub-task, its title's glyph box (already widened by ±4px). */
export type WaLine = { id: string; parent: string | null; folder: string | null; glyphTop: number; glyphBottom: number;
  /** A task's bundle end: the bottom of its title, memo, notes and sub-tasks (whichever is lowest). */
  contentBottom?: number };
/** A folder's head on screen (its title row), in order. */
export type WaFolder = { id: string; headTop: number; headBottom: number };
/** `headBottom`: the bottom of the day's own date head; a tap above it (rows over the list) is not the top. */
export type WaLayout = { lines: readonly WaLine[]; folders: readonly WaFolder[]; headBottom?: number };
export type WaHit =
  | { kind: 'title'; id: string }
  | { kind: 'task'; after: string; y: number }
  | { kind: 'sub'; after: string; y: number }
  | { kind: 'folder-end'; folder: string; after: string | null; y: number }
  | { kind: 'top'; y: number };

/** What a tap at `y` means, or null (nothing: between a task and its first sub-task, inside a memo, outside the day). */
export function waHit(layout: WaLayout, y: number): WaHit | null {
  const lines = layout.lines;
  const on = lines.find(l => y >= l.glyphTop && y <= l.glyphBottom);
  if (on) return { kind: 'title', id: on.id };
  const roots = lines.filter(l => !l.parent);
  const lastOf = (folder: string) => [...roots].reverse().find(r => r.folder === folder)?.id ?? null;
  // A folder head: its upper half belongs to the boundary above it, its lower half to its own folder's end.
  const head = layout.folders.find(f => y >= f.headTop && y <= f.headBottom);
  if (head) {
    const i = layout.folders.indexOf(head), upper = y < (head.headTop + head.headBottom) / 2;
    if (!upper) return { kind: 'folder-end', folder: head.id, after: lastOf(head.id), y: head.headBottom };
    const before = i > 0 ? layout.folders[i - 1] : null;
    if (before) return { kind: 'folder-end', folder: before.id, after: lastOf(before.id), y: head.headTop };
    const unfiled = [...roots].reverse().find(r => !r.folder);
    return unfiled ? { kind: 'task', after: unfiled.id, y: head.headTop } : { kind: 'top', y: head.headTop };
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
  // Between a bundle's end and the next task (or folder head) below it.
  for (let i = 0; i < roots.length; i++) {
    const r = roots[i], end = Math.max(r.glyphBottom, r.contentBottom ?? r.glyphBottom), next = roots[i + 1];
    const nextHead = layout.folders.find(f => f.headTop >= end);
    const limit = Math.min(next?.glyphTop ?? Infinity, nextHead?.headTop ?? Infinity);
    if (y < end || y >= limit) continue;
    const lastInFolder = !next || next.folder !== r.folder || (nextHead !== undefined && nextHead.headTop < (next?.glyphTop ?? Infinity));
    if (r.folder && lastInFolder) return { kind: 'folder-end', folder: r.folder, after: r.id, y: end };
    return { kind: 'task', after: r.id, y: end };
  }
  return null;
}
/** The first-time guide, one line (Gemini web review of the built screens 11/25, chosen by the orchestrator). */
export const WA_GUIDE = '할 일 사이를 누르면 그 자리에 바로 써요';
