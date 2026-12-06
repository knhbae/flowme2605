// next14c 2차 A: 저장 확인 뒤에만 보상(궤적·'오늘 끝낸 것' 시트·발자국 알림) + 503/오프라인 대기·취소 + 400 체크만 거절/메모 보관 분기.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CHECK_REJECTED_TEXT,
  extractRejectedChecks,
  hasHeldCompletionNote,
  isCheckOnlyHeld,
  partitionTodayCompletions,
  pendingDonePhaseForRow,
} from '../../../../lib/flow/task-unit/compute/confirmed-done';
import { computeTodayTrace, readFootprintShownToday, type RewardStorage } from '../../../../lib/flow/task-unit/compute/reward';
import { newFolderId, newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => {
  m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) });
};
Object.assign(globalThis, { React });

const { TodayTraceBar, TodayDoneSheet } = req('./TodayTrace') as typeof import('./TodayTrace');
const { createFootprintWatcher, FOOTPRINT_ALONE_MS } = req('./use-footprint-toast') as typeof import('./use-footprint-toast');
const { applyFootprintAlone, canReceiveFootprintAlone, D4Snackbar, noticeFolderIds, retryRejectedCheck } = req('../today/D4Snackbar') as typeof import('../today/D4Snackbar');
const { TodayDoneFold } = req('../today/TodayDoneFold') as typeof import('../today/TodayDoneFold');
const { TodayInlineBlock } = req('../today/TodayInlineBlock') as typeof import('../today/TodayInlineBlock');
const { RepeatRowV4 } = req('../repeat/RepeatRowV4') as typeof import('../repeat/RepeatRowV4');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
const { buildTaskBlocks, blockKey } = req('../../../../lib/flow/task-unit/compute/today-window') as typeof import('../../../../lib/flow/task-unit/compute/today-window');
const { projectRepeats } = req('../../../../lib/flow/task-unit/repeat/projection') as typeof import('../../../../lib/flow/task-unit/repeat/projection');

const TODAY = '2026-12-06';

function memStorage(): RewardStorage {
  const m = new Map<string, string>();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } };
}

