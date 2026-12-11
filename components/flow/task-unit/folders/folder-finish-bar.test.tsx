// 고리 A 7번 (FABLE-REVIEW-LOOPA-20261211 4절): 폴더 화면(FolderV2Detail) 줄의 끝냄 원도 오늘 화면 줄(TuLine)처럼
// "“X”를 끝냈어요 · 되돌리기" 알림을 내고, 체크면 `finish`를 실어 D4Snackbar가 끝낼 때 바를 띄운다. 12/11 전에는 원이
// store.setDone만 불러 알림도 바도 없었다. 브라우저 DOM 도구가 없어, 훅을 흉내 내 컴포넌트를 불러 원의 onClick을 직접 누른다
// (today/pc-time-panel.test.ts statefulPanel과 같은 방법).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { freshFinishClock, type FinishStorage } from '../../../../lib/flow/task-unit/compute/finish-prompt';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { Snack } from '../today/preview-context';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, {
  get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key),
});
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });
const { FolderV2Detail } = req('./FolderV2Detail') as typeof import('./FolderV2Detail');
const { PreviewContext, SNACK_EVENT } = req('../today/preview-context') as typeof import('../today/preview-context');
const { planFinishBar } = req('../today/FinishBar') as typeof import('../today/FinishBar');

const TODAY = '2026-12-11';
const F = 'folder-00000000-0000-4000-8000-00000000f007';
const folder: TuFolder = {
  id: F, parent_id: null, title: '시험 준비', sort_key: 'J', color: null, icon: null, end_date: null, pinned: false, closed_on: null,
  source: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, delete_batch: null, ext: {}, groups: {},
};
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: F, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, ...over,
});

/** A store just big enough for the folder screen and the bar's rules; setDone changes the row and records the command. */
function storeOf(tasks: TuTask[]) {
  const calls: [string, boolean, string][] = [];
  let last: { ids: string[]; firstOpId: string } | null = null;
  const store = {
    owner: 'owner-1', deviceId: 'device-1', readOnly: false, durable: true,
    getFolders: () => [folder], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getRecordNotes: () => [], getDayRecords: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [],
    getConflicts: () => [], getHeld: () => [], getTimeBlocks: () => [], peekUndo: () => last,
    subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {}, commitOps: async () => {},
    setDone: async (id: string, done: boolean, day: string) => {
      calls.push([id, done, day]);
      const i = tasks.findIndex(t => t.id === id);
      tasks[i] = { ...tasks[i], status: done ? 'done' : 'open', done_on: done ? day : null, percent: done ? 100 : 0 };
      last = { ids: [id], firstOpId: 'op-' + id };
    },
  } as unknown as TuStore;
  return { store, calls };
}

/** Calls FolderV2Detail once with stand-in hooks (preview account; no TaskActions around, as a bare folder screen). */
function renderOnce(props: Parameters<typeof FolderV2Detail>[0], preview = true) {
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;
  const prev = internals.H;
  internals.H = {
    useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
    useReducer: (_r: unknown, init: unknown) => [init, () => {}],
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useRef: (init: unknown) => ({ current: init }),
    useEffect: () => {}, useLayoutEffect: () => {}, useInsertionEffect: () => {},
    useId: () => ':r0:', useDeferredValue: (v: unknown) => v, useTransition: () => [false, (fn: () => void) => fn()],
    useContext: (ctx: { _currentValue?: unknown }) => (ctx === (PreviewContext as unknown) ? preview : ctx._currentValue),
    useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
    useDebugValue: () => {},
  };
  try { return FolderV2Detail(props); } finally { internals.H = prev; }
}

type El = React.ReactElement<Record<string, unknown>>;
/** Every element under node, through children and any element-valued prop (rows may sit in a wrapper's props). */
function findEls(node: unknown, pred: (el: El) => boolean, out: El[] = [], seen = new Set<unknown>()): El[] {
  if (!node || typeof node !== 'object' || seen.has(node)) return out;
  seen.add(node);
  if (Array.isArray(node)) { for (const c of node) findEls(c, pred, out, seen); return out; }
  const el = node as El;
  if (!React.isValidElement(el)) return out;
  if (pred(el)) out.push(el);
  for (const v of Object.values(el.props ?? {})) findEls(v, pred, out, seen);
  return out;
}
const circleOf = (tree: unknown, id: string) => {
  const rows = findEls(tree, el => el.props['data-v14-task'] === id);
  assert.equal(rows.length, 1, `row ${id} is drawn once`);
  const [circle] = findEls(rows[0], el => el.type === 'button' && (el.props['aria-label'] === '끝냄' || el.props['aria-label'] === '끝냄 취소'));
  assert.ok(circle, `row ${id} has its 끝냄 circle`);
  return circle;
};

