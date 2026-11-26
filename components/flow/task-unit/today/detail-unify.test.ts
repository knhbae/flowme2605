import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { isTuApplyResult, isTuOp, type TuRequest } from '../../../../lib/flow/task-unit/model/wire';
import { createFromLine, draftFromLine, getDraft, occurrenceOf, remainingEnd } from '../../../../lib/flow/task-unit/repeat/commands';
import {
  buildOccurrenceCheckOp, buildOccurrenceEditOp, buildRepeatSplitOp, detailApplyNote,
} from '../../../../lib/flow/task-unit/repeat/edit-model';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore, type TuActiveStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { TaskDetail } = req('./TaskDetail') as typeof import('./TaskDetail');
const { RepeatDetail } = req('../repeat/RepeatDetail') as typeof import('../repeat/RepeatDetail');
const { RepeatOccurrenceRow } = req('../repeat/RepeatList') as typeof import('../repeat/RepeatList');
const { PreviewContext, SNACK_EVENT } = req('./preview-context') as typeof import('./preview-context');
const { TaskActionsProvider } = req('../actions/TaskActions') as typeof import('../actions/TaskActions');
const { occurrenceRecordOp, occurrenceView } = req('./record/record-model') as typeof import('./record/record-model');

const TODAY = '2026-11-26';
const DAY2 = '2026-11-27';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'detail-unify-20261126-synthetic';

const mkFolder = (id: string, title: string): TuFolder => ({
  id, parent_id: null, title, sort_key: 'J', color: null, icon: null, end_date: null,
  pinned: false, closed_on: null, source: null, seq: 1,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null, delete_batch: null, ext: {}, groups: {},
});

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: '19:00', memo: '운동 메모', status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: { place: '헬스장', goal: { target: 8, unit: '잔' } },
  seq: 3, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

const mkRec = (task_id: string, day: string, over: Partial<TuDayRecord> = {}): TuDayRecord => ({
  task_id, day, percent: 38, amount: 3, started_at: null, done_kind: null, moved_to: null,
  moved_unit: null, late_days: null, memo: null, do_time: null, done_subtask_ids: null, source: 'user',
  ext: {}, at_ms: CLOCK, device_id: 'device-1', deleted_at: null, seq: 2,
  created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z',
  ...over,
});

const mkRepeat = (over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: 'repeat-00000000-0000-4000-8000-000000000010',
  title: '물 마시기',
  memo: '아침부터 챙기기',
  folder_id: 'folder-00000000-0000-4000-8000-000000000001',
  time: '19:00',
  checklist: [
    { id: 'task-00000000-0000-4000-8000-000000000011', title: '물병 채우기' },
  ],
  rule: { freq: 'daily' },
  start_date: '2026-11-01',
  ends: { kind: 'none' },
  notify_off: false,
  stopped_on: null,
  prev_repeat_id: null,
  goal: { target: 8, unit: '잔' },
  seq: 5,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null,
  delete_batch: null,
  origin: null,
  ext: {},
  groups: {},
  ...over,
});

const mkOcc = (repeat: TuRepeat, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: repeat.id,
  day: TODAY,
  status: 'open',
  percent: 38,
  amount: 3,
  time: repeat.time,
  done_on: null,
  title_snapshot: repeat.title,
  done_item_ids: [],
  detached_task_id: null,
  memo: repeat.memo,
  ext: {},
  at_ms: CLOCK,
  device_id: 'device-1',
  seq: 7,
  created_at: TODAY + 'T09:00:00Z',
  updated_at: TODAY + 'T09:00:00Z',
  deleted_at: null,
  ...over,
});

