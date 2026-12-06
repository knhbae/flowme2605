// 반복 기록 보기 (12/5) on screen: 설정 | 기록 tabs, a past day fixed from the 기록 tab (numbers move at once, 되돌리기 puts
// them back), and 놓친 반복 시트's [했음 3회] · [넘김] · 기록에서 보기 ›. The components are called with a small hook stand-in
// and the returned tree walked (pc-time-panel.test.ts' way); the store is the real one over the memory backend.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newOpId, newRepeatId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { RepeatDetail } = req('./RepeatDetail') as typeof import('./RepeatDetail');
const { RepeatHistory } = req('./RepeatHistory') as typeof import('./RepeatHistory');
const { TaskDetail } = req('../today/TaskDetail') as typeof import('../today/TaskDetail');
const { MissedRepeatsBanner } = req('../today/TodayV14Parts') as typeof import('../today/TodayV14Parts');
const { OPEN_REPEAT_DETAIL_EVENT } = req('../today/preview-context') as typeof import('../today/preview-context');

const TODAY = '2026-12-05';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'repeat-history-ui-20261205-synthetic';
const GOAL = { target: 3, unit: '회' };

type El = React.ReactElement<Record<string, unknown>>;

/** Calls a component with a hook stand-in that keeps state between calls; effects do not run. */
function stateful<P>(Component: (p: P) => React.ReactNode, props: () => P) {
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  return () => {
    let si = 0, ri = 0;
    const prev = internals?.H;
    if (internals) {
      internals.H = {
        useState: (init: unknown) => {
          const i = si++;
          if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
          return [states[i], (v: unknown) => { states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[i]) : v; }];
        },
        useMemo: (fn: () => unknown) => fn(),
        useCallback: (fn: unknown) => fn,
        useRef: (init: unknown) => {
          const i = ri++;
          if (!(i in refs)) refs[i] = { current: init };
          return refs[i];
        },
        useEffect: () => {},
        useLayoutEffect: () => {},
        useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
        useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
      };
    }
    try {
      return Component(props());
    } finally {
      if (internals) internals.H = prev;
    }
  };
}

/** Every element under node, through children and element-valued props (topSlot, tabs). */
function walk(node: unknown, pred: (el: El) => boolean, out: El[] = []): El[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const c of node) walk(c, pred, out);
    return out;
  }
  if (!('$$typeof' in node)) return out;
  const el = node as unknown as El;
  if (pred(el)) out.push(el);
  for (const v of Object.values(el.props ?? {})) {
    if (v && typeof v === 'object' && (Array.isArray(v) || '$$typeof' in v)) walk(v, pred, out);
  }
  return out;
}
const byAttr = (tree: unknown, attr: string, value?: string) => walk(tree, el => el.props?.[attr] !== undefined && (value === undefined || el.props[attr] === value));
function text(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  const el = node as El;
  return el.props ? text(el.props.children) : '';
}
const click = (el: El | undefined) => {
  assert.ok(el, 'the control is drawn');
  (el.props.onClick as () => void)();
};
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise(r => setTimeout(r, 5));
  }
  assert.fail('timed out waiting for ' + what);
}

/** 매달리기 + 풀업 (평일마다 · 목표 3회 from 11/2), the mockup's November and December 1–4, in a real store. */
async function pullupStore() {
  const server = new TuMemoryBackend([OWNER], () => CLOCK), storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async r => server.handle(OWNER, r), wait: async () => {},
  });
  const id = newRepeatId();
  const head = () => ({ id, at: CLOCK, opId: newOpId() });
  await store.commitOps([{ ...head(), kind: 'repeat.put', row: { title: '매달리기 + 풀업', folder_id: null, rule: { freq: 'weekdays' },
    ends: { kind: 'none' }, goal: GOAL, start_date: '2026-11-02' } } as TuOp]);
  const put = (day: string, value: Record<string, unknown>) => ({ ...head(), kind: 'occ.put', day, base: 0, value } as TuOp);
  const full = (day: string) => put(day, { status: 'done', percent: 100, done_on: day, amount: 3, done_kind: 'full' });
  const part = (day: string) => put(day, { status: 'done', percent: 66, done_on: day, amount: 2, done_kind: 'partial' });
  const skip = (day: string) => put(day, { status: 'skipped', percent: 0 });
  const nov = (d: number) => '2026-11-' + String(d).padStart(2, '0');
  await store.commitOps([
    ...[2, 3, 5, 6, 9, 11, 12, 13, 16, 17, 19, 20].map(d => full(nov(d))), part(nov(4)), part(nov(18)),
    ...[10, 24, 25, 26, 27, 30].map(d => skip(nov(d))),
    full('2026-12-01'), part('2026-12-02'), full('2026-12-03'), full('2026-12-04'),
  ]);
  return { store, id };
}

const cardsOf = (tree: unknown) => byAttr(tree, 'data-v4-history-card').map(el => (el.props.children as unknown[]).map(text));
const markOf = (tree: unknown, day: string) => byAttr(tree, 'data-v4-history-day', day)[0]?.props['data-v4-history-mark'];

