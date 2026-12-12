// 반복 지울지 멈출지 r3 (12/8, Codex r2 closure): one record rule for repeats and tasks. A server recompute (a Flow 기준 날
// change, an 이정표 move) that would trash or purge a repeat or a task while it (or one under it) holds a record keeps it: a
// repeat stops, a task stays with its id (repeat/stop-day holdsRecord). Synthetic rows only; the SQL text is in
// repeat-stop-sql.test.ts.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { FlowDraftV14, FlowStepV14, TakeChoiceV14 } from '../flow/types';
import { putV14Ops } from '../flow/put-v14';
import { newBatchId, newCmdId, newDeviceId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuRows, TuTask } from '../model/types';
import { holdsRecord } from '../repeat/stop-day';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { memoryFlow } from './flow-handler';
import { planFlow } from './flow-plan';
import { TuMemoryBackend } from './memory-backend';

const TODAY = '2026-12-08', NOON = Date.parse('2026-12-08T12:00:00+09:00'), DAY = 86400000;
type Internals = { accounts: Map<string, { tasks: Map<string, TuTask>; seq: number }> };

function server(owners: string[], start: number) {
  const clock = { now: start };
  const db = new TuMemoryBackend(owners, () => clock.now);
  const rows = (owner: string): TuRows => { const r = db.handle(owner, { kind: 'pull', cursor: 0, max: 5000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const raw = (ops: TuOp[], owner: string) => {
    const r = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(),
      commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(r.ok, JSON.stringify(r));
    return (r.value as { results: { result: string; reason?: string }[] }).results;
  };
  const flow = (owner: string, body: object) => memoryFlow(db, owner, { requestId: randomUUID(), epoch: 1, ...body }, clock.now);
  return { db, clock, rows, raw, flow };
}
const op = (o: object, at: number) => ({ opId: newOpId(), at, ...o }) as TuOp;
const kept = (rows: TuRows, id: string, t = rows.tasks.find(x => x.id === id)) => ({
  task: t ? t.deleted_at : 'gone',
  notes: (rows.recordNotes ?? []).filter(n => n.target_id === id && !n.deleted_at).map(n => n.fields.note),
  blocks: (rows.timeBlocks ?? []).filter(b => b.target_id === id && !b.deleted_at).length,
});

/** 가져온 Flow 하나: 화요일마다 읽기 (기준 날 하루만, untilOffset 0), as Codex's repro (codex-closure-r2/secondary.cjs). */
const READING = { title: '주간 확인', summary: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', authorLabel: '',
  steps: [{ id: 'weekly', title: '화요일 독서', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 0 }, time: null,
    dueOffset: null, subchecks: [], repeat: { rule: { freq: 'weekly', weekdays: [2] }, count: null, untilOffset: 0 } }] };

/**
 * Codex's repro, up to the second 기준 날 change: a weekly repeat holding a round only; 기준 날 → 12/9 stops it and leaves the
 * step a task with no date; a memo and a time block go on that task.
 */
function datelessWithRecords(owners: string[]) {
  const author = owners[0];
  const s = server(owners, NOON);
  const folderId = 'folder-' + randomUUID();
  assert.equal(s.raw([op({ kind: 'folder.put', id: folderId, row: { title: '합성 폴더', sort_key: 'A' } }, NOON)], author)[0].result, 'applied');
  const draft = s.flow(author, { kind: 'draft.create', draft: READING, folderId });
  s.flow(author, { kind: 'flow.publish', flowId: draft.flowId, base: draft.flows[0].seq, confirmed: true });
  const take = (owner: string) => {
    const imp = s.flow(owner, { kind: 'import.create', flowId: draft.flowId, versionId: draft.versionId, folderName: '독서', today: TODAY,
      choice: { anchor: TODAY, selected: ['weekly'], past: {} } }).imports[0];
    const rep = s.rows(owner).repeats![0];
    assert.equal(s.raw([op({ kind: 'occ.put', id: rep.id, day: TODAY, base: rep.seq, value: { status: 'done', done_on: TODAY } }, NOON)], owner)[0].result, 'applied');
    s.flow(owner, { kind: 'import.anchor', importId: imp.id, base: imp.seq, anchor: '2026-12-09', today: TODAY });
    const task = s.rows(owner).tasks.find(t => t.title === '화요일 독서' && !t.deleted_at && t.do_unit === 'none')!;
    assert.ok(task, 'the step goes on as a task with no date');
    assert.deepEqual(s.raw([op({ kind: 'note.put', target: 'task', id: task.id, day: TODAY, expected: null, values: { note: '날짜 없는 할 일에서 쓴 메모' } }, NOON),
      op({ kind: 'block.put', target: 'task', targetId: task.id, id: 'block-' + randomUUID(), day: TODAY, start: 540, minutes: 15 }, NOON)], owner).map(r => r.result),
    ['applied', 'applied']);
    return { imp, task, base: () => s.db.flowSnapshot(owner).imports.find(i => i.id === imp.id)!.seq };
  };
  return { ...s, take };
}

test('P0: the next 기준 날 change keeps that task (same id) with its memo and time block, whether the plan read them or not; 31 days of 휴지통 비우기 too', () => {
  const author = 'owner-author', taker = 'owner-taker', older = 'owner-older';
  const { db, clock, rows, raw, flow, take } = datelessWithRecords([author, taker, older]);
  // The plan reads them (tu_flow_read_v2 recordHolders): the task is placed on the new day as a task, not made a repeat.
  const mine = take(taker);
  flow(taker, { kind: 'import.anchor', importId: mine.imp.id, base: mine.base(), anchor: '2026-12-15', today: TODAY });
  const placed = rows(taker).tasks.find(t => t.id === mine.task.id)!;
  assert.deepEqual([placed.deleted_at, placed.do_date], [null, '2026-12-15'], 'the same task, on the new day');
  assert.equal(rows(taker).repeats!.filter(r => !r.deleted_at && !r.stopped_on).length, 0, 'no second copy of the step as a repeat');
  // A plan that did not read them (tu_flow_read_v1, no recordHolders) sends the task to the trash; the server's write keeps it.
  const theirs = take(older);
  const s = db.flowSnapshot(older);
  delete s.recordHolders;
  const request = { kind: 'import.anchor', importId: theirs.imp.id, base: theirs.base(), anchor: '2026-12-15', today: TODAY, requestId: randomUUID(), epoch: 1 } as const;
  const p = planFlow(s, request, null, clock.now);
  assert.equal(p.rows.tasks.find(t => t.id === theirs.task.id)?.delete_batch, 'flow-promote-' + theirs.task.id, 'this plan sends it to the trash');
  db.commitFlow(older, p, request.requestId, 'b'.repeat(64), request.kind);
  assert.deepEqual([rows(older).tasks.find(t => t.id === theirs.task.id)?.deleted_at, rows(older).tasks.find(t => t.id === theirs.task.id)?.delete_batch], [null, null]);
  // 31 days on, 휴지통 비우기 on both accounts: the task, its memo and its time block stay.
  clock.now += 31 * DAY + 1;
  for (const [owner, id] of [[taker, mine.task.id], [older, theirs.task.id]]) {
    raw([op({ kind: 'trash.purge', id: 'account' }, clock.now)], owner);
    assert.deepEqual(kept(rows(owner), id), { task: null, notes: ['날짜 없는 할 일에서 쓴 메모'], blocks: 1 }, owner);
  }
});

test('P0: a task an older server sent to the trash that way comes back with its records when 휴지통 비우기 reaches it; one 빼기 took (r4) too, and a task the user deleted goes as before', () => {
  const author = 'owner-author', older = 'owner-older';
  const { db, clock, rows, raw, take } = datelessWithRecords([author, older]);
  const { task } = take(older);
  const other = rows(older).tasks.find(t => t.id !== task.id && !t.deleted_at && t.title === '화요일 독서');
  assert.equal(other, undefined);
  // As the plan before r3 left it: the task in the trash in its promote batch, the memo and time block on it.
  const account = (db as unknown as Internals).accounts.get(older)!, stamp = new Date(NOON).toISOString();
  account.tasks.set(task.id, { ...account.tasks.get(task.id)!, deleted_at: stamp, delete_batch: 'flow-promote-' + task.id, seq: ++account.seq, updated_at: stamp });
  clock.now = NOON + 31 * DAY;
  raw([op({ kind: 'trash.purge', id: 'account' }, clock.now)], older);
  assert.equal(kept(rows(older), task.id).task, stamp, 'before its 31 days it stays in the trash');
  clock.now = NOON + 31 * DAY + 1;
  assert.equal(raw([op({ kind: 'trash.purge', id: 'account' }, clock.now)], older)[0].result, 'applied');
  assert.deepEqual(kept(rows(older), task.id), { task: null, notes: ['날짜 없는 할 일에서 쓴 메모'], blocks: 1 }, 'back, the same id');
  // r4 (Codex r3): 빼기 (flow-omit-) takes a step out of the plan, never a record: an older server's comes back the same way.
  const trash = (batch: string) => {
    const now = (db as unknown as Internals).accounts.get(older)!;
    now.tasks.set(task.id, { ...now.tasks.get(task.id)!, deleted_at: new Date(clock.now).toISOString(), delete_batch: batch, seq: ++now.seq });
    clock.now += 31 * DAY + 1;
    raw([op({ kind: 'trash.purge', id: 'account' }, clock.now)], older);
  };
  trash('flow-omit-' + task.id);
  assert.deepEqual(kept(rows(older), task.id), { task: null, notes: ['날짜 없는 할 일에서 쓴 메모'], blocks: 1 });
  // A task the user deleted (its own batch, not a Flow plan's) goes with its records after 31 days, as before.
  trash('batch-user-delete');
  assert.deepEqual(kept(rows(older), task.id), { task: 'gone', notes: [], blocks: 0 });
});

test('P0: one record condition for repeats and tasks (a task and the ones under it)', () => {
  const live = { deleted_at: null };
  const rows = [{ ...live, task_id: 'task-child', day: TODAY }, { ...live, target_type: 'task', target_id: 'task-b', day: '2026-12-07' },
    { ...live, repeat_id: 'repeat-a', day: TODAY }, { deleted_at: 'x', target_type: 'task', target_id: 'task-gone', day: TODAY }];
  assert.equal(holdsRecord(['task-root', 'task-child'], rows, 'task'), true, 'a day record under it');
  assert.equal(holdsRecord('task-b', rows, 'task'), true, 'a record note or time block on it');
  assert.equal(holdsRecord('task-b', rows, 'task', TODAY), false, 'not on that day');
  assert.equal(holdsRecord('task-gone', rows, 'task'), false, 'a deleted one is none');
  assert.equal(holdsRecord('repeat-a', rows), true, 'a repeat\'s round row, as before');
  assert.equal(holdsRecord('task-child', rows), false, 'a repeat reads no day record');
});

// P1 (Codex r2): 시안 v6 A (as item6-anchor-series.test.ts): 시험 날 with 단어 외우기 ×7 from −7.
const TODAY6 = '2026-12-06', CLOCK6 = Date.parse('2026-12-06T01:00:00Z');
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
const EXAM: FlowDraftV14 = {
  title: '시험 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', anchors: [{ key: 'm1', label: '시험 날' }],
  steps: [step('step-1', '단어 외우기', { when: { unit: 'day', offset: -7 }, anchorKey: 'm1', time: '07:30', repeat: { rule: { freq: 'daily' }, untilOffset: null, count: 7 } })],
};
const WAITING: TakeChoiceV14 = { anchor: null, anchors: { m1: null }, selected: EXAM.steps.map(s => s.id), past: {} };
async function device(db: TuMemoryBackend, owner: string) {
  const storage = new Map<string, string>();
  return createTuStore({
    owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK6, online: () => true,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async r => db.handle(owner, r), wait: async () => {},
  });
}

test('P1: an 이정표 move that would stop the old repeat today, from a device that had not read today\'s memo, is held whole; placed again it stops tomorrow', async () => {
  const owner = 'owner-r3';
  const { db, rows } = server([owner], CLOCK6);
  const a = await device(db, owner), b = await device(db, owner);
  const drain = async (s: typeof a) => { for (let i = 0; i < 4; i++) await s.flush(); };
  try {
    const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft: EXAM, choice: WAITING, folderName: '시험', today: TODAY6 },
      CLOCK6, undefined, { series: true });
    await a.commitOps(put.ops);
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id;
    const move = (date: string) => {
      const t = a.getTask(ms)!;
      return op({ kind: 'task.move', id: ms, base: t.seq, today: TODAY6, sort_key: t.sort_key, to: { do_unit: 'day', do_date: date, do_time: null } }, CLOCK6);
    };
    const memo = (id: string, day: string, text: string) => op({ kind: 'note.put', target: 'repeat', id, day, expected: null, values: { note: text } }, CLOCK6);
    await drain(a);
    await a.commitOps([move('2026-12-10')]);
    await drain(a);
    const old = a.getRepeats().find(r => r.title === '단어 외우기' && !r.deleted_at && !r.stopped_on)!;
    // A knows a memo written ahead on 12/7 (so its move stops the old repeat, keeping it in the past list) …
    await a.commitOps([memo(old.id, '2026-12-07', '미리 써 둔 내일 기록')]);
    await drain(a); await drain(b);
    // … but not B's memo of today.
    await b.commitOps([memo(old.id, TODAY6, '오늘 한 장')]);
    await drain(b);
    await a.commitOps([move('2026-12-20')]);
    await drain(a);
    const held = rows(owner), was = held.repeats!.find(r => r.id === old.id)!;
    assert.equal(held.tasks.find(t => t.id === ms)?.do_date, '2026-12-10', 'refused whole');
    assert.deepEqual([was.deleted_at, was.stopped_on], [null, null], 'today\'s round is not cut');
    assert.equal(held.anchorSeries!.find(s => !s.deleted_at)?.projection_id, old.id);
    assert.equal(a.getHeld().length, 1, 'held on A, as P1-1');
    // Placed again with today's memo read: stopped tomorrow, today's round stays on the old repeat.
    await a.commitOps([move('2026-12-20')]);
    await drain(a);
    const after = rows(owner), series = after.anchorSeries!.find(s => !s.deleted_at)!;
    assert.equal(after.tasks.find(t => t.id === ms)?.do_date, '2026-12-20');
    assert.deepEqual([after.repeats!.find(r => r.id === old.id)?.deleted_at, after.repeats!.find(r => r.id === old.id)?.stopped_on], [null, '2026-12-07']);
    assert.ok(Array.isArray(series.ext.past) && series.ext.past.includes(old.id));
    assert.equal((after.recordNotes ?? []).filter(n => n.target_id === old.id && !n.deleted_at).length, 2);
  } finally { a.close(); b.close(); }
});
