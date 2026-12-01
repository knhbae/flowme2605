// 묶음 5 2단계 (20261202100000, 앱 스위치 LINKS_WRITE · AFTER_WRITE · ITEM_MEMO_WRITE 켬): the detail screen wires
// - 링크 칸: a task's list (task.set 'extra'), a repeat's series list (saved 이번부터 with repeat.split) or this day's own
//   list (occ.put), the '+ 링크' chip opening the add form, and '링크 항목에 넣기' after pasting an address into the memo;
// - 하위 항목 메모: each repeat sub-task's '모든 회차' memo (repeat.split checklist[].memo) and '이번만' memo (occ.put
//   own_values.item_memos), with one '+ 메모' that asks once where its first save goes;
// - 이어진 일: the '+ 이어진 일' chip on an open top-level task, the section on a done one.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { TaskDetail } = req('./TaskDetail') as typeof import('./TaskDetail');
const { RepeatItemMemo } = req('./RepeatItemMemo') as typeof import('./RepeatItemMemo');
const { LinkSection } = req('./links/LinkSection') as typeof import('./links/LinkSection');
const { AfterSection } = req('./after/AfterSection') as typeof import('./after/AfterSection');
const { SNACK_EVENT } = req('./preview-context') as typeof import('./preview-context');

const TODAY = '2026-12-01';
const T = (n: number) => 'task-00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const ECLASS = { url: 'https://eclass.school.ac.kr/assign/2931', label: '기말 과제 제출' };
const DRIVE = { url: 'https://drive.google.com/x' };

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 3, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});
const mkRepeat = (over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: 'repeat-00000000-0000-4000-8000-000000000010', title: '주간 운동', memo: null,
  folder_id: null, time: null, checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01',
  ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null, goal: null,
  seq: 5, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  delete_batch: null, origin: null, ext: {}, groups: {}, ...over,
});
const mkOcc = (repeat: TuRepeat, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: repeat.id, day: TODAY, status: 'open', percent: 0, amount: null, time: repeat.time, done_on: null,
  title_snapshot: repeat.title, done_item_ids: [], detached_task_id: null, memo: null, ext: {}, at_ms: 1,
  device_id: 'device-1', seq: 7, created_at: TODAY + 'T09:00:00Z', updated_at: TODAY + 'T09:00:00Z', deleted_at: null,
  ...over,
});

function makeStore(params: { tasks?: TuTask[]; repeats?: TuRepeat[]; occurrences?: TuOccurrence[] }) {
  const committed: TuOp[] = [];
  const tasks = params.tasks ?? [], repeats = params.repeats ?? [], occurrences = params.occurrences ?? [];
  const store = {
    deviceId: 'device-1', readOnly: false,
    getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getRecordNotes: () => [], getDayRecords: () => [],
    getRepeats: () => repeats, getOccurrences: () => occurrences, getDayMemos: () => [], getConflicts: () => [], getHeld: () => [],
    subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {},
    commitOps: async (ops: readonly TuOp[]) => { committed.push(...ops); },
  } as unknown as TuStore;
  return { store, committed };
}

