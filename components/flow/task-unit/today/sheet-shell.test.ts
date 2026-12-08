// Parts rules v1.3 (PARTS-RULES-v1.md 2-1): every sheet closes the same ways — ✕ (named 닫기) at the top right, the scrim,
// a swipe down on the handle or head, and Esc for the top sheet — and no sheet in the preview keeps a '닫기' text button.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { escapeCloses, sheetTakesTap, swipeCloses, SWIPE_CLOSE_PX, SheetHead } = req('./SheetShell') as typeof import('./SheetShell');
const { D4Sheet } = req('./D4Parts') as typeof import('./D4Parts');
const { LineMenuV4 } = req('./LineMenu') as typeof import('./LineMenu');
const { MoveSheet } = req('./MoveSheet') as typeof import('./MoveSheet');
const { FolderViewSheet } = req('./ContinueParts') as typeof import('./ContinueParts');
const { FolderMenuSheet } = req('../folders/FoldersView') as typeof import('../folders/FoldersView');

const TODAY = '2026-12-02';
const task: TuTask = {
  id: 't', parent_id: null, folder_id: null, title: '분기 보고서', sort_key: 't', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
};
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
/** ✕ named 닫기 sits in the shared head, after the handle and the title. */
const hasShellHead = (markup: string) => /data-v4-sheet-head=""[^]*?aria-label="닫기" data-v4-sheet-x="">✕<\/button>/.test(markup);
const noCloseText = (markup: string) => !/>닫기<\/button>/.test(markup) && !/>‹ 뒤로<[^]*>닫기</.test(markup);

test('Esc closes only the top sheet, never during a composition or after an inner control took the key', () => {
  const a = Symbol('a'), b = Symbol('b');
  const stack = [a, b];
  assert.equal(escapeCloses(stack, b, { key: 'Escape' }), true);
  assert.equal(escapeCloses(stack, a, { key: 'Escape' }), false, 'the sheet underneath waits');
  assert.equal(escapeCloses(stack, b, { key: 'Escape', isComposing: true }), false);
  assert.equal(escapeCloses(stack, b, { key: 'Escape', keyCode: 229 }), false);
  assert.equal(escapeCloses(stack, b, { key: 'Escape', defaultPrevented: true }), false, 'a field that already answered Esc');
  assert.equal(escapeCloses(stack, b, { key: 'Enter' }), false);
});

test('a swipe down past 72px closes; a short or mostly sideways pull does not', () => {
  assert.equal(SWIPE_CLOSE_PX, 72);
  assert.equal(swipeCloses(73, 0), true);
  assert.equal(swipeCloses(72, 0), false);
  assert.equal(swipeCloses(120, 130), false);
  assert.equal(swipeCloses(-200, 0), false);
});

test('SheetHead: handle, title, ✕ named 닫기 that calls close', () => {
  let closed = 0;
  const el = SheetHead({ title: '보기', close: () => { closed++; } }) as React.ReactElement<{ children: React.ReactNode }>;
  const markup = html(el);
  assert.ok(hasShellHead(markup));
  assert.match(markup, /aria-hidden="true"[^]*<h2[^>]*>보기<\/h2>/);
  const find = (node: React.ReactNode): React.ReactElement<{ onClick?: () => void; 'aria-label'?: string }> | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const n of node) { const f = find(n); if (f) return f; } return null; }
    const e = node as React.ReactElement<{ children?: React.ReactNode; 'aria-label'?: string }>;
    if (e.props?.['aria-label'] === '닫기') return e as never;
    return find(e.props?.children);
  };
  find(el)?.props.onClick?.();
  assert.equal(closed, 1);
});

