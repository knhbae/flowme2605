import test from 'node:test';
import assert from 'node:assert/strict';
import { searchRows } from '../compute/search';
import { newBatchId,newCmdId,newDeviceId,newOpId,newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuJournalEntry } from '../model/store-port';
import { isTuApplyResult,type TuOpenValue } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';

const at=Date.UTC(2026,10,18,12),day='2026-11-18',owner='synthetic-text-subscriptions';
const place={do_unit:'day' as const,do_date:day,folder_id:null,parent_id:null,sort_key:'K'};
const open:TuOpenValue={exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1};
const head=(id:string)=>({id,at,opId:newOpId()});
const draft=(text:string,base:number):TuJournalEntry=>({at,base,text,caret:text.length,place});
const turn=()=>new Promise<void>(resolve=>setImmediate(resolve));

async function fixture(size:number,database=memoryDatabase({durable:true})) {
  let serverTime=at+50;
  const server=new TuMemoryBackend([owner],()=>serverTime),peer=newDeviceId();
  function send(ops:TuOp[]) {
    const reply=server.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',
      batchId:newBatchId(),epoch:1,cursor:0,deviceId:peer,commands:[{cmdId:newCmdId(),ops}]}});
    assert.ok(isTuApplyResult(reply) && reply.ok);
  }
  const ids=Array.from({length:size},()=>newTaskId());
  for(let i=0;i<ids.length;i+=100)send(ids.slice(i,i+100).map((id,n)=>
    ({...head(id),kind:'task.put',row:{...place,title:'준비 '+(i+n)}})));
  const data=new Map<string,string>();
  const storage={getItem:(key:string)=>data.get(key)??null,setItem:(key:string,v:string)=>{data.set(key,v);},
    removeItem:(key:string)=>{data.delete(key);}};
  const store=await createTuStore({owner,open,database,storage,tabs:{},autoSync:false,online:()=>true,now:()=>at,
    transport:async req=>server.handle(owner,req)});
  await store.flush();
  assert.equal(store.getTasks().length,size);
  return {store,ids,send,database,advanceServer:(ms:number)=>{serverTime+=ms;}};
}

for(const [size,field] of [[300,'title'],[1000,'memo']] as const) {
  test(size+' rows: '+field+' input, 400ms saves and ACKs leave the list and sibling subscriptions alone',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const {store,ids,database}=await fixture(size);
    t.after(()=>store.close());
    const id=ids[0],key=field==='title'?id:'memo:'+id,base=store.getTask(id)!.seq;
    const initial=store.getTasks(),before=store.getTask(id)![field];
    let lists=0,active=0,others=0;
    store.subscribe(()=>lists++);
    store.subscribeTask(id,()=>active++);
    ids.slice(1).forEach(other=>store.subscribeTask(other,()=>others++));
    store.beginEdit(key);
    for(const [i,text] of ['첫 입력','찾을 마지막 글'].entries()){
      store.noteInput(key,draft(text,base));
      t.mock.timers.tick(399);
      assert.equal(active,i);
      t.mock.timers.tick(1);await turn();
      assert.equal((await database.read()).outbox.size,1);
      assert.equal(store.getTask(id)![field],text);
      assert.equal(active,i+1);
      await store.flush();
      assert.equal((await database.read()).outbox.size,0);
      assert.deepEqual([lists,others],[0,0]);
      assert.equal(store.getTasks(),initial);
      assert.equal(initial[0][field],before);
    }
    store.endEdit(key);
    assert.deepEqual([lists,others],[1,0]);
    assert.notEqual(store.getTasks(),initial);
    assert.equal(store.getTasks()[0][field],'찾을 마지막 글');
    assert.deepEqual(searchRows(store.getTasks(),[],'마지막 글').map(hit=>hit.target.id),[id]);
    await store.flush();
    assert.equal(lists,1);
  });
}

