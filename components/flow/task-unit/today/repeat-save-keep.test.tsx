// next22 FIX 1d (Codex QA 3rd, 12/11), in the browser's own terms: the QA's 400 refuses the whole batch (sending stops), the
// repeat was made on another device (this one cannot work out its seq by itself), and the page may go at any moment —
// closed, reloaded, or gone before its save ran (a slow phone). The last title and memo stay on this device, reopen with
// 저장 못 함 and go with the app's own 다시 보내기; 저장됨 only once the server took them.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuRequest } from '../../../../lib/flow/task-unit/model/wire';
import { createFromLine, draftFromLine } from '../../../../lib/flow/task-unit/repeat/commands';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore, type TuActiveStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { TaskDetail } = req('./TaskDetail') as typeof import('./TaskDetail');
const { drainStagedDetailOps } = req('./detail-autosave') as typeof import('./detail-autosave');
const { retryWaiting } = req('./SaveSheet') as typeof import('./SaveSheet');

const OWNER = 'repeat-save-keep-20261211-synthetic';
const TODAY = '2026-11-26';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
type El = React.ReactElement<Record<string, unknown>>;

function find(node: React.ReactNode, pred: (el: El) => boolean, out: El[] = []): El[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const c of node) find(c, pred, out); return out; }
  const el = node as El;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) find(el.props.children as React.ReactNode, pred, out);
  return out;
}
function harness() {
  const slots: unknown[] = [], refs: { current: unknown }[] = [], cleanups: (() => void)[] = [];
  const render = function render<P>(Comp: (p: P) => React.ReactNode, props: P): React.ReactNode {
    let si = 0, ri = 0;
    const pending: (() => unknown)[] = [];
    const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H?: unknown } })
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prev = internals.H;
    internals.H = {
      useState: (init: unknown) => {
        const i = si++;
        if (!(i in slots)) slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
        return [slots[i], (v: unknown) => { slots[i] = typeof v === 'function' ? (v as (x: unknown) => unknown)(slots[i]) : v; }];
      },
      useMemo: (fn: () => unknown) => fn(),
      useCallback: (fn: unknown) => fn,
      useRef: (init: unknown) => { const i = ri++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useEffect: (fn: () => unknown) => { pending.push(fn); },
      useLayoutEffect: () => {},
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
      useId: () => 'id',
    };
    try {
      const out = Comp(props);
      internals.H = prev;
      for (const fn of pending) { const c = fn(); if (typeof c === 'function') cleanups.push(c as () => void); }
      return out;
    } finally { internals.H = prev; }
  };
  return Object.assign(render, { close: () => { for (const c of cleanups.splice(0)) c(); } });
}
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));

const { DETAIL_AUTOSAVE_MS } = req('./detail-autosave') as typeof import('./detail-autosave');

