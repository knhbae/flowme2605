import assert from 'node:assert/strict';
import test from 'node:test';
import {
  anchorForStartDay,
  flowSinceSaved,
  folderHistory,
  folderNextItems,
  uniqueFolderName,
} from './folder-journey-open';
import type { FlowDraft } from '../flow/types';
import type { TuDayRecord, TuFolder, TuOccurrence, TuRepeat, TuTask } from '../model/types';

const TODAY = '2026-11-25';

function task(id: string, folder_id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id,
    parent_id: null,
    folder_id,
    title,
    sort_key: id,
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

function repeat(id: string, folder_id: string, title: string): TuRepeat {
  return {
    id,
    folder_id,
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
  };
}

function occ(repeat_id: string, day: string, status: TuOccurrence['status'], title_snapshot = '걷기', over: Partial<TuOccurrence> = {}): TuOccurrence {
  return {
    repeat_id,
    day,
    status,
    percent: status === 'done' ? 100 : 0,
    time: null,
    done_on: status === 'done' ? day : null,
    title_snapshot,
    done_item_ids: [],
    detached_task_id: null,
    memo: null,
    ext: {},
    at_ms: Date.parse(day + 'T09:00:00+09:00'),
    device_id: 'dev-1',
    seq: 1,
    created_at: day + 'T00:00:00Z',
    updated_at: day + 'T00:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function dayRecord(task_id: string, day: string, moved_to: string | null): TuDayRecord {
  return {
    task_id,
    day,
    percent: null,
    moved_to,
    moved_unit: moved_to ? 'day' : null,
    late_days: null,
    memo: null,
    do_time: null,
    done_subtask_ids: null,
    source: 'user',
    ext: {},
    at_ms: Date.parse(day + 'T09:00:00+09:00'),
    device_id: 'dev-1',
    seq: 1,
    created_at: day + 'T00:00:00Z',
    updated_at: day + 'T00:00:00Z',
    deleted_at: null,
  };
}

test('지금까지 한 것: 끝냄 줄과 날짜별 변경 묶음(더함 · 미룸 · 뺌의 개수)', () => {
  const fId = 'f1';
  const tasks = [
    // 11/25 done (2 items), created back on 11/01
    task('t1', fId, '주간 보고 정리', { status: 'done', done_on: '2026-11-25', updated_at: '2026-11-25T05:00:00Z' }),
    task('t2', fId, '팀 회의록 공유', { status: 'done', done_on: '2026-11-25', updated_at: '2026-11-25T02:00:00Z' }),
    // 11/24 done (1 item), created back on 11/01
    task('t3', fId, '고객 미팅 자료', { status: 'done', done_on: '2026-11-24', updated_at: '2026-11-24T04:00:00Z' }),
    // 11/24 added (2 items, one at KST midnight 2026-11-23T15:00:00Z)
    task('t4', fId, '추가 할 일 1', { created_at: '2026-11-23T15:00:00Z', do_date: '2026-11-26' }),
    task('t5', fId, '추가 할 일 2', { created_at: '2026-11-24T02:00:00Z', do_date: '2026-11-27' }),
    // 11/24 removed: 1 soft-deleted, 1 skipped
    task('t6', fId, '지운 할 일', { deleted_at: '2026-11-24T06:00:00Z' }),
    task('t7', fId, '건너뛴 할 일', { status: 'skipped', updated_at: '2026-11-24T07:00:00Z' }),
    // 11/23 moved only
    task('t8', fId, '미룬 할 일', { do_date: '2026-11-26' }),
  ];
  const dayRecords = [
    dayRecord('t4', '2026-11-24', '2026-11-26'), // 11/24 moved +1
    dayRecord('t8', '2026-11-23', '2026-11-26'), // 11/23 moved +1 (only moved on 11/23)
  ];

  const entries = folderHistory({ folderId: fId, tasks, dayRecords, today: TODAY });

  // 11/25 done row
  const d25 = entries.find(e => e.date === '2026-11-25' && e.kind === 'done');
  assert.ok(d25 && d25.kind === 'done');
  assert.equal(d25.leadTitle, '주간 보고 정리');
  assert.equal(d25.extraCount, 1);

  // On 11/24, done row comes BEFORE changes bundle
  const idx24Done = entries.findIndex(e => e.date === '2026-11-24' && e.kind === 'done');
  const idx24Chg = entries.findIndex(e => e.date === '2026-11-24' && e.kind === 'changes');
  assert.ok(idx24Done >= 0 && idx24Chg > idx24Done);

  const c24 = entries[idx24Chg];
  assert.equal(c24.kind, 'changes');
  if (c24.kind === 'changes') {
    assert.equal(c24.added, 2);
    assert.equal(c24.moved, 1);
    assert.equal(c24.removed, 2);
    assert.equal(c24.total, 5);
    assert.equal(c24.summaryText, '11/24 더함 2 · 미룸 1 · 뺌 2');
  }

  // On 11/23, moved-only uses mockup wording "11/23 일정 1건 바꿈"
  const c23 = entries.find(e => e.date === '2026-11-23' && e.kind === 'changes');
  assert.ok(c23 && c23.kind === 'changes');
  assert.equal(c23.moved, 1);
  assert.equal(c23.added, 0);
  assert.equal(c23.removed, 0);
  assert.equal(c23.summaryText, '11/23 일정 1건 바꿈');
});

test('Flow 줄의 "그 뒤 기록 n개": 저장 시각 뒤 끝냄(저장 당일 이후 시각 포함)을 세고 시각이 없으면 날짜 단위로 셈', () => {
  const fId = 'f1';
  const rep = repeat('r1', fId, '걷기');
  const mark = (iso: string) => ({ done: { s: 2, t: Date.parse(iso), d: 'dev-1' } });
  const tasks = [
    // Done BEFORE saved day (11/19) -> NOT counted
    task('t1', fId, '예전 끝냄', { status: 'done', done_on: '2026-11-19', groups: mark('2026-11-19T10:00:00+09:00') }),
    // Done ON saved day BEFORE savedAt (11/20 00:20 KST < 00:30 KST) -> NOT counted
    task('t2', fId, '저장 전 끝냄', { status: 'done', done_on: '2026-11-20', groups: mark('2026-11-20T00:20:00+09:00') }),
    // Done ON saved day AFTER savedAt (11/20 14:00 KST > 00:30 KST) -> COUNTED (+1)
    task('t2b', fId, '저장 당일 뒤 끝냄', { status: 'done', done_on: '2026-11-20', groups: mark('2026-11-20T14:00:00+09:00') }),
    // Done AFTER saved day without groups.done timestamp -> day-level fallback -> COUNTED (+1)
    task('t3', fId, '뒤 끝냄 1', { status: 'done', done_on: '2026-11-21' }),
    // Done AFTER saved day with timestamp (11/25 08:00 KST) -> COUNTED (+1)
    task('t4', fId, '뒤 끝냄 2', { status: 'done', done_on: '2026-11-25', groups: mark('2026-11-25T08:00:00+09:00') }),
    // Open / skipped / deleted after saved day -> NOT counted
    task('t5', fId, '아직 열림', { status: 'open', do_date: '2026-11-26' }),
    task('t6', fId, '건너뜀', { status: 'skipped', done_on: '2026-11-22' }),
    task('t7', fId, '지워짐', { status: 'done', done_on: '2026-11-23', deleted_at: '2026-11-24T00:00:00Z' }),
    // Another folder -> NOT counted
    task('t8', 'other', '다른 폴더', { status: 'done', done_on: '2026-11-25', groups: mark('2026-11-25T10:00:00+09:00') }),
  ];
  const occurrences = [
    occ('r1', '2026-11-20', 'done', '걷기', { at_ms: Date.parse('2026-11-20T00:10:00+09:00') }), // before savedAt -> NOT counted
    occ('r1', '2026-11-22', 'done', '걷기', { at_ms: Date.parse('2026-11-22T09:00:00+09:00') }), // after savedAt -> COUNTED (+1)
    occ('r1', '2026-11-23', 'skipped'), // skipped -> NOT counted
  ];

  // 2026-11-19T15:30:00Z is 2026-11-20 00:30:00 KST -> savedDay = '2026-11-20'
  const summary = flowSinceSaved({
    folderId: fId,
    savedAt: '2026-11-19T15:30:00Z',
    tasks,
    repeats: [rep],
    occurrences,
  });
  assert.equal(summary.savedDay, '2026-11-20');
  assert.equal(summary.savedLabel, '11/20 저장');
  assert.equal(summary.sinceCount, 4); // t2b (same day later), t3 (date fallback), t4, occ(11/22)
  assert.equal(summary.headerText, 'Flow · 11/20 저장 · 그 뒤 기록 4개');
  assert.equal(summary.refillLabel, '그 뒤 기록 4개 넣기');

  // Same-day occurrence finished AFTER savedAt -> COUNTED
  const withSameDayOcc = flowSinceSaved({
    folderId: fId,
    savedAt: '2026-11-19T15:30:00Z',
    tasks: [],
    repeats: [rep],
    occurrences: [occ('r1', '2026-11-20', 'done', '걷기', { at_ms: Date.parse('2026-11-20T09:00:00+09:00') })],
  });
  assert.equal(withSameDayOcc.sinceCount, 1);

  // Date-only savedAt falls back to day-level counting (same day excluded)
  const dateOnly = flowSinceSaved({
    folderId: fId,
    savedAt: '2026-11-20',
    tasks,
    repeats: [rep],
    occurrences,
  });
  assert.equal(dateOnly.sinceCount, 3); // t3, t4, occ(11/22) — excludes same-day t2b

  // When 0 records after save -> no "그 뒤 기록" suffix
  const fresh = flowSinceSaved({
    folderId: fId,
    savedAt: '2026-11-25T09:00:00+09:00',
    tasks,
    repeats: [rep],
    occurrences,
  });
  assert.equal(fresh.sinceCount, 0);
  assert.equal(fresh.headerText, 'Flow · 11/25 저장');
});

test('다음 할 일 3개 및 새 폴더 이름 겹침 방지와 시작하는 날 기준일 계산', () => {
  const fId = 'f1';
  const tasks = [
    task('t1', fId, '회의록 정리', { do_date: '2026-11-25' }),
    task('t2', fId, '주간 계획 메일', { do_date: '2026-11-26' }),
    task('t3', fId, '분기 보고서 초안', { do_date: '2026-11-28' }),
    task('t4', fId, '12월 계획', { do_date: '2026-12-01' }),
  ];
  const next = folderNextItems(fId, tasks, [], [], TODAY, 3);
  assert.equal(next.remainingCount, 4);
  assert.deepEqual(
    next.items.map(i => [i.title, i.whenLabel]),
    [
      ['회의록 정리', '오늘'],
      ['주간 계획 메일', '11/26(목)'],
      ['분기 보고서 초안', '11/28(토)'],
    ],
  );

  // Unique folder name deduplication
  const existing: Pick<TuFolder, 'title' | 'deleted_at' | 'parent_id'>[] = [
    { title: '회사 일', deleted_at: null, parent_id: null },
    { title: '회사 일 2', deleted_at: null, parent_id: null },
    { title: '회사 일 3', deleted_at: '2026-11-20T00:00:00Z', parent_id: null }, // deleted -> free to reuse
  ];
  assert.equal(uniqueFolderName('회사 일', existing), '회사 일 3');
  assert.equal(uniqueFolderName('새 이름', existing), '새 이름');

  // Start day anchor calculation for 'last' anchor drafts
  const lastDraft: FlowDraft = {
    title: '이사 준비',
    summary: '',
    authorLabel: '',
    source: { kind: 'mine', label: '', url: '' },
    anchor: 'last',
    steps: [
      { id: 's1', title: '1', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: -10 }, time: null, dueOffset: null, subchecks: [], repeat: null },
      { id: 's2', title: '2', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null },
    ],
  };
  assert.equal(anchorForStartDay(lastDraft, '2026-12-01'), '2026-12-11');
  assert.equal(anchorForStartDay({ ...lastDraft, anchor: 'first' }, '2026-12-01'), '2026-12-01');
  // 12/1 flow-dates (Codex r3): months count as months, not 30 days — 6개월 전 from 12/15 is 6/15, not 6/13.
  const monthDraft: FlowDraft = { ...lastDraft, steps: [{ ...lastDraft.steps[0], when: { unit: 'monthday', offset: -6 } }, lastDraft.steps[1]] };
  assert.equal(anchorForStartDay(monthDraft, '2026-12-15'), '2027-06-15');
  // No date puts 6개월 전 on 8/31 in 2027 (2/28 → 8/28): the first one with nothing over yet.
  assert.equal(anchorForStartDay(monthDraft, '2026-08-31'), '2027-03-01');
  assert.equal(anchorForStartDay({ ...lastDraft, steps: [{ ...lastDraft.steps[0], when: { unit: 'month', offset: -3 } }, lastDraft.steps[1]] }, '2026-12-15'), '2027-03-15');
});
