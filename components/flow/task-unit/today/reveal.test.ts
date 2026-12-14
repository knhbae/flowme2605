import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import {
  computeKeyboardSpacer,
  computeRevealDelta,
  computeVisibleBand,
  fitDelta,
  keyboardInset,
  type MetaBundle,
} from './reveal';
import { createLineInput } from '../line/use-line-keys';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

test('computeVisibleBand: 폰에서 visualViewport 높이와 하단 쓰기 막대(LineBoard) 높이를 빼고 보이는 영역을 계산한다', () => {
  // 390x844 phone: header + phoneTop = 96px, bottom nav = 54px -> list [96, 790].
  // Keyboard shrinks visualViewport to height 500; LineBoard is 104px tall.
  // Case A: before CSS --tu-keyboard-inset updates (bar still measured at bottom of layout viewport 740..844)
  const beforeInset = computeVisibleBand({
    listTop: 96,
    listBottom: 790,
    pinnedHeaderHeight: 0,
    innerHeight: 844,
    visualViewport: { offsetTop: 0, height: 500 },
    barRect: { top: 740, bottom: 844, height: 104 },
  });
  assert.equal(beforeInset.barDocked, 'bottom');
  assert.equal(beforeInset.topEdge, 96);
  assert.equal(beforeInset.top, 112);
  assert.equal(beforeInset.bottom, 380, '500 - 104 - 16 = 380');

  // Case B: after CSS --tu-keyboard-inset updates (bar sits at 396..500) -> identical result, no jump
  const afterInset = computeVisibleBand({
    listTop: 96,
    listBottom: 790,
    pinnedHeaderHeight: 0,
    innerHeight: 844,
    visualViewport: { offsetTop: 0, height: 500 },
    barRect: { top: 396, bottom: 500, height: 104 },
  });
  assert.deepEqual(afterInset, beforeInset);

  // Case C: tablet/PC where LineBoard is top-docked at listTop (height 56px)
  const topDocked = computeVisibleBand({
    listTop: 60,
    listBottom: 900,
    pinnedHeaderHeight: 52,
    innerHeight: 900,
    visualViewport: { offsetTop: 0, height: 900 },
    barRect: { top: 60, bottom: 116, height: 56 },
  });
  assert.equal(topDocked.barDocked, 'top');
  assert.equal(topDocked.topEdge, 116);
  assert.equal(topDocked.top, 132);
  assert.equal(topDocked.bottom, 884);
});

test('computeRevealDelta: 가려진 쓰기 줄을 올리고, 날짜 머리 아래 55% · 4일째 줄만 혼자 뜨는 어긋남을 막는다', () => {
  const band = { top: 112, bottom: 380, topEdge: 96 };
  // Task 1 title is at 100..146, its progress meta ("55% · 4일째") is at 142..166.
  // Write line is at 400..446 -> raw delta = 66 would leave title bottom at 80 (hidden) and meta bottom at 100 (orphaned!).
  const bundles: MetaBundle[] = [{ titleTop: 100, titleBottom: 146, metaBottom: 166 }];
  const delta = computeRevealDelta({ top: 400, bottom: 446 }, band, bundles);
  assert.equal(delta, 70, 'nudges 4px past orphaned meta row so 55% · 4일째 does not float alone under date head');
  assert.ok(166 - delta <= band.topEdge, 'orphaned meta row cleared above topEdge');
  assert.ok(400 - delta >= band.top && 446 - delta <= band.bottom, 'write line stays fully inside visible band');

  // Even when the write line is already inside the band (e.g. after browser scroll-to-focus),
  // an orphaned meta row peeking below topEdge is still cleared.
  const browserLanded: MetaBundle[] = [{ titleTop: 52, titleBottom: 94, metaBottom: 112 }];
  const fixOnly = computeRevealDelta({ top: 260, bottom: 306 }, band, browserLanded);
  assert.equal(fixOnly, 16, 'clears 16px orphaned meta row under date head');

  // If pushing past the orphan would clip the focused write line at band.top, pull whole task in when room allows.
  const tightBundles: MetaBundle[] = [{ titleTop: 60, titleBottom: 94, metaBottom: 112 }];
  const tightFix = computeRevealDelta({ top: 120, bottom: 166 }, band, tightBundles);
  assert.equal(tightFix, -36, 'pulls task title back into view instead of clipping focused write line');
});

test('computeKeyboardSpacer: 스크롤 중에는 줄어들지 않고, 키보드가 닫힐 때만 줄어든다', () => {
  assert.equal(computeKeyboardSpacer(790, 380, 0, false), 410);
  // While scrolling or switching lines, transient smaller calculation does not shrink spacer (prevents layout jitter)
  assert.equal(computeKeyboardSpacer(790, 420, 410, false), 410);
  // When keyboard resizes taller / closes (allowShrink = true), spacer shrinks cleanly
  assert.equal(computeKeyboardSpacer(790, 774, 410, true), 16);
  assert.equal(keyboardInset({ offsetTop: 0, height: 500 }, 844), 344);
  assert.equal(fitDelta({ top: 420, bottom: 466 }, 112, 380), 86);
});

