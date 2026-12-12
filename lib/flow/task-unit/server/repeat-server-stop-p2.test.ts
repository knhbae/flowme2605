// 반복 서버 판정 P2 (12/8, Codex r6 closure FIX 1·2): rule A, one who deletes deletes only the records they saw, read by the
// tab that deleted, not by its device or by a row's last writer (unseenRecord; SQL the one unseen statement).
// 1. 같은 기기 다른 탭: two tabs share a device id and a local database; tab B's 40 minutes reached the server after tab A's
//    read, so A's delete is kept (kept-other). Seen is the deleting tab's read; another batch of the same device is not.
// 2. 영수증 없이 이전된 일지 메모 (v11): a row the device never received (the 501st of a migration, no receipt) is not seen
//    because the device's own progress write took the row over in the same batch as its delete.
// Codex's repros (codex-closure-r6/tabs.cjs, migrated-v11.cjs) as tests, and controls that a tab's own writes stay seen.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import { textWorkspaceModel } from '../../integrated-poc/text-workspace';
import { planMigration, verifyMigration } from '../migration/index';
import { migrationRows } from '../migration/materialize';
import { newBatchId, newCmdId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuRows, TuTask } from '../model/types';
import type { TuRequest } from '../model/wire';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { TuMemoryBackend } from './memory-backend';

const DAY_KEY = '2026-12-08', NOON = Date.parse('2026-12-08T12:00:00+09:00'), DAY = 86400000;
const OPEN = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 } as const;
type Receipt = { payload: string; seq: number; device?: string; batchId: string; entity: string; answer: { opId: string; result: string } };
type Internals = { accounts: Map<string, { tasks: Map<string, TuTask>; ops: Map<string, Receipt> }> };
const k = (x: string) => x + '-' + randomUUID();
const kv = () => { const m = new Map<string, string>(); return { getItem: (x: string) => m.get(x) ?? null, setItem: (x: string, v: string) => { m.set(x, v); }, removeItem: (x: string) => { m.delete(x); } }; };

function server(owner: string) {
  const clock = { now: NOON };
  const db = new TuMemoryBackend([owner], () => clock.now);
  const rows = (): TuRows => { const r = db.handle(owner, { kind: 'pull', cursor: 0, max: 5000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const send = (device: string, ops: object[], batchId = newBatchId()) => {
    const r = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId, deviceId: device,
      commands: [{ cmdId: newCmdId(), ops: ops.map(o => ({ at: clock.now, opId: newOpId(), ...o })) as TuOp[] }] } });
    assert.ok(r.ok, JSON.stringify(r));
    return (r.value as { results: { result: string }[] }).results.map(x => x.result);
  };
  const purge = (days: number) => { clock.now = NOON + days * DAY; return send('purge', [{ kind: 'trash.purge', id: 'account' }])[0]; };
  const internals = () => (db as unknown as Internals).accounts.get(owner)!;
  return { db, clock, rows, send, purge, internals };
}
const where = (rows: TuRows, id: string) => { const t = rows.tasks.find(x => x.id === id); return t ? (t.deleted_at ? 'trash' : 'live') : 'gone'; };

// The two behavioral repros below exercise the memory backend. Check the same delete and
// cleanup decisions in the generated SQL against the original P2 implementation.
test('P2: #23 and #33 keep the exact deleting-tab and migrated-record checks from e785fa25', () => {
  function decisions(file: string) {
    const sql = readFileSync(path.resolve(__dirname, '../../../../supabase', file + '.sql'), 'utf8');
    const apply = sql.split('as $tu_apply$')[1]?.split('$tu_apply$;')[0];
    assert.ok(apply);
    const remove = apply.slice(apply.indexOf('-- r5 rule A'), apply.indexOf("elsif op->>'kind'='stage3.undo'"));
    const purge = apply.slice(apply.indexOf("or exists(select 1 from flowme_private.tu_ops_v1 d where d.owner_id=actor and d.result='applied'"),
      apply.indexOf('-- r5 rule B'));
    assert.ok(remove && purge);
    return { remove, purge };
  }
  const expected = decisions('migrations/20261208150000_flowme_tu_repeat_stop_v1');
  const fix = '20261213010000_flowme_tu_repeat_stop_rule_a_fix_v1';
  const old = decisions('rollback/' + fix);
  for (const area of ['remove', 'purge'] as const) {
    assert.notEqual(old[area], expected[area]);
    assert.match(expected[area], /rc\.batch_id is distinct from/);
    assert.match(expected[area], /rc\.effect->'later'/);
  }
  for (const step of [fix, '20261213020000_flowme_tu_trash_31d_v1'])
    assert.deepEqual(decisions('migrations/' + step), expected);
});

