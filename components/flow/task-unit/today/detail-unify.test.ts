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
  createDetailAutosave, DETAIL_AUTOSAVE_MS, drainStagedDetailOps, flushRegisteredDetailFields,
  pendingDetailOpsKey, readStagedDetailOps, subscribePageHideFlush,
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
    getRecordNotes: () => [],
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

/** 메뉴 2차: a repeat's switch (알림) saves at once; wait for the save it starts. */
async function clickSwitch(tree: React.ReactNode, label: string): Promise<void> {
  const sw = findElements(tree, el => el.type === 'button' && el.props.role === 'switch' && el.props['aria-label'] === label)[0];
  assert.ok(sw, label);
  (sw.props.onClick as () => void)();
  await new Promise(r => setTimeout(r, 20));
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
    storage: Map<string, string>;
  }) => Promise<void>,
  opts: { repeatExtrasWrite?: boolean } = {},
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
    repeatExtrasWrite: opts.repeatExtrasWrite,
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
    await work({ store, backend, requests, peerSend, storage });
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

  // Exact full snapshots for both kinds after 자세히 한 뼈대 (묶음 5): 체크 + 제목 share one unlabeled line, then 기록 → 언제
  // (날짜·시간, 걸리는 시간) → 하위 할 일 → 폴더 → 메모·알림 → 값 있는 추가 항목; 끝 sits inside 반복 규칙; 복사 · 지우기 under a line.
  assert.deepEqual(extractLabels(normalHtml), [
    '오늘 기록',
    '날짜·시간',
    '걸리는 시간',
    '폴더',
    '메모',
    '알림',
    '장소',
  ]);
  assert.ok(!normalHtml.includes('쉬는 기간'), '쉬는 기간 row appears only in repeat detail');
  assert.deepEqual(extractLabels(repeatHtml), [
    '오늘 기록',
    '날짜·시간',
    '반복 규칙',
    '쉬는 기간',
    '걸리는 시간',
    '폴더',
    '모든 회차',
    '이번만',
    // r5 원칙 6: one 알림 row, the series' own switch (no per-round line or switch in v1).
    '알림',
    '지우기',
  ]);
  assert.ok(!repeatHtml.includes('아직 지원하지 않아요'), 'default Step B removes unsupported note');

  const repeatDisabledHtml = renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: true },
      React.createElement(RepeatDetail, {
        store,
        repeatId: repeat.id,
        day: TODAY,
        today: TODAY,
        backLabel: '오늘',
        close: () => {},
        repeatExtrasWrite: false,
      })),
  );
  assert.deepEqual(extractLabels(repeatDisabledHtml), [
    '오늘 기록',
    '날짜·시간',
    '반복 규칙',
    '쉬는 기간',
    '폴더',
    '모든 회차',
    '이번만',
    '알림',
    '장소',
    '비용',
    '준비물',
    '걸리는 시간',
    '지우기',
  ]);
  assert.ok(repeatDisabledHtml.includes('반복 할 일은 아직 지원하지 않아요'), 'Step A fallback still shows unsupported note');

  // Shared core labels appear in identical order in both kinds
  const sharedSnapshot = [
    '오늘 기록', '날짜·시간', '걸리는 시간', '폴더', '알림',
  ];
  // Group heads (text) in one order for both kinds; a repeat with checklist items shows 하위 할 일 between 언제 and 폴더.
  const groups = (html: string) => [...html.matchAll(/data-v4-detail-group="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(groups(normalHtml), ['record', 'when', 'where', 'notes']);
  assert.deepEqual(groups(repeatHtml), ['record', 'when', 'subtasks', 'where', 'notes']);
  const sharedSet = new Set(sharedSnapshot);
  assert.deepEqual(extractLabels(normalHtml).filter(l => sharedSet.has(l)), sharedSnapshot);
  assert.deepEqual(extractLabels(repeatHtml).filter(l => sharedSet.has(l)), sharedSnapshot);

  // Top repeat note & "이번 회차" badges on occurrence rows
  assert.equal(
    detailApplyNote(TODAY),
    '바꾼 것은 바로 저장되고 이 회차(11월 26일 목)부터 앞으로 모두에 적용돼요. 날짜·시간·반복 규칙은 ‘적용’을 누를 때 바뀌어요',
  );
  assert.ok(repeatHtml.includes('바꾼 것은 바로 저장되고 이 회차(11월 26일 목)부터 앞으로 모두에 적용돼요. 날짜·시간·반복 규칙은 ‘적용’을 누를 때 바뀌어요'));
  const scopeMatches = repeatHtml.match(/data-v4-occ-scope="">이번 회차</g) ?? [];
  assert.equal(scopeMatches.length, 1, 'the 체크 + 제목 line carries the one 이번 회차 label on repeat');
  assert.ok(!normalHtml.includes('data-v4-occ-scope='), 'normal detail does not show 이번 회차 label');

  // Both kinds show identical GoalEditor + 오늘 진행 기록 value (3/8잔 + 기록 바꾸기)
  assert.ok(normalHtml.includes('3/8잔') && normalHtml.includes('기록 바꾸기'));
  assert.ok(repeatHtml.includes('3/8잔') && repeatHtml.includes('기록 바꾸기'));

  // RepeatDetail delegates directly to unified TaskDetail (one component)
  const repeatDetailSrc = fs.readFileSync(path.join(__dirname, '../repeat/RepeatDetail.tsx'), 'utf8');
  assert.ok(repeatDetailSrc.includes("import { TaskDetail } from '../today/TaskDetail'"));
  assert.ok(repeatDetailSrc.includes('<TaskDetail'));
});

test('자세히의 안 함과 다시 하기는 줄 메뉴처럼 진행률을 보존하고 완료일을 지운다', async () => {
  for (const [status, percent, next, kept] of [
    ['open', 38, 'skipped', 38], ['done', 100, 'skipped', 0], ['skipped', 38, 'open', 38],
  ] as const) {
    const task = mkTask(newTaskId(), '산책', { status, percent, done_on: status === 'done' ? TODAY : null });
    const store = makeMockStore({ tasks: [task] });
    const tree = renderTree(TaskDetail, { store, id: task.id, today: TODAY, backLabel: '오늘' });
    const skip = findElements(tree, el => 'data-v4-detail-skip' in el.props)[0];
    assert.ok(skip);
    assert.equal(skip.props.children, status === 'skipped' ? '다시 하기' : '안 함');
    await (skip.props.onClick as () => Promise<void>)();
    assert.equal(store.committed.length, 1);
    const [[op]] = store.committed;
    assert.ok(isTuOp(op) && op.kind === 'task.set');
    assert.deepEqual([op.id, op.base, op.group], [task.id, task.seq, 'done']);
    assert.deepEqual(op.value, { status: next, percent: kept, done_on: null });
  }
});

