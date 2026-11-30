'use client';
// 원하는 줄에 쓰기 v3.3 (11/24 21:0x 확정): a tap between lines writes there. Brief WRITE-ANYWHERE-v3-NOTES §11; mockup
// style-mockup/write-anywhere-v3.html; Gemini 21:2x check (GEMINI-REVIEW-WRITE-ANYWHERE-V33): a title takes focus only from
// a tap on its lines (±4px), so a tap in a gap never brings the keyboard up first; the new line is mounted and focused inside
// the tap (flushSync); while a popup is open the first tap elsewhere only closes it; the new folder name keeps a Korean
// composition's Enter and a second Enter out. Preview accounts only (loaded with the today-v4 parts), one click listener on
// the day list. Gemini Neon's review of 4085914e (agy-research/review-4085914e, 11/24 23:xx) is answered in the int-h report.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { keyBetween } from '../../../../lib/flow/task-unit/model/sort-key';
import { newFolderId, newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import { placeWritePop, primaryChoiceHint, WA_GUIDE, waHit, type WaHit, type WaLayout, type WaLine } from '../../../../lib/flow/task-unit/compute/write-anywhere';
import { insertLineBelow } from '../line/TuLineList';
import { normalizedFolder } from '../line/FolderSheet';
import { pendingFolder } from '../line/line-return';
import { snack } from './preview-context';
import s from './write-anywhere.module.css';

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

const WA_SKIP_SELECTOR = 'button:not([data-v4-repeat-band]), a, input, select, textarea, label, [role="switch"], [data-tu-line-board], [data-wa-pop], [data-wa-guide], [data-v4-detail-page]';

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
/** The day's lines (tasks and repeat rows) and folder heads as the hit test wants them. */
function measure(day: Element): WaLayout {
  const lines: WaLine[] = [];
  for (const el of day.querySelectorAll<HTMLElement>('[data-tu-line], [data-v4-repeat-row]')) {
    if (!el.getClientRects().length || el.closest('[data-v4-today-done]')) continue;
    if (el.hasAttribute('data-v4-repeat-row')) {
      const field = el.querySelector<HTMLTextAreaElement>('textarea[data-v4-repeat-title]');
      if (!field) continue;
      const place = el.closest<HTMLElement>('[data-tu-place]'), g = repeatTitleBox(field);
      let contentBottom = g.bottom;
      for (const part of el.querySelectorAll('[data-v4-record-meta], ul, textarea[data-v4-repeat-memo]')) {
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
    lines.push({ id: field.dataset.tuTitle!, parent: place?.dataset.tuParentId || null, folder: place?.dataset.tuFolderId || null,
      glyphTop: g.top, glyphBottom: g.bottom, contentBottom });
  }
  // A bundle ends below its last sub-task's memo too (Gemini review P2-10).
  for (const root of lines) if (!root.parent && !root.repeat) for (const sub of lines) if (sub.parent === root.id)
    root.contentBottom = Math.max(root.contentBottom ?? 0, sub.contentBottom ?? sub.glyphBottom);
  const folders = [...day.querySelectorAll<HTMLElement>('section[data-tu-folder]')].map(section => {
    const r = (section.querySelector('[data-tu-folder-target]') ?? section).getBoundingClientRect();
    return { id: section.dataset.tuFolder!, headTop: r.top, headBottom: r.bottom };
  });
  const repeatBands = [...day.querySelectorAll<HTMLElement>('[data-v4-repeat-band]')].flatMap(el => {
    if (!el.getClientRects().length || el.closest('[data-v4-today-done]')) return [];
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
  for (const el of day.querySelectorAll(':scope > h2, [data-wa-guide], section[data-tu-folder] [data-tu-folder-target], [data-v4-unfiled-head]')) {
    if (el.getClientRects().length) rows.push(box(el));
  }
  for (const el of day.querySelectorAll<HTMLElement>('[data-tu-line], [data-v4-repeat-row]')) {
    if (!el.getClientRects().length || el.closest('[data-v4-today-done]')) continue;
    if (el.hasAttribute('data-v4-repeat-row')) {
      const field = el.querySelector<HTMLTextAreaElement>('textarea[data-v4-repeat-title]');
      if (!field) continue;
      const g = glyphBox(field), r = el.getBoundingClientRect();
      let inkTop = g.top, inkBottom = g.bottom;
      for (const part of el.querySelectorAll('[data-v4-time-above], [data-v4-record-meta], ul, textarea[data-v4-repeat-memo]')) {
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
    for (const part of el.querySelectorAll('[data-record-chip], [data-v4-time-above], textarea[aria-label="메모"]')) {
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

type Choice = { label: string; run: () => void };
/**
 * `line`: the write line's y; `top`/`left`/`maxWidth`: computed attachment right below (or above) `line`.
 * `anchor`: the date head it belongs to; it follows that head when the list moves. `hold`: the new folder name
 * is being written — no timer, no closing on a scroll.
 */
type Pop = { line: number; top: number; above: number; left?: number; maxWidth?: number; anchor?: HTMLElement; anchorAt?: number; grab?: boolean; hold?: boolean;
  side: 'above' | 'below'; plus?: { label: string; run: () => void }; choices?: Choice[]; newFolder?: { day: string } };
/** The top choices for a day (date head, start line, above everything), opened by V4Days. */
export const waTop: { open?: (day: string, anchor: HTMLElement) => void } = {};
export const GUIDE_KEY = 'flowme-write-anywhere-guide/1';
const guideSeen = () => { try { return localStorage.getItem(GUIDE_KEY) === 'seen'; } catch { return true; } };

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
  const setNewFolderComposing = useCallback((composing: boolean) => { newFolderComposing.current = composing; }, []);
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
  /** [새 폴더]: the name field, mounted and focused inside this tap (the phone keyboard); no timer while it is written. */
  function toNewFolder(day: string) {
    clearTimeout(timer.current);
    flushSync(() => setPop(p => p && { ...p, choices: undefined, plus: undefined, newFolder: { day }, hold: true }));
    document.querySelector<HTMLInputElement>('[data-wa-new-folder] input')?.focus();
  }
  /** The folder of the task written last, for an empty day's start line (the mockup's "최근 폴더"). */
  function recentFolder(): string | null {
    const live = new Set(folders().map(f => f.id));
    let best: { id: string; at: string } | null = null;
    for (const t of store.getTasks()) {
      if (t.deleted_at || !t.folder_id || !live.has(t.folder_id)) continue;
      const at = String((t as { updated_at?: string }).updated_at ?? (t as { created_at?: string }).created_at ?? '');
      if (!best || at > best.at) best = { id: t.folder_id, at };
    }
    return best?.id ?? null;
  }
  function folderChoices(folder: string, after: string | null, day: string): Choice[] {
    return [
      { label: title(folder) + '에 할 일', run: () => go(() => { if (!after || !insertLineBelow(after)) folderLine(folder, day); }) },
      { label: '새 폴더', run: () => toNewFolder(day) },
      { label: '폴더 없이 할 일', run: () => go(() => noFolder(day)) },
    ];
  }
  /**
   * The top choices (a date head, above the first line): [폴더 없이 할 일] [새 폴더] only (Gemini 11/25 review, 총괄: the
   * line there is at the top, so "첫 폴더에 할 일" did not match it). An empty day's start line adds the recent folder (mockup).
   */
  function topChoices(day: string, startLine = false): Choice[] {
    const out: Choice[] = [{ label: '폴더 없이 할 일', run: () => go(() => noFolder(day)) }, { label: '새 폴더', run: () => toNewFolder(day) }];
    const recent = startLine ? recentFolder() : null;
    if (recent) out.push({ label: title(recent) + '에 할 일', run: () => go(() => folderLine(recent, day)) });
    return out;
  }
  function popFor(hit: WaHit, day: string, dayEl: Element, y: number): Pop | null {
    const at = { ...gapAt(dayEl, y), side: 'below' as const, grab: true };
    if (hit.kind === 'task') return { ...at, plus: { label: '새 할 일', run: () => go(() => { insertLineBelow(hit.after); }) } };
    if (hit.kind === 'folder-task') return { ...at, plus: { label: '새 할 일', run: () => go(() => { if (hit.folder) folderLine(hit.folder, day); else noFolder(day); }) } };
    if (hit.kind === 'sub') return { ...at, plus: { label: '하위 할 일', run: () => go(() => { insertLineBelow(hit.after); }) } };
    if (hit.kind === 'folder-end') return { ...at, choices: folderChoices(hit.folder, hit.after, day) };
    if (hit.kind === 'top') return { ...at, choices: topChoices(day) };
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
      const at = dayEl && !anchor.hasAttribute('data-wa-start')
        ? gapAt(dayEl, headBottom + 1)
        : { line: Math.round(r.bottom + 2), top: Math.round(r.bottom + 8), above: Math.round(r.top - 6) };
      show({ ...at, anchor, anchorAt: r.bottom, grab: true, side: 'below', choices: topChoices(day, anchor.hasAttribute('data-wa-start')) }, 6000);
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
        if (!gapHit || (el.contains(gapHit) && !gapHit.closest(WA_SKIP_SELECTOR))) {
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
        if (isImeComposing(e, newFolderComposing.current)) return;
        e.preventDefault();
        e.stopPropagation();
        hide();
        return;
      }
      if (p.newFolder || isImeComposing(e, false)) return;
      const active = document.activeElement;
      if (!isNodeInsidePop(active, box.current)) return;
      if (e.target && !isNodeInsidePop(e.target, box.current)) return;
      if (e.key === 'Enter') {
        if (isButtonNode(e.target) || isButtonNode(active)) return;
        const primary = p.choices?.[0] ?? p.plus;
        if (!primary) return;
        e.preventDefault();
        e.stopPropagation();
        primary.run();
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
      if (!t || t.closest(WA_SKIP_SELECTOR)) return;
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
    if (!pop?.grab || pop.newFolder || !el) return;
    const active = document.activeElement;
    if (isNodeInsidePop(active, el) || isEditableNode(active)) return;
    el.focus({ preventScroll: true });
  }, [pop]);
  if (!pop || typeof document === 'undefined') return null;
  const list = root()?.getBoundingClientRect();
  const listLeft = list?.left ?? 0;
  const listRight = list?.right ?? window.innerWidth;
  const popLeft = pop.left ?? Math.max(8, listLeft + 44);
  const popMaxWidth = pop.maxWidth ?? Math.max(160, Math.min(312, Math.floor(listRight - listLeft - 16)));
  return createPortal(<div className={s.layer} data-wa-pop="">
    <div className={s.line} data-wa-line="" style={{ top: pop.line - 1, left: listLeft + 44, right: Math.max(0, window.innerWidth - listRight) + 16 }} />
    <div ref={box} tabIndex={-1} className={s.pop} data-wa-side={pop.side}
      style={{ top: pop.top, left: popLeft, maxWidth: popMaxWidth }}>
      {pop.plus && <button type="button" className={s.plus} data-wa-plus="" onClick={pop.plus.run}><span aria-hidden="true">+</span>{pop.plus.label}</button>}
      {pop.choices && <div className={s.menu} role="group" aria-label="어디에 쓸까요">
        {pop.choices[0] && <div className={s.hint} data-wa-hint="">{primaryChoiceHint(pop.choices[0].label)}</div>}
        <div className={s.choiceGrid} data-wa-choices={pop.choices.length}>
          {pop.choices.map((c, i) =>
            <button type="button" key={c.label} className={i === 0 ? s.pri : s.sec} data-wa-choice={i} onClick={c.run}>{c.label}</button>)}
        </div>
      </div>}
      {pop.newFolder && <NewFolder store={store} day={pop.newFolder.day} onComposingChange={setNewFolderComposing} done={(folder, created, opId) => {
        hide(); onWrite?.();
        // The new folder's own line, in its box (where its first task shows); left empty, the folder goes again (LineV21).
        if (created) { pendingFolder.id = folder; pendingFolder.created = true; pendingFolder.opId = opId; pendingFolder.at = Date.now(); }
        writeInFolder('day/' + pop.newFolder!.day, folder);
      }} />}
    </div>
  </div>, document.body);
}

/**
 * [새 폴더]: its name, then the first task's line in it. The form's own submit (Enter, the keyboard's 완료) makes it, never
 * a Korean composition's Enter, and only once; the name is read from the field itself (a composition's last syllable can
 * reach the field just before). Gemini review P1-4.
 */
function NewFolder({ store, onComposingChange, done }: { store: TuStore; day: string; onComposingChange?: (composing: boolean) => void; done: (folder: string, created: boolean, opId: string) => void }) {
  const [name, setName] = useState('');
  const field = useRef<HTMLInputElement>(null), composing = useRef(false), sent = useRef(false);
  const pendingSubmit = useRef(false), latestValue = useRef('');
  useEffect(() => () => { pendingSubmit.current = false; composing.current = false; onComposingChange?.(false); }, [onComposingChange]);
  const submit = (rawValue?: string) => {
    if (composing.current) return;
    const title = (rawValue ?? field.current?.value ?? latestValue.current).normalize('NFC').trim().replace(/\s+/g, ' ');
    if (sent.current || !title || store.readOnly) return;
    sent.current = true;
    pendingSubmit.current = false;
    const folders = store.getFolders().filter(f => !f.deleted_at);
    const same = folders.find(f => normalizedFolder(f.title) === normalizedFolder(title));
    if (same) { done(same.id, false, ''); return; }
    const id = newFolderId(), opId = newOpId(), last = folders.reduce<string | null>((k, f) => k === null || k < f.sort_key ? f.sort_key : k, null);
    void store.commitOps([{ kind: 'folder.put', id, opId, at: Date.now(), row: { title, sort_key: keyBetween(last, null, store.deviceId.slice(-2)) ?? (last || 'U') } }]).catch(() => {});
    done(id, true, opId);
  };
  const onCreateClick = () => {
    if (composing.current) {
      pendingSubmit.current = true;
      if (field.current && typeof document !== 'undefined' && document.activeElement === field.current) field.current.blur();
      return;
    }
    submit();
  };
  return <form className={s.newFolder} data-wa-new-folder="" onSubmit={e => { e.preventDefault(); if (!composing.current) submit(); }}>
    <input ref={field} autoFocus aria-label="새 폴더 이름" placeholder="새 폴더 이름" maxLength={100} value={name} enterKeyHint="done"
      onChange={e => { latestValue.current = e.target.value; sent.current = false; setName(e.target.value); }}
      onCompositionStart={() => { composing.current = true; pendingSubmit.current = false; onComposingChange?.(true); }}
      onCompositionEnd={e => {
        composing.current = false;
        onComposingChange?.(false);
        const committed = e.currentTarget.value;
        latestValue.current = committed;
        setName(committed);
        if (pendingSubmit.current) {
          pendingSubmit.current = false;
          submit(committed);
        }
      }}
      onKeyDown={e => {
        if (isImeComposing(e, composing.current)) {
          if (e.key === 'Escape') pendingSubmit.current = false;
          if (e.key === 'Enter' || e.code === 'Enter') { e.preventDefault(); e.stopPropagation(); }
          return;
        }
      }} />
    <button type="button" onClick={onCreateClick} disabled={!name.trim()}>만들기</button>
  </form>;
}

/**
 * The first-time guide at the top of today (once per device): on a day with a task, not while something is being written
 * (an empty day's first task brings it once that writing ends). [알겠어요] closes it; a write started from a gap while it
 * shows closes it when that writing ends. `gapWrites` counts the gap writes (V4Days).
 */
export function WriteGuide({ show, writing, gapWrites }: { show: boolean; writing: boolean; gapWrites: number }): ReactNode {
  const [open, setOpen] = useState(() => !guideSeen());
  // It first shows only while nothing is written; once shown it stays through a write (closing it then would move lines).
  const [shown, setShown] = useState(false);
  useEffect(() => { if (open && show && !writing) setShown(true); }, [open, show, writing]);
  const close = () => { try { localStorage.setItem(GUIDE_KEY, 'seen'); } catch { /* storage off */ } setOpen(false); };
  // A gap write counts only if it started while the guide showed (not the empty day's first write, made before it showed),
  // and it closes the guide when that writing ends (the write starts a moment before its line takes focus).
  const seen = useRef(gapWrites), armed = useRef(false), wasWriting = useRef(writing);
  useEffect(() => {
    if (gapWrites !== seen.current) { seen.current = gapWrites; if (shown) armed.current = true; }
    if (wasWriting.current && !writing && armed.current && open) { armed.current = false; close(); }
    wasWriting.current = writing;
  }, [gapWrites, writing, shown, open]);
  if (!open || !shown || !show) return null;
  return <div className={s.guide} role="note" data-wa-guide=""><span>{WA_GUIDE}</span>
    <button type="button" onClick={close}>알겠어요</button></div>;
}

/** An empty today: a faint start line under the head; a tap offers where to write (the top choices). */
export function StartLine({ onOpen }: { onOpen: (button: HTMLElement) => void }) {
  return <button type="button" className={s.start} data-wa-start="" onClick={e => onOpen(e.currentTarget)}>
    <span aria-hidden="true">+</span>빈 곳을 눌러 할 일을 시작해요</button>;
}
