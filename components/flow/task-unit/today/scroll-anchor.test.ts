import test from 'node:test';
import assert from 'node:assert/strict';
import { anchorScroll, heldRoom } from './scroll-anchor';

test('anchor: mid-list, the scroll moves by the delta and no hold is needed', () => {
  assert.deepEqual(anchorScroll({ scrollTop: 400, scrollHeight: 3000, clientHeight: 700, hold: 0 }, 51), { scrollTop: 451, hold: 0 });
  assert.deepEqual(anchorScroll({ scrollTop: 400, scrollHeight: 3000, clientHeight: 700, hold: 0 }, -60), { scrollTop: 340, hold: 0 });
});

test('anchor near the end (QA P3): the moved line leaves a day near the end, the list is now too short to keep the row; a hold covers it', () => {
  // QA's case: scrollTop 1300 at the end, the view must move down by 51 to keep the row; the list's maximum is now 1233.
  const fix = anchorScroll({ scrollTop: 1300, scrollHeight: 1233 + 765, clientHeight: 765, hold: 0 }, 51);
  assert.deepEqual(fix, { scrollTop: 1351, hold: 118 }, 'scrolls to 1351 with 118px of temporary end room instead of being clamped to 1233');
  // An existing hold counts as room already given.
  assert.deepEqual(anchorScroll({ scrollTop: 1351, scrollHeight: 1233 + 765 + 118, clientHeight: 765, hold: 118 }, 0), { scrollTop: 1351, hold: 118 });
});

test('hold release: it shrinks as the list scrolls up and is gone once the real end is below the screen', () => {
  const box = (scrollTop: number, hold: number) => ({ scrollTop, scrollHeight: 1233 + 765 + hold, clientHeight: 765, hold });
  assert.equal(heldRoom(box(1351, 118)), 118, 'still at the held position');
  assert.equal(heldRoom(box(1300, 118)), 67, 'scrolled up 51px: 67px still below the real end');
  assert.equal(heldRoom(box(1200, 118)), 0, 'the real end is below the screen: no hold');
});

test('a deliberate jump (calendar day, 오늘) is taken once by the anchor, then normal anchoring resumes', async () => {
  const { markJump, takeJump } = await import('./scroll-anchor');
  const view = {} as HTMLElement;
  assert.equal(takeJump(view), false, 'no jump: the anchor puts the row back');
  markJump(view);
  assert.equal(takeJump(view), true, 'the jump: the new place is recorded as given');
  assert.equal(takeJump(view), false, 'only once');
});
