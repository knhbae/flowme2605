import assert from 'node:assert/strict';
import test from 'node:test';
import { submittedDetail } from '../compute/held-text';
import {
  buildRepeatProgressTimeline, buildTaskProgressTimeline,
  DETAIL_TIMELINE_PC_LIMIT, DETAIL_TIMELINE_PHONE_LIMIT, FOLDER_HISTORY_ENTRY_LIMIT,
} from '../compute/progress-notes';
import { folderHistory } from '../compute/folder-journey-open';
import { decide } from './conflict';
import { newBatchId, newCmdId, newOpId, newRepeatId, newTaskId } from './ids';
import type { TuOp } from './ops';
import {
  hasRecordValues,
  PROGRESS_NOTES_WRITE,
  RECORD_KEYS, readRecordNote, readRecordNoteFromExt,
} from './record-extra';
import { type TuOccurrence, type TuRepeat } from './stage3';
import type { TuDayRecord, TuRows, TuTask } from './types';
import {
  isTuDayRecord, isTuOp, isTuRows,
  type TuApplyResult, type TuOpenResult, type TuPullResult, type TuRequest,
} from './wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { emptySnapshot, memoryDatabase } from '../store/idb';
import { enqueue, holdRejected, nextBatch } from '../store/outbox';
import {
  recordNoteOp, taskPercentOps, taskView, occurrenceView, planOccurrenceRecordSheetCommands,
} from '../../../../components/flow/task-unit/today/record/record-model';

const OWNER = 'progress-notes-test-owner';
const DEV1 = 'device-pn-1';
const DEV2 = 'device-pn-2';
const TODAY = '2026-11-26';
const BASE_MS = Date.parse('2026-11-26T09:00:00Z');

function setupBackend(serverNowMs = BASE_MS) {
  return new TuMemoryBackend([OWNER], () => serverNowMs);
}

function applyOps(backend: TuMemoryBackend, ops: TuOp[], deviceId = DEV1): TuApplyResult {
  const open = backend.handle(OWNER, { kind: 'open' }) as TuOpenResult;
  assert.equal(open.ok, true);
  if (!open.ok) throw new Error('open failed');
  const res = backend.handle(OWNER, {
    kind: 'apply',
    batch: {
      schema: 'flowme-tu-batch/1',
      epoch: open.value.epoch,
      deviceId,
      batchId: newBatchId(),
      cursor: open.value.seq,
      commands: [{ cmdId: newCmdId(), ops }],
    },
  }) as TuApplyResult;
  return res;
}

function pullAll(backend: TuMemoryBackend): TuRows {
  const res = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 2000 }) as TuPullResult;
  assert.equal(res.ok, true);
  if (!res.ok) throw new Error('pull failed');
  assert.equal(isTuRows(res.value.rows), true, 'pulled rows pass wire validation');
  return res.value.rows;
}

function createGoalTask(backend: TuMemoryBackend, title: string, goal: { target: number; unit: string } | null) {
  const id = newTaskId();
  const ops: TuOp[] = [{
    id, opId: newOpId(), at: BASE_MS, kind: 'task.put',
    row: { title, do_unit: 'day', do_date: TODAY, sort_key: 'J' },
  }];
  if (goal) {
    ops.push({ id, opId: newOpId(), at: BASE_MS + 1, kind: 'task.set', base: 0, group: 'extra', value: { own_values: { goal } } });
  }
  const res = applyOps(backend, ops);
  assert.equal(res.ok, true);
  if (res.ok) assert.ok(res.value.results.every(r => r.result === 'applied'));
  return pullAll(backend).tasks.find(t => t.id === id)!;
}

function createGoalRepeat(backend: TuMemoryBackend, title: string, goal: { target: number; unit: string } | null, memo: string | null = '반복 안내 메모') {
  const id = newRepeatId();
  const res = applyOps(backend, [{
    id, opId: newOpId(), at: BASE_MS, kind: 'repeat.put',
    row: {
      title, memo, start_date: '2026-11-20', rule: { freq: 'daily' }, ends: { kind: 'none' },
      ...(goal ? { goal } : {}),
    },
  }]);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  return pullAll(backend).repeats!.find(r => r.id === id)!;
}

test('3. Pull read-compat: old rows without rec_values, empty/null, and valid rec_values accepted; invalid rejected', () => {
  const baseRec: TuDayRecord = {
    task_id: newTaskId(), day: TODAY, percent: 40, amount: 40, started_at: null, done_kind: null,
    moved_to: null, moved_unit: null, late_days: null, memo: null, do_time: null, done_subtask_ids: null,
    source: 'user', ext: {}, at_ms: BASE_MS, device_id: DEV1, deleted_at: null, seq: 1,
    created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z',
  };
  const baseOcc: TuOccurrence = {
    repeat_id: newRepeatId(), day: TODAY, status: 'open', percent: 50, amount: 15, time: null,
    done_on: null, title_snapshot: '운동', done_item_ids: [], detached_task_id: null, memo: '기본 메모',
    ext: {}, at_ms: BASE_MS, device_id: DEV1, seq: 1,
    created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z', deleted_at: null,
  };

  for (const ext of [{}, { rec_values: {} }, { rec_values: null }, { rec_values: { note: '1장 초안' } }]) {
    assert.equal(isTuDayRecord({ ...baseRec, ext }), true);
    assert.equal(isTuRows({ tasks: [], folders: [], dayRecords: [{ ...baseRec, ext }], occurrences: [{ ...baseOcc, ext }] }), true);
  }
  assert.equal(readRecordNoteFromExt({}), null);
  assert.equal(readRecordNote({ ...baseRec, ext: { rec_values: { note: '초안 완료' } } }), '초안 완료');
  assert.equal(hasRecordValues({ rec_values: { note: '초안 완료' } }), true);
  assert.equal(hasRecordValues({}), false);

  for (const badExt of [{ rec_values: { note: '' } }, { rec_values: { note: '줄\n바꿈' } }, { rec_values: { extra: 'x' } }]) {
    assert.equal(isTuDayRecord({ ...baseRec, ext: badExt }), false);
    assert.equal(isTuRows({ tasks: [], folders: [], dayRecords: [], occurrences: [{ ...baseOcc, ext: badExt }] }), false);
  }
});

