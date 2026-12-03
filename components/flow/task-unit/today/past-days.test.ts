// today2 D6a: 지난 날 screen ([모두 | 끝낸 것만] + [폴더 ▾]), CompletedSheet parity, overdue row toggle, and token-only CSS.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { completedHistoryGroups } from '../../../../lib/flow/task-unit/compute/past-days';
import { pastRepeatDays } from '../../../../lib/flow/task-unit/compute/repeat-v12';
import { newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuDayMemo, TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { setOccurrence } from '../../../../lib/flow/task-unit/repeat/commands';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });

const { PastDays } = req('./PastDays') as typeof import('./PastDays');
const { CompletedSheet } = req('../daily/DailyScreens') as typeof import('../daily/DailyScreens');

const TODAY = '2026-12-04';

const mkFolder = (id: string, title: string, over: Partial<TuFolder> = {}): TuFolder => ({
  id, parent_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  color: 'teal', icon: 'folder', end_date: null, pinned: false, closed_on: null, source: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over,
});

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: '2026-12-03', do_time: null, memo: null, status: 'open', percent: 0, done_on: null,
  due_date: null, wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false,
  repeat_from: null, origin: null, own_values: null, seq: 1,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over,
});

const mkRepeat = (id: string, title: string, over: Partial<TuRepeat> = {}): TuRepeat => ({
  id, folder_id: 'f-home', title, memo: null, time: null, checklist: [], rule: { freq: 'daily' },
  start_date: '2026-12-03', ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null,
  ext: {}, delete_batch: null, origin: null, groups: {}, seq: 1,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over,
});

const mkOcc = (repeat_id: string, day: string, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id, day, status: 'done', percent: 100, time: null, done_on: day, title_snapshot: '영어 회화',
  done_item_ids: [], detached_task_id: null, memo: null, ext: {}, at_ms: 0, device_id: 'd',
  seq: 1, created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z', deleted_at: null, ...over,
});

const mkMemo = (id: string, day: string, body: string, folder_id: string | null = null): TuDayMemo => ({
  id, day, body, folder_id, sort_key: id, seq: 1, created_at: '', updated_at: '', deleted_at: null,
  ext: {}, delete_batch: null, origin: null, groups: {},
});

const mkRecord = (task_id: string, day: string, moved_to: string): TuDayRecord => ({
  task_id, day, percent: null, moved_to, moved_unit: 'day', late_days: null, memo: null, do_time: null,
  done_subtask_ids: [], source: 'user', ext: {}, at_ms: null, device_id: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null,
});

function fakeStore(
  tasks: TuTask[],
  folders: TuFolder[],
  repeats: TuRepeat[] = [],
  occurrences: TuOccurrence[] = [],
): TuStore {
  return {
    owner: 'past-test',
    deviceId: 'd1',
    readOnly: false,
    getFolders: () => folders,
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: () => [],
    getRecordNotes: () => [],
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getDayMemos: () => [],
    getConflicts: () => [],
    getTimeBlocks: () => [],
    subscribe: () => () => {},
    subscribeTask: () => () => {},
    subscribeStatus: () => () => {},
    setDone: async () => {},
    commitOps: async () => {},
    endEdit: () => {},
  } as unknown as TuStore;
}

function fixture() {
  const folders = [mkFolder('f-home', '집'), mkFolder('f-work', '회사')];
  const tasks = [
    mkTask('t-laundry', '세탁소 맡기기', { folder_id: 'f-home', do_date: '2026-12-03', status: 'done', percent: 100, done_on: '2026-12-03' }),
    mkTask('t-report', '분기 보고서 표 정리', { folder_id: 'f-work', do_date: '2026-12-03', status: 'open' }),
    mkTask('t-meeting', '주간 회의 준비', { folder_id: 'f-work', do_date: '2026-12-02', status: 'done', percent: 100, done_on: '2026-12-02' }),
    mkTask('t-car', '자동차 점검 예약', { folder_id: 'f-home', do_date: '2026-11-28', status: 'done', percent: 100, done_on: '2026-11-28' }),
  ];
  const repeats = [mkRepeat('r-eng', '영어 회화', { folder_id: 'f-home', start_date: '2026-12-03' })];
  const occurrences = [mkOcc('r-eng', '2026-12-03', { title_snapshot: '영어 회화', done_on: '2026-12-03' })];
  const projected = projectRepeats(repeats, occurrences, '2026-12-03', '2026-12-03', TODAY);
  const repeatDays = pastRepeatDays(projected, new Set(), TODAY);
  const memos = new Map<string | null, readonly TuDayMemo[]>([
    ['2026-12-03', [mkMemo('m1', '2026-12-03', '비 와서 실내 자전거', 'f-home')]],
  ]);
  const history = new Map([
    ['2026-12-01', [{ title: '주간 회의 준비', record: mkRecord('t-meeting', '2026-12-01', '2026-12-02') }]],
  ]);
  const store = fakeStore(tasks, folders, repeats, occurrences);
  return { store, tasks, folders, repeats, occurrences, repeatDays, memos, history };
}

