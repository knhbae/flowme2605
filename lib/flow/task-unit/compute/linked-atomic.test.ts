// Codex int-v14 r1 FIX 1 + FIX 2 (12/3). Synthetic rows only.
// - FIX 1: an 이정표 move and the follower moves its link rule adds land whole or not at all (server: a command touching a
//   task with base/due_base/milestone is all or nothing, SQL tu_apply_v1 in 20261204100000); the store never splits one.
// - FIX 2: a chain through a week (or month) row counts its next link from the date that row stores (its period start).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { newBatchId, newDeviceId, newCmdId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { TU_COMMAND_OPS, touchesDateLink } from '../model/task-base';
import type { TuTask } from '../model/types';
import { TuMemoryBackend } from '../server/memory-backend';
import { linkedDateChanges, linkRuleOps, rowsById, type LinkRow } from './linked-dates';
import { setBaseFollowForTest } from '../model/event-read';
// 따라가기 is off in the app (BASE_FOLLOW, next20); these tests check it working, so they run with it on.
setBaseFollowForTest(true);

const TODAY = '2026-12-03';
const AT = Date.parse(TODAY + 'T12:00:00+09:00');
const base = (id: string, days = 0) => ({ base: { id, gap: { months: 0, days } } });

test('FIX 1 server: a peer conflict on one follower rejects the whole 이정표 move (nothing lands)', () => {
  const owner = '00000000-0000-4000-8000-000000000981';
  const repo = new TuMemoryBackend([], () => AT);
  assert.ok(repo.handle(owner, { kind: 'start' } as never).ok);
  const tasks = () => repo.inspectMigration(owner).rows.tasks as TuTask[];
  const row = (id: string) => tasks().find(t => t.id === id)!;
  const cursor = () => repo.flowSnapshot(owner).cursor;
  const apply = (ops: unknown[], deviceId: string) => repo.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, deviceId,
    batchId: newBatchId(), cursor: cursor(), commands: [{ cmdId: newCmdId(), ops }] } } as never) as { ok: boolean; value: { results: { result: string; reason?: string }[] } };
  const op = <T extends object>(x: T) => ({ ...x, opId: newOpId(), at: AT });
  const device = newDeviceId(), peer = newDeviceId(), folder = newFolderId();
  const [ms, a, b] = [newTaskId(), newTaskId(), newTaskId()];
  const allApplied = (r: ReturnType<typeof apply>) => assert.ok(r.ok && r.value.results.every(x => x.result === 'applied'), JSON.stringify(r));
  allApplied(apply([op({ id: folder, kind: 'folder.put', row: { title: 'QA', sort_key: 'H' } }),
    ...[ms, a, b].map((id, i) => op({ id, kind: 'task.put', row: { title: 't' + i, folder_id: folder, do_unit: 'day', do_date: '2026-12-10', sort_key: 'T' + i } }))], device));
  allApplied(apply([op({ id: ms, kind: 'task.set', group: 'extra', base: row(ms).seq, value: { own_values: { milestone: true } } }),
    ...[a, b].map(id => op({ id, kind: 'task.set', group: 'extra', base: row(id).seq, value: { own_values: base(ms) } }))], device));
  const snapshot = tasks();
  const move = (id: string, date: string) => op({ id, kind: 'task.move', base: row(id).seq, today: TODAY,
    to: { do_unit: 'day', do_date: date, do_time: null }, sort_key: row(id).sort_key }) as TuOp;
  const moveMs = move(ms, '2026-12-13');
  const linked = linkRuleOps([moveMs], snapshot as LinkRow[], TODAY, AT);
  assert.equal(linked.length, 2);
  assert.ok(touchesDateLink([moveMs, ...linked], id => snapshot.find(t => t.id === id)?.own_values));
  allApplied(apply([move(a, '2026-12-12')], peer));
  const sent = apply([moveMs, ...linked], device);
  assert.ok(sent.ok);
  assert.deepEqual(sent.value.results.map(r => [r.result, r.reason]), [['rejected', 'exists'], ['rejected', 'exists'], ['rejected', 'exists']]);
  assert.deepEqual([ms, a, b].map(id => row(id).do_date), ['2026-12-10', '2026-12-12', '2026-12-10'], 'nothing of the move landed');
  // Rows without links keep the old per-op answers (ad7c2f0a): the same shape of command applies the ops it can.
  const [x, y] = [newTaskId(), newTaskId()];
  allApplied(apply([x, y].map((id, i) => op({ id, kind: 'task.put', row: { title: 'p' + i, folder_id: folder, do_unit: 'day', do_date: '2026-12-10', sort_key: 'P' + i } })), device));
  const [mx, my] = [move(x, '2026-12-13'), move(y, '2026-12-13')];
  allApplied(apply([move(y, '2026-12-12')], peer));
  const plain = apply([mx, my], device);
  assert.equal(plain.value.results[0].result, 'applied');
  assert.notEqual(plain.value.results[1].result, 'applied');
  assert.equal(row(x).do_date, '2026-12-13');
});

