import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTaskText } from '../../../../lib/flow/task-unit/export/text';
import { newDeviceId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuRows } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import type { BackupDocument } from '../../../../lib/flow/task-unit/server/backup-format';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { pendingDetailOpsKey } from '../../../../lib/flow/task-unit/store/detail-draft-key';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { readReturnedRecovery } from '../../../../lib/flow/task-unit/store/returned-recovery';
import { erasureText } from './account-text-export';

const owner = 'owner-memo-a';
const otherOwner = 'owner-memo-a1';
const today = '2026-11-28';
const now = Date.UTC(2026, 10, 28, 9, 0, 0);
const open: TuOpenValue = {
  exists: true,
  state: 'moved',
  epoch: 1,
  seq: 1,
  purgeFloor: 0,
  settings: {},
  schemaVersion: 1,
};

function makeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

function emptyBackup(forOwner: string): BackupDocument {
  return {
    format: 'flowme-tu-backup/2',
    ownerRef: 'owner-ref',
    exportedAt: '2026-11-28T00:00:00.000Z',
    state: 'moved',
    tables: {
      tu_accounts_v1: [{
        owner_id: 'owner-ref',
        state: 'moved',
        epoch: 1,
        seq: 1,
        purge_floor: 0,
        settings: {},
        migration_id: null,
        updated_at: '2026-11-28T00:00:00.000Z',
      }],
      tu_tasks_v1: [],
      tu_folders_v1: [],
      tu_day_records_v1: [],
      tu_day_memos_v1: [],
      tu_repeats_v1: [],
      tu_occurrences_v1: [],
      tu_record_notes_v1: [],
      tu_migrations_v1: [],
      tu_review_items_v1: [],
    },
  } as unknown as BackupDocument;
}

function storeRows(store: Awaited<ReturnType<typeof createTuStore>>): TuRows {
  const tasks = store.getTasks();
  return {
    tasks: [...tasks],
    folders: [...store.getFolders()],
    dayRecords: tasks.flatMap(t => [...store.getDayRecords(t.id)]),
    dayMemos: [...store.getDayMemos()],
    repeats: [...store.getRepeats()],
    occurrences: [...store.getOccurrences()],
    recordNotes: [...store.getRecordNotes()],
  };
}

test('P1: localStorage-only staged note.put is included in unsent status, returned recovery, and pre-erasure TXT (isolated per owner)', async () => {
  const db = memoryDatabase({ durable: true });
  const local = makeStorage();
  const deviceId = newDeviceId();
  await db.change('meta', s => { s.meta.deviceId = deviceId; });

  const taskId = newTaskId();
  const stagedOp: TuOp = {
    kind: 'note.put',
    target: 'task',
    id: taskId,
    day: today,
    opId: newOpId(),
    at: now,
    expected: null,
    values: { note: '로컬스토리지 단독 메모' },
  };
  const legacyOp: TuOp = {
    kind: 'note.put',
    target: 'task',
    id: taskId,
    day: '2026-11-27',
    opId: newOpId(),
    at: now,
    expected: null,
    values: { note: '레거시 슬롯 단독 메모' },
  };
  const otherOp: TuOp = {
    kind: 'note.put',
    target: 'task',
    id: newTaskId(),
    day: today,
    opId: newOpId(),
    at: now,
    expected: null,
    values: { note: '다른 계정 비밀 메모' },
  };

  local.setItem(pendingDetailOpsKey(deviceId, owner), JSON.stringify([{ op: stagedOp }]));
  local.setItem(pendingDetailOpsKey(deviceId), JSON.stringify([{ op: legacyOp }]));
  local.setItem(pendingDetailOpsKey(newDeviceId(), otherOwner), JSON.stringify([{ op: otherOp }]));

  const store = await createTuStore({ owner, open, database: db, storage: local, autoSync: false, tabs: {} });
  try {
    assert.equal(store.getHasUnsent(), true, 'staged localStorage draft marks store as having unsent text');
    const live = store.localUnsentText();
    assert.ok(live.some(e => e.text.includes('로컬스토리지 단독 메모')));
    assert.ok(live.some(e => e.text.includes('레거시 슬롯 단독 메모')));
    assert.equal(live.some(e => e.text.includes('다른 계정 비밀 메모')), false);

    const recovery = await readReturnedRecovery(owner, async () => db, local);
    assert.equal(recovery.incomplete, false);
    assert.ok(recovery.entries.some(e => e.text.includes('로컬스토리지 단독 메모')));
    assert.ok(recovery.entries.some(e => e.text.includes('레거시 슬롯 단독 메모')));
    assert.equal(recovery.entries.some(e => e.text.includes('다른 계정 비밀 메모')), false);

    const rows = storeRows(store);
    const main = buildTaskText({ rows, scope: { kind: 'all' }, today }).text;
    const txt = erasureText(main, live, emptyBackup(owner), owner, [], rows);
    assert.ok(txt.includes('## 이 기기에 남은 원문'));
    assert.ok(txt.includes('로컬스토리지 단독 메모'));
    assert.ok(txt.includes('레거시 슬롯 단독 메모'));
    assert.equal(txt.includes('다른 계정 비밀 메모'), false);
  } finally {
    store.close();
  }
});

