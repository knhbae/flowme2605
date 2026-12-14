'use client';
// 원하는 줄에 쓰기 v3.3 (11/24 21:0x 확정): a tap between lines writes there. Brief WRITE-ANYWHERE-v3-NOTES §11; mockup
// style-mockup/write-anywhere-v3.html; Gemini 21:2x check (GEMINI-REVIEW-WRITE-ANYWHERE-V33): a title takes focus only from
// a tap on its lines (±4px), so a tap in a gap never brings the keyboard up first; the new line is mounted and focused inside
// the tap (flushSync); while a popup is open the first tap elsewhere only closes it; the new folder name keeps a Korean
// composition's Enter and a second Enter out. Preview accounts only (loaded with the today-v4 parts), one click listener on
// the day list. Gemini Neon's review of 4085914e (agy-research/review-4085914e, 11/24 23:xx) is answered in the int-h report.
// 폴더 고르기 v1 (12/1): the choices are the shared 칩 줄 — [기본값 ✓] [최근 3] [폴더 없음] [찾기…]; a folder's own box ends
// with that folder as the default, a date head (and the empty day's start line) with 폴더 없음 (plan §3). '새 폴더' moved into
// the 찾기 창 (결정 3), which opens in this popup; its composing Esc and Enter are held (the 11/27 P1 of the old name field).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import { placeWritePop, primaryChoiceHint, waHit, type WaHit, type WaLayout, type WaLine } from '../../../../lib/flow/task-unit/compute/write-anywhere';
import { insertLineBelow } from '../line/TuLineList';
import { chipsFor, FolderChipRow, FolderFind } from '../line/FolderPicker';
import { defaultFolder, imeHoldsKey } from '../../../../lib/flow/task-unit/compute/folder-picker';
import { pendingFolder } from '../line/line-return';
import { snack } from './preview-context';
import { sheetTakesTap } from './SheetShell';
import s from './write-anywhere.module.css';
// The popup is in a portal on <body>: it takes today-v4's colour tokens (dark mode too) from their own class (Codex 12/1).
import v4 from './TuTodayV4.module.css';

/** A title field's full box on screen (including its top timed-header wrapper, capped at the textarea bottom). */
export function glyphBox(field: HTMLTextAreaElement): { top: number; bottom: number } {
  const r = field.getBoundingClientRect();
  const col = typeof field.closest === 'function' ? field.closest<HTMLElement>('[data-v4-title-col]') : null;
  if (col && typeof col.getBoundingClientRect === 'function') {
    const cr = col.getBoundingClientRect();
    if (cr.height) return { top: Math.min(r.top, cr.top), bottom: r.bottom };
  }
  return { top: r.top, bottom: r.bottom };
}

/**
 * 반복 줄 사이 빈틈 (11/27 feedback, Phone QA trace: only a 10px band between repeat rows vs 24px between task rows): a repeat
 * title edits only on its text lines ±4px (brief §11.2). Its own top/bottom padding (12px each on an untimed row, 10px under
 * a timed one) is part of the gap, so the band between two repeat rows is about as wide as between task rows. A timed row
 * keeps its header (time button) above the title as title.
 */
export function repeatTitleBox(field: HTMLTextAreaElement): { top: number; bottom: number } {
  const box = glyphBox(field);
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(field as Element) : null;
  const padTop = parseFloat(style?.paddingTop ?? '') || 0, padBottom = parseFloat(style?.paddingBottom ?? '') || 0;
  const r = field.getBoundingClientRect();
  const top = box.top < r.top ? box.top : Math.min(r.top + padTop - 4, r.bottom);
  const bottom = Math.max(r.bottom - padBottom + 4, top);
  return { top, bottom };
}

/** True when a touch tap outside a textarea's vertical box was snapped onto the textarea by browser touch adjustment. */
export function isFuzzedTextareaHit(field: HTMLTextAreaElement, clientY: number): boolean {
  const isTitle = field.hasAttribute('data-tu-title') || field.hasAttribute('data-v4-repeat-title');
  const box = field.hasAttribute('data-v4-repeat-title') ? repeatTitleBox(field) : isTitle ? glyphBox(field) : field.getBoundingClientRect();
  return clientY < box.top || clientY > box.bottom;
}

const WA_SKIP_SELECTOR = 'button:not([data-v4-repeat-band]), a, input, select, textarea, label, [role="switch"], [data-tu-line-board], [data-wa-pop], [data-wa-guide], [data-v4-detail-page], [data-v4-ongoing-group], [data-v4-row="periods"]';
/** 머리 3단계 v2 (12/5): today's section also holds its done fold and the period fold row (with its own blocks); their rows are not today's gaps. */
const NOT_TODAY_ROWS = '[data-v4-today-done], [data-v4-row="periods"]';
/**
 * 12/8 Codex QA r2 P1: a tap inside a write line already open (its circle lets the tap through to its row, writeLineTap) is
 * no gap — the row hands it to its title, and the '+ 새 할 일' popup does not come back. Other lines keep their gaps.
 */
