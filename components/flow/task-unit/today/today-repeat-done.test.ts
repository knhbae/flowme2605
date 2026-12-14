import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildDurationChipOp, buildDurationResizeOp, buildTimeGridDrop,
  buildUncheckRepeatCommand, buildUncheckTaskCommand, DELETED_REPEAT_UNCHECK_TIP,
} from '../../../../lib/flow/task-unit/actions/time-grid-commands';
import { isBlockDraggable, isBlockResizable } from '../../../../lib/flow/task-unit/compute/time-grid';
import {
  DONE_SETTLE_MS, planTodayDoneItems, planTodayGroups, readTodayDoneOpen, TODAY_DONE_OPEN_KEY, writeTodayDoneOpen,
} from '../../../../lib/flow/task-unit/compute/today-v4';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock } from '../../../../lib/flow/task-unit/compute/workspace';
import { todayListTasks } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { newFolderId, newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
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
const { PcTimePanel, TodayDoneFold, TodayInlineBlock, V4Days, RepeatRowV4 } = req('./v4-parts') as typeof import('./v4-parts');
const { PreviewContext, SNACK_EVENT } = req('./preview-context') as typeof import('./preview-context');
const { RepeatOccurrenceRow } = req('../repeat/RepeatList') as typeof import('../repeat/RepeatList');
const { TuLineList } = req('../line/TuLineList') as typeof import('../line/TuLineList');
const { createLineInput } = req('../line/use-line-keys') as typeof import('../line/use-line-keys');

const TODAY = '2026-11-26';
const TOMORROW = '2026-11-27';

function mkFolder(id: string, title: string, sortKey = 'm0'): TuFolder {
  return {
    id,
    title,
    icon: null,
    color: null,
    end_date: null,
    parent_id: null,
    pinned: false,
    closed_on: null,
    source: null,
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
    title_snapshot: '',
    memo: null,
    time: null,
    done_item_ids: [],
    detached_task_id: null,
    ext: {},
    at_ms: Date.parse('2026-11-26T09:00:00Z'),
    device_id: 'dev-test',
    seq: 2,
    created_at: '2026-11-26T09:00:00Z',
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
    moved_to: null,
    moved_unit: null,
    late_days: null,
    memo: null,
    do_time: null,
    done_subtask_ids: null,
    source: 'user',
    ext: {},
    at_ms: Date.parse('2026-11-26T09:00:00Z'),
    device_id: 'dev-test',
    seq: 1,
    created_at: '2026-11-26T09:00:00Z',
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
    getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => folders,
    getFolder: (id: string) => folders.find(f => f.id === id),
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getDayMemos: () => [],
    getDayRecords: (id: string) => records[id] ?? [],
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
      openFolder: preview ? noop : undefined,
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

test('오늘 반복 줄은 제목 아래에 반복 표시·폴더·횟수를 한 번씩 두고 시각과 메뉴를 분리한다', async () => {
  await warmV4Parts();
  const folder = mkFolder('health', '건강');
  const count = mkRepeat('stretch', '스트레칭', { folder_id: folder.id, goal: { target: 3, unit: '회' } });
  const timed = mkRepeat('walk', '산책', { time: '09:00' });
  const html = renderTodayBlock({ tasks: [], folders: [folder], repeats: [count, timed] });
  const row = (id: string) => html.split('data-tu-repeat="' + id + '"')[1].split('data-tu-repeat-menu=')[0];
  assert.match(row(count.id), /스트레칭<\/textarea>.*data-v4-repeat-mark=.*aria-label="반복".*data-v4-folder-tag=.*건강<\/button>.*data-v4-record-meta="">0\/3회</);
  assert.equal(html.split('0/3회<').length - 1, 1);
  assert.doesNotMatch(row(timed.id), /data-v4-folder-tag/);
  assert.match(row(timed.id), /산책<\/textarea>.*data-v4-repeat-mark=.*aria-label="반복".*<\/div><\/div>.*data-tone="plain".*>09:00<\/button>/);
});

test('planTodayGroups는 오늘 첫 시간 칸과 반복 회차 시각을 쓰고 동시각에는 할 일, 반복 순서를 지킨다', () => {
  const work = mkFolder('work', '업무', 'a'), home = mkFolder('home', '집', 'b'), gym = mkFolder('gym', '건강', 'c');
  const line = (id: string, time: string | null, depth = 0) => ({ task: mkTask(id, id, { do_time: time }), depth });
  const block = (day: string, start_min: number) => ({
    id: 'block-' + start_min, target_type: 'task' as const, target_id: 'placed', day, start_min, minutes: 30,
    at_ms: 1, device_id: 'test', seq: 1, created_at: TODAY, updated_at: TODAY, deleted_at: null,
  });
  const plan = planTodayGroups({
    today: TODAY, folders: [gym, home, work],
    blocks: [block(TOMORROW, 100), block(TODAY, 980), block(TODAY, 750)],
    folderGroups: [
      { folder: home, lines: [line('home', null), line('child', '07:00', 1), line('placed', null)] },
      { folder: work, lines: [line('late', '15:00'), line('work', null)] },
    ],
    unfiledLines: [line('none', null), line('tie', '12:00:00')],
    openRepeats: [
      { repeat: { id: 'pm', folder_id: work.id }, day: TODAY, title: '퇴근', time: '17:30', status: 'open' },
      { repeat: { id: 'noon', folder_id: gym.id }, day: TODAY, title: '운동', time: '12:00', status: 'open' },
    ],
  });
  assert.deepEqual(plan.timed.map(t => t.item.key), ['tie', 'rep|noon|' + TODAY, 'placed', 'late', 'rep|pm|' + TODAY]);
  assert.deepEqual(plan.namedFolders.flatMap(g => g.items.map(i => i.key)), ['work', 'home']);
  assert.deepEqual(plan.unfiled.items.map(i => i.key), ['none']);
  const parent = plan.namedFolders[1].items[0];
  assert.ok(parent.kind === 'task');
  assert.deepEqual(parent.lines.map(l => l.task.id), ['home', 'child']);
});

test('오늘은 폴더를 가로질러 시각순으로 정렬하고, 시간 없는 일반·반복은 폴더 순서를 지킨다', async () => {
  await warmV4Parts();
  const work = mkFolder('f-work', '업무', 'a');
  const health = mkFolder('f-health', '건강', 'b');
  const tasks = [
    mkTask('t-untimed', '보고서 초안', { folder_id: 'f-work', sort_key: 'a' }),
    mkTask('t-1000', '디자인 리뷰', { folder_id: 'f-work', do_time: '10:00', sort_key: 'b' }),
    mkTask('t-0900', '주간 회의', { folder_id: 'f-work', do_time: '09:00', sort_key: 'c' }),
    mkTask('other', '내일 준비', { folder_id: 'f-health', do_date: TOMORROW }),
    mkTask('sub', '예약 전화', { parent_id: 'other', do_time: '09:30' }),
    mkTask('nested', '원고 읽기', { parent_id: 't-untimed', do_time: '07:00' }),
    mkTask('bare', '우편물 찾기', { do_time: '08:45' }),
    mkTask('bare-last', '분리수거'),
  ];
  const repeats = [
    mkRepeat('r-0900', '아침 스탠드업', { folder_id: 'f-work', time: '09:00' }),
    mkRepeat('r-0830', '이메일 확인', { folder_id: 'f-work', time: '08:30' }),
    mkRepeat('r-untimed', '데일리 로그 작성', { folder_id: 'f-work', time: null }),
    mkRepeat('r-only-folder', '영양제 먹기', { folder_id: 'f-health', time: null }),
    mkRepeat('r-health', '아침 운동', { folder_id: 'f-health', time: '08:00' }),
  ];

  // Compact ↻ mark on inline RepeatRowV4 vs full "반복" badge by default
  const repStore = makeMockStore({ repeats });
  const compactHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: repStore, repeat: repeats[0], day: TODAY, today: TODAY, compactMark: true,
  }));
  assert.ok(compactHtml.includes('data-v4-repeat-mark=""') && compactHtml.includes('aria-label="반복'));
  assert.ok(!compactHtml.includes('data-v4-repeat-badge'));

  const html = renderTodayBlock({ tasks, folders: [work, health], repeats });

  // Today inline repeats use compact ↻ mark (data-v4-repeat-mark), not the old "반복 N" fold row
  assert.ok(html.includes('data-v4-repeat-mark=""'));
  assert.ok(html.includes('aria-label="반복'));
  assert.ok(!html.includes('data-v4-repeat-fold'));

  const ids = [...html.matchAll(/data-tu-(?:line|repeat)="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids, [
    'r-health', 'r-0830', 'bare', 't-0900', 'r-0900', 'sub', 't-1000',
    't-untimed', 'nested', 'r-untimed', 'r-only-folder', 'bare-last',
  ]);
  assert.match(html, /data-v4-subday-parent="other"/);
  assert.equal(html.match(/data-tu-folder-target="f-work"/g)?.length, 1);
  assert.equal(html.match(/data-tu-folder-target="f-health"/g)?.length, 1);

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
  // 머리 3단계 v2 → 오늘 폴더 머리 v2 (12/8): '폴더 없음' is a head like a folder's (last): its name, then the ⌄ that folds.
  assert.match(withFolderHtml, /data-v4-unfiled-head="">[^]*?<span>폴더 없음<\/span>[^]*?<button[^>]*data-v4-folder-fold="__unfiled__"/, 'shows 폴더 없음 head when other folders exist');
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
    mkOcc('r-done-11', TODAY, { status: 'done', done_on: TODAY, time: '11:00', title_snapshot: '오전 스트레칭' }),
    // Tomorrow's occurrence pre-checked today: must NOT be counted in today's done fold
    mkOcc('r-tomorrow', TOMORROW, { status: 'done', done_on: TODAY, time: '08:00', title_snapshot: '내일 미리 체크한 반복' }),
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
  // 오늘 화면 정리 3 (12/5): a done row without a folder has no '폴더 없음' tail (a folder's name stays).
  assert.ok(!doneListHtml.includes('>폴더 없음</span>'));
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
  // 머리 3단계 v2: the level-1 head '다가오는 일' took the thin divider's place. r1: nothing comes after today here (empty
  // days are not shown on a list with tasks), so there is no '다가오는 일' head and no empty day row.
  const upcomingIdx = v4Html.indexOf('data-v4-section-head="upcoming"');
  assert.ok(spacerIdx > 0 && doneIdx > spacerIdx, 'today spacer sits above done fold');
  assert.ok(upcomingIdx === -1 && !v4Html.includes('data-v4-empty='), 'no 다가오는 일 over nothing');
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

test('6. 상단 "지난 기록 보기" 버튼 제거(D6b, SaveBadge 유지) 및 보기 메뉴의 "끝낸 일 보기" 토글 제거(미리보기 전용)', () => {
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

  // 오늘 화면 정리 2 — D6b changed this on purpose: the header's ✓ "지난 기록 보기" button is gone ('지난 날' is the date head ‹
  // and one ⋯ row, today2-d6b.test.ts). CompletedSheet stays for settings' '끝낸 기록'; SaveBadge stays; non-preview unchanged.
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(!tuTodaySrc.includes('data-v4-past-history'));
  assert.ok(!tuTodaySrc.includes('지난 기록 보기'));
  assert.ok(tuTodaySrc.includes("onClick={()=>{setSettings(false);setSheet('completed');}}>끝낸 기록</button>"));
  assert.ok(tuTodaySrc.includes('<SaveBadge store={store} open={saveOpen} setOpen={setSaveOpen} inlineSheet={false}/>'));
  assert.ok(tuTodaySrc.includes('<SaveSheet store={store} open={saveOpen} setOpen={setSaveOpen} choose={chooseConflict}/>'));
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
  const doneOcc = mkOcc('r-done', TODAY, { status: 'done', done_on: TODAY, time: '16:00', title_snapshot: '매일 운동', seq: 3 });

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
  // today v5 r2: a done block shows a small ✓ at its top right (no circle); 끝냄 취소 is in its menu.
  assert.match(gridHtml, /data-v4-time-block="t-done"[^>]*><span data-v4-block-done="" aria-hidden="true">✓<\/span>/);
  assert.ok(!gridHtml.includes('data-v4-block-check="t-done"'));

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

/** Stateful hook harness to drive a single React function component across multiple renders and layout effects. */
function createComponentHarness<P>(Comp: (props: P) => React.ReactNode, preview = true, runEffects = true) {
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
      useReducer: (_r: unknown, init: unknown) => [init, () => {}],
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
      useContext: (ctx: { _currentValue?: unknown }) => (ctx === PreviewContext ? preview : ctx._currentValue),
      useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
    };
    if (internals) internals.H = dispatcher;
    let tree: React.ReactNode;
    try {
      tree = Comp(props);
    } finally {
      if (internals) internals.H = prev;
    }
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

function writingToday(tasks: TuTask[], repeats: TuRepeat[] = []) {
  const folders = [mkFolder('work', '업무'), mkFolder('home', '생활')];
  const store = makeMockStore({ tasks, folders, repeats });
  const day = createComponentHarness(DayBlock);
  const inline = createComponentHarness(TodayInlineBlock);
  const list = createComponentHarness(TuLineList);
  const noop = () => {};
  function render() {
    const el = day.render({
      block: getBlock(buildTaskBlocks(todayListTasks(tasks, TODAY), folders, TODAY), 'day', TODAY), today: TODAY, store,
      todayRepeats: projectRepeats(repeats, [], TODAY, TODAY, TODAY),
      menu: noop, menuBlock: null, childOf: null, memoId: null, onMemoClose: noop, editing: noop,
      heldIds: new Set(), conflicts: new Map(), showHeld: noop, choose: noop, moveGroup: noop, showBlank: false,
      v4: { head: '오늘', headClass: '', onHead: noop, foldDone: false, todayFoldDone: true, foldClass: '' },
    }) as React.ReactElement<React.ComponentProps<typeof TodayInlineBlock>>;
    return inline.render(el.props);
  }
  function group(tree: React.ReactNode, id: string) {
    const slot = findElements(tree, el => el.props['data-tu-place'] === '' && !!findElements(el, child =>
      child.type === TuLineList && (child.props.mixedItems as { id?: string; key?: string }[]).some(it => (it.id ?? it.key) === id)).length)[0];
    assert.ok(slot, id + ' must have a visible slot');
    return slot;
  }
  function editors(slot: React.ReactNode) {
    const el = findElements(slot, e => e.type === TuLineList)[0];
    const tree = list.render(el.props as React.ComponentProps<typeof TuLineList>);
    return findElements(tree, e => !!e.props.actions).map(e => e.props as
      { id: string; actions: import('../line/TuLine').LineActions });
  }
  const editor = (slot: React.ReactNode, id: string) => editors(slot).find(e => e.id === id);
  return { store, render, group, editor, editors, close() { list.unmount(); inline.unmount(); day.unmount(); } };
}

function withHeldLines(tasks: TuTask[], run: (lines: ReturnType<typeof writingToday> & {
  slot: () => React.ReactElement<Record<string, unknown>>; committed: import('../../../../lib/flow/task-unit/model/ops').TuOp[];
}) => void) {
  const view = writingToday(tasks);
  const { CSS, document } = globalThis;
  const committed: import('../../../../lib/flow/task-unit/model/ops').TuOp[] = [];
  try {
    Object.assign(globalThis, { CSS: { escape: String, supports: () => true }, document: { querySelector: () => null } });
    view.store.commitOps = async ops => {
      committed.push(...ops);
      for (const op of ops) {
        if (op.kind === 'task.put') tasks.push(mkTask(op.id, op.row.title, op.row));
        if (op.kind === 'task.set' && op.group === 'order') view.store.getTask(op.id)!.sort_key = op.value.sort_key;
      }
    };
    const slot = () => view.group(view.render(), 'a');
    (slot().props.onFocusCapture as (e: unknown) => void)({ target: { matches: () => true } });
    run({ ...view, slot, committed });
  } finally { view.close(); Object.assign(globalThis, { CSS, document }); }
}
const workLine = (id: string, sort_key = id) => mkTask(id, id.toUpperCase(), { folder_id: 'work', sort_key });
const inputLine = (value: string) => ({ value } as HTMLTextAreaElement);

test('오늘 A·B·C 중 B가 하는 중이면 C 앞 Backspace는 B에 붙이지도 C를 지우지도 않는다', () => {
  const b = workLine('b');
  b.ext = { ongoing: { mode: 'active', started_on: TODAY, active_since: TODAY } };
  withHeldLines([workLine('a'), b, workLine('c')], ({ slot, editors, committed }) => {
    const drawn = editors(slot());
    assert.deepEqual(drawn.map(e => e.id), ['a', 'c']);
    drawn[1].actions.back('c', inputLine('C'));
    assert.deepEqual(committed, []);
  });
});

test('오늘 A 아래 C를 편집할 때 동기화된 B는 메모·하위 전환 대상이 될 수 없다', () => {
  const tasks = [workLine('a'), workLine('c')];
  withHeldLines(tasks, ({ slot, editors }) => {
    const target = () => {
      const group = slot();
      const drawn = editors(group);
      assert.deepEqual(drawn.map(e => e.id), ['a', 'c']);
      return drawn[1].actions.above('c', tasks[1]);
    };
    assert.equal(target(), 'a');
    tasks.push(workLine('b'));
    assert.equal(target(), null);
  });
});

test('오늘 화면과 저장 순서가 일치할 때만 Backspace로 두 줄을 합친다', () => {
  const a = workLine('a'), c = workLine('c');
  withHeldLines([a, c], ({ slot, editors, committed }) => {
    const actions = editors(slot())[1].actions;
    c.sort_key = a.sort_key;
    actions.back('c', inputLine('C'));
    assert.equal(committed.length, 0, 'ambiguous equal keys');
    c.sort_key = 'c';
    a.folder_id = 'home';
    actions.back('c', inputLine('C'));
    assert.equal(committed.length, 0, 'moved away while the editor was open');
    a.folder_id = 'work';
    actions.back('c', inputLine('C'));
    assert.deepEqual(committed.map(op => [op.kind, op.id]), [['task.set', 'a'], ['task.delete', 'c']]);
  });
});

test('오늘 같은 키 A·B 사이에서 Enter로 연 줄은 B보다 앞에 저장되고 A 바로 아래다', () => {
  const a = workLine('a'), b = workLine('b', a.sort_key), c = workLine('c');
  withHeldLines([a, b, c], ({ slot, editors }) => {
    const { actions } = editors(slot())[0];
    actions.split('a', inputLine('A'), ['A', ''], 0, actions.place('a'));
    const drawn = editors(slot());
    const fresh = drawn[1];
    assert.deepEqual(drawn.map(e => e.id), ['a', fresh.id, 'b', 'c']);
    const key = fresh.actions.place(fresh.id).sort_key;
    assert.ok(a.sort_key < key && key < b.sort_key && b.sort_key < c.sort_key, [a.sort_key, key, b.sort_key, c.sort_key].join(' < '));
    assert.equal(fresh.actions.above(fresh.id, fresh.actions.place(fresh.id)), a.id);
    assert.equal(c.sort_key, 'c');
  });
});

test('오늘 편집 중 바로 아래 줄의 키가 바뀌어도 Enter는 화면에 남은 두 줄 사이에 넣는다', () => {
  for (const changed of ['a', '0']) {
    const a = workLine('a'), next = workLine('0', 'b');
    withHeldLines([a, next], ({ slot, editors }) => {
      const { actions } = editors(slot())[0];
      next.sort_key = changed; // on a tie, the id now sorts before A
      actions.split(a.id, inputLine('A'), ['A', ''], 0, actions.place(a.id));
      const [, fresh, last] = editors(slot());
      assert.equal(last.id, next.id);
      const key = fresh.actions.place(fresh.id).sort_key;
      const [low, high] = [a.sort_key, next.sort_key].sort();
      assert.ok(low < key && key < high, [low, key, high].join(' < '));
      assert.equal(a.sort_key, 'a');
    });
  }
});

test('오늘 A → Enter → B → Enter → 빈 줄 Backspace 뒤 B가 포커스를 받을 수 있게 남는다', () => {
  withHeldLines([workLine('a')], ({ slot, editors, store }) => {
    const next = (value: string) => {
      const { id, actions } = editors(slot()).at(-1)!;
      actions.editing(id, true);
      actions.split(id, inputLine(value), [value, ''], 0, actions.place(id));
      return editors(slot()).at(-1)!;
    };
    const b = next('A'), blank = next('B');
    assert.equal(store.getTask(b.id)?.title, 'B');
    blank.actions.editing(blank.id, true);
    blank.actions.back(blank.id, inputLine(''));
    assert.deepEqual(editors(slot()).map(e => e.id), ['a', b.id]);
  });
});

test('오늘 편집 중 5개에서 4개가 되어도 반복 줄은 펼친 목록에 그대로 있고 편집이 끝나면 접기 버튼이 사라진다', () => {
  const tasks = ['a', 'b', 'c'].map(id => mkTask(id, id, { folder_id: 'work' }));
  tasks.push(mkTask('tomorrow', '내일', { folder_id: 'work', do_date: TOMORROW }), mkTask('child', '전화', { parent_id: 'tomorrow' }));
  const view = writingToday(tasks, [mkRepeat('r', '산책', { folder_id: 'work' })]);
  const fold = (tree: React.ReactNode) => findElements(tree, el => !!el.props.onToggle && el.props.count === 5)[0];
  const key = 'rep|r|' + TODAY;
  try {
    (fold(view.render()).props.onToggle as () => void)();
    const slot = view.group(view.render(), key);
    const target = { matches: () => true };
    (slot.props.onFocusCapture as ((e: unknown) => void) | undefined)?.({ target });
    tasks[0] = { ...tasks[0], status: 'done', done_on: TODAY };
    const editing = view.render();
    assert.equal(fold(editing)?.props.open, true, 'the repeat editor lost its expanded list during editing');
    const after = view.group(editing, key);
    (after.props.onBlurCapture as ((e: unknown) => void) | undefined)?.({ target, relatedTarget: null });
    assert.equal(fold(view.render()), undefined);
  } finally { view.close(); }
});

test('오늘 시각 있는 제목 중간에서 Enter를 누르면 다섯 번째가 될 뒷부분도 원래 목록에서 즉시 입력할 수 있다', () => {
  const source = mkTask('timed', '계획검토', { folder_id: 'work', do_time: '09:00', sort_key: 'a' });
  const tasks = [source, ...['b', 'c', 'd', 'e'].map(id => mkTask(id, id, { folder_id: 'work' }))];
  const view = writingToday(tasks);
  const { CSS, document } = globalThis;
  try {
    Object.assign(globalThis, { CSS: { escape: String, supports: () => true }, document: { querySelector: () => null } });
    view.store.commitOps = async ops => {
      for (const op of ops) if (op.kind === 'task.put') tasks.push(mkTask(op.id, op.row.title, op.row));
    };
    const slot = view.group(view.render(), source.id);
    (slot.props.onFocusCapture as (e: unknown) => void)({ target: { matches: () => true } });
    const { actions } = view.editor(slot, source.id)!;
    actions.editing(source.id, true);
    actions.split(source.id, { value: source.title } as HTMLTextAreaElement, ['계획', '검토'], 0, actions.place(source.id));
    const next = tasks.find(t => t.title === '검토')!;
    assert.equal(next.folder_id, 'work');
    assert.ok(!next.do_time);
    const writing = view.render();
    assert.ok(view.editor(view.group(writing, source.id), next.id), 'Enter focus target must be mounted before focus()');
    assert.equal(findElements(writing, el => el.type === TuLineList && (el.props.ids as string[]).includes(next.id)).length, 0,
      'only the active list owns the draft');
    (slot.props.onBlurCapture as (e: unknown) => void)({ relatedTarget: null });
    const fold = findElements(view.render(), el => el.props.count === 5 && !!el.props.onToggle)[0];
    (fold.props.onToggle as () => void)();
    assert.equal(findElements(view.render(), el => el.type === TuLineList && (el.props.ids as string[]).includes(next.id)).length, 1);
  } finally { view.close(); Object.assign(globalThis, { CSS, document }); }
});

test('오늘 09시와 10시가 연이어 보일 때만 전환하고, Enter 두 번 모두 실제 형제 사이에 넣는다', () => {
  const nine = mkTask('nine', '준비', { folder_id: 'work', do_time: '09:00', sort_key: 'a' });
  const ten = mkTask('ten', '회의', { folder_id: 'work', do_time: '10:00', sort_key: 'z' });
  const other = mkTask('other', '장보기', { folder_id: 'home', sort_key: 'b' });
  const tasks = [ten, other, nine];
  const view = writingToday(tasks);
  try {
    const slot = view.group(view.render(), ten.id);
    const { todayOrder: order } = findElements(slot, el => el.type === TuLineList)[0].props as React.ComponentProps<typeof TuLineList>;
    assert.ok(order);
    const above = () => view.editor(view.group(view.render(), ten.id), ten.id)!.actions.above(ten.id, ten);
    assert.equal(above(), nine.id);
    other.do_time = '09:30';
    assert.equal(above(), null, 'another timed row breaks the visible pair');
    other.do_time = null;
    tasks.push(mkTask('child', '장소', { parent_id: nine.id, sort_key: 'c' }));
    assert.equal(above(), null, 'a child is drawn immediately above 10:00');
    assert.deepEqual(order.siblings({ folder_id: null, parent_id: nine.id }).map(t => t.id), ['child']);
    tasks.pop();
    const { belowPlan } = req('../line/split-merge') as typeof import('../line/split-merge');
    const insert = () => {
      const { draft } = belowPlan(nine, order.following(nine.id, nine, new Map()), 'aa', TODAY);
      const row = mkTask(draft.id, '새 줄', draft.place);
      tasks.push(row);
      return row;
    };
    const first = insert(), second = insert();
    assert.ok(nine.sort_key < second.sort_key && second.sort_key < first.sort_key && first.sort_key < ten.sort_key);
    assert.equal(above(), null, 'new untimed siblings bound Enter but cannot take a memo from the timed list');
    assert.deepEqual(order.siblings(nine).map(t => t.id), [nine.id, second.id, first.id, ten.id]);
  } finally { view.close(); }
});

test('일반 줄과 반복 줄의 폴더 이름은 각각 그 폴더를 한 번 연다', () => {
  const folders = [mkFolder('work', '업무', 'a'), mkFolder('home', '집', 'b')];
  const tasks = [mkTask('task', '출근', { folder_id: 'work', do_time: '09:00' }), mkTask('bare', '택배')];
  const repeats = [mkRepeat('repeat', '청소', { folder_id: 'home', time: '08:00' })];
  const store = makeMockStore({ tasks, folders, repeats });
  const opened: (string | null)[] = [];
  const harness = createComponentHarness(TodayInlineBlock);
  const tags: React.ReactNode[] = [];
  try {
    harness.render({
      block: getBlock(buildTaskBlocks(tasks, folders, TODAY), 'day', TODAY),
      today: TODAY, store, unit: 'day', date: TODAY, scope: null, doTime: null,
      todayRepeats: projectRepeats(repeats, [], TODAY, TODAY, TODAY),
      openFolder: id => opened.push(id), showBlank: false, showGroupMove: false,
      dayName: '오늘', headAttrs: {}, sectionRef: { current: null }, settleOn: false, settleNow: new Set(),
      v4: { head: null, hideHead: true, headClass: '', onHead() {}, foldDone: true, foldClass: '' },
      renderLineList: (_lines, _base, _place, _before, _blank, _key, items, tag) => {
        for (const item of items ?? []) {
          if (item.kind === 'task') tags.push(tag);
          else tags.push((item.node as React.ReactElement<{ folderTag?: React.ReactNode }>).props.folderTag);
        }
        return null;
      },
    });
    assert.deepEqual(opened, []);
    const buttons = findElements(tags, el => el.type === 'button');
    assert.equal(buttons.length, 2);
    for (const button of buttons) {
      assert.equal(button.props['aria-expanded'], undefined);
      (button.props.onClick as () => void)();
    }
    assert.deepEqual(opened, ['home', 'work']);
  } finally {
    harness.unmount();
  }
});

test('8. r2 P1 IME: compose in C while repeat B completes and settles; B defers until compositionend + 1 frame, C keeps its node/key, full composed text saves', async () => {
  await warmV4Parts();
  const owner = 'ime-repeat-settle-test';
  const clock = Date.parse(TODAY + 'T10:00:00Z');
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
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    },
    transport: async reqArg => server.handle(owner, reqArg),
    wait: async () => {},
  });

  // Intercept setTimeout(DONE_SETTLE_MS) and requestAnimationFrame deterministically
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origRaf = (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame }).requestAnimationFrame;
  const origCancelRaf = (globalThis as { cancelAnimationFrame?: typeof cancelAnimationFrame }).cancelAnimationFrame;
  const settleTimers = new Map<number, () => void>();
  const rafQueue = new Map<number, FrameRequestCallback>();
  let nextTimerId = 1000;
  let nextRafId = 1;

  (globalThis as unknown as { setTimeout: typeof setTimeout }).setTimeout = ((fn: () => void, ms?: number) => {
    if (ms === DONE_SETTLE_MS) {
      const id = ++nextTimerId;
      settleTimers.set(id, fn);
      return id as unknown as ReturnType<typeof setTimeout>;
    }
    return origSetTimeout(fn, ms);
  }) as typeof setTimeout;
  (globalThis as unknown as { clearTimeout: typeof clearTimeout }).clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    const num = Number(id);
    if (settleTimers.has(num)) {
      settleTimers.delete(num);
      return;
    }
    origClearTimeout(id);
  }) as typeof clearTimeout;
  (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame }).requestAnimationFrame = (cb: FrameRequestCallback) => {
    const id = ++nextRafId;
    rafQueue.set(id, cb);
    return id;
  };
  (globalThis as { cancelAnimationFrame?: typeof cancelAnimationFrame }).cancelAnimationFrame = (id: number) => {
    rafQueue.delete(id);
  };

  const dayHarness = createComponentHarness(DayBlock, true);
  const inlineHarness = createComponentHarness(TodayInlineBlock, true);
  const listHarness = createComponentHarness(TuLineList, true);

  try {
    const folderId = newFolderId();
    const otherFolder = newFolderId();
    const taskAId = newTaskId();
    const repeatBId = newRepeatId();
    const taskCId = newTaskId();
    await store.commitOps([
      { kind: 'folder.put', id: folderId, opId: newOpId(), at: clock, row: { title: '업무', sort_key: 'a' } },
      { kind: 'folder.put', id: otherFolder, opId: newOpId(), at: clock, row: { title: '건강', sort_key: 'b' } },
      { kind: 'task.put', id: taskAId, opId: newOpId(), at: clock + 1, row: { title: '09시 일반 A', do_unit: 'day', do_date: TODAY, do_time: '09:00', folder_id: folderId, parent_id: null, sort_key: 'a' } },
      { kind: 'repeat.put', id: repeatBId, opId: newOpId(), at: clock + 2, row: { title: '10시 반복 B', memo: null, folder_id: otherFolder, time: '10:00', checklist: [], rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, notify_off: false } },
      { kind: 'task.put', id: taskCId, opId: newOpId(), at: clock + 3, row: { title: '11시 일반 C', do_unit: 'day', do_date: TODAY, do_time: '11:00', folder_id: folderId, parent_id: null, sort_key: 'c' } },
    ]);
    await store.flush();

    const makeProps = (): React.ComponentProps<typeof DayBlock> => {
      const folders = store.getFolders();
      const blocks = buildTaskBlocks(store.getTasks(), folders, TODAY);
      const todayBlock = getBlock(blocks, 'day', TODAY);
      const todayRepeats = projectRepeats(store.getRepeats(), store.getOccurrences(), TODAY, TODAY, TODAY).filter(r => r.unit === 'day');
      const noop = () => {};
      return {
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
        showBlank: false,
        v4: {
          head: '오늘',
          headClass: '',
          onHead: noop,
          foldDone: true,
          hideDone: false,
          todayFoldDone: true,
          foldClass: '',
        },
      };
    };

    const inspectMixed = (dayTree: React.ReactNode) => {
      const inlineEl = dayTree as React.ReactElement<React.ComponentProps<typeof TodayInlineBlock>>;
      const tree = inlineHarness.render(inlineEl.props);
      const timed = findElements(tree, el => el.props?.['data-v4-timed'] === '');
      const childKeys = React.Children.toArray(timed).map(c => (c as React.ReactElement).key);
      const editor = timed.find(el => el.key === taskCId);
      assert.ok(editor, 'the timed section containing C keeps C’s own key');
      const listEl = findElements(editor, el => el.type === TuLineList)[0];
      const renderedList = listHarness.render(listEl.props as React.ComponentProps<typeof TuLineList>) as React.ReactElement<{ children: React.ReactElement[] }>;
      assert.deepEqual(renderedList.props.children.map(c => c.key), [taskCId], 'the editor stays under the same keyed list');
      const doneFold = findElements(tree, el => el.type === TodayDoneFold)[0];
      const doneEntries = (doneFold?.props.entries ?? []) as Array<{ key: string }>;
      const section = tree as React.ReactElement<{
        onCompositionStart?: (e: { target: EventTarget }) => void;
        onCompositionEnd?: (e: { target: EventTarget }) => void;
      }>;
      return { listKey: listEl.key, childKeys, doneKeys: doneEntries.map(e => e.key), section };
    };

    // 1. A and C belong to one folder. B in another folder must not split or merge C's editor when it settles.
    const before = inspectMixed(dayHarness.render(makeProps()));
    assert.equal(before.listKey, 'f-' + folderId);
    assert.deepEqual(before.childKeys, ['.$' + taskAId, '.$rep|' + repeatBId + '|' + TODAY, '.$' + taskCId]);
    assert.deepEqual(before.doneKeys, []);

    // 2. B completes (and server confirms) -> starts 3s settle wait; meanwhile user focuses C and begins Korean IME composition.
    const liveRep = store.getRepeats().find(r => r.id === repeatBId)!;
    await setOccurrence(store, liveRep, TODAY, { status: 'done', percent: 100 });
    await store.flush();
    const afterComplete = inspectMixed(dayHarness.render(makeProps()));
    assert.equal(afterComplete.listKey, 'f-' + folderId);
    assert.deepEqual(afterComplete.childKeys, ['.$' + taskAId, '.$rep|' + repeatBId + '|' + TODAY, '.$' + taskCId], 'B stays in place during settle');
    assert.equal(settleTimers.size, 1, 'DONE_SETTLE_MS timer armed');

    // Simulate composing in C's textarea node (keeping the exact node object reference)
    type SyntheticTextarea = {
      value: string;
      selectionStart: number;
      selectionEnd: number;
      scrollHeight: number;
      style: { height: string };
      setSelectionRange(this: SyntheticTextarea, s: number, e: number): void;
      blur(): void;
    };
    const fakeTextareaObj: SyntheticTextarea = {
      value: '11시 일반 C',
      selectionStart: 8,
      selectionEnd: 8,
      scrollHeight: 24,
      style: { height: '' },
      setSelectionRange(s: number, e: number) { this.selectionStart = s; this.selectionEnd = e; },
      blur() {},
    };
    const fakeTextarea = fakeTextareaObj as unknown as HTMLTextAreaElement;
    const nodeRefBefore = fakeTextarea;
    const fieldRef = { current: fakeTextarea };
    const lineInput = createLineInput(() => ({
      id: taskCId,
      store,
      field: fieldRef,
      place: () => ({ do_unit: 'day', do_date: TODAY, do_time: '11:00', folder_id: folderId, parent_id: null, due_date: null, sort_key: 'c' }),
      split: () => {},
      back: () => {},
      finish: () => {},
      limit: () => {},
    }));
    lineInput.begin();
    afterComplete.section.props.onCompositionStart?.({ target: fakeTextarea });
    lineInput.compositionStart();
    fakeTextarea.value = '한글';
    fakeTextarea.selectionStart = fakeTextarea.selectionEnd = 2;
    lineInput.input(fakeTextarea, true);

    // 3. The 3s settle timer fires WHILE C is composing -> move into done fold MUST be deferred!
    for (const [id, fn] of [...settleTimers]) {
      settleTimers.delete(id);
      fn();
    }
    const duringCompose = inspectMixed(dayHarness.render(makeProps()));
    assert.deepEqual(
      duringCompose.childKeys,
      ['.$' + taskAId, '.$rep|' + repeatBId + '|' + TODAY, '.$' + taskCId],
      'B stays deferred while C is composing',
    );
    assert.deepEqual(duringCompose.doneKeys, [], 'B has not moved to done fold during IME composition');

    // 4. User finishes composing ("한글 조합 완료") -> compositionend fires; B STILL waits one animation frame!
    fakeTextarea.value = '한글 조합 완료';
    fakeTextarea.selectionStart = fakeTextarea.selectionEnd = fakeTextarea.value.length;
    lineInput.compositionEnd(fakeTextarea);
    const rafBeforeCompEnd = rafQueue.size;
    duringCompose.section.props.onCompositionEnd?.({ target: fakeTextarea });
    assert.equal(rafQueue.size - rafBeforeCompEnd, 1, 'deferred settle waits one animation frame after compositionend');

    const rightAfterCompEnd = inspectMixed(dayHarness.render(makeProps()));
    assert.deepEqual(rightAfterCompEnd.doneKeys, [], 'still deferred until the animation frame runs');

    // 5. One animation frame runs -> B moves into done fold; TuLineList & C keep exact same key/node; full composed text saves!
    for (const [id, cb] of [...rafQueue]) {
      rafQueue.delete(id);
      cb(16);
    }
    const afterSettle = inspectMixed(dayHarness.render(makeProps()));
    assert.equal(afterSettle.listKey, before.listKey, 'TuLineList keeps the exact same stable key (no remount)');
    assert.deepEqual(afterSettle.childKeys, ['.$' + taskAId, '.$' + taskCId], 'only B removed; A and C keep their stable id keys');
    assert.deepEqual(afterSettle.doneKeys, ['rep|' + repeatBId + '|' + TODAY], 'B moved cleanly into TodayDoneFold');
    assert.equal(fieldRef.current, nodeRefBefore, 'C keeps its exact textarea node instance');

    // End edit and flush to backend -> full composed text "한글 조합 완료" is persisted!
    lineInput.end();
    await store.flush();
    assert.equal(store.getTask(taskCId)?.title, '한글 조합 완료');
    const persistedC = server.inspectBackup(owner).rows.tasks.find(t => t.id === taskCId);
    assert.equal(persistedC?.title, '한글 조합 완료', 'full composed text saved to backend');

    // 6. The unfiled list keeps a stable section key.
    const inlineBlockSrc = fs.readFileSync(path.join(__dirname, 'TodayInlineBlock.tsx'), 'utf8');
    assert.ok(!inlineBlockSrc.includes("'t-' + idx"), 'no index-based chunk keys in TodayInlineBlock');
    assert.ok(inlineBlockSrc.includes('key="unfiled-group"'), 'unfiled group keeps stable wrapper key when showUnfiledHead flips');
  } finally {
    dayHarness.unmount();
    inlineHarness.unmount();
    listHarness.unmount();
    (globalThis as unknown as { setTimeout: typeof setTimeout }).setTimeout = origSetTimeout;
    (globalThis as unknown as { clearTimeout: typeof clearTimeout }).clearTimeout = origClearTimeout;
    (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame }).requestAnimationFrame = origRaf;
    (globalThis as { cancelAnimationFrame?: typeof cancelAnimationFrame }).cancelAnimationFrame = origCancelRaf;
    store.close();
  }
});