test('next14c A: 503·오프라인 대기 중 보상 미반영 + 줄에 체크·취소선·대기 문구 유지 + 취소 가능 + 200 확정 시 1회 반영', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const owner = 'owner-a-offline';
  let clock = Date.parse('2026-12-06T05:00:00Z');
  let mode: 'ok' | 'unavailable' = 'ok';
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => mode === 'ok',
    transport: async req => {
      if (mode === 'unavailable' && req.kind === 'apply') {
        return { ok: false, reason: 'unavailable' as const };
      }
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });

  try {
    const fId = newFolderId();
    const t1 = newTaskId();
    const t2 = newTaskId();
    await store.putFolder(fId, '장보기', 'A');
    await store.putTask(t1, { title: '저녁 장보기', do_unit: 'day', do_date: TODAY, folder_id: fId, sort_key: 'A' });
    await store.putTask(t2, { title: '카드값 확인', do_unit: 'day', do_date: TODAY, folder_id: fId, sort_key: 'B' });
    await store.flush();

    const storage = memStorage();
    const footprints: string[] = [];
    const watcher = createFootprintWatcher(store, fp => footprints.push(fp.text), {
      getToday: () => TODAY,
      storage,
      now: () => clock,
    });

    // 1) 오프라인(503)에서 t1 완료 체크
    mode = 'unavailable';
    await store.setDone(t1, true, TODAY);
    await store.flush();

    assert.equal(store.getTask(t1)?.status, 'done', '줄 자체는 체크·취소선 유지');
    assert.equal(pendingDonePhaseForRow(store, 'task', t1, TODAY, true), 'waiting');

    // 궤적 바: 확정 0건이므로 문구 숨김, 대기 1건
    const barOffline = renderToStaticMarkup(
      React.createElement(TodayTraceBar, {
        store,
        owner,
        tasks: store.getTasks(),
        repeats: store.getRepeats(),
        occurrences: store.getOccurrences(),
        today: TODAY,
        hour: 14,
      }),
    );
    assert.match(barOffline, /data-reward-count="0"/);
    assert.match(barOffline, /data-reward-pending="1"/);
    assert.doesNotMatch(barOffline, /data-reward-trace-label/, '확정 0건이면 궤적 옆 문구 숨김');

    // TodayDoneFold: 체크 유지 + 취소 가능(disabled 아님) + '연결되면 저장돼요'
    const foldHtml = renderToStaticMarkup(
      React.createElement(TodayDoneFold, {
        store,
        today: TODAY,
        entries: [{ kind: 'task', key: 'task:' + t1, task: store.getTask(t1)!, folderTitle: '장보기', time: null }],
        hasAnyFolder: true,
        open: true,
        onToggle: () => {},
      }),
    );
    assert.match(foldHtml, /data-tu-done-pending="waiting"/);
    assert.match(foldHtml, /연결되면 저장돼요/);
    assert.match(foldHtml, /aria-pressed="true"/);
    assert.doesNotMatch(foldHtml, /data-v4-done-uncheck="[^"]+"[^>]*disabled/, '다시 눌러 취소 가능');

    // 시트: 확정 0건 + 아래 '저장하는 중' 구역
    const partOffline = partitionTodayCompletions({
      store,
      tasks: store.getTasks(),
      repeats: store.getRepeats(),
      occurrences: store.getOccurrences(),
      today: TODAY,
    });
    assert.equal(partOffline.pendingItems.length, 1);
    assert.equal(partOffline.pendingItems[0].statusText, '연결되면 저장돼요');
    const sheetOffline = renderToStaticMarkup(
      React.createElement(TodayDoneSheet, {
        trace: computeTodayTrace({ tasks: partOffline.confirmedTasks, repeats: [], occurrences: [], today: TODAY }),
        pendingItems: partOffline.pendingItems,
        close: () => {},
      }),
    );
    assert.match(sheetOffline, /아직 끝낸 일이 없어요\./);
    assert.match(sheetOffline, /저장하는 중/);
    assert.match(sheetOffline, /저녁 장보기/);
    assert.match(sheetOffline, /연결되면 저장돼요/);

    // 발자국 알림: 아직 미확정이므로 350ms 지나도 0회
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 100);
    assert.deepEqual(footprints, []);
    assert.equal(readFootprintShownToday(storage, owner, TODAY).size, 0);

    // 2) 대기 중 t2 체크했다가 다시 눌러 취소 -> 확정·대기 모두에서 제거
    await store.setDone(t2, true, TODAY);
    assert.equal(pendingDonePhaseForRow(store, 'task', t2, TODAY, true), 'waiting');
    await store.setDone(t2, false, TODAY);
    assert.equal(store.getTask(t2)?.status, 'open');
    assert.equal(pendingDonePhaseForRow(store, 'task', t2, TODAY, false), null);

    // 3) 온라인 복구 + 200 확정 -> 궤적 1건('오늘 1개 끝냈어요'), 대기 0건, 발자국 1회만 방출
    mode = 'ok';
    await store.flush();
    t.mock.timers.tick(50);

    assert.equal(footprints.length, 1, '200 확정 뒤 발자국 1회');
    assert.equal(footprints[0], '장보기에 첫 발자국을 남겼어요');

    const barConfirmed = renderToStaticMarkup(
      React.createElement(TodayTraceBar, {
        store,
        owner,
        tasks: store.getTasks(),
        repeats: store.getRepeats(),
        occurrences: store.getOccurrences(),
        today: TODAY,
        hour: 14,
      }),
    );
    assert.match(barConfirmed, /data-reward-count="1"/);
    assert.match(barConfirmed, /data-reward-pending="0"/);
    assert.match(barConfirmed, /오늘 1개 끝냈어요/);

    // 4) 이미 확정된 t1을 오프라인에서 제목 수정해도 확정 개수가 줄지 않는다
    mode = 'unavailable';
    await store.setTitle(t1, '저녁 장보기 (수정)');
    assert.equal(pendingDonePhaseForRow(store, 'task', t1, TODAY, true), null, '이미 확정된 완료는 후속 편집으로 미확정되지 않음');

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('next14c A: 체크만 400 거절 시 체크 풀기 + 다시 시도 성공 (보관 메모 없음), 메모 있는 400은 보관 메모 유지', async () => {
  const owner = 'owner-a-400';
  let clock = Date.parse('2026-12-06T06:00:00Z');
  let rejectApply = false;
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => true,
    transport: async req => {
      if (rejectApply && req.kind === 'apply') {
        rejectApply = false;
        return { ok: false, reason: 'invalid' as const };
      }
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });

  try {
    const t1 = newTaskId();
    const t2 = newTaskId();
    await store.putTask(t1, { title: '저녁 장보기', do_unit: 'day', do_date: TODAY, folder_id: null, sort_key: 'A' });
    await store.putTask(t2, { title: '운동 일기', do_unit: 'day', do_date: TODAY, folder_id: null, sort_key: 'B' });
    await store.flush();

    // Case 1: 체크만 400 거절
    rejectApply = true;
    await store.setDone(t1, true, TODAY);
    await store.flush();

    const heldAfterCheck = store.getHeld();
    assert.equal(heldAfterCheck.length, 1);
    assert.equal(isCheckOnlyHeld(heldAfterCheck[0]), true);
    assert.equal(hasHeldCompletionNote(heldAfterCheck), false, '체크만 400은 보관 메모 카드 대상이 아님');

    const targets = extractRejectedChecks(heldAfterCheck, store, TODAY);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].kind, 'task');
    assert.equal(CHECK_REJECTED_TEXT, '저장하지 못해 체크를 풀었어요');

    // 체크 풀기 (discardHeld) -> 로컬 상태 open 복구 + 보관 카드 0건
    await store.discardHeld(targets[0].cmdId);
    assert.equal(store.getTask(t1)?.status, 'open', '400 체크 거절 후 체크가 풀림');
    assert.equal(store.getHeld().length, 0);

    // [다시 시도] -> 재체크 + retrySync로 200 확정
    await retryRejectedCheck(store, targets);
    await store.flush();
    assert.equal(store.getTask(t1)?.status, 'done');
    assert.equal(pendingDonePhaseForRow(store, 'task', t1, TODAY, true), null);

    // A partial goal record must keep its amount, percentage, and original completion day after a 400.
    const repeatId = newRepeatId();
    const priorDay = '2026-12-05';
    await store.commitOps([{ kind: 'repeat.put', id: repeatId, opId: newOpId(), at: clock,
      row: { title: '스트레칭', rule: { freq: 'daily' }, start_date: priorDay, ends: { kind: 'none' } } }]);
    await store.flush();
    const check = { kind: 'occ.put' as const, id: repeatId, opId: newOpId(), at: clock, day: priorDay, base: 0,
      value: { status: 'done' as const, percent: 100, done_on: priorDay } };
    rejectApply = true;
    await store.commitOps([check]);
    await store.flush();
    const priorCheck = extractRejectedChecks(store.getHeld(), store, TODAY);
    assert.equal(priorCheck.length, 1);
    await store.discardHeld(priorCheck[0].cmdId);
    await retryRejectedCheck(store, priorCheck);
    await store.flush();
    assert.equal(store.getOccurrences().find(o => o.repeat_id === repeatId && o.day === priorDay)?.done_on, priorDay);
    const partial = { ...check, opId: newOpId(), day: TODAY,
      value: { status: 'done' as const, percent: 33, done_on: TODAY, done_kind: 'partial' as const, amount: 1 } };
    rejectApply = true;
    await store.commitOps([partial]);
    await store.flush();
    const [heldRecord] = store.getHeld();
    assert.deepEqual(extractRejectedChecks(store.getHeld(), store, TODAY), []);
    assert.deepEqual(heldRecord.ops[0], partial);
    await store.discardHeld(heldRecord.cmdId);
    await store.retrySync();

    // Case 2: 완료 메모 글이 포함된 400 거절 -> isCheckOnlyHeld = false, 보관 메모 유지
    rejectApply = true;
    await store.commitOps([
      {
        kind: 'note.put',
        target: 'task',
        id: t2,
        day: TODAY,
        opId: newOpId(),
        at: clock,
        expected: null,
        values: { note: '30분 완주' },
      },
    ]);
    await store.flush();

    const heldAfterNote = store.getHeld();
    assert.equal(heldAfterNote.length, 1);
    assert.equal(isCheckOnlyHeld(heldAfterNote[0]), false, '완료 메모 글이 있으면 체크만 거절로 취급하지 않음');
    assert.equal(hasHeldCompletionNote(heldAfterNote), true, '시트 400 보관 메모 보기 버튼 노출 대상');
  } finally {
    store.close();
  }
});