test('FIX 1 store: a linked move past TU_COMMAND_OPS is refused before anything changes; unlinked big commands still split', async () => {
  const { createTuStore } = await import('../store/create-store');
  const { memoryDatabase } = await import('../store/idb');
  const store = await createTuStore({ owner: 'synthetic-linked-max', database: memoryDatabase({ durable: true }), autoSync: false, now: () => AT,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} }, tabs: {} } as never);
  try {
    const ms = newTaskId(), followers = Array.from({ length: TU_COMMAND_OPS }, () => newTaskId());
    const put = (id: string, i: number) => ({ kind: 'task.put', id, opId: newOpId(), at: AT,
      row: { title: 'f' + i, sort_key: 'A' + String(i).padStart(4, '0'), do_unit: 'day', do_date: '2027-03-17' } }) as unknown as TuOp;
    await store.commitOps([put(ms, -1), ...followers.map(put)]);
    const own = (id: string, value: unknown) => ({ kind: 'task.set', group: 'extra', id, base: store.getTask(id)!.seq, opId: newOpId(), at: AT,
      value: { own_values: value } }) as unknown as TuOp;
    await store.commitOps([own(ms, { milestone: true }), ...followers.map(id => own(id, base(ms, -14)))]);
    const before = store.getTask(ms)!.do_date;
    const move: TuOp = { kind: 'task.move', id: ms, opId: newOpId(), at: AT, base: store.getTask(ms)!.seq, today: TODAY,
      to: { do_unit: 'day', do_date: '2027-04-30', do_time: null }, sort_key: 'A-001' };
    await assert.rejects(store.commitOps([move]), (e: unknown) => e instanceof RangeError && e.message === 'linked-too-many');
    assert.equal(store.getTask(ms)!.do_date, before, 'the 이정표 did not move');
    assert.ok(followers.every(id => store.getTask(id)!.do_date === '2027-03-17'), 'no follower moved');
    // One follower fewer fits in one command, and it lands whole.
    await store.commitOps([own(followers[0], null)]);
    const move2 = { ...move, opId: newOpId(), base: store.getTask(ms)!.seq };
    await store.commitOps([move2]);
    assert.equal(store.getTask(ms)!.do_date, '2027-04-30');
    assert.ok(followers.slice(1).every(id => store.getTask(id)!.do_date === '2027-04-16'));
  } finally { store.close(); }
});

