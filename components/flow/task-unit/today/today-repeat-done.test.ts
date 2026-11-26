import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildDurationChipOp, buildDurationResizeOp, buildTimeGridDrop,
  buildUncheckRepeatCommand, buildUncheckTaskCommand,
} from '../../../../lib/flow/task-unit/actions/time-grid-commands';
import { isBlockDraggable, isBlockResizable } from '../../../../lib/flow/task-unit/compute/time-grid';
import {
  planTodayDoneItems, planTodayGroups, readTodayDoneOpen, TODAY_DONE_OPEN_KEY, writeTodayDoneOpen,
} from '../../../../lib/flow/task-unit/compute/today-v4';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock } from '../../../../lib/flow/task-unit/compute/workspace';
import { newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { setOccurrence } from '../../../../lib/flow/task-unit/repeat/commands';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuDayRecord, TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { DayBlock } = req('./DayBlock') as typeof import('./DayBlock');
const { TopMenu } = req('./D4Parts') as typeof import('./D4Parts');
const { PcTimePanel } = req('./PcTimePanel') as typeof import('./PcTimePanel');
const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');
const { V4Days } = req('./V4Days') as typeof import('./V4Days');
const { RepeatRowV4 } = req('../repeat/RepeatRowV4') as typeof import('../repeat/RepeatRowV4');
const { RepeatOccurrenceRow } = req('../repeat/RepeatList') as typeof import('../repeat/RepeatList');

const TODAY = '2026-11-26';
const TOMORROW = '2026-11-27';

function mkFolder(id: string, title: string, sortKey = 'm0'): TuFolder {
  return {
    id,
    title,
    memo: null,
    icon: null,
    color: null,
    start_date: null,
    end_date: null,
    parent_id: null,
    status: 'active',
    sort_key: sortKey,
    seq: 1,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    delete_batch: null,
    ext: {},
    groups: {},
  };
}

function mkTask(id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id,
    title,
    memo: null,
    status: 'open',
    percent: 0,
    do_unit: 'day',
    do_date: TODAY,
    do_time: null,
    due_date: null,
    done_on: null,
    wait_since: null,
    first_date: null,
    postpone_count: 0,
    moved_by_hand: false,
    notify_off: false,
    repeat_from: null,
    folder_id: null,
    parent_id: null,
    sort_key: 'm' + id,
    seq: 1,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    delete_batch: null,
    origin: null,
    own_values: {},
    ext: {},
    groups: {},
    ...over,
  };
}

function mkRepeat(id: string, title: string, over: Partial<TuRepeat> = {}): TuRepeat {
  return {
    id,
    title,
    memo: null,
    folder_id: null,
    time: null,
    checklist: [],
    rule: { freq: 'daily' },
    start_date: '2026-11-01',
    ends: { kind: 'none' },
    notify_off: false,
    stopped_on: null,
    prev_repeat_id: null,
    seq: 1,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    delete_batch: null,
    origin: null,
    ext: {},
    groups: {},
    ...over,
  };
}