test('9. r2 P2: grid 끝냄 취소 on a prior-day block targets the block date (not today) for goal and partial tasks', async () => {
  const owner = 'prior-day-grid-uncheck-test';
  const priorDay = '2026-11-24';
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
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    },
    transport: async reqArg => server.handle(owner, reqArg),
    wait: async () => {},
  });

  const panelHarness = createComponentHarness(PcTimePanel, true, false);
  try {
    const taskId = newTaskId();
    await store.commitOps([
      {
        kind: 'task.put', id: taskId, opId: newOpId(), at: clock,
        row: { title: '어제 진행 목표', do_unit: 'day', do_date: priorDay, do_time: '13:00', folder_id: null, parent_id: null, sort_key: 'a' },
      },
      {
        kind: 'task.set', group: 'extra', id: taskId, opId: newOpId(), at: clock + 1, base: 0,
        value: { own_values: { goal: { target: 100, unit: '%' } } },
      },
      {
        kind: 'record.put', id: taskId, opId: newOpId(), at: clock + 2, base: 0,
        day: priorDay, percent: 40, amount: 40, end: 'partial',
      },
    ]);
    await store.flush();

    const beforeTask = store.getTask(taskId)!;
    assert.equal(beforeTask.status, 'done');
    assert.equal(store.getDayRecords(taskId).find(r => r.day === priorDay)?.done_kind, 'partial');

    const tree = panelHarness.render({
      store,
      tasks: store.getTasks(),
      repeats: [],
      occurrences: [],
      paused: new Set<string>(),
      today: TODAY,
      monthCalendar: React.createElement('div', null, '월 달력'),
      initialPref: { view: '3day', folded: false },
      initialDonePopoverKey: taskId,
      nowMinutes: 600,
    });

    const uncheckBtn = findElements(tree, el => el.type === 'button' && el.props['data-v4-done-uncheck'] === '')[0];
    assert.ok(uncheckBtn, 'prior-day done popover renders 끝냄 취소 button');
    await (uncheckBtn.props.onClick as () => Promise<void> | void)();
    await store.flush();

    const backup = server.inspectBackup(owner);
    const afterTask = backup.rows.tasks.find(t => t.id === taskId)!;
    const priorRec = backup.rows.dayRecords.find(r => r.task_id === taskId && r.day === priorDay);
    const todayRec = backup.rows.dayRecords.find(r => r.task_id === taskId && r.day === TODAY);

    assert.equal(afterTask.status, 'open', 'prior-day task reopened');
    assert.ok(priorRec, 'prior-day record updated in place');
    assert.equal(priorRec?.done_kind, null, 'prior-day partial done_kind cleared');
    assert.equal(priorRec?.percent, 40, 'prior-day progress preserved at 40%');
    assert.equal(todayRec, undefined, 'MUST NOT write a spurious record on today');
  } finally {
    panelHarness.unmount();
    store.close();
  }
});

