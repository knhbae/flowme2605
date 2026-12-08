// 12/8 Codex QA P1 (FIX 1): on a write line (no task yet, 오늘 · 폴더 · 캘린더) the dashed circle was a disabled 끝냄 button, so a
// tap on it left the title field and the typing went nowhere. Rule: the circle, and the rest of that row, is the title field.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
const { writeLineTap } = req('./TuLine') as typeof import('./TuLine');

/** A tap target: the row (no control above it), or one inside a control matched by `inside`. */
const at = (inside: string | null) => ({ closest: (q: string) => (inside && q.split(',').some(s => s.trim().startsWith(inside)) ? {} : null) });
const press = (target: unknown) => { let prevented = 0; return { e: { target: target as EventTarget, preventDefault: () => { prevented++; } }, prevented: () => prevented }; };

test('the circle and the row of a write line hand a tap to its title field', () => {
  let focused = 0, active: unknown = null;
  const field = { current: { focus: () => { focused++; active = field.current; } } };
  const tap = writeLineTap(field, () => active);
  const row = press(at(null));
  tap.onMouseDown(row.e);
  assert.equal(row.prevented(), 1, 'the press does not take the focus away (the caret, a composition)');
  tap.onClick(row.e);
  assert.equal(focused, 1, 'the title field takes the typing');
  // Already writing there (a Korean composition going on): the tap neither blurs nor refocuses it.
  const again = press(at(null));
  tap.onMouseDown(again.e);
  tap.onClick(again.e);
  assert.deepEqual([again.prevented(), focused], [1, 1], 'kept, not refocused');
  // The field itself and live controls in the row keep their own taps.
  for (const own of ['textarea', 'input', 'a[href]', 'button:not(:disabled)']) {
    const p = press(at(own));
    tap.onMouseDown(p.e);
    tap.onClick(p.e);
    assert.equal(p.prevented(), 0, own);
  }
  assert.equal(focused, 1);
});

test('TuLine wires it on a write line only, and the disabled circle and ⋯ let the tap through', () => {
  const src = fs.readFileSync(path.join(__dirname, 'TuLine.tsx'), 'utf8');
  assert.ok(src.includes('const writeTap = !row && !store.readOnly ? writeLineTap(field, () => document.activeElement) : undefined;'));
  assert.match(src, /<div className=\{styles\.main [^\n]*\n[^\n]*\n[^\n]*\{\.\.\.writeTap\}>/, 'on the row (.main) that holds the circle');
  const css = fs.readFileSync(path.join(__dirname, 'TuLine.module.css'), 'utf8');
  assert.ok(css.includes('.line:has(textarea[data-tu-blank="true"]) > .main :is(.mark, .menu):disabled { pointer-events: none; }'));
});

// 12/8 Codex QA r2 P1: on 오늘 a tap on an open write line's circle (a tap through to its row) counted as a gap, so the
// '+ 새 할 일' popup came back, ate the first '하위로' and the next caret tap. Rule: a tap inside an open write line is not a gap.
test('r2: a tap inside an open write line (its circle, its row) is no write-anywhere gap; other rows keep their gaps', () => {
  Object.assign(globalThis, { React: req('react') }); // write-anywhere's imports render JSX at load (FolderIcon)
  const wa = req('../today/write-anywhere') as typeof import('../today/write-anywhere');
  assert.equal(typeof wa.notAGap, 'function', 'the gap test the click and the touch-snap paths share');
  const lineOf = (blank: string) => ({ querySelector: (q: string) => (q === 'textarea[data-tu-title]' ? { dataset: { tuBlank: blank } } : null) });
  /** An element whose `closest` answers the selectors in `hits` (a selector list matches when one part does). */
  const el = (hits: Record<string, unknown>) => ({ closest: (q: string) => { for (const [k, v] of Object.entries(hits)) if (q === k || q.split(',').some(s => s.trim() === k)) return v; return null; } }) as unknown as Element;
  const writeLine = lineOf('true'), taskLine = lineOf('false');
  assert.equal(wa.notAGap(el({ '[data-tu-line]': writeLine })), true, 'the open write line: its row under the let-through circle');
  assert.equal(wa.notAGap(el({ '[data-tu-line]': taskLine })), false, "a task line's padding below its title stays a gap");
  assert.equal(wa.notAGap(el({})), false, 'the day itself stays a gap');
  assert.equal(wa.notAGap(el({ a: {} })), true, 'a link (any control) is never a gap');
  assert.equal(wa.notAGap(el({ '[data-tu-line-board]': {}, '[data-tu-line]': taskLine })), true, "the write line's board of chips");
  const src = fs.readFileSync(path.join(__dirname, '../today/write-anywhere.tsx'), 'utf8');
  assert.ok(src.includes('if (!t || notAGap(t) || sheetTakesTap(t)) return;'), 'the click path');
  assert.ok(src.includes('if (!gapHit || (el.contains(gapHit) && !notAGap(gapHit))) {'), 'the touch-snapped path');
});

test('P2: on PC the folder page write line skips the ⋮⋮ grip margin its rows do not have (stronger than TaskActions)', () => {
  const css = fs.readFileSync(path.join(__dirname, '../folders/FolderWrite.module.css'), 'utf8');
  assert.ok(css.includes('.write.write[data-v14-folder-write] :global([data-tu-line]:has(> [data-tu-grip])) > div:first-child { margin-inline-start: 0; }'));
  assert.ok(css.includes('.write :global([data-tu-line] > [data-tu-grip]) { display: none; }'));
  const grip = fs.readFileSync(path.join(__dirname, '../actions/TaskActions.module.css'), 'utf8');
  assert.ok(grip.includes('[data-tu-line]:has(> [data-tu-grip]) > div:first-child'), 'the margin it undoes');
  const folder = fs.readFileSync(path.join(__dirname, '../folders/FolderWriteLine.tsx'), 'utf8');
  assert.ok(folder.includes('data-v14-folder-write'), 'the attribute the rule keys on');
});
