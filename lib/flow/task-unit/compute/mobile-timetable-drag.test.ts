// next48 — unit tests for phone timetable '시간 없음' card drag & tap-to-place pure rules:
// 15-min snap math, default length (own length else 30 min), past slots today allowed,
// overlap detection & Korean particle text, drop-back cancel, edge scroll arming,
// tap-to-place toggle, and hold-vs-scroll (0.35s hold; horizontal move before hold scrolls).
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CARD_CANCEL_NOTICE, TT_CARD_EDGE_ARM_PX, TT_CARD_HOLD_MS, TT_CARD_SCROLL_SLOP_PX, TT_CARD_SNAP_MIN,
  canStartCardPress, cardDurationLabel, cardDurationMinutes, cardEdgeScrollStep, cardPlaceNotice, cardPressMove,
  cardPressOutcome, cardSwipeFallback, cardTimeRange, findOverlaps, isOverTimetable, latestCardStart, overlapHintText, resolveCardDrop,
  snapCardStartMinutes, togglePlacingKey, type TimedSpan,
} from './mobile-timetable-drag';
import { TT_HOUR_PX } from './mobile-timetable';

const dur = (minutes: number) => ({ kind: 'duration' as const, minutes, raw: minutes + '분' });
const unknown = { kind: 'unknown' as const, raw: null };

test('snap math: 15-minute grid, rounding boundaries, day bounds, and past slots today allowed', () => {
  assert.equal(TT_CARD_SNAP_MIN, 15);
  assert.equal(TT_HOUR_PX, 80); // 15 min = 20px
  const gridTop = 100;
  const startHour = 6;

  // 14:15 is 8.25 hours after 06:00 -> 8.25 * 80 = 660px below gridTop.
  assert.equal(snapCardStartMinutes(gridTop + 660, gridTop, startHour, 30), 14 * 60 + 15);
  // Under half a 15-min step (< 10px) stays at 14:15; over half (> 10px) snaps to 14:30.
  assert.equal(snapCardStartMinutes(gridTop + 660 + 9, gridTop, startHour, 30), 14 * 60 + 15);
  assert.equal(snapCardStartMinutes(gridTop + 660 + 11, gridTop, startHour, 30), 14 * 60 + 30);
  // 14:45 exact
  assert.equal(snapCardStartMinutes(gridTop + 700, gridTop, startHour, 30), 14 * 60 + 45);

  // Past slots today (e.g. 08:15 when today's clock is in the afternoon) are allowed — never clamped to nowMin.
  assert.equal(snapCardStartMinutes(gridTop + 2.25 * TT_HOUR_PX, gridTop, startHour, 30), 8 * 60 + 15);
  assert.equal(snapCardStartMinutes(gridTop - 200, gridTop, startHour, 30), 6 * 60, 'clamps to grid startHour');
  assert.equal(snapCardStartMinutes(gridTop - 200, gridTop, 5, 30), 5 * 60, 'respects earlier grid startHour');

  // End-of-day clamping by duration (never passes 24:00).
  assert.equal(latestCardStart(30), 23 * 60 + 30);
  assert.equal(latestCardStart(45), 23 * 60 + 15);
  assert.equal(latestCardStart(60), 23 * 60);
  assert.equal(latestCardStart(40), 23 * 60 + 15, '40-min block ends at 23:55 <= 24:00');
  assert.equal(latestCardStart(30, true), 23 * 60 + 15, 'unknown-duration repeat stays below 23:30');
  assert.equal(snapCardStartMinutes(99999, gridTop, startHour, 60), 23 * 60);
  assert.equal(snapCardStartMinutes(99999, gridTop, startHour, 30), 23 * 60 + 30);
  assert.equal(snapCardStartMinutes(99999, gridTop, startHour, 30, { unknownRepeat: true }), 23 * 60 + 15);
});