test('WriteAnywhere 선택 창: 쓰기 줄 바로 아래에 붙고 첫 칸 한 줄 안내를 표시한다', () => {
  const { WriteAnywhere, waTop } = req('./write-anywhere') as typeof import('./write-anywhere');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origDocument = (globalThis as { document?: unknown }).document;
  const origTextArea = (globalThis as { HTMLTextAreaElement?: unknown }).HTMLTextAreaElement;
  const origElement = (globalThis as { Element?: unknown }).Element;
  class FakeElement {}
  class FakeTextArea extends FakeElement {}
  (globalThis as { window?: unknown }).window = {
    innerWidth: 390,
    innerHeight: 844,
    addEventListener() {},
    removeEventListener() {},
  };
  (globalThis as { document?: unknown }).document = {
    body: { nodeType: 1 },
    activeElement: null,
  };
  if (!origElement) (globalThis as { Element?: unknown }).Element = FakeElement;
  if (!origTextArea) (globalThis as { HTMLTextAreaElement?: unknown }).HTMLTextAreaElement = FakeTextArea;

  const slots: unknown[] = [];
  let hookIdx = 0;
  const pendingEffects: Array<() => void | (() => void)> = [];
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const renderOnce = (props: Parameters<typeof WriteAnywhere>[0]) => {
    hookIdx = 0;
    pendingEffects.length = 0;
    const prev = internals?.H;
    if (internals) {
      internals.H = {
        useState: (init: unknown) => {
          const i = hookIdx++;
          if (!(i in slots)) slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
          const set = (next: unknown) => { slots[i] = typeof next === 'function' ? (next as (o: unknown) => unknown)(slots[i]) : next; };
          return [slots[i], set];
        },
        useCallback: (fn: unknown) => fn,
        useRef: (init: unknown) => {
          const i = hookIdx++;
          if (!(i in slots)) slots[i] = { current: init };
          return slots[i];
        },
        useEffect: (fn: () => void | (() => void)) => { hookIdx++; pendingEffects.push(fn); },
        useLayoutEffect: () => { hookIdx++; },
      };
    }
    try {
      return WriteAnywhere(props);
    } finally {
      if (internals) internals.H = prev;
    }
  };

  const find = (node: React.ReactNode, pred: (el: React.ReactElement<Record<string, unknown>>) => boolean, out: React.ReactElement<Record<string, unknown>>[] = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { for (const c of node) find(c, pred, out); return out; }
    const el = node as React.ReactElement<Record<string, unknown>> & { children?: React.ReactNode };
    if (el.props && pred(el)) out.push(el);
    if (el.props && 'children' in el.props) find(el.props.children as React.ReactNode, pred, out);
    else if ('children' in el && el.children) find(el.children, pred, out);
    return out;
  };

  const cleanups: Array<() => void> = [];
  try {
    const rootEl = {
      scrollTop: 0,
      classList: { add() {}, remove() {} },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ top: 96, bottom: 790, left: 0, right: 390 }),
    } as unknown as HTMLElement;
    const store = {
      readOnly: false,
      deviceId: 'dev-1',
      getFolders: () => [],
      getTasks: () => [],
    } as unknown as Parameters<typeof WriteAnywhere>[0]['store'];
    const props = { store, root: () => rootEl, writeNoFolder: () => {}, writeInFolder: () => {} };

    renderOnce(props);
    for (const eff of pendingEffects) { const c = eff(); if (c) cleanups.push(c); }

    const anchor = {
      closest: () => null,
      hasAttribute: () => true,
      getBoundingClientRect: () => ({ top: 100, bottom: 132, left: 0, right: 390 }),
    } as unknown as HTMLElement;
    waTop.open!('2026-11-27', anchor);

    const tree = renderOnce(props);
    const lineEl = find(tree, el => el.props['data-wa-line'] === '')[0];
    const popEl = find(tree, el => el.props['data-wa-side'] !== undefined)[0];
    const hintEl = find(tree, el => el.props['data-wa-hint'] === '')[0];
    assert.ok(lineEl && popEl && hintEl, 'renders write line, positioned popup, and one-line hint');
    const lineTop = (lineEl.props.style as { top: number }).top;
    const popTop = (popEl.props.style as { top: number }).top;
    assert.equal(popEl.props['data-wa-side'], 'below');
    assert.ok(popTop >= lineTop && popTop - lineTop <= 12, 'popup sits directly below write line');
    assert.equal(hintEl.props.children, '폴더 없이 할 일 · Enter');
  } finally {
    for (const c of cleanups) c();
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { document?: unknown }).document = origDocument;
    if (!origElement) Reflect.deleteProperty(globalThis, 'Element');
    if (!origTextArea) Reflect.deleteProperty(globalThis, 'HTMLTextAreaElement');
  }
});

type WinListener = (e: unknown) => void;

