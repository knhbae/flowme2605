// fix1 (Codex QA next-batch 12/8) P1-4 · P1-5 · P1-6: a 하위 할 일's slots, its block's 기록하기, and its one 끝내기.
// Repro from the report: '하는 중' 발표 자료 만들기 › 초안 (대표 12/8 09:00, 칸 12/9 19:00 45분), opened on 12/9.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newTimeBlockId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import {
  ongoingLaterSummary, recordsInOngoing, splitOngoingSubtasks, subtaskWhenLabel,
} from '../../../../lib/flow/task-unit/compute/ongoing-subtasks';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { OngoingSection } = req('./OngoingSection') as typeof import('./OngoingSection');
const { MobileTimetable } = req('./MobileTimetable') as typeof import('./MobileTimetable');
const { PcTimePanel } = req('./PcTimePanel') as typeof import('./PcTimePanel');
const { ttFinish } = req('./timetable-actions') as typeof import('./timetable-actions');
const { finishSub } = req('./sub-finish-entry') as typeof import('./sub-finish-entry');

const TUE = '2026-12-08', WED = '2026-12-09';
const STAMP = TUE + 'T00:00:00.000Z';
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, memo: null, status: 'open', percent: 0, done_on: null,
  do_unit: 'day', do_date: TUE, do_time: null, due_date: null, wait_since: null, sort_key: id, first_date: TUE,
  postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  ext: {}, groups: {}, seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null, delete_batch: null, ...over,
} as TuTask);
const mkBlock = (taskId: string, day: string, start: number, minutes = 45): TuTimeBlock => ({ id: newTimeBlockId(), target_type: 'task',
  target_id: taskId, day, start_min: start, minutes, at_ms: 0, device_id: 'd', seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null });
/** A store that applies 끝내기 (task.set done, or a record that ends) to its rows, so the notice reads the state after it. */
function fakeStore(tasks: TuTask[], blocks: TuTimeBlock[], sent: TuOp[][] = []): TuStore {
  return { owner: 'o', deviceId: 'device-1', readOnly: false, durable: true, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => [], getRepeats: () => [], getOccurrences: () => [], getDayRecords: () => [], getRecordNotes: () => [], getHeld: () => [],
    getTimeBlocks: () => blocks, subscribe: () => () => {}, subscribeStatus: () => () => {}, subscribeTask: () => () => {}, peekUndo: () => null,
    commitOps: async (ops: TuOp[]) => {
      sent.push(ops);
      for (const op of ops) {
        const i = tasks.findIndex(t => t.id === op.id);
        if (i < 0) continue;
        if (op.kind === 'task.set' && op.group === 'done') tasks[i] = { ...tasks[i], ...op.value } as TuTask;
        if (op.kind === 'record.put' && op.end === 'full') tasks[i] = { ...tasks[i], status: 'done', done_on: op.day };
      }
    } } as unknown as TuStore;
}
const ongoing = { ongoing: { mode: 'active', started_on: '2026-12-01', active_since: '2026-12-01' } };
const parentOf = () => mkTask('p', '발표 자료 만들기', { do_unit: 'day', do_date: '2026-12-07', ext: ongoing });
const draftOf = () => mkTask('s', '초안', { parent_id: 'p', do_unit: 'day', do_date: TUE, do_time: '09:00:00', sort_key: 'a' });

