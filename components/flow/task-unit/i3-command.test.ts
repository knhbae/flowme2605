import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import { transferTasks } from '../../../lib/flow/task-unit/actions/commands';
import { newTimeBlockId, newOpId, newTaskId, newFolderId } from '../../../lib/flow/task-unit/model/ids';
import type { TuRequest } from '../../../lib/flow/task-unit/model/wire';
import type { TuOp } from '../../../lib/flow/task-unit/model/ops';
import { TuMemoryBackend } from '../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../lib/flow/task-unit/store/idb';
import { overdueMoveOps } from '../../../lib/flow/task-unit/compute/overdue';
import { submitI3, undoDates } from './i3-command';
import { SNACK_EVENT } from './today/preview-context';
import { undoLast } from './today/undo-last';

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
    text: '두 건 저장', notice: (m: typeof notices[number]) => { notices.push(m); return false; },
  });
  return {a,b,ids,folder,req,notices,noticesOf,sent,hook,db};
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

async function mondayBlock(t: TestContext) {
  const world = await devices(t);
  const {a,b,ids,sent,req} = world;
  const [task,week] = ids;
  const sunday = {do_unit:'day' as const,do_date:today,do_time:'10:00'};
  await a.moveTask(task,sunday,'A',today);
  await a.moveTask(week,{...when,do_date:'2026-12-07'},'B',today);
  const slot = {kind:'block.put' as const, id:newTimeBlockId(), opId:newOpId(), at:now, target:'task' as const,
    targetId:task, day:today, start:720, minutes:60};
  await a.commitOps([slot]);
  await a.flush(); await b.flush();
  const rows=ids.map(id=>a.getTask(id)!);
  const ops=rows.flatMap(row=>overdueMoveOps(row,row.id===week?when:{...sunday, do_date:monday},monday,a.getTimeBlocks?.()));
  assert.deepEqual(ops.map(op=>op.kind),['task.move','block.delete','task.move']);
  sent.length=0;
  return {...world,task,week,slot,sunday,save:()=>submitI3(a,{...req(),rows,ops})};
}

test('I3 Monday conflict with block: only the applied week can be undone after partial apply', async t=>{
  const {a,b,task,week,sunday,save,sent,hook,noticesOf}=await mondayBlock(t);
  hook.apply=async()=>{
    delete hook.apply;
    await b.moveTask(task,{...sunday,do_time:'11:00'},'A',today);await b.flush();
  };
  await save(); await a.flush();
  assert.deepEqual(sent.map(ops=>ops.map(op=>op.kind)),[['task.move','task.move']]);
  assert.equal(a.getTimeBlocks?.()[0].deleted_at,null);
  assert.deepEqual(a.peekUndo?.()?.ids,[week]);
  assert.match(noticesOf().text,/일부.*항공권/);
  noticesOf().undo!(); await nextTick(); await a.flush();
  assert.deepEqual(sent[1].map(op=>op.id),[week]);
  assert.equal(a.getTask(week)?.do_date,'2026-12-07');
  assert.equal(a.getTask(task)?.do_time?.slice(0,5),'11:00');
  assert.equal(noticesOf().text,'되돌렸어요.');
});

test('I3 Monday move and inverse wait for separate based block receipts',async t=>{
  const {a,save,sent,notices,noticesOf,hook}=await mondayBlock(t);
  hook.apply=async r=>{
    if(r.batch.commands[0].ops[0].kind==='block.delete')assert.equal(notices.length,0);
  };
  await save(); await a.flush();
  assert.deepEqual(sent.map(ops=>ops.map(op=>op.kind)),[['task.move','task.move'],['block.delete']]);
  const base={day:today,start:720,minutes:60};
  assert.deepEqual(sent[1][0].kind==='block.delete' && sent[1][0].base,base);
  assert.ok(noticesOf().undo);
  noticesOf().undo!(); await nextTick(); await a.flush();
  assert.deepEqual(sent.slice(2).map(ops=>ops.map(op=>op.kind)),[['task.move','task.move'],['block.put']]);
  assert.deepEqual(sent[3][0].kind==='block.put' && sent[3][0].base,base);
  assert.equal(a.getTimeBlocks?.()[0]?.deleted_at,null);
  assert.equal(noticesOf().text,'되돌렸어요.');
});