type El = React.ReactElement<Record<string, unknown>>;
function find(node: React.ReactNode, pred: (el: El) => boolean, out: El[] = []): El[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const c of node) find(c, pred, out); return out; }
  const el = node as El;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) find(el.props.children as React.ReactNode, pred, out);
  return out;
}
/** A tiny stateful renderer (state and refs kept between renders), as in detail-move-detail.test.ts. */
function stateful<P>(Comp: (props: P) => React.ReactNode, props: P) {
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [], refs: Array<{ current: unknown }> = [];
  return () => {
    let si = 0, ri = 0;
    const prev = internals?.H;
    if (internals) internals.H = {
      useState: (init: unknown) => {
        const i = si++;
        if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
        return [states[i], (v: unknown) => { states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[i]) : v; }];
      },
      useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn,
      useRef: (init: unknown) => { const i = ri++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useEffect: () => {}, useLayoutEffect: () => {},
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
    };
    try { return Comp(props); } finally { if (internals) internals.H = prev; }
  };
}
async function withSnacks(work: (snacks: { text: string }[]) => Promise<void> | void) {
  const g = globalThis as { window?: unknown; CustomEvent?: unknown };
  const prevWin = g.window, prevCE = g.CustomEvent;
  const snacks: { text: string }[] = [];
  g.CustomEvent = class { constructor(public type: string, public init?: { detail?: unknown }) {} };
  g.window = { dispatchEvent: (e: { type: string; init?: { detail?: { text: string } } }) => { if (e.type === SNACK_EVENT && e.init?.detail) snacks.push(e.init.detail); return true; },
    addEventListener: () => {}, removeEventListener: () => {}, setTimeout, clearTimeout };
  try { await work(snacks); } finally { g.window = prevWin; g.CustomEvent = prevCE; }
}
const tick = (ms = 10) => new Promise(r => setTimeout(r, ms));
const repeatProps = (store: TuStore, rep: TuRepeat) => ({ kind: 'repeat', store, repeatId: rep.id, day: TODAY, today: TODAY, close: () => {} }) as const;

test('링크 칸 · 할 일: the list shows as LinkSection; a change saves task.set extra with the whole list, texts kept', async () => {
  const task = mkTask(T(1), '과제 내기', { own_values: { place: '도서관', links: [ECLASS] } });
  const { store, committed } = makeStore({ tasks: [task] });
  await withSnacks(async snacks => {
    const render = stateful(TaskDetail, { store, id: task.id, today: TODAY, backLabel: '오늘' } as const);
    const tree = render();
    const section = find(tree, el => el.type === LinkSection)[0];
    assert.ok(section, 'the 링크 group shows');
    assert.deepEqual(section.props.links, [ECLASS]);
    assert.equal(section.props.readOnly, false);
    assert.equal(find(tree, el => el.props?.['data-v4-add'] === 'link').length, 0, 'a value leaves the chips');
    (section.props.onChange as (n: unknown) => void)([ECLASS, DRIVE]);
    await tick();
    const op = committed.at(-1)!;
    assert.equal(op.kind, 'task.set');
    assert.deepEqual(op.kind === 'task.set' && op.value, { own_values: { place: '도서관', links: [ECLASS, DRIVE] } });
    assert.equal(snacks.at(-1)?.text, '링크를 넣었어요');
  });
});

test('링크 칸 · + 링크 chip opens the add form; pasting an address into the memo offers 링크 항목에 넣기', async () => {
  const task = mkTask(T(2), '견적 받기');
  const { store, committed } = makeStore({ tasks: [task] });
  await withSnacks(async () => {
    const render = stateful(TaskDetail, { store, id: task.id, today: TODAY, backLabel: '오늘' } as const);
    let tree = render();
    assert.equal(find(tree, el => el.type === LinkSection).length, 0, 'no links: no group');
    (find(tree, el => el.props?.['data-v4-add'] === 'link')[0].props.onClick as () => void)();
    tree = render();
    const section = find(tree, el => el.type === LinkSection)[0];
    assert.ok(section && section.props.adding === true, 'the add form opens');

    const notes = find(tree, el => el.props?.['data-v4-dsec'] === 'notes')[0];
    (notes.props.onPasteCapture as (e: unknown) => void)({ target: { tagName: 'TEXTAREA' },
      clipboardData: { getData: () => '견적서 https://drive.google.com/x 보기' } });
    tree = render();
    const offer = find(tree, el => el.props?.['data-v4-link-from-memo'] === '')[0];
    assert.ok(offer, '링크 항목에 넣기 shows');
    assert.equal(offer.props.children, '링크 항목에 넣기');
    (offer.props.onClick as () => void)();
    await tick();
    const op = committed.at(-1)!;
    assert.deepEqual(op.kind === 'task.set' && op.value, { own_values: { links: [DRIVE] } });
  });
});

