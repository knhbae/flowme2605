import assert from 'node:assert/strict';
import test from 'node:test';
import {
  folderJourneyList,
  NEXT_EMPTY_TEXT,
  seoulDate,
  seoulToday,
} from './folder-journey';
import type { TuDayRecord, TuFolder, TuOccurrence, TuRepeat, TuTask } from '../model/types';

const TODAY = '2026-11-25'; // Wednesday

function folder(id: string, title: string, over: Partial<TuFolder> = {}): TuFolder {
  return {
    id,
    parent_id: null,
    title,
    sort_key: id,
    groups: {},
    ext: {},
    delete_batch: null,
    color: null,
    icon: null,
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

function repeat(id: string, folder_id: string, title: string, over: Partial<TuRepeat> = {}): TuRepeat {
  return {
    id,
    folder_id,
    title,
    memo: null,
    time: null,
    checklist: [],
    rule: { freq: 'weekly', weekdays: [2, 4] },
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
  };
}

function occ(repeat_id: string, day: string, status: TuOccurrence['status'], title_snapshot = '걷기'): TuOccurrence {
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
  };
}

function dayRecord(task_id: string, day: string, over: Partial<TuDayRecord> = {}): TuDayRecord {
  return {
    task_id,
    day,
    percent: null,
    moved_to: null,
    moved_unit: null,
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
    ...over,
  };
}

test('최근 7일 창: 오늘이 오른쪽 끝, 8일 전(창 밖) 끝냄은 빠짐, 자정과 한국 시간 경계', () => {
  // Asia/Seoul midnight boundary: 2026-11-24T14:59:59Z is 2026-11-24 23:59:59 KST;
  // 2026-11-24T15:00:00Z is 2026-11-25 00:00:00 KST.
  assert.equal(seoulDate('2026-11-24T14:59:59.999Z'), '2026-11-24');
  assert.equal(seoulDate('2026-11-24T15:00:00.000Z'), '2026-11-25');
  assert.equal(seoulToday(new Date('2026-11-24T15:00:00.000Z')), '2026-11-25');

  const f = folder('f1', '공부');
  const tasks = [
    task('t-out8', 'f1', '8일 전', { status: 'done', done_on: '2026-11-17' }),
    task('t-out7', 'f1', '7일 전(창 밖)', { status: 'done', done_on: '2026-11-18' }),
    task('t-in6', 'f1', '6일 전(왼쪽 끝)', { status: 'done', done_on: '2026-11-19' }),
    task('t-in1', 'f1', '어제', { status: 'done', done_on: '2026-11-24' }),
    task('t-today1', 'f1', '오늘1', { status: 'done', done_on: '2026-11-25' }),
    task('t-today2', 'f1', '오늘2', { status: 'done', done_on: '2026-11-25' }),
    task('t-open', 'f1', '강의 3강 듣기', { status: 'open', do_date: '2026-11-25' }),
  ];

  // Pass a UTC Date right at KST midnight (2026-11-25 00:00:00 KST)
  const list = folderJourneyList({ folders: [f], tasks, today: new Date('2026-11-24T15:00:00.000Z') });
  assert.equal(list.today, '2026-11-25');
  const card = list.active[0];
  assert.equal(card.secondLine?.kind, 'rhythm');
  if (card.secondLine?.kind === 'rhythm') {
    assert.equal(card.secondLine.count, 4);
    assert.equal(card.secondLine.text, '최근 7일 4개');
    assert.equal(card.secondLine.dots.length, 7);
    assert.equal(card.secondLine.dots[0].date, '2026-11-19');
    assert.equal(card.secondLine.dots[6].date, '2026-11-25');
    assert.equal(card.secondLine.dots[6].isToday, true);
    assert.deepEqual(
      card.secondLine.dots.map(d => d.done),
      [true, false, false, false, false, true, true],
    );
  }

  // One millisecond earlier (2026-11-24 23:59:59.999 KST): window shifts left by 1 day,
  // so 11/18 enters the window and 11/25 is outside.
  const prev = folderJourneyList({ folders: [f], tasks, today: new Date('2026-11-24T14:59:59.999Z') });
  assert.equal(prev.today, '2026-11-24');
  assert.equal(prev.active[0].secondLine?.kind, 'rhythm');
  if (prev.active[0].secondLine?.kind === 'rhythm') {
    assert.equal(prev.active[0].secondLine.count, 3); // 11/18, 11/19, 11/24
    assert.equal(prev.active[0].secondLine.dots[0].date, '2026-11-18');
    assert.equal(prev.active[0].secondLine.dots[6].date, '2026-11-24');
    assert.equal(prev.active[0].secondLine.dots[6].isToday, true);
  }
});

test('7일 0개면 "마지막 M/D", 끝낸 것 없으면 줄 숨김', () => {
  const fLast = folder('f1', '가계부');
  const fNone = folder('f2', '블로그');
  const fEndNone = folder('f3', '여행', { end_date: '2026-12-10' });
  const tasks = [
    task('t1', 'f1', '지난달 정리', { status: 'done', done_on: '2026-11-18' }),
    task('t2', 'f1', '카드값 정리', { status: 'open', do_date: '2026-11-30' }),
    task('t3', 'f2', '첫 글 주제 정하기', { status: 'open', do_unit: 'none', do_date: null }),
    task('t4', 'f3', '항공권 보기', { status: 'open', do_date: '2026-11-26' }),
  ];

  const list = folderJourneyList({ folders: [fLast, fNone, fEndNone], tasks, today: TODAY });
  const cLast = list.active.find(c => c.folder.id === 'f1')!;
  assert.deepEqual(cLast.secondLine, { kind: 'last', date: '2026-11-18', text: '마지막 11/18' });

  const cNone = list.active.find(c => c.folder.id === 'f2')!;
  assert.equal(cNone.secondLine, null);

  const cEndNone = list.active.find(c => c.folder.id === 'f3')!;
  assert.equal(cEndNone.secondLine, null);
});

test('끝나는 날 있는 폴더의 흔적 2줄: "n/m 끝냄 · 어제 제목"', () => {
  const f = folder('f1', '이사 준비', { end_date: '2026-12-07' });
  const tasks = [
    task('t1', 'f1', '부동산 계약', { status: 'done', done_on: '2026-11-20' }),
    task('t2', 'f1', '짐 버리기 신청', { status: 'done', done_on: '2026-11-24' }),
    task('t3', 'f1', '인터넷 이전 신청', { status: 'open', do_date: '2026-11-26' }),
  ];
  const list = folderJourneyList({ folders: [f], tasks, today: TODAY });
  const card = list.active[0];
  assert.deepEqual(card.statusTag, { kind: 'dday', text: 'D-12 · 12/7', days: 12, imported: false });
  assert.equal(card.secondLine?.kind, 'trace');
  assert.equal(card.secondLine?.text, '2/3 끝냄 · 어제 짐 버리기 신청');
  assert.equal(card.nextLine?.text, '인터넷 이전 신청 (목)');
});

test('반복 폴더는 회차로 세고, 건너뛴 회차는 세지 않음', () => {
  const f = folder('f-ex', '운동');
  const r = repeat('rep-walk', 'f-ex', '걷기', { rule: { freq: 'weekly', weekdays: [3, 4] } });
  const occurrences = [
    occ('rep-walk', '2026-11-17', 'done'),    // outside 7-day window
    occ('rep-walk', '2026-11-20', 'done'),    // inside window
    occ('rep-walk', '2026-11-21', 'skipped'), // skipped -> must NOT count!
    occ('rep-walk', '2026-11-23', 'done'),    // inside window
    occ('rep-walk', '2026-11-25', 'skipped'), // skipped today -> must NOT count!
  ];

  const list = folderJourneyList({ folders: [f], tasks: [], repeats: [r], occurrences, today: TODAY });
  const card = list.active[0];
  assert.deepEqual(card.statusTag, { kind: 'repeat', text: '반복' });
  assert.equal(card.secondLine?.kind, 'rhythm');
  if (card.secondLine?.kind === 'rhythm') {
    assert.equal(card.secondLine.count, 2);
    assert.equal(card.secondLine.text, '최근 7일 걷기 2회');
    assert.deepEqual(
      card.secondLine.dots.map(d => d.done),
      [false, true, false, false, true, false, false], // 11/20 and 11/23 only
    );
  }
  // 2026-11-25 (Wed) is skipped, so next open occurrence is Thu 2026-11-26
  assert.equal(card.nextLine?.text, '걷기 (목)');

  // When 0 done in last 7 days (only earlier done + skipped in window) -> "마지막 11/17"
  const oldOnly = folderJourneyList({
    folders: [f],
    tasks: [],
    repeats: [r],
    occurrences: [occ('rep-walk', '2026-11-17', 'done'), occ('rep-walk', '2026-11-24', 'skipped')],
    today: TODAY,
  });
  assert.deepEqual(oldOnly.active[0].secondLine, { kind: 'last', date: '2026-11-17', text: '마지막 11/17' });
});

test('태그 우선순위(기한 지남 > D-n > 반복), 가져온 Flow D-n, 밀린 일 경고 태그', () => {
  // 1. Overdue + repeat + late task -> statusTag is 기한 지남 (beats D-n & repeat) + warnTag 밀린 일 2
  const fOverdue = folder('f1', '마감 지난 반복', { end_date: '2026-11-22' });
  // 2. D-n + repeat -> statusTag is D-7 · 12/2 (beats repeat)
  const fDday = folder('f2', '시험 준비', { end_date: '2026-12-02' });
  // 3. Imported Flow with anchor -> 가져온 Flow · D-97
  const fImported = folder('f3', '결혼 준비', {
    end_date: '2027-03-02',
    source: { import_id: 'imp-1', anchor_date: '2027-03-02' },
  });
  // 4. Repeat only -> 반복
  const fRepeat = folder('f4', '운동');
  // 5. Plain folder with late task -> statusTag null, warnTag 밀린 일 1
  const fPlain = folder('f5', '회사 일');

  const repeats = [
    repeat('r1', 'f1', '매일 체크'),
    repeat('r2', 'f2', '영단어'),
    repeat('r4', 'f4', '걷기'),
  ];
  const tasks = [
    task('t1', 'f1', '밀린1', { do_date: '2026-11-20' }),
    task('t2', 'f1', '밀린2', { do_date: '2026-11-21' }),
    task('t3', 'f2', '모의고사', { do_date: '2026-11-28' }),
    task('t4', 'f3', '예식장 투어', { do_date: '2026-12-01' }),
    task('t5', 'f5', '밀린 보고서', { do_date: '2026-11-23' }),
    task('t6', 'f5', '회의록 정리', { do_date: '2026-11-25' }),
  ];

  const list = folderJourneyList({ folders: [fOverdue, fDday, fImported, fRepeat, fPlain], tasks, repeats, today: TODAY });
  const byId = new Map(list.active.map(c => [c.folder.id, c]));

  assert.deepEqual(byId.get('f1')!.statusTag, { kind: 'overdue', text: '기한 지남 · 11/22' });
  assert.equal(byId.get('f1')!.warnTag, '밀린 일 2');

  assert.deepEqual(byId.get('f2')!.statusTag, { kind: 'dday', text: 'D-7 · 12/2', days: 7, imported: false });
  assert.equal(byId.get('f2')!.warnTag, null);

  assert.deepEqual(byId.get('f3')!.statusTag, { kind: 'dday', text: '가져온 Flow · D-97', days: 97, imported: true });

  assert.deepEqual(byId.get('f4')!.statusTag, { kind: 'repeat', text: '반복' });

  assert.equal(byId.get('f5')!.statusTag, null);
  assert.equal(byId.get('f5')!.warnTag, '밀린 일 1');
});

test('순서: 📌 → 기한 지남 → 14일 안 → 최근 활동 → 막 끝남 7일 → 접힘', () => {
  const folders = [
    folder('f-collapsed', '오래전 끝난 일', { sort_key: 'a' }),
    folder('f-recent-end', '막 끝난 일', { sort_key: 'b' }),
    folder('f-idle', '활동 없음', { sort_key: 'c' }),
    folder('f-act-old', '예전 활동', { sort_key: 'd' }),
    folder('f-act-rec', '기록 활동', { sort_key: 'e' }),
    folder('f-act-new', '오늘 끝냄', { sort_key: 'f' }),
    folder('f-far-end', '먼 마감(20일 뒤)', { end_date: '2026-12-15', sort_key: 'g' }),
    folder('f-near14', '14일 안(12/5)', { end_date: '2026-12-05', sort_key: 'h' }),
    folder('f-near3', '3일 안(11/28)', { end_date: '2026-11-28', sort_key: 'i' }),
    folder('f-overdue', '기한 지남', { end_date: '2026-11-22', sort_key: 'j' }),
    folder('f-pinned', '고정 폴더', { pinned: true, sort_key: 'k' }),
  ];

  const tasks = [
    task('t-col', 'f-collapsed', '끝', { status: 'done', done_on: '2026-11-17' }), // 8 days ago -> collapsed
    task('t-rec-end', 'f-recent-end', '끝', { status: 'done', done_on: '2026-11-18' }), // 7 days ago -> recentlyEnded
    task('t-act-old', 'f-act-old', '끝', { status: 'done', done_on: '2026-11-20' }),
    task('t-act-old2', 'f-act-old', '남음', { status: 'open', do_date: '2026-11-28' }),
    task('t-act-rec', 'f-act-rec', '진행 중', { status: 'open', do_date: '2026-11-26' }),
    task('t-act-new', 'f-act-new', '오늘 함', { status: 'done', done_on: '2026-11-25' }),
    task('t-act-new2', 'f-act-new', '내일 할 일', { status: 'open', do_date: '2026-11-26' }),
    task('t-far', 'f-far-end', '준비', { status: 'open', do_date: '2026-12-01' }),
    task('t-n14', 'f-near14', '준비', { status: 'open', do_date: '2026-11-28' }),
    task('t-n3', 'f-near3', '준비', { status: 'open', do_date: '2026-11-26' }),
    task('t-ov', 'f-overdue', '남은 일', { status: 'open', do_date: '2026-11-26' }),
    task('t-pin', 'f-pinned', '고정 일', { status: 'open', do_date: '2026-11-25' }),
  ];

  // Record on 2026-11-24 puts f-act-rec between f-act-new (11/25) and f-act-old (11/20)
  const dayRecords = [dayRecord('t-act-rec', '2026-11-24', { percent: 50 })];

  const list = folderJourneyList({ folders, tasks, dayRecords, today: TODAY });

  assert.deepEqual(
    list.active.map(c => c.folder.id),
    [
      'f-pinned',   // tier 0: 📌
      'f-overdue',  // tier 1: 기한 지남
      'f-near3',    // tier 2: 14일 안 (soonest first)
      'f-near14',   // tier 2: 14일 안
      'f-act-new',  // tier 3: 최근 활동 11/25
      'f-act-rec',  // tier 3: 최근 활동 11/24 (dayRecord)
      'f-act-old',  // tier 3: 최근 활동 11/20
      'f-idle',     // tier 3: no activity, sort_key 'c'
      'f-far-end',  // tier 3: no activity (>14d), sort_key 'g'
    ],
  );
  assert.deepEqual(list.recentlyEnded.map(c => c.folder.id), ['f-recent-end']);
  assert.deepEqual(list.collapsedEnded.map(c => c.folder.id), ['f-collapsed']);
});

test('3줄: 날짜가 가까운 열린 할 일, 없으면 안내', () => {
  const fNearest = folder('f1', '회사 일');
  const fUndated = folder('f2', '블로그');
  const fEmpty = folder('f3', '새 폴더');
  const fOverdueOnly = folder('f4', '밀린 폴더');

  const tasks = [
    task('t1', 'f1', '밀린 일', { do_date: '2026-11-22' }),
    task('t2', 'f1', '분기 보고서', { do_date: '2026-11-30' }),
    task('t3', 'f1', '회의록 정리', { do_date: '2026-11-25' }),
    task('t4', 'f1', '이미 끝냄', { status: 'done', do_date: '2026-11-25', done_on: '2026-11-25' }),
    task('t5', 'f2', '첫 글 주제 정하기', { do_unit: 'none', do_date: null }),
    task('t6', 'f4', '예전 할 일', { do_date: '2026-11-20' }),
  ];

  const list = folderJourneyList({ folders: [fNearest, fUndated, fEmpty, fOverdueOnly], tasks, today: TODAY });
  const byId = new Map(list.active.map(c => [c.folder.id, c]));

  // Picks today's task even when an overdue task exists (overdue is shown via 경고 태그)
  assert.equal(byId.get('f1')!.nextLine?.text, '회의록 정리 (오늘)');
  // Undated task shows title without parentheses
  assert.equal(byId.get('f2')!.nextLine?.text, '첫 글 주제 정하기');
  // No open tasks -> nextLine is null, empty guidance text provided
  assert.equal(byId.get('f3')!.nextLine, null);
  assert.equal(byId.get('f3')!.nextEmptyText, NEXT_EMPTY_TEXT);
  assert.equal(NEXT_EMPTY_TEXT, '할 일을 더 써 보세요');
  // Only overdue open task -> falls back to overdue task instead of showing empty guidance
  assert.equal(byId.get('f4')!.nextLine?.text, '예전 할 일 (11/20)');
  assert.equal(byId.get('f4')!.nextLine?.late, true);
});
