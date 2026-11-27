import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { newFolderId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { TaskDetail } = req('./TaskDetail') as typeof import('./TaskDetail');
const { FolderJourneyDetail } = req('../folders/FolderJourneyDetail') as typeof import('../folders/FolderJourneyDetail');
const { FolderForm } = req('../folders/FolderForm') as typeof import('../folders/FolderForm');
const { WriteAnywhere, waTop } = req('./write-anywhere') as typeof import('./write-anywhere');
const { MemoBox } = req('../line/MemoBox') as typeof import('../line/MemoBox');
const { TuLine } = req('../line/TuLine') as typeof import('../line/TuLine');
const { RecordSheetFor } = req('./record/RecordSlots') as typeof import('./record/RecordSlots');
const { PcTimePanel } = req('./PcTimePanel') as typeof import('./PcTimePanel');

const TODAY = '2026-11-27';

function findElements(
  node: React.ReactNode,
  pred: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, pred, out);
    return out;
  }
  const el = node as React.ReactElement<Record<string, unknown>> & { children?: React.ReactNode };
  if (el.props && pred(el)) out.push(el);
  if (el.props && 'children' in el.props) findElements(el.props.children as React.ReactNode, pred, out);
  else if ('children' in el && el.children) findElements(el.children, pred, out);
  return out;
}

/** Stateful hook harness supporting nested React elements, effects, refs, and callbacks. */
function createComponentHarness<P>(
  Comp: (props: P) => React.ReactNode,
  runEffects = true,
  attachRefs?: (tree: React.ReactNode) => void,
) {
  const slots: unknown[] = [];
  let hookIdx = 0;
  let pendingLayout: Array<() => void> = [];
  let pendingPassive: Array<{ idx: number; fn: () => void | (() => void); deps: unknown[] | undefined }> = [];
  const cleanups = new Map<number, (() => void) | void>();
  const lastDeps = new Map<number, unknown[] | undefined>();
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const depsChanged = (prev: unknown[] | undefined, next: unknown[] | undefined) => {
    if (!prev || !next || prev.length !== next.length) return true;
    return prev.some((v, i) => !Object.is(v, next[i]));
  };

  const render = (props: P): React.ReactNode => {
    hookIdx = 0;
    pendingLayout = [];
    pendingPassive = [];
    const prev = internals?.H;
    const dispatcher = {
      useId: () => {
        const i = hookIdx++;
        if (!(i in slots)) slots[i] = 'h-' + i;
        return slots[i] as string;
      },
      useState: (init: unknown) => {
        const i = hookIdx++;
        if (!(i in slots)) slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
        const set = (next: unknown) => {
          slots[i] = typeof next === 'function' ? (next as (old: unknown) => unknown)(slots[i]) : next;
        };
        return [slots[i], set];
      },
      useReducer: (reducer: (s: unknown, a: unknown) => unknown, init: unknown) => {
        const i = hookIdx++;
        if (!(i in slots)) slots[i] = init;
        const dispatch = (action: unknown) => { slots[i] = reducer(slots[i], action); };
        return [slots[i], dispatch];
      },
      useMemo: (fn: () => unknown) => fn(),
      useCallback: (fn: unknown) => fn,
      useRef: (init: unknown) => {
        const i = hookIdx++;
        if (!(i in slots)) slots[i] = { current: init };
        return slots[i];
      },
      useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
        const i = hookIdx++;
        if (!lastDeps.has(i) || depsChanged(lastDeps.get(i), deps)) {
          lastDeps.set(i, deps);
          pendingPassive.push({ idx: i, fn, deps });
        }
      },
      useLayoutEffect: (fn: () => void) => {
        hookIdx++;
        pendingLayout.push(fn);
      },
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
    };
    if (internals) internals.H = dispatcher;
    let tree: React.ReactNode;
    try {
      tree = Comp(props);
    } finally {
      if (internals) internals.H = prev;
    }
    attachRefs?.(tree);
    for (const fn of pendingLayout) fn();
    if (runEffects) {
      for (const eff of pendingPassive) {
        cleanups.get(eff.idx)?.();
        cleanups.set(eff.idx, eff.fn());
      }
    }
    return tree;
  };

  const unmount = () => {
    for (const c of cleanups.values()) c?.();
    cleanups.clear();
  };

  return { render, unmount };
}

type KeyListener = (e: KeyboardEvent) => void;

function withMockBrowserEnv<T>(
  opts: {
    hasRecordSheet?: () => boolean;
    hasOtherDialog?: () => boolean;
  },
  fn: (env: {
    dispatchWindowKey: (ev: Partial<KeyboardEvent> & { key: string; keyCode?: number; isComposing?: boolean; defaultPrevented?: boolean }, capture?: boolean) => { prevented: boolean; stopped: boolean };
  }) => T,
): T {
  const bubbleListeners: KeyListener[] = [];
  const captureListeners: KeyListener[] = [];
  const origWindow = (globalThis as { window?: unknown }).window;
  const origDocument = (globalThis as { document?: unknown }).document;
  const origRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
  const origTextArea = (globalThis as { HTMLTextAreaElement?: unknown }).HTMLTextAreaElement;
  const origElement = (globalThis as { Element?: unknown }).Element;
  class FakeElement {}
  class FakeTextArea extends FakeElement {}

  const mockWindow = {
    innerHeight: 900,
    innerWidth: 1280,
    addEventListener(type: string, cb: KeyListener, capture?: boolean | AddEventListenerOptions) {
      if (type !== 'keydown') return;
      const cap = typeof capture === 'boolean' ? capture : Boolean(capture?.capture);
      (cap ? captureListeners : bubbleListeners).push(cb);
    },
    removeEventListener(type: string, cb: KeyListener, capture?: boolean | AddEventListenerOptions) {
      if (type !== 'keydown') return;
      const cap = typeof capture === 'boolean' ? capture : Boolean(capture?.capture);
      const list = cap ? captureListeners : bubbleListeners;
      const idx = list.indexOf(cb);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent: () => true,
  };

  const mockDocument = {
    body: { nodeType: 1 },
    activeElement: null,
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector(selector: string) {
      if (selector === '[data-record-sheet]' && opts.hasRecordSheet?.()) return {};
      if (selector.includes('[role="dialog"]') && opts.hasOtherDialog?.()) return {};
      return null;
    },
  };

  (globalThis as { window?: unknown }).window = mockWindow;
  (globalThis as { document?: unknown }).document = mockDocument;
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (cb: () => void) => { cb(); return 1; };
  if (!origElement) (globalThis as { Element?: unknown }).Element = FakeElement;
  if (!origTextArea) (globalThis as { HTMLTextAreaElement?: unknown }).HTMLTextAreaElement = FakeTextArea;

  const dispatchWindowKey = (
    init: Partial<KeyboardEvent> & { key: string; keyCode?: number; isComposing?: boolean; defaultPrevented?: boolean },
    capture = false,
  ) => {
    let prevented = Boolean(init.defaultPrevented);
    let stopped = false;
    const ev = {
      key: init.key,
      code: init.code ?? '',
      keyCode: init.keyCode ?? 0,
      isComposing: Boolean(init.isComposing),
      ctrlKey: Boolean(init.ctrlKey),
      metaKey: Boolean(init.metaKey),
      altKey: Boolean(init.altKey),
      shiftKey: Boolean(init.shiftKey),
      get defaultPrevented() { return prevented; },
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
      target: init.target ?? null,
    } as unknown as KeyboardEvent;
    const list = capture ? [...captureListeners] : [...bubbleListeners];
    for (const cb of list) cb(ev);
    return { prevented, stopped };
  };

  try {
    return fn({ dispatchWindowKey });
  } finally {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { document?: unknown }).document = origDocument;
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = origRaf;
    if (!origElement) Reflect.deleteProperty(globalThis, 'Element');
    if (!origTextArea) Reflect.deleteProperty(globalThis, 'HTMLTextAreaElement');
  }
}

