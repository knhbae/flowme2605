// next20 (12/11) turned 따라가기 off (BASE_FOLLOW false); next21 turns it on again with the held-retry fix. This file checks the
// switch, and with it turned off (setBaseFollowForTest(false)) that nothing follows and no 맞춤 (snap) goes. Two parts: the switch itself, and a device on the memory server (synthetic rows only).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { BASE_FOLLOW, baseFollow, setBaseFollowForTest } from '../model/event-read';
import { newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';

const owner = 'synthetic-base-follow-off';
const now = Date.UTC(2026, 11, 11, 3);
const TODAY = '2026-12-11';
const root = path.resolve(__dirname, '../../../..');
const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');

test('the switch: on in the app (next21); a test can turn it off and back', () => {
  assert.equal(BASE_FOLLOW, true);
  assert.equal(baseFollow(), true);
  setBaseFollowForTest(false);
  try { assert.equal(baseFollow(), false); } finally { setBaseFollowForTest(null); }
  assert.equal(baseFollow(), true);
  // Every place that follows or snaps asks baseFollow() when it runs (not a value read once at load).
  assert.match(src('components/flow/task-unit/actions/TaskActions.tsx'), /if\(!baseFollow\(\)\)\{deliverNow\(t,d,null\);return;\}/);
  assert.match(src('components/flow/task-unit/folders/FolderV2Detail.tsx'), /if \(!baseFollow\(\) \|\| store\.readOnly/);
  assert.match(src('components/flow/task-unit/v14-view.ts'), /const changes = baseFollow\(\) \? linkedDateChanges/);
  for (const f of ['lib/flow/task-unit/compute/linked-dates.ts', 'lib/flow/task-unit/store/snap-guard.ts'])
    assert.ok(src(f).includes('follow = baseFollow()') && !/\bBASE_FOLLOW\b(?! off)/.test(src(f)), f);
});

test('off, on a device: a 기준 날 moved and then deleted moves no task set to it, and no 맞춤 or follower op is sent', async () => {
  setBaseFollowForTest(false);
  const backend = new TuMemoryBackend([owner], () => now);
  const sent: string[][] = [];
  const opened = backend.handle(owner, { kind: 'open' });
  assert(opened.ok);
  const local = new Map<string, string>();
  const store = await createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {},
    open: opened.value as never, now: () => now,
    storage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => { local.set(k, v); }, removeItem: k => { local.delete(k); } },
    transport: async request => {
      if (request.kind === 'apply') for (const c of request.batch.commands) sent.push(c.ops.map(op => op.kind + ':' + op.id + (op.kind === 'task.set' ? ':' + op.group : '')));
      return backend.handle(owner, request);
    },
    wait: async () => {} });
  try {
    await store.flush();
    const folder = newFolderId(), day = newTaskId(), task = newTaskId(), other = newTaskId();
    await store.putFolder(folder, '이사 준비', 'M');
    await store.putTask(day, { title: '이삿날', do_unit: 'day', do_date: '2026-12-14', do_time: null, folder_id: folder, parent_id: null, sort_key: 'A' } as never);
    await store.putTask(task, { title: '짐 싸기', do_unit: 'day', do_date: '2026-12-11', do_time: null, folder_id: folder, parent_id: null, sort_key: 'B' } as never);
    await store.putTask(other, { title: '전입 신고', do_unit: 'day', do_date: TODAY, do_time: null, folder_id: folder, parent_id: null, sort_key: 'C' } as never);
    await store.commitOps([{ kind: 'task.set', group: 'extra', id: day, opId: newOpId(), at: now, base: store.getTask(day)!.seq, value: { own_values: { milestone: true } } } as TuOp]);
    // A link stored while it was on (an older build): it stays as it is, inert.
    await store.commitOps([{ kind: 'task.set', group: 'extra', id: task, opId: newOpId(), at: now, base: store.getTask(task)!.seq, value: { own_values: { base: { id: day, gap: { months: 0, days: -3 } } } } } as TuOp]);
    await store.flush();

    // A task in the folder picked for a new day: only its move goes (TaskActions sends a 맞춤 only when baseFollow()).
    let start = sent.length;
    const o = store.getTask(other)!;
    await store.commitOps([{ kind: 'task.move', id: other, opId: newOpId(), at: now, base: o.seq, today: TODAY, to: { do_unit: 'day', do_date: '2026-12-13', do_time: null }, sort_key: o.sort_key } as TuOp]);
    await store.flush(); await store.flush();
    assert.deepEqual(sent.slice(start), [['task.move:' + other]], '맞춤 요청 0');
    assert.equal((store.getTask(other)!.own_values as { base?: unknown } | null)?.base, undefined, 'no link on the picked task');

    // The 기준 날 moved 12/14 → 12/16: it moves alone.
    start = sent.length;
    const d = store.getTask(day)!;
    await store.commitOps([{ kind: 'task.move', id: day, opId: newOpId(), at: now, base: d.seq, today: TODAY, to: { do_unit: 'day', do_date: '2026-12-16', do_time: null }, sort_key: d.sort_key } as TuOp]);
    await store.flush(); await store.flush();
    assert.deepEqual(sent.slice(start), [['task.move:' + day]], 'no follower op');
    const rows = () => backend.inspectMigration(owner).rows.tasks;
    assert.equal(rows().find(r => r.id === task)!.do_date, '2026-12-11', 'the task set to it stays');
    assert.equal(store.getTask(task)!.do_date, '2026-12-11');
    assert.equal(rows().find(r => r.id === day)!.do_date, '2026-12-16');

    // The 기준 날 deleted: no date is counted again for the task (its link goes, the date stays).
    const d2 = store.getTask(day)!;
    await store.commitOps([{ kind: 'task.delete', id: day, opId: newOpId(), at: now, base: d2.seq } as TuOp]);
    await store.flush(); await store.flush();
    assert.equal(rows().find(r => r.id === task)!.do_date, '2026-12-11');
    assert.ok(sent.flat().every(op => !op.startsWith('task.move:' + task)), 'the task set to it was never moved');
  } finally { store.close(); setBaseFollowForTest(null); }
});
