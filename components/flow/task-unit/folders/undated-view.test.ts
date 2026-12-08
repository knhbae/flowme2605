// today2 D2 (12/4): 폴더 탭 '날짜 없는 일' entry row, screen grouping/preview limit, row sheet,
// toast copy, settings cleanup, search routing, and Today screen silence.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildUndatedGroups,
  countOpenUndated,
  UNDATED_GROUP_PREVIEW_LIMIT,
  UNDATED_UNFILED_KEY,
  undatedGroupKeyForTask,
  undatedMovePlace,
  undatedMoveToast,
  undatedQuickWhen,
  undatedRootTaskId,
} from '../../../../lib/flow/task-unit/compute/undated';
import { transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock, periodStart } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });

const { FolderJourneyList } = req('./FolderJourneyList') as typeof import('./FolderJourneyList');
const { UndatedView, UndatedTaskSheet } = req('./UndatedView') as typeof import('./UndatedView');

const TODAY = '2026-12-04'; // Friday

function mkFolder(id: string, title: string, over: Partial<TuFolder> = {}): TuFolder {
  return {
    id,
    parent_id: null,
    title,
    sort_key: id,
    groups: {},
    ext: {},
    delete_batch: null,
    color: 'purple',
    icon: 'folder',
    end_date: null,
    pinned: false,
    closed_on: null,
    source: null,
    seq: 1,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function mkTask(id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id,
    parent_id: null,
    folder_id: null,
    title,
    sort_key: id,
    groups: {},
    ext: {},
    delete_batch: null,
    do_unit: 'none',
    do_date: null,
    do_time: null,
    memo: null,
    status: 'open',
    percent: 0,
    done_on: null,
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
  };
}

function fakeStore(tasks: TuTask[], folders: TuFolder[] = []): TuStore {
  return {
    owner: 'test-d2',
    deviceId: 'dev1',
    readOnly: false,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getTasks: () => tasks,
    getFolders: () => folders,
    getRepeats: () => [],
    getOccurrences: () => [],
    getDayRecords: () => [],
    getRecordNotes: () => [],
    getDayMemos: () => [],
    getConflicts: () => [],
    subscribe: () => () => {},
    subscribeTask: () => () => {},
    subscribeStatus: () => () => {},
    commitOps: async () => {},
    setDone: async () => {},
    undo: async () => {},
  } as unknown as TuStore;
}

test('buildUndatedGroups: open top-level non-ongoing undated tasks only, grouped by folder + unfiled fallback', () => {
  const fBucket = mkFolder('f1', '버킷 리스트', { sort_key: 'a', color: 'purple' });
  const fStudy = mkFolder('f2', '공부', { sort_key: 'b', color: 'green' });
  const fEmpty = mkFolder('f3', '빈 폴더', { sort_key: 'c', color: 'indigo' });
  const fDeleted = mkFolder('f4', '지운 폴더', { sort_key: 'd', deleted_at: '2026-12-01T00:00:00Z' });

  const tasks = [
    mkTask('t1', '오로라 보러 가기', { folder_id: 'f1' }),
    mkTask('t2', '하프 마라톤 완주', { folder_id: 'f1' }),
    mkTask('t-sub', '하위 할 일', { parent_id: 't1', folder_id: 'f1' }),
    mkTask('t-done', '끝낸 일', { folder_id: 'f1', status: 'done', done_on: TODAY }),
    mkTask('t-skip', '안 하기 일', { folder_id: 'f1', status: 'skipped' }),
    mkTask('t-del', '지운 일', { folder_id: 'f1', deleted_at: '2026-12-01T00:00:00Z' }),
    mkTask('t-dated', '오늘 할 일', { folder_id: 'f1', do_unit: 'day', do_date: TODAY }),
    mkTask('t-week', '이번 주 일', { folder_id: 'f1', do_unit: 'week', do_date: '2026-11-30' }),
    mkTask('t-ongoing', '하는 중 일', {
      folder_id: 'f1',
      ext: { ongoing: { mode: 'active', started_on: '2026-12-01', active_since: '2026-12-01' } } as TuTask['ext'],
    }),
    mkTask('t3', '통계 책 다시 읽기', { folder_id: 'f2' }),
    mkTask('t-done-only', '빈 폴더 끝낸 일', { folder_id: 'f3', status: 'done' }),
    mkTask('t4', '선물 아이디어 적기', { folder_id: null }),
    mkTask('t5', '지운 폴더 속 일', { folder_id: 'f4' }),
  ];

  const grouped = buildUndatedGroups(tasks, [fBucket, fStudy, fEmpty, fDeleted]);
  assert.equal(grouped.total, 5);
  assert.equal(countOpenUndated(tasks, [fBucket, fStudy, fEmpty, fDeleted]), 5);
  assert.deepEqual(grouped.groups.map(g => [g.id, g.title, g.tasks.map(t => t.id)]), [
    ['f1', '버킷 리스트', ['t1', 't2']],
    ['f2', '공부', ['t3']],
  ]);
  assert.deepEqual(grouped.unfiled.map(t => t.id), ['t4', 't5'], 'unfiled and tasks of deleted folders go to 폴더 없음');

  assert.equal(undatedRootTaskId(tasks, 't1'), 't1');
  assert.equal(undatedRootTaskId(tasks, 't-sub'), 't1', 'subtask resolves to its open undated root');
  assert.equal(undatedRootTaskId(tasks, 't-dated'), null);
  assert.equal(undatedRootTaskId(tasks, 't-done'), null);
  assert.equal(undatedRootTaskId(tasks, 't-ongoing'), null);
  assert.equal(undatedGroupKeyForTask(grouped, 't2'), 'f1');
  assert.equal(undatedGroupKeyForTask(grouped, 't4'), UNDATED_UNFILED_KEY);
  assert.equal(undatedGroupKeyForTask(grouped, 'missing'), null);
});

test('undatedQuickWhen & undatedMoveToast: 오늘 · 이번 주 · 다음 달 · picked dates with natural particles', () => {
  assert.deepEqual(undatedQuickWhen('today', TODAY), { do_unit: 'day', do_date: '2026-12-04', do_time: null });
  assert.deepEqual(undatedQuickWhen('this-week', TODAY), { do_unit: 'week', do_date: '2026-11-30', do_time: null });
  assert.deepEqual(undatedQuickWhen('next-month', TODAY), { do_unit: 'month', do_date: '2027-01-01', do_time: null });

  assert.equal(undatedMovePlace({ do_unit: 'day', do_date: '2026-12-05' }, TODAY), '12/5');
  assert.equal(undatedMoveToast('하프 마라톤 완주', { do_unit: 'day', do_date: '2026-12-05' }, TODAY), "'하프 마라톤 완주'를 12/5로 옮겼어요");
  assert.equal(undatedMoveToast('통계 책', { do_unit: 'day', do_date: '2026-12-03' }, TODAY), "'통계 책'을 12/3으로 옮겼어요");
  assert.equal(undatedMoveToast('하프 마라톤 완주', undatedQuickWhen('today', TODAY), TODAY), "'하프 마라톤 완주'를 오늘로 옮겼어요");
  assert.equal(undatedMoveToast('하프 마라톤 완주', undatedQuickWhen('this-week', TODAY), TODAY), "'하프 마라톤 완주'를 이번 주로 옮겼어요");
  assert.equal(undatedMoveToast('하프 마라톤 완주', undatedQuickWhen('next-month', TODAY), TODAY), "'하프 마라톤 완주'를 다음 달로 옮겼어요");
});

test('FolderJourneyList: shows 날짜 없는 일 row at top when N > 0 and hides when N === 0', () => {
  const f1 = mkFolder('f1', '버킷 리스트');
  const openTasks = [mkTask('u1', '오로라 보러 가기', { folder_id: 'f1' }), mkTask('u2', '선물 아이디어', { folder_id: null })];
  const withUndated = renderToStaticMarkup(
    React.createElement(FolderJourneyList, {
      store: fakeStore(openTasks, [f1]),
      folders: [f1],
      tasks: openTasks,
      today: TODAY,
      selected: null,
      sort: '순서',
      completed: false,
      setCompleted: () => {},
      open: () => {},
      onOpenUndated: () => {},
    }),
  );
  assert.match(withUndated, /data-journey-undated="2"/);
  assert.match(withUndated, /날짜 없는 일/);
  assert.match(withUndated, /폴더별로 모아 봐요/);
  assert.match(withUndated, /2 ›/);
  assert.ok(withUndated.indexOf('data-journey-undated="2"') < withUndated.indexOf('내 폴더'), 'sits at the top of the folder list');

  const closedOnly = [
    mkTask('u-done', '끝낸 일', { status: 'done' }),
    mkTask('u-dated', '오늘 일', { do_unit: 'day', do_date: TODAY }),
  ];
  const hidden = renderToStaticMarkup(
    React.createElement(FolderJourneyList, {
      store: fakeStore(closedOnly, [f1]),
      folders: [f1],
      tasks: closedOnly,
      today: TODAY,
      selected: null,
      sort: '순서',
      completed: false,
      setCompleted: () => {},
      open: () => {},
      onOpenUndated: () => {},
    }),
  );
  assert.doesNotMatch(hidden, /data-journey-undated=/, 'hidden when N === 0');
});

test('UndatedView SSR: groups, 3-row cap + n개 더 보기, 폴더 없음 at bottom, and focusTaskId auto-expand', () => {
  assert.equal(UNDATED_GROUP_PREVIEW_LIMIT, 3);
  const fBucket = mkFolder('f1', '버킷 리스트', { sort_key: 'a', color: 'purple' });
  const fStudy = mkFolder('f2', '공부', { sort_key: 'b', color: 'green' });
  const bucketTasks = Array.from({ length: 8 }, (_, i) => mkTask('b' + i, '버킷 ' + i, { folder_id: 'f1', sort_key: 'a' + i }));
  const studyTasks = Array.from({ length: 3 }, (_, i) => mkTask('s' + i, '공부 ' + i, { folder_id: 'f2', sort_key: 'b' + i }));
  const unfiledTasks = [mkTask('u0', '선물 아이디어 적기'), mkTask('u1', '사진 정리')];
  const all = [...bucketTasks, ...studyTasks, ...unfiledTasks];

  const html = renderToStaticMarkup(
    React.createElement(UndatedView, {
      store: fakeStore(all, [fBucket, fStudy]),
      folders: [fBucket, fStudy],
      tasks: all,
      today: TODAY,
    }),
  );
  assert.match(html, /13개 · 날짜를 정하면 그날로 가요/);
  assert.ok(html.indexOf('버킷 리스트') < html.indexOf('공부'));
  assert.ok(html.indexOf('공부') < html.indexOf('폴더 없음'), '폴더 없음 is at the bottom');
  assert.match(html, /data-v4-undated-more="f1">5개 더 보기</);
  assert.doesNotMatch(html, /data-v4-undated-more="f2"/, '3 rows do not show a more button');
  assert.doesNotMatch(html, /data-tu-line="b5"/, '6th task hidden before expanding');

  // Jumping from 찾기 to b5 auto-expands f1 so highlightDailyTarget can find data-tu-line="b5".
  const focused = renderToStaticMarkup(
    React.createElement(UndatedView, {
      store: fakeStore(all, [fBucket, fStudy]),
      folders: [fBucket, fStudy],
      tasks: all,
      today: TODAY,
      focusTaskId: 'b5',
    }),
  );
  assert.match(focused, /data-tu-line="b5"/, 'focusTaskId expands its folder group immediately');
  assert.doesNotMatch(focused, /data-v4-undated-more="f1"/);

  const empty = renderToStaticMarkup(
    React.createElement(UndatedView, {
      store: fakeStore([], [fBucket]),
      folders: [fBucket],
      tasks: [],
      today: TODAY,
    }),
  );
  assert.match(empty, /data-v4-undated-empty=""/);
});

test('UndatedTaskSheet SSR: mockup s6sheet layout, tiles, date chips, folder move, and parts-rules shell', () => {
  const t = mkTask('t1', '하프 마라톤 완주', { folder_id: 'f1' });
  const html = renderToStaticMarkup(
    React.createElement(UndatedTaskSheet, {
      task: t,
      folderName: '버킷 리스트',
      readOnly: false,
      onDetail: () => {},
      onDone: () => {},
      onOngoing: () => {},
      onMemo: () => {},
      onDelete: () => {},
      onQuickWhen: () => {},
      onPickDate: () => {},
      onPickFolder: () => {},
      close: () => {},
    }),
  );
  assert.match(html, /data-v4-sheet-head=""[^]*?aria-label="닫기" data-v4-sheet-x="">✕<\/button>/);
  assert.match(html, /하프 마라톤 완주/);
  assert.match(html, /날짜 없음 · 버킷 리스트/);
  assert.match(html, /자세히 ›/);
  assert.ok(html.indexOf('끝내기') < html.indexOf('하는 중'));
  assert.ok(html.indexOf('하는 중') < html.indexOf('메모'));
  assert.ok(html.indexOf('메모') < html.indexOf('지우기'));
  assert.match(html, /날짜 정하기/);
  assert.ok(html.indexOf('>오늘<') < html.indexOf('>이번 주<'));
  assert.ok(html.indexOf('>이번 주<') < html.indexOf('>다음 달<'));
  assert.ok(html.indexOf('>다음 달<') < html.indexOf('>날짜 고르기<'));
  assert.match(html, /폴더 옮기기/);
  assert.doesNotMatch(html, /data-v4-menu-group="danger"/, '지우기 is already in the 4 tiles');
});

test('TuToday & FoldersView wiring: header ‹ 폴더 / 날짜 없는 일, no settings 그 밖, search routes undated, Today stays silent', () => {
  const tuToday = fs.readFileSync(path.join(__dirname, '../today/TuToday.tsx'), 'utf8');
  const foldersView = fs.readFileSync(path.join(__dirname, 'FoldersView.tsx'), 'utf8');
  const undatedCss = fs.readFileSync(path.join(__dirname, 'UndatedView.module.css'), 'utf8');
  const journeyCss = fs.readFileSync(path.join(__dirname, 'FolderJourney.module.css'), 'utf8');

  assert.match(tuToday, /data-v4-nodate-back=""[^>]*>‹ 폴더<\/button>/);
  assert.match(tuToday, /data-v4-nodate-title="">날짜 없는 일<\/span>/);
  assert.doesNotMatch(tuToday, /그 밖 \{otherRows\}개/, 'settings 그 밖 entry removed');
  assert.doesNotMatch(tuToday, /Undated/, 'Today still has no undated banner/sheet');
  assert.match(foldersView, /const UndatedView = v4Part\('UndatedView'/);
  assert.match(foldersView, /data-detail=\{!!folder \|\| \(preview && \(!!props\.noDate \|\| !!props\.unfiled\)\)\}/);
  assert.doesNotMatch(undatedCss, /#[0-9a-fA-F]{3,8}/, 'no hardcoded hex colours in UndatedView.module.css');
  assert.doesNotMatch(journeyCss, /#[0-9a-fA-F]{3,8}/, 'no hardcoded hex colours in FolderJourney.module.css');
});

test('transferTasks with undatedQuickWhen("this-week") moves task out of 날짜 없는 일 into 이번 주 안에', () => {
  const f1 = mkFolder('f1', '버킷 리스트');
  const t = mkTask('t1', '하프 마라톤 완주', { folder_id: 'f1' });
  const s = fakeStore([t], [f1]);
  const when = undatedQuickWhen('this-week', TODAY);
  const ops = transferTasks(s, [t.id], { when }, 'move', TODAY);
  const moveOp = ops.find(op => op.kind === 'task.move' && op.id === t.id);
  assert.ok(moveOp && moveOp.kind === 'task.move');
  assert.deepEqual(moveOp.to, { do_unit: 'week', do_date: periodStart('week', TODAY), do_time: null });

  const moved: TuTask = { ...t, ...moveOp.to };
  assert.equal(countOpenUndated([moved], [f1]), 0, 'removed from 날짜 없는 일');
  const weekBlock = getBlock(buildTaskBlocks([moved], [f1], TODAY), 'week', periodStart('week', TODAY));
  assert.deepEqual(weekBlock.folders[0]?.lines.map(l => l.task.id), ['t1'], 'lands in 이번 주 안에');
});