function withWriteAnywhereEnv<T>(
  fn: (env: {
    winListeners: Map<string, WinListener[]>;
    rootListeners: Map<string, WinListener[]>;
    rootEl: HTMLElement;
    doc: { body: { nodeType: number; tagName: string }; activeElement: unknown };
    FakeElement: new (opts?: { tagName?: string; attrs?: Record<string, string>; rect?: { top: number; bottom: number; left?: number; right?: number; height?: number }; parent?: unknown; children?: unknown[] }) => HTMLElement;
    FakeTextArea: new (opts?: { attrs?: Record<string, string>; rect?: { top: number; bottom: number; left?: number; right?: number; height?: number }; parent?: unknown }) => HTMLTextAreaElement;
    dispatchWin: (type: string, ev: Record<string, unknown>) => { prevented: boolean; stopped: boolean; immediateStopped: boolean };
    dispatchRoot: (type: string, ev: Record<string, unknown>) => { prevented: boolean; stopped: boolean; immediateStopped: boolean };
    mountWriteAnywhere: (opts?: { onNoFolder?: () => void; onInFolder?: () => void }) => {
      render: () => React.ReactNode;
      setPopBox: (el: HTMLElement | null) => void;
      unmount: () => void;
    };
  }) => T,
): T {
  const { WriteAnywhere } = req('./write-anywhere') as typeof import('./write-anywhere');
  const origWindow = (globalThis as { window?: unknown }).window;
  const origDocument = (globalThis as { document?: unknown }).document;
  const origElement = (globalThis as { Element?: unknown }).Element;
  const origTextArea = (globalThis as { HTMLTextAreaElement?: unknown }).HTMLTextAreaElement;
  const origButton = (globalThis as { HTMLButtonElement?: unknown }).HTMLButtonElement;
  const origCSS = Object.getOwnPropertyDescriptor(globalThis, 'CSS');

  class FakeElement {
    tagName: string;
    attrs: Record<string, string>;
    dataset: Record<string, string>;
    rect: { top: number; bottom: number; left: number; right: number; width: number; height: number };
    parent: FakeElement | null;
    children: FakeElement[];
    readOnly = false;
    nextElementSibling: FakeElement | null = null;
    focused = false;
    constructor(opts: { tagName?: string; attrs?: Record<string, string>; rect?: { top: number; bottom: number; left?: number; right?: number; height?: number }; parent?: unknown; children?: unknown[] } = {}) {
      this.tagName = (opts.tagName ?? 'DIV').toUpperCase();
      this.attrs = { ...(opts.attrs ?? {}) };
      this.dataset = {};
      for (const [k, v] of Object.entries(this.attrs)) {
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
          this.dataset[camel] = v;
        }
      }
      const top = opts.rect?.top ?? 0;
      const bottom = opts.rect?.bottom ?? 0;
      const left = opts.rect?.left ?? 0;
      const right = opts.rect?.right ?? 390;
      this.rect = { top, bottom, left, right, width: right - left, height: opts.rect?.height ?? Math.max(0, bottom - top) };
      this.parent = (opts.parent as FakeElement | null) ?? null;
      this.children = (opts.children as FakeElement[] | undefined) ?? [];
      for (const c of this.children) c.parent = this;
    }
    hasAttribute(name: string) { return name in this.attrs; }
    getAttribute(name: string) { return name in this.attrs ? this.attrs[name] : null; }
    getBoundingClientRect() { return this.rect; }
    getClientRects() { return this.rect.height > 0 ? [this.rect] : []; }
    focus() { this.focused = true; doc.activeElement = this; }
    blur() { this.focused = false; if (doc.activeElement === this) doc.activeElement = doc.body; }
    contains(other: unknown): boolean {
      let cur = other as FakeElement | null;
      while (cur) { if (cur === this) return true; cur = cur.parent ?? null; }
      return false;
    }
    matches(selector: string): boolean {
      for (const raw of selector.split(',')) {
        const part = raw.trim();
        if (!part) continue;
        const clean = part.replace(/^:scope\s*>\s*/, '').replace(/:not\([^)]*\)/g, '');
        if (clean.includes(' ')) continue;
        const tagMatch = clean.match(/^([a-z0-9]+)/i);
        if (tagMatch && this.tagName !== tagMatch[1].toUpperCase()) continue;
        const attrMatches = [...clean.matchAll(/\[([a-z0-9-]+)(?:="([^"]*)")?\]/gi)];
        if (attrMatches.every(([, attr, val]) => val === undefined ? this.hasAttribute(attr) : this.getAttribute(attr) === val)) {
          return true;
        }
      }
      return false;
    }
    closest(selector: string): FakeElement | null {
      let cur: FakeElement | null = this;
      while (cur) { if (cur.matches(selector)) return cur; cur = cur.parent; }
      return null;
    }
    querySelectorAll(selector: string): FakeElement[] {
      const out: FakeElement[] = [];
      const walk = (node: FakeElement) => {
        for (const c of node.children) {
          if (c.matches(selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector: string): FakeElement | null {
      return this.querySelectorAll(selector)[0] ?? null;
    }
  }
  class FakeTextArea extends FakeElement {
    constructor(opts: { attrs?: Record<string, string>; rect?: { top: number; bottom: number; left?: number; right?: number; height?: number }; parent?: unknown } = {}) {
      super({ ...opts, tagName: 'TEXTAREA' });
    }
  }
  class FakeButton extends FakeElement {
    constructor(opts: { attrs?: Record<string, string>; rect?: { top: number; bottom: number; left?: number; right?: number; height?: number }; parent?: unknown } = {}) {
      super({ ...opts, tagName: 'BUTTON' });
    }
  }

  const winListeners = new Map<string, WinListener[]>();
  const rootListeners = new Map<string, WinListener[]>();
  // querySelector: no sheet is open over the list (SheetShell sheetTakesTap).
  const doc = { body: { nodeType: 1, tagName: 'BODY' }, activeElement: null as unknown, querySelector: () => null };
  doc.activeElement = doc.body;

  const rootEl = Object.assign(new FakeElement({ tagName: 'DIV', rect: { top: 0, bottom: 844, left: 0, right: 390 } }), {
    scrollTop: 0,
    classList: { add() {}, remove() {} },
    addEventListener(type: string, cb: WinListener) {
      const list = rootListeners.get(type) ?? [];
      list.push(cb);
      rootListeners.set(type, list);
    },
    removeEventListener(type: string, cb: WinListener) {
      const list = rootListeners.get(type) ?? [];
      const idx = list.indexOf(cb);
      if (idx >= 0) list.splice(idx, 1);
    },
  }) as unknown as HTMLElement;

  (globalThis as { window?: unknown }).window = {
    innerWidth: 390,
    innerHeight: 844,
    addEventListener(type: string, cb: WinListener) {
      const list = winListeners.get(type) ?? [];
      list.push(cb);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, cb: WinListener) {
      const list = winListeners.get(type) ?? [];
      const idx = list.indexOf(cb);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent: () => true,
  };
  (globalThis as { document?: unknown }).document = doc;
  (globalThis as { Element?: unknown }).Element = FakeElement;
  (globalThis as { HTMLTextAreaElement?: unknown }).HTMLTextAreaElement = FakeTextArea;
  (globalThis as { HTMLButtonElement?: unknown }).HTMLButtonElement = FakeButton;
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports: () => true } });

  const dispatchFrom = (map: Map<string, WinListener[]>, type: string, init: Record<string, unknown>) => {
    let prevented = Boolean(init.defaultPrevented);
    let stopped = false;
    let immediateStopped = false;
    const ev = {
      ...init,
      get defaultPrevented() { return prevented; },
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
      stopImmediatePropagation() { immediateStopped = true; stopped = true; },
    };
    for (const cb of [...(map.get(type) ?? [])]) {
      cb(ev);
      if (immediateStopped) break;
    }
    return { prevented, stopped, immediateStopped };
  };

  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const mountWriteAnywhere = (opts: { onNoFolder?: () => void; onInFolder?: () => void } = {}) => {
    const slots: unknown[] = [];
    const cleanups = new Map<number, (() => void) | void>();
    const lastDeps = new Map<number, unknown[] | undefined>();
    let boxRefObj: { current: HTMLElement | null } | null = null;
    const tasks = [
      { id: 'a', folder_id: 'hub', parent_id: null, deleted_at: null, updated_at: '2026-12-08' },
      { id: 'own', folder_id: null, parent_id: 'tomorrow', deleted_at: null, updated_at: '2026-12-08' },
    ];
    const store = {
      readOnly: false,
      deviceId: 'dev-1',
      getFolders: () => [{ id: 'hub', title: '지식 허브', deleted_at: null, sort_key: 'a' }],
      getTasks: () => tasks,
      getTask: (id: string) => tasks.find(row => row.id === id),
    } as unknown as Parameters<typeof WriteAnywhere>[0]['store'];
    const rootFn = () => rootEl;
    const props = {
      store,
      root: rootFn,
      writeNoFolder: () => { opts.onNoFolder?.(); },
      writeInFolder: () => { opts.onInFolder?.(); },
    };
    const depsChanged = (a: unknown[] | undefined, b: unknown[] | undefined) => !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
    const render = () => {
      let hookIdx = 0;
      const pendingPassive: Array<{ idx: number; fn: () => void | (() => void) }> = [];
      const pendingLayout: Array<() => void> = [];
      const prev = internals?.H;
      if (internals) {
        internals.H = {
          useState: (init: unknown) => {
            const i = hookIdx++;
            if (!(i in slots)) slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
            const set = (next: unknown) => { slots[i] = typeof next === 'function' ? (next as (o: unknown) => unknown)(slots[i]) : next; };
            return [slots[i], set];
          },
          useCallback: (fn: unknown) => fn,
          useRef: (init: unknown) => {
            const i = hookIdx++;
            if (!(i in slots)) slots[i] = { current: init };
            return slots[i];
          },
          useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
            const i = hookIdx++;
            if (!lastDeps.has(i) || depsChanged(lastDeps.get(i), deps)) {
              lastDeps.set(i, deps);
              pendingPassive.push({ idx: i, fn });
            }
          },
          useLayoutEffect: (fn: () => void) => { hookIdx++; pendingLayout.push(fn); },
        };
      }
      let tree: React.ReactNode;
      try {
        tree = WriteAnywhere(props);
      } finally {
        if (internals) internals.H = prev;
      }
      // Capture `box` ref from rendered portal tree if mounted
      const walkRef = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { for (const c of node) walkRef(c); return; }
        const el = node as { props?: Record<string, unknown>; ref?: { current: HTMLElement | null }; children?: unknown };
        if (el.props && el.props['data-wa-side'] !== undefined) {
          boxRefObj = (el.props.ref as { current: HTMLElement | null } | undefined) ?? el.ref ?? null;
        }
        if (el.props && 'children' in el.props) walkRef(el.props.children);
        else if ('children' in el && el.children) walkRef(el.children);
      };
      walkRef(tree);
      for (const fn of pendingLayout) fn();
      for (const eff of pendingPassive) {
        cleanups.get(eff.idx)?.();
        cleanups.set(eff.idx, eff.fn());
      }
      return tree;
    };
    render();
    return {
      render,
      setPopBox(el: HTMLElement | null) {
        if (boxRefObj) boxRefObj.current = el;
      },
      unmount() {
        for (const c of cleanups.values()) c?.();
        cleanups.clear();
      },
    };
  };

  try {
    return fn({
      winListeners,
      rootListeners,
      rootEl,
      doc,
      FakeElement: FakeElement as unknown as new (opts?: { tagName?: string; attrs?: Record<string, string>; rect?: { top: number; bottom: number; left?: number; right?: number; height?: number }; parent?: unknown; children?: unknown[] }) => HTMLElement,
      FakeTextArea: FakeTextArea as unknown as new (opts?: { attrs?: Record<string, string>; rect?: { top: number; bottom: number; left?: number; right?: number; height?: number }; parent?: unknown }) => HTMLTextAreaElement,
      dispatchWin: (type, ev) => dispatchFrom(winListeners, type, ev),
      dispatchRoot: (type, ev) => dispatchFrom(rootListeners, type, ev),
      mountWriteAnywhere,
    });
  } finally {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { document?: unknown }).document = origDocument;
    if (origElement) (globalThis as { Element?: unknown }).Element = origElement; else Reflect.deleteProperty(globalThis, 'Element');
    if (origTextArea) (globalThis as { HTMLTextAreaElement?: unknown }).HTMLTextAreaElement = origTextArea; else Reflect.deleteProperty(globalThis, 'HTMLTextAreaElement');
    if (origButton) (globalThis as { HTMLButtonElement?: unknown }).HTMLButtonElement = origButton; else Reflect.deleteProperty(globalThis, 'HTMLButtonElement');
    if (origCSS) Object.defineProperty(globalThis, 'CSS', origCSS); else Reflect.deleteProperty(globalThis, 'CSS');
  }
}