function mkOcc(repeatId: string, day: string, over: Partial<TuOccurrence> = {}): TuOccurrence {
  return {
    repeat_id: repeatId,
    day,
    status: 'done',
    percent: 100,
    done_on: TODAY,
    title_snapshot: null,
    memo: null,
    time: null,
    checklist_done: [],
    seq: 2,
    updated_at: '2026-11-26T09:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function mkRecord(taskId: string, day: string, over: Partial<TuDayRecord> = {}): TuDayRecord {
  return {
    task_id: taskId,
    day,
    percent: null,
    amount: null,
    done_kind: null,
    started_at: null,
    memo: null,
    from_date: null,
    seq: 1,
    updated_at: '2026-11-26T09:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function makeMockStore(opts: {
  tasks?: TuTask[];
  folders?: TuFolder[];
  repeats?: TuRepeat[];
  occurrences?: TuOccurrence[];
  records?: Record<string, TuDayRecord[]>;
} = {}): TuStore {
  const tasks = opts.tasks ?? [];
  const folders = opts.folders ?? [];
  const repeats = opts.repeats ?? [];
  const occurrences = opts.occurrences ?? [];
  const records = opts.records ?? {};
  return {
    deviceId: 'dev-test',
    readOnly: false,
    subscribe: () => () => {},
    subscribeStatus: () => () => {},
    getTasks: () => tasks,
    getTask: id => tasks.find(t => t.id === id),
    getFolders: () => folders,
    getFolder: id => folders.find(f => f.id === id),
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getDayMemos: () => [],
    getDayRecords: id => records[id] ?? [],
    getConflicts: () => [],
    getHeld: () => [],
    getSyncNotice: () => null,
    getStatus: () => ({ state: 'saved', pending: 0, held: 0, lastSavedAt: null }),
    peekUndo: () => null,
    commitOps: async () => {},
    undo: async () => {},
    setDone: async () => {},
  } as unknown as TuStore;
}

/** Preloads the shared v4-parts cache so v4Part('RepeatRowV4') renders synchronously in SSR tests. */
async function warmV4Parts() {
  const dummyStore = makeMockStore();
  const dummyRep = mkRepeat('warm-r', 'warm');
  try {
    renderToStaticMarkup(
      React.createElement(
        PreviewContext.Provider,
        { value: true },
        React.createElement(RepeatOccurrenceRow, { store: dummyStore, repeat: dummyRep, day: TODAY, today: TODAY }),
      ),
    );
  } catch { /* ignore suspense */ }
  await new Promise(r => setTimeout(r, 30));
}

function renderTodayBlock(opts: {
  tasks: TuTask[];
  folders?: TuFolder[];
  repeats?: TuRepeat[];
  occurrences?: TuOccurrence[];
  records?: Record<string, TuDayRecord[]>;
  preview?: boolean;
  initialDoneOpen?: boolean;
  doneOpenStorage?: Pick<Storage, 'getItem' | 'setItem'>;
}) {
  const folders = opts.folders ?? [];
  const repeats = opts.repeats ?? [];
  const occurrences = opts.occurrences ?? [];
  const preview = opts.preview ?? true;
  const store = makeMockStore({ tasks: opts.tasks, folders, repeats, occurrences, records: opts.records });
  const blocks = buildTaskBlocks(opts.tasks, folders, TODAY);
  const todayBlock = getBlock(blocks, 'day', TODAY);
  const todayRepeats = preview
    ? projectRepeats(repeats, occurrences, TODAY, TODAY, TODAY).filter(r => r.unit === 'day')
    : undefined;
  const noop = () => {};
  const el = React.createElement(
    PreviewContext.Provider,
    { value: preview },
    React.createElement(DayBlock, {
      block: todayBlock,
      today: TODAY,
      store,
      flowFolders: folders,
      todayRepeats,
      menu: noop,
      menuBlock: null,
      childOf: null,
      memoId: null,
      onMemoClose: noop,
      editing: noop,
      heldIds: new Set<string>(),
      conflicts: new Map(),
      showHeld: noop,
      choose: noop,
      moveGroup: noop,
      showGroupMove: true,
      folderMove: preview ? noop : undefined,
      showBlank: false,
      v4: preview
        ? {
            head: '오늘',
            headClass: '',
            onHead: noop,
            foldDone: true,
            hideDone: false,
            todayFoldDone: true,
            initialDoneOpen: opts.initialDoneOpen,
            doneOpenStorage: opts.doneOpenStorage,
            foldClass: '',
          }
        : undefined,
    }),
  );
  return renderToStaticMarkup(el);
}

test('1. 오늘 반복이 자기 폴더 아래 인라인(↻)으로 표시되고, 시간순 → 시간 없는 일반 → 시간 없는 반복 순으로 정렬된다', async () => {
  await warmV4Parts();
  const work = mkFolder('f-work', '업무', 'a');
  const health = mkFolder('f-health', '건강', 'b');
  const tasks = [
    mkTask('t-untimed', '보고서 초안', { folder_id: 'f-work', sort_key: 'a' }),
    mkTask('t-1000', '디자인 리뷰', { folder_id: 'f-work', do_time: '10:00', sort_key: 'b' }),
    mkTask('t-0900', '주간 회의', { folder_id: 'f-work', do_time: '09:00', sort_key: 'c' }),
  ];
  const repeats = [
    mkRepeat('r-0900', '아침 스탠드업', { folder_id: 'f-work', time: '09:00' }),
    mkRepeat('r-0830', '이메일 확인', { folder_id: 'f-work', time: '08:30' }),
    mkRepeat('r-untimed', '데일리 로그 작성', { folder_id: 'f-work', time: null }),
    mkRepeat('r-only-folder', '영양제 먹기', { folder_id: 'f-health', time: null }),
  ];

  // Compact ↻ mark on inline RepeatRowV4 vs full "반복" badge by default
  const repStore = makeMockStore({ repeats });
  const compactHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: repStore, repeat: repeats[0], day: TODAY, today: TODAY, compactMark: true,
  }));
  assert.ok(compactHtml.includes('data-v4-repeat-mark=""') && compactHtml.includes('↻'));
  assert.ok(!compactHtml.includes('data-v4-repeat-badge'));

  const html = renderTodayBlock({ tasks, folders: [work, health], repeats });

  // Today inline repeats use compact ↻ mark (data-v4-repeat-mark), not the old "반복 N" fold row
  assert.ok(html.includes('data-v4-repeat-mark=""'));
  assert.ok(html.includes('↻'));
  assert.ok(!html.includes('data-v4-repeat-fold'));

  // Repeat-only folder ("건강") is also rendered in folder order after "업무"
  const workIdx = html.indexOf('data-tu-folder="f-work"');
  const healthIdx = html.indexOf('data-tu-folder="f-health"');
  assert.ok(workIdx >= 0 && healthIdx > workIdx, 'named folders rendered in compareOrder including repeat-only folder');

  // Inside f-work: 08:30 repeat -> 09:00 task -> 09:00 repeat (task before repeat on tie) -> 10:00 task -> untimed task -> untimed repeat
  const workHtml = html.slice(workIdx, healthIdx);
  const positions = [
    '이메일 확인',
    '주간 회의',
    '아침 스탠드업',
    '디자인 리뷰',
    '보고서 초안',
    '데일리 로그 작성',
  ].map(label => workHtml.indexOf(label));
  assert.ok(positions.every(p => p >= 0), 'all open work tasks and repeats rendered inline');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'timed (task before repeat on tie) -> untimed task -> untimed repeat');

  // Repeat inside repeat-only folder renders under f-health
  const healthHtml = html.slice(healthIdx);
  assert.ok(healthHtml.includes('영양제 먹기'));

  // TuToday removes the old "반복 N" fold row for today while keeping future repeats hidden & non-preview intact
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(!tuTodaySrc.includes('data-v4-repeat-fold'), 'today repeat fold row removed');
  assert.ok(tuTodaySrc.includes('repeatOnDList(block.date,today'), 'future repeats stay hidden on list');
  assert.ok(tuTodaySrc.includes('isPreviewToday?todayRepeats:undefined'), 'inline today repeats gated to preview only');
});

