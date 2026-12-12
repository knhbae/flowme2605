import test from 'node:test';
import assert from 'node:assert/strict';
import { folderHomeDay, folderPeriodInMonth, opensPastView, opensTempDay, placePopover, previewLayout, showDayPlan, sideShown, sideView } from './wide-layout';

test('layouts: phone below 700, tablet up to 1279 (a sideways tablet stays at two columns), PC from 1280', () => {
  assert.equal(previewLayout(390), 'phone');
  assert.equal(previewLayout(699), 'phone');
  assert.equal(previewLayout(700), 'tablet');
  assert.equal(previewLayout(820), 'tablet');
  assert.equal(previewLayout(1180), 'tablet');
  assert.equal(previewLayout(1279), 'tablet');
  assert.equal(previewLayout(1280), 'pc');
  assert.equal(previewLayout(1440), 'pc');
});

test('right column: 오늘 (and 폴더 on PC), any tab while 자세히 is open, never on a phone', () => {
  assert.equal(sideShown('phone', 'today', 't1'), false);
  assert.equal(sideShown('tablet', 'today', null), true);
  assert.equal(sideShown('tablet', 'folders', null), false);
  assert.equal(sideShown('tablet', 'calendar', null), false);
  assert.equal(sideShown('tablet', 'calendar', 't1'), true);
  assert.equal(sideShown('pc', 'folders', null), true);
  assert.equal(sideShown('pc', 'calendar', null), false);
  // Codex 합친 후보 r3: an opened folder on PC keeps the right column (the folder's own calendar sits there, 자세히 swaps in).
  assert.equal(sideShown('pc', 'folders', 't1'), true);
  assert.equal(sideShown('tablet', 'folders', 't1'), true);
});

test('[달력 | 자세히]: 자세히 needs a chosen task; tablet and PC swap the same way (no drawer, no close)', () => {
  assert.equal(sideView('detail', 't1'), 'detail');
  assert.equal(sideView('detail', null), 'calendar');
  assert.equal(sideView('calendar', 't1'), 'calendar');
});

test('calendar pick: an empty day from today on gets a temporary write line; a past or filled day is only scrolled to', () => {
  assert.equal(opensTempDay('2028-03-03', '2028-02-29', false), true);
  assert.equal(opensTempDay('2028-02-29', '2028-02-29', false), true);
  assert.equal(opensTempDay('2028-03-03', '2028-02-29', true), false);
  assert.equal(opensTempDay('2028-02-27', '2028-02-29', false), false);
});

const column = { top: 60, bottom: 900, left: 82, right: 462 };
test('a tall PC folder menu scrolls below its row without covering the rows above', () => {
  const row = {top: 420, bottom: 466, left: 82, right: 462};
  const options = {maxWidth: 240, preferBelow: true};
  const p = placePopover(row, column, 900, 501, options);
  assert.equal(p.top, 472);
  assert.equal(p.maxHeight, 416);
  assert.equal(p.width, 240);
  assert.equal(placePopover({...row, top: 720, bottom: 766}, column, 900, 501, options).side, 'above');
});
test('⋯ popover: right under the row, right-aligned inside the list column, never wider than the column', () => {
  const row = { top: 200, bottom: 246, left: 82, right: 462 };
  const p = placePopover(row, column, 900, 300);
  assert.equal(p.side, 'below');
  assert.equal(p.top, 252);
  assert.equal(p.width, 356);
  assert.equal(p.left, 94);
  assert.ok(p.left >= column.left && p.left + p.width <= column.right);
  // A wide PC list column: at most 420 wide, still flush with the row's right end.
  const wide = placePopover({ top: 200, bottom: 246, left: 220, right: 760 }, { top: 0, bottom: 900, left: 220, right: 760 }, 900, 300);
  assert.equal(wide.width, 420);
  assert.equal(wide.left + wide.width, 748);
});

test('⋯ popover: above the row when it does not fit below; held inside the column when it fits neither way', () => {
  const low = { top: 700, bottom: 746, left: 82, right: 462 };
  const p = placePopover(low, column, 900, 300);
  assert.equal(p.side, 'above');
  assert.equal(p.top, 700 - 6 - 300);
  const tall = placePopover({ top: 300, bottom: 346, left: 82, right: 462 }, column, 900, 700);
  assert.equal(tall.side, 'below');
  assert.equal(tall.maxHeight, 900 - 12 - 72);
  assert.ok(tall.top >= 72 && tall.top + Math.min(700, tall.maxHeight) <= 888);
  // The window is shorter than the column: the window's bottom decides.
  const shortView = placePopover({ top: 400, bottom: 446, left: 82, right: 462 }, column, 600, 300);
  assert.equal(shortView.side, 'above');
});