function mkKeyEvent(over: {
  key: string;
  code?: string;
  keyCode?: number;
  isComposing?: boolean;
  value?: string;
  onBlur?: () => void;
}) {
  let prevented = false;
  let stopped = false;
  let blurred = false;
  const event = {
    key: over.key,
    code: over.code ?? '',
    keyCode: over.keyCode ?? 0,
    nativeEvent: { isComposing: Boolean(over.isComposing), keyCode: over.keyCode ?? 0 },
    currentTarget: {
      value: over.value ?? '',
      blur() { blurred = true; over.onBlur?.(); },
    },
    preventDefault() { prevented = true; },
    stopPropagation() { stopped = true; },
  };
  return {
    event,
    state: () => ({ prevented, stopped, blurred }),
  };
}

const mkFolder = (id = newFolderId(), title = '회사'): TuFolder => ({
  id, parent_id: null, title, sort_key: 'm', color: null, icon: null,
  end_date: null, pinned: false, closed_on: null, source: null, seq: 1,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null, delete_batch: null, ext: {}, groups: {},
});

const mkTask = (id = newTaskId(), title = '보고서', over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: 'm', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: '10:00', memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: { goal: { target: 100, unit: '%' } }, seq: 2,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-27T00:00:00Z', deleted_at: null,
  ...over,
});

const mkRepeat = (id = newRepeatId(), title = '운동'): TuRepeat => ({
  id, title, memo: null, folder_id: null, time: null, checklist: [],
  rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' },
  notify_off: false, stopped_on: null, prev_repeat_id: null, goal: { target: 30, unit: '분' },
  seq: 3, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-27T00:00:00Z',
  deleted_at: null, delete_batch: null, origin: null, ext: {}, groups: {},
});

function makeMockStore(opts: {
  tasks?: TuTask[];
  folders?: TuFolder[];
  repeats?: TuRepeat[];
  occurrences?: TuOccurrence[];
  onCommit?: (ops: TuOp[]) => void;
  onPutTask?: (id: string, row: Record<string, unknown>) => void;
  onPutFolder?: (id: string, title: string) => void;
  onNoteInput?: (key: string, entry: { text: string }, composing?: boolean) => void;
} = {}): TuStore {
  const tasks = opts.tasks ?? [];
  const folders = opts.folders ?? [];
  const repeats = opts.repeats ?? [];
  const occurrences = opts.occurrences ?? [];
  return {
    owner: 'ime-test',
    deviceId: 'dev-ime',
    readOnly: false,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getTasks: () => tasks,
    getFolders: () => folders,
    getDayRecords: () => [],
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getRecordNotes: () => [],
    getDayMemos: () => [],
    getConflicts: () => [],
    getHeld: () => [],
    getSettings: () => ({}),
    subscribe: () => () => {},
    subscribeTask: () => () => {},
    beginEdit: () => {},
    endEdit: () => {},
    noteInput: (key: string, entry: { text: string }, composing?: boolean) => { opts.onNoteInput?.(key, entry, composing); },
    commitOps: async (ops: readonly TuOp[]) => { opts.onCommit?.([...ops]); },
    putTask: async (id: string, row: Record<string, unknown>) => { opts.onPutTask?.(id, row); },
    putFolder: async (id: string, title: string) => { opts.onPutFolder?.(id, title); },
    updateFolder: async () => {},
  } as unknown as TuStore;
}

test('1. TaskDetail ExtraRow: 조합 중 Esc에 추가 입력(준비물)이 취소되지 않고, 조합 종료 후 Esc는 취소한다', () => {
  const task = mkTask(newTaskId(), '장보기', { own_values: null });
  const store = makeMockStore({ tasks: [task] });
  const detailHarness = createComponentHarness(TaskDetail);
  const props = { store, id: task.id, today: TODAY, backLabel: '오늘', pane: false };

  let tree = detailHarness.render(props);
  const addSuppliesBtn = findElements(tree, el => el.type === 'button' && el.props.children !== undefined && JSON.stringify(el.props.children).includes('준비물'))[0];
  assert.ok(addSuppliesBtn, 'renders + 준비물 chip');
  (addSuppliesBtn.props.onClick as () => void)();

  tree = detailHarness.render(props);
  const extraRowEl = findElements(tree, el => typeof el.type === 'function' && el.props.detailRow === 'supplies')[0];
  assert.ok(extraRowEl && extraRowEl.props.editing === true, 'ExtraRow enters editing state');

  const extraHarness = createComponentHarness(extraRowEl.type as (p: Record<string, unknown>) => React.ReactNode);
  let editing = true;
  const extraProps = () => ({ ...extraRowEl.props, editing, setEditing: (on: boolean) => { editing = on; } });
  try {
    let rowTree = extraHarness.render(extraProps());
    const input = findElements(rowTree, el => el.type === 'input' && el.props['aria-label'] === '준비물')[0];
    assert.ok(input);

    // Start Korean IME composition ("시험기")
    (input.props.onCompositionStart as () => void)();
    (input.props.onChange as (e: { target: { value: string }; nativeEvent: { isComposing: boolean } }) => void)({
      target: { value: '시험기' }, nativeEvent: { isComposing: true },
    });

    // Esc during composition (isComposing=true, keyCode=229, and tracked composing with isComposing=false): MUST NOT cancel
    for (const k of [
      mkKeyEvent({ key: 'Escape', keyCode: 229, isComposing: true, value: '시험기' }),
      mkKeyEvent({ key: 'Escape', keyCode: 229, isComposing: false, value: '시험기' }),
      mkKeyEvent({ key: 'Escape', keyCode: 27, isComposing: false, value: '시험기' }),
    ]) {
      (input.props.onKeyDown as (e: unknown) => void)(k.event);
      assert.equal(editing, true, 'ExtraRow stays open during composing Escape');
      assert.equal(k.state().prevented, false);
    }

    // Enter during composition prevents native form submit without blurring
    const composingEnter = mkKeyEvent({ key: 'Enter', keyCode: 229, isComposing: true, value: '시험기' });
    (input.props.onKeyDown as (e: unknown) => void)(composingEnter.event);
    assert.equal(composingEnter.state().prevented, true);
    assert.equal(composingEnter.state().blurred, false);

    // End composition -> normal Esc cancels & closes ExtraRow
    (input.props.onCompositionEnd as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: '시험김' } });
    const normalEsc = mkKeyEvent({ key: 'Escape', keyCode: 27, isComposing: false, value: '시험김' });
    (input.props.onKeyDown as (e: unknown) => void)(normalEsc.event);
    assert.equal(normalEsc.state().prevented, true);
    assert.equal(editing, false, 'normal Escape closes ExtraRow after composition');
  } finally {
    extraHarness.unmount();
    detailHarness.unmount();
  }
});