test('2. 폴더 없음 묶음: 다른 폴더가 있을 때만 "폴더 없음" 머리줄을 보이고, 폴더가 없으면 머리줄 없이 표시한다', async () => {
  await warmV4Parts();
  const work = mkFolder('f-work', '업무', 'a');

  // Case A: Named folder + folderless task & folderless repeat -> "폴더 없음" head shown, no data-tu-folder on unfiled wrapper
  const withFolderHtml = renderTodayBlock({
    folders: [work],
    tasks: [
      mkTask('t-w', '업무 일', { folder_id: 'f-work' }),
      mkTask('t-u', '택배 반품', { folder_id: null }),
    ],
    repeats: [
      mkRepeat('r-u', '물 마시기', { folder_id: null }),
    ],
  });
  assert.ok(withFolderHtml.includes('data-v4-unfiled-head="">폴더 없음</h3>'), 'shows 폴더 없음 head when other folders exist');
  assert.ok(withFolderHtml.includes('data-v4-unfiled-group=""'));
  assert.ok(!withFolderHtml.includes('data-tu-folder=""'), 'folderless section does not use data-tu-folder');
  const unfiledStart = withFolderHtml.indexOf('data-v4-unfiled-group=""');
  const unfiledHtml = withFolderHtml.slice(unfiledStart);
  assert.ok(unfiledHtml.includes('택배 반품') && unfiledHtml.includes('물 마시기'));
  assert.ok(unfiledHtml.indexOf('택배 반품') < unfiledHtml.indexOf('물 마시기'), 'untimed task before untimed repeat in 폴더 없음');

  // Case B: No named folders at all (only folderless task + repeat) -> NO "폴더 없음" head
  const noFolderHtml = renderTodayBlock({
    folders: [],
    tasks: [mkTask('t-u', '택배 반품', { folder_id: null })],
    repeats: [mkRepeat('r-u', '물 마시기', { folder_id: null })],
  });
  assert.ok(!noFolderHtml.includes('data-v4-unfiled-head'), 'hides 폴더 없음 head when no named folders exist');
  assert.ok(!noFolderHtml.includes('>폴더 없음<'));
  assert.ok(noFolderHtml.includes('택배 반품') && noFolderHtml.includes('물 마시기'));

  // Case C: Pure helper check — named folder from repeat only + unfiled repeat only -> showUnfiledHead = true
  const repOnlyPlan = planTodayGroups({
    unfiledLines: [],
    folderGroups: [],
    openRepeats: [
      { repeat: { id: 'r1', folder_id: 'f-work' }, day: TODAY, title: '메일', time: null, status: 'open' },
      { repeat: { id: 'r2', folder_id: null }, day: TODAY, title: '물', time: null, status: 'open' },
    ],
    folders: [work],
  });
  assert.equal(repOnlyPlan.namedFolders.length, 1);
  assert.equal(repOnlyPlan.showUnfiledHead, true);
});