test('설정 | 기록: opens on 설정 (the settings detail as before), 기록 swaps in RepeatHistory and keeps 설정 mounted', () => {
  // RepeatDetail loads 기록 lazily (first-load size): its element is the lazy wrapper, found by the props it passes.
  const isLazyHistory = (el: { type: unknown; props: Record<string, unknown> }) => el.type !== TaskDetail && el.props != null && 'pick' in el.props && 'tabs' in el.props && 'repeatId' in el.props;
  const store = {} as TuStore;
  const render = stateful(RepeatDetail, () => ({ store, repeatId: 'r1', day: TODAY, today: TODAY, close: () => {} }));
  let tree = render();
  const panel = () => byAttr(tree, 'data-v4-repeat-tabpanel', 'settings')[0];
  const tabs = () => byAttr(tree, 'data-v4-repeat-tab');
  assert.deepEqual(tabs().map(t => [t.props['data-v4-repeat-tab'], text(t), t.props['aria-selected']]), [['settings', '설정', true], ['history', '기록', false]]);
  assert.equal((panel().props.style as { display: string }).display, 'contents');
  const detail = walk(tree, el => el.type === TaskDetail)[0];
  assert.equal(detail?.props.kind, 'repeat', '설정 is the same unified TaskDetail');
  assert.equal(walk(tree, isLazyHistory).length, 0);

  click(tabs()[1]);
  tree = render();
  assert.equal((panel().props.style as { display: string }).display, 'none', '설정 stays mounted (hidden) so a draft is kept');
  assert.equal(walk(tree, el => el.type === TaskDetail).length, 1);
  const history = walk(tree, isLazyHistory)[0];
  assert.ok(history, '기록 shows RepeatHistory');
  assert.deepEqual([history.props.repeatId, history.props.today, history.props.pick], ['r1', TODAY, null]);
  assert.ok(history.props.tabs, 'the same tabs sit at the top of 기록');
  assert.deepEqual(tabs().map(t => t.props['aria-selected']), [false, true, false, true], 'both copies of the tabs show 기록 chosen');

  click(tabs()[0]);
  tree = render();
  assert.equal((panel().props.style as { display: string }).display, 'contents');
  assert.equal(walk(tree, isLazyHistory).length, 0);

  // 기록에서 보기 ›: opens on 기록 with that day picked.
  tree = stateful(RepeatDetail, () => ({ store, repeatId: 'r1', day: '2026-12-07', today: TODAY, close: () => {}, historyDay: '2026-11-23' }))();
  assert.equal((panel().props.style as { display: string }).display, 'none');
  assert.equal(walk(tree, isLazyHistory)[0]?.props.pick, '2026-11-23');
});

