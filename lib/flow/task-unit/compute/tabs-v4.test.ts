import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDots, folderCard, folderPagePlan, whenShort } from './tabs-v4';
import type { TuTask, TuWhen } from '../model/types';

const today = '2028-02-29'; // Tuesday; this week starts 02-28, next week 03-06
const task = (o: Partial<TuTask>): TuTask => ({ id: 't', title: '할 일', status: 'open', do_unit: 'day', do_date: today, due_date: null, ...o } as TuTask);

test('calendar dots: one per task up to three; teal while anything is open, grey when all finished; none when empty', () => {
  assert.equal(calendarDots([]), null);
  assert.deepEqual(calendarDots([{ status: 'open' }]), { count: 1, tone: 'open' });
  assert.deepEqual(calendarDots([{ status: 'done' }, { status: 'open' }, { status: 'done' }, { status: 'done' }]), { count: 3, tone: 'open' });
  assert.deepEqual(calendarDots([{ status: 'done' }, { status: 'skipped' }]), { count: 2, tone: 'done' });
});

test('short when: 오늘, M/D, a week or month by name, 날짜 없음', () => {
  assert.equal(whenShort({ do_unit: 'day', do_date: today }, today), '오늘');
  assert.equal(whenShort({ do_unit: 'day', do_date: '2028-03-01' }, today), '3/1');
  assert.equal(whenShort({ do_unit: 'week', do_date: '2028-03-06' }, today), '다음 주');
  assert.equal(whenShort({ do_unit: 'week', do_date: '2028-02-28' }, today), '이번 주');
  assert.equal(whenShort({ do_unit: 'none', do_date: null }, today), '날짜 없음');
});

test('folder card: 밀린 일 · 이번 주, next task with its date and 밀림; imported Flow shows done/total', () => {
  const late = task({ title: '영어 단어', do_date: '2028-02-27' });
  const card = folderCard({ late: 1, week: 7, done: 3, rows: [1, 2, 3, 4, 5], open: [late, task({ title: '다른 일' })] }, false, today);
  assert.deepEqual(card, { late: 1, week: 7, progress: null, next: { title: '영어 단어', when: '2/27', late: true } });
  const flow = folderCard({ late: 0, week: 2, done: 4, rows: new Array(12).fill(0), open: [task({ title: '견적 받기', do_date: '2028-03-02' })] }, true, today);
  assert.deepEqual(flow.progress, { done: 4, total: 12 });
  assert.deepEqual(flow.next, { title: '견적 받기', when: '3/2', late: false });
  assert.equal(folderCard({ late: 0, week: 0, done: 2, rows: [1, 2], open: [] }, false, today).next, null);
});

test('folder page: past blocks fold into one row with done/late counts; today first, months divided, 날짜 없음 last', () => {
  const w = (do_unit: TuWhen['do_unit'], do_date: string | null): TuWhen => ({ do_unit, do_date, do_time: null });
  const whens = [w('none', null), w('day', '2028-03-15'), w('day', '2028-02-20'), w('day', today), w('week', '2028-02-28'),
    w('day', '2028-02-25'), w('week', '2028-03-06'), w('day', '2028-02-10')];
  const roots: Record<string, { status: 'open' | 'done' | 'skipped' }[]> = {
    'day/2028-02-20': [{ status: 'done' }, { status: 'open' }], 'day/2028-02-25': [{ status: 'done' }, { status: 'skipped' }],
    'day/2028-02-10': [], 'day/2028-03-15': [{ status: 'open' }],
  };
  const plan = folderPagePlan(whens, when => roots[when.do_unit + '/' + (when.do_date ?? '')] ?? [], today);
  assert.deepEqual(plan.past, ['day/2028-02-20', 'day/2028-02-25'], 'an empty past day is left out');
  assert.deepEqual([plan.pastCount, plan.pastDone, plan.pastLate], [4, 2, 1]);
  assert.deepEqual(plan.rows.map(r => r.key), ['week/2028-02-28', 'day/2028-02-29', 'month/2028-03', 'week/2028-03-06', 'day/2028-03-15', 'none/'],
    'the week holding today sits at today, before today\'s day; a divider before March');
});
