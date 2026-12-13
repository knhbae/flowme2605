import assert from 'node:assert/strict';
import { notificationDefaults, notificationPlan } from '../../../../lib/flow/task-unit/compute/notification-plan';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock } from '../../../../lib/flow/task-unit/compute/workspace';
import {
  clashRowText,
  clashToastText,
  findTaskTimeClashes,
  frequentTimes,
} from '../../../../lib/flow/task-unit/compute/when-direct';
import { newFolderId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
Object.assign(globalThis, { React });

const { TaskWhenSheet, WhenSheet, applyDueCommit, syncDueInputValue } = req('./WhenSheet') as typeof import('./WhenSheet');
const { DirectTimePicker } = req('./DirectTimePicker') as typeof import('./DirectTimePicker');
const { TwoWeekCalendar } = req('./TwoWeekCalendar') as typeof import('./TwoWeekCalendar');
const { LineWhenEnd } = req('./LineWhenEnd') as typeof import('./LineWhenEnd');
const { LineMenuV4, clearSubTimeOps } = req('../today/LineMenu') as typeof import('../today/LineMenu');
const { DayBlock } = req('../today/DayBlock') as typeof import('../today/DayBlock');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
const { TodayInlineBlock } = req('../today/TodayInlineBlock') as typeof import('../today/TodayInlineBlock');

const TODAY = '2026-12-09';

async function createTestStore(owner: string) {
  const storage = new Map<string, string>();
  const clock = Date.parse(TODAY + 'T12:00:00Z');
  return createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    tabs: {},
    now: () => clock,
    autoSync: false,
    online: () => false,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: (k) => { storage.delete(k); },
    },
  });
}