test('링크 칸 · 반복: the series list saves 이번부터 (repeat.split own_values.links); a day with its own list saves occ.put', async () => {
  const rep = mkRepeat({ own_values: { place: '체육관', links: [DRIVE] } });
  const a = makeStore({ repeats: [rep], occurrences: [] });
  await withSnacks(async () => {
    const render = stateful(TaskDetail, repeatProps(a.store, rep));
    const section = find(render(), el => el.type === LinkSection)[0];
    assert.deepEqual(section.props.links, [DRIVE]);
    assert.equal(section.props.note, '모든 회차');
    (section.props.onChange as (n: unknown) => void)([DRIVE, ECLASS]);
    await tick();
    const op = a.committed.at(-1)!;
    assert.equal(op.kind, 'repeat.split');
    assert.deepEqual(op.kind === 'repeat.split' && op.row.own_values, { place: '체육관', links: [DRIVE, ECLASS] });
  });

  const occ = mkOcc(rep, { ext: { own_values: { links: [] } } });
  const b = makeStore({ repeats: [rep], occurrences: [occ] });
  await withSnacks(async () => {
    const render = stateful(TaskDetail, repeatProps(b.store, rep));
    const section = find(render(), el => el.type === LinkSection).at(0);
    assert.equal(section, undefined, '이번만 none: no group');
  });
  const occ2 = mkOcc(rep, { ext: { own_values: { links: [ECLASS] } } });
  const c = makeStore({ repeats: [rep], occurrences: [occ2] });
  await withSnacks(async () => {
    const render = stateful(TaskDetail, repeatProps(c.store, rep));
    const section = find(render(), el => el.type === LinkSection)[0];
    assert.deepEqual(section.props.links, [ECLASS]);
    assert.equal(section.props.note, '이번만 · 12/1');
    (section.props.onChange as (n: unknown) => void)([]);
    await tick();
    const op = c.committed.at(-1)!;
    assert.equal(op.kind, 'occ.put');
    assert.deepEqual(op.kind === 'occ.put' && op.value, { own_values: { links: [] } });
  });
});

test('하위 항목 메모 · 반복 자세히: each sub-task gets its memos; 모든 회차 saves repeat.split checklist[].memo, 이번만 saves occ.put', async () => {
  const rep = mkRepeat({ checklist: [{ id: 'i1', title: '스쿼트', memo: '무릎 조심' }, { id: 'i2', title: '런지' }] });
  const occ = mkOcc(rep, { ext: { own_values: { item_memos: { i2: '오늘은 쉬기' } } } });
  const { store, committed } = makeStore({ repeats: [rep], occurrences: [occ] });
  await withSnacks(async () => {
    const render = stateful(TaskDetail, repeatProps(store, rep));
    let rows = find(render(), el => el.type === RepeatItemMemo);
    assert.deepEqual(rows.map(r => [r.props.itemId, r.props.all, r.props.once]), [['i1', '무릎 조심', undefined], ['i2', undefined, '오늘은 쉬기']]);
    assert.equal(rows[0].props.occDay, '12/1');
    // 모든 회차 (the first memo's answer, or typing in its box) goes with the series, 이번부터.
    (rows[1].props.commitAll as (t: string, f: boolean) => void)('  천천히  ', false);
    await tick();
    const split = committed.at(-1)!;
    assert.equal(split.kind, 'repeat.split');
    assert.deepEqual(split.kind === 'repeat.split' && split.row.checklist,
      [{ id: 'i1', title: '스쿼트', memo: '무릎 조심' }, { id: 'i2', title: '런지', memo: '천천히' }]);
    rows = find(render(), el => el.type === RepeatItemMemo);
    // 이번만 for one day.
    (rows[0].props.saveOnce as (t: string, f: boolean) => void)('3세트만', false);
    await tick();
    const put = committed.at(-1)!;
    assert.equal(put.kind, 'occ.put');
    assert.deepEqual(put.kind === 'occ.put' && put.value, { own_values: { item_memos: { i2: '오늘은 쉬기', i1: '3세트만' } } });
    // A sub-task added in this detail is not on the day's series yet: no 이번만.
    assert.equal(rows[0].props.onceDisabled, false);
  });
});