test('blur during the final timer write publishes just its final text, including when the next line has focus',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let block:Promise<void>|undefined,release=()=>{};
  const {store,ids:[id,next],database}=await fixture(2,memoryDatabase({durable:true,
    beforeComplete:kind=>kind==='local'?block:undefined}));
  t.after(()=>{release();store.close();});
  const titles:string[]=[];
  store.subscribe(()=>titles.push(store.getTasks()[0].title));
  store.beginEdit(id);
  await store.setTitle(id,'중간 글');
  block=new Promise<void>(resolve=>{release=resolve;});
  store.noteInput(id,draft('마지막 글',store.getTask(id)!.seq));
  t.mock.timers.tick(400);await turn();
  store.beginEdit(next);
  assert.deepEqual(titles,[]);
  release();await database.read();await turn();
  assert.deepEqual(titles,['마지막 글']);
  store.endEdit(next);
  await store.flush();
  assert.deepEqual(titles,['마지막 글']);
  await store.undo();await store.flush();
  assert.equal(store.getTasks()[0].title,'준비 0');
});

test('a text ACK after blur gives subsequent commands the latest base without notifying list subscribers twice',async t=>{
  const {store,ids:[id]}=await fixture(1);
  t.after(()=>store.close());
  let lists=0;
  store.subscribe(()=>lists++);
  store.beginEdit(id);
  await store.setTitle(id,'동기화할 글');
  store.endEdit(id);
  const beforeAck=store.getTasks(),oldBase=beforeAck[0].seq;
  assert.equal(lists,1);
  await store.flush();
  const afterAck=store.getTasks();
  assert.equal(lists,1);
  assert.ok(afterAck[0].seq>oldBase);
  assert.equal(afterAck[0].seq,store.getTask(id)!.seq);
  assert.equal(store.getTasks(),afterAck);
  assert.equal(beforeAck[0].seq,oldBase);
});

test('another line changes immediately while the focused text remains pinned until blur',async t=>{
  const {store,ids:[id,sibling],send}=await fixture(2);
  t.after(()=>store.close());
  const lists:string[][]=[];
  store.subscribe(()=>lists.push(store.getTasks().map(row=>row.title)));
  store.beginEdit(id);
  await store.setTitle(id,'내 편집');
  await store.flush();
  send([{...head(sibling),kind:'task.set',base:store.getTask(sibling)!.seq,group:'title',value:{title:'다른 줄 편집'}}]);
  await store.flush();
  assert.deepEqual(lists,[['준비 0','다른 줄 편집']]);
  store.endEdit(id);
  assert.deepEqual(lists,[['준비 0','다른 줄 편집'],['내 편집','다른 줄 편집']]);
  await store.setProgress(id,85,day);
  assert.equal(store.getTasks()[0].percent,85);
  assert.equal(store.getDayRecords(id)[0].percent,85);
});

test('a same-epoch purge refresh keeps the focused draft and the original input base',async t=>{
  const {store,ids:[id,obsolete],send,advanceServer,database}=await fixture(2);
  t.after(()=>store.close());
  store.beginEdit(id);
  await store.setTitle(id,'앞선 편집');await store.flush();
  store.noteInput(id,draft('보관할 한ㄱ',store.getTask(id)!.seq),true);
  send([{...head(obsolete),kind:'task.delete',base:store.getTask(obsolete)!.seq,deleteBatch:newBatchId()}]);
  advanceServer(31*86400000+1);
  send([{...head(id),kind:'task.set',group:'title',base:100,value:{title:'새 세대 글'}},
    {...head('account'),kind:'trash.purge'}]);
  await store.flush();
  assert.equal(store.getTask(obsolete),undefined);
  assert.equal(store.getTask(id)?.title,'앞선 편집');
  assert.equal(store.getHasUnsent(),true);
  assert.equal(store.getHeld().length,0);
  assert.equal((await database.read()).meta.generation,0);
  store.endEdit(id);
  await store.flush();
  assert.equal(store.getConflicts()[0].other.some(value=>'title' in value.v && value.v.title==='보관할 한ㄱ'),true);
  assert.equal(store.getTasks()[0].title,'보관할 한ㄱ');
});