test('기록: a past 놓침 fixed to 했음 3회 moves 11월 14/15일 → 15/15일, 평균 2.7 → 2.9, 연속 4 → 19일; 되돌리기 puts it back', async () => {
  const { store, id } = await pullupStore();
  try {
    // A real render first (React's own hooks): the page draws with the day's fix line open.
    const html = renderToStaticMarkup(React.createElement(RepeatHistory, { store, repeatId: id, today: TODAY, close: () => {}, pick: '2026-11-23' }));
    assert.ok(html.includes('data-v4-repeat-history') && html.includes('14/15일') && html.includes('data-v4-history-fix="2026-11-23"'));

    const render = stateful(RepeatHistory, () => ({ store, repeatId: id, today: TODAY, close: () => {}, pick: '2026-11-23' }));
    let tree = render();
    assert.deepEqual(cardsOf(tree), [['11월', '14/15일'], ['평균', '2.7회 / 3회'], ['연속', '4일']]);
    assert.equal(text(byAttr(tree, 'data-v4-history-title')[0]), '2026년 11월');
    assert.equal(byAttr(tree, 'data-v4-history-grid')[0].props['data-v4-history-weeks'], 6);
    assert.equal(markOf(tree, '2026-11-23'), 'miss');
    assert.equal(byAttr(tree, 'data-v4-history-day', '2026-11-23')[0].props['aria-pressed'], true);
    assert.equal(byAttr(tree, 'data-v4-history-fix')[0].props['data-v4-history-fix'], '2026-11-23');
    assert.equal(text(byAttr(tree, 'data-v4-history-state')[0]), '놓침');
    const acts = () => byAttr(tree, 'data-v4-history-act');
    assert.deepEqual(acts().map(b => [b.props['data-v4-history-act'], text(b)]), [['done', '끝낸 일 3회'], ['amount', '양 고치기'], ['skip', '이번은 안 함']]);
    const before = store.getOccurrences().filter(o => !o.deleted_at).length;

    click(acts()[0]);
    await until(() => { tree = render(); return byAttr(tree, 'data-v4-history-notice').length > 0; }, 'the fix notice');
    assert.deepEqual(cardsOf(tree), [['11월', '15/15일'], ['평균', '2.9회 / 3회'], ['연속', '19일']], 'the numbers move at once');
    assert.equal(markOf(tree, '2026-11-23'), 'full');
    const notice = byAttr(tree, 'data-v4-history-notice')[0];
    assert.match(text(notice), /^11\/23을 끝낸 일로 바꿨어요되돌리기$/);
    assert.equal(text(byAttr(tree, 'data-v4-history-state')[0]), '끝낸 일 · 3회');
    const saved = store.getOccurrences().filter(o => !o.deleted_at && o.repeat_id === id && o.day === '2026-11-23');
    assert.deepEqual(saved.map(o => [o.status, o.done_on, o.amount, o.done_kind]), [['done', '2026-11-23', 3, 'full']], 'that day only, done on the day itself');
    assert.equal(store.getOccurrences().filter(o => !o.deleted_at).length, before + 1, 'no other day changed');

    click(byAttr(tree, 'data-v4-history-undo')[0]);
    await until(() => { tree = render(); return cardsOf(tree)[0]?.[1] === '14/15일'; }, 'the undo');
    assert.deepEqual(cardsOf(tree), [['11월', '14/15일'], ['평균', '2.7회 / 3회'], ['연속', '4일']]);
    assert.equal(markOf(tree, '2026-11-23'), 'miss');
    assert.equal(byAttr(tree, 'data-v4-history-notice').length, 0);

    // 양 고치기 on 11/18 (덜 함 2회 → 1회): stays 덜 함, the average drops to 2.6.
    click(byAttr(tree, 'data-v4-history-day', '2026-11-18')[0]);
    tree = render();
    assert.equal(text(byAttr(tree, 'data-v4-history-state')[0]), '덜 함 · 2/3회');
    click(byAttr(tree, 'data-v4-history-act', 'amount')[0]);
    tree = render();
    const input = byAttr(tree, 'data-v4-history-amount')[0];
    assert.equal(input.props.value, '2');
    (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '1' } });
    tree = render();
    click(byAttr(tree, 'data-v4-history-act', 'amount-save')[0]);
    await until(() => { tree = render(); return byAttr(tree, 'data-v4-history-notice').length > 0; }, 'the amount notice');
    assert.match(text(byAttr(tree, 'data-v4-history-notice')[0]), /^11\/18[을를] 1회로 바꿨어요/);
    assert.deepEqual(cardsOf(tree), [['11월', '14/15일'], ['평균', '2.6회 / 3회'], ['연속', '4일']]);
    assert.equal(markOf(tree, '2026-11-18'), 'half');

    // 다음 달 ›: December, nothing picked; today (12/5) is not a button, so it never opens a fix line.
    click(byAttr(tree, 'data-v4-history-month', 'next')[0]);
    tree = render();
    assert.equal(text(byAttr(tree, 'data-v4-history-title')[0]), '2026년 12월');
    assert.deepEqual(cardsOf(tree), [['이번 달', '4/4일'], ['평균', '2.8회 / 3회'], ['연속', '4일']]);
    assert.equal(byAttr(tree, 'data-v4-history-fix').length, 0);
    assert.equal(byAttr(tree, 'data-v4-history-day', TODAY)[0].type, 'span');
    assert.equal(byAttr(tree, 'data-v4-history-month', 'next')[0].props.disabled, true, 'no future month');
  } finally {
    store.close();
  }
});

test('놓친 반복 시트: [했음 3회] · [넘김] · 기록에서 보기 › opens that repeat\'s 기록 on the missed day', async () => {
  const { store, id } = await pullupStore();
  const g = globalThis as { window?: unknown };
  const hadWindow = 'window' in g, oldWindow = g.window;
  const target = new EventTarget();
  const opened: unknown[] = [];
  target.addEventListener(OPEN_REPEAT_DETAIL_EVENT, e => opened.push((e as CustomEvent).detail));
  try {
    const render = stateful(MissedRepeatsBanner, () => ({ store, repeats: store.getRepeats(), occurrences: store.getOccurrences(), today: TODAY }));
    let tree = render();
    click(byAttr(tree, 'data-v14-missed-open')[0]);
    tree = render();
    assert.ok(byAttr(tree, 'data-v14-missed-sheet').length, 'the sheet is open');
    assert.equal(text(byAttr(tree, 'data-v14-missed-once', id)[0]), '끝낸 일 3회');
    assert.equal(text(byAttr(tree, 'data-v14-missed-skip', id)[0]), '이번은 안 함');
    const link = byAttr(tree, 'data-v14-missed-history', id)[0];
    assert.equal(text(link), '기록에서 보기 ›');

    g.window = target;
    click(link);
    assert.deepEqual(opened, [{ repeatId: id, day: '2026-12-07', history: '2026-11-23' }], 'the next day for 설정, the missed day for 기록');
    tree = render();
    assert.equal(byAttr(tree, 'data-v14-missed-sheet').length, 0, 'the sheet closes');
  } finally {
    if (hadWindow) g.window = oldWindow; else delete g.window;
    store.close();
  }
  // Both 반복 자세히 places (phone page, wide pane) pass the day on.
  const src = fs.readFileSync(path.join(__dirname, '../today/TuToday.tsx'), 'utf8');
  assert.equal(src.split('historyDay={repeatDetail.history}').length - 1, 2);
});