test('하위 항목 메모 · + 메모 asks once (모든 회차에 / 이번만(12/1)); nothing is asked while the IME composes', async () => {
  for (const to of ['all', 'once'] as const) {
    const calls: [string, string][] = [];
    const render = stateful(RepeatItemMemo, {
      itemId: 'i1', itemTitle: '스쿼트', all: undefined, once: undefined, occDay: '12/1', allDisabled: false, onceDisabled: false,
      allInput: () => {}, allCompositionStart: () => {}, allCompositionEnd: () => {},
      commitAll: (t: string) => { calls.push(['all', t]); }, saveOnce: (t: string) => { calls.push(['once', t]); },
    });
    let tree = render();
    const add = find(tree, el => el.props?.['data-v4-item-memo-add'] === '')[0];
    assert.equal(add.props.children, '+ 메모');
    (add.props.onClick as () => void)();
    tree = render();
    const box = find(tree, el => el.type === 'textarea' && 'data-v4-item-memo-first' in el.props)[0];
    assert.ok(box);
    (box.props.onCompositionStart as () => void)();
    (box.props.onChange as (e: unknown) => void)({ target: { value: '무릎' }, nativeEvent: { isComposing: true } });
    await tick(0);
    tree = render();
    assert.equal(find(tree, el => el.props?.['data-v4-item-memo-ask'] === '').length, 0, 'no question mid-composition');
    (box.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '무릎 조심' } });
    await tick(0);
    tree = render();
    const ask = find(tree, el => el.props?.['data-v4-item-memo-ask'] === '')[0];
    assert.ok(ask, 'the first save asks once');
    assert.deepEqual(find(ask, el => el.type === 'button').map(b => b.props.children), ['모든 회차에', ['이번만(', '12/1', ')']]);
    assert.equal(calls.length, 0, 'nothing saved before the answer');
    (find(ask, el => el.props?.['data-v4-item-memo-to'] === to)[0].props.onClick as () => void)();
    assert.deepEqual(calls, [[to, '무릎 조심']]);
    tree = render();
    assert.equal(find(tree, el => el.props?.['data-v4-item-memo-ask'] === '').length, 0, 'asked once');
    assert.equal(find(tree, el => el.type === 'textarea' && (to === 'all' ? 'data-v4-item-memo-all' : 'data-v4-item-memo-once') in el.props).length, 1);
  }
});

test('이어진 일: an open top-level task has the + 이어진 일 chip; a done one shows the section; a subtask and a repeat have neither', () => {
  const open = mkTask(T(5), '업체 견적 받기');
  const done = mkTask(T(6), '업체 고르기', { status: 'done', percent: 100, done_on: TODAY });
  const kid = mkTask(T(7), '세 곳 적기', { parent_id: T(5), do_unit: 'none', do_date: null });
  const rep = mkRepeat();
  const { store } = makeStore({ tasks: [open, done, kid], repeats: [rep] });
  const r1 = stateful(TaskDetail, { store, id: open.id, today: TODAY, backLabel: '오늘' } as const);
  let tree = r1();
  const chip = find(tree, el => el.props?.['data-v4-add'] === 'after')[0];
  assert.ok(chip, '+ 이어진 일');
  assert.equal(find(tree, el => el.type === AfterSection).length, 0);
  (chip.props.onClick as () => void)();
  tree = r1();
  const section = find(tree, el => el.type === AfterSection)[0];
  assert.ok(section && section.props.open === true, 'the chip opens the section');

  const r2 = stateful(TaskDetail, { store, id: done.id, today: TODAY, backLabel: '오늘' } as const);
  assert.equal(find(r2(), el => el.type === AfterSection).length, 1, 'a done task shows 다음 할 일 쓰기');
  const r3 = stateful(TaskDetail, { store, id: kid.id, today: TODAY, backLabel: '오늘' } as const);
  assert.equal(find(r3(), el => el.props?.['data-v4-add'] === 'after' || el.type === AfterSection).length, 0, 'a subtask');
  const r4 = stateful(TaskDetail, repeatProps(store, rep));
  assert.equal(find(r4(), el => el.props?.['data-v4-add'] === 'after' || el.type === AfterSection).length, 0, 'a repeat');
});

