import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  adjacentIndexByOrder,
  compareNodeOrder,
  HEADER_BRIDGE_SELECTOR,
  LINE_FIELD_SELECTOR,
  sectionJumpIndexByOrder,
  type NavStop,
} from '../../../../lib/flow/task-unit/compute/keyboard-nav';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { arrowKey } from '../line/line-arrows';
import type { RenderBlock } from './DayBlock';
import { computeVisibleBand } from './reveal';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { V4Days } = req('./V4Days') as typeof import('./V4Days');

const ROOT = path.resolve(__dirname, '../../../..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  assert.match(full, /^[0-9a-f]{6}$/i, `invalid hex color: ${hex}`);
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function parseTokens(cssBlock: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  const re = /(--v4-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cssBlock))) {
    tokens[m[1]] = m[2].toLowerCase();
  }
  return tokens;
}

function extractV4Tokens() {
  const css = read('components/flow/task-unit/today/TuTodayV4.module.css');
  const darkIdx = css.indexOf('@media (prefers-color-scheme: dark)');
  assert.ok(darkIdx > 0, 'expected dark media query in TuTodayV4.module.css');
  const lightMain = css.slice(0, darkIdx);
  const darkMainEnd = css.indexOf('\n}\n', darkIdx);
  const darkMain = css.slice(darkIdx, darkMainEnd);

  // Also capture p1 section overrides (--v4-due, --v4-donetx, --v4-latebg2, --v4-latetx)
  const p1Idx = css.indexOf('/* ---------- polish p1');
  assert.ok(p1Idx > 0, 'expected polish p1 section');
  const p1Slice = css.slice(p1Idx, p1Idx + 500);
  const p1DarkIdx = p1Slice.indexOf('@media (prefers-color-scheme: dark)');
  const lightP1 = p1Slice.slice(0, p1DarkIdx);
  const darkP1 = p1Slice.slice(p1DarkIdx);

  return {
    light: { ...parseTokens(lightMain), ...parseTokens(lightP1) },
    dark: { ...parseTokens(darkMain), ...parseTokens(darkP1) },
  };
}

