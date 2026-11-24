import test from 'node:test';
import assert from 'node:assert/strict';
import { setAmount, shapeOf } from '../../../../../lib/flow/task-unit/compute/record-kind';
import { newTaskId } from '../../../../../lib/flow/task-unit/model/ids';
import { TuMemoryBackend } from '../../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore, type TuActiveStore } from '../../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../../lib/flow/task-unit/store/idb';
import { taskGoalOp, taskPercentOps, taskRecordOp, taskView } from './record-model';

// Codex int-g HOLD (11/24 19:07): what the record commands leave in the store after the memory server applied them.
const owner = 'record-synthetic', clock = Date.parse('2026-11-24T03:00:00Z'), today = '2026-11-24';
async function fixture(work: (s: TuActiveStore) => Promise<void>) {
  const backend = new TuMemoryBackend([owner], () => clock), storage = new Map<string, string>();
  const s = await createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(owner, req), wait: async () => {} });
  try { await work(s); } finally { s.close(); }
}
const settle = async (s: TuActiveStore) => { await s.flush(); assert.deepEqual(s.getHeld().map(h => h.reason), []); };
async function make(s: TuActiveStore, title: string, goal: { target: number; unit: string } | null, percent = 0) {
  const id = newTaskId();
  await s.putTask(id, { do_unit: 'day', do_date: today, do_time: null, due_date: null, folder_id: null, parent_id: null, title, sort_key: 'K' }); await settle(s);
  if (goal) { await s.commitOps([taskGoalOp(s.getTask(id)!, goal)]); await settle(s); }
  if (percent) { await s.setProgress(id, percent, today); await settle(s); }
  return id;
}
const view = (s: TuActiveStore, id: string) => taskView(s.getTask(id)!, s.getDayRecords(id), today);
async function pct(s: TuActiveStore, id: string, amount: number, opts: { part?: boolean; no?: boolean } = {}) {
  const v = view(s, id), result = opts.no ? { amount: 100, done: false } : setAmount(v, amount, { part: opts.part });
  await s.commitOps(taskPercentOps(s.getTask(id)!, v, result, today)); await settle(s);
}

test('진행률: 100 then 아니요 stays open at 100; 여기까지 at 40 ends partial and keeps 40; 완료 풀기 keeps it', async () => {
  await fixture(async s => {
    for (const goal of [{ target: 100, unit: '%' }, null]) {
      const id = await make(s, goal ? '보고서 쓰기' : '예전 진행률 할 일', goal, 60);
      assert.equal(view(s, id).mode, 'pct');
      await pct(s, id, 100, { no: true });
      assert.deepEqual([s.getTask(id)!.status, s.getTask(id)!.percent], ['open', 100], '아니요: not ended, no strike');
      await pct(s, id, 40);
      await pct(s, id, 40, { part: true });
      const part = view(s, id);
      assert.deepEqual([s.getTask(id)!.status, part.mode, part.amount, shapeOf(part)], ['done', 'pct', 40, 'partdone'], '여기까지 40%: ended, the 40 kept');
      assert.deepEqual((s.getTask(id)!.own_values as { goal?: unknown }).goal, { target: 100, unit: '%' }, 'an older task becomes a 100 % goal (still 진행률)');
      await s.commitOps(taskPercentOps(s.getTask(id)!, part, { amount: 40, done: false }, today)); await settle(s);
      assert.deepEqual([s.getTask(id)!.status, view(s, id).amount], ['open', 40], '완료 풀기 keeps 40');
    }
  });
});

test('the record sheet: a +1 made after it opened is kept (only the sheet\'s change is sent)', async () => {
  await fixture(async s => {
    const id = await make(s, '물 8잔', { target: 8, unit: '잔' });
    const add = async (n: number) => { const v = view(s, id); await s.commitOps([taskRecordOp(s.getTask(id)!, s.getTask(id)!.seq, today, v, { kind: 'add', add: n })!]); await settle(s); };
    await add(3);
    const opened = { amount: view(s, id).amount, base: s.getTask(id)!.seq };
    await add(1); // a +1 while the sheet is open (here the same device; a second device's add lands the same way)
    const v = view(s, id);
    await s.commitOps([taskRecordOp(s.getTask(id)!, s.getTask(id)!.seq, today, v, { kind: 'set', result: setAmount(v, 5), from: opened.amount, base: opened.base })!]); await settle(s);
    assert.equal(view(s, id).amount, 6, 'opened at 3, typed 5 (+2), with the +1 since: 6');
  });
});