test('P1-4 하는 중 하위의 오늘 칸: the row reads all its slots — 오늘 19:00 on 12/9, not the representative 12/8 09:00', () => {
  const parent = parentOf(), draft = draftOf(), wed = mkBlock('s', WED, 19 * 60);
  assert.equal(subtaskWhenLabel(draft, [wed], WED), '오늘 19:00');
  assert.equal(subtaskWhenLabel(draft, [], WED), '12/8 09:00', 'without the block: its own date as before');
  assert.deepEqual(splitOngoingSubtasks([draft], WED, [wed]).here.map(t => t.id), ['s'], 'stays under the 하는 중 (today)');
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: fakeStore([parent, draft], [wed]), tasks: [parent], folders: [],
    today: WED, initialExpandedSubs: ['p'] })).replace(/<!-- -->/g, '');
  const row = html.slice(html.indexOf('data-v4-ongoing-sub="s"'));
  assert.match(row, /data-v4-ongoing-sub-when="">오늘 19:00</, row.slice(0, 600));
  assert.ok(!row.slice(0, 600).includes('12/8 09:00'));
  // The same rule for a later slot: only a block on 12/12 → the 하위 leaves for that day, summed up by its slot.
  const later = mkTask('s2', '자료 B', { parent_id: 'p', do_unit: 'none', do_date: null, sort_key: 'b' }), fri = mkBlock('s2', '2026-12-12', 10 * 60);
  const split = splitOngoingSubtasks([draft, later], WED, [wed, fri]);
  assert.deepEqual([split.here.map(t => t.id), split.later.map(t => t.id)], [['s'], ['s2']]);
  assert.equal(ongoingLaterSummary([draft, later], split.later, [wed, fri]), '하위 0/2 · 다음 12/12 자료 B');
  assert.equal(subtaskWhenLabel(later, [fri], WED), '12/12 10:00');
});

test('P1-5 하위 시간표 블록의 기록하기: shown when the task above is 하는 중 (phone sheet and PC menu); 끝내기 stays', () => {
  const parent = parentOf(), draft = draftOf(), wed = mkBlock('s', WED, 19 * 60);
  const get = (id: string) => [parent, draft].find(t => t.id === id);
  assert.equal(recordsInOngoing(draft, get), true);
  assert.equal(recordsInOngoing(parent, get), true, 'the 하는 중 itself');
  assert.equal(recordsInOngoing({ ...draft, parent_id: 'x' }, () => mkTask('x', '보통 할 일')), false, 'under a plain task: no');
  assert.equal(recordsInOngoing({ ...draft, status: 'done' }, get), false);
  const store = fakeStore([parent, draft], [wed]);
  const phone = renderToStaticMarkup(React.createElement(MobileTimetable, { store, tasks: [parent, draft], repeats: [], occurrences: [],
    paused: new Set<string>(), today: WED, day: WED, setDay: () => {}, showLine: () => {}, nowMinutes: 9 * 60,
    initialSheet: { kind: 'block', key: 'blk|' + wed.id } })).replace(/<!-- -->/g, '');
  assert.match(phone, /data-v4-tt-act="record"[^>]*><i aria-hidden="true">✎<\/i>기록하기</);
  assert.match(phone, /data-v4-tt-act="done"[^>]*><i aria-hidden="true">✓<\/i>끝내기/);
  // 다른 날로 v1.3 (Codex 12/9 B-2): one order on every block — 끝내기 · 다른 날로 · 기록하기 · 자세히.
  assert.ok(phone.indexOf('data-v4-tt-act="done"') < phone.indexOf('data-v4-tt-act="record"'));
  const pc = renderToStaticMarkup(React.createElement(PcTimePanel, { store, tasks: [parent, draft], repeats: [], occurrences: [], paused: new Set<string>(),
    today: WED, monthCalendar: React.createElement('div', null), nowMinutes: 9 * 60, initialPref: { view: '3day', folded: false },
    onOpenTaskDetail: () => {}, initialPopoverTaskId: 'blk|' + wed.id })).replace(/<!-- -->/g, '');
  assert.match(pc, /data-v4-block-act="record"[^>]*>기록하기</);
  assert.match(pc, /data-v4-block-act="done"[^>]*>끝냄</);
  // A plain task's block keeps only 끝냄.
  const plain = mkTask('t', '보고서', { do_time: '19:00:00', do_date: WED }), solo = fakeStore([plain], []);
  const plainPc = renderToStaticMarkup(React.createElement(PcTimePanel, { store: solo, tasks: [plain], repeats: [], occurrences: [], paused: new Set<string>(),
    today: WED, monthCalendar: React.createElement('div', null), nowMinutes: 9 * 60, initialPref: { view: '3day', folded: false },
    onOpenTaskDetail: () => {}, initialPopoverTaskId: 't' })).replace(/<!-- -->/g, '');
  assert.ok(plainPc.includes('data-v4-block-act="done"') && !plainPc.includes('data-v4-block-act="record"'), plainPc.slice(0, 200));
});

