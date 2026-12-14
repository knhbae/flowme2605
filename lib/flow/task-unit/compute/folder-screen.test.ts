import assert from 'node:assert/strict';
import test from 'node:test';
import {
  flowStepBox,
  folderAnchor,
  folderRhythm,
  monthGrid,
  NEXT_FLAT_LIMIT,
  nextGroupKey,
  nextGroups,
  nextView,
  repeatBoxRows,
} from './folder-screen';
import type { OpenNextItem } from './folder-journey-open';
import type { FlowImport } from '../flow/api';
import type { FlowStep } from '../flow/types';
import { folderSummary } from './workspace';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../model/types';
const TODAY = '2026-12-02'; // Wednesday: this week ends 12/6, next week 12/13

function task(id: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id, parent_id: null, folder_id: 'f', title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
    do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
    wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null,
    origin: null, own_values: null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null, ...over,
  } as TuTask;
}
function repeat(id: string, over: Partial<TuRepeat> = {}): TuRepeat {
  return {
    id, folder_id: 'f', title: '물 마시기', memo: null, time: null, checklist: [], rule: { freq: 'daily' },
    start_date: '2026-11-01', ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null, ext: {},
    delete_batch: null, origin: null, groups: {}, seq: 1, created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over,
  } as TuRepeat;
}
function occ(repeat_id: string, day: string, status: TuOccurrence['status'] = 'done'): TuOccurrence {
  return {
    repeat_id, day, status, percent: status === 'done' ? 100 : 0, time: null, done_on: status === 'done' ? day : null,
    title_snapshot: '물 마시기', done_item_ids: [], detached_task_id: null, memo: null, ext: {}, at_ms: null, device_id: null,
    seq: 1, created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z', deleted_at: null,
  } as TuOccurrence;
}
const item = (id: string, date: string | null, over: Partial<OpenNextItem> = {}): OpenNextItem =>
  ({ id, kind: 'task', title: id, date, unit: date ? 'day' : 'none', whenLabel: null, late: false, ...over });

test('다음 할 일 날짜 묶음: 오늘(밀린 일 포함) · 이번 주 · 다음 주 · 12월 안에 · 나중 (답 11)', () => {
  assert.equal(nextGroupKey(item('a', TODAY), TODAY), 'today');
  assert.equal(nextGroupKey(item('late', '2026-11-28', { late: true }), TODAY), 'today');
  assert.equal(nextGroupKey(item('b', '2026-12-06'), TODAY), 'week');
  assert.equal(nextGroupKey(item('c', '2026-12-07'), TODAY), 'nextWeek');
  assert.equal(nextGroupKey(item('d', '2026-12-13'), TODAY), 'nextWeek');
  assert.equal(nextGroupKey(item('e', '2026-12-14'), TODAY), 'month');
  assert.equal(nextGroupKey(item('f', '2027-01-04'), TODAY), 'later');
  assert.equal(nextGroupKey(item('g', null), TODAY), 'later');
  // A week already begun is this week's work; a month already begun is this month's.
  assert.equal(nextGroupKey(item('w', '2026-11-30', { unit: 'week' }), TODAY), 'week');
  assert.equal(nextGroupKey(item('m', '2026-12-01', { unit: 'month' }), TODAY), 'month');

  const groups = nextGroups([item('f', '2027-01-04'), item('a', TODAY), item('c', '2026-12-07'), item('e', '2026-12-20')], TODAY);
  assert.deepEqual(groups.map(g => g.label), ['오늘', '다음 주', '12월 안에', '나중'], 'empty groups are left out, order fixed');
});

test('다음 할 일: 10개까지는 한 줄 목록(5개 + 남은 일), 11개부터 날짜 묶음', () => {
  const ten = Array.from({ length: 10 }, (_, i) => item('t' + i, TODAY));
  const flat = nextView(ten, TODAY);
  assert.equal(flat.kind, 'flat');
  assert.equal(flat.kind === 'flat' && flat.items.length, NEXT_FLAT_LIMIT);
  assert.equal(flat.kind === 'flat' && flat.more, 10 - NEXT_FLAT_LIMIT);
  const eleven = [...ten, item('x', '2026-12-04')];
  const grouped = nextView(eleven, TODAY);
  assert.equal(grouped.kind, 'groups');
  assert.deepEqual(grouped.kind === 'groups' && grouped.groups.map(g => [g.key, g.items.length]), [['today', 10], ['week', 1]]);
});

