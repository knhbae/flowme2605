// 줄 쓰기 v2.1 (live feedback 11/24 19:2x): ↑ on the first row a line shows moves to the line above it on the screen, ↓ on
// its last row to the line below — tasks, sub-tasks, memos and the empty write line, across day blocks and folders.
// Folded groups are not rendered, so they are passed over. The caret lands nearest the same spot across (else at the
// end). Inside a line that wraps, ↑·↓ keep the browser's own move. Loaded with LineV21 (preview accounts only): it listens
// on the document itself, so the screens every account loads carry nothing for it.
import {
  adjacentIndexByOrder,
  compareNodeOrder,
  HEADER_BRIDGE_SELECTOR,
  LINE_FIELD_SELECTOR,
} from '../../../../lib/flow/task-unit/compute/keyboard-nav';
import { revealLine } from '../today/reveal';

/** A caret position: the row it is on (0 = first) and its distance from the field's left inner edge. */
export type Spot = { row: number; left: number };
type Box = { top: number; left: number; height: number };

/** Rows from each position's box, in order: a position whose middle sits below the current row's middle starts a new row. */
export function toSpots(boxes: readonly Box[]): Spot[] {
  let row = -1, mid = 0;
  return boxes.map(b => {
    const m = b.top + b.height / 2;
    if (row < 0 || m > mid + Math.max(1, b.height) / 2) { row++; mid = m; }
    return { row, left: b.left };
  });
}
/** Whether ↑ (or ↓) at `caret` leaves the field: the caret is on its first (or last) row. */
export function onEdge(spots: readonly Spot[], caret: number, up: boolean): boolean {
  const at = spots[Math.min(caret, spots.length - 1)];
  return up ? at.row === 0 : at.row === spots[spots.length - 1].row;
}
/** Where the caret lands in the line moved to: its last row (↑) or first row (↓), nearest `x`; the earlier on a tie. */
export function landing(spots: readonly Spot[], x: number, up: boolean): number {
  const row = up ? spots[spots.length - 1].row : 0;
  let best = 0, gap = Infinity;
  spots.forEach((s, i) => { if (s.row !== row) return; const d = Math.abs(s.left - x); if (d < gap) { gap = d; best = i; } });
  return best;
}

const STYLE = ['font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant', 'font-kerning',
  'font-feature-settings', 'letter-spacing', 'word-spacing', 'line-height', 'text-indent', 'text-transform', 'tab-size',
  'overflow-wrap', 'word-break', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left'];
/** Each caret position 0..n of the field, measured on a hidden copy with the same text layout (one span per character). */
export function spotsOf(el: HTMLTextAreaElement): Spot[] {
  const css = getComputedStyle(el), copy = document.createElement('div'), s = copy.style;
  for (const p of STYLE) s.setProperty(p, css.getPropertyValue(p));
  Object.assign(s, { position: 'absolute', visibility: 'hidden', left: '-99999px', top: '0', margin: '0', border: '0',
    boxSizing: 'content-box', whiteSpace: 'pre-wrap',
    width: Math.max(0, el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)) + 'px' });
  const text = el.value, marks: HTMLSpanElement[] = [], at: number[] = [];
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i)!), span = document.createElement('span');
    span.textContent = ch; copy.append(span); marks.push(span); at.push(i); i += ch.length;
  }
  const end = document.createElement('span');
  end.textContent = '​'; copy.append(end); marks.push(end); at.push(text.length);
  document.body.append(copy);
  const spots = toSpots(marks.map(m => ({ top: m.offsetTop, left: m.offsetLeft, height: m.offsetHeight })));
  copy.remove();
  const out: Spot[] = [];
  at.forEach((i, k) => { out[i] = spots[k]; });
  for (let i = 1; i <= text.length; i++) out[i] ??= out[i - 1];
  return out;
}

const FIELDS = LINE_FIELD_SELECTOR;
/** The line fields shown with `el`, in screen order: in its detail page, pane or scrolling list; hidden ones left out. */
function fieldsWith(el: Element): HTMLTextAreaElement[] {
  const page = el.closest('[data-v4-detail-page]');
  const root = el.closest('[data-v4-detail-page], [data-tu-pane], [data-tu-scroll]') ?? el.closest('[data-tu-preview]') ?? document;
  return [...root.querySelectorAll<HTMLTextAreaElement>(FIELDS)]
    .filter(f => f === el || (!f.readOnly && f.getClientRects().length > 0 && f.closest('[data-v4-detail-page]') === page));
}
const inner = (el: HTMLTextAreaElement) => el.getBoundingClientRect().left + el.clientLeft;

