// 폰 글자 크기 2단계 (12/8): the rest of the phone screens follow the phone's text size (rem, the same px at 100%): the app top
// bar, calendar, the ⋯ menu, 보기, 자세히, the repeat sheet, the folder page, the move sheet's chips and the timetable. Two places
// stop growing at 150% because their box is fixed: the text inside a timetable block and the move sheet's week strip.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.join(__dirname, '../../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const rule = (css: string, marker: string) => {
  const at = css.indexOf(marker);
  assert.ok(at >= 0, 'missing CSS rule ' + marker);
  return css.slice(at, css.indexOf('}', at) + 1);
};
const pxFont = /(^|[\s;{])(font-size|line-height):\s*\d+(\.\d+)?px/m;
/** px of a rem value at the default 16px root; NaN for anything else. */
const px = (value: string) => /^[\d.]+rem$/.test(value) ? parseFloat(value) * 16 : NaN;
const font = (r: string) => px(/font-size:\s*([^;]+);/.exec(r)?.[1] ?? '');

test('whole screens have no px text left', () => {
  for (const file of [
    'components/flow/task-unit/today/TaskDetail.module.css', // 자세히
    'components/flow/task-unit/today/TaskMenu.module.css', // ⋯ menu
    'components/flow/task-unit/line/FolderPicker.module.css', // folder chips and 폴더 고르기
    'components/flow/task-unit/repeat/RepeatRuleSheet.module.css', // 반복 sheet
    'components/flow/task-unit/today/DatePick.module.css', // 옮기기 chips
    'components/flow/task-unit/today/MobileTimetable.module.css', // 시간표
    'components/flow/task-unit/calendar/CalendarV12.module.css', // 캘린더
    'components/flow/task-unit/actions/UnderSheet.module.css', // ⋯ → 다른 할 일 아래로
  ]) assert.doesNotMatch(read(file), pxFont, file);
  // The folder v2 page (and its sheets and toast) up to the today v14 parts.
  const v14 = read('components/flow/task-unit/v14-ui.module.css');
  assert.doesNotMatch(v14.slice(0, v14.indexOf('/* ---------- 오늘 화면 (M5')), pxFont);
});

test('the shared files: top bar, ⋯ menu, 보기 and 자세히 are rem with the same px at 100%', () => {
  const v4 = read('components/flow/task-unit/today/TuTodayV4.module.css');
  const cases: Array<[string, number]> = [
    ['\n.title { font-size', 26], ['.top5 .title {', 22], ['\n.mon { font-size', 16], ['.root .rt > .addbtn {', 13], // 앱 윗줄
    ['\n.menuMeta {', 13], ['\n.tlb {', 12], ['.root .ls > button, .root .ls > a {', 16], ['.root .qd > button {', 13], // ⋯ 메뉴
    ['.root .dback {', 16], ['\n.dtitleInput {', 18], ['.root .drow {', 16], ['\n.dl {', 13], ['.root .addf > button {', 13], // 자세히
  ];
  for (const [marker, size] of cases) assert.equal(font(rule(v4, marker)), size, marker);
  assert.match(rule(v4, '\n.dscope {'), /height:\s*1\.375rem/); // the scope badge grows with its word
  // Titles of the sheets drawn with .menu (⋯, 폴더로 걸러 보기, …) grow with their rows.
  assert.match(v4, /:global\(\[data-v4-text-scale\]\) \.shRow > \.shTitle, \.menu \.shRow > \.shTitle \{ font-size: 1\.125rem; line-height: 1\.625rem; \}/);
  // 보기 and the other D4 sheets mark themselves so their title grows too.
  assert.match(read('components/flow/task-unit/today/D4Parts.tsx'), /aria-label=\{label \?\? title\} data-v4-text-scale=""/);
  const d4 = read('components/flow/task-unit/today/TodayD4.module.css');
  assert.equal(font(rule(d4, '.item, .dayList > button {')), 16);
  assert.equal(font(rule(d4, '\n.meta {')), 13);
  assert.equal(font(rule(d4, '\n.menuBtn.menuBtn {')), 13); // 보기 in the top bar
});

test('calendar cells grow with their number and keep 58px at 100%; a narrow cell drops the holiday name', () => {
  const cal = read('components/flow/task-unit/calendar/CalendarV12.module.css');
  // 3 + circle + 1 + name line + 3 + dots 6 + 8 = 58px at 100% (circle 24 = .875rem + 10px, name line 13 = .8125rem).
  assert.match(rule(cal, '.cells button {'), /height:\s*calc\(1\.6875rem \+ 31px\)/);
  assert.match(rule(cal, '.cells button > b {'), /width:\s*calc\(\.875rem \+ 10px\); height:\s*calc\(\.875rem \+ 10px\)/);
  assert.match(rule(cal, '.weekdays span {'), /height:\s*1\.375rem; line-height:\s*1\.375rem/);
  // The grid is the container: under three letters of the name per cell (7 × 3 × .6875rem ≈ 14.4rem) the name hides.
  assert.match(rule(cal, '.grid {'), /container-type:\s*inline-size/);
  assert.match(cal, /@container \(max-width: 14\.4rem\) \{ \.holidayName \{ display: none; \} \}/);
});

test('bottom tabs never wrap; timetable block text stops growing at 150%', () => {
  // Five tabs share the phone width (78px each on a 390px phone, 72px on 360px): the longest label '캘린더' is 66px at
  // 200% (24px), so the label grows all the way and only never wraps; the icon stays 22px.
  const nav = rule(read('components/flow/task-unit/today/TodayD4.module.css'), '.nav > button {');
  assert.match(nav, /font-size:\s*\.75rem;/);
  assert.match(nav, /white-space:\s*nowrap/);
  // A block's height is its time (30 minutes = 40px), so the words inside stop at 150%; the hour labels and sheets grow.
  const tt = read('components/flow/task-unit/today/MobileTimetable.module.css');
  assert.match(rule(tt, '\n.t {'), /font-size:\s*min\(\.875rem, 21px\); line-height:\s*min\(1\.25rem, 30px\)/);
  assert.match(rule(tt, '\n.tm {'), /font-size:\s*min\(\.75rem, 18px\)/);
  assert.match(rule(tt, '.hour {'), /font-size:\s*\.75rem;[^}]*transform:\s*translateY\(-\.4375rem\)/);
  assert.equal(font(rule(tt, '.sheet h3 {')), 18);
  // The move sheet's week strip follows the phone width at 100% and grows up to 150%.
  assert.match(rule(read('components/flow/task-unit/line/PropertyBar.module.css'), '.week > button {'), /font-size:\s*min\(clamp\(\.75rem, 3\.6vw, \.9375rem\), 18px\)/);
});

