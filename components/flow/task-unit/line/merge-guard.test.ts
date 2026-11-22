// Backspace at the start of a line merges the lower task into the line above only when it is a plain line.
// Includes dev-A's check (shared notes merge-loss.check.test.ts, "wanted"), which failed at 16f367ec.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { mergePlan, plainForMerge, protectedBelow } from './split-merge';

const today = '2026-11-22', day = '2026-11-25', later = '2026-11-27';
async function open() {
  const owner = 'merge-guard', backend = new TuMemoryBackend([owner]);
  return createTuStore({owner, database: memoryDatabase({durable: true}), autoSync: false, tabs: {},
    open: {exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, schemaVersion: 1, settings: {}},
    storage: {getItem: () => null, setItem: () => {}, removeItem: () => {}}, transport: async req => backend.handle(owner, req), wait: async () => {}});
}
/** TuLineList.back with the caret at the start of the lower line. */
async function backspace(s: TuStore, above: string, below: string, text?: string) {
  const row = s.getTask(below)!;
  const plan = mergePlan(s.getTask(above)!, row, text ?? row.title, protectedBelow(s, below, row));
  if (plan.ops.length) await s.commitOps(plan.ops);
  return plan;
}

test("dev-A: Backspace does not delete a done task with a due date, 장소 and a move (the caret only moves up)", async () => {
  const s = await open();
  try {
    const above = newTaskId(), below = newTaskId();
    await s.putTask(above, {title: '보고서 초안', sort_key: 'M', do_unit: 'day', do_date: day});
    await s.putTask(below, {title: '자료 정리', sort_key: 'N', do_unit: 'day', do_date: later, due_date: '2026-11-30'});
    await s.moveTask(below, {do_unit: 'day', do_date: day, do_time: null}, 'N', today);
    await s.commitOps([{kind: 'task.set', id: below, group: 'extra', value: {own_values: {place: '강남'}}, base: s.getTask(below)!.seq, at: Date.now(), opId: newOpId()}]);
    await s.setDone(below, true, today);
    const plan = await backspace(s, above, below);
    assert.deepEqual(plan.ops, []);
    assert.equal(plan.join, '보고서 초안'.length, 'caret at the end of the line above');
    assert.equal(s.getTask(below)!.deleted_at, null);
    assert.equal(s.getTask(above)!.title, '보고서 초안');
  } finally { s.close(); }
});

test('plain line: merged into the line above and deleted; one 되돌리기 brings both back', async () => {
  const s = await open();
  try {
    const above = newTaskId(), below = newTaskId();
    await s.putTask(above, {title: '장보기', sort_key: 'M', do_unit: 'day', do_date: day});
    await s.putTask(below, {title: ' 우유', sort_key: 'N', do_unit: 'day', do_date: day});
    const plan = await backspace(s, above, below);
    assert.deepEqual(plan.ops.map(op => op.kind), ['task.set', 'task.delete']);
    assert.equal(s.getTask(above)!.title, '장보기 우유'); assert.ok(s.getTask(below)!.deleted_at);
    await s.undo();
    assert.equal(s.getTask(below)!.deleted_at, null); assert.equal(s.getTask(above)!.title, '장보기');
  } finally { s.close(); }
});

// Each guard on its own: a plain pair, then one field changed on the lower line.
const base = (o: Partial<TuTask> = {}): TuTask => ({id: newTaskId(), title: '할 일', parent_id: null, sort_key: 'N', do_unit: 'day', do_date: day, do_time: null,
  folder_id: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, ...o} as TuTask);
const cases: [string, Partial<TuTask>][] = [
  ['another day', {do_date: later}], ['a period instead of a day', {do_unit: 'week'}], ['another folder', {folder_id: 'folder-x'}],
  ['another level (a child)', {parent_id: 'task-parent'}], ['done', {status: 'done', percent: 100, done_on: today}], ['skipped', {status: 'skipped'}],
  ['progress 40%', {percent: 40}], ['postponed', {postpone_count: 1}], ['moved from another first day', {first_date: later}],
  ['a memo', {memo: '메모'}], ['a due date', {due_date: '2026-11-30'}], ['a time', {do_time: '10:00'}], ['own values (장소)', {own_values: {place: '강남'}}],
];
test('guards: not plain → no ops at all, caret at the end of the line above', () => {
  const above = base({title: '위 줄'});
  assert.equal(plainForMerge(above, base()), true, 'the plain pair merges');
  assert.equal(plainForMerge(above, base({first_date: day, own_values: {}})), true, 'first day equal to the day, empty own values: still plain');
  for (const [name, change] of cases) {
    const below = base(change);
    assert.equal(plainForMerge(above, below), false, name);
    assert.deepEqual(mergePlan(above, below, below.title, false), {ops: [], join: '위 줄'.length}, name);
  }
});

test('guards that need the store: a child task or a day record keeps the lower line', async () => {
  const s = await open();
  try {
    const above = newTaskId(), below = newTaskId(), child = newTaskId(), other = newTaskId();
    await s.putTask(above, {title: '위', sort_key: 'L', do_unit: 'day', do_date: day});
    await s.putTask(below, {title: '부모', sort_key: 'M', do_unit: 'day', do_date: day});
    await s.putTask(child, {title: '하위', sort_key: 'A', do_unit: 'day', do_date: day, parent_id: below});
    assert.equal(protectedBelow(s, below, s.getTask(below)), true, 'children');
    assert.deepEqual((await backspace(s, above, below)).ops, []);
    await s.putTask(other, {title: '기록', sort_key: 'N', do_unit: 'day', do_date: today});
    await s.commitOps([{kind: 'record.put', id: other, base: s.getTask(other)!.seq, opId: newOpId(), at: Date.now(), day: today, percent: 20}]);
    assert.ok(s.getDayRecords(other).length, 'the record was kept');
    assert.equal(protectedBelow(s, other, s.getTask(other)), true, 'a day record');
    assert.equal(s.getTask(other)!.deleted_at, null);
  } finally { s.close(); }
});

test('first line emptied with no line above: removed only when plain (same rule)', () => {
  const plain = base(), done = base({status: 'done', percent: 100});
  assert.equal(plainForMerge(plain, plain), true);
  assert.equal(plainForMerge(done, done), false);
});