test('최근 7일 리듬: 끝낸 할 일·회차와 기록한 날이 점, 개수는 끝낸 것만', () => {
  const r = folderRhythm({
    tasks: [
      task('a', { status: 'done', done_on: TODAY }),
      task('b', { status: 'done', done_on: '2026-11-30' }),
      task('old', { status: 'done', done_on: '2026-11-20' }),
      task('sub', { status: 'done', done_on: TODAY, parent_id: 'a' }),
    ],
    occurrences: [occ('r', '2026-11-29'), occ('r', '2026-11-28', 'skipped')],
    dayRecords: [{ task_id: 'c', day: '2026-11-27', deleted_at: null } as never],
    today: TODAY,
  });
  assert.deepEqual(r.dots.map(d => d.on), [false, true, false, true, true, false, true], "11/26 · 기록 11/27 · 건너뜀 11/28 · 회차 11/29 · 11/30 · 12/1 · 오늘");
  assert.equal(r.dots[6].today, true);
  assert.equal(r.count, 3, 'two tasks (subtask not counted) + one round');
  assert.equal(r.text, '최근 7일 3개');
  assert.equal(folderRhythm({ tasks: [], occurrences: [], dayRecords: [], today: TODAY }).text, '최근 7일 끝낸 일 없음');
});

test('반복 규칙 상자: 규칙 · 다음 회차 · 최근 7일 횟수, 멈춘 반복은 빠짐', () => {
  const rows = repeatBoxRows(
    [repeat('r1'), repeat('r2', { title: '장보기', rule: { freq: 'weekly', weekdays: [6] } }), repeat('r3', { stopped_on: '2026-11-30' })],
    [occ('r1', '2026-11-30'), occ('r1', '2026-12-01')],
    TODAY,
  );
  assert.deepEqual(rows.map(r => r.id), ['r1', 'r2']);
  assert.equal(rows[0].rule, '매일');
  assert.equal(rows[0].text, '오늘 · 최근 7일 2회');
  assert.equal(rows[1].rule, '매주 토');
  assert.equal(rows[1].day, '2026-12-05');
  assert.equal(rows[1].text, '12/5 토');
});

const step = (id: string, title: string, offset: number): FlowStep => ({
  id, title, description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset }, time: null,
  dueOffset: null, subchecks: [], repeat: null,
});
function run(over: Partial<FlowImport> = {}): FlowImport {
  return {
    id: 'imp', folderId: 'f', flowId: 'fl', versionId: 'v', anchor: '2026-11-27', pausedAt: null, pushChoice: null, seq: 1,
    undone: false, canRepeat: true,
    flow: {
      title: '영유아 예방접종', summary: '', authorLabel: '', source: { kind: 'official', label: 'FlowMe가 정리', url: '' }, anchor: 'first',
      steps: [step('s1', '첫 접종과 신고', 0), step('s2', '2개월 접종', 61), step('s3', '4개월 접종', 122)],
      flowId: 'fl', versionId: 'v', number: 1, publishedAt: '2026-11-01',
    },
    items: [
      { id: 't1', kind: 'task', stepId: 's1', createdSeq: 1 },
      { id: 't2', kind: 'task', stepId: 's2', createdSeq: 2 },
      { id: 't3', kind: 'task', stepId: 's3', createdSeq: 3 },
    ],
    ...over,
  };
}

test('Flow 단계 상자: 지금 단계는 열린 일이 남은 첫 단계, 다음 단계는 그다음 열린 단계와 그 날짜', () => {
  const tasks = [task('t1', { do_date: '2026-11-27' }), task('t2', { do_date: '2027-01-27' }), task('t3', { do_date: '2027-03-29' })];
  const box = flowStepBox(run(), tasks, []);
  assert.deepEqual(box, { total: 3, current: { index: 1, title: '첫 접종과 신고' }, next: { index: 2, title: '2개월 접종', date: '2027-01-27' } });
  const later = flowStepBox(run(), [task('t1', { status: 'done' }), tasks[1], tasks[2]], []);
  assert.equal(later.current?.index, 2);
  assert.equal(later.next?.index, 3);
  const done = flowStepBox(run(), tasks.map(t => ({ ...t, status: 'done' as const })), []);
  assert.equal(done.current, null);
  assert.equal(done.next, null);
});

