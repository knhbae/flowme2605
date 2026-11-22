import test from 'node:test';
import assert from 'node:assert/strict';
import { fitDelta, keyboardInset } from './reveal';

test('keyboard inset: the part of the layout viewport under the keyboard (visual viewport bottom), never negative', () => {
  assert.equal(keyboardInset(null, 844), 0, 'no visualViewport');
  assert.equal(keyboardInset({ offsetTop: 0, height: 844 }, 844), 0, 'no keyboard');
  assert.equal(keyboardInset({ offsetTop: 0, height: 544 }, 844), 300, 'a 300px keyboard that resizes only the visual viewport');
  assert.equal(keyboardInset({ offsetTop: 28, height: 365 }, 844), 451, 'F10: panned by 28px, 365 visible');
  assert.equal(keyboardInset({ offsetTop: 0, height: 900 }, 844), 0, 'never negative');
  assert.equal(keyboardInset({ offsetTop: 0.4, height: 543.7 }, 844), 300, 'rounded');
});

test('fit: a field under the save bar is lifted, one above the edge comes down, one inside stays; a tall one keeps its top', () => {
  // Band 174..288 (✕ row bottom 166 + 8, bar top 296 - 8), as at F10's 365px step.
  assert.equal(fitDelta({ top: 309, bottom: 345 }, 174, 288), 57, 'Flow 제목 under the bar: up by 57');
  assert.equal(fitDelta({ top: 120, bottom: 156 }, 174, 288), -54, 'above the ✕ row: down by 54');
  assert.equal(fitDelta({ top: 200, bottom: 236 }, 174, 288), 0, 'inside: no scroll');
  assert.equal(fitDelta({ top: 250, bottom: 450 }, 174, 288), 76, 'taller than the band: its top goes to the edge');
});
