import test from 'node:test';
import assert from 'node:assert/strict';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { TuMemoryBackend } from '../server/memory-backend';
import { planFlow } from '../server/flow-plan';
import { newBatchId, newCmdId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuPutRow } from '../model/ops';
import { readExtra, nextExtra } from '../model/task-extra';
import { transferTasks } from './commands';
import { buildDurationChipOp, buildDurationResizeOp, buildTimeGridDrop, patchDropBase } from './time-grid-commands';
import { FLOW_DRAG_TIP, isImportedFlowTask, REPEAT_DRAG_TIP } from '../compute/time-grid';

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

test('P1 regression (Codex A/B imported Flow sequence): cross-day drop is refused and stale same-day drop conflicts without overwriting B', async () => {
  const author = 'flow-author-fixture';
  const server = new TuMemoryBackend([author, owner], () => clock);

  const openStore = async () => {
    const storage = new Map<string, string>();
    return createTuStore({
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
  };

  // 1. Author publishes a 2-step synthetic Flow (step 1 on today 09:00, step 2 on tomorrow 15:00) and owner imports it.
  const srcFolderId = newFolderId();
  const folderRes = server.handle(author, {
    kind: 'apply',
    batch: {
      schema: 'flowme-tu-batch/1',
      epoch: 1,
      cursor: 0,
      deviceId: 'device-00000000-0000-4000-8000-0000000000aa',
      batchId: newBatchId(),
      commands: [{ cmdId: newCmdId(), ops: [{ kind: 'folder.put', id: srcFolderId, opId: newOpId(), at: clock, row: { title: '원본', sort_key: 'A' } }] }],
    },
  } as never);
  assert.equal(folderRes.ok, true);

  const draft = {
    title: '합성 Flow',
    summary: 'QA 재현용',
    authorLabel: '작성자',
    source: { kind: 'mine' as const, label: '', url: '' },
    anchor: 'first' as const,
    steps: [
      { id: 's1', title: '앞 단계', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day' as const, offset: 0 }, time: '09:00', dueOffset: null, subchecks: [], repeat: null },
      { id: 's2', title: '뒤 단계', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day' as const, offset: 1 }, time: '15:00', dueOffset: null, subchecks: [], repeat: null },
    ],
  };
  const createDraftPlan = planFlow(server.flowSnapshot(author), { kind: 'draft.create', epoch: 1, requestId: 'req-draft-1', folderId: srcFolderId, draft }, null, clock);
  server.commitFlow(author, createDraftPlan, 'req-draft-1', 'h1', 'draft.create');
  const flowId = createDraftPlan.outcome.flowId!;
  const headSeq = server.flowSnapshot(author).heads.find(h => h.id === flowId)!.seq;

  const publishPlan = planFlow(server.flowSnapshot(author), { kind: 'flow.publish', epoch: 1, requestId: 'req-pub-1', flowId, base: headSeq, confirmed: true }, null, clock);
  server.commitFlow(author, publishPlan, 'req-pub-1', 'h2', 'flow.publish');
  const published = server.publishedFlow(flowId)!;
  assert.ok(published);

  const importPlan = planFlow(server.flowSnapshot(owner), {
    kind: 'import.create',
    epoch: 1,
    requestId: 'req-imp-1',
    flowId: published.flowId,
    versionId: published.versionId,
    folderName: '가져온 Flow',
    today,
    choice: { anchor: today, selected: ['s1', 's2'], past: {} },
  }, published, clock);
  server.commitFlow(owner, importPlan, 'req-imp-1', 'h3', 'import.create');

  const storeA = await openStore();
  const storeB = await openStore();
  try {
    await storeA.flush();
    await storeB.flush();

    const step1 = storeA.getTasks().find(t => t.title === '앞 단계' && !t.deleted_at)!;
    assert.ok(step1, 'step 1 imported');
    assert.equal(isImportedFlowTask(step1), true);
    assert.equal(step1.do_date, today);
    assert.equal(step1.do_time, '09:00');

    // 2a. Context A changes step 1 on the same day to 11/25 10:00 (uses task.move with base).
    const moveA = buildTimeGridDrop(
      storeA,
      { kind: 'task', id: step1.id, baseSeq: step1.seq, originDay: step1.do_date },
      { kind: 'set-time', day: today, time: '10:00' },
      today,
    );
    assert.equal(moveA.ok, true);
    if (!moveA.ok) return;
    await storeA.commitOps(moveA.ops);
    await storeA.flush();
    const seenByA = storeA.getTask(step1.id)!;
    assert.equal(seenByA.do_time, '10:00:00');

    // 2b. Context B pulls and changes step 1 on the same day to 11/25 11:30.
    await storeB.flush();
    const seenByB = storeB.getTask(step1.id)!;
    assert.equal(seenByB.do_time, '10:00:00');
    const moveB = buildTimeGridDrop(
      storeB,
      { kind: 'task', id: step1.id, baseSeq: seenByB.seq, originDay: seenByB.do_date },
      { kind: 'set-time', day: today, time: '11:30' },
      today,
    );
    assert.equal(moveB.ok, true);
    if (!moveB.ok) return;
    await storeB.commitOps(moveB.ops);
    await storeB.flush();
    const seqAfterB = server.inspectBackup(owner).rows.tasks.find(t => t.id === step1.id)!.seq;
    assert.ok(seqAfterB > seenByA.seq);

    // 3a. Context A (still at stale seq from 10:00) tries to drag step 1 to 11/26 15:00 (cross-day) -> refused!
    const crossDayTime = buildTimeGridDrop(
      storeA,
      { kind: 'task', id: step1.id, baseSeq: seenByA.seq, originDay: today },
      { kind: 'set-time', day: tomorrow, time: '15:00' },
      today,
    );
    assert.deepEqual(crossDayTime, { ok: false, reason: 'flow', message: FLOW_DRAG_TIP });

    // Cross-day clear-time (to tomorrow all-day or list head) is also refused.
    const crossDayClear = buildTimeGridDrop(
      storeA,
      { kind: 'task', id: step1.id, baseSeq: seenByA.seq, originDay: today },
      { kind: 'clear-time', day: tomorrow },
      today,
    );
    assert.deepEqual(crossDayClear, { ok: false, reason: 'flow', message: FLOW_DRAG_TIP });

    // Server still keeps B's 11/25 11:30 untouched.
    const afterRefusal = server.inspectBackup(owner).rows.tasks.find(t => t.id === step1.id)!;
    assert.equal(afterRefusal.do_date, today);
    assert.equal(afterRefusal.do_time, '11:30:00');
    assert.equal(afterRefusal.seq, seqAfterB);

    // 3b. If Context A (still at stale seq) drags step 1 on the SAME day to 15:00, task.move carries base=seenByA.seq
    // and the server returns a conflict card without overwriting B's 11:30.
    const staleSameDay = buildTimeGridDrop(
      storeA,
      { kind: 'task', id: step1.id, baseSeq: seenByA.seq, originDay: today },
      { kind: 'set-time', day: today, time: '15:00' },
      today,
    );
    assert.equal(staleSameDay.ok, true);
    if (!staleSameDay.ok) return;
    assert.equal(staleSameDay.ops[0].kind, 'task.move');
    if (staleSameDay.ops[0].kind === 'task.move') {
      assert.equal(staleSameDay.ops[0].base, seenByA.seq);
    }
    const conflictRes = server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: seenByA.seq,
        deviceId: storeA.deviceId,
        batchId: newBatchId(),
        commands: [{ cmdId: newCmdId(), ops: staleSameDay.ops }],
      },
    } as never) as { ok: boolean; value?: { results: { result: string }[]; conflicts: { entity_id: string; grp: string }[] } };
    assert.equal(conflictRes.ok, true);
    assert.equal(conflictRes.value?.results[0].result, 'conflict');
    assert.equal(conflictRes.value?.conflicts.some(c => c.entity_id === step1.id && c.grp === 'when'), true);

    const finalTask = server.inspectBackup(owner).rows.tasks.find(t => t.id === step1.id)!;
    assert.equal(finalTask.do_date, today);
    assert.equal(finalTask.do_time, '11:30:00');

    // P2: duration chips still work on imported Flow tasks without a time goal, carrying baseSeq.
    const flowChip = buildDurationChipOp(storeB.getTask(step1.id), '1시간', finalTask.seq);
    assert.equal(flowChip.ok, true);
    if (flowChip.ok) {
      assert.equal(flowChip.ops[0].kind, 'task.set');
      if (flowChip.ops[0].kind === 'task.set') {
        assert.equal(flowChip.ops[0].group, 'extra');
        assert.equal(flowChip.ops[0].base, finalTask.seq);
      }
      await storeB.commitOps(flowChip.ops);
      await storeB.flush();
      assert.deepEqual(readExtra(storeB.getTask(step1.id)?.own_values), { duration: '1시간' });
    }
  } finally {
    storeA.close();
    storeB.close();
  }
});

test('P1 regression (Codex A/B stale order on all-day row & list date head): never overwrites B order and guards task.set(order)', async () => {
  const server = new TuMemoryBackend([owner], () => clock);

  const openStore = async () => {
    const storage = new Map<string, string>();
    return createTuStore({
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
  };

  const storeA = await openStore();
  const storeB = await openStore();
  try {
    // Seed normal task on 11/25 09:00 and a peer on 11/26 all-day.
    const id = newTaskId();
    const peerId = newTaskId();
    await storeA.putTask(id, row('일반 할 일', 'M', { do_date: today, do_time: '09:00' }));
    await storeA.putTask(peerId, row('다음 날 다른 일', 'T', { do_date: tomorrow, do_time: null }));
    await storeA.flush();
    await storeB.flush();

    // Step 1: A starts dragging the 11/25 timed block, capturing drag-start baseSeq and originDay='2026-11-25'.
    const dragStart = storeA.getTask(id)!;
    const dragBaseSeq = dragStart.seq;
    const dragOriginDay = dragStart.do_date;
    assert.equal(dragOriginDay, today);

    // Step 2: B moves the same task to 11/26 all-day with sort_key='F', and A syncs B's update before releasing.
    const bRow = storeB.getTask(id)!;
    const bMove = server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: bRow.seq,
        deviceId: storeB.deviceId,
        batchId: newBatchId(),
        commands: [{
          cmdId: newCmdId(),
          ops: [{
            kind: 'task.move',
            id,
            opId: newOpId(),
            at: clock,
            base: bRow.seq,
            today,
            to: { do_unit: 'day', do_date: tomorrow, do_time: null },
            sort_key: 'F',
          }],
        }],
      },
    } as never);
    assert.equal(bMove.ok, true);
    await storeA.flush();

    const syncedAtDrop = storeA.getTask(id)!;
    assert.equal(syncedAtDrop.do_date, tomorrow);
    assert.equal(syncedAtDrop.do_time, null);
    assert.equal(syncedAtDrop.sort_key, 'F');
    assert.ok(syncedAtDrop.seq > dragBaseSeq);

    // Step 3a: A drops on the 11/26 all-day row (clear-time) -> noop, zero ops, B's sort_key 'F' untouched.
    const allDayDrop = buildTimeGridDrop(
      storeA,
      { kind: 'task', id, baseSeq: dragBaseSeq, originDay: dragOriginDay },
      { kind: 'clear-time', day: tomorrow },
      today,
    );
    assert.deepEqual(allDayDrop, { ok: false, reason: 'noop' });

    // Step 3b: A drops on the 11/26 list date head (also clear-time) -> noop, zero ops, B's sort_key 'F' untouched.
    const listHeadDrop = buildTimeGridDrop(
      storeA,
      { kind: 'task', id, baseSeq: dragBaseSeq, originDay: dragOriginDay },
      { kind: 'clear-time', day: tomorrow },
      today,
    );
    assert.deepEqual(listHeadDrop, { ok: false, reason: 'noop' });

    const serverAfterNoop = server.inspectBackup(owner).rows.tasks.find(t => t.id === id)!;
    assert.equal(serverAfterNoop.do_date, tomorrow);
    assert.equal(serverAfterNoop.do_time, null);
    assert.equal(serverAfterNoop.sort_key, 'F');
    assert.equal(serverAfterNoop.seq, syncedAtDrop.seq);

    // Step 4: If B moved the task to 11/26 10:00 (timed) instead, A's clear-time drop carries dragBaseSeq and conflicts instead of overwriting B.
    const bTimed = server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: serverAfterNoop.seq,
        deviceId: storeB.deviceId,
        batchId: newBatchId(),
        commands: [{
          cmdId: newCmdId(),
          ops: [{
            kind: 'task.move',
            id,
            opId: newOpId(),
            at: clock + 1000,
            base: serverAfterNoop.seq,
            today,
            to: { do_unit: 'day', do_date: tomorrow, do_time: '10:00' },
            sort_key: 'F',
          }],
        }],
      },
    } as never);
    assert.equal(bTimed.ok, true);
    await storeA.flush();

    const staleClearTimed = buildTimeGridDrop(
      storeA,
      { kind: 'task', id, baseSeq: dragBaseSeq, originDay: dragOriginDay },
      { kind: 'clear-time', day: tomorrow },
      today,
    );
    assert.equal(staleClearTimed.ok, true);
    if (!staleClearTimed.ok) return;
    assert.equal(staleClearTimed.ops.length, 1);
    assert.equal(staleClearTimed.ops[0].kind, 'task.move');
    if (staleClearTimed.ops[0].kind === 'task.move') {
      assert.equal(staleClearTimed.ops[0].base, dragBaseSeq);
      assert.equal(staleClearTimed.ops[0].sort_key, 'F');
    }
    const conflictRes = server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: dragBaseSeq,
        deviceId: storeA.deviceId,
        batchId: newBatchId(),
        commands: [{ cmdId: newCmdId(), ops: staleClearTimed.ops }],
      },
    } as never) as { ok: boolean; value?: { results: { result: string }[] } };
    assert.equal(conflictRes.ok, true);
    assert.equal(conflictRes.value?.results[0].result, 'conflict');

    const serverAfterConflict = server.inspectBackup(owner).rows.tasks.find(t => t.id === id)!;
    assert.equal(serverAfterConflict.do_date, tomorrow);
    assert.equal(serverAfterConflict.do_time, '10:00:00');
    assert.equal(serverAfterConflict.sort_key, 'F');

    // Step 5: Peer reorder ops (task.set(order) for another row without a drag-start baseSeq) are skipped by patchDropBase.
    const minPeerId = newTaskId();
    const moveTaskId = newTaskId();
    await storeA.putTask(minPeerId, row('최소 정렬 키', ' ', { do_date: '2026-11-27', do_time: null }));
    await storeA.putTask(moveTaskId, row('옮길 일', 'M', { do_date: today, do_time: '09:00' }));
    await storeA.flush();
    const moveStartSeq = storeA.getTask(moveTaskId)!.seq;
    const crossDrop = buildTimeGridDrop(
      storeA,
      { kind: 'task', id: moveTaskId, baseSeq: moveStartSeq, originDay: today },
      { kind: 'clear-time', day: '2026-11-27' },
      today,
    );
    assert.equal(crossDrop.ok, true);
    if (!crossDrop.ok) return;
    assert.equal(crossDrop.ops.some(op => op.kind === 'task.set' && op.group === 'order'), false, 'peer reorder task.set(order) is skipped');
    assert.equal(crossDrop.ops.length, 1);
    assert.equal(crossDrop.ops[0].kind, 'task.move');
    if (crossDrop.ops[0].kind === 'task.move') {
      assert.equal(crossDrop.ops[0].base, moveStartSeq);
    }

    // Step 6: patchDropBase directly patches task.set(order) for the dragged task to baseSeq, and skips it when baseSeq is missing or for another task.
    const syntheticOrderSelf = { kind: 'task.set' as const, group: 'order' as const, id, opId: newOpId(), at: clock, base: 99, value: { sort_key: 'G' } };
    const syntheticOrderPeer = { kind: 'task.set' as const, group: 'order' as const, id: peerId, opId: newOpId(), at: clock, base: 99, value: { sort_key: 'H' } };
    const patchedWithBase = patchDropBase([syntheticOrderSelf, syntheticOrderPeer], id, 25);
    assert.equal(patchedWithBase.length, 1);
    assert.equal(patchedWithBase[0].id, id);
    if (patchedWithBase[0].kind === 'task.set') {
      assert.equal(patchedWithBase[0].base, 25);
    }
    const patchedWithoutBase = patchDropBase([syntheticOrderSelf, syntheticOrderPeer], id, undefined);
    assert.equal(patchedWithoutBase.length, 0);
  } finally {
    storeA.close();
    storeB.close();
  }
});

