import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newRepeatId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { isTuApplyResult, isTuOp, type TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { createFromLine, detachOps, draftFromLine, getDraft, occurrenceOf, remainingEnd, splitSeries, stopSeries } from './commands';
import { projectRepeats } from './projection';
import {
  activeSeriesFor, buildOccurrenceEditOp, buildOccurrenceMenuItems, buildPromoteSplitOp,
  buildRepeatSplitOp, detailApplyNote, DETACH_NOTICE, DETACH_SUB_LINK, DETACH_SUB_PREFIX,
  handleHeldPromoteConflicts, isStalePromoteRepeat, ONCE_EDITED_NOTICE, ONCE_PROMOTE_LABEL,
  ONCE_TAG, occurrenceThisOnlyDiff, PROMOTE_CONFLICT_ACTION, PROMOTE_CONFLICT_NOTICE,
  promoteConfirmInfo, type WatchedPromote,
} from './edit-model';

const TODAY = '2026-11-26';
const DAY2 = '2026-11-27';
const DAY3 = '2026-11-28';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'repeat-edit-v11-synthetic';
const PLACE = { do_unit: 'day' as const, do_date: TODAY, do_time: '19:00', sort_key: 'J', folder_id: null, parent_id: null };

async function withFixture(
  work: (ctx: {
    store: TuActiveStore;
    backend: TuMemoryBackend;
    requests: TuRequest[];
    peerSend: (ops: TuOp[]) => void;
  }) => Promise<void>,
) {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const peer = newDeviceId();
  const store = await createTuStore({
    owner: OWNER,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async req => {
      requests.push(req);
      return backend.handle(OWNER, req);
    },
    wait: async () => {},
  });
  const peerSend = (ops: TuOp[]) => {
    const r = backend.handle(OWNER, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: 0,
        batchId: newBatchId(),
        deviceId: peer,
        commands: [{ cmdId: newCmdId(), ops }],
      },
    });
    assert.ok(isTuApplyResult(r) && r.ok);
    assert.equal(r.value.results[0].result, 'applied');
  };
  try {
    await work({ store, backend, requests, peerSend });
  } finally {
    store.close();
  }
}

async function settle(store: TuActiveStore) {
  await store.flush();
  assert.deepEqual(store.getHeld().map(h => [h.reason, h.ops.map(o => o.kind)]), []);
}

test('line edit builds occ.put only for title, time, and memo, and never splits the repeat', async () => {
  await withFixture(async ({ store, requests }) => {
    const tid = newTaskId();
    await createFromLine(store, tid, draftFromLine(store, tid, '운동 30분', PLACE, TODAY));
    await settle(store);
    const repeat = store.getRepeats()[0];
    requests.length = 0;

    // Title edit -> occ.put only
    const titleOp = buildOccurrenceEditOp(repeat, TODAY, { title_snapshot: '운동 40분' });
    assert.equal(titleOp.kind, 'occ.put');
    assert.equal(isTuOp(titleOp), true);
    await store.commitOps([titleOp]);
    await settle(store);

    // Time edit -> occ.put only
    const occ1 = occurrenceOf(store, repeat.id, TODAY)!;
    const timeOp = buildOccurrenceEditOp(repeat, TODAY, { time: '20:00' }, occ1);
    assert.equal(timeOp.kind, 'occ.put');
    assert.equal(isTuOp(timeOp), true);
    await store.commitOps([timeOp]);
    await settle(store);

    // Memo edit -> occ.put only
    const occ2 = occurrenceOf(store, repeat.id, TODAY)!;
    const memoOp = buildOccurrenceEditOp(repeat, TODAY, { memo: '오늘은 회의가 많음' }, occ2);
    assert.equal(memoOp.kind, 'occ.put');
    assert.equal(isTuOp(memoOp), true);
    await store.commitOps([memoOp]);
    await settle(store);

    const sentKinds = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops.map(o => o.kind)));
    assert.deepEqual(sentKinds, ['occ.put', 'occ.put', 'occ.put']);
    assert.equal(store.getRepeats().length, 1, 'repeat is not split by line edits');

    // Tomorrow still inherits original repeat values
    const tomorrow = projectRepeats(store.getRepeats(), store.getOccurrences(), DAY2, DAY2, TODAY)[0];
    assert.equal(tomorrow.title, '운동 30분');
    assert.equal(tomorrow.time?.slice(0, 5), '19:00');
    assert.equal(tomorrow.repeat.memo, null);

    // Today shows this-only diff
    const occ3 = occurrenceOf(store, repeat.id, TODAY)!;
    const diff = occurrenceThisOnlyDiff(repeat, occ3);
    assert.deepEqual(diff, {
      hasAny: true,
      title: true,
      time: true,
      memo: true,
      fields: ['제목', '시간', '메모'],
      summary: '이번만 바꾼 것: 제목 · 시간 · 메모',
    });
  });
});