test('R2-1: 쓰던 줄의 Enter는 선택 창이 열려 있어도 가로채이지 않고 원래대로 줄을 나눈다', () => {
  const { waTop } = req('./write-anywhere') as typeof import('./write-anywhere');
  withWriteAnywhereEnv(({ doc, FakeTextArea, dispatchWin, mountWriteAnywhere }) => {
    let noFolderRuns = 0;
    const mounted = mountWriteAnywhere({ onNoFolder: () => { noFolderRuns++; } });
    try {
      const anchor = {
        closest: () => null,
        hasAttribute: () => true,
        getBoundingClientRect: () => ({ top: 100, bottom: 132, left: 0, right: 390 }),
      } as unknown as HTMLElement;
      waTop.open!('2026-11-27', anchor);
      assert.ok(mounted.render() !== null, 'choice popup is open');

      // Task A textarea holds focus (outside [data-wa-pop])
      const textareaA = new FakeTextArea({ attrs: { 'data-tu-title': 'task-a' }, rect: { top: 150, bottom: 196 } });
      Object.assign(textareaA, {
        value: '할 일 나누기',
        selectionStart: 3,
        selectionEnd: 3,
        setSelectionRange(s: number, e: number) { (this as unknown as { selectionStart: number; selectionEnd: number }).selectionStart = s; (this as unknown as { selectionStart: number; selectionEnd: number }).selectionEnd = e; },
      });
      doc.activeElement = textareaA;

      // Wire createLineInput on Task A just like TuLine does
      const splits: string[][] = [];
      const place: TuPlace = { do_unit: 'day', do_date: '2026-11-27', folder_id: null, parent_id: null, sort_key: 'a' };
      const lineStore = { getTask: () => ({ seq: 1 }), beginEdit() {}, endEdit() {}, noteInput: (_id: string, _e: TuJournalEntry) => {} } as unknown as TuStore;
      const lineInput = createLineInput(() => ({
        id: 'task-a', store: lineStore, field: { current: textareaA }, place: () => place,
        split: parts => splits.push(parts), back: () => {}, finish: () => {}, limit: () => {},
      }));
      lineInput.begin();

      // 1. Capture Enter on window while popup is open -> WriteAnywhere MUST NOT intercept it
      const winEnter = dispatchWin('keydown', { key: 'Enter', keyCode: 13, isComposing: false, target: textareaA });
      assert.equal(winEnter.prevented, false, 'WriteAnywhere does not preventDefault Enter for Task A');
      assert.equal(winEnter.stopped, false, 'WriteAnywhere does not stopPropagation Enter for Task A');
      assert.equal(noFolderRuns, 0, 'popup primary choice does not run');

      // 2. Event reaches Task A's line key handler -> splits the line as expected
      let linePrevented = false;
      lineInput.key({
        key: 'Enter', keyCode: 13, nativeEvent: { isComposing: false }, currentTarget: textareaA,
        preventDefault() { linePrevented = true; },
      } as unknown as React.KeyboardEvent<HTMLTextAreaElement>);
      assert.equal(linePrevented, true);
      assert.deepEqual(splits, [['할 일', ' 나누기']], 'Task A splits the line on Enter');

      // 3. Arrow keys while Task A has focus are also left untouched
      for (const arrow of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
        const res = dispatchWin('keydown', { key: arrow, keyCode: 0, isComposing: false, target: textareaA });
        assert.equal(res.prevented, false, `${arrow} not intercepted while Task A is focused`);
        assert.equal(res.stopped, false, `${arrow} not stopped while Task A is focused`);
      }
    } finally {
      mounted.unmount();
    }
  });
});

