import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ALPHA_ENVIRONMENT_POLICY} from '../../integrated-poc/alpha-persistence/environment';
import {createProgramPrivateSpace} from '../../integrated-poc/program-data';
import {newBatchId,newCmdId,newDeviceId,newMemoId,newOpId,newTaskId} from '../model/ids';
import type {TuOp} from '../model/ops';
import {previewSource,type MigrationSource} from '../migration/session';
import {backupTableNames,isBackupDocument} from './backup-format';
import {createBackupHandler} from './backup-handler';
import {memoryBackup} from './backup-memory';
import {TuMemoryBackend} from './memory-backend';
import {MemoryMigration} from './migration-memory';
import {runMigration} from './migration-service';

const stamp=Date.UTC(2026,10,18,12),owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const origin='http://localhost:3104',project=ALPHA_ENVIRONMENT_POLICY.developmentProject,session='Bearer '+randomUUID();
const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_ENABLED:'development-only',
  FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',
  FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback'};
function request(body:unknown={kind:'backup'},authorization=session,from=origin){
  return new Request(origin+'/api/alpha/tasks/backup',{method:'POST',headers:{authorization,origin:from,'content-type':'application/json'},body:JSON.stringify(body)});
}
function send(db:TuMemoryBackend,id:string,op:TuOp){
  const batch={schema:'flowme-tu-batch/1' as const,epoch:db.migrationHead(id).epoch,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops:[op]}]};
  const result=db.handle(id,{kind:'apply',batch});assert.ok(result.ok&&result.value&&'results' in result.value);
  assert.equal(result.value.results[0].result,'applied');
}

test('backup gate, authenticated owner and fault handling never admit another owner or an incomplete file',async()=>{
  const data=new MemoryMigration(new TuMemoryBackend([owner],()=>stamp),new Map());
  const document=memoryBackup(owner,data,stamp);
  assert.ok(isBackupDocument(document,owner));
  let called=0;
  const forbid=async()=>{called++;throw Error('unexpected fixture request');};
  assert.equal((await createBackupHandler({...env,FLOWME_ALPHA_TU:'disabled'},forbid)(request())).status,404);
  const api=createBackupHandler(env,forbid);
  assert.equal((await api(request({kind:'backup',owner:other}))).status,400);
  assert.equal((await api(request({kind:'backup'},session,'https://example.invalid'))).status,400);
  assert.equal((await api(request({kind:'backup'},'Bearer tu-local-fixture.'+owner))).status,401);
  const local=createBackupHandler({...env,FLOWME_ALPHA_TU_BACKEND:'memory'},forbid,id=>memoryBackup(id,data,stamp));
  assert.equal((await local(request())).status,401);
  assert.equal((await local(request({kind:'backup'},'Bearer tu-local-fixture.'+owner))).status,200);
  assert.equal(called,0);

  for(const [auth,reply,status] of [
    [{id:owner,is_anonymous:true},null,401],[{id:owner},null,401],
    [{id:owner,is_anonymous:false},{ok:false,reason:'unauthenticated'},401],
    [{id:owner,is_anonymous:false},{ok:true,subject:other,value:document},503],
    [{id:owner,is_anonymous:false},{ok:true,subject:owner,value:{...document,counts:{...document.counts,tu_tasks_v1:7}}},503],
    [{id:owner,is_anonymous:false},{ok:true,subject:owner,value:{...document,tables:{...document.tables,server_settings:[]}}},503],
    [{id:owner,is_anonymous:false},{ok:true,subject:owner,value:document},200],
  ] as const){
    const paths:string[]=[];
    const handler=createBackupHandler(env,async(input,init)=>{
      const path=new URL(String(input)).pathname;paths.push(path);assert.equal(init?.cache,'no-store');assert.equal(init.redirect,'error');
      assert.equal(new Headers(init.headers).get('authorization'),session);
      if(path==='/auth/v1/user')return Response.json(auth);
      assert.equal(path,'/rest/v1/rpc/flowme_tu_backup_v1');assert.equal(init.body,'{}');return Response.json(reply);
    });
    const res=await handler(request());assert.equal(res.status,status);assert.equal(res.headers.get('cache-control'),'no-store');
    const output=await res.json();
    assert.equal(paths.length,reply?2:1);
    if(status===200){assert.deepEqual(output,{ok:true,value:document});assert.ok(!JSON.stringify(output).includes(owner));}
    else assert.equal(output.value,undefined);
  }
});

