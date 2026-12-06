// next14d 6 (Codex next14c r2 '다음 판으로'): keyboard focus goes back to what opened a sheet or a full screen every time, and
// [다시 시도] on a refused check says when it has been saved. No DOM here: stand-ins with what the code reads and calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEND_FAILED_TEXT, startSendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
// The stand-ins below carry only what trackOpener reads, so it takes them as they are.
const { trackOpener } = req('./sheet-focus') as { trackOpener: (el: Node, opener: Node | null, phone: boolean) => () => void };
const { useFocusBack } = req('./focus-back') as typeof import('./focus-back');
const { CHECK_RETRIED_TEXT, CHECK_RETRYING_TEXT, D4Snackbar, retryRejectedCheck } = req('./D4Snackbar') as typeof import('./D4Snackbar');

type Node = { name: string; isConnected: boolean; focus: () => void; matches: (q: string) => boolean; contains: (x: unknown) => boolean };
function page(phone = false) {
  const body = { name: 'body' };
  const doc = { activeElement: body as unknown, body };
  const g = globalThis as Record<string, unknown>;
  const before = { document: g.document, window: g.window };
  g.document = doc;
  g.window = { matchMedia: () => ({ matches: phone }) };
  const node = (name: string, kids: Node[] = [], field = false): Node => {
    const n: Node = { name, isConnected: true, focus: () => { doc.activeElement = n; }, matches: q => field && q.includes('textarea'),
      contains: x => x === n || kids.some(k => k.contains(x)) };
    return n;
  };
  return { doc, body, node, done: () => { g.document = before.document; g.window = before.window; } };
}

test('a sheet opened from a menu row gives focus to the menu’s own opener once both have closed (PC 폴더 바꾸기 ✕)', () => {
  const p = page();
  try {
    // ⋯ (the line's menu button) opens the menu; its 폴더 바꾸기 row opens 찾기 while the menu is still on the page.
    const dots = p.node('할 일 메뉴'), row = p.node('폴더 바꾸기'), menu = p.node('menu', [row]);
    const field = p.node('폴더 찾기', [], true), find = p.node('find', [field]);
    const menuBack = trackOpener(menu, dots, false);
    const findBack = trackOpener(find, row, false);
    field.focus();
    row.isConnected = false; menu.isConnected = false;
    menuBack();
    assert.equal(p.doc.activeElement, field, 'the menu closing leaves focus in 찾기');
    // ✕: the 찾기 window goes and focus falls to the page.
    p.doc.activeElement = p.body;
    findBack();
    assert.equal(p.doc.activeElement, dots, 'back to the line’s menu button, not the page');
    // The menu's opener gone too: nothing to give back to, focus is left alone.
    const dots2 = p.node('⋯'), row2 = p.node('자세히'), menu2 = p.node('menu', [row2]), sheet2 = p.node('sheet');
    const m2 = trackOpener(menu2, dots2, false), s2 = trackOpener(sheet2, row2, false);
    row2.isConnected = false; dots2.isConnected = false; m2();
    p.doc.activeElement = p.body;
    s2();
    assert.equal(p.doc.activeElement, p.body);
  } finally { p.done(); }
});

test('focus that went elsewhere stays; a phone never gives it to a field', () => {
  for (const phone of [false, true]) {
    const p = page(phone);
    try {
      const line = p.node('line', [], true), other = p.node('other'), sheet = p.node('sheet');
      const back = trackOpener(sheet, line, phone);
      other.focus();
      back();
      assert.equal(p.doc.activeElement, other);
      const again = trackOpener(p.node('sheet'), line, phone);
      p.doc.activeElement = p.body;
      again();
      assert.equal(p.doc.activeElement, phone ? p.body : line);
    } finally { p.done(); }
  }
});

const hooks = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
/** Renders `fn` once with refs kept and effects collected, as a mount; returns the effects to run. */
function mount(fn: () => void) {
  const effects: (() => void | (() => void))[] = [];
  const prev = hooks.H;
  hooks.H = { useRef: (init: unknown) => ({ current: init }), useEffect: (e: () => void | (() => void)) => { effects.push(e); } };
  try { fn(); } finally { hooks.H = prev; }
  return effects;
}

test('useFocusBack: the phone 자세히 · 반복 기록 screen gives focus back on ‹ 뒤로 (the menu row it came from is gone)', () => {
  for (const phone of [true, false]) {
    const p = page(phone);
    try {
      const handle = p.node('할 일 메뉴'), detailRow = p.node('자세히'), back = p.node('‹ 오늘'), screen = p.node('detail', [back]);
      const box = { current: null as unknown };
      // The screen renders while the menu's 자세히 still has focus; then the menu closes and gives focus to the line's button.
      detailRow.focus();
      const effects = mount(() => useFocusBack(box as never, true));
      box.current = screen;
      detailRow.isConnected = false;
      handle.focus();
      const cleanups = effects.map(e => e());
      // ‹ 뒤로 had focus; the screen goes and focus falls to the page.
      back.focus();
      p.doc.activeElement = p.body;
      for (const c of cleanups) if (typeof c === 'function') c();
      assert.equal(p.doc.activeElement, handle, phone ? 'phone' : 'PC');
      // The PC side pane (on = false) does nothing of the kind.
      const pane = mount(() => useFocusBack({ current: null } as never, false));
      assert.deepEqual(pane.map(e => e()), [undefined]);
    } finally { p.done(); }
  }
});

