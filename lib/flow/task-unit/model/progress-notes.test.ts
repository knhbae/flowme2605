import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { submittedDetail } from '../compute/held-text';
import {
  buildRepeatProgressTimeline, buildTaskProgressTimeline,
  DETAIL_TIMELINE_PC_LIMIT, DETAIL_TIMELINE_PHONE_LIMIT, FOLDER_HISTORY_ENTRY_LIMIT,
} from '../compute/progress-notes';
import { folderHistory } from '../compute/folder-journey-open';
import { decide } from './conflict';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newTaskId } from './ids';
import type { TuOp } from './ops';
import {
  cleanRecordText, gateRecordCommandOpsForSend, gateRecordOpForSend, hasRecordValues,
  isRecordValues, isValidRecordValues, nextRecordValues, PROGRESS_NOTES_WRITE,
  RECORD_KEYS, readRecordNote, readRecordNoteFromExt, readRecordValuesFromExt, sameRecordValues,
} from './record-extra';
import { occurrenceKey, type TuOccurrence, type TuRepeat } from './stage3';
import type { TuDayRecord, TuRows, TuTask } from './types';
import {
  isTuDayRecord, isTuOp, isTuRows,
  type TuApplyResult, type TuOpenResult, type TuPullResult, type TuRequest,
} from './wire';
import { detachOps, setOccurrence } from '../repeat/commands';
import { buildOccurrenceEditOp } from '../repeat/edit-model';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { emptySnapshot, memoryDatabase, rowKey, type Snapshot } from '../store/idb';
import { enqueue, nextBatch } from '../store/outbox';
import { occurrenceRecordOp, occurrenceView, taskPercentOps, taskRecordOp, taskView } from '../../../../components/flow/task-unit/today/record/record-model';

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

test('1. Shared RECORD_KEYS registry: default gate is false and adding a key dynamically enables both record.put and occ.put + pull + held-text', () => {
  assert.equal(PROGRESS_NOTES_WRITE, false, 'Step 1 default gate MUST be false');
  assert.deepEqual(Object.keys(RECORD_KEYS), ['note']);
  assert.deepEqual(RECORD_KEYS.note, { label: '오늘 한 것', type: 'text', min: 1, max: 300, singleLine: true });

  const tid = newTaskId();
  const rid = newRepeatId();
  const recOpWithMood = { id: tid, opId: newOpId(), at: BASE_MS, kind: 'record.put', base: 0, day: TODAY, percent: 50, rec_values: { mood: '좋음' } };
  const occOpWithMood = { id: rid, opId: newOpId(), at: BASE_MS, kind: 'occ.put', base: 0, day: TODAY, value: { rec_values: { mood: '좋음' } } };
  assert.equal(isTuOp(recOpWithMood), false, 'unregistered key rejected before registration');
  assert.equal(isTuOp(occOpWithMood), false, 'unregistered key rejected on occ.put before registration');

  RECORD_KEYS.mood = { label: '기분', type: 'text', min: 1, max: 50, singleLine: true };
  try {
    assert.equal(isTuOp(recOpWithMood), true, 'new key immediately accepted on record.put');
    assert.equal(isTuOp(occOpWithMood), true, 'new key immediately accepted on occ.put');
    assert.deepEqual(readRecordValuesFromExt({ rec_values: { note: '초안', mood: '좋음' } }), { note: '초안', mood: '좋음' });
    assert.deepEqual(nextRecordValues({ rec_values: { note: '초안' } }, 'mood', '  좋음\n '), { note: '초안', mood: '좋음' });
    assert.match(submittedDetail(recOpWithMood as TuOp) ?? '', /기분: 좋음/);
    assert.match(submittedDetail(occOpWithMood as TuOp) ?? '', /기분: 좋음/);
  } finally {
    delete RECORD_KEYS.mood;
  }
  assert.equal(isTuOp(recOpWithMood), false, 'restored after cleanup');
});

test('2. Validation parity: invalid rec_values rejected identically in wire and memory backend for record.put & occ.put', () => {
  assert.equal(isValidRecordValues({ note: '가'.repeat(300) }), true);
  assert.equal(isValidRecordValues({ note: '🚀'.repeat(300) }), true, 'counts Unicode code points (300 emoji ok)');
  assert.equal(isValidRecordValues({}), true);
  assert.equal(isValidRecordValues(null), true);

  const badValues: unknown[] = [
    { note: '' },
    { note: '가'.repeat(301) },
    { note: '🚀'.repeat(301) },
    { note: '줄1\n줄2' },
    { note: '줄1\r줄2' },
    { note: '탭\t포함' },
    { note: '널\0포함' },
    { note: '제어\u001F문자' },
    { note: 'DEL\u007F문자' },
    { note: 'C1\u0080문자' },
    { note: 'C1\u0085문자' },
    { note: 'C1\u009F문자' },
    { unknown: 'x' },
    { note: 123 },
    ['note'],
    'plain string',
  ];

  const tid = newTaskId();
  const rid = newRepeatId();
  const backend = setupBackend();
  const task = createGoalTask(backend, '보고서', { target: 100, unit: '%' });
  const rep = createGoalRepeat(backend, '운동', { target: 30, unit: '분' });

  for (const bad of badValues) {
    assert.equal(isRecordValues(bad), false, 'isRecordValues rejects: ' + JSON.stringify(bad));
    const recOp = { id: task.id, opId: newOpId(), at: BASE_MS + 10, kind: 'record.put', base: task.seq, day: TODAY, percent: 20, rec_values: bad };
    const occOp = { id: rep.id, opId: newOpId(), at: BASE_MS + 10, kind: 'occ.put', base: 0, day: TODAY, value: { rec_values: bad } };
    assert.equal(isTuOp(recOp), false, 'wire rejects bad record.put');
    assert.equal(isTuOp(occOp), false, 'wire rejects bad occ.put');
    const r1 = applyOps(backend, [recOp as TuOp]);
    assert.equal(r1.ok ? (r1.value.results[0].result === 'rejected' && r1.value.results[0].reason === 'shape') : r1.reason === 'invalid', true, 'backend rejects bad record.put');
    const r2 = applyOps(backend, [occOp as TuOp]);
    assert.equal(r2.ok ? (r2.value.results[0].result === 'rejected' && r2.value.results[0].reason === 'shape') : r2.reason === 'invalid', true, 'backend rejects bad occ.put');
  }

  // undoOf + rec_values forbidden
  const undoWithNote = {
    id: tid, opId: newOpId(), at: BASE_MS, kind: 'record.put', base: 0, day: TODAY, percent: 0,
    undoOf: newOpId(), rec_values: { note: '안됨' },
  };
  assert.equal(isTuOp(undoWithNote), false, 'record.put forbids rec_values alongside undoOf');

  // cleanRecordText collapses line breaks/tabs/control chars and clips at 300 code points
  assert.equal(cleanRecordText('note', '  첫줄\n둘째\t셋째  '), '첫줄 둘째 셋째');
  assert.equal([...cleanRecordText('note', '가'.repeat(350))].length, 300);
  assert.equal(sameRecordValues(null, {}), true);
  assert.equal(sameRecordValues({ note: 'a' }, { note: 'a' }), true);
  assert.equal(sameRecordValues({ note: 'a' }, { note: 'b' }), false);
});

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

