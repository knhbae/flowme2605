import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptyBlock } from '../../../../lib/flow/task-unit/compute/today-window';
import { newFolderId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuPlace } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { belowPlan, splitPlan, splitSiblingPlace } from '../line/split-merge';
import { loadV4Parts, PreviewContext } from '../today/preview-context';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
Object.assign(globalThis, { React });

const { folderExtraTime, folderExtraWhens } = req('./FoldersView') as typeof import('./FoldersView');
const { DayBlock } = req('../today/DayBlock') as typeof import('../today/DayBlock');

const TODAY = '2026-11-22';
const TARGET_DAY = '2026-11-24';
const TIME = '11:54';
const noop = () => {};

async function openStore(owner: string) {
  const backend = new TuMemoryBackend([owner]);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    tabs: {},
    autoSync: false,
    online: () => true,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: (k) => { storage.delete(k); },
    },
    transport: async (r) => backend.handle(owner, r),
    wait: async () => {},
  });
  return { store, backend };
}

test('폴더 날짜 고르기의 선택 시간은 해당 일자 블록에만 전달되고 재선택 시 갱신·초기화된다', () => {
  const first: TuWhen = { do_unit: 'day', do_date: TARGET_DAY, do_time: TIME };
  const extras1 = folderExtraWhens([], first);
  assert.equal(folderExtraTime(extras1, { do_unit: 'day', do_date: TARGET_DAY }), TIME);
  assert.equal(folderExtraTime(extras1, { do_unit: 'day', do_date: TODAY }), null);
  assert.equal(folderExtraTime(extras1, { do_unit: 'week', do_date: '2026-11-23' }), null);
  assert.equal(folderExtraTime(extras1, { do_unit: 'none', do_date: null }), null);

  // 같은 날을 다른 시간으로 다시 고르면 새 시간으로 바뀐다
  const extras2 = folderExtraWhens(extras1, { do_unit: 'day', do_date: TARGET_DAY, do_time: '14:20' });
  assert.equal(extras2.length, 1);
  assert.equal(folderExtraTime(extras2, { do_unit: 'day', do_date: TARGET_DAY }), '14:20');

  // 같은 날을 시간 없이 다시 고르면 시간이 비워진다
  const extras3 = folderExtraWhens(extras2, { do_unit: 'day', do_date: TARGET_DAY, do_time: null });
  assert.equal(folderExtraTime(extras3, { do_unit: 'day', do_date: TARGET_DAY }), null);

  // 일 단위가 아니면 시간은 전달하지 않는다
  const extrasWeek = folderExtraWhens(extras1, { do_unit: 'week', do_date: '2026-11-23', do_time: TIME });
  assert.equal(folderExtraTime(extrasWeek, { do_unit: 'week', do_date: '2026-11-23' }), null);
});

test('DayBlock은 doTime을 일 단위 쓰기 줄의 초기 place로 전달하고, 비미리보기·미리보기 모두 시간을 표시한다', async () => {
  // 핵심 줄 A (Codex FIX 8): the line's right end loads with the v4 parts; load them as the app does before reading it.
  await loadV4Parts();
  const { store } = await openStore('folder-dayblock-time');
  try {
    const folderId = newFolderId();
    await store.putFolder(folderId, '회사', 'A');
    const baseProps = {
      block: emptyBlock('day', TARGET_DAY),
      today: TODAY,
      store,
      folderId,
      showBlank: true,
      menu: noop,
      menuBlock: null,
      childOf: null,
      memoId: null,
      onMemoClose: noop,
      editing: noop,
      heldIds: new Set<string>(),
      conflicts: new Map(),
      showHeld: noop,
      choose: noop,
      moveGroup: noop,
    };

    const withTime = renderToStaticMarkup(React.createElement(DayBlock, { ...baseProps, doTime: TIME }));
    assert.match(withTime, /data-tu-blank="true"/);
    assert.match(withTime, />11:54<\/button>/);

    const withTimePreview = renderToStaticMarkup(
      React.createElement(PreviewContext.Provider, { value: true },
        React.createElement(DayBlock, { ...baseProps, doTime: TIME })),
    );
    assert.match(withTimePreview, /data-tu-blank="true"/);
    // 핵심 줄 A: on preview the time is the [언제] pill at the right end of the blank line.
    assert.match(withTimePreview, /data-tone="plain"[^>]*>11:54</);

    const withoutTime = renderToStaticMarkup(React.createElement(DayBlock, { ...baseProps, doTime: null }));
    assert.doesNotMatch(withoutTime, />11:54<\/button>/);

    const weekBlock = renderToStaticMarkup(
      React.createElement(DayBlock, { ...baseProps, block: emptyBlock('week', '2026-11-23'), doTime: TIME }),
    );
    assert.doesNotMatch(weekBlock, />11:54<\/button>/);
  } finally {
    store.close();
  }
});