test('2. TaskDetail 반복 자세히 전역 Esc: 229·조합 상태·defaultPrevented·열린 기록 창([data-record-sheet])에서 닫지 않는다', () => {
  const rep = mkRepeat();
  const store = makeMockStore({ repeats: [rep] });
  let closed = 0;
  let sheetOpen = false;

  withMockBrowserEnv({ hasRecordSheet: () => sheetOpen }, ({ dispatchWindowKey }) => {
    const harness = createComponentHarness(TaskDetail);
    const props = {
      kind: 'repeat' as const,
      store,
      repeatId: rep.id,
      day: TODAY,
      today: TODAY,
      pane: false,
      close: () => { closed++; },
    };
    try {
      const tree = harness.render(props);

      // 229/false DOM injection -> MUST NOT close
      dispatchWindowKey({ key: 'Escape', keyCode: 229, isComposing: false });
      assert.equal(closed, 0, '229/false Escape does not close repeat detail');

      // Already handled event (defaultPrevented) -> MUST NOT close
      dispatchWindowKey({ key: 'Escape', keyCode: 27, isComposing: false, defaultPrevented: true });
      assert.equal(closed, 0, 'defaultPrevented Escape does not close repeat detail');

      // Record sheet open above -> MUST NOT close repeat detail
      sheetOpen = true;
      dispatchWindowKey({ key: 'Escape', keyCode: 27, isComposing: false });
      assert.equal(closed, 0, 'Escape while [data-record-sheet] is open does not close repeat detail');
      sheetOpen = false;

      // Active composition in repeat title -> MUST NOT close even with 27/false
      const titleInput = findElements(tree, el => el.type === 'input' && el.props['aria-label'] === '제목')[0];
      assert.ok(titleInput);
      (titleInput.props.onCompositionStart as () => void)();
      dispatchWindowKey({ key: 'Escape', keyCode: 27, isComposing: false });
      assert.equal(closed, 0, 'Escape during active title composition does not close repeat detail');

      // After compositionEnd -> normal Escape closes repeat detail
      (titleInput.props.onCompositionEnd as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: '운동김' } });
      dispatchWindowKey({ key: 'Escape', keyCode: 27, isComposing: false });
      assert.equal(closed, 1, 'normal Escape closes repeat detail');
    } finally {
      harness.unmount();
    }
  });
});

