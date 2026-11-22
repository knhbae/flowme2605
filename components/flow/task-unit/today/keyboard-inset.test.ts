import test from 'node:test';
import assert from 'node:assert/strict';
import { keyboardInset } from './reveal';

test('keyboard inset: the part of the layout viewport under the keyboard (visual viewport bottom), never negative', () => {
  assert.equal(keyboardInset(null, 844), 0, 'no visualViewport');
  assert.equal(keyboardInset({ offsetTop: 0, height: 844 }, 844), 0, 'no keyboard');
  assert.equal(keyboardInset({ offsetTop: 0, height: 544 }, 844), 300, 'a 300px keyboard that resizes only the visual viewport');
  assert.equal(keyboardInset({ offsetTop: 28, height: 365 }, 844), 451, 'F10: panned by 28px, 365 visible');
  assert.equal(keyboardInset({ offsetTop: 0, height: 900 }, 844), 0, 'never negative');
  assert.equal(keyboardInset({ offsetTop: 0.4, height: 543.7 }, 844), 300, 'rounded');
});