test('[모두] renders chips, overdue row, "끝냄 N · 못 한 일 N" day headers, and drops the long hint', () => {
  const fx = fixture();
  const html = renderToStaticMarkup(React.createElement(PastDays, {
    store: fx.store,
    tasks: fx.tasks,
    repeatDays: fx.repeatDays,
    today: TODAY,
    overdue: 1,
    openOverdue: () => {},
    history: fx.history,
    memos: fx.memos,
    percentOn: () => null,
  }));

  // Chips: [모두 | 끝낸 것만] + [폴더 ▾]
  assert.match(html, /data-v4-past-mode="all"[^>]*>모두<\/button>/);
  assert.match(html, /aria-pressed="true" data-v4-past-mode="all"/);
  assert.match(html, /aria-pressed="false" data-v4-past-mode="done"/);
  assert.match(html, /data-v4-past-folder=""[^>]*>폴더 ▾<\/button>/);

  // Overdue row visible in [모두], long hint removed
  assert.match(html, /data-v4-past-overdue=""[^>]*><span>밀린 일 1개 처리하기<\/span>/);
  assert.doesNotMatch(html, /data-v4-past-hint|지난 날에서도 글자를 고치고/);

  // Day headers show '끝냄 N · 못 한 일 N' and '끝냄 N'
  assert.match(html, /data-tu-past-day="2026-12-03"[^]*?data-v4-past-day-meta="">끝냄 2 · 못 한 일 1<\/span>/);
  assert.match(html, /data-tu-past-day="2026-12-02"[^]*?data-v4-past-day-meta="">끝냄 1<\/span>/);
  assert.match(html, /비 와서 실내 자전거/);
  assert.match(html, /주간 회의 준비/);

  // Overdue row hides when overdue === 0
  const noOverdue = renderToStaticMarkup(React.createElement(PastDays, {
    store: fx.store,
    tasks: fx.tasks,
    repeatDays: fx.repeatDays,
    today: TODAY,
    overdue: 0,
    openOverdue: () => {},
    history: fx.history,
    memos: fx.memos,
    percentOn: () => null,
  }));
  assert.doesNotMatch(noOverdue, /data-v4-past-overdue/);
});

test('[끝낸 것만] hides overdue row and renders the exact same completed items as CompletedSheet', () => {
  const fx = fixture();
  const pastDoneHtml = renderToStaticMarkup(React.createElement(PastDays, {
    store: fx.store,
    tasks: fx.tasks,
    repeatDays: fx.repeatDays,
    today: TODAY,
    overdue: 3,
    openOverdue: () => {},
    history: fx.history,
    memos: fx.memos,
    percentOn: () => null,
    initialMode: 'done',
  }));
  const sheetHtml = renderToStaticMarkup(React.createElement(CompletedSheet, {
    store: fx.store,
    today: TODAY,
    go: () => {},
    close: () => {},
  }));

  // Overdue row hidden in [끝낸 것만]
  assert.doesNotMatch(pastDoneHtml, /data-v4-past-overdue|밀린 일 3개 처리하기/);
  assert.match(pastDoneHtml, /aria-pressed="true" data-v4-past-mode="done"/);
  assert.match(pastDoneHtml, /aria-pressed="false" data-v4-past-mode="all"/);

  // Every completed item from the shared calculation appears in both PastDays [끝낸 것만] and CompletedSheet
  const expected = completedHistoryGroups({
    tasks: fx.tasks,
    repeats: fx.repeats,
    occurrences: fx.occurrences,
    period: 'all',
    folderId: null,
    today: TODAY,
  });
  for (const [, items] of expected) {
    for (const item of items) {
      assert.ok(pastDoneHtml.includes(item.title), 'PastDays [끝낸 것만] includes ' + item.title);
      assert.ok(sheetHtml.includes(item.title), 'CompletedSheet includes ' + item.title);
    }
  }
  // Open task is excluded from both
  assert.doesNotMatch(pastDoneHtml, /분기 보고서 표 정리/);
  assert.doesNotMatch(sheetHtml, /분기 보고서 표 정리/);

  // Each row has a row menu button for '안 끝낸 것으로 바꾸기'
  assert.match(pastDoneHtml, /aria-label="세탁소 맡기기 메뉴"[^>]*data-v4-past-done-menu=/);
  assert.match(pastDoneHtml, /aria-label="영어 회화 메뉴"[^>]*data-v4-past-done-menu=/);
  assert.match(pastDoneHtml, /data-tu-past-day="2026-12-03"[^]*?data-v4-past-day-meta="">끝냄 2<\/span>/);
  assert.match(pastDoneHtml, /data-tu-past-day="2026-11-28"[^]*?11월<\/span>[^]*?끝냄 1<\/span>/);
});