test('next14c r2 #2a: 두 폴더를 오프라인에서 체크한 뒤 함께 확인되면 두 폴더 모두 발자국 알림과 표시 이력에 남는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const owner = 'owner-r2-two-folders';
  let clock = Date.parse('2026-12-06T05:00:00Z');
  let mode: 'ok' | 'unavailable' = 'ok';
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => mode === 'ok',
    transport: async req => {
      if (mode === 'unavailable' && req.kind === 'apply') return { ok: false, reason: 'unavailable' as const };
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });

  try {
    const fA = newFolderId();
    const fB = newFolderId();
    const tA = newTaskId();
    const tB = newTaskId();
    await store.putFolder(fA, '영어 공부', 'A');
    await store.putFolder(fB, '운동', 'B');
    await store.putTask(tA, { title: '단어 외우기', do_unit: 'day', do_date: TODAY, folder_id: fA, sort_key: 'A' });
    await store.putTask(tB, { title: '달리기', do_unit: 'day', do_date: TODAY, folder_id: fB, sort_key: 'B' });
    await store.flush();

    const storage = memStorage();
    let noticeState: import('../today/D4Snackbar').D4NoticeState = { shown: null, bar: null };
    let seq = 0;
    const emitted: string[] = [];
    const watcher = createFootprintWatcher(
      store,
      fp => {
        emitted.push(fp.text);
        noticeState = applyFootprintAlone(noticeState, fp, () => ++seq, false);
      },
      {
        getToday: () => TODAY,
        storage,
        now: () => clock,
        canEmitAlone: () => canReceiveFootprintAlone(noticeState, false),
      },
    );

    mode = 'unavailable';
    await store.setDone(tA, true, TODAY);
    await store.setDone(tB, true, TODAY);
    await store.flush();
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 100);
    assert.equal(emitted.length, 0, '오프라인 대기 중에는 발자국 0건');
    assert.equal(readFootprintShownToday(storage, owner, TODAY).size, 0);

    // 온라인 복구 -> 둘 다 서버 확정 -> 발자국 2건 모두 방출 + 표시 이력 2폴더 + D4Snackbar에 두 줄 모두 표시
    mode = 'ok';
    await store.flush();
    t.mock.timers.tick(50);

    assert.equal(emitted.length, 2, '두 폴더 동시 확정 시 발자국 둘 다 방출');
    assert.ok(emitted.includes('영어 공부에 첫 발자국을 남겼어요'));
    assert.ok(emitted.includes('운동에 첫 발자국을 남겼어요'));
    const shown = readFootprintShownToday(storage, owner, TODAY);
    assert.equal(shown.has(fA), true);
    assert.equal(shown.has(fB), true);

    const snackHtml = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: noticeState.shown }),
    );
    assert.ok(snackHtml.includes('영어 공부에 첫 발자국을 남겼어요'));
    assert.ok(snackHtml.includes('운동에 첫 발자국을 남겼어요'));

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('next14c r2 #2b: 응답 유실 뒤 같은 IndexedDB로 다시 열어도 확정된 완료의 궤적과 발자국은 정확히 한 번 회복한다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const owner = 'owner-r2-lost-reply';
  let clock = Date.parse('2026-12-06T05:00:00Z');
  let dropReply = false;
  let online = true;
  const db = memoryDatabase({ durable: true });
  const backend = new TuMemoryBackend([owner], () => clock);
  const openVal = { exists: true as const, state: 'moved' as const, epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

  const makeTransport = () => async (req: import('../../../../lib/flow/task-unit/model/wire').TuRequest) => {
    if (!online) throw new Error('network-down');
    const reply = await backend.handle(owner, req);
    if (dropReply && req.kind === 'apply') {
      online = false;
      throw new Error('network-lost-after-server-apply');
    }
    return reply;
  };

  const store1 = await createTuStore({
    owner,
    database: db,
    open: openVal,
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => online,
    transport: makeTransport(),
    wait: async () => {},
  });

  const storage = memStorage();
  const fA = newFolderId();
  const tA = newTaskId();
  const emitted1: string[] = [];
  const watcher1 = createFootprintWatcher(store1, fp => emitted1.push(fp.text), {
    getToday: () => TODAY,
    storage,
    now: () => clock,
  });

  try {
    await store1.putFolder(fA, '영어 공부', 'A');
    await store1.putTask(tA, { title: '단어 외우기', do_unit: 'day', do_date: TODAY, folder_id: fA, sort_key: 'A' });
    await store1.flush();

    // 서버는 200 적용했지만 응답이 유실됨
    dropReply = true;
    await store1.setDone(tA, true, TODAY);
    await store1.flush().catch(() => {});
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 100);
    assert.deepEqual(emitted1, [], '응답 유실 상태에서는 발자국 0회');
    assert.equal(readFootprintShownToday(storage, owner, TODAY).size, 0);
  } finally {
    watcher1.dispose();
    store1.close();
  }

  // 같은 IndexedDB로 다시 열기 (reopen, 네트워크 정상)
  dropReply = false;
  online = true;
  const store2 = await createTuStore({
    owner,
    database: db,
    open: openVal,
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => true,
    transport: makeTransport(),
    wait: async () => {},
  });

  const emitted2: string[] = [];
  const watcher2 = createFootprintWatcher(store2, fp => emitted2.push(fp.text), {
    getToday: () => TODAY,
    storage,
    now: () => clock,
  });

  try {
    await store2.flush();
    t.mock.timers.tick(50);

    const part = partitionTodayCompletions({
      store: store2,
      tasks: store2.getTasks(),
      repeats: store2.getRepeats(),
      occurrences: store2.getOccurrences(),
      today: TODAY,
    });
    const trace = computeTodayTrace({ tasks: part.confirmedTasks, repeats: [], occurrences: [], today: TODAY });
    assert.equal(trace.count, 1, '재진입 후 궤적 1건 회복');
    assert.deepEqual(emitted2, ['영어 공부에 첫 발자국을 남겼어요'], '응답 유실 뒤 다시 열어도 발자국 1회 방출');
    assert.equal(readFootprintShownToday(storage, owner, TODAY).has(fA), true);

    // 한 번 더 열어도 중복 방출 없음 (0회)
    const emitted3: string[] = [];
    const watcher3 = createFootprintWatcher(store2, fp => emitted3.push(fp.text), {
      getToday: () => TODAY,
      storage,
      now: () => clock,
    });
    t.mock.timers.tick(50);
    assert.deepEqual(emitted3, [], '이미 표시된 발자국은 재진입 시 중복 방출되지 않음');
    watcher3.dispose();
  } finally {
    watcher2.dispose();
    store2.close();
  }
});

