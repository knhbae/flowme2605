import test from 'node:test';
import assert from 'node:assert/strict';
import { requestWorkspaceRecheck,openTuDb, type Snapshot, type WriteKind } from './idb';
import { enqueue } from './outbox';
import { applyLocal } from './undo';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';

/** Event-level fake: individual IDB requests succeed before the whole transaction commits/aborts. */
function fakeIndexedDB(){
  let disk=new Map<string,Map<string,unknown>>();
  let failAfter=Infinity;
  const db={
    createObjectStore(name:string){disk.set(name,new Map());},
    close(){},transaction(){
      const draft=structuredClone(disk);
      let ended=false;
      const tx={oncomplete:()=>{},onabort:()=>{},onerror:()=>{},error:null,
        abort(){ended=true;queueMicrotask(()=>tx.onabort());},
        objectStore(name:string){
          const table=draft.get(name)!;
          const write=(fn:()=>void)=>{if(ended)return;fn();if(--failAfter===0)tx.abort();};
          return {
            get(key:string){
              const req={result:undefined as unknown,onsuccess:()=>{}};
              queueMicrotask(()=>{req.result=table.get(JSON.stringify(key));req.onsuccess();});
              return req;
            },
            getAll(){
              const req={result:[] as unknown[],onsuccess:()=>{}};
              queueMicrotask(()=>{req.result=[...table.values()];req.onsuccess();});
              return req;
            },
            put(row:Record<string,unknown>){write(()=>{
              const key=name==='rows'?[row.kind,row.id]:name==='held'?row.cmdId:row.key;
              table.set(JSON.stringify(key),structuredClone(row));
            });},delete(key:unknown){write(()=>table.delete(JSON.stringify(key)));}
          };
        }
      };
      setTimeout(()=>{if(!ended){disk=draft;tx.oncomplete();}},0);
      return tx;
    }
  };
  const factory={open(){
    const request={result:db,onupgradeneeded:()=>{},onsuccess:()=>{}};
    queueMicrotask(()=>{if(!disk.size)request.onupgradeneeded();request.onsuccess();});
    return request;
  }};
  return {factory:factory as unknown as IDBFactory, cutAfter:(n:number)=>{failAfter=n;},disk:()=>disk};
}
const op:TuOp={kind:'task.put',id:newTaskId(),at:0,opId:newOpId(),row:{title:'합성',sort_key:'K1',do_unit:'none'}};
test('U-27–29 production transaction adapter rolls back rows, outbox, held and cursor together',async()=>{
  const fake=fakeIndexedDB();
  const db=await openTuDb('synthetic-idb',fake.factory);
  const create=(s:Snapshot)=>{s.meta.deviceId='a';applyLocal(s,[op],0,true);enqueue(s,[op],0);};
  const ack=(s:Snapshot)=>{
    const q=[...s.outbox.values()][0];s.outbox.delete(q.key);s.meta.cursor=1;
    const row=s.rows.values().next().value!;
    s.rows.set('task:'+row.id,{...row,value:{...row.value,seq:1},local:null});
  };
  const pull=(s:Snapshot)=>{s.rows.clear();s.meta.cursor=8;};
  const cases:[WriteKind,(s:Snapshot)=>void][]=[['local',create],['ack',ack],['pull',pull]];
  for(const [kind,change] of cases) {
    const before=await db.read();
    fake.cutAfter(1);
    await assert.rejects(db.change(kind,change));
    assert.deepEqual(await db.read(),before,kind);
    fake.cutAfter(Infinity);
    await db.change(kind,change);
    const after=await db.read();
    if(kind==='local'){
      assert.equal(after.rows.size,1);assert.equal(after.outbox.size,1);
      const row=[...fake.disk().get('rows')!.values()][0] as Record<string,unknown>;
      assert.equal(row.title,'합성');assert.ok('local' in row && !('value' in row));
    }
    if(kind==='ack'){assert.equal(after.meta.cursor,1);assert.equal(after.outbox.size,0);assert.equal(after.rows.values().next().value?.value.seq,1);}
    if(kind==='pull'){assert.equal(after.meta.cursor,8);assert.equal(after.rows.size,0);}
  }
  db.close();
});

test('a second tab requests a fresh open without touching rows, queued operations or earlier stop reasons',async()=>{
  const fake=fakeIndexedDB();
  const db=await openTuDb('synthetic-recheck',fake.factory);
  try{
    await db.change('local',s=>{s.meta.state='moved';s.meta.epoch=1;applyLocal(s,[op],0,true);enqueue(s,[op],0);});
    for(const stop of [null,'not-enabled','invalid','origin-denied','signing-config']){
      const before=await db.change('meta',s=>{s.meta.stop=stop;});
      await requestWorkspaceRecheck('synthetic-recheck',fake.factory);
      assert.deepEqual(await db.read(),{...before,meta:{...before.meta,stop:stop??'not-enabled'}});
    }
  }finally{db.close();}
});