test('반복 자세히의 이번은 안 함과 다시 하기는 해당 날짜만 바꾸고 각각 되돌릴 수 있다', async () => {
  await withFixture(async ({ store, requests }) => {
    const id = newTaskId();
    await createFromLine(store, id, draftFromLine(store, id, '산책', {
      do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'J', folder_id: null, parent_id: null,
    }, TODAY));
    await store.flush();
    const repeat = store.getRepeats()[0];
    const button = () => findElements(renderTree(TaskDetail, {
      kind: 'repeat', store, repeatId: repeat.id, day: DAY2, today: TODAY, close: () => {},
    }), el => 'data-v4-detail-skip' in el.props)[0];
    const sent: string[] = [];
    for (const [label, status] of [['이번은 안 함', 'skipped'], ['다시 하기', 'open']] as const) {
      const skip = button();
      assert.ok(skip);
      assert.equal(skip.props.children, label);
      const base = occurrenceOf(store, repeat.id, DAY2)?.seq ?? 0;
      requests.length = 0;
      await (skip.props.onClick as () => Promise<void>)();
      await store.flush();
      const ops = requests.flatMap(r => r.kind === 'apply' ? r.batch.commands.flatMap(c => c.ops) : []);
      assert.equal(ops.length, 1);
      const [op] = ops;
      assert.ok(op.kind === 'occ.put');
      assert.deepEqual([op.id, op.day, op.base, op.value], [repeat.id, DAY2, base, { status, percent: 0 }]);
      assert.equal(occurrenceOf(store, repeat.id, DAY2)?.status, status);
      assert.equal(occurrenceOf(store, repeat.id, TODAY), undefined);
      assert.equal(store.getRepeats().length, 1);
      sent.push(op.opId);
    }
    for (const expected of ['skipped', undefined]) {
      await store.undo({ firstOpId: sent.pop()! });
      await store.flush();
      assert.equal(occurrenceOf(store, repeat.id, DAY2)?.status, expected);
    }
  });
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
    //     - 메뉴 2차: no 저장 — the 알림 switch saves at once: repeat.split with base (the head says the state, no notice)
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

      assert.ok(!findElements(tree, el => el.type === 'button' && 'data-v4-repeat-save' in el.props).length, '메뉴 2차: no 저장 button');
      assert.equal(findElements(tree, el => 'data-v4-repeat-save-state' in el.props)[0]?.props.children, '저장됨');
      const snacksBefore = snacks.length;
      await clickSwitch(tree, '모든 차례 알림');
      assert.equal(mockStore.committed.length, 2);
      const splitSent = mockStore.committed[1][0];
      assert.equal(splitSent.kind, 'repeat.split');
      assert.equal(splitSent.kind === 'repeat.split' ? splitSent.base : -1, nextSeries.seq);
      assert.deepEqual(splitSent.kind === 'repeat.split' ? splitSent.row.goal : null, { target: 8, unit: '잔' });
      assert.equal(splitSent.kind === 'repeat.split' ? splitSent.row.notify_off : null, true);
      assert.equal(snacks.length, snacksBefore, '알림 says nothing; it is not one of 날짜·시간 · 반복 규칙 · 폴더');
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

test('3. 반복 추가 값(장소·비용·준비물·걸리는 시간): REPEAT_EXTRAS_WRITE=false 비활성/미전송 및 true 활성 편집/회차 덮어쓰기 미유출', async () => {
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
  const repeatDisabledHtml = renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: true },
      React.createElement(RepeatDetail, {
        store,
        repeatId: repeat.id,
        day: TODAY,
        today: TODAY,
        backLabel: '오늘',
        close: () => {},
        repeatExtrasWrite: false,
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

  // (A) Write gate = false (Step A fallback): 4 disabled rows + note "반복 할 일은 아직 지원하지 않아요", no chips
  for (const key of ['place', 'cost', 'supplies', 'duration']) {
    assert.ok(repeatDisabledHtml.includes(`data-v4-unsupported="${key}"`), `Step A disables ${key}`);
  }
  assert.ok(repeatDisabledHtml.includes('aria-disabled="true"'));
  assert.ok(repeatDisabledHtml.includes('반복 할 일은 아직 지원하지 않아요'));
  assert.ok(!/data-v4-add="(place|cost|supplies|duration)"/.test(repeatDisabledHtml), 'Step A hides extra add chips on repeat');
  assert.ok(!repeatDisabledHtml.includes('한강 공원'), 'occurrence-only override stays out of repeat template');

  // (B) Write gate = true (default Step B): editable rows, removes unsupported note, no occurrence override leak
  assert.ok(!repeatHtml.includes('data-v4-unsupported="place"'));
  assert.ok(!repeatHtml.includes('아직 지원하지 않아요'));
  assert.ok(repeatHtml.includes('data-v4-extra="장소"') && repeatHtml.includes('헬스장'), 'repeat detail edits template place, not occurrence override');
  assert.ok(!repeatHtml.includes('한강 공원'), 'occurrence-only place override stays scoped to occurrence');
  assert.ok(repeatHtml.includes('data-v4-extra="비용"') && repeatHtml.includes('1만원'));
  assert.ok(repeatHtml.includes('data-v4-extra="걸리는 시간"') && repeatHtml.includes('1시간'));
  assert.ok(repeatHtml.includes('data-v4-addf=""') && repeatHtml.includes('+ 준비물'));

  // Row order of extra fields (plus surrounding anchors) matches normal detail.
  // 자세히 한 뼈대 (묶음 5): 걸리는 시간 sits under 언제; 장소 · 비용 · 준비물 with a value come after 메모·알림.
  const normalAnchorOrder = ['걸리는 시간', '폴더', '메모', '알림', '장소', '비용', '준비물'];
  assert.deepEqual(extractLabels(normalHtml).filter(l => new Set(normalAnchorOrder).has(l)), normalAnchorOrder);
  // Step A keeps its four disabled rows together after 알림.
  const lockedOrder = ['폴더', '알림', '장소', '비용', '준비물', '걸리는 시간'];
  assert.deepEqual(extractLabels(repeatDisabledHtml).filter(l => new Set(lockedOrder).has(l)), lockedOrder);
  const repeatAnchorOrder = ['걸리는 시간', '폴더', '모든 회차', '알림', '장소', '비용', '지우기'];
  assert.deepEqual(extractLabels(repeatHtml).filter(l => new Set(repeatAnchorOrder).has(l)), repeatAnchorOrder);

  // Save behavior for BOTH gate=false (never emits own_values) and default gate=true (keeps only template own_values, never leaks override)
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevCE = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  (globalThis as { CustomEvent?: unknown }).CustomEvent = class { constructor(public type: string, public init?: unknown) {} };
  (globalThis as { window?: unknown }).window = { dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {} };
  try {
    // Gate = false (Step A fallback): saving repeat omits own_values completely (no carry-over)
    const disabledTree = renderTree(TaskDetail, {
      kind: 'repeat',
      store,
      repeatId: repeat.id,
      day: TODAY,
      today: TODAY,
      backLabel: '오늘',
      close: () => {},
      repeatExtrasWrite: false,
    });
    await clickSwitch(disabledTree, '모든 차례 알림');
    assert.equal(store.committed.length, 1);
    const disabledSplit = store.committed[0][0];
    assert.equal(disabledSplit.kind, 'repeat.split');
    assert.equal(disabledSplit.kind === 'repeat.split' ? ('own_values' in disabledSplit.row) : true, false, 'Step A split never sends own_values');

    // Gate = true (default Step B): saving repeat keeps only template own_values and never leaks occurrence override
    const tree = renderTree(TaskDetail, {
      kind: 'repeat',
      store,
      repeatId: repeat.id,
      day: TODAY,
      today: TODAY,
      backLabel: '오늘',
      close: () => {},
    });
    await clickSwitch(tree, '모든 차례 알림');
    assert.equal(store.committed.length, 2);
    const split = store.committed[1][0];
    assert.equal(split.kind, 'repeat.split');
    assert.equal(split.kind === 'repeat.split' ? split.base : -1, repeat.seq);
    assert.deepEqual(
      split.kind === 'repeat.split' ? split.row.own_values : null,
      { place: '헬스장', cost: '1만원', duration: '1시간' },
      'repeat.split keeps only template own_values and never leaks occurrence override',
    );
    assert.equal(isTuOp(split), true);

    // End-to-end check against real memory backend (default Step B): tomorrow projection keeps template values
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
      await clickSwitch(liveTree, '모든 차례 알림');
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
      const titleInput = findElements(tree, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];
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
      // 자세히 정리 (11/27): an empty 장소 is a '+ 장소' chip; tapping it opens the same ExtraRow in editing mode.
      const placeChip = findElements(tree, el => el.type === 'button' && el.props['data-v4-add'] === 'place')[0];
      assert.ok(placeChip, 'normal detail shows the + 장소 chip while 장소 is empty');
      (placeChip.props.onClick as () => void)();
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
      const titleInput = findElements(tree, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];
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
      // 자세히 정리 (11/27): an empty 장소 opens from its '+ 장소' chip.
      const repPlaceChip = findElements(tree, el => el.type === 'button' && el.props['data-v4-add'] === 'place')[0];
      assert.ok(repPlaceChip, 'repeat detail shows the + 장소 chip while 장소 is empty');
      (repPlaceChip.props.onClick as () => void)();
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
  }, { repeatExtrasWrite: true });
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
    const normalInput = findElements(normalMounted.tree, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];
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
    const repeatInput = findElements(repeatMounted.tree, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];
    assert.ok(repeatInput);

    (repeatInput.props.onCompositionStart as () => void)();
    (repeatInput.props.onChange as (e: unknown) => void)({ target: { value: '한글 조' }, nativeEvent: { isComposing: true } });
    assert.equal(readStagedDetailOps(store1.deviceId, storageObj, store1.owner).length, 0, 'mid-composition repeat title never stages repeat.split');

    (repeatInput.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '반복 한글 조합 즉시' } });
    for (const fn of winEv.get('pagehide') ?? []) fn();
    const stagedBeforeReload = readStagedDetailOps(store1.deviceId, storageObj, store1.owner);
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
    assert.equal(readStagedDetailOps(store2.deviceId, storageObj, store2.owner).length, 0, 'staged entry cleared once committed');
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

test('8. r4 P2 base after split: 연속 앞으로 저장(제목·목표·언제·어디·메모·추가 값)은 항상 새 시리즈의 확정 seq를 base로 보내고 오래된 컨텍스트 B는 거절된다', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requestsA: TuRequest[] = [];
  const openStore = async (log?: TuRequest[]) => {
    const storage = new Map<string, string>();
    return createTuStore({
      owner: OWNER,
      database: memoryDatabase({ durable: true }),
      autoSync: false,
      tabs: {},
      now: () => CLOCK,
      open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
      repeatExtrasWrite: true,
      storage: {
        getItem: k => storage.get(k) ?? null,
        setItem: (k, v) => { storage.set(k, v); },
        removeItem: k => { storage.delete(k); },
      },
      transport: async req => {
        log?.push(req);
        return backend.handle(OWNER, req);
      },
      wait: async () => {},
    });
  };

  const storeA = await openStore(requestsA);
  const storeB = await openStore();
  const savedWin = (globalThis as { window?: unknown }).window;
  const savedDoc = (globalThis as { document?: unknown }).document;
  const savedCE = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevH = internals?.H;

  const snacks: Array<{ text: string }> = [];
  const makeHarness = () => {
    const stateSlots: unknown[] = [];
    const refSlots: Array<{ current: unknown }> = [];
    const cleanups: Array<() => void> = [];
    const render = <P,>(Comp: (props: P) => React.ReactNode, props: P, runEffects = false): React.ReactNode => {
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
    return { render, cleanup: () => { for (const c of cleanups) c(); } };
  };

  try {
    (globalThis as { CustomEvent?: unknown }).CustomEvent = class {
      constructor(public type: string, public init?: { detail?: { text: string } }) {}
      get detail() { return this.init?.detail; }
    };
    (globalThis as { window?: unknown }).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: (ev: { type?: string; detail?: { text: string } }) => {
        if (ev.type === SNACK_EVENT && ev.detail) snacks.push(ev.detail);
      },
    };
    (globalThis as { document?: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const folderId = newFolderId();
    await storeA.putFolder(folderId, '건강', 'J');
    const tid = newTaskId();
    const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '09:45', sort_key: 'J', folder_id: null, parent_id: null };
    await createFromLine(storeA, tid, draftFromLine(storeA, tid, '연속 분할 기준', place, TODAY));
    await storeA.flush();
    await storeB.flush();

    const orig = storeA.getRepeats()[0];
    assert.ok(orig.seq > 0);
    requestsA.length = 0;

    // Open both Context A and Context B on the same original series
    const harnessA = makeHarness();
    const harnessB = makeHarness();
    const propsA = {
      kind: 'repeat' as const, store: storeA, repeatId: orig.id, day: TODAY, today: TODAY,
      backLabel: '오늘', close: () => {}, repeatExtrasWrite: true,
    };
    const propsB = {
      kind: 'repeat' as const, store: storeB, repeatId: orig.id, day: TODAY, today: TODAY,
      backLabel: '오늘', close: () => {}, repeatExtrasWrite: true,
    };
    let treeA = harnessA.render(TaskDetail, propsA, true);
    let treeB = harnessB.render(TaskDetail, propsB, true);

    const sentSplits = () => requestsA
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops))
      .filter((op): op is Extract<TuOp, { kind: 'repeat.split' }> => op.kind === 'repeat.split');

    // 1. Title autosave (base = orig.seq)
    const titleInput = findElements(treeA, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];
    (titleInput.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '연속 분할 1-제목' } });
    await new Promise(r => setTimeout(r, 20));
    await storeA.flush();
    const split1 = storeA.getRepeats().find(r => r.prev_repeat_id === orig.id)!;
    assert.ok(split1 && split1.seq > orig.seq);
    assert.equal(sentSplits().at(-1)?.base, orig.seq);

    // 2. Extras (place) save — must send split1.seq (NEVER 0). 자세히 정리: an empty 장소 opens from its '+ 장소' chip.
    treeA = harnessA.render(TaskDetail, propsA, false);
    const addPlaceBtn = findElements(treeA, el => el.type === 'button' && el.props['data-v4-add'] === 'place')[0];
    assert.ok(addPlaceBtn);
    (addPlaceBtn.props.onClick as () => void)();
    treeA = harnessA.render(TaskDetail, propsA, false);
    const placeRow = findElements(treeA, el => typeof el.type === 'function' && el.props.detailRow === 'place')[0];
    (placeRow.props.save as (text: string, base: number, flush?: boolean) => void)('서울 회의실', 0, false);
    await new Promise(r => setTimeout(r, 20));
    await storeA.flush();
    const split2 = storeA.getRepeats().find(r => r.prev_repeat_id === split1.id)!;
    assert.ok(split2 && split2.seq > split1.seq);
    assert.equal(sentSplits().at(-1)?.base, split1.seq, '2nd save (extras: place) sends split1 confirmed seq');

    // 3. Extras (cost) IMMEDIATELY after place BEFORE flushing — still flushes and sends split2.seq (NEVER 0)
    treeA = harnessA.render(TaskDetail, propsA, false);
    const addCostBtn = findElements(treeA, el => el.type === 'button' && Array.isArray(el.props.children) && el.props.children.join('') === '+ 비용')[0];
    assert.ok(addCostBtn);
    (addCostBtn.props.onClick as () => void)();
    treeA = harnessA.render(TaskDetail, propsA, false);
    const costRow = findElements(treeA, el => typeof el.type === 'function' && el.props.detailRow === 'cost')[0];
    (costRow.props.save as (text: string, base: number, flush?: boolean) => void)('1만 5천원', 0, false);
    await new Promise(r => setTimeout(r, 20));
    await storeA.flush();
    const split3 = storeA.getRepeats().find(r => r.prev_repeat_id === split2.id)!;
    assert.ok(split3 && split3.seq > split2.seq);
    assert.equal(sentSplits().at(-1)?.base, split2.seq, '3rd save (extras: cost) sends split2 confirmed seq');

    // 4. Memo autosave — sends split3.seq (NEVER 0)
    treeA = harnessA.render(TaskDetail, propsA, false);
    const memoArea = findElements(treeA, el => el.type === 'textarea' && el.props['aria-label'] === '메모')[0];
    (memoArea.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '연속 메모' } });
    // 결정 #8: a repeat without a memo asks once where the first memo goes; '모든 회차에' is the series memo (repeat.split).
    if ('data-v4-memo-first' in memoArea.props) {
      await new Promise(r => setTimeout(r, 0));
      treeA = harnessA.render(TaskDetail, propsA, false);
      const toAll = findElements(treeA, el => el.type === 'button' && el.props['data-v4-memo-to'] === 'all')[0];
      assert.ok(toAll, 'the first memo asks 모든 회차에 / 이번만');
      (toAll.props.onClick as () => void)();
    }
    await new Promise(r => setTimeout(r, 20));
    await storeA.flush();
    const split4 = storeA.getRepeats().find(r => r.prev_repeat_id === split3.id)!;
    assert.ok(split4 && split4.seq > split3.seq);
    assert.equal(sentSplits().at(-1)?.base, split3.seq, '4th save (memo) sends split3 confirmed seq');

    // 5. 메뉴 2차: Goal + When (time, '적용') — one save that sends split4.seq (NEVER 0); then Where (folder) saves on its own.
    // 자세히 정리: the 체크/진행률/목표 choices open from '+ 목표 / 기록 종류' (check) or 종류 ▾ (진행률·목표).
    treeA = harnessA.render(TaskDetail, propsA, false);
    const kindOpener = findElements(treeA, el => el.type === 'button' && (el.props['data-v4-add'] === 'kind' || 'data-v4-kind-toggle' in el.props))[0];
    assert.ok(kindOpener);
    (kindOpener.props.onClick as () => void)();
    treeA = harnessA.render(TaskDetail, propsA, false);
    const goalEditor = findElements(treeA, el => typeof el.type === 'function' && 'liveGoal' in el.props)[0];
    (goalEditor.props.onChange as (m: string, g: { target: number; unit: string }) => void)('goal', { target: 8, unit: '잔' });
    const whenBtn = findElements(treeA, el => el.type === 'button' && el.props['data-v4-detail-row'] === 'when')[0];
    (whenBtn.props.onClick as () => void)();
    treeA = harnessA.render(TaskDetail, propsA, false);
    const timeInput = findElements(treeA, el => el.type === 'input' && el.props['aria-label'] === '시간')[0];
    (timeInput.props.onChange as (e: unknown) => void)({ target: { value: '10:30' } });
    treeA = harnessA.render(TaskDetail, propsA, false);
    const applyBtn = findElements(treeA, el => el.type === 'button' && 'data-v4-rsec-when-apply' in el.props)[0];
    assert.ok(applyBtn, "날짜·시간 has '적용 · 이번 회차부터'");
    (applyBtn.props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 20));
    await storeA.flush();
    const split5 = storeA.getRepeats().find(r => r.prev_repeat_id === split4.id)!;
    assert.ok(split5 && split5.seq > split4.seq);
    assert.equal(sentSplits().at(-1)?.base, split4.seq, '5th save (goal+when) sends split4 confirmed seq');
    assert.deepEqual(split5.goal, { target: 8, unit: '잔' });
    assert.equal(split5.time?.slice(0, 5), '10:30');
    treeA = harnessA.render(TaskDetail, propsA, false);
    const folderBtn = findElements(treeA, el => el.type === 'button' && 'data-v4-rsec-folder-btn' in el.props)[0];
    (folderBtn.props.onClick as (e: unknown) => void)({ currentTarget: {} });
    treeA = harnessA.render(TaskDetail, propsA, false);
    // 폴더 고르기 v1 (item 6): '폴더' opens the same chip step as the write line; 메뉴 2차: picking saves the series' folder.
    const { FolderChooser } = req('../line/FolderPicker') as typeof import('../line/FolderPicker');
    const finder = findElements(treeA, el => el.type === FolderChooser)[0];
    assert.ok(finder, '폴더 opens the folder chips');
    (finder.props.choose as (id: string | null) => void)(folderId);
    await new Promise(r => setTimeout(r, 20));
    await storeA.flush();
    const split6 = storeA.getRepeats().find(r => r.prev_repeat_id === split5.id)!;
    assert.ok(split6 && split6.seq > split5.seq);
    assert.equal(sentSplits().at(-1)?.base, split5.seq, '6th save (where) sends split5 confirmed seq');
    assert.equal(split6.folder_id, folderId);
    assert.equal(split6.time?.slice(0, 5), '10:30');

    // Every single split sent by Context A had confirmed base > 0 (never base=0)
    const allBases = sentSplits().map(o => o.base);
    assert.deepEqual(allBases, [orig.seq, split1.seq, split2.seq, split3.seq, split4.seq, split5.seq]);
    assert.ok(allBases.every(b => b > 0), 'never sends base=0 for an existing series');

    // 6. Stale Context B (still holding orig.seq, not yet pulled) tries to save -> server rejects with 'exists', A's series stays intact
    const titleB = findElements(treeB, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];
    (titleB.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '오래된 기기 B 제목' } });
    await new Promise(r => setTimeout(r, 20));
    await storeB.flush();
    assert.equal(storeB.getHeld().length, 1, 'stale context B split is held');
    assert.equal(storeB.getHeld()[0].reason, 'exists', 'stale context B rejected with exists');
    const serverRepeats = backend.flowSnapshot(OWNER).repeats;
    assert.equal(serverRepeats.some(r => r.title === '오래된 기기 B 제목'), false, 'stale context B created no server series');
    assert.equal(serverRepeats.find(r => r.id === split6.id)?.title, '연속 분할 1-제목', 'context A latest series preserved');

    harnessA.cleanup();
    harnessB.cleanup();
  } finally {
    storeA.close();
    storeB.close();
    if (internals) internals.H = prevH;
    if (savedWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = savedWin;
    if (savedDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = savedDoc;
    if (savedCE === undefined) delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
    else (globalThis as { CustomEvent?: unknown }).CustomEvent = savedCE;
  }
});

