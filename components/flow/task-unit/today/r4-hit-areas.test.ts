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

test('R4 다른 날 하위 줄 (next17 핵심 줄 A): 이름 아래 ↳ 위, 각자 44px, 시각은 줄 끝 [언제] 알약', () => {
  const dd = css('TaskDetail.module.css');
  assert.match(rule(dd, '.subBody'), /display: flex; flex-direction: column;/, 'parent below the title');
  assert.match(rule(dd, '.subBody > .subMain.subMain'), /min-height: 44px;/);
  assert.match(rule(dd, '.subParentLink.subParentLink'), /min-width: 44px;[^}]*min-height: 44px;/);
});

test('오늘 목록에서 메뉴와 쓰기 줄을 맞추고 연결된 일은 제목만 줄인다', () => {
  const v4 = css('TuTodayV4.module.css'), ongoing = css('Ongoing.module.css'), link = css('after/After.module.css');
  assert.match(rule(v4, '.mainTimed > :global([data-tu-handle])'), /margin-top: calc\(1rem - 2px\)/);
  assert.match(rule(ongoing, '.tail'), /align-self: start/);
  assert.match(rule(ongoing, '.fold, .dots'), /min-width: 44px; min-height: 44px/);
  assert.match(rule(v4, '.root .bucketAdd'), /padding: 0 16px 0 46px/);
  assert.match(rule(link, '.tails .tail'), /min-width: 44px;[^}]*min-height: 44px/);
  assert.match(rule(link, '.tails .tail'), /white-space: nowrap/);
  assert.match(rule(link, '.tailTitle'), /text-overflow: ellipsis/);
});

test('시간 표시와 검색 결과 간격, 설정과 상세의 누르는 영역', () => {
  assert.match(rule(css('../line/TuLine.module.css'), '.tag:has(> [data-row-when])'), /align-self: start; min-height: max\(44px/);
  assert.match(css('../daily/Daily.module.css'), /input\[type=search\] \+ \[role=status\] \{margin:12px/);
  assert.match(rule(css('../reward/Reward.module.css'), '.baseBtn'), /min-height: 44px/);
  assert.match(rule(css('after/After.module.css'), '.cut'), /min-width: 44px; min-height: 44px/);
  assert.match(rule(css('TuTodayV4.module.css'), '.dtitleInput:not(:focus)'), /text-overflow: ellipsis/);
});