// close: the screen closes (its pagehide flush runs). reload: the page goes after the screen's flush. gone-before-save: the
// page goes before any save of the last typing ran (a slow phone) — only what the screen kept on this device is left.
for (const leave of ['close', 'reload', 'gone-before-save'] as const) {
  test(`반복 자세히 (400 refuses the batch, made on another device): 띠 → 제목·메모 더 고침 → ${leave} → 다시 열기 → 앱의 다시 보내기 → 서버에 마지막 값`, async () => {
    const backend = new TuMemoryBackend([OWNER], () => CLOCK);
    let reject = false;
    let hold: Promise<void> | null = null;
    const db = memoryDatabase({ durable: true });
    const storage = new Map<string, string>();
    const open = (database = db, log = true, kv = storage) => createTuStore({
      owner: OWNER, database, autoSync: false, tabs: {}, now: () => CLOCK,
      open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
      storage: { getItem: k => kv.get(k) ?? null, setItem: (k, v) => { kv.set(k, v); }, removeItem: k => { kv.delete(k); } },
      transport: async (r: TuRequest) => {
        if (log && hold) await hold;
        // The QA's switch: a batch holding a repeat.split is answered HTTP 400 {ok:false, reason:'invalid'} (sending stops).
        if (reject && r.kind === 'apply' && r.batch.commands.some(c => c.ops.some(o => o.kind === 'repeat.split'))) return { ok: false, reason: 'invalid' };
        return backend.handle(OWNER, r);
      },
      wait: async () => {},
    });
    let store: TuActiveStore = await open();
    const g = globalThis as { window?: unknown; document?: unknown; CustomEvent?: unknown; localStorage?: unknown };
    const saved = { window: g.window, document: g.document, CustomEvent: g.CustomEvent, localStorage: g.localStorage };
    const page = new Map<string, string>();
    g.localStorage = { getItem: (k: string) => page.get(k) ?? null, setItem: (k: string, v: string) => { page.set(k, v); }, removeItem: (k: string) => { page.delete(k); } };
    g.CustomEvent = class { constructor(public type: string, public init?: { detail?: unknown }) {} get detail() { return this.init?.detail; } };
    g.window = { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
    g.document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null };
    const server = async () => {
      const other = await open(memoryDatabase({ durable: true }), false, new Map());
      try {
        await other.flush();
        const live = other.getRepeats().filter(r => !r.deleted_at);
        const newest = live.filter(r => !live.some(x => x.prev_repeat_id === r.id));
        return newest.map(r => r.title + ' | ' + (r.memo ?? ''));
      } finally { other.close(); }
    };
    try {
      // Made on another device: this one only reads it (it cannot work out the series' seq from its own writes).
      const tid = newTaskId();
      const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '07:00', sort_key: 'J', folder_id: null, parent_id: null };
      const maker = await open(memoryDatabase({ durable: true }), false, new Map());
      await createFromLine(maker, tid, { ...draftFromLine(maker, tid, '물 마시기', place, TODAY), memo: '기존 메모' });
      await maker.flush();
      maker.close();
      await store.flush();
      const repeat = store.getRepeats()[0];
      assert.ok(repeat && repeat.groups.change?.d !== store.deviceId);
      const propsOf = (s: TuActiveStore) => ({ kind: 'repeat' as const, store: s, repeatId: repeat.id, day: TODAY, today: TODAY, backLabel: '오늘', close: () => {} });
      const word = (tree: React.ReactNode) => find(tree, el => 'data-v4-repeat-save-state' in el.props)[0]?.props.children;
      const input = (tree: React.ReactNode, label: string) => find(tree, el => (el.type === 'input' || el.type === 'textarea') && el.props['aria-label'] === label)[0];

      // 1. The first change is refused: the band.
      const screen = harness();
      let tree = screen(TaskDetail, propsOf(store));
      reject = true;
      (input(tree, '제목').props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '물 두 잔 마시기' } });
      await tick();
      await store.flush();
      screen(TaskDetail, propsOf(store));
      tree = screen(TaskDetail, propsOf(store));
      assert.equal(word(tree), '저장 못 함');

      // 2. Title and memo changed again (plain typing: the save waits), then the page goes.
      (input(tree, '제목').props.onChange as (e: unknown) => void)({ target: { value: '물 세 잔 마시기' }, nativeEvent: {} });
      tree = screen(TaskDetail, propsOf(store));
      (input(tree, '메모').props.onChange as (e: unknown) => void)({ target: { value: '바뀐 메모' }, nativeEvent: {} });
      tree = screen(TaskDetail, propsOf(store));
      assert.notEqual(word(tree), '저장됨', 'a change still on the screen is not 저장됨');
      if (leave === 'gone-before-save') {
        // Nothing of this page runs any more: no flush, no timer — what the screen kept on this device is all that is left.
        store.close();
      } else {
        screen.close();
        await tick();
        if (leave === 'reload') store.close();
      }
      if (leave !== 'close') {
        await tick(DETAIL_AUTOSAVE_MS + 50);
        store = await open();
        await drainStagedDetailOps(store);
        await tick();
      } else {
        await store.flush();
        await tick();
      }
      assert.deepEqual(await server(), ['물 마시기 | 기존 메모'], 'nothing reached the server yet');

      // 3. Open again: the last title and memo, with 저장 못 함.
      const again = harness();
      again(TaskDetail, propsOf(store));
      tree = again(TaskDetail, propsOf(store));
      await tick(DETAIL_AUTOSAVE_MS + 100);
      await store.flush();
      again(TaskDetail, propsOf(store));
      tree = again(TaskDetail, propsOf(store));
      assert.equal(input(tree, '제목').props.value, '물 세 잔 마시기');
      assert.equal(input(tree, '메모').props.value, '바뀐 메모');
      assert.equal(word(tree), '저장 못 함');
      assert.deepEqual(store.getHeld().flatMap(h => h.ops).flatMap(o => (o.kind === 'repeat.split' ? [o.row.title] : [])).filter(t => t === '물 두 잔 마시기'), [],
        'the refused first change gave its place to the last one');

      // 4. The switch goes off; the app's own 다시 보내기. Not 저장됨 before the server answers.
      reject = false;
      let release = () => {};
      hold = new Promise<void>(r => { release = r; });
      const retrying = retryWaiting(store);
      await tick();
      again(TaskDetail, propsOf(store));
      tree = again(TaskDetail, propsOf(store));
      assert.notEqual(word(tree), '저장됨', 'not 저장됨 before the server took it');
      release();
      hold = null;
      await retrying;
      await store.flush();
      await tick();
      again(TaskDetail, propsOf(store));
      tree = again(TaskDetail, propsOf(store));
      assert.deepEqual(await server(), ['물 세 잔 마시기 | 바뀐 메모']);
      assert.equal(word(tree), '저장됨');
      assert.equal(store.getHeld().length, 0, 'nothing left in the save-status list');
      assert.ok(![...page.keys()].some(k => k.startsWith('flowme-tu-repeat-keep:') && page.get(k) !== '[]'), 'the kept values were let go');
      again.close();
    } finally {
      store.close();
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete (g as Record<string, unknown>)[k]; else (g as Record<string, unknown>)[k] = v;
      }
    }
  });
}