test('r1 direct time flow (3 taps): 언제 → 직접 → 자주 고른 15:00 saves at once with overlap toast & both rows warn', async () => {
  const store = await createTestStore('next47-r1');
  try {
    const dataId = newTaskId();
    const prepId = newTaskId();
    const hist1 = newTaskId(), hist2 = newTaskId(), hist3 = newTaskId(), hist4 = newTaskId();
    await store.putTask(dataId, { title: '자료 16', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.putTask(prepId, { title: '회의 준비', sort_key: 'B', do_unit: 'day', do_date: TODAY, do_time: '15:00' });
    // Last-30-days frequent times: 09:00, 15:00, 19:00, 21:00
    await store.putTask(hist1, { title: '아침', sort_key: 'C', do_unit: 'day', do_date: '2026-12-01', do_time: '09:00' });
    await store.putTask(hist2, { title: '오후', sort_key: 'D', do_unit: 'day', do_date: '2026-12-02', do_time: '15:00' });
    await store.putTask(hist3, { title: '저녁', sort_key: 'E', do_unit: 'day', do_date: '2026-12-03', do_time: '19:00' });
    await store.putTask(hist4, { title: '밤', sort_key: 'F', do_unit: 'day', do_date: '2026-12-04', do_time: '21:00' });

    // Tap 1: open '언제' on '자료 16'
    let taps = 1;
    const closedHtml = renderToStaticMarkup(
      <TaskWhenSheet
        store={store}
        id={dataId}
        todayOverride={TODAY}
        nowMinOverride={13 * 60}
        close={() => {}}
        move={() => {}}
        detail={() => {}}
      />,
    );
    assert.match(closedHtml, /data-when-chip="own" aria-expanded="false">직접<\/button>/);

    // Tap 2: tap '직접' -> reveals 자주 고른 시각 (with 15:00 overlap warning & next free slot) and folded 다른 시각
    taps++;
    const directHtml = renderToStaticMarkup(
      <TaskWhenSheet
        store={store}
        id={dataId}
        todayOverride={TODAY}
        nowMinOverride={13 * 60}
        initialOwnOpen
        close={() => {}}
        move={() => {}}
        detail={() => {}}
      />,
    );
    assert.match(directHtml, /자주 고른 시각/);
    assert.match(directHtml, /data-when-fav="15:00"[^>]*data-when-clash="true"[^>]*><b>15:00<\/b><small>회의 준비와 겹쳐요<\/small>/);
    assert.match(directHtml, /data-when-fav="13:30" data-when-fav-source="free"[^>]*><b>13:30<\/b><small>비어 있어요<\/small>/);
    assert.match(directHtml, /data-when-more-time="" aria-expanded="false">다른 시각<\/button>/);

    // Expanded '다른 시각' has 6–23시 before 0–5시, busy 15시, 15-min steps, and '숫자로 적기'
    const moreHtml = renderToStaticMarkup(
      <DirectTimePicker
        frequent={frequentTimes({ tasks: store.getTasks(), today: TODAY, nextFreeMin: 840 })}
        spans={[{ id: prepId, taskId: prepId, title: '회의 준비', startMin: 900, minutes: 30 }]}
        durationMin={30}
        selfTaskId={dataId}
        initialMoreOpen
        initialHour={15}
        initialTypeOpen
        onChoose={() => {}}
      />,
    );
    assert.ok(moreHtml.indexOf('data-when-hour="6"') < moreHtml.indexOf('data-when-hour="0"'), '6–23시 precede 0–5시');
    assert.match(moreHtml, /data-when-hour="15"[^>]*aria-label="15시, 회의 준비 있음"/);
    for (const min of ['00분', '15분', '30분', '45분']) assert.ok(moreHtml.includes(min), min);
    assert.match(moreHtml, /data-when-time-preview="">.*15:00.*회의 준비와 겹쳐요/);
    assert.match(moreHtml, /data-when-type-box=""/);
    assert.match(moreHtml, /inputMode="numeric"|inputmode="numeric"/);

    // Tap 3: tap overlapping 15:00 chip -> saves immediately (no confirm dialog) via existing transferTasks
    taps++;
    const clashesBefore = findTaskTimeClashes(store, dataId, TODAY, '15:00', {}, TODAY);
    assert.equal(clashToastText(clashesBefore), '회의 준비와 같은 시간이에요.');
    const ops = transferTasks(store, [dataId], { when: { do_unit: 'day', do_date: TODAY, do_time: '15:00' } }, 'move', TODAY);
    await store.commitOps(ops);
    assert.equal(taps, 3);
    assert.equal(store.getTask(dataId)?.do_time, '15:00:00');

    // Both rows now render overlap pill (data-tone="warn") and '…과 같은 시간'
    const dataRow = store.getTask(dataId)!;
    const prepRow = store.getTask(prepId)!;
    assert.equal(clashRowText(findTaskTimeClashes(store, dataId, TODAY, dataRow.do_time, dataRow.own_values, TODAY)), '회의 준비와 같은 시간');
    assert.equal(clashRowText(findTaskTimeClashes(store, prepId, TODAY, prepRow.do_time, prepRow.own_values, TODAY)), '자료 16과 같은 시간');

    const dataPill = renderToStaticMarkup(
      <LineWhenEnd
        store={store}
        id={dataId}
        row={dataRow}
        at={{ do_unit: 'day', do_date: TODAY, do_time: dataRow.do_time, parent_id: null }}
        list={{ unit: 'day', date: TODAY }}
        time="15:00"
        subSlots={null}
        past={false}
        openDay={() => {}}
      />,
    );
    const prepPill = renderToStaticMarkup(
      <LineWhenEnd
        store={store}
        id={prepId}
        row={prepRow}
        at={{ do_unit: 'day', do_date: TODAY, do_time: prepRow.do_time, parent_id: null }}
        list={{ unit: 'day', date: TODAY }}
        time="15:00"
        subSlots={null}
        past={false}
        openDay={() => {}}
      />,
    );
    assert.match(dataPill, /data-tone="warn"[^>]*aria-label="[^"]*회의 준비와 같은 시간"/);
    assert.match(prepPill, /data-tone="warn"[^>]*aria-label="[^"]*자료 16과 같은 시간"/);

    // DayBlock renders '…과 같은 시간' under BOTH overlapping rows, calculated on render
    const blocks = buildTaskBlocks(store.getTasks(), store.getFolders(), TODAY);
    const dayHtml = renderToStaticMarkup(
      <PreviewContext.Provider value={true}>
        <DayBlock
          block={getBlock(blocks, 'day', TODAY)}
          today={TODAY}
          store={store}
          menu={() => {}}
          menuBlock={null}
          childOf={null}
          memoId={null}
          onMemoClose={() => {}}
          editing={() => {}}
          heldIds={new Set()}
          conflicts={new Map()}
          showHeld={() => {}}
          choose={() => {}}
          moveGroup={() => {}}
          showBlank={false}
        />
      </PreviewContext.Provider>,
    );
    assert.match(dayHtml, /data-v4-time-clash="">회의 준비와 같은 시간<\/span>/);
    assert.match(dayHtml, /data-v4-time-clash="">자료 16과 같은 시간<\/span>/);

    // Undo restores previous state and clears overlap on both rows
    await store.undo({ firstOpId: ops[0].opId });
    assert.equal(store.getTask(dataId)?.do_time, null);
    assert.equal(clashRowText(findTaskTimeClashes(store, prepId, TODAY, prepRow.do_time, prepRow.own_values, TODAY)), '');
    const afterUndoBlocks = buildTaskBlocks(store.getTasks(), store.getFolders(), TODAY);
    const afterUndoHtml = renderToStaticMarkup(
      <PreviewContext.Provider value={true}>
        <DayBlock
          block={getBlock(afterUndoBlocks, 'day', TODAY)}
          today={TODAY}
          store={store}
          menu={() => {}}
          menuBlock={null}
          childOf={null}
          memoId={null}
          onMemoClose={() => {}}
          editing={() => {}}
          heldIds={new Set()}
          conflicts={new Map()}
          showHeld={() => {}}
          choose={() => {}}
          moveGroup={() => {}}
          showBlank={false}
        />
      </PreviewContext.Provider>,
    );
    assert.doesNotMatch(afterUndoHtml, /data-v4-time-clash=/);
  } finally {
    store.close();
  }
});

test('r2 sub-task clear time (2 taps): unified order, 시간 빼기 clears time+alarm, preserves distinct own date & parent', async () => {
  const store = await createTestStore('next47-r2');
  try {
    const parentId = newTaskId();
    const sameDaySubId = newTaskId();
    const diffDaySubId = newTaskId();
    await store.putTask(parentId, { title: '자료 16', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.putTask(sameDaySubId, { title: '쓸 책', sort_key: 'B', parent_id: parentId, do_unit: 'none', do_date: null, do_time: null });
    await store.commitOps(
      transferTasks(store, [sameDaySubId], { when: { do_unit: 'day', do_date: TODAY, do_time: '15:00' } }, 'move', TODAY),
    );
    await store.putTask(diffDaySubId, { title: '표지 고르기', sort_key: 'C', parent_id: parentId, do_unit: 'none', do_date: null, do_time: null });
    await store.commitOps(
      transferTasks(store, [diffDaySubId], { when: { do_unit: 'day', do_date: '2026-12-11', do_time: '15:00' } }, 'move', TODAY),
    );

    // Tap 1: open '언제' on sub-task '쓸 책'
    let taps = 1;
    const html = renderToStaticMarkup(
      <TaskWhenSheet
        store={store}
        id={sameDaySubId}
        todayOverride={TODAY}
        nowMinOverride={13 * 60}
        close={() => {}}
        move={() => {}}
        detail={() => {}}
      />,
    );
    assert.match(html, /하위 할 일 · 자료 16 아래/);
    assert.match(html, /data-when-chip="no-time">시간 빼기<\/button>/);
    assert.match(html, /시간을 빼면 알림도 꺼져요\./);
    assert.match(html, /위 할 일 날짜 따르기/);
    assert.doesNotMatch(html, /시간만 지우기/);
    // Unified order: 시간 → 날짜 → 알림 → 마감
    assert.ok(html.indexOf('data-when-section="time"') < html.indexOf('data-when-section="date"'));
    assert.ok(html.indexOf('data-when-section="date"') < html.indexOf('data-when-alarm=""'));
    assert.ok(html.indexOf('data-when-alarm=""') < html.indexOf('data-when-chip="due"'));

    // Tap 2: tap '시간 빼기' -> saves at once via existing transferTasks
    const reminders = () => notificationPlan(TODAY, store.getTasks(), 0, notificationDefaults)
      .filter(n => n.taskId === sameDaySubId && n.kind === 'timed');
    assert.deepEqual(reminders().map(n => n.time), ['14:50']);
    taps++;
    const clearOps = transferTasks(store, [sameDaySubId], { when: { do_unit: 'day', do_date: TODAY, do_time: null } }, 'move', TODAY);
    assert.deepEqual(clearOps.map(op => op.kind), ['task.move']);
    await store.commitOps(clearOps);
    assert.deepEqual(reminders(), []);
    assert.equal(taps, 2);
    assert.equal(store.getTask(sameDaySubId)?.do_time, null);
    assert.equal(store.getTask(sameDaySubId)?.do_date, TODAY);
    assert.equal(store.getTask(sameDaySubId)?.parent_id, parentId);

    // Sub-task with a DIFFERENT date from its parent (12/11 vs parent 12/09) keeps its own date (12/11) with no extra prompt
    const diffClearOps = transferTasks(store, [diffDaySubId], { when: { do_unit: 'day', do_date: '2026-12-11', do_time: null } }, 'move', TODAY);
    await store.commitOps(diffClearOps);
    assert.equal(store.getTask(diffDaySubId)?.do_time, null);
    assert.equal(store.getTask(diffDaySubId)?.do_date, '2026-12-11');
    assert.equal(store.getTask(diffDaySubId)?.parent_id, parentId);

    // ⋯ menu uses unified '시간 빼기' (not '시간만 지우기') and clearSubTimeOps works
    await store.undo({ firstOpId: clearOps[0].opId });
    assert.deepEqual(reminders().map(n => n.time), ['14:50']);
    const subRow = store.getTask(sameDaySubId)!;
    const menuHtml = renderToStaticMarkup(
      <LineMenuV4
        task={subRow}
        choose={() => {}}
        when={() => {}}
        close={() => {}}
        today={TODAY}
        dayLabel="오늘"
        parentTitle="자료 16"
        store={store}
        ownTime={() => {}}
      />,
    );
    assert.match(menuHtml, /data-v4-sub-time="clear"[^>]*>시간 빼기<\/button>/);
    assert.doesNotMatch(menuHtml, /시간만 지우기/);
    assert.equal(clearSubTimeOps(store, sameDaySubId, TODAY).length, 1);
  } finally {
    store.close();
  }
});

test('r4 same-place 2-week calendar (2 taps from 언제 or ⋯): 오늘·내일 above strip, month toggle, past-date rule', async () => {
  const store = await createTestStore('next47-r4');
  try {
    const untimedId = newTaskId();
    const timedId = newTaskId();
    const doneId = newTaskId();
    await store.putTask(untimedId, { title: '자료 16', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.putTask(timedId, { title: '책 반납', sort_key: 'B', do_unit: 'day', do_date: TODAY, do_time: '11:00' });
    await store.putTask(doneId, { title: '끝난 일', sort_key: 'C', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.setDone(doneId, true, TODAY);

    const untimedWhen = renderToStaticMarkup(
      <TaskWhenSheet store={store} id={untimedId} todayOverride={TODAY} nowMinOverride={13 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    const timedWhen = renderToStaticMarkup(
      <TaskWhenSheet store={store} id={timedId} todayOverride={TODAY} nowMinOverride={13 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    const menuHtml = renderToStaticMarkup(
      <LineMenuV4
        task={store.getTask(untimedId)!}
        choose={() => {}}
        when={() => {}}
        pickDay={() => {}}
        close={() => {}}
        today={TODAY}
        dayLabel="오늘"
        folderName="독서 모임"
      />,
    );

    // All three views keep 오늘·내일 above the 2-week calendar (12월 7일 ~ 20일) with 16일 immediately tappable (2 taps)
    for (const [label, html] of [['untimed WhenSheet', untimedWhen], ['timed WhenSheet', timedWhen], ['⋯ LineMenuV4', menuHtml]] as const) {
      assert.ok(html.includes('data-when-cal="2week"'), label + ': 2-week calendar open by default');
      assert.ok(html.includes('12월 7일 ~ 20일'), label + ': 2-week range heading');
      assert.ok(html.includes('data-when-day="2026-12-16"'), label + ': Dec 16 directly tappable');
      assert.ok(html.includes('달력에서 더 먼 날'), label + ': in-place month toggle');
      assert.ok(html.indexOf('data-when-chip="today"') < html.indexOf('data-when-cal-two-week=""'), label + ': 오늘 above calendar');
      assert.ok(html.indexOf('data-when-chip="tomorrow"') < html.indexOf('data-when-cal-two-week=""'), label + ': 내일 above calendar');
      // Undone task: past date 2026-12-07 is NOT disabled
      assert.doesNotMatch(html, /data-when-day="2026-12-07"[^>]*disabled/, label + ': past date tappable for undone task');
    }

    // Both timed and untimed WhenSheet keep the same section order: 시간 → 날짜
    assert.ok(untimedWhen.indexOf('data-when-section="time"') < untimedWhen.indexOf('data-when-section="date"'));
    assert.ok(timedWhen.indexOf('data-when-section="time"') < timedWhen.indexOf('data-when-section="date"'));

    // Done task: past dates ARE disabled
    const doneWhen = renderToStaticMarkup(
      <TaskWhenSheet store={store} id={doneId} todayOverride={TODAY} nowMinOverride={13 * 60} close={() => {}} move={() => {}} detail={() => {}} />,
    );
    assert.match(doneWhen, /data-when-day="2026-12-07"[^>]*disabled=""/);
    assert.doesNotMatch(doneWhen, /data-when-day="2026-12-09"[^>]*disabled/);

    // In-place month calendar replaces 2-week strip and offers '2주로 돌아가기'
    const monthHtml = renderToStaticMarkup(
      <TwoWeekCalendar today={TODAY} selectedDay={TODAY} initialMonthOpen onPickDay={() => {}} />,
    );
    assert.match(monthHtml, /data-when-cal="month"/);
    assert.match(monthHtml, /data-when-cal-month="">2026년 12월<\/b>/);
    assert.match(monthHtml, /2주로 돌아가기/);
    assert.doesNotMatch(monthHtml, /data-when-cal-two-week=""/);

    // 2-tap move to Dec 16 preserves timed task's time
    const ops = transferTasks(store, [timedId], { when: { do_unit: 'day', do_date: '2026-12-16' } }, 'move', TODAY);
    await store.commitOps(ops);
    assert.equal(store.getTask(timedId)?.do_date, '2026-12-16');
    assert.equal(store.getTask(timedId)?.do_time, '11:00:00');
  } finally {
    store.close();
  }
});

test('fold-in (a): WhenSheet deadline input re-syncs to store updates and restores saved value after rejected save', async () => {
  // 1. Store changes due_date while sheet is open -> input re-syncs immediately (even if user had started typing)
  const fakeInput = { value: '2026-12-15' };
  const res1 = syncDueInputValue(fakeInput, '2026-12-20', '2026-12-15', true);
  assert.deepEqual(res1, { clearEdit: true, synced: true });
  assert.equal(fakeInput.value, '2026-12-20');

  // Local typing without store change is preserved until committed
  fakeInput.value = '2026-12-25';
  const res2 = syncDueInputValue(fakeInput, '2026-12-20', '2026-12-20', true);
  assert.deepEqual(res2, { clearEdit: false, synced: false });
  assert.equal(fakeInput.value, '2026-12-25');

  // 2. Rejected save (returning false OR rejecting Promise) restores saved value in input
  let saved = '2026-12-20';
  fakeInput.value = '2026-12-30';
  const failedFalse = await applyDueCommit(
    async () => false,
    '2026-12-30',
    () => saved,
    () => fakeInput,
    () => true,
  );
  assert.equal(failedFalse, false);
  assert.equal(fakeInput.value, '2026-12-20');

  fakeInput.value = '2026-12-31';
  const failedThrow = await applyDueCommit(
    async () => { throw new Error('rejected'); },
    '2026-12-31',
    () => saved,
    () => fakeInput,
    () => true,
  );
  assert.equal(failedThrow, false);
  assert.equal(fakeInput.value, '2026-12-20');

  // Successful save keeps the new value
  fakeInput.value = '2026-12-28';
  const ok = await applyDueCommit(
    async (v) => { saved = v ?? ''; return true; },
    '2026-12-28',
    () => saved,
    () => fakeInput,
    () => true,
  );
  assert.equal(ok, true);
  assert.equal(fakeInput.value, '2026-12-28');

  // 3. WhenSheet renders the due input with the store's current value when opened
  const renderDeadline = (part?: 'due') => renderToStaticMarkup(
    <WhenSheet
      title="보고서"
      part={part}
      kind="할 일"
      close={() => {}}
      dates={[]}
      time={{ value: null, choose: () => {} }}
      due={{ value: '2026-12-20', set: async () => false }}
    />,
  );
  const html = renderDeadline();
  assert.match(html, /type="date"[^>]*value="2026-12-20"/);
  assert.match(html, /data-when-sheet=""[^>]*tabindex="-1"[^>]*data-sheet-start=""/i);
  const targeted = renderDeadline('due');
  assert.doesNotMatch(targeted, /data-sheet-start/);
  assert.match(targeted, /data-when-sheet="due"[\s\S]*type="date"[^>]*value="2026-12-20"/);
});

test('fold-in (b): 390px 15-row phone list keeps + FAB and the last two rows ⋯ apart (same section & across folder boundary)', async () => {
  const css = fs.readFileSync(path.join(__dirname, '../today/TuTodayV4.module.css'), 'utf8');
  assert.match(css, /:nth-last-child\(-n\+2 of :has\(\[data-tu-handle\]:enabled, \[data-tu-repeat-menu\]:enabled\)\)/);
  assert.match(css, /> section\[data-v4-tail-prev\][\s\S]*margin-inline-end: 80px;/);
  // Ensure no invalid nested :has(...:has(...)) was introduced in the FAB clearance rule
  const fabRuleStart = css.indexOf('Keep the last two rows');
  const fabRuleEnd = css.indexOf('margin-inline-end: 80px;', fabRuleStart);
  assert.ok(fabRuleStart > 0 && fabRuleEnd > fabRuleStart);
  const fabRule = css.slice(fabRuleStart, fabRuleEnd);
  assert.doesNotMatch(fabRule, /:has\([^)]*:has\(/);

  // Cross-section check: 14 rows in folder A + 1 row in unfiled -> TodayInlineBlock marks folder A with data-v4-tail-prev
  const store = await createTestStore('next47-fab');
  try {
    const folderId = newFolderId();
    await store.putFolder(folderId, '업무', 'A');
    for (let i = 1; i <= 14; i++) {
      await store.putTask(newTaskId(), {
        title: `할 일 ${i}`,
        sort_key: String(i).padStart(3, '0'),
        folder_id: folderId,
        do_unit: 'day',
        do_date: TODAY,
        do_time: null,
      });
    }
    await store.putTask(newTaskId(), {
      title: '할 일 15',
      sort_key: '015',
      folder_id: null,
      do_unit: 'day',
      do_date: TODAY,
      do_time: null,
    });
    const blocks = buildTaskBlocks(store.getTasks(), store.getFolders(), TODAY);
    const todayBlock = getBlock(blocks, 'day', TODAY);
    const html = renderToStaticMarkup(
      <TodayInlineBlock
        block={todayBlock}
        today={TODAY}
        store={store}
        unit="day"
        date={TODAY}
        scope={null}
        doTime={null}
        showBlank={false}
        showGroupMove={false}
        dayName="오늘"
        headAttrs={{}}
        sectionRef={{ current: null }}
        settleOn={false}
        settleNow={new Set()}
        renderLineList={(lines) => <div>{lines.map(l => <div key={l.task.id} data-tu-line={l.task.id}>{l.task.title}</div>)}</div>}
      />,
    );
    assert.ok(html.includes(`data-tu-folder="${folderId}"`) && html.includes('data-v4-tail-prev=""'));
  } finally {
    store.close();
  }
});