/** Two tabs of one device (one local database, one device id); tab notices held back while `delayed`, as tabs.cjs. */
async function twoTabs(delayed: boolean) {
  const owner = k('owner'), s = server(owner), database = memoryDatabase({ durable: true }), storage = kv();
  const held: (() => void)[] = [], peers: { onmessage: ((e: { data: unknown }) => void) | null }[] = [];
  const tabs = {
    locks: { async request(_n: string, _o: object, f: (lock: object) => Promise<void>) { return f({}); } } as unknown as LockManager,
    channel() {
      const c = { onmessage: null as ((e: { data: unknown }) => void) | null,
        postMessage(data: unknown) { for (const p of peers) if (p !== c) held.push(() => p.onmessage?.({ data })); }, close() {} };
      peers.push(c);
      return c as unknown as BroadcastChannel;
    },
  };
  const wire: { tab: string; ops: [string, number | undefined][]; results: string[] }[] = [];
  const open = (tab: string) => createTuStore({ owner, database, tabs, autoSync: false, now: () => s.clock.now, online: () => true, wait: async () => {},
    storage, open: OPEN,
    transport: async (r: TuRequest) => {
      const a = s.db.handle(owner, r);
      if (r.kind === 'apply' && a.ok) wire.push({ tab, ops: r.batch.commands.flatMap((c: { ops: TuOp[] }) => c.ops.map((o: TuOp) => [o.kind, (o as { base?: number }).base] as [string, number | undefined])),
        results: (a.value as { results: { result: string }[] }).results.map(x => x.result) });
      return a;
    } });
  const settle = async () => { while (held.length) held.shift()!(); await new Promise(r => setImmediate(r)); await database.read(); await new Promise(r => setImmediate(r)); };
  const A = await open('A'), B = await open('B');
  return { s, A, B, settle, wire, delayed };
}

test('같은 기기 다른 탭: tab A deletes from base 1 while tab B of the same device wrote 40 minutes at 2; kept, and 31 days on they are there', async () => {
  for (const delayed of [true, false]) {
    const { s, A, B, settle, wire } = await twoTabs(delayed);
    try {
      assert.equal(A.deviceId, B.deviceId);
      const id = k('task');
      await A.putTask(id, { title: '할 일', sort_key: 'V', do_unit: 'day', do_date: DAY_KEY } as never);
      await A.flush(); await B.flush(); await settle();
      assert.ok(A.getTask(id) && B.getTask(id));
      await B.commitOps([{ kind: 'record.put', id, at: s.clock.now, opId: newOpId(), base: B.account.cursor, day: DAY_KEY, percent: 40, add: 40 } as TuOp]);
      await B.flush();
      if (!delayed) await settle();
      const visible = A.getDayRecords(id).find(r => r.day === DAY_KEY)?.amount ?? 0;
      assert.equal(visible, delayed ? 0 : 40);
      await A.deleteTasks([id]); await A.flush();
      const sent = wire.at(-1)!;
      assert.equal(sent.tab, 'A');
      assert.deepEqual(sent.results, [delayed ? 'kept-other' : 'applied'], JSON.stringify(wire));
      s.purge(30); s.purge(32);
      const rows = s.rows();
      assert.equal(rows.dayRecords.find(r => r.task_id === id)?.amount ?? null, delayed ? 40 : null, delayed ? 'unseen 40 minutes stay' : 'seen, deleted, purged');
      assert.equal(where(rows, id), delayed ? 'live' : 'gone');
    } finally { A.close(); B.close(); }
  }
});

test('같은 기기 다른 탭 (server): another batch of the same device after the read counts; the deleting batch\'s own writes do not', () => {
  const owner = k('owner'), s = server(owner), id = k('task');
  assert.deepEqual(s.send('dev', [{ kind: 'task.put', id, row: { title: '할 일', sort_key: 'V', do_unit: 'day', do_date: DAY_KEY } }]), ['applied']);
  const read = s.rows().tasks.find(t => t.id === id)!.seq;
  // Own writes in the batch that deletes (an offline tab: a title, a record, then the delete): seen, it goes.
  assert.deepEqual(s.send('dev', [{ kind: 'task.set', id, base: read, group: 'title', value: { title: '고친 제목' } },
    { kind: 'record.put', id, base: read, day: DAY_KEY, percent: 10, add: 10 }, { kind: 'task.delete', id, base: read, deleteBatch: newCmdId() }]),
  ['applied', 'applied', 'applied']);
  // Another tab's batch after the read: kept, then the device sends it again from a read that holds it: it goes.
  const id2 = k('task');
  s.send('dev', [{ kind: 'task.put', id: id2, row: { title: '둘', sort_key: 'W', do_unit: 'day', do_date: DAY_KEY } }]);
  const read2 = s.rows().tasks.find(t => t.id === id2)!.seq;
  assert.deepEqual(s.send('dev', [{ kind: 'record.put', id: id2, base: read2, day: DAY_KEY, percent: 40, add: 40 }]), ['applied']);
  assert.deepEqual(s.send('dev', [{ kind: 'task.delete', id: id2, base: read2, deleteBatch: newCmdId() }]), ['kept-other']);
  const seen = s.rows().dayRecords.find(r => r.task_id === id2)!.seq;
  assert.deepEqual(s.send('dev', [{ kind: 'task.delete', id: id2, base: seen, deleteBatch: newCmdId() }]), ['applied']);
});

