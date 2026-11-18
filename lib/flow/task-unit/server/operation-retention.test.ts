import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {newBatchId,newCmdId,newDeviceId,newOpId,newTaskId} from '../model/ids';
import type {TuBatch,TuOp,TuPutOp} from '../model/ops';
import {TuMemoryBackend} from './memory-backend';

test('retention of an expired trash row and of its original write receipt have different lifetimes',()=>{
  const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
  let now=Date.UTC(2028,0,1);
  const database=new TuMemoryBackend([owner,other],()=>now);
  const deviceId=newDeviceId(),task=newTaskId();
  function batch(op:TuOp):TuBatch {
    return {schema:'flowme-tu-batch/1',epoch:1,deviceId,batchId:newBatchId(),cursor:database.migrationHead(owner).seq,commands:[{cmdId:newCmdId(),ops:[op]}]};
  }
  function apply(input:TuBatch){
    const response=database.handle(owner,{kind:'apply',batch:input});
    assert(response.ok&&response.value&&'results' in response.value);
    return response.value.results[0];
  }
  const put:TuPutOp={kind:'task.put',id:task,opId:newOpId(),at:now,row:{title:'합성 작업 기록',sort_key:'K',do_unit:'none'}};
  const original=batch(put),receipt=apply(original);
  assert.equal(receipt.result,'applied');
  assert.equal(apply(batch({kind:'task.delete',id:task,opId:newOpId(),at:now,base:database.migrationHead(owner).seq,deleteBatch:'synthetic'})).result,'applied');
  now+=180*86400000;
  assert.equal(apply(batch({kind:'trash.purge',id:'account',opId:newOpId(),at:now})).result,'applied');
  const before=database.inspectBackup(owner);
  assert.equal(before.rows.tasks.length,0);assert.ok(before.account!.purge_floor>0);
  assert.deepEqual(database.handle(owner,{kind:'lookup',batchId:original.batchId}),{ok:true,value:{results:[receipt]}});
  assert.deepEqual(database.handle(other,{kind:'lookup',batchId:original.batchId}),{ok:true,value:null});
  assert.deepEqual(apply(batch(put)),receipt);
  assert.equal(apply(batch({...put,row:{...put.row,title:'다른 합성 입력'}})).reason,'idempotency-conflict');
  assert.deepEqual(database.inspectBackup(owner),before);
  assert.deepEqual(before.operations.find(r=>r.op_id===put.opId)?.payload,put);
});
test('optional footprint query returns only statistics and never reads operation rows',()=>{
  const sql=readFileSync('scripts/alpha/tu-operation-footprint.sql','utf8').replace(/^--.*$/gm,'');
  assert.match(sql,/begin read only;/i);assert.match(sql,/from pg_catalog\.pg_stat_user_tables/i);assert.match(sql,/rollback;\s*$/i);
  assert.doesNotMatch(sql,/\b(?:delete|update|insert|alter|drop|grant)\b|\bfrom\s+flowme_private\./i);
});