test('native backup retains old sources, device review, operations, deleted notes and every table without mutating either owner',async()=>{
  const db=new TuMemoryBackend([other],()=>stamp),space=createProgramPrivateSpace();
  const id='dry-doc',task='dry-task',raw='메모 ~flowme-tu-owner~ '+owner;
  space.text.documents.push({id,title:'합성 문서',folder:'미분류',folderId:'folder-unfiled',
    lines:[{id:'plain',text:raw},{id:task,text:'- [ ] 합성 할 일'}]});
  space.text.itemScopes[task]=space.text.taskScopes[task]='folder-unfiled';
  const repo=new MemoryMigration(db,new Map([[owner,{revision:5,account:{space}}]]),()=>stamp);
  const a=repo.repo(owner),source=await a.read('source');assert.ok(source.ok);
  const expected=source.value as MigrationSource,deviceLines=[{doc_id:id,line_index:7,raw:'서버에 보관한 기기 글'}];
  const preview=previewSource(expected,{},deviceLines);assert.equal(preview.status,'preview');
  const migrationId=randomUUID();
  const migrated=await runMigration({kind:'commit',id:migrationId,expectedRevision:5,sourceToken:expected.sourceToken,previewDigest:preview.previewDigest,
    answers:{},deviceLines},a);
  assert.ok(migrated.ok);
  const mid=newMemoId();
  send(db,owner,{kind:'memo.put',opId:newOpId(),at:stamp,id:mid,row:{day:null,body:'지운 뒤에도 백업하는 합성 메모'}});
  send(db,owner,{kind:'memo.delete',opId:newOpId(),at:stamp,id:mid,base:db.migrationHead(owner).seq,deleteBatch:newCmdId()});
  send(db,other,{kind:'memo.put',opId:newOpId(),at:stamp,id:newMemoId(),row:{day:null,body:'다른 계정만 보는 합성 메모'}});
  const before=structuredClone(db.inspectBackup(owner));
  const backup=memoryBackup(owner,repo,stamp);
  assert.ok(isBackupDocument(backup,owner));assert.deepEqual(Object.keys(backup.tables).sort(),[...backupTableNames].sort());assert.equal(backupTableNames.length,13);
  assert.deepEqual(db.inspectBackup(owner),before);assert.deepEqual(memoryBackup(owner,repo,stamp),backup);
  const text=JSON.stringify(backup);
  assert.ok(text.includes(raw));assert.ok(!text.includes('다른 계정만 보는 합성 메모'));assert.ok(!text.includes('FLOWME_ALPHA_'));
  assert.ok(backup.tables.tu_day_memos_v1.some(r=>r.id===mid&&r.deleted_at&&r.body==='지운 뒤에도 백업하는 합성 메모'));
  assert.equal(backup.tables.tu_ops_v1.length,2);assert.ok(backup.tables.tu_ops_v1.every(r=>r.op_id&&r.cmd_id&&r.device_id&&r.payload&&r.effect&&r.server_at));
  assert.ok(backup.tables.tu_review_items_v1.some(r=>r.raw===deviceLines[0].raw&&r.source==='device'));
  assert.notEqual(backup.ownerRef,'~flowme-tu-owner~');assert.equal(backup.tables.tu_migration_ledger_v1[0].raw,raw);
  const snapshot=backup.tables.tu_migrations_v1[0].snapshot as typeof expected;
  assert.equal(snapshot.account.space.text.documents[0].lines[0].text,raw);
  const peer=memoryBackup(other,repo,stamp);
  assert.ok(isBackupDocument(peer,other));assert.ok(!JSON.stringify(peer).includes(deviceLines[0].raw));
  assert.ok(!isBackupDocument({...backup,tables:{...backup.tables,tu_ops_v1:[backup.tables.tu_ops_v1[0],backup.tables.tu_ops_v1[0]]}},owner));
  const denied=await a.read('changes');assert.ok(denied.ok);
  const exported=denied.value as {cursor:number;digest:string};
  assert.ok((await a.action({kind:'return',id:migrationId,expectedCursor:exported.cursor,exportDigest:exported.digest})).ok);
  const returned=memoryBackup(owner,repo,stamp);assert.ok(isBackupDocument(returned));assert.equal(returned.state,'returned');
  assert.equal(returned.tables.tu_migrations_v1[0].status,'returned');
  const again=await runMigration({kind:'commit',id:randomUUID(),expectedRevision:5,sourceToken:expected.sourceToken,
    previewDigest:preview.previewDigest,answers:{},deviceLines},a);
  assert.ok(again.ok);
  const replacement=memoryBackup(owner,repo,stamp);assert.ok(isBackupDocument(replacement,owner));
  assert.equal(replacement.counts.tu_migrations_v1,2);assert.ok(replacement.epoch>returned.epoch);
  const retained=replacement.tables.tu_migrations_v1.find(f=>f.id===migrationId)!.discarded as {rows:{operations:unknown[];reviews:unknown[]}};
  assert.equal(retained.rows.operations.length,2);assert.ok(JSON.stringify(retained.rows.reviews).includes(deviceLines[0].raw));
});

test('a backup past Vercel 4.5 MB buffered-response limit goes out as a stream of parts and arrives whole',async()=>{
  const db=new TuMemoryBackend([owner],()=>stamp);
  send(db,owner,{kind:'task.put',id:newTaskId(),opId:newOpId(),at:stamp,row:{title:'합성 할 일',memo:'합성 메모 줄입니다. '.repeat(20),sort_key:'K',do_unit:'none'}});
  const small=memoryBackup(owner,new MemoryMigration(db,new Map()),stamp),row=small.tables.tu_tasks_v1[0];
  const rows=Array.from({length:3500},(_,i)=>({...row,id:newTaskId(),sort_key:'K'+String(i).padStart(5,'0')}));
  const document={...small,counts:{...small.counts,tu_tasks_v1:rows.length},tables:{...small.tables,tu_tasks_v1:rows}};
  assert.ok(isBackupDocument(document,owner));
  const res=await createBackupHandler({...env,FLOWME_ALPHA_TU_BACKEND:'memory'},async()=>{throw Error('unexpected fixture request');},()=>document)(
    request({kind:'backup'},'Bearer tu-local-fixture.'+owner));
  assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'application/json');assert.equal(res.headers.get('cache-control'),'no-store');
  assert.equal(res.headers.get('content-length'),null);
  const reader=res.body!.getReader(),parts:Uint8Array[]=[];
  for(;;){const {done,value}=await reader.read();if(done)break;parts.push(value);}
  const bytes=parts.reduce((n,p)=>n+p.length,0);
  assert.ok(bytes>4_500_000,'synthetic backup is '+bytes+' bytes');assert.ok(parts.length>1);assert.ok(parts.every(p=>p.length<=65_536));
  assert.deepEqual(JSON.parse(Buffer.concat(parts).toString('utf8')),{ok:true,value:document});
});
