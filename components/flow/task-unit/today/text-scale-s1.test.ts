// 폰 글자 크기 1단계 (12/8, "글자 크기 적용 안됨, 다른 앱은 적용됨" → '폰 설정 따르기'): the app shell asks Android Chrome to put
// the phone's text size into 1rem (<meta name="text-scale" content="scale">), and the Today list's text is in rem with the
// same px at 100% (16px = 1rem). Rows that hold one line keep their 100% height and grow with that line.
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
/** px of a rem value at the default 16px root; NaN for anything else. */
const px = (value: string) => /^[\d.]+rem$/.test(value) ? parseFloat(value) * 16 : NaN;

test('the app shell opts into the phone text size (Chrome text-scale meta)', () => {
  const page = read('app/alpha/tu/page.tsx');
  assert.match(page, /other:\s*\{\s*'text-scale':\s*'scale'\s*\}/);
  // One shell only: the public Flow pages keep the browser's own text handling for now.
  assert.doesNotMatch(read('app/alpha/f/[flowId]/page.tsx'), /text-scale/);
  // A px font-size on the root would stop the scaling (Chrome guide); none is set.
  assert.doesNotMatch(read('app/globals.css'), /(^|[\s,}])(html|:root)\s*\{[^}]*font-size/);
});

test('Today list text is rem, the same px at 100%', () => {
  const v4 = read('components/flow/task-unit/today/TuTodayV4.module.css');
  const cases: Array<[string, string, number, number?]> = [
    // [rule marker, a unique part of the rule, font px, line-height px]
    ['.section :global([data-tu-line] textarea) {', 'padding-block: 12px', 16, 22], // 할 일 제목·메모
    ['.timeAbove {', 'margin-bottom: 1px', 12, 16], // 시간·폴더 이름표
    ['.phoneTop5 .phoneDateHead b {', 'font-weight: 700', 18], // 날짜 머리 (위)
    ['.root :global([data-tu-scroll="days"]) .section > h2.dh > button {', 'min-height: 40px', 14, 20], // 날짜 머리 (다가오는 일)
    ['.root .s1 {', 'border-block-start', 15, 22], // 구역 머리
    ['.root .section :global(section[data-v4-group]) .s2 {', 'min-height: 32px', 13, 18], // 폴더 머리
    ['.root .f3 {', 'min-height: 36px', 13, 18], // 접기 줄
  ];
  for (const [marker, part, font, line] of cases) {
    const r = rule(v4, marker);
    assert.ok(r.includes(part), marker + ' is the rule meant');
    assert.equal(px(/font-size:\s*([^;]+);/.exec(r)?.[1] ?? ''), font, marker + ' font-size');
    if (line !== undefined) assert.equal(px(/line-height:\s*([^;]+);/.exec(r)?.[1] ?? ''), line, marker + ' line-height');
  }
  // The circle and ⋯ columns follow the title's first line and keep their 46px (44px under 다가오는 일) at 100%.
  assert.match(rule(v4, '.section :global([data-tu-line] [data-tu-handle]) {'), /min-height:\s*max\(46px, calc\(1\.375rem \+ 24px\)\)/);
  assert.match(rule(v4, '.root .futureSection :global([data-tu-line] [data-tu-handle]) {'), /min-height:\s*max\(44px, calc\(1\.375rem \+ 22px\)\)/);
  // A timed row's circle moves down with the time line above the title (10px at 100%).
  assert.match(rule(v4, '.mainTimed > button:first-child,'), /margin-top:\s*calc\(1rem - 6px\)/);
  // The today spacer and the write line in its place keep one height (32px at 100%).
  assert.match(rule(v4, '.root .todaySpacer {'), /height:\s*calc\(1\.375rem \+ 10px\)/);
  // A due chip grows with its text (24px at 100%).
  const info = rule(read('components/flow/task-unit/v14-ui.module.css'), '.info {');
  assert.match(info, /height:\s*1\.5rem;/);
  assert.match(info, /font-size:\s*\.75rem;/);
});
