import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import { transferTasks } from '../../../lib/flow/task-unit/actions/commands';
import { newOpId, newTaskId, newFolderId } from '../../../lib/flow/task-unit/model/ids';
import type { TuRequest } from '../../../lib/flow/task-unit/model/wire';
import type { TuOp } from '../../../lib/flow/task-unit/model/ops';
import { TuMemoryBackend } from '../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../lib/flow/task-unit/store/idb';
import { submitI3 } from './i3-command';

const today = '2026-12-13', monday = '2026-12-14', owner = 'i3-synthetic';
const when = {do_unit: 'week' as const, do_date: monday, do_time: null};
const foreign = {do_unit: 'day' as const, do_date: '2026-12-19', do_time: null};
const now = Date.parse(today + 'T04:00Z');
async function devices(t: TestContext) {
  const db = new TuMemoryBackend([owner], () => now);
  const opened = db.handle(owner, {kind:'open'});
  assert(opened.ok);
  const sent: TuOp[][] = [];
  const hook: { apply?: (r: Extract<TuRequest, {kind:'apply'}>) => Promise<unknown> } = {};
  const device = async (main: boolean) => {
    const store = await createTuStore({
      owner, open: opened.value as never, database: memoryDatabase({durable: true}), tabs: {},
      now: () => now, autoSync: false, wait: async () => {}, timeBlocksWrite: true,
      storage: {getItem: () => null, setItem() {}, removeItem() {}},
      transport: async r => {
        if (main && r.kind === 'apply') {
          sent.push(...r.batch.commands.map(c => c.ops));
          const reply = await hook.apply?.(r);
          if (reply) return reply;
        }
        return db.handle(owner,r);
      },
    });
    t.after(() => store.close());
    return store;
  };
  const a = await device(true), b = await device(false);
  const folder = newFolderId(), ids = [newTaskId(),newTaskId()];
  await a.putFolder(folder, '여행', 'A');
  for (const [i, id] of ids.entries()) await a.putTask(id, {
    title: i ? '숙소' : '항공권', folder_id: folder, sort_key: i ? 'B' : 'A', do_unit:'none',
    due_date: i ? '2026-12-18' : null,
  });
  await a.flush();
  await b.flush();
  sent.length = 0;
  const notices: {text:string;undo?:()=>void;error?:boolean}[] = [];
  const noticesOf = () => notices.at(-1)!;
  const req = () => ({
    rows: ids.map(id => a.getTask(id)!), ops: transferTasks(a, ids, {when}, 'move', today),
    text: '두 건 저장', notice: (m: typeof notices[number]) => notices.push(m),
  });
  return {a,b,ids,folder,req,notices,noticesOf,sent,hook};
}

test('I3 one command, deadline retained, undo by firstOpId ignores a later unrelated edit and runs only once', async t => {
  const {a,ids,req,notices,noticesOf,sent} = await devices(t);
  assert(await submitI3(a,req()));
  assert.equal(notices.length,0);
  await a.flush();
  assert.equal(sent.length,1);
  assert.equal(sent[0].length,2);
  assert.equal(a.getTask(ids[1])!.due_date,'2026-12-18');
  assert.equal(noticesOf().text,'두 건 저장');
  const undo = noticesOf().undo!;
  const id = newTaskId();
  await a.putTask(id, {title:'딴 일', sort_key:'Z',do_unit:'none'});
  undo(); undo(); await nextTick(); await a.flush();
  assert.equal(noticesOf().text,'되돌렸어요.');
  assert.deepEqual(ids.map(k => a.getTask(k)!.do_date), [null,null]);
  assert.equal(a.getTask(id)!.deleted_at,null);
  assert.equal(sent.length,3);
  assert.equal(sent.at(-1)!.length,2);
});

test('I3 the five seconds start at confirmation and an expired undo sends nothing', async t => {
  const {a,req,noticesOf,sent} = await devices(t);
  t.mock.timers.enable({apis:['Date'],now});
  await submitI3(a,req()); t.mock.timers.tick(9000);
  await a.flush();
  assert(noticesOf().undo);
  t.mock.timers.tick(5001);
  noticesOf().undo!(); await nextTick(); await a.flush();
  assert.equal(sent.length,1);
});

test('I3 refuses stale display or changed links and checks the expanded command size before writing', async t => {
  const {a,req,noticesOf,sent} = await devices(t);
  const r = req();
  for (const diff of [{seq:99}, {status:'done' as const}, {do_date:today}, {folder_id:null}, {own_values:{milestone:true}}]) {
    assert.equal(await submitI3(a,{...r,rows:[{...r.rows[0], ...diff},r.rows[1]]}),false);
    assert.match(noticesOf().text,/바뀐/);
  }
  assert.equal(await submitI3(a,{...r,validate:()=>false}),false);
  assert.equal(await submitI3(a,{...r,ops:Array.from({length:501},()=>({...r.ops[0],opId:newOpId()}))}),false);
  assert.match(noticesOf().text,/더 적/);
  await a.flush(); assert.equal(sent.length,0);
});

