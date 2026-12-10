// P3 (12/10): for the few seconds a 되돌리기 notice shows (after 미루기 and the like), it covered the middle of the 폴더 지우기
// sheet's two buttons: that sheet's layer is 15, the notice's 18, both at the bottom. The notice's layer stays 18 (c001d22f:
// at 100 it covered every sheet). One rule instead: while a sheet or dialog is open, the notice and the finish mini bar move
// to the top of the screen, so no sheet's buttons are under them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = join(__dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const rule = (css: string, selector: string) => {
  const at = css.indexOf(selector + ' {');
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1);
};

test('P3: 시트가 열려 있으면 되돌리기 알림과 끝냄 미니바는 화면 위쪽으로 비킨다 (층은 18 그대로)', () => {
  const d4 = read('today/TodayD4.module.css'), bar = read('today/FinishBar.module.css');
  assert.match(rule(d4, '\n.snack'), /z-index: 18;/, 'the layer stays 18');
  assert.match(rule(bar, '\n.bar'), /z-index: 18;/);
  for (const [css, selector] of [[d4, ':global(body:has([aria-modal="true"])) .snack'], [bar, ':global(body:has([aria-modal="true"])) .bar']] as const) {
    const r = rule(css, selector);
    assert.ok(r, selector);
    assert.match(r, /top: max\(12px, env\(safe-area-inset-top\)\); bottom: auto;/, 'moves to the top');
    assert.ok(!/z-index/.test(r), 'does not change its layer');
  }
  // The repro: 폴더 지우기 is a sheet under the notice's layer, and it says aria-modal, so the rule above applies to it.
  const folders = read('folders/FoldersView.tsx');
  assert.match(folders, /<div className=\{styles\.overlay\}><SheetSection [^>]*role="dialog" aria-modal="true" aria-label="폴더 지우기"/);
  assert.match(rule(read('today/TuToday.module.css'), '\n.overlay'), /z-index: 15;/);
  // Its sheet is at most 75% of the screen high, so the notice at the top clears it.
  assert.match(rule(read('today/TuToday.module.css'), '\n.sheet'), /max-height: 75dvh;/);
});
