// 뒤로 버튼 (next14d 0, 12/7): back = close the newest thing first. A fake history over a real EventTarget dispatches real
// popstate events as a phone's back button would; the workspace's own step order is read from TuToday's source.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
const { installBackGuard, escapeDialog, BACK_KEY, BACK_NOTICE, BACK_HOLD_MS } = req('./back-guard') as typeof import('./back-guard');
const { openLayer, closeTopLayer } = req('./back-layers') as typeof import('./back-layers');

function documentStub(dialog: Element | null = null) {
  return Object.assign(new EventTarget(), { querySelector: () => dialog, activeElement: null, isConnected: true }) as unknown as Document;
}

/** A tab's history: entries with states, back() moves down and dispatches popstate (or leaves the page at the first one). */
function phone() {
  const target = new EventTarget();
  const entries: unknown[] = [{ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ['tree'] }];
  let at = 0, left = 0;
  const timers: { f: () => void; due: number; id: number }[] = [];
  let clock = 0, ids = 0;
  const history = {
    get state() { return entries[at]; },
    pushState(state: unknown) { entries.splice(at + 1); entries.push(structuredClone(state)); at = entries.length - 1; },
    back() { back(); },
  };
  const back = () => {
    if (at === 0) { left++; return; }
    at--;
    const e = new Event('popstate');
    Object.defineProperty(e, 'state', { value: entries[at] });
    target.dispatchEvent(e);
  };
  const win = {
    history,
    addEventListener: (t: 'popstate', f: (e: PopStateEvent) => void) => target.addEventListener(t, f as EventListener),
    removeEventListener: (t: 'popstate', f: (e: PopStateEvent) => void) => target.removeEventListener(t, f as EventListener),
    setTimeout: (f: () => void, ms: number) => { const id = ++ids; timers.push({ f, due: clock + ms, id }); return id; },
    clearTimeout: (id: unknown) => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
    document: documentStub(),
  };
  const tick = (ms: number) => {
    clock += ms;
    for (const t of [...timers].sort((a, b) => a.due - b.due)) if (t.due <= clock) { timers.splice(timers.indexOf(t), 1); t.f(); }
  };
  return { win, back, tick, entries, get at() { return at; }, get left() { return left; } };
}
const ours = (s: unknown) => !!s && typeof s === 'object' && BACK_KEY in (s as object);

test('one entry of ours on top, kept with the router state; a second mount (reload on it) adds none', () => {
  const p = phone();
  const off = installBackGuard(p.win, () => false, () => {});
  assert.equal(p.entries.length, 2);
  assert.ok(ours(p.win.history.state));
  assert.deepEqual((p.win.history.state as { __PRIVATE_NEXTJS_INTERNALS_TREE: unknown }).__PRIVATE_NEXTJS_INTERNALS_TREE, ['tree'], 'Next.js router state copied');
  off();
  const again = installBackGuard(p.win, () => false, () => {});
  assert.equal(p.entries.length, 2, 'no second entry');
  again();
});

test('an open sheet: back closes only it, the entry comes back, and many open/close rounds leave one entry', () => {
  const p = phone();
  let steps = 0;
  const off = installBackGuard(p.win, () => { steps++; return false; }, () => assert.fail('no notice while a sheet is open'));
  for (let round = 0; round < 6; round++) {
    let closed = 0;
    const shut = openLayer(() => { closed++; shut(); });
    p.back();
    assert.equal(closed, 1, 'the sheet closes once');
    assert.equal(steps, 0, 'nothing under the sheet moves');
    assert.equal(p.entries.length, 2, 'still one entry of ours');
    assert.ok(ours(p.win.history.state));
  }
  off();
});

test('refresh in a nested Flow returns Today to one guard and asks on the first back', () => {
  const p = phone();
  let notices = 0;
  const mount = () => installBackGuard(p.win, () => false, () => { notices++; });
  const original = mount();
  for (const depth of [1, 2, 3]) p.win.history.pushState({ ...(p.win.history.state as object), flowmePlan: depth });
  original();
  const firstMount = mount();
  firstMount();
  const restored = mount();
  p.tick(0);
  assert.equal(p.entries.length, 2);
  assert.equal(p.at, 1);
  assert.equal(p.left, 0);
  assert.ok(ours(p.win.history.state));
  assert.equal(notices, 0);
  p.back();
  assert.equal(notices, 1);
  p.back();
  assert.equal(p.left, 1);
  restored();
});

