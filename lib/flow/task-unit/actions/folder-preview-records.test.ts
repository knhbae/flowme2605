// 다음 묶음 E④ (next-batch-v2.1): '폴더로 옮기기' opens the same 폴더로 만들기 sheet, with two more lines saying where the memo
// and the task's own ('전체') records go. convertToFolder moves the memo to the folder (folder.put memo) and sends the task to
// the trash, where its records stay with it.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { RecordNote } from '../model/stage3';
import type { TuDayRecord, TuTask } from '../model/types';
import { convertToFolder } from './commands';
import { folderConvertPreview } from './folder-preview';

const DAY = '2026-12-07';
const mk = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const rec = (task_id: string, day: string, over: Partial<TuDayRecord> = {}) => ({ task_id, day, percent: 20, deleted_at: null, seq: 1, ...over }) as TuDayRecord;
const note = (target_id: string, day: string, fields: RecordNote['fields'], deleted_at: string | null = null) =>
  ({ target_type: 'task', target_id, day, fields, version: 'v', deleted_at }) as RecordNote;

test('E④: memo and the task\'s own record lines are named; a 하위 record is not counted as 전체', () => {
  const tasks = [mk('p', { title: '이사 준비', memo: '관리비 정산 확인' }), mk('a', { parent_id: 'p', do_unit: 'none', do_date: null })];
  const data = {
    deviceId: 'device-01', getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id), getFolders: () => [],
    getDayRecords: (id: string) => id === 'p' ? [rec('p', '2026-12-01'), rec('p', '2026-12-02'), rec('p', '2026-12-03', { deleted_at: 'x' })] : [rec('a', '2026-12-02')],
    getRecordNotes: () => [note('p', '2026-12-02', { note: '박스 주문' }), note('p', '2026-12-04', { feel: 'ok' }), note('p', '2026-12-05', { note: 'x' }, 'gone'), note('a', '2026-12-06', { note: '하위' })],
  };
  const p = folderConvertPreview(data, tasks[0], DAY);
  assert.deepEqual(p.rows.slice(-2), [
    { key: 'memo', label: '메모', value: '폴더 메모로 옮겨요' },
    { key: 'records', label: '‘전체’ 기록 3줄', value: '이사 준비 할 일과 함께 휴지통에 남아요. 되돌리면 그대로 돌아와요' },
  ], 'days 12/1, 12/2 (record and note on one day = one line) and 12/4; the deleted ones and the 하위 lines do not count');
  const ops = convertToFolder(data, tasks[0], DAY);
  assert.ok(ops.some(op => op.kind === 'folder.put' && op.row.memo === '관리비 정산 확인'), 'the memo really goes to the folder');
  assert.ok(ops.some(op => op.kind === 'task.delete' && op.id === 'p'), 'the task (with its records) goes to the trash');
});

test('E④: no memo and no records add no line (and a caller without record reads still works)', () => {
  const tasks = [mk('p', { title: '운동', memo: '  ' })];
  assert.deepEqual(folderConvertPreview({ getTasks: () => tasks }, tasks[0], DAY).rows, []);
  assert.deepEqual(folderConvertPreview({ getTasks: () => tasks, getDayRecords: () => [], getRecordNotes: () => [] }, tasks[0], DAY).rows, []);
});
