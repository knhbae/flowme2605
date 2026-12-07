// next14d 1 (Codex 재현 12/6 22:08, inbox/codex-next14d-repro-20261206-2208.md): after 12/1's title·time were changed on A and
// 앞으로 모두에 적용 split A at 12/1 into B, 40% written on 12/1 landed on A's 12/1 row and B's 12/1 stayed empty. The day's
// owner is now B unless A's row holds something of its own. Compute level (projectRepeats / resolveRepeatOccurrence) and a
// real store with the synthetic server (split → undo → split again → reopen → 40% on 12/1, 30% on 12/2).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuOccurrence, TuRepeat } from '../model/stage3';
import { newOpId, newRepeatId } from '../model/ids';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { buildOccurrenceEditOp, buildPromoteSplitOp } from './edit-model';
import { projectRepeats, resolveRepeatOccurrence } from './projection';

const PREV = '2026-11-30', DAY = '2026-12-01', NEXT = '2026-12-02';
const A: TuRepeat = {
  id: 'repeat-00000000-0000-4000-8000-0000000000a1', title: '우편함 살피기', memo: null, folder_id: null, time: null, checklist: [],
  rule: { freq: 'daily' }, start_date: PREV, ends: { kind: 'until', date: PREV }, notify_off: false, stopped_on: DAY, prev_repeat_id: null,
  seq: 5, created_at: PREV, updated_at: DAY, deleted_at: null, delete_batch: null, origin: null, ext: {}, groups: {},
};
const B: TuRepeat = { ...A, id: 'repeat-00000000-0000-4000-8000-0000000000b1', title: '저녁 우편함 살피기', time: '17:00',
  start_date: DAY, ends: { kind: 'none' }, stopped_on: null, prev_repeat_id: A.id, seq: 6 };
const occ = (r: TuRepeat, day: string, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: r.id, day, status: 'open', percent: 0, time: r.time, done_on: null, title_snapshot: r.title, done_item_ids: [],
  detached_task_id: null, memo: r.memo, ext: { recVer: 0 }, at_ms: 0, device_id: 'device-a', seq: 4, created_at: day, updated_at: day,
  deleted_at: null, ...over,
});
/** A's 12/1 row as the split left it: only the title and time the split carried forward (Codex: percent 0, recVer 0). */
const leftRow = occ(A, DAY, { title_snapshot: B.title, time: '17:00:00' });
const doneRow = occ(A, PREV, { status: 'done', percent: 100, done_on: PREV, ext: { recVer: 3 }, seq: 3 });
const shown = (rows: TuOccurrence[], day = DAY, today = DAY, repeats = [A, B]) => projectRepeats(repeats, rows, day, day, today);

test('the split day belongs to B when A only holds the carried title·time: list, shared selector, either side asked', () => {
  for (const order of [[A, B], [B, A]]) {
    const rows = shown([doneRow, leftRow], DAY, DAY, order);
    assert.equal(rows.length, 1, 'one line on 12/1');
    assert.equal(rows[0].repeat.id, B.id, 'the 12/1 line is B');
    assert.equal(rows[0].occurrence, undefined, 'B has no row yet: a save writes a new B row');
    assert.equal(rows[0].title, '저녁 우편함 살피기');
    assert.equal(rows[0].time, '17:00');
    for (const asked of order) {
      const owned = resolveRepeatOccurrence(order, [doneRow, leftRow], asked, DAY, DAY);
      assert.equal(owned.repeat.id, B.id);
      assert.equal(owned.occurrence, undefined);
    }
  }
  // 11/30 stays A's, with its 100%; a later day (today 12/2) still sees B on 12/1.
  const prev = shown([doneRow, leftRow], PREV, DAY);
  assert.deepEqual(prev.map(r => [r.repeat.id, r.status, r.percent]), [[A.id, 'done', 100]]);
  assert.equal(shown([doneRow, leftRow], DAY, NEXT)[0].repeat.id, B.id);
  // Once B's 12/1 has 40%, B's row is the one read (A's left row never comes back).
  const b40 = occ(B, DAY, { percent: 40, ext: { recVer: 9 }, seq: 9 });
  const after = shown([doneRow, leftRow, b40]);
  assert.deepEqual(after.map(r => [r.repeat.id, r.percent]), [[B.id, 40]]);
  assert.equal(resolveRepeatOccurrence([A, B], [doneRow, leftRow, b40], A, DAY, DAY).occurrence, b40);
});