test('promote builds a single repeat.split with base and memo goes forward only when ticked', async () => {
  await withFixture(async ({ store, requests }) => {
    const tid = newTaskId();
    await createFromLine(store, tid, { ...draftFromLine(store, tid, '운동 30분', PLACE, TODAY), memo: '기존 메모' });
    await settle(store);
    const repeat = store.getRepeats()[0];

    const editOp = buildOccurrenceEditOp(repeat, TODAY, {
      title_snapshot: '운동 40분',
      time: '20:00',
      memo: '오늘 무릎 아픔',
    });
    await store.commitOps([editOp]);
    await settle(store);

    const occ = occurrenceOf(store, repeat.id, TODAY)!;
    const confirm = promoteConfirmInfo(repeat, TODAY, occ);
    assert.equal(confirm.message, '제목 "운동 40분", 시간 20:00을 11/26부터 앞으로 모두에 적용할까요?');
    assert.deepEqual(confirm.memoOption, { label: '메모 "오늘 무릎 아픔"도 함께' });

    // 1. Without memo ticked: memo stays '기존 메모' on the new split series
    const opWithoutMemo = buildPromoteSplitOp(repeat, TODAY, occ, { includeMemo: false });
    assert.ok(opWithoutMemo);
    assert.equal(opWithoutMemo.kind, 'repeat.split');
    assert.equal(opWithoutMemo.base, repeat.seq);
    assert.equal(opWithoutMemo.day, TODAY);
    assert.equal(opWithoutMemo.row.title, '운동 40분');
    assert.equal(opWithoutMemo.row.time, '20:00');
    assert.equal(opWithoutMemo.row.memo, '기존 메모', 'memo NOT promoted when unticked');
    assert.equal(isTuOp(opWithoutMemo), true);

    requests.length = 0;
    await store.commitOps([opWithoutMemo]);
    await settle(store);

    const sentOps = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops));
    assert.deepEqual(sentOps.map(o => o.kind), ['repeat.split']);
    assert.equal(sentOps[0].kind === 'repeat.split' ? sentOps[0].base : -1, repeat.seq);

    // Future occurrences have promoted title & time, original memo
    const tomorrow = projectRepeats(store.getRepeats(), store.getOccurrences(), DAY2, DAY2, TODAY)[0];
    assert.equal(tomorrow.title, '운동 40분');
    assert.equal(tomorrow.time?.slice(0, 5), '20:00');
    assert.equal(tomorrow.repeat.memo, '기존 메모');

    // Active series on TODAY resolves to the new split repeat; only memo remains this-only
    const activeAfter = activeSeriesFor(
      store.getRepeats().find(r => r.id === repeat.id)!,
      store.getRepeats(),
      store.getOccurrences(),
      TODAY,
    );
    assert.equal(activeAfter.prev_repeat_id, repeat.id);
    const diffAfter = occurrenceThisOnlyDiff(activeAfter, occurrenceOf(store, repeat.id, TODAY));
    assert.deepEqual(diffAfter.fields, ['메모']);

    // 2. Memo-only diff: unticked returns null, ticked builds a single repeat.split with the memo
    assert.equal(buildPromoteSplitOp(activeAfter, TODAY, occurrenceOf(store, repeat.id, TODAY)!, { includeMemo: false }), null);
    const opWithMemo = buildPromoteSplitOp(activeAfter, TODAY, occurrenceOf(store, repeat.id, TODAY)!, { includeMemo: true });
    assert.ok(opWithMemo);
    assert.equal(opWithMemo.kind, 'repeat.split');
    assert.equal(opWithMemo.base, activeAfter.seq);
    assert.equal(opWithMemo.row.memo, '오늘 무릎 아픔');
    await store.commitOps([opWithMemo]);
    await settle(store);

    const day3 = projectRepeats(store.getRepeats(), store.getOccurrences(), DAY3, DAY3, TODAY)[0];
    assert.equal(day3.repeat.memo, '오늘 무릎 아픔');
  });
});

