// 메뉴 정리 2차 (MENU-PLAN-v2 7·36·53·89행, 12/11): 반복 자세히 has no '저장' — each change saves itself, 날짜·시간 · 반복 규칙 ·
// 폴더 say it with 5 seconds of 되돌리기, a refused save shows (band + '저장 못 함'), another device's change takes the screen,
// and a 되돌리기 puts the screen back. The folder list's 되돌리기 is the first row of its ⋯; one Flow button.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { TaskDetail } = req('./TaskDetail') as typeof import('./TaskDetail');
const { SNACK_EVENT } = req('./preview-context') as typeof import('./preview-context');
const { FolderChooser } = req('../line/FolderPicker') as typeof import('../line/FolderPicker');
const { FolderViewSheet } = req('./ContinueParts') as typeof import('./ContinueParts');
const { REPEAT_CHANGED_ELSEWHERE, REPEAT_SAVE_FAILED } = req('../../../../lib/flow/task-unit/repeat/edit-model') as typeof import('../../../../lib/flow/task-unit/repeat/edit-model');
const root = path.resolve(__dirname, '../../../..');
const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');

const TODAY = '2026-11-26';
const HOME = 'folder-00000000-0000-4000-8000-000000000001', CHORES = 'folder-00000000-0000-4000-8000-000000000002';
const mkFolder = (id: string, title: string): TuFolder => ({
  id, parent_id: null, title, sort_key: 'J', color: null, icon: null, end_date: null, pinned: false, closed_on: null, source: null, seq: 1,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, delete_batch: null, ext: {}, groups: {},
} as TuFolder);
const mkRepeat = (over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: 'repeat-00000000-0000-4000-8000-000000000010', title: '물 마시기', memo: null, folder_id: HOME, time: '19:00',
  checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' }, notify_off: false, stopped_on: null,
  prev_repeat_id: null, seq: 5, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  delete_batch: null, origin: null, ext: {}, groups: {}, ...over,
} as TuRepeat);

type Mock = TuStore & { committed: TuOp[][]; repeats: TuRepeat[]; fail: boolean };
function mockStore(repeats: TuRepeat[]): Mock {
  const folders = [mkFolder(HOME, '건강'), mkFolder(CHORES, '집안일')];
  const occurrences: TuOccurrence[] = [];
  const s = {
    committed: [] as TuOp[][], repeats, fail: false, deviceId: 'device-1', readOnly: false,
    getFolders: () => folders, getTasks: () => [], getTask: () => undefined, getRecordNotes: () => [], getDayRecords: () => [],
    getRepeats: () => s.repeats, getOccurrences: () => occurrences, getDayMemos: () => [], getConflicts: () => [], getHeld: () => [],
    subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {},
    commitOps: async (ops: readonly TuOp[]) => { if (s.fail) throw new Error('refused'); s.committed.push([...ops]); },
  };
  return s as unknown as Mock;
}

/** A render with kept state and refs (one component), effects run when asked. */
function harness() {
  const slots: unknown[] = [], refs: { current: unknown }[] = [];
  return function render<P>(Comp: (p: P) => React.ReactNode, props: P, effects = false): React.ReactNode {
    let si = 0, ri = 0;
    const pending: (() => unknown)[] = [];
    const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;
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
      useEffect: (fn: () => unknown) => { if (effects) pending.push(fn); },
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
function find(node: React.ReactNode, pred: (el: React.ReactElement<Record<string, unknown>>) => boolean, out: React.ReactElement<Record<string, unknown>>[] = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const c of node) find(c, pred, out); return out; }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) find(el.props.children as React.ReactNode, pred, out);
  return out;
}
const tick = () => new Promise(r => setTimeout(r, 20));
type Snack = { text: string; undo?: { firstOpId: string } | 'last' };
async function withWindow(run: (snacks: Snack[]) => Promise<void>) {
  const snacks: Snack[] = [];
  const g = globalThis as { window?: unknown; document?: unknown };
  const prevWin = g.window, prevDoc = g.document;
  g.window = { addEventListener: () => {}, removeEventListener: () => {},
    dispatchEvent: (ev: { type?: string; detail?: Snack }) => { if (ev.type === SNACK_EVENT && ev.detail) snacks.push(ev.detail); return true; } };
  g.document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null };
  try { await run(snacks); } finally {
    if (prevWin === undefined) delete g.window; else g.window = prevWin;
    if (prevDoc === undefined) delete g.document; else g.document = prevDoc;
  }
}
const props = (store: TuStore, repeat: TuRepeat) => ({ kind: 'repeat' as const, store, repeatId: repeat.id, day: TODAY, today: TODAY, backLabel: '오늘', close: () => {} });
const word = (tree: React.ReactNode) => find(tree, el => 'data-v4-repeat-save-state' in el.props)[0]?.props.children;