test('6. Progress timeline & folder history pure calculations (read-only even with gate off)', () => {
  assert.equal(DETAIL_TIMELINE_PHONE_LIMIT, 3);
  assert.equal(DETAIL_TIMELINE_PC_LIMIT, 5);
  assert.equal(FOLDER_HISTORY_ENTRY_LIMIT, 2);

  const folderId = 'folder-00000000-0000-4000-8000-000000000099';
  const progTask: TuTask = {
    id: newTaskId(), parent_id: null, folder_id: folderId, title: '보고서 쓰기', sort_key: 'J',
    groups: {}, ext: {}, delete_batch: null, do_unit: 'day', do_date: TODAY, do_time: null,
    memo: null, status: 'open', percent: 60, done_on: null, due_date: null, wait_since: null,
    first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null,
    origin: null, own_values: { goal: { target: 100, unit: '%' } }, seq: 5,
    created_at: '2026-11-20T00:00:00Z', updated_at: '2026-11-26T00:00:00Z', deleted_at: null,
  };
  const checkTask: TuTask = {
    ...progTask, id: newTaskId(), title: '우유 사기', status: 'done', percent: 100, done_on: TODAY, own_values: null,
  };
  const mkDayRec = (day: string, percent: number, note?: string): TuDayRecord => ({
    task_id: progTask.id, day, percent, amount: null, started_at: null, done_kind: null,
    moved_to: null, moved_unit: null, late_days: null, memo: null, do_time: null, done_subtask_ids: null,
    source: 'user', ext: note ? { rec_values: { note } } : {}, at_ms: BASE_MS, device_id: DEV1,
    deleted_at: null, seq: 2, created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z',
  });
  const moveOnlyRec: TuDayRecord = {
    task_id: progTask.id, day: '2026-11-21', percent: null, amount: null, started_at: null, done_kind: null,
    moved_to: '2026-11-22', moved_unit: 'day', late_days: 1, memo: null, do_time: null, done_subtask_ids: null,
    source: 'user', ext: {}, at_ms: BASE_MS, device_id: DEV1, deleted_at: null, seq: 1,
    created_at: '2026-11-21T00:00:00Z', updated_at: '2026-11-21T00:00:00Z',
  };
  const recs = [
    moveOnlyRec,
    mkDayRec('2026-11-22', 20, '개요 작성'),
    mkDayRec('2026-11-24', 40),
    mkDayRec('2026-11-26', 60, '1장 초안 다 씀'),
  ];

  const tl = buildTaskProgressTimeline(progTask, recs, TODAY);
  assert.deepEqual(tl.map(e => [e.day, e.valueLabel, e.note]), [
    ['2026-11-26', '60%', '1장 초안 다 씀'],
    ['2026-11-24', '40%', null],
    ['2026-11-22', '20%', '개요 작성'],
  ]);
  assert.deepEqual(buildTaskProgressTimeline(checkTask, [], TODAY), [], 'plain check has empty timeline');

  // Repeat timeline keeps occurrence.memo separate from ext.rec_values.note
  const rep: TuRepeat = {
    id: newRepeatId(), title: '러닝', memo: '스트레칭 먼저', folder_id: folderId, time: null,
    checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-20', ends: { kind: 'none' },
    notify_off: false, stopped_on: null, prev_repeat_id: null, goal: { target: 30, unit: '분' },
    seq: 2, created_at: '2026-11-20T00:00:00Z', updated_at: '2026-11-20T00:00:00Z',
    deleted_at: null, delete_batch: null, origin: null, ext: {}, groups: {},
  };
  const occs: TuOccurrence[] = [
    {
      repeat_id: rep.id, day: '2026-11-25', status: 'open', percent: 66, amount: 20, time: null, done_on: null,
      title_snapshot: rep.title, done_item_ids: [], detached_task_id: null, memo: '스트레칭 먼저',
      ext: {}, at_ms: BASE_MS, device_id: DEV1, seq: 3, created_at: '2026-11-25T00:00:00Z', updated_at: '2026-11-25T00:00:00Z', deleted_at: null,
    },
    {
      repeat_id: rep.id, day: '2026-11-26', status: 'done', percent: 100, amount: 30, done_kind: 'full', time: null, done_on: '2026-11-26',
      title_snapshot: rep.title, done_item_ids: [], detached_task_id: null, memo: '스트레칭 먼저',
      ext: { rec_values: { note: '한강 5km 완주' } }, at_ms: BASE_MS, device_id: DEV1, seq: 4,
      created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z', deleted_at: null,
    },
  ];
  const repTl = buildRepeatProgressTimeline(rep, [rep], occs, TODAY);
  assert.deepEqual(repTl.map(e => [e.day, e.valueLabel, e.note]), [
    ['2026-11-26', '30/30분', '한강 5km 완주'],
    ['2026-11-25', '20/30분', null],
  ]);

  const stamp = {version:newOpId(), device_id:DEV1, at_ms:BASE_MS, seq:12, created_at:rep.created_at, updated_at:rep.updated_at, deleted_at:null};
  const taskNote = {...stamp, target_type:'task' as const, target_id:progTask.id, day:TODAY, fields:{note:'독립 메모'}};
  const repeatNote = {...stamp, target_type:'repeat' as const, target_id:rep.id, day:TODAY, fields:{note:'회차 메모'}};
  const emptyOcc: TuOccurrence = {...occs[1], status:'open', percent:0, amount:null, done_kind:null, done_on:null};
  assert.equal(buildTaskProgressTimeline(progTask, recs, TODAY, [taskNote])[0].note, '독립 메모');
  assert.equal(buildTaskProgressTimeline(progTask, [], TODAY, [taskNote])[0].valueLabel, '');
  assert.deepEqual(buildRepeatProgressTimeline(rep, [rep], [emptyOcc], TODAY, [repeatNote]).map(e => [e.note,e.valueLabel]), [['회차 메모','']]);
  assert.deepEqual(buildRepeatProgressTimeline(rep, [rep], [emptyOcc], TODAY, [{...repeatNote,fields:{},deleted_at:rep.updated_at}]), []);
  const joined = folderHistory({folderId, tasks:[progTask], repeats:[rep], occurrences:[], dayRecords:[recs[1]], recordNotes:[taskNote,repeatNote], today:TODAY});
  const joinedNotes = joined.flatMap(e => e.kind === 'progress' ? [e.entries[0].note] : []);
  assert.deepEqual(joinedNotes.sort(), ['독립 메모','회차 메모'].sort());

  // Folder history groups progress/goal tasks & repeats, leaves plain check as 1-line done row
  const hist = folderHistory({ folderId, tasks: [progTask, checkTask], repeats: [rep], occurrences: occs, dayRecords: recs, today: TODAY });
  const progCards = hist.filter(e => e.kind === 'progress');
  const doneRows = hist.filter(e => e.kind === 'done');
  assert.equal(progCards.length, 2);
  assert.equal(doneRows.length, 1);
  assert.equal(doneRows[0].kind === 'done' && doneRows[0].leadTitle, '우유 사기');
});