test('9. r4 P2 detail lock after start-date shift: 시작일을 미룬 뒤 열린 반복 상세가 새 시리즈와 첫 회차로 재대상화되어 편집 가능한 상태를 유지한다', async () => {
  await withFixture(async ({ store, requests }) => {
    const tid = newTaskId();
    const startBefore = '2026-11-24';
    const place = { do_unit: 'day' as const, do_date: startBefore, do_time: '09:45', sort_key: 'J', folder_id: null, parent_id: null };
    await createFromLine(store, tid, { ...draftFromLine(store, tid, 'QA 시작 날짜 변경', place, startBefore), start_date: startBefore });
    await store.flush();
    const orig = store.getRepeats()[0];
    requests.length = 0;

    const savedWin = (globalThis as { window?: unknown }).window;
    const savedDoc = (globalThis as { document?: unknown }).document;
    const internals = (React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
    }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevH = internals?.H;

    const stateSlots: unknown[] = [];
    const refSlots: Array<{ current: unknown }> = [];
    const cleanups: Array<() => void> = [];
    const render = <P,>(Comp: (props: P) => React.ReactNode, props: P, runEffects = false): React.ReactNode => {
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
      (globalThis as { window?: unknown }).window = { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => {} };
      (globalThis as { document?: unknown }).document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };

      const retargets: Array<{ repeatId: string; day: string }> = [];
      const props = {
        kind: 'repeat' as const,
        store,
        repeatId: orig.id,
        day: TODAY,
        today: TODAY,
        backLabel: '오늘',
        close: () => {},
        onRetarget: (next: { repeatId: string; day: string }) => { retargets.push(next); },
      };

      // Open on 2026-11-26, expand 날짜·시간, move start date to 2026-11-27, 메뉴 2차: '적용' saves it once -> splits
      let tree = render(TaskDetail, props, true);
      const whenBtn = findElements(tree, el => el.type === 'button' && el.props['data-v4-detail-row'] === 'when')[0];
      (whenBtn.props.onClick as () => void)();
      tree = render(TaskDetail, props, false);
      const dateInput = findElements(tree, el => el.type === 'input' && el.props.type === 'date')[0];
      assert.ok(dateInput);
      // A valid intermediate choice must not advance the first editable day or cut away the 27th.
      (dateInput.props.onChange as (e: unknown) => void)({ target: { value: '2026-11-28' } });
      tree = render(TaskDetail, props, false);
      const corrected = findElements(tree, el => el.type === 'input' && el.props.type === 'date')[0];
      assert.equal(corrected.props.min, TODAY);
      assert.equal(corrected.props.value, '2026-11-28');
      (corrected.props.onChange as (e: unknown) => void)({ target: { value: DAY2 } });
      tree = render(TaskDetail, props, false);
      assert.equal(store.getRepeats().filter(r => r.prev_repeat_id === orig.id).length, 0, 'a typed date is not saved before 적용');
      const apply = findElements(tree, el => el.type === 'button' && 'data-v4-rsec-when-apply' in el.props)[0];
      (apply.props.onClick as () => void)();
      await new Promise(r => setTimeout(r, 20));
      await store.flush();

      const split1 = store.getRepeats().find(r => r.prev_repeat_id === orig.id)!;
      assert.ok(split1, 'split created new series starting on DAY2');
      assert.equal(split1.start_date, DAY2);
      assert.deepEqual(retargets, [{ repeatId: split1.id, day: DAY2 }], 'onRetarget notifies host of new series and first occurrence');

      // Re-render the STILL-OPEN detail with the original props -> must NOT lock!
      tree = render(TaskDetail, props, false);
      const titleAfter = findElements(tree, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];
      const saveAfter = findElements(tree, el => 'data-v4-repeat-save-state' in el.props)[0];
      const noteAfter = findElements(tree, el => el.type === 'p' && 'data-v4-repeat-detail-note' in el.props)[0];
      assert.ok(titleAfter && !titleAfter.props.disabled, 'title input stays enabled after start-date shift');
      assert.ok(saveAfter, 'the save state stays shown after start-date shift');
      assert.equal(noteAfter.props.children, detailApplyNote(DAY2), 'apply note updates to the new first occurrence (11월 27일 금)');

      // Follow-up edit on the STILL-OPEN detail commits cleanly against split1 with confirmed seq (never base=0)
      (titleAfter.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: 'QA 27일 후속 편집' } });
      await new Promise(r => setTimeout(r, 20));
      await store.flush();
      const split2 = store.getRepeats().find(r => r.prev_repeat_id === split1.id)!;
      assert.ok(split2, 'follow-up edit on re-targeted detail creates successor cleanly');
      assert.equal(split2.title, 'QA 27일 후속 편집');
      assert.equal(split2.start_date, DAY2);
      const splits = requests
        .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
        .flatMap(r => r.batch.commands.flatMap(c => c.ops))
        .filter((op): op is Extract<TuOp, { kind: 'repeat.split' }> => op.kind === 'repeat.split');
      assert.deepEqual(splits.map(o => [o.day, o.base]), [[TODAY, orig.seq], [DAY2, split1.seq]]);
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

test('10. r5 P2 no-op compositionend 뒤 실제 편집 + 즉시 pagehide 시 실제 편집이 유실되지 않고 전송된다', async () => {
  await withFixture(async ({ store, backend, requests }) => {
    const tid = newTaskId();
    const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '09:45', sort_key: 'J', folder_id: null, parent_id: null };
    await createFromLine(store, tid, draftFromLine(store, tid, '유지할 한글 제목', place, TODAY));
    await store.flush();
    const orig = store.getRepeats()[0];
    assert.ok(orig.seq > 0);
    requests.length = 0;

    const savedWin = (globalThis as { window?: unknown }).window;
    const savedDoc = (globalThis as { document?: unknown }).document;
    const internals = (React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
    }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevH = internals?.H;
    const stateSlots: unknown[] = [];
    const refSlots: Array<{ current: unknown }> = [];
    const cleanups: Array<() => void> = [];
    const render = <P,>(Comp: (props: P) => React.ReactNode, props: P, runEffects = false): React.ReactNode => {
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

    const waitTurn = async () => {
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));
    };

    try {
      (globalThis as { window?: unknown }).window = { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => {} };
      (globalThis as { document?: unknown }).document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };
      const props = {
        kind: 'repeat' as const, store, repeatId: orig.id, day: TODAY, today: TODAY, backLabel: '오늘', close: () => {},
      };
      const tree = render(TaskDetail, props, true);
      const titleInput = findElements(tree, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];
      assert.ok(titleInput);

      // 1. No-op compositionend (same title)
      (titleInput.props.onCompositionStart as () => void)();
      (titleInput.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: orig.title } });
      await waitTurn();
      await store.flush();
      assert.equal(requests.filter(r => r.kind === 'apply').length, 0, 'no-op compositionend sends no split');

      // 2. Real edit + immediate pagehide (same tick, before microtask)
      const tree2 = render(TaskDetail, props, false);
      const titleInput2 = findElements(tree2, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];
      (titleInput2.props.onCompositionStart as () => void)();
      (titleInput2.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '다시 조합한 실제 변경' } });
      flushRegisteredDetailFields();
      await waitTurn();
      await store.flush();

      const sentSplits = requests
        .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
        .flatMap(r => r.batch.commands.flatMap(c => c.ops))
        .filter((op): op is Extract<TuOp, { kind: 'repeat.split' }> => op.kind === 'repeat.split');
      assert.equal(sentSplits.length, 1, 'real edit after no-op must be sent');
      assert.equal(sentSplits[0].row.title, '다시 조합한 실제 변경');
      assert.equal(sentSplits[0].base, orig.seq);
      assert.equal(Object.hasOwn(sentSplits[0].row, 'own_values'), false);
      assert.equal(store.getHeld().length, 0);
      assert.ok(backend.flowSnapshot(OWNER).repeats.some(r => r.title === '다시 조합한 실제 변경'));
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