for(const late of [false,true])test('I3 resized block survives '+(late?'after':'before')+' final read and has no inverse',async t=>{
  const {a,b,save,sent,slot,hook,noticesOf}=await mondayBlock(t);
  const resize=async()=>{
    await b.commitOps([{...slot,opId:newOpId(),minutes:90}]);await b.flush();
  };
  if(late) hook.apply=async r=>{
    if(r.batch.commands[0].ops[0].kind==='block.delete'){delete hook.apply;await resize();}
  };
  else await resize();
  await save();await a.flush();await a.flush();
  assert.equal(sent.some(ops=>ops.some(op=>op.kind==='block.delete')),late);
  assert.equal(a.getTimeBlocks?.()[0]?.minutes,90);
  assert.equal(noticesOf().error,true);
  assert.ok(!a.peekUndo?.()?.ids.includes(slot.id));
  noticesOf().undo!();await nextTick();await a.flush();
  assert.equal(sent.flat().some(op=>op.kind==='block.put'),false);
  assert.equal(a.getTimeBlocks?.()[0]?.minutes,90);
});

for (const late of [false, true]) test('I3 Monday undo: full timetable ' + (late ? 'at restore' : 'before send') + ' fails the entire gesture', async t => {
  const {a,b,task,week,slot,save,sent,hook,noticesOf} = await mondayBlock(t);
  await save(); await a.flush(); await b.flush();
  const fill = async () => {
    await b.commitOps([480,540,600,660].map(start=>({...slot,id:newTimeBlockId(),opId:newOpId(),start})));
    await b.flush();
  };
  if (late) hook.apply = async r => {
    if (r.batch.commands[0].ops[0].kind === 'block.put') {delete hook.apply;await fill();}
  };
  else await fill();
  noticesOf().undo!(); await nextTick(); await a.flush(); await b.flush();
  assert.equal(noticesOf().error,true);
  assert.match(noticesOf().text,/^되돌리지 못했어요.*항공권.*숙소/);
  assert.equal(noticesOf().undo,undefined);
  assert.equal(sent.length,late?4:2);
  assert(b.getTimeBlocks?.().find(x=>x.id===slot.id)?.deleted_at);
  if (!late) assert.deepEqual([task,week].map(id=>b.getTask(id)?.do_date),[monday,monday]);
});

for (const shortcut of [false, true]) test('I3 ' + (shortcut ? 'Ctrl+Z' : 'menu') + ' reports a late block refusal only after the final receipt', async t => {
  const {a,b,slot,save,hook,task,week} = await mondayBlock(t);
  await save(); await a.flush(); await b.flush();
  const messages: string[] = [], events = new EventTarget();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {configurable:true, value:events});
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window'); });
  events.addEventListener(SNACK_EVENT, e => messages.push((e as CustomEvent).detail.text));
  hook.apply = async r => {
    if (r.batch.commands[0].ops[0].kind !== 'block.put') return;
    delete hook.apply;
    assert.deepEqual(messages, []);
    await b.commitOps([480,540,600,660].map(start => ({...slot,id:newTimeBlockId(),opId:newOpId(),start})));
    await b.flush();
  };
  await undoLast(a, shortcut);
  assert.deepEqual(messages, []);
  await a.flush(); await b.flush();
  assert.equal(messages.length, 1);
  assert.equal(messages[0], '되돌리지 못했어요 · “숙소”, “항공권”, “시간표” 일부만 되돌렸어요.');
  assert.deepEqual([task,week].map(id=>b.getTask(id)?.do_date), [today,'2026-12-07']);
  assert(b.getTimeBlocks?.().find(x=>x.id===slot.id)?.deleted_at);
});

for (const late of [false, true]) test('I3 Monday undo: peer changes another row ' + (late ? 'after' : 'before') + ' final read', async t => {
  const {a,b,task,week,slot,save,sent,hook,noticesOf} = await mondayBlock(t);
  await save(); await a.flush(); await b.flush();
  const change = async () => {await b.moveTask(week,foreign,'B',monday);await b.flush();};
  if (late) hook.apply = async () => {delete hook.apply;await change();};
  else await change();
  noticesOf().undo!(); await nextTick(); await a.flush(); await b.flush();
  assert.equal(noticesOf().error,true);
  assert.match(noticesOf().text,/숙소/);
  assert.equal(b.getTask(week)?.do_date,foreign.do_date);
  // A stale read cancels all of it. A conflict after the read must not strand
  // the block of a day the server actually moved back.
  assert.equal(b.getTask(task)?.do_date,late?today:monday);
  assert.equal(!!b.getTimeBlocks?.().find(x=>x.id===slot.id)?.deleted_at,!late);
  assert.equal(sent.length,late?4:2);
  if (late) assert.equal(sent[3][0].kind,'block.put');
});

