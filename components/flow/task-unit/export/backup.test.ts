import test from 'node:test';
import assert from 'node:assert/strict';
import { backupTableNames } from '../../../../lib/flow/task-unit/server/backup-format';
import { receiveBackup } from './backup';
const owner='00000000-0000-4000-8000-000000000011';
function fixture(){
  const tables=Object.fromEntries(backupTableNames.map(name=>[name,[]])),counts=Object.fromEntries(backupTableNames.map(name=>[name,0]));
  return {format:'flowme-tu-backup/1',schemaVersion:1,exportedAt:'2026-11-19T00:00:00.000Z',scope:'server-snapshot',
    ownerRef:'~flowme-tu-owner~',state:'legacy',cursor:0,epoch:0,tables,counts};
}
test('backup file contains the exact complete server snapshot and no client edits',async()=>{
  const doc=fixture(),signal=new AbortController().signal;let calls=0;
  const saved=await receiveBackup(async provided=>{calls++;assert.equal(provided,signal);return {ok:true,value:doc};},signal,owner);
  assert.deepEqual(JSON.parse(saved),doc);assert.equal(calls,1);assert.equal(Object.keys(JSON.parse(saved).tables).length,13);
});
test('server rejection, a partial response and a lost owner all prevent file creation',async()=>{
  const doc=fixture(),signal=new AbortController().signal;
  for(const response of [{ok:false,reason:'unavailable'},{ok:true,value:{...doc,counts:{}}},{ok:true,value:{...doc,tables:{}}},
    {ok:true,value:{...doc,scope:'local-only'}},{ok:true,value:{...doc,ownerRef:owner}}]){
    await assert.rejects(receiveBackup(async()=>response,signal,owner));
  }
  const controller=new AbortController();let release!:()=>void;
  const pending=receiveBackup(async()=>{await new Promise<void>(r=>{release=r;});return {ok:true,value:doc};},controller.signal,owner);
  controller.abort();release();await assert.rejects(pending,/session-changed/);
});
