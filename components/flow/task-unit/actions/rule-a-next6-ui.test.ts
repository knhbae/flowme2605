// Codex next6 r1 (12/4) FIX 6 / FIX 7: a 하위 할 일 shown alone on its own day (SubDayRows, rule A) drags and is chosen like
// any line. The rendered row runs through the real gesture code (a tiny DOM stand-in, no browser here) and the drop goes
// through transferTasks' own-day move, so it stays a 하위 할 일 with the same notice as an indented subtask line.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test, { mock } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transferTasks, type Destination } from '../../../../lib/flow/task-unit/actions/commands';
import { LONG_PRESS_MS } from '../../../../lib/flow/task-unit/actions/move-v2';
import { subMovedText } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { listenGestures, type DragView } from './gestures';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { SubDayRows } = req('../today/SubDayRows') as typeof import('../today/SubDayRows');
const read = (file: string) => fs.readFileSync(path.join(__dirname, file), 'utf8');

const TODAY = '2026-12-04';
const mk = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
// QA case: '이사 준비' this week, its '견적 받기' on 12/6 10:30 (shown alone on 12/6).
const tasks = [mk('move', { title: '이사 준비', do_unit: 'week', do_date: '2026-11-30' }),
  mk('quote', { title: '견적 받기', parent_id: 'move', do_unit: 'day', do_date: '2026-12-06', do_time: '10:30:00' })];
const storeOf = (readOnly = false) => ({ readOnly, subscribe: () => () => {}, getTasks: () => tasks,
  getTask: (id: string) => tasks.find(t => t.id === id), getTimeBlocks: () => [] }) as unknown as TuStore;