test('3. 끝낸 일 N ▾ 줄: 개수·정렬·내일 미리 체크 제외·여기까지(취소선 없음)·자세히 열기 및 오늘 끝 위치 검증', async () => {
  await warmV4Parts();
  const work = mkFolder('f-work', '업무', 'a');
  const life = mkFolder('f-life', '생활', 'b');
  const tasks = [
    mkTask('t-open', '남은 할 일', { folder_id: 'f-work' }),
    mkTask('t-done-09', '아침 회의', { folder_id: 'f-work', do_time: '09:00', status: 'done', percent: 100, done_on: TODAY }),
    mkTask('t-part', '독서 30분', {
      folder_id: null,
      status: 'done',
      percent: 67,
      done_on: TODAY,
      own_values: { goal: { target: 30, unit: '분' } },
    }),
  ];
  const repeats = [
    mkRepeat('r-done-11', '오전 스트레칭', { folder_id: 'f-life', time: '11:00' }),
    mkRepeat('r-tomorrow', '내일 미리 체크한 반복', { folder_id: 'f-life', time: '08:00', start_date: TOMORROW }),
  ];
  const occurrences = [
    mkOcc('r-done-11', TODAY, { status: 'done', done_on: TODAY, time: '11:00' }),
    // Tomorrow's occurrence pre-checked today: must NOT be counted in today's done fold
    mkOcc('r-tomorrow', TOMORROW, { status: 'done', done_on: TODAY, time: '08:00' }),
  ];
  const records: Record<string, TuDayRecord[]> = {
    't-part': [mkRecord('t-part', TODAY, { amount: 20, percent: 67, done_kind: 'partial' })],
  };

  // Collapsed by default: count is 3 (2 today tasks + 1 today repeat; tomorrow's repeat excluded)
  const collapsedHtml = renderTodayBlock({ tasks, folders: [work, life], repeats, occurrences, records });
  assert.ok(collapsedHtml.includes('data-v4-today-done=""'));
  assert.ok(collapsedHtml.includes('aria-expanded="false"'));
  assert.ok(collapsedHtml.includes('끝낸 일 3'));
  assert.ok(!collapsedHtml.includes('data-v4-today-done-list'));
  assert.ok(!collapsedHtml.includes('내일 미리 체크한 반복'));

  // Expanded: normal + repeat together in order (09:00 task -> 11:00 repeat -> untimed partial task)
  const expandedHtml = renderTodayBlock({
    tasks, folders: [work, life], repeats, occurrences, records, initialDoneOpen: true,
  });
  assert.ok(expandedHtml.includes('aria-expanded="true"'));
  const listStart = expandedHtml.indexOf('data-v4-today-done-list=""');
  assert.ok(listStart >= 0);
  const doneListHtml = expandedHtml.slice(listStart);
  const order = ['아침 회의', '오전 스트레칭', '독서 30분'].map(t => doneListHtml.indexOf(t));
  assert.ok(order.every(p => p >= 0), 'today done tasks and repeat listed together');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'chronological timed items then untimed items');

  // Repeat done row shows ↻ mark and folder tag; partial done shows data-v4-done-part="true" and "여기까지" without textarea
  assert.ok(doneListHtml.includes('data-v4-done-kind="repeat"'));
  assert.ok(doneListHtml.includes('data-v4-repeat-mark=""'));
  assert.ok(doneListHtml.includes('>업무</span>'));
  assert.ok(doneListHtml.includes('>생활</span>'));
  assert.ok(doneListHtml.includes('>폴더 없음</span>'));
  assert.ok(doneListHtml.includes('data-v4-done-part="true"'));
  assert.ok(doneListHtml.includes('여기까지'));
  assert.ok(!doneListHtml.includes('<textarea'), 'done rows open 자세히 on title tap instead of inline textarea');

  // Pure planTodayDoneItems order check
  const plannedDone = planTodayDoneItems({
    doneUnfiled: [{ task: tasks[2], depth: 0 }],
    doneFolders: [{ folder: work, lines: [{ task: tasks[1], depth: 0 }] }],
    doneRepeats: projectRepeats(repeats, occurrences, TODAY, TODAY, TODAY).filter(r => r.status === 'done'),
    folders: [work, life],
  });
  assert.deepEqual(plannedDone.map(d => d.kind), ['task', 'repeat', 'task']);

  // Hidden when N === 0
  const zeroHtml = renderTodayBlock({ tasks: [mkTask('t-open', '남은 할 일')], folders: [] });
  assert.ok(!zeroHtml.includes('data-v4-today-done'), 'hidden when done count is 0');

  // Positioned at the end of today's section, above spacer and divider in V4Days
  const store = makeMockStore({ tasks, folders: [work, life], repeats, occurrences, records });
  const blocks = buildTaskBlocks(tasks, [work, life], TODAY);
  const v4Html = renderToStaticMarkup(
    React.createElement(
      PreviewContext.Provider,
      { value: true },
      React.createElement(V4Days, {
        today: TODAY,
        start: TODAY,
        end: '2026-12-31',
        repeatEnd: '2026-12-31',
        blocks,
        repeats,
        occurrences,
        paused: new Set<string>(),
        memoDays: new Set<string>(),
        remainingToday: 1,
        phone: true,
        dayOptions: () => ({}),
        render: (block, options = {}) => React.createElement(DayBlock, {
          ...options,
          block,
          today: TODAY,
          store,
          flowFolders: [work, life],
          todayRepeats: block.unit === 'day' && block.date === TODAY
            ? projectRepeats(repeats, occurrences, TODAY, TODAY, TODAY).filter(r => r.unit === 'day')
            : undefined,
          menu: () => {},
          menuBlock: null,
          childOf: null,
          memoId: null,
          onMemoClose: () => {},
          editing: () => {},
          heldIds: new Set<string>(),
          conflicts: new Map(),
          showHeld: () => {},
          choose: () => {},
          moveGroup: () => {},
        }),
      }),
    ),
  );
  const doneIdx = v4Html.indexOf('data-v4-today-done=""');
  const spacerIdx = v4Html.indexOf('data-v4-today-spacer=""');
  const dividerIdx = v4Html.indexOf('data-v4-today-divider=""');
  assert.ok(doneIdx > 0 && spacerIdx > doneIdx && dividerIdx > spacerIdx, 'done fold sits above today spacer and divider');
});