test('P2: unsent note.put already exported in main [진행 메모] is not duplicated, while different text or different task/day is kept', async () => {
  const db = memoryDatabase({ durable: true });
  const local = makeStorage();
  const store = await createTuStore({
    owner,
    open,
    database: db,
    storage: local,
    autoSync: false,
    progressNotesWrite: false,
    tabs: {},
  });
  try {
    const taskId = newTaskId();
    const otherTaskId = newTaskId();
    await store.putTask(taskId, { do_unit: 'day', do_date: today, folder_id: null, parent_id: null, sort_key: 'K1', title: '달리기' });
    await store.putTask(otherTaskId, { do_unit: 'day', do_date: today, folder_id: null, parent_id: null, sort_key: 'K2', title: '독서' });

    // Commit note.put locally (present in both rows.recordNotes and outbox while gate is OFF).
    await store.commitRecordCommands([[{
      kind: 'note.put',
      target: 'task',
      id: taskId,
      day: today,
      opId: newOpId(),
      at: now,
      expected: null,
      values: { note: '5km 완주' },
    }]]);

    const rows = storeRows(store);
    const main = buildTaskText({ rows, scope: { kind: 'all' }, today }).text;
    const live = store.localUnsentText();
    const txt = erasureText(main, live, emptyBackup(owner), owner, [], rows);

    // Same task+day+text appears once in [진행 메모] and NOT duplicated in ## 이 기기에 남은 원문.
    assert.equal(txt.split('5km 완주').length - 1, 1);

    // Different content on same task+day (e.g. unsent localStorage draft after a later edit) AND different task/day are both preserved.
    const diffTextOp: TuOp = {
      kind: 'note.put',
      target: 'task',
      id: taskId,
      day: today,
      opId: newOpId(),
      at: now + 1000,
      expected: null,
      values: { note: '5km 완주 + 스트레칭' },
    };
    const diffTaskOp: TuOp = {
      kind: 'note.put',
      target: 'task',
      id: otherTaskId,
      day: today,
      opId: newOpId(),
      at: now + 1000,
      expected: null,
      values: { note: '5km 완주' },
    };
    local.setItem(pendingDetailOpsKey(store.deviceId, owner), JSON.stringify([{ op: diffTextOp }, { op: diffTaskOp }]));

    const live2 = store.localUnsentText();
    const txt2 = erasureText(main, live2, emptyBackup(owner), owner, [], rows);
    assert.ok(txt2.includes('## 이 기기에 남은 원문'));
    assert.ok(txt2.includes('5km 완주 + 스트레칭'), 'different content on same task+day must be preserved');
    // "5km 완주" appears once in [진행 메모] for taskId AND once in ## 이 기기에 남은 원문 for otherTaskId.
    assert.equal(txt2.split('5km 완주').length - 1, 3, 'main(5km 완주) + diffText(5km 완주 + 스트레칭) + diffTask(5km 완주)');

    // When currentRows is omitted, local notes are never dropped.
    const txtNoRows = erasureText(main, live, emptyBackup(owner), owner, []);
    assert.equal(txtNoRows.split('5km 완주').length - 1, 2);
  } finally {
    store.close();
  }
});