/** ↑ (up) or ↓ on the field: moves to the line above or below when the caret is on the edge row; true when it moved. */
export function moveAcross(el: HTMLTextAreaElement, up: boolean): boolean {
  if (el.selectionStart !== el.selectionEnd) return false;
  const here = spotsOf(el);
  if (!onEdge(here, el.selectionStart, up)) return false;
  const list = fieldsWith(el), target = list[list.indexOf(el) + (up ? -1 : 1)];
  if (!target) return false;
  const x = inner(el) + here[Math.min(el.selectionStart, here.length - 1)].left;
  const caret = landing(spotsOf(target), x - inner(target), up);
  target.focus({ preventScroll: true });
  target.setSelectionRange(caret, caret);
  revealLine(target);
  return true;
}

/** ↑ or ↓ from a focused folder head or repeat group head: jumps to the adjacent visible line field in document order. */
export function moveFromHeader(header: HTMLElement, up: boolean): boolean {
  const list = fieldsWith(header);
  if (!list.length) return false;
  const orders = list.map(f => compareNodeOrder(header, f));
  const idx = adjacentIndexByOrder(orders, up ? -1 : 1);
  if (idx === null) return false;
  const target = list[idx];
  const caret = landing(spotsOf(target), 0, up);
  target.focus({ preventScroll: true });
  target.setSelectionRange(caret, caret);
  revealLine(target);
  return true;
}

/** The fields being composed (Korean IME): ↑·↓ belong to the composition there. */
const composing = new WeakSet<EventTarget>();
type Key = Pick<KeyboardEvent, 'key' | 'keyCode' | 'isComposing' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'target' | 'defaultPrevented'>;
/**
 * ↑ or ↓ alone on a write line, repeat line, memo, or folder/repeat header of a preview screen, outside a composition:
 * moves across lines (true when it did; the browser's own move is then stopped). `move` is moveAcross (a stand-in in tests).
 */
export function arrowKey(
  e: Key,
  move: (el: HTMLTextAreaElement, up: boolean) => boolean = moveAcross,
  bridge: (header: HTMLElement, up: boolean) => boolean = moveFromHeader,
): boolean {
  const up = e.key === 'ArrowUp';
  if ((!up && e.key !== 'ArrowDown') || e.defaultPrevented || e.isComposing || e.keyCode === 229) return false;
  if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || (e.target && composing.has(e.target))) return false;
  const el = e.target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function' || !el.closest('[data-tu-preview]')) return false;
  if (behindOverlay(el)) return false;
  if (el.tagName === 'TEXTAREA') {
    const ta = el as HTMLTextAreaElement;
    if (ta.readOnly || !ta.matches(FIELDS)) return false;
    return move(ta, up);
  }
  if (el.tagName === 'INPUT' || el.tagName === 'SELECT') return false;
  const header = el.matches(HEADER_BRIDGE_SELECTOR) ? el : el.closest<HTMLElement>(HEADER_BRIDGE_SELECTOR);
  if (!header) return false;
  return bridge(header, up);
}

/** What covers the screen and holds the keys: dialogs, the write popup, the record sheet, the phone's 자세히 page. */
const OVERLAYS = '[role="dialog"], [data-wa-pop], [data-record-scrim], [data-v4-detail-page]';
/**
 * Keyboard audit P2 (11/27): ↑↓ never move a line that sits behind an open window. True when `el` is hidden
 * (aria-hidden / inert) or another layer is open and `el` is not inside it. The 자세히 in the wide screens' right
 * column ([data-v4-side]) leaves the list live.
 */
export function behindOverlay(el: Element, doc: Pick<Document, 'querySelectorAll'> | null = typeof document === 'undefined' ? null : document): boolean {
  if (typeof el.closest !== 'function') return false;
  if (el.closest('[aria-hidden="true"], [inert]')) return true;
  if (!doc) return false;
  for (const layer of doc.querySelectorAll(OVERLAYS)) {
    if (layer === el || layer.contains(el)) continue;
    if (layer.matches('[data-v4-detail-page]') && layer.closest('[data-v4-side]')) continue;
    return true;
  }
  return false;
}
export const compositionStart = (e: Pick<Event, 'target'>) => { if (e.target) composing.add(e.target); };
export const compositionEnd = (e: Pick<Event, 'target'>) => { if (e.target) composing.delete(e.target); };
if (typeof document !== 'undefined') {
  document.addEventListener('compositionstart', compositionStart, true);
  document.addEventListener('compositionend', compositionEnd, true);
  document.addEventListener('keydown', e => { if (arrowKey(e)) e.preventDefault(); });
}
