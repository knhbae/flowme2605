// 반복 지울지 멈출지 (12/8, Codex item6 r5 P0-05): the server decides a repeat.delete when it applies it, with what the repeat
// holds then (a live round row, record note or time block, from any device). One holding a record stops (from the command's
// day), never goes to the trash; one holding none is trashed. The device's choice is only the user's intent. SQL:
// tu_apply_internal_v1 (20261208150000, repeat-stop-sql.test.ts). Synthetic rows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuRows } from '../model/types';
import { buildOccurrenceEditOp } from '../repeat/edit-model';
import { projectRepeats } from '../repeat/projection';
import { NO_RECORDS, REPEAT_KEPT_NOTICE, repeatDeletedText, repeatEndLine, repeatRecords, seoulDay, stopFrom } from '../repeat/stop-day';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import type { TuTransport } from '../store/sender';
import { TuMemoryBackend } from './memory-backend';

const OWNER = 'owner-rs', TODAY = '2026-12-08', CLOCK = Date.parse('2026-12-08T01:00:00Z'), DAY = 86400000;

function server() {
  const clock = { now: CLOCK };
  const db = new TuMemoryBackend([OWNER], () => clock.now);
  const rows = (): TuRows => { const r = db.handle(OWNER, { kind: 'pull', cursor: 0, max: 2000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const repeat = (id: string) => rows().repeats!.find(r => r.id === id)!;
  const receipt = (opId: string) => db.inspectBackup(OWNER).operations.find(o => o.op_id === opId)!;
  /** An app that knows nothing of the rule (an older one, or a script): one batch straight to the server. */
  const raw = (ops: TuOp[], deviceId = newDeviceId()) => {
    const r = db.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId,
      commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(r.ok, JSON.stringify(r));
    return (r.value as { results: { result: string; reason?: string }[] }).results;
  };
  return { db, clock, rows, repeat, receipt, raw };
}
async function device(db: TuMemoryBackend, net = { online: true }) {
  const storage = new Map<string, string>();
  const transport: TuTransport = async r => { if (!net.online) throw new Error('offline'); return db.handle(OWNER, r); };
  return createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK, online: () => net.online,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport, wait: async () => {},
  });
}
type Store = Awaited<ReturnType<typeof device>>;
const drain = async (s: Store) => { for (let i = 0; i < 4; i++) await s.flush(); };
const putRepeat = (id: string, title: string, start = '2026-12-01') =>
  ({ id, opId: newOpId(), at: CLOCK, kind: 'repeat.put', row: { title, rule: { freq: 'daily' }, start_date: start, ends: { kind: 'none' } } }) as TuOp;
/** 반복 지우기 as every screen sends it (edit-model buildDeleteRepeatOp), at a fixed time. */
const del = (s: Store, id: string, at = CLOCK) =>
  ({ id, opId: newOpId(), at, kind: 'repeat.delete', base: s.getRepeats().find(r => r.id === id)!.seq, deleteBatch: newBatchId() }) as TuOp;
/** A memo of its own on one round (a record note: the kind the SQL prune trigger took with a purged repeat). */
const note = (id: string, day: string, text: string) =>
  ({ id, opId: newOpId(), at: CLOCK, kind: 'note.put', target: 'repeat', day, expected: null, values: { note: text } }) as TuOp;
const held = (s: Store, id: string) => repeatRecords(id, s.getOccurrences(), s.getRecordNotes(), TODAY);
const purge = (raw: ReturnType<typeof server>['raw'], at: number) => raw([{ id: 'account', opId: newOpId(), at, kind: 'trash.purge' } as TuOp])[0].result;

test('two devices: B writes a memo after A opened 반복 지우기; the server stops it instead, A says so, and 31 days of 휴지통 비우기 leave the memo', async () => {
  const { db, clock, rows, repeat, receipt, raw } = server();
  const a = await device(db), b = await device(db);
  try {
    const walk = newRepeatId(), plain = newRepeatId();
    await a.commitOps([putRepeat(walk, '걷기')]);
    await a.commitOps([putRepeat(plain, '물 마시기')]);
    await drain(a); await drain(b);
    // A opens the confirmation: it reads no record, so the line says the repeat goes to the trash (r2 P2-2).
    assert.deepEqual(held(a, walk), NO_RECORDS);
    assert.equal(repeatEndLine('delete', held(a, walk), TODAY, TODAY), '반복을 휴지통으로 보내요.');
    // B writes a memo of its own on a past round (no round row that day) while A's sheet is open.
    await b.commitOps([note(walk, '2026-12-05', '발목 조심')]);
    await drain(b);
    assert.equal(b.getHeld().length, 0);
    // A presses 반복 지우기 without having read it: this device puts it in the trash, the server stops it.
    const op = del(a, walk);
    await a.commitOps([op]);
    assert.ok(a.getRepeats().find(r => r.id === walk)!.deleted_at, 'before the answer this device shows it gone');
    await drain(a);
    assert.deepEqual([repeat(walk).deleted_at, repeat(walk).stopped_on], [null, TODAY], 'stopped today, not trashed');
    assert.deepEqual([receipt(op.opId).kind, receipt(op.opId).result, (receipt(op.opId).effect as { stopped?: string }).stopped], ['repeat.delete', 'applied', TODAY],
      'the receipt keeps the op as sent and says it stopped');
    const mine = a.getRepeats().find(r => r.id === walk)!;
    assert.deepEqual([mine.deleted_at, mine.stopped_on], [null, TODAY], 'A shows what the server did');
    assert.deepEqual([a.getSyncNotice()?.kind, a.getSyncNotice()?.taskId], ['repeat-kept', walk]);
    assert.equal(REPEAT_KEPT_NOTICE, '다른 기기에서 쓴 기록이 있어 지우지 않고 멈췄어요.');
    assert.deepEqual(projectRepeats(a.getRepeats(), a.getOccurrences(), TODAY, TODAY, TODAY).filter(r => r.repeat.id === walk), [], 'no round of it from today');
    assert.equal(a.getHeld().length, 0);
    // A repeat holding nothing goes to the trash as before.
    await a.commitOps([del(a, plain)]);
    await drain(a);
    assert.ok(repeat(plain).deleted_at && !repeat(plain).stopped_on);
    assert.equal(a.getSyncNotice()?.taskId, walk, 'no notice for the one that was deleted');
    // 31 days on, 휴지통 비우기: the deleted one goes; the stopped one and B's memo stay.
    clock.now = CLOCK + 31 * DAY + 1;
    assert.equal(purge(raw, clock.now), 'applied');
    assert.equal(rows().repeats!.some(r => r.id === plain), false, 'the empty one is purged');
    assert.deepEqual([repeat(walk).deleted_at, repeat(walk).stopped_on], [null, TODAY]);
    assert.deepEqual(rows().recordNotes!.filter(n => n.target_id === walk && !n.deleted_at).map(n => [n.day, n.fields.note]), [['2026-12-05', '발목 조심']]);
    await drain(b);
    assert.deepEqual(b.getRecordNotes().filter(n => n.target_id === walk && !n.deleted_at).map(n => n.fields.note), ['발목 조심'], 'B still reads it');
  } finally { a.close(); b.close(); }
});

test('a record on today: 반복 지우기 says it stops, stops today (r5d: today, not tomorrow) and keeps today\'s record; 그만두기 names today\'s record too', async () => {
  const { db, repeat, rows } = server();
  const a = await device(db);
  try {
    const words = newRepeatId();
    await a.commitOps([putRepeat(words, '단어 외우기')]);
    await a.commitOps([buildOccurrenceEditOp({ id: words }, TODAY, { memo: '오늘은 쉬어 감' })]);
    await drain(a);
    const h = held(a, words);
    assert.deepEqual(h, { any: true, today: true });
    assert.equal(repeatEndLine('delete', h, TODAY, TODAY), '기록이 있어서 지우지 않고 멈춰요. 오늘부터 안 나오고 기록은 그대로 남아요.');
    assert.equal(repeatEndLine('stop', h, TODAY, TODAY), '오늘부터 안 나와요. 오늘 기록까지 모두 남아요.');
    assert.equal(repeatDeletedText(h), '기록이 있어서 지우지 않고 멈췄어요');
    await a.commitOps([del(a, words)]);
    const mine = a.getRepeats().find(r => r.id === words)!;
    assert.deepEqual([mine.deleted_at, mine.stopped_on], [null, TODAY], 'this device read the record: it stops at once (one rule)');
    await drain(a);
    assert.deepEqual([repeat(words).deleted_at, repeat(words).stopped_on], [null, TODAY]);
    assert.equal(rows().occurrences!.find(o => o.repeat_id === words && o.day === TODAY)?.memo, '오늘은 쉬어 감', 'today\'s record stays');
    assert.ok(!a.getSyncNotice(), 'no notice: the confirmation already said it stops');
    // A record on another day only: 그만두기 says the past stays; a later round's 그만두기 names its day.
    assert.equal(repeatEndLine('stop', { any: true, today: false }, TODAY, TODAY), '오늘부터 안 나와요. 지난 기록은 남아요.');
    assert.equal(repeatEndLine('stop', NO_RECORDS, '2026-12-10', TODAY), '12/10부터 안 나와요. 기록은 그대로 남아요.');
    assert.equal(repeatDeletedText(NO_RECORDS), '반복을 지웠어요');
  } finally { a.close(); }
});

test('a delete queued offline since yesterday, sent after another device wrote a memo: stopped from the day it was made; the memo stays', async () => {
  const { db, repeat, rows } = server();
  const net = { online: true };
  const a = await device(db, net), b = await device(db);
  try {
    const run = newRepeatId();
    await a.commitOps([putRepeat(run, '달리기')]);
    await drain(a); await drain(b);
    net.online = false;
    const op = del(a, run, CLOCK - DAY);
    await a.commitOps([op]);
    await a.flush();
    assert.equal(rows().repeats!.find(r => r.id === run)!.deleted_at, null, 'still waiting on A');
    await b.commitOps([note(run, TODAY, '비 와서 실내')]);
    await drain(b);
    net.online = true;
    await drain(a);
    assert.deepEqual([repeat(run).deleted_at, repeat(run).stopped_on], [null, '2026-12-07'], 'the command\'s day (Seoul), not the day it arrived');
    assert.equal(rows().recordNotes!.find(n => n.target_id === run && n.day === TODAY)?.fields.note, '비 와서 실내');
    assert.equal(a.getSyncNotice()?.kind, 'repeat-kept');
    assert.equal(a.getHeld().length, 0);
  } finally { a.close(); b.close(); }
});

test('an older app\'s delete (no rule of its own) is stopped by the server too; a replay answers the same; one with no record is trashed', () => {
  const { repeat, receipt, raw } = server();
  const swim = newRepeatId(), empty = newRepeatId();
  assert.deepEqual(raw([putRepeat(swim, '수영'), putRepeat(empty, '빈 반복')]).map(r => r.result), ['applied', 'applied']);
  assert.equal(raw([buildOccurrenceEditOp({ id: swim }, '2026-12-03', { status: 'done', percent: 100, done_on: '2026-12-03' })])[0].result, 'applied');
  const op = { id: swim, opId: newOpId(), at: CLOCK, kind: 'repeat.delete', base: repeat(swim).seq, deleteBatch: newBatchId() } as TuOp;
  const device = newDeviceId();
  assert.equal(raw([op], device)[0].result, 'applied');
  assert.deepEqual([repeat(swim).deleted_at, repeat(swim).stopped_on], [null, TODAY]);
  assert.equal((receipt(op.opId).effect as { stopped?: string }).stopped, TODAY);
  assert.equal(raw([op], device)[0].result, 'applied', 'the same op again: the stored answer');
  assert.deepEqual(raw([{ ...op, opId: newOpId(), base: repeat(swim).seq } as TuOp], device).map(r => r.result), ['noop'], 'already stopped from today');
  const gone = { id: empty, opId: newOpId(), at: CLOCK, kind: 'repeat.delete', base: repeat(empty).seq, deleteBatch: newBatchId() } as TuOp;
  assert.equal(raw([gone])[0].result, 'applied');
  assert.ok(repeat(empty).deleted_at && !repeat(empty).stopped_on);
  assert.equal((receipt(gone.opId).effect as { stopped?: string }).stopped, undefined);
  // A repeat starting later holding a record stops on its start (never before it).
  assert.equal(stopFrom('2026-12-20', TODAY), '2026-12-20');
  assert.equal(seoulDay(Date.parse('2026-12-07T15:00:00Z')), TODAY, 'the server reads the day in Seoul');
});

test('되돌리기 of a delete the server stopped runs the repeat again; an undo never trashes a repeat holding a record (restore, create)', async () => {
  const { db, repeat, raw, rows } = server();
  const a = await device(db), b = await device(db);
  try {
    const yoga = newRepeatId();
    await a.commitOps([putRepeat(yoga, '요가')]);
    await drain(a); await drain(b);
    await b.commitOps([note(yoga, '2026-12-04', '허리 조심')]);
    await drain(b);
    const op = del(a, yoga);
    await a.commitOps([op]);
    await drain(a);
    assert.equal(repeat(yoga).stopped_on, TODAY);
    await a.undo({ firstOpId: op.opId });
    await drain(a);
    assert.deepEqual([repeat(yoga).deleted_at, repeat(yoga).stopped_on], [null, null], 'it runs again');
    assert.equal(a.getRepeats().find(r => r.id === yoga)!.stopped_on, null);
    assert.equal(rows().recordNotes!.filter(n => n.target_id === yoga && !n.deleted_at).length, 1);

    // A repeat back from the trash that then gets a record: undoing the restore would trash it again, so it stays.
    const tea = newRepeatId();
    await a.commitOps([putRepeat(tea, '차 마시기')]);
    await drain(a);
    await a.commitOps([del(a, tea)]);
    await drain(a);
    assert.ok(repeat(tea).deleted_at);
    const back = { id: tea, opId: newOpId(), at: CLOCK, kind: 'repeat.restore' } as TuOp;
    await a.commitOps([back]);
    await drain(a); await drain(b);
    assert.equal(repeat(tea).deleted_at, null);
    await b.commitOps([note(tea, '2026-12-06', '녹차')]);
    await drain(b);
    await a.undo({ firstOpId: back.opId });
    await drain(a);
    assert.equal(repeat(tea).deleted_at, null, 'kept: B\'s memo stays reachable and is never purged');
    assert.equal(a.getSyncNotice()?.kind, 'kept-other');
    // An older app's undo of its own create, after a record: the same (Codex r1 FIX 1, now on every apply path).
    const nap = newRepeatId(), dev = newDeviceId(), create = putRepeat(nap, '낮잠');
    raw([create], dev);
    raw([buildOccurrenceEditOp({ id: nap }, TODAY, { memo: '20분' })]);
    assert.equal(raw([{ id: nap, opId: newOpId(), at: CLOCK, kind: 'stage3.undo', undoOf: create.opId } as TuOp], dev)[0].result, 'kept-other');
    assert.equal(repeat(nap).deleted_at, null);
  } finally { a.close(); b.close(); }
});
