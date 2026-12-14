// 일정 줄 2단계 (event-write-20261215): 언제 창 '종류' section (할 일 ↔ 일정), 일정 언제 창 (시작 · 끝 · 하루 종일),
// blank-line commit-then-when flow, undo & stale ('exists') handling, and EVENT_ROW_WRITE = true. Synthetic data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { buildFolderCard } from '../../../../lib/flow/task-unit/compute/folder-journey';
import { overdueList } from '../../../../lib/flow/task-unit/compute/overdue';
import { pastDayCounts } from '../../../../lib/flow/task-unit/compute/past-days';
import { EVENT_SPAN_LIMIT, KIND_STALE_TEXT, kindOp, toEventOps, toTaskOps } from '../../../../lib/flow/task-unit/model/event';
import { EVENT_ROW_WRITE, eventEnd, gateKindOpForSend, isEventRow, rowMark, waitsForKind } from '../../../../lib/flow/task-unit/model/event-read';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { emptySnapshot, memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { enqueue, gateOpsForSend, nextBatch } from '../../../../lib/flow/task-unit/store/outbox';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
Object.assign(globalThis, { React });

const {
  TaskWhenSheet,
  commitEventEnd,
  commitKindSwitch,
  eventSpanText,
  findStaleKindHeld,
  formatEventEndChip,
  handleStaleKindHeld,
  isValidEventEndDay,
} = req('./WhenSheet') as typeof import('./WhenSheet');
const { LineWhenEnd } = req('./LineWhenEnd') as typeof import('./LineWhenEnd');
const { commitBlankForWhen } = req('./TuLine') as typeof import('./TuLine');

const TODAY = '2026-12-24';
const CLOCK = Date.parse(TODAY + 'T03:00:00Z');
const OPEN: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

async function createTestStore(
  owner: string,
  opts: {
    settings?: Record<string, unknown>;
    backend?: TuMemoryBackend;
  } = {},
) {
  const storage = new Map<string, string>();
  return createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    tabs: {},
    now: () => CLOCK,
    autoSync: false,
    online: () => !!opts.backend,
    open: { ...OPEN, settings: (opts.settings ?? {}) as TuOpenValue['settings'] },
    ...(opts.backend ? { transport: async req => opts.backend!.handle(owner, req), wait: async () => {} } : {}),
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
  });
}