test('stale base on promote gives the conflict notice and keeps this-only occurrence values', async () => {
  await withFixture(async ({ store, peerSend }) => {
    const tid = newTaskId();
    await createFromLine(store, tid, draftFromLine(store, tid, '물 1.5리터', PLACE, TODAY));
    await settle(store);
    const repeat = store.getRepeats()[0];
    const staleBase = repeat.seq;

    // Device 1 edits today's occurrence (this-only)
    const editOp = buildOccurrenceEditOp(repeat, TODAY, {
      title_snapshot: '물 2리터',
      time: '21:00',
      memo: '오늘 더 마심',
    });
    await store.commitOps([editOp]);
    await settle(store);

    // Another device updates the repeat on the server (bumps repeat seq)
    peerSend([
      {
        id: repeat.id,
        opId: newOpId(),
        at: CLOCK + 1000,
        kind: 'repeat.stop',
        base: staleBase,
        day: DAY3,
      },
    ]);

    // Device 1 (not yet pulled) promotes using staleBase
    const occ = occurrenceOf(store, repeat.id, TODAY)!;
    const splitOp = buildPromoteSplitOp(repeat, TODAY, occ, { includeMemo: false, base: staleBase })!;
    assert.equal(splitOp.base, staleBase);

    const watched = new Map<string, WatchedPromote>([[splitOp.opId, { opId: splitOp.opId, repeatId: repeat.id, day: TODAY }]]);
    await store.commitOps([splitOp]);
    await store.flush();

    // Server refused with reason 'exists'; memory-store did not overwrite server repeat with rejected split
    assert.equal(store.getHeld().length, 1);
    assert.equal(store.getHeld()[0].reason, 'exists');
    assert.equal(store.getRepeats().find(r => r.id === repeat.id)?.stopped_on, DAY3);

    // Conflict watcher discards held split and raises exact conflict notice
    const notices: { notice: string; actionLabel: string; repeatId: string; day: string }[] = [];
    const handled = await handleHeldPromoteConflicts(store, watched, info => notices.push(info));
    assert.equal(handled, true);
    assert.deepEqual(notices, [
      {
        notice: PROMOTE_CONFLICT_NOTICE,
        actionLabel: PROMOTE_CONFLICT_ACTION,
        repeatId: repeat.id,
        day: TODAY,
      },
    ]);
    assert.equal(store.getHeld().length, 0, 'held conflict cleared after notice');

    // This-only occurrence values stay completely intact!
    const keptOcc = occurrenceOf(store, repeat.id, TODAY)!;
    assert.equal(keptOcc.title_snapshot, '물 2리터');
    assert.equal(keptOcc.time?.slice(0, 5), '21:00');
    assert.equal(keptOcc.memo, '오늘 더 마심');

    // Also verify synchronous stale detection helper after pull
    const latest = store.getRepeats().find(r => r.id === repeat.id);
    assert.equal(isStalePromoteRepeat(latest, staleBase, store.deviceId, TODAY), true);
  });
});