test('next14c r2 #2c: 같은 반복의 다른 회차(어제)가 400 거절돼도 이미 확정된 오늘 회차는 궤적에서 사라지지 않는다', async () => {
  const owner = 'owner-r2-repeat-day';
  let clock = Date.parse('2026-12-06T06:00:00Z');
  let rejectDay: string | null = null;
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => true,
    transport: async req => {
      if (
        rejectDay &&
        req.kind === 'apply' &&
        req.batch.commands.some(c => c.ops.some(op => op.kind === 'occ.put' && op.day === rejectDay))
      ) {
        return { ok: false, reason: 'invalid' as const };
      }
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });

  try {
    const repId = newRepeatId();
    const yesterday = '2026-12-05';
    await store.commitOps([{
      kind: 'repeat.put',
      id: repId,
      opId: newOpId(),
      at: clock,
      row: { title: '스트레칭', rule: { freq: 'daily' }, start_date: yesterday, ends: { kind: 'none' } },
    }]);
    await store.flush();

    // 1) 오늘(12/6) 회차 완료 + 서버 200 확정 -> 궤적 1건
    await store.commitOps([{
      kind: 'occ.put',
      id: repId,
      opId: newOpId(),
      at: clock,
      day: TODAY,
      base: 0,
      value: { status: 'done', percent: 100, done_on: TODAY },
    }]);
    await store.flush();

    const beforePart = partitionTodayCompletions({
      store,
      tasks: store.getTasks(),
      repeats: store.getRepeats(),
      occurrences: store.getOccurrences(),
      today: TODAY,
    });
    assert.equal(
      computeTodayTrace({ tasks: beforePart.confirmedTasks, repeats: store.getRepeats(), occurrences: beforePart.confirmedOccurrences, today: TODAY }).count,
      1,
    );

    // 2) 같은 반복의 어제(12/5) 회차가 400 거절되어 held에 들어가도 오늘 확정 회차는 궤적에서 1 유지 (1 -> 0 금지)
    rejectDay = yesterday;
    await store.commitOps([{
      kind: 'occ.put',
      id: repId,
      opId: newOpId(),
      at: clock,
      day: yesterday,
      base: 0,
      value: { status: 'done', percent: 100, done_on: TODAY },
    }]);
    await store.flush();
    assert.equal(store.getHeld().length, 1);

    const afterPart = partitionTodayCompletions({
      store,
      tasks: store.getTasks(),
      repeats: store.getRepeats(),
      occurrences: store.getOccurrences(),
      today: TODAY,
    });
    assert.equal(
      computeTodayTrace({ tasks: afterPart.confirmedTasks, repeats: store.getRepeats(), occurrences: afterPart.confirmedOccurrences, today: TODAY }).count,
      1,
      '다른 회차가 400 거절돼도 이미 확정된 오늘 회차는 궤적에서 유지된다',
    );
    assert.equal(pendingDonePhaseForRow(store, 'repeat', repId, TODAY, true), null);
  } finally {
    store.close();
  }
});