test('P1-6 마지막 하위를 어디서 끝내도: the 끝내기 막대 and "위 할 일도 끝낼까요?" — PC block, phone sheet, date list, 자세히, 하는 중', async () => {
  const today = WED, question = '하위를 모두 끝냈어요. 발표 자료 만들기도 끝낼까요?';
  // The one function (finishSub): the ongoing row, the phone date list, 자세히 and the PC block call it.
  const tasks = [parentOf(), draftOf()], wed = mkBlock('s', WED, 19 * 60), sent: TuOp[][] = [], shown: unknown[] = [];
  assert.equal(await finishSub(fakeStore(tasks, [wed], sent), 's', today, Date.parse(WED + 'T09:00:00'), s => shown.push(s)), true);
  assert.equal(tasks[1].status, 'done');
  const snack = shown[0] as import('./preview-context').Snack;
  assert.deepEqual(snack.finish, { taskId: 's', day: today }, 'the bar, not quiet, even with time ahead freed');
  assert.equal(snack.text, question);
  assert.equal(snack.action?.label, '끝내기');
  assert.match(String(snack.sub), /^남은 시간 1칸\(12\/9 수 19:00\)은 비웠어요$/, 'the freed time stays in the notice');
  assert.deepEqual(snack.undo, { firstOpId: sent[0][0].opId });
  // The phone block sheet (ttFinish) builds the same notice through it (subFinish), committed by the sheet.
  const t2 = [parentOf(), draftOf()], s2 = fakeStore(t2, [wed]);
  const res = ttFinish(s2, { kind: 'task', task: t2[1] }, today, Date.parse(WED + 'T09:00:00'));
  assert.ok(res.ok && res.snack);
  await s2.commitOps(res.ops);
  const phone = res.snack!();
  assert.deepEqual(phone.finish, { taskId: 's', day: today });
  assert.equal(phone.text, question);
  // Not the last open one: the plain done notice, still with the bar.
  const t3 = [parentOf(), draftOf(), mkTask('s3', '검토', { parent_id: 'p', do_unit: 'none', do_date: null, sort_key: 'c' })], out: unknown[] = [];
  await finishSub(fakeStore(t3, []), 's', today, Date.now(), s => out.push(s));
  const plain = out[0] as import('./preview-context').Snack;
  assert.deepEqual(plain.finish, { taskId: 's', day: today });
  assert.ok(!plain.action && plain.text.includes('초안'), plain.text);
  // Every 하위 끝내기 entry goes through it.
  const src = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  assert.match(src('OngoingSection.tsx'), /if \(now\.status === 'open'\) \{ await finishSub\(store, now\.id, today\); return; \}/);
  assert.match(src('SubDayRows.tsx'), /if \(!done && now\.parent_id\) \{\s+try \{ await finishSub\(store, now\.id, today\); \}/);
  assert.match(src('TaskDetail.tsx'), /if \(now\.parent_id && now\.status === 'open'\) \{\s+try \{ await finishSub\(store, taskId, today\); \}/);
  assert.match(src('PcTimePanel.tsx'), /const sub = task\.parent_id \? subFinish\(store, taskId, res, today\) : null;/);
  assert.match(src('timetable-actions.ts'), /const sub = task\.parent_id \? subFinish\(store, task\.id, res, today, nowMs\) : null;/);
  assert.match(src('MobileTimetable.tsx'), /if \('snack' in res && res\.snack\) snack\(res\.snack\(\)\);/);
});