export function notAGap(t: Element): boolean {
  if (t.closest(WA_SKIP_SELECTOR)) return true;
  return t.closest('[data-tu-line]')?.querySelector<HTMLTextAreaElement>('textarea[data-tu-title]')?.dataset.tuBlank === 'true';
}

function isEditableNode(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (typeof HTMLTextAreaElement !== 'undefined' && node instanceof HTMLTextAreaElement) return true;
  if (typeof HTMLInputElement !== 'undefined' && node instanceof HTMLInputElement) return true;
  if (typeof HTMLSelectElement !== 'undefined' && node instanceof HTMLSelectElement) return true;
  const el = node as { tagName?: string; isContentEditable?: boolean; getAttribute?: (name: string) => string | null };
  const tag = el.tagName?.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.getAttribute === 'function') {
    const ce = el.getAttribute('contenteditable');
    if (ce === '' || ce === 'true') return true;
  }
  return false;
}

function isButtonNode(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (typeof HTMLButtonElement !== 'undefined' && node instanceof HTMLButtonElement) return true;
  return (node as { tagName?: string }).tagName?.toUpperCase() === 'BUTTON';
}

function isNodeInsidePop(node: unknown, popBox: HTMLElement | null): boolean {
  if (!node || typeof node !== 'object') return false;
  if (popBox && (node === popBox || (typeof popBox.contains === 'function' && popBox.contains(node as Node)))) return true;
  if (typeof (node as Element).closest === 'function' && (node as Element).closest('[data-wa-pop]')) return true;
  return false;
}
/** A repeat row's parts below its title that are still the row (a tap there is no gap). */
const REPEAT_ROW_PARTS = '[data-v4-record-meta], [data-v4-repeat-skip-meta], [data-v4-repeat-sub], [data-v4-done-note], ul, textarea[data-v4-repeat-memo]';
/** The day's lines (tasks and repeat rows) and folder heads as the hit test wants them. */
function measure(day: Element): WaLayout {
  const lines: WaLine[] = [];
  for (const el of day.querySelectorAll<HTMLElement>('[data-tu-line], [data-v4-repeat-row]')) {
    if (!el.getClientRects().length || el.closest(NOT_TODAY_ROWS)) continue;
    if (el.hasAttribute('data-v4-repeat-row')) {
      const field = el.querySelector<HTMLTextAreaElement>('textarea[data-v4-repeat-title]');
      if (!field) continue;
      const place = el.closest<HTMLElement>('[data-tu-place]'), g = repeatTitleBox(field);
      let contentBottom = g.bottom;
      // 12/9 P0-1: a skipped occurrence's '… · 이번은 안 함' line is the row's own text, not the gap under it.
      for (const part of el.querySelectorAll(REPEAT_ROW_PARTS)) {
        const pr = part.getBoundingClientRect();
        if (pr.height) contentBottom = Math.max(contentBottom, pr.bottom);
      }
      lines.push({
        id: 'repeat:' + (el.dataset.tuRepeat ?? '') + '|' + (el.dataset.tuOccDay ?? ''),
        parent: null,
        folder: place?.dataset.tuFolderId || null,
        glyphTop: g.top,
        glyphBottom: g.bottom,
        contentBottom,
        repeat: true,
      });
      continue;
    }
    const field = el.querySelector<HTMLTextAreaElement>('textarea[data-tu-title]');
    if (!field || field.dataset.tuBlank === 'true') continue;
    const place = el.closest<HTMLElement>('[data-tu-place]'), g = glyphBox(field);
    let contentBottom = g.bottom;
    const memo = el.querySelector('textarea[aria-label="메모"]');
    if (memo) contentBottom = Math.max(contentBottom, memo.getBoundingClientRect().bottom);
    // The notes after a task's line (moved from, 저장 못 함, 55% · 4일째 …) belong to its bundle; repeat rows and sub-tasks do not.
    for (let n = el.nextElementSibling; n && !n.matches('[data-tu-line], [data-v4-repeat-row], [data-tu-repeat], section'); n = n.nextElementSibling)
      if (!n.hasAttribute('data-tu-place')) contentBottom = Math.max(contentBottom, n.getBoundingClientRect().bottom);
    lines.push({ id: field.dataset.tuTitle!, standalone: !!el.closest('[data-v4-subday-row]'), parent: place?.dataset.tuParentId || null, folder: place?.dataset.tuFolderId || null,
      glyphTop: g.top, glyphBottom: g.bottom, contentBottom });
  }
  // A bundle ends below its last sub-task's memo too (Gemini review P2-10).
  for (const root of lines) if (!root.parent && !root.repeat) for (const sub of lines) if (sub.parent === root.id)
    root.contentBottom = Math.max(root.contentBottom ?? 0, sub.contentBottom ?? sub.glyphBottom);
  const folders = [...day.querySelectorAll<HTMLElement>('section[data-tu-folder]')].map(section => {
    const head = section.querySelector('[data-tu-folder-target]');
    const visible = head?.getClientRects().length;
    const r = (visible ? head! : section).getBoundingClientRect();
    return { id: section.dataset.tuFolder!, headTop: r.top, headBottom: visible ? r.bottom : r.top };
  });
  const repeatBands = [...day.querySelectorAll<HTMLElement>('[data-v4-repeat-band]')].flatMap(el => {
    if (!el.getClientRects().length || el.closest(NOT_TODAY_ROWS)) return [];
    const r = el.getBoundingClientRect();
    if (!r.height) return [];
    return [{ folder: el.dataset.v4RepeatBandFolder || null, top: r.top, bottom: r.bottom }];
  });
  const head = day.querySelector(':scope > h2');
  return { lines, folders, headBottom: head?.getBoundingClientRect().bottom, repeatBands };
}

