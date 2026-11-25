/**
 * 기록 종류 v3 r6 (Codex r5b HOLD, 총괄 11/25): every write that changes a task's or a round's record state changes the version
 * an undo reads. For each such command — delete, restore, move, move undo, folder move, timer start and stop, list check (a
 * new value or the same one), any other write of the task, a round's put, a repeat split or stop — A records, B runs it, A
 * undoes: skipped (kept-other), A's and B's values stay. Also: a move undo keeps another device's timer on the day, and a
 * timer alone keeps a round's 완료.
 *
 * The steps live in progress-r6-scenarios.json; the dev-A local PostgreSQL run plays the same file and compares each step's
 * answer and state with this memory backend's (TU_R6_DUMP=<file> writes them out).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newBatchId, newCmdId } from '../model/ids';
import type { TuDayRecord, TuTask } from '../model/types';
import { decide } from '../model/conflict';
import type { TuOp } from '../model/ops';
import { TuMemoryBackend } from './memory-backend';

type Step = { key: string; dev: string; result: string; op: Record<string, unknown>; atShift?: number };
type Scenario = { name: string; setup: string; steps: Step[]; final?: Record<string, Record<string, unknown>> };
const spec = JSON.parse(readFileSync(join(__dirname, 'progress-r6-scenarios.json'), 'utf8')) as
  { setups: Record<string, Record<string, unknown>[]>; scenarios: Scenario[] };
const owner = '00000000-0000-4000-8000-000000000001', NOW = Date.now(), TODAY = new Date(NOW).toISOString().slice(0, 10);
const day = (n: number) => new Date(Date.parse(TODAY) + n * 86400000).toISOString().slice(0, 10);
const off = (d: string | null | undefined) => d == null ? null : Math.round((Date.parse(d.slice(0, 10)) - Date.parse(TODAY)) / 86400000);
const ids = (setup: string) => ({ id: (setup.startsWith('repeat') ? 'repeat' : 'task') + '-6e000000-0000-4000-8000-000000000001',
  id2: 'repeat-6e000000-0000-4000-8000-000000000002', f1: 'folder-6e000000-0000-4000-8000-000000000011', f2: 'folder-6e000000-0000-4000-8000-000000000012' });

/** The scenario's op with its tokens filled in (the same rules as the PostgreSQL run). */
function fill(op: Record<string, unknown>, setup: string, base: number, at: number, base0 = base, after: Record<string, number> = {}): TuOp {
  const i = ids(setup);
  const t = JSON.stringify(op).replaceAll('"@BASE0"', String(base0)).replaceAll('"@BASE"', String(base)).replaceAll('@ID2', i.id2).replaceAll('@ID', i.id).replaceAll('@C', 'task-6e000000-0000-4000-8000-000000000003')
    .replaceAll('@F1', i.f1).replaceAll('@F2', i.f2).replaceAll('@D-1', day(-1)).replaceAll('@D0', day(0)).replaceAll('@D1', day(1))
    .replace(/@OP:([a-z0-9]+)/g, 'op-r6-$1').replace(/"@AFTER:([a-z0-9]+)"/g, (_m, k: string) => String(after[k]));
  return { ...(JSON.parse(t) as Record<string, unknown>), at } as TuOp;
}
/** The state compared with PostgreSQL: the task, every day row of it, every round, with days as offsets from today. */
function brief(db: TuMemoryBackend, setup: string) {
  const s = db.flowSnapshot(owner), i = ids(setup);
  const task = s.tasks.find((t) => t.id === i.id);
  return {
    task: task ? { status: task.status, percent: task.percent, done_on: off(task.done_on), deleted: !!task.deleted_at, do_date: off(task.do_date), folder: !!task.folder_id } : null,
    days: s.dayRecords.filter((r) => r.task_id === i.id).sort((a, b) => a.day.localeCompare(b.day))
      .map((r) => [off(r.day), r.amount ?? null, r.percent ?? null, r.done_kind ?? null, !!r.started_at, off(r.moved_to), !!r.deleted_at]),
    rounds: s.occurrences.filter((o) => o.repeat_id.startsWith('repeat-6e')).sort((a, b) => (a.repeat_id + a.day).localeCompare(b.repeat_id + b.day))
      .map((o) => [o.repeat_id.slice(-1), off(o.day), o.amount ?? null, o.status, o.percent, o.done_kind ?? null, !!o.started_at, !!o.deleted_at]),
  };
}
/** hooks[key] runs right before that step and may change its op (memory-only tests). */
type Hook = (db: TuMemoryBackend, op: Record<string, unknown>) => Record<string, unknown>;
function runMemory(sc: Scenario, hooks: Record<string, Hook> = {}) {
  const db = new TuMemoryBackend([owner], () => NOW);
  let n = 0, base0 = 0;
  const after: Record<string, number> = {};
  const send = (op: Record<string, unknown>, dev: string, shift = 0) => {
    const filled = fill(op, sc.setup, db.flowSnapshot(owner).cursor, NOW - 600000 + (n++) * 1000 + shift, base0, after);
    const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: db.flowSnapshot(owner).cursor,
      batchId: newBatchId(), deviceId: 'device-' + dev, commands: [{ cmdId: newCmdId(), ops: [{ ...filled, opId: (filled as { opId?: string }).opId ?? 'op-r6-setup-' + n }] }] } });
    assert.ok(reply.ok && reply.value && 'results' in reply.value, JSON.stringify(reply));
    const r = (reply.value.results as { result: string; reason?: string }[])[0];
    return r.result + (r.reason ? ':' + r.reason : '');
  };
  for (const op of spec.setups[sc.setup]) assert.equal(send(op, 'S'), 'applied', sc.name + ': setup ' + JSON.stringify(op));
  base0 = db.flowSnapshot(owner).cursor;
  return { db, steps: sc.steps.map((st) => {
    const result = send({ ...(hooks[st.key]?.(db, st.op) ?? st.op), opId: 'op-r6-' + st.key }, st.dev, st.atShift ?? 0);
    after[st.key] = db.flowSnapshot(owner).cursor;
    return { key: st.key, result, brief: brief(db, sc.setup) };
  }) };
}