test('two sheets: the newest closes first, then the older one', () => {
  const p = phone();
  const order: string[] = [];
  const off = installBackGuard(p.win, () => false, () => {});
  const a = openLayer(() => { order.push('a'); a(); });
  const b = openLayer(() => { order.push('b'); b(); });
  p.back();
  p.back();
  assert.deepEqual(order, ['b', 'a']);
  assert.equal(closeTopLayer(), false);
  off();
});

test('the workspace step (another tab → 오늘): handled, the entry comes back, no notice', () => {
  const p = phone();
  let tab = 'calendar', notices = 0;
  const off = installBackGuard(p.win, () => { if (tab === 'today') return false; tab = 'today'; return true; }, () => notices++);
  p.back();
  assert.equal(tab, 'today');
  assert.equal(notices, 0);
  assert.ok(ours(p.win.history.state));
  off();
});

test('at 오늘 itself: the first back only says so for 2 s; a second back in that time leaves the page', () => {
  const p = phone();
  let notices = 0;
  const off = installBackGuard(p.win, () => false, () => notices++);
  p.back();
  assert.equal(notices, 1);
  assert.equal(p.left, 0, 'the first press keeps the app open');
  assert.equal(p.entries.length, 2);
  assert.equal(p.at, 0, 'our entry is not put back during the 2 s');
  p.tick(BACK_HOLD_MS - 1);
  p.back();
  assert.equal(p.left, 1, 'the second press within 2 s closes the app');
  assert.equal(notices, 1);
  off();
});

test('at 오늘 itself: after 2 s the entry is back, so the next back asks again', () => {
  const p = phone();
  let notices = 0;
  const off = installBackGuard(p.win, () => false, () => notices++);
  p.back();
  p.tick(BACK_HOLD_MS);
  assert.ok(ours(p.win.history.state), 'entry back after 2 s');
  assert.equal(p.entries.length, 2, 'one entry, not two');
  p.back();
  assert.equal(notices, 2);
  assert.equal(p.left, 0);
  off();
});

test('working again after the exit notice cancels the exit window; the next back only closes the menu', () => {
  const p = phone();
  let notices = 0, menus = 0;
  const off = installBackGuard(p.win, () => false, () => notices++);
  p.back();
  p.win.document.dispatchEvent(new Event('click'));
  const remove = openLayer(() => { menus++; remove(); });
  p.back();
  assert.deepEqual([notices, menus, p.left, p.entries.length], [1, 1, 0, 2]);
  p.tick(BACK_HOLD_MS);
  assert.equal(p.entries.length, 2);
  off();
});

test('back keeps a composing field, then asks about its unsaved text; discard closes only that sheet', () => {
  const p = phone();
  const field = { value: '보낼 글 한', dataset: { backOriginal: '' } };
  const sheet = { querySelectorAll: () => [field] } as unknown as Element;
  let closed = 0, accept = false, prompts = 0;
  const global = globalThis as Record<string, unknown>, before = global.window;
  global.window = { confirm: () => { prompts++; return accept; } };
  const off = installBackGuard(p.win, () => assert.fail('workspace moved'), () => assert.fail('exit notice'));
  const remove = openLayer(() => { closed++; remove(); }, sheet);
  try {
    p.win.document.dispatchEvent(new Event('compositionstart'));
    p.back();
    assert.deepEqual([closed, prompts], [0, 0]);
    p.win.document.dispatchEvent(new Event('compositionend'));
    p.back();
    assert.deepEqual([closed, prompts, field.value, p.entries.length], [0, 1, '보낼 글 한', 2]);
    accept = true;
    p.back();
    assert.deepEqual([closed, prompts], [1, 2]);
  } finally { off(); remove(); global.window = before; }
});

test('a Flow screen closes only sheets it owns; an open workspace menu behind it stays', () => {
  const inside = { querySelectorAll: () => [] } as unknown as Element;
  const outer = { contains: (node: Element) => node === inside } as unknown as Element;
  const closed: string[] = [];
  const a = openLayer(() => { closed.push('menu'); a(); });
  const b = openLayer(() => { closed.push('make'); b(); }, inside);
  try {
    assert.ok(closeTopLayer(outer));
    assert.equal(closeTopLayer(outer), false);
    assert.deepEqual(closed, ['make']);
    assert.ok(closeTopLayer());
    assert.deepEqual(closed, ['make', 'menu']);
  } finally { a(); b(); }
});