test('default length: task/repeat own length if present, else 30 minutes', () => {
  assert.deepEqual(cardDurationMinutes({ kind: 'task', task: { own_values: null } }), { minutes: 30, unknownRepeat: false });
  assert.deepEqual(cardDurationMinutes({ kind: 'task', task: { own_values: { duration: '한참' } } }), { minutes: 30, unknownRepeat: false });
  assert.deepEqual(cardDurationMinutes({ kind: 'task', task: { own_values: { duration: '1시간' } } }), { minutes: 60, unknownRepeat: false });
  assert.deepEqual(cardDurationMinutes({ kind: 'task', task: { own_values: { duration: '45분' } } }), { minutes: 45, unknownRepeat: false });
  assert.deepEqual(cardDurationMinutes({ kind: 'task', task: { own_values: { goal: { target: 40, unit: '분' } } } }), { minutes: 40, unknownRepeat: false });

  assert.deepEqual(cardDurationMinutes({ kind: 'repeat', repeat: { goal: null, memo: null } }), { minutes: 30, unknownRepeat: true });
  assert.deepEqual(cardDurationMinutes({ kind: 'repeat', repeat: { goal: null, memo: null, own_values: { duration: '1시간' } } }), { minutes: 60, unknownRepeat: false });
  assert.equal(cardDurationLabel(30), '30분');
  assert.equal(cardDurationLabel(60), '1시간');
  assert.equal(cardDurationLabel(90), '1시간 30분');
});

test('overlap detection and Korean overlap hint text (과/와 particles and multiple overlaps)', () => {
  const timed: TimedSpan[] = [
    { key: 'draft', title: '공지 초안', startMin: 13 * 60, durationInfo: dur(60) },
    { key: 'shop', title: '장보기', startMin: 18 * 60, durationInfo: unknown },
    { key: 'num16', title: '자료 16', startMin: 15 * 60, durationInfo: dur(30) },
    { key: 'num2', title: '회의 2', startMin: 16 * 60, durationInfo: dur(30) },
    { key: 'late', title: '산책', startMin: 13 * 60 + 30, durationInfo: dur(30) },
  ];

  // Adjacent boundaries do not overlap (13:00–14:00 vs 14:00–14:30).
  assert.deepEqual(findOverlaps(timed, 14 * 60, 30), []);
  assert.equal(overlapHintText([]), null);

  // Single overlap with 받침 (공지 초안 -> 과)
  const hitDraft = findOverlaps(timed, 13 * 60, 30);
  assert.deepEqual(hitDraft.map(x => x.key), ['draft']);
  assert.equal(overlapHintText(hitDraft), '공지 초안과 겹쳐요');

  // Single overlap without 받침 (장보기 -> 와)
  const hitShop = findOverlaps(timed, 18 * 60 + 15, 30);
  assert.equal(overlapHintText(hitShop), '장보기와 겹쳐요');

  // Digits read aloud: 16 (육 -> 과), 2 (이 -> 와)
  assert.equal(overlapHintText(findOverlaps(timed, 15 * 60 + 15, 30)), '자료 16과 겹쳐요');
  assert.equal(overlapHintText(findOverlaps(timed, 16 * 60 + 15, 30)), '회의 2와 겹쳐요');

  // Multiple overlaps: earliest first + '외 N건과 겹쳐요'
  const multi = findOverlaps(timed, 13 * 60 + 15, 30);
  assert.deepEqual(multi.map(x => x.key), ['draft', 'late']);
  assert.equal(overlapHintText(multi), '공지 초안 외 1건과 겹쳐요');

  // Self key is excluded
  assert.deepEqual(findOverlaps(timed, 18 * 60, 30, 'shop'), []);

  // Toast wording
  assert.equal(cardTimeRange(14 * 60 + 15, 30), '14:15–14:45');
  assert.deepEqual(
    cardPlaceNotice({ title: '책 반납', startMin: 14 * 60 + 15, durationMin: 30, overlaps: [], baseText: '14:15에 놓았어요' }),
    { text: '14:15에 놓았어요', sub: '책 반납 · 14:15–14:45', warn: false },
  );
  assert.deepEqual(
    cardPlaceNotice({ title: '책 반납', startMin: 13 * 60 + 15, durationMin: 30, overlaps: hitDraft, baseText: '13:15에 놓았어요' }),
    { text: '13:15에 놓았어요', sub: '공지 초안과 겹쳐요', warn: true },
  );
});