test('an unsent local row (no recVer yet, seq 0) left by the split also gives the day to B', () => {
  const unsent = { ...leftRow, seq: 0, ext: {} };
  assert.equal(shown([unsent])[0].repeat.id, B.id);
});

test('a split on the first day yields its carried title and time, and keeps a real record on the predecessor', () => {
  const firstDay = { ...A, start_date: DAY };
  const recorded = { ...leftRow, percent: 25, ext: { recVer: 7 } };
  for (const order of [[firstDay, B], [B, firstDay]]) {
    assert.deepEqual(shown([leftRow], DAY, DAY, order).map(row => row.repeat.id), [B.id]);
    assert.equal(resolveRepeatOccurrence(order, [leftRow], firstDay, DAY, DAY).repeat.id, B.id);
    assert.equal(resolveRepeatOccurrence(order, [recorded], B, DAY, DAY).occurrence, recorded);
  }
});

test('two splits on the same day compare each carried edit with its own successor', () => {
  const middle = { ...B, stopped_on: DAY, ends: A.ends };
  const last = { ...B, id: 'repeat-00000000-0000-4000-8000-0000000000c1', prev_repeat_id: B.id, title: '밤 우편함 살피기', time: '21:00' };
  const middleRow = occ(middle, DAY, { title_snapshot: last.title, time: last.time });
  const order = [last, A, middle];
  assert.deepEqual(shown([leftRow, middleRow], DAY, DAY, order).map(row => row.repeat.id), [last.id]);
  const real = { ...leftRow, percent: 25, ext: { recVer: 2 } };
  assert.equal(resolveRepeatOccurrence(order, [real, middleRow], last, DAY, DAY).occurrence, real);
});

test('anything A really holds on 12/1 keeps A as the owner (records, versions, memo, own values, other edits)', () => {
  const keeps: [string, TuOccurrence][] = [
    ['25% written before the split', { ...leftRow, percent: 25, ext: { recVer: 7 } }],
    ['done', { ...leftRow, status: 'done', percent: 100, done_on: DAY, ext: { recVer: 7 } }],
    ['skipped', { ...leftRow, status: 'skipped', ext: { recVer: 7 } }],
    ['a count (1/3회)', { ...leftRow, amount: 1, ext: { recVer: 7 } }],
    ['a checked item', { ...leftRow, done_item_ids: ['task-00000000-0000-4000-8000-000000000011'], ext: { recVer: 7 } }],
    ['a running timer', { ...leftRow, started_at: DAY + 'T08:00:00Z', ext: { recVer: 7 } }],
    ['a completion taken back by a new command (record version moved)', { ...leftRow, ext: { recVer: 6 } }],
    ['a row of the old format (no recVer, seq 4)', { ...leftRow, ext: {} }],
    ['its own 이번만 memo', { ...leftRow, memo: '열쇠는 현관 서랍' }],
    ['its own 이번만 values', { ...leftRow, ext: { recVer: 0, own_values: { place: '1층' } } }],
    // 시각 알림 r3 (Codex r2 P1-3): '이번 차례만 알리지 않기' is the round's own choice; 01 left_rows reads the same.
    ['이번 차례만 알리지 않기', { ...leftRow, ext: { recVer: 0, notify_off: true } }],
    ['a title the split did not carry', { ...leftRow, title_snapshot: '우편함 두 번 살피기' }],
    ['a time the split did not carry', { ...leftRow, time: '18:30' }],
  ];
  for (const [name, row] of keeps) {
    const rows = shown([doneRow, row]);
    assert.equal(rows.length, 1, name);
    assert.equal(rows[0].repeat.id, A.id, name);
    assert.equal(rows[0].occurrence, row, name);
    assert.equal(resolveRepeatOccurrence([A, B], [doneRow, row], B, DAY, DAY).repeat.id, A.id, name);
  }
});

test('B starting next week: the days between stay with A; undone split (B deleted): A again; no A row: B as before', () => {
  const late = { ...B, start_date: '2026-12-08' };
  assert.equal(shown([leftRow], DAY, DAY, [A, late])[0].repeat.id, A.id);
  const undone = { ...B, deleted_at: DAY + 'T01:00:00Z' };
  const restored = { ...A, stopped_on: null, ends: { kind: 'none' as const } };
  assert.equal(shown([leftRow], DAY, DAY, [restored, undone])[0].repeat.id, A.id);
  assert.equal(shown([doneRow])[0].repeat.id, B.id);
  assert.equal(shown([doneRow])[0].occurrence, undefined);
});