test('반복 자세히: no 저장 button; the head says 저장됨; the old save paths are gone', async () => {
  const repeat = mkRepeat(), store = mockStore([repeat]);
  await withWindow(async () => {
    const tree = harness()(TaskDetail, props(store, repeat));
    assert.equal(find(tree, el => 'data-v4-repeat-save' in el.props).length, 0);
    assert.equal(word(tree), '저장됨');
  });
  const detail = src('components/flow/task-unit/today/TaskDetail.tsx');
  assert.ok(!detail.includes('saveRepeat(') && !detail.includes('>저장</button>'));
  assert.ok(detail.includes("onSubmit={e => { e.preventDefault(); repeatAutosave.flush('blur'); }}"), 'Enter in a field saves, it does not close');
  // 반복 규칙 창: its button applies from this round when opened from 자세히.
  assert.ok(src('components/flow/task-unit/repeat/RepeatRuleSheet.tsx').includes("{forwardEdit ? '적용 · 이번 회차부터' : '저장'}"));
  assert.ok(detail.includes("notice: REPEAT_FORWARD_NOTICE('반복 규칙을 바꿨어요')"));
});

test('폴더: picking saves once (repeat.split) and says it with 5 seconds of 되돌리기', async () => {
  const repeat = mkRepeat(), store = mockStore([repeat]);
  await withWindow(async snacks => {
    const render = harness();
    let tree = render(TaskDetail, props(store, repeat));
    (find(tree, el => 'data-v4-rsec-folder-btn' in el.props)[0].props.onClick as () => void)();
    tree = render(TaskDetail, props(store, repeat));
    const chooser = find(tree, el => el.type === FolderChooser)[0];
    assert.ok(chooser);
    (chooser.props.choose as (id: string | null) => void)(CHORES);
    await tick();
    assert.equal(store.committed.length, 1);
    const op = store.committed[0][0];
    assert.equal(op.kind, 'repeat.split');
    assert.equal(op.kind === 'repeat.split' ? op.row.folder_id : null, CHORES);
    assert.equal(op.kind === 'repeat.split' ? op.base : -1, repeat.seq);
    assert.equal(snacks.at(-1)?.text, '‘집안일’ 폴더로 바꿨어요. 이번 회차부터 앞으로 모두 바뀌어요.');
    assert.deepEqual(snacks.at(-1)?.undo, { firstOpId: op.opId });
    // The same folder again: nothing to save.
    (find(render(TaskDetail, props(store, repeat)), el => 'data-v4-rsec-folder-btn' in el.props)[0].props.onClick as () => void)();
    (find(render(TaskDetail, props(store, repeat)), el => el.type === FolderChooser)[0].props.choose as (id: string | null) => void)(CHORES);
    await tick();
    assert.equal(store.committed.length, 1);
  });
});

