// 보상 장치 v1 (2026-12-05) 순수 계산 테스트:
// 1) 오늘의 궤적 (할 일·시간표 블록·반복·체크 해제·최소선 1~5·5가지 상태·문구·시트 항목)
// 2) 정체성 발자국 (KST 시간대·자정 경계·반복 인스턴스·하위 할 일 상위 폴더 귀속·폴더 없음 제외·체크 해제·28일 점 격자·토스트 분기·재체크 무음)
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampTodayBaseline,
  collectFolderFootprintDays,
  collectNewlyCheckedTodayByFolder,
  computeFolderFootprint,
  computeTodayTrace,
  DEFAULT_TODAY_BASELINE,
  detectCheckedFolderFootprint,
  detectNewFolderFootprint,
  formatFootprintToast,
  isFootprintMilestone,
  kstDateOf,
  kstHourOf,
  readFootprintShownToday,
  readTodayBaseline,
  resolveTaskFolderId,
  writeFootprintShownToday,
  writeTodayBaseline,
  type RewardStorage,
} from './reward';
import type { TuTimeBlock } from '../model/time-blocks';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../model/types';

const TODAY = '2026-12-05';

function makeStorage(): RewardStorage {
  const m = new Map<string, string>();
  return {
    getItem: k => m.get(k) ?? null,
    setItem: (k, v) => {
      m.set(k, v);
    },
  };
}

