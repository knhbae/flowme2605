// Codex int-v14 r9 FIX 1: a split day whose record sits on the stopped earlier series (A stopped on 12/1, B starts 12/1)
// is missed when that record is still open, shown on the repeat's one line, and [한 번 했음] / [넘기기] write it to A.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newOpId, newRepeatId } from '../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../lib/flow/task-unit/model/ops';
import { TuMemoryBackend } from '../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../lib/flow/task-unit/store/idb';
import { missedRepeatOps, planMissedRepeats } from './v14-view';

const TODAY = '2026-12-03';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'missed-repeat-owner-20261203-synthetic';
const head = (id: string) => ({ id, at: CLOCK, opId: newOpId() });
const RULE = { freq: 'weekdays' as const };
const GOAL = { target: 4, unit: '회' };

/** The live shape: A weekdays from 11/27 (11/27 and 11/30 done), 12/1 as given, split on 12/1 into B, B's 12/2 done. */
async function split(onDec1: 'open' | 'done' | 'skipped' | null) {
  const server = new TuMemoryBackend([OWNER], () => CLOCK), storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => server.handle(OWNER, req), wait: async () => {},
  });
  const a = newRepeatId(), b = newRepeatId();
  const row = { title: '매달리기 + 풀업', folder_id: null, rule: RULE, ends: { kind: 'none' }, goal: GOAL };
  const done = (id: string, day: string): TuOp => ({ ...head(id), kind: 'occ.put', day, base: 0, value: { status: 'done', percent: 100, done_on: day } } as TuOp);
  await store.commitOps([{ ...head(a), kind: 'repeat.put', row: { ...row, start_date: '2026-11-27' } } as TuOp]);
  await store.commitOps([done(a, '2026-11-27'), done(a, '2026-11-30')]);
  if (onDec1) await store.commitOps([{ ...head(a), kind: 'occ.put', day: '2026-12-01', base: 0,
    value: onDec1 === 'open' ? { status: 'open', percent: 0, amount: 2 } : { status: onDec1, percent: onDec1 === 'done' ? 100 : 0, ...(onDec1 === 'done' ? { done_on: '2026-12-01', amount: 4 } : {}) } } as TuOp]);
  await store.commitOps([{ ...head(a), kind: 'repeat.split', base: store.getRepeats().find(r => r.id === a)!.seq, day: '2026-12-01', newId: b,
    row: { ...row, start_date: '2026-12-01' } } as TuOp]);
  await store.commitOps([done(b, '2026-12-02')]);
  const plan = () => planMissedRepeats(store.getRepeats(), store.getOccurrences(), TODAY);
  return { store, a, b, plan };
}

test('(a) A holds an open record on the split day: 놓친 1번 · 12/1 on one line, and [한 번 했음] saves it on A, no new row on B', async () => {
  const { store, a, b, plan } = await split('open');
  try {
    const r = store.getRepeats();
    assert.equal(r.find(x => x.id === a)?.stopped_on, '2026-12-01');
    assert.equal(r.find(x => x.id === b)?.prev_repeat_id, a);
    const p = plan();
    assert.equal(p.totalRepeats, 1);
    const g = p.groups[0];
    assert.deepEqual([g.repeat.title, g.count, g.missedDays, g.datesSummary, g.ruleText], ['매달리기 + 풀업', 1, ['2026-12-01'], '12/1', '평일']);
    assert.deepEqual(g.owners.map(o => [o.day, o.repeat.id]), [['2026-12-01', a]], 'the day is the stopped series A\'s');
    await store.commitOps(missedRepeatOps(g, store.getOccurrences(), 'once', TODAY));
    const occ = store.getOccurrences().filter(o => !o.deleted_at && o.day === '2026-12-01');
    // 반복 기록 보기 (12/5): [했음 4회] records the goal (2 → 4) and ends it full, so the day reads 했음, not 덜 함.
    assert.deepEqual(occ.map(o => [o.repeat_id, o.status, o.done_on, o.amount, o.done_kind]), [[a, 'done', TODAY, 4, 'full']], 'A\'s 12/1 row is done; B gets no row');
    assert.equal(plan().totalRepeats, 0);
  } finally { store.close(); }
});