test('같은 기기 다른 탭 (server): a delete with no read of its own keeps its device\'s: an undo of a create (base 0) goes; an undo of a restore is kept', () => {
  const owner = k('owner'), s = server(owner), id = k('task');
  s.send('dev', [{ kind: 'task.put', id, row: { title: '할 일', sort_key: 'V', do_unit: 'day', do_date: DAY_KEY } }]);
  s.send('dev', [{ kind: 'record.put', id, base: s.rows().tasks.find(t => t.id === id)!.seq, day: DAY_KEY, percent: 10, add: 10 }]);
  assert.deepEqual(s.send('dev', [{ kind: 'task.delete', id, base: 0, deleteBatch: newCmdId() }]), ['applied'], 'undo of a create: the device made it');
  // A restore from the trash, then its undo (a delete from the row as it stood before the restore): the restore is another
  // batch after that read, so the task stays (kept, nothing lost; the device can delete it again from what it holds now).
  const before = s.rows().tasks.find(t => t.id === id)!.seq;
  assert.deepEqual(s.send('dev', [{ kind: 'task.restore', id }]), ['applied']);
  assert.deepEqual(s.send('dev', [{ kind: 'task.delete', id, base: before, deleteBatch: newCmdId() }]), ['kept-other']);
  assert.deepEqual(s.send('dev', [{ kind: 'task.delete', id, base: s.rows().tasks.find(t => t.id === id)!.seq, deleteBatch: newCmdId() }]), ['applied']);
});

test('같은 기기 다른 탭 (휴지통 비우기): a delete an older server let through past another tab\'s 40 minutes comes back after 31 full days', () => {
  const owner = k('owner'), s = server(owner), id = k('task');
  s.send('dev', [{ kind: 'task.put', id, row: { title: '할 일', sort_key: 'V', do_unit: 'day', do_date: DAY_KEY } }]);
  const read = s.rows().tasks.find(t => t.id === id)!.seq;
  s.send('dev', [{ kind: 'record.put', id, base: read, day: DAY_KEY, percent: 40, add: 40 }]);
  const deleteBatch = newCmdId();
  assert.deepEqual(s.send('dev', [{ kind: 'task.delete', id, base: read, deleteBatch }]), ['kept-other']);
  // As next14d/r6 decided it: the delete applied, the task in the trash with its batch.
  const a = s.internals(), receipt = [...a.ops.values()].find(r => r.payload.includes(deleteBatch))!;
  receipt.answer = { ...receipt.answer, result: 'applied' };
  const t = a.tasks.get(id)!;
  a.tasks.set(id, { ...t, deleted_at: new Date(NOON).toISOString(), delete_batch: deleteBatch });
  for (const day of [30, 31]) {
    assert.equal(s.purge(day), 'noop');
    assert.equal(where(s.rows(), id), 'trash');
  }
  s.purge(32);
  const rows = s.rows();
  assert.equal(where(rows, id), 'live');
  assert.equal(rows.dayRecords.find(r => r.task_id === id)?.amount, 40);
});

