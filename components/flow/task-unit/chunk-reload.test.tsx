// Chunk reload (12/10, Codex repro yearcross d2907129): a ChunkLoadError drew Next's bare "Application error". The inline
// script (lib/flow/integrated-poc/chunk-reload, run here as the browser runs it) reloads by itself once per tab, then shows
// "새 버전을 불러오지 못했어요. [다시 열기]"; other errors are left alone. app/alpha/error.tsx asks it too.
// Codex a6efbd3e FIX 2: with a 60 s window, webpack's 120 s chunk timeout let a chunk that kept failing reload every 2 min.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CHUNK_RELOAD_KEY, CHUNK_RELOAD_SCRIPT, type ChunkFailed } from '../../../lib/flow/integrated-poc/chunk-reload';
import AlphaError from '../../../app/alpha/error';

(globalThis as { React?: typeof React }).React = React;

type El = { id: string; tagName: string; textContent: string; type?: string; style: { cssText: string }; children: El[]; attrs: Record<string, string>;
  onclick?: () => void; setAttribute(k: string, v: string): void; appendChild(c: El): void };
const el = (tagName: string): El => ({ id: '', tagName, textContent: '', style: { cssText: '' }, children: [], attrs: {},
  setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); } });
/** One page load in a tab: its own window and document, the tab's sessionStorage, a clock. */
function page(session: Map<string, string>, now: number, storageBroken = false) {
  const listeners: Record<string, ((ev: unknown) => void)[]> = {};
  const body = el('body');
  const find = (n: El, id: string): El | null => n.id === id ? n : n.children.map(c => find(c, id)).find(Boolean) ?? null;
  const reloads: number[] = [];
  const w = {
    sessionStorage: { getItem: (k: string) => { if (storageBroken) throw Error('blocked'); return session.get(k) ?? null; },
      setItem: (k: string, v: string) => { if (storageBroken) throw Error('blocked'); session.set(k, v); } },
    location: { reload: () => { reloads.push(now); } },
    document: { body, createElement: el, getElementById: (id: string) => find(body, id) },
    addEventListener: (type: string, f: (ev: unknown) => void) => { (listeners[type] ??= []).push(f); },
    __flowmeChunkFailed: undefined as ChunkFailed | undefined,
  };
  const DateAt = class extends Date { static now() { return now; } };
  vm.runInNewContext(CHUNK_RELOAD_SCRIPT, { window: w, Date: DateAt, Number, String });
  const fire = (type: string, ev: unknown) => { for (const f of listeners[type] ?? []) f(ev); };
  const notice = () => find(body, 'flowme-chunk-notice');
  return { w, fire, reloads, notice };
}
const chunkError = () => Object.assign(new Error('Loading chunk 5448 failed.\n(error: http://localhost:3000/_next/static/chunks/5448-8cafde3ae1600108.js)'), { name: 'ChunkLoadError' });
const T0 = Date.UTC(2026, 11, 10, 3);

test('청크 로드 실패: 탭당 한 번만 저절로 다시 불러오고, 그다음 실패는 시간이 지나도 늘 한 줄 안내 ([다시 열기]는 세지 않음)', () => {
  const session = new Map<string, string>();
  const first = page(session, T0);
  first.fire('error', { error: chunkError(), message: 'Uncaught ChunkLoadError: Loading chunk 5448 failed.' });
  assert.deepEqual(first.reloads, [T0], 'reloads once');
  assert.equal(session.get(CHUNK_RELOAD_KEY), String(T0));
  // The same page reports it again (the boundary, a second listener): nothing more.
  first.fire('unhandledrejection', { reason: chunkError() });
  assert.equal(first.w.__flowmeChunkFailed!(chunkError(), true), 'reload');
  assert.equal(first.reloads.length, 1, 'never twice from one page');
  assert.equal(first.notice(), null);

  const second = page(session, T0 + 20_000);
  second.fire('unhandledrejection', { reason: chunkError() });
  assert.deepEqual(second.reloads, [], 'no second reload by itself');
  const box = second.notice();
  assert.ok(box, 'one line instead of the bare error screen');
  assert.equal(box!.attrs.role, 'alert');
  assert.equal(box!.children[0].textContent, '새 버전을 불러오지 못했어요.');
  assert.equal(box!.children[1].textContent, '다시 열기');
  box!.children[1].onclick!();
  assert.deepEqual(second.reloads, [T0 + 20_000], '[다시 열기] reloads');
  second.fire('error', { error: chunkError() });
  assert.equal(second.w.document.body.children.length, 1, 'one notice');

  // The repro: webpack gives up on a chunk after 120 s, so failures come 2 minutes apart; still no reload by itself, and
  // the [다시 열기] pressed above changed nothing.
  for (const at of [T0 + 140_000, T0 + 260_000, T0 + 3_600_000]) {
    const later = page(session, at);
    later.fire('error', { message: 'Loading CSS chunk 812 failed.' });
    assert.deepEqual(later.reloads, [], 'no reload by itself at +' + (at - T0) / 1000 + ' s');
    assert.ok(later.notice(), 'the one line instead');
  }
  assert.equal(session.get(CHUNK_RELOAD_KEY), String(T0), 'the tab keeps its one reload');
  // A new tab (its own sessionStorage) gets its one reload, a CSS chunk too.
  const other = page(new Map(), T0 + 3_600_000);
  other.fire('error', { message: 'Loading CSS chunk 812 failed.' });
  assert.deepEqual(other.reloads, [T0 + 3_600_000]);
});

test('청크가 아닌 오류는 그대로 둔다; sessionStorage를 못 쓰면 되풀이 대신 안내', () => {
  const session = new Map<string, string>();
  const p = page(session, T0);
  p.fire('error', { error: new TypeError("Cannot read properties of undefined (reading 'x')") });
  p.fire('unhandledrejection', { reason: new Error('network') });
  p.fire('error', { message: 'Script error.' });
  assert.equal(p.w.__flowmeChunkFailed!(new RangeError('date'), true), null);
  assert.deepEqual(p.reloads, []);
  assert.equal(session.size, 0);
  // Private mode or blocked storage: no guard against a loop, so it never reloads by itself.
  const blocked = page(new Map(), T0, true);
  blocked.fire('error', { error: chunkError() });
  assert.deepEqual(blocked.reloads, []);
  assert.ok(blocked.notice());
});

test('/alpha 오류 경계: 청크 실패면 다시 불러오는 동안 빈 화면, 두 번째면 한 줄 안내, 다른 오류는 그대로 위로', () => {
  const g = globalThis as { window?: unknown };
  const was = g.window;
  const render = (decision: 'reload' | 'notice' | null) => {
    g.window = { __flowmeChunkFailed: () => decision };
    try { return renderToStaticMarkup(React.createElement(AlphaError, { error: chunkError() })); } finally { g.window = was; }
  };
  try {
    assert.equal(render('reload'), '');
    const html = render('notice');
    assert.match(html, /role="alert"/);
    assert.ok(html.includes('새 버전을 불러오지 못했어요.') && html.includes('>다시 열기</button>'), html);
    assert.throws(() => render(null), /Loading chunk 5448 failed/, 'not a chunk failure: rethrown to Next as before');
  } finally { g.window = was; }
});