test('11. r5 P2 delayed first split response + pagehide second edit: 절대 base=0을 보내지 않고 첫 분할 확정 seq를 받아 전송한다', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  let delayFirstSplit = false;
  let firstApplyStarted!: () => void;
  const firstApplyStartedP = new Promise<void>(r => { firstApplyStarted = r; });
  let releaseFirstApply!: () => void;
  const firstApplyGate = new Promise<void>(r => { releaseFirstApply = r; });

  let firstConfirmedSeq = 0;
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
      let captureFirst = false;
      if (delayFirstSplit && req.kind === 'apply') {
        delayFirstSplit = false;
        captureFirst = true;
        firstApplyStarted();
        await firstApplyGate;
      }
      const reply = backend.handle(OWNER, req);
      if (captureFirst && isTuApplyResult(reply) && reply.ok && reply.value.changed?.repeats) {
        const created = reply.value.changed.repeats.find(r => r.prev_repeat_id);
        if (created) firstConfirmedSeq = created.seq;
      }
      return reply;
    },
    wait: async () => {},
  });

  const savedWin = (globalThis as { window?: unknown }).window;
  const savedDoc = (globalThis as { document?: unknown }).document;
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevH = internals?.H;
  const stateSlots: unknown[] = [];
  const refSlots: Array<{ current: unknown }> = [];
  const cleanups: Array<() => void> = [];
  const render = <P,>(Comp: (props: P) => React.ReactNode, props: P, runEffects = false): React.ReactNode => {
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
  const waitTurn = async () => {
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
  };

  try {
    (globalThis as { window?: unknown }).window = { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => {} };
    (globalThis as { document?: unknown }).document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };

    const tid = newTaskId();
    const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '09:45', sort_key: 'J', folder_id: null, parent_id: null };
    await createFromLine(store, tid, { ...draftFromLine(store, tid, 'QA 연속 저장 pagehide', place, TODAY), memo: 'QA 보존 메모' });
    await store.flush();
    const orig = store.getRepeats()[0];
    assert.ok(orig.seq > 0);
    requests.length = 0;

    const props = {
      kind: 'repeat' as const, store, repeatId: orig.id, day: TODAY, today: TODAY, backLabel: '오늘', close: () => {},
    };
    const tree1 = render(TaskDetail, props, true);
    const titleInput = findElements(tree1, el => el.type === 'textarea' && el.props['aria-label'] === '제목')[0];

    // 1. Delay HTTP response of first split (title edit)
    delayFirstSplit = true;
    (titleInput.props.onCompositionStart as () => void)();
    (titleInput.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '확정 응답 전 첫 제목 pagehide' } });
    await waitTurn();
    const flush1 = store.flush();
    await firstApplyStartedP;

    const firstLocal = store.getRepeats().find(r => r.prev_repeat_id === orig.id);
    assert.ok(firstLocal, 'first split created locally');
    assert.equal(firstLocal.seq, 0, 'first split is still unconfirmed locally while HTTP response is delayed');

    // 2. While first HTTP response is still delayed, edit memo and trigger pagehide
    const tree2 = render(TaskDetail, props, false);
    const memoArea = findElements(tree2, el => el.type === 'textarea' && el.props['aria-label'] === '메모')[0];
    (memoArea.props.onChange as (e: unknown) => void)({
      target: { value: '확정 응답 전 두 번째 메모 pagehide' },
      nativeEvent: { isComposing: false },
    });
    flushRegisteredDetailFields();
    await waitTurn();

    // 3. Release delayed HTTP response and finish flushing
    releaseFirstApply();
    await flush1;
    await store.flush();

    const sentSplits = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops))
      .filter((op): op is Extract<TuOp, { kind: 'repeat.split' }> => op.kind === 'repeat.split');
    assert.equal(sentSplits.length, 2, 'both splits sent sequentially');
    const confirmedFirstAfter = backend.flowSnapshot(OWNER).repeats.find(r => r.id === firstLocal.id)!;
    assert.ok(firstConfirmedSeq > orig.seq, 'first split confirmed with seq > orig.seq');
    assert.ok(confirmedFirstAfter && confirmedFirstAfter.seq > firstConfirmedSeq, 'second split subsequently stopped first series');
    assert.equal(sentSplits[0].id, orig.id);
    assert.equal(sentSplits[0].base, orig.seq);
    assert.equal(sentSplits[1].id, firstLocal.id);
    assert.equal(sentSplits[1].base, firstConfirmedSeq, 'second split must use confirmed seq of first split, NEVER base=0');
    assert.ok(sentSplits.every(op => op.base > 0), 'never sends base=0 for an existing series');
    assert.ok(sentSplits.every(op => !Object.hasOwn(op.row, 'own_values')), 'empty extras omit own_values');
    assert.equal(store.getHeld().length, 0);
    const latestServer = backend.flowSnapshot(OWNER).repeats.find(r => r.prev_repeat_id === confirmedFirstAfter.id)!;
    assert.equal(latestServer.title, '확정 응답 전 첫 제목 pagehide');
    assert.equal(latestServer.memo, '확정 응답 전 두 번째 메모 pagehide');
  } finally {
    releaseFirstApply();
    for (const c of cleanups) c();
    store.close();
    if (internals) internals.H = prevH;
    if (savedWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = savedWin;
    if (savedDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = savedDoc;
  }
});

