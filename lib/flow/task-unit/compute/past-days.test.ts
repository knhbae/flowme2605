import assert from 'node:assert/strict';
import test from 'node:test';
import { completedGroups, finishedTasks } from './completed';
import {
  completedHistoryGroups,
  completedHistoryItems,
  filterPastHistoryByFolder,
  filterPastMemosByFolder,
  filterPastRepeatsByFolder,
  filterPastTasksByFolder,
  pageCompletedGroups,
  pastDayCounts,
  pastDaySummary,
  pastFilterFolders,
  showPastOverdueRow,
} from './past-days';
import type { TuDayMemo, TuOccurrence, TuRepeat } from '../model/stage3';
import type { TuDayRecord, TuFolder, TuTask } from '../model/types';
import { repeatUnit, ruleLabel } from '../repeat/engine';

const TODAY = '2026-12-04';

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id,
  parent_id: null,
  folder_id: null,
  title,
  sort_key: id,
  groups: {},
  ext: {},
  delete_batch: null,
  do_unit: 'day',
  do_date: '2026-12-03',
  do_time: null,
  memo: null,
  status: 'done',
  percent: 100,
  done_on: '2026-12-03',
  due_date: null,
  wait_since: null,
  first_date: null,
  postpone_count: 0,
  moved_by_hand: false,
  notify_off: false,
  repeat_from: null,
  origin: null,
  own_values: null,
  seq: 1,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null,
  ...over,
});

const mkRepeat = (id: string, title: string, over: Partial<TuRepeat> = {}): TuRepeat => ({
  id,
  folder_id: null,
  title,
  memo: null,
  time: null,
  checklist: [],
  rule: { freq: 'daily' },
  start_date: '2026-11-01',
  ends: { kind: 'none' },
  notify_off: false,
  stopped_on: null,
  prev_repeat_id: null,
  ext: {},
  delete_batch: null,
  origin: null,
  groups: {},
  seq: 1,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null,
  ...over,
});

const mkOcc = (repeat_id: string, day: string, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id,
  day,
  status: 'done',
  percent: 100,
  time: null,
  done_on: day,
  title_snapshot: '영어 회화',
  done_item_ids: [],
  detached_task_id: null,
  memo: null,
  ext: {},
  at_ms: 0,
  device_id: 'dev',
  seq: 1,
  created_at: day + 'T00:00:00Z',
  updated_at: day + 'T00:00:00Z',
  deleted_at: null,
  ...over,
});

