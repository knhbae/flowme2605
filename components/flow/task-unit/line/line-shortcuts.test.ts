import test from 'node:test';
import assert from 'node:assert/strict';
import { lineShortcut, type ShortcutKey } from '../../../../lib/flow/task-unit/compute/line-input';
import { screenKeyboardUp } from './keyboard-kind';

// 줄 쓰기 v2.1 (11/24 19:3x, tablet with a physical keyboard): Tab · Shift+Tab · Ctrl/⌘+M · Esc · Ctrl/⌘+. on the line. LineV21
// listens on its own field (never during a composition) and does what lineShortcut says.
const k = (key: string, o: Partial<ShortcutKey> = {}): ShortcutKey => ({ key, code: '', ...o });
const task = { kind: 'task' as const, canSub: true, panelOpen: false };

test('Tab → 하위로 where it is offered; Shift+Tab ← 위로 from a 하위 or 메모 line; Tab never leaves the line', () => {
  assert.equal(lineShortcut(k('Tab', { code: 'Tab' }), task), 'sub');
  assert.equal(lineShortcut(k('Tab'), { ...task, canSub: false }), 'stay', 'no task above: Tab still stays in the line');
  assert.equal(lineShortcut(k('Tab', { shiftKey: true }), { ...task, kind: 'sub' }), 'up');
  assert.equal(lineShortcut(k('Tab', { shiftKey: true }), { ...task, kind: 'memo' }), 'up');
  assert.equal(lineShortcut(k('Tab', { shiftKey: true }), task), 'stay');
  assert.equal(lineShortcut(k('Tab', { ctrlKey: true }), task), null, 'Ctrl+Tab is the browser\'s (tabs)');
});

test('Ctrl/⌘+M 메모 ↔ 할 일, Ctrl/⌘+. onto the board, Esc closes a panel first, then 완료', () => {
  assert.equal(lineShortcut(k('m', { code: 'KeyM', ctrlKey: true }), task), 'memo');
  assert.equal(lineShortcut(k('M', { code: 'KeyM', metaKey: true }), task), 'memo', '⌘ on a Mac');
  assert.equal(lineShortcut(k('ㅡ', { code: 'KeyM', ctrlKey: true }), task), 'memo', 'the Korean layout gives ㅡ for the M key');
  assert.equal(lineShortcut(k('m', { code: 'KeyM', ctrlKey: true, shiftKey: true }), task), null);
  assert.equal(lineShortcut(k('.', { code: 'Period', ctrlKey: true }), task), 'board');
  assert.equal(lineShortcut(k('Escape'), { ...task, panelOpen: true }), 'close-panel');
  assert.equal(lineShortcut(k('Escape'), task), 'done');
  for (const other of [k('Enter'), k('Backspace'), k('a'), k('ArrowUp'), k('m')]) assert.equal(lineShortcut(other, task), null, other.key);
});

test('an on-screen keyboard is a clearly shorter visual viewport (a phone\'s is 250px or more)', () => {
  assert.equal(screenKeyboardUp({ innerHeight: 844, visualViewport: { height: 520 } }), true, 'a phone keyboard');
  assert.equal(screenKeyboardUp({ innerHeight: 800, visualViewport: { height: 800 } }), false, 'a tablet with a physical keyboard');
  assert.equal(screenKeyboardUp({ innerHeight: 800, visualViewport: { height: 744 } }), false, 'a small suggestion strip is not a keyboard');
  assert.equal(screenKeyboardUp({ innerHeight: 800, visualViewport: null }), false);
});
