// 끝이 있는 폴더 v1.2, Codex a5fab5b5 FIX 3·4 (12/10): a snap (the link a task picked for a day gets to a 기준 날) and its
// move. Two devices on the memory server; both read back from the server after their syncs. Synthetic rows only.
// FIX 3: the server takes a command all or nothing only when a row it holds has a link or is a 기준 날, so a first snap went
//   in part (move 'conflict', link 'applied'). The link now goes after its move, and not when the move did not apply.
// FIX 4: another device moved the task to another folder first; the link to the old folder's 기준 날 does not go.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { splitBlockSide } from './outbox';

const owner = 'synthetic-snap-side';
const now = Date.UTC(2026, 11, 10, 3);
const TODAY = '2026-12-10';

function world() {
  const backend = new TuMemoryBackend([owner], () => now);
  const sent: { ops: string[]; results: string[] }[] = [];
  async function open() {
    const opened = backend.handle(owner, { kind: 'open' });
    assert(opened.ok);
    const local = new Map<string, string>();
    const store = await createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {},
      open: opened.value as never, now: () => now,
      storage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => { local.set(k, v); }, removeItem: k => { local.delete(k); } },
      transport: async request => {
        const reply = backend.handle(owner, request);
        if (request.kind === 'apply' && reply.ok) {
          const results = (reply.value as { results: { result: string }[] }).results;
          for (const command of request.batch.commands) sent.push({ ops: command.ops.map(op => op.kind + (op.kind === 'task.set' ? ':' + op.group : '')), results: results.splice(0, command.ops.length).map(r => r.result) });
        }
        return reply;
      },
      wait: async () => {} });
    await store.flush();
    return store;
  }
  return { backend, sent, open, rows: () => backend.inspectMigration(owner).rows };
}

type Store = Awaited<ReturnType<ReturnType<typeof world>['open']>>;
const move = (s: Store, id: string, date: string, seq = s.getTask(id)!.seq): TuOp =>
  ({ kind: 'task.move', id, opId: newOpId(), at: now, base: seq, today: TODAY, to: { do_unit: 'day', do_date: date, do_time: null }, sort_key: s.getTask(id)!.sort_key }) as TuOp;
const link = (s: Store, id: string, base: string, days: number, seq = s.getTask(id)!.seq): TuOp =>
  ({ kind: 'task.set', group: 'extra', id, opId: newOpId(), at: now, base: seq, value: { own_values: { base: { id: base, gap: { months: 0, days } } } } }) as TuOp;

async function setup() {
  const w = world();
  const a = await w.open();
  const folder = newFolderId(), other = newFolderId(), day = newTaskId(), task = newTaskId();
  await a.putFolder(folder, '이사 준비', 'M');
  await a.putFolder(other, '건강', 'N');
  await a.putTask(day, { title: '이삿날', do_unit: 'day', do_date: '2026-12-14', do_time: null, folder_id: folder, parent_id: null, sort_key: 'A' } as never);
  await a.putTask(task, { title: '짐 싸기', do_unit: 'day', do_date: TODAY, do_time: null, folder_id: folder, parent_id: null, sort_key: 'B' } as never);
  await a.commitOps([{ kind: 'task.set', group: 'extra', id: day, opId: newOpId(), at: now, base: a.getTask(day)!.seq, value: { own_values: { milestone: true } } } as TuOp]);
  await a.flush();
  const b = await w.open();
  return { w, a, b, folder, other, day, task };
}

test('FIX 3: a first snap goes after its move; the move lost to another device → the link does not go (date and link agree)', async () => {
  const { w, a, b, day, task } = await setup();
  try {
    // B saw the task at seq n; A moves it first.
    const stale = b.getTask(task)!.seq;
    await a.commitOps([move(a, task, '2026-12-12')]);
    await a.flush();
    const start = w.sent.length;
    await b.commitOps([move(b, task, '2026-12-11', stale), link(b, task, day, -3, stale)]);
    await b.flush(); await b.flush();
    const sent = w.sent.slice(start);
    assert.deepEqual(sent[0], { ops: ['task.move'], results: ['conflict'] }, 'the move goes alone first and loses');
    assert.equal(sent.length, 1, 'the link never goes');
    const row = w.rows().tasks.find(r => r.id === task)!;
    assert.equal(row.do_date, '2026-12-12');
    assert.equal((row.own_values as { base?: unknown } | null)?.base, undefined, 'no link counted for 12/11');
  } finally { a.close(); b.close(); }
});

test('FIX 3: no race — the move applies, then the link goes and applies', async () => {
  const { w, a, b, day, task } = await setup();
  try {
    const start = w.sent.length;
    await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
    await b.flush(); await b.flush();
    assert.deepEqual(w.sent.slice(start), [{ ops: ['task.move'], results: ['applied'] }, { ops: ['task.set:extra'], results: ['applied'] }]);
    const row = w.rows().tasks.find(r => r.id === task)!;
    assert.equal(row.do_date, '2026-12-11');
    assert.deepEqual((row.own_values as { base?: unknown }).base, { id: day, gap: { months: 0, days: -3 } });
    // One change, one undo: both come back.
    await b.undo();
    await b.flush(); await b.flush();
    const back = w.rows().tasks.find(r => r.id === task)!;
    assert.equal(back.do_date, TODAY);
    assert.equal((back.own_values as { base?: unknown } | null)?.base, undefined);
  } finally { a.close(); b.close(); }
});

test('FIX 3: a task that already follows on the server stays one command (the server takes it whole)', () => {
  const ops = [{ kind: 'task.move', id: 't', opId: 'o1' }, { kind: 'task.set', group: 'extra', id: 't', opId: 'o2', value: { own_values: { base: { id: 'm', gap: { months: 0, days: -1 } } } } }] as unknown as TuOp[];
  assert.equal(splitBlockSide(ops, () => true), null);
  assert.deepEqual(splitBlockSide(ops, () => false)?.map(side => side.map(op => op.opId)), [['o1'], ['o2']]);
  // A link taken off (the rule's drop, [날짜 고정]) is not a snap: it stays with the move.
  const drop = [ops[0], { ...ops[1], value: { own_values: null } }] as TuOp[];
  assert.equal(splitBlockSide(drop, () => false), null);
});

test('FIX 4: the task went to another folder on another device first → the link to the old folder\'s 기준 날 does not go', async () => {
  const { w, a, b, other, day, task } = await setup();
  try {
    await a.commitOps([{ kind: 'task.set', group: 'folder', id: task, opId: newOpId(), at: now, base: a.getTask(task)!.seq, value: { folder_id: other } } as TuOp]);
    await a.flush();
    const start = w.sent.length;
    await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
    await b.flush(); await b.flush(); await b.flush();
    const row = w.rows().tasks.find(r => r.id === task)!;
    assert.equal(row.folder_id, other);
    assert.equal((row.own_values as { base?: unknown } | null)?.base, undefined, 'no link across folders');
    assert.deepEqual(w.sent.slice(start), [{ ops: ['task.move'], results: ['applied'] }], 'the move went; the link was settled away before sending');
  } finally { a.close(); b.close(); }
});
