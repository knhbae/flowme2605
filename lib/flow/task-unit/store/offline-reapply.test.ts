import assert from 'node:assert/strict';
import test from 'node:test';
import { newCmdId, newDeviceId, newOpId, newSeriesId, newTaskId } from '../model/ids';
import { laterDecide } from '../model/op-registry';
import { seriesOps } from '../model/anchor-series';
import { readOngoing } from '../model/ongoing-read';
import { eventMarker } from '../model/event-read';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import { localOp, putValue } from './memory-store';
import { enqueue } from './outbox';

// Keep this file free of the memory server: it registers all three decisions on import.
test('cold offline open rolls back a held date without losing pending ongoing, event or series rows', async () => {
  const database = memoryDatabase({durable: true});
  const at = Date.parse('2026-12-12T03:00:00Z'), today = '2026-12-12', prior = '2026-12-10';
  const running = newTaskId(), event = newTaskId(), series = newSeriesId();
  const head = (id: string) => ({id, at, opId: newOpId(), base: 0});
  await database.change('local', s => {
    Object.assign(s.meta, {deviceId: newDeviceId(), epoch: 1, state: 'moved'});
    for (const id of [running, event]) {
      const row = localOp(s, {kind: 'task.put', id, at, opId: newOpId(),
        row: {title: '기기 보관', do_unit: 'day', do_date: prior, sort_key: 'K'}}, at).row!;
      putValue(s, 'task', id, row, false);
      putValue(s, 'task', id, {...row, do_date: today, ext: id === event ? {event: {v: 1}} :
        {ongoing: {mode: 'active', started_on: prior, active_since: today}}}, true);
    }
    const cmdId = newCmdId();
    s.held.set(cmdId, {cmdId, key: ++s.meta.serial, heldAt: at, reason: 'today',
      ops: [running, event].map(id => ({...head(id), kind: 'task.move', today, sort_key: 'K',
        to: {do_unit: 'day', do_date: today, do_time: null}}))});
    enqueue(s, [{...head(running), kind: 'task.ongoing', action: 'start', today}], at);
    enqueue(s, [{...head(event), kind: 'task.kind', action: 'set', to: 'event'}], at);
    enqueue(s, [{...head(series), kind: 'series.put', row: {
      folder_id: null, anchor_task_id: event, anchor_title: '기준', start_unit: 'day', start_offset: 1,
      end_count: null, until_offset: null, projection_id: null, origin: null, ext: {},
      definition: {title: '기준 다음 날', rule: {freq: 'daily'}},
    }}], at);
  });
  assert(!laterDecide('task.ongoing') && !laterDecide('task.kind') && !seriesOps());
  const store = await createTuStore({owner: 'cold-open-synthetic', database, tabs: {}, autoSync: false,
    online: () => false, now: () => at, transport: async () => {throw Error('offline');}});
  try {
    assert.equal(store.getTask(running)?.do_date, prior);
    assert.equal(store.getTask(event)?.do_date, prior);
    assert.deepEqual([readOngoing(store.getTask(running)!.ext)?.mode, eventMarker(store.getTask(event)!.ext)?.v,
      store.getAnchorSeries?.()[0]?.id], ['active', 1, series]);
    assert.equal((await database.read()).outbox.size, 3);
  } finally {store.close();}
});