test('날짜·시간: a typed time is not saved until 적용; 적용 saves once with 되돌리기; 취소 keeps the old value', async () => {
  const repeat = mkRepeat(), store = mockStore([repeat]);
  await withWindow(async snacks => {
    const render = harness();
    const open = () => (find(render(TaskDetail, props(store, repeat)), el => el.props['data-v4-detail-row'] === 'when')[0].props.onClick as () => void)();
    open();
    let tree = render(TaskDetail, props(store, repeat));
    (find(tree, el => el.type === 'input' && el.props['aria-label'] === '시간')[0].props.onChange as (e: unknown) => void)({ target: { value: '07:30' } });
    tree = render(TaskDetail, props(store, repeat));
    (find(tree, el => 'data-v4-rsec-when-cancel' in el.props)[0].props.onClick as () => void)();
    await tick();
    assert.equal(store.committed.length, 0, '취소: nothing saved');
    open();
    tree = render(TaskDetail, props(store, repeat));
    const time = find(tree, el => el.type === 'input' && el.props['aria-label'] === '시간')[0];
    assert.equal(time.props.value, '19:00', '취소 left the old time');
    (time.props.onChange as (e: unknown) => void)({ target: { value: '07:30' } });
    await tick();
    assert.equal(store.committed.length, 0, 'typing alone saves nothing');
    tree = render(TaskDetail, props(store, repeat));
    const apply = find(tree, el => 'data-v4-rsec-when-apply' in el.props)[0];
    assert.equal(find(apply, () => true)[0].props.children, '적용 · 이번 회차부터');
    (apply.props.onClick as () => void)();
    await tick();
    assert.equal(store.committed.length, 1);
    const op = store.committed[0][0];
    assert.equal(op.kind === 'repeat.split' ? op.row.time?.slice(0, 5) : null, '07:30');
    assert.equal(snacks.at(-1)?.text, '07:30으로 바꿨어요. 이번 회차부터 앞으로 모두 바뀌어요.');
    assert.deepEqual(snacks.at(-1)?.undo, { firstOpId: op.opId });
    // A start day before this round is refused in the box, not saved.
    open();
    tree = render(TaskDetail, props(store, repeat));
    (find(tree, el => el.type === 'input' && el.props.type === 'date')[0].props.onChange as (e: unknown) => void)({ target: { value: '2026-11-20' } });
    tree = render(TaskDetail, props(store, repeat));
    (find(tree, el => 'data-v4-rsec-when-apply' in el.props)[0].props.onClick as () => void)();
    await tick();
    assert.equal(store.committed.length, 1);
    assert.ok(find(render(TaskDetail, props(store, repeat)), el => 'data-v4-rsec-when-apply' in el.props).length, 'the box stays open');
  });
});

test('저장 못 함: a refused save shows a band with 다시 보내기; a refused value (blank title) says why, without 다시 보내기', async () => {
  const repeat = mkRepeat(), store = mockStore([repeat]);
  await withWindow(async () => {
    const render = harness();
    store.fail = true;
    let tree = render(TaskDetail, props(store, repeat));
    (find(tree, el => el.props.role === 'switch' && el.props['aria-label'] === '모든 차례 알림')[0].props.onClick as () => void)();
    await tick();
    tree = render(TaskDetail, props(store, repeat));
    assert.equal(word(tree), '저장 못 함');
    const band = find(tree, el => 'data-v4-repeat-save-fail' in el.props)[0];
    assert.ok(band && band.props.role === 'alert');
    assert.ok(find(band, el => el.type === 'span')[0].props.children === REPEAT_SAVE_FAILED);
    store.fail = false;
    (find(band, el => 'data-v4-repeat-save-retry' in el.props)[0].props.onClick as () => void)();
    await tick();
    assert.equal(store.committed.length, 1, '다시 보내기 saved it');
    assert.equal(store.committed[0][0].kind === 'repeat.split' ? store.committed[0][0].row.notify_off : null, true);
    tree = render(TaskDetail, props(store, repeat));
    assert.equal(word(tree), '저장됨');
    assert.equal(find(tree, el => 'data-v4-repeat-save-fail' in el.props).length, 0);
    // A blank title is not saved, and the screen says so.
    (find(tree, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0].props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '  ' } });
    await tick();
    tree = render(TaskDetail, props(store, repeat));
    const why = find(tree, el => 'data-v4-repeat-save-fail' in el.props)[0];
    assert.ok(why && find(why, el => el.type === 'span')[0].props.children === '제목을 적어 주세요.');
    assert.equal(find(why, el => 'data-v4-repeat-save-retry' in el.props).length, 0);
    assert.equal(store.committed.length, 1);
  });
});

test('두 기기: another device changed the repeat first — nothing is written over it and the screen takes its values', async () => {
  const repeat = mkRepeat(), store = mockStore([repeat]);
  await withWindow(async snacks => {
    const render = harness();
    let tree = render(TaskDetail, props(store, repeat));
    store.repeats = [{ ...repeat, title: '다른 기기 제목', seq: 9, notify_off: true, groups: { change: { d: 'device-2', at: 1, s: 9 } } } as unknown as TuRepeat];
    (find(tree, el => el.props.role === 'switch' && el.props['aria-label'] === '모든 차례 알림')[0].props.onClick as () => void)();
    await tick();
    assert.equal(store.committed.length, 0, 'no split over the other device');
    assert.equal(snacks.at(-1)?.text, REPEAT_CHANGED_ELSEWHERE);
    tree = render(TaskDetail, props(store, repeat));
    assert.equal(find(tree, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0].props.value, '다른 기기 제목');
    assert.equal(find(tree, el => el.props.role === 'switch' && el.props['aria-label'] === '모든 차례 알림')[0].props['aria-checked'], false);
    // The next change starts from the other device's version.
    (find(tree, el => el.props.role === 'switch' && el.props['aria-label'] === '모든 차례 알림')[0].props.onClick as () => void)();
    await tick();
    assert.equal(store.committed[0]?.[0].kind === 'repeat.split' ? store.committed[0][0].base : -1, 9);
  });
});

