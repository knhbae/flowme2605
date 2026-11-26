import test from 'node:test';
import assert from 'node:assert/strict';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { TuMemoryBackend } from '../server/memory-backend';
import { newBatchId, newCmdId, newOpId, newTaskId } from '../model/ids';
import type { TuPutRow } from '../model/ops';
import { readExtra } from '../model/task-extra';
import { buildDurationChipOp, buildTimeGridDrop } from './time-grid-commands';
import { REPEAT_DRAG_TIP } from '../compute/time-grid';

const today = '2026-11-25';
const tomorrow = '2026-11-26';
const clock = Date.parse(today + 'T12:00:00Z');
const owner = 'pc-time-grid-cmd-fixture';

async function fixture(work: (s: TuActiveStore, server: TuMemoryBackend) => Promise<void>) {
  const server = new TuMemoryBackend([owner], () => clock);
  const storage = new Map<string, string>();
  const s = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async req => server.handle(owner, req),
    wait: async () => {},
  });
  try {
    await work(s, server);
  } finally {
    s.close();
  }
}

const row = (title: string, sort_key: string, extra: Partial<TuPutRow> = {}): TuPutRow => ({
  title, sort_key, do_unit: 'day', do_date: today, ...extra,
});

test('drop builds set-time, move-day, and clear-time commands; undo restores previous state', async () => {
  await fixture(async s => {
    const id = newTaskId();
    const other = newTaskId();
    await s.putTask(other, row('앞 할 일', 'A'));
    await s.putTask(id, row('보고서 초안', 'M'));
    await s.flush();

    // 1. List line -> grid sets do_time on same day while keeping sort_key.
    const setRes = buildTimeGridDrop(s, { kind: 'task', id }, { kind: 'set-time', day: today, time: '15:00' }, today);
    assert.equal(setRes.ok, true);
    if (!setRes.ok) return;
    assert.equal(setRes.ops.length, 1);
    assert.equal(setRes.ops[0].kind, 'task.move');
    if (setRes.ops[0].kind === 'task.move') {
      assert.equal(setRes.ops[0].sort_key, 'M', 'same-day time set keeps list order');
      assert.deepEqual(setRes.ops[0].to, { do_unit: 'day', do_date: today, do_time: '15:00' });
    }
    await s.commitOps(setRes.ops);
    await s.flush();
    assert.equal(s.getTask(id)?.do_date, today);
    assert.equal(s.getTask(id)?.do_time, '15:00:00');
    assert.equal(s.getTask(id)?.sort_key, 'M');

    // Undo restores do_time: null.
    await s.undo({ firstOpId: setRes.ops[0].opId });
    await s.flush();
    assert.equal(s.getTask(id)?.do_date, today);
    assert.equal(s.getTask(id)?.do_time, null);

    // 2. Move to another day and time.
    const moveRes = buildTimeGridDrop(s, { kind: 'task', id }, { kind: 'set-time', day: tomorrow, time: '10:30' }, today);
    assert.equal(moveRes.ok, true);
    if (!moveRes.ok) return;
    assert.equal(moveRes.view, tomorrow);
    await s.commitOps(moveRes.ops);
    await s.flush();
    assert.equal(s.getTask(id)?.do_date, tomorrow);
    assert.equal(s.getTask(id)?.do_time, '10:30:00');

    // Undo restores original day and null time.
    await s.undo({ firstOpId: moveRes.ops[0].opId });
    await s.flush();
    assert.equal(s.getTask(id)?.do_date, today);
    assert.equal(s.getTask(id)?.do_time, null);

    // 3. Set time, then drop on all-day row / list date head -> clears time.
    const set2 = buildTimeGridDrop(s, { kind: 'task', id }, { kind: 'set-time', day: today, time: '14:00' }, today);
    assert.equal(set2.ok, true);
    if (!set2.ok) return;
    await s.commitOps(set2.ops);
    await s.flush();
    assert.equal(s.getTask(id)?.do_time, '14:00:00');

    // Same time/day drop is a clean noop.
    const noop = buildTimeGridDrop(s, { kind: 'task', id }, { kind: 'set-time', day: today, time: '14:00' }, today);
    assert.deepEqual(noop, { ok: false, reason: 'noop' });

    const clearRes = buildTimeGridDrop(s, { kind: 'task', id }, { kind: 'clear-time', day: today }, today);
    assert.equal(clearRes.ok, true);
    if (!clearRes.ok) return;
    await s.commitOps(clearRes.ops);
    await s.flush();
    assert.equal(s.getTask(id)?.do_date, today);
    assert.equal(s.getTask(id)?.do_time, null);

    // Undo restores 14:00.
    await s.undo({ firstOpId: clearRes.ops[0].opId });
    await s.flush();
    assert.equal(s.getTask(id)?.do_time, '14:00:00');
  });
});

test('repeat occurrence drop is refused and past-24:00 drops are rejected', async () => {
  await fixture(async s => {
    const rep = buildTimeGridDrop(
      s,
      { kind: 'repeat', repeatId: 'repeat-00000000-0000-4000-8000-000000000001', day: today },
      { kind: 'set-time', day: today, time: '18:00' },
      today,
    );
    assert.deepEqual(rep, { ok: false, reason: 'repeat', message: REPEAT_DRAG_TIP });

    const id = newTaskId();
    await s.putTask(id, row('늦은 할 일', 'A'));
    await s.flush();
    // Unknown duration cannot drop at 23:30.
    const lateUnknown = buildTimeGridDrop(s, { kind: 'task', id }, { kind: 'set-time', day: today, time: '23:30' }, today);
    assert.deepEqual(lateUnknown, { ok: false, reason: 'midnight' });

    // Give it 2시간 duration -> 22:30 passes 24:00, 22:00 fits.
    const chip = buildDurationChipOp(s.getTask(id), '2시간');
    assert.equal(chip.ok, true);
    if (chip.ok) { await s.commitOps(chip.ops); await s.flush(); }
    assert.deepEqual(buildTimeGridDrop(s, { kind: 'task', id }, { kind: 'set-time', day: today, time: '22:30' }, today), { ok: false, reason: 'midnight' });
    assert.equal(buildTimeGridDrop(s, { kind: 'task', id }, { kind: 'set-time', day: today, time: '22:00' }, today).ok, true);
  });
});

