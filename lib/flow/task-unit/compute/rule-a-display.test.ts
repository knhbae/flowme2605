/**
 * 하위 할 일 규칙 A — R1 화면 표시 (12/4) 순수 함수 시험.
 * 합성 예: 위 '이사 준비'(이번 주 12/4 주 = 2026-11-30, 마감 12/20, 폴더 '집'),
 * 하위 '견적 받기'(12/6 10:30), '짐 목록'(none), '전입 신고'(12/12).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuFolder, TuTask } from '../model/types';
import { buildTaskBlocks } from './today-window';
import { otherDaySubtasksLabel, subtaskTail } from './subtask-own';
import { ownDatedOn, ownDatedTimedOn, subCandidatesOn } from './subtask-date';
import { overdueList, overdueMoveOps, splitOverdue } from './overdue';
import { calendarIndex, foldDueTasks, getBlock, weekDueTasks } from './workspace';
import { yearMonths } from './calendar-year';
import { yearCalendar } from './year-calendar';
import { monthGrid } from './folder-screen';
import { pastDoneCount, pastPage } from './today-v4';
import { notificationDefaults, notificationPlan } from './notification-plan';
import { classifyOverdueAndDueWaiting } from '../../../../components/flow/task-unit/v14-view';

const TODAY = '2026-12-04';
const WEEK = '2026-11-30';

const HOME_FOLDER: TuFolder = {
  id: 'f-home',
  parent_id: null,
  title: '집',
  sort_key: 'a',
  groups: {},
  ext: {},
  delete_batch: null,
  color: 'teal',
  icon: 'folder',
  end_date: null,
  pinned: false,
  closed_on: null,
  source: null,
  seq: 1,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null,
} as TuFolder;

function makeTask(id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id,
    parent_id: null,
    folder_id: 'f-home',
    title,
    sort_key: 'a-' + id,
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
    seq: 2,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    ...over,
  } as TuTask;
}

// 합성 예: 위 '이사 준비'(이번 주 12/4 주, 마감 12/20), 하위 '견적 받기'(12/6 10:30), '짐 목록'(none), '전입 신고'(12/12).
function movingFixture() {
  const move = makeTask('move', '이사 준비', { do_unit: 'week', do_date: WEEK, due_date: '2026-12-20', sort_key: 'a1' });
  const pack = makeTask('pack', '짐 목록', { parent_id: 'move', folder_id: null, do_unit: 'none', do_date: null, sort_key: 'b1' });
  const quote = makeTask('quote', '견적 받기', { parent_id: 'move', folder_id: null, do_unit: 'day', do_date: '2026-12-06', do_time: '10:30:00', sort_key: 'b2' });
  const register = makeTask('register', '전입 신고', { parent_id: 'move', folder_id: null, do_unit: 'day', do_date: '2026-12-12', sort_key: 'b3' });
  return { move, pack, quote, register, all: [move, pack, quote, register] };
}

test('1. 오늘 목록 접기: 위 할 일 아래에는 날짜 없는 하위와 같은 날 하위만, 다른 날 하위는 접고 수만 센다', () => {
  const { move, pack, quote, register, all } = movingFixture();
  const power = makeTask('power', '전기 요금 확인', { do_unit: 'day', do_date: TODAY, do_time: '18:00:00', sort_key: 'a2' });
  const meter = makeTask('meter', '계량기 사진 찍기', { parent_id: 'power', folder_id: null, do_unit: 'day', do_date: TODAY, do_time: '17:30:00', sort_key: 'c1' });
  const skippedOther = makeTask('skip-sub', '건너뛴 하위', { parent_id: 'move', folder_id: null, do_unit: 'day', do_date: '2026-12-15', status: 'skipped', sort_key: 'b4' });

  const blocks = buildTaskBlocks([...all, power, meter, skippedOther], [HOME_FOLDER], TODAY);

  // '이사 준비' (이번 주 블록): '짐 목록'(none)만 아래에 남고, '견적 받기'(12/6)·'전입 신고'(12/12)는 빠지며 메타는 '하위 0/3 · 다른 날 2'
  const weekLines = getBlock(blocks, 'week', WEEK, 'f-home').unfiled;
  assert.deepEqual(weekLines.map(l => [l.task.id, l.depth]), [['move', 0], ['pack', 1]]);
  assert.equal(weekLines[0].otherDaySubtasks, 2);
  assert.deepEqual(weekLines[0].subtaskCount, { done: 0, total: 3 });
  assert.equal(otherDaySubtasksLabel(weekLines[0].subtaskCount, weekLines[0].otherDaySubtasks), '하위 0/3 · 다른 날 2');

  // 같은 날 하위('전기 요금 확인' + '계량기 사진 찍기' 12/4): 아래에 펼쳐지고 다른 날 수는 없음
  const todayLines = getBlock(blocks, 'day', TODAY, 'f-home').unfiled;
  assert.deepEqual(todayLines.map(l => [l.task.id, l.depth]), [['power', 0], ['meter', 1]]);
  assert.equal(todayLines[0].otherDaySubtasks, undefined);
  assert.equal(otherDaySubtasksLabel(todayLines[0].subtaskCount, todayLines[0].otherDaySubtasks), null);

  // 다른 날 하위 중 1건 완료 시 '하위 1/3 · 다른 날 2'
  const oneDone = buildTaskBlocks([move, pack, { ...quote, status: 'done', done_on: TODAY }, register], [HOME_FOLDER], TODAY);
  const doneRoot = getBlock(oneDone, 'week', WEEK, 'f-home').unfiled[0];
  assert.equal(otherDaySubtasksLabel(doneRoot.subtaskCount, doneRoot.otherDaySubtasks), '하위 1/3 · 다른 날 2');
});

test('2. 그날 혼자 뜨는 하위: 위 할 일이 같은 블록에 있을 때만 숨기고, 다른 날 블록에 있으면 그날 혼자 보인다', () => {
  const { move, pack, quote, register, all } = movingFixture();
  // 12/6 블록: '이사 준비'는 이번 주 블록에 있으므로 12/6 shownRoots에 없음 -> '견적 받기' 혼자 표시
  assert.deepEqual(ownDatedOn(all, 'day', '2026-12-06', new Set(['other-task'])).map(s => s.task.id), ['quote']);
  // 12/12 블록: '전입 신고' 혼자 표시
  assert.deepEqual(ownDatedOn(all, 'day', '2026-12-12', new Set()).map(s => s.task.id), ['register']);
  // 위 할 일이 다른 날(12/4) 블록에 있어도 12/6 블록에서는 혼자 보인다
  const moveOnToday = { ...move, do_unit: 'day' as const, do_date: TODAY };
  assert.deepEqual(ownDatedOn([moveOnToday, pack, quote, register], 'day', '2026-12-06', new Set()).map(s => s.task.id), ['quote']);
  // 같은 블록(12/6)에 위 할 일이 있으면 숨김 (위 할 일 아래에 이미 펼쳐지므로 중복 없음)
  const moveOnDec6 = { ...move, do_unit: 'day' as const, do_date: '2026-12-06' };
  assert.deepEqual(ownDatedOn([moveOnDec6, pack, quote], 'day', '2026-12-06', new Set(['move'])), []);
  // 위 할 일이 placedToday로 오늘 블록으로 옮겨져 주간 블록에 없을 때, 주간 블록에 날짜를 찍은 하위는 주간 블록에 혼자 표시
  const weekSub = makeTask('week-sub', '주간 체크', { parent_id: 'move', folder_id: null, do_unit: 'week', do_date: WEEK });
  assert.deepEqual(ownDatedOn([move, weekSub], 'week', WEEK, new Set()).map(s => s.task.id), ['week-sub']);
});

test('3. 이름표 하나로: subtaskTail이 모든 곳에서 ↳ 위 할 일로 통일된다', () => {
  const { all } = movingFixture();
  assert.equal(subtaskTail('이사 준비'), '↳ 이사 준비');
  assert.equal(subtaskTail('  '), '↳ 제목 없음');
  assert.deepEqual(
    ownDatedTimedOn(all, '2026-12-06').map(b => [b.title, b.subLabel]),
    [['견적 받기', '↳ 이사 준비']],
  );
  assert.deepEqual(
    subCandidatesOn(all, '2026-12-12').map(c => [c.task.title, c.subLabel]),
    [['전입 신고', '↳ 이사 준비']],
  );
});

test('4. 밀린 일: 밀린 ownDated 하위 포함, (가) 혼자 줄 / (나) 위 아래 묶음, [오늘로] ownDateOp · [날짜 빼기] none', () => {
  const { move, pack } = movingFixture();
  // (가) 위 '이사 준비'(이번 주, 마감 12/20 — 안 밀림), 하위 '견적 받기'(12/3 — 밀림)
  const lateQuote = makeTask('quote', '견적 받기', { parent_id: 'move', folder_id: null, do_unit: 'day', do_date: '2026-12-03', do_time: '10:30:00' });
  // (나) 위 '집 정리'(12/3, 마감 없음 — 밀림), 하위 '창고 비우기'(12/3 15:00 — 밀림)
  const tidy = makeTask('tidy', '집 정리', { do_unit: 'day', do_date: '2026-12-03' });
  const storage = makeTask('storage', '창고 비우기', { parent_id: 'tidy', folder_id: null, do_unit: 'day', do_date: '2026-12-03', do_time: '15:00:00' });
  // 지워진 위 할 일의 하위, 건너뛴 하위, 날짜 없는 하위('짐 목록')는 밀린 일에서 빠짐
  const goneParent = makeTask('gone-p', '지워진 위', { do_unit: 'day', do_date: '2026-12-02', deleted_at: '2026-12-03T00:00:00Z' });
  const orphanSub = makeTask('orphan-s', '고아 하위', { parent_id: 'gone-p', folder_id: null, do_unit: 'day', do_date: '2026-12-03' });
  const skippedSub = makeTask('skip-s', '안 할 하위', { parent_id: 'move', folder_id: null, do_unit: 'day', do_date: '2026-12-03', status: 'skipped' });

  const rows = [move, pack, lateQuote, tidy, storage, goneParent, orphanSub, skippedSub];
  const list = overdueList(rows, TODAY);

  // '견적 받기' 혼자 + '집 정리' 바로 아래 '창고 비우기' 들여쓰기
  assert.deepEqual(list.items.map(i => i.id), ['quote', 'tidy', 'storage']);
  const qItem = list.items.find(i => i.id === 'quote')!;
  const sItem = list.items.find(i => i.id === 'storage')!;
  assert.equal(qItem.parentId, 'move');
  assert.equal(qItem.parentTitle, '이사 준비');
  assert.ok(!qItem.groupedUnderParent, '2-가: parent is not overdue -> standalone');
  assert.equal(sItem.parentId, 'tidy');
  assert.equal(sItem.groupedUnderParent, true, '2-나: parent is also overdue -> indented right under parent');

  // splitOverdue: 12/4에는 어제 못 한 일(ask)로, 12/5에는 밀린 일(items)로 (묶음 유지)
  const d4Split = splitOverdue(list, () => 'f-home', new Set());
  assert.deepEqual(d4Split.ask.map(i => [i.id, !!i.groupedUnderParent]), [['quote', false], ['tidy', false], ['storage', true]]);
  const d5Split = splitOverdue(overdueList(rows, '2026-12-05'), () => 'f-home', new Set());
  assert.deepEqual(d5Split.items.map(i => [i.id, !!i.groupedUnderParent]), [['quote', false], ['tidy', false], ['storage', true]]);

  // [오늘로]는 ownDateOp (task.move -> 오늘, 하위는 하위인 채), [날짜 빼기]는 none(위를 따름)
  const toTodayOps = overdueMoveOps(lateQuote, { do_unit: 'day', do_date: TODAY, do_time: '10:30:00' }, TODAY);
  assert.equal(toTodayOps.length, 1);
  assert.equal(toTodayOps[0].kind, 'task.move');
  assert.equal(toTodayOps[0].id, 'quote');
  assert.deepEqual((toTodayOps[0] as { to: unknown }).to, { do_unit: 'day', do_date: TODAY, do_time: '10:30:00' });

  const undateOps = overdueMoveOps(lateQuote, { do_unit: 'none', do_date: null, do_time: null }, TODAY);
  assert.equal(undateOps.length, 1);
  assert.equal(undateOps[0].kind, 'task.move');
  assert.deepEqual((undateOps[0] as { to: unknown }).to, { do_unit: 'none', do_date: null, do_time: null });

  // v14-view classifyOverdueAndDueWaiting도 밀린 ownDated 하위와 마감 있는 하위를 분류
  const v14 = classifyOverdueAndDueWaiting(rows, TODAY);
  assert.deepEqual(v14.overdue.map(t => t.id).sort(), ['quote', 'storage', 'tidy']);
});

test('5. 달력·지난 날: 월·연·폴더 월·지난 날 모두 ownDated 하위 포함, 날짜 없음·skipped·지운 위 할 일 제외', () => {
  const { move, pack, quote, register, all } = movingFixture();
  const goneParent = makeTask('gone-p', '지워진 위', { do_unit: 'day', do_date: '2026-12-05', deleted_at: '2026-12-04T00:00:00Z' });
  const orphanSub = makeTask('orphan-s', '고아 하위', { parent_id: 'gone-p', folder_id: null, do_unit: 'day', do_date: '2026-12-06' });
  const skippedSub = makeTask('skip-s', '안 할 하위', { parent_id: 'move', folder_id: null, do_unit: 'day', do_date: '2026-12-06', status: 'skipped' });
  const otherFolderRoot = makeTask('work', '회사 일', { folder_id: 'f-work', do_unit: 'day', do_date: '2026-12-06' });
  const otherFolderSub = makeTask('work-sub', '회사 하위', { parent_id: 'work', folder_id: null, do_unit: 'day', do_date: '2026-12-06' });
  const rows = [...all, goneParent, orphanSub, skippedSub, otherFolderRoot, otherFolderSub];

  // 월 달력 (workspace.calendarIndex)
  const calAll = calendarIndex(rows, TODAY, null);
  assert.deepEqual(calAll.days.get('2026-12-06')?.map(t => t.id).sort(), ['quote', 'work', 'work-sub']);
  assert.deepEqual(calAll.days.get('2026-12-12')?.map(t => t.id), ['register']);
  const calHome = calendarIndex(rows, TODAY, 'f-home');
  assert.deepEqual(calHome.days.get('2026-12-06')?.map(t => t.id), ['quote'], 'subtask inherits root folder f-home');
  assert.deepEqual(calHome.days.get('2026-12-12')?.map(t => t.id), ['register']);

  // 연 달력 v12 (calendar-v12.yearMonths)
  const ymHome = yearMonths('2026', rows, 'f-home', TODAY);
  const decV12 = ymHome[11];
  // 12월: '이사 준비'는 11/30 주라 11월, '견적 받기'(12/6) + '전입 신고'(12/12) = 2개
  assert.equal(decV12.open, 2);
  assert.equal(decV12.days[5], 'open', '12/6');
  assert.equal(decV12.days[11], 'open', '12/12');

  // 연 달력 classic (year-calendar.yearCalendar)
  const ycHome = yearCalendar('2026', rows, 'f-home');
  assert.equal(ycHome[11].open, 2);
  assert.deepEqual([...ycHome[11].days].sort(), ['2026-12-06', '2026-12-12']);

  // 폴더 월 달력 (folder-screen.monthGrid)
  const folderGrid = monthGrid('2026-12', [move, pack, quote, register, goneParent, orphanSub, skippedSub]);
  assert.deepEqual(folderGrid.find(c => c.date === '2026-12-06')?.tasks.map(t => t.id), ['quote']);
  assert.deepEqual(folderGrid.find(c => c.date === '2026-12-12')?.tasks.map(t => t.id), ['register']);

  // 지난 날 (today-v4.pastPage / pastDoneCount) — 기준일 2026-12-15
  const pastRows = [
    move,
    pack,
    { ...quote, status: 'done' as const, done_on: '2026-12-06' },
    register,
    goneParent,
    orphanSub,
    skippedSub,
  ];
  const past = pastPage(pastRows, '2026-12-15', 1);
  assert.deepEqual(past.days.map(d => [d.date, d.tasks.map(t => t.id)]), [
    ['2026-12-12', ['register']],
    ['2026-12-06', ['quote']],
  ]);
  assert.equal(pastDoneCount(pastRows, '2026-12-15'), 1);
});

test('6. 마감 목록·알림: 마감 있는 하위는 마감 목록에 한 건으로 포함, 로컬 알림은 ownDated+시각 있는 하위 포함', () => {
  const { move, pack, quote, register } = movingFixture();
  const packDueWeek = { ...pack, due_date: '2026-12-06' }; // 이번 주 마감 (날짜 없음)
  const packDueMonth = makeTask('pack-m', '가전 배치표', { parent_id: 'move', folder_id: null, do_unit: 'none', do_date: null, due_date: '2026-12-18' });
  const lateDueSub = makeTask('late-due', '계약금 송금', { parent_id: 'move', folder_id: null, do_unit: 'none', do_date: null, due_date: '2026-12-02' });
  const goneParent = makeTask('gone-p', '지워진 위', { deleted_at: '2026-12-01T00:00:00Z' });
  const orphanDue = makeTask('orphan-due', '고아 마감', { parent_id: 'gone-p', folder_id: null, do_unit: 'none', do_date: null, due_date: '2026-12-06' });

  const tasks = [move, packDueWeek, packDueMonth, quote, register, lateDueSub, goneParent, orphanDue];

  // foldDueTasks (V14_UI on): 이번 주 마감에 '짐 목록', 이번 달 마감에 '가전 배치표', 마감 지난 '계약금 송금'은 LateDueRows(overdue.due)로
  const folded = foldDueTasks(tasks, TODAY, true);
  assert.deepEqual(folded.week.map(t => t.id), ['pack']);
  assert.deepEqual(folded.month.map(t => t.id), ['pack-m']);

  // weekDueTasks (classic 이번 주 마감 11/30~12/6): '짐 목록'(12/6)·'계약금 송금'(12/2) 포함, 고아 제외
  assert.deepEqual(weekDueTasks(tasks, TODAY, TODAY).map(t => t.id), ['pack', 'late-due']);

  // 마감 지난 하위는 splitOverdue.due로 들어가 LateDueRows에 뜬다
  const split = splitOverdue(overdueList(tasks, TODAY), () => 'f-home', new Set());
  assert.deepEqual(split.due.map(i => [i.id, i.parentId, i.parentTitle]), [['late-due', 'move', '이사 준비']]);

  // 로컬 알림: 12/6 기준 '견적 받기'(12/6 10:30)는 10:20 알림 생성, 시각 없는 하위·날짜 없는 하위·지운 위 할 일·notify_off 제외
  const silentSub = makeTask('silent', '무음 하위', { parent_id: 'move', folder_id: null, do_unit: 'day', do_date: '2026-12-06', do_time: '11:00:00', notify_off: true });
  const orphanTimed = makeTask('orphan-t', '고아 시각 하위', { parent_id: 'gone-p', folder_id: null, do_unit: 'day', do_date: '2026-12-06', do_time: '12:00:00' });
  const untimedSameDay = makeTask('untimed', '시각 없는 하위', { parent_id: 'move', folder_id: null, do_unit: 'day', do_date: '2026-12-06', do_time: null });
  const notices = notificationPlan('2026-12-06', [move, packDueWeek, quote, register, silentSub, goneParent, orphanTimed, untimedSameDay], 0, notificationDefaults);

  const timed = notices.filter(n => n.kind === 'timed');
  assert.deepEqual(timed, [{
    kind: 'timed',
    time: '10:20',
    text: '10:30 견적 받기 · ↳ 이사 준비',
    targetDay: '2026-12-06',
    taskId: 'quote',
  }]);
  const morning = notices.find(n => n.kind === 'morning');
  assert.ok(morning && morning.text.includes('오늘 마감 1개'), 'subtask due today counts in morning due summary');
});

// Codex next6 r1 FIX 5 (12/4): a 하위 할 일 due 12/5 shows in '곧 마감' and again in '이번 주 마감'. An ordinary task with the
// same deadline does the same today (no dedupe between DueSoonPastRows and foldDueTasks), so it is kept: the subtask follows
// the ordinary rule. If that rule changes, both change together.
test('7. 곧 마감 · 이번 주 마감: 마감 있는 하위는 같은 마감의 보통 할 일과 같은 곳에 뜬다 (FIX 5 판정: 기존 동작)', () => {
  const { move } = movingFixture();
  const plain = makeTask('plain', '보험 서류', { do_unit: 'none', do_date: null, due_date: '2026-12-05' });
  const plainPast = makeTask('plain-past', '견적 비교', { do_unit: 'day', do_date: '2026-12-02', due_date: '2026-12-05' });
  const subDue = makeTask('sub-due', '계약서 확인', { parent_id: 'move', folder_id: null, do_unit: 'none', do_date: null, due_date: '2026-12-05' });
  const subPast = makeTask('sub-past', '사진 찍기', { parent_id: 'move', folder_id: null, do_unit: 'day', do_date: '2026-12-02', due_date: '2026-12-05' });
  const tasks = [move, plain, plainPast, subDue, subPast];
  const soon = classifyOverdueAndDueWaiting(tasks, TODAY).dueSoon.filter(t => t.do_unit !== 'day' || t.do_date !== TODAY).map(t => t.id);
  const week = foldDueTasks(tasks, TODAY, true).week.map(t => t.id);
  for (const [ordinary, sub] of [['plain', 'sub-due'], ['plain-past', 'sub-past']]) {
    assert.equal(soon.includes(sub), soon.includes(ordinary), sub + ': 곧 마감 like ' + ordinary);
    assert.equal(week.includes(sub), week.includes(ordinary), sub + ': 이번 주 마감 like ' + ordinary);
  }
  assert.ok(soon.includes('plain') && week.includes('plain'), 'an ordinary task due 12/5 is in both lists (existing behaviour)');
});