test('1. WCAG contrast: all light and dark v4 text tokens meet >= 4.5:1 and control/icon tokens meet >= 3:1', () => {
  const { light, dark } = extractV4Tokens();

  const textSurfaces = ['--v4-bg', '--v4-sheet', '--v4-field', '--v4-sheetfield', '--v4-accbg', '--v4-tint'] as const;
  const textTokens = ['--v4-ink', '--v4-ink2', '--v4-ink3', '--v4-ink-dim', '--v4-donetx', '--v4-acc', '--v4-accd'] as const;
  const controlSurfaces = ['--v4-bg', '--v4-sheet', '--v4-field', '--v4-sheetfield'] as const;
  const controlTokens = ['--v4-cbb', '--v4-more'] as const;

  for (const [themeName, tokens] of [['light', light], ['dark', dark]] as const) {
    for (const fg of textTokens) {
      assert.ok(tokens[fg], `missing ${themeName} token ${fg}`);
      for (const bg of textSurfaces) {
        assert.ok(tokens[bg], `missing ${themeName} surface ${bg}`);
        const ratio = contrastRatio(tokens[fg], tokens[bg]);
        assert.ok(
          ratio >= 4.5,
          `${themeName} ${fg} (${tokens[fg]}) on ${bg} (${tokens[bg]}) contrast ${ratio.toFixed(2)}:1 < 4.5:1`,
        );
      }
    }

    // Specific semantic foreground/background pairs
    const semanticPairs: Array<[string, string]> = [
      ['--v4-onacc', '--v4-acc'],
      ['--v4-flow-ink', '--v4-bg'],
      ['--v4-flow-ink', '--v4-flow-bg'],
      ['--v4-late', '--v4-bg'],
      ['--v4-late', '--v4-latebg'],
      ['--v4-latetx', '--v4-latebg2'],
      ['--v4-red', '--v4-bg'],
      ['--v4-red', '--v4-redbg'],
      ['--v4-due', '--v4-bg'],
      ['--v4-due', '--v4-field'],
      ['--v4-on-toast', '--v4-toast'],
      ['--v4-toast-acc', '--v4-toast'],
      ['--v4-sat', '--v4-bg'],
      ['--v4-sun', '--v4-bg'],
    ];
    for (const [fg, bg] of semanticPairs) {
      const ratio = contrastRatio(tokens[fg], tokens[bg]);
      assert.ok(
        ratio >= 4.5,
        `${themeName} ${fg} (${tokens[fg]}) on ${bg} (${tokens[bg]}) contrast ${ratio.toFixed(2)}:1 < 4.5:1`,
      );
    }

    // UI component / icon contrast >= 3.0:1
    for (const fg of controlTokens) {
      assert.ok(tokens[fg], `missing ${themeName} control token ${fg}`);
      for (const bg of controlSurfaces) {
        const ratio = contrastRatio(tokens[fg], tokens[bg]);
        assert.ok(
          ratio >= 3.0,
          `${themeName} control ${fg} (${tokens[fg]}) on ${bg} (${tokens[bg]}) contrast ${ratio.toFixed(2)}:1 < 3.0:1`,
        );
      }
    }
  }

  // Placeholders & low-contrast CSS cleanups
  const v4Css = read('components/flow/task-unit/today/TuTodayV4.module.css');
  assert.match(v4Css, /\.root textarea::placeholder,\s*\.root input::placeholder\s*\{\s*color:\s*var\(--v4-ink3\);\s*opacity:\s*1;/);
  assert.ok(!v4Css.includes('[data-v4-layout="pc"] [data-tu-line] [data-tu-handle]) { opacity: .4'), 'PC ⋯ must not drop to opacity .4');
  assert.match(v4Css, /\.root \.calDay\[data-other="true"\]\s*\{\s*color:\s*var\(--v4-ink3\);/);
  assert.ok(!v4Css.includes('span[data-repeat]) { opacity: .45; }'), 'calendar repeat text must use --v4-ink3 instead of opacity .45');

  const fpCss = read('components/flow/task-unit/line/FolderPicker.module.css');
  assert.match(fpCss, /\.find \.q input::placeholder\s*\{\s*color:\s*var\(--v4-ink3,\s*#666770\);\s*opacity:\s*1;/);

  const calCss = read('components/flow/task-unit/calendar/CalendarV12.module.css');
  assert.ok(!calCss.includes('#cfd5d3'), 'CalendarV12 light other-month color #cfd5d3 removed');
  assert.ok(!calCss.includes('#3c4643'), 'CalendarV12 dark other-month color #3c4643 removed');

  const recCss = read('components/flow/task-unit/today/record/Record.module.css');
  assert.match(recCss, /\.chip\[data-record-chip="partdone"\]\s*\{\s*background:\s*var\(--v4-latebg/);
  assert.match(recCss, /\.notefield input::placeholder\s*\{[^}]*opacity:\s*1/);
});

test('첫 판 QA: the folder, date grid and import actions keep 44px targets', () => {
  const css = (file: string) => read('components/flow/task-unit/' + file);
  assert.match(css('authoring/authoring.module.css'), /\.chip \{[^}]*min-width: 44px/);
  assert.match(css('folders/FolderJourney.module.css'), /\.secLink \{[^}]*min-height: 44px/);
  assert.match(css('flow-public/public-v14.module.css'), /\[data-v14-import-modal\] > section > :is\(button, a\) \{[^}]*min-height: 44px/);
  assert.match(css('today/TuTodayV4.module.css'), /\.back \{[^}]*min-width: 44px/);
  assert.match(css('today/TuTodayV4.module.css'), /\.gh \{[^}]*min-height: 44px/);
  assert.match(css('today/TodayD4.module.css'), /\.menuBtn\.menuBtn \{[^}]*min-width: 44px/);
  assert.match(css('today/TuToday.module.css'), /\.railFolders button \{[^}]*min-height:\s*44px/);
  assert.match(css('today/after/After.module.css'), /\.act \{[^}]*min-height: 44px/);
  const panel = css('today/PcTimePanel.module.css');
  for (const selector of ['.seg > button', '.fold', '.nav button', '.adChip', '.adMore', '.adFold']) {
    const rule = panel.split(selector + ' {')[1]?.split('}')[0] ?? '';
    assert.match(rule, /min-height: 44px/, selector);
    if (selector === '.nav button' || selector === '.adMore') assert.match(rule, /min-width: 44px/, selector);
  }
});

test('첫 판 QA: the folder back target stays 44px after the row shrink rule', async t => {
  const { chromium } = await import('@playwright/test');
  const executablePath = chromium.executablePath();
  if (!fs.existsSync(executablePath)) return t.skip('Local Chromium is not installed');
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.setContent('<div class="r1"><button class="back">‹ 폴더</button></div>');
  await page.addStyleTag({ content: read('components/flow/task-unit/today/TuTodayV4.module.css') });
  const button = page.locator('.back');
  assert.equal(await button.evaluate(el => getComputedStyle(el).minWidth), '44px');
  const box = await button.boundingBox();
  assert.ok(box && box.width >= 44 && box.height >= 44, JSON.stringify(box));
});

test('2. Hit targets outside timetable are at least 44px', () => {
  const v4Css = read('components/flow/task-unit/today/TuTodayV4.module.css');
  const checks: Array<[string, RegExp]> = [
    ['.save > button', /\.save > button\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/],
    ['.odb', /\.odb\s*\{[^}]*min-height:\s*44px;/],
    ['.lateChip', /\.root \.lateChip\s*\{[^}]*min-height:\s*44px;/],
    ['.dayNav > button', /\.root \.dayNav > button\s*\{[^}]*min-width:\s*44px;/],
    ['.gl > button', /\.gl > button\s*\{[^}]*min-height:\s*44px;/],
    ['.qd > button', /\.root \.qd > button\s*\{[^}]*min-height:\s*44px;/],
    ['.dtg', /\.root \.dtg\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/],
    ['.ttSeg > button', /\.root \.ttSeg > button\s*\{[^}]*min-height:\s*44px;/],
    ['.futureSection handle', /\.root \.futureSection :global\(\[data-tu-line\] \[data-tu-handle\]\)\s*\{\s*min-height:\s*max\(44px,/],
  ];
  for (const [name, re] of checks) {
    assert.match(v4Css, re, `expected >= 44px hit target for ${name}`);
  }

  assert.match(read('components/flow/task-unit/today/FinishBar.module.css'), /\.x\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/);
  assert.match(read('components/flow/task-unit/today/TaskDetail.module.css'), /\.subCheck\.subCheck\s*\{[^}]*width:\s*44px;[^}]*min-height:\s*44px;/);
  assert.match(read('components/flow/task-unit/today/TodayD4.module.css'), /\.folderFold\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
  assert.match(read('components/flow/task-unit/repeat/RepeatEdit.module.css'), /\.subDel\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
  assert.match(read('components/flow/task-unit/calendar/CalendarV12.module.css'), /\.nav button\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
  assert.match(read('components/flow/task-unit/line/TuLine.module.css'), /\.mark,\s*\.menu\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/);
  assert.match(read('components/flow/task-unit/line/FolderPicker.module.css'), /\.chips \.chip\s*\{[^}]*min-height:\s*44px;/);
});

test('3. 150% text: phone date row wraps [목록|시간표] to row 2 with unlocked height (next14 #9) and button grids wrap cleanly', () => {
  const v4Css = read('components/flow/task-unit/today/TuTodayV4.module.css');
  const d4Css = read('components/flow/task-unit/today/TodayD4.module.css');
  assert.match(v4Css, /\.phoneTop\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*height:\s*44px;\s*min-height:\s*44px;\s*max-height:\s*44px;/);
  assert.match(v4Css, /\.phoneTop5\s*\{[^}]*height:\s*auto;\s*min-height:\s*48px;\s*max-height:\s*none;/);
  assert.match(v4Css, /\.dhead5\s*\{[^}]*flex-wrap:\s*wrap;[^}]*height:\s*auto;\s*min-height:\s*48px;\s*max-height:\s*none;/);
  assert.match(v4Css, /\.dhead5 > \.ttHead:not\(\[hidden\]\)\s*\{[^}]*flex:\s*0 0 auto;\s*max-width:\s*100%;/);
  assert.match(v4Css, /\.dayNav\s*\{[^}]*flex:\s*0 0 auto;\s*max-width:\s*100%;/);
  assert.match(v4Css, /\.root \.ttSeg > button\s*\{[^}]*white-space:\s*nowrap;/);
  assert.match(d4Css, /\.todayNav:not\(\[hidden\]\)\s*\{[^}]*flex:\s*0 0 auto;\s*max-width:\s*100%;/);
  assert.match(v4Css, /\.mon\s*\{[^}]*overflow:\s*hidden;\s*text-overflow:\s*ellipsis;\s*white-space:\s*nowrap;/);
  assert.match(v4Css, /\.r1 > \.odb\s*\{[^}]*overflow:\s*hidden;\s*text-overflow:\s*ellipsis;/);
  assert.match(v4Css, /\.top5 \.r1\s*\{[^}]*flex-wrap:\s*wrap;/);
  assert.match(v4Css, /\.qd\s*\{[^}]*auto-fit/);
  assert.match(v4Css, /\.ga\s*\{[^}]*auto-fit/);
  assert.match(v4Css, /\.bb\s*\{[^}]*auto-fit/);
  assert.match(v4Css, /\.qp\s*\{[^}]*auto-fit/);

  assert.match(read('components/flow/task-unit/today/DatePick.module.css'), /\.quick\.quick\s*\{[^}]*flex-wrap:\s*wrap;/);
  assert.match(read('components/flow/task-unit/today/V4Days.tsx'), /data-v4-date-head="" title=\{phoneDateLabel\}/);
  assert.match(read('components/flow/task-unit/today/TuToday.tsx'), /className=\{v4\.mon\} title=\{calendarLabel\}/);
  assert.match(read('components/flow/task-unit/today/TuToday.tsx'), /className=\{v4\.odb\} title=\{'밀린 일 '\+overdue\.total\}/);
  assert.match(read('components/flow/task-unit/today/SheetShell.tsx'), /title=\{typeof title === 'string' \? title : undefined\}/);
  assert.match(read('components/flow/task-unit/line/FolderPicker.tsx'), /<span className=\{s\.nm\} title=\{fullTitle\}>/);
  assert.match(read('components/flow/task-unit/calendar/CalendarV12.tsx'), /title=\{folder\?\.title \?\? '모든 폴더'\}/);
  assert.match(read('components/flow/task-unit/calendar/MonthCalendar.tsx'), /title=\{row\.title\}/);
});

test('4. PC keyboard ↑↓ includes repeat rows and bridges smoothly across folder heads & repeat group heads', () => {
  assert.ok(LINE_FIELD_SELECTOR.includes('textarea[data-v4-repeat-title]'));
  assert.ok(LINE_FIELD_SELECTOR.includes('textarea[data-v4-repeat-memo]'));
  assert.ok(HEADER_BRIDGE_SELECTOR.includes('[data-v4-folder-head]'));
  assert.ok(HEADER_BRIDGE_SELECTOR.includes('[data-v4-folder-fold]'));
  assert.ok(HEADER_BRIDGE_SELECTOR.includes('[data-tu-repeat-card] > h3 button'));
  assert.ok(HEADER_BRIDGE_SELECTOR.includes('[data-v4-repeat-fold]'));

  // Pure DOM-order bridging from a header placed between stop[1] and stop[2]
  const orders = [-1, -1, 1, 1];
  assert.equal(adjacentIndexByOrder(orders, 1), 2, '↓ from header lands on first stop after header');
  assert.equal(adjacentIndexByOrder(orders, -1), 1, '↑ from header lands on last stop before header');
  assert.equal(adjacentIndexByOrder([1, 1], -1), null, '↑ at top of list returns null');
  assert.equal(adjacentIndexByOrder([-1, -1], 1), null, '↓ at bottom of list returns null');

  const mkStop = (id: string, sectionStart: boolean): NavStop => ({
    id, kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart,
  });
  const stops = [mkStop('a', true), mkStop('b', false), mkStop('c', false), mkStop('d', true)];
  assert.equal(sectionJumpIndexByOrder(stops, orders, 1), 3, 'Ctrl+↓ jumps to next sectionStart after header');
  assert.equal(sectionJumpIndexByOrder(stops, orders, -1), 0, 'Ctrl+↑ jumps to previous sectionStart before header');

  // compareNodeOrder respects DOM bitmasks (PRECEDING=2, FOLLOWING=4, CONTAINS=8, CONTAINED_BY=16)
  const fakeNode = {} as unknown as Node;
  assert.equal(compareNodeOrder({ compareDocumentPosition: (_other: Node) => 4 }, fakeNode), 1);
  assert.equal(compareNodeOrder({ compareDocumentPosition: (_other: Node) => 2 }, fakeNode), -1);
  assert.equal(compareNodeOrder({ compareDocumentPosition: (_other: Node) => 4 | 16 }, fakeNode), 0);
  assert.equal(compareNodeOrder({ compareDocumentPosition: (_other: Node) => 2 | 8 }, fakeNode), 0);

  // arrowKey handles repeat title textarea and bridges folder/repeat header buttons
  const makeTarget = (tagName: string, selectorMatch: (sel: string) => boolean) => ({
    tagName,
    readOnly: false,
    matches: selectorMatch,
    closest: (sel: string) => (sel === '[data-tu-preview]' ? {} : selectorMatch(sel) ? { tagName } : null),
  }) as unknown as EventTarget;

  const moved: boolean[] = [];
  const bridged: boolean[] = [];
  const moveStub = (_el: HTMLTextAreaElement, up: boolean) => { moved.push(up); return true; };
  const bridgeStub = (_hdr: HTMLElement, up: boolean) => { bridged.push(up); return true; };

  const repeatTitleTa = makeTarget('TEXTAREA', sel => sel.includes('data-v4-repeat-title'));
  assert.equal(arrowKey({ key: 'ArrowDown', keyCode: 40, isComposing: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, target: repeatTitleTa }, moveStub, bridgeStub), true);
  assert.equal(arrowKey({ key: 'ArrowUp', keyCode: 38, isComposing: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, target: repeatTitleTa }, moveStub, bridgeStub), true);
  assert.deepEqual(moved, [false, true]);

  const folderHeadBtn = makeTarget('BUTTON', sel => sel.includes('[data-v4-folder-head]'));
  const repeatHeadBtn = makeTarget('BUTTON', sel => sel.includes('[data-tu-repeat-card] > h3 button'));
  assert.equal(arrowKey({ key: 'ArrowDown', keyCode: 40, isComposing: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, target: folderHeadBtn }, moveStub, bridgeStub), true);
  assert.equal(arrowKey({ key: 'ArrowUp', keyCode: 38, isComposing: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, target: repeatHeadBtn }, moveStub, bridgeStub), true);
  assert.deepEqual(bridged, [false, true]);

  // V4Days integrates both LINE_FIELD_SELECTOR and HEADER_BRIDGE_SELECTOR
  const v4DaysSrc = read('components/flow/task-unit/today/V4Days.tsx');
  assert.ok(v4DaysSrc.includes('LINE_FIELD_SELECTOR'));
  assert.ok(v4DaysSrc.includes('HEADER_BRIDGE_SELECTOR'));
});

test('5. Tablet landscape (1024x768 touch): "이번 달 안에" path stays unobstructed, keeps focus in DateSheet, and adds no extra button', () => {
  const today = '2026-12-02';
  const task: TuTask = {
    id: 't1', parent_id: null, folder_id: null, title: '오늘 할 일', sort_key: 'a0',
    groups: {}, ext: {}, delete_batch: null,
    do_unit: 'day', do_date: today, do_time: null, memo: null, status: 'open', percent: 0,
    done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
    moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
    seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null,
  };
  const blocks = buildTaskBlocks([task], [], today);
  const storeStub = { readOnly: false, getFolders: () => [], getTasks: () => [task], getDayRecords: () => [], getRepeats: () => [], getOccurrences: () => [] };
  // 머리 3단계 v2: today's period rows sit in today's block (beforeDone).
  const renderBlock: RenderBlock = (_block, options = {}) => React.createElement('section', { store: storeStub } as Record<string, unknown>, options.v4?.beforeDone ?? null);

  // Empty period row on wide keeps the single 이번 주 안에 button (no extra '+ 이번 달 안에' button)
  const wideHtml = renderToStaticMarkup(React.createElement(V4Days, {
    today, start: today, end: '2027-02-28', repeatEnd: '2026-12-23',
    blocks, render: renderBlock, repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(),
    remainingToday: 1, dayOptions: () => ({}), phone: false,
  }));
  assert.ok(!wideHtml.includes('data-v4-month-write'), 'no extra month-write button added to empty period row');
  assert.match(wideHtml, /data-v4-empty-periods=""[^>]*aria-expanded="false"[^>]*>[^]*이번 주 안에/);

  // startInlineWrite opens foldOpen (not a duplicate bucket) for today's month; closeIfIdle collapses when the left key itself is empty
  const v4DaysSrc = read('components/flow/task-unit/today/V4Days.tsx');
  assert.match(v4DaysSrc, /const isThisMonth = key === blockKey\('month', monthOf\(L\.today\)\);/);
  assert.match(v4DaysSrc, /const openBucketMonth = key\.startsWith\('month\/'\) && !isThisMonth/);
  assert.match(v4DaysSrc, /if \(isThisWeek\) setFoldOpen\(true\);/);
  assert.match(v4DaysSrc, /if \(isThisMonth\) setLongOpen\(true\);/);
  assert.match(v4DaysSrc, /\(key === thisWeekKey && rootCount\(getBlock\(blocksRef\.current, 'week', thisWeekKey\.slice\(5\)\)\) === 0 && !repeatAllRef\.current\.has\(thisWeekKey\)\)\s*\|\| \(key === thisMonthKey && rootCount\(getBlock\(blocksRef\.current, 'month', thisMonthKey\.slice\(6\)\)\) === 0 && !repeatAllRef\.current\.has\(thisMonthKey\)\)/);

  // LineBoard docks at bottom on wide touch tablets (700px+) so it never covers top period rows
  const lbCss = read('components/flow/task-unit/line/LineBoard.module.css');
  assert.match(lbCss, /@media \(min-width: 700px\)\s*\{[\s\S]*?\.board\s*\{[^}]*top:\s*auto;/);
  assert.ok(!lbCss.includes('inset: var(--tu-pane-top, 0)'), 'LineBoard must not pin to top of pane on tablets');

  // reveal.ts sees bottom-docked LineBoard on 1024x768 tablet and leaves top edge unobstructed for foldRow
  const band = computeVisibleBand({
    listTop: 52,
    listBottom: 768,
    pinnedHeaderHeight: 0,
    innerHeight: 768,
    visualViewport: { offsetTop: 0, height: 768 },
    barRect: { top: 650, bottom: 768, height: 118 },
  });
  assert.equal(band.barDocked, 'bottom');
  assert.equal(band.topEdge, 52, 'top of scroll pane stays fully visible above bottom-docked LineBoard');

  // LineBoard.keepFocus prevents blur on buttons inside [data-board-sheet] (DateSheet), while allowing inputs to focus
  const lbTsx = read('components/flow/task-unit/line/LineBoard.tsx');
  assert.ok(!lbTsx.includes("!event.target.closest('[data-board-sheet]')"), 'buttons inside [data-board-sheet] must keep textarea focus');
  assert.match(lbTsx, /target\.closest\('input, textarea, select, label'\)/);

  // PropertyBar removes nested max-height scroll trap inside sheet hosts, while keeping non-preview wide bar top-docked
  const pbCss = read('components/flow/task-unit/line/PropertyBar.module.css');
  assert.match(pbCss, /:global\(\[data-v4-sheet="box"\]\) \.sheet,\s*:global\(\[data-board-sheet\]\) \.sheet\s*\{\s*max-height:\s*none;\s*overflow:\s*visible;/);
  assert.match(pbCss, /@media \(min-width: 700px\)\s*\{\s*\.bar\s*\{\s*inset:\s*var\(--tu-pane-top, 0\)/);
  assert.match(pbCss, /@media \(min-width: 700px\)\s*\{[\s\S]*?\.sheet\s*\{\s*order:\s*1;/);
});

test('6. Dark mode MoveSheet: raised sheet surface, dark time input token, and single-line "내일 2" cells', () => {
  const moveSrc = read('components/flow/task-unit/today/MoveSheet.tsx');
  assert.match(moveSrc, /data-v4-sheet=\{preview\?'box':undefined\}/);

  const v4Css = read('components/flow/task-unit/today/TuTodayV4.module.css');
  assert.match(v4Css, /\.root :global\(section\[data-v4-sheet\]\)\s*\{\s*background:\s*var\(--v4-sheet\);\s*color:\s*var\(--v4-ink\);/);

  const pbCss = read('components/flow/task-unit/line/PropertyBar.module.css');
  assert.match(pbCss, /\.sheet input\s*\{[^}]*background:\s*var\(--v4-sheetfield/);
  assert.match(pbCss, /\.sheet input\s*\{[^}]*color:\s*var\(--v4-ink/);
  assert.match(pbCss, /\.sheet input\s*\{[^}]*color-scheme:\s*inherit;/);
  assert.match(pbCss, /:where\(:global\(\[data-v4-sheet\]\),\s*:global\(\[data-board-sheet\]\)\) \.sheet button\s*\{[^}]*background:\s*var\(--v4-sheetfield/);
  assert.match(pbCss, /\.week > button\s*\{[^}]*white-space:\s*nowrap;[^}]*word-break:\s*keep-all;/);
  assert.match(pbCss, /\.week > button\s*\{[^}]*font-size:\s*min\(clamp\(/);
});

test('next14c #7: … 대비 >= 4.5:1 (라이트/다크 모든 바탕) 및 폰 오늘 시간 글자 44×44px 누름 영역(보이는 크기 유지)', () => {
  const { light, dark } = extractV4Tokens();
  const surfaces = ['--v4-bg', '--v4-sheet', '--v4-field', '--v4-sheetfield', '--v4-accbg', '--v4-tint'] as const;
  for (const [themeName, tokens] of [['light', light], ['dark', dark]] as const) {
    for (const bg of surfaces) {
      const ratio = contrastRatio(tokens['--v4-more'], tokens[bg]);
      assert.ok(
        ratio >= 4.5,
        `${themeName} --v4-more (${tokens['--v4-more']}) on ${bg} (${tokens[bg]}) contrast ${ratio.toFixed(2)}:1 < 4.5:1`,
      );
    }
  }

  const v4Css = read('components/flow/task-unit/today/TuTodayV4.module.css');
  const timeBtnRule = /\.root \.timeAbove > button \{([^}]*)\}/.exec(v4Css)?.[1] ?? '';
  assert.match(timeBtnRule, /min-width:\s*44px/);
  assert.match(timeBtnRule, /min-height:\s*44px/);
  assert.match(timeBtnRule, /padding:\s*14px 14px 14px 0/);
  assert.match(timeBtnRule, /margin:\s*-14px -14px -14px 0/);
  // 폰 글자 크기 1단계: 12px/16px at 100%, in rem so they follow the phone's text size.
  assert.match(timeBtnRule, /font-size:\s*\.75rem/);
  assert.match(timeBtnRule, /line-height:\s*1rem/);

  const repCss = read('components/flow/task-unit/repeat/RepeatEdit.module.css');
  const repTimeRule = /\.timeBtn \{([^}]*)\}/.exec(repCss)?.[1] ?? '';
  assert.match(repTimeRule, /min-width:\s*44px/);
  assert.match(repTimeRule, /min-height:\s*44px/);
  assert.match(repTimeRule, /padding:\s*14px 14px 14px 0/);
  assert.match(repTimeRule, /margin:\s*-14px -14px -14px 0/);
  // 폰 글자 크기 1b: the repeat row's time follows the task row's (12px/16px at 100%).
  assert.match(repTimeRule, /font-size:\s*\.75rem/);
  assert.match(repTimeRule, /line-height:\s*1rem/);
});
