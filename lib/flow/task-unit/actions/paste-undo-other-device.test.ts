// 12/8 Codex QA P1-7 (reply50.json): three lines pasted on the PC, the phone then wrote a memo on '파랑'; the PC's 되돌리기
// sent '파랑' to 휴지통 too. 되돌리기 now reads the tasks against the seq they went in with (pasteDone, right after the paste's
// save): a task another device changed since stays, and the notice counts it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOpenValue } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { pasteDone, pasteUndoOps } from './paste-lines';

const owner = 'synthetic-p1-7-paste-undo';
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
const storage = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
};

test('P1-7 붙여 넣기 되돌리기: 그사이 다른 기기가 메모를 쓴 파랑은 남고 1개로 세며, 나머지 둘만 휴지통으로 간다', async () => {
  const server = new TuMemoryBackend([owner]);
  const device = () => createTuStore({ owner, open, database: memoryDatabase({ durable: true }), storage: storage(), tabs: {},
    transport: async req => server.handle(owner, req), autoSync: false, online: () => true, wait: async () => {} });
  const pc = await device(), phone = await device();
  try {
    // The PC pastes three lines into an empty write line: one command, a task per line.
    const ids = [newTaskId(), newTaskId(), newTaskId()], at = Date.now();
    const ops: TuOp[] = ['노랑', '파랑', '빨강'].map((title, i) => ({ kind: 'task.put', id: ids[i], opId: newOpId(), at,
      row: { title, do_unit: 'none', do_date: null, folder_id: null, parent_id: null, sort_key: 'M' + i } }));
    await pc.commitOps(ops);
    const done = pasteDone(ops, ids[0], '', id => pc.getTask(id)?.seq ?? 0);
    assert.deepEqual(done.made.map(t => t.id), ids);
    await pc.flush();
    // The phone writes a memo on 파랑; the PC has it before 되돌리기 (as in the report).
    await phone.flush();
    const blue = phone.getTask(ids[1])!;
    await phone.commitOps([{ kind: 'task.set', group: 'memo', id: blue.id, base: blue.seq, at: Date.now(), opId: newOpId(), value: { memo: '업무 메모' } }]);
    await phone.flush();
    await pc.flush();
    assert.equal(pc.getTask(ids[1])?.memo, '업무 메모');

    const undo = pasteUndoOps({ row: id => pc.getTask(id), tasks: () => pc.getTasks(), device: pc.deviceId }, done);
    assert.equal(undo.kept, 1, "'1개는 그사이 바뀌어서 남겼어요'");
    assert.deepEqual(undo.ops.map(op => op.id), [ids[0], ids[2]]);
    await pc.commitOps(undo.ops);
    await pc.flush();
    const onServer = new Map(server.inspectBackup(owner).rows.tasks.map(t => [t.id, t]));
    assert.ok(onServer.get(ids[0])?.deleted_at && onServer.get(ids[2])?.deleted_at, '노랑·빨강은 휴지통');
    assert.equal(onServer.get(ids[1])?.deleted_at, null, '파랑은 남는다');
    assert.equal(onServer.get(ids[1])?.memo, '업무 메모');
    const batch = onServer.get(ids[0])?.delete_batch;
    assert.ok(batch && batch === onServer.get(ids[2])?.delete_batch, '한 deleteBatch');
  } finally { pc.close(); phone.close(); }
});
