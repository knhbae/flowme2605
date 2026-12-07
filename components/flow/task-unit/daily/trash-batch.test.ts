// 12/8 Codex QA P2-1 (reply16.json, reply54.json): three pasted lines taken back with 되돌리기 share one deleteBatch; 설정 › 복구 ›
// 휴지통's 복구 of '노랑' brought back only 노랑. 복구 now sends every task of that batch listed in 휴지통 ('3개 함께 복구').
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { trashRows } from '../../../../lib/flow/task-unit/compute/trash';
import { newBatchId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { restoreTogether } from './trash-batch';

const owner = 'synthetic-p2-1-trash-batch';
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

test('P2-1 휴지통: 붙여 넣기 되돌리기로 함께 지운 줄 하나를 복구하면 같은 deleteBatch의 형제 줄도 함께 돌아온다(서버까지)', async () => {
  const server = new TuMemoryBackend([owner]), data = new Map<string, string>();
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), tabs: {}, autoSync: false,
    storage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } },
    transport: async r => server.handle(owner, r), online: () => true, wait: async () => {} });
  try {
    const at = Date.now(), ids = [newTaskId(), newTaskId(), newTaskId()], other = newTaskId();
    const put = (id: string, title: string, key: string): TuOp => ({ kind: 'task.put', id, opId: newOpId(), at,
      row: { title, do_unit: 'none', do_date: null, folder_id: null, parent_id: null, sort_key: key } });
    await store.commitOps([...['노랑', '파랑', '빨강'].map((title, i) => put(ids[i], title, 'M' + i)), put(other, '따로 지운 줄', 'Z')]);
    const batch = newBatchId();
    await store.commitOps(ids.map(id => ({ kind: 'task.delete', id, base: 0, deleteBatch: batch, at, opId: newOpId() })));
    await store.commitOps([{ kind: 'task.delete', id: other, base: 0, deleteBatch: newBatchId(), at, opId: newOpId() }]);
    await store.flush();
    const listed = trashRows(store.getTasks(), store.getFolders(), localToday());
    assert.equal(listed.length, 4);
    const sent = restoreTogether(listed, id => store.getTask(id), ids[0]);
    assert.deepEqual([...sent].sort(), [...ids].sort(), '노랑 with 파랑·빨강, not the one deleted apart');
    assert.equal(sent[0], ids[0]);
    await store.restoreTasks(sent);
    await store.flush();
    const onServer = new Map(server.inspectBackup(owner).rows.tasks.map(t => [t.id, t]));
    for (const id of ids) assert.equal(onServer.get(id)?.deleted_at, null, onServer.get(id)?.title);
    assert.ok(onServer.get(other)?.deleted_at, 'another batch stays in 휴지통');
    assert.deepEqual(restoreTogether(listed, id => store.getTask(id), 'no-batch'), ['no-batch']);
  } finally { store.close(); }
});

test('P2-1 복구 화면: 할 일은 같은 묶음의 id를 모두 보내고 \'N개 함께 복구했어요\'라고 말한다', () => {
  const screens = fs.readFileSync(path.join(__dirname, 'DailyScreens.tsx'), 'utf8');
  assert.match(screens, /const ids=item\.kind==='task'\?restoreTogether\(items,id=>store\.getTask\(id\),item\.id\):\[item\.id\];/);
  assert.match(screens, /if\(item\.kind==='task'\)await store\.restoreTasks\(ids\);/);
  assert.match(screens, /ids\.length\+'개 함께 복구했어요\.'/);
  const paste = fs.readFileSync(path.join(__dirname, '../../../../lib/flow/task-unit/actions/paste-lines.ts'), 'utf8');
  assert.doesNotMatch(paste, /so the\s*\/\/\s*server brings them back together/, 'the source no longer says the server restores the batch');
});