test('4. localStorage(flowme:v4:today-done-open:v1): 당일 유지, 날짜가 바뀌면 자동 접힘, 스토리지 오류 안전 처리', () => {
  const mem = new Map<string, string>();
  const storage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: k => mem.get(k) ?? null,
    setItem: (k, v) => { mem.set(k, v); },
  };

  assert.equal(readTodayDoneOpen(storage, TODAY), false);
  writeTodayDoneOpen(storage, TODAY, true);
  assert.equal(mem.get(TODAY_DONE_OPEN_KEY), JSON.stringify({ day: TODAY, open: true }));
  assert.equal(readTodayDoneOpen(storage, TODAY), true, 'stays open on the same day');
  assert.equal(readTodayDoneOpen(storage, TOMORROW), false, 'resets to collapsed on a new day');

  // DayBlock honors same-day stored open state and collapses on next day
  const doneTask = [mkTask('t-d', '완료됨', { status: 'done', percent: 100, done_on: TODAY })];
  const sameDayHtml = renderTodayBlock({ tasks: doneTask, doneOpenStorage: storage });
  assert.ok(sameDayHtml.includes('aria-expanded="true"'));

  writeTodayDoneOpen(storage, '2026-11-25', true);
  const nextDayHtml = renderTodayBlock({ tasks: doneTask, doneOpenStorage: storage });
  assert.ok(nextDayHtml.includes('aria-expanded="false"'), 'yesterday open state resets to collapsed today');

  // Storage throwing in private mode never crashes
  const broken: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('quota'); },
  };
  assert.equal(readTodayDoneOpen(broken, TODAY), false);
  assert.doesNotThrow(() => writeTodayDoneOpen(broken, TODAY, true));
});