test('R2-2: 선택 창 안에 포커스가 있을 때만 Enter·화살표가 선택 창 동작을 실행하고, 다른 입력칸 포커스 시 선택 창이 닫힌다', () => {
  const { waTop } = req('./write-anywhere') as typeof import('./write-anywhere');
  withWriteAnywhereEnv(({ doc, FakeElement, FakeTextArea, dispatchWin, mountWriteAnywhere }) => {
    let noFolderRuns = 0;
    const mounted = mountWriteAnywhere({ onNoFolder: () => { noFolderRuns++; } });
    try {
      const anchor = {
        closest: () => null,
        hasAttribute: () => true,
        getBoundingClientRect: () => ({ top: 100, bottom: 132, left: 0, right: 390 }),
      } as unknown as HTMLElement;
      waTop.open!('2026-11-27', anchor);
      assert.ok(mounted.render() !== null);

      const btn0 = new FakeElement({ tagName: 'BUTTON', attrs: { 'data-wa-choice': '0' } });
      const btn1 = new FakeElement({ tagName: 'BUTTON', attrs: { 'data-wa-choice': '1' } });
      const popBox = new FakeElement({ tagName: 'DIV', attrs: { 'data-wa-pop': '' }, children: [btn0, btn1] });
      mounted.setPopBox(popBox);

      // Focus on body (outside pop): Enter MUST NOT run primary choice
      doc.activeElement = doc.body;
      const bodyEnter = dispatchWin('keydown', { key: 'Enter', keyCode: 13, isComposing: false, target: doc.body });
      assert.equal(bodyEnter.prevented, false);
      assert.equal(noFolderRuns, 0);

      // Focus inside popBox: ArrowDown moves focus to choice button 0 -> ArrowDown moves to button 1
      doc.activeElement = popBox;
      const arrow1 = dispatchWin('keydown', { key: 'ArrowDown', isComposing: false, target: popBox });
      assert.equal(arrow1.prevented, true);
      assert.equal(arrow1.stopped, true);
      assert.equal(doc.activeElement, btn0, 'ArrowDown focuses first choice button');

      const arrow2 = dispatchWin('keydown', { key: 'ArrowDown', isComposing: false, target: btn0 });
      assert.equal(arrow2.prevented, true);
      assert.equal(doc.activeElement, btn1, 'ArrowDown moves to second choice button');

      // Enter on focused choice button #1 does NOT hijack with primary choice #0 (native button click handles it)
      const btnEnter = dispatchWin('keydown', { key: 'Enter', keyCode: 13, isComposing: false, target: btn1 });
      assert.equal(btnEnter.prevented, false, 'focused button keeps native Enter activation');
      assert.equal(noFolderRuns, 0);

      // Enter when focus is on popBox itself runs primary choice #0
      doc.activeElement = popBox;
      const popEnter = dispatchWin('keydown', { key: 'Enter', keyCode: 13, isComposing: false, target: popBox });
      assert.equal(popEnter.prevented, true);
      assert.equal(popEnter.stopped, true);
      assert.equal(noFolderRuns, 1, 'Enter runs primary choice when focus is inside popup');

      // Re-open popup: focusin inside popup (e.g. NewFolder input) keeps popup open; focusin to external title/memo closes it
      waTop.open!('2026-11-27', anchor);
      assert.ok(mounted.render() !== null);
      const innerInput = new FakeElement({ tagName: 'INPUT', parent: popBox });
      dispatchWin('focusin', { target: innerInput });
      assert.ok(mounted.render() !== null, 'focusin inside popup keeps popup open');

      const externalTitle = new FakeTextArea({ attrs: { 'data-tu-title': 'task-b' } });
      doc.activeElement = externalTitle;
      dispatchWin('focusin', { target: externalTitle });
      assert.equal(mounted.render(), null, 'focusin on external task title closes popup');

      waTop.open!('2026-11-27', anchor);
      assert.ok(mounted.render() !== null);
      const externalMemo = new FakeTextArea({ attrs: { 'aria-label': '메모' } });
      doc.activeElement = externalMemo;
      dispatchWin('focusin', { target: externalMemo });
      assert.equal(mounted.render(), null, 'focusin on external memo closes popup');
    } finally {
      mounted.unmount();
    }
  });
});

