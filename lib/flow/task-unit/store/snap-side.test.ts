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
import { setBaseFollowForTest } from '../model/event-read';
// 따라가기 is off in the app (BASE_FOLLOW, next20); these tests check it working, so they run with it on.
setBaseFollowForTest(true);

const owner = 'synthetic-snap-side';
const now = Date.UTC(2026, 11, 10, 3);
const TODAY = '2026-12-10';

function world() {
  const backend = new TuMemoryBackend([owner], () => now);
  const sent: { ops: string[]; results: string[] }[] = [];
  // Runs once just before the next apply request whose ops match (another device's change landing in between).
  const before: { when: (kinds: string[]) => boolean; run: () => Promise<void> }[] = [];
  async function open() {
    const opened = backend.handle(owner, { kind: 'open' });
    assert(opened.ok);
    const local = new Map<string, string>();
    const store = await createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {},
      open: opened.value as never, now: () => now,
      storage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => { local.set(k, v); }, removeItem: k => { local.delete(k); } },
      transport: async request => {
        if (request.kind === 'apply') {
          const kinds = request.batch.commands.flatMap(c => c.ops.map(op => op.kind + (op.kind === 'task.set' ? ':' + op.group : '')));
          const hook = before.findIndex(h => h.when(kinds));
          if (hook >= 0) await before.splice(hook, 1)[0].run();
        }
        const reply = backend.handle(owner, request);
        if (request.kind === 'apply' && reply.ok) {
          // A copy: the device reads the reply's own results (and its changed rows), as a real answer gives them (Codex next20c).
          const results = [...(reply.value as { results: { result: string }[] }).results];
          for (const command of request.batch.commands) sent.push({ ops: command.ops.map(op => op.kind + (op.kind === 'task.set' ? ':' + op.group : '')), results: results.splice(0, command.ops.length).map(r => r.result) });
        }
        return reply;
      },
      wait: async () => {} });
    await store.flush();
    return store;
  }
  return { backend, sent, before, open, rows: () => backend.inspectMigration(owner).rows };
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