function makeMockStore(params: {
  tasks?: TuTask[];
  records?: TuDayRecord[];
  repeats?: TuRepeat[];
  occurrences?: TuOccurrence[];
  folders?: TuFolder[];
}): TuStore & { committed: TuOp[][] } {
  const committed: TuOp[][] = [];
  const tasks = params.tasks ?? [];
  const records = params.records ?? [];
  const repeats = params.repeats ?? [];
  const occurrences = params.occurrences ?? [];
  const folders = params.folders ?? [];
  return {
    committed,
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => folders,
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: (id: string) => records.filter(r => r.task_id === id),
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getDayMemos: () => [],
    getConflicts: () => [],
    getHeld: () => [],
    subscribe: () => () => {},
    subscribeTask: () => () => {},
    subscribeStatus: () => () => {},
    commitOps: async (ops: readonly TuOp[]) => { committed.push([...ops]); },
  } as unknown as TuStore & { committed: TuOp[][] };
}

function extractLabels(html: string): string[] {
  return [...html.matchAll(/data-v4-detail-label="([^"]+)"/g)].map(m => m[1]);
}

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
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) findElements(el.props.children as React.ReactNode, pred, out);
  return out;
}

function renderTree<P>(Comp: (props: P) => React.ReactNode, props: P): React.ReactNode {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prev = internals?.H;
  const dispatcher = {
    useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useRef: (init: unknown) => ({ current: init }),
    useEffect: () => {},
    useLayoutEffect: () => {},
    useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
    useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
  };
  if (internals) internals.H = dispatcher;
  try {
    return Comp(props);
  } finally {
    if (internals) internals.H = prev;
  }
}

async function withFixture(
  work: (ctx: {
    store: TuActiveStore;
    backend: TuMemoryBackend;
    requests: TuRequest[];
    peerSend: (ops: TuOp[]) => void;
  }) => Promise<void>,
) {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const peer = newDeviceId();
  const store = await createTuStore({
    owner: OWNER,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async req => {
      requests.push(req);
      return backend.handle(OWNER, req);
    },
    wait: async () => {},
  });
  const peerSend = (ops: TuOp[]) => {
    const r = backend.handle(OWNER, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: 0,
        batchId: newBatchId(),
        deviceId: peer,
        commands: [{ cmdId: newCmdId(), ops }],
      },
    });
    assert.ok(isTuApplyResult(r) && r.ok);
    assert.equal(r.value.results[0].result, 'applied');
  };
  try {
    await work({ store, backend, requests, peerSend });
  } finally {
    store.close();
  }
}