test('3. FolderJourneyDetail 빠른 추가 & FolderForm: 조합 중 Esc 닫기·Enter 제출 차단, 조합 종료 뒤 정상 동작', async () => {
  // 3a. FolderJourneyDetail quick-add
  const folder = mkFolder();
  const addedTasks: string[] = [];
  const store = makeMockStore({
    folders: [folder],
    onPutTask: (_id, row) => { addedTasks.push(String(row.title)); },
  });
  const journeyHarness = createComponentHarness(FolderJourneyDetail);
  const journeyProps = {
    folder, store, tasks: [], today: TODAY, flows: null, sourceLink: null, authorDeleted: false,
    openFolder: () => {}, openFullList: () => {}, flowSheetOpen: false, setFlowSheetOpen: () => {},
  };
  try {
    withMockBrowserEnv({}, () => {
      let tree = journeyHarness.render(journeyProps);
      const addBtn = findElements(tree, el => el.type === 'button' && el.props['data-journey-quick-add'] === '')[0];
      (addBtn.props.onClick as () => void)();
      tree = journeyHarness.render(journeyProps);

      let form = findElements(tree, el => el.type === 'form')[0];
      let input = findElements(tree, el => el.type === 'input' && el.props.placeholder === '오늘 할 일 쓰기')[0];
      assert.ok(form && input);

      (input.props.onCompositionStart as () => void)();
      (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '빠른검증기' } });
      tree = journeyHarness.render(journeyProps);
      form = findElements(tree, el => el.type === 'form')[0];
      input = findElements(tree, el => el.type === 'input' && el.props.placeholder === '오늘 할 일 쓰기')[0];

      // Composing Esc does not close
      const esc = mkKeyEvent({ key: 'Escape', keyCode: 229, isComposing: true });
      (input.props.onKeyDown as (e: unknown) => void)(esc.event);
      tree = journeyHarness.render(journeyProps);
      assert.equal(findElements(tree, el => el.type === 'form').length, 1, 'quick-add stays open on composing Esc');

      // Composing Enter prevents default submit; form submit while composing is blocked
      const enter = mkKeyEvent({ key: 'Enter', keyCode: 229, isComposing: true });
      (input.props.onKeyDown as (e: unknown) => void)(enter.event);
      assert.equal(enter.state().prevented, true);
      (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
      assert.deepEqual(addedTasks, [], 'quick-add does not submit while composing');

      // End composition -> submit saves committed text
      (input.props.onCompositionEnd as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: '빠른추가가김' } });
      tree = journeyHarness.render(journeyProps);
      form = findElements(tree, el => el.type === 'form')[0];
      (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
      assert.deepEqual(addedTasks, ['빠른추가가김']);

      // Re-open -> non-composing Esc closes quick-add
      tree = journeyHarness.render(journeyProps);
      const addBtn2 = findElements(tree, el => el.type === 'button' && el.props['data-journey-quick-add'] === '')[0];
      (addBtn2.props.onClick as () => void)();
      tree = journeyHarness.render(journeyProps);
      const input2 = findElements(tree, el => el.type === 'input' && el.props.placeholder === '오늘 할 일 쓰기')[0];
      const normalEsc = mkKeyEvent({ key: 'Escape', keyCode: 27, isComposing: false });
      (input2.props.onKeyDown as (e: unknown) => void)(normalEsc.event);
      tree = journeyHarness.render(journeyProps);
      assert.equal(findElements(tree, el => el.type === 'form').length, 0, 'non-composing Esc closes quick-add');
    });
  } finally {
    journeyHarness.unmount();
  }

  // 3b. FolderForm
  const addedFolders: string[] = [];
  let formClosed = 0;
  let formOpened = '';
  const folderStore = makeMockStore({
    onPutFolder: (_id, title) => { addedFolders.push(title); },
  });
  const formHarness = createComponentHarness(FolderForm);
  const formProps = {
    store: folderStore,
    open: (id: string) => { formOpened = id; },
    close: () => { formClosed++; },
  };
  try {
    let tree = formHarness.render(formProps);
    let form = findElements(tree, el => el.type === 'form')[0];
    let input = findElements(tree, el => el.type === 'input' && el.props.maxLength === 100)[0];
    assert.ok(form && input);

    (input.props.onCompositionStart as () => void)();
    (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '이름검증기' } });
    tree = formHarness.render(formProps);
    form = findElements(tree, el => el.type === 'form')[0];
    input = findElements(tree, el => el.type === 'input' && el.props.maxLength === 100)[0];

    // Composing Esc (229/true, 229/false, tracked composing) does not close
    for (const k of [
      mkKeyEvent({ key: 'Escape', keyCode: 229, isComposing: true }),
      mkKeyEvent({ key: 'Escape', keyCode: 229, isComposing: false }),
      mkKeyEvent({ key: 'Escape', keyCode: 27, isComposing: false }),
    ]) {
      (form.props.onKeyDown as (e: unknown) => void)(k.event);
      assert.equal(formClosed, 0);
    }

    // Composing Enter prevents default submit and save() refuses while composing
    const compEnter = mkKeyEvent({ key: 'Enter', keyCode: 229, isComposing: true });
    (form.props.onKeyDown as (e: unknown) => void)(compEnter.event);
    assert.equal(compEnter.state().prevented, true);
    await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault() {} });
    assert.deepEqual(addedFolders, []);
    assert.equal(formClosed, 0);

    // End composition -> submit saves folder
    (input.props.onCompositionEnd as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: '이름추가가김' } });
    tree = formHarness.render(formProps);
    form = findElements(tree, el => el.type === 'form')[0];
    await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault() {} });
    assert.deepEqual(addedFolders, ['이름추가가김']);
    assert.equal(formClosed, 1);
    assert.ok(formOpened.length > 0);
  } finally {
    formHarness.unmount();
  }
});

test('4. WriteAnywhere 새 폴더: 캡처 단계 Esc가 대상 필드 조합 상태와 229를 검사하고 조합 종료 후에는 닫는다', () => {
  const store = makeMockStore();
  const rootEl = {
    scrollTop: 0,
    classList: { add() {}, remove() {} },
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ top: 0, bottom: 800, left: 0, right: 390 }),
  } as unknown as HTMLElement;

  withMockBrowserEnv({}, ({ dispatchWindowKey }) => {
    const harness = createComponentHarness(WriteAnywhere);
    const props = {
      store,
      root: () => rootEl,
      writeNoFolder: () => {},
      writeInFolder: () => {},
    };
    try {
      harness.render(props);
      assert.equal(typeof waTop.open, 'function');

      // Open date-head popup -> switch to [새 폴더]
      const fakeAnchor = {
        closest: () => null,
        hasAttribute: () => true,
        getBoundingClientRect: () => ({ top: 40, bottom: 72, left: 0, right: 200 }),
      } as unknown as HTMLElement;
      waTop.open!(TODAY, fakeAnchor);

      let tree = harness.render(props);
      const newFolderBtn = findElements(tree, el => el.type === 'button' && el.props.children === '새 폴더')[0];
      assert.ok(newFolderBtn, '새 폴더 button rendered');
      (newFolderBtn.props.onClick as () => void)();

      tree = harness.render(props);
      const newFolderEl = findElements(tree, el => typeof el.type === 'function' && el.props.day === TODAY)[0];
      assert.ok(newFolderEl, 'NewFolder component mounted');

      const nfHarness = createComponentHarness(newFolderEl.type as (p: Record<string, unknown>) => React.ReactNode);
      try {
        const nfTree = nfHarness.render(newFolderEl.props);
        const input = findElements(nfTree, el => el.type === 'input' && el.props['aria-label'] === '새 폴더 이름')[0];
        assert.ok(input);

        // Start composing in NewFolder input
        (input.props.onCompositionStart as () => void)();

        // Capture Esc with 229/true, 229/false, and 27/false while composing -> MUST NOT close popup
        for (const ev of [
          { key: 'Escape', keyCode: 229, isComposing: true },
          { key: 'Escape', keyCode: 229, isComposing: false },
          { key: 'Escape', keyCode: 27, isComposing: false },
        ]) {
          const res = dispatchWindowKey(ev, true);
          assert.equal(res.prevented, false, 'capture Esc ignored during composition');
          tree = harness.render(props);
          assert.ok(tree !== null, 'popup stays open during composition');
        }

        // Composing Enter on NewFolder prevents default submit & stops propagation
        const compEnter = mkKeyEvent({ key: 'Enter', keyCode: 229, isComposing: true });
        (input.props.onKeyDown as (e: unknown) => void)(compEnter.event);
        assert.equal(compEnter.state().prevented, true);
        assert.equal(compEnter.state().stopped, true);

        // End composition -> normal capture Esc closes popup
        (input.props.onCompositionEnd as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: '날짜폴더다김' } });
        const closedRes = dispatchWindowKey({ key: 'Escape', keyCode: 27, isComposing: false }, true);
        assert.equal(closedRes.prevented, true);
        assert.equal(closedRes.stopped, true);
        tree = harness.render(props);
        assert.equal(tree, null, 'normal Esc closes WriteAnywhere popup');
      } finally {
        nfHarness.unmount();
      }
    } finally {
      harness.unmount();
    }
  });
});

