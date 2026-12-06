import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { glyphBox, isFuzzedTextareaHit } = req('./write-anywhere') as typeof import('./write-anywhere');

test('glyphBox keeps timed header top wrapper while capping bottom at the textarea bottom', () => {
  const col = {
    getBoundingClientRect: () => ({ top: 90, bottom: 162, height: 72, left: 40, right: 340, width: 300 }),
  };
  const field = {
    getBoundingClientRect: () => ({ top: 104, bottom: 150, height: 46, left: 40, right: 340, width: 300 }),
    closest: (selector: string) => (selector === '[data-v4-title-col]' ? col : null),
  } as unknown as HTMLTextAreaElement;

  const box = glyphBox(field);
  assert.equal(box.top, 90, 'timed row top wrapper stays clickable as title');
  assert.equal(box.bottom, 150, 'space below the textarea bottom is never swallowed as title');
});

test('isFuzzedTextareaHit catches Chromium touch adjustment from repeat gap & band while keeping title/memo taps editable', () => {
  const makeField = (rect: { top: number; bottom: number }, attrs: string[], colRect?: { top: number; bottom: number }) => ({
    getBoundingClientRect: () => ({ ...rect, height: rect.bottom - rect.top, left: 49, right: 318.765625, width: 269.765625 }),
    hasAttribute: (name: string) => attrs.includes(name),
    closest: (selector: string) => (selector === '[data-v4-title-col]' && colRect
      ? { getBoundingClientRect: () => ({ ...colRect, height: colRect.bottom - colRect.top, left: 49, right: 318.765625, width: 269.765625 }) }
      : null),
  }) as unknown as HTMLTextAreaElement;

  // Exact 390px repeat-gap-trace coordinates: repeat 2 title is [316.875..362.875]
  const repeat2 = makeField({ top: 316.875, bottom: 362.875 }, ['data-v4-repeat-title'], { top: 316.875, bottom: 362.875 });
  assert.equal(isFuzzedTextareaHit(repeat2, 311.875), true, 'between-repeats 10px gap tap fuzzed onto repeat 2');
  assert.equal(isFuzzedTextareaHit(repeat2, 368.875), true, 'below-repeats 12px band tap fuzzed onto repeat 2');
  assert.equal(isFuzzedTextareaHit(repeat2, 340), false, 'direct tap on repeat title edits normally');
  assert.equal(isFuzzedTextareaHit(repeat2, 316.875), false, 'top edge of title box stays editable');
  assert.equal(isFuzzedTextareaHit(repeat2, 362.875), false, 'bottom edge of title box stays editable');

  // Timed row top wrapper stays editable as title
  const timed = makeField({ top: 104, bottom: 150 }, ['data-tu-title'], { top: 90, bottom: 150 });
  assert.equal(isFuzzedTextareaHit(timed, 95), false, 'timed row top header stays editable');
  assert.equal(isFuzzedTextareaHit(timed, 155), true, 'below timed row textarea is a gap');

  // Repeat band is rendered as an interactive button so Chromium touch adjustment does not snap it to the textarea above
  const inlineSrc = fs.readFileSync(path.join(__dirname, 'TodayInlineBlock.tsx'), 'utf8');
  const dayBlockSrc = fs.readFileSync(path.join(__dirname, 'DayBlock.tsx'), 'utf8');
  assert.ok(inlineSrc.includes('<button type="button" tabIndex={-1} className={d4.repeatBand} data-v4-repeat-band=""'));
  assert.ok(dayBlockSrc.includes('<button type="button" tabIndex={-1} className={d4.repeatBand} data-v4-repeat-band=""'));
});

