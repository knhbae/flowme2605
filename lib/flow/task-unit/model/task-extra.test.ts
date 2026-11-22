import test from 'node:test';
import assert from 'node:assert/strict';
import { newBatchId, newCmdId, newOpId, newTaskId } from './ids';
import { isExtraValues, nextExtra, readExtra, TU_EXTRA_LIMIT } from './task-extra';
import { isTuOp } from './wire';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { TuMemoryBackend } from '../server/memory-backend';

const today = '2028-02-29';
function testStore() {
  return createTuStore({ owner: 'synthetic-extra', database: memoryDatabase({ durable: true }), autoSync: false, now: () => Date.parse(today + 'T12:00:00Z'),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} }, tabs: {} });
}
const setOp = (id: string, base: number, own_values: unknown) => ({ kind: 'task.set', group: 'extra', id, base, opId: newOpId(), at: 1000, value: { own_values } });

test('extra values: known keys, text of 1~500 characters, or null', () => {
  assert.equal(isExtraValues(null), true);
  assert.equal(isExtraValues({ place: '회사 3층 회의실', cost: '3만 원', supplies: '노트북', duration: '30분' }), true);
  for (const bad of [{ room: 'x' }, { place: '' }, { place: 'x'.repeat(TU_EXTRA_LIMIT + 1) }, { cost: 3 }, [], 'x', { place: 'a\0b' }])
    assert.equal(isExtraValues(bad), false, JSON.stringify(bad).slice(0, 40));
  assert.deepEqual(readExtra({ place: '집', other: 1, cost: '' }), { place: '집' }, 'unknown or empty values are ignored when reading');
  assert.deepEqual(readExtra(null), {});
  assert.deepEqual(nextExtra({ place: '집' }, 'cost', '  2만 원 \n'), { place: '집', cost: '2만 원' });
  assert.deepEqual(nextExtra({ place: '집', cost: '2만 원' }, 'cost', '   '), { place: '집' }, 'empty removes the key');
  assert.equal(nextExtra({ place: '집' }, 'place', ''), null, 'nothing left is null');
});

test('task.set extra is a valid op only with a valid value', () => {
  const id = newTaskId();
  assert.equal(isTuOp(setOp(id, 1, { place: '집' })), true);
  assert.equal(isTuOp(setOp(id, 1, null)), true);
  assert.equal(isTuOp(setOp(id, 1, { room: '집' })), false);
  assert.equal(isTuOp({ ...setOp(id, 1, { place: '집' }), value: { own_values: { place: '집' }, title: 'x' } }), false, 'only own_values');
});

test('the device store writes own_values through the extra group, and one undo restores it', async () => {
  const store = await testStore();
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '주간 보고서', sort_key: 'A', do_unit: 'day', do_date: today });
    const op = setOp(id, store.getTask(id)!.seq, nextExtra(null, 'place', '회사 3층 회의실'));
    await store.commitOps([op as never]);
    assert.deepEqual(store.getTask(id)!.own_values, { place: '회사 3층 회의실' });
    assert.equal(store.getTask(id)!.title, '주간 보고서', 'other fields untouched');
    await store.undo({ firstOpId: op.opId });
    assert.equal(readExtra(store.getTask(id)!.own_values).place, undefined);
  } finally { store.close(); }
});

test('the local server applies and returns own_values; other groups keep it', () => {
  const actor = 'extra-fixture', server = new TuMemoryBackend([actor]);
  const id = newTaskId();
  const send = (ops: unknown[]) => server.handle(actor, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, deviceId: 'device-a', batchId: newBatchId(),
    commands: [{ cmdId: newCmdId(), ops }] } } as never) as { ok: boolean; value?: { results: { result: string }[]; changed?: { tasks?: { id: string; seq: number; own_values: unknown; title: string }[] } } };
  const put = send([{ kind: 'task.put', id, opId: newOpId(), at: 1000, row: { do_unit: 'none', title: '장보기', sort_key: 'K' } }]);
  assert.ok(put.ok);
  const seq = put.value!.changed!.tasks!.find(t => t.id === id)!.seq;
  const set = send([setOp(id, seq, { supplies: '장바구니', duration: '40분' })]);
  assert.ok(set.ok); assert.equal(set.value!.results[0].result, 'applied');
  const after = set.value!.changed!.tasks!.find(t => t.id === id)!;
  assert.deepEqual(after.own_values, { supplies: '장바구니', duration: '40분' });
  const title = send([{ kind: 'task.set', group: 'title', id, base: after.seq, opId: newOpId(), at: 2000, value: { title: '장보기 (마트)' } }]);
  const row = title.value!.changed!.tasks!.find(t => t.id === id)!;
  assert.deepEqual([row.title, row.own_values], ['장보기 (마트)', { supplies: '장바구니', duration: '40분' }], 'a title change keeps own_values');
  const bad = send([setOp(id, row.seq, { room: 'x' })]);
  assert.ok(!bad.ok || bad.value!.results[0].result === 'rejected', 'an unknown key is refused');
});
