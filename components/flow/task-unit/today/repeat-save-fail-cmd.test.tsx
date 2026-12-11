// next22 FIX 1c (Codex QA 2nd, 12/11): the synthetic 400 the QA uses answers each command 'rejected' (HTTP 200), not the whole
// batch — so the commands are held one by one and sending does not stop. 띠 → 제목·메모 더 고침 → 닫기 / 새로고침 → 다시 열기
// → the app's own 다시 보내기 → the server holds the last title and memo; '저장됨' shows only after the server took it.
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

const OWNER = 'repeat-save-fail-cmd-20261211-synthetic';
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

for (const leave of ['close', 'reload', 'reload-slow'] as const) {
  test(`반복 자세히 (400, each command rejected): 띠 → 제목·메모 더 고침 → ${leave} → 다시 열기 → 앱의 다시 보내기 → 서버에 마지막 값`, async () => {
    const backend = new TuMemoryBackend([OWNER], () => CLOCK);
    let reject = false;
    // reload-slow: every answer comes late (a phone at CPU 4x); hold: the answer waits until the test lets it go.
    const slow = leave === 'reload-slow';
    let hold: Promise<void> | null = null;
    const sent: string[] = [];
    const db = memoryDatabase({ durable: true });
    const storage = new Map<string, string>();
    const open = (database = db, log = true) => createTuStore({
      owner: OWNER, database, autoSync: false, tabs: {}, now: () => CLOCK,
      open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
      storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
      transport: async (r: TuRequest) => {
        if (r.kind === 'apply' && log) for (const c of r.batch.commands) for (const o of c.ops) if (o.kind === 'repeat.split') sent.push(o.row.title);
        if (slow) await tick(30);
        if (log && hold) await hold;
        // The QA's switch: a batch holding a repeat.split is answered with each of its ops made invalid (result 'rejected').
        if (reject && r.kind === 'apply' && r.batch.commands.some(c => c.ops.some(o => o.kind === 'repeat.split'))) {
          return backend.handle(OWNER, { ...r, batch: { ...r.batch, commands: r.batch.commands.map(c => ({ ...c, ops: c.ops.map(o => ({ ...o, kind: 'invalid' })) })) } } as never);
        }
        return backend.handle(OWNER, r);
      },
      wait: async () => {},
    });
    let store: TuActiveStore = await open();
    const g = globalThis as { window?: unknown; document?: unknown; CustomEvent?: unknown; localStorage?: unknown };
    const saved = { window: g.window, document: g.document, CustomEvent: g.CustomEvent, localStorage: g.localStorage };
    // The page's localStorage outlives the page (자세히 stages a change there before its local commit ends).
    const page = new Map<string, string>();
    g.localStorage = { getItem: (k: string) => page.get(k) ?? null, setItem: (k: string, v: string) => { page.set(k, v); }, removeItem: (k: string) => { page.delete(k); } };
    g.CustomEvent = class { constructor(public type: string, public init?: { detail?: unknown }) {} get detail() { return this.init?.detail; } };
    g.window = { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
    g.document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null };
    const server = async () => {
      const other = await open(memoryDatabase({ durable: true }), false);
      try {
        await other.flush();
        const live = other.getRepeats().filter(r => !r.deleted_at);
        const newest = live.filter(r => !live.some(x => x.prev_repeat_id === r.id));
        return newest.map(r => r.title + ' | ' + (r.memo ?? ''));
      } finally { other.close(); }
    };
    try {
      const tid = newTaskId();
      const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '07:00', sort_key: 'J', folder_id: null, parent_id: null };
      await createFromLine(store, tid, { ...draftFromLine(store, tid, '물 마시기', place, TODAY), memo: '기존 메모' });
      await store.flush();
      const repeat = store.getRepeats()[0];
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

      // 2. Title and memo changed again, then the screen goes away at once.
      (input(tree, '제목').props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '물 세 잔 마시기' } });
      tree = screen(TaskDetail, propsOf(store));
      (input(tree, '메모').props.onChange as (e: unknown) => void)({ target: { value: '바뀐 메모' }, nativeEvent: {} });
      screen(TaskDetail, propsOf(store));
      screen.close();
      if (leave !== 'close') {
        // The page goes (a slow phone): nothing more of this page runs; the next page opens the same database.
        store.close();
        await tick(50);
        store = await open();
        // The next page: the repeat 자세히 host replays what the last page staged (RepeatDetailHost).
        await drainStagedDetailOps(store);
        await store.flush();
        await tick();
      } else {
        await tick();
        await store.flush();
        await tick();
      }
      assert.deepEqual(await server(), ['물 마시기 | 기존 메모'], 'nothing reached the server yet');

      // 3. Open again: the last title and memo, with the band.
      const again = harness();
      again(TaskDetail, propsOf(store));
      tree = again(TaskDetail, propsOf(store));
      // The older refused change goes once the screen has the newer one (it carries the whole screen).
      await tick();
      again(TaskDetail, propsOf(store));
      tree = again(TaskDetail, propsOf(store));
      assert.equal(store.getHeld().length, 1, 'one refused change left: the last one');
      assert.equal(input(tree, '제목').props.value, '물 세 잔 마시기');
      assert.equal(input(tree, '메모').props.value, '바뀐 메모');
      assert.equal(word(tree), '저장 못 함');

      // 4. The switch goes off; the app's own 다시 보내기 (the save-status sheet's button).
      // While the server has not answered, the head is not 저장됨.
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
      again.close();
    } finally {
      store.close();
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete (g as Record<string, unknown>)[k]; else (g as Record<string, unknown>)[k] = v;
      }
    }
  });
}
