import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateQuickChips, monthStart, sameDayMonthsOn, yearMonthTitle, yearRowStart } from './date-pick';

test('빠른 칩: 오늘 · 내일 · 다음 주(같은 요일 +7) · 한 달 뒤(같은 날, 말일로 맞춤)', () => {
  assert.deepEqual(dateQuickChips('2026-12-01'), [
    { key: 'today', label: '오늘', date: '2026-12-01' },
    { key: 'tomorrow', label: '내일', date: '2026-12-02' },
    { key: 'next-week', label: '다음 주', date: '2026-12-08' },
    { key: 'next-month', label: '한 달 뒤', date: '2027-01-01' },
  ]);
  assert.equal(dateQuickChips('2027-01-31')[3].date, '2027-02-28');
  assert.equal(dateQuickChips('2028-01-31')[3].date, '2028-02-29');
  assert.equal(dateQuickChips('2026-12-28')[2].date, '2027-01-04');
  assert.equal(dateQuickChips('2026-12-31')[1].date, '2027-01-01');
});

test('같은 날 몇 달 뒤: 해 넘김, 뒤로 가기, 말일 맞춤', () => {
  assert.equal(sameDayMonthsOn('2026-11-30', 3), '2027-02-28');
  assert.equal(sameDayMonthsOn('2026-03-31', -1), '2026-02-28');
  assert.equal(sameDayMonthsOn('2026-01-15', -1), '2025-12-15');
  assert.equal(sameDayMonthsOn('2026-05-10', 12), '2027-05-10');
});

test('해·달 고르기: 해 줄은 올해부터 4년씩, 달 머리 글자', () => {
  assert.equal(yearRowStart(2026, 2026), 2026);
  assert.equal(yearRowStart(2029, 2026), 2026);
  assert.equal(yearRowStart(2030, 2026), 2030);
  assert.equal(yearRowStart(2025, 2026), 2022);
  assert.equal(monthStart(2027, 3), '2027-03-01');
  assert.equal(yearMonthTitle('2027-03-14'), '2027년 3월');
});
