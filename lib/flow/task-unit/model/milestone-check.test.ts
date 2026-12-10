// Codex int-v14 r6 FIX 3 (P2): an 이정표 has no done check. One rule (task-base endsMilestone) refused in the store for
// every screen, batch or record; the screens show the flag (milestoneFlag) where a line's 끝냄 check would be.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { batchTasks } from '../actions/commands';
import { newOpId, newTaskId } from './ids';
import type { TuOp } from './ops';
import { endsMilestone, milestoneFlag } from './task-base';
import type { TuTask } from './types';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

const TODAY = '2026-12-03';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'milestone-check-20261203-synthetic';
const MS = { milestone: true };

test('endsMilestone / milestoneFlag: 끝냄 and a record end an 이정표; reopening, other fields and plain tasks do not', () => {
  const done = (status: string) => ({ kind: 'task.set', group: 'done', value: { status, percent: 0, done_on: null } });
  assert.equal(endsMilestone(done('done'), MS), true);
  assert.equal(endsMilestone(done('open'), MS), false, 'reopening an older done one stays allowed');
  assert.equal(endsMilestone(done('done'), { place: '집' }), false);
  assert.equal(endsMilestone(done('done'), null), false);
  assert.equal(endsMilestone({ kind: 'record.put', end: 'full' }, MS), true);
  assert.equal(endsMilestone({ kind: 'record.put' }, MS), true);
  assert.equal(endsMilestone({ kind: 'record.put', end: 'open' }, MS), false);
  assert.equal(endsMilestone({ kind: 'task.set', group: 'title', value: { title: 'x' } }, MS), false);
  assert.equal(endsMilestone({ kind: 'task.move' }, MS), false);
  assert.equal(milestoneFlag({ status: 'open', own_values: MS }), true);
  assert.equal(milestoneFlag({ status: 'skipped', own_values: MS }), true);
  assert.equal(milestoneFlag({ status: 'done', own_values: MS }), false, 'a done one (older data) keeps 끝냄 취소');
  assert.equal(milestoneFlag({ status: 'open', own_values: null }), false);
  assert.equal(milestoneFlag(null), false);
});

test('store: 끝냄 or a record on an 이정표 is refused before anything changes; a plain task and reopening go on', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(OWNER, req), wait: async () => {},
  });
  try {
    const ms = newTaskId(), plain = newTaskId();
    const row = { title: '이삿날', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'J', folder_id: null, parent_id: null };
    await store.putTask(ms, { ...row, own_values: MS } as never);
    await store.putTask(plain, { ...row, title: '짐 싸기', sort_key: 'K' } as never);
    assert.equal(milestoneFlag(store.getTask(ms)), true);
    await assert.rejects(store.setDone(ms, true, TODAY), /milestone-no-check/);
    await assert.rejects(store.setProgress(ms, 100, TODAY), /milestone-no-check/);
    const batch = batchTasks(store, [ms, plain], 'done', TODAY);
    assert.deepEqual(batch.map(op => op.id), [plain], 'a batch 끝냄 leaves the 이정표 out');
    await store.commitOps(batch);
    // A command that would finish both at once is refused whole: the plain task is not finished either.
    const both = [ms, plain].map((id): TuOp => ({ id, opId: newOpId(), at: CLOCK, kind: 'task.set', group: 'done', base: store.getTask(id)!.seq,
      value: { status: 'done', percent: 100, done_on: TODAY } } as TuOp));
    await assert.rejects(store.commitOps(both), /milestone-no-check/);
    assert.equal(store.getTask(ms)?.status, 'open');
    assert.equal(store.getTask(plain)?.status, 'done');
    await store.setDone(ms, false, TODAY);
    assert.equal(store.getTask(ms)?.status, 'open');
  } finally { store.close(); }
});

test('every screen that can finish a line asks checkless: milestoneFlag, or an 일정 since 12/9 (calendar, today, folder, 자세히, 시간표, ⋯ menu)', () => {
  const src = (p: string) => readFileSync(new URL('../../../../components/flow/task-unit/' + p, import.meta.url), 'utf8');
  for (const p of ['line/TuLine.tsx', 'today/D4Parts.tsx', 'today/TodayV14Parts.tsx', 'folders/FolderV2Detail.tsx', 'today/TaskDetail.tsx',
    'today/MobileTimetable.tsx', 'today/PcTimePanel.tsx', 'today/LineMenu.tsx']) assert.match(src(p), /checkless\(/, p);
  // 일정 줄 2a (model/event-read.ts): checkless is milestoneFlag first, then the 일정 marker.
  assert.match(readFileSync(new URL('./event-read.ts', import.meta.url), 'utf8'), /return milestoneFlag\(row\) \|\| /);
  assert.match(src('today/LineMenu.tsx'), /key:'done',[^\n]*disabled:flag\}/, 'the ⋯ menu 끝내기 tile is off for an 이정표');
  // 끝이 있는 폴더 v1.2: a 기준 날 (이정표) draws the 일정 calendar with '기준' (BaseDayMark keeps data-milestone-mark), no ⚑.
  assert.match(src('line/TuLine.tsx'), /checkless\(row\) \? <BaseDayMark className=\{styles\.mark\} \/>/);
  const t = { status: 'open', own_values: MS } as unknown as TuTask;
  assert.equal(milestoneFlag(t), true);
});