test('a screen with its own entries above ours (Flow 만들기) answers its own back; we do nothing', () => {
  const p = phone();
  let steps = 0;
  const off = installBackGuard(p.win, () => { steps++; return true; }, () => {});
  p.win.history.pushState({ ...(p.win.history.state as object), flowmePlan: 1 });
  p.back();
  assert.equal(steps, 0);
  assert.ok(ours(p.win.history.state));
  assert.equal(p.entries.length, 3, 'its entry stays for forward; ours is under it');
  off();
});

test('mounting the guard while a Flow editor is visible preserves its current screen', () => {
  const p = phone();
  p.win.history.pushState({ [BACK_KEY]: 1 });
  p.win.history.pushState({ [BACK_KEY]: 1, flowmePlan: 1 });
  p.win.document = documentStub({} as Element);
  const off = installBackGuard(p.win, () => false, () => assert.fail('unexpected exit notice'));
  p.tick(0);
  assert.equal(p.at, 2);
  assert.equal(p.entries.length, 3);
  off();
});

test('an open dialog that is not a SheetShell sheet gets Esc', () => {
  const g = globalThis as Record<string, unknown>;
  const before = g.KeyboardEvent;
  g.KeyboardEvent = class extends Event { key: string; constructor(type: string, init: { key: string; bubbles?: boolean; cancelable?: boolean }) { super(type, init); this.key = init.key; } };
  try {
    const got: string[] = [];
    const dialog = Object.assign(new EventTarget(), { contains: () => false }) as unknown as Element;
    dialog.addEventListener('keydown', e => got.push((e as KeyboardEvent).key));
    assert.equal(escapeDialog({ querySelector: q => (q === '[role="dialog"][aria-modal="true"]' ? dialog : null), activeElement: null }), true);
    assert.deepEqual(got, ['Escape']);
    assert.equal(escapeDialog({ querySelector: () => null, activeElement: null }), false);
    // Through the guard: the dialog takes the press, the workspace does not move.
    const p = phone();
    let steps = 0;
    p.win.document = documentStub(dialog);
    const off = installBackGuard(p.win, () => { steps++; return true; }, () => {});
    p.back();
    assert.deepEqual(got, ['Escape', 'Escape']);
    assert.equal(steps, 0);
    off();
  } finally { g.KeyboardEvent = before; }
});

test('the notice text, and the guard is in the lazy chunk, on touch screens only', () => {
  assert.equal(BACK_NOTICE, '한 번 더 누르면 닫혀요');
  assert.equal(BACK_HOLD_MS, 2000);
  const src = fs.readFileSync(path.join(__dirname, 'back-guard.tsx'), 'utf8');
  assert.ok(src.includes("matchMedia?.('(pointer: coarse)').matches"), 'a PC keeps its own back and forward');
  assert.ok(src.includes('snack({ text: BACK_NOTICE, duration: BACK_HOLD_MS })'));
  const parts = fs.readFileSync(path.join(__dirname, 'v4-parts.ts'), 'utf8');
  assert.ok(parts.includes("export { BackGuard } from './back-guard';"));
  const shell = fs.readFileSync(path.join(__dirname, 'SheetShell.tsx'), 'utf8');
  assert.ok(shell.includes('openLayer(() => latest.current(), box.current)'), 'every SheetShell sheet is on the back list');
});

test('the workspace step order: 고르기, 자세히, 오늘 안의 화면, 폴더 화면, 다른 탭·다른 날 → 오늘', () => {
  const src = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(src.includes("BackGuard = v4Part('BackGuard')"));
  assert.ok(src.includes('{preview && <BackGuard step={backStep}/>}'));
  const body = src.slice(src.indexOf('const backStep=()=>{'), src.indexOf('return true;\n  };', src.indexOf('const backStep=()=>{')));
  const marks = ['actions.selecting||actions.picking', 'activeDetail && (!wide||sideNow===\'detail\')', 'else if(panel)setPanel(null)',
    'else if(dayScreen)', 'else if(past)setPast(false)', "tab==='folders'&&(folderId||noDate||unfiled)",
    "tab!=='today'||ttDay||v4Past||anchor!==today||viewDay!==today){navigate('today')", 'else return false;'];
  let last = -1;
  for (const m of marks) { const i = body.indexOf(m); assert.ok(i > last, 'order: ' + m); last = i; }
});

/** Chrome on Android as the 12/8 use check met it (t6 3: "그냥 닫힐때도 있고, 한번 더 누르면 닫혀요가 뜰때도 있음"). The back
 *  button closes the newest close watcher first (its close event; no cancel without an activation), else goes down the history,
 *  skipping an entry its document pushed another past with no user activation yet (the history manipulation intervention; the
 *  document's first activation lifts it). history.back() from the page is not affected. */