/** Presses the circle with a window stand-in that keeps what snack() sends. */
async function press(tree: unknown, id: string): Promise<Snack[]> {
  const sent: Snack[] = [];
  const g = globalThis as { window?: unknown };
  const had = 'window' in g, prev = g.window;
  g.window = { dispatchEvent: (e: CustomEvent<Snack>) => { if (e.type === SNACK_EVENT) sent.push(e.detail); return true; } };
  try {
    (circleOf(tree, id).props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 0));
  } finally {
    if (had) g.window = prev; else delete g.window;
  }
  return sent;
}
const memStorage = (): FinishStorage => { const m = new Map<string, string>(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; };
const props = (store: TuStore, tasks: TuTask[]) => ({ folder, store, tasks, today: TODAY, viewMode: 'date', onChangeViewMode: () => {} }) as unknown as Parameters<typeof FolderV2Detail>[0];

test('7번: a folder row check sends the today line\'s notice with `finish`, and the bar rules take it', async () => {
  const tasks = [task('t1', '기출 1회 풀기'), task('t2', '오답 정리')];
  const { store, calls } = storeOf(tasks);
  const sent = await press(renderOnce(props(store, tasks)), 't1');
  assert.deepEqual(calls, [['t1', true, TODAY]], 'the check itself is the same command as before');
  assert.equal(sent.length, 1, 'one notice');
  assert.deepEqual(sent[0].finish, { taskId: 't1', day: TODAY });
  assert.equal(sent[0].undo, 'last');
  assert.equal(sent[0].redoDone, 't1');
  assert.match(sent[0].text, /기출 1회 풀기/);
  // D4Snackbar's own rule (planFinishBar) turns it into the bar for this task, undone by this check's command.
  const plan = planFinishBar(store, sent[0], freshFinishClock(), { now: 10_000, storage: memStorage(), writeNotes: true });
  assert.deepEqual(plan.target, { taskId: 't1', day: TODAY, title: '기출 1회 풀기', undo: { firstOpId: 'op-t1' }, redoDone: 't1' });
});

test('7번: a 하위 할 일 row under an open task asks too, as a today line', async () => {
  const tasks = [task('p1', '기출 풀기'), task('s1', '1회', { parent_id: 'p1', sort_key: 'a' }), task('s2', '2회', { parent_id: 'p1', sort_key: 'b' })];
  const { store, calls } = storeOf(tasks);
  const sent = await press(renderOnce(props(store, tasks)), 's1');
  assert.deepEqual(calls, [['s1', true, TODAY]]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].finish, { taskId: 's1', day: TODAY });
  const plan = planFinishBar(store, sent[0], freshFinishClock(), { now: 10_000, storage: memStorage(), writeNotes: true });
  assert.equal(plan.target?.taskId, 's1');
  assert.equal(plan.target?.parent?.id, 'p1', 'the bar names the task above');
});

test('7번: 끝냄 취소 on a folder row sends the plain notice (no bar), as a today line', async () => {
  const tasks = [task('t1', '기출 1회 풀기', { status: 'done', done_on: TODAY, percent: 100 })];
  const { store, calls } = storeOf(tasks);
  const tree = renderOnce({ ...props(store, tasks), initialPastOpen: true } as Parameters<typeof FolderV2Detail>[0]);
  const sent = await press(tree, 't1');
  assert.deepEqual(calls, [['t1', false, TODAY]]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].finish, undefined, 'no bar when the check is taken back');
});

test('7번: not a preview account → the check stays silent, as a today line (no D4Snackbar there)', async () => {
  const tasks = [task('t1', '기출 1회 풀기')];
  const { store, calls } = storeOf(tasks);
  const sent = await press(renderOnce(props(store, tasks), false), 't1');
  assert.deepEqual(calls, [['t1', true, TODAY]]);
  assert.deepEqual(sent, []);
});

test('7번 wiring: the folder row\'s finish follows TuLine\'s rule (freed time keeps a top-level task quiet, a 하위 할 일 asks)', () => {
  const root = path.resolve(__dirname, '../../../..');
  const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  const folderSrc = src('components/flow/task-unit/folders/FolderV2Detail.tsx');
  assert.match(folderSrc, /const quiet = !!freed && !task\.parent_id;/);
  assert.match(folderSrc, /finish: quiet \? \{ quiet: true \} as const : \{ taskId: id, day: today \}/);
  assert.doesNotMatch(folderSrc, /void store\.setDone\(task\.id, !isDone, today\)/, 'the bare check without a notice is gone');
  // TuLine keeps the same rule it had (finish-bar-ui.test.ts).
  const line = src('components/flow/task-unit/line/TuLine.tsx');
  assert.match(line, /const quiet = !!freed && !props\.parent_id;/);
});
