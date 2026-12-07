// 시각 알림 r4 원칙 1 (총괄 안 B, 12/7): conflicts are judged by version; a writer counts only on a mark this dispatcher (and 02)
// wrote. Each row compares the result under the earlier model (r3, 7850352c; Codex r3 reproduced the 'before' column) with
// the result now. Rows from before 02 are put on the synthetic server as they are stored (no v:2 marks).
import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId } from './ids';
import type { TuOp } from './ops';
import type { TuOccurrence, TuPreferenceRow } from './stage3';
import { isTuApplyResult } from './wire';
import { createFromLine, draftFromLine, occurrenceOf } from '../repeat/commands';
import { buildOccurrenceEditOp } from '../repeat/edit-model';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { seenSeq } from '../store/memory-store';

const TODAY = '2026-12-07';
const CLOCK = Date.parse(TODAY + 'T01:00:00Z');
const OWNER = 'alarm-r4-conflict-synthetic';
const PLACE = { do_unit: 'day' as const, do_date: TODAY, do_time: '14:00', sort_key: 'J', folder_id: null, parent_id: null };
const A = newDeviceId(), B = newDeviceId();

type Fixture = { backend: TuMemoryBackend; repeatId: string; send: (device: string, at: number, op: Record<string, unknown>) => string;
  occ: () => TuOccurrence; prefs: () => TuPreferenceRow | undefined };
async function fixture(seed?: { occ?: Partial<TuOccurrence>; settings?: Record<string, unknown>; seq?: number }): Promise<Fixture> {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(OWNER, req), wait: async () => {},
  });
  const id = newTaskId();
  await createFromLine(store, id, { ...draftFromLine(store, id, '약 먹기', PLACE, TODAY, true) }, undefined, true);
  await store.flush();
  const repeatId = store.getRepeats()[0].id;
  store.close();
  if (seed) {
    const rows = backend.inspectBackup(OWNER).rows;
    const stamp = new Date(CLOCK - 3_600_000).toISOString();
    const occurrences = seed.occ ? [{ repeat_id: repeatId, day: TODAY, status: 'open', percent: 0, time: '14:00:00', title_snapshot: '약 먹기',
      done_on: null, done_item_ids: [], detached_task_id: null, memo: null, ext: {}, at_ms: 0, device_id: A, seq: 6,
      created_at: stamp, updated_at: stamp, deleted_at: null, ...seed.occ } as TuOccurrence] : [];
    const preferences: TuPreferenceRow[] = seed.settings ? [{ id: 'account', settings: seed.settings as TuPreferenceRow['settings'], seq: 6, updated_at: stamp }] : [];
    backend.installMigration(OWNER, { ...rows, occurrences, preferences }, seed.seq ?? 10, 1);
  }
  const send = (device: string, at: number, op: Record<string, unknown>) => {
    const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
      commands: [{ cmdId: newCmdId(), ops: [{ opId: newOpId(), at, ...op } as TuOp] }] } });
    assert.ok(isTuApplyResult(r) && r.ok, JSON.stringify(r));
    const res = r.value.results[0];
    return res.result === 'rejected' ? 'rejected:' + res.reason : res.result;
  };
  const occ = () => backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === repeatId && o.day === TODAY)!;
  const prefs = () => backend.inspectBackup(OWNER).rows.preferences?.[0];
  return { backend, repeatId, send, occ, prefs };
}
const put = (repeatId: string, base: number, value: Record<string, unknown>) => ({ kind: 'occ.put', id: repeatId, day: TODAY, base, value });
const settings = (base: number, notifications: Record<string, unknown>) => ({ kind: 'settings.set', id: 'account', base, value: { notifications } });
const early = CLOCK - 120_000, mid = CLOCK - 60_000, late = CLOCK - 1_000;

type Row = { name: string; before: string; now: string; run: (f: Fixture) => string; check: (f: Fixture) => void;
  seed?: Parameters<typeof fixture>[0] };