const dump: Record<string, unknown> = {};
for (const sc of spec.scenarios) test('r6: ' + sc.name, () => {
  const { steps } = runMemory(sc);
  dump[sc.name] = steps;
  for (const [i, st] of sc.steps.entries()) assert.equal(steps[i].result, st.result, sc.name + ': step ' + st.key);
  const last = steps.at(-1)!.brief;
  for (const [what, want] of Object.entries(sc.final ?? {})) {
    const got = what === 'task' ? last.task : what === 'day0' ? (() => { const r = last.days.find((d) => d[0] === 0); return r && { amount: r[1], percent: r[2], kind: r[3], started: r[4], deleted: r[6] }; })()
      : (() => { const r = last.rounds.find((o) => o[0] === '1' && o[1] === 0); return r && { amount: r[2], status: r[3], percent: r[4], kind: r[5], started: r[6], deleted: r[7] }; })();
    assert.ok(got, sc.name + ': ' + what);
    for (const [k, v] of Object.entries(want)) assert.deepEqual((got as Record<string, unknown>)[k], v, sc.name + ': ' + what + '.' + k);
  }
});
/**
 * Codex r6d P1-4: a day row written before 20261124140000 has no ext.recVer. Its record version is the seq it had: another
 * device's move carries that seq into recVer (the SQL trigger tu_day_record_version_v1 does the same), so a number A wrote
 * offline after seeing the row still lands. Without it the move's seq read as a newer record and A's number was dropped.
 */
test('r8: a day row from before the migration keeps its record version through a move (Codex r6d P1-4)', () => {
  const rows = (db: TuMemoryBackend) => (db as unknown as { accounts: Map<string, { records: Map<string, TuDayRecord> }> }).accounts.get(owner)!.records;
  let seen = 0, legacySeq = 0;
  const sc: Scenario = { name: 'legacy row, move, offline number', setup: 'task-goal', steps: [
    { key: 'c', dev: 'C', result: 'applied', op: { kind: 'record.put', id: '@ID', base: '@BASE', day: '@D0', percent: 5, amount: 3 } },
    { key: 'b', dev: 'B', result: 'applied', op: { kind: 'task.move', id: '@ID', base: '@BASE', today: '@D0', to: { do_unit: 'day', do_date: '@D1', do_time: null }, sort_key: 'A' } },
    { key: 'a', dev: 'A', result: 'applied', op: { kind: 'record.put', id: '@ID', base: 0, day: '@D0', percent: 8, amount: 5 }, atShift: -3000 },
  ] };
  const { db, steps } = runMemory(sc, {
    // Before the move: the row as 20261124140000 finds it (no recVer), and A has seen it. A's clock runs behind C's (atShift),
    // so only the record version tells A's number from a stale one.
    b: (d, op) => {
      const m = rows(d);
      for (const [k, r] of m) if (r.task_id.startsWith('task-6e')) {
        const { recVer: _drop, ...ext } = r.ext as Record<string, unknown>;
        legacySeq = r.seq; m.set(k, { ...r, ext } as TuDayRecord);
      }
      seen = d.flowSnapshot(owner).cursor;
      return op;
    },
    a: (_d, op) => ({ ...op, base: seen }),
  });
  assert.deepEqual(steps.map((st) => st.result), ['applied', 'applied', 'applied']);
  const day0 = [...rows(db).values()].find((r) => r.task_id.startsWith('task-6e') && r.day === day(0))!;
  assert.equal(day0.amount, 5, "A's offline number lands");
  assert.ok(legacySeq > 0);
});
/**
 * Neon r6e P2-1: a task recorded and deleted before 20261124140000 has no recVer; its version reads the done mark's s, which a
 * delete then left alone. The undo of that record is decided on the task as it is — deleted: kept-other, still deleted (SQL
 * does the same). Before r9 the memory model revived it first and the undo answered revived.
 */