test('12. Step B + r5 P1 localStorage 임시 저장 복구(drainStagedDetailOps): flag=true에서 own_values를 유지하고, flag=false에서만 제거한다', async () => {
  // (A) Default Step B (REPEAT_EXTRAS_WRITE=true): preserves own_values on staged repeat.split recovery
  await withFixture(async ({ store, requests, storage }) => {
    const tid = newTaskId();
    const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '09:45', sort_key: 'J', folder_id: null, parent_id: null };
    await createFromLine(store, tid, draftFromLine(store, tid, '원래 반복', place, TODAY));
    await store.flush();
    const orig = store.getRepeats()[0];
    requests.length = 0;

    const storageAdapter = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v); },
      removeItem: (k: string) => { storage.delete(k); },
    };
    const stagedOpId = newOpId();
    const stagedSplit: TuOp = {
      kind: 'repeat.split',
      id: orig.id,
      opId: stagedOpId,
      at: CLOCK + 100,
      base: orig.seq,
      day: TODAY,
      newId: 'repeat-00000000-0000-4000-8000-000000000999',
      row: {
        title: '복구된 반복 제목',
        memo: '복구된 반복 메모',
        rule: { freq: 'daily' },
        start_date: TODAY,
        ends: { kind: 'none' },
        own_values: { place: '합성 장소', cost: '1만원' },
      },
    };
    storageAdapter.setItem(pendingDetailOpsKey(store.deviceId), JSON.stringify([{ op: stagedSplit }]));

    assert.equal(await drainStagedDetailOps(store, storageAdapter), 1);
    await store.flush();

    const sentSplits = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops))
      .filter((op): op is Extract<TuOp, { kind: 'repeat.split' }> => op.kind === 'repeat.split');
    assert.equal(sentSplits.length, 1);
    assert.equal(sentSplits[0].opId, stagedOpId);
    assert.equal(sentSplits[0].row.title, '복구된 반복 제목');
    assert.equal(sentSplits[0].row.memo, '복구된 반복 메모');
    assert.deepEqual(sentSplits[0].row.own_values, { place: '합성 장소', cost: '1만원' }, 'Step B recovery preserves own_values');
    assert.equal(store.getHeld().length, 0);
  });

  // (B) Step A safety (writeExtras=false): strips own_values while keeping other fields
  await withFixture(async ({ store, requests, storage }) => {
    const tid = newTaskId();
    const place = { do_unit: 'day' as const, do_date: TODAY, do_time: '09:45', sort_key: 'J', folder_id: null, parent_id: null };
    await createFromLine(store, tid, draftFromLine(store, tid, '원래 반복', place, TODAY, false), undefined, false);
    await store.flush();
    const orig = store.getRepeats()[0];
    requests.length = 0;

    const storageAdapter = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v); },
      removeItem: (k: string) => { storage.delete(k); },
    };
    const stagedOpId = newOpId();
    const stagedSplit: TuOp = {
      kind: 'repeat.split',
      id: orig.id,
      opId: stagedOpId,
      at: CLOCK + 100,
      base: orig.seq,
      day: TODAY,
      newId: 'repeat-00000000-0000-4000-8000-000000000998',
      row: {
        title: '복구된 반복 제목',
        memo: '복구된 반복 메모',
        rule: { freq: 'daily' },
        start_date: TODAY,
        ends: { kind: 'none' },
        own_values: { place: '합성 장소', cost: '1만원' },
      },
    };
    storageAdapter.setItem(pendingDetailOpsKey(store.deviceId), JSON.stringify([{ op: stagedSplit }]));

    assert.equal(await drainStagedDetailOps(store, storageAdapter, false), 1);
    await store.flush();

    const sentSplits = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops))
      .filter((op): op is Extract<TuOp, { kind: 'repeat.split' }> => op.kind === 'repeat.split');
    assert.equal(sentSplits.length, 1);
    assert.equal(sentSplits[0].opId, stagedOpId);
    assert.equal(sentSplits[0].row.title, '복구된 반복 제목');
    assert.equal(sentSplits[0].row.memo, '복구된 반복 메모');
    assert.equal(Object.hasOwn(sentSplits[0].row, 'own_values'), false, 'staged repeat.split strips own_values only when flag is false');
    assert.equal(store.getHeld().length, 0);
  }, { repeatExtrasWrite: false });
});