test('R2-3: 제목·메모 여백 클릭은 빈 곳으로 판정되지 않고 편집으로 가며, 실제 빈 곳만 선택 창을 연다', () => {
  const { glyphBox } = req('./write-anywhere') as typeof import('./write-anywhere');
  withWriteAnywhereEnv(({ doc, rootEl, FakeElement, FakeTextArea, dispatchWin, dispatchRoot, mountWriteAnywhere }) => {
    const mounted = mountWriteAnywhere();
    try {
      const titleA = new FakeTextArea({ attrs: { 'data-tu-title': 'a' }, rect: { top: 100, bottom: 146 } });
      const titleB = new FakeTextArea({ attrs: { 'data-tu-title': 'b' }, rect: { top: 146, bottom: 192 } });
      const memoB = new FakeTextArea({ attrs: { 'aria-label': '메모' }, rect: { top: 192, bottom: 224 } });
      const lineA = new FakeElement({ attrs: { 'data-tu-line': 'a' }, rect: { top: 100, bottom: 146 }, children: [titleA] });
      const lineB = new FakeElement({ attrs: { 'data-tu-line': 'b' }, rect: { top: 146, bottom: 232 }, children: [titleB, memoB] });
      const placeEl = new FakeElement({ attrs: { 'data-tu-place': '', 'data-tu-folder-id': '', 'data-tu-parent-id': '' }, rect: { top: 100, bottom: 232 }, children: [lineA, lineB] });
      const h2 = new FakeElement({ tagName: 'H2', rect: { top: 40, bottom: 80 } });
      const dayEl = new FakeElement({ tagName: 'SECTION', attrs: { 'data-tu-day': '2026-11-27' }, rect: { top: 40, bottom: 320 }, children: [h2, placeEl] });
      (rootEl as unknown as { children: unknown[] }).children.push(dayEl);
      (dayEl as unknown as { parent: unknown }).parent = rootEl;

      // glyphBox covers the full 46px title textarea including top/bottom padding (not shrunken to text glyphs)
      assert.deepEqual(glyphBox(titleB), { top: 146, bottom: 192 });

      // While writing Task A, clicking Task B's title top padding (y=149, outside text glyphs):
      // pointerdown MUST NOT preventDefault (so focus moves to B) and click MUST NOT open popup
      doc.activeElement = titleA;
      const pd = dispatchWin('pointerdown', { target: titleB, clientY: 149, timeStamp: 100 });
      assert.equal(pd.prevented, false, 'pointerdown on title B padding does not block focus');
      const ck = dispatchRoot('click', { target: titleB, clientY: 149, timeStamp: 110 });
      assert.equal(ck.stopped, false, 'click on title B padding is not swallowed');
      assert.equal(mounted.render(), null, 'title B padding click does not open write-anywhere popup');

      // Clicking B's memo area does not open popup
      dispatchWin('pointerdown', { target: memoB, clientY: 196, timeStamp: 200 });
      dispatchRoot('click', { target: memoB, clientY: 196, timeStamp: 210 });
      assert.equal(mounted.render(), null, 'memo click does not open write-anywhere popup');

      // Even clicking on lineB container at y=149 (top padding of titleB) or y=224 (bottom edge of memoB) is not a gap
      dispatchWin('pointerdown', { target: lineB, clientY: 149, timeStamp: 300 });
      dispatchRoot('click', { target: lineB, clientY: 149, timeStamp: 310 });
      assert.equal(mounted.render(), null, 'y inside title B padding is not a gap');

      dispatchWin('pointerdown', { target: lineB, clientY: 224, timeStamp: 400 });
      dispatchRoot('click', { target: lineB, clientY: 224, timeStamp: 410 });
      assert.equal(mounted.render(), null, 'y at memo B bottom edge is not a gap');

      // Clicking a real gap below lineB (y=260) DOES open the popup
      doc.activeElement = doc.body;
      dispatchWin('pointerdown', { target: dayEl, clientY: 260, timeStamp: 500 });
      dispatchRoot('click', { target: dayEl, clientY: 260, timeStamp: 510 });
      assert.ok(mounted.render() !== null, 'real gap below tasks opens write-anywhere popup');
    } finally {
      mounted.unmount();
    }
  });
});

test('R2-4: .section의 display: flow-root는 오늘 탭([data-tu-scroll="days"])에만 적용된다', () => {
  const cssPath = path.resolve(__dirname, 'TuTodayV4.module.css');
  const css = readFileSync(cssPath, 'utf8');
  assert.match(css, /\.root\s+:global\(\[data-tu-scroll="days"\]\)\s+\.section\s*\{\s*display:\s*flow-root;\s*\}/);
  assert.doesNotMatch(css, /\.root\s+\.section\s*\{[^}]*display:\s*flow-root/);
});