test('되돌리기: when the series this screen saved goes away, the screen shows the series that holds the day again', async () => {
  const repeat = mkRepeat(), store = mockStore([repeat]);
  await withWindow(async () => {
    const render = harness();
    let tree = render(TaskDetail, props(store, repeat), true);
    (find(tree, el => el.props.role === 'switch' && el.props['aria-label'] === '모든 차례 알림')[0].props.onClick as () => void)();
    await tick();
    const op = store.committed[0][0];
    assert.equal(op.kind, 'repeat.split');
    if (op.kind !== 'repeat.split') return;
    // The store holds the new series (as a local commit does) …
    const made = { ...repeat, ...op.row, id: op.newId, prev_repeat_id: repeat.id, start_date: TODAY, seq: 6 } as TuRepeat;
    store.repeats = [{ ...repeat, ends: { kind: 'until', date: '2026-11-25' } } as TuRepeat, made];
    tree = render(TaskDetail, props(store, repeat), true);
    assert.equal(find(tree, el => el.props.role === 'switch' && el.props['aria-label'] === '모든 차례 알림')[0].props['aria-checked'], false);
    // … then 되돌리기 takes it back: the screen reads the old series, 알림 on again.
    store.repeats = [repeat, { ...made, deleted_at: '2026-11-26T10:00:00Z' }];
    render(TaskDetail, props(store, repeat), true);
    tree = render(TaskDetail, props(store, repeat), true);
    assert.equal(find(tree, el => el.props.role === 'switch' && el.props['aria-label'] === '모든 차례 알림')[0].props['aria-checked'], true);
  });
});

test('폴더 목록: 되돌리기 is the first row of its ⋯ (보기·되돌리기), as on 오늘; the top bar has no 되돌리기 button', () => {
  const base = { readOnly: false, sort: '순서', completed: false, hasCompleted: true, onOrganize: () => {}, onSort: () => {}, onToggleCompleted: () => {}, close: () => {} };
  const html = renderToStaticMarkup(React.createElement(FolderViewSheet, { ...base, undoLabel: '이사 준비', onUndo: () => {} }));
  assert.ok(html.includes('aria-label="보기·되돌리기"'));
  assert.ok(html.indexOf('data-v4-folder-undo') < html.indexOf('data-v4-organize'), 'first row');
  assert.ok(html.includes('최근 변경 되돌리기 · 이사 준비'));
  const none = renderToStaticMarkup(React.createElement(FolderViewSheet, { ...base, undoLabel: null, onUndo: () => {} }));
  assert.ok(/disabled=""[^>]*data-v4-folder-undo/.test(none) && none.includes('변경 없음'));
  const ro = renderToStaticMarkup(React.createElement(FolderViewSheet, { ...base, readOnly: true, undoLabel: '이사 준비', onUndo: () => {} }));
  assert.ok(/disabled=""[^>]*data-v4-folder-undo/.test(ro));
  const today = src('components/flow/task-unit/today/TuToday.tsx');
  assert.ok(!today.includes("<button type=\"button\" disabled={store.readOnly} onClick={()=>void store.undo()}>되돌리기</button>"));
  assert.ok(today.includes('aria-label="폴더 목록 메뉴" data-v4-folder-view-open="" onClick={()=>setFolderView(n=>n+1)}>⋯</button>'));
  assert.ok(today.includes('undoTitle={preview?undoTitle:undefined}'));
  const view = src('components/flow/task-unit/folders/FoldersView.tsx');
  assert.ok(view.includes('undoLabel={props.undoTitle?.() ?? null} onUndo={()=>{setViewSheet(false);void undoLast(store);}}'));
  assert.ok(view.includes('onUndo={() => void undoLast(store)}'));
  assert.ok(src('components/flow/task-unit/today/D4Parts.tsx').includes('close(); void undoLast(store);'));
  assert.ok(view.includes('initialTab={flowHubOpen}'), 'the one Flow button opens on 내 Flow when there is one');
});