test('undo of a this-only edit restores original values and honors kept-other when another device edited since', async () => {
  await withFixture(async ({ store, peerSend }) => {
    const tid = newTaskId();
    await createFromLine(store, tid, { ...draftFromLine(store, tid, '운동 30분', PLACE, TODAY), memo: '반복 메모' });
    await settle(store);
    const repeat = store.getRepeats()[0];

    // 1. Edit newly created occurrence, then undo -> occurrence disappears and row reverts to repeat defaults
    const op1 = buildOccurrenceEditOp(repeat, TODAY, { title_snapshot: '운동 45분' });
    await store.commitOps([op1]);
    await settle(store);
    assert.equal(occurrenceOf(store, repeat.id, TODAY)?.title_snapshot, '운동 45분');

    await store.undo({ firstOpId: op1.opId });
    await settle(store);
    assert.equal(occurrenceOf(store, repeat.id, TODAY), undefined);
    const afterUndo1 = projectRepeats(store.getRepeats(), store.getOccurrences(), TODAY, TODAY, TODAY)[0];
    assert.equal(afterUndo1.title, '운동 30분');

    // 2. Edit title, then edit time, then undo time -> title stays, time reverts to 19:00
    const op2 = buildOccurrenceEditOp(repeat, TODAY, { title_snapshot: '운동 40분' });
    await store.commitOps([op2]);
    await settle(store);
    const op3 = buildOccurrenceEditOp(repeat, TODAY, { time: '21:30' }, occurrenceOf(store, repeat.id, TODAY));
    await store.commitOps([op3]);
    await settle(store);
    assert.equal(occurrenceOf(store, repeat.id, TODAY)?.time?.slice(0, 5), '21:30');

    await store.undo({ firstOpId: op3.opId });
    await settle(store);
    assert.equal(occurrenceOf(store, repeat.id, TODAY)?.title_snapshot, '운동 40분');
    assert.equal(occurrenceOf(store, repeat.id, TODAY)?.time?.slice(0, 5), '19:00');

    // 3. Another device modifies the occurrence after our memo edit -> undo yields kept-other and keeps other device's edit
    const op4 = buildOccurrenceEditOp(repeat, TODAY, { memo: '내 메모' }, occurrenceOf(store, repeat.id, TODAY));
    await store.commitOps([op4]);
    await settle(store);
    const seqAfterOp4 = occurrenceOf(store, repeat.id, TODAY)!.seq;

    peerSend([
      {
        id: repeat.id,
        opId: newOpId(),
        at: CLOCK + 5000,
        kind: 'occ.put',
        day: TODAY,
        base: seqAfterOp4,
        value: { memo: '다른 기기 메모' },
      },
    ]);
    await store.undo({ firstOpId: op4.opId });
    await settle(store);
    assert.equal(store.getSyncNotice()?.kind, 'kept-other');
    assert.equal(occurrenceOf(store, repeat.id, TODAY)?.memo, '다른 기기 메모');
  });
});

test('occurrence menu order matches spec, removes 제목 고치기/시간 바꾸기, and shows 앞으로 모두에 적용 only with this-only changes', () => {
  const noDiff = { hasAny: false, title: false, time: false, memo: false, fields: [] as ('제목' | '시간' | '메모')[], summary: '' };
  const withDiff = { hasAny: true, title: true, time: false, memo: false, fields: ['제목'] as ('제목' | '시간' | '메모')[], summary: '이번만 바꾼 것: 제목' };

  const withoutChanges = buildOccurrenceMenuItems({ past: false, pastRule: false, isSkipped: false, hasGoal: false, diff: noDiff });
  assert.deepEqual(
    withoutChanges.map(i => i.label),
    ['이번은 안 함', '옮기기', '반복 자세히', '진행률', '반복 그만두기', '반복 지우기'],
  );
  assert.equal(withoutChanges.find(i => i.key === 'date')?.sub, '이번만 · 일반 할 일로 떼어 냄');
  assert.ok(!withoutChanges.some(i => i.label === '제목 고치기' || i.label === '시간 바꾸기'));
  assert.ok(!withoutChanges.some(i => i.key === 'promote'));

  const withChanges = buildOccurrenceMenuItems({ past: false, pastRule: false, isSkipped: false, hasGoal: false, diff: withDiff });
  assert.deepEqual(
    withChanges.map(i => i.label),
    ['이번은 안 함', '옮기기', '앞으로 모두에 적용', '반복 자세히', '진행률', '반복 그만두기', '반복 지우기'],
  );
  const promoteItem = withChanges.find(i => i.key === 'promote')!;
  assert.equal(promoteItem.sub, '이번만 바꾼 것: 제목');
  assert.equal(promoteItem.highlight, true);

  // Goal repeat omits 진행률; past view omits 옮기기; skipped shows 다시 하기
  const goalPast = buildOccurrenceMenuItems({ past: true, pastRule: false, isSkipped: true, hasGoal: true, diff: withDiff });
  assert.deepEqual(
    goalPast.map(i => i.label),
    ['다시 하기', '앞으로 모두에 적용', '반복 자세히', '반복 그만두기', '반복 지우기'],
  );
});

