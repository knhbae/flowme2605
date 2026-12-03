import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { TuTask } from '../model/types';
import { DUE_SOON_DAYS, OVERDUE_DUE_SPLIT, overdueItem, overdueList, overdueState } from './overdue';
import { rowStatus } from './task-detail';

// 묶음 v1.4 §12 밀린 일 (BATCH-PLAN-v1.4 §12 wins over §4): due passed → late; no due → late once the day is over;
// day over and due ahead → '마감 남은 일' (more than 3 days) or '곧 마감' (3 days or fewer); an 이정표 is never late.
const TODAY = '2026-12-10';
let n = 0;
function task(extra: Partial<TuTask>): TuTask {
  n += 1;
  return { id: 'task-' + String(n).padStart(3, '0'), title: '할 일 ' + n, status: 'open', parent_id: null, deleted_at: null, do_unit: 'day',
    do_date: '2026-12-08', do_time: null, due_date: null, postpone_count: 0, own_values: null, ext: {}, percent: 0, ...extra } as TuTask;
}

test('§12 table: overdueState for each case', () => {
  const cases: [Partial<TuTask>, ReturnType<typeof overdueState>][] = [
    [{ do_date: '2026-12-09' }, 'overdue'],
    [{ do_date: TODAY }, null],
    [{ do_date: '2026-12-11' }, null],
    [{ do_date: null, do_unit: 'none' }, null],
    [{ do_date: null, do_unit: 'none', due_date: '2026-12-09' }, 'overdue'],
    [{ do_date: '2026-12-12', due_date: '2026-12-09' }, 'overdue'],
    [{ do_date: '2026-12-08', due_date: '2026-12-20' }, 'due-pending'],
    [{ do_date: '2026-12-08', due_date: '2026-12-14' }, 'due-pending'],
    [{ do_date: '2026-12-08', due_date: '2026-12-13' }, 'due-soon'],
    [{ do_date: '2026-12-08', due_date: TODAY }, 'due-soon'],
    // A week (month) is over only after its last day.
    [{ do_unit: 'week', do_date: '2026-12-04' }, null],
    [{ do_unit: 'week', do_date: '2026-12-03' }, 'overdue'],
    [{ do_unit: 'month', do_date: '2026-11-01' }, 'overdue'],
    [{ do_unit: 'month', do_date: '2026-12-01', due_date: '2026-12-31' }, null],
    [{ do_unit: 'month', do_date: '2026-11-01', due_date: '2026-12-31' }, 'due-pending'],
  ];
  assert.equal(DUE_SOON_DAYS, 3);
  for (const [row, state] of cases) assert.equal(overdueState(task(row), TODAY), state, JSON.stringify(row));
});

test('overdueList: split off (read build) keeps the old list; split on folds due-ahead rows out; 이정표 never listed', () => {
  assert.equal(OVERDUE_DUE_SPLIT, false, 'the read build keeps the list as before until the folded line exists');
  const late = task({ do_date: '2026-12-09' });
  const pending = task({ do_date: '2026-12-08', due_date: '2026-12-20' });
  const soon = task({ do_date: '2026-12-08', due_date: '2026-12-12' });
  const dueLate = task({ do_date: null, do_unit: 'none', due_date: '2026-12-08' });
  const milestone = task({ do_date: '2026-12-01', own_values: { milestone: true } as never });
  const milestoneDue = task({ do_date: '2026-12-01', due_date: '2026-12-02', own_values: { milestone: true } as never });
  const done = task({ do_date: '2026-12-01', status: 'done' });
  const rows = [late, pending, soon, dueLate, milestone, milestoneDue, done];
  const ids = (items: { id: string }[]) => items.map(i => i.id).sort();

  const before = overdueList(rows, TODAY);
  assert.deepEqual(ids(before.items), ids([late, pending, soon, dueLate]));
  assert.equal(before.total, 4);
  assert.deepEqual(ids(before.duePending), [pending.id]);
  assert.deepEqual(ids(before.dueSoon), [soon.id]);

  const split = overdueList(rows, TODAY, [], true);
  assert.deepEqual(ids(split.items), ids([late, dueLate]));
  assert.equal(split.total, 2);
  assert.deepEqual(split.duePending.map(i => i.due), ['2026-12-20']);
  assert.deepEqual(split.dueSoon.map(i => i.due), ['2026-12-12']);
  assert.equal(split.items.find(i => i.id === dueLate.id)?.deadlineLate, true);

  assert.ok(overdueItem(pending, TODAY, 'task', false), 'split off: still an item');
  assert.equal(overdueItem(pending, TODAY, 'task', true), null, 'split on: not late yet');
  assert.equal(overdueItem(task({ do_date: TODAY }), TODAY), null);
});