/**
 * The write line goes halfway between the ink of the rows around the gap (title glyphs, repeat rows,
 * progress/record meta, memos — never across them), and the popup attaches directly below the write line
 * (or directly above when there is no room below).
 */
type Row = { inkTop: number; inkBottom: number; boxTop: number; boxBottom: number };
function rowsOf(day: Element): Row[] {
  const rows: Row[] = [];
  const box = (el: Element) => { const r = el.getBoundingClientRect(); return { inkTop: r.top, inkBottom: r.bottom, boxTop: r.top, boxBottom: r.bottom }; };
  for (const el of day.querySelectorAll(':scope > h2, [data-wa-guide], [data-v4-ongoing-group], section[data-tu-folder] [data-tu-folder-target], [data-v4-unfiled-head], [data-v4-row="periods"], [data-v14-due-waiting], [data-v14-missed-repeats]')) {
    if (el.getClientRects().length) rows.push(box(el));
  }
  for (const el of day.querySelectorAll<HTMLElement>('[data-tu-line], [data-v4-repeat-row]')) {
    if (!el.getClientRects().length || el.closest(NOT_TODAY_ROWS)) continue;
    if (el.hasAttribute('data-v4-repeat-row')) {
      const field = el.querySelector<HTMLTextAreaElement>('textarea[data-v4-repeat-title]');
      if (!field) continue;
      const g = glyphBox(field), r = el.getBoundingClientRect();
      let inkTop = g.top, inkBottom = g.bottom;
      for (const part of el.querySelectorAll('[data-v4-time-above], [data-row-when], ' + REPEAT_ROW_PARTS)) {
        const p = part.getBoundingClientRect();
        if (p.height) { inkTop = Math.min(inkTop, p.top); inkBottom = Math.max(inkBottom, p.bottom); }
      }
      rows.push({ inkTop, inkBottom, boxTop: r.top, boxBottom: r.bottom });
      continue;
    }
    const field = el.querySelector<HTMLTextAreaElement>('textarea[data-tu-title]');
    if (!field || field.dataset.tuBlank === 'true') continue;
    const g = glyphBox(field), r = el.getBoundingClientRect();
    let inkTop = g.top, inkBottom = g.bottom;
    for (const part of el.querySelectorAll('[data-record-chip], [data-v4-time-above], [data-row-when], textarea[aria-label="메모"]')) {
      const p = part.getBoundingClientRect();
      if (p.height) { inkTop = Math.min(inkTop, p.top); inkBottom = Math.max(inkBottom, p.bottom); }
    }
    for (let n = el.nextElementSibling; n && !n.matches('[data-tu-line], [data-v4-repeat-row], [data-tu-repeat], section'); n = n.nextElementSibling) {
      if (n.hasAttribute('data-tu-place')) continue;
      const p = n.getBoundingClientRect();
      if (p.height) inkBottom = Math.max(inkBottom, p.bottom);
    }
    rows.push({ inkTop, inkBottom, boxTop: r.top, boxBottom: r.bottom });
  }
  return rows.sort((a, b) => a.inkTop - b.inkTop);
}
/** Where the write line goes for a gap at `y`, with the popup attached directly below or above it. */
function gapAt(day: Element, y: number): { line: number; top: number; above: number } {
  const rows = rowsOf(day), prev = [...rows].reverse().find(r => r.inkBottom <= y), next = rows.find(r => r.inkTop >= y);
  const dayTop = day.getBoundingClientRect().top;
  const rawLine = prev && next
    ? (prev.inkBottom + next.inkTop) / 2
    : prev
      ? prev.inkBottom + 8
      : next
        ? Math.max(dayTop + 4, (dayTop + next.inkTop) / 2)
        : y;
  const line = Math.round(rawLine);
  return { line, top: line + 6, above: line - 6 };
}

/**
 * 새 줄 자리 (12/8, first user: "할일 입력 가능 줄이 짧아서 하위 할일입력으로 보이지 않을까함"): the write line starts where the
 * task it makes stands — its circle column (an empty dashed circle there) and its title column (the line and the text).
 * `circle`: the centre of that circle column; `text`: where the title starts.
 */