test('P1-2 regression (Codex A/B PC time drop vs reorder): same-day time drop preserves B order and undo keeps B order', async () => {
  let now = Date.parse('2026-11-26T12:00:00Z');
  const day = '2026-11-26';
  const server = new TuMemoryBackend([owner], () => now);
  const openStore = async () => {
    const storage = new Map<string, string>();
    return createTuStore({
      owner,
      database: memoryDatabase({ durable: true }),
      autoSync: false,
      tabs: {},
      now: () => now,
      open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
      storage: {
        getItem: k => storage.get(k) ?? null,
        setItem: (k, v) => { storage.set(k, v); },
        removeItem: k => { storage.delete(k); },
      },
      transport: async req => server.handle(owner, req),
      wait: async () => {},
    });
  };
  const a = await openStore();
  const b = await openStore();
  try {
    const id = newTaskId();
    const peerId = newTaskId();
    await a.putTask(id, { title: 'a', sort_key: 'G', do_unit: 'day', do_date: day, do_time: '09:00' });
    await a.putTask(peerId, { title: 'peer', sort_key: 'T', do_unit: 'day', do_date: day });
    await a.flush();
    await b.flush();

    const dragStart = a.getTask(id)!;
    now += 1_000;
    const reorder = transferTasks(b, [id], { rowId: peerId }, 'move', day);
    assert.equal(reorder.length, 1);
    assert.ok(reorder[0].kind === 'task.set' && reorder[0].group === 'order');
    await b.commitOps(reorder);
    await b.flush();

    const readServer = () => server.inspectBackup(owner).rows.tasks.find(t => t.id === id)!;
    const afterB = readServer();
    assert.ok(afterB.groups.order!.s > dragStart.seq);
    assert.notEqual(afterB.sort_key, 'G');
    assert.equal(a.getTask(id)?.sort_key, 'G', 'A has not pulled B reorder yet');

    now += 1_000;
    const drop = buildTimeGridDrop(
      a,
      { kind: 'task', id, baseSeq: dragStart.seq, originDay: day },
      { kind: 'set-time', day, time: '10:00' },
      day,
    );
    assert.equal(drop.ok, true);
    if (!drop.ok) return;
    await a.commitOps(drop.ops);
    await a.flush();
    await b.flush();

    const final = readServer();
    assert.equal(final.do_time, '10:00:00');
    assert.equal(final.sort_key, afterB.sort_key, 'B order is preserved, never reverted to G');
    assert.equal(final.groups.order?.d, b.deviceId);
    assert.equal(a.getTask(id)?.sort_key, afterB.sort_key);
    assert.equal(b.getTask(id)?.sort_key, afterB.sort_key);

    // Undoing A's time drop restores 09:00 while keeping B's order intact.
    now += 1_000;
    await a.undo({ firstOpId: drop.ops[0].opId });
    await a.flush();
    await b.flush();
    const afterUndo = readServer();
    assert.equal(afterUndo.do_time, '09:00:00');
    assert.equal(afterUndo.sort_key, afterB.sort_key);
  } finally {
    a.close();
    b.close();
  }
});

