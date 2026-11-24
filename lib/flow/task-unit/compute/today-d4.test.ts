import test from 'node:test';
import assert from 'node:assert/strict';
import { doneText, eulReul, euroRo, folderMoveCount, gwaWa, monthDay, movedFrom, movedText, quickDays, repeatOnDList, slashDay, startsWithTomorrow,
  tomorrowBar, undoTarget, weekendOf, writePrefix } from './today-d4';

test('D4 copy: 을/를 and 으로/로 follow the last sound; dates first', () => {
  assert.equal(eulReul('치과 예약 확인'), '을');
  assert.equal(eulReul('내일 준비물 챙기기'), '를');
  assert.equal(eulReul('보고서 v2'), '를', 'digits read aloud: 이');
  assert.equal(eulReul('회의 3'), '을', '삼');
  assert.equal(euroRo('11월 30일'), '로', 'ㄹ takes 로');
  assert.equal(euroRo('다음 주 월요일'), '로');
  assert.equal(euroRo('집'), '으로');
  assert.equal(euroRo('회사'), '로');
  assert.equal(movedText('2026-11-30', 1), '11월 30일로 옮겼어요');
  assert.equal(movedText('2026-12-02', 2), '12월 2일로 2건 옮겼어요');
  assert.equal(doneText('치과 예약 확인', true), '“치과 예약 확인”을 끝냈어요');
  assert.equal(doneText('우유 사기', false), '“우유 사기”를 다시 남은 일로 돌렸어요');
  assert.equal(monthDay('2026-12-02'), '12월 2일');
  assert.equal(slashDay('2026-11-04'), '11/4');
  assert.equal(writePrefix('2026-12-02'), '12월 2일(수)에');
});

test('particles for Hangul, digits, and Latin letters (을/를, 으로/로, 과/와)', () => {
  const cases: [string, '을' | '를', '으로' | '로', '과' | '와'][] = [
    ['폴더', '를', '로', '와'],
    ['회사', '를', '로', '와'],
    ['PPT', '를', '로', '와'],
    ['회의2', '를', '로', '와'],
    ['서울', '을', '로', '과'],
    ['Mom', '을', '으로', '과'],
    ['1월', '을', '로', '과'],
    // Digits 0..9: 0 영, 1 일(ㄹ), 2 이, 3 삼, 4 사, 5 오, 6 육, 7 칠(ㄹ), 8 팔(ㄹ), 9 구
    ['항목0', '을', '으로', '과'],
    ['항목1', '을', '로', '과'],
    ['항목3', '을', '으로', '과'],
    ['항목4', '를', '로', '와'],
    ['항목5', '를', '로', '와'],
    ['항목6', '을', '으로', '과'],
    ['항목7', '을', '로', '과'],
    ['항목8', '을', '로', '과'],
    ['항목9', '를', '로', '와'],
    // Latin L/M/N/R (L·R → ㄹ) vs others
    ['URL', '을', '로', '과'],
    ['PR', '을', '로', '과'],
    ['Plan', '을', '으로', '과'],
    ['QA', '를', '로', '와'],
    ['"Mom"', '을', '으로', '과'],
  ];
  for (const [word, eul, ro, wa] of cases) {
    assert.equal(eulReul(word), eul, word + ' 을/를');
    assert.equal(euroRo(word), ro, word + ' 으로/로');
    assert.equal(gwaWa(word), wa, word + ' 과/와');
  }
});

test('D4 tomorrow bar: one title, a count from two, repeats only → 내일 반복 보기, 이후 N건 when tomorrow is empty', () => {
  assert.deepEqual(tomorrowBar(['치과 예약 확인'], 1, 3), { label: '내일 · 치과 예약 확인 ↓', action: 'scroll', sub: null });
  assert.deepEqual(tomorrowBar(['a', 'b'], 0, 0), { label: '내일 · 2건 ↓', action: 'scroll', sub: null });
  assert.deepEqual(tomorrowBar([], 1, 1), { label: '내일 반복 보기 ›', action: 'day', sub: '이후 1건' });
  assert.deepEqual(tomorrowBar([], 0, 0), { label: '내일 · 0건 ↓', action: 'scroll', sub: null });
});

