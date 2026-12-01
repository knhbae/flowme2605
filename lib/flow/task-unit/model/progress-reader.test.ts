/**
 * 기록 종류 v3, the reading app (Codex int-g P1, deploy step a, on int-20261124f): it reads and keeps amount · started_at ·
 * done_kind · goal without making new ones, so after the migration the app can go back to it from the writing app. The
 * checks the app from before (1a40d545, wire.ts:206) failed on now pass; unknown keys still fail; a goal stays through the
 * edits this app makes (extra values, a repeat edit); no screen reads the new values.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { newBatchId, newCmdId, newFolderId, newOpId, newTaskId } from './ids';
import type { TuOp } from './ops';
import { isTuOp, isTuRows } from './wire';
import { isExtraValues, nextExtra, readExtra } from './task-extra';
import { detachOps, draftFromLine, getDraft } from '../repeat/commands';
import { PROGRESS_STAGE } from './progress-stage';
import type { TuStore } from './store-port';
import type { TuOccurrence, TuRepeat } from './stage3';
import type { TuTask } from './types';
import { folderDraft } from '../flow/tasks';
import { isBackupDocument } from '../server/backup-format';
import { memoryBackupV2 } from '../server/backup-memory';
import { MemoryMigration } from '../server/migration-memory';
import { TuMemoryBackend } from '../server/memory-backend';
import { memoryFlow } from '../server/flow-handler';
import { validPublic } from '../server/flow-wire';

const owner = '00000000-0000-4000-8000-000000000001', T0 = Date.UTC(2026, 10, 24, 3), day = '2026-11-24';
const goal = { target: 8, unit: '잔' };
function fixture() {
  const db = new TuMemoryBackend([owner], () => T0);
  const apply = (op: TuOp) => {
    const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: db.flowSnapshot(owner).cursor, batchId: newBatchId(), deviceId: 'device-a', commands: [{ cmdId: newCmdId(), ops: [op] }] } });
    assert.ok(reply.ok, JSON.stringify(reply));
  };
  const folderId = newFolderId(), taskId = newTaskId(), repeatId = 'repeat-' + randomUUID();
  apply({ kind: 'folder.put', id: folderId, opId: newOpId(), at: T0, row: { title: '물', sort_key: 'A' } });
  apply({ kind: 'task.put', id: taskId, opId: newOpId(), at: T0, row: { title: '물 마시기', folder_id: folderId, do_unit: 'day', do_date: day, sort_key: 'A' } });
  apply({ kind: 'record.put', id: taskId, opId: newOpId(), at: T0, base: db.flowSnapshot(owner).tasks[0].seq, day, percent: 30 });
  apply({ kind: 'repeat.put', id: repeatId, opId: newOpId(), at: T0, row: { title: '보리차', folder_id: folderId, rule: { freq: 'daily' }, start_date: day, ends: { kind: 'none' } } } as TuOp);
  apply({ kind: 'occ.put', id: repeatId, opId: newOpId(), at: T0, base: 0, day, value: { percent: 50 } } as TuOp);
  return { db, folderId, taskId, repeatId };
}
/** What the migrated server sends once the writing app has recorded numbers and goals (tu_page_internal_v1 and the rest). */
type Rows = Record<'tasks' | 'folders' | 'dayRecords' | 'repeats' | 'occurrences', Record<string, unknown>[]>;
function withV3(rows: Rows): Rows {
  const copy = structuredClone(rows);
  copy.tasks[0].own_values = { place: '집', goal };
  Object.assign(copy.dayRecords[0], { amount: 3, started_at: '2026-11-24T03:00:00.000Z', done_kind: null });
  Object.assign(copy.repeats[0], { goal });
  Object.assign(copy.occurrences[0], { amount: 2.5, started_at: null, done_kind: 'partial' });
  return copy;
}

test('rows with recorded numbers and goals pass (the check 1a40d545 failed on); unknown keys still fail', () => {
  const { db } = fixture(), snap = db.flowSnapshot(owner);
  const rows = { tasks: snap.tasks, folders: snap.folders, dayRecords: snap.dayRecords, repeats: snap.repeats, occurrences: snap.occurrences } as unknown as Rows;
  assert.ok(isTuRows(rows), 'rows as before');
  const v3 = withV3(rows);
  assert.ok(isTuRows(v3), 'amount · started_at · done_kind · goal');
  const junk = structuredClone(v3);
  junk.dayRecords[0].secret = 1;
  assert.equal(isTuRows(junk), false, 'only the named new keys');
  const badGoal = structuredClone(v3);
  badGoal.repeats[0].goal = { target: 0, unit: '잔' };
  assert.equal(isTuRows(badGoal), false, 'a goal is still checked');
  const badAmount = structuredClone(v3);
  badAmount.occurrences[0].amount = -1;
  assert.equal(isTuRows(badAmount), false, 'a number is still checked');
});