test('4b. WriteAnywhere 새 폴더 만들기 버튼: 조합 중 클릭은 즉시 저장하지 않고 compositionend 확정값으로 한 번 저장한다', () => {
  const committedOps: TuOp[][] = [];
  const writtenFolders: string[] = [];
  const store = makeMockStore({ onCommit: ops => committedOps.push(ops) });
  const rootEl = {
    scrollTop: 0,
    classList: { add() {}, remove() {} },
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ top: 0, bottom: 800, left: 0, right: 390 }),
  } as unknown as HTMLElement;

  withMockBrowserEnv({}, () => {
    const harness = createComponentHarness(WriteAnywhere);
    const props = {
      store,
      root: () => rootEl,
      writeNoFolder: () => {},
      writeInFolder: (_day: string, folder: string) => { writtenFolders.push(folder); },
    };
    try {
      harness.render(props);
      const fakeAnchor = {
        closest: () => null,
        hasAttribute: () => true,
        getBoundingClientRect: () => ({ top: 40, bottom: 72, left: 0, right: 200 }),
      } as unknown as HTMLElement;
      waTop.open!(TODAY, fakeAnchor);

      let tree = harness.render(props);
      const newFolderBtn = findElements(tree, el => el.type === 'button' && el.props.children === '새 폴더')[0];
      (newFolderBtn.props.onClick as () => void)();

      tree = harness.render(props);
      const newFolderEl = findElements(tree, el => typeof el.type === 'function' && el.props.day === TODAY)[0];
      const nfHarness = createComponentHarness(newFolderEl.type as (p: Record<string, unknown>) => React.ReactNode);
      try {
        let nfTree = nfHarness.render(newFolderEl.props);
        let input = findElements(nfTree, el => el.type === 'input' && el.props['aria-label'] === '새 폴더 이름')[0];
        let createBtn = findElements(nfTree, el => el.type === 'button' && el.props.children === '만들기')[0];
        assert.ok(input && createBtn);

        // Start Korean composition ("새폴더기")
        (input.props.onCompositionStart as () => void)();
        (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '새폴더기' } });
        nfTree = nfHarness.render(newFolderEl.props);
        input = findElements(nfTree, el => el.type === 'input' && el.props['aria-label'] === '새 폴더 이름')[0];
        createBtn = findElements(nfTree, el => el.type === 'button' && el.props.children === '만들기')[0];
        assert.equal(createBtn.props.disabled, false);

        // Clicking 만들기 while composing MUST NOT submit immediately (even if clicked twice)
        (createBtn.props.onClick as () => void)();
        (createBtn.props.onClick as () => void)();
        assert.equal(committedOps.length, 0, 'does not commit folder before compositionend');
        assert.equal(writtenFolders.length, 0, 'does not close popup before compositionend');
        tree = harness.render(props);
        assert.ok(tree !== null, 'popup remains open while waiting for compositionend');

        // Composition ends with finalized value -> submits ONCE with finalized title
        (input.props.onCompositionEnd as (e: { currentTarget: { value: string } }) => void)({
          currentTarget: { value: '새폴더김' },
        });
        assert.equal(committedOps.length, 1, 'commits folder exactly once after compositionend');
        const putOp = committedOps[0][0] as Extract<TuOp, { kind: 'folder.put' }>;
        assert.equal(putOp.kind, 'folder.put');
        assert.equal(putOp.row.title, '새폴더김');
        assert.equal(writtenFolders.length, 1);

        // Non-composing click still submits immediately
        waTop.open!(TODAY, fakeAnchor);
        tree = harness.render(props);
        const newFolderBtn2 = findElements(tree, el => el.type === 'button' && el.props.children === '새 폴더')[0];
        (newFolderBtn2.props.onClick as () => void)();
        tree = harness.render(props);
        const newFolderEl2 = findElements(tree, el => typeof el.type === 'function' && el.props.day === TODAY)[0];
        const nfHarness2 = createComponentHarness(newFolderEl2.type as (p: Record<string, unknown>) => React.ReactNode);
        try {
          let nfTree2 = nfHarness2.render(newFolderEl2.props);
          const input2 = findElements(nfTree2, el => el.type === 'input' && el.props['aria-label'] === '새 폴더 이름')[0];
          (input2.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '일반폴더' } });
          nfTree2 = nfHarness2.render(newFolderEl2.props);
          const createBtn2 = findElements(nfTree2, el => el.type === 'button' && el.props.children === '만들기')[0];
          (createBtn2.props.onClick as () => void)();
          assert.equal(committedOps.length, 2);
          const putOp2 = committedOps[1][0] as Extract<TuOp, { kind: 'folder.put' }>;
          assert.equal(putOp2.row.title, '일반폴더');
        } finally {
          nfHarness2.unmount();
        }
      } finally {
        nfHarness.unmount();
      }
    } finally {
      harness.unmount();
    }
  });
});

