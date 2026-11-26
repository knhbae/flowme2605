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
const {
  createDetailAutosave, DETAIL_AUTOSAVE_MS, drainStagedDetailOps, readStagedDetailOps, subscribePageHideFlush,
} = req('./detail-autosave') as typeof import('./detail-autosave');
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
    own_values: { place: '헬스장', cost: '1만원', supplies: '물통', duration: '30분' },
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

  // Normal task keeps editable 장소 + 비용·준비물·걸리는 시간 in exact order
  assert.ok(normalHtml.includes('data-v4-extra="장소"') && normalHtml.includes('헬스장'));
  assert.ok(normalHtml.includes('data-v4-extra="비용"') && normalHtml.includes('1만원'));
  assert.ok(normalHtml.includes('data-v4-extra="준비물"') && normalHtml.includes('물통'));
  assert.ok(normalHtml.includes('data-v4-extra="걸리는 시간"') && normalHtml.includes('30분'));

  // Repeat forward detail shows template own_values (never occurrence override) and removes the unsupported note
  assert.ok(!repeatHtml.includes('data-v4-unsupported="place"'));
  assert.ok(!repeatHtml.includes('아직 지원하지 않아요'));
  assert.ok(repeatHtml.includes('data-v4-extra="장소"') && repeatHtml.includes('헬스장'), 'repeat detail edits template place, not occurrence override');
  assert.ok(!repeatHtml.includes('한강 공원'), 'occurrence-only place override stays scoped to occurrence');
  assert.ok(repeatHtml.includes('data-v4-extra="비용"') && repeatHtml.includes('1만원'));
  assert.ok(repeatHtml.includes('data-v4-extra="걸리는 시간"') && repeatHtml.includes('1시간'));
  assert.ok(repeatHtml.includes('data-v4-addf=""') && repeatHtml.includes('+ 준비물'));

  // Row order of extra fields (plus surrounding anchors) matches normal detail
  const normalAnchorOrder = ['폴더', '장소', '하위 할 일', '메모', '알림', '비용', '준비물', '걸리는 시간', '지우기'];
  assert.deepEqual(extractLabels(normalHtml).filter(l => new Set(normalAnchorOrder).has(l)), normalAnchorOrder);
  const repeatAnchorOrder = ['폴더', '장소', '하위 할 일', '메모', '알림', '비용', '걸리는 시간', '지우기'];
  assert.deepEqual(extractLabels(repeatHtml).filter(l => new Set(repeatAnchorOrder).has(l)), repeatAnchorOrder);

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