test('FIX 1 SQL: tu_apply_v1 in 20261204100000 is the 20261118142210 body but for the 이어진 날짜 compound rule; md5 pinned', () => {
  const read = (p: string) => readFileSync(new URL('../../../../supabase/' + p, import.meta.url), 'utf8').replace(/\r/g, '');
  const md5 = (s: string) => createHash('md5').update(s).digest('hex');
  const body = (sql: string) => /function flowme_private\.tu_apply_v1\(batch_text text, proof text\)[\s\S]*?as \$tu_apply\$([\s\S]*?)\$tu_apply\$/.exec(sql)![1];
  const prior = body(read('migrations/20261118142210_flowme_tu_send_stop_v1.sql'));
  const mig = read('migrations/20261204100000_flowme_tu_batch_v14.sql');
  const fn = body(mig);
  const [baseMd5, appliedMd5] = [md5(prior), md5(fn)];
  assert.equal(baseMd5, '3c73a9c8bfc7db12531daed67a3c3793');
  assert.match(fn, /or exists\(select 1 from jsonb_array_elements\(command->'ops'\) q join flowme_private\.tu_tasks_v1 t on t\.owner_id=actor and t\.id=q->>'id'\n\s+where q->>'kind' like 'task\.%' and t\.own_values \?\| array\['base','due_base','milestone'\]\)\);/);
  const plain = (s: string) => s.replace(/phase3_compound:=[\s\S]*?\);\n(?=    begin\n)/, 'RULE\n');
  assert.equal(plain(fn), plain(prior), 'only the phase3_compound expression changes');
  assert.ok(mig.includes(`expected ${baseMd5} or ${appliedMd5} got %`), 'migration guard');
  const pre = read('operator/20261204100000_flowme_tu_batch_v14_precheck.sql');
  assert.ok(pre.includes(`when '${baseMd5}' then 'PASS_BASE|'`) && pre.includes(`when '${appliedMd5}' then 'PASS_APPLIED|'`), 'precheck');
  const ver = read('operator/20261204100000_flowme_tu_batch_v14_verify.sql');
  assert.ok(ver.includes(`expected ${appliedMd5} got %`) && ver.includes("has_function_privilege('authenticated','flowme_private.tu_apply_v1(text,text)','execute')"));
});

test('FIX 2: a chain through a week row counts on from the week start it stores (12/4 → 12/9: week 12/7, tail 12/8)', () => {
  const ref = (id: string, day: string, own: object, unit: LinkRow['do_unit'] = 'day'): LinkRow =>
    ({ id, seq: 1, folder_id: 'f', deleted_at: null, status: 'open', do_unit: unit, do_date: day, do_time: null, due_date: null, sort_key: 'T',
      own_values: own as never });
  const chain = [ref('root', '2026-12-04', { milestone: true }), ref('week', '2026-11-30', base('root'), 'week'), ref('tail', '2026-12-01', base('week', 1)),
    ref('month', '2026-12-01', base('root'), 'month'), ref('mtail', '2026-12-02', base('month', 1))];
  assert.deepEqual(linkedDateChanges(rowsById(chain), new Map([['root', '2026-12-09']])).map(c => [c.id, c.date]),
    [['week', '2026-12-07'], ['tail', '2026-12-08']], 'the month row stays on 12/1, so its tail does not move');
  const move: TuOp = { kind: 'task.move', id: 'root', opId: newOpId(), at: AT, base: 1, today: TODAY, sort_key: 'T',
    to: { do_unit: 'day', do_date: '2026-12-09', do_time: null } };
  const ops = linkRuleOps([move], chain, TODAY, AT).filter(o => o.kind === 'task.move') as Extract<TuOp, { kind: 'task.move' }>[];
  assert.deepEqual(ops.map(o => [o.id, o.to.do_unit, o.to.do_date]), [['week', 'week', '2026-12-07'], ['tail', 'day', '2026-12-08']]);
  // Into the next month: the month row moves to its new month's start and its tail counts from there.
  assert.deepEqual(linkedDateChanges(rowsById(chain), new Map([['root', '2027-01-20']])).filter(c => c.id.startsWith('m')).map(c => [c.id, c.date]),
    [['month', '2027-01-01'], ['mtail', '2027-01-02']]);
});
