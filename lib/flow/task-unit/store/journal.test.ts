import test from 'node:test';
import assert from 'node:assert/strict';
import type { TuJournalEntry } from '../model/store-port';
import { newTaskId } from '../model/ids';
import { memoryDatabase } from './idb';
import { createTuStore } from './create-store';
import { journalKey, LineJournal, type TuStorage } from './line-journal';

function local():TuStorage {
  const rows=new Map<string,string>();return {get length(){return rows.size;},key:i=>[...rows.keys()][i] ?? null,
    getItem:k=>rows.get(k)??null,setItem:(k,v)=>{rows.set(k,v);},removeItem:k=>{rows.delete(k);}};
}
const place={do_unit:'none' as const,do_date:null,folder_id:null,parent_id:null,sort_key:'A'};
const e=(text:string):TuJournalEntry=>({text,at:10,base:0,caret:text.length,place});
test('U-24/26 concurrent whole-map writes and stale map resurrection preserve independent entries',()=>{
  const ls=local(),key=journalKey('two-tab'),first=new LineJournal(key,ls),second=new LineJournal(key,ls);
  first.write('a',e('가'));const stale=ls.getItem(key)!;
  second.write('b',e('나'));ls.setItem(key,stale);
  const reopened=new LineJournal(key,ls);
  assert.deepEqual([...reopened.entries().keys()].sort(),['a','b']);
  reopened.clear('a',e('가'));ls.setItem(key,stale);
  assert.deepEqual([...new LineJournal(key,ls).entries().keys()],['b']);
  second.write('b',e('다음'));reopened.clear('b',e('나'));
  assert.equal(reopened.entries().get('b')?.text,'다음');
});
test('U-24/25 memo composition survives close without splitting memo lines and without changing title',async()=>{
  const ls=local(),db=memoryDatabase({durable:true});
  const owner='memo-owner',id=newTaskId();
  const opts={owner,database:db,storage:ls,autoSync:false,tabs:{},online:()=>false};
  const s=await createTuStore({...opts,open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,schemaVersion:1,settings:{}}});
  await s.putTask(id,{...place,title:'합성 제목'});
  s.beginEdit('memo:'+id);s.noteInput('memo:'+id,e('첫 줄\n조합 중'),true);
  assert.equal(JSON.parse(ls.getItem(journalKey(owner))!)['memo:'+id].text,'첫 줄\n조합 중');
  s.close();const r=await createTuStore(opts);
  try{assert.equal(r.getTask(id)?.memo,'첫 줄\n조합 중');assert.equal(r.getTask(id)?.title,'합성 제목');assert.equal(r.getTasks().length,1);}
  finally{r.close();}
});