test('6. 한글 IME 조합 종료·입력 디바운스(~600ms)·pagehide/visibilitychange 플러시 저장(조합 중 저장 금지), 일반·반복 모든 텍스트 칸', async () => {
  // (A) Pure autosave state machine: never saves mid-composition; saves after ~600ms on compositionend/input and on pagehide/visibilitychange
  assert.equal(DETAIL_AUTOSAVE_MS, 600);
  const scheduled: Array<{ id: number; ms: number; fn: () => void; cleared: boolean }> = [];
  const saved: Array<{ value: string; reason: string }> = [];
  let nextTimerId = 1;
  const ctrl = createDetailAutosave<string>({
    delayMs: DETAIL_AUTOSAVE_MS,
    save: (value, meta) => { saved.push({ value, reason: meta.reason }); },
    setTimer: (fn, ms) => {
      const entry = { id: nextTimerId++, ms, fn, cleared: false };
      scheduled.push(entry);
      return entry.id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: id => {
      const found = scheduled.find(t => t.id === (id as unknown as number));
      if (found) found.cleared = true;
    },
  });

  // Mid-composition: input, flush, blur must NEVER save
  ctrl.onCompositionStart();
  ctrl.onInput('제목 ㅎ', true);
  ctrl.onInput('제목 한', true);
  assert.equal(scheduled.filter(t => !t.cleared).length, 0, 'no timer scheduled mid-composition');
  assert.equal(ctrl.flush('hide'), false, 'pagehide/visibilitychange flush does not save mid-composition');
  assert.equal(saved.length, 0);

  // Composition ends while still focused -> schedules 0ms save, saves when timer fires
  ctrl.onCompositionEnd('제목 한글');
  const activeAfterEnd = scheduled.filter(t => !t.cleared);
  assert.equal(activeAfterEnd.length, 1);
  assert.equal(activeAfterEnd[0].ms, 0, 'compositionend schedules save at 0 ms');
  assert.equal(saved.length, 0);
  activeAfterEnd[0].cleared = true;
  activeAfterEnd[0].fn();
  assert.deepEqual(saved, [{ value: '제목 한글', reason: 'composition' }]);

  // Plain typing keeps 600ms debounce, and pagehide/visibilitychange/beforeunload flush immediately
  ctrl.onInput('제목 한글!', false);
  const activeAfterPlain = scheduled.filter(t => !t.cleared);
  assert.equal(activeAfterPlain.length, 1);
  assert.equal(activeAfterPlain[0].ms, 600, 'plain typing keeps 600 ms debounce');
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  const winListeners = new Map<string, Set<() => void>>();
  const docListeners = new Map<string, Set<() => void>>();
  let visState = 'visible';
  (globalThis as { window?: unknown }).window = {
    addEventListener: (ev: string, fn: () => void) => {
      if (!winListeners.has(ev)) winListeners.set(ev, new Set());
      winListeners.get(ev)!.add(fn);
    },
    removeEventListener: (ev: string, fn: () => void) => { winListeners.get(ev)?.delete(fn); },
  };
  (globalThis as { document?: unknown }).document = {
    get visibilityState() { return visState; },
    addEventListener: (ev: string, fn: () => void) => {
      if (!docListeners.has(ev)) docListeners.set(ev, new Set());
      docListeners.get(ev)!.add(fn);
    },
    removeEventListener: (ev: string, fn: () => void) => { docListeners.get(ev)?.delete(fn); },
  };
  const offHide = subscribePageHideFlush(() => { ctrl.flush('hide'); });
  try {
    // Visible visibilitychange does nothing
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    assert.equal(saved.length, 1);
    // Hidden visibilitychange flushes immediately
    visState = 'hidden';
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    assert.deepEqual(saved.at(-1), { value: '제목 한글!', reason: 'hide' });

    // Another input flushed via pagehide
    visState = 'visible';
    ctrl.onInput('제목 한글!!', false);
    for (const fn of winListeners.get('pagehide') ?? []) fn();
    assert.deepEqual(saved.at(-1), { value: '제목 한글!!', reason: 'hide' });

    // Another input flushed via beforeunload
    ctrl.onInput('제목 한글!!!', false);
    for (const fn of winListeners.get('beforeunload') ?? []) fn();
    assert.deepEqual(saved.at(-1), { value: '제목 한글!!!', reason: 'hide' });
  } finally {
    offHide();
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }

  // (B) Integrated TaskDetail: normal task title & extra (장소) IME compositionend -> debounced save & pagehide flush with edit-start base
  await withFixture(async ({ store, requests }) => {
    const tid = newTaskId();
    await store.putTask(tid, { title: 'QA 일반 자세히 할 일', sort_key: 'J', do_unit: 'day', do_date: TODAY });
    await store.flush();
    const editStartSeq = store.getTask(tid)!.seq;
    assert.ok(editStartSeq > 0);
    requests.length = 0;

    const winEv = new Map<string, Set<() => void>>();
    const docEv = new Map<string, Set<() => void>>();
    const savedWin = (globalThis as { window?: unknown }).window;
    const savedDoc = (globalThis as { document?: unknown }).document;
    const cleanups: Array<() => void> = [];
    (globalThis as { window?: unknown }).window = {
      addEventListener: (ev: string, fn: () => void) => {
        if (!winEv.has(ev)) winEv.set(ev, new Set());
        winEv.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => { winEv.get(ev)?.delete(fn); },
      dispatchEvent: () => {},
    };
    (globalThis as { document?: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: (ev: string, fn: () => void) => {
        if (!docEv.has(ev)) docEv.set(ev, new Set());
        docEv.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => { docEv.get(ev)?.delete(fn); },
    };

    const internals = (React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
    }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevH = internals?.H;
    const stateSlots: unknown[] = [];
    const refSlots: Array<{ current: unknown }> = [];
    let stateIdx = 0;
    let refIdx = 0;
    const renderStateful = <P,>(Comp: (props: P) => React.ReactNode, props: P, runEffects = false): React.ReactNode => {
      stateIdx = 0;
      refIdx = 0;
      const pendingEffects: Array<() => void | (() => void)> = [];
      if (internals) {
        internals.H = {
          useState: (init: unknown) => {
            const i = stateIdx++;
            if (!(i in stateSlots)) stateSlots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
            return [stateSlots[i], (v: unknown) => {
              stateSlots[i] = typeof v === 'function' ? (v as (prev: unknown) => unknown)(stateSlots[i]) : v;
            }];
          },
          useMemo: (fn: () => unknown) => fn(),
          useCallback: (fn: unknown) => fn,
          useRef: (init: unknown) => {
            const i = refIdx++;
            if (!(i in refSlots)) refSlots[i] = { current: init };
            return refSlots[i];
          },
          useEffect: (fn: () => void | (() => void)) => { if (runEffects) pendingEffects.push(fn); },
          useLayoutEffect: () => {},
          useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
          useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
        };
      }
      const out = Comp(props);
      for (const eff of pendingEffects) {
        const c = eff();
        if (typeof c === 'function') cleanups.push(c);
      }
      return out;
    };

    try {
      const tree = renderStateful(TaskDetail, { store, id: tid, today: TODAY, backLabel: '오늘' }, true);
      const titleInput = findElements(tree, el => el.type === 'input' && el.props['aria-label'] === '제목')[0];
      assert.ok(titleInput, 'normal detail renders title input');

      // Focus -> compositionStart -> mid-composition change -> pagehide must NOT save mid-composition
      (titleInput.props.onFocus as () => void)();
      (titleInput.props.onCompositionStart as () => void)();
      (titleInput.props.onChange as (e: unknown) => void)({
        target: { value: 'QA 일반 자세히 할 일 한' },
        nativeEvent: { isComposing: true },
      });
      for (const fn of winEv.get('pagehide') ?? []) fn();
      await store.flush();
      assert.equal(store.getTask(tid)!.title, 'QA 일반 자세히 할 일', 'never saves mid-composition');

      // Composition ends while still focused -> pagehide flushes immediately with edit-start base
      (titleInput.props.onCompositionEnd as (e: unknown) => void)({
        currentTarget: { value: 'QA 일반 자세히 할 일 한글' },
      });
      for (const fn of winEv.get('pagehide') ?? []) fn();
      await new Promise(r => setTimeout(r, 20));
      await store.flush();
      assert.equal(store.getTask(tid)!.title, 'QA 일반 자세히 할 일 한글', 'finished Korean title survives pagehide while still focused');

      // Debounce (~600ms) while still focused also saves without blur or Enter, carrying edit-start base
      (titleInput.props.onChange as (e: unknown) => void)({
        target: { value: 'QA 일반 자세히 할 일 한글2' },
        nativeEvent: { isComposing: false },
      });
      assert.equal(store.getTask(tid)!.title, 'QA 일반 자세히 할 일 한글', 'debounced before 600ms');
      await new Promise(r => setTimeout(r, DETAIL_AUTOSAVE_MS + 80));
      await store.flush();
      assert.equal(store.getTask(tid)!.title, 'QA 일반 자세히 할 일 한글2', 'debounced save commits while still focused');

      // Verify edit-start base was sent on the committed task.set title ops
      const titleOps = requests
        .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
        .flatMap(r => r.batch.commands.flatMap(c => c.ops))
        .filter((op): op is Extract<TuOp, { kind: 'task.set'; group: 'title' }> => op.kind === 'task.set' && op.group === 'title');
      assert.ok(titleOps.length >= 2);
      assert.equal(titleOps[0].base, editStartSeq, 'pagehide title save carries edit-start base');
      assert.equal(titleOps[1].base, editStartSeq, 'debounced title save carries edit-start base');

      // Also verify ExtraRow (장소) in editing mode: never saves mid-composition, saves on compositionend + pagehide/debounce with edit-start base
      const placeBase = store.getTask(tid)!.seq;
      const placeRowInitial = findElements(tree, el => typeof el.type === 'function' && el.props.detailRow === 'place')[0];
      assert.ok(placeRowInitial, 'normal detail renders 장소 ExtraRow');
      (placeRowInitial.props.setEditing as (on: boolean) => void)(true);
      const treeEditingPlace = renderStateful(TaskDetail, { store, id: tid, today: TODAY, backLabel: '오늘' }, false);
      const extraRowEl = findElements(treeEditingPlace, el => typeof el.type === 'function' && el.props.detailRow === 'place')[0];
      assert.ok(extraRowEl && extraRowEl.props.editing === true, '장소 enters editing state');
      const extraState: unknown[] = [];
      const extraRefs: Array<{ current: unknown }> = [];
      const extraEffects: Array<() => void | (() => void)> = [];
      const prevDispatch = internals?.H;
      if (internals) {
        let es = 0;
        let er = 0;
        internals.H = {
          useState: (init: unknown) => {
            const i = es++;
            if (!(i in extraState)) extraState[i] = typeof init === 'function' ? (init as () => unknown)() : init;
            return [extraState[i], (v: unknown) => { extraState[i] = v; }];
          },
          useMemo: (fn: () => unknown) => fn(),
          useCallback: (fn: unknown) => fn,
          useRef: (init: unknown) => {
            const i = er++;
            if (!(i in extraRefs)) extraRefs[i] = { current: init };
            return extraRefs[i];
          },
          useEffect: (fn: () => void | (() => void)) => { extraEffects.push(fn); },
          useLayoutEffect: () => {},
          useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
          useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
        };
      }
      const extraTree = (extraRowEl.type as (p: Record<string, unknown>) => React.ReactNode)(extraRowEl.props);
      for (const eff of extraEffects) {
        const c = eff();
        if (typeof c === 'function') cleanups.push(c);
      }
      if (internals) internals.H = prevDispatch;
      const placeInput = findElements(extraTree, el => el.type === 'input' && el.props['aria-label'] === '장소')[0];
      assert.ok(placeInput, 'ExtraRow renders 장소 input');
      (placeInput.props.onFocus as () => void)();
      (placeInput.props.onCompositionStart as () => void)();
      (placeInput.props.onChange as (e: unknown) => void)({ target: { value: '회의' }, nativeEvent: { isComposing: true } });
      for (const fn of winEv.get('pagehide') ?? []) fn();
      await store.flush();
      assert.equal((store.getTask(tid)!.own_values as { place?: string } | null)?.place, undefined, 'extra never saves mid-composition');
      (placeInput.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '회의실' } });
      await new Promise(r => setTimeout(r, DETAIL_AUTOSAVE_MS + 80));
      await store.flush();
      assert.equal((store.getTask(tid)!.own_values as { place?: string } | null)?.place, '회의실', 'extra saves after compositionend debounce while focused');
      const extraOps = requests
        .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
        .flatMap(r => r.batch.commands.flatMap(c => c.ops))
        .filter((op): op is Extract<TuOp, { kind: 'task.set'; group: 'extra' }> => op.kind === 'task.set' && op.group === 'extra');
      assert.ok(extraOps.length >= 1);
      assert.equal(extraOps[0].base, placeBase, 'extra debounced save carries edit-start base');
    } finally {
      for (const c of cleanups) c();
      if (internals) internals.H = prevH;
      if (savedWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = savedWin;
      if (savedDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = savedDoc;
    }
  });

  // (C) Integrated TaskDetail(kind='repeat'): forward text fields (제목/메모) save via repeat.split debounced & on pagehide, never mid-composition
  await withFixture(async ({ store }) => {
    const tid = newTaskId();
    const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '09:00', sort_key: 'J', folder_id: null, parent_id: null };
    await createFromLine(store, tid, draftFromLine(store, tid, '반복 원래 제목', place, TODAY));
    await store.flush();
    const origRepeat = store.getRepeats()[0];

    const winEv = new Map<string, Set<() => void>>();
    const docEv = new Map<string, Set<() => void>>();
    const savedWin = (globalThis as { window?: unknown }).window;
    const savedDoc = (globalThis as { document?: unknown }).document;
    const cleanups: Array<() => void> = [];
    (globalThis as { window?: unknown }).window = {
      addEventListener: (ev: string, fn: () => void) => {
        if (!winEv.has(ev)) winEv.set(ev, new Set());
        winEv.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => { winEv.get(ev)?.delete(fn); },
      dispatchEvent: () => {},
    };
    (globalThis as { document?: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: (ev: string, fn: () => void) => {
        if (!docEv.has(ev)) docEv.set(ev, new Set());
        docEv.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => { docEv.get(ev)?.delete(fn); },
    };

    const internals = (React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
    }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevH = internals?.H;
    const stateSlots: unknown[] = [];
    const refSlots: Array<{ current: unknown }> = [];
    let stateIdx = 0;
    let refIdx = 0;
    const renderStateful = <P,>(Comp: (props: P) => React.ReactNode, props: P, runEffects = false): React.ReactNode => {
      stateIdx = 0;
      refIdx = 0;
      const pendingEffects: Array<() => void | (() => void)> = [];
      if (internals) {
        internals.H = {
          useState: (init: unknown) => {
            const i = stateIdx++;
            if (!(i in stateSlots)) stateSlots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
            return [stateSlots[i], (v: unknown) => {
              stateSlots[i] = typeof v === 'function' ? (v as (prev: unknown) => unknown)(stateSlots[i]) : v;
            }];
          },
          useMemo: (fn: () => unknown) => fn(),
          useCallback: (fn: unknown) => fn,
          useRef: (init: unknown) => {
            const i = refIdx++;
            if (!(i in refSlots)) refSlots[i] = { current: init };
            return refSlots[i];
          },
          useEffect: (fn: () => void | (() => void)) => { if (runEffects) pendingEffects.push(fn); },
          useLayoutEffect: () => {},
          useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
          useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
        };
      }
      const out = Comp(props);
      for (const eff of pendingEffects) {
        const c = eff();
        if (typeof c === 'function') cleanups.push(c);
      }
      return out;
    };

    try {
      const tree = renderStateful(TaskDetail, {
        kind: 'repeat',
        store,
        repeatId: origRepeat.id,
        day: TODAY,
        today: TODAY,
        backLabel: '오늘',
        close: () => {},
      }, true);
      const titleInput = findElements(tree, el => el.type === 'input' && el.props['aria-label'] === '제목')[0];
      const memoInput = findElements(tree, el => el.type === 'textarea' && el.props['aria-label'] === '메모')[0];
      assert.ok(titleInput && memoInput, 'repeat detail renders title and memo inputs');

      // Mid-composition in repeat title: must not split
      (titleInput.props.onCompositionStart as () => void)();
      (titleInput.props.onChange as (e: unknown) => void)({
        target: { value: '반복 원래 제목 한' },
        nativeEvent: { isComposing: true },
      });
      for (const fn of winEv.get('pagehide') ?? []) fn();
      await store.flush();
      assert.equal(store.getRepeats().length, 1, 'repeat never splits mid-composition');

      // Finish composition on repeat title -> 600ms debounce commits repeat.split while still focused
      (titleInput.props.onCompositionEnd as (e: unknown) => void)({
        currentTarget: { value: '반복 원래 제목 한글' },
      });
      await new Promise(r => setTimeout(r, DETAIL_AUTOSAVE_MS + 80));
      await store.flush();
      const split1 = store.getRepeats().find(r => r.prev_repeat_id === origRepeat.id);
      assert.ok(split1, 'debounced repeat.split created successor series');
      assert.equal(split1.title, '반복 원래 제목 한글');

      // Follow-up repeat memo edit flushed via pagehide chains cleanly and projects the latest memo+title
      (memoInput.props.onCompositionStart as () => void)();
      (memoInput.props.onCompositionEnd as (e: unknown) => void)({
        currentTarget: { value: '반복 한글 메모' },
      });
      for (const fn of winEv.get('pagehide') ?? []) fn();
      await new Promise(r => setTimeout(r, 20));
      await store.flush();
      const split2 = store.getRepeats().find(r => r.prev_repeat_id === split1.id);
      assert.ok(split2, 'pagehide flush splits cleanly after prior autosave');
      assert.equal(split2.title, '반복 원래 제목 한글');
      assert.equal(split2.memo, '반복 한글 메모');
      const projectedToday = projectRepeats(store.getRepeats(), store.getOccurrences(), TODAY, TODAY, TODAY)[0];
      assert.equal(projectedToday.title, '반복 원래 제목 한글');
      assert.equal(projectedToday.repeat.memo, '반복 한글 메모');

      // Repeat extra (장소) uses the same debounce & pagehide flush (never splits mid-composition) and saves own_values via repeat.split
      const repPlaceInitial = findElements(tree, el => typeof el.type === 'function' && el.props.detailRow === 'place')[0];
      assert.ok(repPlaceInitial, 'repeat detail renders 장소 ExtraRow');
      (repPlaceInitial.props.setEditing as (on: boolean) => void)(true);
      const treeEditingRepPlace = renderStateful(TaskDetail, {
        kind: 'repeat',
        store,
        repeatId: origRepeat.id,
        day: TODAY,
        today: TODAY,
        backLabel: '오늘',
        close: () => {},
      }, false);
      const repExtraEl = findElements(treeEditingRepPlace, el => typeof el.type === 'function' && el.props.detailRow === 'place')[0];
      assert.ok(repExtraEl && repExtraEl.props.editing === true, 'repeat 장소 enters editing state');
      const repExtraState: unknown[] = [];
      const repExtraRefs: Array<{ current: unknown }> = [];
      const repExtraEffects: Array<() => void | (() => void)> = [];
      const prevRepDispatch = internals?.H;
      if (internals) {
        let es = 0;
        let er = 0;
        internals.H = {
          useState: (init: unknown) => {
            const i = es++;
            if (!(i in repExtraState)) repExtraState[i] = typeof init === 'function' ? (init as () => unknown)() : init;
            return [repExtraState[i], (v: unknown) => { repExtraState[i] = v; }];
          },
          useMemo: (fn: () => unknown) => fn(),
          useCallback: (fn: unknown) => fn,
          useRef: (init: unknown) => {
            const i = er++;
            if (!(i in repExtraRefs)) repExtraRefs[i] = { current: init };
            return repExtraRefs[i];
          },
          useEffect: (fn: () => void | (() => void)) => { repExtraEffects.push(fn); },
          useLayoutEffect: () => {},
          useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
          useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
        };
      }
      const repExtraTree = (repExtraEl.type as (p: Record<string, unknown>) => React.ReactNode)(repExtraEl.props);
      for (const eff of repExtraEffects) {
        const c = eff();
        if (typeof c === 'function') cleanups.push(c);
      }
      if (internals) internals.H = prevRepDispatch;
      const repPlaceInput = findElements(repExtraTree, el => el.type === 'input' && el.props['aria-label'] === '장소')[0];
      assert.ok(repPlaceInput, 'repeat ExtraRow renders 장소 input');
      const countBeforeExtra = store.getRepeats().length;
      (repPlaceInput.props.onFocus as () => void)();
      (repPlaceInput.props.onCompositionStart as () => void)();
      (repPlaceInput.props.onChange as (e: unknown) => void)({ target: { value: '한강' }, nativeEvent: { isComposing: true } });
      for (const fn of winEv.get('pagehide') ?? []) fn();
      await store.flush();
      assert.equal(store.getRepeats().length, countBeforeExtra, 'repeat extra never splits mid-composition');
      (repPlaceInput.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '한강 공원' } });
      for (const fn of winEv.get('pagehide') ?? []) fn();
      await new Promise(r => setTimeout(r, 20));
      await store.flush();
      const split3 = store.getRepeats().find(r => r.prev_repeat_id === split2.id);
      assert.ok(split3, 'repeat extra pagehide flush splits cleanly with own_values');
      assert.deepEqual(split3.own_values, { place: '한강 공원' });
      assert.equal(split3.title, '반복 원래 제목 한글');
      assert.equal(split3.memo, '반복 한글 메모');
    } finally {
      for (const c of cleanups) c();
      if (internals) internals.H = prevH;
      if (savedWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = savedWin;
      if (savedDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = savedDoc;
    }
  });
});

test('7. r3: compositionend 직후 즉시 pagehide/새로고침 시 일반 제목과 반복 앞으로 제목 모두 동기 내구 경로로 플러시되고 편집 시작 base를 유지한다', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const rawStorage = new Map<string, string>();
  const storageObj = {
    get length() { return rawStorage.size; },
    key: (i: number) => [...rawStorage.keys()][i] ?? null,
    getItem: (k: string) => rawStorage.get(k) ?? null,
    setItem: (k: string, v: string) => { rawStorage.set(k, v); },
    removeItem: (k: string) => { rawStorage.delete(k); },
  };
  let abortNextLocalWrite = false;
  const sharedDb = memoryDatabase({
    durable: true,
    beforeComplete(kind) {
      if (abortNextLocalWrite && kind === 'local') {
        throw new Error('simulated page-unload IDB abort');
      }
    },
  });
  const openStore = () => createTuStore({
    owner: OWNER,
    database: sharedDb,
    autoSync: false,
    tabs: {},
    now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: storageObj,
    transport: async req => {
      requests.push(req);
      return backend.handle(OWNER, req);
    },
    wait: async () => {},
  });

  const savedWin = (globalThis as { window?: unknown }).window;
  const savedDoc = (globalThis as { document?: unknown }).document;
  const savedLS = (globalThis as { localStorage?: unknown }).localStorage;
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevH = internals?.H;

  const mountStateful = <P,>(Comp: (props: P) => React.ReactNode, props: P) => {
    const stateSlots: unknown[] = [];
    const refSlots: Array<{ current: unknown }> = [];
    const cleanups: Array<() => void> = [];
    let stateIdx = 0;
    let refIdx = 0;
    const pendingEffects: Array<() => void | (() => void)> = [];
    if (internals) {
      internals.H = {
        useState: (init: unknown) => {
          const i = stateIdx++;
          if (!(i in stateSlots)) stateSlots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
          return [stateSlots[i], (v: unknown) => {
            stateSlots[i] = typeof v === 'function' ? (v as (prev: unknown) => unknown)(stateSlots[i]) : v;
          }];
        },
        useMemo: (fn: () => unknown) => fn(),
        useCallback: (fn: unknown) => fn,
        useRef: (init: unknown) => {
          const i = refIdx++;
          if (!(i in refSlots)) refSlots[i] = { current: init };
          return refSlots[i];
        },
        useEffect: (fn: () => void | (() => void)) => { pendingEffects.push(fn); },
        useLayoutEffect: () => {},
        useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
        useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
      };
    }
    const tree = Comp(props);
    for (const eff of pendingEffects) {
      const c = eff();
      if (typeof c === 'function') cleanups.push(c);
    }
    return { tree, cleanup: () => { for (const c of cleanups) c(); } };
  };

  let store1: TuActiveStore | null = null;
  let store2: TuActiveStore | null = null;
  try {
    (globalThis as { localStorage?: unknown }).localStorage = storageObj;
    const winEv = new Map<string, Set<() => void>>();
    const docEv = new Map<string, Set<() => void>>();
    (globalThis as { window?: unknown }).window = {
      addEventListener: (ev: string, fn: () => void) => {
        if (!winEv.has(ev)) winEv.set(ev, new Set());
        winEv.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => { winEv.get(ev)?.delete(fn); },
      dispatchEvent: () => {},
    };
    (globalThis as { document?: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: (ev: string, fn: () => void) => {
        if (!docEv.has(ev)) docEv.set(ev, new Set());
        docEv.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => { docEv.get(ev)?.delete(fn); },
    };

    store1 = await openStore();
    const tid = newTaskId();
    await store1.putTask(tid, { title: '제목 한글 조합 대기', sort_key: 'J', do_unit: 'day', do_date: TODAY });
    const repSeedId = newTaskId();
    const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '09:40', sort_key: 'K', folder_id: null, parent_id: null };
    await createFromLine(store1, repSeedId, draftFromLine(store1, repSeedId, 'QA 즉시 새로고침 반복', place, TODAY));
    await store1.flush();

    const normalStartSeq = store1.getTask(tid)!.seq;
    const origRepeat = store1.getRepeats()[0];
    const repeatStartSeq = origRepeat.seq;
    assert.ok(normalStartSeq > 0 && repeatStartSeq > 0);
    requests.length = 0;

    // (1) Normal title: compositionend -> immediate synchronous pagehide (even if IDB aborts during unload)
    const normalMounted = mountStateful(TaskDetail, { store: store1, id: tid, today: TODAY, backLabel: '오늘' });
    const normalInput = findElements(normalMounted.tree, el => el.type === 'input' && el.props['aria-label'] === '제목')[0];
    assert.ok(normalInput);

    (normalInput.props.onFocus as () => void)();
    (normalInput.props.onCompositionStart as () => void)();
    (normalInput.props.onChange as (e: unknown) => void)({ target: { value: '한글 조' }, nativeEvent: { isComposing: true } });
    // Mid-composition: nothing persisted synchronously in localStorage journal entries
    assert.equal([...rawStorage.keys()].filter(k => !k.endsWith('|v')).length, 0, 'mid-composition normal title never writes to journal');

    abortNextLocalWrite = true;
    (normalInput.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '제목 한글 조합 즉시' } });
    // Immediately fire pagehide in the very same synchronous tick (before microtask or 600ms debounce)
    for (const fn of winEv.get('pagehide') ?? []) fn();
    // LineJournal in localStorage already has the pending title synchronously
    const journalDump = [...rawStorage.values()].join('\n');
    assert.ok(journalDump.includes('제목 한글 조합 즉시'), 'normal title durably written synchronously to LineJournal before unload');
    normalMounted.cleanup();

    // (2) Repeat forward title: compositionend -> immediate synchronous pagehide (even if IDB aborts during unload)
    const repeatMounted = mountStateful(TaskDetail, {
      kind: 'repeat', store: store1, repeatId: origRepeat.id, day: TODAY, today: TODAY, backLabel: '오늘', close: () => {},
    });
    const repeatInput = findElements(repeatMounted.tree, el => el.type === 'input' && el.props['aria-label'] === '제목')[0];
    assert.ok(repeatInput);

    (repeatInput.props.onCompositionStart as () => void)();
    (repeatInput.props.onChange as (e: unknown) => void)({ target: { value: '한글 조' }, nativeEvent: { isComposing: true } });
    assert.equal(readStagedDetailOps(store1.deviceId, storageObj).length, 0, 'mid-composition repeat title never stages repeat.split');

    (repeatInput.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '반복 한글 조합 즉시' } });
    for (const fn of winEv.get('pagehide') ?? []) fn();
    const stagedBeforeReload = readStagedDetailOps(store1.deviceId, storageObj);
    assert.equal(stagedBeforeReload.length, 1, 'repeat.split is durably staged synchronously on immediate pagehide');
    assert.equal(stagedBeforeReload[0].op.kind, 'repeat.split');
    assert.equal(stagedBeforeReload[0].op.kind === 'repeat.split' ? stagedBeforeReload[0].op.base : -1, repeatStartSeq);
    assert.equal(stagedBeforeReload[0].op.kind === 'repeat.split' ? stagedBeforeReload[0].op.row.title : '', '반복 한글 조합 즉시');
    repeatMounted.cleanup();

    // Simulate reload: close old store, allow IDB writes on new page, boot fresh store2 + RepeatDetailHost recovery
    store1.close();
    store1 = null;
    abortNextLocalWrite = false;

    store2 = await openStore();
    const replayed = await drainStagedDetailOps(store2, storageObj);
    assert.equal(replayed, 1, 'reloaded workspace replays staged repeat.split');
    assert.equal(readStagedDetailOps(store2.deviceId, storageObj).length, 0, 'staged entry cleared once committed');
    await store2.flush();

    // Verify normal title survived immediate reload with edit-start base
    assert.equal(store2.getTask(tid)!.title, '제목 한글 조합 즉시');
    const appliedOps = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops));
    const normalTitleOps = appliedOps.filter((op): op is Extract<TuOp, { kind: 'task.set'; group: 'title' }> =>
      op.kind === 'task.set' && op.group === 'title' && op.id === tid);
    assert.equal(normalTitleOps.length, 1, 'exactly one task.set title op sent after reload');
    assert.equal(normalTitleOps[0].base, normalStartSeq, 'normal title flush preserves edit-start base');

    // Verify repeat forward title survived immediate reload with edit-start base and preserved old series title
    const splitOps = appliedOps.filter((op): op is Extract<TuOp, { kind: 'repeat.split' }> => op.kind === 'repeat.split');
    assert.equal(splitOps.length, 1, 'exactly one repeat.split op sent after reload');
    assert.equal(splitOps[0].base, repeatStartSeq, 'repeat.split flush preserves edit-start base');
    assert.equal(store2.getRepeats().find(r => r.id === origRepeat.id)?.title, 'QA 즉시 새로고침 반복', 'old series title preserved');
    const successor = store2.getRepeats().find(r => r.prev_repeat_id === origRepeat.id);
    assert.ok(successor, 'successor series created after reload');
    assert.equal(successor.title, '반복 한글 조합 즉시');

    // Second drain is a strict no-op (no duplicate ops)
    assert.equal(await drainStagedDetailOps(store2, storageObj), 0);
  } finally {
    store1?.close();
    store2?.close();
    if (internals) internals.H = prevH;
    if (savedWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = savedWin;
    if (savedDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = savedDoc;
    if (savedLS === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
    else (globalThis as { localStorage?: unknown }).localStorage = savedLS;
  }
});
