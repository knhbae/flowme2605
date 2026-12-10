// next18 FIX 2 (12/10, Codex): on today's list a finger on repeat '체조''s title, 5px in from its left edge and 4px down,
// finished the round. elementFromPoint said the title; Chromium's touch adjustment sent the whole tap to the 44px 끝냄
// circle beside it: pointerdown/pointerup on the circle at the finger's real point (57,478, inside the title), the click
// moved to (49,480). Not the 12/9 P0-4 press growth: nothing of the title reaches over the circle (side by side, gap 0).
// abcc3fea checked only "the press began on the circle" (Codex FIX 1: still 6/6 done). A check mark now acts only when the
// finger point is inside its own box; a press that landed on the title puts the cursor in the title.
// Same Chromium (headless shell 1255) layout probe: evidence/p3-batch-20261210/support/touch-probe2.cjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ownPress, ownPressDown } from './own-press';

/** The circle as Codex measured it at 360px: x 8–52, the row from y 473.5, 46px tall. */
const circle = () => ({ getBoundingClientRect: () => ({ left: 8, right: 52, top: 473.5, bottom: 519.5 }) });

test('next18 FIX 2: 손가락이 원의 칸 안에 닿은 누름만 끝냄 — 제목 가장자리에서 원으로 옮겨진 탭은 끝내지 않고 제목에 커서', () => {
  const g = globalThis as { document?: unknown };
  const was = g.document;
  const focused: string[] = [];
  const title = { tagName: 'TEXTAREA', readOnly: false, focus: () => focused.push('title') };
  g.document = { elementFromPoint: (x: number, y: number) => (x > 52 ? title : null) };
  try {
    const mark = circle();
    // The repro: pointerdown arrives on the circle with the finger's real point inside the title; the click is moved in.
    ownPressDown({ currentTarget: mark, timeStamp: 1000, clientX: 57, clientY: 478 });
    assert.equal(ownPress({ currentTarget: mark, timeStamp: 1080, detail: 1, clientX: 49, clientY: 480 }), false, 'not finished');
    assert.deepEqual(focused, ['title'], 'the title gets the tap it meant');
    // A read-only title (store read-only) is not focused.
    title.readOnly = true;
    ownPressDown({ currentTarget: mark, timeStamp: 1500, clientX: 57, clientY: 478 });
    assert.equal(ownPress({ currentTarget: mark, timeStamp: 1560, detail: 1 }), false);
    assert.deepEqual(focused, ['title']);
    // A finger on the circle: center, and its corner next to the title.
    ownPressDown({ currentTarget: mark, timeStamp: 2000, clientX: 30, clientY: 496 });
    assert.equal(ownPress({ currentTarget: mark, timeStamp: 2090, detail: 1 }), true);
    assert.equal(ownPress({ currentTarget: mark, timeStamp: 2400, detail: 1 }), false, 'one press, one click');
    ownPressDown({ currentTarget: mark, timeStamp: 2500, clientX: 51, clientY: 477 });
    assert.equal(ownPress({ currentTarget: mark, timeStamp: 2560, detail: 1 }), true);
    // Enter / Space and assistive technology click with detail 0: always the check.
    assert.equal(ownPress({ currentTarget: mark, timeStamp: 3000, detail: 0 }), true);
    // No press on the circle, or one left long ago (cancelled, scrolled away): nothing.
    const other = circle();
    assert.equal(ownPress({ currentTarget: other, timeStamp: 3500, detail: 1 }), false);
    ownPressDown({ currentTarget: mark, timeStamp: 4000, clientX: 30, clientY: 496 });
    assert.equal(ownPress({ currentTarget: mark, timeStamp: 6000, detail: 1 }), false);
    assert.equal(focused.length, 1);
  } finally { g.document = was; }
});

test('next18 FIX 2: 반복 회차 원과 할 일 줄 원 모두 이 규칙을 쓴다', () => {
  const repeat = readFileSync(join(__dirname, '../repeat/RepeatRowV4.tsx'), 'utf8');
  assert.match(repeat, /data-v4-repeat-circle=\{view\.status\}[^]*?onPointerDown=\{ownPressDown\}\s*onClick=\{\(e\) => \{[^]*?if \(!ownPress\(e\)\) return;/);
  const line = readFileSync(join(__dirname, 'TuLine.tsx'), 'utf8');
  assert.match(line, /className=\{styles\.mark\} disabled=\{!row \|\| store\.readOnly\} onPointerDown=\{ownPressDown\} onClick=\{e => \{ if \(!ownPress\(e\)\) return; end\(\);/);
  // The circle keeps its 44px; nothing of the title reaches over it.
  const css = readFileSync(join(__dirname, '../repeat/RepeatEdit.module.css'), 'utf8');
  assert.match(css, /\.mark \{[^}]*width: 44px;[^}]*min-width: 44px;/);
  assert.ok(!/\.titleInput[^{]*::before|\.titleInput \{[^}]*margin-left: -/.test(css), 'the title reaches nowhere over the circle');
});
