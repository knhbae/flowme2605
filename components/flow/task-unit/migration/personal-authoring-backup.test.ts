import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createProgramPrivateSpace} from '../../../../lib/flow/integrated-poc/program-data';
import type {PersonalAuthoringV1} from '../../../../lib/flow/integrated-poc/personal-authoring';
import {previewSource,type MigrationSource} from '../../../../lib/flow/task-unit/migration/session';
import {createBackupHandler} from '../../../../lib/flow/task-unit/server/backup-handler';
import {memoryBackup,memoryBackupV2} from '../../../../lib/flow/task-unit/server/backup-memory';
import {TuMemoryBackend} from '../../../../lib/flow/task-unit/server/memory-backend';
import {MemoryMigration} from '../../../../lib/flow/task-unit/server/migration-memory';
import {runMigration} from '../../../../lib/flow/task-unit/server/migration-service';
import {personalAuthoringOriginal} from './personal-authoring-backup';

const owner='00000000-0000-4000-8000-0000000000a7',other='00000000-0000-4000-8000-0000000000a8';
const now=Date.UTC(2026,10,19,9),origin='http://localhost:3104';
async function frozen(authoring?:PersonalAuthoringV1){
  const space=createProgramPrivateSpace(),id=randomUUID();
  if(authoring)space.personalAuthoring=authoring;
  else delete space.personalAuthoring;
  const db=new TuMemoryBackend([],()=>now);
  const mem=new MemoryMigration(db,new Map([[owner,{revision:4,account:{ownerId:owner,space}}]]),()=>now);
  const repo=mem.repo(owner),source=await repo.read('source');assert.ok(source.ok);
  const value=source.value as MigrationSource,preview=previewSource(value,{},[]);
  assert.equal(preview.status,'preview');
  const result=await runMigration({kind:'commit',id,expectedRevision:4,sourceToken:value.sourceToken,
    previewDigest:preview.previewDigest,answers:{},deviceLines:[]},repo);
  assert.ok(result.ok);
  return {mem,id,space};
}

test('both portable backup versions export only the frozen private metadata, with original fields, owner map keys and array order',async()=>{
  const flows=['B','A'].map(tag=>({flowId:tag,currentVersionId:tag+'2',versions:[2,1].map(n=>({
    id:tag+n,taskRefs:[],nodes:[{id:'step',kind:'description' as const,parentId:null,text:'  '+tag+'\n~flowme-tu-owner~'+owner}]
  }))}));
  const executions=['A','B'].map(tag=>({id:tag,flowId:tag,versionId:tag+'1',anchorDate:'2026-11-19',executionDocumentId:'copy-'+tag,taskIds:{[owner]:tag}}));
  const original:PersonalAuthoringV1={version:1,flows,series:[],executions};
  const {mem,id,space}=await frozen(original);
  space.personalAuthoring={version:1,flows:[],series:[]};
  for(const snapshot of [memoryBackup,memoryBackupV2]){
    const read=createBackupHandler({FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_STAGE:'development'},
      async()=>{throw Error('unexpected network');},subject=>snapshot(subject,mem,now));
    const request=(subject:string)=>async(signal:AbortSignal)=>{
      const response=await read(new Request(origin+'/api/alpha/tasks/backup',{signal,method:'POST',
        headers:{'Content-Type':'application/json',Host:'localhost:3104',Origin:origin,Authorization:'Bearer tu-local-fixture.'+subject},
        body:JSON.stringify({kind:'backup'})}));
      return response.json();
    };
    assert.deepEqual(JSON.parse((await personalAuthoringOriginal(request(owner),new AbortController().signal,owner,id))!),original);
    await assert.rejects(personalAuthoringOriginal(request(other),new AbortController().signal,other,id));
    await assert.rejects(personalAuthoringOriginal(request(owner),new AbortController().signal,owner,randomUUID()));
    await assert.rejects(personalAuthoringOriginal(request(owner),AbortSignal.abort(),owner,id));
  }
});

test('absent data is distinguishable from a saved empty object with optional executions missing or present',async()=>{
  for(const value of [undefined,{version:1 as const,flows:[],series:[]},{version:1 as const,flows:[],series:[],executions:[]}]){
    const {mem,id}=await frozen(value);
    const backup=memoryBackup(owner,mem,now);
    const read=()=>Promise.resolve({ok:true,value:backup});
    const text=await personalAuthoringOriginal(read,new AbortController().signal,owner,id);
    if(value)assert.deepEqual(JSON.parse(text!),value);else assert.equal(text,null);
    const account=(backup.tables.tu_migrations_v1[0].snapshot as {account:{ownerId:string}}).account;
    account.ownerId=other;
    await assert.rejects(personalAuthoringOriginal(read,new AbortController().signal,owner,id),/session-changed/);
  }
});
