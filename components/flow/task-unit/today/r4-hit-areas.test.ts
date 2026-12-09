// 12/9 stage-1 R4 (ux-eval round 2, 44px table): press areas under 44px grow without moving anything — the date sheet's
// month arrows, a title under its time, and an other-day subtask's name, time and '↳ 위' link. Each growth is either an
// overlay (::before, no layout) or padding taken back by the same negative margin, so the rows keep their heights.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const css = (rel: string) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
/** The declarations of the first rule whose selector text is exactly `selector`. */
function rule(src: string, selector: string): string {
  const at = src.indexOf('\n' + selector + ' {') + 1;
  assert.ok(at > 0, 'rule ' + selector);
  return src.slice(at + selector.length + 2, src.indexOf('}', at));
}
const px = (decl: string, prop: string) => {
  const m = new RegExp('(?:^|;|\\s)' + prop + ':\\s*([^;]+)').exec(decl);
  assert.ok(m, prop + ' in ' + decl);
  return m![1].trim().split(/\s+/).map(v => parseFloat(v));
};

test('R4 날짜 시트: ‹ › 누르는 곳이 44px — 안쪽으로 덮는 ::before, 화살표·제목은 그대로', () => {
  const bar = css('../line/PropertyBar.module.css');
  assert.match(rule(bar, '.month > button:first-child, .month > button:last-child'), /position: relative/);
  const over = rule(bar, '.month > button:first-child::before, .month > button:last-child::before');
  assert.match(over, /content: ""; position: absolute; top: 0; bottom: 0; width: max\(100%, 44px\)/);
  assert.match(rule(bar, '.month > button:first-child::before'), /left: 0/, 'the left arrow reaches right, into the empty middle');
  assert.match(rule(bar, '.month > button:last-child::before'), /right: 0/, 'the right arrow reaches left');
});

// 12/9 QA: a title under its time stays as it was (32px). Stretching it up made a phone tap at its left edge land on '끝냄' (Chrome touch adjustment);
// stage 2 moves the time into the row's [언제] pill, which removes the stack.

test('R4 다른 날 하위 줄: 이름은 44px, 시각·↳ 위는 36px까지 — 겹침 없이 ::before로만', () => {
  const dd = css('TaskDetail.module.css');
  assert.match(rule(dd, '.subBody > .subMain.subMain, .subTime.subTime, .subParentLink.subParentLink'), /position: relative/);
  const all = rule(dd, '.subBody > .subMain.subMain::before, .subTime.subTime::before, .subParentLink.subParentLink::before');
  const [edge] = px(all, 'inset');
  assert.equal(28 - 2 * edge, 36, "time and '↳ 위': 4px into the name's empty bottom edge and the body's 4px bottom padding");
  const name = rule(dd, '.subBody > .subMain.subMain::before');
  const [top, , bottom] = px(name, 'inset');
  assert.equal(28 - top - bottom, 44, "the name: 4px of the body's top padding + 28 + 12 over the meta line");
  // The rows themselves keep their sizes.
  assert.match(rule(dd, '.subBody > .subMain.subMain'), /flex: none; min-height: 28px;/);
  assert.match(rule(dd, '.subBody'), /padding-block: 4px;/);
});