test('기준 날은 폴더에 남고 진행률과 남은 일에는 들어가지 않는다', () => {
  const folder = { id: 'f', end_date: null } as TuFolder;
  const done = ['t1','t2','t3'].map(id => task(id, { status: 'done', done_on: TODAY }));
  const markers: TuTask['ext'][] = [{}, { event: { v: 1 } }];
  for (const ext of markers) {
    const base = task('발표일', { own_values: { milestone: true }, ext });
    const s = folderSummary(folder, [...done, base], TODAY);
    assert.deepEqual([s.rows.length, s.done, s.total, s.open.length, s.week, s.finished, s.ended], [4,3,3,0,0,true,TODAY]);
    assert.equal(folderSummary(folder, [base], TODAY).finished, false);
  }
});

test('가져온 기준 날 이름을 유지하고 직접 바꾼 이름을 우선한다', () => {
  const f = { id: 'f', ext: {}, source: { import_id: 'imp' }, end_date: null } as unknown as TuFolder;
  const flow = { ...run().flow, anchors: [{ key: 'm1', label: '발표일' }] };
  assert.equal(folderAnchor(f, run({ flow })).name, '발표일');
  assert.equal(folderAnchor({ ...f, ext: { baseName: '발표하는 날' } }, run({ flow })).name, '발표하는 날');
});

test('문자열이 아닌 기준 날 이름은 건너뛰고 저장한 이름이나 계획 글을 쓴다', () => {
  const f = { id: 'f', ext: {}, source: { import_id: 'imp' }, end_date: null } as unknown as TuFolder;
  for (const label of [null, 7, {}, undefined]) {
    const flow = { ...run().flow, anchors: [{ label }], planText: '기준 날: 발표일' };
    assert.equal(folderAnchor(f, run({ flow })).name, '발표일');
    assert.equal(folderAnchor({ ...f, ext: { baseName: '내 발표' } }, run({ flow })).name, '내 발표');
  }
});

test('기준일 이름: 가져온 Flow는 baseName, 없으면 시작하는 날', () => {
  const f = { id: 'f', ext: { baseName: '아기 생일' }, source: { import_id: 'imp' }, end_date: null } as unknown as TuFolder;
  assert.deepEqual(folderAnchor(f, run()), { name: '아기 생일', date: '2026-11-27' });
  const bare = { ...f, ext: {} } as TuFolder;
  assert.deepEqual(folderAnchor(bare, run()), { name: '시작하는 날', date: '2026-11-27' });
  const plain = { id: 'g', ext: { endName: '이사 날' }, source: null, end_date: '2026-12-24' } as unknown as TuFolder;
  assert.deepEqual(folderAnchor(plain), { name: '이사 날', date: '2026-12-24' });
});

test('PC 폴더 달력: 월요일부터, 이 폴더의 하루 할 일과 날짜 있는 하위(날짜 없음·지운 것 빠짐, 규칙 A)', () => {
  const grid = monthGrid('2026-12', [
    task('a', { do_date: '2026-12-01' }),
    task('b', { do_date: '2026-12-01', status: 'done' }),
    task('sub', { do_date: '2026-12-01', parent_id: 'a' }),
    task('sub-none', { do_unit: 'none', do_date: null, parent_id: 'a' }),
    task('none', { do_unit: 'none', do_date: null }),
    task('gone', { do_date: '2026-12-03', deleted_at: '2026-12-01T00:00:00Z' }),
  ]);
  assert.equal(grid[0].date, '2026-11-30', 'starts on the Monday before 12/1');
  assert.equal(grid.length % 7, 0);
  assert.equal(grid.at(-1)!.date, '2027-01-03');
  const first = grid.find(c => c.date === '2026-12-01')!;
  assert.deepEqual(first.tasks.map(t => t.id), ['a', 'sub', 'b'], 'open first (incl. own-dated sub), then done');
  assert.equal(grid[0].inMonth, false);
  assert.equal(grid.find(c => c.date === '2026-12-03')!.tasks.length, 0);
});
