import test from 'node:test';
import assert from 'node:assert/strict';
import { arrowKey, compositionEnd, compositionStart, landing, onEdge, toSpots } from './line-arrows';

// 줄 쓰기 v2.1 (live feedback 11/24 19:2x): ↑·↓ move between lines on the first or last row a line shows. The listener sits
// on the document (loaded with LineV21, preview accounts only); arrowKey decides for each key.
type Fake = { key: string; keyCode?: number; composing?: boolean; shift?: boolean; alt?: boolean; ctrl?: boolean; meta?: boolean; target?: object; prevented?: boolean };
const field = (o: { preview?: boolean; readOnly?: boolean; tag?: string; kind?: boolean } = {}) => ({ tagName: o.tag ?? 'TEXTAREA', readOnly: !!o.readOnly,
  matches: () => o.kind !== false, closest: (s: string) => s === '[data-tu-preview]' && o.preview !== false ? {} : null });
const ev = (f: Fake) => ({ key: f.key, keyCode: f.keyCode ?? 0, isComposing: !!f.composing, shiftKey: !!f.shift, altKey: !!f.alt, ctrlKey: !!f.ctrl,
  metaKey: !!f.meta, target: (f.target ?? field()) as unknown as EventTarget, defaultPrevented: !!f.prevented });

test('↑·↓ alone on a preview write line or memo go to the move, which says whether the caret left the line', () => {
  const asked: boolean[] = []; let moved = true;
  const move = (_el: HTMLTextAreaElement, up: boolean) => { asked.push(up); return moved; };
  assert.equal(arrowKey(ev({ key: 'ArrowUp' }), move), true);
  assert.equal(arrowKey(ev({ key: 'ArrowDown' }), move), true);
  moved = false;
  assert.equal(arrowKey(ev({ key: 'ArrowUp' }), move), false, 'inside a wrapped line (not on the edge row) the browser moves the caret');
  assert.deepEqual(asked, [true, false, true]);
});

test('left to the browser: modifiers, other keys, other fields, a non-preview screen, read-only, already handled', () => {
  let calls = 0; const move = () => { calls++; return true; };
  for (const f of [{ key: 'ArrowUp', shift: true }, { key: 'ArrowDown', alt: true }, { key: 'ArrowUp', ctrl: true }, { key: 'ArrowDown', meta: true },
    { key: 'ArrowLeft' }, { key: 'a' }, { key: 'ArrowUp', target: field({ preview: false }) }, { key: 'ArrowUp', target: field({ readOnly: true }) },
    { key: 'ArrowUp', target: field({ tag: 'INPUT' }) }, { key: 'ArrowUp', target: field({ kind: false }) }, { key: 'ArrowUp', prevented: true }] as Fake[])
    assert.equal(arrowKey(ev(f), move), false, JSON.stringify(f));
  assert.equal(calls, 0);
});

test('during a Korean composition ↑·↓ are left alone (isComposing, 229, or between compositionstart and end)', () => {
  let calls = 0; const move = () => { calls++; return true; };
  const target = field();
  assert.equal(arrowKey(ev({ key: 'ArrowUp', keyCode: 229, target }), move), false);
  assert.equal(arrowKey(ev({ key: 'ArrowDown', composing: true, target }), move), false);
  compositionStart({ target: target as unknown as EventTarget });
  assert.equal(arrowKey(ev({ key: 'ArrowUp', keyCode: 38, target }), move), false);
  compositionEnd({ target: target as unknown as EventTarget });
  assert.equal(calls, 0);
  assert.equal(arrowKey(ev({ key: 'ArrowUp', keyCode: 38, target }), move), true, 'after the composition ends the key moves again');
});

// Rows from measured boxes: one row (a short title), and a title wrapped over three rows.
const box = (top: number, left: number, height = 20) => ({ top, left, height });
test('a one-row line: ↑ and ↓ both leave it, from any caret position', () => {
  const spots = toSpots([box(0, 0), box(0, 12), box(0, 24), box(0, 36)]);
  for (let caret = 0; caret <= 3; caret++) { assert.equal(onEdge(spots, caret, true), true); assert.equal(onEdge(spots, caret, false), true); }
});

test('a wrapped line: the middle row keeps the browser move; only the first row leaves by ↑ and the last by ↓', () => {
  // Korean and Latin glyphs from different fonts sit a pixel or two apart on one row; they still count as one row.
  const spots = toSpots([box(0, 0), box(2, 14), box(1, 28), box(20, 0), box(21, 14), box(40, 0), box(40, 14)]);
  assert.deepEqual(spots.map(s => s.row), [0, 0, 0, 1, 1, 2, 2]);
  assert.equal(onEdge(spots, 1, true), true); assert.equal(onEdge(spots, 1, false), false);
  assert.equal(onEdge(spots, 3, true), false); assert.equal(onEdge(spots, 4, false), false);
  assert.equal(onEdge(spots, 6, false), true); assert.equal(onEdge(spots, 5, true), false);
});

test('landing: the nearest spot across on the row next to where the caret came from, else the end', () => {
  const two = toSpots([box(0, 0), box(0, 14), box(0, 28), box(20, 0), box(20, 14), box(20, 28), box(20, 42)]);
  assert.equal(landing(two, 15, true), 4, '↑ lands on the last row (the line above is approached from below)');
  assert.equal(landing(two, 15, false), 1, '↓ lands on the first row');
  assert.equal(landing(two, 500, true), 6, 'past the end of the last row: the end');
  assert.equal(landing(two, -30, false), 0);
  assert.equal(landing(toSpots([box(0, 0)]), 80, true), 0, 'an empty line (the write line) takes the caret at its start');
});