const table: Row[] = [
  {
    name: 'P0-1: before 02, B saved 50 (recVer 5) and A\'s memo moved the row\'s writer to A; A\'s stale 5 arrives',
    seed: { occ: { percent: 50, memo: '식후', device_id: A, at_ms: mid, ext: { recVer: 5, textMarks: { memo: { s: 6, d: A } } } } },
    before: 'applied', now: 'kept-other',
    run: f => f.send(A, late, put(f.repeatId, 4, { percent: 5 })),
    check: f => assert.equal(f.occ().percent, 50),
  },
  {
    // r5 원칙 6: the round mute is out of v1, so this row carries the time alone.
    name: '추가 1: before 02, B saved 16:00 with textMarks {}; A\'s stale 14:00 arrives',
    seed: { occ: { time: '16:00:00', device_id: B, ext: { recVer: 0, textMarks: {} } } },
    before: 'applied', now: 'rejected:exists',
    run: f => f.send(A, late, put(f.repeatId, 4, { time: '14:00' })),
    check: f => assert.equal(f.occ().time?.slice(0, 5), '16:00'),
  },
  {
    name: '새 위험 1: B turned the morning summary off (settings seq 6); A\'s stale morning:true arrives from cursor 4',
    seed: { settings: { notifications: { morning: false } } },
    before: 'applied', now: 'kept-other',
    run: f => f.send(A, late, settings(4, { morning: true })),
    check: f => assert.equal((f.prefs()!.settings.notifications as Record<string, unknown>).morning, false),
  },
  {
    name: 'control: the same stale writes from the current base land (they saw it)',
    seed: { occ: { percent: 50, memo: '식후', device_id: A, at_ms: mid, ext: { recVer: 5, textMarks: { memo: { s: 6, d: A } } } },
      settings: { notifications: { morning: false } } },
    before: 'applied', now: 'applied',
    run: f => [f.send(A, late, put(f.repeatId, 6, { percent: 5 })), f.send(A, late, settings(6, { morning: true }))].join(),
    check: f => assert.deepEqual([f.occ().percent, (f.prefs()!.settings.notifications as Record<string, unknown>).morning], [5, true]),
  },
  {
    name: 'control: before 02, a device\'s own queued edits (memo, then time, both from the seq it saw) land — the pin',
    seed: { occ: { time: '16:00:00', device_id: B, ext: { recVer: 0, textMarks: {} } } },
    before: 'applied', now: 'applied',
    run: f => [f.send(A, late, put(f.repeatId, 6, { memo: '식후' })), f.send(A, late, put(f.repeatId, 6, { time: '15:00' })),
      f.send(A, late, put(f.repeatId, 6, { percent: 30 })), f.send(A, late, put(f.repeatId, 6, { percent: 40 }))].join(),
    check: f => assert.deepEqual([f.occ().memo, f.occ().time?.slice(0, 5), f.occ().percent], ['식후', '15:00', 40]),
  },
  {
    name: 'control: after 02, B\'s 50 then A\'s 5 made later without seeing it: the later one wins (기록 종류 v3 kept)',
    before: 'applied', now: 'applied',
    run: f => [f.send(B, mid, put(f.repeatId, 0, { percent: 50 })), f.send(A, late, put(f.repeatId, 0, { percent: 5 }))].join(),
    check: f => assert.equal(f.occ().percent, 5),
  },
  {
    name: 'control: after 02, B\'s 50 then A\'s 5 made earlier without seeing it: kept-other',
    before: 'kept-other', now: 'kept-other',
    run: f => { f.send(B, mid, put(f.repeatId, 0, { percent: 50 })); return f.send(A, early, put(f.repeatId, 0, { percent: 5 })); },
    check: f => assert.equal(f.occ().percent, 50),
  },
  {
    name: 'control: after 02, a device\'s own queued edits from base 0 (memo twice, 30 then 40) land',
    before: 'applied', now: 'applied',
    run: f => [f.send(A, late, put(f.repeatId, 0, { memo: 'a' })), f.send(A, late, put(f.repeatId, 0, { memo: 'b' })),
      f.send(A, late, put(f.repeatId, 0, { percent: 30 })), f.send(A, late, put(f.repeatId, 0, { percent: 40 }))].join(),
    check: f => assert.deepEqual([f.occ().memo, f.occ().percent], ['b', 40]),
  },
  {
    name: 'control: after 02, B\'s memo then A\'s stale memo from base 0: refused and held',
    before: 'rejected:exists', now: 'rejected:exists',
    run: f => { f.send(B, mid, put(f.repeatId, 0, { memo: 'B' })); return f.send(A, late, put(f.repeatId, 0, { memo: 'A' })); },
    check: f => assert.equal(f.occ().memo, 'B'),
  },
  {
    name: 'control: after 02, a device\'s own settings sequence from one cursor lands; another device\'s stale one does not',
    before: 'applied', now: 'applied',
    run: f => [f.send(A, late, settings(0, { morning: false })), f.send(A, late, settings(0, { morning: true })),
      f.send(A, late, settings(0, { morningTime: '07:30' }))].join(),
    check: f => {
      const n = f.prefs()!.settings.notifications as Record<string, unknown>;
      assert.deepEqual([n.morning, n.morningTime], [true, '07:30']);
      assert.equal(f.send(B, late, settings(0, { morning: false })), 'kept-other');
    },
  },
];