test('10. r2 P2: deleted repeat done occurrence disables cancel button and shows "반복이 지워져서 되돌릴 수 없어요" if tapped anyway', async () => {
  await warmV4Parts();
  const deletedRep = mkRepeat('rep-deleted-1', '지워진 매일 운동', {
    time: '09:00',
    deleted_at: '2026-11-26T10:30:00Z',
  });
  const doneOcc = mkOcc(deletedRep.id, TODAY, {
    status: 'done',
    percent: 100,
    done_on: TODAY,
    time: '09:00',
    title_snapshot: deletedRep.title,
    seq: 4,
  });

  // 1. Command builder refuses deleted repeat with exact guidance message
  assert.deepEqual(
    buildUncheckRepeatCommand(deletedRep, TODAY, doneOcc, TODAY, doneOcc.seq),
    { ok: false, reason: 'missing', message: DELETED_REPEAT_UNCHECK_TIP },
  );

  // 2. TodayDoneFold renders disabled cancel button for deleted repeat's done occurrence
  const committed: unknown[][] = [];
  const store = {
    ...makeMockStore({ repeats: [deletedRep], occurrences: [doneOcc] }),
    commitOps: async (ops: readonly unknown[]) => { committed.push([...ops]); },
  } as unknown as TuStore;
  const projected = projectRepeats([deletedRep], [doneOcc], TODAY, TODAY, TODAY).filter(r => r.status === 'done');
  assert.equal(projected.length, 1, 'deleted repeat done occurrence still projects on today');

  const foldHtml = renderTodayBlock({
    tasks: [],
    repeats: [deletedRep],
    occurrences: [doneOcc],
    initialDoneOpen: true,
  });
  const uncheckAttr = `data-v4-done-uncheck="rep|${deletedRep.id}|${TODAY}"`;
  const btnIdx = foldHtml.indexOf(uncheckAttr);
  assert.ok(btnIdx >= 0, 'done fold renders cancel button element');
  const btnTag = foldHtml.slice(foldHtml.lastIndexOf('<button', btnIdx), foldHtml.indexOf('>', btnIdx) + 1);
  assert.ok(btnTag.includes('disabled=""'), 'TodayDoneFold disables cancel button when repeat rule is deleted');
  assert.ok(btnTag.includes('data-v4-repeat-deleted="true"'));

  // 3. PcTimePanel done popover also disables cancel button and explains why
  const popHtml = renderToStaticMarkup(React.createElement(PcTimePanel, {
    store,
    tasks: [],
    repeats: [deletedRep],
    occurrences: [doneOcc],
    paused: new Set<string>(),
    today: TODAY,
    monthCalendar: React.createElement('div', null, '월 달력'),
    initialPref: { view: 'day', folded: false },
    initialDonePopoverKey: `rep|${deletedRep.id}|${TODAY}`,
    nowMinutes: 600,
  }));
  const popBtnIdx = popHtml.indexOf('data-v4-done-uncheck=""');
  assert.ok(popBtnIdx >= 0);
  const popBtnTag = popHtml.slice(popHtml.lastIndexOf('<button', popBtnIdx), popHtml.indexOf('>', popBtnIdx) + 1);
  assert.ok(popBtnTag.includes('disabled=""'), 'PcTimePanel disables 끝냄 취소 when repeat rule is deleted');
  assert.ok(popHtml.includes(DELETED_REPEAT_UNCHECK_TIP));

  // 4. If tapped anyway (e.g. race before UI updates), BOTH TodayDoneFold and PcTimePanel show exact Korean snackbar
  const snacks: string[] = [];
  const origWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    dispatchEvent: (ev: { type?: string; detail?: { text?: string } }) => {
      if (ev.type === SNACK_EVENT && ev.detail?.text) snacks.push(ev.detail.text);
      return true;
    },
  };
  const foldHarness = createComponentHarness(TodayDoneFold, true);
  const panelHarness = createComponentHarness(PcTimePanel, true, false);
  try {
    const foldTree = foldHarness.render({
      store,
      today: TODAY,
      entries: [{ kind: 'repeat', key: `rep|${deletedRep.id}|${TODAY}`, entry: projected[0], folderTitle: null, time: '09:00' }],
      hasAnyFolder: false,
      open: true,
      onToggle: () => {},
    });
    const foldBtn = findElements(foldTree, el => el.type === 'button' && el.props['data-v4-done-uncheck'] === `rep|${deletedRep.id}|${TODAY}`)[0];
    assert.ok(foldBtn);
    await (foldBtn.props.onClick as () => Promise<void> | void)();

    const panelTree = panelHarness.render({
      store,
      tasks: [],
      repeats: [deletedRep],
      occurrences: [doneOcc],
      paused: new Set<string>(),
      today: TODAY,
      monthCalendar: React.createElement('div', null, '월 달력'),
      initialPref: { view: 'day', folded: false },
      initialDonePopoverKey: `rep|${deletedRep.id}|${TODAY}`,
      nowMinutes: 600,
    });
    const panelBtn = findElements(panelTree, el => el.type === 'button' && el.props['data-v4-done-uncheck'] === '')[0];
    assert.ok(panelBtn);
    await (panelBtn.props.onClick as () => Promise<void> | void)();

    assert.deepEqual(snacks, [DELETED_REPEAT_UNCHECK_TIP, DELETED_REPEAT_UNCHECK_TIP]);
    assert.equal(committed.length, 0, 'no ops committed for deleted repeat');
  } finally {
    foldHarness.unmount();
    panelHarness.unmount();
    (globalThis as { window?: unknown }).window = origWindow;
  }
});