test('1. 공통 칸 순서 스냅샷: 일반 자세히와 반복 자세히가 하나의 컴포넌트와 동일한 칸 순서를 따른다', () => {
  const folder = mkFolder('folder-00000000-0000-4000-8000-000000000001', '건강');
  const task = mkTask('task-00000000-0000-4000-8000-000000000001', '물 마시기', { folder_id: folder.id });
  const rec = mkRec(task.id, TODAY);
  const repeat = mkRepeat();
  const occ = mkOcc(repeat);
  const store = makeMockStore({ tasks: [task], records: [rec], repeats: [repeat], occurrences: [occ], folders: [folder] });

  const normalHtml = renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: true },
      React.createElement(TaskActionsProvider, {
        store,
        children: React.createElement(TaskDetail, {
          store,
          id: task.id,
          today: TODAY,
          backLabel: '오늘',
        }),
      })),
  );
  const repeatHtml = renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: true },
      React.createElement(RepeatDetail, {
        store,
        repeatId: repeat.id,
        day: TODAY,
        today: TODAY,
        backLabel: '오늘',
        close: () => {},
      })),
  );

  // Exact full snapshots for both kinds
  assert.deepEqual(extractLabels(normalHtml), [
    '체크',
    '오늘 진행 기록',
    '제목',
    '목표 / 기록 종류',
    '날짜·시간',
    '마감',
    '반복',
    '폴더',
    '장소',
    '하위 할 일',
    '메모',
    '알림',
    '지우기',
  ]);
  assert.deepEqual(extractLabels(repeatHtml), [
    '체크',
    '오늘 진행 기록',
    '제목',
    '목표 / 기록 종류',
    '날짜·시간',
    '반복 규칙',
    '끝',
    '폴더',
    '장소',
    '하위 할 일',
    '메모',
    '알림',
    '지우기',
  ]);

  // Shared core labels appear in identical order in both kinds
  const sharedSnapshot = [
    '체크', '오늘 진행 기록', '제목', '목표 / 기록 종류', '날짜·시간', '폴더', '장소', '하위 할 일', '메모', '알림', '지우기',
  ];
  const sharedSet = new Set(sharedSnapshot);
  assert.deepEqual(extractLabels(normalHtml).filter(l => sharedSet.has(l)), sharedSnapshot);
  assert.deepEqual(extractLabels(repeatHtml).filter(l => sharedSet.has(l)), sharedSnapshot);

  // Top repeat note & "이번 회차" badges on occurrence rows
  assert.equal(
    detailApplyNote(TODAY),
    '제목·목표·언제·어디·메모는 이 회차(11월 26일 목)부터 앞으로 모두에 적용돼요',
  );
  assert.ok(repeatHtml.includes('제목·목표·언제·어디·메모는 이 회차(11월 26일 목)부터 앞으로 모두에 적용돼요'));
  const scopeMatches = repeatHtml.match(/data-v4-occ-scope="">이번 회차</g) ?? [];
  assert.equal(scopeMatches.length, 2, '체크 and 오늘 진행 기록 each carry the 이번 회차 label on repeat');
  assert.ok(!normalHtml.includes('data-v4-occ-scope='), 'normal detail does not show 이번 회차 label');

  // Both kinds show identical GoalEditor + 오늘 진행 기록 value (3/8잔 + 기록 바꾸기)
  assert.ok(normalHtml.includes('3/8잔') && normalHtml.includes('기록 바꾸기'));
  assert.ok(repeatHtml.includes('3/8잔') && repeatHtml.includes('기록 바꾸기'));

  // RepeatDetail delegates directly to unified TaskDetail (one component)
  const repeatDetailSrc = fs.readFileSync(path.join(__dirname, '../repeat/RepeatDetail.tsx'), 'utf8');
  assert.ok(repeatDetailSrc.includes("import { TaskDetail } from '../today/TaskDetail'"));
  assert.ok(repeatDetailSrc.includes('<TaskDetail'));
});