test('5. 그 자리에서 끝냄 취소(일반 · 여기까지 · 반복): observed base 유지, 되돌리기 알림 및 실제 store 복구/undo 검증', async () => {
  const owner = 'today-repeat-done-test';
  const clock = Date.parse(TODAY + 'T12:00:00Z');
  const server = new TuMemoryBackend([owner], () => clock);
  const mem = new Map<string, string>();
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => mem.get(k) ?? null,
      setItem: (k, v) => { mem.set(k, v); },
      removeItem: k => { mem.delete(k); },
    },
    transport: async reqArg => server.handle(owner, reqArg),
    wait: async () => {},
  });

  try {
    // Plain task: create -> mark done -> uncheck with base -> undo restores done
    const taskId = newTaskId();
    await store.commitOps([{
      kind: 'task.put',
      id: taskId,
      opId: newOpId(),
      at: clock,
      row: { title: '장보기', do_unit: 'day', do_date: TODAY, do_time: '10:00', folder_id: null, parent_id: null, sort_key: 'm' },
    }]);
    await store.setDone(taskId, true, TODAY);
    const doneTask = store.getTask(taskId)!;
    assert.equal(doneTask.status, 'done');

    const uncheckTask = buildUncheckTaskCommand(doneTask, store.getDayRecords(taskId), TODAY, doneTask.seq);
    assert.equal(uncheckTask.ok, true);
    if (uncheckTask.ok) {
      assert.equal((uncheckTask.ops[0] as { base?: number }).base, doneTask.seq);
      assert.ok(uncheckTask.notice.includes('다시 남은 일로 돌렸어요'));
      await store.commitOps(uncheckTask.ops);
      assert.equal(store.getTask(taskId)?.status, 'open');
      await store.undo({ firstOpId: uncheckTask.ops[0].opId });
      assert.equal(store.getTask(taskId)?.status, 'done');
    }

    // Partial-done ("여기까지") goal task: uncheck emits record.put end:'open' with base and preserves recorded amount
    const goalTask = mkTask('22222222-2222-4222-8222-222222222222', '독서 30분', {
      status: 'done',
      percent: 67,
      done_on: TODAY,
      seq: 7,
      own_values: { goal: { target: 30, unit: '분' } },
    });
    const goalRecs = [mkRecord(goalTask.id, TODAY, { amount: 20, percent: 67, done_kind: 'partial' })];
    const uncheckGoal = buildUncheckTaskCommand(goalTask, goalRecs, TODAY, 7);
    assert.equal(uncheckGoal.ok, true);
    if (uncheckGoal.ok) {
      const op = uncheckGoal.ops[0] as { kind: string; base?: number; end?: string; amount?: number };
      assert.equal(op.kind, 'record.put');
      assert.equal(op.base, 7);
      assert.equal(op.end, 'open');
      assert.equal(op.amount, 20);
    }

    // Repeat occurrence: uncheck via occ.put with observed base seq + undo restores done
    const repId = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put',
      id: repId,
      opId: newOpId(),
      at: clock + 1000,
      row: {
        title: '스트레칭',
        memo: null,
        folder_id: null,
        time: '09:00',
        checklist: [],
        rule: { freq: 'daily' },
        start_date: TODAY,
        ends: { kind: 'none' },
        notify_off: false,
      },
    }]);
    const createdRep = store.getRepeats().find(r => r.id === repId)!;
    await setOccurrence(store, createdRep, TODAY, { status: 'done', percent: 100 });
    const liveRep = store.getRepeats().find(r => r.id === repId)!;
    const liveOcc = store.getOccurrences().find(o => o.repeat_id === repId && o.day === TODAY)!;
    assert.equal(liveOcc.status, 'done');

    const uncheckRep = buildUncheckRepeatCommand(liveRep, TODAY, liveOcc, TODAY, liveOcc.seq);
    assert.equal(uncheckRep.ok, true);
    if (uncheckRep.ok) {
      assert.equal(uncheckRep.ops[0].kind, 'occ.put');
      assert.equal((uncheckRep.ops[0] as { base?: number }).base, liveOcc.seq);
      assert.ok(uncheckRep.notice.includes('다시 남은 일로 돌렸어요'));
      await store.commitOps(uncheckRep.ops);
      assert.equal(store.getOccurrences().find(o => o.repeat_id === repId && o.day === TODAY)?.status, 'open');
      await store.undo({ firstOpId: uncheckRep.ops[0].opId });
      assert.equal(store.getOccurrences().find(o => o.repeat_id === repId && o.day === TODAY)?.status, 'done');
    }
  } finally {
    store.close();
  }
});