test('오늘 폴더 경계에서 하위 줄 편집기가 등록돼 있어도 Enter는 폴더의 일반 줄을 연다', () => {
  const { addBelowTarget } = req('../line/TuLineList') as typeof import('../line/TuLineList');
  withWriteAnywhereEnv(({ doc, FakeElement: E, FakeTextArea: T, dispatchWin, dispatchRoot, mountWriteAnywhere }) => {
    const calls: string[] = [];
    const mounted = mountWriteAnywhere({ onInFolder: () => calls.push('folder') });
    // The parent is away. Only the child's title and its folder's placement are visible here.
    const title = new T({ attrs: { 'data-tu-title': 'own' }, rect: { top: 120, bottom: 166 } });
    const line = new E({ attrs: { 'data-tu-line': 'own' }, rect: { top: 120, bottom: 166 }, children: [title] });
    const place = new E({ attrs: { 'data-tu-place': '', 'data-tu-folder-id': 'hub', 'data-tu-parent-id': '' }, children: [line] });
    const day = new E({ tagName: 'SECTION', attrs: { 'data-tu-day': '2026-12-08' }, rect: { top: 100, bottom: 230 }, children: [place] });
    const remove = addBelowTarget({ el: () => line, insert: id => { calls.push(id); return true; } });
    try {
      dispatchWin('pointerdown', { target: day, clientY: 180, timeStamp: 100 });
      dispatchRoot('click', { target: day, clientY: 180, timeStamp: 110 });
      assert.ok(mounted.render());
      const box = new E({ attrs: { 'data-wa-pop': '' } });
      mounted.setPopBox(box);
      doc.activeElement = box;
      dispatchWin('keydown', { key: 'Enter', keyCode: 13, target: box });
      assert.deepEqual(calls, ['folder']);
    } finally { remove(); mounted.unmount(); }
  });
});

test('새 줄 자리 (12/8): 빈 곳의 쓰기 줄은 만들 할 일의 동그라미 열(점선 원)·제목 열에서 시작하고, 조합 중 키는 가로채지 않는다', () => {
  withWriteAnywhereEnv(({ doc, rootEl, FakeElement: E, FakeTextArea: T, dispatchWin, dispatchRoot, mountWriteAnywhere }) => {
    let inFolder = 0;
    const mounted = mountWriteAnywhere({ onInFolder: () => { inFolder++; } });
    try {
      // A task row as TuLine draws it: [circle cell `left`..+44 | title column from +44 > title], then its memo.
      const row = (id: string, left: number, top: number, memo = 0) => {
        const title = new T({ attrs: { 'data-tu-title': id }, rect: { top, bottom: top + 46, left: left + 44, right: 344 } });
        const col = new E({ attrs: { 'data-v4-title-col': '' }, rect: { top, bottom: top + 46, left: left + 44, right: 344 }, children: [title] });
        const mark = new E({ tagName: 'BUTTON', attrs: { 'aria-label': '끝냄' }, rect: { top, bottom: top + 46, left, right: left + 44 } });
        const kids: unknown[] = [new E({ rect: { top, bottom: top + 46, left, right: 388 }, children: [mark, col] })];
        if (memo) kids.push(new T({ attrs: { 'aria-label': '메모' }, rect: { top: top + 46, bottom: top + 46 + memo, left: left + 44, right: 378 } }));
        return new E({ attrs: { 'data-tu-line': id }, rect: { top, bottom: top + 46 + memo + (memo ? 8 : 0), left, right: 388 }, children: kids });
      };
      const place = (folder: string, parent: string, top: number, bottom: number, children: unknown[]) =>
        new E({ attrs: { 'data-tu-place': '', 'data-tu-folder-id': folder, 'data-tu-parent-id': parent }, rect: { top, bottom }, children });
      // 지식인 모임: '지수님 미팅' with its memo open (the 12/8 capture), then no-folder '발표 자료' with two sub-tasks.
      const hub = new E({ tagName: 'SECTION', attrs: { 'data-tu-folder': 'hub' }, rect: { top: 90, bottom: 236 }, children: [
        new E({ attrs: { 'data-tu-folder-target': '' }, rect: { top: 90, bottom: 122 } }), place('hub', '', 122, 220, [row('a', 0, 122, 44)])] });
      const subs = place('', 'p', 306, 438, [row('s1', 34, 306, 24), row('s2', 34, 392)]);
      const dayEl = new E({ tagName: 'SECTION', attrs: { 'data-tu-day': '2026-12-08' }, rect: { top: 40, bottom: 600 }, children: [
        new E({ tagName: 'H2', rect: { top: 40, bottom: 80 } }), hub, place('', '', 260, 438, [row('p', 4, 260), subs])] });
      (rootEl as unknown as { children: unknown[] }).children.push(dayEl);
      (dayEl as unknown as { parent: unknown }).parent = rootEl;
      const tap = (y: number, at: number) => {
        dispatchWin('pointerdown', { target: dayEl, clientY: y, timeStamp: at });
        dispatchRoot('click', { target: dayEl, clientY: y, timeStamp: at + 10 });
        return mounted.render();
      };
      const propsOf = (tree: React.ReactNode, attr: string) => {
        const out: Record<string, unknown>[] = [];
        const walk = (node: unknown) => {
          if (!node || typeof node !== 'object') return;
          if (Array.isArray(node)) { node.forEach(walk); return; }
          const props = (node as { props?: Record<string, unknown> }).props;
          // The popup is a portal: its tree hangs on `children`, not `props`.
          if (!props) { walk((node as { children?: unknown }).children); return; }
          if (props[attr] !== undefined) out.push(props);
          walk(props.children);
        };
        walk(tree);
        return out[0];
      };
      const styleOf = (tree: React.ReactNode, attr: string) => propsOf(tree, attr)?.style as Record<string, unknown> | undefined;

      // Below the memo of a folder's last task: a top-level line — the dashed circle in that task's circle column
      // (centre 22), the line from its title column (44), not from the memo's indent alone.
      const folderEnd = tap(228, 100);
      const line = styleOf(folderEnd, 'data-wa-line'), ring = styleOf(folderEnd, 'data-wa-ring'), pop = styleOf(folderEnd, 'data-wa-side');
      assert.ok(line && ring && pop, 'the write line shows with its circle and the folder chips');
      assert.equal(line.left, 44, 'the line starts at the title column of the task it makes');
      assert.equal((ring.left as number) + 11, 22, 'the circle sits in the circle column of the task above');
      assert.equal((ring.top as number) + 11, (line.top as number) + 1, 'circle and line share one row');
      assert.equal(pop.left, 44, 'the folder chips follow the line');

      // 조합 중 (Korean IME): the popup takes no composing key — no choice runs, nothing closes, the focus stays put.
      const popBox = new E({ tagName: 'DIV', attrs: { 'data-wa-pop': '' } });
      mounted.setPopBox(popBox);
      doc.activeElement = popBox;
      for (const ev of [{ key: 'Process', keyCode: 229, isComposing: true }, { key: 'Enter', keyCode: 229, isComposing: true }, { key: 'Enter', keyCode: 13, isComposing: true }]) {
        const res = dispatchWin('keydown', { ...ev, target: popBox });
        assert.equal(res.prevented, false, ev.key + ' while composing is not taken');
      }
      assert.equal(inFolder, 0, 'no line is opened while composing');
      assert.ok(mounted.render() !== null, 'the write line stays while composing');
      assert.equal(doc.activeElement, popBox, 'the focus does not jump while composing');
      // The composition over, Enter writes in the folder (its own line: no list registered in this harness) once.
      assert.equal(dispatchWin('keydown', { key: 'Enter', keyCode: 13, isComposing: false, target: popBox }).prevented, true);
      assert.equal(inFolder, 1);
      assert.equal(mounted.render(), null);

      // Between two sub-tasks: a sub-task line — circle and line at the sub-task's indent (circle centre 56, title 78).
      doc.activeElement = doc.body;
      const sub = tap(384, 300);
      const subLine = styleOf(sub, 'data-wa-line'), subRing = styleOf(sub, 'data-wa-ring');
      assert.ok(subLine && subRing);
      assert.match(JSON.stringify(propsOf(sub, 'data-wa-plus')?.children), /하위 할 일/);
      assert.equal(subLine.left, 78);
      assert.equal((subRing.left as number) + 11, 56);
      assert.equal(styleOf(sub, 'data-wa-side')?.left, 78);
    } finally {
      mounted.unmount();
    }
  });
});