test('6. MemoBox: 조합 중 Enter/beforeinput 줄바꿈을 막고, 조합 종료 후 일반 Enter 줄바꿈은 유지한다', () => {
  const noted: { text: string; composing?: boolean }[] = [];
  const store = makeMockStore({
    onNoteInput: (_k, entry, composing) => noted.push({ text: entry.text, composing }),
  });
  const beforeInputListeners: Array<(e: InputEvent) => void> = [];
  const fakeArea = {
    value: '첫 줄\n메모검증기',
    selectionStart: 9,
    selectionEnd: 9,
    scrollHeight: 24,
    style: { height: '' },
    focus() {},
    setSelectionRange(s: number, e: number) { this.selectionStart = s; this.selectionEnd = e; },
    addEventListener(type: string, cb: (e: InputEvent) => void) {
      if (type === 'beforeinput') beforeInputListeners.push(cb);
    },
    removeEventListener(type: string, cb: (e: InputEvent) => void) {
      if (type !== 'beforeinput') return;
      const idx = beforeInputListeners.indexOf(cb);
      if (idx >= 0) beforeInputListeners.splice(idx, 1);
    },
  } as unknown as HTMLTextAreaElement;

  const oldCSS = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports: () => true } });
  const props = {
    id: 'task-memo-1',
    store,
    memo: '첫 줄\n메모검증기',
    open: false,
    close: () => {},
    place: () => ({ do_unit: 'day' as const, do_date: TODAY, folder_id: null, parent_id: null, sort_key: 'm' }),
    onEditing: () => {},
  };
  withMockBrowserEnv({}, () => {
    const h2 = createComponentHarness(MemoBox);
    try {
      const t1 = h2.render({ ...props, store: { ...store, readOnly: true } as unknown as TuStore });
      const ta1 = findElements(t1, el => el.type === 'textarea')[0];
      (ta1.props.ref as { current: HTMLTextAreaElement | null }).current = fakeArea;
      const t2 = h2.render(props);
      const ta = findElements(t2, el => el.type === 'textarea')[0];
      assert.equal(beforeInputListeners.length, 1, 'MemoBox attaches native beforeinput listener');

      (ta.props.onFocus as () => void)();
      (ta.props.onCompositionStart as (e: { currentTarget: HTMLTextAreaElement }) => void)({ currentTarget: fakeArea });

      // Composing Enter keydown prevents default newline
      const compEnter = mkKeyEvent({ key: 'Enter', keyCode: 229, isComposing: true });
      (ta.props.onKeyDown as (e: unknown) => void)(compEnter.event);
      assert.equal(compEnter.state().prevented, true, 'composing Enter prevented in MemoBox');

      // Cancelable beforeinput(insertLineBreak) while composing is prevented
      let preventedBi = false;
      beforeInputListeners[0]({
        inputType: 'insertLineBreak',
        isComposing: true,
        cancelable: true,
        preventDefault() { preventedBi = true; },
      } as unknown as InputEvent);
      assert.equal(preventedBi, true, 'cancelable insertLineBreak prevented during composition');

      // Non-cancelable beforeinput(insertLineBreak) while composing:
      // even when composition commit shifts the index (앞가나기끝\n둘째 -> 앞김\n끝\n둘째 where index 4 is the original '\n'),
      // MemoBox MUST NOT delete anything on compositionEnd or blur; existing newline stays intact.
      fakeArea.value = '앞가나기끝\n둘째';
      fakeArea.selectionStart = fakeArea.selectionEnd = 4;
      beforeInputListeners[0]({
        inputType: 'insertLineBreak',
        isComposing: true,
        cancelable: false,
        preventDefault() {},
      } as unknown as InputEvent);
      fakeArea.value = '앞김\n끝\n둘째';
      fakeArea.selectionStart = fakeArea.selectionEnd = 3;
      (ta.props.onCompositionEnd as (e: { currentTarget: HTMLTextAreaElement }) => void)({ currentTarget: fakeArea });
      assert.equal(fakeArea.value, '앞김\n끝\n둘째', 'preserves existing newline when composition commit shifts position and deletes nothing');
      assert.equal(fakeArea.selectionStart, 3);
      assert.equal(noted.at(-1)?.text, '앞김\n끝\n둘째');

      // Non-cancelable insertParagraph while composing followed by blur without compositionEnd: deletes nothing.
      (ta.props.onCompositionStart as (e: { currentTarget: HTMLTextAreaElement }) => void)({ currentTarget: fakeArea });
      fakeArea.value = '첫 줄\n둘째기';
      fakeArea.selectionStart = fakeArea.selectionEnd = 7;
      beforeInputListeners[0]({
        inputType: 'insertParagraph',
        isComposing: true,
        cancelable: false,
        preventDefault() {},
      } as unknown as InputEvent);
      fakeArea.value = '첫 줄\n둘째김\n';
      fakeArea.selectionStart = fakeArea.selectionEnd = 8;
      (ta.props.onInput as (e: { currentTarget: HTMLTextAreaElement; nativeEvent: { isComposing: boolean } }) => void)({
        currentTarget: fakeArea,
        nativeEvent: { isComposing: true },
      });
      (ta.props.onBlur as () => void)();
      assert.equal(fakeArea.value, '첫 줄\n둘째김\n', 'non-cancelable break followed by blur leaves memo untouched');
      assert.equal(noted.at(-1)?.text, '첫 줄\n둘째김\n');

      // Re-focus and check non-composing Enter & beforeinput(insertLineBreak) are NOT prevented
      (ta.props.onFocus as () => void)();
      const normalEnter = mkKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false });
      (ta.props.onKeyDown as (e: unknown) => void)(normalEnter.event);
      assert.equal(normalEnter.state().prevented, false);
      let normalBiPrevented = false;
      beforeInputListeners[0]({
        inputType: 'insertLineBreak',
        isComposing: false,
        cancelable: true,
        preventDefault() { normalBiPrevented = true; },
      } as unknown as InputEvent);
      assert.equal(normalBiPrevented, false);
    } finally {
      h2.unmount();
      if (oldCSS) Object.defineProperty(globalThis, 'CSS', oldCSS);
      else Reflect.deleteProperty(globalThis, 'CSS');
    }
  });
});

test('7. RecordSlots Overlay 전역 Esc: 229와 실제 입력 조합 상태에서 닫지 않고, 조합 종료 뒤 정상 Esc로 닫는다', () => {
  const task = mkTask(newTaskId(), '물 마시기', { own_values: { goal: { target: 100, unit: '%' } }, percent: 50 });
  const store = makeMockStore({ tasks: [task] });
  let closed = 0;

  withMockBrowserEnv({}, ({ dispatchWindowKey }) => {
    const sheetHarness = createComponentHarness(RecordSheetFor);
    try {
      const sheetTree = sheetHarness.render({ store, id: task.id, close: () => { closed++; }, progressNotesWrite: true });
      const overlayEl = sheetTree as React.ReactElement<{ close: () => void; children: React.ReactNode }>;
      const overlayHarness = createComponentHarness(overlayEl.type as (p: { close: () => void; children: React.ReactNode }) => React.ReactNode);
      try {
        const portal = overlayHarness.render(overlayEl.props) as { children?: React.ReactNode };
        const panel = findElements(portal.children, el => el.type === 'div' && typeof el.props.onCompositionStart === 'function')[0];
        assert.ok(panel, 'Overlay panel tracks composition events');

        // 229/false Escape -> MUST NOT close
        const r229 = dispatchWindowKey({ key: 'Escape', keyCode: 229, isComposing: false });
        assert.equal(closed, 0);
        assert.equal(r229.prevented, false);

        // Actual input composing inside sheet -> Escape (even 27/false) MUST NOT close
        (panel.props.onCompositionStart as () => void)();
        dispatchWindowKey({ key: 'Escape', keyCode: 27, isComposing: false });
        assert.equal(closed, 0);

        // After compositionEnd -> normal Escape closes once
        (panel.props.onCompositionEnd as () => void)();
        const rNormal = dispatchWindowKey({ key: 'Escape', keyCode: 27, isComposing: false });
        assert.equal(rNormal.prevented, true);
        assert.equal(closed, 1);
      } finally {
        overlayHarness.unmount();
      }
    } finally {
      sheetHarness.unmount();
    }
  });
});