test('CalendarView stays static (zero blank transition) while non-initial tab & sheets share one v4-parts lazy chunk', async () => {
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.equal(tuTodaySrc.includes("from '../calendar/CalendarView'"), true, 'CalendarView stays static so first switch never blanks');
  assert.equal(tuTodaySrc.includes("from './lazy-part'"), false, 'TuToday does not add extra lazy-part runtime entry points');
  for (const staticForbidden of [
    "from '../folders/FoldersView'",
    "from '../daily/DailyScreens'",
    "from '../daily/OverduePanel'",
    "from '../export/ExportSheet'",
    "from '../settings/NotificationSettings'",
    "from '../account/AccountRemovalResult'",
    "from './ConflictPick'",
    "from './SaveSheet'",
    "from './D4Parts'",
    "compute/search",
    "highlightDailyTarget",
  ]) {
    assert.equal(tuTodaySrc.includes(staticForbidden), false, `TuToday.tsx must lazy-load ${staticForbidden}`);
  }

  const previewCtxSrc = fs.readFileSync(path.join(__dirname, 'preview-context.ts'), 'utf8');
  const runtimeDynamicImports = previewCtxSrc.replace(/typeof\s+import\(/g, '').match(/\bimport\(/g) ?? [];
  assert.equal(runtimeDynamicImports.length, 1, 'preview-context.ts keeps exactly one runtime dynamic import entry point (G-02 runtime)');
  assert.ok(previewCtxSrc.includes("import('./v4-parts')"));

  const v4PartsSrc = fs.readFileSync(path.join(__dirname, 'v4-parts.ts'), 'utf8');
  assert.equal(v4PartsSrc.includes("import('./record/RecordSlots')"), false, 'v4-parts.ts does not eagerly preload RecordSlots');

  const v4Parts = await import('./v4-parts');
  for (const fn of [
    v4Parts.V4Days, v4Parts.TodayInlineBlock, v4Parts.TodayDoneFold, v4Parts.RepeatRowV4, v4Parts.RepeatDetailHost,
    v4Parts.TaskDetail, v4Parts.RepeatDetail, v4Parts.PcTimePanel, v4Parts.PastDays,
    v4Parts.OrganizeMode, v4Parts.FolderJourneyDetail,
    v4Parts.FoldersView, v4Parts.SearchSheet, v4Parts.CompletedSheet, v4Parts.ExportSheet,
    v4Parts.NotificationSettings, v4Parts.OverduePanel, v4Parts.SaveSheet,
  ]) {
    assert.equal(typeof fn, 'function');
  }
});

test('next14c r2 #7 (G-02 first load): SaveSheet body, held helpers, and held-card CSS stay out of TuApp static import graph', () => {
  const root = path.resolve(__dirname, '../../../..');
  const seen = new Set<string>();
  const cssSeen = new Set<string>();
  const resolve = (from: string, spec: string) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')])
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    return null;
  };
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
      if (/\.css$/.test(m[1])) {
        const cssFile = resolve(file, m[1]);
        if (cssFile) cssSeen.add(path.relative(root, cssFile).split(path.sep).join('/'));
        continue;
      }
      const next = resolve(file, m[1]);
      if (next) walk(next);
    }
  };
  walk(path.join(root, 'components/flow/task-unit/TuApp.tsx'));
  const files = [...seen].map(f => path.relative(root, f).split(path.sep).join('/'));
  assert.ok(files.includes('components/flow/task-unit/today/TuToday.tsx'), 'walk reached TuToday');
  assert.ok(files.includes('components/flow/task-unit/today/SaveBadge.tsx'), 'walk reached SaveBadge');
  for (const lazy of [
    'components/flow/task-unit/today/SaveSheet.tsx',
    'components/flow/task-unit/today/HeldNoteRecovery.tsx',
    'lib/flow/task-unit/compute/conflict-list.ts',
  ]) {
    assert.equal(files.includes(lazy), false, `${lazy} must stay out of first-load static graph`);
  }
  const saveBadgeSrc = fs.readFileSync(path.join(__dirname, 'SaveBadge.tsx'), 'utf8');
  for (const moved of ['SaveSheet.tsx', './SaveSheet', 'held-text', 'conflict-list', 'held-notes', 'SheetShell']) {
    assert.equal(saveBadgeSrc.includes(moved), false, `SaveBadge.tsx must not statically import ${moved}`);
  }
  assert.equal(cssSeen.has('components/flow/task-unit/today/SaveSheet.module.css'), false, 'SaveSheet.module.css must stay out of first-load CSS');
  const tuTodayCss = fs.readFileSync(path.join(__dirname, 'TuToday.module.css'), 'utf8');
  for (const cls of ['.heldHead', '.heldBlock', '.heldLabel', '.heldEdit', '.heldActions', '.heldBtnPrimary', '.heldBtnSecondary']) {
    assert.equal(tuTodayCss.includes(cls), false, `TuToday.module.css must not bundle held-card-only ${cls}`);
  }
});