test('새 줄 자리 (12/8): 쓰는 줄은 동그라미 열에 빈 점선 원을 두고(＋ 없음), 사이 줄의 원도 점선이다', () => {
  const v4 = readFileSync(path.resolve(__dirname, 'TuTodayV4.module.css'), 'utf8');
  assert.match(v4, /\[data-tu-line\]:has\(textarea\[data-tu-blank="true"\]\) button\[data-tu-check\] span\) \{ border-style: dashed; \}/);
  assert.doesNotMatch(v4, /textarea\[data-tu-blank="true"\]\) button\[data-tu-check\] span::after\) \{ content: "\+"; \}/);
  const wa = readFileSync(path.resolve(__dirname, 'write-anywhere.module.css'), 'utf8');
  assert.match(wa, /\.ring \{[^}]*width: 22px; height: 22px; border: 2px dashed/);
  const folderPage = readFileSync(path.resolve(__dirname, '../folders/FolderWrite.module.css'), 'utf8');
  assert.match(folderPage, /\.write :global\(\[data-tu-line\]:has\(textarea\[data-tu-blank="true"\]\) button\[data-tu-check\] span\) \{ border-style: dashed; \}/);
});

test('12/9 P0-1: 건너뛴 반복 회차의 \'… · 이번은 안 함\' 줄을 눌러도 \'+ 새 할 일\'이 뜨지 않고, 그 아래 빈 곳은 그대로 연다', () => {
  withWriteAnywhereEnv(({ rootEl, FakeElement: E, FakeTextArea: T, dispatchWin, dispatchRoot, mountWriteAnywhere }) => {
    const mounted = mountWriteAnywhere();
    try {
      // A skipped repeat row as RepeatRowV4 draws it: [mark | title col > title], then the '매일 · 이번은 안 함' line under it.
      const title = new T({ attrs: { 'data-v4-repeat-title': '' }, rect: { top: 100, bottom: 130, left: 44, right: 344 } });
      const col = new E({ attrs: { 'data-v4-title-col': '' }, rect: { top: 100, bottom: 130, left: 44, right: 344 }, children: [title] });
      const mark = new E({ tagName: 'BUTTON', rect: { top: 100, bottom: 130, left: 0, right: 44 } });
      const skipMeta = new E({ tagName: 'P', attrs: { 'data-v4-repeat-skip-meta': '' }, rect: { top: 132, bottom: 150, left: 44, right: 300 } });
      const rep = new E({ attrs: { 'data-v4-repeat-row': '', 'data-tu-repeat': 'r1', 'data-tu-occ-day': '2026-12-09' }, rect: { top: 100, bottom: 156 },
        children: [new E({ rect: { top: 100, bottom: 130 }, children: [mark, col] }), skipMeta] });
      const place = new E({ attrs: { 'data-tu-place': '', 'data-tu-folder-id': '' }, rect: { top: 100, bottom: 156 }, children: [rep] });
      const dayEl = new E({ tagName: 'SECTION', attrs: { 'data-tu-day': '2026-12-09' }, rect: { top: 40, bottom: 400 },
        children: [new E({ tagName: 'H2', rect: { top: 40, bottom: 80 } }), place] });
      (rootEl as unknown as { children: unknown[] }).children.push(dayEl);
      (dayEl as unknown as { parent: unknown }).parent = rootEl;
      const tap = (target: unknown, y: number, at: number) => {
        dispatchWin('pointerdown', { target, clientY: y, timeStamp: at });
        dispatchRoot('click', { target, clientY: y, timeStamp: at + 10 });
        return mounted.render();
      };
      assert.equal(tap(skipMeta, 141, 100), null, "the centre of '이번은 안 함' opens no write line");
      assert.equal(tap(rep, 141, 200), null, 'the row beside that line is not a gap either');
      assert.ok(tap(dayEl, 200, 300) !== null, 'a real gap under the row still opens the write line');
    } finally {
      mounted.unmount();
    }
  });
});