export type WaColumns = { circle: number; text: number };
/** A task row's (or a repeat row's) columns: its row's first cell (the circle or ring) and its title column. */
export function rowColumns(row: Element): WaColumns | null {
  const mark = row.children[0]?.children[0];
  const title = row.querySelector('[data-v4-title-col]') ?? row.querySelector('textarea');
  if (!mark || !title) return null;
  const m = mark.getBoundingClientRect(), t = title.getBoundingClientRect();
  if (!m.width || !t.width) return null;
  return { circle: Math.round(m.left + m.width / 2), text: Math.round(t.left) };
}
function taskRow(day: Element, id: string): Element | null {
  for (const el of day.querySelectorAll<HTMLElement>('[data-tu-line]')) if (el.dataset.tuLine === id && el.getClientRects().length) return el;
  return null;
}
/**
 * A top-level row (a task or a repeat row, not a line being written) of `folder` (null: no folder; undefined: any) in the day:
 * the last one at or above `y`, else the first. A folder with none shown takes any top-level row of the day.
 */
function rootRowNear(day: Element, folder: string | null | undefined, y: number): Element | null {
  const rows = [...day.querySelectorAll<HTMLElement>('[data-tu-line], [data-v4-repeat-row]')].filter(el => {
    if (!el.getClientRects().length || el.closest(NOT_TODAY_ROWS)) return false;
    if (!el.hasAttribute('data-tu-line')) return true;
    return !el.closest<HTMLElement>('[data-tu-place]')?.dataset.tuParentId && !el.querySelector('textarea[data-tu-blank="true"]');
  });
  const own = folder === undefined ? rows : rows.filter(el => (el.closest<HTMLElement>('[data-tu-place]')?.dataset.tuFolderId || null) === folder);
  const pool = own.length ? own : rows;
  return [...pool].reverse().find(el => el.getBoundingClientRect().top <= y) ?? pool[0] ?? null;
}
/**
 * The columns of the line a gap writes: a sub-task's line under that sub-task, a task's line (+ 새 할 일, a folder's own box)
 * under that task; otherwise (a folder's or the day's own line) a top-level row of that folder near the line.
 */
export function waColumns(day: Element, hit: WaHit, line: number): WaColumns | null {
  const after = hit.kind === 'task' || hit.kind === 'sub' || hit.kind === 'folder-end' ? hit.after : null;
  const folder = hit.kind === 'folder-end' || hit.kind === 'folder-task' ? hit.folder : hit.kind === 'top' ? null : undefined;
  const row = (after ? taskRow(day, after) : null) ?? rootRowNear(day, folder, line);
  return row ? rowColumns(row) : null;
}

/** The 칩 줄 of a gap: its order is made once (the chips do not move while they are pressed); `pick` writes in that folder. */
type Chips = { order: (string | null)[]; def: string | null; pick: (folder: string | null) => void; find: (seed: string) => void };
/**
 * `line`: the write line's y; `top`/`left`/`maxWidth`: computed attachment right below (or above) `line`.
 * `anchor`: the date head it belongs to; it follows that head when the list moves. `hold`: the new folder name
 * is being written — no timer, no closing on a scroll. `cols`: where the line's task stands (WaColumns; the list's
 * left + 22/44 when not known); `bare`: no circle of its own (the start line under it shows one).
 */
type Pop = { line: number; top: number; above: number; left?: number; maxWidth?: number; anchor?: HTMLElement; anchorAt?: number; grab?: boolean; hold?: boolean;
  cols?: WaColumns; bare?: boolean;
  side: 'above' | 'below'; plus?: { label: string; run: () => void }; chips?: Chips;
  find?: { def: string | null; seed: string; pick: (folder: string | null, made?: { opId: string }) => void } };
/** The top choices for a day (date head, start line, above everything), opened by V4Days. */
export const waTop: { open?: (day: string, anchor: HTMLElement) => void } = {};
export const GUIDE_KEY = 'flowme-write-anywhere-guide/1';

/**
 * The line and the buttons a tap between lines brings, for the day list under `root`. `writeNoFolder(day, anchor)` opens
 * the day's no-folder write line (V4Days.write).
 */