// 자세히 정리 (11/27, style-mockup/detail-tidy-v1.html): a tiny stateful renderer so taps (⋯, 종류 ▾, + chips) can re-render.
function statefulDetail<P>(Comp: (props: P) => React.ReactNode, props: P) {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  return () => {
    let si = 0;
    let ri = 0;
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
      return Comp(props);
    } finally {
      if (internals) internals.H = prev;
    }
  };
}

const buttonText = (el: React.ReactElement<Record<string, unknown>>) => {
  const c = el.props.children;
  return Array.isArray(c) ? c.filter(x => typeof x === 'string').join('') : typeof c === 'string' ? c : '';
};

test('13. 자세히 정리: 체크+제목 한 줄, 빈 칸은 + 줄, ⋯에는 복사·지우기만, 맨 아래 지우기 없음, 알림은 시간 있을 때만', () => {
  const plain = mkTask('task-00000000-0000-4000-8000-000000000101', '장보기', {
    do_time: null, memo: null, own_values: null, percent: 0,
  });
  const done = mkTask('task-00000000-0000-4000-8000-000000000102', '빨래', {
    do_time: null, own_values: null, status: 'done', percent: 100, done_on: TODAY,
  });
  const store = makeMockStore({ tasks: [plain, done] });

  const html = renderToStaticMarkup(React.createElement(TaskDetail, { store, id: plain.id, today: TODAY, backLabel: '오늘' }));
  // One line: check circle, then the title input; no separate 체크/제목/목표 labels.
  const rowAt = html.indexOf('data-v4-detail-row="title"');
  const titleRow = html.slice(rowAt, html.indexOf('</div>', rowAt));
  assert.ok(titleRow.indexOf('data-v4-check=""') >= 0 && titleRow.indexOf('data-v4-check=""') < titleRow.indexOf('aria-label="제목"'));
  assert.match(titleRow, /aria-label="「장보기」 끝내기"/);
  assert.match(titleRow, /aria-pressed="false"/);
  assert.doesNotMatch(titleRow, /data-v4-check-status/, '남음 is not spelled out');
  for (const gone of ['data-v4-detail-label="체크"', 'data-v4-detail-label="제목"', 'data-v4-detail-label="목표 / 기록 종류"',
    'data-v4-detail-label="마감"', 'data-v4-detail-label="반복"', 'data-v4-detail-label="장소"', 'data-v4-detail-row="record"',
    'data-v4-detail-row="notify"', '시간을 정한 일만', 'data-v4-detail-row="delete"', '체크로 기록 중']) {
    assert.ok(!html.includes(gone), gone);
  }
  // Every empty field is one '+' chip, in the mockup order (묶음 5): 하위 · 마감 · 반복 · (기록 종류) · 장소 · 비용 · 준비물 · 링크 · 사진·파일.
  const chips = [...html.matchAll(/data-v4-add="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(chips, ['sub', 'due', 'repeat', 'kind', 'place', 'cost', 'supplies', 'after', 'link', 'photo']);
  assert.ok(html.includes('목표 / 기록 종류'));
  assert.ok(html.includes('data-v4-detail-label="걸리는 시간"'), '걸리는 시간 is a row under 언제, never a chip');

  // No ⋯ at the top right: 복사 · 지우기 sit under a line at the bottom.
  const render = statefulDetail(TaskDetail, { store, id: plain.id, today: TODAY, backLabel: '오늘' } as const);
  let tree = render();
  assert.equal(findElements(tree, el => el.type === 'button' && el.props['aria-label'] === '복사·지우기').length, 0);
  const endGroup = findElements(tree, el => el.props?.['data-v4-detail-end'] === '')[0];
  assert.ok(endGroup);
  // 메뉴 정리 1차 (12/10): the rare rows of the line ⋯ joined 복사 here; without TaskActions only 다른 할 일 아래로 shows.
  assert.deepEqual(findElements(endGroup, el => el.type === 'button').map(buttonText), ['다른 할 일 아래로', '복사', '지우기']);

  // '+ 마감' opens the 마감 row with its picker; '+ 목표 / 기록 종류' opens the 체크/진행률/목표 choices.
  (findElements(tree, el => el.type === 'button' && el.props['data-v4-add'] === 'due')[0].props.onClick as () => void)();
  (findElements(tree, el => el.type === 'button' && el.props['data-v4-add'] === 'kind')[0].props.onClick as () => void)();
  tree = render();
  assert.equal(findElements(tree, el => el.props?.['data-v4-detail-row'] === 'due').length, 1, '마감 row shows while picking');
  assert.equal(findElements(tree, el => el.props?.['data-v4-kind-box'] === '').length, 1, 'kind choices open');
  const chipsAfter = findElements(tree, el => el.type === 'button' && typeof el.props['data-v4-add'] === 'string').map(el => el.props['data-v4-add']);
  assert.deepEqual(chipsAfter, ['sub', 'repeat', 'place', 'cost', 'supplies', 'after', 'link', 'photo']);

  // A done task: filled circle, struck title, and the date word next to it.
  const doneHtml = renderToStaticMarkup(React.createElement(TaskDetail, { store, id: done.id, today: TODAY, backLabel: '오늘' }));
  assert.ok(doneHtml.includes('data-v4-uncheck=""') && doneHtml.includes('aria-label="「빨래」 끝냄 취소"'));
  assert.match(doneHtml, /aria-pressed="true"/);
  assert.match(doneHtml, /data-v4-check-status="">끝냄 · 11월 26일</);
});

test('14. 자세히 정리: 진행률·목표형은 오늘 진행 기록 줄의 종류 ▾에서 바꾸고, 값 있는 마감·장소·알림은 줄로 남는다', () => {
  const task = mkTask('task-00000000-0000-4000-8000-000000000103', '물 마시기', { due_date: DAY2 });
  const store = makeMockStore({ tasks: [task], records: [mkRec(task.id, TODAY)] });
  const render = statefulDetail(TaskDetail, { store, id: task.id, today: TODAY, backLabel: '오늘' } as const);
  let tree = render();
  assert.equal(findElements(tree, el => el.props?.['data-v4-kind-box'] === '').length, 0, 'choices start folded');
  const toggle = findElements(tree, el => el.type === 'button' && 'data-v4-kind-toggle' in el.props)[0];
  assert.ok(toggle, '종류 ▾ sits on the 오늘 진행 기록 line');
  assert.equal(findElements(tree, el => el.props?.['data-v4-add'] === 'kind').length, 0, 'no + 목표 chip for a 목표 task');
  (toggle.props.onClick as () => void)();
  tree = render();
  assert.equal(findElements(tree, el => el.props?.['data-v4-kind-box'] === '').length, 1);

  const html = renderToStaticMarkup(React.createElement(TaskDetail, { store, id: task.id, today: TODAY, backLabel: '오늘' }));
  assert.deepEqual(extractLabels(html), ['오늘 기록', '날짜·시간', '마감', '걸리는 시간', '폴더', '메모', '알림', '장소']);
  assert.ok(html.includes('>오늘 기록<') && !html.includes('오늘 진행 기록'), 'the label is short enough for one line at 390px (Codex 11/30)');
  assert.match(html, /3\/8잔/);
  const chips = [...html.matchAll(/data-v4-add="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(chips, ['sub', 'repeat', 'cost', 'supplies', 'after', 'link', 'photo']);
});

test('15. 자세히 정리: 반복은 규칙과 끝을 한 줄로 보여 주고(매일 · 끝 없음), 시간 없는 반복에는 알림 줄이 없다', () => {
  const rep = mkRepeat();
  const repCount = mkRepeat({ id: 'repeat-00000000-0000-4000-8000-000000000020', time: null, goal: null, start_date: TODAY, ends: { kind: 'count', count: 30 } });
  const store = makeMockStore({ repeats: [rep, repCount], occurrences: [mkOcc(rep)] });
  const html = renderToStaticMarkup(React.createElement(TaskDetail, {
    kind: 'repeat', store, repeatId: rep.id, day: TODAY, today: TODAY, close: () => {},
  }));
  assert.match(html, /data-v4-rule-summary="">매일 · 끝 없음</);
  assert.ok(!html.includes('data-v4-detail-label="끝"'), '끝 has no row of its own');
  assert.ok(html.includes('data-v4-occ-check=""') && html.includes('aria-label="「물 마시기」 이번 회차 끝내기"'));
  assert.ok(html.includes('data-v4-detail-row="notify"'), 'timed repeat keeps 알림');

  const countHtml = renderToStaticMarkup(React.createElement(TaskDetail, {
    kind: 'repeat', store, repeatId: repCount.id, day: TODAY, today: TODAY, close: () => {},
  }));
  assert.match(countHtml, /data-v4-rule-summary="">매일 · 30번까지</);
  assert.ok(!countHtml.includes('data-v4-detail-row="notify"'), 'untimed repeat hides 알림');
  assert.ok(!countHtml.includes('data-v4-detail-row="record"'), 'check repeat hides 오늘 진행 기록');
  assert.ok(countHtml.includes('data-v4-add="kind"'));
  assert.ok(countHtml.includes('반복 그만두기') && countHtml.includes('반복 지우기'), 'repeat keeps its bottom actions');
});