test('completedHistoryGroups matches CompletedSheet legacy calculation for every period and folder', () => {
  const tasks: TuTask[] = [
    mkTask('t-yest', '세탁소 맡기기', { folder_id: 'f-home', done_on: '2026-12-03' }),
    mkTask('t-parent', '이사 준비', { folder_id: 'f-home', status: 'open', done_on: null, percent: 0 }),
    mkTask('t-sub', '박스 주문', { parent_id: 't-parent', folder_id: null, status: 'done', done_on: '2026-12-02' }),
    mkTask('t-work', '주간 회의 준비', { folder_id: 'f-work', do_date: '2026-12-02', done_on: '2026-12-02' }),
    mkTask('t-nov', '자동차 점검 예약', { folder_id: 'f-home', do_date: '2026-11-28', done_on: '2026-11-28' }),
    mkTask('t-unknown', '옛날 끝낸 일', { folder_id: 'f-work', do_date: '2026-11-01', done_on: null }),
    mkTask('t-open', '분기 보고서', { folder_id: 'f-work', status: 'open', done_on: null, percent: 0 }),
    mkTask('t-skip', '안 한 일', { folder_id: 'f-work', status: 'skipped', done_on: null, percent: 0 }),
    mkTask('t-del', '지운 일', { folder_id: 'f-work', deleted_at: '2026-12-03T00:00:00Z' }),
    mkTask('t-del-parent', '지운 부모', { folder_id: 'f-work', deleted_at: '2026-12-03T00:00:00Z' }),
    mkTask('t-orphan', '지운 부모의 하위', { parent_id: 't-del-parent', done_on: '2026-12-03' }),
  ];
  const repeats: TuRepeat[] = [
    mkRepeat('r-eng', '영어 회화', { folder_id: 'f-home', rule: { freq: 'daily' } }),
    mkRepeat('r-wk', '주간 점검', { folder_id: 'f-work', rule: { freq: 'weekly', period_only: true } }),
  ];
  const occurrences: TuOccurrence[] = [
    mkOcc('r-eng', '2026-12-03', { title_snapshot: '영어 회화', done_on: '2026-12-03' }),
    mkOcc('r-wk', '2026-11-30', { title_snapshot: '주간 점검', done_on: '2026-12-01' }),
    mkOcc('r-gone', '2026-11-25', { title_snapshot: '없어진 반복', done_on: '2026-11-25' }),
    mkOcc('r-eng', '2026-12-02', { status: 'skipped', done_on: null }),
    mkOcc('r-eng', '2026-12-01', { deleted_at: '2026-12-02T00:00:00Z' }),
  ];

  // Reference: exact calculation CompletedSheet used before extraction.
  const reference = (period: 'all' | 'week' | 'month', folderId: string | null) => {
    const items = finishedTasks(tasks);
    const byId = new Map(repeats.map(r => [r.id, r]));
    for (const o of occurrences) {
      if (!o.deleted_at && o.status === 'done') {
        const rep = byId.get(o.repeat_id);
        items.push({
          title: o.title_snapshot,
          doneDay: o.done_on,
          repeatLabel: rep ? ruleLabel(rep.rule) : '반복',
          target: {
            kind: 'repeat',
            id: o.repeat_id,
            day: o.day,
            unit: rep ? repeatUnit(rep.rule) : 'day',
            folderId: rep?.folder_id ?? null,
          },
        });
      }
    }
    return completedGroups(items, period, folderId, TODAY);
  };

  for (const period of ['all', 'week', 'month'] as const) {
    for (const folderId of [null, 'f-home', 'f-work', 'f-empty']) {
      assert.deepEqual(
        completedHistoryGroups({ tasks, repeats, occurrences, period, folderId, today: TODAY }),
        reference(period, folderId),
        `parity for period=${period}, folder=${folderId}`,
      );
    }
  }

  const all = completedHistoryGroups({ tasks, repeats, occurrences, period: 'all', folderId: null, today: TODAY });
  assert.deepEqual(all.map(([day]) => day), ['2026-12-03', '2026-12-02', '2026-12-01', '2026-11-28', '2026-11-25', null]);
  assert.deepEqual(all[0][1].map(i => i.title), ['세탁소 맡기기', '영어 회화']);
  assert.equal(all[4][1][0].repeatLabel, '반복', 'deleted/missing repeat falls back to 반복');
  assert.equal(all[2][1][0].target.unit, 'week');
  assert.equal(completedHistoryItems(tasks, repeats, occurrences).length, 8);
});

test('pageCompletedGroups pages newest first, handles reach jumps and unknown-date tail', () => {
  const mkGroup = (day: string | null): [string | null, ReturnType<typeof completedHistoryItems>] => [
    day,
    [{ title: '일 ' + (day ?? 'none'), doneDay: day, target: { kind: 'task', id: 'id-' + day, day, unit: 'day', folderId: null } }],
  ];
  const groups = [
    mkGroup('2026-12-03'),
    mkGroup('2026-12-02'),
    mkGroup('2026-12-01'),
    mkGroup('2026-11-30'),
    mkGroup('2026-11-28'),
    mkGroup(null),
  ];

  const p1 = pageCompletedGroups(groups, 1, 2);
  assert.deepEqual(p1.groups.map(([d]) => d), ['2026-12-03', '2026-12-02']);
  assert.equal(p1.hasMore, true);
  assert.equal(p1.more, '2026-12-01');

  const p2 = pageCompletedGroups(groups, 2, 2);
  assert.deepEqual(p2.groups.map(([d]) => d), ['2026-12-03', '2026-12-02', '2026-12-01', '2026-11-30']);
  assert.equal(p2.more, '2026-11-29');

  // Only unknown-date group left behind page 1 of size 5: hasMore is true, more is null ("더 보기").
  const onlyUnknownLeft = pageCompletedGroups(groups, 1, 5);
  assert.equal(onlyUnknownLeft.hasMore, true);
  assert.equal(onlyUnknownLeft.more, null);

  // Reach jump loads down through the target day plus one earlier day.
  const jumped = pageCompletedGroups(groups, 1, 2, '2026-11-30');
  assert.deepEqual(jumped.groups.map(([d]) => d), ['2026-12-03', '2026-12-02', '2026-12-01', '2026-11-30', '2026-11-28']);
});

