import assert from 'node:assert/strict';
import test from 'node:test';
import { newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuMoveOp, TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { baseDateChoice, keepBaseDateOps } from './base-date-choice';
import { linkRuleOps } from './linked-dates';
import { transferTasks } from '../actions/commands';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

const today = '2026-12-13';
const link = (id: string, days: number) => ({ id, gap: { months: 0, days } });
const row = (id: string, date: string, own_values: TuTask['own_values'], extra?: Partial<TuTask>) =>
  ({ id, title: id, folder_id: 'exam', do_date: date, do_unit: 'day', do_time: null, due_date: null,
    deleted_at: null, status: 'open', sort_key: id, seq: 1, own_values, ...extra }) as TuTask;
const tasks = [
  row('written', '2026-12-20', { milestone: true }),
  row('practical', '2027-01-17', { milestone: true }),
  row('ticket', '2026-12-18', { base: link('written', -2), due_base: link('practical', -1), place: '시험장' }, { due_date: '2027-01-16' }),
  row('print', '2026-12-17', { base: link('ticket', -1) }),
  row('reminder', '2026-12-10', { due_base: link('print', 0) }, { due_date: '2026-12-17' }),
  row('badge', '2027-01-15', { base: link('practical', -2), due_base: link('written', 0) }, { due_date: '2026-12-20' }),
  row('other', '2026-12-18', { base: link('written', -2) }, { folder_id: 'other-folder' }),
  row('deleted', '2026-12-18', { base: link('written', -2) }, { deleted_at: '2026-12-11' }),
];
const move = (date: string | null): TuMoveOp => ({ kind: 'task.move', id: 'written', opId: newOpId(), at: 1, today,
  base: 1, sort_key: 'written', to: { do_unit: date ? 'day' : 'none', do_date: date, do_time: null } });

for (const date of ['2026-12-22', null]) {
  test((date ? '기준 날 옮기기' : '기준 날 날짜 빼기') + '에서 직접·간접 날짜와 마감을 미리 보고 같은 명령에서 같이 옮기거나 연결만 푼다', () => {
    const ops = [move(date)];
    const plan = baseDateChoice(tasks, ops);
    assert.deepEqual(plan.followers.map(row => row.id), ['ticket', 'print', 'reminder', 'badge']);
    assert.deepEqual([...plan.direct], [['ticket', ['base']], ['badge', ['due_base']]]);
    assert.deepEqual(plan.changes.map(change => [change.id, change.field, change.date]), [
      ['ticket', 'do', date && '2026-12-20'], ['badge', 'due', date], ['print', 'do', date && '2026-12-19'], ['reminder', 'due', date && '2026-12-19'],
    ]);
    const follow = linkRuleOps(ops, tasks, today, 1, true);
    assert.deepEqual(follow.map(op => [op.id, op.kind === 'task.move' ? op.to.do_date : op.kind === 'task.set' && op.group === 'due' && op.value.due_date]),
      plan.changes.map(change => [change.id, change.date]));
    const unlinks = keepBaseDateOps(plan.rows, plan.direct, 1);
    assert.deepEqual(unlinks.map(op => op.kind === 'task.set' && op.group === 'extra' && op.value.own_values), [
      { place: '시험장', due_base: link('practical', -1) }, { base: link('practical', -2) },
    ]);
    assert.deepEqual(linkRuleOps([...ops, ...unlinks], tasks, today, 1, true), []);
    const extra = row('new', '2026-12-20', { base: link('written', 0) });
    assert.notEqual(baseDateChoice([...tasks, extra], ops).membership, plan.membership);
  });
}

test('하루와 날짜 빼기만 허용하고 시간만 바꾸거나 연결이 없으면 선택을 묻지 않는다', () => {
  for (const unit of ['week', 'month', 'year'] as const) {
    const op = move('2026-12-14');
    op.to.do_unit = unit;
    assert.throws(() => baseDateChoice(tasks, [op]), /하루/);
  }
  const time = move('2026-12-20');
  time.to.do_time = '11:00';
  assert.equal(baseDateChoice(tasks, [time]).followers.length, 0);
  assert.equal(baseDateChoice(tasks.slice(0, 2), [move(null)]).followers.length, 0);
});

test('메모리 서버가 확인한 날짜 빼기와 그대로 두기를 firstOpId 한 번으로 되돌린다', async () => {
  const owner = '00000000-0000-4000-8000-000000000012';
  const at = Date.parse(today + 'T00:00Z');
  const server = new TuMemoryBackend([owner], () => at);
  const store = await createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, now: () => at,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    tabs: {}, storage: { getItem: () => null, setItem() {}, removeItem() {} }, transport: async req => server.handle(owner, req) });
  try {
    const folder = newFolderId(), base = newTaskId(), direct = newTaskId(), indirect = newTaskId();
    await store.commitOps([{id:folder,opId:newOpId(),at,kind:'folder.put',row:{title:'컴활',sort_key:'A'}}]);
    for (const [id, title, sort_key, day] of [[base, '필기', 'A', '2026-12-20'], [direct, '수험표', 'B', '2026-12-18'], [indirect, '출력', 'C', '2026-12-17']])
      await store.putTask(id, { title, sort_key, do_unit: 'day', do_date: day, do_time: null, parent_id: null, folder_id: folder });
    const extras = (id: string, own_values: TuTask['own_values']): TuOp => ({ id, opId: newOpId(), at, kind: 'task.set',
      base: store.getTask(id)!.seq, group: 'extra', value: { own_values } });
    await store.commitOps([extras(base, { milestone: true }), extras(direct, { base: link(base, -2) }), extras(indirect, { base: link(direct, -1) })]);
    await store.retrySync();
    const ops = transferTasks(store, [base], { when: { do_unit: 'none', do_date: null } }, 'move', today);
    const plan = baseDateChoice(store.getTasks(), ops);
    ops.push(...keepBaseDateOps(plan.rows, plan.direct));
    let sent = '';
    await store.commitOps(ops, undefined, { dateGuard: { rows: plan.rows, queued: id => { sent = id; } } });
    await store.retrySync();
    assert.deepEqual(store.getDateReceipt?.(sent), { changed: [base, direct], conflicts: [], rejected: [] });
    assert.deepEqual([base, direct, indirect].map(id => store.getTask(id)!.do_date), [null, '2026-12-18', '2026-12-17']);
    assert.equal(store.getTask(direct)!.own_values, null);
    let undone = '';
    await store.undo({ firstOpId: ops[0].opId }, id => { undone = id; });
    await store.retrySync();
    assert.ok(store.getDateReceipt?.(undone)?.changed.length);
    assert.deepEqual([base, direct, indirect].map(id => store.getTask(id)!.do_date), ['2026-12-20', '2026-12-18', '2026-12-17']);
    assert.deepEqual(store.getTask(direct)!.own_values, { base: link(base, -2) });
  } finally { store.close(); }
});