test('cancel decision: dropping back on the card row or outside timetable cancels without saving', () => {
  const box = { top: 220, bottom: 760 };
  // Back on card row (y < box.top)
  assert.equal(isOverTimetable(180, box), false);
  const target = { body: box, gridTop: -160, startHour: 6, durationMin: 30, unknownRepeat: false };
  // Last preview was in the grid, but the next event can be pointerup right over the tray.
  assert.deepEqual(resolveCardDrop(500, target), { action: 'place', minute: 855 });
  assert.deepEqual(resolveCardDrop(180, target), { action: 'cancel', notice: CARD_CANCEL_NOTICE });
  assert.deepEqual(resolveCardDrop(520, target), { action: 'place', minute: 870 });
  // Below timetable (y > box.bottom)
  assert.equal(isOverTimetable(780, box), false);
  assert.deepEqual(resolveCardDrop(780, target), { action: 'cancel', notice: CARD_CANCEL_NOTICE });
  // Inside timetable and committed -> place
  assert.equal(isOverTimetable(220, box), true);
  assert.equal(isOverTimetable(500, box), true);
  assert.equal(isOverTimetable(760, box), true);

  // Edge scroll: entering from the card row (unarmed) never scrolls up; after entering > 60px it arms.
  const entering = cardEdgeScrollStep(box.top + 10, box.top, box.bottom, false);
  assert.deepEqual(entering, { step: 0, armed: false });
  const inside = cardEdgeScrollStep(box.top + TT_CARD_EDGE_ARM_PX + 1, box.top, box.bottom, false);
  assert.deepEqual(inside, { step: 0, armed: true });
  const backUp = cardEdgeScrollStep(box.top + 10, box.top, box.bottom, inside.armed);
  assert.ok(backUp.step < 0 && backUp.armed, 'armed top edge scrolls upward');
  const nearBottom = cardEdgeScrollStep(box.bottom - 10, box.top, box.bottom, false);
  assert.ok(nearBottom.step > 0, 'bottom edge scrolls downward');
});

test('hold-vs-scroll decision: drag starts only after 0.35s hold; horizontal move before hold scrolls', () => {
  assert.equal(TT_CARD_HOLD_MS, 350);
  assert.equal(TT_CARD_SCROLL_SLOP_PX, 8);

  // Holding still before 0.35s keeps waiting.
  assert.equal(cardPressOutcome(0, 0, 0), 'wait');
  assert.equal(cardPressOutcome(349, 2, 3), 'wait');
  assert.equal(cardPressMove(false, 3, 4), 'wait');

  // Holding still for >= 0.35s lifts into drag.
  assert.equal(cardPressOutcome(350, 0, 0), 'lift');
  assert.equal(cardPressOutcome(350, 3, 4), 'lift', 'small jitter < 8px still lifts');

  // Horizontal move before 0.35s cancels hold so card row scrolls horizontally without fighting.
  assert.equal(cardPressOutcome(50, 8, 0), 'scroll');
  assert.equal(cardPressOutcome(120, -14, 2), 'scroll');
  assert.equal(cardPressMove(false, 10, 1), 'scroll');
  assert.equal(cardPressMove(false, -8, 0), 'scroll');

  // Vertical move before 0.35s also does NOT start drag early (drag starts only after the hold).
  assert.equal(cardPressOutcome(100, 0, 10), 'scroll');
  assert.equal(cardPressMove(false, 1, 9), 'scroll');

  // Once lifted, any move is a drag.
  assert.equal(cardPressMove(true, 40, 180), 'drag');
  assert.equal(cardPressMove(true, -50, -30), 'drag');

  // Read-only or open sheet blocks card press.
  assert.equal(canStartCardPress({ readOnly: false, sheetOpen: false }), true);
  assert.equal(canStartCardPress({ readOnly: true, sheetOpen: false }), false);
  assert.equal(canStartCardPress({ readOnly: false, sheetOpen: true }), false);
});

test('horizontal swipes only need a fallback when the tray did not scroll natively', () => {
  assert.equal(cardSwipeFallback(-160, 1, 0, 0), 160);
  assert.equal(cardSwipeFallback(100, -6, 150, 150), -100);
  assert.equal(cardSwipeFallback(-160, 1, 0, 145), 0);
  assert.equal(cardSwipeFallback(3, 4, 0, 0), 0);
  assert.equal(cardSwipeFallback(12, 60, 0, 0), 0);
});

test('tap path toggle: select card, switch card, tap again to cancel', () => {
  assert.equal(togglePlacingKey(null, 'book'), 'book');
  assert.equal(togglePlacingKey('book', 'quote'), 'quote');
  assert.equal(togglePlacingKey('quote', 'quote'), null);
});
