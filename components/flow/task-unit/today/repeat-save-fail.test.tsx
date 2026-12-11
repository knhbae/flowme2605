// next22 FIX 1 (Codex QA 12/11): 반복 자세히 read '저장됨' while the server turned the change down (400) or could not be
// reached (503): a split goes under the series it cuts, and the head only read the new series. Now the head and the band
// follow what became of the commands this screen sent; the typed value stays; 다시 보내기 sends it once the server answers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuRequest } from '../../../../lib/flow/task-unit/model/wire';
import { createFromLine, draftFromLine } from '../../../../lib/flow/task-unit/repeat/commands';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { TaskDetail } = req('./TaskDetail') as typeof import('./TaskDetail');
const { REPEAT_SAVE_FAILED, REPEAT_SAVE_WAITING } = req('../../../../lib/flow/task-unit/repeat/edit-model') as typeof import('../../../../lib/flow/task-unit/repeat/edit-model');

const OWNER = 'repeat-save-fail-20261211-synthetic';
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
  const slots: unknown[] = [], refs: { current: unknown }[] = [];
  return function render<P>(Comp: (p: P) => React.ReactNode, props: P): React.ReactNode {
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
      for (const fn of pending) fn();
      return out;
    } finally { internals.H = prev; }
  };
}
const tick = () => new Promise(r => setTimeout(r, 20));

for (const fault of ['400', '503'] as const) {
  test(`반복 자세히 (${fault}): a change the server does not take reads 저장 못 함 with the band, keeps the typed title, and 다시 보내기 saves it`, async () => {
    const backend = new TuMemoryBackend([OWNER], () => CLOCK);
    let down = false;
    const open = (log?: TuRequest[]) => {
      const storage = new Map<string, string>();
      return createTuStore({
        owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
        open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
        storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
        transport: async r => {
          log?.push(r);
          if (down && r.kind === 'apply') {
            // The synthetic backend's switches: a refusal (400) holds the command; an unreachable server (503) keeps it queued.
            if (fault === '400') return { ok: false, reason: 'invalid' };
            throw new Error('503 Service Unavailable');
          }
          return backend.handle(OWNER, r);
        },
        wait: async () => {},
      });
    };
    const store = await open();
    const g = globalThis as { window?: unknown; document?: unknown; CustomEvent?: unknown };
    const saved = { window: g.window, document: g.document, CustomEvent: g.CustomEvent };
    g.CustomEvent = class { constructor(public type: string, public init?: { detail?: unknown }) {} get detail() { return this.init?.detail; } };
    g.window = { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
    g.document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null };
    try {
      const tid = newTaskId();
      const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '07:00', sort_key: 'J', folder_id: null, parent_id: null };
      await createFromLine(store, tid, draftFromLine(store, tid, '물 마시기', place, TODAY));
      await store.flush();
      const repeat = store.getRepeats()[0];
      assert.ok(repeat.seq > 0);
      const render = harness();
      const props = { kind: 'repeat' as const, store, repeatId: repeat.id, day: TODAY, today: TODAY, backLabel: '오늘', close: () => {} };
      const word = (tree: React.ReactNode) => find(tree, el => 'data-v4-repeat-save-state' in el.props)[0]?.props.children;
      const titleOf = (tree: React.ReactNode) => find(tree, el => el.type === 'input' && el.props['aria-label'] === '제목')[0].props.value;
      let tree = render(TaskDetail, props);
      assert.equal(word(tree), '저장됨');

      down = true;
      (find(tree, el => el.type === 'input' && el.props['aria-label'] === '제목')[0].props.onCompositionEnd as (e: unknown) => void)(
        { currentTarget: { value: '물 두 잔 마시기' } });
      await tick();
      await store.flush();
      render(TaskDetail, props);
      tree = render(TaskDetail, props);
      assert.equal(word(tree), '저장 못 함', 'never 저장됨 while the server does not have it');
      const band = find(tree, el => 'data-v4-repeat-save-fail' in el.props)[0];
      assert.ok(band && band.props.role === 'alert');
      assert.equal(find(band, el => el.type === 'span')[0].props.children, fault === '400' ? REPEAT_SAVE_FAILED : REPEAT_SAVE_WAITING);
      assert.equal(titleOf(tree), '물 두 잔 마시기', 'the typed title stays on the screen');
      const other = await open();
      try {
        await other.flush();
        assert.deepEqual(other.getRepeats().filter(r => !r.deleted_at).map(r => r.title), ['물 마시기'], 'the server still has the old title');
      } finally { other.close(); }

      // The switch goes off; 다시 보내기 sends it.
      down = false;
      (find(band, el => 'data-v4-repeat-save-retry' in el.props)[0].props.onClick as () => void)();
      await tick();
      await store.flush();
      await tick();
      render(TaskDetail, props);
      tree = render(TaskDetail, props);
      assert.equal(word(tree), '저장됨');
      assert.equal(find(tree, el => 'data-v4-repeat-save-fail' in el.props).length, 0);
      assert.equal(titleOf(tree), '물 두 잔 마시기');
      const after = await open();
      try {
        await after.flush();
        assert.deepEqual(after.getRepeats().filter(r => !r.deleted_at && r.prev_repeat_id).map(r => r.title), ['물 두 잔 마시기']);
      } finally { after.close(); }
    } finally {
      store.close();
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete (g as Record<string, unknown>)[k]; else (g as Record<string, unknown>)[k] = v;
      }
    }
  });
}
