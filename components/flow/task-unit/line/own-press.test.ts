// next18 FIX 2 (12/10, Codex): on today's list a finger on repeat '체조''s title, 5px in from its left edge and 4px down,
// finished the round. elementFromPoint said the title; Chromium's touch adjustment sent the tap (click) to the 44px 끝냄
// circle beside it, while the press (pointerdown) stayed on the title. Not the 12/9 P0-4 press growth: no ::before or
// padding of the title reaches the circle (it sits beside it, gap 0). A check mark now acts only on a press that began on it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ownPress, ownPressDown } from './own-press';

test('next18 FIX 2: 누름이 체크 칸에서 시작한 클릭만 끝냄 — 제목에서 옮겨 온 탭(pointerdown 없음)은 아무것도 하지 않는다', () => {
  const mark = {}, title = {};
  // The repro: the press began on the title; touch adjustment delivers the click to the circle.
  ownPressDown({ currentTarget: title, timeStamp: 1000 });
  assert.equal(ownPress({ currentTarget: mark, timeStamp: 1080, detail: 1 }), false, 'a tap moved onto the circle does not finish');
  // A finger (or the mouse) on the circle itself.
  ownPressDown({ currentTarget: mark, timeStamp: 2000 });
  assert.equal(ownPress({ currentTarget: mark, timeStamp: 2090, detail: 1 }), true);
  assert.equal(ownPress({ currentTarget: mark, timeStamp: 2400, detail: 1 }), false, 'one press, one click');
  // Enter / Space and assistive technology click with detail 0: always the check.
  assert.equal(ownPress({ currentTarget: mark, timeStamp: 3000, detail: 0 }), true);
  // A press left long ago (cancelled, scrolled away) does not count for a later moved tap.
  ownPressDown({ currentTarget: mark, timeStamp: 4000 });
  assert.equal(ownPress({ currentTarget: mark, timeStamp: 6000, detail: 1 }), false);
});

test('next18 FIX 2: 반복 회차 원과 할 일 줄 원 모두 이 규칙을 쓴다', () => {
  const repeat = readFileSync(join(__dirname, '../repeat/RepeatRowV4.tsx'), 'utf8');
  assert.match(repeat, /data-v4-repeat-circle=\{view\.status\}[^]*?onPointerDown=\{ownPressDown\}\s*onClick=\{\(e\) => \{[^]*?if \(!ownPress\(e\)\) return;/);
  const line = readFileSync(join(__dirname, 'TuLine.tsx'), 'utf8');
  assert.match(line, /className=\{styles\.mark\} disabled=\{!row \|\| store\.readOnly\} onPointerDown=\{ownPressDown\} onClick=\{e => \{ if \(!ownPress\(e\)\) return; end\(\);/);
  // The circle and the title stay side by side: the circle is 44px wide, nothing of the title reaches over it.
  const css = readFileSync(join(__dirname, '../repeat/RepeatEdit.module.css'), 'utf8');
  assert.match(css, /\.mark \{[^}]*width: 44px;[^}]*min-width: 44px;/);
  assert.ok(!/\.titleInput[^{]*::before|\.titleInput \{[^}]*margin-left: -/.test(css), 'the title reaches nowhere over the circle');
});
