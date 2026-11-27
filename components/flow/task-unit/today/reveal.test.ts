import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