// ---- a real store and the synthetic server: Codex's steps, then the server rows and a fresh device's screen ----
const owner = 'next14d-split-day-synthetic';
const now = () => Date.parse(DAY + 'T10:00:00+09:00');
test('store: split → undo → split again, reopen, 40% on 12/1 lands on B; 11/30 A and 12/2 B unchanged; server = screen', async () => {
  const server = new TuMemoryBackend([owner], now);
  const active = new Set<{ close(): void }>();
  async function open() {
    const entries = new Map<string, string>();
    const store = await createTuStore({
      owner, database: memoryDatabase({ durable: true }), now, autoSync: false, tabs: {}, online: () => true,
      storage: { getItem: k => entries.get(k) ?? null, setItem: (k, v) => { entries.set(k, v); }, removeItem: k => { entries.delete(k); } },
      open: (server.handle(owner, { kind: 'open' }) as unknown as { value: never }).value,
      transport: async request => structuredClone(server.handle(owner, structuredClone(request))),
    });
    active.add(store);
    await store.flush();
    return store;
  }
  try {
    let phone = await open();
    const old = newRepeatId();
    const write = async (op: Parameters<typeof phone.commitOps>[0][number]) => { await phone.commitOps([op]); await phone.flush(); };
    const row = (date: string) => projectRepeats(phone.getRepeats(), phone.getOccurrences(), date, date, date)[0];
    const record = (date: string, value: Parameters<typeof buildOccurrenceEditOp>[2]) => {
      const r = row(date);
      return write(buildOccurrenceEditOp(r.repeat, date, value, r.occurrence));
    };
    const split = () => { const r = row(DAY); return buildPromoteSplitOp(r.repeat, DAY, r.occurrence!, {})!; };
    await write({ kind: 'repeat.put', id: old, opId: newOpId(), at: now(), row: { title: '우편함 살피기', rule: { freq: 'daily' }, start_date: PREV, ends: { kind: 'none' } } } as never);
    await record(PREV, { percent: 100, status: 'done', done_on: PREV });
    await record(DAY, { title_snapshot: '저녁 우편함 살피기' });
    await record(DAY, { time: '17:00' });
    const first = split();
    await write(first);
    await phone.undo({ firstOpId: first.opId });
    await phone.flush();
    const second = split();
    await write(second);
    phone.close();
    phone = await open();
    // Before: the reopened list showed A on 12/1 (Codex: data-tu-repeat = A). Now B, with B's title and time.
    assert.equal(row(DAY).repeat.id, second.newId);
    assert.equal(row(DAY).title, '저녁 우편함 살피기');
    assert.equal(row(DAY).time, '17:00');
    await record(DAY, { percent: 40, status: 'open', done_on: null });
    await record(NEXT, { percent: 30, status: 'open', done_on: null });
    const occs = server.inspectBackup(owner).rows.occurrences as TuOccurrence[];
    const at = (id: string, date: string) => occs.find(r => r.repeat_id === id && r.day === date && !r.deleted_at);
    assert.equal(at(old, PREV)?.percent, 100, 'A 11/30 stays 100% done');
    assert.equal(at(old, PREV)?.status, 'done');
    assert.equal(at(old, DAY)?.percent, 0, 'no new 40% on A 12/1 (its title·time row is untouched)');
    assert.equal(at(second.newId, DAY)?.percent, 40, '40% is on B 12/1');
    assert.equal(at(second.newId, NEXT)?.percent, 30, 'B 12/2 is 30%');
    // A fresh device reads the same values the server holds, for each day.
    phone.close();
    const pc = await open();
    const screen = (date: string) => projectRepeats(pc.getRepeats(), pc.getOccurrences(), date, date, NEXT).map(r => [r.repeat.id, r.percent]);
    assert.deepEqual(screen(PREV), [[old, 100]]);
    assert.deepEqual(screen(DAY), [[second.newId, 40]]);
    assert.deepEqual(screen(NEXT), [[second.newId, 30]]);
  } finally {
    for (const s of active) s.close();
  }
});