// A DOM stand-in just big enough for gestures.ts: attribute selectors, closest, contains, dataset.
class FakeEl {
  parent: FakeEl | null = null; children: FakeEl[] = []; dataset: Record<string, string> = {};
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  constructor(public tagName: string, public attrs: Map<string, string> = new Map()) {
    for (const [k, v] of attrs) if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())] = v;
  }
  hasAttribute(name: string) { return this.attrs.has(name); }
  getAttribute(name: string) { return this.attrs.get(name) ?? null; }
  matches(selectors: string) {
    return selectors.split(',').some(sel => {
      const m = /^([a-z0-9]*)((?:\[[^\]]+\])*)$/i.exec(sel.trim());
      if (!m) throw new Error('selector not supported here: ' + sel);
      if (m[1] && m[1].toLowerCase() !== this.tagName) return false;
      return [...m[2].matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) =>
        this.attrs.has(name) && (value === undefined || this.attrs.get(name) === value));
    });
  }
  closest(sel: string): FakeEl | null { for (let e: FakeEl | null = this; e; e = e.parent) if (e.matches(sel)) return e; return null; }
  querySelector(sel: string): FakeEl | null {
    for (const c of this.children) { if (c.matches(sel)) return c; const r = c.querySelector(sel); if (r) return r; }
    return null;
  }
  all(sel: string): FakeEl[] { return this.children.flatMap(c => [...(c.matches(sel) ? [c] : []), ...c.all(sel)]); }
  contains(o: FakeEl | null) { for (let e = o; e; e = e.parent) if (e === this) return true; return false; }
  addEventListener(type: string, fn: (e: unknown) => void) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener() {}
  fire(type: string, e: Record<string, unknown>) { for (const fn of this.listeners[type] ?? []) fn({ cancelable: false, preventDefault() {}, ...e }); }
}
/** renderToStaticMarkup output (well formed, no void tags here) into FakeEl nodes under `root`. */
function parse(html: string, root: FakeEl) {
  let at = root;
  for (const m of html.matchAll(/<(\/?)([a-z0-9]+)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*>/g)) {
    if (m[1]) { at = at.parent!; continue; }
    const el = new FakeEl(m[2], new Map([...m[3].matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map(a => [a[1], a[2] ?? ''] as [string, string])));
    el.parent = at; at.children.push(el); at = el;
  }
  return root;
}

function harness() {
  const scope = new FakeEl('div');
  parse(renderToStaticMarkup(React.createElement(SubDayRows, { store: storeOf(), unit: 'day', date: '2026-12-06', today: TODAY, openDetail: () => {} })), scope);
  // The 12/5 cell of the month calendar (MonthCalendar: data-tu-place, data-tu-date, data-tu-unit="day").
  const cell = new FakeEl('button', new Map([['data-tu-calendar-date', '2026-12-05'], ['data-tu-place', ''], ['data-tu-date', '2026-12-05'], ['data-tu-unit', 'day']]));
  cell.parent = scope; scope.children.push(cell);
  const win = new FakeEl('window'), body = new FakeEl('body');
  const saved = { Element: (globalThis as Record<string, unknown>).Element, document: (globalThis as Record<string, unknown>).document, window: (globalThis as Record<string, unknown>).window };
  Object.assign(globalThis, { Element: FakeEl, window: win,
    document: { body, activeElement: body, elementFromPoint: () => cell, addEventListener() {}, removeEventListener() {} } });
  const log = { lifted: [] as (string | null)[], drops: [] as [string, Destination][], holds: [] as string[], viewLifts: [] as string[] };
  const view: DragView = { lift: (_s, id) => { log.viewLifts.push(id); }, move() {}, stop() {} };
  const off = listenGestures(scope as unknown as HTMLElement, { store: storeOf(), active: () => true, lift: id => log.lifted.push(id),
    drop: (id, d) => log.drops.push([id, d]), move() {}, done() {}, view, hold: id => log.holds.push(id), selecting: () => false });
  const restore = () => { off(); Object.assign(globalThis, saved); };
  return { scope, cell, win, log, restore, row: scope.all('[data-v4-subday-row]')[0] };
}

test('FIX 6/7 markup: the standalone row is a line (data-tu-line), drags (data-tu-drag + ⋮⋮ grip) and has the shared choose mark', () => {
  const html = renderToStaticMarkup(React.createElement(SubDayRows, { store: storeOf(), unit: 'day', date: '2026-12-06', today: TODAY, openDetail: () => {} }));
  const row = parse(html, new FakeEl('div')).all('[data-v4-subday-row]')[0];
  assert.equal(row.dataset.tuLine, 'quote');
  assert.equal(row.dataset.tuDrag, 'quote');
  assert.equal(row.children[0].hasAttribute('data-tu-grip'), true, 'the grip is the row’s first direct child (TaskActions.module.css)');
  const choose = row.children.find(c => c.hasAttribute('data-tu-select-line'));
  assert.ok(choose && choose.tagName === 'button' && choose.getAttribute('class') === 'selectLine' && choose.getAttribute('aria-pressed') === 'false',
    'a direct child, so :has(> button[data-tu-select-line][aria-pressed="true"]) tints a chosen row');
  // Every tap target in the row resolves to this task for 고르기 (Ctrl/Shift click, [고르기] tap): closest('[data-tu-line]').
  for (const b of row.all('button')) assert.equal(b.closest('[data-tu-line]')?.dataset.tuLine, 'quote');
  // The name and '↳ 이사 준비 ›' keep their own taps.
  assert.ok(row.all('button').some(b => b.getAttribute('data-v4-subday-parent') === 'move'));
  // Read-only: still a line (choosable to look at), nothing to drag.
  const ro = parse(renderToStaticMarkup(React.createElement(SubDayRows, { store: storeOf(true), unit: 'day', date: '2026-12-06', today: TODAY })), new FakeEl('div'))
    .all('[data-v4-subday-row]')[0];
  assert.equal(ro.dataset.tuLine, 'quote');
  assert.ok(!ro.hasAttribute('data-tu-drag') && !ro.all('[data-tu-grip]').length);
});

test('FIX 6 PC: dragging the ⋮⋮ grip onto the 12/5 calendar cell drops it there; a plain click on the name does not lift it', () => {
  const h = harness();
  try {
    const name = h.row.all('button').find(b => /subMain/.test(b.getAttribute('class') ?? ''))!;
    h.scope.fire('pointerdown', { pointerType: 'mouse', button: 0, target: name, clientX: 40, clientY: 20 });
    h.win.fire('pointermove', { clientX: 90, clientY: 200 });
    h.win.fire('pointerup', { clientX: 90, clientY: 200 });
    assert.deepEqual(h.log.viewLifts, [], 'a mouse press on the name is a click (opens 자세히), not a drag');
    assert.deepEqual(h.log.drops, []);
    const grip = h.row.children[0];
    h.scope.fire('pointerdown', { pointerType: 'mouse', button: 0, target: grip, clientX: 10, clientY: 20 });
    h.win.fire('pointermove', { clientX: 90, clientY: 200 });
    assert.deepEqual(h.log.viewLifts, ['quote'], 'drag feedback: the view draws the lifted row');
    assert.equal(h.cell.dataset.tuDrop, 'true', 'the 12/5 cell lights up');
    h.win.fire('pointerup', { clientX: 90, clientY: 200 });
    assert.deepEqual(h.log.drops, [['quote', { when: { do_unit: 'day', do_date: '2026-12-05' }, parentId: null }]]);
  } finally { h.restore(); }
});

test('FIX 6 phone: a long press anywhere on the row lifts it (its buttons too); let go in place opens 자세히; a short tap does nothing', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  try {
    const name = h.row.all('button').find(b => /subMain/.test(b.getAttribute('class') ?? ''))!;
    const touch = (type: string, x: number, y: number) => h.scope.fire(type, { target: name, touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] });
    touch('touchstart', 40, 20); touch('touchend', 40, 20);
    mock.timers.tick(LONG_PRESS_MS);
    assert.deepEqual([h.log.viewLifts, h.log.holds, h.log.drops], [[], [], []], 'a tap is left to the button (자세히 / ↳ 위 할 일)');
    touch('touchstart', 40, 20); mock.timers.tick(LONG_PRESS_MS); touch('touchend', 40, 20);
    assert.deepEqual(h.log.holds, ['quote'], 'released where it lifted: 자세히');
    touch('touchstart', 40, 20); mock.timers.tick(LONG_PRESS_MS); touch('touchmove', 60, 220); touch('touchend', 60, 220);
    assert.deepEqual(h.log.drops, [['quote', { when: { do_unit: 'day', do_date: '2026-12-05' }, parentId: null }]]);
  } finally { h.restore(); mock.timers.reset(); }
});