test('TaskDetail (and RepeatDetail through it) uses useFocusBack on every page section; holdSheet hands back through trackOpener', () => {
  const detail = fs.readFileSync(path.join(__dirname, 'TaskDetail.tsx'), 'utf8');
  assert.ok(detail.includes("import { useFocusBack } from './focus-back';"));
  assert.ok(detail.includes('useFocusBack(page, !pane);'));
  assert.equal((detail.match(/<section (?:ref=\{page\} )?className=\{cls\}/g) ?? []).length, 3);
  assert.equal((detail.match(/<section ref=\{page\} className=\{cls\}/g) ?? []).length, 3, 'all three page sections');
  const bundle = fs.readFileSync(path.join(__dirname, 'sheet-focus.ts'), 'utf8');
  assert.match(bundle, /const giveBack = trackOpener\(el, opener, phone\);/);
  assert.match(bundle, /if \(kept\) \{ style\.marginBottom = kept\[0\]; style\.maxHeight = kept\[1\]; \} \}\s+giveBack\(\);/);
});

test('[다시 시도] on a refused check: queued before any answer, then the notice reads 다시 보내는 중이에요 → 끝낸 표시를 저장했어요', async () => {
  const calls: string[] = [];
  const fake = {
    readOnly: false, getOccurrences: () => [],
    setDone: async () => { calls.push('setDone'); }, commitOps: async () => { calls.push('occ.put'); },
    getStatus: () => ({ stopped: true }), retrySync: async () => { calls.push('retrySync'); },
  } as unknown as TuStore;
  await retryRejectedCheck(fake, [
    { cmdId: 'c1', kind: 'task', id: 't1', today: '2026-12-07', title: '장보기' },
    { cmdId: 'c2', kind: 'repeat', id: 'r1', day: '2026-12-07', value: { status: 'done', percent: 100, done_on: '2026-12-07' }, title: '물 마시기' },
  ], () => calls.push('queued'));
  assert.deepEqual(calls, ['setDone', 'occ.put', 'queued', 'retrySync'], 'the notice starts watching before the stopped queue is sent');

  // The notice as D4Snackbar draws it, with the store's send state for t1.
  let state: 'sending' | 'sent' = 'sending';
  let held: { cmdId: string; ops: { opId: string; id: string }[] }[] = [];
  const store = {
    owner: 'o', deviceId: 'd', readOnly: false, durable: true, getTask: () => undefined, getTasks: () => [], getDayRecords: () => [],
    getRecordNotes: () => [], subscribe: () => () => {}, subscribeStatus: () => () => {}, getCommandReceipt: () => 'applied',
    getPendingIds: () => new Set<string>(), getHeld: () => held, getRejected: () => new Map(), sendState: () => state,
  } as unknown as TuStore;
  const shown = () => ({ n: 1, text: CHECK_RETRIED_TEXT, pending: CHECK_RETRYING_TEXT, track: ['t1'], watch: startSendWatch(store, ['t1']) });
  const draw = (initialShown: ReturnType<typeof shown>) =>
    renderToStaticMarkup(React.createElement(D4Snackbar, { store, view: () => {}, today: '2026-12-07', initialShown }));
  const watching = shown();
  assert.ok(draw(watching).includes('>' + CHECK_RETRYING_TEXT + '<'));
  state = 'sent';
  assert.ok(draw(watching).includes('>' + CHECK_RETRIED_TEXT + '<'), 'the success line once the server has it');
  // Refused again: the same notice says it failed (and the held check brings back 저장하지 못해 체크를 풀었어요 · 다시 시도).
  held = [{ cmdId: 'c3', ops: [{ opId: 'o3', id: 't1' }] }];
  assert.ok(draw(watching).includes('>' + SEND_FAILED_TEXT + '<'));
  const src = fs.readFileSync(path.join(__dirname, 'D4Snackbar.tsx'), 'utf8');
  assert.match(src, /run: \(\) => \{ void retryRejectedCheck\(store, targets, \(\) => presentRef\.current\(\s+\{ text: CHECK_RETRIED_TEXT, pending: CHECK_RETRYING_TEXT, track: \[\.\.\.new Set\(targets\.map\(t => t\.id\)\)\] \}\)\); \} \}/);
});

test('the completion-note retry already says 한 줄을 남겼어요. (next14c r3 #1): it is shown, not lost', () => {
  const bar = fs.readFileSync(path.join(__dirname, 'FinishBar.tsx'), 'utf8');
  assert.ok(bar.includes("if (result.status !== 'noop' && result.written && (result.wasRetry || result.written !== result.had)) {"));
  assert.ok(bar.includes("notice({ text: '한 줄을 남겼어요.', pending: '한 줄 보내는 중이에요', track: [taskId]"));
});