test('next14c r2 #3: 보내는 중/503 대기 완료는 settle(3.5초) 이후에도 끝낸 일로 접히지 않고 원래 자리에 남아 취소 가능, 서버 확인 뒤에만 접힌다', async () => {
  const owner = 'owner-r2-pending-unfolded';
  let clock = Date.parse('2026-12-06T06:00:00Z');
  let mode: 'ok' | 'unavailable' = 'ok';
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => mode === 'ok',
    transport: async req => {
      if (mode === 'unavailable' && req.kind === 'apply') return { ok: false, reason: 'unavailable' as const };
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });

  try {
    const fId = newFolderId();
    const t1 = newTaskId();
    const r1 = newRepeatId();
    await store.putFolder(fId, '장보기', 'A');
    await store.putTask(t1, { title: '우유 사기', do_unit: 'day', do_date: TODAY, folder_id: fId, sort_key: 'A' });
    await store.commitOps([{
      kind: 'repeat.put',
      id: r1,
      opId: newOpId(),
      at: clock,
      row: { title: '영양제 먹기', folder_id: fId, rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' } },
    }]);
    await store.flush();

    // 503 상태에서 할 일과 반복 회차 모두 완료 체크
    mode = 'unavailable';
    await store.setDone(t1, true, TODAY);
    await store.commitOps([{
      kind: 'occ.put',
      id: r1,
      opId: newOpId(),
      at: clock,
      day: TODAY,
      base: 0,
      value: { status: 'done', percent: 100, done_on: TODAY },
    }]);
    await store.flush();

    const renderInline = () => {
      const blocks = buildTaskBlocks(store.getTasks(), store.getFolders(), TODAY);
      const block = blocks.get(blockKey('day', TODAY)) ?? { unit: 'day' as const, date: TODAY, unfiled: [], folders: [] };
      const todayReps = projectRepeats(store.getRepeats(), store.getOccurrences(), TODAY, TODAY, TODAY).filter(r => r.unit === 'day');
      const renderedOpenIds: string[] = [];
      const html = renderToStaticMarkup(
        React.createElement(
          PreviewContext.Provider,
          { value: true },
          React.createElement(TodayInlineBlock, {
            block,
            today: TODAY,
            store,
            unit: 'day',
            date: TODAY,
            scope: null,
            doTime: null,
            showBlank: false,
            showGroupMove: false,
            flowFolders: store.getFolders(),
            todayRepeats: todayReps,
            dayName: '오늘',
            headAttrs: {},
            sectionRef: { current: null },
            settleOn: true,
            // 3.5초 settle 타이머가 이미 끝난 상태(settleNow = empty)
            settleNow: new Set<string>(),
            v4: {
              head: '오늘',
              headClass: '',
              onHead: () => {},
              foldDone: true,
              todayFoldDone: true,
              foldClass: '',
            },
            renderLineList: (lines, _b, _p, _bb, _bl, _k, mixedItems) => {
              for (const l of lines) if (!l.depth) renderedOpenIds.push(l.task.id);
              return React.createElement(
                'div',
                { 'data-open-group': '' },
                ...(mixedItems ?? []).map(it =>
                  it.kind === 'repeat'
                    ? React.createElement('div', { key: it.key, 'data-open-rep': it.key }, it.node)
                    : React.createElement('div', { key: it.id, 'data-open-task': it.id }, store.getTask(it.id)?.title),
                ),
              );
            },
          }),
        ),
      );
      return { html, renderedOpenIds };
    };

    // 1) settleNow가 비어도 503 대기 중이면 '끝낸 일'로 접히지 않고 원래 자리에 남는다
    const whileWaiting = renderInline();
    assert.ok(whileWaiting.renderedOpenIds.includes(t1), '503 대기 할 일은 원래 자리에 남음');
    assert.ok(whileWaiting.html.includes('data-open-rep="rep|' + r1 + '|' + TODAY + '"'), '503 대기 반복도 원래 자리에 남음');
    const repRowHtml = renderToStaticMarkup(
      React.createElement(RepeatRowV4, {
        store,
        repeat: store.getRepeats().find(r => r.id === r1)!,
        day: TODAY,
        today: TODAY,
      }),
    );
    assert.ok(repRowHtml.includes('연결되면 저장돼요'), '대기 반복 줄에 연결되면 저장돼요 표시');
    assert.doesNotMatch(whileWaiting.html, /data-v4-today-done=""/, '확정 완료 0건이므로 끝낸 일로 접히지 않음');

    // 2) 원래 자리에서 할 일 체크 취소 -> open으로 돌아감
    await store.setDone(t1, false, TODAY);
    assert.equal(store.getTask(t1)?.status, 'open');

    // 3) 온라인 복구 + 서버 200 확정 -> 남은 반복 완료가 이제 '끝낸 일'로 접힌다
    mode = 'ok';
    await store.flush();
    const afterConfirm = renderInline();
    assert.doesNotMatch(afterConfirm.html, new RegExp('data-open-rep="rep\\|' + r1 + '\\|' + TODAY + '"'));
    assert.match(afterConfirm.html, /data-v4-today-done=""/, '서버 확인 뒤에만 끝낸 일로 접힘');
  } finally {
    store.close();
  }
});