for (const row of table) {
  test(`r4 원칙 1 표: ${row.name} — before ${row.before}, now ${row.now}`, async () => {
    const f = await fixture(row.seed);
    const results = row.run(f).split(',');
    assert.equal(results[results.length - 1], row.now, results.join(','));
    assert.ok(results.every(r => r === results[results.length - 1] || r === 'applied'), results.join(','));
    row.check(f);
  });
}

test('r5 원칙 2: a round edit queued behind this device\'s unanswered one goes with the seq it last saw from the server, not 0', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const sent: { batch: { commands: { ops: { base: number }[] }[] } }[] = [];
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => { if (req.kind === 'apply') sent.push(req as never); return backend.handle(OWNER, req); }, wait: async () => {},
  });
  try {
    const id = newTaskId();
    await createFromLine(store, id, { ...draftFromLine(store, id, '약 먹기', PLACE, TODAY, true) }, undefined, true);
    await store.flush();
    const rep = store.getRepeats()[0];
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { memo: 'a' })]);
    await store.flush();
    const seen = occurrenceOf(store, rep.id, TODAY)!.seq;
    sent.length = 0;
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { percent: 30 }, occurrenceOf(store, rep.id, TODAY))]);
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { percent: 40 }, occurrenceOf(store, rep.id, TODAY))]);
    await store.flush();
    assert.deepEqual(sent.flatMap(r => r.batch.commands.flatMap(c => c.ops.map(o => o.base))), [seen, seen]);
    assert.equal(occurrenceOf(store, rep.id, TODAY)!.percent, 40);
    assert.equal(store.getHeld().length, 0);
  } finally { store.close(); }
});