test('detach notice wording, detail apply note, and 반복 자세히 memo/folder split + undo', async () => {
  assert.equal(ONCE_EDITED_NOTICE, '이번 회차만 바꿨어요');
  assert.equal(ONCE_PROMOTE_LABEL, '앞으로 모두에 적용');
  assert.equal(ONCE_TAG, '이번만');
  assert.equal(DETACH_NOTICE, '반복에서 떼어 일반 할 일이 되었어요');
  assert.equal(DETACH_SUB_PREFIX + DETACH_SUB_LINK, '요일 · 날짜를 앞으로 바꾸려면 반복 자세히 ›');
  assert.equal(detailApplyNote('2026-11-26'), '제목·목표·언제·어디·메모는 이 회차(11월 26일 목)부터 앞으로 모두에 적용돼요');

  await withFixture(async ({ store }) => {
    const folderId = newFolderId();
    await store.putFolder(folderId, '건강', 'J');
    const tid = newTaskId();
    await createFromLine(store, tid, draftFromLine(store, tid, '운동 30분', PLACE, TODAY));
    await settle(store);
    const repeat = store.getRepeats()[0];

    // 1. Detach + undo
    const dOps = detachOps(store, repeat, TODAY, { do_unit: 'day', do_date: DAY2, do_time: '19:00' });
    await store.commitOps(dOps);
    await settle(store);
    assert.equal(occurrenceOf(store, repeat.id, TODAY)?.status, 'detached');
    await store.undo({ firstOpId: dOps[0].opId });
    await settle(store);
    assert.equal(occurrenceOf(store, repeat.id, TODAY), undefined);

    // 2. 반복 자세히 saves memo & folder via single repeat.split with base, undo restores original
    const liveRepeat = store.getRepeats().find(r => r.id === repeat.id)!;
    const splitOp = buildRepeatSplitOp(liveRepeat, TODAY, {
      ...getDraft(liveRepeat),
      start_date: TODAY,
      ends: remainingEnd(liveRepeat, TODAY),
      folder_id: folderId,
      memo: '비 오면 실내 자전거.',
    });
    assert.equal(splitOp.kind, 'repeat.split');
    assert.equal(splitOp.base, liveRepeat.seq);
    assert.equal(isTuOp(splitOp), true);
    await store.commitOps([splitOp]);
    await settle(store);

    const nextSeries = store.getRepeats().find(r => r.prev_repeat_id === repeat.id)!;
    assert.equal(nextSeries.folder_id, folderId);
    assert.equal(nextSeries.memo, '비 오면 실내 자전거.');

    await store.undo({ firstOpId: splitOp.opId });
    await settle(store);
    assert.ok(store.getRepeats().find(r => r.id === nextSeries.id)?.deleted_at);
    assert.equal(store.getRepeats().find(r => r.id === repeat.id)?.stopped_on, null);
  });
});

test('P1-4 regression (Codex A/B repeat occurrence time edit): stale time edit becomes exists conflict and keeps B time', async () => {
  let now = Date.parse(TODAY + 'T12:00:00Z');
  const server = new TuMemoryBackend([OWNER], () => now);
  const openStore = async () => {
    const storage = new Map<string, string>();
    return createTuStore({
      owner: OWNER,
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
      transport: async req => server.handle(OWNER, req),
      wait: async () => {},
    });
  };
  const a = await openStore();
  const b = await openStore();
  try {
    const id = newRepeatId();
    await a.commitOps([{
      kind: 'repeat.put', id, opId: newOpId(), at: now,
      row: { title: 'repeat', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, time: '09:00' },
    }]);
    await a.flush();
    await b.flush();
    const repeat = a.getRepeats().find(row => row.id === id)!;

    // B saves 10:00 on TODAY.
    now += 1_000;
    await b.commitOps([buildOccurrenceEditOp(repeat, TODAY, { time: '10:00' }, undefined, 0)]);
    await b.flush();
    const readServerOcc = () => server.inspectBackup(OWNER).rows.occurrences.find(row => row.repeat_id === id && row.day === TODAY)!;
    assert.equal(readServerOcc().time?.slice(0, 5), '10:00');
    assert.equal(a.getOccurrences().some(row => row.repeat_id === id && row.day === TODAY), false);

    // A (unsynced, later timestamp) saves 11:00 with base 0 -> rejected with exists, B's 10:00 stays.
    now += 1_000;
    const staleA = buildOccurrenceEditOp(repeat, TODAY, { time: '11:00' }, undefined, 0);
    await a.commitOps([staleA]);
    await a.flush();
    await b.flush();

    assert.equal(readServerOcc().time?.slice(0, 5), '10:00', 'B time is never overwritten by stale A');
    assert.equal(a.getHeld().length, 1);
    assert.equal(a.getHeld()[0].reason, 'exists');
    assert.equal(a.getOccurrences().find(row => row.repeat_id === id && row.day === TODAY)?.time?.slice(0, 5), '10:00');

    // Independent field (memo) edited by A still lands cleanly without overwriting B's 10:00.
    await a.discardHeld(a.getHeld()[0].cmdId);
    now += 1_000;
    await a.commitOps([buildOccurrenceEditOp(repeat, TODAY, { memo: '독립 메모' }, undefined, 0)]);
    await a.flush();
    assert.equal(a.getHeld().length, 0);
    assert.equal(readServerOcc().time?.slice(0, 5), '10:00');
    assert.equal(readServerOcc().memo, '독립 메모');
  } finally {
    a.close();
    b.close();
  }
});

