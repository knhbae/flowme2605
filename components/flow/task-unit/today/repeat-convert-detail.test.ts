// 12/8 (Codex QA text-scale-s2 P3): 자세히 '반복' on a task saved the repeat, then the same page said '이 할 일은 지워졌습니다':
// the save makes a new repeat and deletes the task in one command (createFromLine, unchanged), and the page kept reading the
// old task id. Now the save turns to the new repeat's 자세히 (saveAsRepeat → openRepeatDetail). A local synthetic store, no DOM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { draftFromLine } from '../../../../lib/flow/task-unit/repeat/commands';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { TaskDetail, saveAsRepeat } = req('./TaskDetail') as typeof import('./TaskDetail');

const TODAY = '2026-12-08';
async function open() {
  const storage = new Map<string, string>();
  return createTuStore({ owner: 'repeat-convert-detail', database: memoryDatabase({ durable: true }), tabs: {}, autoSync: false, online: () => false,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } } });
}
type Store = Awaited<ReturnType<typeof open>>;
const place = (s: Store, id: string) => { const t = s.getTask(id)!; return { do_unit: t.do_unit, do_date: t.do_date, do_time: t.do_time, folder_id: t.folder_id, parent_id: t.parent_id, sort_key: t.sort_key }; };
const taskPage = (s: Store, id: string) => renderToStaticMarkup(React.createElement(TaskDetail, { store: s, id, today: TODAY, backLabel: '오늘' }));

test('12/8 P3: 반복으로 바꾸면 자세히가 새 반복의 자세히로 넘어간다 (옛 할 일 id의 자세히는 지워졌다고 말한다)', async () => {
  const store = await open();
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '스트레칭', sort_key: 'A', do_unit: 'day', do_date: TODAY });
    const before = taskPage(store, id);
    assert.ok(before.includes('스트레칭') && !before.includes('이 할 일은 지워졌습니다'), before);

    const converting = { current: false };
    const draft = draftFromLine(store, id, '스트레칭', place(store, id), TODAY);
    const target = await saveAsRepeat(store, id, { ...draft, rule: { freq: 'daily' } }, TODAY, converting);
    // The save itself is as before: one new repeat, the task in the trash.
    const made = store.getRepeats().filter(r => !r.deleted_at);
    assert.equal(made.length, 1);
    assert.ok(store.getTask(id)?.deleted_at, 'the task went with the conversion');
    assert.deepEqual(target, { repeatId: made[0].id, day: TODAY });
    assert.equal(converting.current, true, 'the old page shows no 지워졌습니다 line while it turns to the repeat');
    // The cause: a 자세히 that still reads the old task id says it was deleted (what QA saw right after saving).
    assert.ok(taskPage(store, id).includes('이 할 일은 지워졌습니다.'));
    // The page it turns to: the new repeat's 자세히 on that day.
    const repeatPage = renderToStaticMarkup(React.createElement(TaskDetail,
      { kind: 'repeat', store, repeatId: target!.repeatId, day: target!.day, today: TODAY, close: () => {} }));
    assert.ok(repeatPage.includes('aria-label="반복 자세히"') && repeatPage.includes('스트레칭') && !repeatPage.includes('지워졌습니다'), repeatPage);
  } finally { store.close(); }
});

test('12/8 P3: a repeat starting later opens on its first round; a refused save leaves the page as it was', async () => {
  const store = await open();
  try {
    const id = newTaskId(), later = addDays(TODAY, 3), first = addDays(TODAY, 5);
    await store.putTask(id, { title: '분리수거', sort_key: 'A', do_unit: 'day', do_date: later });
    const draft = draftFromLine(store, id, '분리수거', place(store, id), TODAY);
    assert.equal(draft.start_date, later);
    const target = await saveAsRepeat(store, id, { ...draft, rule: { freq: 'weekly', weekdays: [weekday(first)] } }, TODAY, { current: false });
    assert.equal(target?.day, first);

    const other = newTaskId(), converting = { current: false };
    await store.putTask(other, { title: '물 주기', sort_key: 'B', do_unit: 'day', do_date: TODAY });
    const bad = { ...draftFromLine(store, other, '물 주기', place(store, other), TODAY), title: ' ' };
    await assert.rejects(saveAsRepeat(store, other, bad, TODAY, converting), RangeError);
    assert.equal(converting.current, false);
    assert.equal(store.getTask(other)?.deleted_at, null);
  } finally { store.close(); }
});

test('12/8 P3: the 반복 sheet of a task\'s 자세히 saves through saveAsRepeat and opens the repeat it made', () => {
  const src = readFileSync(path.join(__dirname, 'TaskDetail.tsx'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(src.includes('save={draft => saveAsRepeat(store, taskId, draft, today, convertingRef).then(target => {'));
  assert.ok(src.includes('if (target) openRepeatDetail(target); else actions?.closeDetail();'));
  assert.ok(src.includes('{convertingRef.current ? null : <p className={v4.dnone}>이 할 일은 지워졌습니다.</p>}'));
  assert.ok(!src.includes('Promise.resolve(createFromLine(store, taskId, draft))'));
});