function chromePhone() {
  const target = new EventTarget();
  const entries: unknown[] = [{ __NA: true }];
  const skippable = new Set<number>();
  let at = 0, left = 0, active = false, clock = 0, ids = 0;
  const timers: { f: () => void; due: number; id: number }[] = [];
  const watchers: (() => void)[][] = [];
  const go = (to: number) => {
    if (to < 0) { left++; return; }
    at = to;
    const e = new Event('popstate');
    Object.defineProperty(e, 'state', { value: entries[at] });
    target.dispatchEvent(e);
  };
  class CloseWatcher {
    private closes: (() => void)[] = [];
    constructor() { watchers.push(this.closes); }
    addEventListener(_type: 'close', f: () => void) { this.closes.push(f); }
    destroy() { const i = watchers.indexOf(this.closes); if (i >= 0) watchers.splice(i, 1); }
  }
  const doc = documentStub();
  const win = {
    history: {
      get state() { return entries[at]; },
      pushState(state: unknown) {
        if (!active) skippable.add(at);
        for (const i of [...skippable]) if (i > at) skippable.delete(i);
        entries.splice(at + 1); entries.push(structuredClone(state)); at = entries.length - 1;
      },
      back() { go(at - 1); },
    },
    addEventListener: (t: 'popstate', f: (e: PopStateEvent) => void) => target.addEventListener(t, f as EventListener),
    removeEventListener: (t: 'popstate', f: (e: PopStateEvent) => void) => target.removeEventListener(t, f as EventListener),
    setTimeout: (f: () => void, ms: number) => { const id = ++ids; timers.push({ f, due: clock + ms, id }); return id; },
    clearTimeout: (id: unknown) => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
    document: doc,
    CloseWatcher,
    navigator: { userActivation: { get hasBeenActive() { return active; } } },
  };
  const press = () => {
    const closes = watchers.pop();
    if (closes) { for (const f of closes) f(); return; }
    let to = at - 1;
    while (to >= 0 && !active && skippable.has(to)) to--;
    go(to);
  };
  const tap = () => { active = true; doc.dispatchEvent(new Event('pointerup')); doc.dispatchEvent(new Event('click')); };
  const tick = (ms: number) => {
    clock += ms;
    for (const t of [...timers].sort((a, b) => a.due - b.due)) if (t.due <= clock) { timers.splice(timers.indexOf(t), 1); t.f(); }
  };
  return { win, press, tap, tick, entries, get left() { return left; }, get watchers() { return watchers.length; } };
}

test('뒤로 (12/8 t6): a freshly opened app, not touched yet: the first back still only says so, a second one in 2 s closes it', () => {
  const p = chromePhone();
  let notices = 0;
  const off = installBackGuard(p.win, () => false, () => notices++);
  p.press();
  assert.equal(p.left, 0, 'the first press keeps the app open (Chrome would skip the entry under ours)');
  assert.equal(notices, 1, 'the first press asks');
  p.tick(BACK_HOLD_MS - 1);
  p.press();
  assert.equal(p.left, 1, 'the second press within 2 s closes the app');
  assert.equal(notices, 1);
  off();
});

test('뒤로 (12/8 t6): still not touched, the notice runs out: the next back asks again, one entry of ours', () => {
  const p = chromePhone();
  let notices = 0;
  const off = installBackGuard(p.win, () => false, () => notices++);
  p.press();
  p.tick(BACK_HOLD_MS);
  assert.ok(ours(p.win.history.state), 'entry back after 2 s');
  assert.equal(p.entries.length, 2);
  p.press();
  assert.deepEqual([notices, p.left], [2, 0]);
  off();
  assert.equal(p.watchers, 0, 'nothing left watching after the guard goes');
});

test('뒤로 (12/8 t6): before a touch a restored tab still steps to 오늘; after the first touch our history entry answers as before', () => {
  const p = chromePhone();
  let tab = 'calendar', notices = 0;
  const off = installBackGuard(p.win, () => { if (tab === 'today') return false; tab = 'today'; return true; }, () => notices++);
  p.press();
  assert.deepEqual([tab, notices, p.left, p.watchers], ['today', 0, 0, 1], 'stepped to 오늘, watching the next press');
  p.tap();
  assert.equal(p.watchers, 0, 'the first touch hands back presses to the history entry');
  p.press();
  assert.deepEqual([notices, p.left], [1, 0]);
  p.press();
  assert.equal(p.left, 1);
  off();
});
