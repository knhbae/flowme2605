import test from 'node:test';
import assert from 'node:assert/strict';
import { newFolderId, newOpId, newTaskId } from '../model/ids';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { transferTasks } from './commands';

const owner = 'copy-fields-synthetic';
const today = '2026-12-10';
const tomorrow = '2026-12-11';
const clock = Date.parse('2026-12-10T03:00:00.000Z');

async function fixture(work: (s: TuActiveStore, backend: TuMemoryBackend) => Promise<void>) {
  const backend = new TuMemoryBackend([owner], () => clock);
  const storage = new Map<string, string>();
  const s = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async req => backend.handle(owner, req),
    wait: async () => {},
  });
  try {
    await work(s, backend);
  } finally {
    s.close();
  }
}

test('duplicating a task keeps place, cost, supplies, duration, goal and links on parent and child, while dropping task-only relation keys', async () => {
  await fixture(async (s, backend) => {
    const folder = newFolderId();
    const sourceFolder = newFolderId();
    const otherId = newTaskId();
    const baseId = newTaskId();
    const taskId = newTaskId();
    const childId = newTaskId();

    await s.putFolder(folder, '업무', 'A');
    await s.putFolder(sourceFolder, '기존', 'B');
    await s.putTask(otherId, { title: '앞 할 일', do_unit: 'day', do_date: today, sort_key: 'A' });
    await s.putTask(baseId, { title: '기준 날', do_unit: 'day', do_date: '2026-12-20', sort_key: 'B' });
    await s.putTask(taskId, {
      title: '클라이언트 미팅',
      folder_id: sourceFolder,
      memo: '발표 자료 확인',
      do_unit: 'day',
      do_date: today,
      do_time: '14:00',
      due_date: '2026-12-15',
      sort_key: 'C',
    });
    await s.putTask(childId, {
      title: '출력물 챙기기',
      parent_id: taskId,
      do_unit: 'none',
      do_date: null,
      sort_key: 'A',
    });
    await s.flush();

    const parentOwn = {
      place: '강남역 회의실',
      cost: '15,000원',
      supplies: '노트북, 어댑터',
      duration: '1시간 30분',
      goal: { target: 90, unit: '분' },
      links: [{ url: 'https://example.invalid/doc', label: '안건' }],
      after: otherId,
      base: { id: baseId, gap: { months: 0, days: -10 } },
      due_base: { id: baseId, gap: { months: 0, days: -5 } },
      section: taskId,
      checks: ['no-base' as const],
      milestone: true as const,
    };
    const childOwn = {
      place: '복사실',
      cost: '3,000원',
      duration: '15분',
    };

    await s.commitOps([
      { kind: 'task.set', group: 'extra', id: taskId, opId: newOpId(), at: clock, base: s.getTask(taskId)!.seq, value: { own_values: parentOwn } },
      { kind: 'task.set', group: 'extra', id: childId, opId: newOpId(), at: clock, base: s.getTask(childId)!.seq, value: { own_values: childOwn } },
    ]);
    await s.flush();
    assert.equal(s.getHeld().length, 0);

    const ops = transferTasks(s, [taskId], { folderId: folder, when: { do_unit: 'day', do_date: tomorrow } }, 'copy', today);
    for (const source of [sourceFolder, taskId, childId, otherId, baseId]) assert.ok(!JSON.stringify(ops).includes(source));
    await s.commitOps(ops);
    await s.flush();
    assert.equal(s.getHeld().length, 0);

    const live = s.getTasks().filter(t => !t.deleted_at);
    const copied = live.find(t => t.id !== taskId && !t.parent_id && t.title === '클라이언트 미팅')!;
    const copiedChild = live.find(t => t.parent_id === copied.id)!;
    assert.ok(copied, 'copied root exists');
    assert.ok(copiedChild, 'copied child exists');
    assert.equal(copied.folder_id, folder);
    assert.equal(copiedChild.folder_id, null);
    assert.equal(copiedChild.parent_id, copied.id);

    assert.deepEqual(copied.own_values, {
      place: '강남역 회의실',
      cost: '15,000원',
      supplies: '노트북, 어댑터',
      duration: '1시간 30분',
      goal: { target: 90, unit: '분' },
      links: [{ url: 'https://example.invalid/doc', label: '안건' }],
    });
    assert.deepEqual(copiedChild.own_values, {
      place: '복사실',
      cost: '3,000원',
      duration: '15분',
    });

    // Server copy matches too.
    const serverTasks = backend.inspectMigration(owner).rows.tasks;
    assert.deepEqual(serverTasks.find(t => t.id === copied.id)?.own_values, copied.own_values);
    assert.deepEqual(serverTasks.find(t => t.id === copiedChild.id)?.own_values, copiedChild.own_values);

    // Single undo removes the whole copied tree cleanly.
    await s.undo();
    await s.flush();
    assert.equal(s.getHeld().length, 0);
    assert.ok(s.getTask(copied.id)?.deleted_at);
    assert.ok(s.getTask(copiedChild.id)?.deleted_at);
  });
});