test('8. PcTimePanel 전역 Esc & 소요 시간 직접 입력: 229·조합 중 닫힘과 제출 차단, 조합 종료 뒤 정상 동작', () => {
  const task = mkTask(newTaskId(), '회의 준비', { do_time: '10:00', own_values: { duration: '30분' } });
  const committed: TuOp[][] = [];
  const store = makeMockStore({ tasks: [task], onCommit: ops => committed.push(ops) });

  withMockBrowserEnv({}, ({ dispatchWindowKey }) => {
    const harness = createComponentHarness(PcTimePanel);
    const props = {
      store,
      tasks: [task],
      repeats: [],
      occurrences: [],
      paused: new Set<string>(),
      today: TODAY,
      monthCalendar: React.createElement('div', null, '달력'),
      initialPref: { view: 'day' as const, folded: false },
      initialPopoverTaskId: task.id,
      initialPopoverCustomOpen: true,
      nowMinutes: 600,
    };
    try {
      let tree = harness.render(props);
      assert.equal(findElements(tree, el => el.props['data-v4-duration-pop'] === task.id).length, 1);

      // 229/false global Escape -> popover stays open
      dispatchWindowKey({ key: 'Escape', keyCode: 229, isComposing: false });
      tree = harness.render(props);
      assert.equal(findElements(tree, el => el.props['data-v4-duration-pop'] === task.id).length, 1, '229/false global Esc keeps duration popover open');

      // Start composing inside custom duration input
      const input = findElements(tree, el => el.type === 'input' && el.props['data-v4-duration-input'] === '')[0];
      const form = findElements(tree, el => el.type === 'form')[0];
      assert.ok(input && form);
      (input.props.onCompositionStart as () => void)();

      // Global Escape while composing (even 27/false) -> popover stays open
      dispatchWindowKey({ key: 'Escape', keyCode: 27, isComposing: false });
      tree = harness.render(props);
      assert.equal(findElements(tree, el => el.props['data-v4-duration-pop'] === task.id).length, 1, 'tracked composing keeps duration popover open on global Esc');

      // Composing Enter prevents default submit & form submit is blocked
      const compEnter = mkKeyEvent({ key: 'Enter', keyCode: 229, isComposing: true });
      (input.props.onKeyDown as (e: unknown) => void)(compEnter.event);
      assert.equal(compEnter.state().prevented, true);
      assert.equal(compEnter.state().stopped, true);
      (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
      assert.equal(committed.length, 0, 'does not submit duration while composing');

      // End composition -> normal global Escape closes popover
      (input.props.onCompositionEnd as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: '35분' } });
      dispatchWindowKey({ key: 'Escape', keyCode: 27, isComposing: false });
      tree = harness.render(props);
      assert.equal(findElements(tree, el => el.props['data-v4-duration-pop'] === task.id).length, 0, 'normal global Esc closes duration popover');
    } finally {
      harness.unmount();
    }
  });
});