test('r9: the undo of a record on a task deleted before the migration is kept-other, the task stays deleted (Neon r6e P2-1)', () => {
  const tasks = (db: TuMemoryBackend) => (db as unknown as { accounts: Map<string, { tasks: Map<string, TuTask> }> }).accounts.get(owner)!.tasks;
  let deletedAt: string | null = null;
  const sc: Scenario = { name: 'legacy deleted task, undo', setup: 'task-plain', steps: [
    { key: 'a', dev: 'A', result: 'applied', op: { kind: 'record.put', id: '@ID', base: '@BASE', day: '@D0', percent: 30 } },
    { key: 'b', dev: 'B', result: 'applied', op: { kind: 'task.delete', id: '@ID', base: '@BASE', deleteBatch: 'batch-legacy' } },
    { key: 'u', dev: 'A', result: 'kept-other', op: { kind: 'record.put', id: '@ID', base: '@BASE', day: '@D0', percent: 0, undoOf: '@OP:a' } },
  ] };
  const { db, steps } = runMemory(sc, {
    // The task as 20261124140000 finds it: deleted, no recVer.
    u: (d, op) => {
      const m = tasks(d);
      for (const [k, t] of m) if (t.id.startsWith('task-6e')) { const { recVer: _drop, ...ext } = t.ext as Record<string, unknown>; deletedAt = t.deleted_at; m.set(k, { ...t, ext } as TuTask); }
      return op;
    },
  });
  assert.deepEqual(steps.map((st) => st.result), ['applied', 'applied', 'kept-other']);
  const task = db.flowSnapshot(owner).tasks.find((t) => t.id.startsWith('task-6e'))!;
  assert.ok(deletedAt);
  assert.equal(task.deleted_at, deletedAt, 'still deleted, as it was');
});
/**
 * Neon r6e P2-3: decide() alone, with no memory backend after it: a move of a task whose day row has no recVer (written before
 * 20261124140000) keeps that row's seq as its record version, so A's number, written offline after seeing the row on a clock
 * behind its writer, still lands on the moved row.
 */
test('r9: decide() alone: a move keeps a legacy day row\'s record version (Neon r6e P2-3)', () => {
  const sc: Scenario = { name: 'legacy row for decide()', setup: 'task-goal', steps: [
    { key: 'b', dev: 'B', result: 'applied', op: { kind: 'record.put', id: '@ID', base: '@BASE', day: '@D0', percent: 6, amount: 4 } },
  ] };
  const { db } = runMemory(sc);
  const snap = db.flowSnapshot(owner);
  const task = snap.tasks.find((t) => t.id.startsWith('task-6e'))!;
  const live = snap.dayRecords.find((r) => r.task_id === task.id && r.day === day(0))!;
  const legacy = { ...live, ext: {} } as TuDayRecord;
  const at = live.at_ms!;
  const move = fill({ kind: 'task.move', id: '@ID', opId: 'op-r9-move', base: task.seq, today: '@D0', to: { do_unit: 'day', do_date: '@D1', do_time: null }, sort_key: 'L' }, 'task-goal', task.seq, at + 5000);
  const afterMove = decide(task, move, 'device-B', at + 5000, null, { seq: task.seq + 1, getRecord: () => legacy });
  assert.equal(afterMove.result, 'applied');
  assert.equal(afterMove.record?.ext?.recVer, legacy.seq, 'the move carries the seq the row had');
  const offline = fill({ kind: 'record.put', id: '@ID', opId: 'op-r9-abs', base: task.seq, day: '@D0', percent: 11, amount: 7 }, 'task-goal', task.seq, at - 2000);
  const outcome = decide(afterMove.row!, offline, 'device-A', at + 6000, null, { seq: task.seq + 2, getRecord: () => afterMove.record });
  assert.equal(outcome.result, 'applied');
});
test.after(() => { if (process.env.TU_R6_DUMP) writeFileSync(process.env.TU_R6_DUMP, JSON.stringify({ today: TODAY, scenarios: dump }, null, 1)); });
