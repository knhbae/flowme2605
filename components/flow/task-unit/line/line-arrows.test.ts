import test from 'node:test';
import assert from 'node:assert/strict';
import type { KeyboardEvent } from 'react';
import type { TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { arrowAcross, lineArrows } from './arrow-slot';
import { landing, moveAcross, onEdge, toSpots } from './line-arrows';
import { createLineInput } from './use-line-keys';

// 줄 쓰기 v2.1 (live feedback 11/24 19:2x): ↑·↓ move between lines on the first or last row a line shows.
type Fake = { key: string; keyCode?: number; composing?: boolean; shift?: boolean; alt?: boolean; ctrl?: boolean; meta?: boolean };
const area = { value: '오늘 할 일', selectionStart: 3, selectionEnd: 3, setSelectionRange() {} } as unknown as HTMLTextAreaElement;
function event(f: Fake, prevented: { v: boolean }) {
  return { key: f.key, keyCode: f.keyCode ?? 0, nativeEvent: { isComposing: !!f.composing }, currentTarget: area,
    shiftKey: !!f.shift, altKey: !!f.alt, ctrlKey: !!f.ctrl, metaKey: !!f.meta, preventDefault() { prevented.v = true; } } as unknown as KeyboardEvent<HTMLTextAreaElement>;
}
function lineInput(arrow: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean) {
  const place: TuPlace = { do_unit: 'day', do_date: '2099-05-01', folder_id: null, parent_id: null, sort_key: 'X' };
  const store = { getTask: () => ({ seq: 1 }), beginEdit() {}, endEdit() {}, noteInput() {} } as unknown as TuStore;
  const splits: string[][] = [];
  const control = createLineInput(() => ({ id: 'a', store, field: { current: area }, place: () => place,
    split: parts => splits.push(parts), back() {}, finish() {}, limit() {}, arrow }));
  control.begin();
  const key = (f: Fake) => { const prevented = { v: false }; control.key(event(f, prevented)); return prevented.v; };
  return { control, key, splits };
}

test('↑·↓ go to the arrow hook, which stops the browser move only when the caret left the line', () => {
  const seen: string[] = []; let moved = true;
  const { key } = lineInput(e => { seen.push(e.key); return moved && (e.key === 'ArrowUp' || e.key === 'ArrowDown'); });
  assert.equal(key({ key: 'ArrowUp' }), true);
  assert.equal(key({ key: 'ArrowDown' }), true);
  moved = false;
  assert.equal(key({ key: 'ArrowUp' }), false, 'inside a wrapped line (not on the edge row) the browser moves the caret');
  assert.deepEqual(seen, ['ArrowUp', 'ArrowDown', 'ArrowUp']);
});

test('during a Korean composition ↑·↓ are left alone (isComposing, 229, or between compositionstart and end)', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports: () => true } });
  t.after(() => { if (old) Object.defineProperty(globalThis, 'CSS', old); else Reflect.deleteProperty(globalThis, 'CSS'); });
  let calls = 0;
  const { control, key } = lineInput(() => { calls++; return true; });
  assert.equal(key({ key: 'ArrowUp', keyCode: 229 }), false);
  assert.equal(key({ key: 'ArrowDown', composing: true }), false);
  control.compositionStart();
  assert.equal(key({ key: 'ArrowUp', keyCode: 38 }), false);
  control.compositionEnd(area);
  assert.equal(calls, 0);
  assert.equal(key({ key: 'ArrowUp', keyCode: 38 }), true, 'after the composition ends the key moves again');
  assert.equal(calls, 1);
});

test('arrowAcross: only ↑ or ↓ alone, and only once the preview part filled in the move', t => {
  const before = lineArrows.move;
  t.after(() => { lineArrows.move = before; });
  const asked: boolean[] = [];
  lineArrows.move = (_el, up) => { asked.push(up); return true; };
  const run = (f: Fake) => arrowAcross(event(f, { v: false }));
  assert.equal(run({ key: 'ArrowUp' }), true); assert.equal(run({ key: 'ArrowDown' }), true);
  for (const f of [{ key: 'ArrowUp', shift: true }, { key: 'ArrowDown', alt: true }, { key: 'ArrowUp', ctrl: true },
    { key: 'ArrowDown', meta: true }, { key: 'ArrowLeft' }, { key: 'a' }]) assert.equal(run(f), false, JSON.stringify(f));
  assert.deepEqual(asked, [true, false]);
  lineArrows.move = undefined;
  assert.equal(run({ key: 'ArrowUp' }), false, 'without the preview part the browser keeps its own move');
});

test('importing the preview part fills in the move', () => {
  assert.equal(lineArrows.move, moveAcross);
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