test('P1-3 regression (Codex A/B duration chip vs place): unsynced chip keeps B place (kept-other), synced chip merges place, stale same-field conflicts', async () => {
  let now = Date.parse('2026-11-26T12:00:00Z');
  const day = '2026-11-26';
  const server = new TuMemoryBackend([owner], () => now);
  const openStore = async () => {
    const storage = new Map<string, string>();
    return createTuStore({
      owner,
      database: memoryDatabase({ durable: true }),
      autoSync: false,
      tabs: {},
      now: () => now,
      open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
      storage: {
        getItem: k => storage.get(k) ?? null,
        setItem: (k, v) => { storage.set(k, v); },
        removeItem: k => { storage.delete(k); },
      },
      transport: async req => server.handle(owner, req),
      wait: async () => {},
    });
  };
  const a = await openStore();
  const b = await openStore();
  try {
    // Case 1: Codex exact sequence — A does NOT pull B's place before picking 30분 (later clock).
    const id = newTaskId();
    await a.putTask(id, { title: 'a', sort_key: 'G', do_unit: 'day', do_date: day, do_time: '09:00' });
    await a.flush();
    await b.flush();
    const opened = a.getTask(id)!;
    const bRow = b.getTask(id)!;

    now += 1_000;
    await b.commitOps([{
      kind: 'task.set', group: 'extra', id, opId: newOpId(), at: now, base: bRow.seq,
      value: { own_values: nextExtra(bRow.own_values, 'place', '시청') },
    }]);
    await b.flush();

    now += 1_000;
    const pick = buildDurationChipOp(a.getTask(id), '30분', opened.seq);
    assert.equal(pick.ok, true);
    if (!pick.ok) return;
    await a.commitOps(pick.ops);
    await a.flush();
    await b.flush();

    const readServer = (tid: string) => server.inspectBackup(owner).rows.tasks.find(t => t.id === tid)!;
    assert.deepEqual(readExtra(readServer(id).own_values), { place: '시청' }, 'B place is never wiped');
    assert.equal(a.getSyncNotice()?.kind, 'kept-other');
    assert.deepEqual(readExtra(a.getTask(id)?.own_values), { place: '시청' });

    // Case 2: A pulls B's place while popover is open (baseDuration still matches) -> merges place + duration cleanly.
    const id2 = newTaskId();
    await a.putTask(id2, { title: 'b', sort_key: 'H', do_unit: 'day', do_date: day, do_time: '11:00' });
    await a.flush();
    await b.flush();
    const opened2 = a.getTask(id2)!;
    now += 1_000;
    await b.commitOps([{
      kind: 'task.set', group: 'extra', id: id2, opId: newOpId(), at: now, base: b.getTask(id2)!.seq,
      value: { own_values: nextExtra(b.getTask(id2)!.own_values, 'place', '시청') },
    }]);
    await b.flush();
    await a.flush(); // A receives B's place while popover is open
    const mergedPick = buildDurationChipOp(a.getTask(id2), '30분', opened2.seq, readExtra(opened2.own_values).duration ?? null);
    assert.equal(mergedPick.ok, true);
    if (!mergedPick.ok) return;
    await a.commitOps(mergedPick.ops);
    await a.flush();
    assert.deepEqual(readExtra(readServer(id2).own_values), { place: '시청', duration: '30분' });

    // Case 3: B changes duration while popover is open -> A's stale pick against opened base yields kept-other.
    const opened3 = a.getTask(id2)!;
    now += 1_000;
    await b.flush();
    await b.commitOps([{
      kind: 'task.set', group: 'extra', id: id2, opId: newOpId(), at: now, base: b.getTask(id2)!.seq,
      value: { own_values: nextExtra(b.getTask(id2)!.own_values, 'duration', '2시간') },
    }]);
    await b.flush();
    await a.flush();
    const staleSameField = buildDurationChipOp(a.getTask(id2), '1시간', opened3.seq, readExtra(opened3.own_values).duration ?? null);
    assert.equal(staleSameField.ok, true);
    if (!staleSameField.ok) return;
    await a.commitOps(staleSameField.ops);
    await a.flush();
    assert.deepEqual(readExtra(readServer(id2).own_values), { place: '시청', duration: '2시간' });
    assert.equal(a.getSyncNotice()?.kind, 'kept-other');
  } finally {
    a.close();
    b.close();
  }
});

