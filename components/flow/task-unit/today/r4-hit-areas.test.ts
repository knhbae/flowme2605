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

test('R4 시각 아래 제목: 위로 12px 넓혀 44px, 같은 만큼 margin으로 되돌려 줄 높이·글자 자리는 그대로; 시각 버튼이 위에 남는다', () => {
  const v4 = css('TuTodayV4.module.css');
  const today = rule(v4, '.section :global([data-tu-line]) .titleColTimed textarea,\n.dueg :global([data-tu-line]) .titleColTimed textarea'.replace(/\n/g, v4.includes('\r\n') ? '\r\n' : '\n'));
  const later = rule(v4, '.root .futureSection :global([data-tu-line]) .titleColTimed textarea');
  const rep = rule(css('../repeat/RepeatEdit.module.css'), '.titleColTimed .titleInput');
  // [rule, the min-height it had before]: the press box is 44 (or the old height + 12), the flow height is the old one.
  for (const [decl, before] of [[today, 32], [later, 30], [rep, 32]] as const) {
    const top = decl.includes('padding-block') ? px(decl, 'padding-block')[0] : px(decl, 'padding')[0];
    assert.equal(top, 12, 'padding reaches 12px up');
    assert.equal(px(decl, 'margin-top')[0], -12, 'and the same margin gives it back');
    assert.equal(px(decl, 'min-height')[0], before + 12, 'the box grows by exactly that');
    assert.ok(px(decl, 'min-height')[0] >= 42);
  }
  assert.equal(px(today, 'min-height')[0], 44);
  
  assert.match(rule(css('../repeat/RepeatEdit.module.css'), '.timeBtn'), /position: relative;/);
  // 12/9 QA FIX: the time's press box stops at its own row's bottom (14px up, none down), so the title's first line stays the title's.
  assert.match(v4, /\.root \.timeAbove > button \{ position: relative; min-height: 30px; padding-bottom: 0; margin-bottom: 0; \}/);
  assert.match(rule(css('../repeat/RepeatEdit.module.css'), '.timeBtn'), /min-height: 30px;\s+padding: 14px 14px 0 0;\s+margin: -14px -14px 0 0;/);
  // The fixed-height write lines set their own padding; they take the margin back too (no 12px jump while writing).
  assert.equal((v4.match(/padding-block: (?:12|4)px; margin-top: 0; line-height: 1\.375rem;/g) ?? []).length, 2);
});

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
