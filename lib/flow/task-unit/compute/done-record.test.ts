import test from 'node:test';
import assert from 'node:assert/strict';
import { doneLine, doneRecord, foldedLine, periodLine, recordKey, showsDoneRecord } from './done-record';
import type { TuTask } from '../model/types';

const F = 'folder-a';
let n = 0;
const task = (o: Partial<TuTask>): TuTask => ({ id: 't' + (++n), title: '할 일', status: 'open', folder_id: F, parent_id: null, deleted_at: null,
  do_unit: 'day', do_date: null, done_on: null, first_date: null, due_date: null, percent: 0, ...o } as TuTask);
const done = (do_date: string, done_on: string, o: Partial<TuTask> = {}) => task({ status: 'done', do_date, first_date: do_date, done_on, percent: 100, ...o });

test('V12-4 card: an empty folder has no card', () => {
  const record = doneRecord([task({ folder_id: 'other' }), task({ status: 'done', done_on: '2026-10-01', deleted_at: '2026-10-02T00:00:00Z' })], F);
  assert.deepEqual(record, { total: 0, open: 0, done: 0, skipped: 0, start: null, end: null, days: null });
  assert.equal(showsDoneRecord(record), false);
});

test('V12-4 card: the mockup folder, 9/28 to 10/18 and 14 tasks with one skipped', () => {
  const rows = [done('2026-09-28', '2026-09-28'), ...Array.from({ length: 11 }, (_, i) => done('2026-10-0' + (i % 9 + 1), '2026-10-0' + (i % 9 + 1))),
    done('2026-10-12', '2026-10-18'), task({ status: 'skipped', do_date: '2026-10-25' })];
  const record = doneRecord(rows, F);
  assert.deepEqual([record.total, record.done, record.skipped, record.open], [14, 13, 1, 0]);
  assert.equal(showsDoneRecord(record), true);
  assert.equal(periodLine(record), '9월 28일부터 10월 18일까지, 21일 동안 했어요.');
  assert.deepEqual(doneLine(record), ['14개 중 13개', '를 끝냈어요. 1개는 안 하기로 했어요.']);
  assert.equal(foldedLine(record), '9/28~10/18 · 14개 중 13개 끝냄');
});

test('V12-4 card: the first date can come from first_date before a move; nothing skipped drops the second sentence', () => {
  const record = doneRecord([done('2026-10-05', '2026-10-06', { first_date: '2026-10-01' }), done('2026-10-03', '2026-10-03')], F);
  assert.equal(periodLine(record), '10월 1일부터 10월 6일까지, 6일 동안 했어요.');
  assert.deepEqual(doneLine(record), ['2개 중 2개', '를 끝냈어요.']);
});

test('V12-4 card: all skipped shows the count line only (no 기간 without a done date)', () => {
  const record = doneRecord([task({ status: 'skipped', do_date: '2026-10-01' }), task({ status: 'skipped' })], F);
  assert.equal(showsDoneRecord(record), true);
  assert.equal(periodLine(record), null);
  assert.deepEqual(doneLine(record), ['2개 중 0개', '를 끝냈어요. 2개는 안 하기로 했어요.']);
  assert.equal(foldedLine(record), '2개 중 0개 끝냄');
});

test('V12-4 card: sub-tasks count, with or without their own folder_id; an open sub-task hides the card', () => {
  const parent = done('2026-11-01', '2026-11-03');
  const kids = [done('2026-11-02', '2026-11-02', { parent_id: parent.id, folder_id: null }), done('2026-11-02', '2026-11-02', { parent_id: parent.id })];
  const grandchild = task({ parent_id: kids[0].id, folder_id: null });
  const elsewhere = task({ parent_id: 'not-in-folder', folder_id: null });
  const record = doneRecord([parent, ...kids, grandchild, elsewhere], F);
  assert.deepEqual([record.total, record.done, record.open], [4, 3, 1]);
  assert.equal(showsDoneRecord(record), false);
  const finished = doneRecord([parent, ...kids, { ...grandchild, status: 'done', done_on: '2026-11-04' }], F);
  assert.equal(showsDoneRecord(finished), true);
  assert.equal(periodLine(finished), '11월 1일부터 11월 4일까지, 4일 동안 했어요.');
  assert.notEqual(recordKey(finished), recordKey(record), 'counted again: a fold for the old numbers does not apply');
});

test('V12-4 card: a migrated folder with no first_date or do_date counts from done_on; one day reads as 하루', () => {
  const migrated = [task({ status: 'done', do_unit: 'none', done_on: '2025-12-30' }), task({ status: 'done', do_unit: 'none', done_on: '2026-01-02' })];
  const record = doneRecord(migrated, F);
  assert.equal(periodLine(record), '2025년 12월 30일부터 2026년 1월 2일까지, 4일 동안 했어요.');
  assert.equal(periodLine(doneRecord([migrated[1]], F)), '1월 2일 하루 동안 했어요.');
  assert.equal(foldedLine(doneRecord([migrated[1]], F)), '1/2 · 1개 중 1개 끝냄');
});

test('V12-4 card: a date after the last done day (a skipped task planned later) does not stretch the period', () => {
  const record = doneRecord([done('2026-10-01', '2026-10-02'), task({ status: 'skipped', do_date: '2026-09-01', first_date: '2026-09-01' })], F);
  assert.equal(record.start, '2026-09-01', 'an earlier skipped plan still counts as the start');
  const later = doneRecord([done('2026-10-01', '2026-10-02'), task({ status: 'skipped', do_date: '2026-12-01' })], F);
  assert.deepEqual([later.start, later.end, later.days], ['2026-10-01', '2026-10-02', 2]);
});