test('pastDayCounts and pastDaySummary combine tasks and repeat occurrences, skipping skipped/detached', () => {
  const tasks = [
    { status: 'done' as const },
    { status: 'open' as const },
    { status: 'skipped' as const },
  ];
  const repeats = [
    { row: { status: 'done' } },
    { row: { status: 'missed' } },
    { row: { status: 'skipped' } },
    { row: { status: 'detached' } },
  ];
  assert.deepEqual(pastDayCounts(tasks, repeats), { done: 2, undone: 2 });
  assert.equal(pastDaySummary(2, 1), '끝냄 2 · 못 한 일 1');
  assert.equal(pastDaySummary(2, 0), '끝냄 2');
  assert.equal(pastDaySummary(0, 3), '못 한 일 3');
  assert.equal(pastDaySummary(0, 0), '');
});

test('showPastOverdueRow shows only in [모두] when overdue > 0 and hides in [끝낸 것만]', () => {
  assert.equal(showPastOverdueRow('all', 3), true);
  assert.equal(showPastOverdueRow('all', 0), false);
  assert.equal(showPastOverdueRow('done', 3), false);
  assert.equal(showPastOverdueRow('done', 0), false);
});

test('folder filters narrow tasks, repeats, memos, day-record traces and selectable folder list', () => {
  const tasks = [
    mkTask('t1', '회사 일', { folder_id: 'f-work' }),
    mkTask('t2', '집 일', { folder_id: 'f-home' }),
    mkTask('t3', '폴더 없는 일', { folder_id: null }),
  ];
  assert.deepEqual(filterPastTasksByFolder(tasks, null).map(t => t.id), ['t1', 't2', 't3']);
  assert.deepEqual(filterPastTasksByFolder(tasks, 'f-work').map(t => t.id), ['t1']);

  const repeatDays = new Map([
    ['2026-12-03', [{ row: { repeat: { folder_id: 'f-home' } } }, { row: { repeat: { folder_id: 'f-work' } } }]],
    ['2026-12-02', [{ row: { repeat: { folder_id: 'f-home' } } }]],
  ]);
  const workRepeats = filterPastRepeatsByFolder(repeatDays, 'f-work')!;
  assert.deepEqual([...workRepeats.keys()], ['2026-12-03'], 'day with no matching repeat is dropped');
  assert.equal(workRepeats.get('2026-12-03')!.length, 1);

  const mkMemo = (id: string, folder_id: string | null): TuDayMemo => ({
    id, day: '2026-12-03', body: '메모 ' + id, folder_id, sort_key: id,
    seq: 1, created_at: '', updated_at: '', deleted_at: null, ext: {}, delete_batch: null, origin: null, groups: {},
  });
  const memos = new Map<string | null, readonly TuDayMemo[]>([
    ['2026-12-03', [mkMemo('m1', 'f-work'), mkMemo('m2', 'f-home')]],
    ['2026-12-02', [mkMemo('m3', 'f-home')]],
  ]);
  const workMemos = filterPastMemosByFolder(memos, 'f-work');
  assert.deepEqual([...workMemos.keys()], ['2026-12-03']);
  assert.deepEqual(workMemos.get('2026-12-03')!.map(m => m.id), ['m1']);

  const mkRec = (task_id: string): TuDayRecord => ({
    task_id, day: '2026-12-02', percent: null, moved_to: '2026-12-03', moved_unit: 'day', late_days: null,
    memo: null, do_time: null, done_subtask_ids: [], source: 'user', ext: {}, at_ms: null, device_id: null,
    seq: 1, created_at: '', updated_at: '', deleted_at: null,
  });
  const history = new Map([
    ['2026-12-02', [{ title: '회사 일', record: mkRec('t1') }, { title: '집 일', record: mkRec('t2') }]],
    ['2026-12-01', [{ title: '집 일', record: mkRec('t2') }]],
  ]);
  const workHistory = filterPastHistoryByFolder(history, tasks, 'f-work');
  assert.deepEqual([...workHistory.keys()], ['2026-12-02']);
  assert.deepEqual(workHistory.get('2026-12-02')!.map(e => e.title), ['회사 일']);

  const folders: Pick<TuFolder, 'id' | 'deleted_at'>[] = [
    { id: 'f-work', deleted_at: null },
    { id: 'f-old-used', deleted_at: '2026-12-01T00:00:00Z' },
    { id: 'f-old-unused', deleted_at: '2026-12-01T00:00:00Z' },
  ];
  const completed: [string | null, ReturnType<typeof completedHistoryItems>][] = [
    ['2026-12-03', [{ title: '끝낸 일', doneDay: '2026-12-03', target: { kind: 'task', id: 'x', day: '2026-12-03', unit: 'day', folderId: 'f-old-used' } }]],
  ];
  assert.deepEqual(pastFilterFolders(folders, completed).map(f => f.id), ['f-work', 'f-old-used']);
});