test('2. 반복 회차 칸(체크·오늘 진행 기록·하위 체크)은 occ.put(base 포함), 앞으로 칸(목표 포함)은 repeat.split(base 포함)을 생성한다', async () => {
  await withFixture(async ({ store, requests }) => {
    const folderId = newFolderId();
    await store.putFolder(folderId, '건강', 'J');
    const tid = newTaskId();
    const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '19:00', sort_key: 'J', folder_id: folderId, parent_id: null };
    await createFromLine(store, tid, {
      ...draftFromLine(store, tid, '물 마시기', place, TODAY),
      checklist: [{ id: newTaskId(), title: '물병 채우기' }],
    });
    await store.flush();
    const repeat = store.getRepeats()[0];
    requests.length = 0;

    // (A) Occurrence-scoped check toggle -> occ.put with base, never splits repeat
    const checkOp = buildOccurrenceCheckOp(repeat, TODAY, true, TODAY);
    assert.equal(checkOp.kind, 'occ.put');
    assert.equal(checkOp.base, 0);
    assert.equal(isTuOp(checkOp), true);
    await store.commitOps([checkOp]);
    await store.flush();
    assert.equal(occurrenceOf(store, repeat.id, TODAY)?.status, 'done');
    assert.equal(store.getRepeats().length, 1, 'occurrence check never splits repeat');

    // Undo restores open/removed occurrence
    await store.undo({ firstOpId: checkOp.opId });
    await store.flush();
    assert.equal(occurrenceOf(store, repeat.id, TODAY), undefined);

    // (B) Forward-scoped save with new goal (8잔), title, folder, memo -> single repeat.split with base
    const live = store.getRepeats().find(r => r.id === repeat.id)!;
    const splitOp = buildRepeatSplitOp(live, TODAY, {
      ...getDraft(live),
      title: '물 8잔 마시기',
      goal: { target: 8, unit: '잔' },
      memo: '매일 2L',
      start_date: TODAY,
      ends: remainingEnd(live, TODAY),
    }, live.seq);
    assert.equal(splitOp.kind, 'repeat.split');
    assert.equal(splitOp.base, live.seq);
    assert.deepEqual(splitOp.row.goal, { target: 8, unit: '잔' });
    assert.equal(isTuOp(splitOp), true);
    await store.commitOps([splitOp]);
    await store.flush();

    const nextSeries = store.getRepeats().find(r => r.prev_repeat_id === repeat.id)!;
    assert.ok(nextSeries);
    assert.equal(nextSeries.title, '물 8잔 마시기');
    assert.deepEqual(nextSeries.goal, { target: 8, unit: '잔' });
    assert.equal(nextSeries.memo, '매일 2L');

    // Tomorrow inherits the new goal & title
    const tomorrow = projectRepeats(store.getRepeats(), store.getOccurrences(), DAY2, DAY2, TODAY)[0];
    assert.equal(tomorrow.title, '물 8잔 마시기');
    assert.deepEqual(tomorrow.repeat.goal, { target: 8, unit: '잔' });

    // (C) Occurrence-scoped progress record on goal repeat -> occ.put with base & add/amount
    const occView = occurrenceView(nextSeries, occurrenceOf(store, nextSeries.id, TODAY), 'day');
    const recOp = occurrenceRecordOp(
      nextSeries,
      occurrenceOf(store, nextSeries.id, TODAY),
      TODAY,
      occView,
      { kind: 'set', result: { amount: 3, done: false }, from: 0, base: 0 },
      TODAY,
    )!;
    assert.equal(recOp.kind, 'occ.put');
    assert.equal(recOp.base, 0);
    assert.equal(isTuOp(recOp), true);
    await store.commitOps([recOp]);
    await store.flush();
    assert.equal(occurrenceOf(store, nextSeries.id, TODAY)?.amount, 3);

    // (D) Clicking UI buttons in unified TaskDetail(kind='repeat'):
    //     - 체크 button commits occ.put with observed base + undo snackbar (never repeat.split)
    //     - 저장 button commits repeat.split with base + undo snackbar
    const snacks: Array<{ text: string; undo?: { firstOpId: string } }> = [];
    const prevWin = (globalThis as { window?: unknown }).window;
    const prevCE = (globalThis as { CustomEvent?: unknown }).CustomEvent;
    class FakeCustomEvent<T = unknown> {
      type: string;
      detail: T;
      constructor(type: string, init?: { detail?: T }) {
        this.type = type;
        this.detail = init?.detail as T;
      }
    }
    (globalThis as { CustomEvent?: unknown }).CustomEvent = FakeCustomEvent;
    (globalThis as { window?: unknown }).window = {
      dispatchEvent: (ev: { type?: string; detail?: { text: string; undo?: { firstOpId: string } } }) => {
        if (ev.type === SNACK_EVENT && ev.detail) snacks.push(ev.detail);
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    try {
      const mockStore = makeMockStore({
        repeats: [nextSeries],
        occurrences: [occurrenceOf(store, nextSeries.id, TODAY)!],
        folders: [mkFolder(folderId, '건강')],
      });
      const tree = renderTree(TaskDetail, {
        kind: 'repeat',
        store: mockStore,
        repeatId: nextSeries.id,
        day: TODAY,
        today: TODAY,
        backLabel: '오늘',
        close: () => {},
      });

      const occCheckBtn = findElements(tree, el => el.type === 'button' && 'data-v4-occ-check' in el.props)[0];
      assert.ok(occCheckBtn, 'unified repeat detail renders occurrence check button');
      await (occCheckBtn.props.onClick as () => Promise<void>)();
      assert.equal(mockStore.committed.length, 1);
      assert.equal(mockStore.committed[0][0].kind, 'occ.put');
      assert.equal(
        mockStore.committed[0][0].kind === 'occ.put' ? mockStore.committed[0][0].base : -1,
        occurrenceOf(store, nextSeries.id, TODAY)!.seq,
      );
      assert.ok(snacks.at(-1)?.undo?.firstOpId, 'occurrence check emits undo snackbar');

      const saveBtn = findElements(tree, el => el.type === 'button' && 'data-v4-repeat-save' in el.props)[0];
      assert.ok(saveBtn, 'unified repeat detail renders forward save button');
      await (saveBtn.props.onClick as () => Promise<void>)();
      assert.equal(mockStore.committed.length, 2);
      const splitSent = mockStore.committed[1][0];
      assert.equal(splitSent.kind, 'repeat.split');
      assert.equal(splitSent.kind === 'repeat.split' ? splitSent.base : -1, nextSeries.seq);
      assert.deepEqual(splitSent.kind === 'repeat.split' ? splitSent.row.goal : null, { target: 8, unit: '잔' });
      assert.ok(snacks.at(-1)?.undo?.firstOpId, 'forward save emits undo snackbar');
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevCE === undefined) delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
      else (globalThis as { CustomEvent?: unknown }).CustomEvent = prevCE;
    }

    // (E) Checklist item occurrence check -> occ.put with item & base
    const itemId = nextSeries.checklist[0].id;
    const itemOp = buildOccurrenceEditOp(
      nextSeries,
      TODAY,
      { item: { id: itemId, done: true }, done_on: TODAY },
      occurrenceOf(store, nextSeries.id, TODAY),
    );
    assert.equal(itemOp.kind, 'occ.put');
    assert.equal(isTuOp(itemOp), true);
    await store.commitOps([itemOp]);
    await store.flush();
    assert.deepEqual(occurrenceOf(store, nextSeries.id, TODAY)?.done_item_ids, [itemId]);
  });
});

