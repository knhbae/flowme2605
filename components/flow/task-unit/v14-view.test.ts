import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { folderJourneyList } from '../../../lib/flow/task-unit/compute/folder-journey';
import { searchRows } from '../../../lib/flow/task-unit/compute/search';
import { buildTaskBlocks } from '../../../lib/flow/task-unit/compute/today-window';
import { undatedRootTaskId } from '../../../lib/flow/task-unit/compute/undated-root';
import { getBlock, rootCount } from '../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../lib/flow/task-unit/model/types';
import { V14_UI } from './v14-flag';
import {
  applyGap,
  buildFolderDateGroups,
  buildOwnValuesPatch,
  buildSectionGroups,
  classifyOverdueAndDueWaiting,
  computeGap,
  DUE_SOON_DAYS,
  dueSoonStatus,
  formatDependentPinNote,
  formatGapLabel,
  formatMilestoneMoveToast,
  hasBaseCycle,
  isTaskMilestone,
  MISSED_REPEAT_FOLD_MIN,
  planMilestoneDelete,
  planMilestoneMove,
  planMissedRepeats,
  planSectionRemove,
  planTodayFolderFold,
  readTaskBase,
  readTaskChecks,
  readTaskDueBase,
  readTaskSection,
  resolveLinkedDate,
  resolveLinkedDueDate,
  summarizeMilestones,
  TODAY_FOLDER_FOLD_MIN,
} from './v14-view';
import { setBaseFollowForTest } from '../../../lib/flow/task-unit/model/event-read';
// 따라가기 is off in the app (BASE_FOLLOW, next20); these tests check it working, so they run with it on.
setBaseFollowForTest(true);

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => {
  m.exports = cssNames;
};
Object.assign(globalThis, { React });

const folderV2Mod = req('./folders/FolderV2Detail') as typeof import('./folders/FolderV2Detail');
const {
  FolderV2Detail,
  FolderMenuV14Sheet,
  SectionRemoveSheet,
  MilestoneDeleteSheet,
  V14ChangeToast,
  ChangeViewSheet,
  archiveFolderOp,
  isFolderArchived,
} = folderV2Mod;
const {
  DueSoonChip,
  TodayFolderFoldRow,
  MissedRepeatsBanner,
  DueWaitingFold,
} = req('./today/TodayV14Parts') as typeof import('./today/TodayV14Parts');

const TODAY = '2026-12-03';