test('4. Backend round-trip: record.put & occ.put note-only, combined single-op, undo, move-undo tombstone, and concurrent textMarks conflict', () => {
  const backend = setupBackend();
  // 4a. Normal % task: percent change + note in ONE op, then note-only edit, then undo
  const pctTask = createGoalTask(backend, '보고서 작성', { target: 100, unit: '%' });
  const op1Id = newOpId();
  let res = applyOps(backend, [{
    id: pctTask.id, opId: op1Id, at: BASE_MS + 10, kind: 'record.put',
    base: pctTask.seq, day: TODAY, percent: 60, rec_values: { note: '1장 초안 완성' },
  }]);
  assert.equal(res.ok, true);
  let rows = pullAll(backend);
  let t = rows.tasks.find(x => x.id === pctTask.id)!;
  let rec = rows.dayRecords.find(r => r.task_id === pctTask.id && r.day === TODAY)!;
  assert.equal(t.percent, 60, '% task changing percent + note updates task.percent');
  assert.equal(t.status, 'open');
  assert.equal(rec.percent, 60);
  assert.equal(readRecordNote(rec), '1장 초안 완성');

  // Undo op1 reverts BOTH percent and note, and tombstones day row
  res = applyOps(backend, [{
    id: pctTask.id, opId: newOpId(), at: BASE_MS + 20, kind: 'record.put',
    base: t.seq, day: TODAY, percent: 0, undoOf: op1Id,
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === pctTask.id)!;
  rec = rows.dayRecords.find(r => r.task_id === pctTask.id && r.day === TODAY)!;
  assert.equal(t.percent, 0);
  assert.ok(rec.deleted_at, 'undo tombstones row created by op1 when rec_values cleared');
  assert.equal(readRecordNote(rec), null);

  // 4b. Normal goal task ended with 여기까지 (partial): note-only edit preserves status/done_on/done_kind
  const goalTask = createGoalTask(backend, '책 읽기', { target: 100, unit: '쪽' });
  res = applyOps(backend, [{
    id: goalTask.id, opId: newOpId(), at: BASE_MS + 30, kind: 'record.put',
    base: goalTask.seq, day: TODAY, percent: 40, amount: 40, end: 'partial',
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  let gt = rows.tasks.find(x => x.id === goalTask.id)!;
  assert.equal(gt.status, 'done');
  assert.equal(gt.done_on, TODAY);

  const noteOnlyId = newOpId();
  res = applyOps(backend, [{
    id: goalTask.id, opId: noteOnlyId, at: BASE_MS + 40, kind: 'record.put',
    base: gt.seq, day: TODAY, percent: gt.percent, rec_values: { note: '2장까지 요약' },
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  gt = rows.tasks.find(x => x.id === goalTask.id)!;
  const gRec = rows.dayRecords.find(r => r.task_id === goalTask.id && r.day === TODAY)!;
  assert.equal(gt.status, 'done', 'note-only preserves done status');
  assert.equal(gt.done_on, TODAY, 'note-only preserves done_on');
  assert.equal(gRec.done_kind, 'partial', 'note-only preserves done_kind partial');
  assert.equal(gRec.amount, 40, 'note-only preserves amount');
  assert.equal(readRecordNote(gRec), '2장까지 요약');

  // 4c. Move-undo must NOT tombstone a day row that holds ext.rec_values
  const moveTask = createGoalTask(backend, '운동하기', { target: 30, unit: '분' });
  const moveOpId = newOpId();
  res = applyOps(backend, [{
    id: moveTask.id, opId: moveOpId, at: BASE_MS + 50, kind: 'task.move',
    base: moveTask.seq, today: TODAY, to: { do_unit: 'day', do_date: '2026-11-27', do_time: null }, sort_key: 'J',
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  let mt = rows.tasks.find(x => x.id === moveTask.id)!;
  // Record note on TODAY after move
  res = applyOps(backend, [{
    id: moveTask.id, opId: newOpId(), at: BASE_MS + 60, kind: 'record.put',
    base: mt.seq, day: TODAY, percent: 0, rec_values: { note: '스트레칭만 함' },
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  mt = rows.tasks.find(x => x.id === moveTask.id)!;
  // Undo move -> row MUST stay alive because it holds rec_values
  res = applyOps(backend, [{
    id: moveTask.id, opId: newOpId(), at: BASE_MS + 70, kind: 'task.move',
    base: mt.seq, today: TODAY, to: { do_unit: 'day', do_date: TODAY, do_time: null }, sort_key: 'J', undoOf: moveOpId,
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  const movedRec = rows.dayRecords.find(r => r.task_id === moveTask.id && r.day === TODAY)!;
  assert.equal(movedRec.deleted_at, null, 'move-undo keeps day row holding rec_values');
  assert.equal(readRecordNote(movedRec), '스트레칭만 함');

  // 4d. Repeat occurrence: occ.put rec_values separate from memo + undo + concurrent textMarks conflict
  const rep = createGoalRepeat(backend, '영어 공부', { target: 30, unit: '분' }, '단어장 10개씩');
  const occOp1 = newOpId();
  res = applyOps(backend, [{
    id: rep.id, opId: occOp1, at: BASE_MS + 80, kind: 'occ.put',
    base: 0, day: TODAY, value: { amount: 20, percent: 66, rec_values: { note: '리스닝 파트2' } },
  }], DEV1);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  let occ = rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
  assert.equal(occ.memo, '단어장 10개씩', 'repeat guidance memo stays untouched');
  assert.equal(readRecordNote(occ), '리스닝 파트2');
  assert.equal(occ.amount, 20);

  // Concurrent stale rec_values edit from DEV2 with base=0 must be rejected ('exists')
  const staleRes = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 90, kind: 'occ.put',
    base: 0, day: TODAY, value: { rec_values: { note: '다른 기기 덮어쓰기' } },
  }], DEV2);
  assert.equal(staleRes.ok, true);
  if (staleRes.ok) assert.deepEqual(staleRes.value.results[0], { opId: staleRes.value.results[0].opId, result: 'rejected', reason: 'exists' });

  // Clearing rec_values with null removes ext.rec_values while keeping memo & amount
  res = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 100, kind: 'occ.put',
    base: occ.seq, day: TODAY, value: { rec_values: null },
  }], DEV1);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  occ = rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
  assert.equal(readRecordNote(occ), null);
  assert.equal(occ.memo, '단어장 10개씩');
  assert.equal(occ.amount, 20);
});

test('5. Gate PROGRESS_NOTES_WRITE=false vs true: creators, send-time stripping (outbox + meta.batch + store), and detach', async () => {
  const backend = setupBackend();
  const task = createGoalTask(backend, '물 마시기', { target: 8, unit: '잔' });
  const pctTask = createGoalTask(backend, '발표 준비', { target: 100, unit: '%' });
  const rep = createGoalRepeat(backend, '독서', { target: 30, unit: '분' });

  // 5a. record-model creators obey gate
  const gv = taskView(task, [], TODAY);
  assert.equal(taskRecordOp(task, task.seq, TODAY, gv, { kind: 'set', result: { amount: 0, done: false }, from: 0, base: task.seq, recValues: { note: '메모' } }, false), null);
  const gCombinedOff = taskRecordOp(task, task.seq, TODAY, gv, { kind: 'set', result: { amount: 2, done: false }, from: 0, base: task.seq, recValues: { note: '메모' } }, false)!;
  assert.equal(Object.hasOwn(gCombinedOff, 'rec_values'), false);
  const gCombinedOn = taskRecordOp(task, task.seq, TODAY, gv, { kind: 'set', result: { amount: 2, done: false }, from: 0, base: task.seq, recValues: { note: '메모' } }, true)!;
  assert.deepEqual((gCombinedOn as { rec_values?: unknown }).rec_values, { note: '메모' });

  const pv = taskView(pctTask, [], TODAY);
  assert.deepEqual(taskPercentOps(pctTask, pv, { amount: 0, done: false }, TODAY, pctTask.seq, { note: '초안' }, false), []);
  const pOn = taskPercentOps(pctTask, pv, { amount: 0, done: false }, TODAY, pctTask.seq, { note: '초안' }, true);
  assert.equal(pOn.length, 1);
  assert.deepEqual((pOn[0] as { rec_values?: unknown }).rec_values, { note: '초안' });

  const ov = occurrenceView(rep, undefined, 'day');
  assert.equal(occurrenceRecordOp(rep, undefined, TODAY, ov, { kind: 'set', result: { amount: 0, done: false }, from: 0, base: 0, recValues: { note: '메모' } }, TODAY, false), null);
  const oOn = occurrenceRecordOp(rep, undefined, TODAY, ov, { kind: 'set', result: { amount: 0, done: false }, from: 0, base: 0, recValues: { note: '메모' } }, TODAY, true)!;
  assert.deepEqual((oOn as { value: Record<string, unknown> }).value, { rec_values: { note: '메모' } });

  // 5b. buildOccurrenceEditOp strips rec_values when gate off
  const occEditOff = buildOccurrenceEditOp(rep, TODAY, { amount: 10, rec_values: { note: '숨김' } }, undefined, 0, false, false);
  assert.equal(Object.hasOwn(occEditOff.value, 'rec_values'), false);
  const occEditOn = buildOccurrenceEditOp(rep, TODAY, { amount: 10, rec_values: { note: '저장' } }, undefined, 0, false, true);
  assert.deepEqual(occEditOn.value.rec_values, { note: '저장' });

  // 5c. gateRecordOpForSend & gateRecordCommandOpsForSend
  const noteOnlyRecOp: TuOp = { id: task.id, opId: newOpId(), at: BASE_MS, kind: 'record.put', base: task.seq, day: TODAY, percent: 0, rec_values: { note: 'x' } };
  const combinedRecOp: TuOp = { id: task.id, opId: newOpId(), at: BASE_MS, kind: 'record.put', base: task.seq, day: TODAY, percent: 25, amount: 2, rec_values: { note: 'x' } };
  const noteOnlyOccOp: TuOp = { id: rep.id, opId: newOpId(), at: BASE_MS, kind: 'occ.put', base: 0, day: TODAY, value: { rec_values: { note: 'x' } } };
  const combinedOccOp: TuOp = { id: rep.id, opId: newOpId(), at: BASE_MS, kind: 'occ.put', base: 0, day: TODAY, value: { amount: 10, rec_values: { note: 'x' } } };

  assert.equal(gateRecordOpForSend(noteOnlyRecOp, false, task), null, 'note-only record.put on goal task dropped when gate off');
  assert.equal(gateRecordOpForSend(noteOnlyOccOp, false), null, 'note-only occ.put dropped when gate off');
  const strippedRec = gateRecordOpForSend(combinedRecOp, false, task)!;
  assert.equal(Object.hasOwn(strippedRec, 'rec_values'), false);
  assert.equal((strippedRec as { amount?: number }).amount, 2);
  const strippedOcc = gateRecordOpForSend(combinedOccOp, false)!;
  assert.equal(Object.hasOwn((strippedOcc as { value: Record<string, unknown> }).value, 'rec_values'), false);
  assert.equal((strippedOcc as { value: { amount?: number } }).value.amount, 10);
  assert.equal(gateRecordCommandOpsForSend([noteOnlyRecOp, noteOnlyOccOp], false, () => task).length, 0);

  // 5d. outbox.nextBatch strips rec_values from BOTH queued outbox AND persisted meta.batch when writeNotes=false
  const snap: Snapshot = {
    ...emptySnapshot(),
    meta: {
      ...emptySnapshot().meta,
      epoch: 1, cursor: 5, purgeFloor: 0, state: 'moved', deviceId: newDeviceId(),
      serial: 0, generation: 1, folderRedirects: {},
      batch: {
        schema: 'flowme-tu-batch/1', epoch: 1, deviceId: DEV1, batchId: newBatchId(), cursor: 5,
        commands: [{ cmdId: 'cmd-persisted', ops: [combinedRecOp, combinedOccOp] }],
      },
    },
    rows: new Map([[rowKey('task', task.id), { kind: 'task', id: task.id, value: task, local: null }]]),
    outbox: new Map([[1, { key: 1, cmdId: 'cmd-persisted', ops: [combinedRecOp, combinedOccOp], createdAt: BASE_MS, batchId: 'b' }]]),
    held: new Map(),
  };
  snap.outbox.get(1)!.batchId = snap.meta.batch!.batchId;
  const gatedBatch = nextBatch(snap, BASE_MS, false, false);
  assert.ok(gatedBatch);
  for (const op of gatedBatch.commands[0].ops) {
    assert.equal(JSON.stringify(op).includes('rec_values'), false, 'persisted meta.batch stripped at send time');
  }
  snap.meta.batch = null;
  snap.outbox.clear();
  enqueue(snap, [noteOnlyRecOp, noteOnlyOccOp], BASE_MS);
  assert.equal(nextBatch(snap, BASE_MS, false, false), null, 'note-only queued commands dropped when gate off');
  assert.equal(snap.outbox.size, 0);

  // 5e. End-to-end store with transport: gate off (default) strips rec_values; gate on sends rec_values
  const sentOff: TuRequest[] = [];
  const openInfo = backend.handle(OWNER, { kind: 'open' }) as TuOpenResult;
  assert.equal(openInfo.ok, true);
  if (!openInfo.ok) throw new Error('open failed');
  const mkMemStorage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
  };
  const storeOff = await createTuStore({
    owner: OWNER,
    database: memoryDatabase({ durable: true }),
    now: () => BASE_MS,
    autoSync: false,
    tabs: {},
    open: openInfo.value,
    storage: mkMemStorage(),
    wait: async () => {},
    transport: async req => { sentOff.push(req); return backend.handle(OWNER, req); },
  });
  try {
    await storeOff.flush();
    await storeOff.commitOps([combinedRecOp, combinedOccOp]);
    await storeOff.flush();
    const applyReqsOff = sentOff.filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply');
    assert.ok(applyReqsOff.length > 0);
    for (const r of applyReqsOff) {
      assert.equal(JSON.stringify(r.batch).includes('rec_values'), false, 'default store never sends rec_values');
    }
  } finally {
    storeOff.close();
  }

  // detachOps obeys gate
  const occWithNote: TuOccurrence = {
    repeat_id: rep.id, day: TODAY, status: 'open', percent: 50, amount: 15, time: null, done_on: null,
    title_snapshot: rep.title, done_item_ids: [], detached_task_id: null, memo: rep.memo,
    ext: { rec_values: { note: '오늘 15분 읽음' } }, at_ms: BASE_MS, device_id: DEV1, seq: 3,
    created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z', deleted_at: null,
  };
  const openInfo2 = backend.handle(OWNER, { kind: 'open' }) as TuOpenResult;
  assert.equal(openInfo2.ok, true);
  if (!openInfo2.ok) throw new Error('open failed');
  const sentOn: TuRequest[] = [];
  const storeOn = await createTuStore({
    owner: OWNER,
    database: memoryDatabase({ durable: true }),
    now: () => BASE_MS,
    autoSync: false,
    tabs: {},
    open: openInfo2.value,
    storage: mkMemStorage(),
    wait: async () => {},
    progressNotesWrite: true,
    transport: async req => { sentOn.push(req); return backend.handle(OWNER, req); },
  });
  try {
    await storeOn.flush();
    const dOff = detachOps(storeOn, rep, TODAY, { do_unit: 'day', do_date: TODAY, do_time: null }, occWithNote, false, false);
    assert.equal(JSON.stringify(dOff).includes('rec_values'), false, 'detachOps omits rec_values when gate off');
    const dOn = detachOps(storeOn, rep, TODAY, { do_unit: 'day', do_date: TODAY, do_time: null }, occWithNote, false, true);
    assert.equal(JSON.stringify(dOn).includes('오늘 15분 읽음'), true, 'detachOps carries rec_values when gate on');
    // Gate ON store sends rec_values through transport cleanly
    const onNoteOp: TuOp = { id: task.id, opId: newOpId(), at: BASE_MS + 120, kind: 'record.put', base: storeOn.getTask(task.id)!.seq, day: TODAY, percent: storeOn.getTask(task.id)!.percent, rec_values: { note: '게이트 ON 전송' } };
    await storeOn.commitOps([onNoteOp]);
    await storeOn.flush();
    const applyReqsOn = sentOn.filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply');
    assert.ok(applyReqsOn.some(r => JSON.stringify(r.batch).includes('게이트 ON 전송')), 'gate ON store sends rec_values');
    // setOccurrence strips rec_values when gate off
    await setOccurrence(storeOn, rep, TODAY, { amount: 25, rec_values: { note: '차단됨' } }, 0, false, false);
    const occAfterSetOff = storeOn.getOccurrences().find(o => o.repeat_id === rep.id && o.day === TODAY);
    assert.equal(readRecordNote(occAfterSetOff), null, 'setOccurrence drops rec_values when gate off');
  } finally {
    storeOn.close();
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

  // Folder history groups progress/goal tasks & repeats, leaves plain check as 1-line done row
  const hist = folderHistory({ folderId, tasks: [progTask, checkTask], repeats: [rep], occurrences: occs, dayRecords: recs, today: TODAY });
  const progCards = hist.filter(e => e.kind === 'progress');
  const doneRows = hist.filter(e => e.kind === 'done');
  assert.equal(progCards.length, 2);
  assert.equal(doneRows.length, 1);
  assert.equal(doneRows[0].kind === 'done' && doneRows[0].leadTitle, '우유 사기');
});

function extractFunctionsWithRanges(sql: string): Map<string, { body: string; startLine: number; endLine: number }> {
  const out = new Map<string, { body: string; startLine: number; endLine: number }>();
  const re = /create\s+(?:or\s+replace\s+)?function\s+flowme_private\.([a-z0-9_]+)\s*\([^)]*\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\2\s*;/gi;
  for (const m of sql.matchAll(re)) {
    const startLine = sql.slice(0, m.index!).split('\n').length;
    const endLine = sql.slice(0, m.index! + m[0].length).split('\n').length;
    out.set(m[1], { body: m[3], startLine, endLine });
  }
  return out;
}

const md5 = (src: string) => createHash('md5').update(src.replace(/\r/g, ''), 'utf8').digest('hex');

test('7. SQL migration, rollback, and verify files: exact production rollback bodies, BASE_CHANGED md5s, registry parity, no ALTER TABLE / DROP COLUMN / data deletion', () => {
  const root = path.resolve(__dirname, '../../../..');
  const migDir = path.join(root, 'supabase/migrations');
  const migSql = fs.readFileSync(path.join(migDir, '20261127090000_flowme_tu_record_notes_v1.sql'), 'utf8');
  const rbSql = fs.readFileSync(path.join(root, 'supabase/rollback/20261127090000_flowme_tu_record_notes_v1.sql'), 'utf8');
  const verSql = fs.readFileSync(path.join(root, 'supabase/operator/20261127090000_flowme_tu_record_notes_v1_verify.sql'), 'utf8');

  // Scan ALL pre-20261127090000 migrations in chronological order (including 20261126160000)
  const priorFiles = fs.readdirSync(migDir).filter(f => f.endsWith('.sql') && f < '20261127090000').sort();
  const prodLatest = new Map<string, { file: string; startLine: number; endLine: number; body: string; hash: string }>();
  for (const file of priorFiles) {
    const content = fs.readFileSync(path.join(migDir, file), 'utf8');
    for (const [name, info] of extractFunctionsWithRanges(content)) {
      prodLatest.set(name, { file, ...info, hash: md5(info.body) });
    }
  }

  const migFns = extractFunctionsWithRanges(migSql);
  const rbFns = extractFunctionsWithRanges(rbSql);

  const replaced = [
    'tu_operation_before_flow_v1',
    'tu_progress_stage2',
    'tu_move_effect_internal_v1',
    'tu_dispatch_stage3',
  ];

  // Verify SQL registry keys & limits match RECORD_KEYS
  const recValFn = migFns.get('tu_record_values_valid_v1')?.body;
  assert.ok(recValFn, 'tu_record_values_valid_v1 defined');
  const sqlKeys = [...recValFn.matchAll(/\('([a-z_]+)',\s*'text',\s*(\d+),\s*(\d+),\s*(true|false)\)/g)]
    .map(m => [m[1], Number(m[2]), Number(m[3]), m[4] === 'true']);
  assert.deepEqual(
    sqlKeys,
    Object.entries(RECORD_KEYS).map(([k, s]) => [k, s.min, s.max, s.singleLine !== false]),
    'SQL tu_record_values_valid_v1 registry matches TS RECORD_KEYS exactly',
  );

  // Security & safety assertions: NO ALTER TABLE, NO DROP COLUMN, NO data DELETE/UPDATE on rollback, revoke all on helper
  const stripSqlComments = (sql: string) => sql.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(stripSqlComments(migSql), /\balter\s+table\b/i, 'migration adds NO new columns (uses ext.rec_values)');
  assert.match(migSql, /revoke all on function flowme_private\.tu_record_values_valid_v1\(jsonb\) from public, anon, authenticated, service_role;/i);
  assert.doesNotMatch(stripSqlComments(rbSql), /\bdrop\s+column\b/i, 'rollback must NEVER drop any column');
  assert.doesNotMatch(stripSqlComments(rbSql), /\bdelete\s+from\b/i, 'rollback must NEVER delete user data');
  assert.doesNotMatch(stripSqlComments(rbSql), /\btruncate\b/i, 'rollback must NEVER truncate user data');
  assert.match(rbSql, /되돌리기 기간 중 메모 되돌리기는 메모를 복원하지 않을 수 있음\(재적용 후 수동 확인\)/, 'rollback header documents accepted P1-3 rollback-period undo note');
  const rbDrops = [...rbSql.matchAll(/drop\s+function\s+if\s+exists\s+flowme_private\.([a-z0-9_]+)\s*\([^)]*\)\s*;/gi)].map(m => m[1]);
  assert.deepEqual(rbDrops, ['tu_record_values_valid_v1'], 'rollback drops ONLY tu_record_values_valid_v1');

  // Verify r2 & r3 SQL invariants (dedicated note-only shape without percent, separate ext.noteVer {s,d,t}, untouched value metadata, C1 control char parity)
  const opBeforeSql = migFns.get('tu_operation_before_flow_v1')!.body;
  const progSql = migFns.get('tu_progress_stage2')!.body;
  const dispSql = migFns.get('tu_dispatch_stage3')!.body;
  assert.match(opBeforeSql, /when 'record\.put' then required:=required\|\|array\['base','day'\]; optional:=array\['percent','undoOf','amount','add','started','end','rec_values'\];/, 'tu_operation_before_flow_v1 accepts note-only record.put without percent');
  assert.match(recValFn, /U&'\[\\0001-\\001F\\007F-\\009F\]'/, 'tu_record_values_valid_v1 rejects C0/DEL/C1 locale-independently');
  assert.match(progSql, /pure_note_shape/, 'tu_progress_stage2 recognizes dedicated note-only shape without percent');
  assert.match(progSql, /noteVer/, 'tu_progress_stage2 tracks ext.noteVer separately');
  assert.match(progSql, /note_stale/, 'tu_progress_stage2 judges note staleness separately');
  assert.match(progSql, /if not note_only and not undo_note_only then/, 'tu_progress_stage2 never updates task on note-only write/undo');
  assert.match(progSql, /if writes_ending and done_values->>'status'<>'done' then kind:=null; end if;/, 'tu_progress_stage2 clears done_kind only when writes_ending');
  assert.match(dispSql, /noteVer/, 'tu_dispatch_stage3 tracks ext.noteVer separately');
  assert.match(dispSql, /occ_note_only/, 'tu_dispatch_stage3 preserves at_ms/device_id/recVer on note-only occ.put');
  assert.match(dispSql, /apply_rec_values/, 'tu_dispatch_stage3 judges rec_values separately on additive occ.put');
  assert.match(dispSql, /amount_changed/, 'tu_dispatch_stage3 avoids recomputing done_kind on note-only/unchanged-amount occ.put');

  // Verify EVERY replaced function's rollback body matches the exact production body byte-for-byte (CR-stripped)
  const summary: Record<string, { file: string; lines: string; prod: string; next: string; rb: string }> = {};
  for (const name of replaced) {
    const prod = prodLatest.get(name);
    assert.ok(prod, 'missing production definition before 20261127090000: ' + name);
    assert.ok(migFns.has(name), 'missing in 20261127090000: ' + name);
    assert.ok(rbFns.has(name), 'missing in rollback: ' + name);
    const oldHash = prod.hash;
    const newHash = md5(migFns.get(name)!.body);
    const rbHash = md5(rbFns.get(name)!.body);
    summary[name] = { file: prod.file, lines: `L${prod.startLine}-L${prod.endLine}`, prod: oldHash, next: newHash, rb: rbHash };
    assert.equal(rbHash, oldHash, `rollback body must match exact production body for ${name}`);
    assert.notEqual(oldHash, newHash, `migration actually changes ${name}`);
  }

  const missing: string[] = [];
  for (const name of replaced) {
    const { prod: oldHash, next: newHash } = summary[name];
    for (const h of [oldHash, newHash]) {
      if (!migSql.includes(h)) missing.push(`mig:${name}:${h}`);
      if (!rbSql.includes(h)) missing.push(`rb:${name}:${h}`);
    }
    if (!verSql.includes(oldHash) || !verSql.includes(newHash)) missing.push(`ver:${name}`);
  }
  assert.deepEqual(missing, [], 'MD5_SUMMARY=' + JSON.stringify(summary));
});

test('8. r2 P1-1: stale numeric add keeps newer stored note (kept-other for note field) and still applies add on both record.put and occ.put', () => {
  const backend = setupBackend();

  // 8a. record.put exact Codex QA repro: DEV2 saves amount=10 + "new note"; stale DEV1 sends add=2 + "stale note"
  const task = createGoalTask(backend, '독서', { target: 100, unit: '쪽' });
  let res = applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'record.put',
    base: task.seq, day: TODAY, percent: 10, amount: 10, rec_values: { note: 'new note' },
  }], DEV2);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');

  // Stale add with earlier timestamp + stale note
  res = applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 1000, kind: 'record.put',
    base: 0, day: TODAY, percent: 12, add: 2, rec_values: { note: 'stale note' },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  let rows = pullAll(backend);
  let rec = rows.dayRecords.find(r => r.task_id === task.id && r.day === TODAY)!;
  assert.equal(rec.amount, 12, 'add still applies over stale base');
  assert.equal(readRecordNote(rec), 'new note', 'newer stored note is preserved (not overwritten by stale add)');

  // Stale add even with later wall-clock timestamp (clock skew) or null clear still keeps stored note
  res = applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 9000, kind: 'record.put',
    base: 0, day: TODAY, percent: 14, add: 2, rec_values: { note: 'clock skew stale' },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  res = applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 9500, kind: 'record.put',
    base: 0, day: TODAY, percent: 16, add: 2, rec_values: null,
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rows = pullAll(backend);
  rec = rows.dayRecords.find(r => r.task_id === task.id && r.day === TODAY)!;
  assert.equal(rec.amount, 16);
  assert.equal(readRecordNote(rec), 'new note', 'stale add/clear never overwrites or clears newer note');

  // Stale note-only write from DEV1 returns kept-other and keeps stored note
  res = applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 9600, kind: 'record.put',
    base: 0, day: TODAY, percent: 16, rec_values: { note: 'stale note-only' },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'kept-other');
  assert.equal(readRecordNote(pullAll(backend).dayRecords.find(r => r.task_id === task.id && r.day === TODAY)!), 'new note');

  // Current base add + note updates BOTH amount and note
  const curSeq = pullAll(backend).dayRecords.find(r => r.task_id === task.id && r.day === TODAY)!.seq;
  res = applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 9700, kind: 'record.put',
    base: curSeq, day: TODAY, percent: 19, add: 3, rec_values: { note: 'current note' },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rec = pullAll(backend).dayRecords.find(r => r.task_id === task.id && r.day === TODAY)!;
  assert.equal(rec.amount, 19);
  assert.equal(readRecordNote(rec), 'current note');

  // 8b. Field independence on record.put: DEV2 wrote ONLY amount=10 (no note); DEV1 stale base=0 sends add=2 + note -> BOTH apply
  const taskNoNote = createGoalTask(backend, '운동', { target: 60, unit: '분' });
  res = applyOps(backend, [{
    id: taskNoNote.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'record.put',
    base: taskNoNote.seq, day: TODAY, percent: 16, amount: 10,
  }], DEV2);
  assert.equal(res.ok, true);
  res = applyOps(backend, [{
    id: taskNoNote.id, opId: newOpId(), at: BASE_MS + 1000, kind: 'record.put',
    base: 0, day: TODAY, percent: 20, add: 2, rec_values: { note: 'A note on value-only' },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rec = pullAll(backend).dayRecords.find(r => r.task_id === taskNoNote.id && r.day === TODAY)!;
  assert.equal(rec.amount, 12);
  assert.equal(readRecordNote(rec), 'A note on value-only', 'base is current for note when peer only wrote amount');

  // Reverse independence: DEV2 wrote ONLY note (no value); DEV1 with base=0 and earlier timestamp writes amount=15 -> BOTH preserved
  const taskNoteFirst = createGoalTask(backend, '공부', { target: 60, unit: '분' });
  res = applyOps(backend, [{
    id: taskNoteFirst.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'record.put',
    base: taskNoteFirst.seq, day: TODAY, percent: 0, rec_values: { note: 'B note first' },
  }], DEV2);
  assert.equal(res.ok, true);
  res = applyOps(backend, [{
    id: taskNoteFirst.id, opId: newOpId(), at: BASE_MS + 1000, kind: 'record.put',
    base: 0, day: TODAY, percent: 25, amount: 15,
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rec = pullAll(backend).dayRecords.find(r => r.task_id === taskNoteFirst.id && r.day === TODAY)!;
  assert.equal(rec.amount, 15, 'note-only write never makes a concurrent value write stale');
  assert.equal(readRecordNote(rec), 'B note first', 'value write without rec_values preserves stored note');

  // 8c. occ.put P1-1: DEV2 saves amount=10 + "new occ note"; stale DEV1 sends add=2 + "stale occ note" -> add applies, note kept
  const rep = createGoalRepeat(backend, '매일 독서', { target: 30, unit: '쪽' });
  res = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'occ.put',
    base: 0, day: TODAY, value: { amount: 10, rec_values: { note: 'new occ note' } },
  }], DEV2);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');

  res = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 1000, kind: 'occ.put',
    base: 0, day: TODAY, add: 2, value: { percent: 40, rec_values: { note: 'stale occ note' } },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied', 'additive occ.put with stale note still applies add');
  let occ = pullAll(backend).occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
  assert.equal(occ.amount, 12, 'occ.put add lands over stale base');
  assert.equal(readRecordNote(occ), 'new occ note', 'occ.put keeps newer stored note when base is stale for note');

  // Non-additive record.put with later clock but stale base for note: value applies, stored note preserved
  const taskLww = createGoalTask(backend, '번역', { target: 100, unit: '쪽' });
  res = applyOps(backend, [{
    id: taskLww.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'record.put',
    base: taskLww.seq, day: TODAY, percent: 10, amount: 10, rec_values: { note: 'B latest note' },
  }], DEV2);
  assert.equal(res.ok, true);
  res = applyOps(backend, [{
    id: taskLww.id, opId: newOpId(), at: BASE_MS + 5000, kind: 'record.put',
    base: 0, day: TODAY, percent: 25, amount: 25, rec_values: { note: 'A stale note' },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rec = pullAll(backend).dayRecords.find(r => r.task_id === taskLww.id && r.day === TODAY)!;
  assert.equal(rec.amount, 25);
  assert.equal(readRecordNote(rec), 'B latest note', 'stale base for note never overwrites newer stored note');

  // Stale add + null clear with later timestamp (clock skew) still keeps stored note
  res = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 9000, kind: 'occ.put',
    base: 0, day: TODAY, add: 3, value: { rec_values: null },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  occ = pullAll(backend).occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
  assert.equal(occ.amount, 15);
  assert.equal(readRecordNote(occ), 'new occ note', 'stale occ.put add + null clear keeps stored note');

  // Non-additive stale note-only occ.put still rejects with exists
  res = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 3000, kind: 'occ.put',
    base: 0, day: TODAY, value: { rec_values: { note: 'stale occ note-only' } },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.deepEqual(res.value.results[0], { opId: res.value.results[0].opId, result: 'rejected', reason: 'exists' });
  assert.equal(readRecordNote(pullAll(backend).occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!), 'new occ note');

  // occ.put field independence: DEV2 wrote ONLY amount=10 (no note); DEV1 stale base=0 sends add=2 + note -> BOTH apply
  const repNoNote = createGoalRepeat(backend, '매일 걷기', { target: 30, unit: '분' });
  res = applyOps(backend, [{
    id: repNoNote.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'occ.put',
    base: 0, day: TODAY, value: { amount: 10 },
  }], DEV2);
  assert.equal(res.ok, true);
  res = applyOps(backend, [{
    id: repNoNote.id, opId: newOpId(), at: BASE_MS + 1000, kind: 'occ.put',
    base: 0, day: TODAY, add: 2, value: { rec_values: { note: 'A occ note' } },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  occ = pullAll(backend).occurrences!.find(o => o.repeat_id === repNoNote.id && o.day === TODAY)!;
  assert.equal(occ.amount, 12);
  assert.equal(readRecordNote(occ), 'A occ note');
});

test('9. r2 P1-2: note-only edit (or note + unchanged value) on a past record preserves done_kind and end state', () => {
  const backend = setupBackend();
  const YESTERDAY = '2026-11-25';

  // 9a. Exact Codex QA repro on goal task: Nov 25 amount=10 + end=partial, Nov 26 end=open, then Nov 25 note-only
  const task = createGoalTask(backend, '책 읽기', { target: 100, unit: '쪽' });
  let res = applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 10, kind: 'record.put',
    base: task.seq, day: YESTERDAY, percent: 10, amount: 10, end: 'partial',
  }]);
  assert.equal(res.ok, true);
  let rows = pullAll(backend);
  let t = rows.tasks.find(x => x.id === task.id)!;
  assert.equal(t.status, 'done');
  assert.equal(rows.dayRecords.find(r => r.task_id === task.id && r.day === YESTERDAY)!.done_kind, 'partial');

  // Reopen on Nov 26
  res = applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 20, kind: 'record.put',
    base: t.seq, day: TODAY, percent: 10, end: 'open',
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === task.id)!;
  assert.equal(t.status, 'open');

  // Note-only edit on Nov 25 -> MUST keep done_kind='partial' and amount=10 and task.status='open'
  const noteOp1 = newOpId();
  res = applyOps(backend, [{
    id: task.id, opId: noteOp1, at: BASE_MS + 30, kind: 'record.put',
    base: t.seq, day: YESTERDAY, percent: t.percent, rec_values: { note: 'historical annotation' },
  }]);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === task.id)!;
  let pastRec = rows.dayRecords.find(r => r.task_id === task.id && r.day === YESTERDAY)!;
  assert.equal(t.status, 'open', 'note-only edit on past day leaves task.status untouched');
  assert.equal(pastRec.amount, 10);
  assert.equal(pastRec.done_kind, 'partial', 'P1-2: note-only edit on past record MUST preserve done_kind=partial');
  assert.equal(readRecordNote(pastRec), 'historical annotation');

  // Note + unchanged amount=10 (without end) on Nov 25 -> STILL preserves done_kind='partial'
  const noteOp2 = newOpId();
  res = applyOps(backend, [{
    id: task.id, opId: noteOp2, at: BASE_MS + 40, kind: 'record.put',
    base: t.seq, day: YESTERDAY, percent: t.percent, amount: 10, rec_values: { note: 'historical annotation 2' },
  }]);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === task.id)!;
  pastRec = rows.dayRecords.find(r => r.task_id === task.id && r.day === YESTERDAY)!;
  assert.equal(t.status, 'open');
  assert.equal(pastRec.amount, 10);
  assert.equal(pastRec.done_kind, 'partial', 'note + unchanged amount MUST preserve done_kind=partial');
  assert.equal(readRecordNote(pastRec), 'historical annotation 2');

  // Undo noteOp2 restores prior note while keeping done_kind='partial' and task.status='open'
  res = applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 50, kind: 'record.put',
    base: t.seq, day: YESTERDAY, percent: t.percent, undoOf: noteOp2,
  }]);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  rows = pullAll(backend);
  pastRec = rows.dayRecords.find(r => r.task_id === task.id && r.day === YESTERDAY)!;
  assert.equal(pastRec.done_kind, 'partial');
  assert.equal(readRecordNote(pastRec), 'historical annotation');

  // 9b. % task: Nov 25 partial at 40%, note-only via taskPercentOps preserves done+partial;
  // then Nov 26 reopen at 60%, then Nov 25 note-only & unchanged amount+note preserve done_kind='partial'
  const pctTask = createGoalTask(backend, '보고서', { target: 100, unit: '%' });
  res = applyOps(backend, [{
    id: pctTask.id, opId: newOpId(), at: BASE_MS + 60, kind: 'record.put',
    base: pctTask.seq, day: YESTERDAY, percent: 40, amount: 40, end: 'partial',
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === pctTask.id)!;
  const pctRecs = rows.dayRecords.filter(r => r.task_id === pctTask.id);
  const pctView = taskView(t, pctRecs, YESTERDAY);
  const pctNoteOps = taskPercentOps(t, pctView, { amount: 40, done: true }, YESTERDAY, t.seq, { note: '부분 완료 메모' }, true);
  assert.equal(pctNoteOps.length, 1);
  res = applyOps(backend, pctNoteOps);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === pctTask.id)!;
  pastRec = rows.dayRecords.find(r => r.task_id === pctTask.id && r.day === YESTERDAY)!;
  assert.equal(t.status, 'done', 'note-only edit on partial % task keeps done status');
  assert.equal(pastRec.done_kind, 'partial', 'note-only edit on partial % task keeps done_kind=partial');
  assert.equal(readRecordNote(pastRec), '부분 완료 메모');

  res = applyOps(backend, [{
    id: pctTask.id, opId: newOpId(), at: BASE_MS + 70, kind: 'record.put',
    base: t.seq, day: TODAY, percent: 60, end: 'open',
  }]);
  assert.equal(res.ok, true);
  t = pullAll(backend).tasks.find(x => x.id === pctTask.id)!;
  res = applyOps(backend, [{
    id: pctTask.id, opId: newOpId(), at: BASE_MS + 80, kind: 'record.put',
    base: t.seq, day: YESTERDAY, percent: t.percent, rec_values: { note: '과거 진행률 메모' },
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === pctTask.id)!;
  pastRec = rows.dayRecords.find(r => r.task_id === pctTask.id && r.day === YESTERDAY)!;
  assert.equal(t.status, 'open');
  assert.equal(t.percent, 60);
  assert.equal(pastRec.done_kind, 'partial', '% task past note-only edit preserves done_kind=partial');
  assert.equal(pastRec.amount, 40);
  assert.equal(readRecordNote(pastRec), '과거 진행률 메모');

  // Unchanged amount + note on reopened % task's past partial record also preserves done_kind='partial'
  res = applyOps(backend, [{
    id: pctTask.id, opId: newOpId(), at: BASE_MS + 85, kind: 'record.put',
    base: t.seq, day: YESTERDAY, percent: 40, amount: 40, rec_values: { note: '과거 진행률 메모 2' },
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === pctTask.id)!;
  pastRec = rows.dayRecords.find(r => r.task_id === pctTask.id && r.day === YESTERDAY)!;
  assert.equal(t.status, 'open');
  assert.equal(t.percent, 60);
  assert.equal(pastRec.done_kind, 'partial', '% task past unchanged-amount+note edit preserves done_kind=partial');
  assert.equal(pastRec.amount, 40);
  assert.equal(readRecordNote(pastRec), '과거 진행률 메모 2');

  // % task currently ended partial at 40%: note-only op generated by taskPercentOps preserves done/100%/partial
  const pctPartTask = createGoalTask(backend, '요약', { target: 100, unit: '%' });
  res = applyOps(backend, [{
    id: pctPartTask.id, opId: newOpId(), at: BASE_MS + 84, kind: 'record.put',
    base: pctPartTask.seq, day: TODAY, percent: 40, amount: 40, end: 'partial',
  }]);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === pctPartTask.id)!;
  const pctPartView = taskView(t, rows.dayRecords.filter(r => r.task_id === pctPartTask.id), TODAY);
  const noteOpsFromSheet = taskPercentOps(t, pctPartView, { amount: 40, done: true }, TODAY, t.seq, { note: '여기까지 메모' }, true);
  assert.equal(noteOpsFromSheet.length, 1);
  res = applyOps(backend, noteOpsFromSheet);
  assert.equal(res.ok, true);
  rows = pullAll(backend);
  t = rows.tasks.find(x => x.id === pctPartTask.id)!;
  const partRec = rows.dayRecords.find(r => r.task_id === pctPartTask.id && r.day === TODAY)!;
  assert.equal(t.status, 'done', 'note-only edit via taskPercentOps on partial % task keeps status=done');
  assert.equal(t.percent, 100);
  assert.equal(partRec.done_kind, 'partial', 'note-only edit via taskPercentOps keeps done_kind=partial');
  assert.equal(readRecordNote(partRec), '여기까지 메모');

  // 9c. occ.put: occurrence ended partial keeps done_kind='partial' on note-only and note + unchanged amount
  const rep = createGoalRepeat(backend, '필사', { target: 20, unit: '쪽' });
  res = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 90, kind: 'occ.put',
    base: 0, day: YESTERDAY, value: { amount: 10, status: 'done', done_kind: 'partial', done_on: YESTERDAY },
  }]);
  assert.equal(res.ok, true);
  let occ = pullAll(backend).occurrences!.find(o => o.repeat_id === rep.id && o.day === YESTERDAY)!;
  assert.equal(occ.done_kind, 'partial');

  res = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 100, kind: 'occ.put',
    base: occ.seq, day: YESTERDAY, value: { rec_values: { note: '회차 과거 메모' } },
  }]);
  assert.equal(res.ok, true);
  occ = pullAll(backend).occurrences!.find(o => o.repeat_id === rep.id && o.day === YESTERDAY)!;
  assert.equal(occ.status, 'done');
  assert.equal(occ.done_kind, 'partial');
  assert.equal(readRecordNote(occ), '회차 과거 메모');

  res = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 110, kind: 'occ.put',
    base: occ.seq, day: YESTERDAY, value: { amount: 10, rec_values: { note: '회차 과거 메모 2' } },
  }]);
  assert.equal(res.ok, true);
  occ = pullAll(backend).occurrences!.find(o => o.repeat_id === rep.id && o.day === YESTERDAY)!;
  assert.equal(occ.status, 'done');
  assert.equal(occ.done_kind, 'partial');
  assert.equal(occ.amount, 10);
  assert.equal(readRecordNote(occ), '회차 과거 메모 2');
});

test('10. r2 P1: gate-off memo-only record.put/occ.put on 40% 여기까지 partial is dropped in outbox, persisted meta.batch, and end-to-end store flush', async () => {
  const backend = setupBackend();
  const pctTask = createGoalTask(backend, '부분 완료 할 일', { target: 100, unit: '%' });
  const rep = createGoalRepeat(backend, '부분 완료 반복', { target: 100, unit: '%' });

  // End both task and repeat occurrence as 40% 여기까지 (partial)
  const resTaskPart = applyOps(backend, [{
    id: pctTask.id, opId: newOpId(), at: BASE_MS + 10, kind: 'record.put',
    base: pctTask.seq, day: TODAY, percent: 40, amount: 40, end: 'partial',
  }]);
  assert.equal(resTaskPart.ok, true);
  const resRepPart = applyOps(backend, [{
    id: rep.id, opId: newOpId(), at: BASE_MS + 15, kind: 'occ.put',
    base: 0, day: TODAY, value: { status: 'done', done_kind: 'partial', done_on: TODAY, amount: 40, percent: 100 },
  }]);
  assert.equal(resRepPart.ok, true);

  const rows = pullAll(backend);
  const doneTask = rows.tasks.find(t => t.id === pctTask.id)!;
  const doneRec = rows.dayRecords.find(r => r.task_id === pctTask.id && r.day === TODAY)!;
  const doneOcc = rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
  assert.equal(doneTask.status, 'done');
  assert.equal(doneTask.percent, 100);
  assert.equal(doneRec.done_kind, 'partial');
  assert.equal(doneRec.amount, 40);
  assert.equal(doneOcc.status, 'done');
  assert.equal(doneOcc.done_kind, 'partial');

  // Queued memo-only ops carrying screen value 40% (no end/add/started)
  const memoOnlyRec40: TuOp = {
    id: doneTask.id, opId: newOpId(), at: BASE_MS + 20, kind: 'record.put',
    base: doneTask.seq, day: TODAY, percent: 40, rec_values: { note: '부분 완료 메모' },
  };
  const memoOnlyRecAmt40: TuOp = {
    id: doneTask.id, opId: newOpId(), at: BASE_MS + 21, kind: 'record.put',
    base: doneTask.seq, day: TODAY, percent: 40, amount: 40, rec_values: { note: '부분 완료 메모 2' },
  };
  const memoOnlyOcc40: TuOp = {
    id: rep.id, opId: newOpId(), at: BASE_MS + 22, kind: 'occ.put',
    base: doneOcc.seq, day: TODAY, value: { amount: 40, percent: 40, rec_values: { note: '반복 부분 완료 메모' } },
  };

  // 10a. Direct gateRecordOpForSend drops all three
  assert.equal(gateRecordOpForSend(memoOnlyRec40, false, doneTask, { dayRecords: [doneRec] }), null);
  assert.equal(gateRecordOpForSend(memoOnlyRecAmt40, false, doneTask, { dayRecords: [doneRec] }), null);
  assert.equal(gateRecordOpForSend(memoOnlyOcc40, false, undefined, { occurrence: doneOcc }), null);

  // 10b. Fresh outbox drops memo-only commands completely
  const snap: Snapshot = {
    ...emptySnapshot(),
    meta: {
      ...emptySnapshot().meta,
      epoch: 1, cursor: doneTask.seq, purgeFloor: 0, state: 'moved', deviceId: newDeviceId(),
      serial: 0, generation: 1, folderRedirects: {},
    },
    rows: new Map([
      [rowKey('task', doneTask.id), { kind: 'task', id: doneTask.id, value: doneTask, local: null }],
      [rowKey('record', doneTask.id + '|' + TODAY), { kind: 'record', id: doneTask.id + '|' + TODAY, value: doneRec, local: null }],
      [rowKey('occurrence', occurrenceKey(rep.id, TODAY)), { kind: 'occurrence', id: occurrenceKey(rep.id, TODAY), value: doneOcc, local: null }],
    ]),
  };
  enqueue(snap, [memoOnlyRec40], BASE_MS + 20);
  enqueue(snap, [memoOnlyRecAmt40], BASE_MS + 21);
  enqueue(snap, [memoOnlyOcc40], BASE_MS + 22);
  assert.equal(nextBatch(snap, BASE_MS + 30, false, false), null, 'fresh outbox drops memo-only commands on partial task/occ');
  assert.equal(snap.outbox.size, 0);

  // 10c. Persisted meta.batch drops memo-only commands completely and clears meta.batch
  const persistedBatchId = newBatchId();
  snap.meta.batch = {
    schema: 'flowme-tu-batch/1',
    epoch: 1,
    deviceId: DEV1,
    batchId: persistedBatchId,
    cursor: doneTask.seq,
    commands: [
      { cmdId: 'cmd-p1', ops: [memoOnlyRec40] },
      { cmdId: 'cmd-p2', ops: [memoOnlyOcc40] },
    ],
  };
  snap.outbox.set(1, { key: 1, cmdId: 'cmd-p1', ops: [memoOnlyRec40], createdAt: BASE_MS + 20, batchId: persistedBatchId });
  snap.outbox.set(2, { key: 2, cmdId: 'cmd-p2', ops: [memoOnlyOcc40], createdAt: BASE_MS + 22, batchId: persistedBatchId });
  assert.equal(nextBatch(snap, BASE_MS + 40, false, false), null, 'persisted meta.batch drops memo-only commands on partial task/occ');
  assert.equal(snap.meta.batch, null);
  assert.equal(snap.outbox.size, 0);

  // 10d. End-to-end store flush with gate OFF sends ZERO apply requests and preserves done + partial on server
  const openInfo = backend.handle(OWNER, { kind: 'open' }) as TuOpenResult;
  assert.equal(openInfo.ok, true);
  if (!openInfo.ok) throw new Error('open failed');
  const sent: TuRequest[] = [];
  const mem = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER,
    database: memoryDatabase({ durable: true }),
    now: () => BASE_MS + 50,
    autoSync: false,
    tabs: {},
    open: openInfo.value,
    storage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    },
    wait: async () => {},
    transport: async req => { sent.push(req); return backend.handle(OWNER, req); },
  });
  try {
    await store.flush();
    sent.length = 0;
    await store.commitOps([memoOnlyRec40]);
    await store.flush();
    const applyReqs = sent.filter(r => r.kind === 'apply');
    assert.equal(applyReqs.length, 0, 'gate-off memo-only queued command never sends apply');
    const afterRows = pullAll(backend);
    const afterTask = afterRows.tasks.find(t => t.id === pctTask.id)!;
    const afterRec = afterRows.dayRecords.find(r => r.task_id === pctTask.id && r.day === TODAY)!;
    assert.equal(afterTask.status, 'done', 'partial task remains done');
    assert.equal(afterTask.percent, 100);
    assert.equal(afterRec.done_kind, 'partial', 'partial done_kind preserved');
    assert.equal(afterRec.amount, 40);
  } finally {
    store.close();
  }
});

