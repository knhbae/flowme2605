// 12/8 (반복 P2 QA): a 할 일 지우기 the server held (kept-other: a record another place wrote that this device had not read)
// brought the task back while the menu's notice said '지웠습니다.'. Now the notice says it was kept, with no 되돌리기. The
// delete and the server's rule are unchanged. Two synthetic devices on the memory backend; the toast drawn with no DOM.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { batchTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { DELETE_KEPT_TEXT, deleteKept, startSendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import { newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import type { TuTransport } from '../../../../lib/flow/task-unit/store/sender';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { TaskActionToast } = req('./TaskActions') as typeof import('./TaskActions');

const OWNER = 'owner-delete-kept', CLOCK = Date.parse('2026-12-08T01:00:00Z'), DAY = '2026-12-08';
async function device(db: TuMemoryBackend) {
  const storage = new Map<string, string>();
  const transport: TuTransport = async r => db.handle(OWNER, r);
  return createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK, online: () => true,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport, wait: async () => {},
  });
}
type Store = Awaited<ReturnType<typeof device>>;
const drain = async (s: Store) => { for (let i = 0; i < 4; i++) await s.flush(); };
/** As TaskActions run() does for the menu's and 자세히's 지우기. */
async function menuDelete(s: Store, id: string, text: string) {
  const ops = batchTasks(s, [id], 'delete');
  const watch = startSendWatch(s, [...new Set(ops.map(op => op.id))], ops[0].opId);
  await s.commitOps(ops);
  return { text, watch, deletes: ops.map(op => op.opId) };
}
const draw = (s: Store, notice: Awaited<ReturnType<typeof menuDelete>>) =>
  renderToStaticMarkup(React.createElement(TaskActionToast, { store: s, notice, dismiss: () => {}, failed: () => {} }));

test('12/8: a delete the server keeps for a record written elsewhere says so (no 지웠습니다, no 되돌리기); a plain delete still says 지웠습니다', async () => {
  const db = new TuMemoryBackend([OWNER], () => CLOCK);
  const a = await device(db), b = await device(db);
  try {
    const kept = newTaskId(), plain = newTaskId();
    await a.putTask(kept, { title: '보고서 쓰기', sort_key: 'A', do_unit: 'day', do_date: DAY });
    await a.putTask(plain, { title: '우유 사기', sort_key: 'B', do_unit: 'day', do_date: DAY });
    await drain(a); await drain(b);
    // B writes a record on the task; A has not read it when it deletes.
    await b.commitOps([{ id: kept, opId: newOpId(), at: CLOCK, kind: 'note.put', target: 'task', day: DAY, expected: null, values: { note: '자료 찾음' } } as TuOp]);
    await drain(b);
    assert.equal(b.getHeld().length, 0);

    const notice = await menuDelete(a, kept, '지웠습니다.');
    assert.ok(a.getTask(kept)?.deleted_at, 'before the answer this device shows it gone');
    assert.ok(draw(a, notice).includes('>보내는 중이에요'), draw(a, notice));
    await drain(a);
    assert.equal(a.getTask(kept)?.deleted_at, null, 'the server kept it and it came back');
    assert.deepEqual([a.getSyncNotice()?.kind, a.getSyncNotice()?.id], ['kept-other', notice.deletes[0]]);
    assert.equal(a.getHeld().length, 0);
    // What the toast said before 12/8 (it did not know the ops were deletes): the done text over the task that came back.
    const { deletes: _drop, ...before } = notice;
    assert.ok(draw(a, before as typeof notice).includes('지웠습니다.'));
    const shown = draw(a, notice);
    assert.ok(shown.includes('>' + DELETE_KEPT_TEXT) && !shown.includes('지웠습니다') && !shown.includes('되돌리기'), shown);
    assert.equal(DELETE_KEPT_TEXT, '다른 곳에서 쓴 기록이 있어 남겨 뒀어요');

    // A delete the server applies: the done text and 되돌리기, as before.
    const gone = await menuDelete(a, plain, '지웠습니다.');
    await drain(a);
    assert.ok(a.getTask(plain)?.deleted_at);
    const done = draw(a, gone);
    assert.ok(done.includes('지웠습니다.') && done.includes('되돌리기') && !done.includes(DELETE_KEPT_TEXT), done);
    // The kept answer of the first delete is not this one's.
    assert.equal(deleteKept(a.getSyncNotice(), gone.deletes), false);
  } finally { a.close(); b.close(); }
});

test('12/8: only a notice for these delete ops reads as kept; other kept-other answers and notices without deletes do not', () => {
  const notice = { id: 'op-1', kind: 'kept-other' as const, taskId: 't' };
  assert.equal(deleteKept(notice, ['op-1']), true);
  assert.equal(deleteKept(notice, ['op-2']), false);
  assert.equal(deleteKept(notice, undefined), false);
  assert.equal(deleteKept({ ...notice, kind: 'revived' }, ['op-1']), false);
  assert.equal(deleteKept(null, ['op-1']), false);
});