test('I3 queued 503 waits for reconnect, a subsequent 400 restores only this command', async t => {
  const {a,ids,req,noticesOf,hook} = await devices(t);
  hook.apply = async () => ({ok:false,reason:'unavailable'});
  await submitI3(a,req()); await a.flush();
  assert.match(noticesOf().text,/연결/);
  assert.equal(a.getTask(ids[0])!.do_date,monday);
  assert.equal(noticesOf().undo,undefined);
  const id = newTaskId();
  await a.putTask(id,{title:'다른 줄',do_unit:'none',sort_key:'T'});
  hook.apply = async r => r.batch.commands[0].ops[0].kind === 'task.move' ? {ok:false,reason:'invalid'} : null;
  await a.retrySync();
  assert.equal(noticesOf().error,true);
  assert.match(noticesOf().text,/항공권.*숙소/);
  assert.deepEqual(ids.map(k => a.getTask(k)!.do_date), [null,null]);
  assert.equal(a.getTask(id)?.title,'다른 줄');
  assert.equal(a.getHeld().length,0);
});

test('I3 rechecks on reconnect, skips a remotely deleted first row and undoes just the accepted row', async t => {
  const {a,b,ids,req,noticesOf,hook,sent} = await devices(t);
  hook.apply = async () => ({ok:false,reason:'unavailable'});
  await submitI3(a,req()); await a.flush();
  await b.deleteTasks([ids[0]]); await b.flush();
  delete hook.apply;
  await a.retrySync();
  assert(a.getTask(ids[0])!.deleted_at);
  assert.deepEqual(sent.at(-1)!.map(o=>o.id), [ids[1]]);
  assert.match(noticesOf().text,/항공권/);
  assert.equal(a.getTask(ids[1])!.do_date,monday);
  noticesOf().undo!(); await nextTick(); await a.flush(); await b.flush();
  assert(b.getTask(ids[0])!.deleted_at);
  assert.equal(b.getTask(ids[1])!.do_date,null);
});

for (const undo of [false,true]) test('I3 concurrent partial date conflict restores kept value on ' + (undo?'undo':'move'), async t => {
  const {a,b,ids,req,noticesOf,hook} = await devices(t);
  if (undo) {await submitI3(a,req()); await a.flush();await b.flush();}
  hook.apply = async () => {
    delete hook.apply;
    await b.moveTask(ids[0],foreign,'A',today);await b.flush();
  };
  if (undo) { noticesOf().undo!(); await nextTick(); }
  else await submitI3(a,req());
  await a.flush();await b.flush();
  assert.match(noticesOf().text,/일부.*항공권/);
  assert.equal(noticesOf().error,true);
  assert.equal(a.getTask(ids[0])!.do_date,foreign.do_date);
  assert.equal(a.getTask(ids[1])!.do_date,undo?null:monday);
  assert.equal(a.getConflicts().length,1);
  if (!undo) {
    noticesOf().undo!(); await nextTick(); await a.flush();
    assert.deepEqual(ids.map(k=>a.getTask(k)!.do_date),[foreign.do_date,null]);
  }
});

for (const undo of [false,true]) test('I3 deletion between final pull and memory apply: ' + (undo?'undo':'move'), async t => {
  const {a,b,ids,req,noticesOf,hook} = await devices(t);
  if (undo) {await submitI3(a,req()); await a.flush(); await b.flush();}
  hook.apply = async () => {
    delete hook.apply;
    await b.deleteTasks([ids[0]]); await b.flush();
  };
  if (undo) { noticesOf().undo!(); await nextTick(); }
  else await submitI3(a,req());
  await a.flush();await b.flush();
  assert.match(noticesOf().text,/항공권/);
  assert(a.getTask(ids[0])!.deleted_at);
  assert(b.getTask(ids[0])!.deleted_at);
  assert.equal(a.getTask(ids[1])!.do_date,undo?null:monday);
});

test('I3 undo 503 waits and a rejected inverse never reports success or removes an applied date', async t => {
  const {a,ids,req,noticesOf,hook} = await devices(t);
  await submitI3(a,req()); await a.flush();
  hook.apply = async () => ({ok:false,reason:'unavailable'});
  noticesOf().undo!(); await nextTick(); await a.flush();
  assert.match(noticesOf().text,/연결/);
  hook.apply = async () => ({ok:false,reason:'invalid'});
  await a.retrySync();
  assert.match(noticesOf().text,/되돌리지 못/);
  assert.deepEqual(ids.map(k=>a.getTask(k)!.do_date),[monday,monday]);
});