test('3. 반복 추가 값(장소·비용·준비물·걸리는 시간): 활성 편집 가능, 아직 지원하지 않아요 제거, 회차 덮어쓰기가 반복 틀로 번지지 않음', async () => {
  const folder = mkFolder('folder-00000000-0000-4000-8000-000000000001', '건강');
  const task = mkTask('task-00000000-0000-4000-8000-000000000001', '운동', {
    folder_id: folder.id,
    own_values: { place: '헬스장', cost: '1만원' },
  });
  const repeat = mkRepeat({ own_values: { place: '헬스장', cost: '1만원', duration: '1시간' } });
  const occWithOverride = mkOcc(repeat, { ext: { own_values: { place: '한강 공원', duration: '45분' } } });
  const store = makeMockStore({ tasks: [task], repeats: [repeat], occurrences: [occWithOverride], folders: [folder] });

  const normalHtml = renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: true },
      React.createElement(TaskActionsProvider, {
        store,
        children: React.createElement(TaskDetail, {
          store,
          id: task.id,
          today: TODAY,
          backLabel: '오늘',
        }),
      })),
  );
  const repeatHtml = renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: true },
      React.createElement(RepeatDetail, {
        store,
        repeatId: repeat.id,
        day: TODAY,
        today: TODAY,
        backLabel: '오늘',
        close: () => {},
      })),
  );

  // Normal task keeps editable 장소 + extra fields (비용, + 준비물, + 걸리는 시간)
  assert.ok(normalHtml.includes('data-v4-extra="장소"') && normalHtml.includes('헬스장'));
  assert.ok(normalHtml.includes('data-v4-extra="비용"') && normalHtml.includes('1만원'));
  assert.ok(normalHtml.includes('+ 준비물') && normalHtml.includes('+ 걸리는 시간'));

  // Repeat forward detail shows template own_values (never occurrence override) and removes the unsupported note
  assert.ok(!repeatHtml.includes('data-v4-unsupported="place"'));
  assert.ok(!repeatHtml.includes('아직 지원하지 않아요'));
  assert.ok(repeatHtml.includes('data-v4-extra="장소"') && repeatHtml.includes('헬스장'), 'repeat detail edits template place, not occurrence override');
  assert.ok(!repeatHtml.includes('한강 공원'), 'occurrence-only place override stays scoped to occurrence');
  assert.ok(repeatHtml.includes('data-v4-extra="비용"') && repeatHtml.includes('1만원'));
  assert.ok(repeatHtml.includes('data-v4-extra="걸리는 시간"') && repeatHtml.includes('1시간'));
  assert.ok(repeatHtml.includes('data-v4-addf=""') && repeatHtml.includes('+ 준비물'));

  // P1-5 repro: saving repeat detail on a day with occurrence overrides (place/duration) must NOT leak overrides into repeat.split or tomorrow
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevCE = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  (globalThis as { CustomEvent?: unknown }).CustomEvent = class { constructor(public type: string, public init?: unknown) {} };
  (globalThis as { window?: unknown }).window = { dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {} };
  try {
    const tree = renderTree(TaskDetail, {
      kind: 'repeat',
      store,
      repeatId: repeat.id,
      day: TODAY,
      today: TODAY,
      backLabel: '오늘',
      close: () => {},
    });
    const saveBtn = findElements(tree, el => el.type === 'button' && 'data-v4-repeat-save' in el.props)[0];
    assert.ok(saveBtn);
    await (saveBtn.props.onClick as () => Promise<void>)();
    assert.equal(store.committed.length, 1);
    const split = store.committed[0][0];
    assert.equal(split.kind, 'repeat.split');
    assert.equal(split.kind === 'repeat.split' ? split.base : -1, repeat.seq);
    assert.deepEqual(
      split.kind === 'repeat.split' ? split.row.own_values : null,
      { place: '헬스장', cost: '1만원', duration: '1시간' },
      'repeat.split keeps only template own_values and never leaks occurrence override',
    );
    assert.equal(isTuOp(split), true);

    // End-to-end check against real memory backend: tomorrow projection keeps template values
    await withFixture(async ({ store: liveStore }) => {
      const tid = newTaskId();
      const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '19:00', sort_key: 'J', folder_id: null, parent_id: null };
      await createFromLine(liveStore, tid, {
        ...draftFromLine(liveStore, tid, '달리기', place, TODAY),
        own_values: { place: '헬스장', cost: '1만원', duration: '1시간' },
      });
      await liveStore.flush();
      const liveRep = liveStore.getRepeats()[0];
      await liveStore.commitOps([{
        kind: 'occ.put', id: liveRep.id, opId: newOpId(), at: CLOCK, base: 0, day: TODAY,
        value: { own_values: { place: '한강 공원', duration: '45분' } },
      }]);
      await liveStore.flush();

      const liveTree = renderTree(TaskDetail, {
        kind: 'repeat',
        store: liveStore,
        repeatId: liveRep.id,
        day: TODAY,
        today: TODAY,
        backLabel: '오늘',
        close: () => {},
      });
      const liveSave = findElements(liveTree, el => el.type === 'button' && 'data-v4-repeat-save' in el.props)[0];
      assert.ok(liveSave);
      await (liveSave.props.onClick as () => Promise<void>)();
      await liveStore.flush();

      const splitRep = liveStore.getRepeats().find(r => r.prev_repeat_id === liveRep.id)!;
      assert.deepEqual(splitRep.own_values, { place: '헬스장', cost: '1만원', duration: '1시간' });
      const tomorrow = projectRepeats(liveStore.getRepeats(), liveStore.getOccurrences(), DAY2, DAY2, TODAY)[0];
      assert.deepEqual(tomorrow.repeat.own_values, { place: '헬스장', cost: '1만원', duration: '1시간' });
    });
  } finally {
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
    if (prevCE === undefined) delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
    else (globalThis as { CustomEvent?: unknown }).CustomEvent = prevCE;
  }
});