test('repeat sheet: the start day drops under its row before its year is cut; the mode buttons take two lines', () => {
  const css = read('components/flow/task-unit/repeat/RepeatRuleSheet.module.css');
  // 130px at 100% (two fields share the row on every phone), 210px at 150%, 290px at 200%: wider than half the sheet, so the
  // start day and the time each take a whole row (label above, input below) and the full date shows.
  assert.match(rule(css, '.fieldRow > .field {'), /flex-basis:\s*max\(130px, calc\(10rem - 30px\)\)/);
  // '달력 날짜대로', '며칠·몇 주 간격으로', '날짜까지' wrap at a space, never inside a word: a column is never narrower than its
  // longest word ('날짜까지' takes room from '몇 번'), and at 100% the columns stay equal.
  assert.match(rule(css, '\n.seg {'), /grid-template-columns:\s*repeat\(2, minmax\(min-content, 1fr\)\)/);
  assert.match(rule(css, '\n.seg3 {'), /grid-template-columns:\s*repeat\(3, minmax\(min-content, 1fr\)\)/);
  const seg = rule(css, '\n.segBtn {');
  assert.match(seg, /white-space:\s*normal/);
  assert.match(seg, /word-break:\s*keep-all/);
  assert.match(seg, /overflow-wrap:\s*break-word/);
  assert.doesNotMatch(seg, /text-overflow:\s*ellipsis/);
});