test('6. 상단 "지난 기록 보기" 버튼(SaveBadge 유지) 및 보기 메뉴의 "끝낸 일 보기" 토글 제거(미리보기 전용)', () => {
  // TopMenu keeps "최근 변경 되돌리기" and no longer renders "끝낸 일 보기"
  const store = makeMockStore();
  const menuHtml = renderToStaticMarkup(React.createElement(TopMenu, {
    store,
    close: () => {},
    pc: true,
    titleOf: () => '장보기',
  }));
  assert.ok(menuHtml.includes('최근 변경 되돌리기'));
  assert.ok(!menuHtml.includes('끝낸 일 보기'), '끝낸 일 보기 toggle removed from preview TopMenu');

  // TuToday preview header has "지난 기록 보기" button opening CompletedSheet alongside SaveBadge; non-preview header unchanged
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(tuTodaySrc.includes('data-v4-past-history=""'));
  assert.ok(tuTodaySrc.includes('aria-label="지난 기록 보기"'));
  assert.ok(tuTodaySrc.includes("onClick={()=>setSheet('completed')}"));
  assert.ok(tuTodaySrc.includes('<SaveBadge store={store} open={saveOpen} setOpen={setSaveOpen}/>'));
  assert.ok(!tuTodaySrc.includes('setShowDone'), 'showDone toggle state removed from TuToday');
});

