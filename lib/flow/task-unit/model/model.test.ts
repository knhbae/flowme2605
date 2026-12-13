import test from 'node:test';
import assert from 'node:assert/strict';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newTaskId } from './ids';
import { keyBetween, rekey, compareOrder } from './sort-key';
import { TU_ASK_GROUPS, TU_GROUP_FIELDS, TU_LATER_GROUPS } from './groups';
import type { TuBatch, TuOp, TuPutOp } from './ops';
import { decide } from './conflict';
import { isTuApplyResult, isTuBatch, isTuLookupResult, isTuOpenResult, isTuPullResult, isTuRequest, isTuTask } from './wire';

test('U-01 crypto ID generation works with both UUID providers', () => {
  const generators = [newTaskId,newFolderId,newOpId,newCmdId,newBatchId,newDeviceId];
  const prefixes = ['task','folder','op','cmd','batch','device'];
  function verify() {
    const ids = new Set<string>();
    for (let i = 0; i < 10_000; i++) {
      const k = i % generators.length;
      const id = generators[k]();
      assert.match(id,new RegExp('^'+prefixes[k]+'-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'));
      ids.add(id);
    }
    assert.equal(ids.size,10_000);
  }
  verify();
  const original = Object.getOwnPropertyDescriptor(globalThis,'crypto');
  try {
    Object.defineProperty(globalThis,'crypto',{configurable:true,value:{getRandomValues:crypto.getRandomValues.bind(crypto)}});
    verify();
  } finally { Object.defineProperty(globalThis,'crypto',original!); }
});
test('U-02/03 dense insertions, rekey boundaries and ordering', () => {
  const keys = rekey(125);
  assert.deepEqual([...keys].sort(),keys);
  assert.equal(new Set(keys).size,125);
  for (let i=0; i<=keys.length; i++) {
    const lower = keys[i-1] ?? null, upper = keys[i] ?? null;
    for (const suffix of ['ab','CD']) {
      const key = keyBetween(lower,upper,suffix);
      assert.ok(key && key.endsWith(suffix) && key.length <= 200);
      assert.ok((lower === null || lower < key) && (upper === null || key < upper));
    }
    assert.notEqual(keyBetween(lower,upper,'ab'),keyBetween(lower,upper,'cd'));
  }
  let before = 'K', after = 'L';
  for (let i=0;i<1000;i++) {
    const key = keyBetween(before,after,'d1');
    if (key === null) [before,after] = rekey(2);
    else { assert.ok(before < key && key < after && key.length <= 200); after = key; }
  }
  assert.equal(keyBetween('same','same','d1'),null);
  assert.equal(keyBetween('x'.repeat(200),'x'.repeat(200)+'a','d1'),null);
  assert.deepEqual([{sort_key:'s',id:'z'},{sort_key:'s',id:'a'}].sort(compareOrder).map(r=>r.id),['a','z']);
});
const put: TuPutOp = {opId:'one',kind:'task.put',id:newTaskId(),at:1,row:{title:'제목',do_unit:'day',do_date:'2028-02-29',sort_key:'M'}};
const batch: TuBatch = {schema:'flowme-tu-batch/1',epoch:1,cursor:0,deviceId:'dev',batchId:'batch',commands:[{cmdId:'cmd',ops:[put]}]};
const withOp = (op: unknown) => ({...batch,commands:[{cmdId:'cmd',ops:[op]}]});
test('마감 연도 제한은 생성·수정 요청에만 적용하고 기존 행과 일반 날짜는 읽는다', () => {
  const row = decide(undefined,put,'dev',1,null).row!;
  for (const due_date of ['0002-01-31','0202-12-11','1999-12-31','2101-01-01','2027-02-29',null,'2000-01-01','2028-02-29','2100-12-31']) {
    const allowed = due_date === null || ['2000-01-01','2028-02-29','2100-12-31'].includes(due_date);
    const create = {...put,row:{...put.row,due_date}};
    const edit: TuOp = {opId:'edit',kind:'task.set',at:2,id:put.id,base:1,group:'due',value:{due_date}};
    for (const op of [create,edit]) {
      assert.equal(isTuBatch(withOp(op)),allowed,op.kind+' '+due_date);
      assert.equal(decide(op === create ? undefined : row,op,'dev',2,null).result !== 'rejected',allowed);
    }
  }
  assert.ok(isTuTask({...row,due_date:'0002-01-31'}));
  assert.ok(isTuBatch(withOp({...put,row:{...put.row,do_date:'1999-12-31'}})));
});
test('U-04 closed nested wire request and operation schemas bound all batches', () => {
  assert.ok(isTuBatch(batch));
  for (const bad of [
    {...batch,owner:'oops'},{...batch,commands:[{cmdId:'cmd',unknown:true,ops:[put]}]},
    withOp({...put,row:{...put.row,owner_id:'x'}}),withOp({...put,kind:'task.drop'}),
    withOp({...put,row:{...put.row,do_date:'2026-02-30'}}),withOp({...put,row:{...put.row,title:'x\n'}}),
    withOp({...put,row:{...put.row,title:'x\0'}}),withOp({...put,row:{...put.row,do_unit:'week',do_date:'2026-11-18'}}),
    withOp({opId:'x',kind:'task.set',at:1,id:put.id,group:'when',base:1,value:{do_unit:'none',do_date:null,do_time:null}}),
    withOp({opId:'x',kind:'task.set',at:1,id:put.id,group:'title',base:1,value:{title:'a',sort_key:'b'}}),
    {...batch,commands:Array(201).fill(batch.commands[0])},{...batch,commands:[{cmdId:'cmd',ops:Array(501).fill(put)}]},
  ]) assert.equal(isTuBatch(bad),false);
  assert.ok(!isTuBatch({...batch,commands:[{cmdId:'first',ops:[put]},{cmdId:'second',ops:[put]}]}));
  assert.ok(isTuBatch({...batch,epoch:0}));
  assert.ok(isTuBatch({...batch,commands:[{cmdId:'cmd',ops:Array.from({length:500},(_,i)=>({...put,opId:'op-'+i}))}]}));
  assert.ok(isTuRequest({kind:'open'})); assert.ok(!isTuRequest({kind:'open',max:1}));
  assert.ok(!isTuRequest({kind:'pull',max:2001,cursor:0}));
});
test('U-04 closed envelopes and wire rows accept database time, detect extra nested fields',() => {
  const row = decide(undefined,put,'dev',1,null).row!;
  assert.ok(isTuTask(row));
  assert.ok(isTuTask({...row,do_time:'09:30:00'}));
  assert.ok(!isTuTask({...row,owner_id:'secret'}));
  assert.ok(!isTuTask({...row,groups:{title:{s:1,t:1,d:'dev',n:2}}}));
  const rows = {tasks:[row],folders:[],dayRecords:[]};
  const open = {ok:true,value:{exists:false,state:'legacy',epoch:0,seq:0,purgeFloor:0,schemaVersion:1,settings:{}}};
  const pull = {ok:true,value:{state:'moved',epoch:1,seq:1,next:1,done:true,purgeFloor:0,rows,conflicts:[]}};
  const apply = {ok:true,value:{epoch:1,seq:1,pullNeeded:false,changed:rows,conflicts:[],results:[{opId:'one',result:'applied'}]}};
  assert.ok(isTuOpenResult(open)); assert.ok(!isTuOpenResult({...open,value:{...open.value,epoch2:1}}));
  assert.ok(isTuPullResult(pull)); assert.ok(isTuPullResult({...pull,value:{...pull.value,rows:{...rows,extra:[]}}}));
  assert.ok(isTuApplyResult(apply)); assert.ok(!isTuApplyResult({...apply,value:{...apply.value,changed:null}}));
  assert.ok(isTuLookupResult({ok:true,value:null}));
  assert.ok(!isTuLookupResult({ok:true,value:[{opId:'one',result:'noop'}]}));
  assert.ok(!isTuLookupResult({ok:true,value:{results:[{opId:'one', result:'rejected',reason:'unrecognized'}]}}));
  assert.ok(!isTuApplyResult({ok:false,reason:'provider-error'}));
  assert.ok(isTuApplyResult({ok:false,reason:'unavailable'}));
});
test('U-05 group map and overlap of parent/order',() => {
  assert.deepEqual(TU_GROUP_FIELDS,{title:['title'],memo:['memo'],when:['do_unit','do_date','do_time'],
    done:['status','percent','done_on'],due:['due_date'],folder:['folder_id'],order:['sort_key'],
    notify:['notify_off'],parent:['parent_id','sort_key'],extra:['own_values']}); // extra: 장소·비용·준비물·걸리는 시간 (2026-11-22)
  assert.deepEqual(TU_ASK_GROUPS,['title','memo','when']);
  assert.deepEqual(TU_LATER_GROUPS,['done','due','folder','order','notify','parent','extra']);
});
test('U-06 wire read-compat accepts repeat own_values ({} and registry keys) and occurrence ext.own_values without rejecting pull',() => {
  const stamp = '2026-11-26T00:00:00.000Z';
  const baseRepeat = {
    id:'repeat-00000000-0000-4000-8000-000000000001',seq:10,created_at:stamp,updated_at:stamp,deleted_at:null,
    groups:{change:{s:10,t:1,d:'dev'}},ext:{},origin:null,delete_batch:null,
    title:'운동',start_date:'2026-11-26',rule:{freq:'daily'},ends:{kind:'none'},
    memo:null,folder_id:null,time:'09:00',checklist:[],notify_off:false,prev_repeat_id:null,stopped_on:null,
  };
  const baseOcc = {
    repeat_id:baseRepeat.id,day:'2026-11-26',seq:11,created_at:stamp,updated_at:stamp,deleted_at:null,
    status:'open',percent:0,time:'09:00',title_snapshot:'운동',done_on:null,done_item_ids:[],detached_task_id:null,
    memo:null,at_ms:1,device_id:'dev',ext:{},
  };
  const makePull = (repeats: unknown[], occurrences: unknown[] = []) => ({
    ok:true,
    value:{state:'moved',epoch:1,seq:12,next:12,done:true,purgeFloor:0,rows:{tasks:[],folders:[],dayRecords:[],repeats,occurrences},conflicts:[]},
  });
  assert.equal(isTuPullResult(makePull([baseRepeat])),true,'omitted own_values accepted');
  assert.equal(isTuPullResult(makePull([{...baseRepeat,own_values:{}}])),true,'empty own_values {} accepted');
  assert.equal(isTuPullResult(makePull([{...baseRepeat,own_values:{place:'헬스장',cost:'8만원',supplies:'운동복',duration:'1시간'}}])),true,'registry keys accepted');
  assert.equal(isTuPullResult(makePull([{...baseRepeat,own_values:{unknown_key:'x'}}])),false,'unregistered key rejected');
  assert.equal(isTuPullResult(makePull([{...baseRepeat,own_values:{place:''}}])),false,'empty string value rejected');
  assert.equal(isTuPullResult(makePull([baseRepeat],[baseOcc])),true,'occurrence without ext.own_values accepted');
  assert.equal(isTuPullResult(makePull([baseRepeat],[{...baseOcc,ext:{own_values:{}}}])),true,'occurrence ext.own_values {} accepted');
  assert.equal(isTuPullResult(makePull([baseRepeat],[{...baseOcc,ext:{own_values:null}}])),true,'occurrence ext.own_values null accepted');
  assert.equal(isTuPullResult(makePull([baseRepeat],[{...baseOcc,ext:{own_values:{place:'한강',duration:'45분'}}}])),true,'occurrence ext.own_values registry keys accepted');
  assert.equal(isTuPullResult(makePull([baseRepeat],[{...baseOcc,ext:{own_values:{unknown_key:'x'}}}])),false,'occurrence ext.own_values unknown key rejected');
  assert.equal(isTuPullResult(makePull([baseRepeat],[{...baseOcc,ext:{own_values:{goal:{target:8,unit:'잔'}}}}])),false,'occurrence ext.own_values goal rejected');
});