/** The stateful renderer, keeping effects so a test can leave the screen (run every effect, then every cleanup). */
function statefulWithLeave<P>(Comp: (props: P) => React.ReactNode, props: P) {
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [], refs: Array<{ current: unknown }> = [];
  let effects: Array<() => void | (() => void)> = [];
  const render = () => {
    let si = 0, ri = 0;
    effects = [];
    const prev = internals?.H;
    if (internals) internals.H = {
      useState: (init: unknown) => {
        const i = si++;
        if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
        return [states[i], (v: unknown) => { states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[i]) : v; }];
      },
      useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn,
      useRef: (init: unknown) => { const i = ri++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useEffect: (fn: () => void | (() => void)) => { effects.push(fn); }, useLayoutEffect: () => {},
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
    };
    try { return Comp(props); } finally { if (internals) internals.H = prev; }
  };
  const leave = () => { for (const c of effects.map(fn => { try { return fn(); } catch { return undefined; } })) if (typeof c === 'function') c(); };
  return { render, leave };
}

test('Codex P1 5: leaving while 어디에 둘까요? waits saves the first memo to 모든 회차 (repeat memo and sub-task memo)', async () => {
  const rep = mkRepeat();
  const { store, committed } = makeStore({ repeats: [rep], occurrences: [] });
  await withSnacks(async () => {
    const g = globalThis as { document?: unknown };
    const prevDoc = g.document;
    g.document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null };
    try {
      const v = statefulWithLeave(TaskDetail, repeatProps(store, rep));
      let tree = v.render();
      const first = find(tree, el => el.type === 'textarea' && 'data-v4-memo-first' in el.props)[0];
      (first.props.onChange as (e: unknown) => void)({ target: { value: '쿠폰 챙기기' }, nativeEvent: { isComposing: false } });
      await tick(700);
      tree = v.render();
      assert.equal(find(tree, el => el.props?.['data-v4-memo-ask'] === '').length, 1, 'the question shows');
      assert.equal(committed.length, 0);
      v.leave();
      await tick();
      const op = committed.at(-1);
      assert.ok(op && op.kind === 'repeat.split' && op.row.memo === '쿠폰 챙기기', '모든 회차 on leaving');
    } finally { g.document = prevDoc; }
  });

  const calls: [string, string][] = [];
  await withSnacks(async () => {
    const v = statefulWithLeave(RepeatItemMemo, {
      itemId: 'i1', itemTitle: '스쿼트', all: undefined, once: undefined, occDay: '12/1', allDisabled: false, onceDisabled: false,
      allInput: () => {}, allCompositionStart: () => {}, allCompositionEnd: () => {},
      commitAll: (t: string) => { calls.push(['all', t]); }, saveOnce: (t: string) => { calls.push(['once', t]); },
    });
    let tree = v.render();
    (find(tree, el => el.props?.['data-v4-item-memo-add'] === '')[0].props.onClick as () => void)();
    tree = v.render();
    const box = find(tree, el => el.type === 'textarea' && 'data-v4-item-memo-first' in el.props)[0];
    (box.props.onChange as (e: unknown) => void)({ target: { value: '무릎 조심' }, nativeEvent: { isComposing: false } });
    await tick(700);
    tree = v.render();
    assert.equal(find(tree, el => el.props?.['data-v4-item-memo-ask'] === '').length, 1);
    v.leave();
    assert.deepEqual(calls.filter(c => c[0] === 'all'), [['all', '무릎 조심']]);
  });
});