test('the preview sheets all draw the shared head and no 닫기 text button', () => {
  const close = () => {};
  const d4 = html(React.createElement(D4Sheet, { title: '보기', close }, React.createElement('button', { type: 'button' }, '최근 변경 되돌리기')));
  assert.ok(hasShellHead(d4) && noCloseText(d4), 'D4Sheet (보기, 반복 메뉴, 폴더 N건 옮기기)');
  assert.match(d4, /data-v4-scrim=""/);
  assert.match(d4, /data-v4-sheet=""/);

  const menu = html(React.createElement(LineMenuV4, { task, choose: () => {}, when: () => {}, close, today: TODAY, nextWeek: '2026-12-07', dayLabel: '12월 2일' }));
  assert.ok(hasShellHead(menu) && noCloseText(menu), '할 일 메뉴');
  assert.match(menu, /data-v4-sheet="menu"/);

  const move = MoveSheet({ title: '분기 보고서', when: task, mode: 'move', direct: () => {}, choose: () => {}, folders: [], chooseFolder: () => {}, close, preview: true });
  const moveHtml = html(move);
  assert.ok(hasShellHead(moveHtml) && noCloseText(moveHtml), '옮기기');
  assert.match(moveHtml, /data-v4-sheet="box"/);
  assert.equal((move as React.ReactElement<{ onClick: () => void }>).props.onClick, close, 'the scrim closes the move sheet');
  const old = html(MoveSheet({ title: '분기 보고서', when: task, mode: 'move', direct: () => {}, choose: () => {}, folders: [], chooseFolder: () => {}, close }));
  assert.ok(!hasShellHead(old) && />닫기<\/button>/.test(old), 'other accounts keep the old move sheet');

  const view = html(React.createElement(FolderViewSheet, { readOnly: false, sort: '순서', completed: false, hasCompleted: false, onOrganize: close, onSort: close, onToggleCompleted: close, close }));
  assert.ok(hasShellHead(view) && noCloseText(view), '폴더 보기');

  const folderMenu = FolderMenuSheet({ title: '운동', folderId: 'f', readOnly: false, imported: false, flows: null, edit: close, pickDate: close, remove: close, close });
  assert.ok(hasShellHead(html(folderMenu)) && noCloseText(html(folderMenu)), '폴더 메뉴');
  assert.equal((folderMenu as React.ReactElement<{ onClick: () => void }>).props.onClick, close, 'the scrim closes the folder menu');
});

