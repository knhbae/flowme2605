// next14d 1 (Codex 재현 12/6 22:08), rendered: after split → undo → split again and a fresh open, the 12/1 repeat line is
// drawn for B (data-tu-repeat), and its 진행률 sheet's 40% and 저장 (the real handlers) send occ.put for B's 12/1, base 0.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuOccurrence } from '../../../../lib/flow/task-unit/model/stage3';
import { newOpId, newRepeatId } from '../../../../lib/flow/task-unit/model/ids';
import { buildOccurrenceEditOp, buildPromoteSplitOp } from '../../../../lib/flow/task-unit/repeat/edit-model';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { RepeatRowV4 } = req('./RepeatRowV4') as typeof import('./RepeatRowV4');

const PREV = '2026-11-30', DAY = '2026-12-01';
const owner = 'next14d-split-day-row-synthetic';
const now = () => Date.parse(DAY + 'T10:00:00+09:00');

const hooks = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
/** The row as a mounted component: its state and refs persist between renders, so a press then 저장 run its own handlers. */
function mounted<P extends object>(Comp: (p: P) => React.ReactNode) {
  const states: unknown[] = [], refs: { current: unknown }[] = [];
  return (props: P) => {
    let s = 0, r = 0;
    const prev = hooks.H;
    hooks.H = {
      useState: (init: unknown) => { const i = s++; if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
        return [states[i], (next: unknown) => { states[i] = typeof next === 'function' ? (next as (c: unknown) => unknown)(states[i]) : next; }]; },
      useReducer: (red: (a: unknown, b: unknown) => unknown, init: unknown) => { const i = s++; if (!(i in states)) states[i] = init;
        return [states[i], (a: unknown) => { states[i] = red(states[i], a); }]; },
      useRef: (init: unknown) => { const i = r++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useEffect: () => {}, useLayoutEffect: () => {}, useInsertionEffect: () => {},
      useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn,
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
      useId: () => ':r0:',
    };
    try { return Comp(props); } finally { hooks.H = prev; }
  };
}
type El = React.ReactElement<Record<string, unknown>>;
function all(node: React.ReactNode, pred: (el: El) => boolean, out: El[] = []): El[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const n of node) all(n, pred, out); return out; }
  const el = node as El;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) all(el.props.children as React.ReactNode, pred, out);
  return out;
}
const text = (el: El): string => { const c = el.props.children; return Array.isArray(c) ? c.join('') : String(c ?? ''); };

test('rendered: the reopened 12/1 line is B, and its 진행률 40% · 저장 write B 12/1', async () => {
  const server = new TuMemoryBackend([owner], now);
  const stores: { close(): void }[] = [];
  async function open() {
    const entries = new Map<string, string>();
    const store = await createTuStore({
      owner, database: memoryDatabase({ durable: true }), now, autoSync: false, tabs: {}, online: () => true,
      storage: { getItem: k => entries.get(k) ?? null, setItem: (k, v) => { entries.set(k, v); }, removeItem: k => { entries.delete(k); } },
      open: (server.handle(owner, { kind: 'open' }) as unknown as { value: never }).value,
      transport: async request => structuredClone(server.handle(owner, structuredClone(request))),
    });
    stores.push(store);
    await store.flush();
    return store;
  }
  try {
    let store = await open();
    const write = async (op: Parameters<typeof store.commitOps>[0][number]) => { await store.commitOps([op]); await store.flush(); };
    const row = (date: string) => projectRepeats(store.getRepeats(), store.getOccurrences(), date, date, DAY)[0];
    const record = (date: string, value: Parameters<typeof buildOccurrenceEditOp>[2]) => write(buildOccurrenceEditOp(row(date).repeat, date, value, row(date).occurrence));
    const old = newRepeatId();
    await write({ kind: 'repeat.put', id: old, opId: newOpId(), at: now(), row: { title: '우편함 살피기', rule: { freq: 'daily' }, start_date: PREV, ends: { kind: 'none' } } } as never);
    await record(PREV, { percent: 100, status: 'done', done_on: PREV });
    await record(DAY, { title_snapshot: '저녁 우편함 살피기' });
    await record(DAY, { time: '17:00' });
    const first = buildPromoteSplitOp(row(DAY).repeat, DAY, row(DAY).occurrence!, {})!;
    await write(first);
    await store.undo({ firstOpId: first.opId });
    await store.flush();
    const second = buildPromoteSplitOp(row(DAY).repeat, DAY, row(DAY).occurrence!, {})!;
    await write(second);
    store.close();
    store = await open();

    const line = row(DAY);
    const html = renderToStaticMarkup(React.createElement(RepeatRowV4, { store, repeat: line.repeat, day: DAY, today: DAY, projected: line }));
    assert.ok(html.includes('data-tu-repeat="' + second.newId + '"'), 'the line is B');
    assert.ok(!html.includes('data-tu-repeat="' + old + '"'), 'not the old repeat');
    assert.ok(html.includes('저녁 우편함 살피기'));
    // Even a caller still holding A draws B for 12/1 (the shared selector).
    const fromOld = renderToStaticMarkup(React.createElement(RepeatRowV4, { store, repeat: store.getRepeats().find(r => r.id === old)!, day: DAY, today: DAY }));
    assert.ok(fromOld.includes('data-tu-repeat="' + second.newId + '"'));

    const sent: unknown[] = [];
    const spy = Object.assign(Object.create(store), { commitOps: (ops: readonly unknown[]) => { sent.push(...ops); return store.commitOps(ops as never); } });
    const render = mounted(RepeatRowV4 as (p: object) => React.ReactNode);
    const props = { store: spy, repeat: line.repeat, day: DAY, today: DAY, projected: line, initialModal: 'progress' };
    const forty = all(render(props), el => el.type === 'button' && text(el) === '40%')[0];
    assert.ok(forty, 'the 40% button');
    (forty.props.onClick as () => void)();
    const save = all(render(props), el => el.type === 'button' && text(el).trim() === '저장')[0];
    assert.ok(save, 'the 저장 button');
    (save.props.onClick as () => void)();
    for (let i = 0; i < 5 && !sent.length; i++) await new Promise(r => setTimeout(r, 0));
    await store.flush();
    assert.equal(sent.length, 1);
    const op = sent[0] as { kind: string; id: string; day: string; base: number; value: { percent: number } };
    assert.deepEqual([op.kind, op.id, op.day, op.base, op.value.percent], ['occ.put', second.newId, DAY, 0, 40]);
    const occs = server.inspectBackup(owner).rows.occurrences as TuOccurrence[];
    const at = (id: string, date: string) => occs.find(r => r.repeat_id === id && r.day === date && !r.deleted_at)?.percent;
    assert.deepEqual([at(old, PREV), at(old, DAY), at(second.newId, DAY)], [100, 0, 40]);
  } finally {
    for (const s of stores) s.close();
  }
});