function makeTask(id: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id,
    parent_id: null,
    folder_id: null,
    title: '할 일 ' + id,
    sort_key: 'M',
    groups: {},
    ext: {},
    delete_batch: null,
    do_unit: 'day',
    do_date: TODAY,
    do_time: null,
    memo: null,
    status: 'done',
    percent: 100,
    done_on: TODAY,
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
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function makeRepeat(id: string, over: Partial<TuRepeat> = {}): TuRepeat {
  return {
    id,
    folder_id: null,
    title: '반복 ' + id,
    rule: { freq: 'daily' },
    time: null,
    goal: null,
    memo: null,
    checklist: [],
    start_date: '2026-10-01',
    ends: { kind: 'none' },
    stopped_on: null,
    prev_repeat_id: null,
    notify_off: false,
    origin: null,
    groups: {},
    ext: {},
    delete_batch: null,
    seq: 1,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function makeOcc(repeatId: string, day: string, over: Partial<TuOccurrence> = {}): TuOccurrence {
  return {
    repeat_id: repeatId,
    day,
    status: 'done',
    percent: 100,
    done_on: day,
    time: null,
    title_snapshot: '',
    done_item_ids: [],
    detached_task_id: null,
    memo: null,
    ext: {},
    at_ms: Date.parse(day + 'T01:00:00Z'),
    device_id: 'dev-1',
    seq: 1,
    created_at: day + 'T01:00:00Z',
    updated_at: day + 'T01:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function makeBlock(id: string, targetId: string, startMin: number, minutes: number, over: Partial<TuTimeBlock> = {}): TuTimeBlock {
  return {
    id,
    target_type: 'task',
    target_id: targetId,
    day: TODAY,
    start_min: startMin,
    minutes,
    at_ms: 1000,
    device_id: 'dev-1',
    seq: 1,
    created_at: '2026-12-05T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function makeFolder(id: string, title: string, over: Partial<TuFolder> = {}): TuFolder {
  return {
    id,
    parent_id: null,
    title,
    color: 'indigo',
    icon: null,
    sort_key: 'M',
    groups: {},
    pinned: false,
    closed_on: null,
    end_date: null,
    source: null,
    ext: {},
    delete_batch: null,
    seq: 1,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
    deleted_at: null,
    ...over,
  };
}

// ============================================================================
// 1. KST 시간대 / 자정 경계 / 최소선 저장
// ============================================================================

test('KST 날짜·시각 변환은 UTC/KST 자정 경계를 정확히 처리한다', () => {
  // 2026-12-05T14:59:59.999Z === 2026-12-05 23:59:59.999 KST
  assert.equal(kstDateOf('2026-12-05T14:59:59.999Z'), '2026-12-05');
  assert.equal(kstHourOf(Date.parse('2026-12-05T14:59:59.999Z')), 23);

  // 2026-12-05T15:00:00.000Z === 2026-12-06 00:00:00.000 KST (자정 직후)
  assert.equal(kstDateOf('2026-12-05T15:00:00.000Z'), '2026-12-06');
  assert.equal(kstHourOf(Date.parse('2026-12-05T15:00:00.000Z')), 0);

  // 2026-12-05T13:00:00.000Z === 2026-12-05 22:00:00.000 KST (저녁 분기 시작)
  assert.equal(kstHourOf(Date.parse('2026-12-05T13:00:00.000Z')), 22);

  // YYYY-MM-DD 평문은 그대로 유지
  assert.equal(kstDateOf('2026-12-05'), '2026-12-05');
  assert.equal(kstDateOf(null), null);
  assert.equal(kstDateOf('invalid'), null);
});

test('오늘의 최소선 저장: 기본 3, 1~5 클램프, 소유자별 분리', () => {
  const storage = makeStorage();
  assert.equal(readTodayBaseline(storage, 'u1'), DEFAULT_TODAY_BASELINE);
  assert.equal(clampTodayBaseline(0), 1);
  assert.equal(clampTodayBaseline(9), 5);
  assert.equal(clampTodayBaseline(NaN), 3);

  assert.equal(writeTodayBaseline(storage, 'u1', 5), 5);
  assert.equal(readTodayBaseline(storage, 'u1'), 5);
  assert.equal(readTodayBaseline(storage, 'u2'), 3);

  assert.equal(writeTodayBaseline(storage, 'u1', 0), 1);
  assert.equal(readTodayBaseline(storage, 'u1'), 1);

  // 손상된 값 방어
  storage.setItem('flowme:tu-today-baseline:v1:u1', '99');
  assert.equal(readTodayBaseline(storage, 'u1'), 3);
});

// ============================================================================
// 2. 오늘의 궤적 계산 (5가지 상태, 시간표 블록 합산, 반복, 체크 해제)
// ============================================================================

test('오늘의 궤적 5가지 상태와 목업 문구 일치 + %/점수 없음', () => {
  // ① empty (0개, 낮)
  const s1 = computeTodayTrace({ tasks: [], repeats: [], occurrences: [], today: TODAY, baseline: 3, hour: 10 });
  assert.equal(s1.kind, 'empty');
  assert.equal(s1.count, 0);
  assert.equal(s1.copy, '오늘 첫 걸음을 기다리고 있어요');
  assert.equal(s1.barWidth, 0);
  assert.equal(s1.ringState, 'open');

  // ② low (1개 + 40분, 낮)
  const t1 = makeTask('t1', {
    title: '기획서 초안',
    do_time: '09:30',
    own_values: { duration: '40분' },
  });
  const s2 = computeTodayTrace({ tasks: [t1], repeats: [], occurrences: [], today: TODAY, baseline: 3, hour: 14 });
  assert.equal(s2.kind, 'low');
  assert.equal(s2.count, 1);
  assert.equal(s2.totalMinutes, 40);
  assert.equal(s2.copy, '1개 끝냈어요 · 40분');
  assert.equal(s2.barWidth, 25);
  assert.equal(s2.ringState, 'open');

  // ③ reached (3개, 최소선 3 도달 — 밤 23시여도 도달 상태 유지)
  const t2 = makeTask('t2', { title: '이메일 답장', do_time: '13:10', own_values: { duration: '20분' } });
  const t3 = makeTask('t3', { title: '영양제 먹기', do_time: '08:00' }); // 시간 길이 없음 -> 0분
  const s3 = computeTodayTrace({ tasks: [t1, t2, t3], repeats: [], occurrences: [], today: TODAY, baseline: 3, hour: 23 });
  assert.equal(s3.kind, 'reached');
  assert.equal(s3.count, 3);
  assert.equal(s3.totalMinutes, 60);
  assert.equal(s3.copy, '오늘 최소선 3개를 채웠어요');
  assert.equal(s3.barWidth, 75);
  assert.equal(s3.ringState, 'closed');
  assert.equal(s3.sheetSub, '할 일 3개 · 시간표 1시간 (최소선 3개 채움)');
  // 시각 순 정렬: 08:00 -> 09:30 -> 13:10
  assert.deepEqual(
    s3.items.map(i => [i.title, i.rightLabel]),
    [
      ['영양제 먹기', '08:00'],
      ['기획서 초안', '09:30 · 40분'],
      ['이메일 답장', '13:10 · 20분'],
    ],
  );

  // ④ overflow (4개 + 시간표 블록 합산 1시간 40분 -> 100분 + 50분 = 2시간 30분)
  const t4 = makeTask('t4', { title: '발표 리허설', do_time: null });
  const blocks = [
    makeBlock('b1', 't1', 10 * 60 + 30, 40), // t1 추가 블록 40분 (총 80분)
    makeBlock('b2', 't4', 15 * 60, 50), // t4 블록 50분
  ];
  const s4 = computeTodayTrace({
    tasks: [t1, t2, t3, t4],
    repeats: [],
    occurrences: [],
    timeBlocks: blocks,
    today: TODAY,
    baseline: 3,
    hour: 19,
  });
  assert.equal(s4.kind, 'overflow');
  assert.equal(s4.count, 4);
  assert.equal(s4.totalMinutes, 150);
  assert.equal(s4.copy, '4개 · 2시간 30분을 남겼어요');
  assert.equal(s4.barTone, 'calm');
  assert.equal(s4.ringState, 'overflow');
  assert.ok(s4.barWidth > 75 && s4.barWidth <= 100);

  // ⑤ night (22시 이후 미달: 0개 & 1개)
  const s5a = computeTodayTrace({ tasks: [], repeats: [], occurrences: [], today: TODAY, baseline: 3, hour: 22 });
  assert.equal(s5a.kind, 'night');
  assert.equal(s5a.copy, '오늘은 여기서 쉬어도 괜찮아요');
  assert.equal(s5a.barTone, 'soft');

  const s5b = computeTodayTrace({ tasks: [t1], repeats: [], occurrences: [], today: TODAY, baseline: 3, hour: 23 });
  assert.equal(s5b.kind, 'night');
  assert.equal(s5b.copy, '오늘 1개 해냈어요 · 나머진 내일로');
  assert.equal(s5b.barTone, 'soft');

  // 금지어(%) 없음 확인
  for (const s of [s1, s2, s3, s4, s5a, s5b]) {
    assert.ok(!s.copy.includes('%'));
    assert.ok(!s.sheetSub.includes('%'));
  }
});

test('오늘의 궤적: 반복 인스턴스 완료·하위 할 일 제외·체크 해제 즉시 재계산·일시중지 폴더 제외', () => {
  const rep1 = makeRepeat('r1', { title: '아침 달리기', time: '07:00', goal: { target: 30, unit: '분' } });
  const repPaused = makeRepeat('r2', { folder_id: 'f-paused', title: '멈춘 반복', time: '08:00' });
  const occ1 = makeOcc('r1', TODAY);
  const occYesterdayDoneToday = makeOcc('r1', '2026-12-04', { done_on: TODAY, title_snapshot: '어제분 달리기' });
  const occPaused = makeOcc('r2', TODAY);

  const parent = makeTask('p1', { title: '부모 일' });
  const sub = makeTask('s1', { parent_id: 'p1', title: '하위 일' }); // 하위 할 일은 오늘의 궤적 개수 중복 X
  const openTask = makeTask('o1', { status: 'open', done_on: null });
  const pausedTask = makeTask('pt1', { folder_id: 'f-paused' });

  const withChecks = computeTodayTrace({
    tasks: [parent, sub, openTask, pausedTask],
    repeats: [rep1, repPaused],
    occurrences: [occ1, occYesterdayDoneToday, occPaused],
    today: TODAY,
    baseline: 3,
    hour: 11,
    paused: new Set(['f-paused']),
  });
  // parent + occ1 + occYesterdayDoneToday = 3개, 시간은 30 + 30 = 60분
  assert.equal(withChecks.count, 3);
  assert.equal(withChecks.totalMinutes, 60);
  assert.equal(withChecks.kind, 'reached');

  // 체크 해제하면 즉시 2개로 내려감 (low 상태)
  const afterUncheck = computeTodayTrace({
    tasks: [{ ...parent, status: 'open', done_on: null }, sub, openTask, pausedTask],
    repeats: [rep1, repPaused],
    occurrences: [occ1, occYesterdayDoneToday, occPaused],
    today: TODAY,
    baseline: 3,
    hour: 11,
    paused: new Set(['f-paused']),
  });
  assert.equal(afterUncheck.count, 2);
  assert.equal(afterUncheck.kind, 'low');
  assert.equal(afterUncheck.copy, '2개 끝냈어요 · 1시간');
});

// ============================================================================
// 3. 정체성 발자국 (KST 자정 경계, 반복, 하위 할 일 귀속, 폴더 없음, 체크 해제, 28일 점 격자)
// ============================================================================

test('발자국 날짜 집계: KST 자정 경계, 하위 할 일의 상위 폴더 귀속, 반복, 폴더 없음 제외, 체크 해제', () => {
  const fRead = makeFolder('f-read', '독서');
  const fRun = makeFolder('f-run', '달리기');

  // 상위 할 일(미완료)에 속한 하위 할 일 완료 -> 상위 폴더(f-read)에 귀속!
  const parentOpen = makeTask('p1', { folder_id: 'f-read', status: 'open', done_on: null });
  const child1 = makeTask('c1', { parent_id: 'p1', folder_id: null, status: 'done', done_on: '2026-12-03T15:30:00.000Z' }); // KST 2026-12-04 00:30
  // 2단계 하위 할 일도 최상위 폴더 귀속
  const grandChild = makeTask('gc1', { parent_id: 'c1', folder_id: null, status: 'done', done_on: '2026-12-05T14:59:59.000Z' }); // KST 2026-12-05 23:59
  // 삭제된 부모의 하위 할 일은 제외
  const deletedParent = makeTask('dp1', { folder_id: 'f-read', deleted_at: '2026-12-01T00:00:00Z' });
  const orphanChild = makeTask('oc1', { parent_id: 'dp1', folder_id: null, status: 'done', done_on: '2026-12-01' });
  // 폴더 없는 할 일은 제외
  const folderless = makeTask('fl1', { folder_id: null, status: 'done', done_on: TODAY });

  // 반복 인스턴스: done_on이 없고 at_ms만 있을 때도 KST로 날짜 집계
  const repRun = makeRepeat('r-run', { folder_id: 'f-run', title: '5km' });
  const occRun1 = makeOcc('r-run', '2026-12-01', { done_on: null, at_ms: Date.parse('2026-12-01T15:05:00.000Z') }); // KST 2026-12-02
  const occRun2 = makeOcc('r-run', TODAY, { done_on: TODAY });
  // 같은 날 2개 완료해도 1일로만 집계
  const runTaskToday = makeTask('rt1', { folder_id: 'f-run', status: 'done', done_on: TODAY });

  assert.equal(resolveTaskFolderId(grandChild, new Map([['p1', parentOpen], ['c1', child1], ['gc1', grandChild]])), 'f-read');
  assert.equal(resolveTaskFolderId(orphanChild, new Map([['dp1', deletedParent], ['oc1', orphanChild]])), null);

  const days = collectFolderFootprintDays({
    tasks: [parentOpen, child1, grandChild, deletedParent, orphanChild, folderless, runTaskToday],
    repeats: [repRun],
    occurrences: [occRun1, occRun2],
    folders: [fRead, fRun],
  });

  assert.deepEqual([...(days.get('f-read') ?? [])].sort(), ['2026-12-04', '2026-12-05']);
  assert.deepEqual([...(days.get('f-run') ?? [])].sort(), ['2026-12-02', '2026-12-05']);
  assert.equal(days.size, 2);

  // 체크 해제: 같은 날 다른 완료(occRun2)가 남아있으면 그 날 유지; 마지막 완료(grandChild)를 해제하면 그 날 제거
  const afterUncheck = collectFolderFootprintDays({
    tasks: [
      parentOpen,
      child1,
      { ...grandChild, status: 'open', done_on: null },
      { ...runTaskToday, status: 'open', done_on: null },
    ],
    repeats: [repRun],
    occurrences: [occRun1, occRun2],
    folders: [fRead, fRun],
  });
  assert.deepEqual([...(afterUncheck.get('f-read') ?? [])].sort(), ['2026-12-04']);
  assert.deepEqual([...(afterUncheck.get('f-run') ?? [])].sort(), ['2026-12-02', '2026-12-05']);
});

test('폴더 발자국 요약: 누적 일수, 28일 점 격자(오늘 표시), 시작일 표기, 마일스톤 헤드라인', () => {
  const tasks = [
    makeTask('a1', { folder_id: 'f-eng', done_on: '2026-10-12' }),
    makeTask('a2', { folder_id: 'f-eng', done_on: '2026-11-20' }),
    makeTask('a3', { folder_id: 'f-eng', done_on: TODAY }),
  ];
  const summary = computeFolderFootprint({
    folderId: 'f-eng',
    tasks,
    repeats: [],
    occurrences: [],
    today: TODAY,
  });

  assert.equal(summary.totalDays, 3);
  assert.equal(summary.firstDay, '2026-10-12');
  assert.equal(summary.sinceLabel, '10월 12일부터');
  assert.equal(summary.headlineSub, '발자국이 쌓였어요');
  assert.equal(summary.recent28.length, 28);
  assert.equal(summary.recent28[0].date, '2026-11-08');
  assert.equal(summary.recent28[27].date, TODAY);
  assert.equal(summary.recent28[27].isToday, true);
  assert.equal(summary.recent28[27].active, true);
  assert.equal(summary.recent28Count, 2); // 11-20, 12-05
  assert.equal(summary.legendRight, '오늘 포함 2일');

  // 해가 다른 첫 발자국
  const prevYear = computeFolderFootprint({
    folderId: 'f-old',
    tasks: [makeTask('old1', { folder_id: 'f-old', done_on: '2025-11-03' })],
    repeats: [],
    occurrences: [],
    today: TODAY,
  });
  assert.equal(prevYear.sinceLabel, '2025년 11월부터');
  assert.equal(prevYear.legendRight, '0일');

  // 마일스톤 판정 (10, 30, 50, 100, 200)
  assert.equal(isFootprintMilestone(10), true);
  assert.equal(isFootprintMilestone(30), true);
  assert.equal(isFootprintMilestone(50), true);
  assert.equal(isFootprintMilestone(100), true);
  assert.equal(isFootprintMilestone(200), true);
  assert.equal(isFootprintMilestone(27), false);
});

test('정체성 발자국 토스트 문구 (⑦·⑨·⑩·⑪) 및 2번째 체크/재체크 무음 규칙', () => {
  // ⑩ 첫 발자국
  assert.equal(
    formatFootprintToast({ folderId: 'f1', folderTitle: '아침 독서', totalDays: 1, gapDays: null }).text,
    '아침 독서에 첫 발자국을 남겼어요',
  );
  // ⑦ 일반 (2일 이상, 공백 6일 이하)
  assert.equal(
    formatFootprintToast({ folderId: 'f1', folderTitle: '영어 공부', totalDays: 27, gapDays: 2 }).text,
    '영어 공부에 27번째 발자국을 남겼어요',
  );
  // ⑨ 7일 이상 공백 후 복귀
  const ret = formatFootprintToast({ folderId: 'f1', folderTitle: '영어 공부', totalDays: 28, gapDays: 9 });
  assert.equal(ret.kind, 'return');
  assert.equal(ret.text, '9일 만이에요. 28일째 발자국이 그대로 있어요');
  // ⑪ 마일스톤 (10, 30, 50, 100) — 7일 공백이어도 마일스톤 문구 우선
  const m100 = formatFootprintToast({ folderId: 'f1', folderTitle: '영어 공부', totalDays: 100, gapDays: 12 });
  assert.equal(m100.kind, 'milestone');
  assert.equal(m100.milestone, true);
  assert.equal(m100.text, '영어 공부에 100번째 발자국이 쌓였어요');

  // detectNewFolderFootprint: 오늘 첫 완료만 반환, 2번째 완료 및 이미 띄운 폴더(체크 해제 -> 재체크)는 null
  const folders = [makeFolder('f1', '영어 공부')];
  const before = new Map<string, Set<string>>([['f1', new Set(['2026-11-26'])]]); // 9일 공백
  const after = new Map<string, Set<string>>([['f1', new Set(['2026-11-26', TODAY])]]);
  const storage = makeStorage();
  const shown = readFootprintShownToday(storage, 'u1', TODAY);

  const firstToast = detectNewFolderFootprint({ before, after, folders, today: TODAY, shownToday: shown });
  assert.ok(firstToast);
  assert.equal(firstToast.text, '9일 만이에요. 2일째 발자국이 그대로 있어요');

  // 오늘 이미 띄움 기록 -> 체크 해제 후 재체크해도 무음
  shown.add(firstToast.folderId);
  writeFootprintShownToday(storage, 'u1', TODAY, shown);
  const reloadedShown = readFootprintShownToday(storage, 'u1', TODAY);
  assert.equal(
    detectNewFolderFootprint({ before, after, folders, today: TODAY, shownToday: reloadedShown }),
    null,
  );
  // 같은 날 2번째 체크도 무음
  assert.equal(
    detectNewFolderFootprint({ before: after, after, folders, today: TODAY, shownToday: new Set() }),
    null,
  );
  // 다음 날에는 저장된 기록 자동 초기화
  assert.equal(readFootprintShownToday(storage, 'u1', '2026-12-06').size, 0);
});

test('r3: 발자국 토스트 감지는 안 끝남 → 끝남 체크 전환만 허용하고, 이동·복원 등 비체크 변화는 무시한다', () => {
  const fA = makeFolder('f-a', '영어 공부');
  const fB = makeFolder('f-b', '독서');
  const folders = [fA, fB];

  // 1) 이미 끝낸 일을 다른 폴더로 옮김 (done -> done): 감지 안 됨
  const doneInA = makeTask('t1', { folder_id: 'f-a', status: 'done', done_on: TODAY });
  const movedToB = { ...doneInA, folder_id: 'f-b' };
  const moveChecked = collectNewlyCheckedTodayByFolder({
    prevTasks: [doneInA],
    nextTasks: [movedToB],
    prevRepeats: [],
    nextRepeats: [],
    prevOccurrences: [],
    nextOccurrences: [],
    folders,
    today: TODAY,
  });
  assert.equal(moveChecked.size, 0);
  const moveBefore = collectFolderFootprintDays({ tasks: [doneInA], repeats: [], occurrences: [], folders });
  const moveAfter = collectFolderFootprintDays({ tasks: [movedToB], repeats: [], occurrences: [], folders });
  // 숫자는 현재 데이터 기준으로 바뀐다
  assert.equal(moveAfter.get('f-b')?.has(TODAY), true);
  assert.equal(
    detectCheckedFolderFootprint({
      before: moveBefore,
      after: moveAfter,
      checkedByFolder: moveChecked,
      folders,
      today: TODAY,
      shownToday: new Set(),
    }),
    null,
  );

  // 2) 이미 끝낸 하위 할 일이 있는 상위 할 일을 다른 폴더로 옮김: 감지 안 됨
  const parentA = makeTask('p1', { folder_id: 'f-a', status: 'open', done_on: null });
  const doneChild = makeTask('c1', { parent_id: 'p1', folder_id: null, status: 'done', done_on: TODAY });
  const parentMovedB = { ...parentA, folder_id: 'f-b' };
  assert.equal(
    collectNewlyCheckedTodayByFolder({
      prevTasks: [parentA, doneChild],
      nextTasks: [parentMovedB, doneChild],
      prevRepeats: [],
      nextRepeats: [],
      prevOccurrences: [],
      nextOccurrences: [],
      folders,
      today: TODAY,
    }).size,
    0,
  );

  // 3) 삭제됐던 완료 할 일을 복원: 감지 안 됨
  const deletedDone = makeTask('t-del', { folder_id: 'f-b', status: 'done', done_on: TODAY, deleted_at: '2026-12-05T01:00:00Z' });
  const restoredDone = { ...deletedDone, deleted_at: null };
  assert.equal(
    collectNewlyCheckedTodayByFolder({
      prevTasks: [deletedDone],
      nextTasks: [restoredDone],
      prevRepeats: [],
      nextRepeats: [],
      prevOccurrences: [],
      nextOccurrences: [],
      folders,
      today: TODAY,
    }).size,
    0,
  );

  // 4) 안 끝남 -> 끝남 (하위 할 일 체크 및 반복 회차 체크)은 정확히 감지
  const openChild = makeTask('c2', { parent_id: 'p1', folder_id: null, status: 'open', done_on: null });
  const checkedChild = { ...openChild, status: 'done' as const, done_on: TODAY };
  const childChecked = collectNewlyCheckedTodayByFolder({
    prevTasks: [parentMovedB, openChild],
    nextTasks: [parentMovedB, checkedChild],
    prevRepeats: [],
    nextRepeats: [],
    prevOccurrences: [],
    nextOccurrences: [],
    folders,
    today: TODAY,
  });
  assert.deepEqual([...(childChecked.get('f-b') ?? [])], ['c2']);

  // 반복 회차: 없던 회차가 done으로 생성되면 감지, 이미 done인 반복의 폴더만 바뀌면 무시
  const rep = makeRepeat('r1', { folder_id: 'f-a', title: '매일 독서' });
  const occDone = makeOcc('r1', TODAY, { status: 'done', done_on: TODAY });
  const repChecked = collectNewlyCheckedTodayByFolder({
    prevTasks: [],
    nextTasks: [],
    prevRepeats: [rep],
    nextRepeats: [rep],
    prevOccurrences: [],
    nextOccurrences: [occDone],
    folders,
    today: TODAY,
  });
  assert.deepEqual([...(repChecked.get('f-a') ?? [])], ['r1']);

  const repMoved = { ...rep, folder_id: 'f-b' };
  const repMoveChecked = collectNewlyCheckedTodayByFolder({
    prevTasks: [],
    nextTasks: [],
    prevRepeats: [rep],
    nextRepeats: [repMoved],
    prevOccurrences: [occDone],
    nextOccurrences: [occDone],
    folders,
    today: TODAY,
  });
  assert.equal(repMoveChecked.size, 0);
});