test('FIX 6: the drop is the rule A own-day move — still a 하위 할 일, its time kept, the "옮겼어요" notice + 되돌리기', () => {
  const ops = transferTasks(storeOf(), ['quote'], { when: { do_unit: 'day', do_date: '2026-12-05' }, parentId: null }, 'move', TODAY);
  assert.equal(ops.length, 1);
  const op = ops[0] as Extract<typeof ops[number], { kind: 'task.move' }>;
  assert.equal(op.kind, 'task.move');
  assert.equal(op.id, 'quote');
  assert.deepEqual(op.to, { do_unit: 'day', do_date: '2026-12-05', do_time: '10:30:00' });
  assert.ok(!ops.some(o => o.kind === 'task.set'), 'no parent or folder change: it stays under 이사 준비');
  // TaskActions' drop → deliver: one 하위 할 일 put on a day gets subMovedText with the command's undo (as the indented line).
  const actions = read('TaskActions.tsx');
  assert.match(actions, /drop:\(id,d\)=>act\.current\.deliver\(\{ids:dragIds\(id,chosen\.current,act\.current\.lineOrder\(\)\),mode:'move',direct:true\},d\)/);
  assert.match(actions, /if\(onDay\)return \{text:subMovedText\(first,onDay\),pending:movingText\(onDay,1\),sub:fullSub,view:onDay,undo:target\};/);
  assert.match(subMovedText('견적 받기', '2026-12-05'), /^견적 받기를 12\/5 .요일로 옮겼어요$/);
});

test('FIX 7: 고르기 reads [data-tu-line]; a focused button in the row (back from 자세히) does not block Ctrl/Shift click', () => {
  const actions = read('TaskActions.tsx');
  assert.match(actions, /const line=e\.target\.closest<HTMLElement>\('\[data-tu-line\]'\),id=line\?\.dataset\.tuLine/);
  assert.match(actions, /line\.contains\(active\) && active\.matches\('textarea,input,select,\[contenteditable\]:not\(\[contenteditable="false"\]\)'\)\)return null;/);
  assert.match(actions, /if\(selecting\)\{\s*const id=e\.target\.closest<HTMLElement>\('\[data-tu-line\]'\)\?\.dataset\.tuLine;/);
  // The bar decides 날짜 · 끝냄 · 지우기 from the chosen ids (store), so a chosen standalone row gets what an indented one gets.
  assert.match(read('SelectBarV2.tsx'), /const allTop = ids\.every\(id => !store\.getTask\(id\)\?\.parent_id\);/);
  // The choose mark replaces the row's 끝냄 circle while choosing.
  assert.match(read('../today/TaskDetail.module.css'), /:global\(\[data-tu-selecting\]\) \.subCheck > span \{ visibility: hidden; \}/);
});
