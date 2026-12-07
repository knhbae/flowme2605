// 다음 묶음 F① (next-batch-v2.1): a task finished on an earlier day is on that day in 지난 날, a 하위 할 일 too (also one that
// follows the task above's date), so '어제까지 끝낸 일 N개' and the day's '끝냄 N' count the same tasks.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuTask } from '../model/types';
import { pastDoneCount, pastPage } from './today-v4';

const TODAY = '2026-12-08';
const task = (id: string, over: Partial<TuTask> = {}) =>
  ({ id, title: id, status: 'open', parent_id: null, folder_id: null, deleted_at: null, do_unit: 'day', do_date: '2026-12-07', done_on: null, sort_key: id,
    ext: {}, ...over }) as TuTask;

test('F①: done on an earlier day → that day; a 하위 that follows the task above counts there too', () => {
  const rows = [
    task('p', { title: '발표 자료 만들기', do_unit: 'none', do_date: null, ext: { ongoing: { mode: 'active', started_on: '2026-12-05', active_since: '2026-12-05' } } }),
    task('a', { parent_id: 'p', do_unit: 'none', do_date: null, status: 'done', done_on: '2026-12-07' }),
    task('late', { do_date: '2026-12-05', status: 'done', done_on: '2026-12-07' }),
    task('memo', { status: 'done', done_on: '2026-12-07' }),
    task('open-sub', { parent_id: 'p', do_unit: 'none', do_date: null }),
    task('gone-parent-sub', { parent_id: 'x', do_unit: 'none', do_date: null, status: 'done', done_on: '2026-12-07' }),
    task('week', { do_unit: 'week', do_date: '2026-11-30', status: 'done', done_on: '2026-12-06' }),
    task('today-done', { do_date: '2026-12-05', status: 'done', done_on: TODAY }),
    task('skipped-sub', { parent_id: 'p', do_unit: 'day', do_date: '2026-12-06', status: 'skipped' }),
  ];
  const page = pastPage(rows, TODAY, 1);
  assert.deepEqual(page.days.map(d => [d.date, d.tasks.map(t => t.id), d.done]), [
    ['2026-12-07', ['a', 'late', 'memo'], 3],
    ['2026-12-06', ['week'], 1],
    ['2026-12-05', ['today-done'], 1],
  ]);
  assert.equal(pastDoneCount(rows, TODAY), 5, 'the top number counts what the days show');
});