test('every sheet component uses the shell: the head (or ✕), the swipe, the marker, and no 닫기 text in the preview', () => {
  const src = (rel: string) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
  const sheets: [string, RegExp][] = [
    // 묶음 5: the task menu skeleton (일반 · 하위 · 반복 · 하는 중 menus) draws the shell once.
    ['LineMenu.tsx', /<SheetHead title=\{title\} close=\{close\}>/],
    ['ContinueParts.tsx', /<SheetHead title="다른 날 이어 하기"/],
    ['ConflictPick.tsx', /<SheetHead title="두 기기에서 고침"/],
    ['record/RecordParts.tsx', /<SheetHead title=\{title \+ ' 기록'\}/],
    ['PhoneCalendarSheet.tsx', /<SheetHead title=/],
    ['SaveSheet.tsx', /<SheetHead title=/],
    ['TuToday.tsx', /<SheetHead title="설정"/],
    ['../calendar/CalendarV12.tsx', /<SheetHead title="폴더로 걸러 보기"/],
    ['../settings/NotificationSettings.tsx', /<SheetHead title="알림"/],
    ['../folders/FolderForm.tsx', /<SheetHead title=/],
    ['../line/FolderPicker.tsx', /aria-label="닫기" onClick=\{close\}>✕/],
    ['MobileTimetable.tsx', /aria-label="닫기" data-v4-sheet-x="" onClick=\{dismiss\}>✕/],
  ];
  for (const [file, head] of sheets) {
    // The record sheet draws the head; its panel (RecordShell's Overlay, 다음 묶음 C) holds the swipe.
    const text = file === 'record/RecordParts.tsx' ? src(file) + src('record/RecordShell.tsx') : src(file);
    assert.match(text, head, file + ': the shared head / ✕');
    assert.match(text, /useSheetClose\(|<SheetSection /, file + ': swipe down (and Esc where no parent has it)');
    assert.match(text, /data-v4-sheet(-panel)?=/, file + ': the sheet marker');
  }
  assert.match(src('OngoingSection.tsx'), /<TaskMenuSheet kind="ongoing"/, 'the 하는 중 menu is the shared skeleton');
  // A bottom or left 닫기 text button is left only where other accounts still see the old sheet.
  for (const file of ['OngoingSection.tsx', 'ContinueParts.tsx', 'record/RecordParts.tsx', '../calendar/CalendarV12.tsx']) {
    assert.doesNotMatch(src(file), />닫기<\/button>/, file);
  }
  for (const file of ['ConflictPick.tsx', 'SaveSheet.tsx', '../settings/NotificationSettings.tsx', '../folders/FolderForm.tsx']) {
    assert.match(src(file), /\{!(preview|v4) ?&& ?<button type="button" onClick=\{close\}>닫기<\/button>\}/, file + ': 닫기 only off the preview');
  }
});

test('the shell CSS: raised sheet, 20px corners, the v4 scrim, a 36×4 handle, ✕ 44×44', () => {
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(css, /\.shGrab \{ width: 36px; height: 4px;/);
  assert.match(css, /\.shRow > \.shX, \.root \.menuBack > \.shX \{[^}]*width: 44px; height: 44px;/);
  assert.match(css, /\.root :global\(\[data-v4-scrim\]\) \{ background: var\(--v4-scrim\); \}/);
  assert.match(css, /\.root :global\(section\[data-v4-sheet\]\) \{ background: var\(--v4-sheet\);/);
  assert.match(css, /\.root :global\(section\[data-v4-sheet="box"\]\) \{ max-height: 60dvh;[^}]*border-radius: 20px 20px 0 0;/);
  assert.match(css, /\.root \.menu \{[^}]*border-radius: 20px 20px 0 0;[^}]*max-height: 70dvh;/);
  const d4 = fs.readFileSync(path.join(__dirname, 'TodayD4.module.css'), 'utf8');
  assert.match(d4, /\.sheet \{[^}]*max-height: min\(60dvh, 720px\);[^}]*border-radius: 20px 20px 0 0;/);
});

test('dark move panel (UX review 11): raised sheet, the field takes the theme, the week row does not wrap', () => {
  const bar = fs.readFileSync(path.join(__dirname, '../line/PropertyBar.module.css'), 'utf8');
  assert.match(bar, /\.sheet input \{[^}]*background: var\(--v4-sheetfield, var\(--v4-field, var\(--flowme-surface, #fff\)\)\); color: var\(--v4-ink, inherit\); color-scheme: inherit;/);
  assert.match(bar, /\.week > button \{[^}]*white-space:\s*nowrap;\s*word-break:\s*keep-all;/);
  const v4 = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  const dark = v4.slice(v4.indexOf('@media (prefers-color-scheme: dark)'));
  assert.match(dark, /--v4-sheet: #19191e;/, 'sheets are raised over the #0f0f12 page in dark mode');
  assert.match(dark, /--v4-bg: #0f0f12;/);
});

test('an open sheet takes every tap: inside it, on its scrim, or anywhere while a modal one is open (live 12/3)', () => {
  // A stand-in element: `closest` answers for the selectors the element sits under.
  const at = (...under: string[]) => ({ closest: (sel: string) => (sel.split(', ').some(s => under.includes(s)) ? {} : null) }) as unknown as Element;
  const open = { querySelector: (sel: string) => (sel === '[role="dialog"][aria-modal="true"]' ? {} : null) } as unknown as Document;
  const none = { querySelector: () => null } as unknown as Document;
  assert.equal(sheetTakesTap(at('[role="dialog"]'), none), true, 'a tap inside a sheet drawn in the list');
  assert.equal(sheetTakesTap(at('[data-v4-scrim]'), none), true, 'a tap on its scrim');
  assert.equal(sheetTakesTap(at(), open), true, 'a tap anywhere while a modal sheet is open (a scrim without the marker)');
  assert.equal(sheetTakesTap(at(), none), false, 'with no sheet the list takes its tap');
  assert.equal(sheetTakesTap(at(), null), false);
  // The list's tap handler asks it before it opens a write line.
  const wa = fs.readFileSync(path.join(__dirname, 'write-anywhere.tsx'), 'utf8');
  // (12/8 r2: notAGap holds WA_SKIP_SELECTOR plus an open write line.)
  assert.match(wa, /notAGap\(t\) \|\| sheetTakesTap\(t\)\) return;/);
  assert.match(wa, /export function notAGap\(t: Element\): boolean \{\r?\n\s*if \(t\.closest\(WA_SKIP_SELECTOR\)\) return true;/);
});