test('9. TuLine 제목: 조합 중 Enter·막을 수 없는 개행은 compositionEnd에서 한 번만 나누고, blur는 나누지 않으며, 비조합 개행·Enter·붙여넣기는 분할한다', () => {
  const task = mkTask(newTaskId(), '개발기질문');
  const journal = new Map<string, { text: string }>();
  const journalWrites: string[] = [];
  const savedLines: string[] = [];
  const splitCalls: string[][] = [];
  const baseStore = makeMockStore({ tasks: [task] });
  const store = {
    ...baseStore,
    noteInput(id: string, entry: { text: string }) {
      journal.set(id, entry);
      journalWrites.push(entry.text);
    },
    endEdit(id: string) {
      const entry = journal.get(id);
      if (!entry) return;
      savedLines.push(...entry.text.replace(/\r\n?/g, '\n').split('\n'));
    },
  } as unknown as TuStore;

  const beforeInputListeners: Array<(e: InputEvent) => void> = [];
  const fakeArea = {
    value: '개발기질문',
    selectionStart: 3,
    selectionEnd: 3,
    scrollHeight: 24,
    style: { height: '' },
    focus() {},
    setSelectionRange(s: number, e: number) { this.selectionStart = s; this.selectionEnd = e; },
    setRangeText(replacement: string, start = this.selectionStart, end = this.selectionEnd, mode?: SelectionMode) {
      this.value = this.value.slice(0, start) + replacement + this.value.slice(end);
      if (mode === 'end') {
        const caret = start + replacement.length;
        this.selectionStart = caret; this.selectionEnd = caret;
      }
    },
    addEventListener(type: string, cb: (e: InputEvent) => void) {
      if (type === 'beforeinput') beforeInputListeners.push(cb);
    },
    removeEventListener(type: string, cb: (e: InputEvent) => void) {
      if (type !== 'beforeinput') return;
      const idx = beforeInputListeners.indexOf(cb);
      if (idx >= 0) beforeInputListeners.splice(idx, 1);
    },
  } as unknown as HTMLTextAreaElement;

  const oldCSS = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports: () => true } });
  const oldNode = (globalThis as { Node?: unknown }).Node;
  if (!oldNode) (globalThis as { Node?: unknown }).Node = class FakeNode {};

  const TuLineFn = (TuLine as unknown as { type: (p: Record<string, unknown>) => React.ReactNode }).type;
  const actions = {
    place: () => ({ do_unit: 'day' as const, do_date: TODAY, folder_id: null, parent_id: null, sort_key: 'm' }),
    editing: () => {},
    split: (_id: string, _field: HTMLTextAreaElement, parts: string[]) => { splitCalls.push(parts); },
    back: () => {},
    finish: () => {},
    menu: () => {},
    closeMemo: () => {},
  };

  withMockBrowserEnv({}, () => {
    const harness = createComponentHarness(TuLineFn, true, t => {
      const taEl = findElements(t, el => el.type === 'textarea' && el.props['data-tu-title'] === task.id)[0];
      if (taEl?.props.ref) (taEl.props.ref as { current: HTMLTextAreaElement | null }).current = fakeArea;
    });
    try {
      const tree = harness.render({ id: task.id, store, actions });
      const shell = tree as React.ReactElement<Record<string, unknown>>;
      const ta = findElements(tree, el => el.type === 'textarea' && el.props['data-tu-title'] === task.id)[0];
      assert.ok(ta, 'TuLine renders title textarea');
      assert.equal(beforeInputListeners.length, 1, 'TuLine attaches native beforeinput listener');

      // 1a. Cancelable Enter during composition -> prevented while composing, splits ONCE on compositionEnd
      (ta.props.onFocus as () => void)();
      (ta.props.onCompositionStart as () => void)();
      fakeArea.value = '개발기질문';
      fakeArea.selectionStart = fakeArea.selectionEnd = 3;
      let preventedComposing = false;
      beforeInputListeners[0]({
        inputType: 'insertLineBreak',
        isComposing: true,
        cancelable: true,
        preventDefault() { preventedComposing = true; },
      } as unknown as InputEvent);
      assert.equal(preventedComposing, true, 'cancelable composing Enter prevented');
      assert.equal(splitCalls.length, 0);
      fakeArea.value = '개발김질문';
      fakeArea.selectionStart = fakeArea.selectionEnd = 3;
      (ta.props.onCompositionEnd as (e: { currentTarget: HTMLTextAreaElement }) => void)({ currentTarget: fakeArea });
      assert.deepEqual(splitCalls, [['개발김', '질문']], 'cancelable composing Enter splits once on compositionEnd');

      // 1b. Two non-cancelable newlines during composition -> compositionEnd strips all newlines and splits ONCE
      (ta.props.onCompositionStart as () => void)();
      for (const value of ['개발기\n질문', '개발기\n\n질문']) {
        beforeInputListeners[0]({
          inputType: 'insertLineBreak',
          isComposing: true,
          cancelable: false,
          preventDefault() {},
        } as unknown as InputEvent);
        fakeArea.value = value;
        fakeArea.selectionStart = fakeArea.selectionEnd = value.indexOf('질문');
        (ta.props.onInput as (e: { currentTarget: HTMLTextAreaElement; nativeEvent: { isComposing: boolean } }) => void)({
          currentTarget: fakeArea,
          nativeEvent: { isComposing: true },
        });
      }
      fakeArea.value = '개발김\n\n질문';
      fakeArea.selectionStart = fakeArea.selectionEnd = 5;
      (ta.props.onCompositionEnd as (e: { currentTarget: HTMLTextAreaElement }) => void)({ currentTarget: fakeArea });
      assert.equal(splitCalls.length, 2, 'compositionEnd with two newlines splits exactly once');
      assert.deepEqual(splitCalls.at(-1), ['개발김', '질문']);
      assert.equal(fakeArea.value, '개발김질문', 'all newlines stripped on compositionEnd');
      assert.equal(fakeArea.selectionStart, 3);
      assert.ok(journalWrites.every(text => !/[\r\n]/.test(text)), 'journal never contains a newline');

      // 2. Two non-cancelable newlines during composition -> blur WITHOUT compositionEnd keeps single line, no split
      (ta.props.onCompositionStart as () => void)();
      for (const value of ['개발김\n질문', '개발김\n\n질문']) {
        beforeInputListeners[0]({
          inputType: 'insertLineBreak',
          isComposing: true,
          cancelable: false,
          preventDefault() {},
        } as unknown as InputEvent);
        fakeArea.value = value;
        fakeArea.selectionStart = fakeArea.selectionEnd = value.indexOf('질문');
        (ta.props.onInput as (e: { currentTarget: HTMLTextAreaElement; nativeEvent: { isComposing: boolean } }) => void)({
          currentTarget: fakeArea,
          nativeEvent: { isComposing: true },
        });
      }
      (shell.props.onBlur as (e: { relatedTarget: null }) => void)({ relatedTarget: null });
      assert.equal(splitCalls.length, 2, 'TuLine blur never splits');
      assert.ok(journalWrites.every(text => !/[\r\n]/.test(text)), 'journal never contains a newline after blur');
      assert.equal(fakeArea.value, '개발김질문', 'textarea cleaned to single line on blur');
      assert.deepEqual(savedLines, ['개발김질문'], 'endEdit persists one single-line title and creates no extra task');

      // 3a. Re-focus: non-composing Enter splits normally
      (ta.props.onFocus as () => void)();
      fakeArea.value = '개발김질문';
      fakeArea.selectionStart = fakeArea.selectionEnd = 3;
      const normalEnter = mkKeyEvent({ key: 'Enter', keyCode: 13, isComposing: false });
      (ta.props.onKeyDown as (e: unknown) => void)(normalEnter.event);
      assert.equal(normalEnter.state().prevented, true);
      assert.deepEqual(splitCalls.at(-1), ['개발김', '질문']);

      // 3b. Non-composing non-cancelable insertLineBreak + input newline splits at the newline position
      fakeArea.value = '개발김질문';
      fakeArea.selectionStart = fakeArea.selectionEnd = 3;
      beforeInputListeners[0]({
        inputType: 'insertLineBreak',
        isComposing: false,
        cancelable: false,
        preventDefault() {},
      } as unknown as InputEvent);
      fakeArea.value = '개발김\n질문';
      fakeArea.selectionStart = fakeArea.selectionEnd = 4;
      (ta.props.onInput as (e: { currentTarget: HTMLTextAreaElement; nativeEvent: { isComposing: boolean; inputType: string } }) => void)({
        currentTarget: fakeArea,
        nativeEvent: { isComposing: false, inputType: 'insertLineBreak' },
      });
      assert.equal(splitCalls.length, 4);
      assert.deepEqual(splitCalls.at(-1), ['개발김', '질문']);

      // 4. Multi-line paste via onPaste splits as before
      fakeArea.value = '';
      fakeArea.selectionStart = fakeArea.selectionEnd = 0;
      let pastePrevented = false;
      (ta.props.onPaste as (e: unknown) => void)({
        currentTarget: fakeArea,
        clipboardData: {
          types: ['text/plain'],
          getData: (type: string) => type === 'text/plain' ? '첫째\n둘째\n셋째' : '',
        },
        preventDefault() { pastePrevented = true; },
      });
      assert.equal(pastePrevented, true);
      assert.deepEqual(splitCalls.at(-1), ['첫째', '둘째', '셋째']);
    } finally {
      harness.unmount();
      if (oldCSS) Object.defineProperty(globalThis, 'CSS', oldCSS);
      else Reflect.deleteProperty(globalThis, 'CSS');
      if (!oldNode) Reflect.deleteProperty(globalThis, 'Node');
    }
  });
});