export function WriteAnywhere({ store, root, writeNoFolder, writeInFolder, onWrite }: {
  store: TuStore; root: () => HTMLElement | null; writeNoFolder: (day: string, anchor: HTMLElement | null) => void;
  /** A folder's own write line, its box shown while it is written (V4Days.writeIn): where the task shows once saved. */
  writeInFolder: (day: string, folder: string) => void;
  /** A write started from a gap (the first-time guide closes once that writing ends). */
  onWrite?: () => void;
}) {
  const [pop, setPop] = useState<Pop | null>(null);
  const popRef = useRef<Pop | null>(null);
  popRef.current = pop;
  const newFolderComposing = useRef(false);
  // When the 찾기 field's composition ended last (an Esc right after it is still the composition's, Safari).
  const findEndedAt = useRef(-1e9);
  const setNewFolderComposing = useCallback((composing: boolean) => {
    if (newFolderComposing.current && !composing) findEndedAt.current = Date.now();
    newFolderComposing.current = composing;
  }, []);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = () => { clearTimeout(timer.current); newFolderComposing.current = false; setPop(null); };
  // Where the list stood when the popup opened: only a real move closes it (a scroll event can land just after the tap).
  const openTop = useRef(0);
  const show = (next: Pop, ms: number) => {
    clearTimeout(timer.current); openTop.current = root()?.scrollTop ?? 0; setPop(next); timer.current = setTimeout(() => setPop(null), ms);
  };
  const folders = () => store.getFolders().filter(f => !f.deleted_at);
  const title = (id: string) => folders().find(f => f.id === id)?.title ?? '폴더';
  const dayOf = (el: Element | null) => el?.closest<HTMLElement>('section[data-tu-day]')?.dataset.tuDay ?? null;
  const go = (run: () => void) => { hide(); onWrite?.(); run(); };
  /**
   * 폴더 없이 할 일: the day's own no-folder write line (§11-3 "V4Days write와 같은 길"), which sits at the end of the day's
   * no-folder tasks, before the folder boxes — where the task shows once saved (총괄 11/25 on Gemini review P2-8).
   */
  function noFolder(day: string) {
    writeNoFolder('day/' + day, null);
    snack({ text: '폴더 없이 써요' });
  }
  /** A line in `folder` with no task of it to write under (only repeats, or the start line's recent folder): its own line. */
  function folderLine(folder: string, day: string) {
    writeInFolder('day/' + day, folder);
  }
  /**
   * 칩 줄 for a gap: `folder` is the box it ends (its default), null for a date head or the empty day's start line (폴더 없음;
   * the start line's old "최근 폴더" is now the first 최근 chip). A chip writes there: the box's own folder under its last
   * bundle (`after`), another folder on its own line, 폴더 없음 on the day's no-folder line.
   */
  function chipsAt(folder: string | null, after: string | null, day: string): Chips {
    const def = defaultFolder(folder ? { kind: 'folder-end', folder } : { kind: 'date-head' }, store.getFolders());
    const pick = (id: string | null) => go(() => {
      if (id === null) noFolder(day);
      else {
        const anchor = after && store.getTask(after);
        if (id !== def || !anchor || anchor.deleted_at || anchor.parent_id || anchor.folder_id !== id || !insertLineBelow(anchor.id)) folderLine(id, day);
      }
    });
    return { order: chipsFor(store.getFolders(), store.getTasks(), def), def, pick, find: seed => toFind(def, pick, seed) };
  }
  /**
   * [찾기…]: the 찾기 창 in this popup (no timer, no closing on a scroll while it is open). A new folder made there opens its
   * own line; left empty, the folder goes again (LineV21, as with the old [새 폴더]).
   */
  function toFind(def: string | null, pick: (id: string | null) => void, seed: string) {
    clearTimeout(timer.current);
    const findPick = (id: string | null, made?: { opId: string }) => {
      if (made && id) { pendingFolder.id = id; pendingFolder.created = true; pendingFolder.opId = made.opId; pendingFolder.at = Date.now(); }
      pick(id);
    };
    flushSync(() => setPop(p => p && { ...p, chips: undefined, plus: undefined, find: { def, seed, pick: findPick }, hold: true }));
  }
  function popFor(hit: WaHit, day: string, dayEl: Element, y: number): Pop | null {
    const gap = gapAt(dayEl, y);
    const at = { ...gap, cols: waColumns(dayEl, hit, gap.line) ?? undefined, side: 'below' as const, grab: true };
    if (hit.kind === 'task') return { ...at, plus: { label: '새 할 일', run: () => go(() => { insertLineBelow(hit.after); }) } };
    if (hit.kind === 'folder-task') return { ...at, plus: { label: '새 할 일', run: () => go(() => { if (hit.folder) folderLine(hit.folder, day); else noFolder(day); }) } };
    if (hit.kind === 'sub') return { ...at, plus: { label: '하위 할 일', run: () => go(() => { insertLineBelow(hit.after); }) } };
    if (hit.kind === 'folder-end') return { ...at, chips: chipsAt(hit.folder, hit.after, day) };
    if (hit.kind === 'top') return { ...at, chips: chipsAt(null, null, day) };
    return null;
  }
  useEffect(() => {
    waTop.open = (day, anchor) => {
      const dayEl = anchor.closest('section[data-tu-day]'), view = root();
      // A line being written elsewhere ends first (its composition is kept on that line), and the choices take the focus:
      // the next key must not go on into that line (imefocus), and the keyboard waits for a choice.
      const prior = document.activeElement;
      if (prior instanceof HTMLTextAreaElement && view?.contains(prior)) prior.blur();
      // That ending can move the list under the finger: a head pushed off the list comes back first.
      let r = anchor.getBoundingClientRect();
      const top = view?.getBoundingClientRect().top ?? 0;
      if (view && (r.bottom < top + 4 || r.top > window.innerHeight - 4)) { view.scrollTop += r.top - top - 8; r = anchor.getBoundingClientRect(); }
      const headBottom = (anchor.closest('h2') ?? anchor).getBoundingClientRect().bottom;
      const start = anchor.hasAttribute('data-wa-start');
      const at = dayEl && !start
        ? gapAt(dayEl, headBottom + 1)
        : { line: Math.round(r.bottom + 2), top: Math.round(r.bottom + 8), above: Math.round(r.top - 6) };
      // The empty day's start line shows its own dashed circle: the line under it starts at its words.
      const ring = start && typeof anchor.querySelector === 'function' ? anchor.querySelector('span')?.getBoundingClientRect() : undefined;
      const cols = dayEl && !start ? waColumns(dayEl, { kind: 'top', y: at.line }, at.line)
        : ring?.width ? { circle: Math.round(ring.left + ring.width / 2), text: Math.round(ring.right + 8) } : null;
      show({ ...at, cols: cols ?? undefined, bare: start, anchor, anchorAt: r.bottom, grab: true, side: 'below', chips: chipsAt(null, null, day) }, 6000);
    };
    return () => { waTop.open = undefined; };
  });
  useEffect(() => {
    const el = root();
    if (!el) return;
    // Gemini 21:2x: wider folder bands (the bottom inside a folder box, under a bundle's memo) while this is on.
    el.classList.add(s.on);
    let closing = false, downY = 0, downAt = -1e9;
    let fuzzed: { field: HTMLTextAreaElement; x: number; y: number; hit: Element | null; at: number } | null = null;
    // Gemini 21:2x: a tap outside an open popup only closes it — its pointerdown, touchstart and click go no further (no
    // focus, long press, swipe or drag under it; Gemini review P1-5). Title and memo fields (including their padding) are
    // never blocked: tapping anywhere inside them focuses and edits that line.
    // On mobile touch, Chromium's touch adjustment can snap a tap in a gap/band onto an adjacent textarea; detect when the
    // original pointerdown coordinate falls outside the textarea's vertical box so focus is suppressed and the gap opens.
    const down = (e: PointerEvent) => {
      // A closing press that brought no click (a drag, a press the browser kept) must not eat the next tap's click.
      closing = false; downY = e.clientY; downAt = e.timeStamp; fuzzed = null;
      const t = e.target instanceof Element ? e.target : null;
      if (popRef.current && !t?.closest('[data-wa-pop]')) { closing = true; e.preventDefault(); e.stopPropagation(); hide(); return; }
      if (!store.readOnly && t instanceof HTMLTextAreaElement && el.contains(t) && isFuzzedTextareaHit(t, e.clientY)) {
        const hit = typeof document !== 'undefined' && typeof document.elementFromPoint === 'function'
          ? document.elementFromPoint(e.clientX, e.clientY)
          : null;
        // A repeat title's own padding is gap too (repeatTitleBox): the point is on the field itself, so the row stands in.
        const gapHit = hit === t ? t.closest('[data-v4-repeat-row]') : hit;
        if (!gapHit || (el.contains(gapHit) && !notAGap(gapHit))) {
          fuzzed = { field: t, x: e.clientX, y: e.clientY, hit: gapHit, at: e.timeStamp };
        }
      }
    };
    const move = (e: PointerEvent) => {
      if (fuzzed && Math.hypot(e.clientX - fuzzed.x, e.clientY - fuzzed.y) > 10) fuzzed = null;
    };
    const cancel = () => { fuzzed = null; };
    const mouseDown = (e: MouseEvent) => {
      if (fuzzed && e.target === fuzzed.field && e.timeStamp - fuzzed.at < 1000) e.preventDefault();
    };
    const touch = (e: TouchEvent) => { if (closing) e.stopPropagation(); };
    // Esc closes the popup (never during IME composition).
    // Enter and Arrow keys are handled ONLY when focus is inside the popup; keys on another input/line pass through untouched.
    const key = (e: KeyboardEvent) => {
      const p = popRef.current;
      if (!p) return;
      if (e.key === 'Escape') {
        // The 찾기 field's composition (and an Esc right after it ended) keeps the popup (11/27 P1).
        if (imeHoldsKey(e, newFolderComposing.current, findEndedAt.current, Date.now())) return;
        e.preventDefault();
        e.stopPropagation();
        hide();
        return;
      }
      if (p.find || isImeComposing(e, false)) return;
      const active = document.activeElement;
      if (!isNodeInsidePop(active, box.current)) return;
      if (e.target && !isNodeInsidePop(e.target, box.current)) return;
      if (e.key === 'Enter') {
        if (isButtonNode(e.target) || isButtonNode(active)) return;
        const chips = p.chips, primary = chips ? () => chips.pick(chips.def) : p.plus?.run;
        if (!primary) return;
        e.preventDefault();
        e.stopPropagation();
        primary();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        const buttons = box.current && typeof box.current.querySelectorAll === 'function'
          ? [...box.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
          : [];
        if (!buttons.length) return;
        const idx = buttons.indexOf(active as HTMLButtonElement);
        const dir = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1;
        const nextIdx = idx < 0 ? (dir > 0 ? 0 : buttons.length - 1) : (idx + dir + buttons.length) % buttons.length;
        e.preventDefault();
        e.stopPropagation();
        buttons[nextIdx]?.focus({ preventScroll: true });
      }
    };
    // Close the choice popup whenever focus moves to another editable field outside the popup.
    const onFocusIn = (e: FocusEvent) => {
      if (fuzzed && e.target === fuzzed.field && e.timeStamp - fuzzed.at < 1000) {
        fuzzed.field.blur();
        return;
      }
      if (!popRef.current) return;
      const target = e.target ?? document.activeElement;
      if (!target || isNodeInsidePop(target, box.current)) return;
      if (isEditableNode(target)) hide();
    };
    const swallow = (e: MouseEvent) => { if (!closing) return; closing = false; e.preventDefault(); e.stopImmediatePropagation(); };
    const click = (e: MouseEvent) => {
      const activeFuzzed = fuzzed && e.target === fuzzed.field && e.timeStamp - fuzzed.at < 1000 ? fuzzed : null;
      fuzzed = null;
      if (activeFuzzed && document.activeElement === activeFuzzed.field) activeFuzzed.field.blur();
      const t = activeFuzzed
        ? (activeFuzzed.hit ?? activeFuzzed.field.closest('section[data-tu-day]'))
        : (e.target instanceof Element ? e.target : null);
      if (e.defaultPrevented || store.readOnly) return;
      if (!t || notAGap(t) || sheetTakesTap(t)) return;
      if (t instanceof HTMLTextAreaElement) return;
      const band = t.closest<HTMLElement>('[data-v4-repeat-band]');
      const bandDay = band && dayOf(band);
      if (band && bandDay) {
        // The band names its destination, including for a click without pointer coordinates.
        const folder = band.dataset.v4RepeatBandFolder;
        go(() => {
          if (folder) folderLine(folder, bandDay);
          else writeNoFolder('day/' + bandDay, null);
        });
        return;
      }
      const y = activeFuzzed ? activeFuzzed.y : (e.timeStamp - downAt < 1000 ? downY : e.clientY);
      // Clicking the title column wrapper (e.g. timed row top padding or left/right margin of title) edits that line,
      // while space below the title textarea's bottom falls through as a write-anywhere gap.
      const titleCol = t.closest<HTMLElement>('[data-v4-title-col]');
      if (titleCol) {
        const field = titleCol.querySelector<HTMLTextAreaElement>('textarea');
        if (field && y <= field.getBoundingClientRect().bottom) {
          if (!field.readOnly) field.focus({ preventScroll: true });
          return;
        }
      }
      let dayEl = t.closest('section[data-tu-day]');
      let day = dayOf(t);
      // A tap in the gap between the top date head and the first folder head can hit the scroller itself.
      if ((!dayEl || !day) && t === el) {
        const firstDay = el.querySelector<HTMLElement>('section[data-tu-day]');
        if (firstDay?.dataset.tuDay && firstDay.dataset.tuDay !== 'none') {
          const r = firstDay.getBoundingClientRect();
          if (y >= el.getBoundingClientRect().top && y <= r.bottom) {
            dayEl = firstDay;
            day = firstDay.dataset.tuDay;
          }
        }
      }
      if (!dayEl || !day) return;
      const hit = waHit(measure(dayEl), y);
      if (!hit || hit.kind === 'title') return;
      const next = popFor(hit, day, dayEl, y);
      if (next) show(next, next.plus ? 4000 : 6000);
    };
    const scrolled = () => {
      const p = popRef.current;
      if (!p || p.hold) return;
      if (p.anchor?.isConnected) {
        const r = p.anchor.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight) { hide(); return; }
        const d = r.bottom - (p.anchorAt ?? r.bottom);
        if (Math.abs(d) >= 1) setPop(q => q && { ...q, line: q.line + d, top: q.top + d, above: q.above + d, anchorAt: r.bottom });
        return;
      }
      if (Math.abs(el.scrollTop - openTop.current) > 24) hide();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, { capture: true, passive: true });
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('mousedown', mouseDown, true);
    window.addEventListener('touchstart', touch, { capture: true, passive: true });
    window.addEventListener('click', swallow, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('focusin', onFocusIn, true);
    el.addEventListener('click', click);
    el.addEventListener('scroll', scrolled, { passive: true });
    return () => { el.classList.remove(s.on); window.removeEventListener('pointerdown', down, true); window.removeEventListener('pointermove', move, true); window.removeEventListener('pointercancel', cancel, true); window.removeEventListener('mousedown', mouseDown, true); window.removeEventListener('touchstart', touch, true);
      window.removeEventListener('click', swallow, true); window.removeEventListener('keydown', key, true); window.removeEventListener('focusin', onFocusIn, true); el.removeEventListener('click', click); el.removeEventListener('scroll', scrolled); };
  }, [root, store]);
  // Attach directly below the write line (or directly above when there is no room below), clamped on screen.
  // Re-runs when the keyboard or visualViewport moves (Gemini review P2-9).
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !pop) return;
    const vv = window.visualViewport;
    const fit = () => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const listRect = root()?.getBoundingClientRect();
      const placed = placeWritePop({
        lineY: pop.line,
        popWidth: r.width,
        popHeight: r.height,
        viewport: {
          top: vv?.offsetTop ?? 0,
          bottom: vv ? vv.offsetTop + vv.height : window.innerHeight,
          left: vv?.offsetLeft ?? 0,
          right: vv ? vv.offsetLeft + vv.width : window.innerWidth,
        },
        list: {
          left: listRect?.left ?? 0,
          right: listRect?.right ?? window.innerWidth,
        },
        anchorLeft: pop.cols?.text,
      });
      setPop(p => {
        if (!p) return p;
        if (p.side === placed.side && Math.abs(p.top - placed.top) < 1 && p.left === placed.left && p.maxWidth === placed.maxWidth) return p;
        return { ...p, side: placed.side, top: placed.top, left: placed.left, maxWidth: placed.maxWidth };
      });
    };
    fit();
    vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit);
    return () => { vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); };
  }, [pop, root]);
  // Hold focus inside the popup when opened, unless another editable field currently holds focus.
  useLayoutEffect(() => {
    const el = box.current;
    if (!pop?.grab || pop.find || !el) return;
    const active = document.activeElement;
    if (isNodeInsidePop(active, el) || isEditableNode(active)) return;
    el.focus({ preventScroll: true });
  }, [pop]);
  if (!pop || typeof document === 'undefined') return null;
  const list = root()?.getBoundingClientRect();
  const listLeft = list?.left ?? 0;
  const listRight = list?.right ?? window.innerWidth;
  // The line's task: a top-level one stands in the circle column of the tasks around it, a sub-task under its sub-tasks.
  const cols = pop.cols ?? { circle: listLeft + 22, text: listLeft + 44 };
  const popLeft = pop.left ?? Math.max(8, cols.text);
  const popMaxWidth = pop.maxWidth ?? Math.max(160, Math.min(312, Math.floor(listRight - listLeft - 16)));
  return createPortal(<div className={v4.root}><div className={s.layer} data-wa-pop="">
    {!pop.bare && <span className={s.ring} data-wa-ring="" aria-hidden="true" style={{ top: pop.line - 11, left: cols.circle - 11 }} />}
    <div className={s.line} data-wa-line="" style={{ top: pop.line - 1, left: cols.text, right: Math.max(0, window.innerWidth - listRight) + 16 }} />
    <div ref={box} tabIndex={-1} className={s.pop} data-wa-side={pop.side}
      style={{ top: pop.top, left: popLeft, maxWidth: popMaxWidth }}>
      {pop.plus && <button type="button" className={s.plus} data-wa-plus="" onClick={pop.plus.run}><span aria-hidden="true">+</span>{pop.plus.label}</button>}
      {pop.chips && <div className={s.chipMenu} role="group" aria-label="어디에 쓸까요">
        <div className={s.hint} data-wa-hint="">{primaryChoiceHint(pop.chips.def ? title(pop.chips.def) + '에 할 일' : '폴더 없이 할 일')}</div>
        <FolderChipRow folders={store.getFolders()} order={pop.chips.order} value={pop.chips.def} label="쓸 폴더" className={s.waChips}
          choose={pop.chips.pick} find={pop.chips.find} />
      </div>}
      {pop.find && <div className={s.waFind} data-wa-find="">
        <FolderFind mode="inline" folders={store.getFolders()} tasks={store.getTasks()} value={pop.find.def} title="어디에 쓸까요" store={store}
          seed={pop.find.seed} onComposingChange={setNewFolderComposing} close={hide} pick={pop.find.pick}
          // Left empty, a folder made here goes again with its line (LineV21), so the notice carries no 되돌리기 of its own.
          undoMade={false} />
      </div>}
    </div>
  </div></div>, document.body);
}

/**
 * next14c 2차 C (GEMINI-TASK-REVIEW-v2): the '할 일 사이를 누르면…' tip line was removed to keep Today uncluttered.
 * Export kept as a no-op stub for backwards compatibility with any external import.
 */
export function WriteGuide(_props: { show: boolean; writing: boolean; gapWrites: number }): ReactNode {
  return null;
}

/** An empty today: a faint start line under the head; a tap offers where to write (the top choices). */
export function StartLine({ onOpen }: { onOpen: (button: HTMLElement) => void }) {
  return <button type="button" className={s.start} data-wa-start="" onClick={e => onOpen(e.currentTarget)}>
    <span aria-hidden="true">+</span>오늘 할 일을 써 보세요</button>;
}