function mkTask(id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id,
    parent_id: null,
    folder_id: 'f1',
    title,
    sort_key: 'a' + id,
    groups: {},
    ext: {},
    delete_batch: null,
    do_unit: 'day',
    do_date: TODAY,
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

function mkRepeat(id: string, title: string, over: Partial<TuRepeat> = {}): TuRepeat {
  return {
    id,
    folder_id: 'f1',
    title,
    memo: null,
    time: null,
    checklist: [],
    rule: { freq: 'daily' },
    start_date: '2026-11-20',
    ends: { kind: 'none' },
    notify_off: false,
    stopped_on: null,
    prev_repeat_id: null,
    ext: {},
    delete_batch: null,
    origin: null,
    own_values: {},
    groups: {},
    seq: 1,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function mkOcc(
  repeat_id: string,
  day: string,
  status: TuOccurrence['status'] = 'done',
  over: Partial<TuOccurrence> = {},
): TuOccurrence {
  return {
    repeat_id,
    day,
    status,
    percent: status === 'done' ? 100 : 0,
    time: null,
    done_on: status === 'done' ? day : null,
    title_snapshot: repeat_id,
    done_item_ids: [],
    detached_task_id: null,
    memo: null,
    ext: {},
    at_ms: 0,
    device_id: 'dev1',
    seq: 1,
    created_at: day + 'T00:00:00Z',
    updated_at: day + 'T00:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function mkFolder(id: string, title: string, over: Partial<TuFolder> = {}): TuFolder {
  return {
    id,
    parent_id: null,
    title,
    sort_key: 'a',
    groups: {},
    ext: {},
    delete_batch: null,
    color: 'amber',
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

function fakeStore(tasks: TuTask[], repeats: TuRepeat[] = [], occurrences: TuOccurrence[] = []): TuStore {
  return {
    owner: 'test-v14',
    deviceId: 'dev1',
    readOnly: false,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getTasks: () => tasks,
    getFolders: () => [],
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getDayRecords: () => [],
    getRecordNotes: () => [],
    getDayMemos: () => [],
    getConflicts: () => [],
    subscribe: () => () => {},
    subscribeTask: () => () => {},
    subscribeStatus: () => () => {},
    commitOps: async () => {},
    setDone: async () => {},
    setTitle: async () => {},
    undo: async () => {},
  } as unknown as TuStore;
}

test('V14_UI flag is on in the v1.4 ON build (12/3)', () => {
  assert.equal(V14_UI, true);
});

test('own_values readers: base, due_base, milestone, section, checks (TECH-DESIGN §1)', () => {
  assert.deepEqual(readTaskBase({ base: { id: 'ms1', gap: { months: 0, days: -14 } } }), {
    id: 'ms1',
    gap: { months: 0, days: -14 },
  });
  assert.deepEqual(readTaskBase({ base: { id: 'ms1', gap: { months: 0, days: 0 } } }), {
    id: 'ms1',
    gap: { months: 0, days: 0 },
  }, '{0, 0} same-day gap is allowed per §12');
  assert.equal(readTaskBase({ base: { id: '   ', gap: { months: 0, days: 1 } } }), null);
  assert.equal(readTaskBase({ base: { id: 'ms1', gap: { months: 1.5, days: 0 } } }), null);
  assert.deepEqual(readTaskDueBase({ due_base: { id: 'ms1', gap: { months: 1, days: 0 } } }), {
    id: 'ms1',
    gap: { months: 1, days: 0 },
  });
  assert.equal(isTaskMilestone(mkTask('m', '이삿날', { own_values: { milestone: true } })), true);
  assert.equal(isTaskMilestone(mkTask('m', '이삿날', { parent_id: 'p', own_values: { milestone: true } })), false);
  assert.equal(readTaskSection({ section: 'math' }), 'math');
  assert.equal(readTaskSection({ section: '  ' }), null);
  assert.deepEqual(readTaskChecks({ checks: ['no-base', 'typo', 'no-base', 'bogus'] }), ['no-base', 'typo']);
});

test('applyGap & formatGapLabel: month clamping, leap year, and Korean labels', () => {
  assert.equal(applyGap('2026-03-31', { months: -1, days: 0 }), '2026-02-28');
  assert.equal(applyGap('2028-02-29', { months: 12, days: -14 }), '2029-02-14');
  assert.equal(applyGap('2026-12-24', { months: 0, days: 0 }), '2026-12-24');
  assert.deepEqual(computeGap('2026-12-24', '2026-12-10'), { months: 0, days: -14 });
  assert.equal(formatGapLabel('이삿날', { months: 0, days: -14 }), '이사 2주 전');
  assert.equal(formatGapLabel('이삿날', { months: 0, days: -1 }), '이사 전날');
  assert.equal(formatGapLabel('귀국일', { months: 0, days: 1 }), '귀국 다음 날');
  assert.equal(formatGapLabel('출발일', { months: 0, days: 0 }), '출발 당일');
  assert.equal(formatGapLabel('시작일', { months: 0, days: 35 }), '시작 5주 뒤');
  assert.equal(formatGapLabel('출산 예정일', { months: 0, days: -40 }), '출산 예정일 40일 전');
});

test('cycle guard & resolveLinkedDate: chain, waiting, cycle, other-folder', () => {
  const depart = mkTask('ms-dep', '출발일', { do_date: '2027-01-14', own_values: { milestone: true } });
  const ret = mkTask('ms-ret', '귀국일', {
    do_date: '2027-01-21',
    own_values: { milestone: true, base: { id: 'ms-dep', gap: { months: 0, days: 7 } } },
  });
  const photo = mkTask('t-photo', '사진 정리', {
    do_date: '2027-01-22',
    own_values: { base: { id: 'ms-ret', gap: { months: 0, days: 1 } } },
  });
  const list = [depart, ret, photo];
  assert.equal(resolveLinkedDate(list, 't-photo').date, '2027-01-22');
  assert.equal(resolveLinkedDate(list, 't-photo').rootMilestoneId, 'ms-dep');
  assert.equal(hasBaseCycle(list, 'ms-dep', 't-photo'), 'cycle');
  assert.equal(hasBaseCycle(list, 't-photo', 't-photo'), 'self');

  // Undated milestone -> waiting
  const undatedMs = mkTask('ms-none', '방과후 시작', { do_unit: 'none', do_date: null, own_values: { milestone: true } });
  const waiter = mkTask('t-wait', '알파벳 노래 1', {
    do_unit: 'none',
    do_date: null,
    own_values: { base: { id: 'ms-none', gap: { months: 0, days: 7 } } },
  });
  const resolvedWait = resolveLinkedDate([undatedMs, waiter], 't-wait');
  assert.equal(resolvedWait.waiting, true);
  assert.equal(resolvedWait.date, null);

  // Other-folder link refused / treated as broken
  const otherFolder = mkTask('t-other', '다른 폴더', { folder_id: 'f2', own_values: { base: { id: 'ms-dep', gap: { months: 0, days: -3 } } } });
  assert.equal(hasBaseCycle([depart, otherFolder], 't-other', 'ms-dep'), 'other-folder');
  assert.equal(resolveLinkedDate([depart, otherFolder], 't-other').broken, true);

  // due_base resolution
  const periodTask = mkTask('t-per', '신청', {
    do_date: '2027-01-02',
    due_date: '2027-01-31',
    own_values: { due_base: { id: 'ms-dep', gap: { months: 0, days: 17 } } },
  });
  assert.equal(resolveLinkedDueDate([depart, periodTask], 't-per'), '2027-01-31');
});

test('곧 마감 3일 경계 (DUE_SOON_DAYS = 3)', () => {
  assert.equal(DUE_SOON_DAYS, 3);
  assert.equal(dueSoonStatus({ status: 'open', due_date: '2026-12-02' }, TODAY)?.kind, 'due-late');
  assert.deepEqual(dueSoonStatus({ status: 'open', due_date: '2026-12-03' }, TODAY), {
    kind: 'due-today',
    daysLeft: 0,
    label: '오늘 마감',
    dueLabel: '마감 12/3 목',
  });
  assert.equal(dueSoonStatus({ status: 'open', due_date: '2026-12-04' }, TODAY)?.label, '곧 마감 · 1일 남음');
  assert.equal(dueSoonStatus({ status: 'open', due_date: '2026-12-06' }, TODAY)?.label, '곧 마감 · 3일 남음');
  assert.equal(dueSoonStatus({ status: 'open', due_date: '2026-12-06' }, TODAY)?.kind, 'due-soon');
  assert.equal(dueSoonStatus({ status: 'open', due_date: '2026-12-07' }, TODAY)?.kind, 'due-later');
  assert.equal(dueSoonStatus({ status: 'done', due_date: '2026-12-04' }, TODAY), null);
});

test('§12 밀린 일 · 곧 마감 · 마감 남은 일 분류', () => {
  const tasks = [
    mkTask('t-late-nodue', '마감 없는 지난 일', { do_date: '2026-12-01', due_date: null }),
    mkTask('t-late-due', '마감 지난 일', { do_date: '2026-11-25', due_date: '2026-12-02' }),
    mkTask('t-soon-3d', '날짜 지남 + 마감 3일 남음', { do_date: '2026-11-20', due_date: '2026-12-06' }),
    mkTask('t-wait-4d', '날짜 지남 + 마감 4일 남음', { do_date: '2026-11-20', due_date: '2026-12-07' }),
    mkTask('t-ms-past', '지난 이정표', { do_date: '2026-11-02', own_values: { milestone: true } }),
  ];
  const res = classifyOverdueAndDueWaiting(tasks, TODAY);
  assert.deepEqual(res.overdue.map(t => t.id), ['t-late-nodue', 't-late-due']);
  assert.deepEqual(res.dueSoon.map(t => t.id), ['t-soon-3d']);
  assert.deepEqual(res.dueWaiting.map(t => t.id), ['t-wait-4d']);
});

test('오늘 화면 같은 폴더 접기 문턱 5 + 시간/오늘 마감/곧 마감은 밖 (e5)', () => {
  assert.equal(TODAY_FOLDER_FOLD_MIN, 5);
  const plain = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ key: 't' + i, title: '할 일 ' + i, time: null, dueDate: null }));

  assert.equal(planTodayFolderFold(plain(4), TODAY).folded, false);
  const f5 = planTodayFolderFold(plain(5), TODAY);
  assert.equal(f5.folded, true);
  assert.equal(f5.hiddenCount, 5);
  assert.equal(f5.previewText, '할 일 0 외 4개');

  // Timed, due-today, due-soon stay pinned outside fold
  const mixed = [
    { key: 'timed', title: '잔금 송금', time: '14:00', dueDate: null },
    { key: 'dueToday', title: '전입 서류', time: null, dueDate: TODAY },
    { key: 'dueSoon', title: '보고서', time: null, dueDate: '2026-12-06' },
    ...plain(4),
  ];
  const notEnough = planTodayFolderFold(mixed, TODAY);
  assert.equal(notEnough.folded, false, '4 foldable items do not fold even with 3 pinned items');
  assert.deepEqual(notEnough.pinned.map(i => i.key), ['timed', 'dueToday', 'dueSoon']);

  const enough = planTodayFolderFold([...mixed, { key: 't4', title: '할 일 4', time: null, dueDate: null }], TODAY);
  assert.equal(enough.folded, true);
  assert.equal(enough.pinned.length, 3);
  assert.equal(enough.hiddenCount, 5);
});

test('놓친 반복 접기 문턱 4 (e5)', () => {
  assert.equal(MISSED_REPEAT_FOLD_MIN, 4);
  const makeReps = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      mkRepeat('r' + i, '반복 ' + i, { rule: { freq: 'daily' }, start_date: '2026-12-01' }),
    );
  const p3 = planMissedRepeats(makeReps(3), [], TODAY);
  assert.equal(p3.totalRepeats, 3);
  assert.equal(p3.folded, false);
  assert.equal(p3.groups[0].count, 2, '12/1 and 12/2 missed when today is 12/3');
  assert.equal(p3.groups[0].latestDay, '2026-12-02');
  assert.deepEqual(p3.groups[0].olderDays, ['2026-12-01']);

  const p4 = planMissedRepeats(makeReps(4), [], TODAY);
  assert.equal(p4.totalRepeats, 4);
  assert.equal(p4.folded, true);
  assert.equal(p4.summaryPreview, '반복 0, 반복 1 외 2개');
});

test('놓친 반복: a split day the earlier series kept a record for is not missed on the one that took over (live 12/3)', () => {
  // The live shape: the old series stopped on 12/1 and holds that day's done record; the new one starts 12/1.
  const old = mkRepeat('rep-old', '매달리기 + 풀업', { rule: { freq: 'weekdays' }, start_date: '2026-11-27', stopped_on: '2026-12-01' });
  const cur = mkRepeat('rep-new', '매달리기 + 풀업', { rule: { freq: 'weekdays' }, start_date: '2026-12-01', prev_repeat_id: 'rep-old' });
  const kept = [
    mkOcc('rep-old', '2026-11-27'), mkOcc('rep-old', '2026-11-28'), mkOcc('rep-old', '2026-11-30'),
    mkOcc('rep-old', '2026-12-01', 'done', { amount: 4 } as Partial<TuOccurrence>),
    mkOcc('rep-new', '2026-12-02'), mkOcc('rep-new', '2026-12-03'),
  ];
  assert.equal(planMissedRepeats([old, cur], kept, TODAY).totalRepeats, 0, '12/1 was done on the old series');
  const skipped = kept.map(o => (o.day === '2026-12-01' ? { ...o, status: 'skipped' as const } : o));
  assert.equal(planMissedRepeats([old, cur], skipped, TODAY).totalRepeats, 0, 'a skipped record there is kept too');
  // Without that record 12/1 is a real miss of the new series, the same day the calendar leaves open.
  const lost = planMissedRepeats([old, cur], kept.filter(o => o.day !== '2026-12-01'), TODAY);
  assert.deepEqual(lost.groups.map(g => [g.repeat.id, g.missedDays]), [['rep-new', ['2026-12-01']]]);
  // One rule: the days come from the calendar's projection, not a loop of their own.
  assert.doesNotMatch(readFileSync(new URL('./v14-view.ts', import.meta.url), 'utf8'), /occurrencesBetween/);
});

test('이정표 이어진 일 수 세기 + 옮기기 계획/토스트 + 지우기 계획', () => {
  const ms = mkTask('ms-move', '이삿날', { do_date: '2026-12-24', own_values: { milestone: true } });
  const t1 = mkTask('t1', '견적 받기', { do_date: '2026-12-03', own_values: { base: { id: 'ms-move', gap: { months: 0, days: -21 } } } });
  const t2 = mkTask('t2', '버릴 짐 정리', { do_date: '2026-12-10', own_values: { base: { id: 'ms-move', gap: { months: 0, days: -14 } } } });
  const pinned = mkTask('t3', '관리비 정산', { do_date: '2026-12-12' });
  const done = mkTask('t4', '포장 상자 주문', { status: 'done', done_on: '2026-11-26', do_date: '2026-11-26', own_values: { base: { id: 'ms-move', gap: { months: 0, days: -28 } } } });
  const rep = mkRepeat('r1', '짐 싸기', { rule: { freq: 'weekly', weekdays: [6] }, ends: { kind: 'until', date: '2026-12-19' } });

  const sums = summarizeMilestones([ms, t1, t2, pinned, done], [rep], TODAY);
  assert.equal(sums.length, 1);
  assert.equal(sums[0].linkedCount, 2, 'only open linked tasks');
  assert.equal(sums[0].pinnedCount, 1);
  assert.equal(sums[0].doneCount, 1);
  assert.equal(sums[0].remainingDays, 21);

  // Move forward 12/24 -> 12/31
  const moveFwd = planMilestoneMove([ms, t1, t2, pinned, done], [rep], 'ms-move', '2026-12-31', TODAY)!;
  assert.equal(moveFwd.movedTasks.length, 2);
  assert.equal(moveFwd.movedTasks[0].newDate, '2026-12-10');
  assert.equal(moveFwd.stayedDone.length, 1);
  assert.equal(moveFwd.stayedPinned.length, 1);
  assert.equal(moveFwd.stayedRepeats.length, 1);
  assert.equal(moveFwd.toast.line1, '이삿날을 12/24 → 12/31로 옮겼어요');
  assert.match(moveFwd.toast.line2, /같이 움직인 일 2/);
  assert.match(moveFwd.toast.line2, /끝낸 일 1은 그대로/);
  assert.match(moveFwd.toast.line2, /반복 1개는 그대로\(끝 12\/19\)/);

  // Move earlier so t1 becomes past (< 12/03)
  const moveBack = planMilestoneMove([ms, t1, t2, pinned, done], [], 'ms-move', '2026-12-20', TODAY)!;
  assert.equal(moveBack.becamePastCount, 1);
  assert.match(moveBack.toast.line2, /지난 날짜 1/);

  // Delete dated milestone pins followers
  const delDated = planMilestoneDelete([ms, t1, t2, pinned, done], 'ms-move')!;
  assert.equal(delDated.milestoneHadDate, true);
  assert.equal(delDated.totalAffectedOpenCount, 2);
  assert.equal(delDated.directDependents.find(d => d.task.id === 't1')?.pinnedDate, '2026-12-03');
  assert.equal(delDated.directDependents.find(d => d.task.id === 't1')?.addNoBaseCheck, false);

  // Delete undated milestone adds 'no-base' check (§12)
  const msNone = mkTask('ms-u', '잔금일', { do_unit: 'none', do_date: null, own_values: { milestone: true } });
  const w = mkTask('tw', '잔금 이체', { do_unit: 'none', do_date: null, own_values: { base: { id: 'ms-u', gap: { months: 0, days: -1 } } } });
  const delUndated = planMilestoneDelete([msNone, w], 'ms-u')!;
  assert.equal(delUndated.milestoneHadDate, false);
  assert.equal(delUndated.directDependents[0].addNoBaseCheck, true);

  assert.equal(
    formatMilestoneMoveToast({
      milestoneTitle: '귀국일',
      oldDate: '2027-01-21',
      newDate: '2027-01-23',
      movedCount: 1,
      doneCount: 0,
      becamePastCount: 0,
      repeatCount: 0,
      unlinkedParentTitle: '출발일',
    }).unlinkedNote,
    '출발일과 연결이 풀려요',
  );
});

test('묶음 머리 n/m 및 반복만 있는 묶음 이번 주 n/m + 묶음 빼기 계획 (e6, §12)', () => {
  const mathOpen = mkTask('m1', '13과 덧셈', { own_values: { section: 'math' }, origin: { kind: 'flow' } });
  const mathDone = mkTask('m2', '12과 복습', { status: 'done', done_on: '2026-12-01', own_values: { section: 'math' }, origin: { kind: 'flow' } });
  const mathUser = mkTask('m3', '내가 더한 문제집', { own_values: { section: 'math' } });
  const readRep = mkRepeat('r-read', '책 읽기', {
    rule: { freq: 'weekly', period_only: true },
    goal: { target: 3, unit: '회' },
    own_values: { section: 'read' },
  });
  const readOccs = [mkOcc('r-read', '2026-11-30', 'open', { amount: 2 })];
  const swimRep = mkRepeat('r-swim', '수영', {
    rule: { freq: 'weekly', weekdays: [1, 3, 5] },
    own_values: { section: 'swim' },
  });
  const swimOccs = [mkOcc('r-swim', '2026-11-30', 'done'), mkOcc('r-swim', '2026-12-02', 'done')];
  const afterMs = mkTask('ms-after', '방과후 시작', { do_date: '2027-03-02', own_values: { milestone: true, section: 'after' } });
  const outsideDep = mkTask('t-out', '영어 학원 상담', {
    do_date: '2027-02-23',
    own_values: { base: { id: 'ms-after', gap: { months: 0, days: -7 } } },
  });

  const { bundles, unbundledOpen } = buildSectionGroups(
    [mathOpen, mathDone, mathUser, afterMs, outsideDep],
    [readRep, swimRep],
    [...readOccs, ...swimOccs],
    TODAY,
    [
      { key: 'math', label: '수학' },
      { key: 'read', label: '독서' },
      { key: 'swim', label: '수영' },
      { key: 'after', label: '방과후' },
    ],
  );
  assert.equal(bundles[0].progress.label, '1/3');
  assert.equal(bundles[0].progress.repeatOnly, false);
  assert.equal(bundles[1].progress.label, '이번 주 2/3');
  assert.equal(bundles[1].progress.repeatOnly, true);
  assert.equal(bundles[1].progress.percent, 67);
  assert.equal(bundles[2].progress.label, '이번 주 2/3');
  assert.equal(bundles[2].progress.repeatOnly, true);
  assert.equal(bundles[2].progress.percent, 67);
  assert.equal(unbundledOpen.length, 1);

  const removeMath = planSectionRemove([mathOpen, mathDone, mathUser], [], [], 'math');
  assert.equal(removeMath.openFlowTasks.length, 1);
  assert.equal(removeMath.doneTasks.length, 1);
  assert.equal(removeMath.userAddedOpenTasks.length, 1);

  const removeAfter = planSectionRemove([afterMs, outsideDep], [], [], 'after');
  assert.equal(removeAfter.bundleMilestone?.id, 'ms-after');
  assert.equal(removeAfter.outsideDependents.length, 1);
  assert.equal(removeAfter.outsideDependents[0].pinnedDate, '2027-02-23');
  assert.match(formatDependentPinNote(removeAfter.outsideDependents), /영어 학원 상담.*2\/23 화/);
});

test('today never nags about undated tasks (live 12/3): they are 언젠가 할 일 in their folders; no banner, no sheet', () => {
  const today = readFileSync(new URL('./today/TuToday.tsx', import.meta.url), 'utf8');
  const parts = readFileSync(new URL('./today/TodayV14Parts.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(today, /Undated/);
  assert.doesNotMatch(parts, /날짜 없는 할 일|data-v14-undated/);
});

test('an open task with neither date nor folder still has a place: 폴더 탭 날짜 없는 일 and 찾기 open it (today2 D2)', () => {
  // Synthetic: seven open top-level rows with no date and no folder (the live account holds seven), and one in a folder.
  const loose = Array.from({ length: 7 }, (_, i) => mkTask('n' + i, '커튼 치수 ' + i, { folder_id: null, do_unit: 'none', do_date: null }));
  const filed = mkTask('f-undated', '화분 상자', { do_unit: 'none', do_date: null });
  const none = getBlock(buildTaskBlocks([...loose, filed], [mkFolder('f1', '이사')], TODAY), 'none', null);
  assert.deepEqual(none.unfiled.map(l => l.task.id), loose.map(t => t.id), 'the 날짜 없음 block holds them as lines with no folder');
  assert.equal(rootCount(none), 8, 'all 8 undated roots are in the 날짜 없음 block');
  const hit = searchRows(loose, [], '커튼 치수 3')[0];
  assert.deepEqual(hit.target, { kind: 'task', id: 'n3', day: null, unit: 'none', folderId: null });
  assert.equal(undatedRootTaskId(loose, hit.target.id), 'n3');
  const src = readFileSync(new URL('./today/TuToday.tsx', import.meta.url), 'utf8');
  assert.match(src, /undatedRootTaskId\(allTasks,target\.id\)/, '찾기 routes open undated hits to 날짜 없는 일');
  assert.match(src, /if\(rootId\)\{openNoDate\(rootId\);highlight\(\{\.\.\.target,id:rootId\}\);return;\}/, '찾기 opens 날짜 없는 일 on that row');
  assert.match(src, /loadV4Parts\(\)\.then\(m=>m\.dailyTargetKit\.highlight\(target\)/, 'the loaded highlighter receives that row');
  assert.doesNotMatch(src, /그 밖 \{otherRows\}개/, '설정 no longer shows 그 밖 N개 in the new screens');
  assert.match(src, /panel==='month'\?periodPanel\('month'\):<>\{periodPanel\('year'\)\}\{render\(none\)\}<\/>/, 'the 그 밖 panel still preserves 올해 안에 (year)');
  const menu = readFileSync(new URL('./today/LineMenu.tsx', import.meta.url), 'utf8');
  assert.ok(menu.includes("label:root?'옮기기':'언제',chips}"), '메뉴 2차: a top-level task keeps 옮기기; a subtask has one 언제 group');
  assert.match(menu, /key:'folder-pick',label:'폴더 바꾸기'/);
});

test('buildOwnValuesPatch: clearing base drops the key, and an object left empty is null', () => {
  assert.deepEqual(buildOwnValuesPatch({ place: '집', base: { id: 'x', gap: { months: 0, days: 1 } } }, { base: null }), { place: '집' });
  assert.equal(buildOwnValuesPatch({ base: { id: 'x', gap: { months: 0, days: 1 } } }, { base: null }), null);
});

test('날짜별 보기 그룹과 지난 일 접기 요약', () => {
  const done1 = mkTask('d1', '견적', { status: 'done', done_on: '2026-11-19' });
  const done2 = mkTask('d2', '상자', { status: 'done', done_on: '2026-11-26' });
  const open1 = mkTask('o1', '청소', { do_date: '2026-12-04' });
  const { pastFold, groups } = buildFolderDateGroups([done1, done2, open1], [], [], TODAY);
  assert.equal(pastFold.count, 2);
  assert.equal(pastFold.subtitle, '11/19, 11/26에 끝냄');
  assert.equal(groups[0].label, '이번 주');
});

test('v1.4 UI components SSR smoke: sheets follow parts-rules shell and mockups render expected Korean copy', () => {
  const hasShell = (markup: string) => /data-v4-sheet-head=""[^]*?aria-label="닫기" data-v4-sheet-x="">✕<\/button>/.test(markup);
  const noCloseText = (markup: string) => !/>닫기<\/button>/.test(markup);

  const fMenu = renderToStaticMarkup(
    React.createElement(FolderMenuV14Sheet, {
      title: '이사',
      readOnly: false,
      hasBundles: true,
      viewMode: 'date',
      onRename: () => {},
      onToggleViewMode: () => {},
      onExportFlow: () => {},
      onRemoveSection: () => {},
      onArchive: () => {},
      onDelete: () => {},
      close: () => {},
    }),
  );
  assert.ok(hasShell(fMenu) && noCloseText(fMenu));
  assert.ok(fMenu.indexOf('이름 바꾸기') < fMenu.indexOf('날짜별 / 묶음별'));
  assert.ok(fMenu.indexOf('Flow로 내기') < fMenu.indexOf('묶음 빼기'));
  assert.ok(fMenu.indexOf('폴더 보관') < fMenu.indexOf('폴더 지우기'));

  const noBundleMenu = renderToStaticMarkup(
    React.createElement(FolderMenuV14Sheet, {
      title: '겨울 여행',
      readOnly: false,
      hasBundles: false,
      viewMode: 'date',
      onRename: () => {},
      onToggleViewMode: () => {},
      onArchive: () => {},
      onDelete: () => {},
      close: () => {},
    }),
  );
  assert.doesNotMatch(noBundleMenu, /묶음 빼기/);

  const ms = mkTask('ms1', '기말고사', { do_date: '2027-06-22', own_values: { milestone: true } });
  const delSheet = renderToStaticMarkup(
    React.createElement(MilestoneDeleteSheet, {
      milestone: ms,
      linkedCount: 14,
      hadDate: true,
      readOnly: false,
      onClearDateOnly: () => {},
      onDelete: () => {},
      close: () => {},
    }),
  );
  assert.ok(hasShell(delSheet) && noCloseText(delSheet));
  assert.match(delSheet, /날짜만 빼기/);
  assert.match(delSheet, /따라오는 할 일 14개는 지금 날짜로 남아요/);

  const removeSheet = renderToStaticMarkup(
    React.createElement(SectionRemoveSheet, {
      folderTitle: '1학년 커리큘럼',
      sectionLabel: '영어',
      plan: {
        sectionKey: 'eng',
        openFlowTasks: [mkTask('a', '단원 1')],
        openFlowRepeats: [],
        doneTasks: [mkTask('b', '단원 0', { status: 'done' })],
        doneRepeatCount: 0,
        userAddedOpenTasks: [mkTask('u', '영어 일기')],
        bundleMilestone: null,
        bundleMilestoneDate: null,
        outsideDependents: [],
      },
      readOnly: false,
      onConfirm: () => {},
      close: () => {},
    }),
  );
  assert.ok(hasShell(removeSheet) && noCloseText(removeSheet));
  assert.match(removeSheet, /안 끝낸 Flow 일 1개는 휴지통으로 가요/);
  assert.match(removeSheet, /끝낸 일 1개는 폴더 &#x27;지난 일&#x27;에 남아요/);
  assert.match(removeSheet, /같이 빼기/);
  assert.match(removeSheet, /폴더에 남기기/);

  const toastHtml = renderToStaticMarkup(
    React.createElement(V14ChangeToast, {
      line1: '이삿날을 12/24 → 12/31로 옮겼어요',
      line2: '같이 움직인 일 6 · 끝낸 일 2은 그대로',
      onView: () => {},
      onUndo: () => {},
      onDismiss: () => {},
    }),
  );
  assert.match(toastHtml, /이삿날을 12\/24 → 12\/31로 옮겼어요/);
  assert.match(toastHtml, />보기</);
  assert.match(toastHtml, />되돌리기</);

  const movePlan = planMilestoneMove([ms, mkTask('p', '박힌 일', { do_date: '2027-06-01' })], [], 'ms1', '2027-06-29', TODAY)!;
  const viewHtml = renderToStaticMarkup(
    React.createElement(ChangeViewSheet, {
      plan: movePlan,
      linkedInSheet: new Map(),
      onLinkPinned: () => {},
      onCancelLink: () => {},
      onUndo: () => {},
      readOnly: false,
      close: () => {},
    }),
  );
  assert.ok(hasShell(viewHtml) && noCloseText(viewHtml));
  assert.match(viewHtml, /기말고사에 잇기/);

  // FolderV2Detail SSR
  const tLinked = mkTask('tl', '견적 받기', {
    do_date: '2026-12-10',
    own_values: { base: { id: 'ms1', gap: { months: 0, days: -14 } }, section: 's1' },
  });
  const folderTasks = [ms, tLinked];
  const folderHtml = renderToStaticMarkup(
    React.createElement(FolderV2Detail, {
      folder: mkFolder('f1', '이사'),
      store: fakeStore(folderTasks),
      tasks: folderTasks,
      today: TODAY,
      flows: null,
      viewMode: 'section',
      onChangeViewMode: () => {},
    }),
  );
  assert.match(folderHtml, /날짜별/);
  assert.match(folderHtml, /묶음별/);
  assert.match(folderHtml, /따라오는 할 일/);
  assert.match(folderHtml, /기말고사 2주 전/);

  // Today V14 parts SSR
  const chipHtml = renderToStaticMarkup(
    React.createElement(DueSoonChip, { status: { kind: 'due-soon', daysLeft: 3, label: '곧 마감 · 3일 남음', dueLabel: '마감 12/6 일' } }),
  );
  assert.match(chipHtml, /곧 마감 · 3일 남음/);

  const foldHtml = renderToStaticMarkup(
    React.createElement(TodayFolderFoldRow, {
      folder: mkFolder('f1', '이사 준비'),
      count: 15,
      preview: '버릴 짐 정리 외 14개',
      open: false,
      onToggle: () => {},
    }),
  );
  assert.match(foldHtml, /이사 준비/);
  assert.match(foldHtml, /15개 더/);
  assert.match(foldHtml, /펼치기/);

  const reps4 = Array.from({ length: 4 }, (_, i) => mkRepeat('r' + i, '반복' + i, { start_date: '2026-12-01' }));
  const missHtml = renderToStaticMarkup(
    React.createElement(MissedRepeatsBanner, { store: fakeStore([], reps4), repeats: reps4, occurrences: [], today: TODAY }),
  );
  // 오늘 화면 정리 2 — D4 (deliberate change): one quiet line instead of the folded card with [보기].
  assert.match(missHtml, /놓친 반복 4 · 반복0 외 3개 12\/2/);
  assert.doesNotMatch(missHtml, />보기</);

  const waitingTasks = [mkTask('w1', '첫만남이용권 신청', { do_date: '2026-11-20', due_date: '2026-12-31' })];
  const waitHtml = renderToStaticMarkup(
    React.createElement(DueWaitingFold, { store: fakeStore(waitingTasks), tasks: waitingTasks, folders: [], today: TODAY }),
  );
  assert.match(waitHtml, /마감 남은 일/);
  assert.match(waitHtml, /1개/);
  assert.match(waitHtml, /펼치기/);
});

test('Codex int-v14 r1 P2: 묶음에 든 이정표도 날짜별 보기에서 날짜 알약과 함께 맨 위에 나온다 (묶음별 보기에서는 묶음 안에만)', () => {
  const msIn = mkTask('ms-in', '이삿날', { do_date: '2026-12-24', own_values: { milestone: true, section: 's1' } });
  const msTop = mkTask('ms-top', '계약일', { do_date: '2026-12-05', own_values: { milestone: true } });
  const linked = mkTask('t-in', '견적 받기', { do_date: '2026-12-10', own_values: { base: { id: 'ms-in', gap: { months: 0, days: -14 } }, section: 's1' } });
  const folderTasks = [msIn, msTop, linked];
  const render = (viewMode: 'date' | 'section') => renderToStaticMarkup(React.createElement(FolderV2Detail, {
    folder: mkFolder('f1', '이사'), store: fakeStore(folderTasks), tasks: folderTasks, today: TODAY, flows: null,
    viewMode, onChangeViewMode: () => {},
  }));
  const count = (html: string, attr: string) => html.split(attr).length - 1;
  const date = render('date');
  assert.match(date, /data-v14-date-view=""/);
  assert.equal(count(date, 'data-v14-ms-date="ms-in"'), 1, 'the 묶음 milestone shows its date pill once in the date view');
  assert.equal(count(date, 'data-v14-ms-date="ms-top"'), 1);
  assert.match(date, /이삿날 날짜 12\/24 목 바꾸기/);
  const section = render('section');
  assert.match(section, /data-v14-section-view=""/);
  assert.equal(count(section, 'data-v14-ms-date="ms-top"'), 1);
  assert.ok(count(section, 'data-v14-ms-date="ms-in"') <= 1, 'never twice: in the section view it sits in its 묶음 only');
  assert.ok(!/data-v14-milestone="ms-in"[^]*data-v14-view-switch/.test(section), 'not in the top row of the section view');
});

test('폴더 보관은 localStorage 없이 folder.set closed_on과 closed_on 필드를 사용한다', () => {
  assert.equal('readArchivedFolders' in folderV2Mod, false);
  assert.equal('writeArchivedFolder' in folderV2Mod, false);
  const openFolder = mkFolder('f-open', '이사', { seq: 7, closed_on: null });
  const closedFolder = mkFolder('f-closed', '지난 이사', { seq: 8, closed_on: TODAY });
  assert.equal(isFolderArchived(openFolder), false);
  assert.equal(isFolderArchived(closedFolder), true);

  const op = archiveFolderOp(openFolder, TODAY, 1700000000000);
  assert.equal(op.kind, 'folder.set');
  assert.equal(op.id, 'f-open');
  assert.equal(op.base, 7);
  assert.equal(op.at, 1700000000000);
  assert.deepEqual(op.value, { closed_on: TODAY });
});

test('Codex int-v14 r6 FIX 2: a 보관한 폴더 stays in 끝난 폴더 and opens with [다시 열기]', () => {
  const at = new Date('2026-12-03T03:00:00Z');
  const now = mkFolder('f-now', '이사', { closed_on: TODAY });
  const old = mkFolder('f-old', '지난 이사', { closed_on: '2026-10-01' });
  const live = mkFolder('f-live', '공부', { closed_on: null });
  const work = [mkTask('t1', '짐 싸기', { folder_id: 'f-now' }), mkTask('t2', '복습', { folder_id: 'f-live' })];
  const journey = folderJourneyList({ folders: [now, old, live], tasks: work, today: at });
  assert.deepEqual(journey.recentlyEnded.map(c => c.folder.id), ['f-now'], 'put away today: an ended row in the list');
  assert.deepEqual(journey.collapsedEnded.map(c => c.folder.id), ['f-old'], 'long ago: under 끝난 폴더');
  assert.deepEqual(journey.active.map(c => c.folder.id), ['f-live']);
  // The list gets every folder (no archived filter), so those rows exist; the row says 보관함.
  const view = readFileSync(new URL('./folders/FoldersView.tsx', import.meta.url), 'utf8');
  assert.match(view, /<FolderJourneyList store=\{store\} folders=\{folders\}/);
  assert.doesNotMatch(view, /filter\(f=>!isFolderArchived/);
  assert.match(view, /archiveFolderOp\(folder, archived \? null : day\)/, 'one switch: 보관 or 다시 열기');
  assert.match(readFileSync(new URL('./folders/FolderJourneyList.tsx', import.meta.url), 'utf8'), /closed_on \? '보관함 · 돌아보기 ›'/);

  const page = renderToStaticMarkup(React.createElement(FolderV2Detail, { folder: now, store: fakeStore(work), tasks: work, today: TODAY,
    flows: null, viewMode: 'date', onChangeViewMode: () => {}, onReopen: () => {} }));
  assert.match(page, /보관한 폴더예요/);
  assert.match(page, /12\/3에 보관/);
  assert.match(page, /data-v14-folder-reopen=""[^>]*>다시 열기</);
  const openPage = renderToStaticMarkup(React.createElement(FolderV2Detail, { folder: live, store: fakeStore(work), tasks: work, today: TODAY,
    flows: null, viewMode: 'date', onChangeViewMode: () => {} }));
  assert.doesNotMatch(openPage, /보관한 폴더예요/);
  const menu = (archived: boolean) => renderToStaticMarkup(React.createElement(FolderMenuV14Sheet, { title: '이사', readOnly: false,
    hasBundles: false, viewMode: 'date', onRename: () => {}, onToggleViewMode: () => {}, onArchive: () => {}, archived,
    onDelete: () => {}, close: () => {} }));
  assert.match(menu(true), /<b>다시 열기<\/b>/);
  assert.doesNotMatch(menu(true), /<b>폴더 보관<\/b>/);
  assert.match(menu(false), /<b>폴더 보관<\/b>/);
  assert.deepEqual(archiveFolderOp(now, null, 1).value, { closed_on: null });
});
