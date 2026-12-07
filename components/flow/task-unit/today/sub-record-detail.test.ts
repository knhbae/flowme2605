// 다음 묶음 C⑤ (next-batch-v2.1 ⑤, record-one-place-v1 ⑥): a 하위 할 일's 자세히 has no record window of its own. '이 단계 기록'
// shows the step's latest line (or '아직 기록이 없어요') and '기록하기 ›' opens the task above's window with the step chosen.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecordNote } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { TaskDetail } = req('./TaskDetail') as typeof import('./TaskDetail');

const TODAY = '2026-12-08';
const mk = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'none', do_date: null, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 3, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over });
const T = (n: number) => 'task-00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const P = T(1), DRAFT = T(2), REHEARSE = T(3);

function storeOf(records: TuDayRecord[], notes: RecordNote[]) {
  const tasks = [
    mk(P, '발표 자료 만들기', { ext: { ongoing: { mode: 'active', started_on: '2026-12-05', active_since: '2026-12-05' } } }),
    mk(DRAFT, '초안', { parent_id: P, percent: 40 }),
    mk(REHEARSE, '리허설', { parent_id: P, do_unit: 'day', do_date: '2026-12-10' }),
  ];
  return {
    deviceId: 'device-1', readOnly: false, owner: 'u',
    getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getRecordNotes: () => notes, getDayRecords: (id: string) => records.filter(r => r.task_id === id),
    getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [], getHeld: () => [],
    subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {},
    commitOps: async () => {},
  } as unknown as TuStore;
}
const detail = (store: TuStore, id: string) => renderToStaticMarkup(React.createElement(TaskDetail, { store, id, today: TODAY, backLabel: '오늘' }));
const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

test('C⑤: a 하위 with no record says so and offers 기록하기 ›; no record card of its own', () => {
  const html = detail(storeOf([], []), REHEARSE), t = text(html);
  assert.ok(t.includes('|이 단계 기록|'), t);
  assert.match(html, /data-v4-sub-record=""/);
  assert.ok(t.includes('아직 기록이 없어요'), t);
  assert.match(html, /data-record-open=""[^>]*>기록하기 ›</);
  assert.doesNotMatch(html, /data-v4-progress-timeline=/, 'no 진행 기록 card on a 하위');
  assert.ok(!t.includes('|오늘 기록|'), t);
  assert.ok(t.includes('+ 목표 / 기록 종류'), '종류 stays reachable on a 하위 (the chip, as before)');
});

test('C⑤: a 하위 with records shows its latest line (day · value · line)', () => {
  const records = [{ task_id: DRAFT, day: '2026-12-07', percent: 40, amount: null, deleted_at: null, seq: 4, ext: {} } as unknown as TuDayRecord];
  const notes = [{ target_type: 'task', target_id: DRAFT, day: '2026-12-07', fields: { note: '표 두 개 완성' }, version: 'v1', device_id: 'd', at_ms: 1, seq: 1,
    created_at: '', updated_at: '2026-12-07T10:00:00.000Z', deleted_at: null } as RecordNote];
  const html = detail(storeOf(records, notes), DRAFT), t = text(html);
  assert.ok(t.includes('12/7 · 40% · 표 두 개 완성'), t);
  assert.ok(!t.includes('아직 기록이 없어요'), t);
  assert.ok(!t.includes('|오늘 기록|') && !t.includes('진행 기록'), t);
  assert.match(html, /data-v4-kind-toggle=""/, 'a 하위 with a number keeps its 종류 toggle');
});