test('[폴더 ▾] filters both [모두] and [끝낸 것만]', () => {
  const fx = fixture();
  const allWork = renderToStaticMarkup(React.createElement(PastDays, {
    store: fx.store,
    tasks: fx.tasks,
    repeatDays: fx.repeatDays,
    today: TODAY,
    overdue: 1,
    openOverdue: () => {},
    history: fx.history,
    memos: fx.memos,
    percentOn: () => null,
    initialMode: 'all',
    initialFolderId: 'f-work',
  }));
  assert.match(allWork, /data-on="true"[^>]*data-v4-past-folder=""[^>]*>회사 ▾<\/button>/);
  assert.match(allWork, /분기 보고서 표 정리/);
  assert.match(allWork, /주간 회의 준비/);
  assert.doesNotMatch(allWork, /세탁소 맡기기/);
  assert.doesNotMatch(allWork, /영어 회화/);
  assert.doesNotMatch(allWork, /비 와서 실내 자전거/);
  assert.doesNotMatch(allWork, /data-tu-past-day="2026-11-28"/, 'day with only f-home task is hidden');
  assert.match(allWork, /data-tu-past-day="2026-12-03"[^]*?data-v4-past-day-meta="">못 한 일 1<\/span>/);

  const doneWork = renderToStaticMarkup(React.createElement(PastDays, {
    store: fx.store,
    tasks: fx.tasks,
    repeatDays: fx.repeatDays,
    today: TODAY,
    overdue: 1,
    openOverdue: () => {},
    history: fx.history,
    memos: fx.memos,
    percentOn: () => null,
    initialMode: 'done',
    initialFolderId: 'f-work',
  }));
  assert.match(doneWork, /주간 회의 준비/);
  assert.doesNotMatch(doneWork, /세탁소 맡기기/);
  assert.doesNotMatch(doneWork, /영어 회화/);
  assert.doesNotMatch(doneWork, /자동차 점검 예약/);
  assert.doesNotMatch(doneWork, /data-v4-past-overdue/);
});

test('reopening a task and a repeat occurrence via existing store commands updates completedHistoryGroups and undoes cleanly', async () => {
  const store = await createTuStore({
    owner: 'past-reopen',
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    now: () => Date.parse(TODAY + 'T12:00:00Z'),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    tabs: {},
  });
  try {
    const taskId = newTaskId();
    const repeatId = newRepeatId();
    await store.putTask(taskId, { title: '세탁소 맡기기', sort_key: 'A', do_unit: 'day', do_date: '2026-12-03' });
    await store.setDone(taskId, true, '2026-12-03');
    await store.commitOps([{
      kind: 'repeat.put', id: repeatId, opId: newOpId(), at: Date.now(),
      row: { title: '영어 회화', rule: { freq: 'daily' }, start_date: '2026-12-01', ends: { kind: 'none' } },
    }]);
    const rep = store.getRepeats().find(r => r.id === repeatId)!;
    assert.ok(rep, 'repeat created in store');
    await setOccurrence(store, rep, '2026-12-03', { status: 'done', percent: 100, done_on: '2026-12-03' });

    const before = completedHistoryGroups({
      tasks: store.getTasks(),
      repeats: store.getRepeats(),
      occurrences: store.getOccurrences(),
      period: 'all',
      folderId: null,
      today: TODAY,
    });
    assert.deepEqual(before[0][1].map(i => i.title), ['세탁소 맡기기', '영어 회화']);

    // Reopen task (same command as PastDays & CompletedSheet)
    await store.setDone(taskId, false, TODAY);
    // Reopen repeat occurrence (same command as PastDays & CompletedSheet)
    await setOccurrence(store, store.getRepeats().find(r => r.id === repeatId)!, '2026-12-03', {
      status: 'open', percent: 0, done_on: null,
    });

    const after = completedHistoryGroups({
      tasks: store.getTasks(),
      repeats: store.getRepeats(),
      occurrences: store.getOccurrences(),
      period: 'all',
      folderId: null,
      today: TODAY,
    });
    assert.equal(after.length, 0);

    await store.undo();
    const afterUndoRepeat = completedHistoryGroups({
      tasks: store.getTasks(),
      repeats: store.getRepeats(),
      occurrences: store.getOccurrences(),
      period: 'all',
      folderId: null,
      today: TODAY,
    });
    assert.deepEqual(afterUndoRepeat[0][1].map(i => i.title), ['영어 회화']);
  } finally {
    store.close();
  }
});

test('D6a wiring & CSS rules: CompletedSheet shares compute, PastDays uses D4Sheet (no 닫기 button), CSS uses only existing tokens', () => {
  const pastSrc = fs.readFileSync(path.join(__dirname, 'PastDays.tsx'), 'utf8');
  const dailySrc = fs.readFileSync(path.join(__dirname, '../daily/DailyScreens.tsx'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');

  assert.match(dailySrc, /completedHistoryGroups/);
  assert.match(pastSrc, /completedHistoryGroups/);
  assert.match(pastSrc, /안 끝낸 것으로 바꾸기/);
  assert.match(pastSrc, /<D4Sheet /);
  assert.doesNotMatch(pastSrc, />닫기<\/button>/);

  const d6aCss = css.slice(css.indexOf('/* ---- today2 D6a:'));
  assert.ok(d6aCss.length > 100);
  assert.doesNotMatch(d6aCss, /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/, 'D6a CSS must use only existing --v4-* tokens');
});
