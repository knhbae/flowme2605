// next48 — integration & static render tests for phone timetable '시간 없음' card tray,
// tap-to-place path, existing time-save path (ttSetTime -> store.commitOps -> 되돌리기 undo),
// overlap warning toast (D4Snackbar), past slots today, own-length tasks, repeats, and cancel.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { timetableDay } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import {
  CARD_CANCEL_NOTICE, cardDurationMinutes, cardPlaceNotice, findOverlaps,
  overlapHintText, resolveCardDrop, snapCardStartMinutes, togglePlacingKey,
} from '../../../../lib/flow/task-unit/compute/mobile-timetable-drag';
import { parseTimeMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import { newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { subjectOf, ttSetTime } from './timetable-actions';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
Object.assign(globalThis, { React });

const { MobileTimetable } = req('./MobileTimetable') as typeof import('./MobileTimetable');
const { D4Snackbar } = req('./D4Snackbar') as typeof import('./D4Snackbar');

const TODAY = '2026-12-09';
const OWNER = 'next48-drag-test';
const NOW = Date.parse(TODAY + 'T04:03:00Z'); // 13:03 KST
const OPEN: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

async function openFixture() {
  const server = new TuMemoryBackend([OWNER], () => NOW);
  const database = memoryDatabase({ durable: true });
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
  };
  const store = await createTuStore({
    owner: OWNER, open: OPEN, storage, database, autoSync: false, timeBlocksWrite: true,
    now: () => NOW, online: () => true, wait: async () => {},
    transport: async r => server.handle(OWNER, r),
  });
  return { store, server };
}

const hmOf = (time: string | null | undefined) => {
  const m = parseTimeMinutes(time);
  return m === null ? null : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
};

test('MobileTimetable renders horizontal 시간 없음 card tray with own length vs default 30분, and tap-to-place state', async () => {
  const { store } = await openFixture();
  try {
    const bookId = newTaskId();
    const reportId = newTaskId();
    const draftId = newTaskId();
    await store.putTask(draftId, { title: '공지 초안', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: '13:00' });
    await store.putTask(bookId, { title: '책 반납', sort_key: 'B', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.putTask(reportId, { title: '보고서 정리', sort_key: 'C', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id: reportId, opId: newOpId(), at: NOW,
      base: store.getTask(reportId)!.seq, value: { own_values: { duration: '1시간' } },
    }]);
    await store.flush();

    const html = renderToStaticMarkup(
      <MobileTimetable
        store={store} tasks={store.getTasks()} repeats={store.getRepeats()} occurrences={store.getOccurrences()}
        paused={new Set()} today={TODAY} day={TODAY} setDay={() => {}} showLine={() => {}} nowMinutes={13 * 60 + 3}
      />,
    );
    assert.match(html, /data-v4-tt-tray=""/);
    assert.match(html, /시간 없음 2/);
    assert.match(html, /끌거나 눌러서 넣어요/);
    assert.match(html, /data-v4-tt-adr=""[^>]*><b>시간 없음 2 · 이번 주 안에 0<\/b>/);
    assert.match(html, />전체 ›<\/span>/);
    assert.match(html, new RegExp(`data-v4-tt-card="${bookId}"`));
    assert.match(html, /책 반납<\/span><small[^>]*>30분<\/small>/, 'task without duration defaults to 30분');
    assert.match(html, /보고서 정리<\/span><small[^>]*>1시간<\/small>/, 'task with own duration shows 1시간');

    // Tap-to-place active state (initialPlacingKey)
    const placingHtml = renderToStaticMarkup(
      <MobileTimetable
        store={store} tasks={store.getTasks()} repeats={store.getRepeats()} occurrences={store.getOccurrences()}
        paused={new Set()} today={TODAY} day={TODAY} setDay={() => {}} showLine={() => {}} nowMinutes={13 * 60 + 3}
        initialPlacingKey={bookId}
      />,
    );
    assert.match(placingHtml, /<b>책 반납<\/b>넣을 자리를 누르세요/);
    assert.match(placingHtml, /data-v4-tt-unpick=""[^>]*>취소<\/button>/);
    assert.match(placingHtml, new RegExp(`data-v4-tt-card="${bookId}"[^>]*aria-pressed="true"`));
    assert.match(placingHtml, new RegExp(`data-v4-tt-placing="${bookId}"`));
    assert.match(placingHtml, new RegExp(`inert=""[^>]*data-v4-tt-block="${draftId}"`), 'block controls yield to the slot during placement');
  } finally {
    store.close();
  }
});

test('drop & tap placement save through existing ttSetTime path, support 15-min snap, past slots, overlap warning, cancel, and undo', async () => {
  const { store } = await openFixture();
  try {
    const draftId = newTaskId();
    const bookId = newTaskId();
    const longId = newTaskId();
    await store.putTask(draftId, { title: '공지 초안', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: '13:00' });
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id: draftId, opId: newOpId(), at: NOW,
      base: store.getTask(draftId)!.seq, value: { own_values: { duration: '1시간' } },
    }]);
    await store.putTask(bookId, { title: '책 반납', sort_key: 'B', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.putTask(longId, { title: '발표 준비', sort_key: 'C', do_unit: 'day', do_date: TODAY, do_time: null });
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id: longId, opId: newOpId(), at: NOW,
      base: store.getTask(longId)!.seq, value: { own_values: { duration: '1시간' } },
    }]);
    await store.flush();

    const model = () => timetableDay({
      tasks: store.getTasks(), repeats: store.getRepeats(), occurrences: store.getOccurrences(),
      paused: new Set(), day: TODAY, today: TODAY, timeBlocks: store.getTimeBlocks?.(),
    });

    // 1. Cancel path: drop back on card row -> no save, task stays untimed.
    const bookEntry = model().unplaced.find(u => u.key === bookId)!;
    assert.ok(bookEntry);
    const cancelDrop = resolveCardDrop(120, {
      body: { top: 200, bottom: 700 }, gridTop: 200, startHour: 6, durationMin: 30, unknownRepeat: false,
    });
    assert.deepEqual(cancelDrop, { action: 'cancel', notice: CARD_CANCEL_NOTICE });
    assert.equal(store.getTask(bookId)?.do_time, null);

    // 2. Drag drop onto 14:15 (15-min snap) -> saves through ttSetTime, toast has 되돌리기, undo restores null time.
    const gridTop = 200;
    const snapped1415 = snapCardStartMinutes(gridTop + 8.25 * 80, gridTop, 6, cardDurationMinutes(bookEntry).minutes);
    assert.equal(snapped1415, 14 * 60 + 15);
    const overlaps1415 = findOverlaps(model().timed, snapped1415, 30, bookEntry.key);
    assert.equal(overlaps1415.length, 0);
    const res1 = ttSetTime(store, subjectOf(bookEntry), TODAY, snapped1415, TODAY, 'place');
    assert.equal(res1.ok, true);
    if (!res1.ok) return;
    assert.equal(res1.undo, true);
    const toast1 = cardPlaceNotice({ title: bookEntry.title, startMin: snapped1415, durationMin: 30, overlaps: overlaps1415, baseText: res1.text });
    assert.deepEqual(toast1, { text: '14:15에 놓았어요', sub: '책 반납 · 14:15–14:45', warn: false });
    await store.commitOps(res1.ops);
    await store.flush();
    assert.equal(hmOf(store.getTask(bookId)?.do_time), '14:15');
    assert.ok(!model().unplaced.some(u => u.key === bookId), 'moved out of 시간 없음');

    // Undo restores do_time: null and puts '책 반납' back in 시간 없음.
    await store.undo({ firstOpId: res1.ops[0].opId });
    await store.flush();
    assert.equal(store.getTask(bookId)?.do_time, null);
    assert.ok(model().unplaced.some(u => u.key === bookId), 'back in 시간 없음 after 되돌리기');

    // 3. Tap path onto a PAST slot today (08:15 when now is 13:03) -> allowed and saved.
    let placing = togglePlacingKey(null, bookId);
    assert.equal(placing, bookId);
    const tapBook = model().unplaced.find(u => u.key === placing)!;
    const pastSlot = snapCardStartMinutes(gridTop + 2.25 * 80, gridTop, 6, cardDurationMinutes(tapBook).minutes);
    assert.equal(pastSlot, 8 * 60 + 15);
    const resPast = ttSetTime(store, subjectOf(tapBook), TODAY, pastSlot, TODAY, 'place');
    assert.equal(resPast.ok, true);
    if (!resPast.ok) return;
    await store.commitOps(resPast.ops);
    await store.flush();
    placing = null;
    assert.equal(hmOf(store.getTask(bookId)?.do_time), '08:15', 'past slot today saved');

    // 4. Overlap drop with task's own length (1시간 at 12:30 -> 12:30–13:30 overlaps 공지 초안 13:00–14:00).
    const longEntry = model().unplaced.find(u => u.key === longId)!;
    const longDur = cardDurationMinutes(longEntry);
    assert.equal(longDur.minutes, 60);
    const overlapsLong = findOverlaps(model().timed, 12 * 60 + 30, longDur.minutes, longEntry.key);
    assert.equal(overlapHintText(overlapsLong), '공지 초안과 겹쳐요');
    const resOverlap = ttSetTime(store, subjectOf(longEntry), TODAY, 12 * 60 + 30, TODAY, 'place');
    assert.equal(resOverlap.ok, true);
    if (!resOverlap.ok) return;
    const toastOverlap = cardPlaceNotice({
      title: longEntry.title, startMin: 12 * 60 + 30, durationMin: longDur.minutes,
      overlaps: overlapsLong, baseText: resOverlap.text,
    });
    assert.deepEqual(toastOverlap, { text: '12:30에 놓았어요', sub: '공지 초안과 겹쳐요', warn: true });
    await store.commitOps(resOverlap.ops);
    await store.flush();
    assert.equal(hmOf(store.getTask(longId)?.do_time), '12:30');

    // Verify D4Snackbar renders warn sub-line + 되돌리기 button.
    const snackHtml = renderToStaticMarkup(
      <D4Snackbar
        store={store} view={() => {}} today={TODAY}
        initialShown={{
          n: 1, text: toastOverlap.text, sub: toastOverlap.sub, subTone: 'warn',
          undo: { firstOpId: resOverlap.ops[0].opId },
        }}
      />,
    );
    assert.match(snackHtml, /12:30에 놓았어요/);
    assert.match(snackHtml, /data-v4-snack-warn="true"[^>]*>공지 초안과 겹쳐요/);
    assert.match(snackHtml, />되돌리기<\/button>/);

    // 5. Untimed repeat card placed at 14:15 saves only today's occurrence through ttSetTime.
    const rid = newRepeatId();
    await store.commitOps([{
      id: rid, opId: newOpId(), at: NOW, kind: 'repeat.put',
      row: { title: '영양제 먹기', folder_id: null, time: null, rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' } },
    } as TuOp]);
    await store.flush();
    const repEntry = model().unplaced.find(u => u.kind === 'repeat' && u.repeat.id === rid)!;
    assert.ok(repEntry);
    const repRes = ttSetTime(store, subjectOf(repEntry), TODAY, 14 * 60 + 15, TODAY, 'place');
    assert.equal(repRes.ok, true);
    if (!repRes.ok) return;
    await store.commitOps(repRes.ops);
    await store.flush();
    const occ = store.getOccurrences().find(o => o.repeat_id === rid && o.day === TODAY);
    assert.equal(hmOf(occ?.time), '14:15');
    assert.equal(store.getRepeats().find(r => r.id === rid)?.time, null, 'series keeps no time');
  } finally {
    store.close();
  }
});