test('r5 원칙 2 (Codex r4 P0-2): an editor opened over this device\'s unsent memo keeps the server version it saw; B\'s later time stays', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const sent: { batch: { commands: { ops: { base: number }[] }[] } }[] = [];
  let beforeApply: (() => void) | undefined;
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => {
      if (req.kind === 'apply') { sent.push(req as never); const hook = beforeApply; beforeApply = undefined; hook?.(); }
      return backend.handle(OWNER, req);
    }, wait: async () => {},
  });
  try {
    const id = newTaskId();
    await createFromLine(store, id, { ...draftFromLine(store, id, '약 먹기', PLACE, TODAY, true) }, undefined, true);
    await store.flush();
    const rep = store.getRepeats()[0];
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { memo: 'a' })]);
    await store.flush();
    const seen = occurrenceOf(store, rep.id, TODAY)!.seq;
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { memo: 'b' }, occurrenceOf(store, rep.id, TODAY))]);
    // The time editor opens over the unsent memo: the row on screen is this device's copy (seq 0); its base is the server's.
    const open = occurrenceOf(store, rep.id, TODAY)!;
    assert.deepEqual([open.seq, seenSeq(open)], [0, seen]);
    const base = seenSeq(open);
    // B saves 16:00 just before A's memo reaches the server; A then pulls B's version and its own.
    beforeApply = () => {
      const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: B,
        commands: [{ cmdId: newCmdId(), ops: [{ opId: newOpId(), at: CLOCK - 1_000, ...put(rep.id, seen, { time: '16:00' }) } as TuOp] }] } });
      assert.ok(isTuApplyResult(r) && r.ok && r.value.results[0].result === 'applied');
    };
    await store.flush();
    assert.ok(occurrenceOf(store, rep.id, TODAY)!.seq > seen, 'A now holds a later version');
    sent.length = 0;
    await store.commitOps([buildOccurrenceEditOp(rep, TODAY, { time: '14:30' }, occurrenceOf(store, rep.id, TODAY), base)]);
    await store.flush();
    assert.deepEqual(sent.flatMap(r => r.batch.commands.flatMap(c => c.ops.map(o => o.base))), [seen], 'sent with the base seen at open');
    const server = backend.inspectBackup(OWNER).rows.occurrences!.find(o => o.repeat_id === rep.id && o.day === TODAY)!;
    assert.deepEqual([server.time?.slice(0, 5), server.memo], ['16:00', 'b'], "B's time is not overwritten");
  } finally { store.close(); }
});
test('r5 원칙 2 (Codex r4 P1-5): undoing a settings change is a new write; A\'s change queued on the undone version stays out', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const sent: { batch: { commands: { ops: TuOp[] }[] } }[] = [];
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => { if (req.kind === 'apply') sent.push(req as never); return backend.handle(OWNER, req); }, wait: async () => {},
  });
  const send = (device: string, at: number, op: Record<string, unknown>) => {
    const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
      commands: [{ cmdId: newCmdId(), ops: [{ opId: newOpId(), at, ...op } as TuOp] }] } });
    assert.ok(isTuApplyResult(r) && r.ok, JSON.stringify(r));
    return r.value.results[0].result;
  };
  const morning = () => (backend.inspectBackup(OWNER).rows.preferences?.[0]?.settings.notifications as Record<string, unknown> | undefined)?.morningTime;
  try {
    await store.updateSettingsTracked!({ notifications: { morningTime: '07:30' } }, store.settingsBase!());
    await store.flush();
    await store.updateSettingsTracked!({ notifications: { morningTime: '09:00' } }, store.settingsBase!());
    await store.flush();
    const seen = store.settingsBase!();
    sent.length = 0;
    await store.undo();
    await store.flush();
    const undo = sent.flatMap(r => r.batch.commands.flatMap(c => c.ops))[0] as Extract<TuOp, { kind: 'settings.set' }>;
    assert.equal(undo.kind, 'settings.set', 'a settings write, not stage3.undo');
    assert.deepEqual(undo.value, { notifications: { morningTime: '07:30' } });
    assert.equal(morning(), '07:30');
    // Another device queued 07:00 on the version it saw before the undo: it does not land over the undo.
    assert.equal(send(A, late, settings(seen, { morningTime: '07:00' })), 'kept-other');
    assert.equal(morning(), '07:30');
  } finally { store.close(); }
});
test('r5 원칙 2 (Codex r4 P1-4): the quiet-hours editor sends only the end it changed, on the version seen when it opened', async () => {
  const f = await fixture({ settings: { notifications: { quiet: true, quietFrom: '22:00', quietTo: '07:00' } } });
  // B moves the end to 09:00 after A opened the editor on version 6; A changes only the start.
  assert.equal(f.send(B, mid, settings(6, { quietTo: '09:00' })), 'applied');
  assert.equal(f.send(A, late, settings(6, { quietFrom: '23:00' })), 'applied');
  const n = f.prefs()!.settings.notifications as Record<string, unknown>;
  assert.deepEqual([n.quietFrom, n.quietTo], ['23:00', '09:00'], "B's end stays");
  // Had A sent the end it did not touch, the server would keep B's (stale on that end), never 07:00.
  assert.notEqual(f.send(A, late, settings(6, { quietTo: '07:00' })), 'applied');
  assert.equal((f.prefs()!.settings.notifications as Record<string, unknown>).quietTo, '09:00');
});