test('11. r3 P1-1 (SQL-mirror decide + memory backend + two-store sync): note-only edit sends only rec_values and never overwrites newer B 40%, 100% done, or end:full', async () => {
  // 11a. Dedicated note-only shape validation in wire
  const dummyTid = newTaskId();
  const pureNoteOp: TuOp = { id: dummyTid, opId: newOpId(), at: BASE_MS, kind: 'record.put', base: 2, day: TODAY, rec_values: { note: '메모만' } };
  assert.equal(isTuOp(pureNoteOp), true, 'wire accepts dedicated note-only record.put without percent');
  assert.equal(isTuOp({ id: dummyTid, opId: newOpId(), at: BASE_MS, kind: 'record.put', base: 2, day: TODAY, rec_values: null }), true);
  assert.equal(isTuOp({ id: dummyTid, opId: newOpId(), at: BASE_MS, kind: 'record.put', base: 2, day: TODAY }), false, 'record.put without percent or rec_values rejected');
  assert.equal(isTuOp({ id: dummyTid, opId: newOpId(), at: BASE_MS, kind: 'record.put', base: 2, day: TODAY, amount: 10, rec_values: { note: 'x' } }), false, 'value record.put without percent rejected');
  assert.equal(isValidRecordValues({ note: 'line\u2028and\u2029ok' }), true, 'U+2028/U+2029 allowed');

  // 11b. Direct SQL-mirror decide(): note-only vs newer B 40% (later & earlier clocks) and vs B 100% done end:full
  for (const scenario of [
    { label: 'B 40% (A later clock)', bPct: 40, bEnd: undefined as 'full' | undefined, aAt: BASE_MS + 3000, expectStatus: 'open', expectPct: 40, expectDoneOn: null, expectKind: null },
    { label: 'B 40% (A earlier clock)', bPct: 40, bEnd: undefined as 'full' | undefined, aAt: BASE_MS + 1500, expectStatus: 'open', expectPct: 40, expectDoneOn: null, expectKind: null },
    { label: 'B 100% done end:full', bPct: 100, bEnd: 'full' as const, aAt: BASE_MS + 3000, expectStatus: 'done', expectPct: 100, expectDoneOn: TODAY, expectKind: 'full' },
  ]) {
    const taskB: TuTask = {
      id: newTaskId(), parent_id: null, folder_id: null, title: '보고서', sort_key: 'J',
      groups: { done: { s: 5, t: BASE_MS + 2000, d: DEV2 } }, ext: { recVer: 5 }, delete_batch: null,
      do_unit: 'day', do_date: TODAY, do_time: null, memo: null,
      status: scenario.expectStatus as TuTask['status'], percent: scenario.expectPct, done_on: scenario.expectDoneOn,
      due_date: null, wait_since: null, first_date: TODAY, postpone_count: 0, moved_by_hand: false,
      notify_off: false, repeat_from: null, origin: null, own_values: { goal: { target: 100, unit: '%' } }, seq: 5,
      created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z', deleted_at: null,
    };
    const recB: TuDayRecord = {
      task_id: taskB.id, day: TODAY, percent: scenario.expectPct, amount: null, started_at: null,
      done_kind: scenario.expectKind as TuDayRecord['done_kind'], moved_to: null, moved_unit: null, late_days: null,
      memo: null, do_time: null, done_subtask_ids: null, source: 'user', ext: { recVer: 5 },
      at_ms: BASE_MS + 2000, device_id: DEV2, deleted_at: null, seq: 5,
      created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z',
    };
    const noteOp: TuOp = {
      id: taskB.id, opId: newOpId(), at: scenario.aAt, kind: 'record.put',
      base: 2, day: TODAY, rec_values: { note: 'annotation only' },
    };
    const d = decide(taskB, noteOp, DEV1, scenario.aAt + 100, null, {
      seq: 6, getRecord: () => recB, getRecords: () => [recB],
    });
    assert.equal(d.result, 'applied', `${scenario.label}: SQL-mirror decide applies note-only`);
    assert.equal(d.row, undefined, `${scenario.label}: note-only never mutates task row`);
    assert.ok(d.record);
    assert.equal(d.record.percent, scenario.expectPct);
    assert.equal(d.record.done_kind, scenario.expectKind);
    assert.equal(d.record.at_ms, BASE_MS + 2000, `${scenario.label}: value at_ms stays B's`);
    assert.equal(d.record.device_id, DEV2, `${scenario.label}: value device_id stays B's`);
    assert.equal(d.record.ext.recVer, 5, `${scenario.label}: value recVer stays B's`);
    assert.deepEqual(d.record.ext.rec_values, { note: 'annotation only' });
    assert.deepEqual(d.record.ext.noteVer, { s: 6, d: DEV1, t: scenario.aAt });
  }

  // 11c. Memory backend exact Codex sequences (note-percent-901, 902, 903) via taskPercentOps
  const backend = setupBackend(BASE_MS + 60_000);
  for (const tc of [
    { name: 'note-percent-901 (B 40%, A later)', bOp: { percent: 40 }, aAt: BASE_MS + 3000, expStatus: 'open', expPct: 40, expDoneOn: null, expKind: null },
    { name: 'note-percent-902 (B 100% end:full, A later)', bOp: { percent: 100, end: 'full' as const }, aAt: BASE_MS + 3000, expStatus: 'done', expPct: 100, expDoneOn: TODAY, expKind: 'full' },
    { name: 'note-percent-903 (B 40%, A earlier)', bOp: { percent: 40 }, aAt: BASE_MS + 1500, expStatus: 'open', expPct: 40, expDoneOn: null, expKind: null },
  ]) {
    const task = createGoalTask(backend, tc.name, { target: 100, unit: '%' });
    let res = applyOps(backend, [{
      id: task.id, opId: newOpId(), at: BASE_MS + 1000, kind: 'record.put',
      base: task.seq, day: TODAY, percent: 20,
    }], DEV1);
    assert.equal(res.ok, true);
    const snapRows = pullAll(backend);
    const taskA = snapRows.tasks.find(t => t.id === task.id)!;
    const recsA = snapRows.dayRecords.filter(r => r.task_id === task.id);
    const viewA = taskView(taskA, recsA, TODAY);

    // Device B saves newer value (40% or 100% done end:full)
    res = applyOps(backend, [{
      id: task.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'record.put',
      base: taskA.seq, day: TODAY, ...tc.bOp,
    }], DEV2);
    assert.equal(res.ok, true);
    const afterB = pullAll(backend);
    const taskAfterB = afterB.tasks.find(t => t.id === task.id)!;
    const recAfterB = afterB.dayRecords.find(r => r.task_id === task.id && r.day === TODAY)!;

    // Device A edits ONLY the note via taskPercentOps (with stale viewA & base taskA.seq)
    const built = taskPercentOps(taskA, viewA, { amount: 20, done: false }, TODAY, taskA.seq, { note: 'annotation only' }, true);
    assert.equal(built.length, 1);
    const noteOp = { ...built[0], at: tc.aAt };
    assert.equal(Object.hasOwn(noteOp, 'percent'), false, `${tc.name}: builder omits percent`);
    res = applyOps(backend, [noteOp], DEV1);
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.value.results[0].result, 'applied', `${tc.name}: note-only applied`);

    const finalRows = pullAll(backend);
    const finalTask = finalRows.tasks.find(t => t.id === task.id)!;
    const finalRec = finalRows.dayRecords.find(r => r.task_id === task.id && r.day === TODAY)!;
    assert.deepEqual([finalTask.status, finalTask.percent, finalTask.done_on], [tc.expStatus, tc.expPct, tc.expDoneOn], `${tc.name}: task value/ending preserved`);
    assert.equal(finalTask.seq, taskAfterB.seq, `${tc.name}: task.seq untouched`);
    assert.equal(finalRec.done_kind ?? null, tc.expKind, `${tc.name}: done_kind preserved`);
    assert.equal(finalRec.percent, tc.expPct, `${tc.name}: dayRecord.percent preserved`);
    assert.equal(finalRec.at_ms, recAfterB.at_ms, `${tc.name}: value at_ms preserved`);
    assert.equal(finalRec.device_id, recAfterB.device_id, `${tc.name}: value device_id preserved`);
    assert.equal(finalRec.ext.recVer, recAfterB.ext.recVer, `${tc.name}: value recVer preserved`);
    assert.deepEqual(finalRec.ext.rec_values, { note: 'annotation only' }, `${tc.name}: note saved`);
    assert.deepEqual(finalRec.ext.noteVer, { s: finalRec.seq, d: DEV1, t: tc.aAt }, `${tc.name}: separate ext.noteVer recorded`);

    // Note-only undo reverts ONLY A's note without touching B's value or ending
    const undoRes = applyOps(backend, [{
      id: task.id, opId: newOpId(), at: tc.aAt + 50, kind: 'record.put',
      base: finalRec.seq, day: TODAY, percent: 0, undoOf: noteOp.opId,
    }], DEV1);
    assert.equal(undoRes.ok, true);
    if (undoRes.ok) assert.equal(undoRes.value.results[0].result, 'applied');
    const afterUndo = pullAll(backend);
    const taskUndone = afterUndo.tasks.find(t => t.id === task.id)!;
    const recUndone = afterUndo.dayRecords.find(r => r.task_id === task.id && r.day === TODAY)!;
    assert.deepEqual([taskUndone.status, taskUndone.percent, taskUndone.done_on], [tc.expStatus, tc.expPct, tc.expDoneOn]);
    assert.equal(recUndone.done_kind ?? null, tc.expKind);
    assert.equal(readRecordNote(recUndone), null);
  }

  // 11d. End-to-end two independent client stores (Device A offline note vs Device B 100% done end:full)
  const syncBackend = setupBackend(BASE_MS + 60_000);
  const sharedTask = createGoalTask(syncBackend, '두 기기 동기화', { target: 100, unit: '%' });
  applyOps(syncBackend, [{
    id: sharedTask.id, opId: newOpId(), at: BASE_MS + 100, kind: 'record.put',
    base: sharedTask.seq, day: TODAY, percent: 20,
  }], DEV1);
  const mkStorage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
  };
  let clockMs = BASE_MS + 1000;
  const openSync = syncBackend.handle(OWNER, { kind: 'open' }) as TuOpenResult;
  assert.equal(openSync.ok, true);
  if (!openSync.ok) throw new Error('open failed');
  const storeA = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), now: () => clockMs, autoSync: false, tabs: {},
    open: openSync.value, storage: mkStorage(), wait: async () => {}, progressNotesWrite: true,
    transport: async req => syncBackend.handle(OWNER, req),
  });
  const storeB = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), now: () => clockMs, autoSync: false, tabs: {},
    open: openSync.value, storage: mkStorage(), wait: async () => {}, progressNotesWrite: true,
    transport: async req => syncBackend.handle(OWNER, req),
  });
  await storeA.flush();
  await storeB.flush();

  // Device B completes to 100% done with end:full and syncs to server
  clockMs = BASE_MS + 2000;
  const tB = storeB.getTask(sharedTask.id)!;
  const opsB = taskPercentOps(tB, taskView(tB, storeB.getDayRecords(sharedTask.id), TODAY), { amount: 100, done: true }, TODAY, tB.seq, undefined, true);
  await storeB.commitOps(opsB);
  await storeB.flush();

  // Device A (still seeing 20% offline) edits ONLY the note at a LATER clock and flushes
  clockMs = BASE_MS + 3000;
  const tA = storeA.getTask(sharedTask.id)!;
  const opsA = taskPercentOps(tA, taskView(tA, storeA.getDayRecords(sharedTask.id), TODAY), { amount: 20, done: false }, TODAY, tA.seq, { note: 'unsynced client note' }, true);
  assert.equal(Object.hasOwn(opsA[0], 'percent'), false);
  await storeA.commitOps(opsA);
  await storeA.flush();
  await storeB.flush();

  for (const [label, st] of [['storeA', storeA], ['storeB', storeB]] as const) {
    const t = st.getTask(sharedTask.id)!;
    const r = st.getDayRecords(sharedTask.id).find(x => x.day === TODAY)!;
    assert.deepEqual([t.status, t.percent, t.done_on, r.done_kind, readRecordNote(r)], ['done', 100, TODAY, 'full', 'unsynced client note'], `${label} converges to B completion + A note`);
    assert.equal(st.getHeld().length, 0);
  }
  storeA.close();
  storeB.close();
});