test('14. r4 P1-1 (SQL-mirror decide + memory backend): plain completion undo restores task open/20% and cumulative 60m goal undo recomputes task percent to 16%', () => {
  // 14a. SQL-mirror decide(): plain completion undo where prior effect has NO noteOnly key
  const plainTaskId = newTaskId();
  const doneTask: TuTask = {
    id: plainTaskId, parent_id: null, folder_id: null, title: '일반 할 일', sort_key: 'A',
    groups: { done: { s: 3, t: BASE_MS + 2000, d: DEV1 } }, ext: { recVer: 3 }, delete_batch: null,
    do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'done', percent: 100, done_on: TODAY,
    due_date: null, wait_since: null, first_date: TODAY, postpone_count: 0, moved_by_hand: false,
    notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 3,
    created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z', deleted_at: null,
  };
  const doneRec: TuDayRecord = {
    task_id: plainTaskId, day: TODAY, percent: 100, amount: null, started_at: null, done_kind: 'full',
    moved_to: null, moved_unit: null, late_days: null, memo: null, do_time: null, done_subtask_ids: null,
    source: 'user', ext: { recVer: 3 }, at_ms: BASE_MS + 2000, device_id: DEV1, deleted_at: null, seq: 3,
    created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z',
  };
  const completeOpId = newOpId();
  const plainUndoDecision = decide(doneTask, {
    id: plainTaskId, opId: newOpId(), at: BASE_MS + 3000, kind: 'record.put',
    base: 3, day: TODAY, percent: 100, undoOf: completeOpId,
  }, DEV1, BASE_MS + 3000, null, {
    seq: 4,
    getRecord: () => doneRec,
    getRecords: () => [doneRec],
    getProgress: () => ({
      id: plainTaskId, device: DEV1, seq: 3, result: 'applied',
      effect: {
        day: TODAY,
        done: { status: 'open', percent: 20, done_on: null },
        percent: 20,
        hadRecord: true,
        amount: null,
        startedAt: null,
        doneKind: null,
        s: 3,
        mark: { s: 2, t: BASE_MS + 1000, d: DEV1 },
        tver: 2,
        at: BASE_MS + 1000,
        dev: DEV1,
        ver: 2,
        rver: 2,
      },
    }),
  });
  assert.equal(plainUndoDecision.result, 'applied');
  assert.ok(plainUndoDecision.row, 'SQL-mirror undo MUST update task row');
  assert.deepEqual([plainUndoDecision.row.status, plainUndoDecision.row.percent, plainUndoDecision.row.done_on], ['open', 20, null]);
  assert.equal(plainUndoDecision.row.ext.recVer, 2);
  assert.deepEqual(plainUndoDecision.row.groups.done, { s: 2, t: BASE_MS + 1000, d: DEV1 });
  assert.equal(plainUndoDecision.record?.percent, 20);
  assert.equal(plainUndoDecision.record?.done_kind, null);

  // 14b. Memory backend: exact Codex sequence 1 (20% -> 100% end:full -> undoOf completion -> task open/20%/done_on=null + record 20%/done_kind=null)
  const backend = setupBackend(BASE_MS + 60_000);
  const plainTask = createGoalTask(backend, '일반 진행률 되돌리기', null);
  const op20 = newOpId();
  let res = applyOps(backend, [{
    id: plainTask.id, opId: op20, at: BASE_MS + 1000, kind: 'record.put',
    base: plainTask.seq, day: TODAY, percent: 20,
  }], DEV1);
  assert.equal(res.ok, true);
  let t = pullAll(backend).tasks.find(x => x.id === plainTask.id)!;
  assert.deepEqual([t.status, t.percent, t.done_on], ['open', 20, null]);

  const opComplete = newOpId();
  res = applyOps(backend, [{
    id: plainTask.id, opId: opComplete, at: BASE_MS + 2000, kind: 'record.put',
    base: t.seq, day: TODAY, percent: 100, end: 'full',
  }], DEV1);
  assert.equal(res.ok, true);
  t = pullAll(backend).tasks.find(x => x.id === plainTask.id)!;
  assert.deepEqual([t.status, t.percent, t.done_on], ['done', 100, TODAY]);

  res = applyOps(backend, [{
    id: plainTask.id, opId: newOpId(), at: BASE_MS + 3000, kind: 'record.put',
    base: t.seq, day: TODAY, percent: 100, undoOf: opComplete,
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  let rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === plainTask.id)!;
  let rec = rows.dayRecords.find(r => r.task_id === plainTask.id && r.day === TODAY)!;
  assert.deepEqual([t.status, t.percent, t.done_on], ['open', 20, null], 'memory backend restores task to open / 20% / done_on=null');
  assert.equal(rec.percent, 20);
  assert.equal(rec.done_kind, null);

  // Chained undo of op20 also succeeds (task recVer & day record version were restored cleanly)
  res = applyOps(backend, [{
    id: plainTask.id, opId: newOpId(), at: BASE_MS + 4000, kind: 'record.put',
    base: t.seq, day: TODAY, percent: 20, undoOf: op20,
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === plainTask.id)!;
  rec = rows.dayRecords.find(r => r.task_id === plainTask.id && r.day === TODAY)!;
  assert.deepEqual([t.status, t.percent, t.done_on], ['open', 0, null]);
  assert.ok(rec.deleted_at, 'chained undo tombstones initial record');

  // 14c. SQL-mirror decide() + memory backend: exact Codex sequence 2 (60m cumulative goal: yesterday 30, today 10 -> task 16%; yesterday 5 -> [5,0,0]; undo -> [30,10,16])
  const YESTERDAY = '2026-11-25';
  const goalTask = createGoalTask(backend, '60분 누적 목표', { target: 60, unit: '분' });
  res = applyOps(backend, [{
    id: goalTask.id, opId: newOpId(), at: BASE_MS + 5000, kind: 'record.put',
    base: goalTask.seq, day: YESTERDAY, percent: 50, amount: 30,
  }], DEV1);
  assert.equal(res.ok, true);
  t = pullAll(backend).tasks.find(x => x.id === goalTask.id)!;
  res = applyOps(backend, [{
    id: goalTask.id, opId: newOpId(), at: BASE_MS + 6000, kind: 'record.put',
    base: t.seq, day: TODAY, percent: 16, amount: 10,
  }], DEV1);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === goalTask.id)!;
  let rYest = rows.dayRecords.find(r => r.task_id === goalTask.id && r.day === YESTERDAY)!;
  let rToday = rows.dayRecords.find(r => r.task_id === goalTask.id && r.day === TODAY)!;
  assert.deepEqual([rYest.amount, rToday.amount, t.percent], [30, 10, 16], 'before correction: [30, 10, 16]');

  const corrOpId = newOpId();
  res = applyOps(backend, [{
    id: goalTask.id, opId: corrOpId, at: BASE_MS + 7000, kind: 'record.put',
    base: t.seq, day: YESTERDAY, percent: 8, amount: 5,
  }], DEV1);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === goalTask.id)!;
  rYest = rows.dayRecords.find(r => r.task_id === goalTask.id && r.day === YESTERDAY)!;
  rToday = rows.dayRecords.find(r => r.task_id === goalTask.id && r.day === TODAY)!;
  assert.deepEqual([rYest.amount, rToday.amount, t.percent], [5, 0, 0], 'after correction: [5, 0, 0]');

  // SQL-mirror decide() on the exact post-correction state
  const mirrorGoalUndo = decide(t, {
    id: goalTask.id, opId: newOpId(), at: BASE_MS + 8000, kind: 'record.put',
    base: t.seq, day: YESTERDAY, percent: 8, undoOf: corrOpId,
  }, DEV1, BASE_MS + 8000, null, {
    seq: t.seq + 1,
    getRecord: (_id, day) => (day === YESTERDAY ? rYest : rToday),
    getRecords: () => [rYest, rToday],
    getProgress: () => ({
      id: goalTask.id, device: DEV1, seq: t.seq, result: 'applied',
      effect: {
        day: YESTERDAY,
        done: { status: 'open', percent: 16, done_on: null },
        percent: 50,
        hadRecord: true,
        amount: 30,
        startedAt: null,
        doneKind: null,
        s: t.seq,
        mark: { s: t.seq - 1, t: BASE_MS + 6000, d: DEV1 },
        tver: t.seq - 1,
        at: BASE_MS + 5000,
        dev: DEV1,
        ver: rYest.seq - 2,
        rver: rYest.seq - 2,
        later: [[TODAY, 10, 16, rToday.seq - 1, rToday.seq - 1]],
      },
    }),
  });
  assert.equal(mirrorGoalUndo.result, 'applied');
  assert.equal(mirrorGoalUndo.row?.percent, 16, 'SQL-mirror restores cumulative goal task percent to 16');
  assert.equal(mirrorGoalUndo.record?.amount, 30);
  assert.equal(mirrorGoalUndo.laterRecords?.[0]?.amount, 10);

  // Memory backend undo
  res = applyOps(backend, [{
    id: goalTask.id, opId: newOpId(), at: BASE_MS + 8000, kind: 'record.put',
    base: t.seq, day: YESTERDAY, percent: 8, undoOf: corrOpId,
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === goalTask.id)!;
  rYest = rows.dayRecords.find(r => r.task_id === goalTask.id && r.day === YESTERDAY)!;
  rToday = rows.dayRecords.find(r => r.task_id === goalTask.id && r.day === TODAY)!;
  assert.deepEqual([rYest.amount, rToday.amount, t.percent], [30, 10, 16], 'after undo: [30, 10, 16]');
});


test('the registry validates independent note writes and Unicode length in both target families', () => {
  assert.equal(PROGRESS_NOTES_WRITE,true);
  const backend=setupBackend();
  for(const target of ['task','repeat'] as const) {
    const parent=target==='task'?createGoalTask(backend,'일',null):createGoalRepeat(backend,'회차',null);
    const make=(values:unknown,expected:string|null=null)=>({id:parent.id,target,kind:'note.put' as const,day:TODAY,at:BASE_MS,opId:newOpId(),expected,values});
    for(const values of [{},{note:''},{note:'한'.repeat(301)},{note:'🙂'.repeat(301)},{note:'a\nb'},{note:'\u007f'},
      {note:'\u0080'},{note:'\u0085'},{note:'\u009f'},{note:1},{extra:'x'},[],null]) {
      const op=make(values);
      assert.equal(isTuOp(op),false);
      assert.equal(resultOf(backend,op as TuOp),'rejected');
      assert.equal(pullAll(backend).recordNotes?.some(n=>n.target_id===parent.id)??false,false);
    }
    let version:string|null=null;
    for(const text of ['한'.repeat(300),'A'.repeat(300),'🙂'.repeat(300),'a\u2028b\u2029c']){
      const op=make({note:text},version);
      assert.ok(isTuOp(op));
      assert.equal(submittedDetail(op),'오늘 한 것: '+text);
      assert.equal(resultOf(backend,op),'applied');
      const row=pullAll(backend).recordNotes!.find(n=>n.target_id===parent.id)!;
      assert.deepEqual([row.fields.note,row.version],[text,op.opId]);
      version=op.opId;
    }
    RECORD_KEYS.mood={label:'기분',type:'text',min:1,max:20,singleLine:true};
    try { assert.ok(isTuOp(make({mood:'좋음'}))); } finally { delete RECORD_KEYS.mood; }
  }
});

function resultOf(backend:TuMemoryBackend, op:TuOp, device=DEV1) {
  const r=applyOps(backend,[op],device);
  if (!r.ok) throw new Error(r.reason);
  return r.value.results[0].result;
}

for (const target of ['task','repeat'] as const) {
  test(target+' note writes, stale edits, deletion and undo leave every value row byte-identical',()=>{
    const backend=setupBackend();
    const {id}=target==='task'?createGoalTask(backend,'목표',{unit:'회',target:20}):createGoalRepeat(backend,'반복',{unit:'회',target:20});
    const value=(amount:number):TuOp=>target==='task'
      ? {id,opId:newOpId(),at:BASE_MS,kind:'record.put',base:99,day:TODAY,percent:amount*5,amount}
      : {id,opId:newOpId(),at:BASE_MS,kind:'occ.put',base:99,day:TODAY,value:{amount}};
    const note=(text:string|null,expected:string|null)=>recordNoteOp(target,id,TODAY,expected,text?{note:text}:null,true)!;
    const undoNote=(op:TuOp):TuOp=>({id,opId:newOpId(),at:BASE_MS,kind:'note.undo',day:TODAY,target,undoOf:op.opId});
    const valueRows=()=>{const {recordNotes,...rows}=pullAll(backend);return rows;};
    const visible=()=>pullAll(backend).recordNotes?.find(r=>r.target_id===id)?.fields.note;
    const empty=valueRows(), first=note('첫 메모',null);
    assert.equal(resultOf(backend,first),'applied');
    assert.equal(resultOf(backend,first),'applied'); // idempotent retry
    assert.deepEqual(valueRows(),empty);
    assert.equal(resultOf(backend,value(3)),'applied');
    const completed=value(20); assert.equal(resultOf(backend,completed,DEV2),'applied');
    const snapshot=valueRows(), edit=note('수정',first.opId);
    assert.equal(resultOf(backend,edit),'applied');
    for(const stale of [note('오래된 메모',first.opId),note(null,null),undoNote(first)])
      assert.equal(resultOf(backend,stale),'kept-other');
    assert.deepEqual(valueRows(),snapshot);
    const back:TuOp=target==='task'?{id,opId:newOpId(),at:BASE_MS,kind:'record.put',base:99,day:TODAY,percent:15,undoOf:completed.opId}
      : {id,opId:newOpId(),at:BASE_MS,kind:'stage3.undo',undoOf:completed.opId};
    assert.equal(resultOf(backend,back,DEV2),'applied');
    assert.equal(visible(),'수정');
    const after=valueRows(), del=note(null,edit.opId);
    assert.equal(resultOf(backend,del),'applied'); assert.equal(visible(),undefined);
    assert.equal(resultOf(backend,undoNote(del)),'applied'); assert.equal(visible(),'수정');
    assert.equal(resultOf(backend,undoNote(edit)),'applied'); assert.equal(visible(),'첫 메모');
    assert.equal(resultOf(backend,undoNote(first)),'applied'); assert.equal(visible(),undefined);
    assert.deepEqual(valueRows(),after);
  });
}

test('outbox and assigned batches gate note put/delete/undo and discard ambiguous pre-release snapshots',()=>{
  for(const write of [false,true]) for(const assigned of [false,true]) {
    const state=emptySnapshot(), id=newTaskId();
    const note=recordNoteOp('task',id,TODAY,null,{note:'대기 메모'},true)!;
    const del=recordNoteOp('task',id,TODAY,note.opId,null,true)!;
    const undo:TuOp={kind:'note.undo',id,target:'task',day:TODAY,at:BASE_MS,opId:newOpId(),undoOf:del.opId};
    const value:TuOp={id,kind:'record.put',opId:newOpId(),base:4,day:TODAY,percent:65,at:BASE_MS};
    const legacy={...value,opId:newOpId(),percent:100,rec_values:{note:'오래된 화면'}} as TuOp;
    const legacyOcc={kind:'occ.put',id:newRepeatId(),opId:newOpId(),at:BASE_MS,day:TODAY,base:1,value:{percent:30,rec_values:{note:'초안'}}} as unknown as TuOp;
    const ops=[legacy,legacyOcc,note,value,del,undo];
    for (const op of ops) enqueue(state,[op],BASE_MS,false);
    if(assigned) {
      const qs=[...state.outbox.values()];
      state.meta.batch={schema:'flowme-tu-batch/1',batchId:'saved',epoch:1,cursor:0,deviceId:DEV1,commands:qs.map(q=>({cmdId:q.cmdId,ops:q.ops}))};
      for(const q of qs)q.batchId='saved';
    }
    assert.deepEqual(nextBatch(state,BASE_MS,true,write)?.commands.flatMap(c=>c.ops),write?[note,value,del,undo]:[value]);
    assert.deepEqual([...state.held.values()].map(h=>h.ops),[[legacy],[legacyOcc]]);
  }
});

test('a task saved with a note can undo both commands in order and reopen from the persisted store', async()=>{
  const backend=setupBackend(BASE_MS+60000),task=createGoalTask(backend,'일',{unit:'%',target:100});
  const header={id:task.id,day:TODAY,at:BASE_MS};
  resultOf(backend,{...header,kind:'record.put',opId:newOpId(),base:task.seq,percent:20});
  const open=backend.handle(OWNER,{kind:'open'}) as TuOpenResult;
  if(!open.ok)throw Error('fixture');
  const database=memoryDatabase({durable:true});
  const options={owner:OWNER,open:open.value,database,now:()=>BASE_MS+1000,autoSync:false,tabs:{},progressNotesWrite:true,
    transport:async(req:TuRequest)=>backend.handle(OWNER,req)};
  const store=await createTuStore(options);
  try {
    await store.flush();
    const t=store.getTask(task.id)!;
    const value=taskPercentOps(t,taskView(t,store.getDayRecords(t.id),TODAY),{amount:100,done:true},TODAY,t.seq);
    const note=recordNoteOp('task',t.id,TODAY,null,{note:'완료'},true)!;
    await store.commitOps(value); await store.commitOps([note]); await store.flush();
    assert.equal(store.getTask(t.id)!.status,'done'); assert.equal(store.getRecordNotes()[0].fields.note,'완료');
    for(const op of [note,value[0]]){assert.ok(store.canUndoCommand({firstOpId:op.opId}));await store.undo({firstOpId:op.opId});}
    await store.flush();
    assert.equal(store.getTask(t.id)!.percent,20);
    assert.equal(store.getTask(t.id)!.status,'open');
    assert.deepEqual(store.getRecordNotes()[0].fields,{});
  } finally {store.close();}
  const reopened=await createTuStore(options);
  try {assert.equal(reopened.getTask(task.id)?.percent,20);assert.deepEqual(reopened.getRecordNotes()[0].fields,{});}
  finally {reopened.close();}
});

async function noteFixture(database = memoryDatabase({ durable: true })) {
  const backend = setupBackend(BASE_MS + 60000);
  const task = createGoalTask(backend, '검토', { unit: '%', target: 100 });
  const open = backend.handle(OWNER, { kind: 'open' }) as TuOpenResult;
  if (!open.ok) throw new Error('fixture');
  const options = { owner: OWNER, open: open.value, database, now: () => BASE_MS + 5000,
    autoSync: false, tabs: {}, progressNotesWrite: true, transport: async (req: TuRequest) => backend.handle(OWNER, req) };
  const store = await createTuStore(options);
  await store.flush();
  const note = recordNoteOp('task', task.id, TODAY, null, { note: 'A가 쓴 원문' }, true)!;
  const value: TuOp = { id: task.id, kind: 'record.put', at: BASE_MS, day: TODAY, base: task.seq, percent: 40, opId: newOpId() };
  return { backend, options, store, note, value, task };
}

test('gate OFF preserves the three unsent note commands and their IDs until the next enabled run', () => {
  const s = emptySnapshot(), id = newTaskId();
  const put = recordNoteOp('task', id, TODAY, null, { note: '미전송 원문' }, true)!;
  const del = recordNoteOp('task', id, TODAY, put.opId, null, true)!;
  const undo: TuOp = { kind: 'note.undo', id, target: 'task', day: TODAY, opId: newOpId(), at: BASE_MS, undoOf: del.opId };
  const queued = [put, del, undo].map(op => enqueue(s, [op], BASE_MS, false));
  assert.equal(nextBatch(s, BASE_MS, true, false), null);
  assert.deepEqual([...s.outbox.values()], queued);
  assert.deepEqual(nextBatch(s, BASE_MS, true, true)?.commands.map(c => c.cmdId), queued.map(q => q.cmdId));
});

for (const reached of [true, false]) test('assigned note batch looks up its original receipt before applying the disabled gate: ' + reached, async () => {
  const { store, options, backend, note, value } = await noteFixture();
  await store.commitOps([value]); await store.commitOps([note]);
  const snap = await options.database.change('meta', s => { nextBatch(s, BASE_MS, true, true); });
  const batch = snap.meta.batch!;
  if (reached) backend.handle(OWNER, { kind: 'apply', batch });
  store.close();
  const requests: TuRequest[] = [];
  const off = await createTuStore({ ...options, progressNotesWrite: false, transport: async req => { requests.push(req); return backend.handle(OWNER, req); } });
  try {
    await off.flush();
    assert.deepEqual(requests[0], { kind: 'lookup', batchId: batch.batchId });
    assert.ok(!requests.some(r => r.kind === 'apply' && r.batch.commands.some(c => c.ops.some(op => op.kind.startsWith('note.')))));
    const pending = [...(await options.database.read()).outbox.values()];
    assert.deepEqual(pending.map(c => c.ops), reached ? [] : [[note]]);
    if (!reached) assert.equal(pending[0].cmdId, batch.commands[1].cmdId);
  } finally { off.close(); }
});

test('an incomplete disabled batch keeps its IDs and holds later edits until its receipt settles', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const { store, options, backend, note, value } = await noteFixture();
  const ids = await store.commitRecordCommands([[value],[note]]);
  const snap = await options.database.change('meta', s => { nextBatch(s, BASE_MS, true, true); });
  const batch = snap.meta.batch!;
  store.close();
  const requests: TuRequest[] = [];
  let partial = true;
  const off = await createTuStore({ ...options, progressNotesWrite: false, transport: async req => {
    requests.push(req);
    return partial && req.kind === 'lookup' ? { ok: true, value: { results: [{ opId: value.opId, result: 'applied' }] } } : backend.handle(OWNER, req);
  } });
  try {
    await off.flush();
    t.mock.timers.tick(15001);
    assert.equal(off.getCommandReceipt(ids[1]), 'unknown');
    const again = {...value,opId:newOpId(),percent:55} as TuOp;
    await off.commitOps([again]); await off.flush();
    assert.ok(!requests.some(r=>r.kind==='apply'));
    const queued = [...(await options.database.read()).outbox.values()];
    assert.deepEqual(queued.slice(0,2).map(q=>[q.batchId,q.cmdId,q.ops]),batch.commands.map(c=>[batch.batchId,c.cmdId,c.ops]));
    assert.deepEqual(queued[2].ops,[again]);
    backend.handle(OWNER,{kind:'apply',batch}); partial=false; await off.flush();
    assert.equal(off.getCommandReceipt(ids[1]), 'applied');
    assert.ok(requests.some(r=>r.kind==='apply' && r.batch.commands.some(c=>c.ops[0].opId===again.opId)));
    assert.equal((await options.database.read()).outbox.size,0);
  } finally { off.close(); }
});

test('a stale note requires the displayed version and an edit or explicit overwrite', async () => {
  const { store, backend, note, value, task } = await noteFixture();
  try {
    const peer = recordNoteOp('task', task.id, TODAY, null, { note: 'B의 내용' }, true)!;
    resultOf(backend, peer, DEV2);
    await store.commitOps([value]); await store.commitOps([note]); await store.flush();
    assert.equal(store.getTask(task.id)?.percent, 40);
    const held = store.getHeld().find(h => h.ops[0]?.opId === note.opId);
    assert.deepEqual(held?.ops, [note]);
    assert.equal(store.getRecordNotes()[0].fields.note, 'B의 내용');
    await assert.rejects(store.retryHeld(held!.cmdId));
    assert.equal(store.getSavedNote('task',task.id,TODAY).text,'B의 내용');
    await assert.rejects(store.resolveHeldNote(held!.cmdId,{expected:peer.opId,text:'A가 쓴 원문'}));
    await assert.rejects(store.resolveHeldNote(held!.cmdId,{expected:peer.opId,text:''}));
    const third=recordNoteOp('task',task.id,TODAY,peer.opId,{note:'B의 두 번째 글'},true)!;
    resultOf(backend,third,DEV2); await store.flush();
    await assert.rejects(store.resolveHeldNote(held!.cmdId,{expected:peer.opId,text:'사용자가 합친 글'}));
    await store.resolveHeldNote(held!.cmdId,{expected:third.opId,text:'사용자가 합친 글'}); await store.flush();
    assert.equal(store.getHeld().length, 0);
    assert.equal(store.getRecordNotes()[0].fields.note, '사용자가 합친 글');
  } finally { store.close(); }
});

test('one undo succeeds and the other keeps a newer note: both receipts and the missed undo survive', async () => {
  const { store, backend, note, value, task } = await noteFixture();
  try {
    await store.commitOps([value]); await store.commitOps([note]); await store.flush();
    const peer = recordNoteOp('task', task.id, TODAY, note.opId, { note: 'B의 수정' }, true)!;
    resultOf(backend, peer, DEV2);
    const ids: string[] = [];
    for (const op of [note, value]) await store.undo({ firstOpId: op.opId }, id => ids.push(id));
    await store.flush();
    assert.equal(store.getRecordNotes()[0].fields.note, 'B의 수정');
    assert.notEqual(store.getTask(task.id)?.percent, 40);
    assert.ok(store.getHeld().some(h => h.ops.some(op => op.kind === 'note.undo' && op.undoOf === note.opId)));
    assert.deepEqual(ids.map(id => store.getCommandReceipt(id)), ['kept-other', 'applied']);
  } finally { store.close(); }
});

test('gate OFF: a repeat sheet opened at 20 and saved at the already synced 40 leaves the peer undo intact', () => {
  const backend = setupBackend(BASE_MS + 60000);
  const repeat = createGoalRepeat(backend, '반복', { target: 100, unit: '%' });
  const save = (percent: number, base: number) => ({ kind: 'occ.put' as const, id: repeat.id, opId: newOpId(), at: BASE_MS, day: TODAY, base, value: { percent } });
  const first = save(20, 0); resultOf(backend, first);
  const opened = pullAll(backend).occurrences![0];
  const peer = save(40, opened.seq); resultOf(backend, peer, DEV2);
  const occ = pullAll(backend).occurrences![0];
  const view = occurrenceView(repeat, occ, 'day');
  const commands = planOccurrenceRecordSheetCommands({ repeat, occurrence: occ, day: TODAY, pressedOn: TODAY,
    view, opened: { amount: 20, base: opened.seq, noteVersion: null }, result: { amount: 40, done: false }, writeNotes: false });
  assert.deepEqual(commands, []);
  assert.equal(resultOf(backend, { kind: 'stage3.undo', id: repeat.id, opId: newOpId(), at: BASE_MS, undoOf: peer.opId }, DEV2), 'applied');
  assert.equal(pullAll(backend).occurrences![0].percent, 20);
});

test('an aborted local record submission commits neither wire command and can retry the original text', async () => {
  let abort = false;
  const database = memoryDatabase({ durable: true, beforeComplete(kind) {
    if (abort && kind === 'local') throw new Error('storage full');
  } });
  const { store, task, note, value } = await noteFixture(database);
  try {
    abort = true;
    await assert.rejects(store.commitRecordCommands([[value], [note]]), /storage full/);
    assert.equal((await database.read()).outbox.size, 0);
    assert.equal(store.getTask(task.id)?.percent, task.percent);
    abort = false;
    const commands = await store.commitRecordCommands([[value], [note]]);
    assert.equal(new Set(commands).size, 2);
    assert.deepEqual(commands.map(id => store.getCommandReceipt(id)), [undefined, undefined]);
    await store.flush();
    assert.deepEqual(commands.map(id => store.getCommandReceipt(id)), ['applied', 'applied']);
    assert.equal(store.getRecordNotes()[0].fields.note, 'A가 쓴 원문');
  } finally { store.close(); }
});

test('the note undo can succeed when a more recent value blocks the other undo', async () => {
  const { store, task, note, value, backend } = await noteFixture();
  try {
    await store.commitRecordCommands([[value], [note]]); await store.flush();
    resultOf(backend, { kind:'record.put', id:task.id, base:store.getTask(task.id)!.seq, percent:75,
      day:TODAY, at:BASE_MS+20000, opId:newOpId() }, DEV2);
    const ids: string[] = [];
    for (const op of [note, value]) await store.undo({ firstOpId:op.opId }, id => ids.push(id));
    await store.flush();
    assert.deepEqual(ids.map(id => store.getCommandReceipt(id)), ['applied', 'kept-other']);
    assert.equal(store.getTask(task.id)?.percent, 75);
    assert.deepEqual(store.getRecordNotes()[0].fields, {});
    assert.ok(store.getHeld().some(h => h.ops.some(op => op.kind==='record.put' && op.undoOf===value.opId)));
  } finally { store.close(); }
});

test('a repeat holding notes is stopped, not trashed, by a delete, so 휴지통 비우기 keeps every note (12/8, the server\'s rule)', () => {
  // Before 12/8 the delete trashed it and the purge kept only the note on the surviving round (the 11-27 one went with the
  // repeat: SQL tu_prune_repeat_notes_v2). Now the delete stops it (repeat/stop-day): nothing of it is purged.
  let now=BASE_MS;
  const backend=new TuMemoryBackend([OWNER],()=>now);
  const repeat=createGoalRepeat(backend,'지난 회차',null);
  const op={id:repeat.id,at:now};
  assert.equal(resultOf(backend,{...op,opId:newOpId(),kind:'occ.put',base:0,day:TODAY,value:{status:'done',percent:100,done_on:TODAY}}),'applied');
  for(const day of [TODAY,'2026-11-27']) assert.equal(resultOf(backend,recordNoteOp('repeat',repeat.id,day,null,{note:day},true)!),'applied');
  assert.equal(resultOf(backend,{...op,opId:newOpId(),kind:'repeat.delete',base:999,deleteBatch:newCmdId()}),'applied');
  now+=31*86400000+1;
  assert.equal(resultOf(backend,{id:'account',at:now,opId:newOpId(),kind:'trash.purge'}),'noop');
  assert.deepEqual(pullAll(backend).recordNotes?.map(row=>row.fields.note).sort(),['2026-11-27',TODAY].sort());
  assert.deepEqual(pullAll(backend).repeats?.filter(r=>r.id===repeat.id).map(r=>[r.deleted_at,r.stopped_on]),[[null,TODAY]]);
});

test('distinct rejected notes have ten recovery slots per day; oldest overflow must be copied first', async () => {
  const {store,options,task}=await noteFixture();
  try {
    await options.database.change('local',s=>{
      for(const text of ['원문0','원문0',...Array.from({length:10},(_,i)=>'원문'+(i+1))]){
        const op=recordNoteOp('task',task.id,TODAY,null,{note:text},true)!;
        const q=enqueue(s,[op],BASE_MS,false);
        holdRejected(s,q,'kept-other',BASE_MS);
      }
    });
    await store.flush();
    const held=store.getHeld();
    assert.equal(held.length,11);
    const oldest=held.find(h=>h.ops[0].kind==='note.put' && h.ops[0].values.note==='원문0')!;
    assert.ok(oldest.copyBeforeDiscard);
    assert.equal(held.filter(h=>!h.copyBeforeDiscard).length,10);
    await assert.rejects(store.discardHeld(oldest.cmdId));
    await assert.rejects(store.discardHeld(oldest.cmdId,'다른 글'));
    await store.discardHeld(oldest.cmdId,'원문0');
    assert.equal(store.getHeld().length,10);
  } finally {store.close();}
});

test('gate OFF: restoring after 15 seconds waits for the original delete and its exact retry', async t => {
  const {options, backend, task, store: initial} = await noteFixture();
  initial.close();
  t.mock.timers.enable({apis:['setTimeout']});
  const sends: Extract<TuRequest,{kind:'apply'}>[] = [];
  let disconnect!: (reason: Error) => void;
  const store = await createTuStore({...options, progressNotesWrite:false, wait:async()=>{}, transport:async req=>{
    if (req.kind === 'apply') {
      sends.push(req);
      if (sends.length === 1) return new Promise((_,reject)=>{disconnect=reject;});
    }
    return backend.handle(OWNER,req);
  }});
  try {
    await store.deleteTasks([task.id]);
    const sending = store.flush();
    await new Promise<void>(resolve=>setImmediate(resolve));
    assert.equal(sends[0].batch.commands[0].ops[0].kind,'task.delete');
    t.mock.timers.tick(15001);
    await new Promise<void>(resolve=>setImmediate(resolve));
    await store.restoreTasks([task.id]);
    const restoring = store.flush();
    await new Promise<void>(resolve=>setImmediate(resolve));
    disconnect(new Error('lost before the server received the delete'));
    await Promise.all([sending,restoring]);
    assert.deepEqual(sends.map(r=>r.batch.commands[0].ops[0].kind),['task.delete','task.delete','task.restore']);
    assert.deepEqual(sends[1].batch,sends[0].batch);
    assert.equal(pullAll(backend).tasks.find(row=>row.id===task.id)?.deleted_at,null);
    assert.equal((await options.database.read()).outbox.size,0);
  } finally { store.close(); }
});

test('a reopened outbox drains previously parked batches in original queue order',async()=>{
  const {options,backend,task,store:initial}=await noteFixture();
  await initial.deleteTasks([task.id]);
  const first=(await options.database.change('meta',s=>{nextBatch(s);})).meta.batch!;
  await initial.restoreTasks([task.id]);
  // Reproduce the prior client's on-disk state after both requests missed their receipts.
  const second=(await options.database.change('meta',s=>{
    const firstEntry=[...s.outbox.values()].find(q=>q.batchId===first.batchId)!;
    s.outbox.delete(firstEntry.key);
    s.meta.batch=null;
    const later=nextBatch(s)!;
    s.outbox.set(firstEntry.key,firstEntry);
    s.meta.unconfirmedBatches=[later,first];
  })).meta.batch!;
  initial.close();
  const sent:string[]=[];
  const store=await createTuStore({...options,progressNotesWrite:false,transport:async req=>{
    if(req.kind==='apply')sent.push(req.batch.batchId);
    return backend.handle(OWNER,req);
  }});
  try {
    await store.flush();
    assert.deepEqual(sent,[first.batchId,second.batchId]);
    assert.equal(pullAll(backend).tasks.find(r=>r.id===task.id)?.deleted_at,null);
    assert.equal((await options.database.read()).outbox.size,0);
  } finally {store.close();}
});

test('a late undo notice keeps its inverse and the next edit waits for its receipt',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {options,backend,note,value,store:initial}=await noteFixture();
  await initial.commitRecordCommands([[note]]);await initial.flush();initial.close();
  let disconnect!: (reason:Error)=>void;
  let uncertain:Extract<TuRequest,{kind:'apply'}>|undefined;
  const store=await createTuStore({...options,wait:async()=>{},transport:async req=>{
    if(req.kind==='apply' && req.batch.commands[0].ops[0].kind==='note.undo' && !uncertain){
      uncertain=req;backend.handle(OWNER,req);return new Promise((_,reject)=>{disconnect=reject;});
    }
    return backend.handle(OWNER,req);
  }});
  try {
    let id='';await store.undo({firstOpId:note.opId},cmd=>{id=cmd;});
    const sending=store.flush();
    await new Promise<void>(resolve=>setImmediate(resolve));
    t.mock.timers.tick(15001);
    assert.equal(store.getCommandReceipt(id),'unknown');
    assert.ok((await options.database.read()).meta.undo.some(u=>u.firstOpId===note.opId));
    const [ordinary]=await store.commitRecordCommands([[value]]);
    assert.equal(store.getCommandReceipt(ordinary),undefined);
    const unresolved=[...(await options.database.read()).outbox.values()][0];
    assert.deepEqual([unresolved.batchId,unresolved.cmdId,unresolved.ops],[uncertain!.batch.batchId,id,uncertain!.batch.commands[0].ops]);
    disconnect(new Error('reply lost after apply'));await sending;
    assert.equal(store.getCommandReceipt(ordinary),'applied');
    assert.equal(store.getCommandReceipt(id),'applied');
    assert.ok(!(await options.database.read()).meta.undo.some(u=>u.firstOpId===note.opId));
  } finally {store.close();}
});

for(const remove of [false,true])test('explicit resolution pins the reviewed version for '+(remove?'deletion':'overwrite'),async()=>{
  const {store,backend,task}=await noteFixture();
  try{
    const first=recordNoteOp('task',task.id,TODAY,null,{note:'처음'},true)!;
    resultOf(backend,first,DEV2);await store.flush();
    const mine=recordNoteOp('task',task.id,TODAY,first.opId,remove?null:{note:'내 글'},true)!;
    const peer=recordNoteOp('task',task.id,TODAY,first.opId,{note:'다른 기기의 글'},true)!;
    resultOf(backend,peer,DEV2);const [id]=await store.commitRecordCommands([[mine]]);await store.flush();
    await assert.rejects(store.retryHeld(id));
    const edit={expected:peer.opId,text:remove?'':'내 글'};
    await assert.rejects(store.resolveHeldNote(id,edit));
    assert.equal(store.getSavedNote('task',task.id,TODAY).text,'다른 기기의 글');
    await store.resolveHeldNote(id,{...edit,confirmed:true});await store.flush();
    assert.equal(store.getSavedNote('task',task.id,TODAY).text,edit.text);
  }finally{store.close();}
});

test('an offline reopen accepts a note without a transport call and sends its original command on reconnect',async()=>{
  const {store,options,note}=await noteFixture();store.close();
  let online=false;
  const requests:TuRequest[]=[];
  const offline=await createTuStore({...options,open:undefined,online:()=>online,transport:async req=>{
    requests.push(req);return options.transport(req);
  }});
  try{
    const [id]=await offline.commitRecordCommands([[note]]);
    await offline.flush();assert.equal(requests.length,0);
    online=true;await offline.flush();
    assert.equal(offline.getCommandReceipt(id),'applied');
    const applied=requests.find(req=>req.kind==='apply');
    assert.deepEqual(applied?.batch.commands,[{cmdId:id,ops:[note]}]);
  }finally{offline.close();}
});