/** A v11 text with a continued day record (memo) and 499 more tasks, migrated without receipts: 501 rows, the record last. */
function migrated() {
  const owner = k('owner'), s = server(owner), memo = '옮겨 온 당일 기록 메모';
  const a = { space: createProgramPrivateSpace() }, text = a.space.text;
  const raw = ['[2026-12-08]', '- [>] 원래 일', '  - 메모: ' + memo, '  - 시간: 11:40', '  - 이어감: 2026-12-09 · 47%', '[2026-12-09]', '- [47%] 원래 일',
    ...Array.from({ length: 499 }, (_, i) => '- [ ] 이전 할 일 ' + i)];
  const document = { id: 'old', title: '옛 일정', folder: '미분류', folderId: 'folder-unfiled', lines: raw.map((t, i) => ({ id: 'old-' + i, text: t })) };
  text.documents.push(document as never);
  for (const item of textWorkspaceModel.parseDocument(document as never, text).items) {
    text.itemScopes[item.id] = 'folder-unfiled'; if (item.isCanonical) text.taskScopes[item.id] = 'folder-unfiled';
  }
  const result = planMigration(a as never, {}, 1);
  assert.equal(result.status, 'preview');
  const plan = (result as { plan: Parameters<typeof migrationRows>[0] & { tasks: unknown[]; dayRecords: { task_id: string; memo: string | null }[]; blockers: unknown[] } }).plan;
  assert.deepEqual(plan.blockers, []);
  assert.ok(Object.values(verifyMigration(a as never, {}, plan as never)).every(Boolean));
  assert.equal(plan.tasks.length, 500); assert.equal(plan.dayRecords.length, 1); assert.equal(plan.dayRecords[0].memo, memo);
  const id = plan.dayRecords[0].task_id, { rows, seq } = migrationRows(plan, 0, new Date(NOON).toISOString());
  assert.equal(seq, 501);
  s.db.installMigration(owner, rows, seq, 1);
  const record = () => s.rows().dayRecords.find(r => r.task_id === id);
  return { owner, s, id, memo, record };
}

test('v11 이전 메모: a device that got the first 500 rows, then wrote progress and deleted offline, did not see the 501st row\'s memo; kept 31 days on', async () => {
  for (const restamp of [true, false]) {
    const { owner, s, id, memo, record } = migrated();
    let online = true, cut = true;
    const sent: string[][] = [];
    const store = await createTuStore({ owner, database: memoryDatabase({ durable: true }), tabs: {}, autoSync: false, online: () => online, now: () => s.clock.now,
      wait: async () => {}, storage: kv(), open: (s.db.handle(owner, { kind: 'open' }) as unknown as { value: never }).value,
      transport: async (r: TuRequest) => {
        if (cut && r.kind === 'pull' && r.cursor >= 500) { online = false; throw Error('synthetic dropped second page'); }
        const a = s.db.handle(owner, r);
        if (r.kind === 'apply' && a.ok) sent.push((a.value as { results: { result: string }[] }).results.map(x => x.result));
        return a;
      } });
    try {
      await store.flush();
      assert.ok(store.getTask(id)); assert.equal(store.account.cursor, 500); assert.equal(store.getDayRecords(id).length, 0);
      if (restamp) await store.setProgress(id, 25, DAY_KEY);
      await store.deleteTasks([id]); cut = false; online = true; await store.flush(); await store.flush();
      assert.deepEqual(sent.at(-1), restamp ? ['applied', 'kept-other'] : ['kept-other'], JSON.stringify(sent));
      if (restamp) assert.equal(record()!.device_id, store.deviceId, 'the progress write took the row over');
      s.purge(30); s.purge(32);
      assert.equal(record()?.memo ?? null, memo);
      assert.equal(where(s.rows(), id), 'live');
    } finally { store.close(); }
  }
});

test('v11 이전 메모 (server): progress and delete in one batch from a read short of the row keep it; from a read that holds it, it goes', () => {
  for (const seenRow of [false, true]) {
    const { s, id, memo, record } = migrated();
    const read = seenRow ? record()!.seq : 500;
    assert.deepEqual(s.send('dev-a', [{ kind: 'record.put', id, base: read, day: DAY_KEY, percent: 25 }, { kind: 'task.delete', id, base: read, deleteBatch: newCmdId() }]),
      ['applied', seenRow ? 'applied' : 'kept-other']);
    s.purge(32);
    assert.equal(record()?.memo ?? null, seenRow ? null : memo);
  }
});

test('v11 이전 메모 (휴지통 비우기): such a delete an older server let through comes back after 31 full days with the memo', () => {
  const { s, id, memo, record } = migrated(), deleteBatch = newCmdId();
  assert.deepEqual(s.send('dev-a', [{ kind: 'record.put', id, base: 500, day: DAY_KEY, percent: 25 }, { kind: 'task.delete', id, base: 500, deleteBatch }]),
    ['applied', 'kept-other']);
  const a = s.internals(), receipt = [...a.ops.values()].find(r => r.payload.includes(deleteBatch))!;
  receipt.answer = { ...receipt.answer, result: 'applied' };
  a.tasks.set(id, { ...a.tasks.get(id)!, deleted_at: new Date(NOON).toISOString(), delete_batch: deleteBatch });
  s.purge(32);
  assert.equal(where(s.rows(), id), 'live');
  assert.equal(record()?.memo, memo);
});