test('duration chips write own_values.duration, preserve other keys, refuse time goals, and undo cleanly', async () => {
  await fixture(async s => {
    const id = newTaskId();
    await s.putTask(id, row('점심 약속', 'A', { do_time: '12:30' }));
    await s.flush();
    // Seed existing place + unparseable duration "한참".
    await s.commitOps([{
      kind: 'task.set', group: 'extra', id, opId: newOpId(), at: clock, base: s.getTask(id)!.seq,
      value: { own_values: { place: '강남역', duration: '한참' } },
    }]);
    await s.flush();

    const pick = buildDurationChipOp(s.getTask(id), '1시간');
    assert.equal(pick.ok, true);
    if (!pick.ok) return;
    assert.equal(pick.notice, '점심 약속 걸리는 시간을 1시간으로 정했어요');
    await s.commitOps(pick.ops);
    await s.flush();
    assert.deepEqual(readExtra(s.getTask(id)?.own_values), { place: '강남역', duration: '1시간' });

    await s.undo({ firstOpId: pick.ops[0].opId });
    await s.flush();
    assert.deepEqual(readExtra(s.getTask(id)?.own_values), { place: '강남역', duration: '한참' });

    // Task with a time goal refuses duration chips.
    const goalTaskId = newTaskId();
    await s.putTask(goalTaskId, row('독서', 'B', { do_time: '20:00' }));
    await s.flush();
    await s.commitOps([{
      kind: 'task.set', group: 'extra', id: goalTaskId, opId: newOpId(), at: clock, base: s.getTask(goalTaskId)!.seq,
      value: { own_values: { goal: { target: 40, unit: '분' } } },
    }]);
    await s.flush();
    assert.deepEqual(buildDurationChipOp(s.getTask(goalTaskId), '1시간'), { ok: false, reason: 'goal' });
  });
});

test('data safety: stale baseSeq never overwrites a newer change from another device (kept-other / conflict)', async () => {
  await fixture(async (s, server) => {
    const id = newTaskId();
    await s.putTask(id, row('주간 회의', 'A', { do_time: '09:00' }));
    await s.flush();
    const seenSeq = s.getTask(id)!.seq;

    // Another device updates both `when` and `extra` with a newer timestamp.
    const remoteApply = server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: seenSeq,
        deviceId: 'device-00000000-0000-4000-8000-0000000000bb',
        batchId: newBatchId(),
        commands: [{
          cmdId: newCmdId(),
          ops: [
            {
              kind: 'task.set', group: 'extra', id, opId: newOpId(), at: clock, base: seenSeq,
              value: { own_values: { duration: '2시간' } },
            },
            {
              kind: 'task.move', id, opId: newOpId(), at: clock, base: seenSeq, today,
              to: { do_unit: 'day', do_date: tomorrow, do_time: '11:00' }, sort_key: 'A',
            },
          ],
        }],
      },
    } as never);
    assert.equal(remoteApply.ok, true);

    // Local device submits stale duration chip pick ("30분") made earlier (clock - 1000) over seenSeq -> server returns kept-other.
    const staleChip = buildDurationChipOp(s.getTask(id), '30분', seenSeq);
    assert.equal(staleChip.ok, true);
    if (!staleChip.ok) return;
    const chipOp = { ...staleChip.ops[0], at: clock - 1000 };
    const chipRes = server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: seenSeq,
        deviceId: s.deviceId,
        batchId: newBatchId(),
        commands: [{ cmdId: newCmdId(), ops: [chipOp] }],
      },
    } as never) as { ok: boolean; value?: { results: { result: string }[] } };
    assert.equal(chipRes.ok, true);
    assert.equal(chipRes.value?.results[0].result, 'kept-other');

    // Local device submits stale drop ("15:00" today) with seenSeq -> server records conflict and keeps remote's tomorrow 11:00.
    const staleDrop = buildTimeGridDrop(s, { kind: 'task', id, baseSeq: seenSeq }, { kind: 'set-time', day: today, time: '15:00' }, today);
    assert.equal(staleDrop.ok, true);
    if (!staleDrop.ok) return;
    const dropRes = server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: seenSeq,
        deviceId: s.deviceId,
        batchId: newBatchId(),
        commands: [{ cmdId: newCmdId(), ops: staleDrop.ops }],
      },
    } as never) as { ok: boolean; value?: { results: { result: string }[] } };
    assert.equal(dropRes.ok, true);
    assert.equal(dropRes.value?.results[0].result, 'conflict');

    // Verify server state preserved both of the other device's newer values.
    const backup = server.inspectBackup(owner);
    const serverTask = backup.rows.tasks.find(t => t.id === id)!;
    assert.deepEqual(readExtra(serverTask.own_values), { duration: '2시간' });
    assert.equal(serverTask.do_date, tomorrow);
    assert.equal(serverTask.do_time, '11:00:00');
  });
});
