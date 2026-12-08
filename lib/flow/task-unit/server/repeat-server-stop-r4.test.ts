// 반복 지울지 멈출지 r4 (12/8, Codex r3 closure): the records are looked for wherever the delete reaches. A task's delete
// reaches it and every task under it at any depth, by the parent links as they are now (휴지통 비우기 takes them all), so a
// Flow plan's trash (빼기, a step made a repeat again) and 휴지통 비우기 read the records there (repeat/stop-day taskTree).
// Codex's repros (codex-closure-r3/scope.cjs omit · depth · old-depth) as tests; synthetic rows only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { detachTask } from '../actions/commands';
import type { FlowStepV14 } from '../flow/types';
import { newBatchId, newCmdId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuRows, TuTask } from '../model/types';
import { taskTree } from '../repeat/stop-day';
import { memoryFlow } from './flow-handler';
import { planFlow } from './flow-plan';
import { TuMemoryBackend } from './memory-backend';

const TODAY = '2026-12-08', NOON = Date.parse('2026-12-08T12:00:00+09:00'), DAY = 86400000;
type Internals = { accounts: Map<string, { tasks: Map<string, TuTask>; seq: number }> };
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}) => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });

/** As scope.cjs: one author publishes, `owner` imports with no 기준 날 yet; the same device writes everything. */
function scenario(steps: object[]) {
  const author = 'owner-author', owner = 'owner-taker', device = 'device-' + randomUUID();
  const clock = { now: NOON };
  const db = new TuMemoryBackend([author, owner], () => clock.now);
  const raw = (who: string, ops: object[]) => {
    const r = db.handle(who, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: device,
      commands: [{ cmdId: newCmdId(), ops: ops.map(o => ({ at: clock.now, opId: newOpId(), ...o })) as TuOp[] }] } });
    assert.ok(r.ok, JSON.stringify(r));
    return (r.value as { results: { result: string }[] }).results.map(x => x.result);
  };
  const call = (who: string, body: object) => memoryFlow(db, who, { requestId: randomUUID(), epoch: 1, ...body }, clock.now);
  const rows = (): TuRows => { const r = db.handle(owner, { kind: 'pull', cursor: 0, max: 5000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const folderId = 'folder-' + randomUUID();
  raw(author, [{ kind: 'folder.put', id: folderId, row: { title: '원본', sort_key: 'V' } }]);
  const draft = call(author, { kind: 'draft.create', folderId, draft: { title: '기록 확인', summary: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', authorLabel: '', steps } });
  call(author, { kind: 'flow.publish', flowId: draft.flowId, base: draft.flows[0].seq, confirmed: true });
  const item = call(owner, { kind: 'import.create', flowId: draft.flowId, versionId: draft.versionId, folderName: '가져온 폴더', today: TODAY,
    choice: { anchor: null, selected: steps.map(s => (s as { id: string }).id), past: {} } }).imports[0];
  const anchorRequest = (date: string, extra: object = {}) =>
    ({ kind: 'import.anchor', importId: item.id, base: db.flowSnapshot(owner).imports.find(i => i.id === item.id)!.seq, anchor: date, today: TODAY, ...extra });
  const anchor = (date: string, extra: object = {}) => call(owner, anchorRequest(date, extra));
  const records = (tid: string) => assert.deepEqual(raw(owner, [
    { kind: 'note.put', target: 'task', id: tid, day: TODAY, expected: null, values: { note: '보존 ' + tid } },
    { kind: 'block.put', target: 'task', targetId: tid, id: 'block-' + randomUUID(), day: TODAY, start: 540, minutes: 15 }]), ['applied', 'applied']);
  const status = (tid: string, r = rows(), t = r.tasks.find(x => x.id === tid)) => ({
    row: t ? (t.deleted_at ? 'trash' : 'live') : 'gone',
    notes: (r.recordNotes ?? []).filter(n => !n.deleted_at && n.target_id === tid).length,
    blocks: (r.timeBlocks ?? []).filter(b => !b.deleted_at && b.target_id === tid).length,
  });
  const purge = (days: number) => { clock.now = NOON + days * DAY; return raw(owner, [{ kind: 'trash.purge', id: 'account' }])[0]; };
  return { db, owner, clock, raw, rows, anchor, anchorRequest, records, status, purge };
}
const WITH_TWO = [step('first', '원래 단계', { subchecks: [{ id: 'sub-one', title: '기록한 하위' }, { id: 'sub-two', title: '빈 하위' }] }), step('other', '다른 단계')];

test('P0-1: 빼기 takes the step out of the plan, never a record: a task whose tree holds one stays (planned with the records read or not); the rest goes; 31 days on too', () => {
  for (const read of [true, false]) {
    const s = scenario(WITH_TWO);
    const first = s.rows().tasks.find(t => t.title === '원래 단계')!;
    const kept = s.rows().tasks.find(t => t.title === '기록한 하위')!, empty = s.rows().tasks.find(t => t.title === '빈 하위')!;
    s.records(kept.id);
    if (read) s.anchor('2026-12-07', { past: { first: { action: 'omit' } } });
    else {
      // A plan read without recordHolders (tu_flow_read_v1) sends all three to the trash; the server's write keeps the two.
      const snap = s.db.flowSnapshot(s.owner);
      delete snap.recordHolders;
      const request = { ...s.anchorRequest('2026-12-07', { past: { first: { action: 'omit' } } }), requestId: randomUUID(), epoch: 1 } as never;
      const p = planFlow(snap, request, null, s.clock.now);
      assert.equal(p.rows.tasks.filter(t => t.delete_batch === 'flow-omit-' + first.id).length, 3, 'this plan trashes the step\'s tree');
      s.db.commitFlow(s.owner, p, randomUUID(), 'c'.repeat(64), 'import.anchor');
    }
    const label = read ? 'plan read the records' : 'plan without recordHolders';
    assert.deepEqual([s.status(first.id).row, s.status(kept.id).row, s.status(empty.id).row], ['live', 'live', 'trash'], label);
    assert.equal(s.purge(31), 'applied');
    assert.deepEqual(s.status(kept.id), { row: 'live', notes: 1, blocks: 1 }, label);
    assert.deepEqual([s.status(first.id).row, s.status(empty.id).row], ['live', 'gone'], label);
  }
});

test('P0-1: 빼기 reaches the step\'s tasks by the parent links as they are now: one taken out of it (따로 떼어 내기) is not touched', () => {
  const s = scenario(WITH_TWO);
  const first = s.rows().tasks.find(t => t.title === '원래 단계')!, child = s.rows().tasks.find(t => t.title === '기록한 하위')!;
  const context = { getTask: (id: string) => s.rows().tasks.find(t => t.id === id), getTasks: () => s.rows().tasks, getFolders: () => s.rows().folders, deviceId: 'device-x' };
  const ops = detachTask(context as never, child, TODAY);
  assert.ok(ops.length);
  assert.ok(s.raw(s.owner, ops).every(r => r === 'applied' || r === 'noop'));
  assert.equal(s.rows().tasks.find(t => t.id === child.id)!.parent_id, null, 'on its own now');
  s.records(child.id);
  s.anchor('2026-12-07', { past: { first: { action: 'omit' } } });
  const detached = s.rows().tasks.find(t => t.id === child.id)!;
  assert.deepEqual([detached.deleted_at, detached.delete_batch], [null, null], 'not in the 빼기 batch');
  assert.equal(s.status(first.id).row, 'trash', 'the step itself (no record now under it) goes');
  s.purge(31);
  assert.deepEqual(s.status(child.id), { row: 'live', notes: 1, blocks: 1 });
});

const WEEKLY = [step('weekly', '화요일 독서', { repeat: { rule: { freq: 'weekly', weekdays: [2] }, count: null, untilOffset: 0 }, subchecks: [{ id: 'sub-one', title: '준비' }] })];

test('P0-2: a record two levels down keeps the step\'s task from becoming a repeat; 31 days on it is there', () => {
  const s = scenario(WEEKLY);
  const root = s.rows().tasks.find(t => t.title === '화요일 독서')!, child = s.rows().tasks.find(t => t.parent_id === root.id)!, grand = 'task-' + randomUUID();
  assert.deepEqual(s.raw(s.owner, [{ kind: 'task.put', id: grand, row: { title: '하위의 하위', sort_key: 'V', do_unit: 'none', parent_id: child.id } }]), ['applied']);
  s.records(grand);
  assert.deepEqual(taskTree(root.id, s.rows().tasks), [root.id, child.id, grand]);
  s.anchor(TODAY);
  assert.deepEqual([s.status(root.id).row, s.status(child.id).row], ['live', 'live'], 'not made a repeat');
  assert.equal(s.rows().repeats?.filter(r => !r.deleted_at).length ?? 0, 0);
  s.purge(31);
  assert.deepEqual(s.status(grand), { row: 'live', notes: 1, blocks: 1 });
});

test('P0-2: a step an older server made a repeat with a record two levels down comes back whole when 휴지통 비우기 reaches it', () => {
  const s = scenario(WEEKLY);
  const root = s.rows().tasks.find(t => t.title === '화요일 독서')!, child = s.rows().tasks.find(t => t.parent_id === root.id)!, grand = 'task-' + randomUUID();
  s.raw(s.owner, [{ kind: 'task.put', id: grand, row: { title: '이전 서버에 저장된 하위의 하위', sort_key: 'V', do_unit: 'none', parent_id: child.id } }]);
  s.records(grand);
  // As r2/r3 left it: the step's task and its sub-task in the promote batch, the grandchild live under them.
  const a = (s.db as unknown as Internals).accounts.get(s.owner)!, stamp = new Date(NOON).toISOString();
  for (const id of [root.id, child.id]) a.tasks.set(id, { ...a.tasks.get(id)!, deleted_at: stamp, delete_batch: 'flow-promote-' + root.id, seq: ++a.seq });
  assert.equal(s.purge(30), 'noop');
  assert.equal(s.purge(31), 'applied');
  assert.deepEqual([s.status(root.id).row, s.status(child.id).row], ['live', 'live']);
  assert.deepEqual(s.status(grand), { row: 'live', notes: 1, blocks: 1 });
  assert.equal(s.purge(31), 'noop');
});