test('the morning push SQL counts the same rule: due passed, or no due and the period over; never an 이정표', () => {
  const sql = readFileSync(new URL('../../../../supabase/migrations/20261204100000_flowme_tu_batch_v14.sql', import.meta.url), 'utf8').replace(/\r/g, '');
  const body = sql.slice(sql.indexOf('function flowme_private.tu_morning_rows_internal_v1'));
  assert.match(body, /select t\.id, t\.title, t\.do_unit, t\.do_date, t\.do_time, t\.due_date, t\.sort_key, t\.own_values\n/);
  const expr = /'overdue', \(select count\(\*\) from live where not \(own_values \? 'milestone'\) and \(due_date < today or \(due_date is null and do_date is not null and case do_unit\n\s+when 'day' then do_date when 'week' then do_date \+ 6\n\s+when 'month' then \(pg_catalog\.date_trunc\('month', do_date\) \+ interval '1 month - 1 day'\)::date\n\s+when 'year' then \(pg_catalog\.date_trunc\('year', do_date\) \+ interval '1 year - 1 day'\)::date end < today\)\)\),/;
  assert.match(body, expr);
  // The same expression in JS gives exactly overdueState === 'overdue' (split on).
  const end = (row: TuTask) => row.do_unit === 'day' ? row.do_date : row.do_unit === 'week' ? new Date(Date.parse(row.do_date + 'T00:00:00Z') + 6 * 864e5).toISOString().slice(0, 10)
    : row.do_unit === 'month' ? new Date(Date.UTC(+row.do_date!.slice(0, 4), +row.do_date!.slice(5, 7), 0)).toISOString().slice(0, 10)
      : row.do_unit === 'year' ? row.do_date!.slice(0, 4) + '-12-31' : null;
  const sqlCounts = (row: TuTask) => !Object.hasOwn(Object(row.own_values ?? {}), 'milestone') && (!!row.due_date && row.due_date < TODAY
    || !row.due_date && !!row.do_date && !!end(row) && end(row)! < TODAY);
  for (const unit of ['day', 'week', 'month', 'year'] as const) for (const date of ['2025-06-15', '2026-11-30', '2026-12-04', '2026-12-09', TODAY, '2027-01-02'])
    for (const due of [null, '2026-12-01', TODAY, '2026-12-12', '2026-12-30']) for (const own of [null, { milestone: true }]) {
      const row = task({ do_unit: unit, do_date: date, due_date: due, own_values: own as never });
      const app = !own && overdueState(row, TODAY) === 'overdue';
      assert.equal(sqlCounts(row), app, JSON.stringify([unit, date, due, own]));
    }
});

test('rowStatus: 곧 마감 · N일 남음 within 3 days when today is given; callers without today see the old label', () => {
  const row = (due: string | null, percent = 0) => ({ status: 'open', percent, due_date: due }) as never;
  assert.deepEqual(rowStatus(row('2026-12-13'), TODAY), { kind: 'due-soon', label: '곧 마감 · 3일 남음', days: 3 });
  assert.deepEqual(rowStatus(row(TODAY), TODAY), { kind: 'due-soon', label: '오늘 마감', days: 0 }, 'P3: one wording for the day itself');
  assert.deepEqual(rowStatus(row('2026-12-14'), TODAY), { kind: 'due', label: '마감 12/14' });
  assert.deepEqual(rowStatus(row('2026-12-09'), TODAY), { kind: 'due', label: '마감 12/9' }, 'a passed due shows its date (밀린 일 says the rest)');
  assert.deepEqual(rowStatus(row('2026-12-13')), { kind: 'due', label: '마감 12/13' });
  assert.deepEqual(rowStatus(row('2026-12-13', 40), TODAY), { kind: 'progress', percent: 40 });
  assert.equal(rowStatus({ status: 'done', percent: 0, due_date: TODAY } as never, TODAY), null);
});