test('a backup file with the new columns passes, as does one without; unknown columns still fail', () => {
  const { db } = fixture();
  const doc = memoryBackupV2(owner, new MemoryMigration(db, new Map()), T0);
  assert.ok(isBackupDocument(doc));
  const v3 = structuredClone(doc);
  Object.assign((v3.tables.tu_day_records_v1 as Record<string, unknown>[])[0], { amount: 3, started_at: null, done_kind: null });
  Object.assign((v3.tables.tu_repeats_v1 as Record<string, unknown>[])[0], { goal });
  assert.ok(isBackupDocument(v3));
  (v3.tables.tu_occurrences_v1 as Record<string, unknown>[])[0].secret = 1;
  assert.equal(isBackupDocument(v3), false);
});

test('a published Flow whose step names a goal passes', () => {
  const { db, folderId } = fixture(), snap = db.flowSnapshot(owner);
  const draft = folderDraft({ tasks: snap.tasks, folders: snap.folders, dayRecords: snap.dayRecords, repeats: snap.repeats }, folderId, 'first');
  const run = (body: Record<string, unknown>) => memoryFlow(db, owner, { requestId: randomUUID(), epoch: 1, ...body }, T0);
  const created = run({ kind: 'draft.create', draft: { ...draft, summary: '물', authorLabel: 'FlowMe' }, folderId }), flowId = created.flowId!;
  run({ kind: 'flow.publish', flowId, base: created.flows.find((x) => x.id === flowId)!.seq, confirmed: true });
  const flow = structuredClone(db.publishedFlow(flowId)!);
  assert.ok(validPublic(flow));
  flow.steps[0].goal = goal;
  assert.ok(validPublic(flow), 'a step with a goal');
});

test('a goal stays through what this app edits: extra values and a repeat edit; nothing new is made', () => {
  assert.ok(isExtraValues({ place: '집', goal }));
  assert.deepEqual(readExtra({ place: '집', goal }), { place: '집', goal });
  assert.deepEqual(nextExtra({ place: '집', goal }, 'cost', '3천 원'), { place: '집', goal, cost: '3천 원' }, 'editing 비용 keeps the goal');
  assert.deepEqual(nextExtra({ goal }, 'place', ''), { goal }, 'emptying a text keeps the goal');
  const { db } = fixture(), repeat = db.flowSnapshot(owner).repeats[0];
  assert.ok(!('goal' in getDraft(repeat)), 'a repeat without a goal sends none (the server before the migration would refuse it)');
  assert.deepEqual(getDraft({ ...repeat, goal }).goal, goal, 'a repeat edit keeps its goal');
  // A held command from the writing app (a +1) still reads as a command after going back to this app.
  assert.ok(isTuOp({ kind: 'record.put', id: newTaskId(), opId: newOpId(), at: T0, base: 3, day, percent: 0, add: 1 }));
  assert.ok(isTuOp({ kind: 'occ.put', id: 'repeat-' + randomUUID(), opId: newOpId(), at: T0, base: 3, day, value: {}, add: 1 }));
});

test('Codex reader HOLD: the reading app (stage 1) moves a round or makes a task a repeat with no new value on the new row; the writing app (stage 2) carries them', () => {
  const { db } = fixture(), snap = db.flowSnapshot(owner);
  const repeat = { ...snap.repeats[0], goal } as TuRepeat, occurrence = { ...snap.occurrences[0], status: 'done', percent: 100, done_on: day,
    amount: 2.5, started_at: null, done_kind: 'partial' } as TuOccurrence;
  const task = { ...snap.tasks[0], own_values: { place: '집', goal } } as TuTask;
  const store = { deviceId: 'device-ab', getTasks: () => [task], getTask: (id: string) => (id === task.id ? task : undefined),
    getRepeats: () => [repeat], getOccurrences: () => [occurrence], getRecordNotes: () => [] } as unknown as TuStore;
  const ops = detachOps(store, repeat, day, { do_unit: 'day', do_date: '2026-11-26', do_time: null }, occurrence);
  const draft = draftFromLine(store, task.id, task.title, { do_unit: 'day', do_date: day, do_time: null, sort_key: 'A', folder_id: task.folder_id, parent_id: null }, day);
  if (PROGRESS_STAGE === 1) {
    assert.deepEqual(ops.map((o) => o.kind), ['task.put', 'task.set', 'occ.put'], 'the task, its done state, the round marked moved');
    assert.deepEqual((ops[1] as { group?: string; value?: unknown }).value, { status: 'done', percent: 100, done_on: day });
    assert.ok(!/"(amount|goal|started|end|done_kind|started_at|add)"/.test(JSON.stringify(ops)), JSON.stringify(ops));
    assert.ok(!('goal' in draft), 'a task made a repeat: no goal on the new repeat (it stays on the task, undo brings it back)');
  } else {
    assert.deepEqual(ops.map((o) => o.kind), ['task.put', 'task.set', 'record.put', 'task.set', 'occ.put']);
    assert.deepEqual((ops[1] as { value?: unknown }).value, { own_values: { goal } });
    assert.deepEqual([(ops[2] as { amount?: number }).amount, (ops[2] as { end?: string }).end], [2.5, 'partial']);
    assert.deepEqual(draft.goal, goal);
  }
});