test('D4 repeats on the list: a day repeat today only; 매주/매달 안에 for its whole week or month', () => {
  assert.equal(repeatOnDList('2026-11-23', '2026-11-23'), true);
  assert.equal(repeatOnDList('2026-11-24', '2026-11-23'), false);
  assert.equal(repeatOnDList('2026-11-24', '2026-11-23', 'day'), false);
  for (const today of ['2026-11-23', '2026-11-24', '2026-11-26', '2026-11-29']) assert.equal(repeatOnDList('2026-11-23', today, 'week'), true, today);
  assert.equal(repeatOnDList('2026-11-30', '2026-11-29', 'week'), false, 'next week stays off');
  assert.equal(repeatOnDList('2026-11-16', '2026-11-23', 'week'), false, 'last week stays off (밀린 일 has it)');
  for (const today of ['2026-11-01', '2026-11-24', '2026-11-30']) assert.equal(repeatOnDList('2026-11-01', today, 'month'), true, today);
  assert.equal(repeatOnDList('2026-12-01', '2026-11-30', 'month'), false);
});

test('D4 date list: 오늘 · 내일 · 이번 주말 · 다음 주 월요일 (Monday start)', () => {
  assert.deepEqual(quickDays('2026-11-23').map(q => [q.label, q.date, q.meta]), [
    ['오늘', '2026-11-23', '11/23 (월)'], ['내일', '2026-11-24', '11/24 (화)'], ['이번 주말', '2026-11-28', '11/28 (토)'], ['다음 주 월요일', '2026-11-30', '11/30 (월)']]);
  assert.equal(weekendOf('2026-11-27'), '2026-11-28', 'Friday: tomorrow');
  assert.equal(weekendOf('2026-11-28'), '2026-11-29', 'Saturday: Sunday');
  assert.equal(weekendOf('2026-11-29'), '2026-12-05', 'Sunday: next Saturday');
  assert.equal(quickDays('2026-11-29')[3].date, '2026-11-30', 'Sunday: next Monday is tomorrow');
});

test('D4 "M/D에서 옮김": the latest late move record that led to the current day', () => {
  const r = (day: string, moved_to: string | null, late_days: number | null, at_ms = 0, deleted_at: string | null = null) =>
    ({ day, moved_to, moved_unit: 'day', late_days, deleted_at, at_ms });
  const task = { do_unit: 'day', do_date: '2026-11-24' };
  assert.equal(movedFrom(task, [r('2026-11-21', '2026-11-24', 3)]), '11/21에서 옮김');
  assert.equal(movedFrom(task, [r('2026-11-19', '2026-11-24', 5, 1), r('2026-11-21', '2026-11-24', 3, 2)]), '11/21에서 옮김', 'latest');
  assert.equal(movedFrom(task, [r('2026-11-23', '2026-11-24', null)]), null, 'moved from today: not late');
  assert.equal(movedFrom(task, [r('2026-11-21', '2026-11-25', 3)]), null, 'moved on again');
  assert.equal(movedFrom(task, [r('2026-11-21', '2026-11-24', 3, 0, 'x')]), null, 'deleted record');
  assert.equal(movedFrom({ do_unit: 'week', do_date: '2026-11-24' }, [r('2026-11-21', '2026-11-24', 3)]), null, 'unit differs');
});

test('D4 small rules: "내일…" lines, the undo title, N건 옮기기 from two', () => {
  assert.equal(startsWithTomorrow('내일 아이 준비물 챙기기'), true);
  assert.equal(startsWithTomorrow('내일'), true);
  assert.equal(startsWithTomorrow('내일모레 회의'), false);
  assert.equal(startsWithTomorrow('모레 내일'), false);
  const titles = new Map([['t1', ''], ['t2', '보고서 초안 보내기']]);
  assert.equal(undoTarget(['t1', 't2'], id => titles.get(id)), '보고서 초안 보내기');
  assert.equal(undoTarget(['x'], () => undefined), null);
  assert.equal(folderMoveCount(1), null);
  assert.equal(folderMoveCount(3), 3);
});