test('next14c r3 #3a: 다른 기기에서 끝낸 일의 제목만 오프라인에서 바꾼 뒤 다시 열어도 궤적 1 유지, 전송 후 내 발자국 0건', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const owner = 'owner-r3-remote-title-reopen';
  let clock = Date.parse('2026-12-06T05:00:00Z');
  let onlineA = true;
  const dbA = memoryDatabase({ durable: true });
  const dbB = memoryDatabase({ durable: true });
  const backend = new TuMemoryBackend([owner], () => clock);
  const openVal = { exists: true as const, state: 'moved' as const, epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

  const makeTransportA = () => async (req: import('../../../../lib/flow/task-unit/model/wire').TuRequest) => {
    if (!onlineA && req.kind === 'apply') return { ok: false, reason: 'unavailable' as const };
    return backend.handle(owner, req);
  };

  const storeA = await createTuStore({
    owner, database: dbA, open: openVal, autoSync: false, tabs: {},
    now: () => clock, online: () => onlineA, transport: makeTransportA(), wait: async () => {},
  });
  const storeB = await createTuStore({
    owner, database: dbB, open: openVal, autoSync: false, tabs: {},
    now: () => clock, online: () => true, transport: async req => backend.handle(owner, req), wait: async () => {},
  });

  const storageA = memStorage();
  const fRead = newFolderId();
  const t1 = newTaskId();
  try {
    await storeA.putFolder(fRead, '독서', 'A');
    await storeA.putTask(t1, { title: '책 읽기', do_unit: 'day', do_date: TODAY, folder_id: fRead, sort_key: 'A' });
    await storeA.flush();
    await storeB.flush();

    // 1) 다른 기기(B)가 완료 체크
    clock += 1000;
    await storeB.setDone(t1, true, TODAY);
    await storeB.flush();

    // 2) 기기 A 동기화 -> 궤적 1
    await storeA.flush();
    const partBefore = partitionTodayCompletions({
      store: storeA, tasks: storeA.getTasks(), repeats: [], occurrences: [], today: TODAY,
    });
    assert.equal(computeTodayTrace({ tasks: partBefore.confirmedTasks, repeats: [], occurrences: [], today: TODAY }).count, 1);

    // 3) 기기 A 오프라인에서 제목만 수정 후 닫고 재오픈
    onlineA = false;
    clock += 1000;
    await storeA.setTitle(t1, '책 읽기 (제목 수정)');
    await storeA.flush();
  } finally {
    storeA.close();
    storeB.close();
  }

  // 4) 오프라인 상태로 같은 IndexedDB 재오픈 -> 궤적 1 유지 (0으로 떨어지지 않음)
  const storeA2 = await createTuStore({
    owner, database: dbA, open: openVal, autoSync: false, tabs: {},
    now: () => clock, online: () => onlineA, transport: makeTransportA(), wait: async () => {},
  });
  const emitted: string[] = [];
  const watcher = createFootprintWatcher(storeA2, fp => emitted.push(fp.text), {
    getToday: () => TODAY, storage: storageA, now: () => clock,
  });
  try {
    const partOffline = partitionTodayCompletions({
      store: storeA2, tasks: storeA2.getTasks(), repeats: [], occurrences: [], today: TODAY,
    });
    assert.equal(
      computeTodayTrace({ tasks: partOffline.confirmedTasks, repeats: [], occurrences: [], today: TODAY }).count,
      1,
      '다른 기기 완료의 제목만 오프라인 편집 후 재오픈해도 궤적이 1에서 0으로 떨어지지 않음',
    );
    assert.equal(pendingDonePhaseForRow(storeA2, 'task', t1, TODAY, true), null);

    // 5) 온라인 복구 + 제목 편집 전송 -> 궤적 1 유지, 내 발자국 0건
    onlineA = true;
    await storeA2.flush();
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 100);
    assert.deepEqual(emitted, [], '제목 편집 전송으로 내 발자국이 생성되지 않음');
    assert.equal(readFootprintShownToday(storageA, owner, TODAY).size, 0);
  } finally {
    watcher.dispose();
    storeA2.close();
  }
});

