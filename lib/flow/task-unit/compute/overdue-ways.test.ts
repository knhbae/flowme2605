/**
 * 오늘 화면 정리 2 — D4 밀린 일 세 갈래 (TODAY2-PLAN-v3 §1): one-off tasks are asked once the day after ('ask'), a passed
 * due date stays on today ('due'), missed repeats leave 밀린 일 for the '놓친 반복' line ('repeat', D4 follow-up), the rest
 * (older one-offs, Flow steps) only in 밀린 일 ('quiet').
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { askDayOf, dueLateLabel, flowFolderIds, overdueItem, overdueList, overdueMoveOps, overdueWay, ownPlaceOnList, splitOverdue } from './overdue';
import type { TuFolder, TuTask } from '../model/types';

function task(id: string, over: Partial<TuTask> = {}): TuTask {
  return { id, parent_id: null, folder_id: 'f-home', title: id, sort_key: 'a' + id, groups: {}, ext: {}, delete_batch: null, do_unit: 'day',
    do_date: '2026-12-03', do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null, first_date: null,
    postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 3,
    created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over } as TuTask;
}
function folder(id: string, importId: string | null = null): TuFolder {
  return { id, parent_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null, color: null, icon: null, end_date: null, pinned: false,
    closed_on: null, source: importId ? { import_id: importId } : null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null };
}
const split = (rows: TuTask[], today: string, flows: ReadonlySet<string> = new Set()) => {
  const byId = new Map(rows.map(r => [r.id, r]));
  return splitOverdue(overdueList(rows, today), id => byId.get(id)?.folder_id ?? null, flows);
};

test('완료 기준 1: 12/3 한 번짜리 일(마감 없음)은 12/4에만 묻고, 12/5에는 밀린 일에만 있다', () => {
  const laundry = task('laundry', { title: '세탁소 맡기기' });
  assert.equal(askDayOf(laundry), '2026-12-04', 'the ask day is do_date + 1');
  const d4 = split([laundry], '2026-12-04');
  assert.deepEqual(d4.ask.map(i => i.id), ['laundry'], '12/4: asked at the top of today');
  assert.equal(d4.total, 0, '12/4: not in the 밀린 일 count');
  assert.equal(d4.items.length, 0);
  const d5 = split([laundry], '2026-12-05');
  assert.deepEqual(d5.ask, [], '12/5: not asked');
  assert.deepEqual(d5.items.map(i => i.id), ['laundry'], '12/5: only in 밀린 일');
  assert.equal(d5.total, 1);
});

test('묻는 날은 기간 끝 + 1: 지난주 일은 월요일에, 지난달 일은 1일에 한 번 묻는다', () => {
  const week = task('week', { do_unit: 'week', do_date: '2026-11-23' });
  assert.equal(askDayOf(week), '2026-11-30');
  assert.deepEqual(split([week], '2026-11-30').ask.map(i => i.id), ['week']);
  assert.deepEqual(split([week], '2026-12-01').ask, []);
  const month = task('month', { do_unit: 'month', do_date: '2026-11-01' });
  assert.equal(askDayOf(month), '2026-12-01');
  assert.deepEqual(split([month], '2026-12-01').ask.map(i => i.id), ['month']);
  assert.equal(askDayOf(task('none', { do_unit: 'none', do_date: null })), null);
});

test('완료 기준 2: 마감이 지난 일은 밀린 일 수에서 빠지고 오늘 목록에 \'마감 12/2 · 2일 지남\'으로 남는다', () => {
  const tax = task('tax', { title: '세금 신고 서류 내기', do_date: '2026-12-01', due_date: '2026-12-02' });
  const d4 = split([tax], '2026-12-04');
  assert.deepEqual(d4.due.map(i => i.id), ['tax']);
  assert.equal(d4.total, 0);
  assert.deepEqual(d4.ask, [], 'a task with a due date is never asked');
  assert.equal(dueLateLabel(tax.due_date, '2026-12-04'), '마감 12/2 · 2일 지남');
  assert.equal(dueLateLabel(tax.due_date, '2026-12-05'), '마감 12/2 · 3일 지남', 'until it is done');
  assert.equal(dueLateLabel('2026-12-04', '2026-12-04'), null, 'due today is not late');
  assert.equal(dueLateLabel(null, '2026-12-04'), null);
  assert.equal(ownPlaceOnList(tax, '2026-12-04'), false, 'an earlier day: LateDueRows shows it');
  assert.equal(ownPlaceOnList(task('t', { do_date: '2026-12-04' }), '2026-12-04'), true, 'today: its own line shows the words');
  assert.equal(ownPlaceOnList(task('w', { do_unit: 'week', do_date: '2026-11-30' }), '2026-12-04'), true, 'this week: the folded row');
  assert.equal(ownPlaceOnList(task('n', { do_unit: 'none', do_date: null }), '2026-12-04'), false);
  // Done: it leaves both.
  const done = split([{ ...tax, status: 'done', done_on: '2026-12-04' }], '2026-12-04');
  assert.deepEqual([done.due, done.items], [[], []]);
});

test('놓친 반복은 밀린 일 수와 목록에서 빠지고 (repeat), 어제 Flow 단계는 내 일과 똑같이 어제 못 한 일(ask)에 중복 없이 보인다 (next14c #5)', () => {
  const missed = overdueItem({ id: 'walk', title: '점심 산책', do_date: '2026-12-03', do_unit: 'day', due_date: null, postpone_count: 0 }, '2026-12-04', 'repeat')!;
  assert.equal(overdueWay(missed), 'repeat', 'a repeat is over once its day passes: not 밀린 일');
  assert.equal(overdueWay(missed, true), 'repeat', 'in a Flow folder too');
  const yesterdayFlow = task('step-y', { folder_id: 'f-move', do_date: '2026-12-03' });
  const olderFlow = task('step-old', { folder_id: 'f-move', do_date: '2026-12-02' });
  const flows = flowFolderIds([folder('f-move', 'imp-1'), folder('f-home'), folder('f-run')], ['f-run']);
  assert.deepEqual([...flows].sort(), ['f-move', 'f-run'], 'source.import_id or a live import');
  const list = overdueList([yesterdayFlow, olderFlow, task('mine')], '2026-12-04', [missed]);
  const out = splitOverdue(list, id => (id.startsWith('step-') ? 'f-move' : 'f-home'), flows);
  assert.deepEqual(out.ask.map(i => i.id).sort(), ['mine', 'step-y'], 'yesterday Flow task joins ask alongside personal tasks');
  assert.deepEqual(out.items.map(i => i.id), ['step-old'], 'no duplication: yesterday Flow task is not in 밀린 일; 2+ days late Flow task stays in 밀린 일');
  assert.equal(out.total, 1);
  assert.ok(![...out.items, ...out.older, ...out.ask, ...out.due].some(i => i.kind === 'repeat'));
  // The next day (12/05), yesterdayFlow moves to 밀린 일 with no duplication.
  const outNext = splitOverdue(overdueList([yesterdayFlow], '2026-12-05'), () => 'f-move', flows);
  assert.deepEqual(outNext.ask, []);
  assert.deepEqual(outNext.items.map(i => i.id), ['step-y']);
  // An old missed repeat (folded 'older' part) leaves too.
  const old = overdueItem({ id: 'yoga', title: '요가', do_date: '2026-11-01', do_unit: 'day', due_date: null, postpone_count: 0 }, '2026-12-04', 'repeat')!;
  const out2 = splitOverdue(overdueList([], '2026-12-04', [missed, old]), () => null, flows);
  assert.deepEqual([out2.items, out2.older, out2.total], [[], [], 0]);
  // Split off (not the V14 preview): as before, the missed repeat counts.
  assert.equal(overdueList([], '2026-12-04', [missed]).total, 1);
});

test('[날짜 빼기]는 \'날짜 없이 두기\'와 같은 연산 (task.move → none)', () => {
  const row = task('laundry');
  const ops = overdueMoveOps(row, { do_unit: 'none', do_date: null, do_time: null }, '2026-12-04');
  assert.equal(ops.length, 1);
  assert.equal(ops[0].kind, 'task.move');
  assert.deepEqual((ops[0] as { to: unknown }).to, { do_unit: 'none', do_date: null, do_time: null });
});