test('12. r3 offline queue variant: gate-off drops queued note-only command after peer updates 30% -> 50% (outbox, meta.batch, and end-to-end store)', async () => {
  const backend = setupBackend(BASE_MS + 60_000);
  const task = createGoalTask(backend, '진행률 대기열', { target: 100, unit: '%' });
  applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 100, kind: 'record.put',
    base: task.seq, day: TODAY, percent: 30,
  }], DEV1);
  const at30 = pullAll(backend);
  const task30 = at30.tasks.find(t => t.id === task.id)!;
  const view30 = taskView(task30, at30.dayRecords.filter(r => r.task_id === task.id), TODAY);

  // Device A builds note-only op at 30%
  const noteOps = taskPercentOps(task30, view30, { amount: 30, done: false }, TODAY, task30.seq, { note: '메모만 바꿈' }, true);
  assert.equal(noteOps.length, 1);
  assert.equal(Object.hasOwn(noteOps[0], 'percent'), false, 'queued note-only op has no percent');

  // Device B updates to 50% on server
  applyOps(backend, [{
    id: task.id, opId: newOpId(), at: BASE_MS + 200, kind: 'record.put',
    base: task30.seq, day: TODAY, percent: 50,
  }], DEV2);
  const task50 = pullAll(backend).tasks.find(t => t.id === task.id)!;
  assert.equal(task50.percent, 50);

  // 12a. Outbox nextBatch with gate OFF drops the whole command even though task is now 50%
  const snap: Snapshot = {
    ...emptySnapshot(),
    meta: {
      ...emptySnapshot().meta,
      epoch: 1, cursor: task50.seq, purgeFloor: 0, state: 'moved', deviceId: DEV1,
      serial: 0, generation: 1, folderRedirects: {}, batch: null,
    },
    rows: new Map([[rowKey('task', task50.id), { kind: 'task', id: task50.id, value: task50, local: null }]]),
  };
  enqueue(snap, noteOps, BASE_MS + 300);
  assert.equal(nextBatch(snap, BASE_MS + 300, false, false), null, 'gate-off drops queued note-only command completely');
  assert.equal(snap.outbox.size, 0);

  // 12b. Persisted meta.batch with gate OFF also drops the whole command
  const batchId = newBatchId();
  snap.outbox.set(1, { key: 1, cmdId: 'cmd-q', ops: noteOps, createdAt: BASE_MS + 300, batchId });
  snap.meta.batch = {
    schema: 'flowme-tu-batch/1', epoch: 1, deviceId: DEV1, batchId, cursor: task50.seq,
    commands: [{ cmdId: 'cmd-q', ops: noteOps }],
  };
  assert.equal(nextBatch(snap, BASE_MS + 300, false, false), null, 'gate-off drops persisted meta.batch note-only command');
  assert.equal(snap.outbox.size, 0);
  assert.equal(snap.meta.batch, null);

  // 12c. End-to-end store: offline note committed while at 30%, peer saves 50%, gate turns OFF before replay -> 0 apply sent, server stays 50%
  const sent: TuRequest[] = [];
  const openInfo = backend.handle(OWNER, { kind: 'open' }) as TuOpenResult;
  assert.equal(openInfo.ok, true);
  if (!openInfo.ok) throw new Error('open failed');
  const db = memoryDatabase({ durable: true });
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };

  const storeOffline = await createTuStore({
    owner: OWNER, database: db, now: () => BASE_MS + 300, autoSync: false, tabs: {},
    open: openInfo.value, storage, wait: async () => {}, progressNotesWrite: false,
    transport: async req => { sent.push(req); return backend.handle(OWNER, req); },
  });
  await storeOffline.commitOps(noteOps);
  await storeOffline.flush();
  assert.equal(sent.filter(r => r.kind === 'apply').length, 0, 'gate-off replay sends zero apply requests for note-only op');
  const finalTask = pullAll(backend).tasks.find(t => t.id === task.id)!;
  assert.equal(finalTask.percent, 50, 'server stays at 50% (never rewound to 30%)');
  assert.equal(storeOffline.getTask(task.id)?.percent, 50, 'client store shows 50%');
  storeOffline.close();
});