test('next14c r3 #3b: 서버 200 확정 직후 350ms 알림 전에 다시 열어도 저장된 확정 완료에서 재계산해 궤적 1·발자국 1 유지(중복 0)', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const owner = 'owner-r3-reopen-before-350ms';
  const clock = Date.parse('2026-12-06T05:00:00Z');
  const db = memoryDatabase({ durable: true });
  const backend = new TuMemoryBackend([owner], () => clock);
  const openVal = { exists: true as const, state: 'moved' as const, epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
  const storage = memStorage();

  const store1 = await createTuStore({
    owner, database: db, open: openVal, autoSync: false, tabs: {},
    now: () => clock, online: () => true, transport: async req => backend.handle(owner, req), wait: async () => {},
  });
  const fEng = newFolderId();
  const t1 = newTaskId();
  const emitted1: string[] = [];
  const watcher1 = createFootprintWatcher(store1, fp => emitted1.push(fp.text), {
    getToday: () => TODAY, storage, now: () => clock,
  });
  try {
    await store1.putFolder(fEng, '영어 공부', 'A');
    await store1.putTask(t1, { title: '단어 외우기', do_unit: 'day', do_date: TODAY, folder_id: fEng, sort_key: 'A' });
    await store1.flush();

    // 완료 체크 + 서버 200 확정, 단 350ms 단독 알림이 뜨기 전에(50ms 시점) 앱을 닫음
    await store1.setDone(t1, true, TODAY);
    await store1.flush();
    t.mock.timers.tick(50);
    assert.deepEqual(emitted1, [], '350ms 전이므로 첫 세션에서는 아직 알림 미노출');
    assert.equal(readFootprintShownToday(storage, owner, TODAY).size, 0);
  } finally {
    watcher1.dispose();
    store1.close();
  }

  // 같은 IndexedDB + storage로 재오픈 -> 궤적 1, 발자국 1회 정상 방출
  const store2 = await createTuStore({
    owner, database: db, open: openVal, autoSync: false, tabs: {},
    now: () => clock, online: () => true, transport: async req => backend.handle(owner, req), wait: async () => {},
  });
  const emitted2: string[] = [];
  const watcher2 = createFootprintWatcher(store2, fp => emitted2.push(fp.text), {
    getToday: () => TODAY, storage, now: () => clock,
  });
  try {
    t.mock.timers.tick(50);
    const part = partitionTodayCompletions({
      store: store2, tasks: store2.getTasks(), repeats: [], occurrences: [], today: TODAY,
    });
    assert.equal(computeTodayTrace({ tasks: part.confirmedTasks, repeats: [], occurrences: [], today: TODAY }).count, 1, '재오픈 시 궤적 1');
    assert.deepEqual(emitted2, ['영어 공부에 첫 발자국을 남겼어요'], '확정 직후·알림 전 재오픈 시 발자국 1회 방출');
    assert.equal(readFootprintShownToday(storage, owner, TODAY).has(fEng), true);

    // 한 번 더 열면 중복 0
    const emitted3: string[] = [];
    const watcher3 = createFootprintWatcher(store2, fp => emitted3.push(fp.text), {
      getToday: () => TODAY, storage, now: () => clock,
    });
    t.mock.timers.tick(50);
    assert.deepEqual(emitted3, [], '표시 완료 후 재오픈 시 중복 발자국 없음');
    watcher3.dispose();
  } finally {
    watcher2.dispose();
    store2.close();
  }
});

