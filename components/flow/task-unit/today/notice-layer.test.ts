// next16b FIX 1 (12/9, Codex): on a phone, 밀린 일 → 전체 미루기 → 4일 미루기 saved, but its 되돌리기 notice (z-index 18) sat
// under the 밀린 일 screen (80), which took the taps: 되돌리기 could be pressed only after going back. One layer rule now: the
// notice that undoes what was just done (TodayD4 .snack, FinishBar .bar) is above every other layer in task-unit CSS.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = join(__dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? cssFiles(path) : name.endsWith('.css') ? [path] : [];
  });
}
const zOf = (css: string, rule: RegExp) => Number(rule.exec(css)?.[1]);

test('next16b FIX 1: 되돌리기 알림은 밀린 일 화면과 Flow 미루기 시트, 그 밖의 모든 층보다 위에 있다', () => {
  const snack = zOf(read('today/TodayD4.module.css'), /\n\.snack \{[^}]*?z-index: (\d+);/);
  const bar = zOf(read('today/FinishBar.module.css'), /\n\.bar \{[^}]*?z-index: (\d+);/);
  assert.equal(snack, 100);
  assert.equal(bar, snack, 'the finish mini bar is the same notice layer');
  // The two layers from the repro.
  assert.ok(snack > zOf(read('daily/Overdue.module.css'), /\.screen \{[^}]*?z-index: (\d+);/), '밀린 일 screen');
  assert.ok(snack > zOf(read('flows/FlowDelay.module.css'), /\.layer \{[^}]*?z-index: (\d+);/), 'Flow 미루기 sheet');
  // Every other z-index in task-unit CSS stays under it, so no screen or sheet covers 되돌리기 again.
  const over: string[] = [];
  for (const file of cssFiles(root)) {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}]*)\{[^}]*?z-index:\s*(\d+)/g)) {
      const selector = m[1].trim(), z = Number(m[2]);
      const notice = (file.endsWith('TodayD4.module.css') && /(^|\s)\.snack$/.test(selector))
        || (file.endsWith('FinishBar.module.css') && selector === '.bar');
      if (!notice && z >= snack) over.push(file.slice(root.length + 1) + ' ' + selector + ' ' + z);
    }
  }
  assert.deepEqual(over, []);
});