test('I3 Monday undo retains the paired restore after a noop block receipt', async t => {
  const {a,slot,save,hook,db,sent,noticesOf} = await mondayBlock(t);
  hook.apply=async r=>{
    if(r.batch.commands[0].ops[0].kind !== 'block.delete')return;
    delete hook.apply;
    const reply=db.handle(owner,r);
    assert(reply.ok);
    (reply.value as {results:{result:string}[]}).results[0].result='noop';
    return reply;
  };
  await save();await a.flush();
  assert(a.peekUndo?.()?.ids.includes(slot.id));
  noticesOf().undo!();await nextTick();await a.flush();
  assert.equal(sent.at(-1)?.[0].kind,'block.put');
  assert.equal(a.getTimeBlocks?.().find(x=>x.id===slot.id)?.deleted_at,null);
  assert.equal(noticesOf().text,'되돌렸어요.');
});

test('I3 order-only edit after final undo read keeps the peer key and order mark',async t=>{
  const {a,b,ids,req,hook,noticesOf}=await devices(t);
  await submitI3(a,req());await a.flush();await b.flush();
  const id=ids[0];
  hook.apply=async()=>{
    delete hook.apply;
    await b.commitOps([{kind:'task.set',id,group:'order',base:b.getTask(id)!.seq,at:now,opId:newOpId(),value:{sort_key:'Z'}}]);
    await b.flush();
  };
  noticesOf().undo!();await nextTick();await a.flush();
  assert.equal(a.getTask(id)?.do_date,null);
  assert.equal(a.getTask(id)?.sort_key,'Z');
  assert.deepEqual(a.getTask(id)?.groups.order,b.getTask(id)?.groups.order);
});

for(const key of [true,false])test('I3 stale undo via '+(key?'Ctrl+Z':'5s')+' fails without a write and frees the older undo',async t=>{
  const {a,b,ids,req,sent,noticesOf}=await devices(t);
  const older=a.peekUndo?.()?.firstOpId;
  const request=req();
  await submitI3(a,request);await a.flush();await b.flush();
  const last=a.peekUndo?.()!;
  assert.equal(last.guardedDate,true);
  await b.deleteTasks([ids[0]]);await b.flush();await a.flush();
  if(key)await undoDates(a,last.firstOpId!,request);
  else {noticesOf().undo!();await nextTick();}
  await a.flush();
  assert.match(noticesOf().text,/되돌리지 못/);
  assert.equal(noticesOf().error,true);
  assert.equal(sent.length,1);
  assert.equal(a.peekUndo?.()?.firstOpId,older);
});

for (const result of ['revived','noop'] as const) test('I3 '+result+' receipt cannot claim a successful write or retain an inverse',async t=>{
  const {a,req,hook,db,noticesOf}=await devices(t);
  const request=req();
  hook.apply=async r=>{
    const reply=db.handle(owner,r);
    assert(reply.ok);
    for(const answer of (reply.value as {results:{result:string}[]}).results)answer.result=result;
    return reply;
  };
  await submitI3(a,request);await a.flush();
  assert.equal(noticesOf().error,true);
  assert.match(noticesOf().text,result==='revived'?/서버에서 되살아났어요/:/변경이 없어요/);
  assert.equal(noticesOf().undo,undefined);
  assert.equal(a.canUndoCommand({firstOpId:request.ops[0].opId}),false);
});

test('I3 date guard refuses a full extra object before any local or remote write',async t=>{
  const {a,req,ids,sent,noticesOf}=await devices(t);
  const request=req();
  request.ops.push({kind:'task.set',group:'extra',id:ids[0],opId:newOpId(),at:now,
    base:a.getTask(ids[0])!.seq,value:{own_values:{place:'여행지'}}});
  assert.equal(await submitI3(a,request),false);
  await a.flush();
  assert.equal(noticesOf().error,true);
  assert.equal(sent.length,0);
  assert.equal(a.getTask(ids[0])?.own_values,null);
  assert.equal(a.getTask(ids[0])?.do_date,null);
});

test('I3 a refused delayed undo drops only that entry when a newer move overlaps',async t=>{
  const {a,req,ids,noticesOf,sent}=await devices(t);
  const older=a.peekUndo?.()?.firstOpId;
  await submitI3(a,req());await a.flush();
  const undo=noticesOf().undo!;
  await a.moveTask(ids[0],foreign,'A',today);await a.flush();
  const newer=a.peekUndo?.()?.firstOpId;
  undo();await nextTick();await a.flush();
  assert.equal(noticesOf().error,true);
  assert.equal(sent.length,2);
  assert.equal(a.peekUndo?.()?.firstOpId,newer);
  await a.undo();await a.flush();
  assert.equal(a.peekUndo?.()?.firstOpId,older);
});