test('(a\') [넘기기] skips the open record on A the same way', async () => {
  const { store, a, plan } = await split('open');
  try {
    await store.commitOps(missedRepeatOps(plan().groups[0], store.getOccurrences(), 'skip', TODAY));
    assert.deepEqual(store.getOccurrences().filter(o => !o.deleted_at && o.day === '2026-12-01').map(o => [o.repeat_id, o.status]), [[a, 'skipped']]);
    assert.equal(plan().totalRepeats, 0);
  } finally { store.close(); }
});

test('(b) no record on the split day: the day is B\'s, and [한 번 했음] writes B\'s 12/1', async () => {
  const { store, b, plan } = await split(null);
  try {
    const g = plan().groups[0];
    assert.deepEqual(g.owners.map(o => [o.day, o.repeat.id]), [['2026-12-01', b]]);
    await store.commitOps(missedRepeatOps(g, store.getOccurrences(), 'once', TODAY));
    assert.deepEqual(store.getOccurrences().filter(o => !o.deleted_at && o.day === '2026-12-01').map(o => [o.repeat_id, o.status]), [[b, 'done']]);
  } finally { store.close(); }
});

test('(c) done on A and (d) skipped on A: nothing missed', async () => {
  for (const kept of ['done', 'skipped'] as const) {
    const { store, plan } = await split(kept);
    try { assert.equal(plan().totalRepeats, 0, kept); } finally { store.close(); }
  }
});

test('one line per repeat across splits; an older missed day of A and a later one of B are written each to its own', () => {
  const base = { folder_id: null, memo: null, time: null, checklist: [], ends: { kind: 'none' as const }, notify_off: false, ext: {}, delete_batch: null,
    origin: null, own_values: {}, groups: {}, goal: null, seq: 1, created_at: '', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, rule: RULE };
  const A = { ...base, id: 'rep-a', title: '풀업', start_date: '2026-11-27', stopped_on: '2026-12-01', prev_repeat_id: null };
  const B = { ...base, id: 'rep-b', title: '매달리기 + 풀업', start_date: '2026-12-01', stopped_on: null, prev_repeat_id: 'rep-a' };
  const occ = (repeat_id: string, day: string, status: 'done' | 'open') => ({ repeat_id, day, status, done_on: status === 'done' ? day : null,
    deleted_at: null, amount: null, seq: 3, created_at: '', updated_at: '2026-12-01T00:00:00Z', percent: status === 'done' ? 100 : 0 });
  // 11/30 left with no record on A, 12/1 done on A, 12/2 open on B.
  const occs = [occ('rep-a', '2026-11-27', 'done'), occ('rep-a', '2026-12-01', 'done'), occ('rep-b', '2026-12-02', 'open')];
  const p = planMissedRepeats([A, B] as never, occs as never, TODAY);
  assert.equal(p.totalRepeats, 1);
  const g = p.groups[0];
  assert.deepEqual(g.owners.map(o => [o.day, o.repeat.id]), [['2026-11-30', 'rep-a'], ['2026-12-02', 'rep-b']]);
  assert.equal(g.repeat.id, 'rep-b', 'named after the latest missed day\'s owner');
  const ops = missedRepeatOps(g, occs as never, 'once', TODAY, CLOCK);
  assert.deepEqual(ops.map(o => [o.id, (o as { day: string }).day, (o as { base: number }).base, ((o as { value: { status: string } }).value.status)]),
    [['rep-a', '2026-11-30', 0, 'skipped'], ['rep-b', '2026-12-02', 3, 'done']]);
  // A repeat stopped for good (no running series) stays out, as before.
  assert.equal(planMissedRepeats([{ ...B, stopped_on: '2026-12-03' }, A] as never, occs as never, TODAY).totalRepeats, 0);
});