test('폴더 날짜·시간 쓰기 줄에서 첫 할 일과 엔터로 이어 쓰는 후속 할 일이 모두 같은 날짜와 시간으로 저장된다', async () => {
  const { store } = await openStore('folder-plan-time-save');
  try {
    const folderId = newFolderId();
    await store.putFolder(folderId, '회사', 'A');

    // 첫 쓰기 줄: 날짜 11/24 + 시간 11:54로 시작
    const firstId = newTaskId();
    const initialPlace: TuPlace = {
      do_unit: 'day',
      do_date: TARGET_DAY,
      do_time: TIME,
      folder_id: folderId,
      parent_id: null,
      sort_key: 'M',
    };
    const nextPlace1 = splitSiblingPlace(initialPlace, TARGET_DAY, TIME);
    const plan1 = splitPlan(firstId, undefined, ['회의 준비', ''], initialPlace, [], 'ab', 0, nextPlace1);
    assert.equal(plan1.ops.length, 1);
    assert.equal(plan1.ops[0].kind, 'task.put');
    if (plan1.ops[0].kind !== 'task.put') assert.fail();
    assert.equal(plan1.ops[0].row.do_date, TARGET_DAY);
    assert.equal(plan1.ops[0].row.do_time, TIME);
    assert.equal(plan1.blank?.place.do_date, TARGET_DAY);
    assert.equal(plan1.blank?.place.do_time, TIME);

    await store.commitOps(plan1.ops);

    // 같은 블록에서 이어 쓰는 두 번째 줄도 같은 날짜와 시간을 유지한다
    const secondBlank = plan1.blank!;
    const nextPlace2 = splitSiblingPlace(secondBlank.place, TARGET_DAY, TIME);
    const plan2 = splitPlan(secondBlank.id, undefined, ['자료 출력', ''], secondBlank.place, [], 'ab', 0, nextPlace2);
    assert.equal(plan2.ops.length, 1);
    assert.equal(plan2.ops[0].kind, 'task.put');
    if (plan2.ops[0].kind !== 'task.put') assert.fail();
    assert.equal(plan2.ops[0].row.do_date, TARGET_DAY);
    assert.equal(plan2.ops[0].row.do_time, TIME);
    assert.equal(plan2.blank?.place.do_date, TARGET_DAY);
    assert.equal(plan2.blank?.place.do_time, TIME);

    await store.commitOps(plan2.ops);
    await store.flush();

    assert.deepEqual(store.getHeld(), []);
    const first = store.getTask(firstId)!;
    const second = store.getTask(secondBlank.id)!;
    assert.deepEqual([first.do_unit, first.do_date, first.do_time, first.folder_id], ['day', TARGET_DAY, '11:54:00', folderId]);
    assert.deepEqual([second.do_unit, second.do_date, second.do_time, second.folder_id], ['day', TARGET_DAY, '11:54:00', folderId]);

    // 아래에 할 일 추가(belowPlan)도 같은 블록의 선택 시간을 이어받는다
    const below = belowPlan(first, [second], 'ab', TARGET_DAY, false, TIME);
    assert.equal(below.draft.place.do_date, TARGET_DAY);
    assert.equal(below.draft.place.do_time, TIME);

    // 선택 시간이 없는 일반 블록에서는 기존 할 일의 시간을 형제 줄로 복사하지 않는다
    assert.equal(splitSiblingPlace(initialPlace, TARGET_DAY).do_time, undefined);
    // 다른 날짜, 비-일 단위, 하위 할 일에는 블록 선택 시간을 적용하지 않는다
    assert.equal(splitSiblingPlace({ ...initialPlace, do_date: '2026-11-25' }, TARGET_DAY, TIME).do_time, undefined);
    // 오늘 화면 정리 2 — D3: a week task shows on a day's list only when its time block is there (placed on that day),
    // so a line written after it belongs to that day like the list's other lines (was: kept the week, no time).
    const afterPlaced = splitSiblingPlace({ ...initialPlace, do_unit: 'week', do_date: '2026-11-23' }, TARGET_DAY, TIME);
    assert.deepEqual([afterPlaced.do_unit, afterPlaced.do_date, afterPlaced.do_time], ['day', TARGET_DAY, TIME]);
    assert.equal(splitSiblingPlace({ ...initialPlace, do_unit: 'week', do_date: '2026-11-23' }, null, TIME).do_unit, 'week');
    assert.equal(splitSiblingPlace({ ...initialPlace, parent_id: firstId }, TARGET_DAY, TIME).do_time, null);
  } finally {
    store.close();
  }
});