test('13. r3 P1-2 (SQL-mirror decide + memory backend): repeat occurrence note never overwrites value ownership/time; subsequent stale absolute value returns kept-other and newer value applies', () => {
  // 13a. Direct SQL-mirror decide() on occ.put
  const rep: TuRepeat = {
    id: newRepeatId(), title: '매일 독서', memo: null, folder_id: null, time: null,
    checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-20', ends: { kind: 'none' },
    notify_off: false, stopped_on: null, prev_repeat_id: null, goal: { target: 20, unit: '쪽' },
    seq: 1, created_at: '2026-11-20T00:00:00Z', updated_at: '2026-11-20T00:00:00Z',
    deleted_at: null, delete_batch: null, origin: null, ext: {}, groups: {},
  };
  const occAfterB: TuOccurrence = {
    repeat_id: rep.id, day: TODAY, status: 'open', percent: 50, amount: 10, time: null, done_on: null,
    title_snapshot: rep.title, done_item_ids: [], detached_task_id: null, memo: null,
    ext: { recVer: 28, textMarks: {} }, at_ms: BASE_MS + 2000, device_id: DEV2, seq: 28,
    created_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:00:00Z', deleted_at: null,
  };
  const noteDecision = decide(null, {
    id: rep.id, opId: newOpId(), at: BASE_MS + 3000, kind: 'occ.put',
    base: 27, day: TODAY, value: { rec_values: { note: 'independent' } },
  }, DEV1, BASE_MS + 3000, null, {
    seq: 29,
    getS3: ((k: string) => (k === 'repeat' ? rep : occAfterB)) as never,
  });
  assert.equal(noteDecision.result, 'applied');
  const occAfterNote = noteDecision.s3![0].row as TuOccurrence;
  assert.equal(occAfterNote.at_ms, BASE_MS + 2000, 'SQL-mirror occ.put note-only preserves B at_ms');
  assert.equal(occAfterNote.device_id, DEV2, 'SQL-mirror occ.put note-only preserves B device_id');
  assert.equal(occAfterNote.ext.recVer, 28, 'SQL-mirror occ.put note-only preserves B recVer');
  assert.deepEqual(occAfterNote.ext.noteVer, { s: 29, d: DEV1, t: BASE_MS + 3000 });
  assert.deepEqual(occAfterNote.ext.rec_values, { note: 'independent' });

  const staleDecision = decide(null, {
    id: rep.id, opId: newOpId(), at: BASE_MS + 1000, kind: 'occ.put',
    base: 27, day: TODAY, value: { amount: 2 },
  }, DEV1, BASE_MS + 3100, null, {
    seq: 30,
    getS3: ((k: string) => (k === 'repeat' ? rep : occAfterNote)) as never,
  });
  assert.equal(staleDecision.result, 'kept-other', 'SQL-mirror stale absolute value after note returns kept-other');

  // 13b. Memory backend: exact Codex sequences (occ-peer-same-author, occ-peer-changed-time, independence-occurrence-inverse)
  const backend = setupBackend(BASE_MS + 60_000);

  // Case 1: occ-peer-same-author (seed 3 -> B saves 10 -> A saves note -> A sends stale absolute 2 -> kept-other)
  const rep1 = createGoalRepeat(backend, '반복 A 동일 기기', { target: 20, unit: '쪽' });
  applyOps(backend, [{ id: rep1.id, opId: newOpId(), at: BASE_MS + 500, kind: 'occ.put', base: 0, day: TODAY, value: { amount: 3 } }], DEV2);
  const seed1 = pullAll(backend).occurrences!.find(o => o.repeat_id === rep1.id && o.day === TODAY)!;
  applyOps(backend, [{ id: rep1.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'occ.put', base: seed1.seq, day: TODAY, value: { amount: 10 } }], DEV2);
  const afterB1 = pullAll(backend).occurrences!.find(o => o.repeat_id === rep1.id && o.day === TODAY)!;

  let res = applyOps(backend, [{
    id: rep1.id, opId: newOpId(), at: BASE_MS + 3000, kind: 'occ.put',
    base: seed1.seq, day: TODAY, value: { rec_values: { note: 'independent note' } },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  let occ1 = pullAll(backend).occurrences!.find(o => o.repeat_id === rep1.id && o.day === TODAY)!;
  assert.equal(occ1.at_ms, afterB1.at_ms);
  assert.equal(occ1.device_id, DEV2);
  assert.equal(occ1.ext.recVer, afterB1.ext.recVer);
  assert.deepEqual(occ1.ext.noteVer, { s: occ1.seq, d: DEV1, t: BASE_MS + 3000 });

  res = applyOps(backend, [{
    id: rep1.id, opId: newOpId(), at: BASE_MS + 1000, kind: 'occ.put',
    base: seed1.seq, day: TODAY, value: { amount: 2 },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'kept-other', 'stale absolute value after own note MUST return kept-other');
  occ1 = pullAll(backend).occurrences!.find(o => o.repeat_id === rep1.id && o.day === TODAY)!;
  assert.equal(occ1.amount, 10);
  assert.equal(readRecordNote(occ1), 'independent note');

  // Case 2: occ-peer-changed-time (seed 3 -> B saves 10 at T+2000 -> Device C saves note at T+600 -> A sends stale absolute 2 at T+1000 -> kept-other)
  const DEV3 = 'device-pn-3';
  const rep2 = createGoalRepeat(backend, '반복 C 이른 시각', { target: 20, unit: '쪽' });
  applyOps(backend, [{ id: rep2.id, opId: newOpId(), at: BASE_MS + 500, kind: 'occ.put', base: 0, day: TODAY, value: { amount: 3 } }], DEV2);
  const seed2 = pullAll(backend).occurrences!.find(o => o.repeat_id === rep2.id && o.day === TODAY)!;
  applyOps(backend, [{ id: rep2.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'occ.put', base: seed2.seq, day: TODAY, value: { amount: 10 } }], DEV2);
  res = applyOps(backend, [{
    id: rep2.id, opId: newOpId(), at: BASE_MS + 600, kind: 'occ.put',
    base: seed2.seq, day: TODAY, value: { rec_values: { note: 'C early note' } },
  }], DEV3);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied');
  res = applyOps(backend, [{
    id: rep2.id, opId: newOpId(), at: BASE_MS + 1000, kind: 'occ.put',
    base: seed2.seq, day: TODAY, value: { amount: 2 },
  }], DEV1);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'kept-other', 'stale absolute value after earlier-clock peer note MUST return kept-other');
  const occ2 = pullAll(backend).occurrences!.find(o => o.repeat_id === rep2.id && o.day === TODAY)!;
  assert.equal(occ2.amount, 10);
  assert.equal(readRecordNote(occ2), 'C early note');

  // Case 3: independence-occurrence-inverse (seed 3 -> B saves 10 at T+2000 -> A saves note at T+4000 -> B saves 12 at T+3000 -> applied!)
  const rep3 = createGoalRepeat(backend, '반복 역전 시각', { target: 20, unit: '쪽' });
  applyOps(backend, [{ id: rep3.id, opId: newOpId(), at: BASE_MS + 500, kind: 'occ.put', base: 0, day: TODAY, value: { amount: 3 } }], DEV2);
  const seed3 = pullAll(backend).occurrences!.find(o => o.repeat_id === rep3.id && o.day === TODAY)!;
  applyOps(backend, [{ id: rep3.id, opId: newOpId(), at: BASE_MS + 2000, kind: 'occ.put', base: seed3.seq, day: TODAY, value: { amount: 10 } }], DEV2);
  res = applyOps(backend, [{
    id: rep3.id, opId: newOpId(), at: BASE_MS + 4000, kind: 'occ.put',
    base: seed3.seq, day: TODAY, value: { rec_values: { note: 'A late note' } },
  }], DEV1);
  assert.equal(res.ok, true);
  const noteOcc3 = pullAll(backend).occurrences!.find(o => o.repeat_id === rep3.id && o.day === TODAY)!;
  const savedNoteVer = noteOcc3.ext.noteVer;

  res = applyOps(backend, [{
    id: rep3.id, opId: newOpId(), at: BASE_MS + 3000, kind: 'occ.put',
    base: seed3.seq, day: TODAY, value: { amount: 12 },
  }], DEV2);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.results[0].result, 'applied', 'newer value 12 applies even when intervening note had later clock');
  const occ3 = pullAll(backend).occurrences!.find(o => o.repeat_id === rep3.id && o.day === TODAY)!;
  assert.equal(occ3.amount, 12);
  assert.equal(readRecordNote(occ3), 'A late note');
  assert.deepEqual(occ3.ext.noteVer, savedNoteVer, 'value write never updates ext.noteVer');
});