test('1. 종류 section: 할 일 → 일정으로 바꾸기, 일정 → 할 일로 바꾸기, 기준 날/read-only/switch off → none; last section', async () => {
  const store = await createTestStore('event-write-sec-1');
  try {
    const taskId = newTaskId();
    const subTaskId = newTaskId();
    const eventId = newTaskId();
    const subEventId = newTaskId();
    const baseDayId = newTaskId();

    await store.putTask(taskId, { title: '리허설 준비', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.putTask(subTaskId, { title: '자료 인쇄', sort_key: 'B', parent_id: taskId, do_unit: 'day', do_date: TODAY, do_time: null });
    await store.putTask(eventId, { title: '오사카 여행', sort_key: 'C', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.putTask(subEventId, { title: '비행기 탑승', sort_key: 'D', parent_id: eventId, do_unit: 'day', do_date: TODAY, do_time: null });
    await store.putTask(baseDayId, { title: '이삿날', sort_key: 'E', do_unit: 'day', do_date: '2026-12-30', do_time: null });
    await store.commitOps([
      kindOp(store.getTask(eventId)!, 'event', { opId: newOpId(), at: CLOCK }),
      kindOp(store.getTask(subEventId)!, 'event', { opId: newOpId(), at: CLOCK }),
      { kind: 'task.set', id: baseDayId, opId: newOpId(), at: CLOCK, base: store.getTask(baseDayId)!.seq, group: 'extra', value: { own_values: { milestone: true } } } as TuOp,
    ]);

    const render = (id: string, extra: Partial<React.ComponentProps<typeof TaskWhenSheet>> = {}) =>
      renderToStaticMarkup(
        <TaskWhenSheet
          store={store}
          id={id}
          todayOverride={TODAY}
          nowMinOverride={10 * 60}
          close={() => {}}
          move={() => {}}
          detail={() => {}}
          {...extra}
        />,
      );

    // 할 일: last section is '종류' with '일정으로 바꾸기', after due & more
    const taskHtml = render(taskId);
    assert.match(taskHtml, /data-when-section="kind"[^>]*>.*종류.*data-when-chip="kind"[^>]*>일정으로 바꾸기<\/button>/);
    const kindPos = taskHtml.indexOf('data-when-section="kind"');
    assert.ok(taskHtml.indexOf('data-when-section="time"') < kindPos);
    assert.ok(taskHtml.indexOf('data-when-section="date"') < kindPos);
    assert.ok(taskHtml.indexOf('data-when-chip="due"') < kindPos);
    assert.ok(taskHtml.indexOf('더 보기') < kindPos);
    assert.ok(kindPos < taskHtml.indexOf('고르는 즉시 저장돼요'));

    // 하위 할 일: also offers '일정으로 바꾸기'
    const subTaskHtml = render(subTaskId);
    assert.match(subTaskHtml, /data-when-section="kind"[^>]*>.*일정으로 바꾸기<\/button>/);

    // 일정 & 하위 일정: '할 일로 바꾸기'
    const eventHtml = render(eventId);
    assert.match(eventHtml, /data-when-section="kind"[^>]*>.*종류.*data-when-chip="kind"[^>]*>할 일로 바꾸기<\/button>/);
    assert.ok(eventHtml.indexOf('data-when-section="time"') < eventHtml.indexOf('data-when-section="kind"'));
    const subEventHtml = render(subEventId);
    assert.match(subEventHtml, /하위 일정/);
    assert.match(subEventHtml, /data-when-chip="kind"[^>]*>할 일로 바꾸기<\/button>/);

    // 기준 날: no 종류 section at all
    const baseHtml = render(baseDayId);
    assert.match(baseHtml, /기준 날/);
    assert.doesNotMatch(baseHtml, /data-when-section="kind"/);
    assert.doesNotMatch(baseHtml, /일정으로 바꾸기|할 일로 바꾸기/);

    // Read-only store: no 종류 section
    const readOnlyStore = new Proxy(store, {
      get(target, prop, recv) {
        if (prop === 'readOnly') return true;
        return Reflect.get(target, prop, recv);
      },
    }) as TuStore;
    const roHtml = renderToStaticMarkup(
      <TaskWhenSheet store={readOnlyStore} id={taskId} todayOverride={TODAY} nowMinOverride={10 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    assert.doesNotMatch(roHtml, /data-when-section="kind"/);
    assert.doesNotMatch(roHtml, /일정으로 바꾸기/);

    // Switch off (eventWrite={false}): no 종류 section and no 끝 section
    const offTaskHtml = render(taskId, { eventWrite: false });
    assert.doesNotMatch(offTaskHtml, /data-when-section="kind"/);
    const offEventHtml = render(eventId, { eventWrite: false });
    assert.doesNotMatch(offEventHtml, /data-when-section="kind"/);
    assert.doesNotMatch(offEventHtml, /data-when-section="end"/);
  } finally {
    store.close();
  }
});

test('2. Switch to 일정 on a done task with 마감: op order, folder progress / 밀린 일 / rowMark exclusion, full undo restore', async () => {
  const store = await createTestStore('event-write-sec-2');
  try {
    const folderId = newFolderId();
    await store.putFolder(folderId, '겨울 행사', 'A');
    const taskId = newTaskId();
    const peerTaskId = newTaskId();
    await store.putTask(taskId, {
      title: '리허설',
      folder_id: folderId,
      sort_key: 'A',
      do_unit: 'day',
      do_date: TODAY,
      do_time: null,
      due_date: '2026-12-26',
    });
    await store.putTask(peerTaskId, {
      title: '대본 정리',
      folder_id: folderId,
      sort_key: 'B',
      do_unit: 'day',
      do_date: TODAY,
      do_time: null,
    });
    await store.setDone(taskId, true, TODAY);

    const before = store.getTask(taskId)!;
    assert.equal(before.status, 'done');
    assert.equal(before.percent, 100);
    assert.equal(before.done_on, TODAY);
    assert.equal(before.due_date, '2026-12-26');
    assert.equal(rowMark(before), null, '할 일 has the 끝냄 circle');

    // Verify op order of toEventOps directly: task.kind first, then done→open, then due→null
    let n = 0;
    const ops = toEventOps(before, () => ({ opId: 'op_' + ++n, at: CLOCK }));
    assert.deepEqual(
      ops.map(o => (o.kind === 'task.kind' ? 'task.kind:' + (o as { to?: string }).to : o.kind + ':' + (o as { group?: string }).group)),
      ['task.kind:event', 'task.set:done', 'task.set:due'],
    );
    assert.deepEqual((ops[1] as Extract<TuOp, { kind: 'task.set'; group: 'done' }>).value, { status: 'open', percent: 0, done_on: null });
    assert.deepEqual((ops[2] as Extract<TuOp, { kind: 'task.set'; group: 'due' }>).value, { due_date: null });

    // Commit through WhenSheet's commitKindSwitch and capture snack
    const snacks: { text: string; undo?: { firstOpId: string } }[] = [];
    const ok = await commitKindSwitch({
      store,
      id: taskId,
      toEvent: true,
      notify: s => snacks.push(s),
    });
    assert.equal(ok, true);
    assert.equal(snacks.length, 1);
    assert.equal(snacks[0].text, '일정으로 바꿨어요');
    assert.ok(snacks[0].undo?.firstOpId, 'undo strip targets the switch command');

    const switched = store.getTask(taskId)!;
    assert.equal(isEventRow(switched), true, 'row is now an 일정');
    assert.deepEqual((switched.ext as Record<string, unknown>).event, { v: 1 });
    assert.equal(switched.status, 'open');
    assert.equal(switched.due_date, null);
    assert.equal(rowMark(switched), 'event', 'no 끝냄 circle — calendar mark instead');

    // Folder progress (buildFolderCard): 일정 is excluded from total/open/done counts
    const folder = store.getFolders().find(f => f.id === folderId)!;
    const folderTasks = store.getTasks().filter(t => t.folder_id === folderId);
    const card = buildFolderCard(folder, folderTasks, [], [], [], TODAY);
    assert.equal(card.totalCount, 1, 'only peerTask counts in folder progress');
    assert.equal(card.openCount, 1);
    assert.equal(card.doneCount, 0);

    // Next day: not in 밀린 일 (overdueList) and not in 지난 날 done/undone counts (pastDayCounts)
    const nextDay = addDays(TODAY, 1);
    const overdueIds = overdueList([switched, store.getTask(peerTaskId)!], nextDay).items.map(i => i.id);
    assert.ok(!overdueIds.includes(taskId), 'switched 일정 never rolls over to 밀린 일');
    assert.ok(overdueIds.includes(peerTaskId), 'ordinary open 할 일 does roll over');
    assert.deepEqual(pastDayCounts([switched]), { done: 0, undone: 0 }, '일정 excluded from pastDayCounts');

    // Undo restores status, percent, done_on, due_date, and 할 일 kind
    await store.undo(snacks[0].undo!);
    const restored = store.getTask(taskId)!;
    assert.equal(isEventRow(restored), false);
    assert.equal((restored.ext as Record<string, unknown>).event, undefined);
    assert.equal(restored.status, 'done');
    assert.equal(restored.percent, 100);
    assert.equal(restored.done_on, TODAY);
    assert.equal(restored.due_date, '2026-12-26');
    assert.equal(rowMark(restored), null);

    // Switching 일정 → 할 일 sends only task.kind and snacks '할 일로 바꿨어요'
    await commitKindSwitch({ store, id: taskId, toEvent: true, notify: () => {} });
    const backSnacks: { text: string; undo?: { firstOpId: string } }[] = [];
    assert.equal(toTaskOps(store.getTask(taskId)!, () => ({ opId: newOpId(), at: CLOCK })).length, 1);
    await commitKindSwitch({ store, id: taskId, toEvent: false, notify: s => backSnacks.push(s) });
    assert.equal(backSnacks[0].text, '할 일로 바꿨어요');
    assert.equal(isEventRow(store.getTask(taskId)!), false);
  } finally {
    store.close();
  }
});

test('3. 일정 언제 창: 시작/끝/하루 종일/종류 shown, 마감·반복·며칠 계속·다음 주 안에 hidden; end pick, bounds, 같은 날, 소제목', async () => {
  const store = await createTestStore('event-write-sec-3');
  try {
    const tripId = newTaskId();
    const headingId = newTaskId();
    await store.putTask(tripId, { title: '오사카 여행', sort_key: 'A', do_unit: 'day', do_date: '2026-12-24', do_time: null });
    await store.putTask(headingId, { title: '여행 준비물', sort_key: 'B', do_unit: 'none', do_date: null, do_time: null });
    await store.commitOps([
      kindOp(store.getTask(tripId)!, 'event', { opId: newOpId(), at: CLOCK }),
      kindOp(store.getTask(headingId)!, 'event', { opId: newOpId(), at: CLOCK }),
    ]);

    // Single-day 일정: 시작 → 끝 → 시간(하루 종일 on) → 종류; no 마감/반복/며칠 계속/다음 주 안에
    const singleHtml = renderToStaticMarkup(
      <TaskWhenSheet
        store={store}
        id={tripId}
        todayOverride={TODAY}
        nowMinOverride={10 * 60}
        initialEndOpen
        close={() => {}}
        move={() => {}}
        detail={() => {}}
      />,
    );
    assert.match(singleHtml, /data-when-section="date"[^>]*><span[^>]*>시작<\/span>/);
    assert.match(singleHtml, /날짜를 빼면 소제목이 돼요/);
    assert.match(singleHtml, /data-when-section="end"[^>]*><span[^>]*>끝<\/span>/);
    assert.match(singleHtml, /data-when-chip="same-day" aria-pressed="true"[^>]*>같은 날<\/button>/);
    assert.match(singleHtml, /data-when-chip="end-pick"[^>]*>달력 ›<\/button>/);
    assert.match(singleHtml, /data-when-chip="no-time" aria-pressed="true"[^>]*>하루 종일<\/button>/);
    assert.match(singleHtml, /data-when-chip="kind"[^>]*>할 일로 바꾸기<\/button>/);
    assert.doesNotMatch(singleHtml, /시간 빼기/);
    assert.doesNotMatch(singleHtml, /data-when-chip="due"/);
    assert.doesNotMatch(singleHtml, /data-when-chip="repeat"/);
    assert.doesNotMatch(singleHtml, /며칠 계속/);
    assert.doesNotMatch(singleHtml, /다음 주 안에/);
    assert.doesNotMatch(singleHtml, /더 보기/);
    // Order: 시작 → 끝 → 시간 → 종류
    assert.ok(singleHtml.indexOf('data-when-section="date"') < singleHtml.indexOf('data-when-section="end"'));
    assert.ok(singleHtml.indexOf('data-when-section="end"') < singleHtml.indexOf('data-when-section="time"'));
    assert.ok(singleHtml.indexOf('data-when-section="time"') < singleHtml.indexOf('data-when-section="kind"'));
    // End calendar disables days on/before start (12/24, 12/23) and enables days after start (12/25, 12/27)
    assert.match(singleHtml, /data-when-end-day="2026-12-23"[^>]*disabled=""/);
    assert.match(singleHtml, /data-when-end-day="2026-12-24"[^>]*disabled=""/);
    assert.doesNotMatch(singleHtml, /data-when-end-day="2026-12-25"[^>]*disabled/);
    assert.doesNotMatch(singleHtml, /data-when-end-day="2026-12-27"[^>]*disabled/);

    // Invalid end days (<= start or > 366 days after start) are refused BEFORE calling commitOps
    assert.equal(isValidEventEndDay('2026-12-24', '2026-12-24'), false);
    assert.equal(isValidEventEndDay('2026-12-24', '2026-12-23'), false);
    assert.equal(isValidEventEndDay('2026-12-24', addDays('2026-12-24', EVENT_SPAN_LIMIT)), true);
    assert.equal(isValidEventEndDay('2026-12-24', addDays('2026-12-24', EVENT_SPAN_LIMIT + 1)), false);

    let commitCalls = 0;
    const spyStore = new Proxy(store, {
      get(target, prop, recv) {
        if (prop === 'commitOps') {
          return (...a: Parameters<TuStore['commitOps']>) => {
            commitCalls++;
            return target.commitOps(...a);
          };
        }
        return Reflect.get(target, prop, recv);
      },
    }) as TuStore;
    assert.equal(await commitEventEnd({ store: spyStore, id: tripId, end: '2026-12-24', notify: () => {} }), false);
    assert.equal(await commitEventEnd({ store: spyStore, id: tripId, end: '2026-12-20', notify: () => {} }), false);
    assert.equal(await commitEventEnd({ store: spyStore, id: tripId, end: addDays('2026-12-24', EVENT_SPAN_LIMIT + 1), notify: () => {} }), false);
    assert.equal(commitCalls, 0, 'invalid ends never reach commitOps');

    // Pick valid end day 2026-12-27 -> stores ext.event.end, pill shows 12/24~27, end chip shows 12/27 (일)
    const snacks: { text: string; undo?: { firstOpId: string } }[] = [];
    assert.equal(await commitEventEnd({ store, id: tripId, end: '2026-12-27', notify: s => snacks.push(s) }), true);
    assert.equal(snacks[0].text, '기간을 12/24~27로 정했어요');
    assert.ok(snacks[0].undo?.firstOpId);
    assert.equal(eventEnd(store.getTask(tripId)!), '2026-12-27');
    assert.equal(formatEventEndChip('2026-12-27'), '12/27 (일)');
    assert.equal(eventSpanText('2026-12-30', '2027-01-02'), '12/30~1/2');

    const multiHtml = renderToStaticMarkup(
      <TaskWhenSheet store={store} id={tripId} todayOverride={TODAY} nowMinOverride={10 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    assert.match(multiHtml, /data-when-chip="same-day" aria-pressed="false"/);
    assert.match(multiHtml, /data-when-chip="end-date" aria-pressed="true"[^>]*>12\/27 \(일\)<\/button>/);

    const tripRow = store.getTask(tripId)!;
    const pillHtml = renderToStaticMarkup(
      <LineWhenEnd
        store={store}
        id={tripId}
        row={tripRow}
        at={{ do_unit: 'day', do_date: '2026-12-24', do_time: null, parent_id: null }}
        list={{ unit: 'none', date: null }}
        time={null}
        subSlots={null}
        past={false}
        openDay={() => {}}
      />,
    );
    assert.match(pillHtml, /data-tone="event"[^>]*>12\/24~27<\/button>/);

    // 같은 날 removes end and snacks '하루 일정으로 바꿨어요' with undo
    const clearSnacks: { text: string; undo?: { firstOpId: string } }[] = [];
    assert.equal(await commitEventEnd({ store, id: tripId, end: null, notify: s => clearSnacks.push(s) }), true);
    assert.equal(clearSnacks[0].text, '하루 일정으로 바꿨어요');
    assert.ok(clearSnacks[0].undo?.firstOpId);
    assert.equal(eventEnd(store.getTask(tripId)!), null);

    // Undo restores the multi-day span
    await store.undo(clearSnacks[0].undo!);
    assert.equal(eventEnd(store.getTask(tripId)!), '2026-12-27');

    // Undated 일정 (소제목): no 끝 row, still shows 시작 + note + 하루 종일 + 종류
    const headingHtml = renderToStaticMarkup(
      <TaskWhenSheet store={store} id={headingId} todayOverride={TODAY} nowMinOverride={10 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    assert.doesNotMatch(headingHtml, /data-when-section="end"/);
    assert.match(headingHtml, /날짜를 빼면 소제목이 돼요/);
    assert.match(headingHtml, /data-when-chip="no-time" aria-pressed="true"[^>]*>하루 종일<\/button>/);
    assert.match(headingHtml, /할 일로 바꾸기/);
  } finally {
    store.close();
  }
});

test('4. 하루 종일 일정 has no alarm row; timed 일정 shows alarm row with 일정 wording', async () => {
  const storeOn = await createTestStore('event-write-sec-4-on', { settings: { notifications: { timed: true } } });
  const storeOff = await createTestStore('event-write-sec-4-off', { settings: { notifications: { timed: false } } });
  try {
    const allDayId = newTaskId();
    const timedId = newTaskId();
    const mutedId = newTaskId();
    for (const s of [storeOn, storeOff]) {
      await s.putTask(allDayId, { title: '크리스마스', sort_key: 'A', do_unit: 'day', do_date: '2026-12-25', do_time: null });
      await s.putTask(timedId, { title: '리허설', sort_key: 'B', do_unit: 'day', do_date: TODAY, do_time: '15:00' });
      await s.putTask(mutedId, { title: '저녁 식사', sort_key: 'C', do_unit: 'day', do_date: TODAY, do_time: '19:00' });
      await s.commitOps([
        kindOp(s.getTask(allDayId)!, 'event', { opId: newOpId(), at: CLOCK }),
        kindOp(s.getTask(timedId)!, 'event', { opId: newOpId(), at: CLOCK }),
        kindOp(s.getTask(mutedId)!, 'event', { opId: newOpId(), at: CLOCK }),
        { kind: 'task.set', id: mutedId, opId: newOpId(), at: CLOCK, base: s.getTask(mutedId)!.seq, group: 'notify', value: { notify_off: true } } as TuOp,
      ]);
    }

    const allDayHtml = renderToStaticMarkup(
      <TaskWhenSheet store={storeOn} id={allDayId} todayOverride={TODAY} nowMinOverride={10 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    assert.doesNotMatch(allDayHtml, /data-when-alarm=""/, '하루 종일 일정 shows no alarm row');

    const timedHtml = renderToStaticMarkup(
      <TaskWhenSheet store={storeOn} id={timedId} todayOverride={TODAY} nowMinOverride={10 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    assert.match(timedHtml, /data-when-alarm=""/);
    assert.match(timedHtml, /15:00에 맞춰 알려요/);
    assert.match(timedHtml, /하루 종일로 바꾸면 알림도 꺼져요\./);
    assert.match(timedHtml, /data-when-chip="no-time" aria-pressed="false"[^>]*>하루 종일<\/button>/);

    const mutedHtml = renderToStaticMarkup(
      <TaskWhenSheet store={storeOn} id={mutedId} todayOverride={TODAY} nowMinOverride={10 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    assert.match(mutedHtml, /이 일정은 알리지 않아요/);

    const offHtml = renderToStaticMarkup(
      <TaskWhenSheet store={storeOff} id={timedId} todayOverride={TODAY} nowMinOverride={10 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    assert.match(offHtml, /시각 있는 일정 알림이 꺼져 있어요/);
  } finally {
    storeOn.close();
    storeOff.close();
  }
});

test('5. Blank line: typed text + pill saves row then asks for 언제 창; empty blank line opens old date sheet with no row', async () => {
  const store = await createTestStore('event-write-sec-5');
  try {
    const blankId = newTaskId();
    const order: string[] = [];
    let savedTitle: string | null = null;

    // Typed text ('리허설') on today's blank line -> commits row first, then dispatches tu-open-when
    const resTyped = commitBlankForWhen({
      hasRow: false,
      preview: true,
      readOnly: false,
      text: '리허설',
      commit: () => {
        order.push('commit');
        savedTitle = '리허설';
      },
      hasSavedRow: () => {
        order.push('check-saved');
        return savedTitle !== null;
      },
      askWhen: () => {
        order.push('tu-open-when:' + blankId);
        return true;
      },
      openDay: () => { order.push('open-day'); },
    });
    assert.equal(resTyped, 'when');
    assert.deepEqual(order, ['commit', 'check-saved', 'tu-open-when:' + blankId]);

    // LineWhenEnd renders '언제' prompt pill on today's blank line when blankHasText is true, not when false
    const blankPillHtml = renderToStaticMarkup(
      <LineWhenEnd
        store={store}
        id={blankId}
        row={undefined}
        blankHasText={true}
        at={{ do_unit: 'day', do_date: TODAY, do_time: null, parent_id: null }}
        list={{ unit: 'day', date: TODAY }}
        time={null}
        subSlots={null}
        past={false}
        openDay={() => {}}
      />,
    );
    assert.match(blankPillHtml, /data-tone="prompt"[^>]*>언제<\/button>/);

    const emptyPillHtml = renderToStaticMarkup(
      <LineWhenEnd
        store={store}
        id={blankId}
        row={undefined}
        blankHasText={false}
        at={{ do_unit: 'day', do_date: TODAY, do_time: null, parent_id: null }}
        list={{ unit: 'day', date: TODAY }}
        time={null}
        subSlots={null}
        past={false}
        openDay={() => {}}
      />,
    );
    assert.equal(emptyPillHtml, '', 'empty blank line on today draws no pill');

    // Empty blank line -> does NOT commit, creates no row, opens old date sheet
    const emptyOrder: string[] = [];
    const resEmpty = commitBlankForWhen({
      hasRow: false,
      preview: true,
      readOnly: false,
      text: '   ',
      commit: () => { emptyOrder.push('commit'); },
      hasSavedRow: () => false,
      askWhen: () => { emptyOrder.push('tu-open-when'); return true; },
      openDay: () => { emptyOrder.push('open-day'); },
    });
    assert.equal(resEmpty, 'day');
    assert.deepEqual(emptyOrder, ['open-day']);
    assert.equal(store.getTasks().length, 0, 'no row created for empty blank line');
  } finally {
    store.close();
  }
});

test('6. Stale switch (another device set 마감/끝냄 after base) surfaces KIND_STALE_TEXT and shows current row; commit failure shows retry text', async () => {
  const owner = 'event-write-stale-synthetic';
  const backend = new TuMemoryBackend([owner], () => CLOCK);
  const storeA = await createTestStore(owner, { backend });
  const deviceB = newDeviceId();
  try {
    const id = newTaskId();
    await storeA.putTask(id, { title: '리허설', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: '15:00' });
    await storeA.flush();

    // Device B adds a 마감 directly on the server after device A's base
    const serverRow = backend.inspectBackup(owner).rows.tasks.find(r => r.id === id)! as unknown as TuTask;
    const bReply = backend.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: serverRow.seq,
        deviceId: deviceB,
        batchId: newBatchId(),
        commands: [{
          cmdId: newCmdId(),
          ops: [{ kind: 'task.set', id, opId: newOpId(), at: CLOCK + 100, base: serverRow.seq, group: 'due', value: { due_date: '2026-12-28' } } as TuOp],
        }],
      },
    } as never) as { ok: boolean };
    assert.equal(bReply.ok, true);

    // Device A switches from its stale screen (before pulling B's 마감)
    const watched = new Set<string>();
    const snacks: { text: string; undo?: { firstOpId: string } }[] = [];
    const committed = await commitKindSwitch({
      store: storeA,
      id,
      toEvent: true,
      onCommitted: opIds => { for (const opId of opIds) watched.add(opId); },
      notify: s => snacks.push(s),
    });
    assert.equal(committed, true);
    assert.equal(snacks[0].text, '일정으로 바꿨어요');

    // Sync with server: decideKind rejects with 'exists'; store holds the rejected command
    await storeA.flush();
    const staleHeld = findStaleKindHeld(storeA.getHeld(), watched);
    assert.ok(staleHeld, 'held list carries the stale task.kind command with reason exists');
    assert.equal(staleHeld!.reason, 'exists');
    assert.equal(KIND_STALE_TEXT, '다른 기기에서 바뀌었어요');

    // TaskWhenSheet's stale handler surfaces KIND_STALE_TEXT and discards the stale overlay so the sheet shows B's row
    const staleAlerts: { text: string }[] = [];
    const handled = new Set<string>();
    assert.equal(
      await handleStaleKindHeld({
        store: storeA,
        held: storeA.getHeld(),
        watchedOpIds: watched,
        handledCmdIds: handled,
        notify: s => staleAlerts.push(s),
      }),
      true,
    );
    assert.equal(staleAlerts.length, 1);
    assert.equal(staleAlerts[0].text, KIND_STALE_TEXT);
    assert.equal(findStaleKindHeld(storeA.getHeld(), watched), null);
    assert.equal(storeA.getTask(id)?.due_date, '2026-12-28', 'sheet sees device B\'s 마감');
    assert.equal(isEventRow(storeA.getTask(id)!), false, 'row stays a 할 일');

    // Fake store whose commitOps rejects immediately: 'exists' -> KIND_STALE_TEXT; generic error -> retry message
    const rowNow = storeA.getTask(id)!;
    const makeFailingStore = (err: unknown): TuStore => ({
      ...storeA,
      readOnly: false,
      getTask: (tid: string) => (tid === id ? rowNow : undefined),
      commitOps: async () => { throw err; },
    });
    const staleNotices: { text: string }[] = [];
    assert.equal(await commitKindSwitch({ store: makeFailingStore(new Error('exists')), id, toEvent: true, notify: s => staleNotices.push(s) }), false);
    assert.equal(staleNotices[0].text, KIND_STALE_TEXT);

    const errNotices: { text: string }[] = [];
    assert.equal(await commitKindSwitch({ store: makeFailingStore(new Error('quota')), id, toEvent: true, notify: s => errNotices.push(s) }), false);
    assert.equal(errNotices[0].text, '저장하지 못했어요. 다시 시도해 주세요.');
  } finally {
    storeA.close();
  }
});

test('7. Switch on: EVENT_ROW_WRITE = true; gateOpsForSend / nextBatch send task.kind by default and hold it with writeKind=false', () => {
  assert.equal(EVENT_ROW_WRITE, true);
  const op = kindOp({ id: newTaskId(), seq: 1 }, 'event', { opId: newOpId(), at: CLOCK }, '2026-12-27');

  // Defaults (writeKind = EVENT_ROW_WRITE = true): sends task.kind
  assert.equal(gateKindOpForSend(op), op);
  assert.equal(waitsForKind([op]), false);
  assert.deepEqual(gateOpsForSend([op], true, true), [op]);

  // Explicit writeKind = false: still holds/filters task.kind
  assert.equal(gateKindOpForSend(op, false), null);
  assert.equal(waitsForKind([op], false), true);
  assert.deepEqual(gateOpsForSend([op], true, true, true, false), []);

  // Outbox nextBatch: holds when writeKind=false, sends when default (true)
  const snap = emptySnapshot();
  snap.meta.deviceId = newDeviceId();
  snap.meta.epoch = 1;
  snap.meta.state = 'moved';
  enqueue(snap, [op], CLOCK);
  assert.equal(nextBatch(snap, CLOCK, true, true, true, false), null, 'writeKind=false keeps task.kind waiting in outbox');
  assert.equal(snap.outbox.size, 1);
  const batch = nextBatch(snap, CLOCK);
  assert.ok(batch, 'default nextBatch sends task.kind');
  assert.equal(batch!.commands[0].ops[0].kind, 'task.kind');

  // G-02: first-load files and WhenSheet keep model/event off static imports
  for (const rel of ['./TuLine.tsx', './LineWhenEnd.tsx', '../actions/TaskActions.tsx', './WhenSheet.tsx']) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /import\s+[^;]*from\s+['"][^'"]*model\/event['"]/, rel + ' must not statically import model/event');
  }
});