test('4. 비미리보기(non-preview) 계정은 기존 화면과 동작을 그대로 유지한다', () => {
  const repeat = mkRepeat({ title: '운동 30분', time: '19:00', goal: { target: 30, unit: '분' } });
  const occ = mkOcc(repeat, { title_snapshot: '운동 40분', amount: 10 });
  const store = makeMockStore({ repeats: [repeat], occurrences: [occ] });

  // Non-preview (default PreviewContext = false): legacy RepeatOccurrenceRow stays completely unchanged
  const legacyHtml = renderToStaticMarkup(
    React.createElement(RepeatOccurrenceRow, {
      store,
      repeat,
      day: TODAY,
      occurrence: occ,
      today: TODAY,
    }),
  );
  assert.ok(!legacyHtml.includes('data-v4-repeat-row='), 'non-preview does not render RepeatRowV4');
  assert.ok(!legacyHtml.includes('data-v4-detail-page='), 'non-preview does not render unified detail');
  assert.ok(legacyHtml.includes('>운동 40분</button>'), 'non-preview keeps legacy title dialog trigger');
  assert.ok(legacyHtml.includes('>19:00</button>'), 'non-preview keeps legacy time dialog trigger');

  // Verify TuToday keeps preview-only lazy gate around TaskDetail & RepeatDetail
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(tuTodaySrc.includes("TaskDetail = v4Part('TaskDetail')"));
  assert.ok(tuTodaySrc.includes("RepeatDetail = v4Part('RepeatDetail')"));
  assert.ok(tuTodaySrc.includes('preview && !wide && actions.detail && <TaskDetail'));
  assert.ok(tuTodaySrc.includes('preview && !wide && !actions.detail && repeatDetail && <RepeatDetail'));
  assert.ok(tuTodaySrc.includes('return props.preview?<PreviewContext.Provider value={true}>'));
});