test('B4. drag resize & custom duration send base, protect concurrent changes (kept-other), undo cleanly, refuse Flow, and keep time goal intact', async () => {
  await fixture(async (s, server) => {
    // 1. Regular task resized to 75 min ("1시간 15분"): saves duration, keeps place, sends base, undoes cleanly.
    const id = newTaskId();
    await s.putTask(id, row('설계 회의', 'A', { do_time: '10:00' }));
    await s.flush();
    await s.commitOps([{
      kind: 'task.set', group: 'extra', id, opId: newOpId(), at: clock, base: s.getTask(id)!.seq,
      value: { own_values: { place: '회의실 A', duration: '30분' } },
    }]);
    await s.flush();
    const seen = s.getTask(id)!;

    const resized = buildDurationResizeOp(seen, 75, seen.seq, '30분');
    assert.equal(resized.ok, true);
    if (!resized.ok) return;
    assert.equal(resized.label, '1시간 15분');
    assert.equal(resized.ops[0].kind, 'task.set');
    if (resized.ops[0].kind === 'task.set') {
      assert.equal(resized.ops[0].base, seen.seq, 'sends observed base seq');
    }
    await s.commitOps(resized.ops);
    await s.flush();
    assert.deepEqual(readExtra(s.getTask(id)?.own_values), { place: '회의실 A', duration: '1시간 15분' });

    // Undo restores "30분" while keeping place intact.
    await s.undo({ firstOpId: resized.ops[0].opId });
    await s.flush();
    assert.deepEqual(readExtra(s.getTask(id)?.own_values), { place: '회의실 A', duration: '30분' });

    // 2. Stale resize base never overwrites another device's newer extra edit (kept-other).
    const staleBase = s.getTask(id)!.seq;
    const remoteRes = server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: staleBase,
        deviceId: 'device-00000000-0000-4000-8000-0000000000cc',
        batchId: newBatchId(),
        commands: [{
          cmdId: newCmdId(),
          ops: [{
            kind: 'task.set', group: 'extra', id, opId: newOpId(), at: clock + 5000, base: staleBase,
            value: { own_values: { place: '회의실 A', duration: '2시간' } },
          }],
        }],
      },
    } as never);
    assert.equal(remoteRes.ok, true);

    const staleResize = buildDurationResizeOp(s.getTask(id), 45, staleBase);
    assert.equal(staleResize.ok, true);
    if (!staleResize.ok) return;
    const staleApply = server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: staleBase,
        deviceId: s.deviceId,
        batchId: newBatchId(),
        commands: [{ cmdId: newCmdId(), ops: [{ ...staleResize.ops[0], at: clock - 1000 }] }],
      },
    } as never) as { ok: boolean; value?: { results: { result: string }[] } };
    assert.equal(staleApply.ok, true);
    assert.equal(staleApply.value?.results[0].result, 'kept-other');
    assert.deepEqual(readExtra(server.inspectBackup(owner).rows.tasks.find(t => t.id === id)!.own_values), { place: '회의실 A', duration: '2시간' });

    // 3. Task with a time goal: resize is refused (goal defines block length) and own_values stay untouched.
    const goalId = newTaskId();
    await s.putTask(goalId, row('독서', 'B', { do_time: '20:00' }));
    await s.flush();
    await s.commitOps([{
      kind: 'task.set', group: 'extra', id: goalId, opId: newOpId(), at: clock, base: s.getTask(goalId)!.seq,
      value: { own_values: { goal: { target: 40, unit: '분' } } },
    }]);
    await s.flush();
    const goalTask = s.getTask(goalId)!;
    assert.deepEqual(buildDurationResizeOp(goalTask, 90, goalTask.seq, null), { ok: false, reason: 'goal' });
    assert.deepEqual(readExtra(s.getTask(goalId)?.own_values), { goal: { target: 40, unit: '분' } });

    // 4. Bounds (< 15 min or past 24:00), midnight chip picks (recent & default), and imported Flow tasks are refused.
    assert.deepEqual(buildDurationResizeOp(s.getTask(id), 10), { ok: false, reason: 'bounds' });
    const lateId = newTaskId();
    await s.putTask(lateId, row('늦은 일', 'C', { do_time: '23:00' }));
    await s.flush();
    assert.deepEqual(buildDurationChipOp(s.getTask(lateId), '1시간 30분'), { ok: false, reason: 'midnight' }, 'recent 1시간 30분 chip refused at 23:00');
    assert.deepEqual(buildDurationChipOp(s.getTask(lateId), '2시간'), { ok: false, reason: 'midnight' }, 'default 2시간 chip refused at 23:00');
    assert.equal(buildDurationChipOp(s.getTask(lateId), '1시간').ok, true, '1시간 chip allowed at 23:00');
    assert.equal(buildDurationChipOp(s.getTask(lateId), '30분').ok, true, '30분 chip allowed at 23:00');

    const lateHalfId = newTaskId();
    await s.putTask(lateHalfId, row('아주 늦은 일', 'D', { do_time: '23:30' }));
    await s.flush();
    assert.deepEqual(buildDurationChipOp(s.getTask(lateHalfId), '45분'), { ok: false, reason: 'midnight' }, 'recent 45분 chip refused at 23:30');
    assert.deepEqual(buildDurationChipOp(s.getTask(lateHalfId), '1시간'), { ok: false, reason: 'midnight' }, 'default 1시간 chip refused at 23:30');
    assert.equal(buildDurationChipOp(s.getTask(lateHalfId), '30분').ok, true, '30분 chip allowed at 23:30');
    assert.deepEqual(buildDurationResizeOp(s.getTask(lateHalfId), 45), { ok: false, reason: 'bounds' });
    assert.equal(buildDurationResizeOp(s.getTask(lateHalfId), 30).ok, true);

    const flowTask = { ...s.getTask(id)!, origin: { import_id: 'imp-1', step_id: 's1', offset: 0 } };
    assert.deepEqual(buildDurationResizeOp(flowTask, 60), { ok: false, reason: 'flow' });
  });
});