test('V12-D6: 밀린 일 takes the right column until it is closed; 자세히 asked for still wins', () => {
  assert.equal(sideView('calendar', null, true), 'overdue');
  assert.equal(sideView('calendar', 't1', true), 'overdue');
  assert.equal(sideView('detail', 't1', true), 'detail');
  assert.equal(sideView('detail', null, true), 'overdue');
  assert.equal(sideView('calendar', 't1'), 'calendar');
});

test('V12-D2: a past day picked on a wide calendar opens 지난 날 보기; the phone and today on keep the list', () => {
  assert.equal(opensPastView('2026-11-09', '2026-11-22', 'tablet'), true);
  assert.equal(opensPastView('2026-11-21', '2026-11-22', 'pc'), true);
  assert.equal(opensPastView('2026-11-22', '2026-11-22', 'pc'), false);
  assert.equal(opensPastView('2026-11-09', '2026-11-22', 'phone'), false);
});

test('V12-D5: "이 폴더 기간으로" goes to this month, else the next open task, else the last dated task', () => {
  const t = (do_date: string | null, status = 'open') => ({ do_date, status });
  assert.equal(folderHomeDay([], '2026-11-22'), '2026-11-22');
  assert.equal(folderHomeDay([t(null)], '2026-11-22'), '2026-11-22');
  assert.equal(folderHomeDay([t('2026-11-03', 'done'), t('2027-01-10')], '2026-11-22'), '2026-11-22', 'a task this month');
  assert.equal(folderHomeDay([t('2026-10-01', 'done'), t('2027-01-10'), t('2026-12-20')], '2026-11-22'), '2026-12-20');
  assert.equal(folderHomeDay([t('2026-09-28', 'done'), t('2026-10-18', 'done'), t('2026-10-02', 'skipped')], '2026-11-22'), '2026-10-18', 'a finished folder');
});

test('V12-D5: a folder month with only a week (or month, year) task is not "할 일 없음" (Codex P2 on 3489f442)', () => {
  const t = (do_unit: string, do_date: string | null, extra = {}) => ({ folder_id: 'f', parent_id: null, deleted_at: null, do_unit, do_date, ...extra });
  assert.equal(folderPeriodInMonth([t('week', '2026-11-16')], 'f', '2026-11-01'), true);
  assert.equal(folderPeriodInMonth([t('week', '2026-11-30')], 'f', '2026-12-10'), true, 'a week running into December');
  assert.equal(folderPeriodInMonth([t('month', '2026-11-01')], 'f', '2026-12-01'), false);
  assert.equal(folderPeriodInMonth([t('year', '2026-01-01')], 'f', '2026-07-01'), true);
  assert.equal(folderPeriodInMonth([t('day', '2026-11-16'), t('none', null)], 'f', '2026-11-01'), false, 'day tasks are the dots');
  assert.equal(folderPeriodInMonth([t('week', '2026-11-16', { folder_id: 'g' }), t('week', '2026-11-16', { deleted_at: 'x' }), t('week', '2026-11-16', { parent_id: 'p' })], 'f', '2026-11-01'), false);
});

test('showing a day: a future-month day opens its folded bucket (PC time grid 원래 줄로 가기, Codex 11/30 FIX)', async () => {
  // 12/14 seen from 11/30: in the December bucket, with a task there → open the bucket, no temporary write line.
  assert.deepEqual(showDayPlan('2026-12-14', '2026-11-30', true), { write: false, openBucket: '2026-12-01' });
  // An empty future-month day also opens its bucket and gets the temporary write line.
  assert.deepEqual(showDayPlan('2026-12-14', '2026-11-30', false), { write: true, openBucket: '2026-12-01' });
  // Within the next 7 days the day row is already in the list.
  assert.deepEqual(showDayPlan('2026-12-03', '2026-11-30', true), { write: false, openBucket: null });
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = path.join(__dirname, '../../../../components/flow/task-unit/today');
  assert.ok(fs.readFileSync(path.join(root, 'TuToday.tsx'), 'utf8').includes('onShowDay={date=>{if(date<today)pickDay(date);else showDay(date);}}'), '원래 줄로 가기 goes through showDay (temp → V4Days)');
  assert.ok(fs.readFileSync(path.join(root, 'V4Days.tsx'), 'utf8').includes('const plan = showDayPlan(temp.date, today, contentRef.current(temp.date));'), 'V4Days opens the bucket from the same plan');
});
