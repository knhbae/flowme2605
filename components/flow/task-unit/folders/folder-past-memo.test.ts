// next14 #10: 폴더 '지난 일' 펼침 시 완료일(done_on) 확인된 저장 메모 표시 및 회귀 검증.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newFolderId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { RecordNote } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuDayRecord, TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import type { TuTransport } from '../../../../lib/flow/task-unit/store/sender';
import { resolvePastTaskDoneNote } from '../v14-view';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });

const { FolderV2Detail, isLongPastMemo } = req('./FolderV2Detail') as typeof import('./FolderV2Detail');

const OWNER = 'synthetic-folder-past-memo';
const NOW = Date.UTC(2026, 11, 7, 3);
const TODAY = '2026-12-07';
const OPEN: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

async function openRealStore(transport?: (server: TuMemoryBackend) => TuTransport) {
  const server = new TuMemoryBackend([OWNER], () => NOW);
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
  const store = await createTuStore({
    owner: OWNER,
    open: OPEN,
    database: memoryDatabase({ durable: true }),
    storage,
    transport: transport ? transport(server) : async r => server.handle(OWNER, r),
    autoSync: false,
    now: () => NOW,
    online: () => true,
    wait: async () => {},
  });
  return { store, server };
}

test('next14 #10: confirmed done_on memo renders only when 지난 일 is expanded; ignores other-day notes, same-title mixups, deleted notes, blank notes, and held-only drafts', async () => {
  const { store } = await openRealStore();
  try {
    const folderId = newFolderId();
    await store.putFolder(folderId, '생활', 'K0');
    const tDone = newTaskId();
    const tShortDone = newTaskId();
    const tSameTitle = newTaskId();
    const tOtherDayOnly = newTaskId();
    const tDeleted = newTaskId();
    const tBlank = newTaskId();
    const longMemo = '전입신고 마치고 확정일자까지 한 번에 받았는데 주민센터 대기 20분 정도라 오전 9시 전에 가는 게 훨씬 빨랐어요. 다음엔 신분증이랑 임대차계약서 원본 먼저 챙기기.';
    const shortMemo = '계량기 숫자 1482 입력 완료, 3분 걸림';

    for (const [idx, [id, title, day]] of ([
      [tDone, '주민센터 전입신고 · 확정일자', '2026-12-04'],
      [tShortDone, '가스 자가 검침(완료 메모)', '2026-12-04'],
      [tSameTitle, '주민센터 전입신고 · 확정일자', '2026-12-04'],
      [tOtherDayOnly, '가스 자가 검침', '2026-12-04'],
      [tDeleted, '분리수거', '2026-12-03'],
      [tBlank, '우편함 확인', '2026-12-02'],
    ] as const).entries()) {
      await store.putTask(id, {
        title, do_unit: 'day', do_date: day, do_time: null, due_date: null,
        folder_id: folderId, parent_id: null, sort_key: 'K' + idx,
      });
    }
    await store.flush();

    // Complete tasks on specific done_on dates
    await store.setDone(tDone, true, '2026-12-04');
    await store.setDone(tShortDone, true, '2026-12-04');
    await store.setDone(tSameTitle, true, '2026-12-04');
    await store.setDone(tOtherDayOnly, true, '2026-12-04');
    await store.setDone(tDeleted, true, '2026-12-03');
    await store.setDone(tBlank, true, '2026-12-02');
    await store.flush();

    // Save independent notes via note.put
    const putNote = (id: string, day: string, note: string): TuOp => ({
      kind: 'note.put', id, target: 'task', day, expected: null, values: { note }, opId: newOpId(), at: NOW,
    });
    await store.commitOps([
      putNote(tDone, '2026-12-04', longMemo),
      putNote(tShortDone, '2026-12-04', shortMemo),
      // Progress note on an earlier day (12/01) while task was completed on 12/04 -> must NOT show
      putNote(tOtherDayOnly, '2026-12-01', '12월 1일 중간 진행 메모'),
      // Note written on 12/03 then deleted -> must NOT show
      putNote(tDeleted, '2026-12-03', '지울 완료 메모'),
    ]);
    await store.flush();

    // Delete tDeleted's note on 12/03
    const savedBeforeDel = store.getSavedNote('task', tDeleted, '2026-12-03');
    assert.equal(savedBeforeDel.text, '지울 완료 메모');
    await store.commitOps([{
      kind: 'note.delete', id: tDeleted, target: 'task', day: '2026-12-03',
      expected: savedBeforeDel.expected, opId: newOpId(), at: NOW + 1000,
    }]);
    await store.flush();

    // Direct helper checks
    assert.equal(resolvePastTaskDoneNote(store, store.getTask(tDone)!), longMemo);
    assert.equal(resolvePastTaskDoneNote(store, store.getTask(tSameTitle)!), null, 'same title task does not inherit another task note');
    assert.equal(resolvePastTaskDoneNote(store, store.getTask(tOtherDayOnly)!), null, 'other-day progress note is not attached to done_on');
    assert.equal(resolvePastTaskDoneNote(store, store.getTask(tDeleted)!), null, 'deleted note stays hidden');
    assert.equal(resolvePastTaskDoneNote(store, store.getTask(tBlank)!), null, 'empty note returns null');

    const folder = store.getFolders().find(f => f.id === folderId)!;
    const tasks = store.getTasks();

    // Collapsed 지난 일 (default): memo text is NOT rendered, and getSavedNote is never called
    let savedNoteCalls = 0;
    const spiedStore = new Proxy(store, {
      get(target, prop, recv) {
        if (prop === 'getSavedNote') {
          return (...args: Parameters<typeof target.getSavedNote>) => {
            savedNoteCalls++;
            return target.getSavedNote(...args);
          };
        }
        const val = Reflect.get(target, prop, recv);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    const collapsedHtml = renderToStaticMarkup(
      React.createElement(FolderV2Detail, {
        folder, store: spiedStore, tasks, today: TODAY, viewMode: 'date', onChangeViewMode: () => {},
      }),
    );
    assert.equal(savedNoteCalls, 0, 'collapsed 지난 일 does not query saved notes');
    assert.equal(collapsedHtml.includes('data-v14-past-memo'), false);

    // Expanded 지난 일: long memo renders as expandable <button>, short memo renders as plain text <div> (matches mockup)
    assert.equal(isLongPastMemo(longMemo), true);
    assert.equal(isLongPastMemo(shortMemo), false);
    assert.equal(isLongPastMemo('줄1\n줄2\n줄3'), true);
    const expandedHtml = renderToStaticMarkup(
      React.createElement(FolderV2Detail, {
        folder, store: spiedStore, tasks, today: TODAY, viewMode: 'date', onChangeViewMode: () => {}, initialPastOpen: true,
      }),
    );
    assert.ok(savedNoteCalls > 0);
    assert.ok(expandedHtml.includes(`data-v14-past-memo="${tDone}"`));
    assert.ok(expandedHtml.includes(longMemo));
    assert.ok(expandedHtml.includes(`data-v14-past-memo="${tShortDone}"`));
    assert.ok(expandedHtml.includes(shortMemo));
    assert.equal(expandedHtml.includes(`data-v14-past-memo="${tSameTitle}"`), false);
    assert.equal(expandedHtml.includes('12월 1일 중간 진행 메모'), false);
    assert.equal(expandedHtml.includes('지울 완료 메모'), false);
    // Long memo: sibling <button class="rowMemo" aria-expanded="false">
    const rowSlice = expandedHtml.slice(
      expandedHtml.indexOf(`data-v14-task="${tDone}"`),
      expandedHtml.indexOf(`data-v14-task="${tDone}"`) + 1600,
    );
    assert.ok(rowSlice.includes('class="rowBodyBtn"'));
    assert.ok(rowSlice.includes('<button type="button" class="rowMemo" data-v14-past-memo="' + tDone + '" aria-expanded="false">'));
    assert.ok(rowSlice.includes('class="rowDots"'));
    // Short memo: plain text <div class="rowMemo rowMemoPlain"> (NOT an expandable button)
    const shortSlice = expandedHtml.slice(
      expandedHtml.indexOf(`data-v14-task="${tShortDone}"`),
      expandedHtml.indexOf(`data-v14-task="${tShortDone}"`) + 1200,
    );
    assert.ok(shortSlice.includes('<div class="rowMemo rowMemoPlain" data-v14-past-memo="' + tShortDone + '">'));
    assert.equal(shortSlice.includes('aria-expanded'), false);
  } finally {
    store.close();
  }
});

test('next14 #10: failed/held note on device is not shown as confirmed memo; legacy dayRecord fallback & deletion marker respect noteFields', async () => {
  // 1. Failed/held note (stale expected version rejected by real TuMemoryBackend) stays in store.getHeld()
  //    and is NOT shown as a confirmed memo by resolvePastTaskDoneNote.
  const { store } = await openRealStore();
  try {
    const fid = newFolderId();
    const tid = newTaskId();
    await store.putFolder(fid, '생활', 'K0');
    await store.putTask(tid, { title: '실패 테스트', do_unit: 'day', do_date: '2026-12-05', do_time: null, due_date: null, folder_id: fid, parent_id: null, sort_key: 'K0' });
    await store.setDone(tid, true, '2026-12-05');
    await store.flush();

    // Send a note.put with a wrong expected version so the real backend rejects it and store holds it locally.
    await store.commitOps([{
      kind: 'note.put', id: tid, target: 'task', day: '2026-12-05', expected: 'stale-version-mismatch',
      values: { note: '전송 실패해 기기에만 남은 글' }, opId: newOpId(), at: NOW,
    }]);
    await store.flush();
    assert.ok(store.getHeld().length > 0, 'rejected note moved to held');
    assert.equal(resolvePastTaskDoneNote(store, store.getTask(tid)!), null, 'held-only unconfirmed note is not shown as confirmed memo');
  } finally {
    store.close();
  }

  // 2. Fallback noteFields rules: legacy ext shown when no independent RecordNote, hidden when deletion marker exists
  const legacyRec = {
    task_id: 't-leg', day: '2026-12-02', deleted_at: null, ext: { rec_values: { note: '구형 일별 기록 한 줄' } },
  } as unknown as TuDayRecord;
  const fallbackStore = (notes: RecordNote[]) => ({
    getRecordNotes: () => notes,
    getDayRecords: (id: string) => (id === 't-leg' ? [legacyRec] : []),
  });
  assert.equal(resolvePastTaskDoneNote(fallbackStore([]), { id: 't-leg', done_on: '2026-12-02' }), '구형 일별 기록 한 줄');
  const deletedMarker = {
    target_type: 'task', target_id: 't-leg', day: '2026-12-02', fields: {}, deleted_at: null, version: 'v2',
  } as unknown as RecordNote;
  assert.equal(resolvePastTaskDoneNote(fallbackStore([deletedMarker]), { id: 't-leg', done_on: '2026-12-02' }), null);

  // 3. CSS rules: 2-line clamp, expand on .rowMemoOpen, existing --v4-* tokens only (no raw hex/rgb colors)
  const css = fs.readFileSync(path.join(__dirname, '../v14-ui.module.css'), 'utf8');
  const memoSlice = css.slice(css.indexOf('.rowMemo {'), css.indexOf('.rowDots {'));
  assert.ok(memoSlice.includes('-webkit-line-clamp: 2;'));
  assert.ok(memoSlice.includes('-webkit-line-clamp: unset;'));
  assert.ok(memoSlice.includes('var(--v4-ink2)'));
  assert.ok(memoSlice.includes('var(--v4-line)'));
  assert.doesNotMatch(memoSlice, /#[0-9a-f]{3,8}\b|rgba?\(/i, 'only existing --v4-* tokens');
});
