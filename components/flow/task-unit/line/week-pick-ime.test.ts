import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { finishFolderInput, registerFolderInput } from './folder-line-input';

const req=createRequire(__filename);
req.extensions['.css']=m=>{m.exports={};};
const {createLineInput,holdLines}=req('./use-line-keys') as typeof import('./use-line-keys');

test('폴더 메뉴는 blur 뒤 마지막 조합 글자를 같은 ID에 저장한다. 로컬 쓰기 실패 시 원문으로 재시도한다',async t=>{
  const css=Object.getOwnPropertyDescriptor(globalThis,'CSS');
  Object.defineProperty(globalThis,'CSS',{configurable:true,value:{supports:()=>true}});
  t.after(()=>{if(css)Object.defineProperty(globalThis,'CSS',css);else Reflect.deleteProperty(globalThis,'CSS');});
  let fail=false;
  const storage=new Map<string,string>();
  const store=await createTuStore({owner:'synthetic-week-ime',tabs:{},autoSync:false,
    open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1},
    database:memoryDatabase({durable:true,beforeComplete:()=>{if(fail)throw new Error('local write failure');}}),
    storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{storage.set(k,v);},removeItem:k=>{storage.delete(k);}}});
  t.after(()=>store.close());
  const id=newTaskId(), page={} as Element;
  const area=Object.assign(new EventTarget(),{value:'',selectionStart:0,selectionEnd:0,isConnected:true,
    blur(){},setSelectionRange(){}});
  const field=area as unknown as HTMLTextAreaElement;
  const keys=createLineInput(()=>({id,store,field:{current:field},
    place:()=>({parent_id:null,folder_id:'f',do_unit:'none',do_date:null,do_time:null,sort_key:'M'}),
    split:()=>assert.fail('composition must not split into another ID'),back(){},finish(){},limit(){}}));
  keys.begin();
  keys.compositionStart();
  area.value='숙소 예';keys.input(field,true);
  let blurred=false;
  area.blur=()=>{blurred=true;};
  const off=registerFolderInput(page,()=>keys.settleFolderTitle(field));
  fail=true;
  const barrier=finishFolderInput(page);
  assert.equal(blurred,true);
  await new Promise<void>(r=>setTimeout(r,5));
  assert.equal(store.getTask(id),undefined);
  area.value='숙소 예약';keys.compositionEnd(field);area.dispatchEvent(new Event('compositionend'));
  area.value='숙소 예약하기';keys.input(field,false);
  await assert.rejects(barrier,/local write failure/);
  assert.equal(area.value,'숙소 예약하기');
  assert.ok(store.localUnsentText().some(x=>x.text===area.value));
  assert.equal(store.getTask(id),undefined);
  fail=false;
  await finishFolderInput(page);
  assert.equal(store.getTask(id)?.title,'숙소 예약하기');
  assert.deepEqual(store.getTasks().map(row=>row.id),[id]);
  off();keys.end();
});

for (const leave of ['after', 'during', 'ref-cleared']) test(
  '폴더 메뉴에서 로컬 저장이 실패했던 두 줄 붙여넣기를 줄마다 한 번만 저장한다 · ' + leave, async t => {
  const css = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', {configurable:true, value:{supports:()=>true}});
  t.after(() => {if(css)Object.defineProperty(globalThis,'CSS',css);else Reflect.deleteProperty(globalThis,'CSS');});
  let fail = false;
  const storage = new Map<string,string>();
  let release!: () => void, started!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  const saving = new Promise<void>(resolve => {started = resolve;});
  let delay = false;
  const db = memoryDatabase({durable:true, beforeComplete:async kind=>{
    if (fail) throw new Error('local write failure');
    if (delay && kind === 'local') { started(); await gate; }
  }});
  const store = await createTuStore({owner:'paste-retry', tabs:{}, autoSync:false, database:db,
    storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{storage.set(k,v);},removeItem:k=>{storage.delete(k);}},
    open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1}});
  t.after(()=>store.close());
  const id = newTaskId(), page = {} as Element;
  const field = Object.assign(new EventTarget(), {value:'',selectionStart:0,selectionEnd:0,isConnected:true,
    blur(){}, setSelectionRange(){}}) as unknown as HTMLTextAreaElement;
  const ref: { current: HTMLTextAreaElement | null } = {current:field};
  const keys = createLineInput(()=>({id,store,field:ref,
    place:()=>({parent_id:null,folder_id:null,do_unit:'none',do_date:null,do_time:null,sort_key:'M'}),
    split:()=>assert.fail('already held'),back(){},finish(){},limit(){}}));
  keys.begin();
  field.value='항공권\n숙소';
  holdLines(id);
  const off = registerFolderInput(page,async()=>{
    await keys.settleFolderTitle(field);
    if (leave === 'after') { keys.prepareEnd(field); keys.end(); }
  });
  fail=true;
  await assert.rejects(finishFolderInput(page), /local write failure/);
  assert.equal(field.value,'항공권\n숙소');
  assert.equal(store.getTasks().length,0);
  fail=false;
  delay = leave !== 'after';
  const retry = finishFolderInput(page);
  if (delay) {
    await saving;
    off();
    Object.defineProperty(field, 'isConnected', {value:false});
    if (leave === 'ref-cleared') ref.current = null;
    t.mock.method(Date, 'now', () => 1900000000000);
    keys.end();
    release();
  }
  await retry;
  off();
  await store.flush();
  assert.equal(store.getTask(id)?.title,'항공권');
  assert.deepEqual(store.getTasks().map(r=>r.title).sort(), ['항공권','숙소'].sort());
  const ops=[...(await db.read()).outbox.values()].flatMap(q=>q.ops);
  assert.deepEqual(ops.map(op=>op.kind==='task.put' && op.row.title),['항공권','숙소']);
});