test('5. base 버전·충돌(exists)·목표 해제(체크 복귀)·되돌리기 규칙이 통일 자세히에서도 그대로 유지된다', async () => {
  await withFixture(async ({ store, peerSend }) => {
    const tid = newTaskId();
    const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '09:00', sort_key: 'J', folder_id: null, parent_id: null };
    await createFromLine(store, tid, { ...draftFromLine(store, tid, '독서', place, TODAY), goal: { target: 30, unit: '분' } });
    await store.flush();
    const repeat = store.getRepeats()[0];
    assert.deepEqual(repeat.goal, { target: 30, unit: '분' });

    // (A) Forward goal removal (목표 -> 체크): repeat.split omits goal, clearing goal from TODAY onward, undo restores goal
    const clearGoalOp = buildRepeatSplitOp(repeat, TODAY, {
      title: repeat.title,
      rule: repeat.rule,
      ends: remainingEnd(repeat, TODAY),
      start_date: TODAY,
      time: repeat.time,
      folder_id: repeat.folder_id,
      memo: repeat.memo,
      notify_off: repeat.notify_off,
      checklist: repeat.checklist,
    }, repeat.seq);
    assert.equal(clearGoalOp.kind, 'repeat.split');
    assert.equal(clearGoalOp.base, repeat.seq);
    assert.equal(clearGoalOp.row.goal, undefined);
    assert.equal(isTuOp(clearGoalOp), true);

    await store.commitOps([clearGoalOp]);
    await store.flush();
    const cleared = store.getRepeats().find(r => r.prev_repeat_id === repeat.id)!;
    assert.equal(cleared.goal ?? null, null, 'goal cleared on new split series');

    await store.undo({ firstOpId: clearGoalOp.opId });
    await store.flush();
    assert.deepEqual(store.getRepeats().find(r => r.id === repeat.id)?.goal, { target: 30, unit: '분' });

    // (B) Stale base on repeat.split when another device edited repeat -> held with exists, server state preserved
    const live = store.getRepeats().find(r => r.id === repeat.id)!;
    const staleBase = live.seq;
    peerSend([{ id: live.id, opId: newOpId(), at: CLOCK + 1000, kind: 'repeat.stop', base: staleBase, day: DAY2 }]);

    const staleSplit = buildRepeatSplitOp(live, TODAY, {
      ...getDraft(live),
      title: '충돌 제목',
      start_date: TODAY,
      ends: remainingEnd(live, TODAY),
    }, staleBase);
    await store.commitOps([staleSplit]);
    await store.flush();
    assert.equal(store.getHeld().length, 1);
    assert.equal(store.getHeld()[0].reason, 'exists');
    assert.equal(store.getRepeats().find(r => r.id === live.id)?.stopped_on, DAY2);
  });
});
