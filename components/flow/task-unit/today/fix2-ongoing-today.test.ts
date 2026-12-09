// fix2 (12/8 Codex closure, P1-4 OPEN, reply70): '초안' under the 하는 중 '발표 자료 만들기' had its main slot 12/8 09:00 and one
// more 12/9 19:00; on 12/9 with the task above folded, today's date list had no row for it. Rule (다음 묶음 E 위험, rule A):
// a 하위 할 일 with a date or a slot today shows in today's list even when the task above is 하는 중 — folded or not.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newTimeBlockId } from '../../../../lib/flow/task-unit/model/ids';
import { isOpenOngoing, todayListTasks } from '../../../../lib/flow/task-unit/model/ongoing-read';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { SubDayRows } = req('./SubDayRows') as typeof import('./SubDayRows');
const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');

const TUE = '2026-12-08', WED = '2026-12-09';
const STAMP = TUE + 'T00:00:00.000Z';
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, memo: null, status: 'open', percent: 0, done_on: null,
  do_unit: 'day', do_date: TUE, do_time: null, due_date: null, wait_since: null, sort_key: id, first_date: TUE,
  postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  ext: {}, groups: {}, seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null, delete_batch: null, ...over,
} as TuTask);
const mkBlock = (taskId: string, day: string, start: number, minutes = 60): TuTimeBlock => ({ id: newTimeBlockId(), target_type: 'task',
  target_id: taskId, day, start_min: start, minutes, at_ms: 0, device_id: 'd', seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null });
const store = (tasks: TuTask[], blocks: TuTimeBlock[]) => ({ owner: 'o', deviceId: 'device-1', readOnly: false, getTasks: () => tasks,
  getTask: (id: string) => tasks.find(t => t.id === id), getFolders: () => [], getTimeBlocks: () => blocks, subscribe: () => () => {} }) as unknown as TuStore;

const ongoing = { ongoing: { mode: 'active', started_on: '2026-12-07', active_since: '2026-12-07' } };
const parent = mkTask('p', '발표 자료 만들기', { do_date: '2026-12-07', ext: ongoing } as Partial<TuTask>);
const draft = mkTask('s', '초안', { parent_id: 'p', do_date: TUE, do_time: '09:00:00', sort_key: 'a' });
const call = mkTask('c', '회의 초대', { parent_id: 'p', do_date: WED, sort_key: 'b' });

function todayList(tasks: TuTask[], blocks: TuTimeBlock[]) {
  // What DayBlock hands SubDayRows for today: the tasks in today's own list (a 하는 중 task is not one; it is in 하는 중).
  const shownParents = new Set(todayListTasks(tasks, WED).filter(t => !t.parent_id && t.do_unit === 'day' && t.do_date === WED).map(t => t.id));
  return renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(SubDayRows, { store: store(tasks, blocks), unit: 'day', date: WED, today: WED, shownParents }))).replace(/<!-- -->/g, '');
}

test("fix2 P1-4 (reply70): a 하는 중 task's 하위 with a slot today shows in today's list, its time first", () => {
  // Its main slot is its own date (12/8 09:00); the one more is a time block on 12/9 19:00.
  const tasks = [parent, draft], blocks = [mkBlock('s', WED, 19 * 60)];
  assert.ok(isOpenOngoing(parent), 'the task above is 하는 중');
  const html = todayList(tasks, blocks);
  assert.ok(html.includes('data-v4-subday-row="s"'), 'the row is there with the task above folded (its fold is not read here)');
  // 핵심 줄 A (Codex FIX 2): '↳ 위 ›' beside the name, the time in the row's [언제] 알약.
  assert.match(html, /<button[^>]*data-v4-subday-parent="p"[^>]*>↳ 발표 자료 만들기 ›<\/button><\/div><span[^>]*data-row-when=""[^]*?>19:00–20:00/);
});

test('fix2 P1-4: a 하위 dated today under a 하는 중 task shows too; one not on today does not', () => {
  const html = todayList([parent, draft, call], []);
  assert.ok(html.includes('data-v4-subday-row="c"'), 'its own date today');
  assert.ok(!html.includes('data-v4-subday-row="s"'), 'its own date is 12/8, no slot today');
});

test('fix2 P1-4 wiring: SubDayRows has no 하는 중 exception left', () => {
  const src = fs.readFileSync(path.join(__dirname, 'SubDayRows.tsx'), 'utf8');
  assert.doesNotMatch(src, /isOpenOngoing/);
});