test('7. PC 시간표 끝낸 블록: 자리에 흐리게(✓) 유지, 종일 띠 숨김, 끌기·리사이즈 차단, 팝오버 끝냄 취소', () => {
  const openTask = mkTask('t-open', '오후 회의', { do_time: '14:00', own_values: { duration: '1시간' } });
  const doneTask = mkTask('t-done', '아침 준비', {
    do_time: '09:00', status: 'done', percent: 100, done_on: TODAY, own_values: { duration: '30분' }, seq: 4,
  });
  const partTask = mkTask('t-part', '독서 시간', {
    do_time: '11:00', status: 'done', percent: 67, done_on: TODAY,
    own_values: { goal: { target: 30, unit: '분' } }, seq: 5,
  });
  const doneAllDay = mkTask('t-allday-done', '끝낸 종일 할 일', { do_time: null, status: 'done', percent: 100, done_on: TODAY });
  const openAllDay = mkTask('t-allday-open', '남은 종일 할 일', { do_time: null, status: 'open' });
  const doneRep = mkRepeat('r-done', '매일 운동', { time: '16:00' });
  const doneOcc = mkOcc('r-done', TODAY, { status: 'done', done_on: TODAY, time: '16:00', seq: 3 });

  const tasks = [openTask, doneTask, partTask, doneAllDay, openAllDay];
  const records: Record<string, TuDayRecord[]> = {
    't-part': [mkRecord('t-part', TODAY, { amount: 20, percent: 67, done_kind: 'partial' })],
  };
  const store = makeMockStore({ tasks, repeats: [doneRep], occurrences: [doneOcc], records });

  // 1. Non-draggable & non-resizable guards (pure helpers + command builders)
  assert.equal(isBlockDraggable({ kind: 'task', done: true, task: doneTask }), false);
  assert.equal(isBlockResizable({ kind: 'task', done: true, task: doneTask }), false);
  assert.equal(isBlockDraggable({ kind: 'task', done: false, task: openTask }), true);
  assert.equal(isBlockResizable({ kind: 'task', done: false, task: openTask }), true);

  assert.deepEqual(
    buildTimeGridDrop(store, { kind: 'task', id: 't-done' }, { kind: 'set-time', day: TODAY, time: '10:00' }, TODAY),
    { ok: false, reason: 'done' },
  );
  assert.deepEqual(buildDurationChipOp(doneTask, '1시간'), { ok: false, reason: 'done' });
  assert.deepEqual(buildDurationResizeOp(doneTask, 60), { ok: false, reason: 'done' });

  // 2. Rendered grid: done normal + repeat + partial blocks stay visible (with ✓), done all-day chip hidden, no resize handle on done blocks
  const gridHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store,
    tasks,
    repeats: [doneRep],
    occurrences: [doneOcc],
    paused: new Set<string>(),
    today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    onOpenTaskDetail: () => {},
    initialPref: { view: 'day', folded: false },
    nowMinutes: 600,
  }));

  assert.ok(gridHtml.includes('data-v4-time-block="t-done"'));
  assert.ok(gridHtml.includes('data-v4-time-block="t-part"'));
  assert.ok(gridHtml.includes('data-v4-repeat-block="rep|r-done|' + TODAY + '"'));
  assert.ok(gridHtml.includes('data-v4-done-block="true"'));
  assert.ok(gridHtml.includes('data-v4-done-part="true"'));
  assert.ok(gridHtml.includes('여기까지'));
  assert.ok(gridHtml.includes('✓'));

  // All-day strip shows open chip and hides done chip
  assert.ok(gridHtml.includes('data-v4-allday-chip="t-allday-open"'));
  assert.ok(!gridHtml.includes('data-v4-allday-chip="t-allday-done"'), 'done chip hidden in all-day strip');

  // Open task keeps resize handle; done blocks have NO resize handle
  assert.ok(gridHtml.includes('data-v4-resize-handle="t-open"'));
  assert.ok(!gridHtml.includes('data-v4-resize-handle="t-done"'), 'done task block has no resize handle');
  assert.ok(!gridHtml.includes('data-v4-resize-handle="t-part"'), 'partial done task block has no resize handle');

  // 3. Clicking done task block opens done popover with "끝냄 취소" + "자세히" (and NOT duration popover)
  const taskPopHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store,
    tasks,
    repeats: [doneRep],
    occurrences: [doneOcc],
    paused: new Set<string>(),
    today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    onOpenTaskDetail: () => {},
    initialPref: { view: 'day', folded: false },
    initialDonePopoverKey: 't-done',
    nowMinutes: 600,
  }));
  assert.ok(taskPopHtml.includes('data-v4-done-pop="t-done"'));
  assert.ok(taskPopHtml.includes('data-v4-done-uncheck=""') && taskPopHtml.includes('끝냄 취소'));
  assert.ok(taskPopHtml.includes('data-v4-done-detail=""') && taskPopHtml.includes('자세히'));
  assert.ok(taskPopHtml.includes('끝낸 블록은 끌거나 길이를 바꿀 수 없어요'));
  assert.ok(!taskPopHtml.includes('data-v4-duration-pop'));

  // 4. Clicking done repeat block opens done popover with ↻ + "끝냄 취소" + "자세히"
  const repPopHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store,
    tasks,
    repeats: [doneRep],
    occurrences: [doneOcc],
    paused: new Set<string>(),
    today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    onOpenTaskDetail: () => {},
    initialPref: { view: 'day', folded: false },
    initialDonePopoverKey: 'rep|r-done|' + TODAY,
    nowMinutes: 600,
  }));
  assert.ok(repPopHtml.includes('data-v4-done-pop="rep|r-done|' + TODAY + '"'));
  assert.ok(repPopHtml.includes('매일 운동'));
  assert.ok(repPopHtml.includes('끝냄 취소'));
  assert.ok(repPopHtml.includes('자세히'));
  assert.ok(!repPopHtml.includes('data-v4-repeat-tip'));

  // 5. CSS rules keep done blocks muted (~0.5) and remove strikethrough for partial done ("여기까지")
  const css = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8');
  assert.ok(css.includes('.blockDone {') && css.includes('opacity: .5;'));
  assert.ok(css.includes('.blockDone.blockPart .blockTitleText') && css.includes('text-decoration: none;'));
});
