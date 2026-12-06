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
const { retryRejectedCheck } = req('../today/D4Snackbar') as typeof import('../today/D4Snackbar');
const { TodayDoneFold } = req('../today/TodayDoneFold') as typeof import('../today/TodayDoneFold');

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