test('a second snap of the same task on this device: its own change is the new premise (no unlink of the first)', async () => {
  const { w, a, b, day, task } = await setup();
  try {
    await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
    await b.flush(); await b.flush();
    const start = w.sent.length;
    await b.commitOps([move(b, task, '2026-12-07'), link(b, task, day, -7)]);
    for (let i = 0; i < 3; i++) await b.flush();
    const sent = w.sent.slice(start);
    assert.deepEqual(sent.flatMap(c => c.ops), ['task.move', 'task.set:extra'], JSON.stringify(sent));
    assert.ok(sent.every(c => c.results.every(r => r === 'applied')));
    const row = w.rows().tasks.find(r => r.id === task)!;
    assert.equal(row.do_date, '2026-12-07');
    assert.deepEqual((row.own_values as { base?: unknown }).base, { id: day, gap: { months: 0, days: -7 } });
  } finally { a.close(); b.close(); }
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

// Codex b73be1a8 FIX 1·2 (one rule): the snap carries what it assumed (day, folder, 기준 날). Another device's change that
// lands between its move and its link — before the link is checked, or after — never leaves a link that does not hold.
for (const [name, change] of [['day', 'move'], ['folder', 'folder']] as const) {
  for (const when of ['before-check', 'after-check'] as const) {
    test(`b73 FIX ${change === 'move' ? 1 : 2}: another device changes the ${name} ${when === 'before-check' ? 'before the link is checked' : 'right before the link is saved'} → no link that does not hold, said once`, async () => {
      const { w, a, b, other, day, task } = await setup();
      try {
        const peer = async () => {
          await a.flush();
          const op = change === 'move' ? move(a, task, '2026-12-12')
            : { kind: 'task.set', group: 'folder', id: task, opId: newOpId(), at: now, base: a.getTask(task)!.seq, value: { folder_id: other } } as TuOp;
          await a.commitOps([op]);
          await a.flush();
        };
        // before-check: right after B's move is answered (B reads it with that answer); after-check: as the link goes.
        if (when === 'before-check') w.before.push({ when: k => k.includes('task.move'), run: async () => { w.before.push({ when: () => true, run: peer }); } });
        else w.before.push({ when: k => k.includes('task.set:extra'), run: peer });
        await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
        for (let i = 0; i < 4; i++) await b.flush();
        const row = w.rows().tasks.find(r => r.id === task)!;
        assert.equal((row.own_values as { base?: unknown } | null)?.base, undefined, JSON.stringify(row));
        assert.equal((b.getTask(task)!.own_values as { base?: unknown } | null)?.base, undefined, 'this device shows it unlinked too');
        assert.equal(change === 'move' ? row.do_date : row.folder_id, change === 'move' ? '2026-12-12' : other);
      } finally { a.close(); b.close(); }
    });
  }
}

// next20 FIX 1·2 (12/11), two rules. A snap carries the 기준 날's date it counted from too (rule 2), and a date set by hand on a
// device that never saw the link leaves no old link (rule 1: the devices that read the row take it off, from the server's copy).
const baseOf = (row: { own_values?: unknown } | undefined) => (row?.own_values as { base?: unknown } | null)?.base;
async function notices(run: () => Promise<void>): Promise<string[]> {
  const said: string[] = [];
  const had = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { dispatchEvent: (e: CustomEvent) => { said.push(e.detail.text); return true; } };
  try { await run(); await new Promise(r => setTimeout(r, 120)); } finally { (globalThis as { window?: unknown }).window = had; }
  return said;
}

for (const when of ['before-send', 'after-save'] as const) {
  test(`next20 FIX 1: the 기준 날 moves 12/14 → 12/16 ${when === 'before-send' ? 'before the first snap goes' : 'right before it is saved'} → no −3 link on 12/11, said once`, async () => {
    const { w, a, b, day, task } = await setup();
    try {
      const peer = async () => { await a.flush(); await a.commitOps([move(a, day, '2026-12-16')]); await a.flush(); };
      if (when === 'before-send') w.before.push({ when: k => k.includes('task.move'), run: async () => { w.before.push({ when: () => true, run: peer }); } });
      else w.before.push({ when: k => k.includes('task.set:extra'), run: peer });
      const said = await notices(async () => {
        await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
        for (let i = 0; i < 4; i++) await b.flush();
      });
      const rows = w.rows().tasks, row = rows.find(r => r.id === task)!;
      assert.equal(rows.find(r => r.id === day)!.do_date, '2026-12-16');
      assert.equal(row.do_date, '2026-12-11', 'the date picked stays');
      assert.equal(baseOf(row), undefined, JSON.stringify(row));
      assert.equal(baseOf(b.getTask(task)), undefined, 'this device shows it unlinked too');
      assert.deepEqual(said, ['이삿날 따라가기를 풀었어요'], 'said once');
      // A later move of the 기준 날 leaves the task where it was picked.
      await a.flush(); await a.commitOps([move(a, day, '2026-12-18')]); await a.flush();
      assert.equal(w.rows().tasks.find(r => r.id === task)!.do_date, '2026-12-11');
    } finally { a.close(); b.close(); }
  });
}

test('next20 FIX 2: past any time limit, a device that never saw the link moves the task by hand → the old link goes; the 기준 날 moving later leaves the hand date', async () => {
  const { w, a, b, day, task } = await setup();
  const c = await w.open();
  try {
    // C reads the move but not the link that follows it (a first snap: move, then link).
    w.before.push({ when: k => k.includes('task.set:extra'), run: async () => { await c.flush(); } });
    await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
    for (let i = 0; i < 3; i++) await b.flush();
    assert.deepEqual(baseOf(w.rows().tasks.find(r => r.id === task)), { id: day, gap: { months: 0, days: -3 } });
    assert.equal(baseOf(c.getTask(task)), undefined, 'C never saw the link');
    const said = await notices(async () => {
      await c.commitOps([move(c, task, '2026-12-12')]);
      for (let i = 0; i < 3; i++) await c.flush();
    });
    const row = w.rows().tasks.find(r => r.id === task)!;
    assert.equal(row.do_date, '2026-12-12');
    assert.equal(baseOf(row), undefined, JSON.stringify(row));
    assert.deepEqual(said, ['이삿날 따라가기를 풀었어요']);
    await a.flush(); await a.commitOps([move(a, day, '2026-12-18')]); await a.flush();
    assert.equal(w.rows().tasks.find(r => r.id === task)!.do_date, '2026-12-12', 'the date set by hand is not overwritten');
    // B reads it all and takes nothing more off (the link is gone, nothing queued twice).
    const start = w.sent.length;
    await b.flush(); await b.flush();
    assert.equal(w.sent.slice(start).length, 0);
  } finally { a.close(); b.close(); c.close(); }
});

test('rule 1 never takes off a link that holds: a 기준 날 moved where the link was seen moves its task, the link stays everywhere', async () => {
  const { w, a, b, day, task } = await setup();
  try {
    await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
    for (let i = 0; i < 3; i++) await b.flush();
    await a.flush();
    const said = await notices(async () => {
      await a.commitOps([move(a, day, '2026-12-16')]);
      await a.flush(); await a.flush();
      for (let i = 0; i < 2; i++) await b.flush();
    });
    const row = w.rows().tasks.find(r => r.id === task)!;
    assert.equal(row.do_date, '2026-12-13');
    assert.deepEqual(baseOf(row), { id: day, gap: { months: 0, days: -3 } });
    assert.deepEqual(baseOf(b.getTask(task)), { id: day, gap: { months: 0, days: -3 } });
    assert.deepEqual(said, []);
  } finally { a.close(); b.close(); }
});

// next20c (12/11): rows come in by a pull or in an apply's answer; both go through one received-rows link check (sender
// received). The fixture keeps the answer's results and changed rows as a real answer does.
test('next20c FIX 2: the device of the 기준 날 reads the hand move in its own title save\'s answer → no old link; moving the 기준 날 then leaves the hand date', async () => {
  const { w, a, b, day, task } = await setup();
  const c = await w.open();
  try {
    w.before.push({ when: k => k.includes('task.set:extra'), run: async () => { await c.flush(); } });
    await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
    for (let i = 0; i < 3; i++) await b.flush();
    await a.flush();
    assert.deepEqual(baseOf(a.getTask(task)), { id: day, gap: { months: 0, days: -3 } });
    // C moves it by hand; C's own answer carries the row with the link it never saw.
    await c.commitOps([move(c, task, '2026-12-12')]);
    await c.flush(); await c.flush();
    // A saves a title elsewhere: the answer brings the task's row.
    await a.commitOps([{ kind: 'task.set', group: 'title', id: day, opId: newOpId(), at: now, base: a.getTask(day)!.seq, value: { title: '이삿날 (확정)' } } as TuOp]);
    await a.flush();
    assert.equal(baseOf(a.getTask(task)), undefined, 'A reads no old link');
    await a.commitOps([move(a, day, '2026-12-18')]);
    await a.flush(); await a.flush();
    const row = w.rows().tasks.find(r => r.id === task)!;
    assert.equal(row.do_date, '2026-12-12', 'the date set by hand is not overwritten');
    assert.equal(baseOf(row), undefined);
    assert.equal(w.rows().tasks.find(r => r.id === day)!.do_date, '2026-12-18');
  } finally { a.close(); b.close(); c.close(); }
});

test('BASE_FOLLOW off: a 기준 날 moved moves no task set to it; a 기준 날 deleted fixes no date', async () => {
  const { linkRuleOps } = await import('../compute/linked-dates');
  const row = (id: string, date: string, own: unknown) => ({ id, seq: 1, folder_id: 'f', deleted_at: null, status: 'open', do_unit: 'day', do_date: date, do_time: null, due_date: null, sort_key: 'k' + id, own_values: own }) as never;
  const rows = [row('day', '2026-12-14', { milestone: true }), row('t', '2026-12-11', { base: { id: 'day', gap: { months: 0, days: -3 } } })];
  const moveDay = { kind: 'task.move', id: 'day', opId: newOpId(), at: now, base: 1, today: TODAY, to: { do_unit: 'day', do_date: '2026-12-16', do_time: null }, sort_key: 'kday' } as TuOp;
  assert.deepEqual(linkRuleOps([moveDay], rows, TODAY, now, true).map(op => [op.kind, op.id]), [['task.move', 't']], 'on: it follows');
  assert.deepEqual(linkRuleOps([moveDay], rows, TODAY, now, false), [], 'off: nothing follows');
  const del = { kind: 'task.delete', id: 'day', opId: newOpId(), at: now, base: 1 } as TuOp;
  const off = linkRuleOps([del], rows, TODAY, now, false);
  assert.deepEqual(off.map(op => [op.kind, op.id, op.kind === 'task.set' ? op.group : '']), [['task.set', 't', 'extra']], 'off: the link goes, the date stays');
});

// next20 int FIX 1 (12/11): 다시 시도 of a held command works out the link rule and the snap again from the server's copy;
// a date picked by hand is never written over.
const heldOf = (s: Store) => ((s as unknown as { getHeld: () => { cmdId: string }[] }).getHeld());
async function retryAll(s: Store) {
  for (let round = 0; round < 3 && heldOf(s).length; round++) {
    for (const h of heldOf(s)) await s.retryHeld(h.cmdId);
    for (let i = 0; i < 3; i++) await s.flush();
  }
}

test('next20 int FIX 1: a held 기준 날 move tried again does not move a task set by hand elsewhere (12/12 stays)', async () => {
  const { w, a, b, day, task } = await setup();
  const c = await w.open();
  try {
    w.before.push({ when: k => k.includes('task.set:extra'), run: async () => { await c.flush(); } });
    await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
    for (let i = 0; i < 3; i++) await b.flush();
    await a.flush();
    await c.commitOps([move(c, task, '2026-12-12')]);
    for (let i = 0; i < 3; i++) await c.flush();
    // A has not read C's move: its 기준 날 move counts the task along and is refused whole, then held.
    await a.commitOps([move(a, day, '2026-12-18')]);
    for (let i = 0; i < 3; i++) await a.flush();
    assert.equal(heldOf(a).length, 1, 'held');
    const said = await notices(() => retryAll(a));
    const rows = w.rows().tasks;
    assert.equal(rows.find(r => r.id === day)!.do_date, '2026-12-18', 'the 기준 날 move went');
    assert.equal(rows.find(r => r.id === task)!.do_date, '2026-12-12', 'the date set by hand is not written over');
    assert.equal(a.getTask(task)!.do_date, '2026-12-12', 'this device shows it too');
    assert.equal(heldOf(a).length, 0);
    assert.ok(said.length <= 1, JSON.stringify(said));
  } finally { a.close(); b.close(); c.close(); }
});

test('next20 int FIX 1: a held 기준 날 move tried again still moves a task whose link holds now (counted from the server copy)', async () => {
  const { w, a, b, day, task } = await setup();
  const d = await w.open();
  try {
    await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
    for (let i = 0; i < 3; i++) await b.flush();
    await a.flush(); await d.flush();
    // D moves the 기준 날 first (the task follows to 12/13); A, not having read it, moves it to 12/18: held.
    await d.commitOps([move(d, day, '2026-12-16')]);
    for (let i = 0; i < 2; i++) await d.flush();
    await a.commitOps([move(a, day, '2026-12-18')]);
    for (let i = 0; i < 3; i++) await a.flush();
    assert.equal(heldOf(a).length, 1, 'held');
    await retryAll(a);
    const rows = w.rows().tasks, row = rows.find(r => r.id === task)!;
    assert.equal(rows.find(r => r.id === day)!.do_date, '2026-12-18');
    assert.equal(row.do_date, '2026-12-15', 'it follows: −3 from 12/18');
    assert.deepEqual(baseOf(row), { id: day, gap: { months: 0, days: -3 } });
  } finally { a.close(); b.close(); d.close(); }
});

test('retrying a refused change of 기준 날 keeps the new link and accompanying fields', async () => {
  const { w, a, b, day, task, folder } = await setup();
  try {
    const next = newTaskId();
    await a.putTask(next, {title: '두 번째 기준', do_unit: 'day', do_date: '2026-12-17', folder_id: folder, sort_key: 'Q'});
    await a.commitOps([{kind: 'task.set', group: 'extra', id: next, opId: newOpId(), at: now, base: 0, value: {own_values: {milestone: true}}}]);
    await a.commitOps([move(a, task, '2026-12-11'), link(a, task, day, -3)]);
    await a.flush(); await b.flush();
    await a.commitOps([move(a, day, '2026-12-16')]);
    await a.flush();
    const own = {base: {id: next, gap: {months: 0, days: -8}}, duration: '50분', place: '도서관'};
    await b.commitOps([move(b, task, '2026-12-09'), {kind: 'task.set', group: 'extra', id: task,
      opId: newOpId(), at: now, base: b.getTask(task)!.seq, value: {own_values: own}}]);
    await b.flush();
    assert.equal(heldOf(b).length, 1);
    await retryAll(b);
    assert.deepEqual(w.rows().tasks.find(t => t.id === task)?.own_values, own);
  } finally {a.close(); b.close();}
});

test('next20 int FIX 1: a held snap tried again is counted from the 기준 날\'s date now; the day picked stays', async () => {
  const { w, a, b, day, task } = await setup();
  try {
    await b.commitOps([move(b, task, '2026-12-11'), link(b, task, day, -3)]);
    for (let i = 0; i < 3; i++) await b.flush();
    await a.flush();
    await a.commitOps([move(a, day, '2026-12-16')]);
    for (let i = 0; i < 2; i++) await a.flush();
    // B has not read it: picks 12/09 counted from 12/14 (−5); refused whole (the task moved by the rule), held.
    await b.commitOps([move(b, task, '2026-12-09'), link(b, task, day, -5)]);
    for (let i = 0; i < 3; i++) await b.flush();
    assert.equal(heldOf(b).length, 1, 'held');
    await retryAll(b);
    const row = w.rows().tasks.find(r => r.id === task)!;
    assert.equal(row.do_date, '2026-12-09', 'the day picked');
    assert.deepEqual(baseOf(row), { id: day, gap: { months: 0, days: -7 } }, 'counted from 12/16');
  } finally { a.close(); b.close(); }
});