test('P1-5 regression (Codex repeat title notice scope): notice promotes only edited field while menu promotes all listed fields', async () => {
  await withFixture(async ({ store, backend }) => {
    const id = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put', id, opId: newOpId(), at: CLOCK,
      row: { title: 'original title', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, time: '09:00' },
    }]);
    await settle(store);
    const series = store.getRepeats().find(row => row.id === id)!;

    // 1. User changes occurrence time to 10:00 (this-only), then changes title to 'new title' (this-only).
    await store.commitOps([buildOccurrenceEditOp(series, TODAY, { time: '10:00' })]);
    await settle(store);
    const readOcc = () => occurrenceOf(store, id, TODAY)!;
    await store.commitOps([buildOccurrenceEditOp(series, TODAY, { title_snapshot: 'new title' }, readOcc())]);
    await settle(store);

    // 2. Title notice promotes ONLY 'title'; earlier time 10:00 stays this-only and successor keeps 09:00.
    const titlePromote = buildPromoteSplitOp(series, TODAY, readOcc(), { fields: ['title'], base: series.seq });
    assert.ok(titlePromote);
    await store.commitOps([titlePromote]);
    await settle(store);

    const successor = backend.inspectBackup(OWNER).rows.repeats.find(r => r.prev_repeat_id === id)!;
    assert.equal(successor.title, 'new title');
    assert.equal(successor.time?.slice(0, 5), '09:00', 'title notice must not promote earlier time edit');

    // Today's occurrence still shows time as this-only diff against the successor series.
    const active = activeSeriesFor(
      store.getRepeats().find(r => r.id === id)!,
      store.getRepeats(),
      store.getOccurrences(),
      TODAY,
    );
    assert.equal(active.id, successor.id);
    assert.deepEqual(occurrenceThisOnlyDiff(active, readOcc()).fields, ['시간']);
  });
});

test('P2-1 regression (Codex non-preview exists handling): non-preview splitSeries retains local split projection after exists rejection', async () => {
  let now = Date.parse(TODAY + 'T12:00:00Z');
  const server = new TuMemoryBackend([OWNER], () => now);
  const openStore = async () => {
    const storage = new Map<string, string>();
    return createTuStore({
      owner: OWNER,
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
      transport: async req => server.handle(OWNER, req),
      wait: async () => {},
    });
  };
  const a = await openStore();
  const b = await openStore();
  try {
    const id = newRepeatId();
    const draft = { title: 'original title', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' } } as const;
    await a.commitOps([{ kind: 'repeat.put', id, opId: newOpId(), at: now, row: draft }]);
    await a.flush();
    await b.flush();
    const aSeries = a.getRepeats().find(r => r.id === id)!;
    const bSeries = b.getRepeats().find(r => r.id === id)!;

    await stopSeries(b, bSeries, DAY2, TODAY);
    await b.flush();

    // Non-preview RepeatList calls splitSeries directly.
    await splitSeries(a, aSeries, TODAY, { ...draft, title: 'local conflicting title' });
    await a.flush();

    const held = a.getHeld()[0];
    assert.equal(held?.reason, 'exists');
    const heldSplit = held.ops.find(op => op.kind === 'repeat.split');
    assert.ok(heldSplit && heldSplit.kind === 'repeat.split');
    assert.equal(
      a.getRepeats().some(r => r.id === heldSplit.newId),
      true,
      'non-preview held split keeps its local projection after exists rejection',
    );
  } finally {
    a.close();
    b.close();
  }
});
