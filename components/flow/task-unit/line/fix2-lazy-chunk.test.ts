// fix2 (12/8 Codex closure P1, reply66): offline, a first paste of 12 lines could not fetch the question's chunk (3586) and
// the whole writing screen became 'Application error'; nothing was made and it stayed so after reconnecting. Rule
// (chunk-part.tsx): a part loaded on first use never takes the screen down — it is asked for as the line opens, and when it
// still cannot come its place says '연결이 없어 지금은 열 수 없어요 · 다시' ([다시] asks again); the paste waits untouched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { chunk, ChunkPart, CHUNK_FAILED } = req('../chunk-part') as typeof import('../chunk-part');

const hooks = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
/** A mounted component: state persists between renders and effects run after each render when their deps change. */
function mounted<P extends object>(Comp: (p: P) => React.ReactNode, props: P) {
  const states: unknown[] = [], deps: (readonly unknown[] | undefined)[] = [], cleanups: (void | (() => void))[] = [];
  return () => {
    let s = 0, e = 0;
    const due: [number, () => void | (() => void)][] = [];
    const prev = hooks.H;
    hooks.H = {
      useState: (init: unknown) => { const i = s++; if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
        return [states[i], (next: unknown) => { states[i] = typeof next === 'function' ? (next as (c: unknown) => unknown)(states[i]) : next; }]; },
      useEffect: (fn: () => void | (() => void), d?: readonly unknown[]) => { const i = e++, old = deps[i];
        if (!old || !d || d.some((v, k) => !Object.is(v, old[k]))) { deps[i] = d; due.push([i, fn]); } },
    };
    let out: React.ReactNode;
    try { out = Comp(props); } finally { hooks.H = prev; }
    for (const [i, fn] of due) { cleanups[i]?.(); cleanups[i] = fn(); }
    return out;
  };
}
type El = React.ReactElement<Record<string, unknown>>;
const kids = (el: El): React.ReactNode[] => [el.props.children].flat() as React.ReactNode[];
const text = (node: React.ReactNode): string => node == null || typeof node === 'boolean' ? '' : typeof node === 'string' || typeof node === 'number'
  ? String(node) : Array.isArray(node) ? node.map(text).join('') : text((node as El).props.children as React.ReactNode);
const tick = () => new Promise(r => setTimeout(r, 0));

test('chunk: a failed load is asked again on the next call; preload is quiet', async () => {
  let calls = 0;
  const part = chunk(async () => { calls++; if (calls === 1) throw new Error('Loading chunk 3586 failed.'); return { Ask: 'ask' }; });
  part.preload();
  await tick();
  assert.equal(calls, 1);
  assert.equal(part.now(), null, 'nothing kept from the failure');
  assert.deepEqual(await part.get(), { Ask: 'ask' }, 'asked again, not the cached failure');
  assert.equal(calls, 2);
  assert.deepEqual(part.now(), { Ask: 'ask' });
  await part.get();
  assert.equal(calls, 2, 'once here, never asked again');
});

test('fix2 P1 (reply66): the part that cannot come says so in its place with [다시]; [다시] brings it, nothing throws', async () => {
  let calls = 0, online = false;
  const part = chunk(async () => { calls++; if (!online) throw new Error('Loading chunk 3586 failed.'); return { PasteAsk: '할 일 12개를 넣을까요?' }; });
  const render = mounted(ChunkPart<{ PasteAsk: string }>, { chunk: part, render: m => React.createElement('div', { role: 'dialog' }, m.PasteAsk),
    waiting: 'waiting' });
  assert.equal(render(), 'waiting');
  await tick();
  const failed = render() as El;
  assert.equal(failed.type, 'p');
  assert.equal(failed.props.role, 'alert');
  assert.equal(text(failed), CHUNK_FAILED + ' · 다시');
  assert.equal(CHUNK_FAILED, '연결이 없어 지금은 열 수 없어요');
  const again = kids(failed).find(k => (k as El)?.type === 'button') as El;
  assert.equal(calls, 1);
  online = true;
  (again.props.onClick as () => void)();
  assert.equal(render(), 'waiting', '[다시] asks again');
  await tick();
  const shown = render() as El;
  assert.equal(shown.props.role, 'dialog');
  assert.equal(text(shown), '할 일 12개를 넣을까요?');
  assert.equal(calls, 2);
});

test('fix2 wiring: the paste question and the Flow sheet load through chunk-part (no React.lazy left on them); the line asks ahead', () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const v21 = read('LineV21.tsx'), provider = read('../flows/FlowProvider.tsx');
  for (const src of [v21, provider]) {
    assert.doesNotMatch(src, /\blazy\(/);
    assert.match(src, /import \{ ?chunk, ?ChunkPart ?\} from '\.\.\/chunk-part';/);
  }
  assert.match(v21, /const pasteAsk = chunk\(\(\) => import\('\.\/PasteAsk'\)\);/);
  assert.match(v21, /useEffect\(\(\) => \{ if \(!store\.readOnly\) pasteAsk\.preload\(\); \}, \[store\]\);/);
  assert.match(v21, /<ChunkPart chunk=\{pasteAsk\} render=\{\(\{ PasteAsk \}\) => <PasteAsk list=\{ask\.list\}/);
  // The paste waits in `ask` (nothing put, the field as it was) until the question answers.
  assert.match(v21, /if \(pasteAsks\(list\)\) setAsk\(\{ list, put, done \}\);/);
  assert.match(provider, /const flowManager=chunk\(\(\)=>import\('\.\/FlowManager'\)\);/);
  assert.match(provider, /<ChunkPart chunk=\{flowManager\} waiting=\{<p role="status">Flow를 불러오고 있습니다\.<\/p>\} render=\{\(\{FlowManager\}\)=><FlowManager /);
  assert.match(provider, /setScreen\(next\);flowManager\.preload\(\);void load\(\);/);
  // Small and on its own: chunk-part imports nothing but react.
  const helper = read('../chunk-part.tsx');
  assert.deepEqual([...helper.matchAll(/^import .* from '([^']+)';$/gm)].map(m => m[1]), ['react']);
});