test('11. r3 lazy chunk boundary: preview-only UI lives in v4-parts and first-load modules pull nothing new for non-preview', async () => {
  const lazyParts = await import('./v4-parts');
  assert.equal(typeof lazyParts.TodayInlineBlock, 'function', 'TodayInlineBlock exported from lazy v4-parts');
  assert.equal(typeof lazyParts.TodayDoneFold, 'function', 'TodayDoneFold exported from lazy v4-parts');
  assert.equal(typeof lazyParts.TaskDetail, 'function', 'TaskDetail (with progress timeline) exported from lazy v4-parts');
  assert.equal(typeof lazyParts.FolderJourneyDetail, 'function', 'FolderJourneyDetail (with progress history) exported from lazy v4-parts');
  assert.equal(typeof lazyParts.RepeatRowV4, 'function', 'RepeatRowV4 exported from lazy v4-parts');
  assert.equal(typeof lazyParts.PcTimePanel, 'function', 'PcTimePanel exported from lazy v4-parts');

  const dayBlockSrc = fs.readFileSync(path.join(__dirname, 'DayBlock.tsx'), 'utf8');
  assert.match(dayBlockSrc, /v4Part\(['"]TodayInlineBlock['"]\)/, 'DayBlock loads TodayInlineBlock via v4Part');
  for (const forbidden of [
    './TodayDoneFold',
    './TodayInlineBlock',
    'time-grid-commands',
    'compute/time-grid',
    'repeat/edit-model',
    'today-repeat-done',
    'planTodayGroups',
    'planTodayDoneItems',
    'readTodayDoneOpen',
    'writeTodayDoneOpen',
    'progress-notes',
    'folder-journey-open',
    'detail-autosave',
  ]) {
    assert.equal(dayBlockSrc.includes(forbidden), false, `DayBlock must not statically import ${forbidden}`);
  }

  for (const rel of ['TuToday.tsx', '../folders/FoldersView.tsx', '../line/TuLine.tsx', '../repeat/RepeatList.tsx']) {
    const src = fs.readFileSync(path.join(__dirname, rel), 'utf8');
    for (const forbidden of [
      'TodayDoneFold',
      'TodayInlineBlock',
      'time-grid-commands',
      'compute/time-grid',
      'repeat/edit-model',
      'compute/progress-notes',
      'folder-journey-open',
      'detail-autosave',
      'RecordParts',
      'record-model',
    ]) {
      assert.equal(src.includes(forbidden), false, `${rel} must not statically import ${forbidden}`);
    }
  }

  // Non-preview DayBlock renders plain tasks and never mounts TodayInlineBlock or TodayDoneFold
  const nonPreviewHtml = renderTodayBlock({
    preview: false,
    tasks: [mkTask('t-np-1', '비미리보기 할 일'), mkTask('t-np-2', '비미리보기 완료', { status: 'done', percent: 100 })],
    repeats: [mkRepeat('r-np-1', '비미리보기 반복')],
  });
  assert.ok(nonPreviewHtml.includes('비미리보기 할 일'));
  assert.ok(!nonPreviewHtml.includes('data-v4-today-done'));
  assert.ok(!nonPreviewHtml.includes('data-v4-unfiled-head'));
});