test('next14c r3 #3c: 선택 모드로 두 폴더의 일을 한 명령에 담아 완료하면 두 폴더 모두 발자국을 1회씩 받는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { doneChosenOps } = await import('../../../../lib/flow/task-unit/actions/move-v2-select');
  const owner = 'owner-r3-select-two-folders';
  const clock = Date.parse('2026-12-06T05:00:00Z');
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => true,
    transport: async req => backend.handle(owner, req),
    wait: async () => {},
  });

  try {
    const fWrite = newFolderId();
    const fHealth = newFolderId();
    const tWrite = newTaskId();
    const tHealth = newTaskId();
    await store.putFolder(fWrite, '글쓰기', 'A');
    await store.putFolder(fHealth, '건강', 'B');
    await store.putTask(tWrite, { title: '초안 쓰기', do_unit: 'day', do_date: TODAY, folder_id: fWrite, sort_key: 'A' });
    await store.putTask(tHealth, { title: '스트레칭', do_unit: 'day', do_date: TODAY, folder_id: fHealth, sort_key: 'B' });
    await store.flush();

    const storage = memStorage();
    const emitted: string[] = [];
    const watcher = createFootprintWatcher(store, fp => emitted.push(fp.text), {
      getToday: () => TODAY, storage, now: () => clock,
    });

    // 한 명령에 두 폴더 할 일 동시 완료 (선택 모드 경로)
    const ops = doneChosenOps(store, [tWrite, tHealth], TODAY);
    assert.equal(ops.length, 2);
    await store.commitOps(ops);
    await store.flush();
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);

    assert.equal(emitted.length, 2, '한 명령의 두 폴더 모두 발자국 방출');
    assert.ok(emitted.includes('글쓰기에 첫 발자국을 남겼어요'));
    assert.ok(emitted.includes('건강에 첫 발자국을 남겼어요'));
    const shown = readFootprintShownToday(storage, owner, TODAY);
    assert.equal(shown.has(fWrite), true);
    assert.equal(shown.has(fHealth), true);

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('next14c r3 #3d: 완료 알림 둘째 줄에는 그 알림의 할 일 폴더 발자국만 붙이고, 다른 폴더 발자국은 알림이 닫힌 뒤 따로 표시한다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const owner = 'owner-r3-folder-matched-notice';
  let clock = Date.parse('2026-12-06T05:00:00Z');
  let mode: 'ok' | 'unavailable' = 'ok';
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => mode === 'ok',
    transport: async req => {
      if (mode === 'unavailable' && req.kind === 'apply') return { ok: false, reason: 'unavailable' as const };
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });

  try {
    const fWrite = newFolderId();
    const fHealth = newFolderId();
    const tWrite = newTaskId();
    const tHealth = newTaskId();
    await store.putFolder(fWrite, '글쓰기', 'A');
    await store.putFolder(fHealth, '건강', 'B');
    await store.putTask(tWrite, { title: '에세이 정리', do_unit: 'day', do_date: TODAY, folder_id: fWrite, sort_key: 'A' });
    await store.putTask(tHealth, { title: '물 2L 마시기', do_unit: 'day', do_date: TODAY, folder_id: fHealth, sort_key: 'B' });
    await store.flush();

    const storage = memStorage();
    let noticeState: import('../today/D4Snackbar').D4NoticeState = {
      shown: null,
      bar: { taskId: tWrite, day: TODAY, title: '에세이 정리', undo: { firstOpId: 'op-write' }, n: 1 },
    };
    let seq = 1;
    const emitted: string[] = [];
    const watcher = createFootprintWatcher(
      store,
      fp => {
        emitted.push(fp.text);
        noticeState = applyFootprintAlone(noticeState, fp, () => ++seq, false, noticeFolderIds(store, noticeState));
      },
      {
        getToday: () => TODAY,
        storage,
        now: () => clock,
        canEmitAlone: fp => canReceiveFootprintAlone(noticeState, false, fp, noticeFolderIds(store, noticeState)),
      },
    );

    // 오프라인에서 '건강' 먼저, '글쓰기' 나중 체크 (또는 반대 순서 모두 동일 보장)
    mode = 'unavailable';
    await store.setDone(tHealth, true, TODAY);
    clock += 100;
    await store.setDone(tWrite, true, TODAY);
    await store.flush();
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 100);
    assert.deepEqual(emitted, []);

    // 온라인 복구 -> '글쓰기' FinishBar가 떠 있는 상태에서 둘 다 확정
    mode = 'ok';
    await store.flush();
    t.mock.timers.tick(50);

    // '글쓰기' 알림 둘째 줄에는 반드시 '글쓰기' 발자국만 붙어야 하며 '건강'이 붙으면 안 된다
    assert.equal(noticeState.bar?.footprint?.folderId, fWrite, '글쓰기 완료 알림에는 글쓰기 폴더 발자국만 붙음');
    assert.equal(noticeState.bar?.footprint?.text, '글쓰기에 첫 발자국을 남겼어요');
    assert.deepEqual(emitted, ['글쓰기에 첫 발자국을 남겼어요'], '건강 발자국은 글쓰기 알림에 끼어들지 않고 보류');
    // 화면: 그 상태로 그린 D4Snackbar(FinishBar)의 발자국 줄은 글쓰기 하나뿐
    const barHtml = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialBar: noticeState.bar }),
    );
    assert.equal(barHtml.split('data-reward-footprint-line').length - 1, 1, '완료 알림의 발자국 줄은 하나');
    assert.ok(barHtml.includes('글쓰기에 첫 발자국을 남겼어요') && !barHtml.includes('건강에 첫 발자국'), '알림의 할 일 폴더(글쓰기) 발자국만 표시');

    // '글쓰기' 알림이 닫힌 뒤 watcher.flush() -> 보류된 '건강' 발자국이 단독 토스트로 1회 표시
    noticeState = { shown: null, bar: null };
    watcher.flush();
    assert.deepEqual(emitted, ['글쓰기에 첫 발자국을 남겼어요', '건강에 첫 발자국을 남겼어요']);
    assert.equal(noticeState.shown?.footprintAlone, true);
    assert.equal(noticeState.shown?.footprint?.folderId, fHealth);
    const aloneHtml = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: noticeState.shown }),
    );
    assert.ok(aloneHtml.includes('건강에 첫 발자국을 남겼어요') && !aloneHtml.includes('글쓰기에 첫 발자국'), '닫힌 뒤에는 건강 발자국만 따로 표시');

    watcher.dispose();
  } finally {
    store.close();
  }
});