test('반복 줄 사이 빈틈: a repeat title edits only on its text lines ±4px, so its own padding is part of the write gap like between task rows', () => {
  const { repeatTitleBox } = req('./write-anywhere') as typeof import('./write-anywhere');
  const pads = new Map<object, { paddingTop: string; paddingBottom: string }>();
  const prev = (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
  (globalThis as { getComputedStyle?: unknown }).getComputedStyle = (el: object) => pads.get(el) ?? { paddingTop: '0px', paddingBottom: '0px' };
  try {
    const makeField = (rect: { top: number; bottom: number }, attrs: string[], pad: [number, number], colRect?: { top: number; bottom: number }) => {
      const field = {
        getBoundingClientRect: () => ({ ...rect, height: rect.bottom - rect.top, left: 49, right: 318, width: 269 }),
        hasAttribute: (name: string) => attrs.includes(name),
        closest: (selector: string) => (selector === '[data-v4-title-col]' && colRect
          ? { getBoundingClientRect: () => ({ ...colRect, height: colRect.bottom - colRect.top, left: 49, right: 318, width: 269 }) }
          : null),
      };
      pads.set(field, { paddingTop: pad[0] + 'px', paddingBottom: pad[1] + 'px' });
      return field as unknown as HTMLTextAreaElement;
    };
    // Untimed repeat title [316.875..362.875] with 12px padding: the text line is 328.875..350.875, ±4px protected.
    const rep = makeField({ top: 316.875, bottom: 362.875 }, ['data-v4-repeat-title'], [12, 12], { top: 316.875, bottom: 362.875 });
    assert.deepEqual(repeatTitleBox(rep), { top: 324.875, bottom: 354.875 });
    assert.equal(isFuzzedTextareaHit(rep, 320), true, 'top padding of a repeat title opens the gap');
    assert.equal(isFuzzedTextareaHit(rep, 358), true, 'bottom padding of a repeat title opens the gap');
    assert.equal(isFuzzedTextareaHit(rep, 340), false, 'the text line itself still edits the title');
    // With the 10px row padding the band between two repeat rows is 8 + 10 + 8 = 26px (task rows: 24px).
    const band = (362.875 - 354.875) + 10 + (324.875 - 316.875);
    assert.equal(band, 26);
    // A timed repeat keeps its header (time) as title; only the padding under the title is gap.
    const timed = makeField({ top: 104, bottom: 150 }, ['data-v4-repeat-title'], [0, 10], { top: 90, bottom: 150 });
    assert.deepEqual(repeatTitleBox(timed), { top: 90, bottom: 144 });
    assert.equal(isFuzzedTextareaHit(timed, 95), false);
    assert.equal(isFuzzedTextareaHit(timed, 147), true);
    // Task titles keep their whole box (unchanged).
    const task = makeField({ top: 316.875, bottom: 362.875 }, ['data-tu-title'], [12, 12]);
    assert.equal(isFuzzedTextareaHit(task, 320), false);
  } finally {
    (globalThis as { getComputedStyle?: unknown }).getComputedStyle = prev;
  }
  const src = fs.readFileSync(path.join(__dirname, 'write-anywhere.tsx'), 'utf8');
  assert.ok(src.includes("g = repeatTitleBox(field);"), 'the hit test measures repeat rows by the same box');
  assert.ok(src.includes("const gapHit = hit === t ? t.closest('[data-v4-repeat-row]') : hit;"), 'a tap on the padding stands in for its row');
});
